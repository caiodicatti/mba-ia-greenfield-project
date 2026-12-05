import { registerAs } from '@nestjs/config';

export default registerAs('videoProcessing', () => ({
  maxAttempts: parseInt(process.env.WORKER_MAX_ATTEMPTS || '3', 10),
  retryDelayMs: parseInt(process.env.WORKER_RETRY_DELAY_MS || '5000', 10),
  ffmpegTimeoutMs: parseInt(
    process.env.WORKER_FFMPEG_TIMEOUT_MS || '120000',
    10,
  ),
}));
