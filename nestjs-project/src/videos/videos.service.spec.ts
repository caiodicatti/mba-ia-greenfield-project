import { QueryFailedError } from 'typeorm';
import {
  VideoNotReadyException,
  ChannelNotFoundException,
  InvalidPartNumberException,
  QueueUnavailableException,
  UploadIncompleteException,
  UploadSizeMismatchException,
  VideoFileTooLargeException,
  VideoForbiddenException,
  VideoInvalidStatusException,
  VideoNotFoundException,
} from '../common/exceptions/domain.exception';
import { MultipartUploadNotFoundError } from '../storage/storage.errors';
import type { UploadedPart } from '../storage/storage.types';
import { Video, VideoStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

const MiB = 1024 * 1024;
const PART_SIZE = 64 * MiB;
const OWNER_ID = 'owner-id';
const CHANNEL = { id: 'channel-id', user_id: OWNER_ID };

function makeVideo(overrides: Partial<Video> = {}): Video {
  return Object.assign(new Video(), {
    id: 'video-id',
    slug: 'abcdefghijk',
    channel_id: CHANNEL.id,
    channel: CHANNEL,
    title: 'Title',
    status: VideoStatus.DRAFT,
    original_file_name: 'clip.mp4',
    content_type: 'video/mp4',
    size_bytes: 100 * MiB,
    storage_key: 'videos/video-id/original',
    upload_id: 'upload-id',
    ...overrides,
  });
}

function slugCollision(): QueryFailedError {
  const err = new QueryFailedError('INSERT', [], new Error('dup')) as any;
  err.code = '23505';
  err.detail = 'Key (slug)=(abcdefghijk) already exists.';
  return err;
}

const parts = (...sizes: number[]): UploadedPart[] =>
  sizes.map((size, i) => ({ partNumber: i + 1, etag: `"e${i}"`, size }));

function setup(found: Video | null = makeVideo()) {
  const queryBuilder = {
    addSelect: jest.fn().mockReturnThis(),
    innerJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(found),
  };
  const videoRepository = {
    create: jest.fn((data: Partial<Video>) => Object.assign(new Video(), data)),
    save: jest.fn((video: Video) => Promise.resolve(video)),
    createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    findOne: jest.fn().mockResolvedValue(found),
    findOneByOrFail: jest
      .fn()
      .mockResolvedValue(
        makeVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      ),
  };
  const manager = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => Promise<unknown>) =>
      cb(manager),
    ),
  };
  const channelsService = {
    findByUserId: jest.fn().mockResolvedValue(CHANNEL),
  };
  const storage = {
    presignExpiresSeconds: 3600,
    createMultipartUpload: jest.fn().mockResolvedValue('new-upload-id'),
    presignUploadPart: jest.fn((_key: string, _uploadId: string, n: number) =>
      Promise.resolve(`https://storage/part/${n}`),
    ),
    listParts: jest.fn().mockResolvedValue(parts(PART_SIZE, 36 * MiB)),
    completeMultipartUpload: jest.fn().mockResolvedValue(undefined),
    getObjectSize: jest.fn().mockResolvedValue(null),
    presignGetObject: jest.fn().mockResolvedValue('https://storage/get'),
  };
  const publisher = {
    publishVideoUploaded: jest.fn().mockResolvedValue(undefined),
  };
  const config = { maxSizeBytes: 10 * 1024 * MiB, partSizeBytes: PART_SIZE };
  const service = new VideosService(
    videoRepository as any,
    dataSource as any,
    channelsService as any,
    storage as any,
    publisher as any,
    config,
  );
  return {
    service,
    videoRepository,
    manager,
    channelsService,
    storage,
    publisher,
  };
}

const input = {
  title: 'Title',
  fileName: 'clip.mp4',
  fileSize: 10 * 1024 * MiB,
  contentType: 'video/mp4',
};

describe('VideosService', () => {
  describe('initiateUpload', () => {
    it('should pre-register a draft video and presign every part', async () => {
      const { service, storage, videoRepository } = setup();

      const session = await service.initiateUpload(OWNER_ID, input);

      expect(session.partSize).toBe(PART_SIZE);
      expect(session.partCount).toBe(160);
      expect(session.parts).toHaveLength(160);
      expect(session.parts[159]).toEqual({
        partNumber: 160,
        url: 'https://storage/part/160',
      });
      expect(session.video.status).toBe(VideoStatus.DRAFT);
      expect(session.video.channel_id).toBe(CHANNEL.id);
      expect(session.video.slug).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(session.video.storage_key).toBe(
        `videos/${session.video.id}/original`,
      );
      expect(session.video.upload_id).toBeUndefined();
      expect(storage.createMultipartUpload).toHaveBeenCalledWith(
        session.video.storage_key,
        'video/mp4',
      );
      expect(videoRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ upload_id: 'new-upload-id' }),
      );
    });

    it('should reject a file above the configured maximum without side effects', async () => {
      const { service, storage, videoRepository } = setup();

      await expect(
        service.initiateUpload(OWNER_ID, {
          ...input,
          fileSize: 10 * 1024 * MiB + 1,
        }),
      ).rejects.toBeInstanceOf(VideoFileTooLargeException);
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.save).not.toHaveBeenCalled();
    });

    it('should propagate ChannelNotFoundException for a user without channel', async () => {
      const { service, channelsService, storage } = setup();
      channelsService.findByUserId.mockRejectedValue(
        new ChannelNotFoundException(),
      );

      await expect(
        service.initiateUpload(OWNER_ID, input),
      ).rejects.toBeInstanceOf(ChannelNotFoundException);
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('should retry with a new slug when the slug collides', async () => {
      const { service, videoRepository } = setup();
      const slugs: string[] = [];
      videoRepository.save
        .mockImplementationOnce((v: Video) => {
          slugs.push(v.slug);
          return Promise.reject(slugCollision());
        })
        .mockImplementationOnce((v: Video) => {
          slugs.push(v.slug);
          return Promise.resolve(v);
        });

      await service.initiateUpload(OWNER_ID, input);

      expect(videoRepository.save).toHaveBeenCalledTimes(2);
      expect(slugs[0]).not.toBe(slugs[1]);
    });

    it('should not retry on errors other than a slug collision', async () => {
      const { service, videoRepository } = setup();
      videoRepository.save.mockRejectedValue(new Error('db down'));

      await expect(service.initiateUpload(OWNER_ID, input)).rejects.toThrow(
        'db down',
      );
      expect(videoRepository.save).toHaveBeenCalledTimes(1);
    });

    it('should raise the part size to stay within 10,000 parts', async () => {
      const { service } = setup();
      const huge = { ...input, fileSize: 10 * 1024 * MiB };
      (service as any).config = {
        maxSizeBytes: huge.fileSize,
        partSizeBytes: 5 * MiB,
      };

      const session = await service.initiateUpload(OWNER_ID, huge);

      expect(session.partCount).toBeLessThanOrEqual(10000);
      expect(session.partSize * session.partCount).toBeGreaterThanOrEqual(
        huge.fileSize,
      );
    });
  });

  describe('ownership and status guards', () => {
    it('should throw VideoNotFoundException for an unknown id', async () => {
      const { service } = setup(null);

      await expect(
        service.listUploadedParts(OWNER_ID, 'missing'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('should throw VideoForbiddenException for another channel owner', async () => {
      const { service } = setup();

      await expect(
        service.completeUpload('someone-else', 'video-id'),
      ).rejects.toBeInstanceOf(VideoForbiddenException);
    });

    it('should throw VideoInvalidStatusException when the video is not a draft', async () => {
      const { service } = setup(
        makeVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      await expect(
        service.createPartUrls(OWNER_ID, 'video-id', [1]),
      ).rejects.toBeInstanceOf(VideoInvalidStatusException);
    });
  });

  describe('createPartUrls', () => {
    it('should presign the requested parts once each, in order', async () => {
      const { service } = setup();

      const result = await service.createPartUrls(
        OWNER_ID,
        'video-id',
        [2, 1, 2],
      );

      expect(result.parts.map((p) => p.partNumber)).toEqual([1, 2]);
      expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('should reject part numbers outside 1..part_count', async () => {
      const { service } = setup();

      await expect(
        service.createPartUrls(OWNER_ID, 'video-id', [3]),
      ).rejects.toBeInstanceOf(InvalidPartNumberException);
    });
  });

  describe('listUploadedParts', () => {
    it('should return the layout and the parts received so far', async () => {
      const { service, storage } = setup();
      storage.listParts.mockResolvedValue(parts(PART_SIZE));

      const progress = await service.listUploadedParts(OWNER_ID, 'video-id');

      expect(progress).toEqual({
        partSize: PART_SIZE,
        partCount: 2,
        parts: parts(PART_SIZE),
      });
    });
  });

  describe('completeUpload', () => {
    it('should complete the upload, move to processing and publish', async () => {
      const { service, storage, manager, publisher } = setup();

      const result = await service.completeUpload(OWNER_ID, 'video-id');

      expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
        'videos/video-id/original',
        'upload-id',
        parts(PART_SIZE, 36 * MiB),
      );
      expect(manager.update).toHaveBeenCalledWith(
        Video,
        { id: 'video-id', status: VideoStatus.DRAFT },
        { status: VideoStatus.PROCESSING, upload_id: null },
      );
      expect(publisher.publishVideoUploaded).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'video-id' }),
      );
      expect(result.status).toBe(VideoStatus.PROCESSING);
    });

    it('should reject an upload with missing parts and keep the draft', async () => {
      const { service, storage, manager } = setup();
      storage.listParts.mockResolvedValue(parts(PART_SIZE));

      await expect(
        service.completeUpload(OWNER_ID, 'video-id'),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('should reject a gap in the part numbers as incomplete', async () => {
      const { service, storage } = setup();
      storage.listParts.mockResolvedValue([
        { partNumber: 1, etag: '"a"', size: PART_SIZE },
        { partNumber: 3, etag: '"c"', size: 36 * MiB },
      ]);

      await expect(
        service.completeUpload(OWNER_ID, 'video-id'),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
    });

    it('should reject parts whose total differs from the declared size', async () => {
      const { service, storage } = setup();
      storage.listParts.mockResolvedValue(parts(PART_SIZE, 10 * MiB));

      await expect(
        service.completeUpload(OWNER_ID, 'video-id'),
      ).rejects.toBeInstanceOf(UploadSizeMismatchException);
    });

    it('should roll back to draft and answer QueueUnavailable when the publish fails', async () => {
      const { service, publisher } = setup();
      publisher.publishVideoUploaded.mockRejectedValue(new Error('no confirm'));

      await expect(
        service.completeUpload(OWNER_ID, 'video-id'),
      ).rejects.toBeInstanceOf(QueueUnavailableException);
    });

    it('should accept an upload already completed by a previous attempt', async () => {
      const { service, storage, publisher } = setup();
      storage.listParts.mockRejectedValue(
        new MultipartUploadNotFoundError('k'),
      );
      storage.getObjectSize.mockResolvedValue(100 * MiB);

      await service.completeUpload(OWNER_ID, 'video-id');

      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(publisher.publishVideoUploaded).toHaveBeenCalled();
    });

    it('should report an upload missing on the storage as incomplete', async () => {
      const { service, storage } = setup();
      storage.listParts.mockRejectedValue(
        new MultipartUploadNotFoundError('k'),
      );
      storage.getObjectSize.mockResolvedValue(null);

      await expect(
        service.completeUpload(OWNER_ID, 'video-id'),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
    });

    it('should throw VideoInvalidStatusException when a concurrent call won the transition', async () => {
      const { service, manager, publisher } = setup();
      manager.update.mockResolvedValue({ affected: 0 });

      await expect(
        service.completeUpload(OWNER_ID, 'video-id'),
      ).rejects.toBeInstanceOf(VideoInvalidStatusException);
      expect(publisher.publishVideoUploaded).not.toHaveBeenCalled();
    });
  });

  describe('public reads', () => {
    const ready = () =>
      makeVideo({
        status: VideoStatus.READY,
        upload_id: null,
        thumbnail_key: 'thumbnails/video-id.jpg',
      });

    it('should show a ready video to anonymous viewers', async () => {
      const { service, videoRepository } = setup(ready());

      const video = await service.findViewableBySlug('abcdefghijk');

      expect(video.status).toBe(VideoStatus.READY);
      expect(videoRepository.findOne).toHaveBeenCalledWith({
        where: { slug: 'abcdefghijk' },
        relations: { channel: true },
      });
    });

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.FAILED])(
      'should hide a %s video from anonymous viewers and other users',
      async (status) => {
        const { service } = setup(makeVideo({ status }));

        await expect(
          service.findViewableBySlug('abcdefghijk'),
        ).rejects.toBeInstanceOf(VideoNotFoundException);
        await expect(
          service.findViewableBySlug('abcdefghijk', 'someone-else'),
        ).rejects.toBeInstanceOf(VideoNotFoundException);
      },
    );

    it('should show a non-ready video to its owner', async () => {
      const { service } = setup(makeVideo({ status: VideoStatus.PROCESSING }));

      const video = await service.findViewableBySlug('abcdefghijk', OWNER_ID);

      expect(video.status).toBe(VideoStatus.PROCESSING);
    });

    it('should answer 404 for an unknown slug', async () => {
      const { service } = setup(null);

      await expect(
        service.findViewableBySlug('missing'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('should presign inline, attachment and thumbnail URLs for a ready video', async () => {
      const { service, storage } = setup(ready());

      await service.getStreamUrl('abcdefghijk');
      await service.getDownloadUrl('abcdefghijk');
      await service.getThumbnailUrl('abcdefghijk');

      expect(storage.presignGetObject).toHaveBeenNthCalledWith(
        1,
        'videos/video-id/original',
        { contentType: 'video/mp4' },
      );
      expect(storage.presignGetObject).toHaveBeenNthCalledWith(
        2,
        'videos/video-id/original',
        { contentType: 'video/mp4', downloadFileName: 'clip.mp4' },
      );
      expect(storage.presignGetObject).toHaveBeenNthCalledWith(
        3,
        'thumbnails/video-id.jpg',
        { contentType: 'image/jpeg' },
      );
    });

    it('should answer VideoNotReady when the owner requests a non-ready file', async () => {
      const { service, storage } = setup(
        makeVideo({ status: VideoStatus.DRAFT }),
      );

      await expect(
        service.getStreamUrl('abcdefghijk', OWNER_ID),
      ).rejects.toBeInstanceOf(VideoNotReadyException);
      expect(storage.presignGetObject).not.toHaveBeenCalled();
    });
  });
});
