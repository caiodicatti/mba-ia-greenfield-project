import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import videoProcessingConfig from '../config/video-processing.config';
import {
  RETRY_COUNT_HEADER,
  VIDEO_QUEUES,
} from '../messaging/messaging.constants';
import type { VideoUploadedMessage } from '../messaging/messaging.types';

/** Default exchange: routing key = queue name. */
const DEFAULT_EXCHANGE = '';

@Injectable()
export class VideoRetryPublisher {
  constructor(
    private readonly amqp: AmqpConnection,
    @Inject(videoProcessingConfig.KEY)
    private readonly config: ConfigType<typeof videoProcessingConfig>,
  ) {}

  /**
   * Parks the message in the retry queue; once its TTL expires the broker
   * dead-letters it back to `videos.processing` (phase-03-videos/TD-03).
   */
  async scheduleRetry(
    message: VideoUploadedMessage,
    retryCount: number,
  ): Promise<void> {
    await this.amqp.publish(DEFAULT_EXCHANGE, VIDEO_QUEUES.RETRY, message, {
      persistent: true,
      contentType: 'application/json',
      messageId: message.video_id,
      expiration: String(this.config.retryDelayMs),
      headers: { [RETRY_COUNT_HEADER]: retryCount },
    });
  }
}
