import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import videoProcessingConfig from '../config/video-processing.config';
import type { VideoMetadata } from '../videos/entities/video.entity';
import {
  InvalidMediaError,
  MediaProcessingTimeoutError,
  MediaSourceUnavailableError,
} from './media.errors';
import { ProcessFailedError, ProcessRunner } from './process-runner';

export const MEDIA_BINARIES = { FFPROBE: 'ffprobe', FFMPEG: 'ffmpeg' } as const;

/** Thumbnail frame: 10% into the video, never later than 5 s. */
const THUMBNAIL = { MAX_OFFSET_SECONDS: 5, OFFSET_RATIO: 0.1, MAX_WIDTH: 1280 };

/** stderr fragments of FFmpeg's HTTP/TCP layer: the source, not the media, failed. */
const SOURCE_FAILURE_PATTERN =
  /Connection refused|Connection timed out|Server returned 5\d\d|Network is unreachable|Name or service not known|Temporary failure in name resolution|I\/O error/i;

export interface ProbeResult {
  durationSeconds: number;
  metadata: VideoMetadata;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  duration?: string;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; format_name?: string; bit_rate?: string };
}

@Injectable()
export class MediaProbeService {
  constructor(
    private readonly runner: ProcessRunner,
    @Inject(videoProcessingConfig.KEY)
    private readonly config: ConfigType<typeof videoProcessingConfig>,
  ) {}

  /** Duration and technical metadata, read with ffprobe from `url`. */
  async probe(url: string): Promise<ProbeResult> {
    const stdout = await this.exec(MEDIA_BINARIES.FFPROBE, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      url,
    ]);
    return parseProbeOutput(stdout.toString('utf8'));
  }

  /** One JPEG frame (width ≤ 1280 px), returned as bytes. */
  async captureThumbnail(
    url: string,
    durationSeconds: number,
  ): Promise<Buffer> {
    const offset = thumbnailOffset(durationSeconds);
    const jpeg = await this.exec(MEDIA_BINARIES.FFMPEG, [
      '-v',
      'error',
      '-ss',
      offset.toFixed(3),
      '-i',
      url,
      '-frames:v',
      '1',
      '-vf',
      `scale='min(${THUMBNAIL.MAX_WIDTH},iw)':-2`,
      '-f',
      'image2',
      '-c:v',
      'mjpeg',
      'pipe:1',
    ]);
    if (jpeg.length === 0) {
      throw new InvalidMediaError(
        'No frame could be extracted for the thumbnail',
      );
    }
    return jpeg;
  }

  private async exec(command: string, args: string[]): Promise<Buffer> {
    try {
      return await this.runner.run(command, args, this.config.ffmpegTimeoutMs);
    } catch (error) {
      throw classifyFailure(error);
    }
  }
}

export function thumbnailOffset(durationSeconds: number): number {
  return Math.min(
    THUMBNAIL.MAX_OFFSET_SECONDS,
    durationSeconds * THUMBNAIL.OFFSET_RATIO,
  );
}

export function classifyFailure(error: unknown): Error {
  if (!(error instanceof ProcessFailedError)) {
    return error instanceof Error ? error : new Error(String(error));
  }
  if (error.timedOut) {
    return new MediaProcessingTimeoutError(error.command);
  }
  if (error.exitCode === null) {
    // Spawn failure (e.g. binary missing): an environment problem, not the file.
    return error;
  }
  if (SOURCE_FAILURE_PATTERN.test(error.stderr)) {
    return new MediaSourceUnavailableError(error.message);
  }
  return new InvalidMediaError(error.message);
}

export function parseProbeOutput(json: string): ProbeResult {
  let output: FfprobeOutput;
  try {
    output = JSON.parse(json) as FfprobeOutput;
  } catch {
    throw new InvalidMediaError('ffprobe returned unreadable output');
  }
  const streams = output.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  if (!video) {
    throw new InvalidMediaError('The file has no video stream');
  }
  const durationSeconds = toNumber(output.format?.duration ?? video.duration);
  if (durationSeconds === null || durationSeconds <= 0) {
    throw new InvalidMediaError('The video has no measurable duration');
  }
  return {
    durationSeconds: Math.round(durationSeconds * 1000) / 1000,
    metadata: {
      format_name: output.format?.format_name ?? null,
      bit_rate: toNumber(output.format?.bit_rate),
      width: video.width ?? null,
      height: video.height ?? null,
      video_codec: video.codec_name ?? null,
      audio_codec: audio?.codec_name ?? null,
      frame_rate: parseFrameRate(video.avg_frame_rate),
    },
  };
}

function toNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** "30000/1001" → 29.97 */
function parseFrameRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [num, den] = rate.split('/').map(Number);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  return Math.round((num / den) * 100) / 100;
}
