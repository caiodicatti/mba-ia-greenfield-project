---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-04T19:46:33-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-04T19:46:26-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-04T19:46:15-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-04T18:41:40-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o upload de vídeos de até 10GB direto ao object storage (MinIO/S3) via multipart com URLs pré-assinadas, com pré-cadastro do vídeo como rascunho, processamento automático em segundo plano por um worker FFmpeg consumindo uma fila RabbitMQ (duração, metadados e thumbnail), URL única por vídeo, reprodução via streaming com Range/206 e download — com storage, fila e worker subindo via Docker Compose.

---

## Step Implementations

### SI-03.1 — Infraestrutura Docker: MinIO, RabbitMQ e FFmpeg

**Description:** Adiciona ao `compose.yaml` os serviços de object storage (com criação automática do bucket) e de fila, e instala o FFmpeg na imagem de desenvolvimento — pré-requisito de todos os SIs que exercitam infraestrutura real.

**Technical actions:**

1. Adicionar o serviço `minio` em `nestjs-project/compose.yaml` — imagem `cgr.dev/chainguard/minio` fixada por digest, `server /data --console-address :9001`, portas `9000`/`9001`, volume nomeado `minio-data`, `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD` a partir de `S3_ACCESS_KEY`/`S3_SECRET_KEY`, `MINIO_API_STALE_UPLOADS_EXPIRY=24h` e healthcheck `mc ready local` (per `phase-03-videos/TD-05`)
2. Adicionar o serviço one-shot `minio-init` — mesma imagem, `entrypoint: sh`, `mc alias set` + `mc mb --ignore-existing` do bucket `S3_BUCKET` (bucket privado); `depends_on: minio: service_healthy` (per `phase-03-videos/TD-05`)
3. Adicionar o serviço `rabbitmq` — imagem `rabbitmq:4.1-management`, portas `5672`/`15672`, `RABBITMQ_DEFAULT_USER`/`RABBITMQ_DEFAULT_PASS`, volume `rabbitmq-data`, healthcheck `rabbitmq-diagnostics -q check_port_connectivity` (per `phase-03-videos/TD-01`)
4. Fazer `nestjs-api` depender de `minio` (healthy), `minio-init` (completed successfully) e `rabbitmq` (healthy)
5. Instalar `ffmpeg` em `Dockerfile.dev` (`apt install -y ffmpeg`) — usado pelo worker e pelos testes (per `phase-03-videos/TD-07`, `phase-03-videos/TD-13`)
6. Adicionar a `.env.example` as variáveis `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_PRESIGN_EXPIRES_SECONDS`, `RABBITMQ_USER`, `RABBITMQ_PASSWORD`, `RABBITMQ_URL`, `VIDEO_MAX_SIZE_BYTES`, `UPLOAD_PART_SIZE_BYTES`, `WORKER_MAX_ATTEMPTS`, `WORKER_RETRY_DELAY_MS`, `WORKER_FFMPEG_TIMEOUT_MS` com defaults compatíveis com o Compose (hosts = nomes de serviço; `S3_PUBLIC_ENDPOINT=http://localhost:9000` por ser consumido fora da rede Docker) (per `phase-03-videos/TD-05`, `phase-03-videos/TD-11`)

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` sobe `minio`, `rabbitmq` e `nestjs-api`; `docker compose ps` mostra `minio` e `rabbitmq` como `healthy` e `minio-init` como `exited (0)`
- O bucket `S3_BUCKET` existe após o `minio-init` (`mc ls`) e não é público
- A UI de management do RabbitMQ responde em `http://localhost:15672`
- `docker compose exec nestjs-api ffmpeg -version` e `ffprobe -version` executam com sucesso

---

### SI-03.2 — Dependências e Namespaces de Configuração

**Description:** Instala as bibliotecas decididas e cria os namespaces de configuração de storage, fila, vídeos e processamento, validados pelo schema Joi — contrato único de variáveis de ambiente da fase.

**Technical actions:**

1. Instalar `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`, `@golevelup/nestjs-rabbitmq@^7.1.2` e (dev) `@types/amqplib@^0.10.x` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-05`)
2. Criar `src/config/storage.config.ts` — `registerAs('storage', …)`: `endpoint`, `publicEndpoint`, `region`, `accessKey`, `secretKey`, `bucket`, `presignExpiresSeconds` (per `phase-03-videos/TD-05`)
3. Criar `src/config/rabbitmq.config.ts` — `registerAs('rabbitmq', …)`: `url` (per `phase-03-videos/TD-02`)
4. Criar `src/config/videos.config.ts` — `registerAs('videos', …)`: `maxSizeBytes`, `partSizeBytes` (per `phase-03-videos/TD-11`)
5. Criar `src/config/video-processing.config.ts` — `registerAs('videoProcessing', …)`: `maxAttempts`, `retryDelayMs`, `ffmpegTimeoutMs` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-07`)
6. Estender `src/config/env.validation.ts` com as novas chaves: `S3_*` e `RABBITMQ_URL` obrigatórias com defaults de Compose; `UPLOAD_PART_SIZE_BYTES` com `min(5242880)`; `VIDEO_MAX_SIZE_BYTES` default `10737418240`; `WORKER_MAX_ATTEMPTS` `min(1)` default `3`; `WORKER_RETRY_DELAY_MS` default `5000`; `WORKER_FFMPEG_TIMEOUT_MS` default `120000`
7. Registrar os quatro namespaces no `load` do `ConfigModule.forRoot` de `AppModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: defaults aplicados e rejeição de `UPLOAD_PART_SIZE_BYTES` < 5 MiB | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — as variáveis referenciam os serviços do Compose

**Acceptance criteria:**

- A aplicação inicializa com o `.env` derivado de `.env.example`; a suíte existente continua verde
- `UPLOAD_PART_SIZE_BYTES=1024` faz a validação de ambiente falhar no bootstrap
- Sem as variáveis opcionais, os defaults `10737418240` / `67108864` / `3` / `5000` / `120000` são aplicados

---

### SI-03.3 — StorageModule: Cliente S3, Multipart e URLs Pré-assinadas

**Description:** Encapsula todo acesso ao object storage em `StorageService` (módulo próprio, reutilizado pela API e pelo worker), com dois clientes S3 — interno para operações do servidor e público apenas para assinar URLs entregues a clientes externos.

**Technical actions:**

1. Criar `src/storage/storage.constants.ts` — tokens `S3_INTERNAL_CLIENT`, `S3_PUBLIC_CLIENT` e o limite S3 `S3_MAX_PARTS = 10000` (`as const`)
2. Criar `src/storage/storage.module.ts` — providers `useFactory` dos dois `S3Client` (`forcePathStyle: true`, `requestChecksumCalculation`/`responseChecksumValidation: 'WHEN_REQUIRED'`, endpoints `storage.endpoint` e `storage.publicEndpoint`) + `StorageService`; exporta `StorageService` (per `phase-03-videos/TD-05`)
3. Criar `src/storage/storage.service.ts` com: `createMultipartUpload(key, contentType)`, `presignUploadPart(key, uploadId, partNumber)`, `listParts(key, uploadId)` (paginado por `NextPartNumberMarker`), `completeMultipartUpload(key, uploadId, parts)` (partes ordenadas por `PartNumber`), `objectExists(key)` (`HeadObject`), `presignGetObject(key, { contentType, downloadFileName? })` (`ResponseContentDisposition: attachment` quando há `downloadFileName`), `presignInternalGetObject(key)` (assinado pelo cliente interno — leitura do worker/FFmpeg), `putObject(key, body, contentType)` (per `phase-03-videos/TD-04`, `phase-03-videos/TD-09`)
4. Mapear `NoSuchUpload` de `completeMultipartUpload` para o erro de domínio `MultipartUploadNotFoundError` (consumido pelo fluxo idempotente de conclusão — `phase-03-videos/TD-10` revisão)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageModule` | Unit: compilação do módulo com config | `src/storage/storage.module.spec.ts` |
| `StorageService` | Integration (MinIO real): multipart em 2 partes via URLs pré-assinadas → `listParts` → `complete` → `objectExists`; `NoSuchUpload` mapeado; GET pré-assinado com `Range` responde `206`; download com `Content-Disposition: attachment`; `putObject` | `src/storage/storage.service.integration-spec.ts` |

**Dependencies:** SI-03.2 — usa `storage.config`

**Acceptance criteria:**

- Um upload multipart de duas partes enviado por `fetch` às URLs pré-assinadas é concluído e o objeto existe no bucket
- Uma URL de GET pré-assinada responde `206 Partial Content` com `Content-Range` a um request com `Range: bytes=0-99`
- URLs entregues a clientes usam o host de `S3_PUBLIC_ENDPOINT`; operações internas usam `S3_ENDPOINT`

---

### SI-03.4 — MessagingModule: Topologia RabbitMQ (fila, retry e DLQ)

**Description:** Declara a conexão e a topologia da fila de processamento (exchange principal, fila de trabalho, fila de retry com TTL e DLX/DLQ) em um módulo compartilhado pela API (publisher) e pelo worker (consumer).

**Technical actions:**

1. Criar `src/messaging/messaging.constants.ts` — `VIDEO_EXCHANGES = { MAIN: 'streamtube.videos', DLX: 'streamtube.videos.dlx' }`, `VIDEO_QUEUES = { PROCESSING: 'videos.processing', RETRY: 'videos.processing.retry', DLQ: 'videos.processing.dlq' }`, `VIDEO_ROUTING_KEYS = { UPLOADED: 'video.uploaded', FAILED: 'video.processing.failed' }`, `RETRY_COUNT_HEADER = 'x-retry-count'` (`as const`) (per `phase-03-videos/TD-03`)
2. Criar `src/messaging/messaging.types.ts` — interface `VideoUploadedMessage` (ver `### Events/Messages`)
3. Criar `src/messaging/messaging.module.ts` — `RabbitMQModule.forRootAsync` com `uri` de `rabbitmq.config`, exchanges `direct` duráveis, filas duráveis: `videos.processing` (bind `video.uploaded`, `deadLetterExchange: streamtube.videos.dlx`, `deadLetterRoutingKey: video.processing.failed`), `videos.processing.retry` (sem consumidor; `deadLetterExchange: streamtube.videos`, `deadLetterRoutingKey: video.uploaded`), `videos.processing.dlq` (bind no DLX com `video.processing.failed`); `prefetchCount: 1`; exporta `RabbitMQModule` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `MessagingModule` | Integration (RabbitMQ real): topologia declarada (`checkQueue`/`checkExchange`); mensagem publicada em `video.uploaded` chega em `videos.processing`; mensagem rejeitada sem requeue é roteada para `videos.processing.dlq`; mensagem com `expiration` na fila de retry volta para `videos.processing` | `src/messaging/messaging.module.integration-spec.ts` |

**Dependencies:** SI-03.2 — usa `rabbitmq.config`

**Acceptance criteria:**

- Ao inicializar o módulo, as 2 exchanges e as 3 filas existem no broker com os argumentos de dead-letter
- Uma mensagem rejeitada (`nack` sem requeue) em `videos.processing` aparece em `videos.processing.dlq`
- Uma mensagem publicada em `videos.processing.retry` com `expiration` reaparece em `videos.processing` após o TTL

---

### SI-03.5 — Entidade Video e Migration CreateVideos

**Description:** Cria a entidade `Video` ligada ao canal (status, chaves de storage, duração, metadados, slug da URL única) e a migration correspondente, mantendo os helpers de teste e o teste do migration runner consistentes com o novo schema.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` — `@Entity('videos')` conforme `### Data Model` (enum `VideoStatus`, `bigint` com transformer numérico para `size_bytes`, `numeric` com transformer para `duration_seconds`, `jsonb` para `metadata`, `upload_id` com `select: false`) (per `phase-03-videos/TD-08`, `phase-03-videos/TD-10`)
2. Adicionar `@OneToMany(() => Video, (video) => video.channel)` em `src/channels/entities/channel.entity.ts` (ambos os lados da relação)
3. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])`
4. Gerar `src/database/migrations/<timestamp>-CreateVideos.ts` via `npm run migration:generate` e revisar (enum `videos_status_enum`, FK `channel_id → channels.id ON DELETE CASCADE`, índices únicos/simples)
5. Atualizar `cleanAllTables` em `src/test/create-test-data-source.ts` para apagar `videos` antes de `channels`
6. Atualizar `src/database/migrations.integration-spec.ts` — incluir `CreateVideos`, a tabela `videos` e o drop dos tipos enum gerenciados (`DROP TYPE IF EXISTS … CASCADE`) no `beforeAll`, para que o teste seja repetível num banco já migrado

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: slug único, `status` default `draft`, FK com cascade ao apagar o canal, `metadata` jsonb, `size_bytes` > 2^31 preservado como número, `upload_id` fora do SELECT padrão | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: apply/revert das 3 migrations, repetível em banco já migrado | `src/database/migrations.integration-spec.ts` |

**Dependencies:** none _(schema independente da infra nova)_

**Acceptance criteria:**

- `npm run migration:run` cria a tabela `videos` com FK para `channels` e índice único em `slug`
- Inserir dois vídeos com o mesmo `slug` falha com violação de unicidade
- Apagar um canal apaga seus vídeos
- `migrations.integration-spec.ts` passa duas vezes seguidas no mesmo banco

---

### SI-03.6 — Consulta do Canal do Usuário em ChannelsService

**Description:** Expõe em `ChannelsService` a busca do canal de um usuário, para que o módulo de vídeos resolva o canal do chamador sem tocar no repositório de `Channel` (resolve DG-1).

**Technical actions:**

1. Adicionar `findByUserId(userId): Promise<Channel>` em `src/channels/channels.service.ts` — lança `ChannelNotFoundException` quando não existe (per `phase-03-videos/TD-12` revisão)
2. Adicionar `ChannelNotFoundException` (`CHANNEL_NOT_FOUND`, 404) em `src/common/exceptions/domain.exception.ts`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `ChannelsService.findByUserId` | Unit: retorna o canal / lança `ChannelNotFoundException` | `src/channels/channels.service.spec.ts` |
| `ChannelsService.findByUserId` | Integration: busca real pelo `user_id` | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `findByUserId` retorna o canal criado no cadastro do usuário
- Para um `userId` sem canal, lança `ChannelNotFoundException`

---

### SI-03.7 — Autenticação Opcional em Rotas Públicas

**Description:** Ajusta o `JwtAuthGuard` global para anexar `request.user` em rotas `@Public()` quando há um Bearer válido, sem mudar o comportamento das rotas protegidas — base para o dono enxergar seus vídeos não prontos (resolve ICC-3).

**Technical actions:**

1. Em `src/auth/guards/jwt-auth.guard.ts`, nas rotas públicas: se houver `Authorization: Bearer <token>` válido, anexar o payload em `request.user`; token ausente ou inválido é ignorado e a rota segue anônima (per `phase-03-videos/TD-12`, `phase-02-auth/TD-02` revisão)
2. Manter `CurrentUser` retornando `undefined` quando não há usuário (tipo `JwtPayload | undefined` no consumo em rotas públicas)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `JwtAuthGuard` | Unit: rota pública sem token → passa sem `user`; com token válido → passa com `user`; com token inválido → passa sem `user`; rota protegida inalterada (401 sem/ com token inválido) | `src/auth/guards/jwt-auth.guard.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Rotas públicas existentes (`/auth/*`) continuam respondendo igual com e sem `Authorization`
- Rotas protegidas continuam respondendo `401` sem token ou com token inválido (suíte `auth.e2e-spec.ts` verde)

---

### SI-03.8 — VideosService: Pré-cadastro, URLs de Parte e Conclusão do Upload

**Description:** Implementa as regras do upload no serviço de vídeos — pré-cadastro como rascunho com slug único, emissão/reemissão de URLs de parte, listagem de partes para retomada e conclusão com publicação do job na fila na ordem decidida.

**Technical actions:**

1. Criar `src/videos/slug.util.ts` — `generateVideoSlug()`: 8 bytes de `crypto.randomBytes` em base64url (11 caracteres) (per `phase-03-videos/TD-08`)
2. Criar `src/videos/videos.constants.ts` — prefixos de chave (`videos/{id}/original`, `thumbnails/{id}.jpg`), `MAX_SLUG_ATTEMPTS`, regex de content type `video/*`
3. Criar `src/videos/video-events.publisher.ts` — `VideoEventsPublisher.publishVideoUploaded(video)`: `AmqpConnection.publish` em `streamtube.videos`/`video.uploaded`, `persistent: true`, `messageId`, header `x-retry-count: 0`, aguardando o confirm (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`)
4. Criar `src/videos/videos.service.ts`:
   - `initiateUpload(userId, dto)`: valida tamanho ≤ `videos.maxSizeBytes` e content type; resolve o canal via `ChannelsService.findByUserId`; cria o vídeo `draft` com slug (retry em violação de unicidade do slug); `StorageService.createMultipartUpload`; calcula `part_count = ceil(size / partSizeBytes)` e devolve URLs pré-assinadas de todas as partes (per `phase-03-videos/TD-04`, `phase-03-videos/TD-10`, `phase-03-videos/TD-11`)
   - `createPartUrls(userId, videoId, partNumbers)` e `listUploadedParts(userId, videoId)`: só o dono, só em `draft`, `part_number` em `1..part_count` (per `phase-03-videos/TD-04`, `phase-03-videos/TD-12` revisão)
   - `completeUpload(userId, videoId)`: ordem da revisão de `phase-03-videos/TD-10` — `listParts` e validação (todas as partes `1..part_count` presentes e soma = `size_bytes`) → `completeMultipartUpload` (com `NoSuchUpload` + `objectExists` tratado como já concluído) → transação: `status = processing`, `upload_id = null` e `publishVideoUploaded` aguardando confirm; falha de publish → rollback e `QueueUnavailableException`
5. Adicionar as exceções de domínio de vídeo em `src/common/exceptions/domain.exception.ts` (ver `### Error Catalog`)
6. Registrar `ChannelsModule`, `StorageModule`, `MessagingModule`, `VideoEventsPublisher` e `VideosService` em `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generateVideoSlug` | Unit: 11 caracteres base64url, valores distintos | `src/videos/slug.util.spec.ts` |
| `VideosService` | Unit: ramos de validação (tamanho, content type, dono, status, faixa de partes, partes faltando, tamanho divergente), retry de slug, rollback quando o publish falha, conclusão idempotente | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration (Postgres + MinIO + RabbitMQ reais): `initiateUpload` cria `draft` + multipart; upload de 2 partes nas URLs; `completeUpload` muda para `processing`, conclui o objeto e publica a mensagem consumida de uma fila de teste ligada à exchange | `src/videos/videos.service.integration-spec.ts` |
| `VideosModule` | Unit: compilação do módulo | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.3, SI-03.4, SI-03.5, SI-03.6 — storage, fila, entidade e canal do usuário

**Acceptance criteria:**

- Iniciar um upload de 10737418240 bytes devolve 160 URLs de parte com `part_size` 67108864
- Iniciar um upload acima de `VIDEO_MAX_SIZE_BYTES` lança `VideoFileTooLargeException` sem criar linha nem multipart
- Concluir com partes faltando ou soma divergente lança erro de domínio e mantém o vídeo em `draft`
- Concluir com sucesso deixa o vídeo em `processing` e uma mensagem `video.uploaded` com `video_id` é entregue em `videos.processing`

---

### SI-03.9 — Endpoints de Upload (VideosController)

**Route:** POST /videos · POST /videos/{id}/upload/part-urls · GET /videos/{id}/upload/parts · POST /videos/{id}/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload.plan.md`
**Authorization:** Authenticated (dono do canal do vídeo nas rotas `/{id}/upload/*`)

**Description:** Expõe o fluxo de upload via HTTP com DTOs validados e documentação OpenAPI, e registra `VideosModule` na aplicação.

**Technical actions:**

1. Criar `src/videos/dto/create-video.dto.ts`, `create-part-urls.dto.ts` e os DTOs de resposta (`video-response.dto.ts`, `upload-session-response.dto.ts`, `part-urls-response.dto.ts`, `uploaded-parts-response.dto.ts`) com `@ApiProperty` nos DTOs de resposta (per `openapi-docs-nestjs/TD-01`)
2. Criar `src/videos/videos.controller.ts` — `@ApiTags('videos')`, `@Controller('videos')`, handlers finos delegando ao `VideosService`, `@ApiBearerAuth('access-token')`, `ParseUUIDPipe` no `id`, `@ApiResponse` por status com `ApiErrorEnvelope` (ver `### API Contracts`)
3. Registrar `VideosModule` em `AppModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosModule` | Unit: compilação do módulo com o controller registrado | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.7, SI-03.8 — guard e serviço

**Acceptance criteria:**

- `POST /videos` autenticado com payload válido retorna `201` com `video.status = "draft"`, `video.slug` de 11 caracteres e as URLs de parte
- `POST /videos` sem token retorna `401`; com payload inválido retorna `400 VALIDATION_ERROR`
- Rotas `/videos/{id}/upload/*` de vídeo de outro canal retornam `403 VIDEO_FORBIDDEN`
- `POST /videos/{id}/upload/complete` após o upload de todas as partes retorna `200` com `status = "processing"`

---

### SI-03.10 — Leitura Pública, Streaming, Download e Thumbnail

**Route:** GET /videos/{slug} · GET /videos/{slug}/stream · GET /videos/{slug}/download · GET /videos/{slug}/thumbnail
**Test Specs:** see `nestjs-project/specs/videos-playback.plan.md`
**Authorization:** Anonymous (autenticação opcional: dono vê vídeos não prontos)

**Description:** Expõe o vídeo pela URL única e entrega streaming, download e thumbnail por redirecionamento a URLs pré-assinadas — o storage atende Range/206, nenhum byte de vídeo passa pela API.

**Technical actions:**

1. Adicionar em `VideosService`: `findViewableBySlug(slug, viewerUserId?)` — `ready` para todos; não pronto só para o dono, senão `VideoNotFoundException`; `getStreamUrl`, `getDownloadUrl` e `getThumbnailUrl` — exigem `ready` (`VideoNotReadyException` para o dono) e chamam `StorageService.presignGetObject` (download com `Content-Disposition: attachment` e o nome original do arquivo) (per `phase-03-videos/TD-09`, `phase-03-videos/TD-12`)
2. Adicionar os 4 handlers `@Public()` + `@SkipThrottle()` em `VideosController`; `stream`/`download`/`thumbnail` respondem `302` com `Location` (per `phase-03-videos/TD-09` revisão)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` (leitura) | Unit: visibilidade por status/dono, `VideoNotReadyException` | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.9 — controller e módulo registrados

**Acceptance criteria:**

- `GET /videos/{slug}` de vídeo `ready` retorna `200` anônimo; de vídeo `draft` retorna `404` anônimo e `200` para o dono
- `GET /videos/{slug}/stream` retorna `302`; o `Location` responde `206` a `Range: bytes=0-1023`
- `GET /videos/{slug}/download` retorna `302` para URL cuja resposta tem `Content-Disposition: attachment`
- Mais de 10 requisições/minuto às rotas públicas não geram `429`

---

### SI-03.11 — MediaProbeService: ffprobe e Thumbnail com Timeout

**Description:** Encapsula as chamadas ao FFmpeg — extração de duração/metadados com ffprobe e captura de um frame JPEG — lendo o vídeo pela URL interna pré-assinada, com timeout e classificação de erros permanentes/transitórios.

**Technical actions:**

1. Criar `src/video-processing/media.errors.ts` — `InvalidMediaError` (permanente) e `MediaProcessingTimeoutError` (transitório) (per `phase-03-videos/TD-07` revisão)
2. Criar `src/video-processing/media-probe.service.ts` — `probe(url)`: `execFile('ffprobe', ['-v','error','-print_format','json','-show_format','-show_streams', url], { timeout, killSignal: 'SIGKILL', maxBuffer })` → `{ durationSeconds, metadata }` (formato, bitrate, largura, altura, codecs, frame rate); sem stream de vídeo ou duração ≤ 0 → `InvalidMediaError`; `captureThumbnail(url, durationSeconds)`: `ffmpeg -ss <t> -i <url> -frames:v 1 -vf scale='min(1280,iw)':-2 -f image2 -c:v mjpeg pipe:1` com `t = min(5, duration × 0.1)` → `Buffer` (per `phase-03-videos/TD-07`)
3. Criar `src/test/video-fixtures.ts` — gera vídeos de teste em diretório temporário com `ffmpeg -f lavfi` (válido de N segundos, e arquivo inválido de bytes aleatórios) (per `phase-03-videos/TD-13`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `MediaProbeService` | Unit: parse do JSON do ffprobe, cálculo do instante do frame, classificação de timeout/exit code | `src/video-processing/media-probe.service.spec.ts` |
| `MediaProbeService` | Integration (FFmpeg + MinIO reais): fixture gerado → duração e metadados corretos; thumbnail JPEG válido; arquivo inválido → `InvalidMediaError` | `src/video-processing/media-probe.service.integration-spec.ts` |

**Dependencies:** SI-03.1, SI-03.3 — FFmpeg na imagem e URL interna pré-assinada

**Acceptance criteria:**

- Para um fixture de 3 s 320x240, `probe` retorna duração ≈ 3 e `width/height` 320/240
- `captureThumbnail` retorna bytes iniciando com o marcador JPEG `FF D8`
- Um arquivo de bytes aleatórios lança `InvalidMediaError`

---

### SI-03.12 — Worker de Vídeo: Consumer, Retry/DLQ e Container

**Description:** Implementa o consumer da fila, a orquestração do processamento (probe → thumbnail → atualização do vídeo) com retries e DLQ, o entrypoint standalone do worker e o serviço `video-worker` no Compose.

**Technical actions:**

1. Adicionar em `VideosService`: `findForProcessing(videoId)`, `markReady(videoId, { durationSeconds, metadata, thumbnailKey })` e `markFailed(videoId, reason)` — transições guardadas (só a partir de `processing`) (per `phase-03-videos/TD-10`)
2. Criar `src/video-processing/video-processing.service.ts` — `process(message, retryCount)`: vídeo inexistente → descarte para DLQ; status ≠ `processing` → ignora (idempotente); `presignInternalGetObject` → `probe` → `captureThumbnail` → `putObject(thumbnails/{id}.jpg)` → `markReady`; `InvalidMediaError` → `markFailed` + DLQ; erro transitório → republica em `videos.processing.retry` com `x-retry-count + 1` e `expiration = retryDelayMs` enquanto `tentativa < maxAttempts`, senão `markFailed` + DLQ (per `phase-03-videos/TD-03`, `phase-03-videos/TD-07` revisão)
3. Criar `src/video-processing/video-processing.consumer.ts` — `@RabbitSubscribe` em `videos.processing`, lê `x-retry-count` do `ConsumeMessage`, delega ao serviço e retorna `void` (ack) ou `new Nack(false)` (DLQ) (per `phase-03-videos/TD-02`)
4. Criar `src/video-processing/video-processing.module.ts` (imports `VideosModule`, `StorageModule`, `MessagingModule`)
5. Extrair as opções compartilhadas de `ConfigModule.forRoot` e `TypeOrmModule.forRootAsync` de `AppModule` para `src/config/config-module.options.ts` e `src/database/typeorm.options.ts`; criar `src/worker.module.ts` (Config + TypeORM + `VideoProcessingModule`) e `src/worker.ts` (`NestFactory.createApplicationContext`, `enableShutdownHooks`, arquivo de readiness para healthcheck) (per `phase-03-videos/TD-06`)
6. Adicionar o script `start:worker` em `package.json` e o serviço `video-worker` em `compose.yaml` (mesma imagem/volume do `nestjs-api`, `command` executando o worker em watch, `depends_on` db/minio/rabbitmq healthy, healthcheck no arquivo de readiness, `restart: unless-stopped`) (per `phase-03-videos/TD-06`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: ramos idempotente / sucesso / inválido → DLQ / transitório → retry / última tentativa → failed | `src/video-processing/video-processing.service.spec.ts` |
| `VideosService` (transições do worker) | Integration: `markReady`/`markFailed` só a partir de `processing` | `src/videos/videos.service.integration-spec.ts` |
| `WorkerModule` + consumer | Integration (Postgres + MinIO + RabbitMQ + FFmpeg reais): mensagem publicada para vídeo válido → `ready` com duração/metadados/thumbnail; vídeo inválido → `failed` com `failure_reason` e mensagem em `videos.processing.dlq` | `src/video-processing/video-processing.consumer.integration-spec.ts` |
| `VideoProcessingModule` | Unit: compilação do módulo | `src/video-processing/video-processing.module.spec.ts` |

**Dependencies:** SI-03.8, SI-03.11 — publicação do job e MediaProbe

**Acceptance criteria:**

- `docker compose up -d` sobe `video-worker` como `healthy`
- Um vídeo válido concluído via API chega a `ready` com `duration_seconds`, `metadata` e `thumbnail_key` preenchidos e o objeto `thumbnails/{id}.jpg` existe no bucket
- Um arquivo inválido termina `failed` com `failure_reason` e a mensagem fica em `videos.processing.dlq`
- Um erro transitório é republicado com `x-retry-count` incrementado até `WORKER_MAX_ATTEMPTS`, depois `failed` + DLQ

---

### SI-03.13 — Fluxo Completo Upload → Processamento → Streaming

**Description:** Valida ponta a ponta, com infraestrutura real e o worker em processo, o caminho feliz e o caminho de falha da fase.

**Technical actions:**

1. Criar `test/e2e-env.ts` (registrado em `test/jest-e2e.json` → `setupFiles`, após `dotenv/config`) — no ambiente de teste, `S3_PUBLIC_ENDPOINT` aponta para o endpoint interno (o "cliente externo" do teste roda dentro da rede Docker) e `UPLOAD_PART_SIZE_BYTES = 5242880` para exercitar multipart com fixture pequeno (per `phase-03-videos/TD-11`, `phase-03-videos/TD-13`)
2. Criar `test/videos-flow.e2e-spec.ts` — sobe `AppModule` (HTTP) e `WorkerModule` (application context) no mesmo processo; fluxo feliz e fluxo de falha conforme os critérios abaixo (per `phase-03-videos/TD-13`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Fluxo da fase | E2E: `POST /videos` (draft) → PUT de ≥ 2 partes direto no MinIO → `complete` → worker → `ready` com duração e thumbnail → `stream` 302 → `206` com Range → `download` com `attachment` → `thumbnail` JPEG; arquivo inválido → `failed` + DLQ | `test/videos-flow.e2e-spec.ts` |

**Dependencies:** SI-03.10, SI-03.12

**Acceptance criteria:**

- O fluxo feliz termina com `GET /videos/{slug}` anônimo retornando `status = "ready"`, `duration_seconds > 0` e o streaming respondendo `206`
- O fluxo de falha termina com `status = "failed"`, `failure_reason` preenchido e a mensagem do vídeo em `videos.processing.dlq`

---

### SI-03.14 — Contrato OpenAPI e Documentação de IA

**Description:** Sincroniza o `openapi.json` exportado e a documentação de IA (CLAUDE.md raiz e do backend, referência de testes) com o código real da fase.

**Technical actions:**

1. Regenerar `nestjs-project/openapi.json` (`npm run openapi:export`) (per `openapi-docs-nestjs/TD-02`)
2. Atualizar `CLAUDE.md` (raiz) e `nestjs-project/CLAUDE.md` com a seção de vídeos: módulos, endpoints, fila/worker, storage, serviços do Compose e variáveis de ambiente
3. Atualizar `.claude/skills/testing-guide-nestjs-project/references/external-systems.md` — Object Storage = MinIO real e Message Queue = RabbitMQ real, com os helpers de teste da fase (per `phase-03-videos/TD-13` revisão)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `openapi.json` | Integration: export em sincronia com os controllers | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.13

**Acceptance criteria:**

- `openapi.json` contém as 8 rotas de `/videos`
- Todo arquivo citado nas seções novas dos `CLAUDE.md` existe no repositório

---

## Technical Specifications

### Data Model

#### Video

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, generated | Chave interna; base das chaves de storage |
| slug | varchar(16) | unique, not null | Identificador da URL única — 11 chars base64url (per `phase-03-videos/TD-08`) |
| channel_id | uuid | FK → channels.id, not null, `ON DELETE CASCADE` | Dono do vídeo |
| title | varchar(100) | not null | Informado ao iniciar o upload |
| status | enum `videos_status_enum` | not null, default `'draft'`, values `'draft'`, `'processing'`, `'ready'`, `'failed'` | per `phase-03-videos/TD-10` |
| original_file_name | varchar(255) | not null | Usado no `Content-Disposition` do download |
| content_type | varchar(100) | not null | `video/*` declarado pelo cliente |
| size_bytes | bigint | not null | Tamanho declarado; validado na conclusão; transformer → `number` |
| storage_key | varchar(512) | not null | `videos/{id}/original` |
| upload_id | varchar(1024) | nullable, `select: false` | Id do multipart; `null` após a conclusão |
| thumbnail_key | varchar(512) | nullable | `thumbnails/{id}.jpg`, preenchido pelo worker |
| duration_seconds | numeric(12,3) | nullable | Preenchido pelo worker; transformer → `number` |
| metadata | jsonb | nullable | `{ format_name, bit_rate, width, height, video_codec, audio_codec, frame_rate }` |
| failure_reason | text | nullable | Motivo do `failed` |
| processed_at | timestamp | nullable | Momento em que ficou `ready`/`failed` |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** Video → Channel (many-to-one, owning side via `channel_id`); Channel → Video (one-to-many)
**Indexes:** `(slug)` — unique; `(channel_id)` — FK

#### Storage layout (bucket `S3_BUCKET`, privado)

| Key | Written by | Notes |
|-----|-----------|-------|
| `videos/{videoId}/original` | Cliente externo (multipart pré-assinado) | `Content-Type` = `content_type` declarado |
| `thumbnails/{videoId}.jpg` | Worker (`PutObject`) | JPEG, largura ≤ 1280 px |

Uploads multipart incompletos expiram no MinIO após 24 h (`MINIO_API_STALE_UPLOADS_EXPIRY`) — per `phase-03-videos/TD-05` revisão.

#### Configuration (env)

| Variable | Default (Compose) | Consumer |
|----------|-------------------|----------|
| `S3_ENDPOINT` | `http://minio:9000` | API + worker (cliente interno) |
| `S3_PUBLIC_ENDPOINT` | `http://localhost:9000` | API (assinatura de URLs para clientes externos) |
| `S3_REGION` | `us-east-1` | API + worker |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | `streamtube` / `streamtube-secret` | API + worker + MinIO root |
| `S3_BUCKET` | `streamtube` | API + worker + `minio-init` |
| `S3_PRESIGN_EXPIRES_SECONDS` | `3600` | API |
| `RABBITMQ_USER` / `RABBITMQ_PASSWORD` | `streamtube` / `streamtube` | RabbitMQ |
| `RABBITMQ_URL` | `amqp://streamtube:streamtube@rabbitmq:5672` | API + worker |
| `VIDEO_MAX_SIZE_BYTES` | `10737418240` | API |
| `UPLOAD_PART_SIZE_BYTES` | `67108864` (mín. `5242880`) | API |
| `WORKER_MAX_ATTEMPTS` | `3` | worker |
| `WORKER_RETRY_DELAY_MS` | `5000` | worker |
| `WORKER_FFMPEG_TIMEOUT_MS` | `120000` | worker |

---

### API Contracts

Respostas de vídeo usam o shape **VideoResponse**:

- id: string (uuid)
- slug: string — 11 chars, URL única
- title: string
- status: `"draft" | "processing" | "ready" | "failed"`
- channel_id: string (uuid)
- original_file_name: string
- content_type: string
- size_bytes: number
- duration_seconds: number | null
- metadata: object | null — `{ format_name, bit_rate, width, height, video_codec, audio_codec, frame_rate }`
- failure_reason: string | null
- processed_at: string (ISO-8601) | null
- created_at: string (ISO-8601)
- updated_at: string (ISO-8601)

---

#### POST /videos (SI-03.9)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- title: string, required — 1 a 100 caracteres
- file_name: string, required — 1 a 255 caracteres
- file_size: integer, required — ≥ 1 (limite superior `VIDEO_MAX_SIZE_BYTES`, validado no serviço)
- content_type: string, required — `video/<subtype>`

**Response 201:**
- video: VideoResponse (`status = "draft"`)
- upload: object
  - part_size: number (bytes)
  - part_count: number
  - parts: array of `{ part_number: number, url: string }` — URLs pré-assinadas `PUT` (host = `S3_PUBLIC_ENDPOINT`)
  - expires_at: string (ISO-8601)

**Error responses:**
- 400 validation error: body inválido
- 401: token ausente ou inválido
- 404 CHANNEL_NOT_FOUND: usuário sem canal
- 422 VIDEO_FILE_TOO_LARGE: `file_size` > `VIDEO_MAX_SIZE_BYTES`

---

#### POST /videos/{id}/upload/part-urls (SI-03.9)

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1 a 10000 itens, cada um ≥ 1

**Response 201:**
- parts: array of `{ part_number: number, url: string }`
- expires_at: string (ISO-8601)

**Error responses:**
- 400 validation error / 400 INVALID_PART_NUMBER: número fora de `1..part_count`
- 401: token ausente ou inválido
- 403 VIDEO_FORBIDDEN: vídeo de outro canal
- 404 VIDEO_NOT_FOUND: id inexistente
- 409 VIDEO_INVALID_STATUS: vídeo não está em `draft`

---

#### GET /videos/{id}/upload/parts (SI-03.9)

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- part_size: number
- part_count: number
- parts: array of `{ part_number: number, size: number, etag: string }` — partes já recebidas pelo storage (retomada)

**Error responses:**
- 401, 403 VIDEO_FORBIDDEN, 404 VIDEO_NOT_FOUND, 409 VIDEO_INVALID_STATUS

---

#### POST /videos/{id}/upload/complete (SI-03.9)

**Request headers:**
- Authorization: Bearer <access_token>

**Request body:** none

**Response 200:**
- VideoResponse (`status = "processing"`)

**Error responses:**
- 401, 403 VIDEO_FORBIDDEN, 404 VIDEO_NOT_FOUND
- 409 VIDEO_INVALID_STATUS: vídeo não está em `draft`
- 422 UPLOAD_INCOMPLETE: faltam partes em `1..part_count`
- 422 UPLOAD_SIZE_MISMATCH: soma das partes ≠ `file_size` declarado
- 503 QUEUE_UNAVAILABLE: publish do job sem confirmação (vídeo permanece `draft`; repetir a chamada é seguro)

---

#### GET /videos/{slug} (SI-03.10)

**Request headers:**
- Authorization: Bearer <access_token> — opcional

**Response 200:**
- VideoResponse

**Error responses:**
- 404 VIDEO_NOT_FOUND: slug inexistente, ou vídeo não `ready` e o chamador não é o dono

---

#### GET /videos/{slug}/stream (SI-03.10)

**Request headers:**
- Authorization: Bearer <access_token> — opcional

**Response 302:** `Location` = URL GET pré-assinada (inline, `Content-Type` do vídeo); o storage responde `206 Partial Content` a requests com `Range`.

**Error responses:**
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_READY: dono pedindo um vídeo não `ready`

---

#### GET /videos/{slug}/download (SI-03.10)

**Response 302:** `Location` = URL GET pré-assinada com `Content-Disposition: attachment; filename="<original_file_name>"`.

**Error responses:** iguais a `GET /videos/{slug}/stream`.

---

#### GET /videos/{slug}/thumbnail (SI-03.10)

**Response 302:** `Location` = URL GET pré-assinada do JPEG `thumbnails/{id}.jpg`.

**Error responses:** iguais a `GET /videos/{slug}/stream`.

---

#### Validation Rules — Videos

| Field | Rule | Error |
|-------|------|-------|
| title | string, 1–100 | `VALIDATION_ERROR` |
| file_name | string, 1–255 | `VALIDATION_ERROR` |
| file_size | inteiro ≥ 1 | `VALIDATION_ERROR` |
| file_size | ≤ `VIDEO_MAX_SIZE_BYTES` | `VIDEO_FILE_TOO_LARGE` |
| content_type | casa `^video\/[\w.+-]+$` | `VALIDATION_ERROR` |
| part_numbers | array 1–10000 de inteiros ≥ 1 | `VALIDATION_ERROR` |
| id (path) | UUID | `VALIDATION_ERROR` |

---

### Authorization Matrix

| Endpoint | Public | Authenticated | Owner only | Throttled | Notes |
|----------|--------|---------------|------------|-----------|-------|
| POST /videos | | ✓ | — (cria no próprio canal) | ✓ | Canal resolvido pelo `sub` do JWT |
| POST /videos/{id}/upload/part-urls | | ✓ | ✓ | ✓ | |
| GET /videos/{id}/upload/parts | | ✓ | ✓ | ✓ | |
| POST /videos/{id}/upload/complete | | ✓ | ✓ | ✓ | |
| GET /videos/{slug} | ✓ | opcional | não-`ready` só para o dono | `@SkipThrottle` | per `phase-03-videos/TD-12` |
| GET /videos/{slug}/stream | ✓ | opcional | idem | `@SkipThrottle` | 302 → storage |
| GET /videos/{slug}/download | ✓ | opcional | idem | `@SkipThrottle` | 302 → storage |
| GET /videos/{slug}/thumbnail | ✓ | opcional | idem | `@SkipThrottle` | 302 → storage |

---

### Error Catalog

Formato herdado da Fase 02: `{ statusCode, error, message }`.

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| CHANNEL_NOT_FOUND | 404 | Channel not found | Usuário autenticado sem canal ao iniciar upload |
| VIDEO_NOT_FOUND | 404 | Video not found | Id/slug inexistente, ou vídeo não `ready` visto por quem não é o dono |
| VIDEO_FORBIDDEN | 403 | You do not own this video | Rotas `/videos/{id}/upload/*` de vídeo de outro canal |
| VIDEO_INVALID_STATUS | 409 | Video is not awaiting upload | URLs de parte, listagem ou conclusão com vídeo fora de `draft` |
| VIDEO_NOT_READY | 409 | Video is not ready | Dono pede stream/download/thumbnail de vídeo não `ready` |
| VIDEO_FILE_TOO_LARGE | 422 | Video file exceeds the maximum allowed size | `file_size` > `VIDEO_MAX_SIZE_BYTES` |
| INVALID_PART_NUMBER | 400 | Part number out of range | `part_numbers` fora de `1..part_count` |
| UPLOAD_INCOMPLETE | 422 | Upload is missing parts | Conclusão com partes ausentes |
| UPLOAD_SIZE_MISMATCH | 422 | Uploaded size does not match the declared file size | Soma das partes ≠ `size_bytes` |
| QUEUE_UNAVAILABLE | 503 | Processing queue is unavailable, retry later | Publish de `video.uploaded` sem confirm |

---

### Events/Messages

#### video.uploaded

**Exchange / routing key:** `streamtube.videos` (direct) / `video.uploaded` → fila `videos.processing` (durável)

**Payload:**

```json
{
  "event": "video.uploaded",
  "version": 1,
  "video_id": "uuid",
  "storage_key": "videos/{uuid}/original",
  "occurred_at": "ISO-8601"
}
```

**Properties/headers:** `persistent: true`, `contentType: application/json`, `messageId: <video_id>`, `x-retry-count: 0` (incrementado a cada retry)

**Producer:** `VideoEventsPublisher` via `VideosService.completeUpload` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-10` revisão)
**Consumer:** `VideoProcessingConsumer` → `VideoProcessingService` no container `video-worker` (per `phase-03-videos/TD-06`)
**Trigger:** conclusão do multipart upload pelo dono (`POST /videos/{id}/upload/complete`)
**Delivery semantics:** at-least-once — publisher confirm aguardado dentro da transação; consumer idempotente (processa só `processing`) (per `phase-03-videos/TD-03`, `phase-03-videos/TD-10`)

#### video.uploaded — retry

**Route:** worker publica na exchange default com routing key `videos.processing.retry` (fila durável, sem consumidor), `expiration = WORKER_RETRY_DELAY_MS`, mesmo payload e `x-retry-count` incrementado; ao expirar, a fila faz dead-letter para `streamtube.videos` / `video.uploaded` → volta a `videos.processing`.

**Producer:** `VideoProcessingService` (erro transitório e `x-retry-count + 1 < WORKER_MAX_ATTEMPTS`)
**Delivery semantics:** at-least-once (republica e depois faz ack do original) (per `phase-03-videos/TD-03`)

#### video.processing.failed (DLQ)

**Route:** `videos.processing` rejeita sem requeue (`Nack(false)`) → DLX `streamtube.videos.dlx` / `video.processing.failed` → fila `videos.processing.dlq` (durável, sem consumidor — inspeção/replay manual pela UI de management).

**Trigger:** `InvalidMediaError`, tentativas esgotadas, ou vídeo inexistente — sempre após `markFailed` quando o vídeo existe (per `phase-03-videos/TD-03`, `phase-03-videos/TD-07` revisão)
**Payload:** a mensagem original, com o header `x-death` do broker.

---

## Dependency Map

```
SI-03.1 (root — infra)
└── SI-03.2 — dependências + config
    ├── SI-03.3 — StorageModule
    │   └── SI-03.11 — MediaProbeService (também SI-03.1: FFmpeg)
    └── SI-03.4 — MessagingModule
SI-03.5 (root — entidade + migration)
SI-03.6 (root — ChannelsService.findByUserId)
SI-03.7 (root — guard com auth opcional)

SI-03.3 + SI-03.4 + SI-03.5 + SI-03.6
└── SI-03.8 — VideosService (upload)
    ├── SI-03.9 — endpoints de upload (também SI-03.7)
    │   └── SI-03.10 — leitura, streaming, download, thumbnail
    └── SI-03.12 — worker (também SI-03.11)

SI-03.10 + SI-03.12
└── SI-03.13 — fluxo E2E completo
    └── SI-03.14 — OpenAPI + documentação de IA
```

Ordem linearizada: SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10 → SI-03.11 → SI-03.12 → SI-03.13 → SI-03.14

## Deliverables

- [ ] SI-03.1 — MinIO (bucket automático), RabbitMQ (management) e FFmpeg no Compose, com healthchecks
- [ ] SI-03.2 — Bibliotecas instaladas e namespaces `storage`, `rabbitmq`, `videos`, `videoProcessing` validados pelo Joi
- [ ] SI-03.3 — `StorageService` com multipart pré-assinado, GET pré-assinado (inline/attachment) e endpoints interno/público
- [ ] SI-03.4 — Topologia RabbitMQ: `videos.processing`, retry com TTL e DLQ
- [ ] SI-03.5 — Tabela `videos` (migration `CreateVideos`) ligada ao canal
- [ ] SI-03.6 — `ChannelsService.findByUserId`
- [ ] SI-03.7 — Autenticação opcional em rotas públicas
- [ ] SI-03.8 — Pré-cadastro como rascunho, URLs de parte, retomada e conclusão com publicação do job
- [ ] SI-03.9 — Endpoints de upload documentados no OpenAPI
- [ ] SI-03.10 — URL única, streaming (Range/206 pelo storage), download e thumbnail
- [ ] SI-03.11 — Duração, metadados e thumbnail extraídos com FFmpeg, com timeout
- [ ] SI-03.12 — Worker em container separado com retries e DLQ
- [ ] SI-03.13 — Fluxo E2E completo (sucesso e falha) com infraestrutura real
- [ ] SI-03.14 — `openapi.json` e CLAUDE.md atualizados

**Full test suites:**

- [ ] Backend tests pass (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`cd nestjs-project && docker compose exec nestjs-api npm run build`)
