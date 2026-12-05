import { ApiProperty } from '@nestjs/swagger';
import {
  Video,
  VideoStatus,
  type VideoMetadata,
} from '../entities/video.entity';

export class VideoMetadataDto implements VideoMetadata {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'mov,mp4,m4a,3gp,3g2,mj2',
  })
  format_name: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 1200000 })
  bit_rate: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ type: String, nullable: true, example: 'h264' })
  video_codec: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 29.97 })
  frame_rate: number | null;
}

export class VideoResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Xk3_9aQ2LmZ', description: 'Unique URL identifier' })
  slug: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: VideoStatus, enumName: 'VideoStatus' })
  status: VideoStatus;

  @ApiProperty({ format: 'uuid' })
  channel_id: string;

  @ApiProperty()
  original_file_name: string;

  @ApiProperty({ example: 'video/mp4' })
  content_type: string;

  @ApiProperty({ example: 10485760 })
  size_bytes: number;

  @ApiProperty({ type: Number, nullable: true, example: 125.375 })
  duration_seconds: number | null;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;

  @ApiProperty({ type: String, nullable: true })
  failure_reason: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  processed_at: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updated_at: Date;

  static fromEntity(video: Video): VideoResponseDto {
    return {
      id: video.id,
      slug: video.slug,
      title: video.title,
      status: video.status,
      channel_id: video.channel_id,
      original_file_name: video.original_file_name,
      content_type: video.content_type,
      size_bytes: video.size_bytes,
      duration_seconds: video.duration_seconds ?? null,
      metadata: video.metadata ?? null,
      failure_reason: video.failure_reason ?? null,
      processed_at: video.processed_at ?? null,
      created_at: video.created_at,
      updated_at: video.updated_at,
    };
  }
}
