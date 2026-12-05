export const STORAGE_CLIENTS = {
  /** Signs server-side operations against the internal endpoint (Docker network). */
  INTERNAL: Symbol('S3_INTERNAL_CLIENT'),
  /** Signs URLs handed to external clients (S3_PUBLIC_ENDPOINT). */
  PUBLIC: Symbol('S3_PUBLIC_CLIENT'),
} as const;

/** S3 multipart limits. */
export const S3_LIMITS = {
  MAX_PARTS: 10000,
  MIN_PART_SIZE_BYTES: 5 * 1024 * 1024,
} as const;
