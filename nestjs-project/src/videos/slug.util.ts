import { randomBytes } from 'crypto';
import { VIDEO_SLUG } from './videos.constants';

/** Unguessable, URL-safe identifier for the video's public URL. */
export function generateVideoSlug(): string {
  return randomBytes(VIDEO_SLUG.RANDOM_BYTES).toString('base64url');
}
