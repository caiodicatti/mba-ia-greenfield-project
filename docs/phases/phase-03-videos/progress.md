# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 4/14 completed

_Execution mode: continuous (user requested no per-SI pauses). Tests run directly in the `nestjs-api` container (`--runInBand`)._

### SI-03.1 — Infraestrutura Docker: MinIO, RabbitMQ e FFmpeg
- **Status:** completed
- **Tests:** no tests (Infra) — verified: minio/rabbitmq healthy, minio-init exited 0, bucket private, management UI 200, ffmpeg/ffprobe 5.1.9 in nestjs-api
- **Observations:** 
  - MinIO image is `cgr.dev/chainguard/minio` pinned by digest (official `minio/minio` images are no longer publicly pullable) — per TD-05.
  - Host port 5432 is held by another local project; a git-excluded `compose.override.yaml` remaps `db` to 15432 on this machine only (not part of the deliverable).

### SI-03.2 — Dependências e Namespaces de Configuração
- **Status:** completed
- **Tests:** 12 passing (src/config)
- **Observations:** 
  - Installed @aws-sdk/client-s3 / @aws-sdk/s3-request-presigner 3.1185.0, @golevelup/nestjs-rabbitmq 7.1.2, @types/amqplib 0.10.8 (dev).
  - Typed the `validate` helper in `env.validation.integration-spec.ts` (Joi returns `any`); this also clears 2 lint errors that already existed in that file.

### SI-03.3 — StorageModule: Cliente S3, Multipart e URLs Pré-assinadas
- **Status:** completed
- **Tests:** 7 passing (2 unit storage.module.spec, 5 integration against real MinIO)
- **Observations:** 
  - Added `src/test/storage-test.helpers.ts`: tests run inside the Docker network, so presigned URLs are signed for `S3_ENDPOINT` (the test process plays the external client); also a prefix-cleanup helper.
  - Error mapping lives in `storage.errors.ts` (`MultipartUploadNotFoundError`) — a storage-level error, translated to domain exceptions by VideosService.

### SI-03.4 — MessagingModule: Topologia RabbitMQ (fila, retry e DLQ)
- **Status:** completed
- **Tests:** 4 passing (integration, real RabbitMQ) — storage/config suites re-run green; existing e2e 52/52 with the new Jest setup (after fixing the e2e config paths: `rootDir` of `test/jest-e2e.json` is `test/`)
- **Observations:** 
  - Tests use a dedicated vhost `streamtube_test` (created by Jest `globalSetup` → `src/test/global-setup.ts` via the management API; `src/test/test-env.ts` points `RABBITMQ_URL` at it) so the `video-worker` container never consumes test messages. The same setup file signs presigned URLs for `S3_ENDPOINT` in tests (replaces the per-test helper from SI-03.3; planned in SI-03.13 as `test/e2e-env.ts`, centralized here for both Jest configs).
  - `amqp-connection-manager@5` (dependency of golevelup 7.1.2) requires the ESM-only `promise-breaker@7`; Node 25 handles it natively but Jest's CJS runtime does not — both Jest configs transpile only that package with ts-jest (`transformIgnorePatterns`).
  - golevelup keeps its connection manager and `bootstrapped` flag static: in a single process the consumer app must be initialized before any publisher-only app (relevant for SI-03.13).
  - Out of scope, handled as separate PRs merged into dev before continuing: #1 lint baseline (148 pre-existing errors), #2 `.env.example` MAIL_FROM quoting (DG-2), #3 `node_modules` in a Docker volume (module loading through the Windows bind mount took ~44 s and broke Jest's 5 s hook timeout).

### SI-03.5 — Entidade Video e Migration CreateVideos
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.6 — Consulta do Canal do Usuário em ChannelsService
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.7 — Autenticação Opcional em Rotas Públicas
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.8 — VideosService: Pré-cadastro, URLs de Parte e Conclusão do Upload
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.9 — Endpoints de Upload (VideosController)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.10 — Leitura Pública, Streaming, Download e Thumbnail
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.11 — MediaProbeService: ffprobe e Thumbnail com Timeout
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.12 — Worker de Vídeo: Consumer, Retry/DLQ e Container
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.13 — Fluxo Completo Upload → Processamento → Streaming
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.14 — Contrato OpenAPI e Documentação de IA
- **Status:** pending
- **Tests:** —
- **Observations:** none
