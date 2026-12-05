import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';

/** Removes every object under `prefix` (test cleanup). */
export async function deleteObjectsWithPrefix(
  client: S3Client,
  bucket: string,
  prefix: string,
): Promise<void> {
  const listed = await client.send(
    new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }),
  );
  const keys = (listed.Contents ?? []).flatMap((o) =>
    o.Key ? [{ Key: o.Key }] : [],
  );
  if (keys.length > 0) {
    await client.send(
      new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys } }),
    );
  }
}
