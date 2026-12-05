import { randomUUID } from 'crypto';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Test, TestingModule } from '@nestjs/testing';
import type { S3Client } from '@aws-sdk/client-s3';
import { DataSource } from 'typeorm';
import {
  RETRY_COUNT_HEADER,
  VIDEO_EXCHANGES,
  VIDEO_QUEUES,
  VIDEO_ROUTING_KEYS,
} from '../messaging/messaging.constants';
import type { VideoUploadedMessage } from '../messaging/messaging.types';
import { STORAGE_CLIENTS } from '../storage/storage.constants';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { purgeQueues, waitForMessage } from '../test/rabbitmq-test.helpers';
import { deleteObjectsWithPrefix } from '../test/storage-test.helpers';
import { VideoFixtures } from '../test/video-fixtures';
import { buildVideo, createChannelOwner } from '../test/video-test.factory';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { VIDEO_STORAGE_KEYS } from '../videos/videos.constants';
import { WorkerModule } from '../worker.module';
import { MediaSourceUnavailableError } from './media.errors';
import { MediaProbeService } from './media-probe.service';

const RETRY_DELAY_MS = 200;
const MAX_ATTEMPTS = 3;

describe('Video processing worker (integration — Postgres + MinIO + RabbitMQ + FFmpeg)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let amqp: AmqpConnection;
  let storage: StorageService;
  let fixtures: VideoFixtures;
  let channelId: string;
  const createdIds: string[] = [];

  beforeAll(async () => {
    process.env.WORKER_RETRY_DELAY_MS = String(RETRY_DELAY_MS);
    process.env.WORKER_MAX_ATTEMPTS = String(MAX_ATTEMPTS);
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await module.init();
    dataSource = module.get(DataSource);
    amqp = module.get(AmqpConnection);
    storage = module.get(StorageService);
    fixtures = await VideoFixtures.create();
  }, 60000);

  afterAll(async () => {
    const s3 = module.get<S3Client>(STORAGE_CLIENTS.INTERNAL);
    const bucket = process.env.S3_BUCKET ?? 'streamtube';
    for (const id of createdIds) {
      await deleteObjectsWithPrefix(s3, bucket, `videos/${id}/`);
      await deleteObjectsWithPrefix(
        s3,
        bucket,
        VIDEO_STORAGE_KEYS.thumbnail(id),
      );
    }
    await fixtures.cleanup();
    await module.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await purgeQueues(amqp.channel, Object.values(VIDEO_QUEUES));
    await cleanAllTables(dataSource);
    ({
      channel: { id: channelId },
    } = await createChannelOwner(dataSource));
  });

  async function seedProcessingVideo(body: Buffer): Promise<Video> {
    const id = randomUUID();
    createdIds.push(id);
    const video = buildVideo(channelId, {
      id,
      status: VideoStatus.PROCESSING,
      upload_id: null,
      size_bytes: body.length,
    });
    await storage.putObject(video.storage_key!, body, 'video/mp4');
    return dataSource.getRepository(Video).save(video);
  }

  async function publishUploaded(video: Video): Promise<void> {
    const message: VideoUploadedMessage = {
      event: 'video.uploaded',
      version: 1,
      video_id: video.id,
      storage_key: video.storage_key,
      occurred_at: new Date().toISOString(),
    };
    await amqp.publish(
      VIDEO_EXCHANGES.MAIN,
      VIDEO_ROUTING_KEYS.UPLOADED,
      message,
      { persistent: true, headers: { [RETRY_COUNT_HEADER]: 0 } },
    );
  }

  async function waitForStatus(
    id: string,
    statuses: VideoStatus[],
    timeoutMs = 20000,
  ): Promise<Video> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id });
      if (statuses.includes(video.status)) return video;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Video ${id} did not reach ${statuses.join('/')} in time`);
  }

  it('should process a valid video to ready with duration, metadata and thumbnail', async () => {
    const video = await seedProcessingVideo(await fixtures.validVideo());

    await publishUploaded(video);
    const ready = await waitForStatus(video.id, [VideoStatus.READY]);

    expect(ready.duration_seconds).toBeGreaterThan(2.9);
    expect(ready.metadata).toMatchObject({ width: 320, height: 240 });
    expect(ready.thumbnail_key).toBe(VIDEO_STORAGE_KEYS.thumbnail(video.id));
    expect(ready.processed_at).toBeInstanceOf(Date);
    expect(await storage.objectExists(ready.thumbnail_key!)).toBe(true);
  }, 30000);

  it('should fail an invalid file at once and dead-letter its message', async () => {
    const video = await seedProcessingVideo(await fixtures.invalidVideo());

    await publishUploaded(video);
    const failed = await waitForStatus(video.id, [VideoStatus.FAILED]);
    const dead = await waitForMessage(amqp.channel, VIDEO_QUEUES.DLQ, 5000);

    expect(failed.failure_reason).toMatch(/^Invalid video file:/);
    expect(dead.properties.headers?.[RETRY_COUNT_HEADER]).toBe(0);
    amqp.channel.ack(dead);
  }, 30000);

  it('should retry transient failures through the retry queue, then fail and dead-letter', async () => {
    const probe = jest
      .spyOn(module.get(MediaProbeService), 'probe')
      .mockRejectedValue(new MediaSourceUnavailableError('Connection refused'));
    const video = await seedProcessingVideo(await fixtures.invalidVideo(1024));

    await publishUploaded(video);
    const failed = await waitForStatus(video.id, [VideoStatus.FAILED]);
    const dead = await waitForMessage(amqp.channel, VIDEO_QUEUES.DLQ, 5000);

    expect(probe).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(failed.failure_reason).toBe(
      `Processing failed after ${MAX_ATTEMPTS} attempts: Connection refused`,
    );
    expect(dead.properties.headers?.[RETRY_COUNT_HEADER]).toBe(
      MAX_ATTEMPTS - 1,
    );
    amqp.channel.ack(dead);
  }, 30000);

  it('should leave an already processed video untouched on duplicate delivery', async () => {
    const video = await seedProcessingVideo(await fixtures.invalidVideo(1024));
    await dataSource
      .getRepository(Video)
      .update(video.id, { status: VideoStatus.READY });
    const probe = jest.spyOn(module.get(MediaProbeService), 'probe');

    await publishUploaded(video);
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const after = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(after.status).toBe(VideoStatus.READY);
    expect(probe).not.toHaveBeenCalled();
    expect(await amqp.channel.checkQueue(VIDEO_QUEUES.DLQ)).toMatchObject({
      messageCount: 0,
    });
  }, 30000);
});
