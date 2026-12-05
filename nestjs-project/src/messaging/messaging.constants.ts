export const VIDEO_EXCHANGES = {
  MAIN: 'streamtube.videos',
  DLX: 'streamtube.videos.dlx',
} as const;

export const VIDEO_QUEUES = {
  PROCESSING: 'videos.processing',
  RETRY: 'videos.processing.retry',
  DLQ: 'videos.processing.dlq',
} as const;

export const VIDEO_ROUTING_KEYS = {
  UPLOADED: 'video.uploaded',
  FAILED: 'video.processing.failed',
} as const;

/** Application-level attempt counter (see phase-03-videos/TD-03). */
export const RETRY_COUNT_HEADER = 'x-retry-count';
