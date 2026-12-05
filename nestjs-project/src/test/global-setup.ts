import 'dotenv/config';
import { ensureRabbitMqTestVhost } from './rabbitmq-test-vhost';

export default async function globalSetup(): Promise<void> {
  await ensureRabbitMqTestVhost();
}
