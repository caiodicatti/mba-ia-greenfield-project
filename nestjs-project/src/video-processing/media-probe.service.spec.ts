import {
  InvalidMediaError,
  MediaProcessingTimeoutError,
  MediaSourceUnavailableError,
} from './media.errors';
import {
  MediaProbeService,
  classifyFailure,
  parseProbeOutput,
  thumbnailOffset,
} from './media-probe.service';
import { ProcessFailedError } from './process-runner';

const FFPROBE_OUTPUT = JSON.stringify({
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1920,
      height: 1080,
      avg_frame_rate: '30000/1001',
    },
    { codec_type: 'audio', codec_name: 'aac' },
  ],
  format: {
    duration: '125.3754',
    format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
    bit_rate: '1200000',
  },
});

describe('MediaProbeService', () => {
  const runner = { run: jest.fn() };
  const service = new MediaProbeService(runner as any, {
    maxAttempts: 3,
    retryDelayMs: 0,
    ffmpegTimeoutMs: 1234,
  });

  beforeEach(() => runner.run.mockReset());

  describe('parseProbeOutput', () => {
    it('should extract duration and metadata', () => {
      expect(parseProbeOutput(FFPROBE_OUTPUT)).toEqual({
        durationSeconds: 125.375,
        metadata: {
          format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
          bit_rate: 1200000,
          width: 1920,
          height: 1080,
          video_codec: 'h264',
          audio_codec: 'aac',
          frame_rate: 29.97,
        },
      });
    });

    it('should reject files without a video stream', () => {
      const audioOnly = JSON.stringify({
        streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
        format: { duration: '10' },
      });

      expect(() => parseProbeOutput(audioOnly)).toThrow(InvalidMediaError);
    });

    it('should reject videos without a positive duration', () => {
      const noDuration = JSON.stringify({
        streams: [{ codec_type: 'video', codec_name: 'h264' }],
        format: { duration: 'N/A' },
      });

      expect(() => parseProbeOutput(noDuration)).toThrow(InvalidMediaError);
    });

    it('should reject unreadable output', () => {
      expect(() => parseProbeOutput('not json')).toThrow(InvalidMediaError);
    });
  });

  describe('thumbnailOffset', () => {
    it('should pick 10% of the duration, capped at 5 seconds', () => {
      expect(thumbnailOffset(3)).toBeCloseTo(0.3);
      expect(thumbnailOffset(30)).toBe(3);
      expect(thumbnailOffset(3600)).toBe(5);
    });
  });

  describe('classifyFailure', () => {
    it('should map a timeout to MediaProcessingTimeoutError', () => {
      const error = new ProcessFailedError('ffprobe', null, true, '');

      expect(classifyFailure(error)).toBeInstanceOf(
        MediaProcessingTimeoutError,
      );
    });

    it('should map network failures to MediaSourceUnavailableError', () => {
      const error = new ProcessFailedError(
        'ffprobe',
        1,
        false,
        'http://minio:9000/x: Connection refused',
      );

      expect(classifyFailure(error)).toBeInstanceOf(
        MediaSourceUnavailableError,
      );
    });

    it('should map other non-zero exits to InvalidMediaError', () => {
      const error = new ProcessFailedError(
        'ffprobe',
        1,
        false,
        'Invalid data found when processing input',
      );

      expect(classifyFailure(error)).toBeInstanceOf(InvalidMediaError);
    });

    it('should keep spawn failures (binary missing) as they are', () => {
      const error = new ProcessFailedError(
        'ffprobe',
        null,
        false,
        '',
        'ENOENT',
      );

      expect(classifyFailure(error)).toBe(error);
    });
  });

  describe('probe / captureThumbnail', () => {
    it('should run ffprobe on the URL with the configured timeout', async () => {
      runner.run.mockResolvedValue(Buffer.from(FFPROBE_OUTPUT));

      const result = await service.probe('http://minio:9000/v');

      expect(result.durationSeconds).toBe(125.375);
      expect(runner.run).toHaveBeenCalledWith(
        'ffprobe',
        expect.arrayContaining([
          '-show_format',
          '-show_streams',
          'http://minio:9000/v',
        ]),
        1234,
      );
    });

    it('should seek to the thumbnail offset and return the JPEG bytes', async () => {
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
      runner.run.mockResolvedValue(jpeg);

      const result = await service.captureThumbnail('http://minio:9000/v', 30);

      expect(result).toBe(jpeg);
      const args = runner.run.mock.calls[0][1] as string[];
      expect(args[args.indexOf('-ss') + 1]).toBe('3.000');
      expect(args.at(-1)).toBe('pipe:1');
    });

    it('should reject an empty thumbnail output as invalid media', async () => {
      runner.run.mockResolvedValue(Buffer.alloc(0));

      await expect(
        service.captureThumbnail('http://minio:9000/v', 3),
      ).rejects.toBeInstanceOf(InvalidMediaError);
    });

    it('should classify runner failures', async () => {
      runner.run.mockRejectedValue(
        new ProcessFailedError('ffmpeg', null, true, ''),
      );

      await expect(
        service.captureThumbnail('http://minio:9000/v', 3),
      ).rejects.toBeInstanceOf(MediaProcessingTimeoutError);
    });
  });
});
