> Part of the `testing-guide-nestjs-project` skill (see `../SKILL.md`).

# External System Strategies

How each external system is handled in tests. These strategies were confirmed with the team.

---

## PostgreSQL — Real (Docker)

**Strategy:** Real database via the Docker `db` service (already in `compose.yaml`).

**Connection config for tests:**
```typescript
{
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'streamtube',
  password: process.env.DB_PASSWORD ?? 'streamtube',
  database: process.env.DB_DATABASE ?? 'streamtube',
  synchronize: true, // auto-create tables in test setup
}
```

**Test isolation:**
- Use `dataSource.query('DELETE FROM "table_name"')` to clean tables between tests
- Do NOT use `repository.delete({})` — throws `Empty criteria(s) are not allowed`
- Alternative: `repository.clear()` (truncates the table)
- For complex foreign key chains, delete in reverse dependency order or use `TRUNCATE ... CASCADE`
- Use `beforeEach` for cleanup to ensure each test starts with a clean state

**Entity setup:**
- Use `synchronize: true` in test DataSource to auto-create tables from entities
- For integration tests, import only the entities needed by the test — not all entities
- For E2E tests, import `AppModule` which includes all entities via their domain modules

---

## Object Storage — MinIO (Real, Docker)

**Strategy:** Real S3-compatible storage via the Compose `minio` service (bucket created by `minio-init`). Tests talk to it through the real `StorageService` / AWS SDK v3 — no fake adapter, no mocking.

**Configuration:**
- `S3_ENDPOINT=http://minio:9000` (service name, never `localhost`).
- Presigned URLs are signed against `S3_PUBLIC_ENDPOINT`. In tests, `src/test/test-env.ts` (Jest `setupFiles`, both configs) sets `S3_PUBLIC_ENDPOINT = S3_ENDPOINT`, because the "external client" (`fetch` in the test) runs inside the Docker network.
- `UPLOAD_PART_SIZE_BYTES` may be lowered to `5242880` (the S3 minimum, `S3_LIMITS.MIN_PART_SIZE_BYTES`) **before** compiling the module, to exercise multipart uploads with small files.

**Test isolation:**
- Write under unique prefixes (`test/<feature>-<uuid>/`, or `videos/<id>/` and `thumbnails/<id>.jpg` for real video rows) and remove them in `afterAll` with `deleteObjectsWithPrefix(client, bucket, prefix)` from `src/test/storage-test.helpers.ts`. The raw client is `module.get(STORAGE_CLIENTS.INTERNAL)`.

**Media fixtures (FFmpeg):** never commit binaries. `src/test/video-fixtures.ts` generates them at runtime in a temp dir:
```typescript
const fixtures = await VideoFixtures.create();          // beforeAll
const small = await fixtures.validVideo();               // 3 s 320x240 H.264/AAC (~100 KB)
const big = await fixtures.validVideo({ width: 640, height: 480, noise: true }); // ~17 MB → several 5 MiB parts
const broken = await fixtures.invalidVideo();            // random bytes
await fixtures.cleanup();                                // afterAll
```
Compare multi-MB buffers with `a.equals(b)`, not `toEqual` (Jest's deep equality hangs on large buffers).

**Example (integration):**
```typescript
await storage.putObject(`${prefix}clip.mp4`, await fixtures.validVideo(), 'video/mp4');
const url = await storage.presignInternalGetObject(`${prefix}clip.mp4`);
const { durationSeconds } = await mediaProbe.probe(url);   // real ffprobe over HTTP
```

---

## Message Queue — RabbitMQ (Real, Docker)

**Strategy:** Real RabbitMQ via the Compose `rabbitmq` service, through `@golevelup/nestjs-rabbitmq` (`MessagingModule` declares the topology: `streamtube.videos` / `streamtube.videos.dlx` exchanges, `videos.processing`, `videos.processing.retry`, `videos.processing.dlq` queues).

**Test isolation:**
- Tests use the dedicated vhost `streamtube_test`: Jest `globalSetup` (`src/test/global-setup.ts`) creates it through the management API and `src/test/test-env.ts` points `RABBITMQ_URL` at it. The dev `video-worker` container consumes the default vhost, so it never steals test messages.
- Purge the queues in `beforeEach`: `purgeQueues(amqp.channel, Object.values(VIDEO_QUEUES))` (`src/test/rabbitmq-test.helpers.ts`).

**Publisher tests:** read what was published with `waitForMessage(amqp.channel, VIDEO_QUEUES.PROCESSING)` (basic.get polling) and `ack` it.

**Consumer tests:** boot `WorkerModule` (or `VideoProcessingModule` with config + TypeORM), publish a `video.uploaded` message, then poll the DB for the final status and the DLQ with `waitForMessage`. Use small `WORKER_RETRY_DELAY_MS` (set in `process.env` before compiling) to exercise retries quickly.

**golevelup caveats (v7, static state):**
- The connection manager and the "handlers bootstrapped" flag are static. When the worker and the API run in the same Jest process (`test/videos-flow.e2e-spec.ts`), initialise the **worker context first**, then the API app.
- Connections are keyed by name, so the API app's `default` connection replaces the worker's in the manager: in `afterAll`, close the app, then `worker.get(AmqpConnection).close()`, then `worker.close()` — otherwise Jest does not exit.
- `amqp-connection-manager` depends on the ESM-only `promise-breaker`; both Jest configs transpile it (`transform` + `transformIgnorePatterns`). Keep that when touching the Jest config.

---

## Email — Mailpit (Real SMTP Capture)

**Strategy:** Mailpit — a local SMTP server that captures all emails for inspection via its API. No emails are actually delivered.

**Setup:**
- Add Mailpit to `compose.yaml`:
```yaml
mailpit:
  image: axllent/mailpit
  ports:
    - "1025:1025"   # SMTP
    - "8025:8025"   # Web UI / API
```

**NestJS configuration:**
```typescript
// In mail module or config
{
  transport: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: Number(process.env.SMTP_PORT ?? 1025),
  },
}
```

**Integration test:**
```typescript
describe('MailService (integration)', () => {
  beforeEach(async () => {
    // Clear all captured emails via Mailpit API
    await fetch('http://localhost:8025/api/v1/messages', { method: 'DELETE' });
  });

  it('should send confirmation email', async () => {
    await mailService.sendConfirmation('user@test.com', 'token-123');

    // Query Mailpit API for captured emails
    const response = await fetch('http://localhost:8025/api/v1/messages');
    const data = await response.json();

    expect(data.messages).toHaveLength(1);
    expect(data.messages[0].To[0].Address).toBe('user@test.com');
    expect(data.messages[0].Subject).toContain('confirm');
  });
});
```

**Key points:**
- Mailpit captures ALL emails — no mocking, no side effects
- Use Mailpit's REST API (`http://localhost:8025/api/v1/messages`) to inspect sent emails
- Clear captured emails in `beforeEach` to ensure test isolation
- Web UI at `http://localhost:8025` for manual debugging
- Tests the full SMTP transport path — if the SMTP config is wrong, the test fails
