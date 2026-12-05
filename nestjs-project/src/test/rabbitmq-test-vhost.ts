const DEFAULT_RABBITMQ_URL = 'amqp://streamtube:streamtube@rabbitmq:5672';
export const RABBITMQ_TEST_VHOST = 'streamtube_test';

function baseUrl(): URL {
  return new URL(process.env.RABBITMQ_URL ?? DEFAULT_RABBITMQ_URL);
}

/** `RABBITMQ_URL` pointed at the test vhost. */
export function testRabbitMqUrl(): string {
  const url = baseUrl();
  url.pathname = `/${RABBITMQ_TEST_VHOST}`;
  return url.toString();
}

/** Creates the test vhost (idempotent) through the management HTTP API. */
export async function ensureRabbitMqTestVhost(): Promise<void> {
  const url = baseUrl();
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const api = `http://${url.hostname}:${process.env.RABBITMQ_MANAGEMENT_PORT ?? '15672'}/api`;
  const headers = {
    Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`,
    'Content-Type': 'application/json',
  };
  const vhost = encodeURIComponent(RABBITMQ_TEST_VHOST);
  const requests: [string, string | undefined][] = [
    [`${api}/vhosts/${vhost}`, undefined],
    [
      `${api}/permissions/${vhost}/${encodeURIComponent(user)}`,
      JSON.stringify({ configure: '.*', write: '.*', read: '.*' }),
    ],
  ];
  for (const [endpoint, body] of requests) {
    const response = await fetch(endpoint, { method: 'PUT', headers, body });
    if (!response.ok) {
      throw new Error(
        `RabbitMQ management API ${endpoint} answered ${response.status}`,
      );
    }
  }
}
