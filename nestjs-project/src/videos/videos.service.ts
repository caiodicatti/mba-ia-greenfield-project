import { randomUUID } from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isUniqueViolationOnColumn } from '../common/database/pg-errors';
import {
  InvalidPartNumberException,
  QueueUnavailableException,
  UploadIncompleteException,
  UploadSizeMismatchException,
  VideoFileTooLargeException,
  VideoForbiddenException,
  VideoInvalidStatusException,
  VideoNotFoundException,
  VideoNotReadyException,
} from '../common/exceptions/domain.exception';
import videosConfig from '../config/videos.config';
import { S3_LIMITS } from '../storage/storage.constants';
import { MultipartUploadNotFoundError } from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import type { UploadedPart } from '../storage/storage.types';
import { Video, VideoStatus } from './entities/video.entity';
import { generateVideoSlug } from './slug.util';
import { VideoEventsPublisher } from './video-events.publisher';
import {
  VIDEO_FAILURE_REASON_MAX_LENGTH,
  VIDEO_SLUG,
  VIDEO_STORAGE_KEYS,
  VIDEO_THUMBNAIL,
} from './videos.constants';
import type {
  InitiateUploadInput,
  ProcessingResult,
  PresignedParts,
  UploadProgress,
  UploadSession,
} from './videos.types';

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly dataSource: DataSource,
    private readonly channelsService: ChannelsService,
    private readonly storage: StorageService,
    private readonly publisher: VideoEventsPublisher,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  /**
   * Pre-registers the video as `draft` in the caller's channel, opens the
   * multipart upload and returns presigned URLs for every part. The file
   * itself goes straight from the client to the storage.
   */
  async initiateUpload(
    userId: string,
    input: InitiateUploadInput,
  ): Promise<UploadSession> {
    if (input.fileSize > this.config.maxSizeBytes) {
      throw new VideoFileTooLargeException();
    }
    const channel = await this.channelsService.findByUserId(userId);

    const id = randomUUID();
    const storageKey = VIDEO_STORAGE_KEYS.original(id);
    const uploadId = await this.storage.createMultipartUpload(
      storageKey,
      input.contentType,
    );
    const video = await this.saveWithUniqueSlug(
      this.videoRepository.create({
        id,
        channel_id: channel.id,
        title: input.title,
        status: VideoStatus.DRAFT,
        original_file_name: input.fileName,
        content_type: input.contentType,
        size_bytes: input.fileSize,
        storage_key: storageKey,
        upload_id: uploadId,
      }),
    );

    const { partSize, partCount } = this.partLayout(input.fileSize);
    const partNumbers = Array.from({ length: partCount }, (_, i) => i + 1);
    const presigned = await this.presignParts(
      storageKey,
      uploadId,
      partNumbers,
    );
    return {
      video: this.withoutUploadId(video),
      partSize,
      partCount,
      ...presigned,
    };
  }

  /** Re-issues URLs for specific parts (expired URLs, resumed uploads). */
  async createPartUrls(
    userId: string,
    videoId: string,
    partNumbers: number[],
  ): Promise<PresignedParts> {
    const video = await this.findDraftOwnedBy(userId, videoId);
    const { partCount } = this.partLayout(video.size_bytes);
    const unique = [...new Set(partNumbers)].sort((a, b) => a - b);
    if (unique.some((n) => n < 1 || n > partCount)) {
      throw new InvalidPartNumberException();
    }
    return this.presignParts(video.storage_key, video.upload_id!, unique);
  }

  /** Parts already received by the storage — lets the client resume. */
  async listUploadedParts(
    userId: string,
    videoId: string,
  ): Promise<UploadProgress> {
    const video = await this.findDraftOwnedBy(userId, videoId);
    const parts = await this.listPartsOrIncomplete(video);
    return { ...this.partLayout(video.size_bytes), parts };
  }

  /**
   * Completes the multipart upload and enqueues processing
   * (ordering per phase-03-videos/TD-10 revision): validate parts → complete
   * on the storage → in one transaction move to `processing` and publish,
   * awaiting the broker confirm. A failed publish rolls the status back, so
   * the call can be retried safely.
   */
  async completeUpload(userId: string, videoId: string): Promise<Video> {
    const video = await this.findDraftOwnedBy(userId, videoId);
    try {
      const parts = await this.storage.listParts(
        video.storage_key,
        video.upload_id!,
      );
      this.assertPartsCoverFile(parts, video.size_bytes);
      await this.storage.completeMultipartUpload(
        video.storage_key,
        video.upload_id!,
        parts,
      );
    } catch (error) {
      if (!(error instanceof MultipartUploadNotFoundError)) throw error;
      // A previous attempt already completed the upload (and then failed to
      // enqueue); accept it if the stored object has the declared size.
      await this.assertStoredObjectMatches(video);
    }

    await this.dataSource.transaction(async (manager) => {
      const { affected } = await manager.update(
        Video,
        { id: video.id, status: VideoStatus.DRAFT },
        { status: VideoStatus.PROCESSING, upload_id: null },
      );
      if (!affected) {
        throw new VideoInvalidStatusException();
      }
      try {
        await this.publisher.publishVideoUploaded(video);
      } catch {
        throw new QueueUnavailableException();
      }
    });

    return this.videoRepository.findOneByOrFail({ id: video.id });
  }

  /**
   * Public read by slug: `ready` videos are visible to everyone; any other
   * status only to the channel owner (optional auth). Hidden videos answer
   * 404 so their existence is not disclosed (phase-03-videos/TD-12).
   */
  async findViewableBySlug(
    slug: string,
    viewerUserId?: string,
  ): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { slug },
      relations: { channel: true },
    });
    const visible =
      video !== null &&
      (video.status === VideoStatus.READY ||
        (viewerUserId !== undefined && video.channel.user_id === viewerUserId));
    if (!visible) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  /** Presigned inline URL; the storage serves Range requests (206). */
  async getStreamUrl(slug: string, viewerUserId?: string): Promise<string> {
    const video = await this.findPlayable(slug, viewerUserId);
    return this.storage.presignGetObject(video.storage_key, {
      contentType: video.content_type,
    });
  }

  /** Presigned URL served as an attachment with the original file name. */
  async getDownloadUrl(slug: string, viewerUserId?: string): Promise<string> {
    const video = await this.findPlayable(slug, viewerUserId);
    return this.storage.presignGetObject(video.storage_key, {
      contentType: video.content_type,
      downloadFileName: video.original_file_name,
    });
  }

  async getThumbnailUrl(slug: string, viewerUserId?: string): Promise<string> {
    const video = await this.findPlayable(slug, viewerUserId);
    if (!video.thumbnail_key) {
      throw new VideoNotFoundException();
    }
    return this.storage.presignGetObject(video.thumbnail_key, {
      contentType: VIDEO_THUMBNAIL.CONTENT_TYPE,
    });
  }

  private async findPlayable(
    slug: string,
    viewerUserId?: string,
  ): Promise<Video> {
    const video = await this.findViewableBySlug(slug, viewerUserId);
    if (video.status !== VideoStatus.READY) {
      throw new VideoNotReadyException();
    }
    return video;
  }

  /**
   * Worker: the video referenced by a `video.uploaded` message, if any.
   * `completeUpload` publishes inside its transaction (TD-10), so the message
   * can arrive before the commit; the locking read (FOR SHARE) waits for the
   * API's row lock and then returns the committed status.
   */
  async findForProcessing(videoId: string): Promise<Video | null> {
    return this.dataSource.transaction((manager) =>
      manager.findOne(Video, {
        where: { id: videoId },
        lock: { mode: 'pessimistic_read' },
      }),
    );
  }

  /**
   * Worker: `processing -> ready`. Returns false when the video is no longer
   * processing (duplicate delivery), leaving it untouched.
   */
  async markReady(videoId: string, result: ProcessingResult): Promise<boolean> {
    const { affected } = await this.videoRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        duration_seconds: result.durationSeconds,
        metadata: result.metadata,
        thumbnail_key: result.thumbnailKey,
        failure_reason: null,
        processed_at: new Date(),
      },
    );
    return Boolean(affected);
  }

  /** Worker: `processing -> failed` with the reason shown to the owner. */
  async markFailed(videoId: string, reason: string): Promise<boolean> {
    const { affected } = await this.videoRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.FAILED,
        failure_reason: reason.slice(0, VIDEO_FAILURE_REASON_MAX_LENGTH),
        processed_at: new Date(),
      },
    );
    return Boolean(affected);
  }

  private async saveWithUniqueSlug(video: Video): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      video.slug = generateVideoSlug();
      try {
        return await this.videoRepository.save(video);
      } catch (error) {
        const retry =
          isUniqueViolationOnColumn(error, VIDEO_SLUG.COLUMN) &&
          attempt < VIDEO_SLUG.MAX_ATTEMPTS;
        if (!retry) throw error;
      }
    }
  }

  private async findDraftOwnedBy(
    userId: string,
    videoId: string,
  ): Promise<Video> {
    const video = await this.videoRepository
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .innerJoinAndSelect('video.channel', 'channel')
      .where('video.id = :videoId', { videoId })
      .getOne();
    if (!video) {
      throw new VideoNotFoundException();
    }
    if (video.channel.user_id !== userId) {
      throw new VideoForbiddenException();
    }
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new VideoInvalidStatusException();
    }
    return video;
  }

  private async listPartsOrIncomplete(video: Video): Promise<UploadedPart[]> {
    try {
      return await this.storage.listParts(video.storage_key, video.upload_id!);
    } catch (error) {
      if (error instanceof MultipartUploadNotFoundError) {
        // Upload expired/aborted on the storage, or already completed there.
        return [];
      }
      throw error;
    }
  }

  private assertPartsCoverFile(parts: UploadedPart[], sizeBytes: number): void {
    const { partSize, partCount } = this.partLayout(sizeBytes);
    const contiguous = parts.every((p, i) => p.partNumber === i + 1);
    if (!contiguous || parts.length < partCount) {
      throw new UploadIncompleteException();
    }
    const uploaded = parts.reduce((sum, p) => sum + p.size, 0);
    // Every part but the last must have the agreed size (the storage rejects
    // non-final parts under 5 MiB, and a different layout means a different file).
    const layoutMatches = parts.slice(0, -1).every((p) => p.size === partSize);
    if (parts.length > partCount || uploaded !== sizeBytes || !layoutMatches) {
      throw new UploadSizeMismatchException();
    }
  }

  private async assertStoredObjectMatches(video: Video): Promise<void> {
    const size = await this.storage.getObjectSize(video.storage_key);
    if (size === null) {
      throw new UploadIncompleteException();
    }
    if (size !== video.size_bytes) {
      throw new UploadSizeMismatchException();
    }
  }

  /**
   * Part size from config, raised when needed to stay within the S3 limit of
   * 10,000 parts (only matters if VIDEO_MAX_SIZE_BYTES is raised a lot).
   */
  private partLayout(sizeBytes: number): {
    partSize: number;
    partCount: number;
  } {
    const partSize = Math.max(
      this.config.partSizeBytes,
      Math.ceil(sizeBytes / S3_LIMITS.MAX_PARTS),
    );
    return {
      partSize,
      partCount: Math.max(1, Math.ceil(sizeBytes / partSize)),
    };
  }

  private async presignParts(
    storageKey: string,
    uploadId: string,
    partNumbers: number[],
  ): Promise<PresignedParts> {
    const expiresAt = new Date(
      Date.now() + this.storage.presignExpiresSeconds * 1000,
    );
    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storage.presignUploadPart(
          storageKey,
          uploadId,
          partNumber,
        ),
      })),
    );
    return { parts, expiresAt };
  }

  private withoutUploadId(video: Video): Video {
    const copy = this.videoRepository.create({ ...video });
    delete (copy as Partial<Video>).upload_id;
    return copy;
  }
}
