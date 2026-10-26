import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PROVIDER_PRESETS } from './ai-providers';

const KINDS = PROVIDER_PRESETS.map((p) => p.kind);

export class AiConversationDto {
  @ApiPropertyOptional({ description: '{ from, to, divisionIds }' })
  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;
}

export class AiConversationUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional({ description: '{ from, to, divisionIds }' })
  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Run prepared changes without asking (deletions still ask)' })
  @IsOptional()
  @IsBoolean()
  autoApprove?: boolean;
}

class AiClientContextDto {
  @ApiPropertyOptional({ description: 'Platform menu as text (section → page → URL)' })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  navMap?: string;

  @ApiPropertyOptional({ description: '{ path, title } of the page the user is on' })
  @IsOptional()
  @IsObject()
  page?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: ['ru', 'uz'], description: 'Interface language of the user' })
  @IsOptional()
  @IsIn(['ru', 'uz'])
  lang?: 'ru' | 'uz';
}

export class AiMessageDto extends AiClientContextDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  content?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('4', { each: true })
  attachmentIds?: string[];
}

export class AiActionDecisionDto extends AiClientContextDto {
  @ApiProperty()
  @IsUUID('4')
  messageId!: string;

  @ApiPropertyOptional({ type: [String], description: 'Empty = all awaiting actions of the message' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  actionIds?: string[];

  @ApiProperty()
  @IsBoolean()
  approve!: boolean;
}

export class AiProviderCreateDto {
  @ApiProperty({ enum: KINDS })
  @IsIn(KINDS)
  kind!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string;

  @ApiPropertyOptional({ description: 'Only for kind=custom' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  baseUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(400)
  apiKey!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class AiProviderUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  baseUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @ApiPropertyOptional({ description: 'Leave empty to keep the stored key' })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  apiKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class AiProviderOrderDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  ids!: string[];
}
