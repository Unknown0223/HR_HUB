import { AttestationExamType, AttestationQuestionType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class CreateAttestationExamDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsEnum(AttestationExamType)
  examType!: AttestationExamType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  passScore?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  timeLimitMin?: number | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateAttestationExamDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(AttestationExamType)
  examType?: AttestationExamType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  passScore?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  timeLimitMin?: number | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateAttestationBlockDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;
}

export class UpdateAttestationBlockDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;
}

export class SaveAttestationQuestionDto {
  @IsString()
  questionText!: string;

  @IsEnum(AttestationQuestionType)
  questionType!: AttestationQuestionType;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  options?: string[];

  @IsOptional()
  @Allow()
  correct?: unknown;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  points?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  displayOrder?: number;

  @IsOptional()
  @IsString()
  imageKey?: string | null;

  @IsOptional()
  @IsString()
  explanation?: string;
}

export class AssignAttestationDto {
  @IsUUID()
  examId!: string;

  @IsArray()
  @IsUUID(undefined, { each: true })
  employeeIds!: string[];

  @IsOptional()
  @IsString()
  deadline?: string | null;
}

export class SaveMonthScoreDto {
  @IsUUID()
  employeeId!: string;

  @Type(() => Number)
  @IsInt()
  year!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  score?: number | null;

  @IsOptional()
  @IsBoolean()
  skipped?: boolean;
}

export class ReviewAttemptDto {
  @IsObject()
  points!: Record<string, number>;
}

export class SaveAttemptAnswersDto {
  @IsObject()
  answers!: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  flags?: string[];
}
