import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  /** Endpoint used inside the Docker network (API and worker → MinIO). */
  endpoint: process.env.S3_ENDPOINT || 'http://minio:9000',
  /** Endpoint used to sign URLs handed to external clients (browser/host). */
  publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || 'http://localhost:9000',
  region: process.env.S3_REGION || 'us-east-1',
  accessKey: process.env.S3_ACCESS_KEY || 'streamtube',
  secretKey: process.env.S3_SECRET_KEY || 'streamtube-secret',
  bucket: process.env.S3_BUCKET || 'streamtube',
  presignExpiresSeconds: parseInt(
    process.env.S3_PRESIGN_EXPIRES_SECONDS || '3600',
    10,
  ),
}));
