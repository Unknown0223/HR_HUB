import { LearningBlockKind } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateCourseDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsString()
  coverKey?: string;
}

export class UpdateCourseDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  category?: string | null;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsString()
  coverKey?: string | null;
}

export class LearningQuestionOptionDto {
  @IsString()
  id!: string;

  @IsString()
  text!: string;

  @IsBoolean()
  correct!: boolean;
}

export class LearningQuestionDto {
  @IsString()
  prompt!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  points?: number;

  @IsInt()
  @Min(0)
  sortOrder!: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LearningQuestionOptionDto)
  options!: LearningQuestionOptionDto[];
}

export class LearningBlockDto {
  @IsEnum(LearningBlockKind)
  kind!: LearningBlockKind;

  @IsInt()
  @Min(0)
  sortOrder!: number;

  @IsOptional()
  @IsString()
  fileKey?: string | null;

  @IsOptional()
  @IsString()
  fileName?: string | null;

  @IsOptional()
  @IsString()
  contentType?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  fileSize?: number | null;

  @IsOptional()
  @IsString()
  markdown?: string | null;
}

export class SaveLessonDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  passScore?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsString()
  moduleId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LearningBlockDto)
  blocks!: LearningBlockDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LearningQuestionDto)
  questions!: LearningQuestionDto[];
}

export class StartLearningUploadDto {
  @IsString()
  kind!: 'video' | 'cover' | 'presentation' | 'material';

  @IsString()
  mime!: string;

  @IsInt()
  @Min(1)
  size!: number;

  @IsString()
  fileName!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  durationSeconds?: number;
}

export class CompleteLearningUploadDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UploadPartRefDto)
  parts!: UploadPartRefDto[];
}

export class UploadPartRefDto {
  @IsInt()
  @Min(1)
  partNumber!: number;

  @IsString()
  etag!: string;
}

export class CreateLearningAssignmentsDto {
  @IsUUID()
  employeeId!: string;

  @IsArray()
  @IsUUID('4', { each: true })
  courseIds!: string[];
}

export class LessonAttemptAnswerDto {
  @IsUUID()
  questionId!: string;

  @IsString()
  optionId!: string;
}

export class SubmitLessonAttemptDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LessonAttemptAnswerDto)
  answers!: LessonAttemptAnswerDto[];
}

export class UpdateLearningCertificateSettingsDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  subtitle?: string;

  @IsOptional()
  @IsString()
  intro?: string;

  @IsOptional()
  @IsString()
  nameCourseText?: string;

  @IsOptional()
  @IsString()
  organization?: string;

  @IsOptional()
  @IsString()
  leftSignature?: string;

  @IsOptional()
  @IsString()
  rightSignature?: string;

  @IsOptional()
  @IsString()
  topRightNote?: string | null;

  @IsOptional()
  @IsBoolean()
  showAverageScore?: boolean;

  @IsOptional()
  @IsString()
  scoreLabel?: string;

  @IsOptional()
  @IsBoolean()
  showCertificateNumber?: boolean;

  @IsOptional()
  @IsString()
  numberPrefix?: string;

  @IsOptional()
  colors?: Record<string, unknown> | null;

  @IsOptional()
  @IsString()
  logoKey?: string | null;

  @IsOptional()
  @IsString()
  logoUrl?: string | null;
}

export class CreateLearningScheduleSessionDto {
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @IsInt()
  @Min(1)
  @Max(12)
  month!: number;

  @IsInt()
  @Min(1)
  @Max(5)
  weekNumber!: number;

  @IsString()
  weekday!: string;

  /** Calendar date YYYY-MM-DD */
  @IsString()
  sessionDate!: string;

  @IsOptional()
  @IsString()
  time?: string | null;

  @IsOptional()
  @IsString()
  location?: string | null;

  @IsString()
  topic!: string;

  @IsOptional()
  @IsString()
  audience?: string;
}

export class UpdateLearningScheduleSessionDto {
  @IsOptional()
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  weekNumber?: number;

  @IsOptional()
  @IsString()
  weekday?: string;

  @IsOptional()
  @IsString()
  sessionDate?: string;

  @IsOptional()
  @IsString()
  time?: string | null;

  @IsOptional()
  @IsString()
  location?: string | null;

  @IsOptional()
  @IsString()
  topic?: string;

  @IsOptional()
  @IsString()
  audience?: string;
}

export class SetLearningScheduleMonthVisibleDto {
  @IsBoolean()
  visible!: boolean;
}

export class CreateModuleDto {
  @IsOptional()
  @IsString()
  title?: string;
}

export class UpdateModuleDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}