import { Test } from '@nestjs/testing';
import { ConfigModule, registerAs } from '@nestjs/config';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const testStorageConfig = registerAs('storage', () => ({
  endpoint: 'http://minio-internal:9000',
  publicEndpoint: 'http://storage.public.test:9000',
  region: 'us-east-1',
  accessKey: 'key',
  secretKey: 'secret',
  bucket: 'bucket',
  presignExpiresSeconds: 600,
}));

describe('StorageModule', () => {
  it('should compile and expose StorageService', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [testStorageConfig] }),
        StorageModule,
      ],
    }).compile();

    expect(module.get(StorageService)).toBeInstanceOf(StorageService);
    await module.close();
  });

  it('should sign client-facing URLs for the public endpoint and worker URLs for the internal one', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [testStorageConfig] }),
        StorageModule,
      ],
    }).compile();
    const storage = module.get(StorageService);

    const partUrl = new URL(await storage.presignUploadPart('k', 'up-1', 3));
    const getUrl = new URL(
      await storage.presignGetObject('k', {
        downloadFileName: 'my "clip".mp4',
      }),
    );
    const internalUrl = new URL(await storage.presignInternalGetObject('k'));

    expect(partUrl.host).toBe('storage.public.test:9000');
    expect(partUrl.pathname).toBe('/bucket/k');
    expect(partUrl.searchParams.get('partNumber')).toBe('3');
    expect(partUrl.searchParams.get('uploadId')).toBe('up-1');
    expect(partUrl.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(getUrl.host).toBe('storage.public.test:9000');
    expect(getUrl.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="my _clip_.mp4"',
    );
    expect(internalUrl.host).toBe('minio-internal:9000');
    await module.close();
  });
});
