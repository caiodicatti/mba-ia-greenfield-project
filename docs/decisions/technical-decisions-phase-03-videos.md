---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-04
scope_description: "Video upload (up to 10GB) and background processing: object storage usage, message queue technology and topology, upload protocol, worker runtime and FFmpeg pipeline, unique video URL, streaming/download delivery, status lifecycle and failure handling."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — receives the `videos` module (API), the storage and messaging infrastructure modules, the video worker entrypoint (same codebase, separate container) and the new Compose services (MinIO, RabbitMQ, worker).
- `next-frontend/` — no open decision in this document: the challenge statement for Phase 03 explicitly places the video UI out of scope ("a interface de vídeo não faz parte do escopo desta fase"). Cross-layer contracts that a future upload/player screen will consume (TD-04 upload protocol, TD-09 streaming delivery) are decided here once, as `Scope: Cross-layer`, so the frontend phase inherits them.

_Inputs considered:_ `docs/project-plan.md` (Fase 03 bullets and "Pontos de Atenção": 10GB upload that must not lock the system and must be resumable; heavy processing in background; short unique URL; storage growth), `docs/diagrams/software-arch.mermaid` (Frontend → Object Storage "Streams"; API → Queue "Publishes job"; Queue → Worker; Worker → Storage/DB), inherited decisions from phases 01–02, and the installed manifest `nestjs-project/package.json` (`@nestjs/core@11.1.16`, `typeorm@^0.3.28`, Node `25.6.0` in `Dockerfile.dev`).

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the queue as "TBD". The API must hand off processing of uploaded videos (ffprobe + thumbnail, potentially minutes for a 10GB file) to a worker without blocking the request, survive worker/API restarts without losing jobs, and support retries plus a dead-letter destination for jobs that keep failing. The product owner fixed RabbitMQ for this phase; alternatives are still recorded for traceability.

**Options:**

### Option A: RabbitMQ (AMQP 0-9-1 broker)
- Dedicated message broker; producers publish to exchanges, consumers read from durable queues with manual ack/nack. Dead-letter exchanges (DLX), per-message TTL and quorum queues are native broker features.
- **Pros:** Purpose-built for job/event delivery; durable queues + persistent messages + publisher confirms give at-least-once delivery; DLX/DLQ and delayed retry (TTL + DLX) without extra plugins; language-agnostic (an FFmpeg worker in another language could consume later); management UI for inspection; official Docker image with `-management` tag.
- **Cons:** New infrastructure service to operate (one more container); no built-in job-state API (status lives in our DB); retry/backoff is topology work, not a one-liner.

### Option B: BullMQ on Redis
- Node-native job queue persisted in Redis; jobs carry state (waiting/active/completed/failed), attempts and exponential backoff are first-class options.
- **Pros:** Richest Node DX (attempts, backoff, progress, repeatable jobs); `@nestjs/bullmq` official integration.
- **Cons:** Adds Redis purely as a queue store (no other Redis use in the stack); Node-only protocol; durability depends on Redis persistence config (AOF) — a misconfigured Redis loses jobs; job history duplicates the status we already keep in PostgreSQL.

### Option C: pg-boss (PostgreSQL-backed queue)
- Jobs stored in PostgreSQL tables, polled with `SKIP LOCKED`; retries, backoff and dead-letter queues supported.
- **Pros:** Zero new infrastructure — reuses the existing PostgreSQL; transactional enqueue with the video row (no dual-write problem).
- **Cons:** Polling load on the primary OLTP database; throughput and fan-out are limited compared to a broker; couples processing scalability to DB capacity — at odds with the architecture diagram, which models the queue as its own container.

**Recommendation:** Option A (RabbitMQ) — matches the C4 diagram's separate "Message Queue" container, gives durable at-least-once delivery with native DLX/DLQ for the "failed after retries" requirement, and keeps the worker protocol language-agnostic; Redis (B) would be infrastructure used only as a queue store, and pg-boss (C) would put polling load on the transactional database that already holds users/channels/videos.

**Decision:** A (RabbitMQ)

**Libraries:** RabbitMQ 4.1 broker (Docker image `rabbitmq:4.1-management`) — infrastructure, no npm library

---

## TD-02: NestJS ↔ RabbitMQ Integration Library

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Depends on:** TD-01

**Context:** Both the API (publisher) and the worker (consumer) are NestJS applications. The integration must support declaring exchanges/queues with arguments (DLX, TTL), manual ack/nack semantics, publish options (persistent, headers, per-message expiration) and reconnection. Installed `@nestjs/core` is `11.1.16`, which constrains the compatible library version.

**Options:**

### Option A: `@golevelup/nestjs-rabbitmq`
- Community NestJS module on top of `amqplib` + `amqp-connection-manager`. `RabbitMQModule.forRootAsync` declares exchanges/queues; `@RabbitSubscribe` binds handlers; `AmqpConnection.publish()` publishes; handlers return `Nack` to control acknowledgement.
- **Pros:** Exchange/queue topology (including `x-dead-letter-exchange` arguments) declared in module config; explicit `Nack(false)` → DLX semantics; automatic reconnection via `amqp-connection-manager`; DI-friendly (`AmqpConnection` injectable). Version `7.1.x` declares peer `@nestjs/core ^11.1.12` (compatible with the installed 11.1.16; 8.x+ requires ≥ 11.1.17).
- **Cons:** Third-party (not NestJS core); latest major (9.x) cannot be used without upgrading the Nest core packages, which is out of this phase's scope.

### Option B: `@nestjs/microservices` RMQ transport
- Official transport: the worker becomes a hybrid/microservice app with `@EventPattern`; the API publishes through `ClientProxy.emit`.
- **Pros:** Official package, same version line as `@nestjs/core`.
- **Cons:** Opinionated message envelope (`{ pattern, data }`) and a single queue per server; DLX/retry topology and per-message headers/expiration are awkward to express; ack control is manual through the raw channel.

### Option C: `amqplib` directly
- Hand-written provider managing connection, channels, topology assertion, consumers and reconnection.
- **Pros:** Full control, no abstraction.
- **Cons:** Reimplements reconnection, consumer registration and DI wiring that Option A already provides; more code to test.

**Recommendation:** Option A (`@golevelup/nestjs-rabbitmq@^7.1.2`) — declarative topology with DLX arguments and `Nack` return semantics map directly onto the retry/DLQ design (TD-03), while the 7.x line is the newest compatible with the installed `@nestjs/core@11.1.16`; the microservices transport (B) fights the DLX/retry topology, and raw amqplib (C) re-implements reconnection.

**Decision:** A (`@golevelup/nestjs-rabbitmq`)

**Libraries:** `@golevelup/nestjs-rabbitmq@^7.1.2`, `amqplib@^0.10.9` (transitive), `@types/amqplib@^0.10.x` (dev)

---

## TD-03: Queue Topology, Retries and Dead-Letter Handling

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados)

**Depends on:** TD-01, TD-02

**Context:** A processing job can fail transiently (storage hiccup, worker restart) or permanently (the uploaded file is not a decodable video). Transient failures should be retried a bounded number of times with a delay; permanent failures and exhausted retries must end with the video in `failed` and the message parked in a DLQ for inspection. RabbitMQ 4.3 changed quorum-queue semantics: `basic.nack` with requeue no longer increments `x-delivery-count`, so relying on the broker `delivery-limit` with nack-requeue can loop indefinitely.

**Options:**

### Option A: Application-level retry via delayed retry queue + DLX/DLQ
- Main exchange `streamtube.videos` (direct) → queue `videos.processing` (declared with `x-dead-letter-exchange: streamtube.videos.dlx`). On a retryable error the worker republishes the message to a retry queue `videos.processing.retry` with `x-retry-count+1` and a per-message `expiration`; the retry queue dead-letters back to the main exchange when the TTL elapses. On a non-retryable error or after the last attempt the worker marks the video `failed` and returns `Nack(false)` → message routed to `videos.processing.dlq`.
- **Pros:** Bounded retries with delay; deterministic attempt counter independent of broker version semantics; DLQ keeps the failed message for inspection/replay; works on classic or quorum queues.
- **Cons:** More topology (3 queues, 2 exchanges); republish + ack is a two-step operation (a crash in between can duplicate a delivery — mitigated by idempotent processing, TD-10).

### Option B: Broker `delivery-limit` on a quorum queue + immediate requeue
- Quorum queue with `x-delivery-limit: N` and a DLX; the worker returns `Nack(true)` on failure.
- **Pros:** Minimal code; broker dead-letters automatically.
- **Cons:** Since RabbitMQ 4.3, nack-requeue does not count toward the limit (would loop forever unless `basic.reject` is used, which the library does not expose); no delay between attempts (hot loop); the worker cannot tell the final attempt to mark the video `failed` reliably.

### Option C: No retries — fail fast to DLQ
- Any error marks the video `failed` and dead-letters the message.
- **Pros:** Simplest.
- **Cons:** A transient storage/DB glitch permanently fails a 10GB upload — poor UX; does not meet "retries before DLQ".

**Recommendation:** Option A — the delayed retry queue gives bounded, delayed retries whose attempt counter is owned by the application (immune to the 4.3 nack/delivery-count change), and the DLX/DLQ preserves exhausted or invalid jobs; the broker-only delivery-limit (B) is version-fragile and hot-loops, and fail-fast (C) turns transient errors into permanent failures. Default policy: 3 attempts, 5 s delay, both configurable.

**Decision:** A (Delayed retry queue + DLX/DLQ)

**Libraries:** —

---

## TD-04: Upload Protocol for Files up to 10GB

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** A 10GB file must not traverse or hold the API process (memory, request timeouts, event-loop pressure), and per "Pontos de Atenção" the upload must be resumable after connection failures. The protocol is a contract between the backend and a future upload screen.

**Options:**

### Option A: Direct-to-storage S3 multipart upload with presigned part URLs
- `POST /videos` creates the draft and an S3 multipart upload, returning one presigned `UploadPart` URL per part; the client PUTs parts straight to MinIO/S3 (in parallel, any order); the API lists the uploaded parts server-side and completes the upload.
- **Pros:** Zero video bytes through the API; parallel parts; resumable at part granularity (re-sign missing parts, list uploaded parts); native to S3 so it works unchanged in production; S3 limits (5 MiB min part, 10,000 parts, 5 TiB object) comfortably cover 10GB.
- **Cons:** Client must split the file; presigned URLs expire (needs a re-sign endpoint); abandoned multipart uploads consume storage until aborted.

### Option B: tus resumable upload server in front of storage
- A tus server (e.g., `@tus/server` with S3 store) receives chunks with offsets and writes to S3.
- **Pros:** Standardized resumability protocol with mature clients.
- **Cons:** Bytes flow through a server we operate (bandwidth + CPU in our process, or another service to run); extra library and protocol surface for the frontend.

### Option C: Single presigned PUT for the whole object
- One presigned URL, one PUT.
- **Pros:** Simplest client.
- **Cons:** S3 single PUT caps at 5 GB — cannot reach 10GB; no resumability; one network error restarts the whole transfer.

### Option D: Streaming multipart/form-data through the API
- API pipes the request body to storage.
- **Pros:** Familiar client code.
- **Cons:** Holds an API connection for the whole 10GB transfer, ties throughput to API instances, no resumability — the challenge statement explicitly rejects passing the file through the API.

**Recommendation:** Option A — it is the only option that keeps the API completely out of the byte path while giving part-level resumability with native S3 semantics that carry over from MinIO to production S3; tus (B) re-introduces a byte-carrying server, a single PUT (C) cannot exceed 5 GB, and proxying (D) is the anti-pattern the phase forbids.

**Decision:** A (S3 multipart with presigned part URLs)

**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

---

## TD-05: Object Storage Usage — SDK, Bucket/Key Layout and Endpoints

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Depends on:** TD-04

**Context:** Storage is fixed (S3-compatible; MinIO locally, S3 in production). Open points: which client SDK, how buckets/keys are organized, and how presigned URLs are signed so that external clients (browser) can reach them while containers talk to MinIO through the Compose service name. A SigV4 signature covers the `Host` header, so a URL signed for `minio:9000` is unusable from the host machine and vice versa. Additionally, the official `minio/minio` (Docker Hub) and `quay.io/minio/minio` images are no longer publicly pullable (verified 2026-12-04), so the image source is part of the decision.

**Options:**

### Option A: AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`), single private bucket with key prefixes, dual endpoint
- One private bucket (`streamtube`) with prefixes `videos/{videoId}/original` and `thumbnails/{videoId}.jpg`. Two `S3Client` instances: internal (`S3_ENDPOINT=http://minio:9000`) for server-side calls, public (`S3_PUBLIC_ENDPOINT`) used only to sign URLs handed to external clients. `forcePathStyle: true` for MinIO; flexible checksums set to `WHEN_REQUIRED` for S3-compatible presigned uploads.
- **Pros:** Same SDK targets AWS S3 in production (just change endpoints/credentials); presigned multipart is first-class; single bucket keeps CORS/lifecycle/policy in one place; keys derived from the immutable video UUID never collide.
- **Cons:** Two clients to configure; the public endpoint must be set per environment.

### Option B: MinIO JS client (`minio`), bucket per asset type
- MinIO's own SDK; separate `videos` and `thumbnails` buckets.
- **Pros:** Slightly terser API for MinIO.
- **Cons:** Vendor-specific SDK in code that must run against AWS S3 in production; multipart presigning of individual parts is not a first-class helper; two buckets double the policy/CORS/lifecycle configuration.

**Recommendation:** Option A — the AWS SDK v3 is the portable S3 contract (MinIO locally, S3 in production) with first-class presigned `UploadPart`/`GetObject`; a single private bucket with UUID-based prefixes avoids collisions and duplicated policies; the dual-endpoint setup is the only way SigV4 URLs work both for containers (service name) and for external clients. Image: Chainguard's MinIO build (`cgr.dev/chainguard/minio`, bundles `mc`), pinned by digest, since the official images are no longer pullable.

**Decision:** A (AWS SDK v3, single private bucket, dual endpoint)

**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

**Revisions:**
- 2026-12-04 — Abandoned multipart uploads are reclaimed by the storage layer, not by application code: MinIO expires stale incomplete uploads natively (`MINIO_API_STALE_UPLOADS_EXPIRY=24h`, cleanup every 6 h, set explicitly in `compose.yaml`); in production S3 the equivalent is a bucket lifecycle rule `AbortIncompleteMultipartUpload` (`DaysAfterInitiation: 1`), configured with the bucket (outside this repository). Original files of `failed` videos are retained; deleting videos belongs to Phase 04 video management. Rationale: resolves validation MD-1 (storage growth from abandoned uploads, "Pontos de Atenção").
- 2026-12-05 — Image re-evaluated for a clean evaluator checkout. Anonymous pulls (empty Docker config) checked: `minio/minio` on Docker Hub and `quay.io/minio/minio` (both `latest` and pinned `RELEASE.*` tags) are refused without authentication; `cgr.dev/chainguard/minio` pinned by digest pulls anonymously and a clean `docker compose build --no-cache && up` brings `minio`/`minio-init` up healthy. Chainguard's free tier serves only `:latest`, but existing digests are not pruned from the registry, so the digest pin stays reproducible and pullable; third-party community forks were not adopted (unknown maintenance and supply-chain risk). Decision unchanged: keep `cgr.dev/chainguard/minio` pinned by digest; if it ever becomes unpullable, move the pin to the current `:latest` digest (both `minio` and `minio-init` use the same reference, so it is a one-line change per service). Rationale: final evaluator-style verification of the deliverable.

---

## TD-06: Video Worker Runtime and Deployment

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Depends on:** TD-01, TD-02

**Context:** The C4 diagram models the Video Worker as its own container that reads/writes storage and updates the database. The worker needs the `Video` entity, the TypeORM connection, the storage client, config validation and the messaging module — all of which already live in `nestjs-project/`.

**Options:**

### Option A: Same NestJS codebase, separate entrypoint and Compose service
- `src/worker.ts` bootstraps a `WorkerModule` with `NestFactory.createApplicationContext` (no HTTP server). Compose service `video-worker` runs it from the same image (Node + FFmpeg) and code.
- **Pros:** Reuses entities, config namespaces, storage and messaging modules, test helpers and lint/tsc pipeline; scales independently of the API (`docker compose up --scale video-worker=N`); a crash in FFmpeg processing never affects the API.
- **Cons:** API and worker share a release cycle; the dev image carries FFmpeg also for the API container (needed anyway to run worker tests there).

### Option B: Separate subproject/package for the worker
- New `video-worker/` project with its own `package.json`.
- **Pros:** Fully independent deployable.
- **Cons:** Duplicates entity/config/storage code or requires a shared package (monorepo tooling the project does not have); a second test/lint pipeline.

### Option C: Consumer inside the API process
- The API app also subscribes to the queue.
- **Pros:** No new container.
- **Cons:** CPU-heavy FFmpeg work competes with HTTP handling — exactly the "sem impacto na performance" risk; contradicts the C4 diagram.

**Recommendation:** Option A — a separate container satisfies the isolation the diagram and the performance requirement demand, while a second entrypoint in the same codebase reuses every module and test helper without introducing monorepo tooling (B) or running FFmpeg inside the API process (C).

**Decision:** A (Same codebase, separate entrypoint + container)

**Libraries:** —

---

## TD-07: Media Probing and Thumbnail Extraction

**Scope:** Backend

**Capability:** Transversal — covers: Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Depends on:** TD-05, TD-06

**Context:** The worker must extract duration and metadata (container format, codecs, resolution, frame rate, bitrate) and grab one frame as thumbnail from files up to 10GB. How FFmpeg is invoked and how it reads the source affects disk usage and failure modes.

**Options:**

### Option A: `ffprobe`/`ffmpeg` binaries via `child_process.execFile`, reading the object through a presigned internal URL
- `ffprobe -print_format json -show_format -show_streams <url>` and `ffmpeg -ss <t> -i <url> -frames:v 1 ... pipe:1`; FFmpeg's HTTP demuxer uses Range requests, so only the container index and the frames around the seek point are read. The JPEG is captured from stdout and uploaded with `PutObject`.
- **Pros:** No temp copy of a 10GB file on worker disk; no shell (arguments array — no injection); no wrapper dependency; exit code + stderr give a precise failure reason.
- **Cons:** Requires FFmpeg in the image; for files with the `moov` atom at the end, ffprobe does an extra range read (acceptable).

### Option B: `fluent-ffmpeg` wrapper
- Popular chainable wrapper around the binaries.
- **Pros:** Convenient API, built-in `ffprobe()` JSON parsing and `screenshots()`.
- **Cons:** The repository was archived and the package is deprecated (2025) — no maintenance; still requires the same binaries.

### Option C: Download the whole object to a temp file, then run FFmpeg locally
- **Pros:** Simple local file semantics.
- **Cons:** 10GB of disk and transfer per job before any work starts; temp-file cleanup on failures.

**Recommendation:** Option A — invoking the binaries directly against a presigned internal URL avoids both a deprecated dependency (B) and a full 10GB local copy (C), while `execFile` keeps arguments shell-free. Thumbnail frame: 10% into the video (capped at 5 s, 0 s for very short clips), JPEG, scaled to 1280 px wide max.

**Decision:** A (ffprobe/ffmpeg via execFile over presigned URL)

**Libraries:** FFmpeg 7.x binaries (Debian `ffmpeg` package in the dev image) — no npm wrapper

**Revisions:**
- 2026-12-04 — Child processes are bounded by a configurable timeout (`WORKER_FFMPEG_TIMEOUT_MS`, default 120000 ms) passed to `execFile` (`killSignal: SIGKILL`). Failure classification: timeout or storage/network error → retryable (TD-03 retry path); `ffprobe` non-zero exit on the media, missing video stream or non-positive duration → permanent (`failed` immediately, message to DLQ). Rationale: resolves validation MD-2 (hung FFmpeg would block the consumer and leave the video in `processing`).

---

## TD-08: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** "Pontos de Atenção" asks for a short and unique URL that never conflicts with another video. The identifier appears in public URLs (`/videos/{slug}`), so it must be short, URL-safe, and non-enumerable (unlisted videos in Phase 04/05 rely on links not being guessable).

**Options:**

### Option A: Random 11-char base64url slug (64 bits from `crypto.randomBytes`) + unique index
- Generated in the service; a unique constraint guarantees no conflict; on the (astronomically rare) collision the insert retries with a new slug.
- **Pros:** Short (YouTube-like length), URL-safe, non-sequential; no dependency (`node:crypto`); uniqueness enforced by the database, not by probability alone.
- **Cons:** Needs a small retry loop on unique violation.

### Option B: Use the UUID primary key in the URL
- **Pros:** Zero extra column.
- **Cons:** 36 characters — not "short"; exposes the internal key.

### Option C: Hashids/Sqids over a sequential id
- **Pros:** Short, reversible.
- **Cons:** Requires a sequential key (table uses UUID); obfuscation is reversible with the salt — enumerable, bad for unlisted videos; extra dependency.

**Recommendation:** Option A — a 64-bit random base64url slug is short, non-enumerable and dependency-free, and the unique index turns "no conflict" into a database guarantee; UUIDs (B) are not short and Sqids (C) are enumerable and require a sequential key the schema does not have.

**Decision:** A (Random 11-char base64url slug + unique index)

**Libraries:** — (`node:crypto`)

---

## TD-09: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Depends on:** TD-05

**Context:** Players need HTTP Range requests (206 Partial Content) to start playback and seek without downloading the whole file; users also need a "download" action. The C4 diagram draws `Frontend → Object Storage: Streams`, i.e., bytes are served by storage, not by the API.

**Options:**

### Option A: API endpoints that 302-redirect to short-lived presigned GET URLs
- `GET /videos/{slug}/stream` → 302 to a presigned `GetObject` URL (inline); `GET /videos/{slug}/download` → 302 to a presigned URL with `ResponseContentDisposition: attachment; filename=...`. MinIO/S3 answer Range requests with 206 natively.
- **Pros:** Zero video bytes through the API (consistent with TD-04 and the C4 diagram); Range/206, `Accept-Ranges`, `Content-Range` implemented by storage; the API still authorizes access (status/ownership) before issuing a URL; a CDN can be placed in front later.
- **Cons:** URLs are temporary (players must re-request after expiry); bytes leave via the storage public endpoint.

### Option B: API proxies the object with Range support
- API parses `Range`, calls `GetObject` with the range and pipes the stream with 206.
- **Pros:** Single origin; full control of headers.
- **Cons:** Every byte of every view crosses the API — bandwidth and connections scale with viewers, contradicting "sem impacto na performance" and the diagram.

### Option C: Public-read bucket with direct object URLs
- **Pros:** Simplest, cacheable.
- **Cons:** No authorization point — drafts/processing/failed videos would be reachable; future unlisted visibility cannot be enforced.

**Recommendation:** Option A — redirecting to presigned URLs keeps the API as the authorization point while storage serves Range/206 natively, matching the C4 diagram; proxying (B) puts all playback bandwidth on the API, and a public bucket (C) cannot hide non-ready videos. URL TTL is configurable (default 1 h).

**Decision:** A (302 to presigned GET URLs)

**Libraries:** `@aws-sdk/s3-request-presigner@^3.x`

**Revisions:**
- 2026-12-04 — Download is public under the same visibility rule as streaming: `ready` videos for anyone, non-ready videos only for the owner (TD-12). Public read routes (`GET /videos/{slug}`, `/stream`, `/download`, `/thumbnail`) are exempt from the global throttler with `@SkipThrottle()`; authenticated upload routes keep the inherited default limit. Rationale: resolves validation AMB-1 and ICC-2.

---

## TD-10: Video Status Lifecycle and Processing Idempotency

**Scope:** Backend

**Capability:** Transversal — covers: Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Depends on:** TD-03

**Context:** The video row is created when the upload starts (draft), must reflect processing and its outcome, and the worker may receive the same message more than once (at-least-once delivery, retry republish). Phase 04 introduces publication/visibility; this phase's status describes the upload/processing pipeline only.

**Options:**

### Option A: Single `status` enum on `videos` (`draft → processing → ready | failed`) + `failure_reason`, guarded transitions
- `draft` on initiate; `processing` when the API completes the multipart upload and publishes the job; worker sets `ready` (with duration, metadata, thumbnail key, `processed_at`) or `failed` (with `failure_reason`). The worker only processes rows in `processing` and ignores messages for rows already `ready`/`failed` (idempotent consumer).
- **Pros:** One source of truth in PostgreSQL, queryable by later phases (management panel); transitions guarded in the service; duplicate deliveries are harmless.
- **Cons:** No per-attempt history (attempt count lives in the message header; reason of the final failure is persisted).

### Option B: Separate `video_processing_jobs` table with per-attempt rows
- **Pros:** Full audit trail of attempts.
- **Cons:** Second table and state machine for a need no capability asks for; duplicates what the queue + logs already provide.

**Recommendation:** Option A — a single guarded status enum on the video with the persisted failure reason satisfies "pré-cadastro como rascunho" and the processing outcome with the least schema, and the "process only `processing` rows" rule makes the at-least-once consumer idempotent; a jobs table (B) adds a state machine no capability requires. Publication (draft → published) remains a Phase 04 concern and will be modeled separately (visibility/publication fields), not by overloading this enum.

**Decision:** A (Status enum + failure_reason, idempotent worker)

**Libraries:** —

**Revisions:**
- 2026-12-04 — Completion ordering (`POST /videos/{id}/upload/complete`): (1) list uploaded parts and validate them against the declared size; (2) `CompleteMultipartUpload` in storage; (3) inside one DB transaction, set `status = processing`, clear `upload_id`, and publish `video.uploaded` awaiting the publisher confirm — a publish failure throws, the transaction rolls back and the video stays `draft` (API answers `503 QUEUE_UNAVAILABLE`); (4) a retried completion whose storage upload is already completed (`NoSuchUpload`) proceeds when `HeadObject` finds the object, so retries are idempotent. A transactional outbox was rejected as disproportionate for a single event type. Rationale: resolves validation AMB-3.
- 2026-12-05 — Consumer read of the video row (`VideosService.findForProcessing`): because the publish happens before the completion transaction commits, the worker can receive the message while the row is still `draft` and would discard it as a duplicate. The worker therefore reads the row with a locking read (`SELECT … FOR SHARE`, TypeORM `pessimistic_read`): it waits for the API's uncommitted row lock and then sees the committed status (`processing`, or `draft` after a rollback). Rationale: found by the SI-03.13 e2e (the full flow intermittently stayed in `processing`); keeps the transactional publish and the "process only `processing` rows" rule unchanged.

---

## TD-11: Upload Limits and Policies

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Depends on:** TD-04

**Context:** Limits are cited across the Joi env schema, `.env.example`, DTO validation and the S3 multipart constraints (5 MiB minimum part except the last, at most 10,000 parts). They must be fixed once to keep those files consistent.

**Options:**

### Option A: Configurable policy with safe defaults
- `VIDEO_MAX_SIZE_BYTES` = 10 GiB (10737418240), `UPLOAD_PART_SIZE_BYTES` = 64 MiB (min 5 MiB, enforced by Joi; 10 GiB / 64 MiB = 160 parts), `S3_PRESIGN_EXPIRES_SECONDS` = 3600; accepted declared content types `video/*`; declared size must match the sum of uploaded parts at completion. The real media check is ffprobe in the worker (TD-07).
- **Pros:** One place to tune; tests can lower the part size to exercise multi-part uploads with small fixtures; defaults keep the part count far below 10,000.
- **Cons:** More env variables.

### Option B: Hard-coded constants
- **Pros:** Fewer env vars.
- **Cons:** Multi-part e2e tests would need ≥ 128 MiB fixtures (two 64 MiB parts); production tuning requires a code change.

**Recommendation:** Option A — configurable limits with defaults (10 GiB max, 64 MiB parts, 1 h URL TTL) keep the schema/compose/DTO contract consistent and allow tests to exercise genuine multi-part uploads with a few-MiB fixture; hard-coding (B) forces huge fixtures.

**Decision:** A (Configurable policy with safe defaults)

**Libraries:** —

---

## TD-12: Access to Non-Ready Videos on Public Routes (Optional Authentication)

**Scope:** Backend

**Capability:** Transversal — covers: Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Reprodução via streaming (sem necessidade de download completo)

**Depends on:** TD-09, TD-10

**Context:** Anonymous users watch freely (project overview), so `GET /videos/{slug}` and the stream/download/thumbnail routes are public. But `draft`/`processing`/`failed` videos must not be visible to everyone, while the owner needs to follow the status of their own upload. The global `JwtAuthGuard` (Phase 02) skips token parsing entirely on `@Public()` routes, so a public route cannot currently know who the caller is.

**Options:**

### Option A: Optional authentication on public routes
- The global guard keeps letting `@Public()` routes through, but when a valid `Bearer` token is present it attaches `request.user`; an absent or invalid token on a public route is ignored (the route stays public). The videos service shows non-ready videos only to the owning channel's user; everyone else gets `404 VIDEO_NOT_FOUND`.
- **Pros:** One REST resource per video for both audiences; no leak of drafts; minimal, backwards-compatible change to the guard (protected routes behave exactly as before).
- **Cons:** Touches the Phase 02 guard (needs regression tests).

### Option B: Separate owner-only endpoint (e.g., `GET /channels/me/videos/{id}`)
- **Pros:** Guard untouched.
- **Cons:** Two representations of the same resource; channel management listing belongs to Phase 04's panel.

### Option C: Public routes show any status
- **Pros:** Simplest.
- **Cons:** Leaks drafts and failed uploads to anyone holding the link.

**Recommendation:** Option A — optional authentication lets the same public resource serve anonymous viewers (ready videos only) and owners (any status) with a backwards-compatible guard change; a parallel owner endpoint (B) pre-empts Phase 04's panel, and exposing every status (C) leaks unpublished content.

**Decision:** A (Optional authentication on public routes)

**Libraries:** —

**Revisions:**
- 2026-12-04 — Upload routes target the caller's own channel: `POST /videos` resolves the channel from the JWT `sub` through `ChannelsService.findByUserId` (new method owned by `ChannelsModule`), and only that channel's owner may re-sign parts, list parts or complete the upload (`403 VIDEO_FORBIDDEN` otherwise). The `JwtAuthGuard` revision is recorded on `phase-02-auth/TD-02`. Rationale: resolves validation AMB-2, DG-1 and ICC-3.

---

## TD-13: Test Strategy for Storage, Queue and Worker

**Scope:** Backend

**Capability:** Transversal — covers: Serviço de armazenamento de arquivos (vídeos e thumbnails); Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Depends on:** TD-05, TD-06, TD-07

**Context:** The project's testing guide demands real infrastructure for integration/e2e tests. Storage, broker and FFmpeg can all run in Compose, so they should be exercised for real. Open points: how an e2e test gets a worker, where FFmpeg runs for tests, and where the video fixture comes from without committing binaries.

**Options:**

### Option A: Real MinIO/RabbitMQ/FFmpeg; e2e boots the worker application context in-process; fixtures generated at runtime with FFmpeg
- Integration specs use the Compose `minio`/`rabbitmq` services and the FFmpeg binary installed in the dev image; the e2e suite boots `AppModule` (HTTP) and `WorkerModule` (application context) in the same Jest process, uploads a multi-part fixture to presigned URLs and polls until `ready`/`failed`. Fixtures are produced by `ffmpeg -f lavfi testsrc ...` into a temp dir during the test.
- **Pros:** No mocks of runnable infra; the e2e exercises the exact worker code under test (not whatever version the long-running container runs); no binary files in git.
- **Cons:** FFmpeg added to `Dockerfile.dev`; e2e takes seconds longer; tests depend on the Compose services being healthy.

### Option B: E2E relies on the long-running `video-worker` container
- **Pros:** Exercises the deployed container topology.
- **Cons:** Test outcome depends on a separate process's code version and state (stale code, competing state); harder to make deterministic.

### Option C: Mock S3/AMQP clients and FFmpeg in integration tests
- **Pros:** Fast, no infra.
- **Cons:** Violates the project's "do not mock what Compose can run" rule; hides SigV4/endpoint/topology bugs, the most likely failure points of this phase.

**Recommendation:** Option A — real services plus an in-process worker make the e2e deterministic and faithful to the code under review, and runtime-generated fixtures avoid committing binaries; relying on the background container (B) is non-deterministic and mocking (C) contradicts the project's testing rules.

**Decision:** A (Real infra + in-process worker + runtime fixtures)

**Libraries:** —

**Revisions:**
- 2026-12-04 — The testing-guide reference `references/external-systems.md` ("Object Storage — Local Filesystem", "Message Queue — technology TBD") is updated in this phase to the real MinIO + RabbitMQ strategy decided here. Rationale: resolves validation ICC-1.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Message Queue Technology | RabbitMQ | A (RabbitMQ) |
| TD-02 | Backend | NestJS ↔ RabbitMQ Integration Library | `@golevelup/nestjs-rabbitmq@^7.1.2` | A (`@golevelup/nestjs-rabbitmq`) |
| TD-03 | Backend | Queue Topology, Retries and Dead-Letter Handling | Delayed retry queue + DLX/DLQ | A (Delayed retry queue + DLX/DLQ) |
| TD-04 | Cross-layer | Upload Protocol for Files up to 10GB | S3 multipart with presigned part URLs | A (S3 multipart with presigned part URLs) |
| TD-05 | Backend | Object Storage Usage — SDK, Bucket/Key Layout and Endpoints | AWS SDK v3, single private bucket, dual endpoint | A (AWS SDK v3, single private bucket, dual endpoint) |
| TD-06 | Backend | Video Worker Runtime and Deployment | Same codebase, separate entrypoint + container | A (Same codebase, separate entrypoint + container) |
| TD-07 | Backend | Media Probing and Thumbnail Extraction | ffprobe/ffmpeg via execFile over presigned URL | A (ffprobe/ffmpeg via execFile over presigned URL) |
| TD-08 | Cross-layer | Unique Video URL Identifier | 11-char base64url random slug + unique index | A (Random 11-char base64url slug + unique index) |
| TD-09 | Cross-layer | Streaming and Download Delivery | 302 to presigned GET URLs | A (302 to presigned GET URLs) |
| TD-10 | Backend | Video Status Lifecycle and Processing Idempotency | Status enum + failure_reason, idempotent worker | A (Status enum + failure_reason, idempotent worker) |
| TD-11 | Backend | Upload Limits and Policies | Configurable (10 GiB / 64 MiB / 1 h) | A (Configurable policy with safe defaults) |
| TD-12 | Backend | Access to Non-Ready Videos on Public Routes | Optional authentication on public routes | A (Optional authentication on public routes) |
| TD-13 | Backend | Test Strategy for Storage, Queue and Worker | Real infra + in-process worker + runtime fixtures | A (Real infra + in-process worker + runtime fixtures) |
