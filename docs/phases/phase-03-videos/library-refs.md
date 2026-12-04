---
libs:
  "@golevelup/nestjs-rabbitmq":
    version: "^7.1.2"
    context7_id: "/websites/golevelup_github_io_nestjs_modules_rabbitmq"
    fetched_at: "2026-12-04T19:30:00-03:00"
  "@aws-sdk/client-s3":
    version: "^3.x"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-04T19:32:00-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.x"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-04T19:32:00-03:00"
  rabbitmq:
    version: "4.1 (Docker image rabbitmq:4.1-management)"
    context7_id: "/websites/rabbitmq"
    fetched_at: "2026-12-04T19:34:00-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-04T19:46:15-03:00"
---

# phase-03-videos — Library References

Distilled docs for libraries decided in this phase, pulled from Context7 (HTTP API `context7.com/api/v2`, same backend as the MCP server — the MCP server is not configured in this repository's `.mcp.json`). Re-fetch when the underlying TD changes.

## @golevelup/nestjs-rabbitmq

**Source:** `/websites/golevelup_github_io_nestjs_modules_rabbitmq` (Context7, trust 8.3). Maps to `phase-03-videos/TD-02` (and the topology of TD-03).

**Version discrepancy (flagged):** the Context7 documentation tracks the docs site, which describes the latest major (9.x). The pinned version is **7.1.2** because 8.x+ declares peer `@nestjs/core ^11.1.17` and the installed core is `11.1.16` (upgrading Nest core is out of scope). The 7.1.2 typings were cross-checked (`lib/rabbitmq.interfaces.d.ts`, `lib/amqp/connection.d.ts` on unpkg): every API used below exists with the same shape in 7.1.2. One documented difference: the docs call `publish()` "fire-and-forget", but in 7.1.2 `AmqpConnection.publish()` returns `Promise<boolean>` delegating to `amqp-connection-manager`'s `ChannelWrapper.publish` on a **confirm channel** — awaiting it waits for the broker ack (publisher confirm).

### Module configuration (shared by API and worker)

```typescript
RabbitMQModule.forRootAsync({
  inject: [rabbitmqConfig.KEY],
  useFactory: (cfg: ConfigType<typeof rabbitmqConfig>) => ({
    uri: cfg.url,                                  // amqp://user:pass@rabbitmq:5672
    exchanges: [
      { name: 'streamtube.videos', type: 'direct' },
      { name: 'streamtube.videos.dlx', type: 'direct' },
    ],
    queues: [
      {
        name: 'videos.processing',
        exchange: 'streamtube.videos',
        routingKey: 'video.uploaded',
        options: { durable: true, deadLetterExchange: 'streamtube.videos.dlx', deadLetterRoutingKey: 'video.processing.failed' },
      },
      // retry + dlq queues declared the same way
    ],
    prefetchCount: 1,
    connectionInitOptions: { wait: true, timeout: 20000 },
    registerHandlers: true,                        // false in the API (publisher only)
  }),
});
```

`RabbitMQQueueConfig` (7.1.2): `{ name, createQueueIfNotExists?, options?: Options.AssertQueue, exchange?, routingKey?, bindQueueArguments? }`. `Options.AssertQueue` (amqplib) accepts `durable`, `deadLetterExchange`, `deadLetterRoutingKey`, `messageTtl`, `arguments`.

### Subscribing and acknowledgement

```typescript
@RabbitSubscribe({ exchange: 'streamtube.videos', routingKey: 'video.uploaded', queue: 'videos.processing' })
async handle(msg: VideoUploadedMessage, amqpMsg: ConsumeMessage): Promise<void | Nack> {
  // return void → auto-ack
  // return new Nack(false) (= new Nack()) → reject without requeue → routed to the DLX if the queue has one
  // return new Nack(true) → requeue immediately (avoid: hot loop)
}
```

- Second handler argument is the raw `amqplib.ConsumeMessage` (headers in `amqpMsg.properties.headers`).
- An uncaught exception is nacked **without** requeue by the default `errorHandler`.
- Retry counters are the application's responsibility ("x-retry-count must be set by your retry infrastructure when republishing").

### Publishing

```typescript
await amqpConnection.publish('streamtube.videos', 'video.uploaded', payload, {
  persistent: true,
  messageId: videoId,
  contentType: 'application/json',
  headers: { 'x-retry-count': 0 },
  expiration: '5000',                               // per-message TTL (retry queue only)
});
```

Durability requires durable exchange + durable queue + `persistent: true` messages.

## @aws-sdk/client-s3 + @aws-sdk/s3-request-presigner

**Source:** `/aws/aws-sdk-js-v3` (Context7, trust 9.6, versions up to v3.1153). Maps to `phase-03-videos/TD-04`, `TD-05`, `TD-09`.

### Client for S3-compatible storage (MinIO)

```typescript
new S3Client({
  region: cfg.region,                               // any value for MinIO, e.g. 'us-east-1'
  endpoint: cfg.endpoint,                           // internal: http://minio:9000 | public: S3_PUBLIC_ENDPOINT
  forcePathStyle: true,                             // MinIO serves path-style URLs
  credentials: { accessKeyId, secretAccessKey },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});
```

Flexible checksums: with the default `WHEN_SUPPORTED`, the SDK adds a default checksum algorithm (CRC32) to operations that support it (e.g., `PutObject`, `UploadPart`), switching streaming bodies to `aws-chunked` with trailers. `WHEN_REQUIRED` adds checksums only when the operation requires them — the safe setting for presigned uploads to S3-compatible stores.

### Multipart upload (presigned parts)

```typescript
const { UploadId } = await s3.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType }));
const url = await getSignedUrl(publicS3, new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), { expiresIn });
// client: PUT <url> with the raw part bytes; response header ETag
const { Parts, IsTruncated, NextPartNumberMarker } = await s3.send(new ListPartsCommand({ Bucket, Key, UploadId, PartNumberMarker }));
await s3.send(new CompleteMultipartUploadCommand({
  Bucket, Key, UploadId,
  MultipartUpload: { Parts: parts.sort((a, b) => a.PartNumber - b.PartNumber).map(({ PartNumber, ETag }) => ({ PartNumber, ETag })) },
}));
```

- Parts must be sent to `CompleteMultipartUpload` in ascending `PartNumber` order.
- The presigner forces `x-amz-content-sha256: UNSIGNED-PAYLOAD` and never signs `content-type`; the URL is bound to the signing `Host`, so external URLs must be signed by the client configured with the **public** endpoint.
- A browser reading `ETag` from a cross-origin PUT needs CORS `ExposeHeaders: ETag`; this design avoids that by listing parts server-side (`ListParts`).
- Limits (S3): part size 5 MiB–5 GiB (last part may be smaller), up to 10,000 parts.

### Presigned GET (stream / download)

```typescript
await getSignedUrl(publicS3, new GetObjectCommand({
  Bucket, Key,
  ResponseContentDisposition: `attachment; filename="${fileName}"`,   // download only
  ResponseContentType: contentType,
}), { expiresIn: 3600 });                                            // default 900 s when omitted
```

Range requests against the presigned URL are served by the storage with `206 Partial Content`.

## RabbitMQ 4.1 (broker semantics)

**Source:** `/websites/rabbitmq` (Context7, trust 10). Maps to `phase-03-videos/TD-01`, `TD-03`.

- Quorum queues track failed deliveries in `x-delivery-count` and enforce a default `delivery-limit` of 20 since 4.0; **since 4.3, `basic.nack` with requeue no longer counts toward the limit** — consumers relying on nack-requeue + delivery-limit can loop indefinitely. This is why TD-03 keeps the attempt counter in an application header (`x-retry-count`) and uses a TTL retry queue instead.
- Messages rejected without requeue (`Nack(false)`) from a queue declared with `x-dead-letter-exchange` are dead-lettered to that exchange (with `x-death` headers).
- Per-message TTL (`expiration`) on a queue whose DLX points back to the main exchange implements delayed retry without plugins; all retry messages use the same delay, so head-of-queue expiry ordering is not an issue.
