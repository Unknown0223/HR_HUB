import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FeedbackStatus, FeedbackType } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { BROADCAST_KINDS, FEEDBACK_MAX_LENGTH, FEEDBACK_MIN_LENGTH } from './feedback.constants';

export class CreateFeedbackDto {
  @ApiProperty({ enum: FeedbackType })
  @IsEnum(FeedbackType)
  type!: FeedbackType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  subject?: string;

  @ApiProperty()
  @IsString()
  @MinLength(FEEDBACK_MIN_LENGTH, { message: `Matn kamida ${FEEDBACK_MIN_LENGTH} belgidan iborat bo‘lsin` })
  @MaxLength(FEEDBACK_MAX_LENGTH)
  body!: string;

  @ApiPropertyOptional({ description: 'Hide the author from HR' })
  @IsOptional()
  @IsBoolean()
  anonymous?: boolean;
}

export class FeedbackMessageDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(FEEDBACK_MAX_LENGTH)
  body!: string;
}

export class StaffMessageDto extends FeedbackMessageDto {
  @ApiPropertyOptional({ description: 'Note visible to staff only' })
  @IsOptional()
  @IsBoolean()
  internal?: boolean;
}

export class RateFeedbackDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;
}

export class UpdateFeedbackDto {
  @ApiPropertyOptional({ enum: FeedbackStatus })
  @IsOptional()
  @IsEnum(FeedbackStatus)
  status?: FeedbackStatus;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({ description: 'Shown to the author with a resolved / rejected status' })
  @IsOptional()
  @IsString()
  @MaxLength(FEEDBACK_MAX_LENGTH)
  comment?: string;
}

export class AudienceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  positionIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  divisionIds?: string[];
}

export class CreateBroadcastDto {
  @ApiPropertyOptional({ enum: BROADCAST_KINDS })
  @IsOptional()
  @IsIn(BROADCAST_KINDS)
  kind?: (typeof BROADCAST_KINDS)[number];

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(FEEDBACK_MAX_LENGTH)
  body!: string;

  @ApiProperty({ type: AudienceDto })
  @ValidateNested()
  @Type(() => AudienceDto)
  audience!: AudienceDto;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  telegram?: boolean;

  @ApiPropertyOptional({ description: 'Recipients must press «Ознакомлен»' })
  @IsOptional()
  @IsBoolean()
  requireAck?: boolean;

  @ApiPropertyOptional({ description: 'Also publish to the company news feed' })
  @IsOptional()
  @IsBoolean()
  publishToNews?: boolean;
}

export class MarkReadDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  ids!: string[];
}
