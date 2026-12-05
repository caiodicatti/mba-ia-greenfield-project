import { ApiProperty } from '@nestjs/swagger';
import type { UploadSession } from '../videos.types';
import { PartUrlsResponseDto } from './part-urls-response.dto';
import { VideoResponseDto } from './video-response.dto';

export class UploadInstructionsDto extends PartUrlsResponseDto {
  @ApiProperty({
    example: 67108864,
    description: 'Bytes per part (last part may be smaller)',
  })
  part_size: number;

  @ApiProperty({ example: 160 })
  part_count: number;
}

export class UploadSessionResponseDto {
  @ApiProperty({ type: VideoResponseDto })
  video: VideoResponseDto;

  @ApiProperty({ type: UploadInstructionsDto })
  upload: UploadInstructionsDto;

  static fromSession(session: UploadSession): UploadSessionResponseDto {
    return {
      video: VideoResponseDto.fromEntity(session.video),
      upload: {
        part_size: session.partSize,
        part_count: session.partCount,
        ...PartUrlsResponseDto.fromPresigned(session),
      },
    };
  }
}
