export const VIDEO_STORAGE_KEYS = {
  original: (videoId: string): string => `videos/${videoId}/original`,
  thumbnail: (videoId: string): string => `thumbnails/${videoId}.jpg`,
} as const;

export const VIDEO_SLUG = {
  /** 8 random bytes → 11 base64url characters (phase-03-videos/TD-08). */
  RANDOM_BYTES: 8,
  LENGTH: 11,
  MAX_ATTEMPTS: 5,
  COLUMN: 'slug',
} as const;

/** `video/<subtype>`, e.g. video/mp4, video/x-matroska, video/vnd.avi. */
export const VIDEO_CONTENT_TYPE_PATTERN = /^video\/[\w.+-]+$/;

export const VIDEO_TITLE_MAX_LENGTH = 100;
export const VIDEO_FILE_NAME_MAX_LENGTH = 255;

/** Max time to wait for the broker's publisher confirm before answering 503. */
export const VIDEO_PUBLISH_TIMEOUT_MS = 5000;

export const VIDEO_THUMBNAIL = {
  CONTENT_TYPE: 'image/jpeg',
} as const;

/** Keeps FFmpeg error output stored in `failure_reason` readable. */
export const VIDEO_FAILURE_REASON_MAX_LENGTH = 1000;
