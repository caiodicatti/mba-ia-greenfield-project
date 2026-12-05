# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **MinIO:** `docker compose ps minio` shows `healthy` (`mc ready local`); `minio-init` exited `0` (bucket created)
- **RabbitMQ:** `docker compose exec rabbitmq rabbitmq-diagnostics -q check_port_connectivity` — exits `0`
- **Video worker:** `docker compose ps video-worker` shows `healthy` (readiness file written once the consumer is registered)

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# First time: create the env file (compose services and the app read it)
cp .env.example .env

# Start containers (the one-shot `node-deps` service runs `npm ci` when the
# node-modules volume is empty, before nestjs-api and video-worker start)
docker compose up -d

# If host port 5432 is already taken, publish Postgres elsewhere (containers still use db:5432)
DB_PUBLISHED_PORT=15432 docker compose up -d

# Reinstall after changing dependencies
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

`node_modules` lives in the named volume `node-modules` (mounted over the bind mount), not in the host folder: reading it through the host bind mount makes module loading tens of times slower on Docker Desktop. Install packages only inside the container; the host `node_modules` (if any) is not used.

Services:
- `nestjs-api` — NestJS API, port `3000`
- `video-worker` — video processing worker (same image and code, `npm run start:worker:dev`, no HTTP port)
- `db` — PostgreSQL 17, port `5432` (host port overridable with `DB_PUBLISHED_PORT`), database `streamtube`, user/password `streamtube`
- `node-deps` — one-shot `npm ci` into the `node-modules` volume on a fresh checkout (exits `0`)
- `mailpit` — SMTP capture, SMTP `1025`, UI/API `8025`
- `minio` — S3-compatible object storage, API `9000`, console `9001`, user `streamtube` / `streamtube-secret`; `minio-init` creates the private bucket `streamtube`
- `rabbitmq` — RabbitMQ 4.1 with management, AMQP `5672`, UI/API `15672`, user/password `streamtube`

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker                     # Run the compiled video worker (dist/worker.js)
npm run start:worker:dev                 # Video worker in watch mode (what the video-worker service runs)

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # already configured
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Videos

Phase 03 (`docs/phases/phase-03-videos/phase-03-videos.md`). Two processes share this codebase:

- **API** (`src/main.ts` → `AppModule`) — `src/videos/` (`VideosModule`): `VideosController` (8 routes under `/videos`), `VideosService` (upload lifecycle, public reads, worker status transitions), `VideoEventsPublisher` (`video.uploaded`), entity `Video` (`src/videos/entities/video.entity.ts`, migration `src/database/migrations/1796430620523-CreateVideos.ts`).
- **Worker** (`src/worker.ts` → `WorkerModule`, `NestFactory.createApplicationContext`) — `src/video-processing/` (`VideoProcessingModule`): `VideoProcessingConsumer` (`@RabbitSubscribe` on `videos.processing`), `VideoProcessingService` (probe → thumbnail → `ready`, retry/DLQ policy), `MediaProbeService` + `ProcessRunner` (`ffprobe`/`ffmpeg` via `execFile`, SIGKILL on timeout), `VideoRetryPublisher`.
- **Shared infrastructure:** `src/storage/` (`StorageService`: multipart, presigned URLs, two S3 clients — internal `S3_ENDPOINT` and public `S3_PUBLIC_ENDPOINT` for signing), `src/messaging/` (`MessagingModule`: exchanges/queues in `messaging.topology.ts`, names in `messaging.constants.ts`), `src/config/config-module.options.ts` and `src/database/typeorm.options.ts` (used by both root modules).

**Routes** (`/videos`):

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/videos` | owner (JWT) | Create draft + multipart upload, returns part URLs (201) |
| POST | `/videos/{id}/upload/part-urls` | owner | Re-sign part URLs (resume) |
| GET | `/videos/{id}/upload/parts` | owner | Parts already uploaded (resume) |
| POST | `/videos/{id}/upload/complete` | owner | Validate parts, complete, `processing`, publish job |
| GET | `/videos/{slug}` | public | Video (non-ready → owner only, else 404) |
| GET | `/videos/{slug}/stream` | public | 302 → presigned URL (Range/206 by MinIO) |
| GET | `/videos/{slug}/download` | public | 302 → presigned URL with `attachment` |
| GET | `/videos/{slug}/thumbnail` | public | 302 → presigned JPEG URL |

Public routes use `@Public()` (an optional valid Bearer token identifies the owner) and `@SkipThrottle()`.

**Queue topology:** exchange `streamtube.videos` → `videos.processing` (dead-letters to `streamtube.videos.dlx` → `videos.processing.dlq`); retries are republished to `videos.processing.retry` with a per-message `expiration` and `x-retry-count`, and dead-letter back to `videos.processing`. The worker acks done/duplicate/retried messages and `Nack(false)`s permanent failures.

**Storage layout:** original `videos/{id}/original`, thumbnail `thumbnails/{id}.jpg` (`src/videos/videos.constants.ts`).

**Environment variables** (validated in `src/config/env.validation.ts`, examples in `.env.example`):

| Variable | Default | Purpose |
|---|---|---|
| `S3_ENDPOINT` | `http://minio:9000` | Service-to-service S3 endpoint |
| `S3_PUBLIC_ENDPOINT` | `http://localhost:9000` | Host used to sign presigned URLs (reachable by the browser) |
| `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` | `us-east-1`, `streamtube`, `streamtube-secret`, `streamtube` | S3 region, credentials and bucket |
| `S3_PRESIGN_EXPIRES_SECONDS` | `3600` | Presigned URL lifetime (min 60) |
| `RABBITMQ_URL` | `amqp://streamtube:streamtube@rabbitmq:5672` | Broker (`amqp`/`amqps` scheme) |
| `VIDEO_MAX_SIZE_BYTES` | `10737418240` | Max upload size (10 GB) |
| `UPLOAD_PART_SIZE_BYTES` | `67108864` | Multipart part size (min 5 MiB) |
| `WORKER_MAX_ATTEMPTS` | `3` | Processing attempts before `failed` + DLQ |
| `WORKER_RETRY_DELAY_MS` | `5000` | Delay between attempts (retry-queue TTL) |
| `WORKER_FFMPEG_TIMEOUT_MS` | `120000` | Timeout per `ffprobe`/`ffmpeg` run |

**Tests:** MinIO, RabbitMQ and FFmpeg are real (see `.claude/skills/testing-guide-nestjs-project/references/external-systems.md`). Jest `globalSetup` (`src/test/global-setup.ts`) creates the RabbitMQ vhost `streamtube_test`; `src/test/test-env.ts` points tests at it and signs URLs with the internal endpoint. Media fixtures are generated at runtime by `src/test/video-fixtures.ts` (nothing binary committed). The full flow, with the worker in process, is `test/videos-flow.e2e-spec.ts`.

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
