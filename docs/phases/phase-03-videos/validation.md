---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 21
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-04T19:42:18-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-04T19:40:55-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-04T18:41:40-03:00"
issues:
  - id: AMB-1
    status: open
    summary: "Download: anonymous viewers or authenticated users only?"
  - id: AMB-2
    status: open
    summary: "Upload ownership/route shape: caller's channel vs explicit channel id"
  - id: MD-1
    status: open
    summary: "No decision on abandoned multipart uploads / storage growth"
  - id: MD-2
    status: open
    summary: "No decision on FFmpeg/ffprobe timeouts (hung process blocks worker)"
  - id: DG-1
    status: open
    summary: "ChannelsService has no lookup of a user's channel (needed by videos)"
  - id: DG-2
    status: open
    summary: ".env.example MAIL_FROM unquoted breaks `docker compose` env parsing"
  - id: ICC-1
    status: open
    summary: "Testing guide prescribes local-filesystem storage; TD-05/TD-13 use MinIO"
  - id: ICC-2
    status: open
    summary: "Global 10 req/min throttle would hit public playback/download routes"
  - id: ICC-3
    status: open
    summary: "TD-12 changes phase-02 JwtAuthGuard behavior on @Public routes"
  - id: OQ-1
    status: open
    summary: "TD-01 pending — Message Queue Technology"
  - id: OQ-2
    status: open
    summary: "TD-02 pending — NestJS ↔ RabbitMQ Integration Library"
  - id: OQ-3
    status: open
    summary: "TD-03 pending — Queue Topology, Retries and Dead-Letter Handling"
  - id: OQ-4
    status: open
    summary: "TD-04 pending — Upload Protocol for Files up to 10GB"
  - id: OQ-5
    status: open
    summary: "TD-05 pending — Object Storage Usage"
  - id: OQ-6
    status: open
    summary: "TD-06 pending — Video Worker Runtime and Deployment"
  - id: OQ-7
    status: open
    summary: "TD-07 pending — Media Probing and Thumbnail Extraction"
  - id: OQ-8
    status: open
    summary: "TD-08 pending — Unique Video URL Identifier"
  - id: OQ-9
    status: open
    summary: "TD-09 pending — Streaming and Download Delivery"
  - id: OQ-10
    status: open
    summary: "TD-10 pending — Video Status Lifecycle and Processing Idempotency"
  - id: OQ-11
    status: open
    summary: "TD-11 pending — Upload Limits and Policies"
  - id: OQ-12
    status: open
    summary: "TD-12 pending — Access to Non-Ready Videos on Public Routes"
  - id: OQ-13
    status: open
    summary: "TD-13 pending — Test Strategy for Storage, Queue and Worker"
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

- **AMB-1** — Capability "Download do vídeo pelo usuário" does not say whether "usuário" means any viewer (the project overview states anonymous users watch freely, and Fase 05 lists "Botão de download do vídeo" next to "Acesso anônimo à visualização") or only authenticated users. TD-09 defines *how* bytes are delivered but not *who* may download. Explicit choice: (a) download is public under the same rule as streaming (ready videos for anyone, non-ready only for the owner); (b) download requires authentication.
- **AMB-2** — No capability states who may start/complete an upload nor how the target channel is identified. The overview says uploads are for registered users and Fase 02 created exactly one channel per user. Explicit choice: (a) `POST /videos` always targets the authenticated user's own channel (derived from the JWT `sub`), and only that channel's owner may re-sign parts, list parts or complete; (b) `POST /channels/{channelId}/videos` with an explicit channel id plus an ownership check.

### Missing Decisions

- **MD-1** — "Pontos de Atenção" asks to plan storage growth and costs, and TD-04 notes that abandoned multipart uploads consume storage until aborted, but no TD decides how incomplete uploads (and their parts) are reclaimed. Explicit choice: add the policy to an existing storage TD (e.g., TD-05 revision) or create a new TD.
- **MD-2** — TD-07 runs `ffprobe`/`ffmpeg` against a network URL, but no TD bounds their runtime. A stalled HTTP read or a pathological file can hang the child process forever, blocking the consumer (prefetch) and leaving the video in `processing`. Explicit choice: decide timeouts and how a timeout is classified (retryable vs permanent) — TD-07/TD-03 revision or new TD.

### Dependency Gaps

- **DG-1** — Videos belong to a channel, but Phase 02's `ChannelsService` only exposes `createChannel(userId, email)`; there is no way for another module to resolve the caller's channel (`findByUserId`) without touching the `Channel` repository directly, which the inherited convention "channel logic lives in ChannelsModule" forbids. Explicit choice: add a channel lookup method to `ChannelsService` (owned by `ChannelsModule`) as part of this phase's plan.
- **DG-2** — The new Compose services (MinIO, RabbitMQ, worker) are brought up with `docker compose up`, which interpolates `nestjs-project/.env`. Copying the committed `.env.example` (as the README instructs) yields `MAIL_FROM="StreamTube" <noreply@streamtube.com>`, which Compose rejects (`unexpected character "<"`), so the stack cannot start from a fresh clone — a pre-existing Phase 02 defect that blocks this phase's infra deliverable. Explicit choice: fix it in a separate `bugfix/*` change (per CLAUDE.md "Scope Limits") and only add the new Phase 03 variables to `.env.example` in this phase.

### Inherited Constraint Conflicts

- **ICC-1** — `testing-guide-nestjs-project/references/external-systems.md` prescribes "Object Storage — Local Filesystem" adapter for dev/tests, while TD-05 (MinIO via S3 API) and TD-13 (real MinIO in integration/e2e) — and the challenge rule "não mocke o que dá para rodar com a infra do Compose" — require the real S3-compatible service. Explicit choice: decide TD-13 and update the testing-guide reference so the documented strategy matches the implementation.
- **ICC-2** — Inherited `phase-02-auth/TD-08`: `ThrottlerGuard` is an `APP_GUARD` (10 req / 60 s per IP) applied to every route. TD-09/TD-12 expose public `GET /videos/{slug}`, `/stream`, `/download` and `/thumbnail` to anonymous viewers; a page showing a few thumbnails plus a player would exceed 10 requests per minute per IP. Explicit choice: (a) exempt the public video read routes with `@SkipThrottle()` and keep the default limit on authenticated upload routes; (b) keep the global limit everywhere.
- **ICC-3** — Inherited `phase-02-auth/TD-02` implementation: `JwtAuthGuard` returns early on `@Public()` routes without reading the token. TD-12 (recommended Option A) requires the guard to attach `request.user` on public routes when a valid token is present. Explicit choice: (a) accept the revision of the guard as part of this phase (protected-route behavior unchanged; invalid/absent token on public routes ignored), with regression tests; (b) choose TD-12 Option B/C instead.

### Unresolved Open Questions

- **OQ-1** — TD-01 pending — Message Queue Technology. Resolution: fill the **Decision:** field of TD-01 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run /plan-validate 3.
- **OQ-2** — TD-02 pending — NestJS ↔ RabbitMQ Integration Library. Resolution: fill the **Decision:** field of TD-02, then re-run /plan-validate 3.
- **OQ-3** — TD-03 pending — Queue Topology, Retries and Dead-Letter Handling. Resolution: fill the **Decision:** field of TD-03, then re-run /plan-validate 3.
- **OQ-4** — TD-04 pending — Upload Protocol for Files up to 10GB. Resolution: fill the **Decision:** field of TD-04, then re-run /plan-validate 3.
- **OQ-5** — TD-05 pending — Object Storage Usage. Resolution: fill the **Decision:** field of TD-05, then re-run /plan-validate 3.
- **OQ-6** — TD-06 pending — Video Worker Runtime and Deployment. Resolution: fill the **Decision:** field of TD-06, then re-run /plan-validate 3.
- **OQ-7** — TD-07 pending — Media Probing and Thumbnail Extraction. Resolution: fill the **Decision:** field of TD-07, then re-run /plan-validate 3.
- **OQ-8** — TD-08 pending — Unique Video URL Identifier. Resolution: fill the **Decision:** field of TD-08, then re-run /plan-validate 3.
- **OQ-9** — TD-09 pending — Streaming and Download Delivery. Resolution: fill the **Decision:** field of TD-09, then re-run /plan-validate 3.
- **OQ-10** — TD-10 pending — Video Status Lifecycle and Processing Idempotency. Resolution: fill the **Decision:** field of TD-10, then re-run /plan-validate 3.
- **OQ-11** — TD-11 pending — Upload Limits and Policies. Resolution: fill the **Decision:** field of TD-11, then re-run /plan-validate 3.
- **OQ-12** — TD-12 pending — Access to Non-Ready Videos on Public Routes. Resolution: fill the **Decision:** field of TD-12, then re-run /plan-validate 3.
- **OQ-13** — TD-13 pending — Test Strategy for Storage, Queue and Worker. Resolution: fill the **Decision:** field of TD-13, then re-run /plan-validate 3.

### UI Coverage Gaps

_None._ _(no UI scope in this phase)_

## Resolved Issues

_No issues resolved yet._
