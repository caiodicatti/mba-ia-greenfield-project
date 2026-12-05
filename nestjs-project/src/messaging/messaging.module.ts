import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import rabbitmqConfig from '../config/rabbitmq.config';
import {
  VIDEO_EXCHANGE_CONFIGS,
  VIDEO_QUEUE_CONFIGS,
} from './messaging.topology';

/**
 * RabbitMQ connection + video processing topology, shared by the API
 * (publisher) and the worker (consumer). Handlers decorated with
 * `@RabbitSubscribe` are only discovered in the application that declares
 * them, so the API never consumes.
 */
@Module({
  imports: [
    RabbitMQModule.forRootAsync({
      inject: [rabbitmqConfig.KEY],
      useFactory: (cfg: ConfigType<typeof rabbitmqConfig>) => ({
        uri: cfg.url,
        exchanges: VIDEO_EXCHANGE_CONFIGS,
        queues: VIDEO_QUEUE_CONFIGS,
        prefetchCount: 1,
        connectionInitOptions: { wait: true, timeout: 20000 },
        registerHandlers: true,
      }),
    }),
  ],
  exports: [RabbitMQModule],
})
export class MessagingModule {}
