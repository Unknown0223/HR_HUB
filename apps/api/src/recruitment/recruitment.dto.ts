import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { CandidateStage, EmploymentType, VacancyStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class VacancyDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() divisionId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() positionId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1000) headcount?: number;
  @ApiPropertyOptional() @IsOptional() @IsUUID() recruiterId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) salaryFrom?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) salaryTo?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) requirements?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) note?: string | null;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() questions?: unknown[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() openedAt?: string;
}

export class UpdateVacancyDto extends PartialType(VacancyDto) {
  @ApiPropertyOptional({ enum: VacancyStatus }) @IsOptional() @IsEnum(VacancyStatus) status?: VacancyStatus;
}

export class DefaultQuestionsDto {
  @ApiProperty({ type: [Object] }) @IsArray() questions!: unknown[];
}

export class CandidateDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) fullName!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) email?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() vacancyId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() recruiterId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() birthDate?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) gender?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) education?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) employmentSource?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) languages?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) note?: string | null;
}

export class UpdateCandidateDto extends PartialType(CandidateDto) {
  @ApiPropertyOptional() @IsOptional() @IsDateString() interviewAt?: string | null;
}

export class MoveStageDto {
  @ApiProperty({ enum: CandidateStage }) @IsEnum(CandidateStage) stage!: CandidateStage;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) rejectReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() interviewAt?: string;
  @ApiPropertyOptional({ description: 'Send the stage message to the candidate in Telegram' })
  @IsOptional()
  @IsBoolean()
  notifyCandidate?: boolean;
}

export class HireCandidateDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(40) tabNumber!: string;
  @ApiProperty() @IsDateString() hiredAt!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() divisionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() positionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() scheduleId?: string;
  @ApiPropertyOptional({ enum: EmploymentType })
  @IsOptional()
  @IsEnum(EmploymentType)
  employmentType?: EmploymentType;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() notifyCandidate?: boolean;
}

export class PublicApplyDto {
  @ApiProperty() @IsUUID() vacancyId!: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(200) fullName!: string;
  @ApiProperty() @IsString() @MinLength(7) @MaxLength(40) phone!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) email?: string;
  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  @Type(() => Object)
  answers?: unknown[];
  /** Honeypot: real people leave it empty. */
  @ApiPropertyOptional() @IsOptional() @IsString() website?: string;
}
