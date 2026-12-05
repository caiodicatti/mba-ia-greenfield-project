import { execFile } from 'child_process';
import { Injectable } from '@nestjs/common';

/** 64 MiB: thumbnails and ffprobe JSON are far smaller. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export class ProcessFailedError extends Error {
  constructor(
    readonly command: string,
    readonly exitCode: number | null,
    readonly timedOut: boolean,
    readonly stderr: string,
    readonly spawnErrorCode?: string,
  ) {
    super(
      timedOut
        ? `${command} timed out`
        : `${command} failed (exit ${exitCode ?? spawnErrorCode}): ${stderr.trim().slice(0, 500)}`,
    );
    this.name = 'ProcessFailedError';
  }
}

/** Runs an external binary without a shell; kills it with SIGKILL on timeout. */
@Injectable()
export class ProcessRunner {
  async run(
    command: string,
    args: string[],
    timeoutMs: number,
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      execFile(
        command,
        args,
        {
          encoding: 'buffer',
          timeout: timeoutMs,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_OUTPUT_BYTES,
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolve(stdout);
            return;
          }
          const { code, killed, signal } = error as NodeJS.ErrnoException & {
            killed?: boolean;
            signal?: NodeJS.Signals | null;
          };
          reject(
            new ProcessFailedError(
              command,
              typeof code === 'number' ? code : null,
              Boolean(killed) && signal === 'SIGKILL',
              stderr.toString(),
              typeof code === 'string' ? code : undefined,
            ),
          );
        },
      );
    });
  }
}
