import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import { Injectable } from '@nestjs/common';
import type { ConsumeMessage } from 'amqplib';
import {
  RETRY_COUNT_HEADER,
  VIDEO_EXCHANGES,
  VIDEO_QUEUES,
  VIDEO_ROUTING_KEYS,
} from '../messaging/messaging.constants';
import type { VideoUploadedMessage } from '../messaging/messaging.types';
import {
  ProcessingOutcome,
  VideoProcessingService,
} from './video-processing.service';

@Injectable()
export class VideoProcessingConsumer {
  constructor(private readonly processing: VideoProcessingService) {}

  @RabbitSubscribe({
    exchange: VIDEO_EXCHANGES.MAIN,
    routingKey: VIDEO_ROUTING_KEYS.UPLOADED,
    queue: VIDEO_QUEUES.PROCESSING,
    // Declared (with its dead-letter arguments) by MessagingModule's topology.
    createQueueIfNotExists: false,
  })
  async handleVideoUploaded(
    message: VideoUploadedMessage,
    raw: ConsumeMessage,
  ): Promise<void | Nack> {
    const outcome = await this.processing.process(message, retryCountOf(raw));
    // Nack(false): reject without requeue → DLX → videos.processing.dlq
    return outcome === ProcessingOutcome.DEAD_LETTER
      ? new Nack(false)
      : undefined;
  }
}

export function retryCountOf(raw: ConsumeMessage): number {
  const value: unknown = raw.properties.headers?.[RETRY_COUNT_HEADER];
  const count = Number(value ?? 0);
  return Number.isInteger(count) && count >= 0 ? count : 0;
}
