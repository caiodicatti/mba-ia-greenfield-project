import type {
  RabbitMQExchangeConfig,
  RabbitMQQueueConfig,
} from '@golevelup/nestjs-rabbitmq';
import {
  VIDEO_EXCHANGES,
  VIDEO_QUEUES,
  VIDEO_ROUTING_KEYS,
} from './messaging.constants';

export const VIDEO_EXCHANGE_CONFIGS: RabbitMQExchangeConfig[] = [
  { name: VIDEO_EXCHANGES.MAIN, type: 'direct', options: { durable: true } },
  { name: VIDEO_EXCHANGES.DLX, type: 'direct', options: { durable: true } },
];

/**
 * Work queue → (reject without requeue) → DLX → DLQ.
 * Retry queue has no consumer: messages published with a per-message TTL
 * (`expiration`) dead-letter back to the main exchange once it expires.
 */
export const VIDEO_QUEUE_CONFIGS: RabbitMQQueueConfig[] = [
  {
    name: VIDEO_QUEUES.PROCESSING,
    exchange: VIDEO_EXCHANGES.MAIN,
    routingKey: VIDEO_ROUTING_KEYS.UPLOADED,
    options: {
      durable: true,
      deadLetterExchange: VIDEO_EXCHANGES.DLX,
      deadLetterRoutingKey: VIDEO_ROUTING_KEYS.FAILED,
    },
  },
  {
    name: VIDEO_QUEUES.RETRY,
    options: {
      durable: true,
      deadLetterExchange: VIDEO_EXCHANGES.MAIN,
      deadLetterRoutingKey: VIDEO_ROUTING_KEYS.UPLOADED,
    },
  },
  {
    name: VIDEO_QUEUES.DLQ,
    exchange: VIDEO_EXCHANGES.DLX,
    routingKey: VIDEO_ROUTING_KEYS.FAILED,
    options: { durable: true },
  },
];
