import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../../../../shared/validators/transforms.js';
import {
  MAX_XRAY_BYTES,
  XRAY_CONTENT_TYPES,
  type XrayContentType,
} from '../../../domain/xray-file.js';

export const MAX_FILES_PER_UPLOAD = 20;

class XrayFileDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fileName!: string;

  @IsIn(XRAY_CONTENT_TYPES)
  contentType!: XrayContentType;

  @IsInt()
  @Min(1)
  @Max(MAX_XRAY_BYTES)
  sizeBytes!: number;

  /** true si el navegador pudo generar la miniatura y también la va a subir. */
  @IsBoolean()
  hasThumbnail!: boolean;
}

export class StartXrayUploadsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_FILES_PER_UPLOAD)
  @ValidateNested({ each: true })
  @Type(() => XrayFileDto)
  files!: XrayFileDto[];
}
