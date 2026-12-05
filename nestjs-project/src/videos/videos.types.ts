import type { UploadedPart } from '../storage/storage.types';
import type { Video, VideoMetadata } from './entities/video.entity';

export interface PresignedPart {
  partNumber: number;
  url: string;
}

export interface PresignedParts {
  parts: PresignedPart[];
  expiresAt: Date;
}

export interface UploadSession extends PresignedParts {
  video: Video;
  partSize: number;
  partCount: number;
}

export interface UploadProgress {
  partSize: number;
  partCount: number;
  parts: UploadedPart[];
}

export interface InitiateUploadInput {
  title: string;
  fileName: string;
  fileSize: number;
  contentType: string;
}

export interface ProcessingResult {
  durationSeconds: number;
  metadata: VideoMetadata;
  thumbnailKey: string;
}
