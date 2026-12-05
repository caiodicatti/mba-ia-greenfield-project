import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { buildVideo, createChannelOwner } from '../../test/video-test.factory';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    ({ channel } = await createChannelOwner(dataSource));
  });

  it('should default status to draft', async () => {
    const video = buildVideo(channel.id);
    delete video.status;
    const saved = await videoRepository.save(video);

    const found = await videoRepository.findOneByOrFail({ id: saved.id });

    expect(found.status).toBe(VideoStatus.DRAFT);
  });

  it('should enforce a unique slug', async () => {
    await videoRepository.save(buildVideo(channel.id, { slug: 'sameSlug123' }));

    await expect(
      videoRepository.save(buildVideo(channel.id, { slug: 'sameSlug123' })),
    ).rejects.toBeInstanceOf(QueryFailedError);
  });

  it('should delete videos when their channel is deleted', async () => {
    const saved = await videoRepository.save(buildVideo(channel.id));

    await dataSource.getRepository(Channel).delete({ id: channel.id });

    expect(await videoRepository.findOneBy({ id: saved.id })).toBeNull();
  });

  it('should round-trip sizes above 2^31, durations and jsonb metadata as numbers/objects', async () => {
    const metadata = {
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      bit_rate: 1200000,
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
      frame_rate: 29.97,
    };
    const saved = await videoRepository.save(
      buildVideo(channel.id, {
        size_bytes: 10737418240,
        duration_seconds: 125.375,
        metadata,
      }),
    );

    const found = await videoRepository.findOneByOrFail({ id: saved.id });

    expect(found.size_bytes).toBe(10737418240);
    expect(found.duration_seconds).toBe(125.375);
    expect(found.metadata).toEqual(metadata);
  });

  it('should exclude upload_id from default selects', async () => {
    const saved = await videoRepository.save(
      buildVideo(channel.id, { upload_id: 'secret-upload' }),
    );

    const byDefault = await videoRepository.findOneByOrFail({ id: saved.id });
    const explicit = await videoRepository
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .where('video.id = :id', { id: saved.id })
      .getOneOrFail();

    expect(byDefault.upload_id).toBeUndefined();
    expect(explicit.upload_id).toBe('secret-upload');
  });
});
