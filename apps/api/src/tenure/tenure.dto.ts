import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class AcceptRecommendationDto {
  @ApiPropertyOptional({ description: 'Override the suggested percent' })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(300)
  percent?: number;

  @ApiPropertyOptional({ description: 'New salary; required when the current one is unknown' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(1_000_000_000_000)
  newAmount?: number;

  @ApiPropertyOptional({ description: 'YYYY-MM-DD; default: the 1st of next month' })
  @IsOptional()
  @IsDateString()
  effectiveAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class RejectRecommendationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class PostponeRecommendationDto {
  @ApiProperty({ description: 'YYYY-MM-DD' })
  @IsDateString()
  until!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class TenureSettingsDto {
  @ApiProperty({ description: 'Partial RaiseSettings; unknown keys are dropped on save' })
  @IsObject()
  settings!: Record<string, unknown>;
}

export class BitrixWebhookDto {
  @ApiPropertyOptional({ description: 'Incoming webhook URL; empty disconnects' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  webhookUrl?: string | null;
}

export class BitrixLinkDto {
  @ApiPropertyOptional({ description: 'Bitrix24 user id; empty removes the link' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  bitrixUserId?: string | null;
}
