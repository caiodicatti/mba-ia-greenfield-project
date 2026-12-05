import {
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import {
  VIDEO_CONTENT_TYPE_PATTERN,
  VIDEO_FILE_NAME_MAX_LENGTH,
  VIDEO_TITLE_MAX_LENGTH,
} from '../videos.constants';

export class CreateVideoDto {
  /** Video title shown on its page. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(VIDEO_TITLE_MAX_LENGTH)
  title: string;

  /** Original file name, used for the download. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(VIDEO_FILE_NAME_MAX_LENGTH)
  file_name: string;

  /** File size in bytes (up to VIDEO_MAX_SIZE_BYTES). */
  @IsInt()
  @Min(1)
  file_size: number;

  /** MIME type of the file — must be `video/<subtype>`. */
  @IsString()
  @Matches(VIDEO_CONTENT_TYPE_PATTERN, {
    message: 'content_type must be a video MIME type (video/<subtype>)',
  })
  content_type: string;
}
