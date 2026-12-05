import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { ChannelsService } from '../src/channels/channels.service';
import { STORAGE_CLIENTS } from '../src/storage/storage.constants';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { deleteObjectsWithPrefix } from '../src/test/storage-test.helpers';
import { buildVideo } from '../src/test/video-test.factory';
import { User } from '../src/users/entities/user.entity';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import {
  applyMainGlobals,
  clearThrottler,
  registerConfirmAndLogin,
} from './helpers/e2e-app';

const VIDEO_BYTES = Buffer.from(
  Array.from({ length: 4096 }, (_, i) => i % 256),
);
// Minimal JPEG markers (SOI + EOI): enough for content-type assertions.
const THUMBNAIL_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

describe('Videos playback (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let s3: S3Client;
  let ownerToken: string;
  let readyVideo: Video;
  let draftVideo: Video;
  const prefixes: string[] = [];

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    applyMainGlobals(app);
    await app.init();
    dataSource = app.get(DataSource);
    s3 = app.get(STORAGE_CLIENTS.INTERNAL);
  });

  afterAll(async () => {
    for (const prefix of prefixes) {
      await deleteObjectsWithPrefix(
        s3,
        process.env.S3_BUCKET ?? 'streamtube',
        prefix,
      );
    }
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    clearThrottler(app);
    const email = `owner_${randomUUID()}@example.com`;
    ownerToken = await registerConfirmAndLogin(app, email);
    const owner = await dataSource
      .getRepository(User)
      .findOneByOrFail({ email });
    const channel = await app.get(ChannelsService).findByUserId(owner.id);
    const storage = app.get(StorageService);
    const repository = dataSource.getRepository(Video);

    const readyId = randomUUID();
    await storage.putObject(
      `videos/${readyId}/original`,
      VIDEO_BYTES,
      'video/mp4',
    );
    await storage.putObject(
      `thumbnails/${readyId}.jpg`,
      THUMBNAIL_BYTES,
      'image/jpeg',
    );
    prefixes.push(`videos/${readyId}/`, `thumbnails/${readyId}.jpg`);
    readyVideo = await repository.save(
      buildVideo(channel.id, {
        id: readyId,
        status: VideoStatus.READY,
        original_file_name: 'my clip.mp4',
        size_bytes: VIDEO_BYTES.length,
        upload_id: null,
        thumbnail_key: `thumbnails/${readyId}.jpg`,
        duration_seconds: 3,
        metadata: {
          format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
          bit_rate: 100000,
          width: 320,
          height: 240,
          video_codec: 'h264',
          audio_codec: null,
          frame_rate: 25,
        },
        processed_at: new Date(),
      }),
    );
    draftVideo = await repository.save(buildVideo(channel.id));
  });

  const api = () => request(app.getHttpServer());

  describe('GET /videos/{slug}', () => {
    it('anonymous-reads-ready-video', async () => {
      const res = await api().get(`/videos/${readyVideo.slug}`).expect(200);

      expect(res.body).toMatchObject({
        id: readyVideo.id,
        slug: readyVideo.slug,
        status: 'ready',
        duration_seconds: 3,
        metadata: { width: 320, height: 240 },
      });
      expect(res.body).not.toHaveProperty('upload_id');
      expect(res.body).not.toHaveProperty('storage_key');
    });

    it('draft-visible-only-to-owner', async () => {
      const other = await registerConfirmAndLogin(
        app,
        `other_${randomUUID()}@example.com`,
      );
      const path = `/videos/${draftVideo.slug}`;

      const anonymous = await api().get(path).expect(404);
      await api().get(path).set('Authorization', `Bearer ${other}`).expect(404);
      const owner = await api()
        .get(path)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      await api()
        .get(path)
        .set('Authorization', 'Bearer not-a-valid-token')
        .expect(404);

      expect(anonymous.body.error).toBe('VIDEO_NOT_FOUND');
      expect(owner.body.status).toBe('draft');
    });
  });

  describe('Streaming, download and thumbnail redirects', () => {
    it('stream-redirects-to-range-capable-url', async () => {
      const res = await api()
        .get(`/videos/${readyVideo.slug}/stream`)
        .expect(302);
      const location = res.headers.location;
      const ranged = await fetch(location, {
        headers: { Range: 'bytes=0-1023' },
      });

      expect(new URL(location).host).toBe(
        new URL(process.env.S3_PUBLIC_ENDPOINT!).host,
      );
      expect(ranged.status).toBe(206);
      expect(ranged.headers.get('content-range')).toBe(
        `bytes 0-1023/${VIDEO_BYTES.length}`,
      );
      expect((await ranged.arrayBuffer()).byteLength).toBe(1024);
    });

    it('download-redirects-to-attachment-url', async () => {
      const res = await api()
        .get(`/videos/${readyVideo.slug}/download`)
        .expect(302);
      const file = await fetch(res.headers.location);

      expect(file.status).toBe(200);
      expect(file.headers.get('content-disposition')).toBe(
        'attachment; filename="my clip.mp4"',
      );
      expect(Buffer.from(await file.arrayBuffer())).toEqual(VIDEO_BYTES);
    });

    it('thumbnail-redirects-to-jpeg', async () => {
      const res = await api()
        .get(`/videos/${readyVideo.slug}/thumbnail`)
        .expect(302);
      const image = await fetch(res.headers.location);

      expect(image.status).toBe(200);
      expect(image.headers.get('content-type')).toBe('image/jpeg');
      await image.arrayBuffer();
    });

    it('non-ready-video-is-not-streamable', async () => {
      const anonymous = await api()
        .get(`/videos/${draftVideo.slug}/stream`)
        .expect(404);
      const owner = await api()
        .get(`/videos/${draftVideo.slug}/stream`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(409);

      expect(anonymous.body.error).toBe('VIDEO_NOT_FOUND');
      expect(owner.body.error).toBe('VIDEO_NOT_READY');
    });
  });

  describe('Throttling', () => {
    it('public-read-routes-are-not-throttled', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 15; i++) {
        statuses.push((await api().get(`/videos/${readyVideo.slug}`)).status);
        statuses.push(
          (await api().get(`/videos/${readyVideo.slug}/thumbnail`)).status,
        );
      }

      expect(statuses).not.toContain(429);
      expect(new Set(statuses)).toEqual(new Set([200, 302]));
    });
  });
});
