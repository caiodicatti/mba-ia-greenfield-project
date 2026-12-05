import { randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import type { S3Client } from '@aws-sdk/client-s3';
import storageConfig from '../config/storage.config';
import { deleteObjectsWithPrefix } from '../test/storage-test.helpers';
import { S3_LIMITS, STORAGE_CLIENTS } from './storage.constants';
import { MultipartUploadNotFoundError } from './storage.errors';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const PART_SIZE = S3_LIMITS.MIN_PART_SIZE_BYTES;

async function putPart(url: string, body: Buffer): Promise<Response> {
  return fetch(url, { method: 'PUT', body: new Uint8Array(body) });
}

describe('StorageService (integration — MinIO)', () => {
  let module: TestingModule;
  let storage: StorageService;
  let client: S3Client;
  const prefix = `test/storage-${randomUUID()}/`;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();
    storage = module.get(StorageService);
    client = module.get(STORAGE_CLIENTS.INTERNAL);
  });

  afterAll(async () => {
    await deleteObjectsWithPrefix(
      client,
      process.env.S3_BUCKET ?? 'streamtube',
      prefix,
    );
    await module.close();
  });

  it('should complete a two-part multipart upload sent to presigned URLs', async () => {
    const key = `${prefix}two-parts`;
    const first = Buffer.alloc(PART_SIZE, 1);
    const second = Buffer.from('last part may be smaller');
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

    const responses = [
      await putPart(await storage.presignUploadPart(key, uploadId, 2), second),
      await putPart(await storage.presignUploadPart(key, uploadId, 1), first),
    ];
    const parts = await storage.listParts(key, uploadId);
    await storage.completeMultipartUpload(key, uploadId, parts);

    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(parts.map((p) => [p.partNumber, p.size])).toEqual([
      [1, first.length],
      [2, second.length],
    ]);
    expect(await storage.objectExists(key)).toBe(true);
    expect(await storage.getObjectSize(key)).toBe(first.length + second.length);
  });

  it('should report a missing object as not existing', async () => {
    expect(await storage.objectExists(`${prefix}missing`)).toBe(false);
    expect(await storage.getObjectSize(`${prefix}missing`)).toBeNull();
  });

  it('should map an unknown multipart upload to MultipartUploadNotFoundError', async () => {
    const key = `${prefix}unknown-upload`;
    await expect(
      storage.completeMultipartUpload(key, 'does-not-exist', [
        { partNumber: 1, etag: '"x"', size: 1 },
      ]),
    ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
    await expect(
      storage.listParts(key, 'does-not-exist'),
    ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
  });

  it('should serve byte ranges (206) and attachments through presigned GET URLs', async () => {
    const key = `${prefix}range`;
    const body = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
    await storage.putObject(key, body, 'video/mp4');

    const ranged = await fetch(
      await storage.presignGetObject(key, { contentType: 'video/mp4' }),
      { headers: { Range: 'bytes=0-99' } },
    );
    const download = await fetch(
      await storage.presignGetObject(key, { downloadFileName: 'clip.mp4' }),
    );

    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('content-range')).toBe('bytes 0-99/1000');
    expect(ranged.headers.get('content-type')).toBe('video/mp4');
    expect((await ranged.arrayBuffer()).byteLength).toBe(100);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-disposition')).toBe(
      'attachment; filename="clip.mp4"',
    );
    await download.arrayBuffer();
  });

  it('should read objects through internal presigned URLs', async () => {
    const key = `${prefix}internal`;
    await storage.putObject(key, Buffer.from('hello'), 'text/plain');

    const response = await fetch(await storage.presignInternalGetObject(key));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('hello');
  });
});
