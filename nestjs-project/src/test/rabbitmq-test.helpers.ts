import type { Channel, GetMessage } from 'amqplib';

/** Polls `queue` with basic.get until a message arrives or the timeout expires. */
export async function waitForMessage(
  channel: Channel,
  queue: string,
  timeoutMs = 5000,
): Promise<GetMessage> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const message = await channel.get(queue, { noAck: false });
    if (message) return message;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`No message arrived in "${queue}" within ${timeoutMs}ms`);
}

export async function purgeQueues(
  channel: Channel,
  queues: string[],
): Promise<void> {
  for (const queue of queues) {
    await channel.purgeQueue(queue);
  }
}
