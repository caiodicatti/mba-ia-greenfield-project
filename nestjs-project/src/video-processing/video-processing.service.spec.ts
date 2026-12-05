import { Test } from '@nestjs/testing';
import videoProcessingConfig from '../config/video-processing.config';
import type { VideoUploadedMessage } from '../messaging/messaging.types';
import { StorageService } from '../storage/storage.service';
import { VideoStatus } from '../videos/entities/video.entity';
import { VideosService } from '../videos/videos.service';
import { InvalidMediaError, MediaProcessingTimeoutError } from './media.errors';
import { MediaProbeService } from './media-probe.service';
import {
  ProcessingOutcome,
  VideoProcessingService,
} from './video-processing.service';
import { VideoRetryPublisher } from './video-retry.publisher';

const VIDEO_ID = '7d6f4a0e-1111-4c2b-9f00-000000000001';
const MESSAGE: VideoUploadedMessage = {
  event: 'video.uploaded',
  version: 1,
  video_id: VIDEO_ID,
  storage_key: `videos/${VIDEO_ID}/original`,
  occurred_at: '2026-12-05T00:00:00.000Z',
};
const PROBE = {
  durationSeconds: 3,
  metadata: {
    format_name: 'mp4',
    bit_rate: 1000,
    width: 320,
    height: 240,
    video_codec: 'h264',
    audio_codec: 'aac',
    frame_rate: 25,
  },
};

describe('VideoProcessingService', () => {
  async function setup(status: VideoStatus | null = VideoStatus.PROCESSING) {
    const videos = {
      findForProcessing: jest
        .fn()
        .mockResolvedValue(
          status === null
            ? null
            : { id: VIDEO_ID, status, storage_key: MESSAGE.storage_key },
        ),
      markReady: jest.fn().mockResolvedValue(true),
      markFailed: jest.fn().mockResolvedValue(true),
    };
    const storage = {
      presignInternalGetObject: jest.fn().mockResolvedValue('http://minio/x'),
      putObject: jest.fn().mockResolvedValue(undefined),
    };
    const media = {
      probe: jest.fn().mockResolvedValue(PROBE),
      captureThumbnail: jest.fn().mockResolvedValue(Buffer.from([0xff, 0xd8])),
    };
    const retryPublisher = { scheduleRetry: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: VideosService, useValue: videos },
        { provide: StorageService, useValue: storage },
        { provide: MediaProbeService, useValue: media },
        { provide: VideoRetryPublisher, useValue: retryPublisher },
        {
          provide: videoProcessingConfig.KEY,
          useValue: { maxAttempts: 3, retryDelayMs: 10, ffmpegTimeoutMs: 1000 },
        },
      ],
    }).compile();
    return {
      service: module.get(VideoProcessingService),
      videos,
      storage,
      media,
      retryPublisher,
    };
  }

  it('should probe, store the thumbnail and mark the video ready', async () => {
    const { service, videos, storage, media } = await setup();

    const outcome = await service.process(MESSAGE, 0);

    expect(outcome).toBe(ProcessingOutcome.ACK);
    expect(media.captureThumbnail).toHaveBeenCalledWith('http://minio/x', 3);
    expect(storage.putObject).toHaveBeenCalledWith(
      `thumbnails/${VIDEO_ID}.jpg`,
      expect.any(Buffer),
      'image/jpeg',
    );
    expect(videos.markReady).toHaveBeenCalledWith(VIDEO_ID, {
      ...PROBE,
      thumbnailKey: `thumbnails/${VIDEO_ID}.jpg`,
    });
  });

  it('should dead-letter a message whose video does not exist', async () => {
    const { service, media } = await setup(null);

    expect(await service.process(MESSAGE, 0)).toBe(
      ProcessingOutcome.DEAD_LETTER,
    );
    expect(media.probe).not.toHaveBeenCalled();
  });

  it.each([VideoStatus.READY, VideoStatus.FAILED, VideoStatus.DRAFT])(
    'should acknowledge a duplicate delivery for a %s video without processing',
    async (status) => {
      const { service, media } = await setup(status);

      expect(await service.process(MESSAGE, 0)).toBe(ProcessingOutcome.ACK);
      expect(media.probe).not.toHaveBeenCalled();
    },
  );

  it('should fail invalid media immediately without retrying', async () => {
    const { service, media, videos, retryPublisher } = await setup();
    media.probe.mockRejectedValue(new InvalidMediaError('no video stream'));

    const outcome = await service.process(MESSAGE, 0);

    expect(outcome).toBe(ProcessingOutcome.DEAD_LETTER);
    expect(videos.markFailed).toHaveBeenCalledWith(
      VIDEO_ID,
      'Invalid video file: no video stream',
    );
    expect(retryPublisher.scheduleRetry).not.toHaveBeenCalled();
  });

  it('should schedule a retry for a transient failure below the attempt limit', async () => {
    const { service, media, videos, retryPublisher } = await setup();
    media.probe.mockRejectedValue(new MediaProcessingTimeoutError('ffprobe'));

    const outcome = await service.process(MESSAGE, 1);

    expect(outcome).toBe(ProcessingOutcome.ACK);
    expect(retryPublisher.scheduleRetry).toHaveBeenCalledWith(MESSAGE, 2);
    expect(videos.markFailed).not.toHaveBeenCalled();
  });

  it('should mark failed and dead-letter on the last attempt', async () => {
    const { service, media, videos, retryPublisher } = await setup();
    media.probe.mockRejectedValue(new MediaProcessingTimeoutError('ffprobe'));

    const outcome = await service.process(MESSAGE, 2);

    expect(outcome).toBe(ProcessingOutcome.DEAD_LETTER);
    expect(retryPublisher.scheduleRetry).not.toHaveBeenCalled();
    expect(videos.markFailed).toHaveBeenCalledWith(
      VIDEO_ID,
      'Processing failed after 3 attempts: ffprobe exceeded the processing timeout',
    );
  });
});
