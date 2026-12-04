---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 1
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-04T19:44:46-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-04T19:43:47-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-04T18:41:40-03:00"
issues:
  - id: AMB-1
    status: resolved
    summary: "Download: anonymous viewers or authenticated users only?"
    resolved_by: "phase-03-videos/TD-09 (revision)"
  - id: AMB-2
    status: resolved
    summary: "Upload ownership/route shape: caller's channel vs explicit channel id"
    resolved_by: "phase-03-videos/TD-12 (revision)"
  - id: MD-1
    status: resolved
    summary: "No decision on abandoned multipart uploads / storage growth"
    resolved_by: "phase-03-videos/TD-05 (revision)"
  - id: MD-2
    status: resolved
    summary: "No decision on FFmpeg/ffprobe timeouts (hung process blocks worker)"
    resolved_by: "phase-03-videos/TD-07 (revision)"
  - id: DG-1
    status: resolved
    summary: "ChannelsService has no lookup of a user's channel (needed by videos)"
    resolved_by: "phase-03-videos/TD-12 (revision — ChannelsService.findByUserId in plan)"
  - id: DG-2
    status: resolved
    summary: ".env.example MAIL_FROM unquoted breaks `docker compose` env parsing"
    resolved_by: "separate task bugfix/env-example-mail-from (out of phase scope)"
  - id: ICC-1
    status: resolved
    summary: "Testing guide prescribes local-filesystem storage; TD-05/TD-13 use MinIO"
    resolved_by: "phase-03-videos/TD-13 (revision)"
  - id: ICC-2
    status: resolved
    summary: "Global 10 req/min throttle would hit public playback/download routes"
    resolved_by: "phase-03-videos/TD-09 (revision)"
  - id: ICC-3
    status: resolved
    summary: "TD-12 changes phase-02 JwtAuthGuard behavior on @Public routes"
    resolved_by: "phase-02-auth/TD-02 (revision) + phase-03-videos/TD-12"
  - id: OQ-1
    status: resolved
    summary: "TD-01 pending — Message Queue Technology"
    resolved_by: "phase-03-videos/TD-01"
  - id: OQ-2
    status: resolved
    summary: "TD-02 pending — NestJS ↔ RabbitMQ Integration Library"
    resolved_by: "phase-03-videos/TD-02"
  - id: OQ-3
    status: resolved
    summary: "TD-03 pending — Queue Topology, Retries and Dead-Letter Handling"
    resolved_by: "phase-03-videos/TD-03"
  - id: OQ-4
    status: resolved
    summary: "TD-04 pending — Upload Protocol for Files up to 10GB"
    resolved_by: "phase-03-videos/TD-04"
  - id: OQ-5
    status: resolved
    summary: "TD-05 pending — Object Storage Usage"
    resolved_by: "phase-03-videos/TD-05"
  - id: OQ-6
    status: resolved
    summary: "TD-06 pending — Video Worker Runtime and Deployment"
    resolved_by: "phase-03-videos/TD-06"
  - id: OQ-7
    status: resolved
    summary: "TD-07 pending — Media Probing and Thumbnail Extraction"
    resolved_by: "phase-03-videos/TD-07"
  - id: OQ-8
    status: resolved
    summary: "TD-08 pending — Unique Video URL Identifier"
    resolved_by: "phase-03-videos/TD-08"
  - id: OQ-9
    status: resolved
    summary: "TD-09 pending — Streaming and Download Delivery"
    resolved_by: "phase-03-videos/TD-09"
  - id: OQ-10
    status: resolved
    summary: "TD-10 pending — Video Status Lifecycle and Processing Idempotency"
    resolved_by: "phase-03-videos/TD-10"
  - id: OQ-11
    status: resolved
    summary: "TD-11 pending — Upload Limits and Policies"
    resolved_by: "phase-03-videos/TD-11"
  - id: OQ-12
    status: resolved
    summary: "TD-12 pending — Access to Non-Ready Videos on Public Routes"
    resolved_by: "phase-03-videos/TD-12"
  - id: OQ-13
    status: resolved
    summary: "TD-13 pending — Test Strategy for Storage, Queue and Worker"
    resolved_by: "phase-03-videos/TD-13"
  - id: AMB-3
    status: open
    summary: "Completion: order of DB status update vs job publish not decided"
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

- **AMB-3** — TD-04 (complete multipart upload), TD-10 (`draft → processing` on completion) and TD-03 (job delivery) are decided, but none states the order of the three side effects on `POST /videos/{id}/upload/complete` — S3 `CompleteMultipartUpload`, the DB status change and the `video.uploaded` publish — nor what happens when the publish fails after the DB row says `processing` (the video would be stuck: no message, no worker) or when the client retries a completion whose multipart upload was already completed in storage (MinIO answers `NoSuchUpload`). Explicit choice: (a) complete in storage first, then change the status and publish with publisher confirms inside one DB transaction (publish failure rolls the status back to `draft`; a retried completion treats `NoSuchUpload` + existing object as already completed); (b) transactional outbox table relayed to the broker; (c) publish first, then update status.

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._ _(no UI scope in this phase)_

## Resolved Issues

- **AMB-1** _(resolved_by phase-03-videos/TD-09 (revision))_ — Download: anonymous viewers or authenticated users only?.
- **AMB-2** _(resolved_by phase-03-videos/TD-12 (revision))_ — Upload ownership/route shape: caller's channel vs explicit channel id.
- **MD-1** _(resolved_by phase-03-videos/TD-05 (revision))_ — No decision on abandoned multipart uploads / storage growth.
- **MD-2** _(resolved_by phase-03-videos/TD-07 (revision))_ — No decision on FFmpeg/ffprobe timeouts (hung process blocks worker).
- **DG-1** _(resolved_by phase-03-videos/TD-12 (revision — ChannelsService.findByUserId in plan))_ — ChannelsService has no lookup of a user's channel (needed by videos).
- **DG-2** _(resolved_by separate task bugfix/env-example-mail-from (out of phase scope))_ — .env.example MAIL_FROM unquoted breaks `docker compose` env parsing.
- **ICC-1** _(resolved_by phase-03-videos/TD-13 (revision))_ — Testing guide prescribes local-filesystem storage; TD-05/TD-13 use MinIO.
- **ICC-2** _(resolved_by phase-03-videos/TD-09 (revision))_ — Global 10 req/min throttle would hit public playback/download routes.
- **ICC-3** _(resolved_by phase-02-auth/TD-02 (revision) + phase-03-videos/TD-12)_ — TD-12 changes phase-02 JwtAuthGuard behavior on @Public routes.
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — TD-01 pending — Message Queue Technology.
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — TD-02 pending — NestJS ↔ RabbitMQ Integration Library.
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — TD-03 pending — Queue Topology, Retries and Dead-Letter Handling.
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — TD-04 pending — Upload Protocol for Files up to 10GB.
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — TD-05 pending — Object Storage Usage.
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — TD-06 pending — Video Worker Runtime and Deployment.
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — TD-07 pending — Media Probing and Thumbnail Extraction.
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — TD-08 pending — Unique Video URL Identifier.
- **OQ-9** _(resolved_by phase-03-videos/TD-09)_ — TD-09 pending — Streaming and Download Delivery.
- **OQ-10** _(resolved_by phase-03-videos/TD-10)_ — TD-10 pending — Video Status Lifecycle and Processing Idempotency.
- **OQ-11** _(resolved_by phase-03-videos/TD-11)_ — TD-11 pending — Upload Limits and Policies.
- **OQ-12** _(resolved_by phase-03-videos/TD-12)_ — TD-12 pending — Access to Non-Ready Videos on Public Routes.
- **OQ-13** _(resolved_by phase-03-videos/TD-13)_ — TD-13 pending — Test Strategy for Storage, Queue and Worker.
