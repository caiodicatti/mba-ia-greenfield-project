import { ApiProperty } from '@nestjs/swagger';
import type { UploadProgress } from '../videos.types';

export class UploadedPartDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({ example: 67108864 })
  size: number;

  @ApiProperty({ example: '"9b2cf535f27731c974343645a3985328"' })
  etag: string;
}

export class UploadedPartsResponseDto {
  @ApiProperty({ example: 67108864 })
  part_size: number;

  @ApiProperty({ example: 160 })
  part_count: number;

  @ApiProperty({ type: [UploadedPartDto] })
  parts: UploadedPartDto[];

  static fromProgress(progress: UploadProgress): UploadedPartsResponseDto {
    return {
      part_size: progress.partSize,
      part_count: progress.partCount,
      parts: progress.parts.map((p) => ({
        part_number: p.partNumber,
        size: p.size,
        etag: p.etag,
      })),
    };
  }
}
