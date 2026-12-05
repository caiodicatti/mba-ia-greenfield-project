import { randomUUID } from 'crypto';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import {
  RETRY_COUNT_HEADER,
  VIDEO_QUEUES,
} from '../src/messaging/messaging.constants';
import type { VideoUploadedMessage } from '../src/messaging/messaging.types';
import { S3_LIMITS, STORAGE_CLIENTS } from '../src/storage/storage.constants';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { purgeQueues, waitForMessage } from '../src/test/rabbitmq-test.helpers';
import { deleteObjectsWithPrefix } from '../src/test/storage-test.helpers';
import { VideoFixtures } from '../src/test/video-fixtures';
import { WorkerModule } from '../src/worker.module';
import {
  applyMainGlobals,
  clearThrottler,
  registerConfirmAndLogin,
} from './helpers/e2e-app';

const PART_SIZE = S3_LIMITS.MIN_PART_SIZE_BYTES;

interface UploadBody {
  video: { id: string; slug: string; status: string };
  upload: { part_count: number; parts: { part_number: number; url: string }[] };
}

describe('Videos flow: upload → processing → streaming (e2e)', () => {
  let worker: INestApplicationContext;
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let amqp: AmqpConnection;
  let fixtures: VideoFixtures;
  let token: string;
  const videoIds: string[] = [];

  beforeAll(async () => {
    process.env.UPLOAD_PART_SIZE_BYTES = String(PART_SIZE);
    // golevelup keeps its connection state static: the consumer context must
    // initialise before the API app so the worker's handlers get registered.
    const workerModule = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    worker = await workerModule.init();

    const apiModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = apiModule.createNestApplication();
    applyMainGlobals(app);
    await app.init();

    dataSource = app.get(DataSource);
    amqp = app.get(AmqpConnection);
    fixtures = await VideoFixtures.create();
  }, 60000);

  afterAll(async () => {
    const s3 = app.get<S3Client>(STORAGE_CLIENTS.INTERNAL);
    const bucket = process.env.S3_BUCKET ?? 'streamtube';
    for (const id of videoIds) {
      await deleteObjectsWithPrefix(s3, bucket, `videos/${id}/`);
      await deleteObjectsWithPrefix(s3, bucket, `thumbnails/${id}.jpg`);
    }
    await fixtures.cleanup();
    // golevelup's static connection manager keys connections by name, so the
    // API app's "default" connection replaced the worker's in it: shutdown
    // hooks close only the API one, and the worker's must be closed by hand.
    await app.close();
    await worker.get(AmqpConnection).close();
    await worker.close();
    delete process.env.UPLOAD_PART_SIZE_BYTES;
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    clearThrottler(app);
    await purgeQueues(amqp.channel, Object.values(VIDEO_QUEUES));
    token = await registerConfirmAndLogin(
      app,
      `owner_${randomUUID()}@example.com`,
    );
  });

  const api = () => request(app.getHttpServer());
  const asOwner = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  /** Client side of the upload: create → PUT each part to MinIO → complete. */
  async function uploadVideo(
    file: Buffer,
    fileName: string,
  ): Promise<UploadBody> {
    const created = await asOwner(api().post('/videos'))
      .send({
        title: 'Flow video',
        file_name: fileName,
        file_size: file.length,
        content_type: 'video/mp4',
      })
      .expect(201);
    const body = created.body as UploadBody;
    videoIds.push(body.video.id);

    for (const part of body.upload.parts) {
      const start = (part.part_number - 1) * PART_SIZE;
      const chunk = file.subarray(start, start + PART_SIZE);
      const res = await fetch(part.url, {
        method: 'PUT',
        body: new Uint8Array(chunk),
      });
      expect(res.status).toBe(200);
    }

    const completed = await asOwner(
      api().post(`/videos/${body.video.id}/upload/complete`),
    ).expect(200);
    expect(completed.body.status).toBe('processing');
    return body;
  }

  async function waitForStatus(
    slug: string,
    statuses: string[],
    timeoutMs = 30000,
  ): Promise<Record<string, unknown>> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = await asOwner(api().get(`/videos/${slug}`)).expect(200);
      if (statuses.includes(res.body.status)) return res.body;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(
      `Video ${slug} did not reach ${statuses.join('/')} in time`,
    );
  }

  it('uploads in several parts, processes and streams a valid video', async () => {
    const file = await fixtures.validVideo({
      seconds: 3,
      width: 640,
      height: 480,
      noise: true,
    });

    const { video, upload } = await uploadVideo(file, 'flow clip.mp4');
    await waitForStatus(video.slug, ['ready', 'failed']);

    // Anonymous viewer: the video is now public.
    const publicView = await api().get(`/videos/${video.slug}`).expect(200);
    expect(upload.part_count).toBeGreaterThanOrEqual(2);
    expect(publicView.body).toMatchObject({
      status: 'ready',
      size_bytes: file.length,
      metadata: { width: 640, height: 480, video_codec: 'h264' },
    });
    expect(publicView.body.duration_seconds).toBeGreaterThan(0);

    const stream = await api().get(`/videos/${video.slug}/stream`).expect(302);
    const ranged = await fetch(stream.headers.location, {
      headers: { Range: 'bytes=0-1023' },
    });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('content-range')).toBe(
      `bytes 0-1023/${file.length}`,
    );
    expect(Buffer.from(await ranged.arrayBuffer())).toEqual(
      file.subarray(0, 1024),
    );

    const download = await api()
      .get(`/videos/${video.slug}/download`)
      .expect(302);
    const downloaded = await fetch(download.headers.location);
    expect(downloaded.headers.get('content-disposition')).toBe(
      'attachment; filename="flow clip.mp4"',
    );
    // Buffer.equals: Jest's deep equality is far too slow for a multi-MB file.
    expect(Buffer.from(await downloaded.arrayBuffer()).equals(file)).toBe(true);

    const thumbnail = await api()
      .get(`/videos/${video.slug}/thumbnail`)
      .expect(302);
    const jpeg = await fetch(thumbnail.headers.location);
    expect(jpeg.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await jpeg.arrayBuffer()).subarray(0, 2)).toEqual(
      Buffer.from([0xff, 0xd8]),
    );
  }, 90000);

  it('marks an invalid file as failed and dead-letters its message', async () => {
    const file = await fixtures.invalidVideo(256 * 1024);

    const { video } = await uploadVideo(file, 'broken.mp4');
    const failed = await waitForStatus(video.slug, ['failed', 'ready']);
    const dead = await waitForMessage(amqp.channel, VIDEO_QUEUES.DLQ, 10000);
    const deadMessage = JSON.parse(
      dead.content.toString(),
    ) as VideoUploadedMessage;
    amqp.channel.ack(dead);

    expect(failed.status).toBe('failed');
    expect(failed.failure_reason).toEqual(
      expect.stringMatching(/^Invalid video file:/),
    );
    expect(deadMessage.video_id).toBe(video.id);
    expect(dead.properties.headers?.[RETRY_COUNT_HEADER]).toBe(0);
    await api().get(`/videos/${video.slug}`).expect(404);
  }, 90000);
});
