import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { S3Client } from '@aws-sdk/client-s3';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { QueueUnavailableException } from '../common/exceptions/domain.exception';
import rabbitmqConfig from '../config/rabbitmq.config';
import storageConfig from '../config/storage.config';
import videosConfig from '../config/videos.config';
import { VIDEO_QUEUES } from '../messaging/messaging.constants';
import type { VideoUploadedMessage } from '../messaging/messaging.types';
import { S3_LIMITS, STORAGE_CLIENTS } from '../storage/storage.constants';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { purgeQueues, waitForMessage } from '../test/rabbitmq-test.helpers';
import { deleteObjectsWithPrefix } from '../test/storage-test.helpers';
import { createChannelOwner } from '../test/video-test.factory';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoEventsPublisher } from './video-events.publisher';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const PART_SIZE = S3_LIMITS.MIN_PART_SIZE_BYTES;
const FILE_SIZE = PART_SIZE + 1000;

describe('VideosService (integration — Postgres, MinIO, RabbitMQ)', () => {
  let module: TestingModule;
  let service: VideosService;
  let dataSource: DataSource;
  let amqp: AmqpConnection;
  let storage: StorageService;
  let s3: S3Client;
  let ownerId: string;
  const createdVideoIds: string[] = [];

  beforeAll(async () => {
    process.env.UPLOAD_PART_SIZE_BYTES = String(PART_SIZE);
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [videosConfig, storageConfig, rabbitmqConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    await module.init();
    service = module.get(VideosService);
    dataSource = module.get(DataSource);
    amqp = module.get(AmqpConnection);
    storage = module.get(StorageService);
    s3 = module.get(STORAGE_CLIENTS.INTERNAL);
  });

  afterAll(async () => {
    for (const id of createdVideoIds) {
      await deleteObjectsWithPrefix(
        s3,
        process.env.S3_BUCKET ?? 'streamtube',
        `videos/${id}/`,
      );
    }
    await module.close();
    delete process.env.UPLOAD_PART_SIZE_BYTES;
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await purgeQueues(amqp.channel, [VIDEO_QUEUES.PROCESSING]);
    ownerId = (await createChannelOwner(dataSource)).user.id;
  });

  async function startUploadAndSendParts(): Promise<Video> {
    const session = await service.initiateUpload(ownerId, {
      title: 'Integration video',
      fileName: 'clip.mp4',
      fileSize: FILE_SIZE,
      contentType: 'video/mp4',
    });
    createdVideoIds.push(session.video.id);
    const bodies = [Buffer.alloc(PART_SIZE, 7), Buffer.alloc(1000, 8)];
    for (const [i, part] of session.parts.entries()) {
      const response = await fetch(part.url, {
        method: 'PUT',
        body: new Uint8Array(bodies[i]),
      });
      expect(response.status).toBe(200);
    }
    return session.video;
  }

  it('should pre-register a draft with an open multipart upload', async () => {
    const session = await service.initiateUpload(ownerId, {
      title: 'Draft',
      fileName: 'clip.mp4',
      fileSize: FILE_SIZE,
      contentType: 'video/mp4',
    });
    createdVideoIds.push(session.video.id);

    const row = await dataSource
      .getRepository(Video)
      .createQueryBuilder('v')
      .addSelect('v.upload_id')
      .where('v.id = :id', { id: session.video.id })
      .getOneOrFail();

    expect(session.partCount).toBe(2);
    expect(row.status).toBe(VideoStatus.DRAFT);
    expect(row.upload_id).toEqual(expect.any(String));
    expect(await service.listUploadedParts(ownerId, row.id)).toEqual({
      partSize: PART_SIZE,
      partCount: 2,
      parts: [],
    });
  });

  it('should complete a two-part upload, move to processing and enqueue video.uploaded', async () => {
    const draft = await startUploadAndSendParts();

    const result = await service.completeUpload(ownerId, draft.id);
    const message = await waitForMessage(amqp.channel, VIDEO_QUEUES.PROCESSING);
    amqp.channel.ack(message);
    const payload = JSON.parse(
      message.content.toString(),
    ) as VideoUploadedMessage;

    expect(result.status).toBe(VideoStatus.PROCESSING);
    expect(await storage.getObjectSize(draft.storage_key)).toBe(FILE_SIZE);
    expect(payload).toMatchObject({
      event: 'video.uploaded',
      version: 1,
      video_id: draft.id,
      storage_key: draft.storage_key,
    });
    expect(message.properties.messageId).toBe(draft.id);
    expect(message.properties.headers?.['x-retry-count']).toBe(0);
  });

  it('should roll back to draft when the publish fails and succeed on retry', async () => {
    const draft = await startUploadAndSendParts();
    const publisher = module.get(VideoEventsPublisher);
    jest
      .spyOn(publisher, 'publishVideoUploaded')
      .mockRejectedValueOnce(new Error('broker unavailable'));

    await expect(
      service.completeUpload(ownerId, draft.id),
    ).rejects.toBeInstanceOf(QueueUnavailableException);
    const afterFailure = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: draft.id });

    const retried = await service.completeUpload(ownerId, draft.id);
    const message = await waitForMessage(amqp.channel, VIDEO_QUEUES.PROCESSING);
    amqp.channel.ack(message);

    expect(afterFailure.status).toBe(VideoStatus.DRAFT);
    expect(retried.status).toBe(VideoStatus.PROCESSING);
  });
});
