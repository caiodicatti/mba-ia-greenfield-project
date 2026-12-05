---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-04T18:41:40-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-05T11:51:33-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-04T18:41:40-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-04T18:41:40-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-04T18:41:40-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-04T18:41:40-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-04T18:41:40-03:00"
  .claude/skills/testing-guide-nestjs-project/references/external-systems.md: "2026-12-05T11:23:55-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified._

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** _None named. The phase section does not name any subproject paths._

**Deferred subprojects:** _None._

**Sequencing notes:** > Depende de: Fase 01, Fase 02

**Neighbors (for boundary detection only):**

- **Phase 02:** Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha.
- **Phase 04:** Edição das informações do vídeo, fluxo de rascunho e publicação, painel de administração do canal e página pública.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Message Queue Technology | decided | A (RabbitMQ) | RabbitMQ 4.1 broker (Docker image `rabbitmq:4.1-management`) — infrastructure, no npm library |
| phase-03-videos/TD-02 | phase | Backend | NestJS ↔ RabbitMQ Integration Library | decided | A (`@golevelup/nestjs-rabbitmq`) | `@golevelup/nestjs-rabbitmq@^7.1.2`, `amqplib@^0.10.9` (transitive), `@types/amqplib@^0.10.x` (dev) |
| phase-03-videos/TD-03 | phase | Backend | Queue Topology, Retries and Dead-Letter Handling | decided | A (Delayed retry queue + DLX/DLQ) | — |
| phase-03-videos/TD-04 | phase | Cross-layer | Upload Protocol for Files up to 10GB | decided | A (S3 multipart with presigned part URLs) | `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x` |
| phase-03-videos/TD-05 | phase | Backend | Object Storage Usage — SDK, Bucket/Key Layout and Endpoints | decided | A (AWS SDK v3, single private bucket, dual endpoint) | `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x` |
|     └─ Last revision: 2026-12-05 — Image re-evaluated for a clean evaluator checkout. Anonymous pulls (empty Do… | | | | | | |
| phase-03-videos/TD-06 | phase | Backend | Video Worker Runtime and Deployment | decided | A (Same codebase, separate entrypoint + container) | — |
| phase-03-videos/TD-07 | phase | Backend | Media Probing and Thumbnail Extraction | decided | A (ffprobe/ffmpeg via execFile over presigned URL) | FFmpeg 7.x binaries (Debian `ffmpeg` package in the dev image) — no npm wrapper |
|     └─ Last revision: 2026-12-04 — Child processes are bounded by a configurable timeout (`WORKER_FFMPEG_TIMEOUT… | | | | | | |
| phase-03-videos/TD-08 | phase | Cross-layer | Unique Video URL Identifier | decided | A (Random 11-char base64url slug + unique index) | — (`node:crypto`) |
| phase-03-videos/TD-09 | phase | Cross-layer | Streaming and Download Delivery | decided | A (302 to presigned GET URLs) | `@aws-sdk/s3-request-presigner@^3.x` |
|     └─ Last revision: 2026-12-04 — Download is public under the same visibility rule as streaming: `ready` vide… | | | | | | |
| phase-03-videos/TD-10 | phase | Backend | Video Status Lifecycle and Processing Idempotency | decided | A (Status enum + failure_reason, idempotent worker) | — |
|     └─ Last revision: 2026-12-05 — Consumer read of the video row (`VideosService.findForProcessing`): because… | | | | | | |
| phase-03-videos/TD-11 | phase | Backend | Upload Limits and Policies | decided | A (Configurable policy with safe defaults) | — |
| phase-03-videos/TD-12 | phase | Backend | Access to Non-Ready Videos on Public Routes (Optional Auth… | decided | A (Optional authentication on public routes) | — |
|     └─ Last revision: 2026-12-04 — Upload routes target the caller's own channel: `POST /videos` resolves the c… | | | | | | |
| phase-03-videos/TD-13 | phase | Backend | Test Strategy for Storage, Queue and Worker | decided | A (Real infra + in-process worker + runtime fixtures) | — |
|     └─ Last revision: 2026-12-04 — The testing-guide reference `references/external-systems.md` ("Object Stora… | | | | | | |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-05, phase-03-videos/TD-13 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-02, phase-03-videos/TD-03, phase-03-videos/TD-06, phase-03-videos/TD-13 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-04, phase-03-videos/TD-11 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-10, phase-03-videos/TD-12 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-03, phase-03-videos/TD-06, phase-03-videos/TD-07, phase-03-videos/TD-10, phase-03-videos/TD-13 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-06, phase-03-videos/TD-07, phase-03-videos/TD-13 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-08 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-09, phase-03-videos/TD-12 |
| Download do vídeo pelo usuário | phase-03-videos/TD-09 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** matches the C4 diagram's separate "Message Queue" container, gives durable at-least-once delivery with native DLX/DLQ for the "failed after retries" requirement, and keeps the worker protocol language-agnostic; Redis (B) would be infrastructure used only as a queue store, and pg-boss (C) would put polling load on the transactional database that already holds users/channels/videos.
**Libraries:** RabbitMQ 4.1 broker (Docker image `rabbitmq:4.1-management`) — infrastructure, no npm library

### phase-03-videos/TD-02

**Recommendation:** declarative topology with DLX arguments and `Nack` return semantics map directly onto the retry/DLQ design (TD-03), while the 7.x line is the newest compatible with the installed `@nestjs/core@11.1.16`; the microservices transport (B) fights the DLX/retry topology, and raw amqplib (C) re-implements reconnection.
**Libraries:** `@golevelup/nestjs-rabbitmq@^7.1.2`, `amqplib@^0.10.9` (transitive), `@types/amqplib@^0.10.x` (dev)

### phase-03-videos/TD-03

**Recommendation:** the delayed retry queue gives bounded, delayed retries whose attempt counter is owned by the application (immune to the 4.3 nack/delivery-count change), and the DLX/DLQ preserves exhausted or invalid jobs; the broker-only delivery-limit (B) is version-fragile and hot-loops, and fail-fast (C) turns transient errors into permanent failures. Default policy: 3 attempts, 5 s delay, both configurable.
**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** it is the only option that keeps the API completely out of the byte path while giving part-level resumability with native S3 semantics that carry over from MinIO to production S3; tus (B) re-introduces a byte-carrying server, a single PUT (C) cannot exceed 5 GB, and proxying (D) is the anti-pattern the phase forbids.
**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

### phase-03-videos/TD-05

**Recommendation:** the AWS SDK v3 is the portable S3 contract (MinIO locally, S3 in production) with first-class presigned `UploadPart`/`GetObject`; a single private bucket with UUID-based prefixes avoids collisions and duplicated policies; the dual-endpoint setup is the only way SigV4 URLs work both for containers (service name) and for external clients. Image: Chainguard's MinIO build (`cgr.dev/chainguard/minio`, bundles `mc`), pinned by digest, since the official images are no longer pullable.
**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

**Revisions:**
- 2026-12-04 — Abandoned multipart uploads are reclaimed by the storage layer, not by application code: MinIO expires stale incomplete uploads natively (`MINIO_API_STALE_UPLOADS_EXPIRY=24h`, cleanup every 6 h, set explicitly in `compose.yaml`); in production S3 the equivalent is a bucket lifecycle rule `AbortIncompleteMultipartUpload` (`DaysAfterInitiation: 1`), configured with the bucket (outside this repository). Original files of `failed` videos are retained; deleting videos belongs to Phase 04 video management. Rationale: resolves validation MD-1 (storage growth from abandoned uploads, "Pontos de Atenção").
- 2026-12-05 — Image re-evaluated for a clean evaluator checkout. Anonymous pulls (empty Docker config) checked: `minio/minio` on Docker Hub and `quay.io/minio/minio` (both `latest` and pinned `RELEASE.*` tags) are refused without authentication; `cgr.dev/chainguard/minio` pinned by digest pulls anonymously and a clean `docker compose build --no-cache && up` brings `minio`/`minio-init` up healthy. Chainguard's free tier serves only `:latest`, but existing digests are not pruned from the registry, so the digest pin stays reproducible and pullable; third-party community forks were not adopted (unknown maintenance and supply-chain risk). Decision unchanged: keep `cgr.dev/chainguard/minio` pinned by digest; if it ever becomes unpullable, move the pin to the current `:latest` digest (both `minio` and `minio-init` use the same reference, so it is a one-line change per service). Rationale: final evaluator-style verification of the deliverable.

### phase-03-videos/TD-06

**Recommendation:** a separate container satisfies the isolation the diagram and the performance requirement demand, while a second entrypoint in the same codebase reuses every module and test helper without introducing monorepo tooling (B) or running FFmpeg inside the API process (C).
**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** invoking the binaries directly against a presigned internal URL avoids both a deprecated dependency (B) and a full 10GB local copy (C), while `execFile` keeps arguments shell-free. Thumbnail frame: 10% into the video (capped at 5 s, 0 s for very short clips), JPEG, scaled to 1280 px wide max.
**Libraries:** FFmpeg 7.x binaries (Debian `ffmpeg` package in the dev image) — no npm wrapper

**Revisions:**
- 2026-12-04 — Child processes are bounded by a configurable timeout (`WORKER_FFMPEG_TIMEOUT_MS`, default 120000 ms) passed to `execFile` (`killSignal: SIGKILL`). Failure classification: timeout or storage/network error → retryable (TD-03 retry path); `ffprobe` non-zero exit on the media, missing video stream or non-positive duration → permanent (`failed` immediately, message to DLQ). Rationale: resolves validation MD-2 (hung FFmpeg would block the consumer and leave the video in `processing`).

### phase-03-videos/TD-08

**Recommendation:** a 64-bit random base64url slug is short, non-enumerable and dependency-free, and the unique index turns "no conflict" into a database guarantee; UUIDs (B) are not short and Sqids (C) are enumerable and require a sequential key the schema does not have.
**Libraries:** — (`node:crypto`)

### phase-03-videos/TD-09

**Recommendation:** redirecting to presigned URLs keeps the API as the authorization point while storage serves Range/206 natively, matching the C4 diagram; proxying (B) puts all playback bandwidth on the API, and a public bucket (C) cannot hide non-ready videos. URL TTL is configurable (default 1 h).
**Libraries:** `@aws-sdk/s3-request-presigner@^3.x`

**Revisions:**
- 2026-12-04 — Download is public under the same visibility rule as streaming: `ready` videos for anyone, non-ready videos only for the owner (TD-12). Public read routes (`GET /videos/{slug}`, `/stream`, `/download`, `/thumbnail`) are exempt from the global throttler with `@SkipThrottle()`; authenticated upload routes keep the inherited default limit. Rationale: resolves validation AMB-1 and ICC-2.

### phase-03-videos/TD-10

**Recommendation:** a single guarded status enum on the video with the persisted failure reason satisfies "pré-cadastro como rascunho" and the processing outcome with the least schema, and the "process only `processing` rows" rule makes the at-least-once consumer idempotent; a jobs table (B) adds a state machine no capability requires. Publication (draft → published) remains a Phase 04 concern and will be modeled separately (visibility/publication fields), not by overloading this enum.
**Libraries:** —

**Revisions:**
- 2026-12-04 — Completion ordering (`POST /videos/{id}/upload/complete`): (1) list uploaded parts and validate them against the declared size; (2) `CompleteMultipartUpload` in storage; (3) inside one DB transaction, set `status = processing`, clear `upload_id`, and publish `video.uploaded` awaiting the publisher confirm — a publish failure throws, the transaction rolls back and the video stays `draft` (API answers `503 QUEUE_UNAVAILABLE`); (4) a retried completion whose storage upload is already completed (`NoSuchUpload`) proceeds when `HeadObject` finds the object, so retries are idempotent. A transactional outbox was rejected as disproportionate for a single event type. Rationale: resolves validation AMB-3.
- 2026-12-05 — Consumer read of the video row (`VideosService.findForProcessing`): because the publish happens before the completion transaction commits, the worker can receive the message while the row is still `draft` and would discard it as a duplicate. The worker therefore reads the row with a locking read (`SELECT … FOR SHARE`, TypeORM `pessimistic_read`): it waits for the API's uncommitted row lock and then sees the committed status (`processing`, or `draft` after a rollback). Rationale: found by the SI-03.13 e2e (the full flow intermittently stayed in `processing`); keeps the transactional publish and the "process only `processing` rows" rule unchanged.

### phase-03-videos/TD-11

**Recommendation:** configurable limits with defaults (10 GiB max, 64 MiB parts, 1 h URL TTL) keep the schema/compose/DTO contract consistent and allow tests to exercise genuine multi-part uploads with a few-MiB fixture; hard-coding (B) forces huge fixtures.
**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** optional authentication lets the same public resource serve anonymous viewers (ready videos only) and owners (any status) with a backwards-compatible guard change; a parallel owner endpoint (B) pre-empts Phase 04's panel, and exposing every status (C) leaks unpublished content.
**Libraries:** —

**Revisions:**
- 2026-12-04 — Upload routes target the caller's own channel: `POST /videos` resolves the channel from the JWT `sub` through `ChannelsService.findByUserId` (new method owned by `ChannelsModule`), and only that channel's owner may re-sign parts, list parts or complete the upload (`403 VIDEO_FORBIDDEN` otherwise). The `JwtAuthGuard` revision is recorded on `phase-02-auth/TD-02`. Rationale: resolves validation AMB-2, DG-1 and ICC-3.

### phase-03-videos/TD-13

**Recommendation:** real services plus an in-process worker make the e2e deterministic and faithful to the code under review, and runtime-generated fixtures avoid committing binaries; relying on the background container (B) is non-deterministic and mocking (C) contradicts the project's testing rules.
**Libraries:** —

**Revisions:**
- 2026-12-04 — The testing-guide reference `references/external-systems.md` ("Object Storage — Local Filesystem", "Message Queue — technology TBD") is updated in this phase to the real MinIO + RabbitMQ strategy decided here. Rationale: resolves validation ICC-1.

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger

**Revisions:**
- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationO... _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain fu... _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule`... _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning... _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |

External systems per `references/external-systems.md`: PostgreSQL — real (Docker); Object Storage — MinIO (real, Docker); Message Queue — RabbitMQ (real, Docker); Email — Mailpit (real SMTP capture).
