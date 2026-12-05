import { randomUUID } from 'crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import type { S3Client } from '@aws-sdk/client-s3';
import storageConfig from '../config/storage.config';
import videoProcessingConfig from '../config/video-processing.config';
import { STORAGE_CLIENTS } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { deleteObjectsWithPrefix } from '../test/storage-test.helpers';
import { VideoFixtures } from '../test/video-fixtures';
import { InvalidMediaError } from './media.errors';
import { MediaProbeService } from './media-probe.service';
import { ProcessFailedError, ProcessRunner } from './process-runner';

describe('MediaProbeService (integration — FFmpeg + MinIO)', () => {
  let module: TestingModule;
  let probe: MediaProbeService;
  let storage: StorageService;
  let fixtures: VideoFixtures;
  const prefix = `test/media-${randomUUID()}/`;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoProcessingConfig],
        }),
        StorageModule,
      ],
      providers: [MediaProbeService, ProcessRunner],
    }).compile();
    probe = module.get(MediaProbeService);
    storage = module.get(StorageService);
    fixtures = await VideoFixtures.create();
  }, 30000);

  afterAll(async () => {
    await deleteObjectsWithPrefix(
      module.get<S3Client>(STORAGE_CLIENTS.INTERNAL),
      process.env.S3_BUCKET ?? 'streamtube',
      prefix,
    );
    await fixtures.cleanup();
    await module.close();
  });

  async function storeAndSign(name: string, body: Buffer): Promise<string> {
    const key = `${prefix}${name}`;
    await storage.putObject(key, body, 'video/mp4');
    return storage.presignInternalGetObject(key);
  }

  it('should read duration and metadata of a generated video through a presigned URL', async () => {
    const url = await storeAndSign(
      'valid.mp4',
      await fixtures.validVideo({ seconds: 3, width: 320, height: 240 }),
    );

    const result = await probe.probe(url);

    expect(result.durationSeconds).toBeGreaterThan(2.9);
    expect(result.durationSeconds).toBeLessThan(3.2);
    expect(result.metadata).toMatchObject({
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      frame_rate: 25,
    });
  }, 30000);

  it('should capture a JPEG thumbnail', async () => {
    const url = await storeAndSign('thumb.mp4', await fixtures.validVideo());

    const jpeg = await probe.captureThumbnail(url, 3);

    expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(jpeg.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
  }, 30000);

  it('should reject a non-video file as InvalidMediaError', async () => {
    const url = await storeAndSign(
      'invalid.mp4',
      await fixtures.invalidVideo(),
    );

    await expect(probe.probe(url)).rejects.toBeInstanceOf(InvalidMediaError);
  }, 30000);
});

describe('ProcessRunner (integration)', () => {
  const runner = new ProcessRunner();

  it('should return stdout of a successful command', async () => {
    const out = await runner.run('ffprobe', ['-version'], 10000);

    expect(out.toString()).toContain('ffprobe version');
  });

  it('should kill a command that exceeds the timeout', async () => {
    const error = await runner
      .run('sleep', ['5'], 200)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProcessFailedError);
    expect((error as ProcessFailedError).timedOut).toBe(true);
  });

  it('should report the exit code and stderr of a failing command', async () => {
    const error = await runner
      .run('ffprobe', ['-v', 'error', '/nonexistent.mp4'], 10000)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProcessFailedError);
    expect((error as ProcessFailedError).exitCode).toBe(1);
    expect((error as ProcessFailedError).stderr).toContain('No such file');
  });
});
