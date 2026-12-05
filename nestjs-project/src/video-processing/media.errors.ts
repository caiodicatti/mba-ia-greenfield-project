/** The file is not a playable video — retrying will not help (permanent). */
export class InvalidMediaError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'InvalidMediaError';
  }
}

/** FFmpeg/ffprobe exceeded WORKER_FFMPEG_TIMEOUT_MS (transient). */
export class MediaProcessingTimeoutError extends Error {
  constructor(command: string) {
    super(`${command} exceeded the processing timeout`);
    this.name = 'MediaProcessingTimeoutError';
  }
}

/** The source could not be read (storage/network failure) — transient. */
export class MediaSourceUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'MediaSourceUnavailableError';
  }
}
