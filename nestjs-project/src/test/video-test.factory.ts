import { randomBytes, randomUUID } from 'crypto';
import type { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';

/** Persists a user + channel pair (bypassing AuthService) for video tests. */
export async function createChannelOwner(
  dataSource: DataSource,
): Promise<{ user: User; channel: Channel }> {
  const suffix = randomUUID().slice(0, 8);
  const user = await dataSource.getRepository(User).save({
    email: `owner_${suffix}@example.com`,
    password: 'hashed',
  });
  const channel = await dataSource.getRepository(Channel).save({
    name: `Channel ${suffix}`,
    nickname: `ch_${suffix}`,
    user_id: user.id,
  });
  return { user, channel };
}

export function buildVideo(
  channelId: string,
  overrides: Partial<Video> = {},
): Partial<Video> {
  const id = overrides.id ?? randomUUID();
  return {
    id,
    slug: randomBytes(8).toString('base64url'),
    channel_id: channelId,
    title: 'My video',
    status: VideoStatus.DRAFT,
    original_file_name: 'clip.mp4',
    content_type: 'video/mp4',
    size_bytes: 1024,
    storage_key: `videos/${id}/original`,
    upload_id: 'upload-id',
    ...overrides,
  };
}
