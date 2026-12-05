import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import videoProcessingConfig from '../config/video-processing.config';
import type { VideoUploadedMessage } from '../messaging/messaging.types';
import { StorageService } from '../storage/storage.service';
import { VideoStatus } from '../videos/entities/video.entity';
import {
  VIDEO_STORAGE_KEYS,
  VIDEO_THUMBNAIL,
} from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { InvalidMediaError } from './media.errors';
import { MediaProbeService } from './media-probe.service';
import { VideoRetryPublisher } from './video-retry.publisher';

export enum ProcessingOutcome {
  /** Done (processed, duplicate, or retry scheduled) — acknowledge. */
  ACK = 'ack',
  /** Give up — reject without requeue so the broker routes it to the DLQ. */
  DEAD_LETTER = 'dead-letter',
}

/**
 * Orchestrates one processing attempt: probe → thumbnail → `ready`.
 * Invalid media fails immediately; transient errors are retried through the
 * TTL retry queue until WORKER_MAX_ATTEMPTS, then the video is marked
 * `failed` and the message dead-lettered (phase-03-videos/TD-03, TD-07, TD-10).
 */
@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    private readonly videos: VideosService,
    private readonly storage: StorageService,
    private readonly media: MediaProbeService,
    private readonly retryPublisher: VideoRetryPublisher,
    @Inject(videoProcessingConfig.KEY)
    private readonly config: ConfigType<typeof videoProcessingConfig>,
  ) {}

  async process(
    message: VideoUploadedMessage,
    retryCount: number,
  ): Promise<ProcessingOutcome> {
    const videoId = message.video_id;
    const video = await this.videos.findForProcessing(videoId);
    if (!video) {
      this.logger.warn(`Video ${videoId} not found; dead-lettering message`);
      return ProcessingOutcome.DEAD_LETTER;
    }
    if (video.status !== VideoStatus.PROCESSING) {
      this.logger.log(
        `Video ${videoId} is ${video.status}; ignoring duplicate delivery`,
      );
      return ProcessingOutcome.ACK;
    }

    try {
      const source = await this.storage.presignInternalGetObject(
        video.storage_key,
      );
      const { durationSeconds, metadata } = await this.media.probe(source);
      const thumbnail = await this.media.captureThumbnail(
        source,
        durationSeconds,
      );
      const thumbnailKey = VIDEO_STORAGE_KEYS.thumbnail(videoId);
      await this.storage.putObject(
        thumbnailKey,
        thumbnail,
        VIDEO_THUMBNAIL.CONTENT_TYPE,
      );
      await this.videos.markReady(videoId, {
        durationSeconds,
        metadata,
        thumbnailKey,
      });
      this.logger.log(`Video ${videoId} is ready (${durationSeconds}s)`);
      return ProcessingOutcome.ACK;
    } catch (error) {
      return this.handleFailure(message, retryCount, error);
    }
  }

  private async handleFailure(
    message: VideoUploadedMessage,
    retryCount: number,
    error: unknown,
  ): Promise<ProcessingOutcome> {
    const videoId = message.video_id;
    const reason = error instanceof Error ? error.message : String(error);

    if (error instanceof InvalidMediaError) {
      this.logger.warn(`Video ${videoId} is not a valid video: ${reason}`);
      await this.videos.markFailed(videoId, `Invalid video file: ${reason}`);
      return ProcessingOutcome.DEAD_LETTER;
    }

    const attempt = retryCount + 1;
    if (attempt < this.config.maxAttempts) {
      this.logger.warn(
        `Video ${videoId} attempt ${attempt}/${this.config.maxAttempts} failed (${reason}); retrying`,
      );
      await this.retryPublisher.scheduleRetry(message, attempt);
      return ProcessingOutcome.ACK;
    }

    this.logger.error(
      `Video ${videoId} failed after ${attempt} attempts: ${reason}`,
    );
    await this.videos.markFailed(
      videoId,
      `Processing failed after ${attempt} attempts: ${reason}`,
    );
    return ProcessingOutcome.DEAD_LETTER;
  }
}
