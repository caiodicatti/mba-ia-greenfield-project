import { randomUUID } from 'crypto';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { VIDEO_QUEUES } from '../src/messaging/messaging.constants';
import { S3_LIMITS, STORAGE_CLIENTS } from '../src/storage/storage.constants';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { purgeQueues, waitForMessage } from '../src/test/rabbitmq-test.helpers';
import { deleteObjectsWithPrefix } from '../src/test/storage-test.helpers';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import {
  applyMainGlobals,
  clearThrottler,
  registerConfirmAndLogin,
} from './helpers/e2e-app';

const MiB = 1024 * 1024;
const PART_SIZE = S3_LIMITS.MIN_PART_SIZE_BYTES;
const TWO_PART_FILE = PART_SIZE + 1000;

interface UploadBody {
  video: { id: string; slug: string; status: string; channel_id: string };
  upload: {
    part_size: number;
    part_count: number;
    parts: { part_number: number; url: string }[];
    expires_at: string;
  };
}

describe('Videos upload (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let amqp: AmqpConnection;
  let storage: StorageService;
  let s3: S3Client;
  let token: string;
  const videoIds: string[] = [];

  beforeAll(async () => {
    process.env.UPLOAD_PART_SIZE_BYTES = String(PART_SIZE);
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    applyMainGlobals(app);
    await app.init();
    dataSource = app.get(DataSource);
    amqp = app.get(AmqpConnection);
    storage = app.get(StorageService);
    s3 = app.get(STORAGE_CLIENTS.INTERNAL);
  });

  afterAll(async () => {
    for (const id of videoIds) {
      await deleteObjectsWithPrefix(
        s3,
        process.env.S3_BUCKET ?? 'streamtube',
        `videos/${id}/`,
      );
    }
    await app.close();
    delete process.env.UPLOAD_PART_SIZE_BYTES;
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    clearThrottler(app);
    await purgeQueues(amqp.channel, [VIDEO_QUEUES.PROCESSING]);
    token = await registerConfirmAndLogin(
      app,
      `owner_${randomUUID()}@example.com`,
    );
  });

  const api = () => request(app.getHttpServer());

  async function startUpload(fileSize = TWO_PART_FILE): Promise<UploadBody> {
    const res = await api()
      .post('/videos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'My first video',
        file_name: 'clip.mp4',
        file_size: fileSize,
        content_type: 'video/mp4',
      })
      .expect(201);
    const body = res.body as UploadBody;
    videoIds.push(body.video.id);
    return body;
  }

  async function putPart(url: string, size: number): Promise<Response> {
    return fetch(url, {
      method: 'PUT',
      body: new Uint8Array(Buffer.alloc(size, 1)),
    });
  }

  describe('POST /videos', () => {
    it('creates-draft-video-with-part-urls', async () => {
      const fileSize = 12 * MiB;

      const body = await startUpload(fileSize);
      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: body.video.id });

      expect(body.video.status).toBe('draft');
      expect(body.video.slug).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(body.upload.part_count).toBe(
        Math.ceil(fileSize / body.upload.part_size),
      );
      expect(body.upload.parts).toHaveLength(body.upload.part_count);
      expect(new Date(body.upload.expires_at).getTime()).toBeGreaterThan(
        Date.now(),
      );
      expect(row.status).toBe(VideoStatus.DRAFT);
      expect(row.channel_id).toBe(body.video.channel_id);
    });

    it('rejects-anonymous-and-invalid-payload', async () => {
      await api()
        .post('/videos')
        .send({
          title: 't',
          file_name: 'a.mp4',
          file_size: 10,
          content_type: 'video/mp4',
        })
        .expect(401);

      const res = await api()
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({ file_name: 'a.png', file_size: 10, content_type: 'image/png' })
        .expect(400);

      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('rejects-file-above-maximum-size', async () => {
      const max = Number(process.env.VIDEO_MAX_SIZE_BYTES ?? 10737418240);

      const res = await api()
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Too big',
          file_name: 'big.mp4',
          file_size: max + 1,
          content_type: 'video/mp4',
        })
        .expect(422);

      expect(res.body.error).toBe('VIDEO_FILE_TOO_LARGE');
      expect(await dataSource.getRepository(Video).count()).toBe(0);
    });
  });

  describe('POST /videos/{id}/upload/part-urls and GET /videos/{id}/upload/parts', () => {
    it('re-signs-parts-and-lists-received-parts', async () => {
      const body = await startUpload();
      const id = body.video.id;

      const put = await putPart(body.upload.parts[0].url, PART_SIZE);
      expect(put.status).toBe(200);
      expect(put.headers.get('etag')).toBeTruthy();

      const listed = await api()
        .get(`/videos/${id}/upload/parts`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(listed.body.parts).toEqual([
        expect.objectContaining({ part_number: 1, size: PART_SIZE }),
      ]);

      const resigned = await api()
        .post(`/videos/${id}/upload/part-urls`)
        .set('Authorization', `Bearer ${token}`)
        .send({ part_numbers: [2] })
        .expect(201);
      expect(resigned.body.parts).toEqual([
        { part_number: 2, url: expect.any(String) },
      ]);
      expect(resigned.body.expires_at).toEqual(expect.any(String));

      const outOfRange = await api()
        .post(`/videos/${id}/upload/part-urls`)
        .set('Authorization', `Bearer ${token}`)
        .send({ part_numbers: [999] })
        .expect(400);
      expect(outOfRange.body.error).toBe('INVALID_PART_NUMBER');
    });

    it('forbids-other-channel-owner', async () => {
      const body = await startUpload();
      const id = body.video.id;
      const intruder = await registerConfirmAndLogin(
        app,
        `intruder_${randomUUID()}@example.com`,
      );
      const auth = { Authorization: `Bearer ${intruder}` };

      const responses = [
        await api().get(`/videos/${id}/upload/parts`).set(auth),
        await api()
          .post(`/videos/${id}/upload/part-urls`)
          .set(auth)
          .send({ part_numbers: [1] }),
        await api().post(`/videos/${id}/upload/complete`).set(auth),
      ];
      const missing = await api()
        .get(`/videos/${randomUUID()}/upload/parts`)
        .set('Authorization', `Bearer ${token}`);

      for (const res of responses) {
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('VIDEO_FORBIDDEN');
      }
      expect(missing.status).toBe(404);
      expect(missing.body.error).toBe('VIDEO_NOT_FOUND');
    });
  });

  describe('POST /videos/{id}/upload/complete', () => {
    it('completes-multipart-upload-and-enqueues-processing', async () => {
      const body = await startUpload();
      const id = body.video.id;
      expect(body.upload.parts.length).toBeGreaterThanOrEqual(2);
      await putPart(body.upload.parts[0].url, PART_SIZE);
      await putPart(body.upload.parts[1].url, TWO_PART_FILE - PART_SIZE);

      const completed = await api()
        .post(`/videos/${id}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const message = await waitForMessage(
        amqp.channel,
        VIDEO_QUEUES.PROCESSING,
      );
      amqp.channel.ack(message);
      const again = await api()
        .post(`/videos/${id}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .expect(409);

      expect(completed.body.status).toBe('processing');
      expect(await storage.getObjectSize(`videos/${id}/original`)).toBe(
        TWO_PART_FILE,
      );
      expect(JSON.parse(message.content.toString())).toMatchObject({
        event: 'video.uploaded',
        video_id: id,
      });
      expect(again.body.error).toBe('VIDEO_INVALID_STATUS');
    });

    it('rejects-incomplete-upload', async () => {
      const body = await startUpload();
      await putPart(body.upload.parts[0].url, PART_SIZE);

      const res = await api()
        .post(`/videos/${body.video.id}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .expect(422);
      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: body.video.id });

      expect(res.body.error).toBe('UPLOAD_INCOMPLETE');
      expect(row.status).toBe(VideoStatus.DRAFT);
    });
  });
});
