import { unlinkSync, writeFileSync } from 'fs';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

/** Checked by the `video-worker` container healthcheck. */
export const WORKER_READY_FILE =
  process.env.WORKER_READY_FILE ?? '/tmp/video-worker.ready';

function clearReadyFile(): void {
  try {
    unlinkSync(WORKER_READY_FILE);
  } catch {
    // Not created yet — nothing to clear.
  }
}

async function bootstrap(): Promise<void> {
  clearReadyFile();
  process.on('exit', clearReadyFile);

  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  await app.init();

  writeFileSync(WORKER_READY_FILE, new Date().toISOString());
  new Logger('VideoWorker').log('Video worker consuming videos.processing');
}

void bootstrap();
