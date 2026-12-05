import { ApiProperty } from '@nestjs/swagger';
import type { PresignedParts } from '../videos.types';

export class PresignedPartDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({ description: 'Presigned PUT URL on the object storage' })
  url: string;
}

export class PartUrlsResponseDto {
  @ApiProperty({ type: [PresignedPartDto] })
  parts: PresignedPartDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  expires_at: Date;

  static fromPresigned(presigned: PresignedParts): PartUrlsResponseDto {
    return {
      parts: presigned.parts.map((p) => ({
        part_number: p.partNumber,
        url: p.url,
      })),
      expires_at: presigned.expiresAt,
    };
  }
}
