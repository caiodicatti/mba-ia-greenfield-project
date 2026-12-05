/** The multipart upload id is unknown to the storage (aborted, expired or already completed). */
export class MultipartUploadNotFoundError extends Error {
  constructor(key: string) {
    super(`Multipart upload for "${key}" was not found`);
    this.name = 'MultipartUploadNotFoundError';
  }
}
