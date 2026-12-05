import { execFile } from 'child_process';
import { randomBytes } from 'crypto';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

const run = promisify(execFile);

export interface FixtureOptions {
  seconds?: number;
  width?: number;
  height?: number;
  /** Adds temporal noise so the file is large (~5.5 MB/s at 640x480): multipart-sized. */
  noise?: boolean;
}

/**
 * Generates small media fixtures at test runtime with FFmpeg (no binaries
 * are committed). Call `cleanup()` in `afterAll`.
 */
export class VideoFixtures {
  private constructor(private readonly dir: string) {}

  static async create(): Promise<VideoFixtures> {
    return new VideoFixtures(await mkdtemp(join(tmpdir(), 'streamtube-fx-')));
  }

  /** H.264/AAC MP4 with a test pattern and a sine tone. */
  async validVideo(options: FixtureOptions = {}): Promise<Buffer> {
    const { seconds = 3, width = 320, height = 240, noise = false } = options;
    const file = join(this.dir, `valid-${randomBytes(4).toString('hex')}.mp4`);
    await run('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `testsrc=duration=${seconds}:size=${width}x${height}:rate=25`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${seconds}`,
      ...(noise ? ['-vf', 'noise=alls=60:allf=t', '-crf', '18'] : []),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-shortest',
      '-movflags',
      '+faststart',
      '-y',
      file,
    ]);
    return readFile(file);
  }

  /** Random bytes with a video extension — not decodable. */
  async invalidVideo(size = 64 * 1024): Promise<Buffer> {
    const bytes = randomBytes(size);
    await writeFile(join(this.dir, 'invalid.mp4'), bytes);
    return bytes;
  }

  async cleanup(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }
}
