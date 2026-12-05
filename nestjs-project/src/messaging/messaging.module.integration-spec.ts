import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import rabbitmqConfig from '../config/rabbitmq.config';
import { RABBITMQ_TEST_VHOST } from '../test/rabbitmq-test-vhost';
import { purgeQueues, waitForMessage } from '../test/rabbitmq-test.helpers';
import {
  VIDEO_EXCHANGES,
  VIDEO_QUEUES,
  VIDEO_ROUTING_KEYS,
} from './messaging.constants';
import { MessagingModule } from './messaging.module';

const ALL_QUEUES = Object.values(VIDEO_QUEUES);

async function fetchQueueArguments(
  queue: string,
): Promise<Record<string, unknown>> {
  const url = new URL(process.env.RABBITMQ_URL!);
  const auth = Buffer.from(
    `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`,
  ).toString('base64');
  const response = await fetch(
    `http://${url.hostname}:15672/api/queues/${RABBITMQ_TEST_VHOST}/${queue}`,
    { headers: { Authorization: `Basic ${auth}` } },
  );
  const body = (await response.json()) as {
    durable: boolean;
    arguments: Record<string, unknown>;
  };
  return { durable: body.durable, ...body.arguments };
}

describe('MessagingModule (integration — RabbitMQ)', () => {
  let module: TestingModule;
  let amqp: AmqpConnection;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [rabbitmqConfig] }),
        MessagingModule,
      ],
    }).compile();
    await module.init();
    amqp = module.get(AmqpConnection);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await purgeQueues(amqp.channel, ALL_QUEUES);
  });

  it('should declare the exchanges and queues with their dead-letter routing', async () => {
    for (const exchange of Object.values(VIDEO_EXCHANGES)) {
      await expect(amqp.channel.checkExchange(exchange)).resolves.toBeDefined();
    }

    expect(await fetchQueueArguments(VIDEO_QUEUES.PROCESSING)).toMatchObject({
      durable: true,
      'x-dead-letter-exchange': VIDEO_EXCHANGES.DLX,
      'x-dead-letter-routing-key': VIDEO_ROUTING_KEYS.FAILED,
    });
    expect(await fetchQueueArguments(VIDEO_QUEUES.RETRY)).toMatchObject({
      durable: true,
      'x-dead-letter-exchange': VIDEO_EXCHANGES.MAIN,
      'x-dead-letter-routing-key': VIDEO_ROUTING_KEYS.UPLOADED,
    });
    expect(await fetchQueueArguments(VIDEO_QUEUES.DLQ)).toMatchObject({
      durable: true,
    });
  });

  it('should route video.uploaded messages to the processing queue', async () => {
    await amqp.publish(
      VIDEO_EXCHANGES.MAIN,
      VIDEO_ROUTING_KEYS.UPLOADED,
      { video_id: 'routed' },
      { persistent: true },
    );

    const message = await waitForMessage(amqp.channel, VIDEO_QUEUES.PROCESSING);
    amqp.channel.ack(message);

    expect(JSON.parse(message.content.toString())).toEqual({
      video_id: 'routed',
    });
  });

  it('should dead-letter a message rejected without requeue to the DLQ', async () => {
    await amqp.publish(VIDEO_EXCHANGES.MAIN, VIDEO_ROUTING_KEYS.UPLOADED, {
      video_id: 'rejected',
    });
    const delivered = await waitForMessage(
      amqp.channel,
      VIDEO_QUEUES.PROCESSING,
    );

    amqp.channel.nack(delivered, false, false);
    const deadLettered = await waitForMessage(amqp.channel, VIDEO_QUEUES.DLQ);
    amqp.channel.ack(deadLettered);

    expect(JSON.parse(deadLettered.content.toString())).toEqual({
      video_id: 'rejected',
    });
    expect(deadLettered.properties.headers?.['x-death']).toBeDefined();
  });

  it('should move a message from the retry queue back to processing after its TTL', async () => {
    await amqp.publish(
      '',
      VIDEO_QUEUES.RETRY,
      { video_id: 'retried' },
      { expiration: '200', headers: { 'x-retry-count': 1 } },
    );

    const message = await waitForMessage(amqp.channel, VIDEO_QUEUES.PROCESSING);
    amqp.channel.ack(message);

    expect(JSON.parse(message.content.toString())).toEqual({
      video_id: 'retried',
    });
    expect(message.properties.headers?.['x-retry-count']).toBe(1);
  });
});
