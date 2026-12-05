import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Injectable } from '@nestjs/common';
import {
  RETRY_COUNT_HEADER,
  VIDEO_EXCHANGES,
  VIDEO_ROUTING_KEYS,
} from '../messaging/messaging.constants';
import type { VideoUploadedMessage } from '../messaging/messaging.types';
import type { Video } from './entities/video.entity';
import { VIDEO_PUBLISH_TIMEOUT_MS } from './videos.constants';

@Injectable()
export class VideoEventsPublisher {
  constructor(private readonly amqp: AmqpConnection) {}

  /**
   * Publishes `video.uploaded` and resolves only after the broker confirms it.
   * Rejects when the confirm does not arrive in time (the connection manager
   * buffers messages while disconnected, so the publish could otherwise hang).
   */
  async publishVideoUploaded(video: Video): Promise<void> {
    const message: VideoUploadedMessage = {
      event: VIDEO_ROUTING_KEYS.UPLOADED,
      version: 1,
      video_id: video.id,
      storage_key: video.storage_key,
      occurred_at: new Date().toISOString(),
    };
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Timed out waiting for the publisher confirm')),
        VIDEO_PUBLISH_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([
        this.amqp.publish(
          VIDEO_EXCHANGES.MAIN,
          VIDEO_ROUTING_KEYS.UPLOADED,
          message,
          {
            persistent: true,
            contentType: 'application/json',
            messageId: video.id,
            headers: { [RETRY_COUNT_HEADER]: 0 },
          },
        ),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
