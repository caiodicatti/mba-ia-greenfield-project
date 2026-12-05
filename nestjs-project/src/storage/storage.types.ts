export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

export interface PresignGetOptions {
  contentType?: string;
  /** When present, the response is served as `attachment` with this file name. */
  downloadFileName?: string;
}
