import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MinLength,
  IsDateString,
  IsIn,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PunchDirection } from '@prisma/client';

export class CreateLocationDto {
  @ApiProperty() @IsString() @MinLength(1) code!: string;
  @ApiProperty() @IsString() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() latitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() longitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() geoRadiusM?: number;
  @ApiPropertyOptional() @IsOptional() @IsUUID() locationTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({
    description: 'Global location — employees sync to all devices in the tenant',
  })
  @IsOptional()
  @IsBoolean()
  isGlobal?: boolean;
  @ApiPropertyOptional({ description: 'Worklyn location extras JSON' })
  @IsOptional()
  meta?: Record<string, unknown>;
}

export class UpdateScheduleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() startTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() graceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({
    description: 'ordinary | hourly | advanced | multi_shift | advanced_multi_shift',
  })
  @IsOptional()
  @IsString()
  kind?: string;
  @ApiPropertyOptional({ description: 'Worklyn schedule settings JSON' })
  @IsOptional()
  settings?: Record<string, unknown>;
}

export class CreateScheduleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() code?: string;
  @ApiProperty() @IsString() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() startTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() graceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({
    description: 'ordinary | hourly | advanced | multi_shift | advanced_multi_shift',
  })
  @IsOptional()
  @IsString()
  kind?: string;
  @ApiPropertyOptional() @IsOptional() settings?: Record<string, unknown>;
}

export class CreateProductionCalendarDto {
  @ApiProperty() @IsString() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() code?: string;
  @ApiProperty() @IsInt() year!: number;
  @ApiPropertyOptional({ description: 'Weekend weekday numbers 0-6' })
  @IsOptional()
  weekendDays?: number[];
  @ApiPropertyOptional() @IsOptional() @IsString() preHolidayHours?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() holidayHours?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dailyAttendance?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() monthlyLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() dailyLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  days?: Array<{
    day: string;
    dayType?: string;
    name?: string;
    replacementDay?: string;
    hours?: number;
  }>;
}

export class UpdateProductionCalendarDto {
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() code?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() year?: number;
  @ApiPropertyOptional() @IsOptional() weekendDays?: number[];
  @ApiPropertyOptional() @IsOptional() @IsString() preHolidayHours?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() holidayHours?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dailyAttendance?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() monthlyLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() dailyLimit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  days?: Array<{
    day: string;
    dayType?: string;
    name?: string;
    replacementDay?: string;
    hours?: number;
  }>;
}

export class UpdateQrCodeDto {
  @ApiPropertyOptional() @IsOptional() @IsString() label?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateDeviceDto {
  @ApiProperty() @IsString() name!: string;
  @ApiProperty() @IsString() serialNumber!: string;
  @ApiProperty() @IsString() locationId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() model?: string;
  @ApiPropertyOptional({ default: 'mock' }) @IsOptional() @IsString() adapterType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() host?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() port?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() username?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() password?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() gatewayRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'Worklyn device settings JSON' })
  @IsOptional()
  meta?: Record<string, unknown>;
}

export class UpdateDeviceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() serialNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() model?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() adapterType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() host?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() port?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsString() username?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() password?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() meta?: Record<string, unknown>;
}

export class DeviceIgnoreDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  ids!: string[];
}

export class BulkDeviceIdsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  ids!: string[];
}

export class ApplyDeviceConnectivityDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  lanLink?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  wifiServer?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  applyToTerminal?: boolean;
}

export class ChangeDevicePasswordDto {
  @ApiProperty({ minLength: 8, maxLength: 16 })
  @IsString()
  @MinLength(8, { message: 'Пароль должен быть от 8 до 16 символов' })
  @MaxLength(16, { message: 'Пароль должен быть от 8 до 16 символов' })
  newPassword!: string;
}

export class SyncDevicePasswordDto {
  @ApiProperty({ minLength: 8, maxLength: 16 })
  @IsString()
  @MinLength(8, { message: 'Пароль должен быть от 8 до 16 символов' })
  @MaxLength(16, { message: 'Пароль должен быть от 8 до 16 символов' })
  password!: string;
}

export class RemoteDeviceCommandDto {
  @ApiProperty({
    enum: ['heartbeat', 'sync', 'sync_clock', 'pull_events', 'open_door', 'reboot'],
  })
  @IsIn(['heartbeat', 'sync', 'sync_clock', 'pull_events', 'open_door', 'reboot'])
  action!: 'heartbeat' | 'sync' | 'sync_clock' | 'pull_events' | 'open_door' | 'reboot';
}

export class ApplyMarkSettingsDto {
  @ApiProperty({ example: '2026-08-01' })
  @IsDateString()
  from!: string;

  @ApiProperty({ example: '2026-08-05' })
  @IsDateString()
  to!: string;
}

export class IngestPunchDto {
  @ApiProperty() @IsUUID() tenantId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() deviceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() gatewayRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() serialNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeExternalId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiProperty({ enum: PunchDirection }) @IsEnum(PunchDirection) direction!: PunchDirection;
  @ApiProperty() @IsDateString() occurredAt!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() source?: string;
  @ApiPropertyOptional() @IsOptional() raw?: Record<string, unknown>;
  /** Terminal capture JPEG (base64, no data: prefix). */
  @ApiPropertyOptional() @IsOptional() @IsString() photoBase64?: string;
}

/** Device-gw online pulse (~8s). Same auth as punches/ingest. */
export class IngestHeartbeatDto {
  @ApiProperty() @IsUUID() tenantId!: string;
  @ApiProperty() @IsString() deviceId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() deviceNow?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() clockDriftSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() punchLocked?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() adminLoginDetected?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() adminLoginAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() adminLoginSerial?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() authFailed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() timeChangedAfterLock?: boolean;
}

/**
 * Local admin session on a terminal, reported by device-gw. `login` carries camera
 * frames of whoever typed the admin password; `complete` the journal and config diff.
 */
export class IngestAdminAuditDto {
  @ApiProperty() @IsUUID() tenantId!: string;
  @ApiProperty() @IsString() deviceId!: string;
  @ApiProperty({ enum: ['login', 'complete'] }) @IsIn(['login', 'complete']) phase!: 'login' | 'complete';
  @ApiPropertyOptional() @IsOptional() @IsInt() adminLoginSerial?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() adminLoginAt?: string;
  @ApiPropertyOptional() @IsOptional() loginBy?: { employeeNo?: string; name?: string } | null;
  @ApiPropertyOptional({ type: [String], description: 'JPEG frames, base64' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  snapshots?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() endedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() endReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() baselineAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() diffAvailable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsArray() operations?: Record<string, unknown>[];
  @ApiPropertyOptional() @IsOptional() @IsArray() changes?: Record<string, unknown>[];
}

export class AssignScheduleDto {
  @ApiProperty() @IsString() employeeId!: string;
}

export class CreateQrCodeDto {
  @ApiProperty() @IsString() label!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() code?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
}

export class QrPunchDto {
  @ApiProperty() @IsString() qrCode!: string;
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty({ enum: PunchDirection }) @IsEnum(PunchDirection) direction!: PunchDirection;
  @ApiPropertyOptional() @IsOptional() @IsString() tenantId?: string;
}

export class GpsPunchDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsNumber() latitude!: number;
  @ApiProperty() @IsNumber() longitude!: number;
  @ApiProperty({ enum: PunchDirection }) @IsEnum(PunchDirection) direction!: PunchDirection;
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() accuracy?: number;
  /** Required when the punch is outside every geofence. */
  @ApiPropertyOptional() @IsOptional() @IsString() comment?: string;
}

export class CreateManualMarkDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsDateString() occurredAt!: string;
  @ApiPropertyOptional({ enum: PunchDirection })
  @IsOptional()
  @IsEnum(PunchDirection)
  direction?: PunchDirection;
  /** mark | in | out | break_out | break_in */
  @ApiPropertyOptional() @IsOptional() @IsString() markType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() locationName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() identificationType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() deviceType?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isValid?: boolean;
}

export class UpdateMarkDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isValid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() markType?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() occurredAt?: string;
}

export class BulkMarksDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  ids!: string[];

  /** delete | set_valid | set_invalid | set_type */
  @ApiProperty({ example: 'set_valid' })
  @IsString()
  action!: string;

  @ApiPropertyOptional({ example: 'in' })
  @IsOptional()
  @IsString()
  markType?: string;
}

/** One cell in the correction-grid batch (manual DayStatus override). */
export class CorrectionMatrixEntryDto {
  @ApiProperty() @IsUUID('4') employeeId!: string;
  @ApiProperty({ example: '2026-09-24' }) @IsDateString() date!: string;
  @ApiProperty({
    enum: ['on_time', 'late', 'absent', 'day_off', 'leave', 'not_started', 'sick', 'trip'],
  })
  @IsString()
  status!: string;

  @ApiPropertyOptional() @IsOptional() @IsNumber() lateMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

export class CorrectionMatrixBatchDto {
  @ApiProperty({ type: [CorrectionMatrixEntryDto] })
  @IsArray()
  entries!: CorrectionMatrixEntryDto[];
}

export class CopyMarksPreviewDto {
  @ApiPropertyOptional({ type: [String], description: 'Omit to list all active employees' })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  employeeIds?: string[];

  @ApiProperty() @IsDateString() from!: string;
  @ApiProperty() @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() targetFrom?: string;
  @ApiPropertyOptional({ description: 'Calendar window start for per-day mark totals' })
  @IsOptional()
  @IsDateString()
  windowFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() windowTo?: string;
}

export class CopyMarksDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  employeeIds!: string[];

  @ApiProperty() @IsDateString() from!: string;
  @ApiProperty() @IsDateString() to!: string;
  /** target period start (same length as from..to) */
  @ApiProperty() @IsDateString() targetFrom!: string;
  @ApiPropertyOptional({ description: 'Skip marks already present at the same minute (default true)' })
  @IsOptional()
  @IsBoolean()
  skipExisting?: boolean;
}

export class LocationTrackingQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() divisionId?: string;
}

export class UpdateLocationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(1) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() address?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() latitude?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() longitude?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() geoRadiusM?: number;
  @ApiPropertyOptional() @IsOptional() @IsUUID() locationTypeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({
    description: 'Global location — employees sync to all devices in the tenant',
  })
  @IsOptional()
  @IsBoolean()
  isGlobal?: boolean;
  @ApiPropertyOptional() @IsOptional() meta?: Record<string, unknown>;
}

export class OfficeLinkAnnounceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() tenantCode?: string;
  @ApiProperty() @IsString() tunnelUrl!: string;
  /** When set, tunnel is treated as direct reach to this device (server→terminal). */
  @ApiPropertyOptional() @IsOptional() @IsUUID() deviceId?: string;
  /**
   * `device` / `lan_device` → meta.reach only (never Device GW /health base).
   * `gw` → tenant deviceLink.gwUrl only (FastAPI device-gw).
   * Omit: deviceId ⇒ device reach; no deviceId ⇒ gw.
   */
  @ApiPropertyOptional({ enum: ['device', 'lan_device', 'gw'] })
  @IsOptional()
  @IsString()
  reachMode?: string;
}

export class OfficeLinkDeviceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() tenantCode?: string;
  @ApiProperty() @IsString() host!: string;
  @ApiProperty() @IsString() password!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() port?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() username?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() serialNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() macAddress?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() model?: string;
  @ApiPropertyOptional({ description: 'Required when creating a new device' })
  @IsOptional()
  @IsUUID()
  locationId?: string;
}

export class CreatePairingTokenDto {
  @ApiPropertyOptional({ description: 'TTL override in seconds (default from PAIRING_TOKEN_TTL_SEC)' })
  @IsOptional()
  @IsInt()
  ttlSec?: number;
}

export class CreateProvisionSessionDto {
  /** Client may echo tenantCode; auth is pairing token (tenant from session). */
  @ApiPropertyOptional() @IsOptional() @IsString() tenantCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() host?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() serial?: string;
  @ApiPropertyOptional() @IsOptional() meta?: Record<string, unknown>;
}

export class PatchProvisionProgressDto {
  @ApiPropertyOptional() @IsOptional() @IsString() tenantCode?: string;
  @ApiPropertyOptional({ description: 'scanning | configuring | linked | failed' })
  @IsOptional()
  @IsString()
  status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() step?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() percent?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() message?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() host?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() serial?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() deviceId?: string;
}

export class DetectDeviceStateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() tenantCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() host?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() port?: number;
  @ApiPropertyOptional({ description: 'new | configured' })
  @IsOptional()
  @IsIn(['new', 'configured'])
  state?: 'new' | 'configured';
  @ApiPropertyOptional() @IsOptional() meta?: Record<string, unknown>;
}

export class OfficeLinkDevicePasswordDto {
  @ApiProperty() @IsUUID() deviceId!: string;
  @ApiProperty() @IsString() @MinLength(1) password!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() serial?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() host?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() username?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() provisionSessionId?: string;
}

/** Wi‑Fi/LAN reconnect: update host only, keep vault password. */
export class OfficeLinkReconnectDto {
  @ApiPropertyOptional() @IsOptional() @IsString() tenantCode?: string;
  @ApiProperty() @IsUUID() deviceId!: string;
  @ApiProperty() @IsString() host!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() port?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() serialNumber?: string;
}
