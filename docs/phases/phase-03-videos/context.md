---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-04T18:41:40-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-04T19:46:15-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-04T18:41:40-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-04T18:41:40-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-04T18:41:40-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-04T18:41:40-03:00"
  .claude/skills/testing-guide-nestjs-project/references/external-systems.md: "2026-12-04T18:41:40-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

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

**Out of scope:** edição de informações do vídeo (título/descrição/categoria/thumbnail customizada), visibilidade público/unlisted, fluxo rascunho → publicação, painel de gerenciamento e página pública do canal (Fase 04); player e página de visualização (Fase 05); interface de vídeo no `next-frontend/` (fora do escopo do desafio desta fase).

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — o enunciado do desafio da Fase 03 declara a interface de vídeo fora do escopo; os contratos Cross-layer (upload, streaming, URL única) são decididos aqui para serem herdados.

**Sequencing notes:** Depende de Fase 01 e Fase 02 (vídeo pertence a um canal; canal 1:1 com usuário criado no cadastro).

**Attention points carried from `docs/project-plan.md` § 4 (Pontos de Atenção):** upload de 10GB não pode travar o sistema e deve permitir retomar após falha de conexão; extração de informações do vídeo é pesada e deve ocorrer em segundo plano; URL curta e única que nunca conflite; planejar crescimento/custo de armazenamento.

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta — usuários, canais (1:1), JWT global guard, filtro de exceções de domínio.
- **Phase 04:** Gerenciamento de Vídeos e Canal — categorias, edição de vídeo, visibilidade público/unlisted, rascunho → publicação, painel do canal, página pública do canal.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Message Queue Technology | decided | A (RabbitMQ) | RabbitMQ 4.1 broker (Docker image `rabbitmq:4.1-management`) — infrastructure, … |
| phase-03-videos/TD-02 | phase | Backend | NestJS ↔ RabbitMQ Integration Library | decided | A (`@golevelup/nestjs-rabbitmq`) | `@golevelup/nestjs-rabbitmq@^7.1.2`, … |
| phase-03-videos/TD-03 | phase | Backend | Queue Topology, Retries and Dead-Letter Handling | decided | A (Delayed retry queue + DLX/DLQ) | — |
| phase-03-videos/TD-04 | phase | Cross-layer | Upload Protocol for Files up to 10GB | decided | A (S3 multipart with presigned part URLs) | `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x` |
| phase-03-videos/TD-05 | phase | Backend | Object Storage Usage — SDK, Bucket/Key Layout and Endpoints | decided | A (AWS SDK v3, single private bucket, dual endpoint) | `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x` |
| phase-03-videos/TD-06 | phase | Backend | Video Worker Runtime and Deployment | decided | A (Same codebase, separate entrypoint + container) | — |
| phase-03-videos/TD-07 | phase | Backend | Media Probing and Thumbnail Extraction | decided | A (ffprobe/ffmpeg via execFile over presigned URL) | FFmpeg 7.x binaries (Debian `ffmpeg` package in the dev image) — no npm wrapper |
| phase-03-videos/TD-08 | phase | Cross-layer | Unique Video URL Identifier | decided | A (Random 11-char base64url slug + unique index) | — (`node:crypto`) |
| phase-03-videos/TD-09 | phase | Cross-layer | Streaming and Download Delivery | decided | A (302 to presigned GET URLs) | `@aws-sdk/s3-request-presigner@^3.x` |
| phase-03-videos/TD-10 | phase | Backend | Video Status Lifecycle and Processing Idempotency | decided | A (Status enum + failure_reason, idempotent worker) | — |
| phase-03-videos/TD-11 | phase | Backend | Upload Limits and Policies | decided | A (Configurable policy with safe defaults) | — |
| phase-03-videos/TD-12 | phase | Backend | Access to Non-Ready Videos on Public Routes (Optional Authentication) | decided | A (Optional authentication on public routes) | — |
| phase-03-videos/TD-13 | phase | Backend | Test Strategy for Storage, Queue and Worker | decided | A (Real infra + in-process worker + runtime fixtures) | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)
- openapi-docs-nestjs — `docs/decisions/technical-decisions-openapi-docs-nestjs.md` (scope_type: ad-hoc, `related_phases: []`; correlated: every new endpoint must be documented and the exported `openapi.json` kept in sync)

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

**Recommendation:** @nestjs/config — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Joi — First-class integration with `@nestjs/config` via `validationSchema`, zero custom wiring, native string-to-number coercion.

**Libraries:** `joi@^17.x` (installed `^18.1.2`)

### phase-01-configuracao-base/TD-03

**Recommendation:** Namespaced/grouped with registerAs — Clear file boundaries per domain (the roadmap explicitly calls for auth, email, and **storage**), typed injection via `ConfigType<typeof xxxConfig>`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Shared registerAs factory — `data-source.ts` imports the factory, loads `.env`, then calls the factory. Zero duplication.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-02

**Recommendation:** Custom guards with `@nestjs/jwt` only — global `JwtAuthGuard` registered as `APP_GUARD`, `@Public()` opt-out.

**Libraries:** `@nestjs/jwt@^11.0.0`

**Revisions:**
- 2026-12-04 — `JwtAuthGuard` performs optional authentication on `@Public()` routes (valid bearer → `request.user` attached; absent/invalid → anonymous). Protected-route behavior unchanged. Rationale: required by `phase-03-videos/TD-12`; resolves phase-03 validation ICC-3.

### phase-02-auth/TD-06

**Recommendation:** class-validator + class-transformer — the documented NestJS approach; global `ValidationPipe` with whitelist/forbidNonWhitelisted/transform.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Custom Domain Exception Filter — machine-readable `{ statusCode, error, message }` envelope with domain error codes; services throw `DomainException` subclasses, never HTTP exceptions.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** @nestjs/throttler — guard registered as `APP_GUARD` (in `AuthModule`, therefore effective application-wide), in-memory storage, `@SkipThrottle()` for exemptions.

**Libraries:** `@nestjs/throttler@^6.x`

### openapi-docs-nestjs/TD-01

**Recommendation:** `@nestjs/swagger` + CLI plugin with `classValidatorShim: true` — request DTOs infer schemas from class-validator decorators; response DTOs need explicit `@ApiProperty`.

**Libraries:** `@nestjs/swagger`

### openapi-docs-nestjs/TD-02

**Recommendation:** Runtime UI + exported `openapi.json` — the spec file in `nestjs-project/openapi.json` is regenerated with `npm run openapi:export` whenever endpoints change.

**Libraries:** —

## Inherited Conventions

- Config: one `registerAs(name, …)` factory per domain in `src/config/`, injected via `ConfigType<typeof x>` + `@Inject(x.KEY)`. _(from phase 01)_
- Every new env var is added to the Joi schema in `src/config/env.validation.ts` and to `.env.example`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` with `autoLoadEntities: true`, `synchronize: false`; entities registered via `forFeature` in their owning module. _(from phase 01)_
- Migrations generated with `npm run migration:generate` and reviewed; never hand-edited after execution. _(from phase 01/02)_
- Every endpoint is protected by the global `JwtAuthGuard`; public routes opt out with `@Public()`; `@CurrentUser()` exposes `JwtPayload { sub, email }`. _(from phase 02)_
- Services throw `DomainException` subclasses (`src/common/exceptions/domain.exception.ts`); `DomainExceptionFilter` maps them to `{ statusCode, error, message }`. _(from phase 02)_
- Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`; validation errors → `VALIDATION_ERROR`. _(from phase 02)_
- `ThrottlerGuard` is an `APP_GUARD` (10 req / 60 s per IP) applying to every route; E2E suites clear `ThrottlerStorage` in `beforeEach`. _(from phase 02)_
- Channel creation/ownership logic lives in `ChannelsModule`/`ChannelsService` (extracted in SI-02.15); other modules call it instead of touching `Channel` directly. _(from phase 02)_
- Controllers carry `@ApiTags`, `@ApiOperation`, one `@ApiResponse` per status, `ApiErrorEnvelope` for errors, `@ApiBearerAuth('access-token')` on protected handlers. _(from openapi-docs-nestjs)_
- Tests run inside the `nestjs-api` container with `--runInBand`; integration specs use `createTestDataSource` + `cleanAllTables` from `src/test/create-test-data-source.ts`. _(from phase 02)_
- Container-to-container hosts always use the Compose service name, never `localhost`. _(from root CLAUDE.md, phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | Delivered later by `phase-02-auth-frontend`; not related to Phase 03. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, relations (real DB) |
| Service with branching + DB | Unit (mocked collaborators) + Integration (real DB) |
| Service with side-effect dependency (storage, queue) | Integration with the real capture service |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only (no unit tests) |
| DTO | E2E: one validation wiring test per endpoint |
| Guard with custom logic | Unit + E2E |
| Migration | Integration: migration runner apply/revert (restore schema in `afterAll`) |

External systems per `references/external-systems.md`: PostgreSQL — real (Docker); **Object Storage — "Local Filesystem" adapter in dev/tests**; Message Queue — real broker in Docker (technology TBD at the time the guide was written).

### next-frontend

_Deferred subproject for this phase — no testing requirements._
