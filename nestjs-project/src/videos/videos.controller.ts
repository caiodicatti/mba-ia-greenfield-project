import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Redirect,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreatePartUrlsDto } from './dto/create-part-urls.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { PartUrlsResponseDto } from './dto/part-urls-response.dto';
import { UploadSessionResponseDto } from './dto/upload-session-response.dto';
import { UploadedPartsResponseDto } from './dto/uploaded-parts-response.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import { VideosService } from './videos.service';

const ERROR_SCHEMA = { $ref: getSchemaPath(ApiErrorEnvelope) };
const REDIRECT_HEADERS = {
  Location: {
    description: 'Short-lived presigned URL on the object storage',
    schema: { type: 'string', format: 'uri' },
  },
};

interface RedirectTarget {
  url: string;
}

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      "Pre-registers the video as a draft in the caller's channel and returns presigned multipart URLs. The client uploads each part directly to the object storage (PUT), then calls the complete endpoint.",
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created; upload instructions returned',
    type: UploadSessionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'CHANNEL_NOT_FOUND — the user has no channel',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 422,
    description: 'VIDEO_FILE_TOO_LARGE',
    schema: ERROR_SCHEMA,
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<UploadSessionResponseDto> {
    const session = await this.videosService.initiateUpload(user.sub, {
      title: dto.title,
      fileName: dto.file_name,
      fileSize: dto.file_size,
      contentType: dto.content_type,
    });
    return UploadSessionResponseDto.fromSession(session);
  }

  @Post(':id/upload/part-urls')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Re-issue presigned part URLs',
    description:
      'Returns fresh presigned PUT URLs for the given parts (expired URLs or resumed uploads). Owner only; the video must be a draft.',
  })
  @ApiResponse({
    status: 201,
    description: 'Presigned URLs',
    type: PartUrlsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or INVALID_PART_NUMBER',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 403,
    description: 'VIDEO_FORBIDDEN',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_INVALID_STATUS',
    schema: ERROR_SCHEMA,
  })
  async createPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePartUrlsDto,
  ): Promise<PartUrlsResponseDto> {
    const presigned = await this.videosService.createPartUrls(
      user.sub,
      id,
      dto.part_numbers,
    );
    return PartUrlsResponseDto.fromPresigned(presigned);
  }

  @Get(':id/upload/parts')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List uploaded parts',
    description:
      'Lists the parts already received by the object storage, so an interrupted upload can resume. Owner only; the video must be a draft.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload progress',
    type: UploadedPartsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 403,
    description: 'VIDEO_FORBIDDEN',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_INVALID_STATUS',
    schema: ERROR_SCHEMA,
  })
  async listUploadedParts(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<UploadedPartsResponseDto> {
    const progress = await this.videosService.listUploadedParts(user.sub, id);
    return UploadedPartsResponseDto.fromProgress(progress);
  }

  @Post(':id/upload/complete')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Validates the uploaded parts, completes the multipart upload on the storage and enqueues the video for processing (status → processing). Safe to retry after a 503.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload completed; processing queued',
    type: VideoResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 403,
    description: 'VIDEO_FORBIDDEN',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_INVALID_STATUS',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 422,
    description: 'UPLOAD_INCOMPLETE or UPLOAD_SIZE_MISMATCH',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description: 'QUEUE_UNAVAILABLE — retry later',
    schema: ERROR_SCHEMA,
  })
  async complete(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VideoResponseDto> {
    const video = await this.videosService.completeUpload(user.sub, id);
    return VideoResponseDto.fromEntity(video);
  }

  @Public()
  @SkipThrottle()
  @Get(':slug')
  @ApiOperation({
    summary: 'Get a video by its unique URL',
    description:
      'Public. Ready videos are visible to everyone; drafts, processing and failed videos only to the channel owner (send the access token).',
  })
  @ApiResponse({ status: 200, description: 'Video', type: VideoResponseDto })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: ERROR_SCHEMA,
  })
  async findBySlug(
    @Param('slug') slug: string,
    @CurrentUser() viewer: JwtPayload | undefined,
  ): Promise<VideoResponseDto> {
    const video = await this.videosService.findViewableBySlug(
      slug,
      viewer?.sub,
    );
    return VideoResponseDto.fromEntity(video);
  }

  @Public()
  @SkipThrottle()
  @Get(':slug/stream')
  @Redirect()
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Public. Redirects (302) to a short-lived presigned URL; the object storage serves byte ranges (206 Partial Content) for seeking.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the video file',
    headers: REDIRECT_HEADERS,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_READY (owner only)',
    schema: ERROR_SCHEMA,
  })
  async stream(
    @Param('slug') slug: string,
    @CurrentUser() viewer: JwtPayload | undefined,
  ): Promise<RedirectTarget> {
    return { url: await this.videosService.getStreamUrl(slug, viewer?.sub) };
  }

  @Public()
  @SkipThrottle()
  @Get(':slug/download')
  @Redirect()
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Public. Redirects (302) to a presigned URL served as an attachment with the original file name.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the file download',
    headers: REDIRECT_HEADERS,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_READY (owner only)',
    schema: ERROR_SCHEMA,
  })
  async download(
    @Param('slug') slug: string,
    @CurrentUser() viewer: JwtPayload | undefined,
  ): Promise<RedirectTarget> {
    return { url: await this.videosService.getDownloadUrl(slug, viewer?.sub) };
  }

  @Public()
  @SkipThrottle()
  @Get(':slug/thumbnail')
  @Redirect()
  @ApiOperation({
    summary: 'Get the video thumbnail',
    description:
      'Public. Redirects (302) to a presigned URL of the JPEG thumbnail generated during processing.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the JPEG thumbnail',
    headers: REDIRECT_HEADERS,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_READY (owner only)',
    schema: ERROR_SCHEMA,
  })
  async thumbnail(
    @Param('slug') slug: string,
    @CurrentUser() viewer: JwtPayload | undefined,
  ): Promise<RedirectTarget> {
    return { url: await this.videosService.getThumbnailUrl(slug, viewer?.sub) };
  }
}
