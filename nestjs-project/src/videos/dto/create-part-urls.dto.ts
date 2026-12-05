import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  Min,
} from 'class-validator';
import { S3_LIMITS } from '../../storage/storage.constants';

export class CreatePartUrlsDto {
  /** Part numbers (1-based) that need a fresh presigned URL. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(S3_LIMITS.MAX_PARTS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  part_numbers: number[];
}
