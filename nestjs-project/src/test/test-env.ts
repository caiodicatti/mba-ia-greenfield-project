/**
 * Jest `setupFiles` entry (runs after `dotenv/config`, before every test file).
 *
 * - Presigned URLs: the test process plays the external client from inside the
 *   Docker network, where `S3_PUBLIC_ENDPOINT` (http://localhost:9000, meant
 *   for the host browser) is unreachable — sign them for `S3_ENDPOINT`.
 * - RabbitMQ: tests use a dedicated vhost so the `video-worker` container
 *   (default vhost) never consumes test messages. Created by `global-setup.ts`.
 */
import { testRabbitMqUrl } from './rabbitmq-test-vhost';

process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://minio:9000';
process.env.RABBITMQ_URL = testRabbitMqUrl();
