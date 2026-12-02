import { createHash, randomBytes, randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import * as path from 'path';
import sharp from 'sharp';
import { BadRequestException, BadGatewayException, ConflictException, ForbiddenException, Injectable, NotFoundException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DayStatus,
  FaceSyncStatus,
  NotificationKind,
  ProdCalendarDayType,
  PunchDirection,
  Prisma,
  Role,
  WorkScheduleKind,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceGwClient } from '../device-gw/device-gw.client';
import { HikvisionReachClient } from './hikvision-reach.client';
import { deviceIdentityKey } from './device-identity';
import { StorageService } from '../storage/storage.service';
import { DeviceCredentialVaultService } from './device-credential-vault.service';
import {
  DeviceCredentialAuditService,
  type AuditActor,
} from './device-credential-audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { FaceMatchService } from '../face/face-match.service';
import {
  markPhotoKindFromDirection,
  markPhotoKindFromMarkType,
  retentionToDays,
  type MarkPhotoKind,
} from '../settings/system-settings.defaults';
import { compressMarkCaptureJpeg } from './mark-photo-compress';
import type { PairingAuthContext } from './pairing-token.guard';
import {
  buildStoreZip,
  encodeConnectionHrhub,
  injectBoundConfigIntoPortableZip,
  signOfficeLinkBind,
  type OfficeLinkBindPayload,
} from './office-link-bind';
import {
  buildHikPushHostConfig,
  parseHikvisionEventBody,
  type HikPushHostConfig,
} from './hikvision-event.parser';
import { employeeNameSearchWhere } from '../common/name-search';
import {
  CreateDeviceDto,
  CreateLocationDto,
  CreateProductionCalendarDto,
  CreateQrCodeDto,
  CreateScheduleDto,
  ApplyMarkSettingsDto,
  BulkDeviceIdsDto,
  CreateProvisionSessionDto,
  DetectDeviceStateDto,
  DeviceIgnoreDto,
  GpsPunchDto,
  IngestPunchDto,
  OfficeLinkDevicePasswordDto,
  PatchProvisionProgressDto,
  QrPunchDto,
  UpdateDeviceDto,
  UpdateLocationDto,
  UpdateProductionCalendarDto,
} from './dto';
import { pageResult, parsePagination } from '../common/pagination';
import { buildExcelBuffer } from '../common/excel';
import { sanitizeGwErrorText } from '../common/redact';
import {
  buildYearGrid,
  emptyYearGrid,
  isDayOffByPattern,
  isScheduleKind,
  mergeScheduleSettings,
  parseHm,
  type ScheduleKind,
  type ScheduleSettings,
  type WeekPattern,
} from './schedule-settings';
import {
  ATTENDANCE_TZ,
  dayBoundsFromYmd,
  endOfLocalDay,
  officialLastOutEnabled,
  parseHmToDate,
  roleForDayMark,
  startOfLocalDay,
  startOfNextLocalDay,
  workDateOnly,
  ymdInTz,
} from './attendance-day';
import { applyLateAllowance, type LatenessRules } from './late-allowance';

const GPS_OUTSIDE_COMMENT_MIN = 3;
const COPY_MARKS_MAX_DAYS = 62;
/** Sources whose result the employee already sees on the phone screen (or gets a dedicated notice for). */
const PHONE_PUNCH_SOURCES = new Set(['mobile_app', 'mobile_face', 'gps', 'qr', 'manual', 'import', 'manager_kiosk', 'mobile_video']);
/** Terminals sync old events after an outage; those must not ping the phone as "today". */
const TERMINAL_NOTICE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

const FACE_MISMATCH_MESSAGE =
  'Yuzingiz profil rasmiga mos kelmadi — belgi qabul qilinmadi. Qayta urinib ko‘ring yoki HR bilan bog‘laning.';
const FACE_NOT_FOUND_MESSAGE =
  'Selfida yuz aniqlanmadi — yorug‘ joyda yuzingizni kameraga to‘g‘ri qarating';

type MobileFaceMatch = {
  status: 'match' | 'mismatch' | 'no_avatar' | 'no_face_avatar' | 'no_face_selfie' | 'error';
  score?: number;
  source?: 'selfie' | 'report';
  threshold: number;
  checkedAt: string;
};

export type PhonePunchInput = {
  employeeId: string;
  direction: PunchDirection;
  latitude: number;
  longitude: number;
  accuracy: number;
  photoBase64: string;
  selfieBase64?: string;
  liveness: { steps: string[]; durationMs?: number };
  comment?: string;
  integrity?: Record<string, unknown>;
};

export type PhonePunchFence = {
  fence: Awaited<ReturnType<AttendanceService['resolveGeofence']>>;
  outside: boolean;
  comment: string;
};

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);
  /** Per-device in-flight persons sync — prevents double wave pipelines. */
  private readonly personsSyncInFlight = new Map<string, Promise<void>>();
  /** One-shot kickoff: purge estimated_out photos when policy is already off. */
  private readonly estimatedOutPurgeKickoff = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gw: DeviceGwClient,
    private readonly reach: HikvisionReachClient,
    private readonly storage: StorageService,
    private readonly vault: DeviceCredentialVaultService,
    private readonly credentialAudit: DeviceCredentialAuditService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly faceMatch: FaceMatchService,
  ) {}

  requireTenant(tenantId: string | null): string {
    if (!tenantId) throw new BadRequestException('Tenant required');
    return tenantId;
  }

  private canViewDevicePassword(role?: string | null): boolean {
    return role === Role.platform_admin || role === Role.tenant_admin;
  }

  /** API/GW may still carry passwordEnc as vault-resolved plaintext (not a DB column). */
  private redactDevicePassword<T extends object>(
    device: T,
    role?: string | null,
  ): T & { passwordEnc: string | null } {
    if (role === undefined || role === null) {
      return device as T & { passwordEnc: string | null };
    }
    if (this.canViewDevicePassword(role)) {
      return device as T & { passwordEnc: string | null };
    }
    return { ...device, passwordEnc: null };
  }

  private async persistDevicePassword(
    tenantId: string,
    deviceId: string,
    password: string,
    updatedById?: string | null,
  ): Promise<void> {
    // F12: vault is the only store — password_enc column dropped.
    await this.vault.setPassword(tenantId, deviceId, password, updatedById);
  }

  private gwHttpException(e: unknown, fallback: string) {
    let msg = e instanceof Error && e.message.trim() ? e.message : fallback;
    const lower = msg.toLowerCase();
    if (
      lower.startsWith('<!doctype') ||
      lower.startsWith('<html') ||
      lower.includes('cloudflare tunnel error') ||
      (lower.includes('<title>') && lower.includes('<'))
    ) {
      msg =
        'Связь с терминалом недоступна (Cloudflare tunnel / office-link). ' +
        'Запустите Worklyn Link и повторите.';
    }
    const status =
      e && typeof e === 'object' && 'status' in e
        ? Number((e as { status?: unknown }).status)
        : NaN;
    if (status >= 400 && status < 500) return new BadRequestException(msg);
    return new BadGatewayException(msg);
  }

  // --- Locations ---
  private locationInclude = {
    locationType: { select: { id: true, code: true, name: true } },
    devices: {
      select: { id: true, status: true, isActive: true },
    },
    _count: { select: { devices: true, qrCodes: true, divisions: true } },
  } as const;

  private locationIsGlobal(meta: unknown): boolean {
    return this.asLocationMeta(meta).global === true;
  }

  private async globalLocationIds(tenantId: string): Promise<string[]> {
    const locs = await this.prisma.location.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, meta: true },
    });
    return locs.filter((l) => this.locationIsGlobal(l.meta)).map((l) => l.id);
  }

  /** When a location is marked global, push its people onto every active device. */
  private scheduleAllDevicesPersonsSync(tenantId: string) {
    void (async () => {
      const devices = await this.prisma.device.findMany({
        where: { tenantId, isActive: true, locationId: { not: null } },
        select: { id: true },
      });
      for (const d of devices) {
        this.scheduleLocationPersonsSync(tenantId, d.id);
      }
    })().catch((e) => {
      this.logger.warn(
        `Global location sync schedule failed: ${e instanceof Error ? e.message : e}`,
      );
    });
  }

  private enrichLocationRow<
    T extends {
      id: string;
      meta?: unknown;
      devices?: Array<{ status: string; isActive: boolean }>;
      _count?: { devices?: number; qrCodes?: number; divisions?: number };
    },
  >(row: T, employeeCount: number) {
    const devices = row.devices ?? [];
    const devicesOffline = devices.some((d) => {
      const s = (d.status || '').toLowerCase();
      return s !== 'online' && s !== 'в сети';
    });
    const { devices: _devices, ...rest } = row as T & { devices?: unknown };
    return {
      ...rest,
      isGlobal: this.locationIsGlobal(row.meta),
      deviceCount: row._count?.devices ?? devices.length,
      devicesOffline,
      devicesOfflineLabel: devicesOffline ? 'Да' : 'Нет',
      employeeCount,
      geolocation:
        'latitude' in row &&
        'longitude' in row &&
        (row as { latitude?: number | null }).latitude != null &&
        (row as { longitude?: number | null }).longitude != null
          ? `${(row as { latitude: number }).latitude}, ${(row as { longitude: number }).longitude}`
          : null,
    };
  }

  async listLocations(tenantId: string, filter?: string) {
    const where: { tenantId: string; isActive?: boolean } = { tenantId };
    if (filter === 'active') where.isActive = true;
    if (filter === 'inactive') where.isActive = false;
    const rows = await this.prisma.location.findMany({
      where,
      include: this.locationInclude,
      orderBy: { name: 'asc' },
    });

    const grants = await this.prisma.employeeAccessGrant.groupBy({
      by: ['resource'],
      where: { tenantId, accessType: 'location', isActive: true },
      _count: { _all: true },
    });
    const grantMap = new Map(grants.map((g) => [g.resource, g._count._all]));

    return rows.map((row) => {
      const emp = grantMap.get(row.id) || 0;
      return this.enrichLocationRow(row, emp);
    });
  }

  async getLocation(tenantId: string, id: string) {
    const loc = await this.prisma.location.findFirst({
      where: { id, tenantId },
      include: {
        locationType: { select: { id: true, code: true, name: true } },
        _count: { select: { devices: true, qrCodes: true, divisions: true } },
        devices: {
          select: {
            id: true,
            name: true,
            serialNumber: true,
            adapterType: true,
            status: true,
            isActive: true,
            lastSeenAt: true,
          },
          orderBy: { name: 'asc' },
          take: 200,
        },
        divisions: {
          select: {
            id: true,
            code: true,
            name: true,
            isActive: true,
            openedAt: true,
            divisionGroup: { select: { id: true, name: true } },
            _count: { select: { employees: true } },
          },
          orderBy: { name: 'asc' },
          take: 200,
        },
        qrCodes: {
          select: {
            id: true,
            code: true,
            label: true,
            isActive: true,
            expiresAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
        },
      },
    });
    if (!loc) throw new NotFoundException('Location not found');

    const grants = await this.prisma.employeeAccessGrant.findMany({
      where: { tenantId, accessType: 'location', resource: id, isActive: true },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            middleName: true,
            tabNumber: true,
            division: { select: { id: true, name: true } },
            position: { select: { id: true, name: true } },
          },
        },
      },
      take: 500,
    });

    const meta =
      loc.meta && typeof loc.meta === 'object' && !Array.isArray(loc.meta)
        ? (loc.meta as Record<string, unknown>)
        : {};
    const changeHistory = Array.isArray(meta.changeHistory)
      ? meta.changeHistory
      : [];

    return {
      ...loc,
      isGlobal: this.locationIsGlobal(loc.meta),
      employeeCount: grants.length,
      persons: grants.map((g) => ({
        id: g.employee.id,
        pin: g.employee.tabNumber,
        fullName: [g.employee.lastName, g.employee.firstName, g.employee.middleName]
          .filter(Boolean)
          .join(' '),
        divisionName: g.employee.division?.name ?? null,
        positionName: g.employee.position?.name ?? null,
        attachmentNote: g.note,
      })),
      region: typeof meta.region === 'string' ? meta.region : null,
      bssid: typeof meta.bssid === 'string' ? meta.bssid : null,
      restrictMarks: meta.restrictMarks === true,
      polygonalAnalysis: typeof meta.polygonalAnalysis === 'string' ? meta.polygonalAnalysis : null,
      createdByLabel: typeof meta.createdByLabel === 'string' ? meta.createdByLabel : 'System',
      updatedByLabel: typeof meta.updatedByLabel === 'string' ? meta.updatedByLabel : 'System',
      changeHistory,
      geolocation:
        loc.latitude != null && loc.longitude != null
          ? `${loc.latitude}, ${loc.longitude}`
          : null,
    };
  }

  private asLocationMeta(meta: unknown): Record<string, unknown> {
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      return { ...(meta as Record<string, unknown>) };
    }
    return {};
  }

  createLocation(tenantId: string, dto: CreateLocationDto) {
    const baseMeta = dto.meta ? { ...dto.meta } : {};
    if (dto.isGlobal !== undefined) baseMeta.global = dto.isGlobal === true;
    const meta = {
      ...baseMeta,
      createdByLabel: (baseMeta.createdByLabel as string) || 'Admin',
      updatedByLabel: (baseMeta.updatedByLabel as string) || 'Admin',
      changeHistory: [
        {
          at: new Date().toISOString(),
          by: 'Admin',
          action: 'create',
        },
      ],
    } as Prisma.InputJsonValue;

    return this.prisma.location
      .create({
        data: {
          tenantId,
          code: dto.code,
          name: dto.name,
          address: dto.address,
          timezone: dto.timezone ?? 'Asia/Tashkent',
          latitude: dto.latitude,
          longitude: dto.longitude,
          geoRadiusM: dto.geoRadiusM ?? 150,
          locationTypeId: dto.locationTypeId,
          isActive: dto.isActive ?? true,
          meta,
        },
        include: this.locationInclude,
      })
      .then((loc) => {
        if (this.locationIsGlobal(loc.meta)) {
          this.scheduleAllDevicesPersonsSync(tenantId);
        }
        return loc;
      });
  }

  async updateLocation(tenantId: string, id: string, dto: UpdateLocationDto) {
    const loc = await this.prisma.location.findFirst({ where: { id, tenantId } });
    if (!loc) throw new NotFoundException('Location not found');

    const data: Prisma.LocationUpdateInput = {};
    if (dto.code !== undefined) data.code = dto.code;
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.address !== undefined) data.address = dto.address;
    if (dto.timezone !== undefined) data.timezone = dto.timezone;
    if (dto.latitude !== undefined) data.latitude = dto.latitude;
    if (dto.longitude !== undefined) data.longitude = dto.longitude;
    if (dto.geoRadiusM !== undefined) data.geoRadiusM = dto.geoRadiusM;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.locationTypeId !== undefined) {
      data.locationType = dto.locationTypeId
        ? { connect: { id: dto.locationTypeId } }
        : { disconnect: true };
    }

    const prevMeta = this.asLocationMeta(loc.meta);
    const wasGlobal = this.locationIsGlobal(prevMeta);
    const nextMeta = dto.meta ? { ...prevMeta, ...dto.meta } : { ...prevMeta };
    if (dto.isGlobal !== undefined) nextMeta.global = dto.isGlobal === true;
    const history = Array.isArray(nextMeta.changeHistory)
      ? [...(nextMeta.changeHistory as unknown[])]
      : [];
    history.unshift({
      at: new Date().toISOString(),
      by: (nextMeta.updatedByLabel as string) || 'Admin',
      action: 'update',
    });
    nextMeta.changeHistory = history.slice(0, 100);
    nextMeta.updatedByLabel = (nextMeta.updatedByLabel as string) || 'Admin';
    if (!nextMeta.createdByLabel) nextMeta.createdByLabel = 'Admin';
    data.meta = nextMeta as Prisma.InputJsonValue;

    const updated = await this.prisma.location.update({
      where: { id },
      data,
      include: this.locationInclude,
    });

    const nowGlobal = this.locationIsGlobal(updated.meta);
    if (nowGlobal && !wasGlobal) {
      this.scheduleAllDevicesPersonsSync(tenantId);
    }
    return updated;
  }

  async deleteLocation(tenantId: string, id: string) {
    const loc = await this.prisma.location.findFirst({
      where: { id, tenantId },
      include: { _count: { select: { devices: true, qrCodes: true, divisions: true } } },
    });
    if (!loc) throw new NotFoundException('Location not found');
    const linked =
      loc._count.devices + loc._count.qrCodes + loc._count.divisions;
    if (linked > 0) {
      // Soft-delete when related records exist
      return this.prisma.location.update({
        where: { id },
        data: { isActive: false },
        include: this.locationInclude,
      });
    }
    await this.prisma.location.delete({ where: { id } });
    return { ok: true, id, deleted: true };
  }

  // --- Devices ---
  private asMeta(meta: unknown): Record<string, unknown> {
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      return { ...(meta as Record<string, unknown>) };
    }
    return {};
  }

  private deviceInclude = {
    location: {
      select: { id: true, name: true, code: true, timezone: true },
    },
  } as const;

  /**
   * Each provisioned terminal is its own catalog row. Serial/MAC must not be
   * reassigned onto another deviceId (IP alone never merges rows).
   */
  private async ensureDeviceSerialAvailable(
    tenantId: string,
    serial: string,
    excludeDeviceId?: string | null,
  ) {
    const other = await this.prisma.device.findFirst({
      where: {
        tenantId,
        serialNumber: serial,
        ...(excludeDeviceId ? { id: { not: excludeDeviceId } } : {}),
      },
      select: { id: true, name: true, host: true, serialNumber: true },
    });
    if (other) {
      throw new ConflictException(
        `Bu qurilma identifikatori allaqachon boshqa terminalda: ${other.name}` +
          (other.host ? ` (${other.host})` : '') +
          `. Har bir sozlangan qurilma alohida qolishi kerak.`,
      );
    }
  }

  async listDevices(tenantId: string, filter?: string, role?: string | null) {
    const where: { tenantId: string; lastSeenAt?: null; status?: string | { in: string[] } } = {
      tenantId,
    };
    if (filter === 'new') {
      // Truly new = never communicated (no lastSeenAt) AND still in a
      // pre-operational status. Offline devices that were seen before are NOT new.
      where.lastSeenAt = null;
      where.status = { in: ['new', 'registered'] };
    }
    const rows = await this.prisma.device.findMany({
      where,
      include: this.deviceInclude,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((d) => this.redactDevicePassword(d, role));
  }

  async getDevice(
    tenantId: string,
    id: string,
    role?: string | null,
    actor?: AuditActor,
  ) {
    const device = await this.prisma.device.findFirst({
      where: { id, tenantId },
      include: this.deviceInclude,
    });
    if (!device) throw new NotFoundException('Device not found');

    let withPassword: typeof device & { passwordEnc?: string | null } = device;
    if (role != null && this.canViewDevicePassword(role)) {
      const plain = await this.passwordForGw(tenantId, device.id);
      if (plain) {
        withPassword = { ...device, passwordEnc: plain };
        await this.credentialAudit.record(tenantId, id, 'view', actor);
      }
    }

    return this.redactDevicePassword(withPassword, role);
  }

  async createDevice(tenantId: string, dto: CreateDeviceDto) {
    if (!dto.locationId?.trim()) {
      throw new BadRequestException('Локация обязательна для устройства');
    }
    const adapterType = dto.adapterType ?? 'mock';
    const meta = dto.meta ? (dto.meta as Prisma.InputJsonValue) : undefined;
    const device = await this.prisma.device.create({
      data: {
        tenantId,
        name: dto.name,
        serialNumber: dto.serialNumber,
        locationId: dto.locationId,
        model: dto.model,
        adapterType,
        host: dto.host,
        port: dto.port,
        username: dto.username,
        gatewayRef: dto.gatewayRef,
        status: 'registered',
        isActive: dto.isActive ?? true,
        ...(meta !== undefined ? { meta } : {}),
      },
      include: this.deviceInclude,
    });

    const reg = await this.gw.registerFromDevice(
      dto.password ? { ...device, passwordEnc: dto.password } : device,
    );

    let saved = device;
    if (reg?.id) {
      saved = await this.prisma.device.update({
        where: { id: device.id },
        data: {
          gatewayRef: reg.id,
          status: reg.status || 'online',
          lastSeenAt: new Date(),
        },
        include: this.deviceInclude,
      });
    } else {
      this.logger.warn(`Device ${device.id} created but GW register skipped/failed`);
    }

    if (saved.locationId) {
      this.scheduleLocationPersonsSync(tenantId, saved.id);
    }
    if (dto.password) {
      await this.persistDevicePassword(tenantId, saved.id, dto.password);
    }
    return saved;
  }

  async updateDevice(tenantId: string, id: string, dto: UpdateDeviceDto) {
    const existing = await this.prisma.device.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Device not found');

    const data: Prisma.DeviceUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.serialNumber !== undefined) {
      const nextSerial = deviceIdentityKey({
        serialNumber: dto.serialNumber,
        macAddress:
          dto.meta && typeof dto.meta === 'object'
            ? String(
                (dto.meta as Record<string, unknown>).macAddress ||
                  (
                    (dto.meta as Record<string, unknown>).identity as
                      | Record<string, unknown>
                      | undefined
                  )?.macAddress ||
                  '',
              )
            : null,
      });
      if (!nextSerial) {
        throw new BadRequestException(
          'Seriya yoki MAC ishonchsiz (masalan Hikvision «255»). IP bo‘yicha birlashtirilmaydi — har bir qurilma alohida.',
        );
      }
      if (nextSerial !== existing.serialNumber) {
        await this.ensureDeviceSerialAvailable(tenantId, nextSerial, id);
      }
      data.serialNumber = nextSerial;
    }
    if (dto.model !== undefined) data.model = dto.model;
    if (dto.adapterType !== undefined) data.adapterType = dto.adapterType;
    if (dto.host !== undefined) data.host = dto.host;
    if (dto.port !== undefined) data.port = dto.port;
    if (dto.username !== undefined) data.username = dto.username;
    // Password stored only in vault via persistDevicePassword below.
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.locationId !== undefined) {
      if (!dto.locationId) {
        throw new BadRequestException('Локация обязательна для устройства');
      }
      data.location = { connect: { id: dto.locationId } };
    }
    if (dto.meta !== undefined) {
      data.meta = {
        ...this.asMeta(existing.meta),
        ...dto.meta,
      } as Prisma.InputJsonValue;
    }

    const updated = await this.prisma.device.update({
      where: { id },
      data,
      include: this.deviceInclude,
    });

    const locationChanged =
      dto.locationId !== undefined && dto.locationId !== existing.locationId;
    if (locationChanged && updated.locationId) {
      this.scheduleLocationPersonsSync(tenantId, updated.id);
    }
    if (dto.password) {
      await this.persistDevicePassword(tenantId, updated.id, dto.password);
    }
    return updated;
  }

  async applyDeviceConnectivity(
    tenantId: string,
    id: string,
    dto: { lanLink?: boolean; wifiServer?: boolean; applyToTerminal?: boolean },
  ) {
    const existing = await this.prisma.device.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Device not found');
    const meta = this.asMeta(existing.meta);
    const prev =
      meta.connectivity && typeof meta.connectivity === 'object' && !Array.isArray(meta.connectivity)
        ? (meta.connectivity as Record<string, unknown>)
        : {};
    const connectivity = {
      ...prev,
      ...(dto.lanLink !== undefined ? { lanLink: dto.lanLink } : {}),
      ...(dto.wifiServer !== undefined ? { wifiServer: dto.wifiServer } : {}),
    };
    await this.prisma.device.update({
      where: { id },
      data: { meta: { ...meta, connectivity } as Prisma.InputJsonValue },
    });
    return {
      ok: true,
      applied: dto.applyToTerminal
        ? { ok: false as const, error: 'terminal_unreachable' }
        : null,
    };
  }

  async changeDevicePassword(
    tenantId: string,
    id: string,
    newPassword: string,
    actor?: AuditActor,
  ) {
    const device = await this.prisma.device.findFirst({ where: { id, tenantId } });
    if (!device) throw new NotFoundException('Device not found');
    const ref = device.gatewayRef || device.id;
    try {
      await this.gw.changePassword(ref, newPassword);
    } catch (e) {
      throw this.gwHttpException(e, 'Не удалось сменить пароль на терминале');
    }
    await this.persistDevicePassword(tenantId, id, newPassword, actor?.userId);
    const updated = await this.prisma.device.findFirstOrThrow({
      where: { id, tenantId },
      include: this.deviceInclude,
    });
    await this.credentialAudit.record(tenantId, id, 'change', actor);
    await this.gw.registerFromDevice({ ...updated, passwordEnc: newPassword });
    if (updated.locationId) {
      this.scheduleLocationPersonsSync(tenantId, updated.id);
    }
    return { ok: true, id };
  }

  /** Save the password currently set on the terminal (after a local change) into the DB. */
  async syncDevicePassword(
    tenantId: string,
    id: string,
    password: string,
    actor?: AuditActor,
  ) {
    const device = await this.prisma.device.findFirst({ where: { id, tenantId } });
    if (!device) throw new NotFoundException('Device not found');
    const username = (device.username || 'admin').trim() || 'admin';
    const reachUrl = this.deviceReachBaseUrl(device.meta);

    // Prefer Cloudflare reach (server → tunnel → terminal). Local GW is often
    // absent when Link tunnels straight to the device (reachMode=device).
    let verified = false;
    if (reachUrl) {
      try {
        verified = await this.reach.probe(reachUrl, username, password);
      } catch (e) {
        this.logger.warn(
          `syncDevicePassword reach probe failed for ${id}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
      if (!verified) {
        throw new BadGatewayException(
          'Туннель/терминал не принял пароль. Проверьте текущий пароль на устройстве и что PC Link туннель открыт.',
        );
      }
    }

    // Re-register before verify — GW is in-memory and loses devices after restart/tunnel reopen.
    let gatewayRef = device.gatewayRef || device.id;
    if (!verified) {
      try {
        const reg = await this.gw.registerFromDevice({
          ...device,
          passwordEnc: password,
        });
        if (reg?.id) gatewayRef = reg.id;
      } catch (e) {
        this.logger.warn(
          `syncDevicePassword register failed for ${id}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
      try {
        await this.gw.verifyPassword(gatewayRef, password);
        verified = true;
      } catch (e) {
        throw this.gwHttpException(
          e,
          'Пароль терминала не принят — проверьте текущий пароль на устройстве (и туннель PC Link)',
        );
      }
    }
    const meta = this.asMeta(device.meta);
    const prevAuth =
      meta.auth && typeof meta.auth === 'object' && !Array.isArray(meta.auth)
        ? { ...(meta.auth as Record<string, unknown>) }
        : {};
    meta.auth = {
      ...prevAuth,
      passwordOutOfSync: false,
      authFailStreak: 0,
      syncedAt: new Date().toISOString(),
      lastError: null,
      failedAt: null,
    };
    const updated = await this.prisma.device.update({
      where: { id },
      data: {
        status: 'online',
        gatewayRef,
        meta: meta as Prisma.InputJsonValue,
      },
      include: this.deviceInclude,
    });
    await this.persistDevicePassword(tenantId, id, password, actor?.userId);
    await this.credentialAudit.record(tenantId, id, 'sync', actor);
    try {
      await this.gw.registerFromDevice({ ...updated, passwordEnc: password });
    } catch {
      // Reach-only offices have no GW — vault/meta already saved.
    }
    // After password is known again, re-sync faces and purge terminal orphans.
    if (updated.locationId) {
      this.scheduleLocationPersonsSync(tenantId, updated.id);
    }
    return { ok: true, id, saved: true };
  }

  private generateTerminalPassword(username: string): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = randomBytes(10);
    let body = '';
    for (const b of bytes) body += alphabet[b % alphabet.length];
    let pwd = `Hr${body}9`;
    const user = (username || 'admin').toLowerCase();
    if (pwd.toLowerCase().includes(user)) pwd = `Kx${body}7`;
    return pwd.slice(0, 16);
  }

  async recordDeviceHeartbeat(dto: {
    tenantId: string;
    deviceId: string;
    deviceNow?: string | null;
    clockDriftSeconds?: number;
    punchLocked?: boolean;
    adminLoginDetected?: boolean;
    adminLoginAt?: string | null;
    adminLoginSerial?: number;
    authFailed?: boolean;
    timeChangedAfterLock?: boolean;
  }) {
    const device = await this.prisma.device.findFirst({
      where: {
        tenantId: dto.tenantId,
        OR: [{ id: dto.deviceId }, { gatewayRef: dto.deviceId }],
      },
    });
    if (!device) return { ok: false };
    const meta = this.asMeta(device.meta);
    const prev =
      meta.clockGuard && typeof meta.clockGuard === 'object' && !Array.isArray(meta.clockGuard)
        ? { ...(meta.clockGuard as Record<string, unknown>) }
        : {};
    const prevLock =
      prev.punchLock && typeof prev.punchLock === 'object' && !Array.isArray(prev.punchLock)
        ? { ...(prev.punchLock as Record<string, unknown>) }
        : {};
    const serial = Number(dto.adminLoginSerial ?? prevLock.lastSerial ?? 0) || 0;
    const nowIso = new Date().toISOString();
    const becomingLocked =
      dto.adminLoginDetected === true || dto.punchLocked === true;
    const driftNum = Number(dto.clockDriftSeconds);
    const clockAligned =
      Number.isFinite(driftNum) && Math.abs(driftNum) <= 180;
    // Unlock only when GW says unlocked AND clock is back in sync with server.
    const unlocking =
      prevLock.active === true &&
      dto.punchLocked === false &&
      dto.adminLoginDetected !== true &&
      (dto.deviceNow ? clockAligned : true);
    const timeChangedNow =
      dto.timeChangedAfterLock === true ||
      (prevLock.active === true &&
        Number.isFinite(driftNum) &&
        Math.abs(driftNum) > 180) ||
      (becomingLocked && Number.isFinite(driftNum) && Math.abs(driftNum) > 180);
    const timeChanged = unlocking
      ? false
      : Boolean(prevLock.timeChanged === true || timeChangedNow);
    const punchLock: Record<string, unknown> = {
      ...prevLock,
      active: becomingLocked && !unlocking,
      lastSerial: serial,
      loginAt: dto.adminLoginAt || prevLock.loginAt || null,
      timeChanged,
      lockedAt:
        becomingLocked && prevLock.active !== true ? nowIso : prevLock.lockedAt || null,
      unlockedAt: unlocking
        ? nowIso
        : becomingLocked
          ? null
          : prevLock.unlockedAt || null,
    };
    // Persist fraud window so historical marks after admin+clock change stay invalid
    // even after the device is unlocked and starts accepting new real punches.
    if (
      unlocking &&
      (prevLock.timeChanged === true || dto.timeChangedAfterLock === true)
    ) {
      punchLock.blockFrom = prevLock.loginAt || prevLock.lockedAt || nowIso;
      punchLock.blockUntil = nowIso;
    } else if (becomingLocked && prevLock.active !== true) {
      // New lock episode — clear previous window endpoints until time changes again.
      punchLock.blockFrom = dto.adminLoginAt || nowIso;
      punchLock.blockUntil = null;
    }
    const clockGuard: Record<string, unknown> = {
      ...prev,
      lastHeartbeatAt: nowIso,
      lastDeviceClockAt: dto.deviceNow || prev.lastDeviceClockAt || null,
      lastDriftSeconds: dto.clockDriftSeconds ?? prev.lastDriftSeconds ?? 0,
      lastAdminLoginSerial: serial,
      punchLock,
    };
    if (dto.deviceNow && Number.isFinite(driftNum) && Math.abs(driftNum) <= 180) {
      clockGuard.lastTrustedDeviceClockAt = dto.deviceNow;
    }
    meta.clockGuard = clockGuard;
    const prevAuth =
      meta.auth && typeof meta.auth === 'object' && !Array.isArray(meta.auth)
        ? { ...(meta.auth as Record<string, unknown>) }
        : {};
    if (dto.authFailed) {
      const streak = Number(prevAuth.authFailStreak || 0) + 1;
      // Transient Digest / alertStream blips must not flip the device into
      // passwordOutOfSync — require a longer streak of confirmed failures.
      // (Shared-client races used to trip this in <10s while password was fine.)
      if (streak >= 15) {
        meta.auth = {
          ...prevAuth,
          authFailStreak: streak,
          passwordOutOfSync: true,
          lastError: 'Пароль на терминале не совпадает с сервером',
          failedAt: nowIso,
        };
      } else {
        meta.auth = {
          ...prevAuth,
          authFailStreak: streak,
          lastError: prevAuth.lastError ?? null,
        };
      }
    } else if (prevAuth.passwordOutOfSync === true && dto.authFailed === false) {
      meta.auth = {
        ...prevAuth,
        authFailStreak: 0,
        passwordOutOfSync: false,
        lastError: null,
      };
    } else if (Number(prevAuth.authFailStreak || 0) > 0 && dto.authFailed === false) {
      meta.auth = { ...prevAuth, authFailStreak: 0 };
    }
    const authHardFail =
      dto.authFailed === true && Number((meta.auth as Record<string, unknown>).authFailStreak || 0) >= 15;
    const nextStatus = authHardFail
      ? 'auth_failed'
      : punchLock.active
        ? 'locked'
        : 'online';
    await this.prisma.device.update({
      where: { id: device.id },
      data: {
        status: nextStatus,
        lastSeenAt: new Date(),
        meta: meta as Prisma.InputJsonValue,
      },
    });

    if (dto.adminLoginDetected) {
      const existing = await this.prisma.problemMark.findFirst({
        where: {
          tenantId: dto.tenantId,
          reason: 'device_admin_login',
          resolved: false,
        },
        orderBy: { createdAt: 'desc' },
      });
      const existingSerial =
        existing?.payload &&
        typeof existing.payload === 'object' &&
        !Array.isArray(existing.payload)
          ? Number((existing.payload as Record<string, unknown>).adminLoginSerial || 0)
          : 0;
      if (!existing || existingSerial !== serial) {
        await this.prisma.problemMark.create({
          data: {
            tenantId: dto.tenantId,
            reason: 'device_admin_login',
            payload: {
              deviceId: device.id,
              deviceName: device.name,
              adminLoginAt: dto.adminLoginAt,
              adminLoginSerial: serial,
              note: 'На терминале введён пароль администратора — отметки заблокированы, пароль перезаписывается на сервер',
            },
          },
        });
        if (!dto.authFailed) {
          try {
            const hasVault = !!(await this.passwordForGw(dto.tenantId, device.id));
            if (!hasVault) throw new Error('no vault password');
            const nextPwd = this.generateTerminalPassword(device.username || 'admin');
            await this.changeDevicePassword(dto.tenantId, device.id, nextPwd);
            await this.appendCommand(dto.tenantId, device.id, {
              type: 'password_reclaim',
              status: 'completed',
            });
          } catch (e) {
            this.logger.warn(
              `password reclaim failed device=${device.id}: ${e instanceof Error ? e.message : e}`,
            );
            const fresh = await this.prisma.device.findFirst({ where: { id: device.id } });
            const m = this.asMeta(fresh?.meta);
            const auth =
              m.auth && typeof m.auth === 'object' && !Array.isArray(m.auth)
                ? { ...(m.auth as Record<string, unknown>) }
                : {};
            m.auth = {
              ...auth,
              passwordOutOfSync: true,
              lastError: e instanceof Error ? e.message : 'Не удалось перезаписать пароль',
            };
            await this.prisma.device.update({
              where: { id: device.id },
              data: {
                status: 'auth_failed',
                meta: m as Prisma.InputJsonValue,
              },
            });
          }
        }
      }
      await this.appendCommand(dto.tenantId, device.id, {
        type: 'punch_lock',
        status: 'completed',
      });
    } else if (unlocking) {
      await this.appendCommand(dto.tenantId, device.id, {
        type: 'punch_unlock',
        status: 'completed',
      });
    }
    if (authHardFail) {
      const existingAuth = await this.prisma.problemMark.findFirst({
        where: {
          tenantId: dto.tenantId,
          reason: 'device_password_changed',
          resolved: false,
        },
        orderBy: { createdAt: 'desc' },
      });
      const sameDevice =
        existingAuth?.payload &&
        typeof existingAuth.payload === 'object' &&
        !Array.isArray(existingAuth.payload) &&
        (existingAuth.payload as Record<string, unknown>).deviceId === device.id;
      if (!sameDevice) {
        await this.prisma.problemMark.create({
          data: {
            tenantId: dto.tenantId,
            reason: 'device_password_changed',
            payload: {
              deviceId: device.id,
              deviceName: device.name,
              note: 'Пароль на терминале изменён локально. Сохраните актуальный пароль на сервере, иначе устройство выйдет из-под контроля.',
            },
          },
        });
      }
    }
    return { ok: true };
  }

  async deleteDevice(tenantId: string, id: string) {
    const existing = await this.prisma.device.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Device not found');
    await this.prisma.device.delete({ where: { id } });
    return { ok: true, id };
  }

  async bulkDeleteDevices(tenantId: string, ids: string[]) {
    const unique = [...new Set((ids || []).filter(Boolean))];
    if (!unique.length) return { ok: true, deleted: 0 };
    const result = await this.prisma.device.deleteMany({
      where: { tenantId, id: { in: unique } },
    });
    return { ok: true, deleted: result.count };
  }

  private async appendCommands(
    tenantId: string,
    deviceId: string,
    cmds: Array<{
      type: string;
      employeeName?: string | null;
      status?: string;
    }>,
  ) {
    if (!cmds.length) return;
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, tenantId } });
    if (!device) return;
    const meta = this.asMeta(device.meta);
    const commands = Array.isArray(meta.commands) ? [...(meta.commands as unknown[])] : [];
    const now = new Date().toISOString();
    for (const cmd of cmds) {
      const id = 3000000 + commands.length + Math.floor(Math.random() * 90000);
      commands.unshift({
        id,
        type: cmd.type,
        employeeName: cmd.employeeName ?? null,
        createdAt: now,
        startedAt: now,
        finishedAt: now,
        status: cmd.status ?? 'completed',
      });
    }
    meta.commands = commands.slice(0, 200);
    await this.prisma.device.update({
      where: { id: deviceId },
      data: { meta: meta as Prisma.InputJsonValue },
    });
  }

  private async appendCommand(
    tenantId: string,
    deviceId: string,
    cmd: {
      type: string;
      employeeName?: string | null;
      status?: string;
    },
  ) {
    await this.appendCommands(tenantId, deviceId, [cmd]);
  }

  private isGwConnectivityError(msg: string): boolean {
    const m = (msg || '').toLowerCase();
    return (
      m.includes('device gateway not reachable') ||
      m.includes('econnrefused') ||
      m.includes('enotfound') ||
      m.includes('fetch failed') ||
      m.includes('network') ||
      m.includes('timed out') ||
      m.includes('timeout') ||
      m.includes('aborted') ||
      m.includes('abort') ||
      m.includes('econnreset') ||
      m.includes('socket') ||
      m.includes('disconnected') ||
      m.includes('502') ||
      m.includes('503') ||
      m.includes('504') ||
      m.includes('530') ||
      m.includes('bad gateway') ||
      m.includes('trycloudflare') ||
      m.includes('tunnel') ||
      m.includes('devicebusy') ||
      m.includes('paused —')
    );
  }

  async syncDevice(
    tenantId: string,
    id: string,
    opts: { skipHeartbeat?: boolean } = {},
  ) {
    const device = await this.getDevice(tenantId, id);
    const reachUrl = this.deviceReachBaseUrl(device.meta);
    const plain =
      (await this.passwordForGw(tenantId, device.id)) || '';
    const username = (device.username || 'admin').trim() || 'admin';

    // Preferred: server → Cloudflare tunnel → terminal (no phone/agent wait).
    if (reachUrl && plain) {
      if (!opts.skipHeartbeat) {
        const ok = await this.reach.probe(reachUrl, username, plain);
        await this.prisma.device.update({
          where: { id: device.id },
          data: {
            status: ok ? 'online' : 'offline',
            lastSeenAt: new Date(),
          },
        });
        if (!ok) {
          throw new BadGatewayException(
            `Reach tunnel offline (${reachUrl}) — ofis PC Link Ulash / face worker tunnelni qayta oching`,
          );
        }
      }

      const faceSyncs = await this.prisma.deviceFaceSync.findMany({
        where: {
          tenantId,
          deviceId: id,
          OR: [
            { syncStatus: FaceSyncStatus.pending },
            { syncStatus: FaceSyncStatus.failed },
            { syncStatus: FaceSyncStatus.syncing },
          ],
        },
        include: {
          faceProfile: {
            include: {
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  tabNumber: true,
                  externalId: true,
                },
              },
            },
          },
        },
        take: 500,
        orderBy: { updatedAt: 'asc' },
      });

      let synced = 0;
      let failed = 0;
      const commandBatch: Array<{
        type: string;
        employeeName?: string | null;
        status?: string;
      }> = [];
      // Serial through Cloudflare→terminal — concurrency>1 causes enroll drops on DS-K1T.
      const concurrency = 1;
      for (let i = 0; i < faceSyncs.length; i += concurrency) {
        const batch = faceSyncs.slice(i, i + concurrency);
        const results = await Promise.all(
          batch.map(async (fs) => {
            const emp = fs.faceProfile.employee;
            const name = [emp.lastName, emp.firstName].filter(Boolean).join(' ');
            const empNo = this.deviceEmployeeNo(emp);
            try {
              const faceB64 = await this.resolveFaceBase64(fs.faceProfile);
              if (!faceB64) {
                const placeholder = this.isPlaceholderFacePhoto(fs.faceProfile);
                await this.prisma.deviceFaceSync.update({
                  where: { id: fs.id },
                  data: {
                    syncStatus: FaceSyncStatus.failed,
                    lastError: placeholder
                      ? 'Нужно реальное фото лица (сейчас avatar/placeholder — терминал не примет)'
                      : 'No face photo',
                  },
                });
                return { ok: false, name, connectivity: false as const };
              }
              const res = await this.reach.syncFace(
                reachUrl,
                username,
                plain,
                empNo,
                name,
                faceB64,
              );
              const connectivity = Boolean(res.retryable);
              await this.prisma.deviceFaceSync.update({
                where: { id: fs.id },
                data: {
                  // Keep retryable for tunnel blips — do not burn as permanent failed.
                  syncStatus: res.ok
                    ? FaceSyncStatus.synced
                    : connectivity
                      ? FaceSyncStatus.pending
                      : FaceSyncStatus.failed,
                  lastSyncedAt: res.ok ? new Date() : undefined,
                  lastError: res.ok
                    ? null
                    : (res.error || 'Reach ISAPI enroll failed').slice(0, 400),
                },
              });
              return {
                ok: Boolean(res.ok),
                name,
                connectivity,
                error: res.error,
              };
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              const connectivity = this.isGwConnectivityError(msg);
              await this.prisma.deviceFaceSync.update({
                where: { id: fs.id },
                data: {
                  syncStatus: connectivity
                    ? FaceSyncStatus.pending
                    : FaceSyncStatus.failed,
                  lastError: msg.slice(0, 400),
                },
              });
              return { ok: false, name, connectivity, error: msg };
            }
          }),
        );
        const linkDown = results.find((r) => r.connectivity);
        for (const r of results) {
          if (r.ok) synced += 1;
          else if (!r.connectivity) failed += 1;
          commandBatch.push({
            type: 'Face Sync',
            employeeName: r.name,
            status: r.ok ? 'completed' : 'failed',
          });
        }
        if (linkDown) {
          const remainingIds = faceSyncs.slice(i + concurrency).map((fs) => fs.id);
          if (remainingIds.length) {
            await this.prisma.deviceFaceSync.updateMany({
              where: { id: { in: remainingIds } },
              data: {
                syncStatus: FaceSyncStatus.pending,
                lastError: 'Paused — tunnel/device unreachable',
              },
            });
          }
          throw new BadGatewayException(
            linkDown.error ||
              'Reach tunnel/terminal unreachable — ofis PC tunnelni tekshiring',
          );
        }
        const counts = await this.faceSyncCounts(tenantId, id);
        await this.writePersonsSyncProgress(tenantId, id, {
          running: true,
          phase: 'uploading',
          message: `Загрузка лиц (server→terminal)… ${counts.done} из ${counts.total}`,
          currentNames: results.map((r) => r.name).filter(Boolean),
          total: counts.total,
          synced: counts.synced,
          pending: counts.pending,
          syncing: counts.syncing,
          failed: counts.failed,
          percent: counts.percent,
        });
      }
      if (commandBatch.length) {
        await this.appendCommands(tenantId, id, commandBatch);
      }
      const d = await this.getDevice(tenantId, id);
      return {
        ok: true,
        synced,
        failed,
        pending: faceSyncs.length,
        via: 'reach',
        device: d,
      };
    }

    await this.ensureGwRegistered(device);
    if (!opts.skipHeartbeat) {
      await this.heartbeat(tenantId, id);
    }
    const refreshed = await this.getDevice(tenantId, id);
    const gatewayRef = refreshed.gatewayRef;
    if (!gatewayRef) {
      throw new BadGatewayException(
        'Device reach/GW yo‘q — ofis PC da Link Ulash (tunnel terminalga) qiling',
      );
    }
    // Do not burn the whole queue as "failed" when the terminal is offline.
    if ((refreshed.status || '').toLowerCase() !== 'online') {
      const host = refreshed.host || 'unknown';
      throw new BadGatewayException(
        `Устройство offline (${host}) — терминални yoqing / IP ni tekshiring, keyin office-link Ulash + Web «Синхронизировать»`,
      );
    }

    const faceSyncs = await this.prisma.deviceFaceSync.findMany({
      where: {
        tenantId,
        deviceId: id,
        OR: [
          { syncStatus: FaceSyncStatus.pending },
          { syncStatus: FaceSyncStatus.failed },
          { syncStatus: FaceSyncStatus.syncing },
        ],
      },
      include: {
        faceProfile: {
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                tabNumber: true,
                externalId: true,
              },
            },
          },
        },
      },
      take: 500,
      orderBy: { updatedAt: 'asc' },
    });

    let synced = 0;
    let failed = 0;
    const commandBatch: Array<{
      type: string;
      employeeName?: string | null;
      status?: string;
    }> = [];
    const concurrency = 3;
    for (let i = 0; i < faceSyncs.length; i += concurrency) {
      const batch = faceSyncs.slice(i, i + concurrency);
      const results = await Promise.all(
        batch.map(async (fs) => {
          const emp = fs.faceProfile.employee;
          const name = [emp.lastName, emp.firstName].filter(Boolean).join(' ');
          const empNo = this.deviceEmployeeNo(emp);
          try {
            const faceB64 = await this.resolveFaceBase64(fs.faceProfile);
            if (!faceB64) {
              await this.prisma.deviceFaceSync.update({
                where: { id: fs.id },
                data: {
                  syncStatus: FaceSyncStatus.failed,
                  lastError: 'No face photo on employee',
                },
              });
              return { ok: false as const, name, connectivity: false as const };
            }
            const res = await this.gw.syncFace(gatewayRef, {
              employee_external_id: empNo,
              employee_name: name,
              face_image_base64: faceB64,
            });
            const ok = Boolean(res.synced && res.face_enrolled);
            await this.prisma.deviceFaceSync.update({
              where: { id: fs.id },
              data: {
                syncStatus: ok ? FaceSyncStatus.synced : FaceSyncStatus.failed,
                lastSyncedAt: ok ? new Date() : undefined,
                lastError: ok ? null : 'Device rejected face enroll',
              },
            });
            await this.prisma.faceProfile.update({
              where: { id: fs.faceProfileId },
              data: {
                syncStatus: ok ? FaceSyncStatus.synced : FaceSyncStatus.failed,
                lastSyncedAt: ok ? new Date() : undefined,
                lastError: ok ? null : 'Device rejected face enroll',
              },
            });
            return { ok, name, connectivity: false as const };
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            const connectivity = this.isGwConnectivityError(msg);
            await this.prisma.deviceFaceSync.update({
              where: { id: fs.id },
              data: {
                // Keep queue retryable when GW/tunnel/device path is down.
                syncStatus: connectivity
                  ? FaceSyncStatus.pending
                  : FaceSyncStatus.failed,
                lastError: msg,
              },
            });
            return { ok: false as const, name, connectivity, error: msg };
          }
        }),
      );
      const linkDown = results.find((r) => r.connectivity);
      for (const r of results) {
        if (r.ok) synced += 1;
        else if (!r.connectivity) failed += 1;
        commandBatch.push({
          type: 'Person Edit',
          employeeName: r.name,
          status: r.ok ? 'completed' : 'failed',
        });
      }
      if (linkDown) {
        const remainingIds = faceSyncs.slice(i + concurrency).map((fs) => fs.id);
        if (remainingIds.length) {
          await this.prisma.deviceFaceSync.updateMany({
            where: { id: { in: remainingIds } },
            data: {
              syncStatus: FaceSyncStatus.pending,
              lastError: 'Paused — gateway/device unreachable',
            },
          });
        }
        throw new BadGatewayException(
          linkDown.error ||
            'Device gateway/terminal unreachable — office-link (GW+tunnel) va qurilmani tekshiring',
        );
      }
      const counts = await this.faceSyncCounts(tenantId, id);
      await this.writePersonsSyncProgress(tenantId, id, {
        running: true,
        phase: 'uploading',
        message: `Загрузка лиц на терминал… ${counts.done} из ${counts.total}`,
        currentNames: results.map((r) => r.name).filter(Boolean),
        total: counts.total,
        synced: counts.synced,
        pending: counts.pending,
        syncing: counts.syncing,
        failed: counts.failed,
        percent: counts.percent,
      });
    }

    if (commandBatch.length) {
      await this.appendCommands(tenantId, id, commandBatch);
    } else if (!faceSyncs.length) {
      await this.appendCommand(tenantId, id, {
        type: 'Device Sync',
        status: 'completed',
      });
    }

    // After Android Ulash (or any drift), vault password may not match terminal.
    // Surface the Web «Сохранить пароль» banner when GW rejects credentials.
    try {
      const plain = await this.passwordForGw(tenantId, id);
      if (plain) {
        await this.gw.verifyPassword(gatewayRef, plain);
      }
    } catch {
      const fresh = await this.getDevice(tenantId, id);
      const meta = this.asMeta(fresh.meta);
      const prevAuth =
        meta.auth && typeof meta.auth === 'object' && !Array.isArray(meta.auth)
          ? { ...(meta.auth as Record<string, unknown>) }
          : {};
      meta.auth = {
        ...prevAuth,
        passwordOutOfSync: true,
        authFailStreak: Math.max(Number(prevAuth.authFailStreak || 0), 3),
        lastError: 'Пароль на терминале не совпадает с сервером',
        failedAt: new Date().toISOString(),
      };
      await this.prisma.device.update({
        where: { id },
        data: {
          meta: meta as Prisma.InputJsonValue,
          status: 'offline',
        },
      });
    }

    return this.getDevice(tenantId, id).then((d) => ({
      ok: true,
      synced,
      failed,
      pending: faceSyncs.length,
      device: d,
    }));
  }

  private deviceEmployeeNo(emp: {
    tabNumber?: string | null;
    externalId?: string | null;
    id: string;
  }): string {
    const raw = emp.tabNumber || emp.externalId || emp.id;
    const digits = String(raw).replace(/\D/g, '');
    if (!digits) return String(raw).slice(0, 32);
    // Strip leading zeros the same way Hikvision / device-gw do.
    return String(BigInt(digits));
  }

  private isPlaceholderFacePhoto(profile: {
    photoKey?: string | null;
    photoUrl?: string | null;
  }): boolean {
    if (profile.photoKey) return false;
    const url = String(profile.photoUrl || '').trim().toLowerCase();
    if (!url) return false;
    return (
      url.includes('ui-avatars.com') ||
      url.includes('avatar.iran.liara') ||
      url.includes('dicebear.com') ||
      url.includes('robohash.org') ||
      url.includes('pravatar.cc')
    );
  }

  private async resolveFaceBase64(profile: {
    photoKey?: string | null;
    photoUrl?: string | null;
  }): Promise<string | null> {
    if (this.isPlaceholderFacePhoto(profile)) {
      return null;
    }
    if (profile.photoUrl?.startsWith('data:')) {
      const idx = profile.photoUrl.indexOf('base64,');
      return idx >= 0 ? profile.photoUrl.slice(idx + 7) : null;
    }
    if (profile.photoKey) {
      const buf = await this.storage.getObjectBuffer(profile.photoKey);
      if (buf?.length) return buf.toString('base64');
    }
    if (profile.photoUrl?.startsWith('http')) {
      try {
        const res = await fetch(profile.photoUrl);
        if (!res.ok) return null;
        const ab = await res.arrayBuffer();
        return Buffer.from(ab).toString('base64');
      } catch {
        return null;
      }
    }
    return null;
  }

  private remoteActionMessage(
    device: { adapterType?: string | null; host?: string | null },
    action: string,
    ok: boolean,
    label: string,
    extra = '',
  ) {
    if (action === 'sync_clock') {
      const adapter = (device.adapterType || '').toLowerCase();
      if (adapter === 'mock' || !adapter) {
        return (
          'Mock-устройство: аппаратные часы не меняются. ' +
          'Добавьте Hikvision с IP, логином и паролем ISAPI, затем нажмите «Синхронизировать часы».'
        );
      }
      if (!device.host?.trim()) {
        return 'Не задан IP (host) устройства — синхронизация часов невозможна';
      }
      if (!ok) {
        return (
          'Синхронизация часов не удалась. Проверьте: устройство в сети, IP, логин/пароль ISAPI, ' +
          'Device GW (порт 8800).'
        );
      }
    }
    return `${label}${ok ? ' выполнено' : ' не удалось'}${extra}`;
  }

  /** Resolve device password from vault only (F12). */
  private async passwordForGw(tenantId: string, deviceId: string): Promise<string | null> {
    try {
      const fromVault = await this.vault.getPassword(tenantId, deviceId);
      if (fromVault?.trim()) return fromVault.trim();
    } catch (e) {
      this.logger.warn(
        `Vault getPassword failed for ${deviceId}: ${
          e instanceof Error ? e.message : e
        }`,
      );
    }
    return null;
  }

  /** Ensure device exists in device-gw memory (GW restart clears in-memory registry). */
  private async ensureGwRegistered(device: {
    id: string;
    tenantId: string;
    name: string;
    serialNumber: string;
    adapterType?: string | null;
    host?: string | null;
    port?: number | null;
    username?: string | null;
    passwordEnc?: string | null;
    model?: string | null;
    meta?: unknown;
    gatewayRef?: string | null;
  }) {
    const plain = await this.passwordForGw(device.tenantId, device.id);
    const reg = await this.gw.registerFromDevice({
      ...device,
      passwordEnc: plain,
    });
    if (reg?.id) {
      if (reg.id !== device.gatewayRef) {
        await this.prisma.device.update({
          where: { id: device.id },
          data: {
            gatewayRef: reg.id,
            status: reg.status || 'online',
            lastSeenAt: new Date(),
          },
        });
      }
      return reg.id;
    }

    const health = await this.gw.health();
    if (!health.ok) {
      const base = await this.gw.currentBaseUrl();
      throw new BadGatewayException(
        `Device gateway not reachable (${base}) — PC office-link (GW+tunnel) ishga tushiring va announce qiling`,
      );
    }
    if (device.gatewayRef) return device.gatewayRef;
    throw new BadGatewayException(
      'Device gateway not registered — PC office-link Ulash/reconnect yoki Web «Сохранить пароль» + Синхронизировать',
    );
  }

  async remoteDeviceCommand(
    tenantId: string,
    id: string,
    action: 'heartbeat' | 'sync' | 'sync_clock' | 'pull_events' | 'open_door' | 'reboot',
  ) {
    if (action === 'sync') {
      const queued = await this.syncDevicePersons(tenantId, id, { force: true });
      return {
        ...queued,
        ok: true,
        action,
        message:
          'Очередь на сервере готова — ofis agent (PC/telefon) avtomatik yuklaydi.',
      };
    }
    if (action === 'heartbeat') {
      const device = await this.heartbeat(tenantId, id);
      await this.appendCommand(tenantId, id, { type: 'Heartbeat', status: 'completed' });
      return {
        ok: device.status === 'online',
        action,
        status: device.status,
        message: device.status === 'online' ? 'Устройство на связи' : 'Устройство не в сети',
      };
    }

    const device = await this.getDevice(tenantId, id);

    // Prefer direct ISAPI (Cloudflare tunnel or LAN) for clock — no device-gw needed.
    if (action === 'sync_clock') {
      const reachUrl = this.deviceReachBaseUrl(device.meta);
      const plain =
        (await this.passwordForGw(tenantId, device.id)) || '';
      const username = (device.username || 'admin').trim() || 'admin';
      if (reachUrl && plain) {
        const res = await this.reach.syncClock(reachUrl, username, plain);
        const ok = res.ok === true;
        await this.appendCommand(tenantId, id, {
          type: 'Синхронизация часов',
          status: ok ? 'completed' : 'failed',
        });
        if (ok) {
          await this.prisma.device.update({
            where: { id: device.id },
            data: { lastSeenAt: new Date(), status: 'online' },
          });
        }
        return {
          ok,
          action,
          message: ok
            ? 'Синхронизация часов выполнено (reach)'
            : res.error ||
              this.remoteActionMessage(device, action, false, 'Синхронизация часов'),
          via: 'reach',
        };
      }
    }

    const ref = await this.ensureGwRegistered(device);

    const labels: Record<string, string> = {
      sync_clock: 'Синхронизация часов',
      pull_events: 'Забор событий',
      open_door: 'Открытие двери',
      reboot: 'Перезагрузка',
    };
    try {
      const result = await this.gw.remoteCommand(
        ref,
        action as 'sync_clock' | 'pull_events' | 'open_door' | 'reboot',
      );
      const ok = result.ok !== false;
      await this.appendCommand(tenantId, id, {
        type: labels[action] || action,
        status: ok ? 'completed' : 'failed',
      });
      if (action === 'sync_clock' || action === 'reboot') {
        await this.prisma.device.update({
          where: { id: device.id },
          data: { lastSeenAt: new Date(), status: ok ? 'online' : device.status },
        });
      }
      const extra =
        action === 'pull_events' && result.count != null
          ? ` (${result.count})`
          : '';
      const message = this.remoteActionMessage(
        device,
        action,
        ok,
        labels[action] || action,
        extra,
      );
      const adapter = (device.adapterType || '').toLowerCase();
      const clockNotHardware =
        action === 'sync_clock' && (adapter === 'mock' || !adapter || !device.host?.trim());
      return {
        ok: clockNotHardware ? false : ok,
        action,
        count: result.count,
        message,
      };
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 404) {
        try {
          const retryRef = await this.ensureGwRegistered(device);
          const result = await this.gw.remoteCommand(
            retryRef,
            action as 'sync_clock' | 'pull_events' | 'open_door' | 'reboot',
          );
          const ok = result.ok !== false;
          await this.appendCommand(tenantId, id, {
            type: labels[action] || action,
            status: ok ? 'completed' : 'failed',
          });
          return {
            ok,
            action,
            count: result.count,
            message: this.remoteActionMessage(device, action, ok, labels[action] || action),
          };
        } catch (retryErr) {
          await this.appendCommand(tenantId, id, {
            type: labels[action] || action,
            status: 'failed',
          });
          throw this.gwHttpException(retryErr, 'Команда не выполнена');
        }
      }
      await this.appendCommand(tenantId, id, {
        type: labels[action] || action,
        status: 'failed',
      });
      throw this.gwHttpException(e, 'Команда не выполнена');
    }
  }

  async applyMarkSettings(
    tenantId: string,
    deviceId: string,
    dto: ApplyMarkSettingsDto,
  ) {
    const device = await this.getDevice(tenantId, deviceId);
    const from = new Date(dto.from);
    from.setHours(0, 0, 0, 0);
    const to = new Date(dto.to);
    to.setHours(23, 59, 59, 999);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('Invalid date range');
    }
    if (from > to) {
      throw new BadRequestException('from must be <= to');
    }

    const meta = this.asMeta(device.meta);
    const ignoreMarks = meta.ignoreMarks === true;
    const invalidMarks = meta.invalidMarks === true;
    const trackingType =
      typeof meta.trackingType === 'string' ? meta.trackingType : 'mark';

    const marks = await this.prisma.attendanceMark.findMany({
      where: {
        tenantId,
        deviceId,
        occurredAt: { gte: from, lte: to },
      },
      orderBy: { occurredAt: 'asc' },
    });

    let updated = 0;
    const recalcKeys = new Set<string>();

    for (const mark of marks) {
      const prev =
        mark.rawPayload &&
        typeof mark.rawPayload === 'object' &&
        !Array.isArray(mark.rawPayload)
          ? { ...(mark.rawPayload as Record<string, unknown>) }
          : {};

      let direction = mark.direction;
      if (trackingType === 'in') {
        direction = PunchDirection.IN;
        prev.markType = 'in';
      } else if (trackingType === 'out') {
        direction = PunchDirection.OUT;
        prev.markType = 'out';
      } else {
        prev.markType = prev.markType || 'mark';
        if (direction === PunchDirection.IN || direction === PunchDirection.OUT) {
          // keep existing punch direction for mark mode
        } else {
          direction = PunchDirection.AUTO;
        }
      }

      if (ignoreMarks || invalidMarks) {
        prev.isValid = false;
      } else if (prev.isValid === false && !invalidMarks && !ignoreMarks) {
        prev.isValid = true;
      }

      prev.appliedFromDeviceSettings = true;
      prev.appliedAt = new Date().toISOString();
      prev.deviceTrackingType = trackingType;

      await this.prisma.attendanceMark.update({
        where: { id: mark.id },
        data: {
          direction,
          rawPayload: prev as Prisma.InputJsonValue,
        },
      });
      updated += 1;

      if (mark.employeeId) {
        const dayKey = `${mark.employeeId}|${mark.occurredAt.toISOString().slice(0, 10)}`;
        recalcKeys.add(dayKey);
      }
    }

    let days = 0;
    for (const key of recalcKeys) {
      const [employeeId, day] = key.split('|');
      await this.recalcDay(tenantId, employeeId, new Date(day));
      days += 1;
    }

    await this.appendCommand(tenantId, deviceId, {
      type: 'Apply Mark Settings',
      status: 'completed',
    });

    return {
      ok: true,
      deviceId,
      from: dto.from.slice(0, 10),
      to: dto.to.slice(0, 10),
      marksUpdated: updated,
      daysRecalculated: days,
    };
  }

  async listDevicePersons(
    tenantId: string,
    deviceId: string,
    opts: { page?: string | number; limit?: string | number; q?: string } = {},
  ) {
    await this.getDevice(tenantId, deviceId);
    const { page, limit, skip } = parsePagination(opts.page, opts.limit, {
      defaultLimit: 20,
      maxLimit: 100,
    });
    const q = (opts.q || '').trim();

    const where: Prisma.DeviceFaceSyncWhereInput = { tenantId, deviceId };
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      where.AND = tokens.map((token) => ({
        OR: [
          {
            faceProfile: {
              employee: {
                lastName: { contains: token, mode: 'insensitive' },
              },
            },
          },
          {
            faceProfile: {
              employee: {
                firstName: { contains: token, mode: 'insensitive' },
              },
            },
          },
          {
            faceProfile: {
              employee: {
                middleName: { contains: token, mode: 'insensitive' },
              },
            },
          },
          {
            faceProfile: {
              employee: {
                tabNumber: { contains: token, mode: 'insensitive' },
              },
            },
          },
        ],
      }));
    }

    const [total, rows] = await Promise.all([
      this.prisma.deviceFaceSync.count({ where }),
      this.prisma.deviceFaceSync.findMany({
        where,
        include: {
          faceProfile: {
            select: {
              photoUrl: true,
              photoKey: true,
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  middleName: true,
                  tabNumber: true,
                },
              },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    const items = rows.map((r) => {
      const e = r.faceProfile.employee;
      return {
        id: e.id,
        pin: e.tabNumber,
        fullName: [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '),
        hasPhoto: Boolean(
          (r.faceProfile.photoKey && String(r.faceProfile.photoKey).trim()) ||
            (r.faceProfile.photoUrl &&
              !this.isPlaceholderFacePhoto(r.faceProfile) &&
              String(r.faceProfile.photoUrl).trim()),
        ),
        role: 'Обычный пользователь',
        synchronized: r.syncStatus === 'synced',
        syncStatus: r.syncStatus,
        lastError: r.lastError,
        lastSyncedAt: r.lastSyncedAt,
      };
    });

    return pageResult(items, total, page, limit);
  }

  private async faceSyncCounts(tenantId: string, deviceId: string) {
    const grouped = await this.prisma.deviceFaceSync.groupBy({
      by: ['syncStatus'],
      where: { tenantId, deviceId },
      _count: { _all: true },
    });
    const counts = {
      pending: 0,
      syncing: 0,
      synced: 0,
      failed: 0,
    };
    for (const row of grouped) {
      const key = row.syncStatus as keyof typeof counts;
      if (key in counts) counts[key] = row._count._all;
    }
    const total = counts.pending + counts.syncing + counts.synced + counts.failed;
    const done = counts.synced + counts.failed;
    const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    return { ...counts, total, done, percent };
  }

  private async writePersonsSyncProgress(
    tenantId: string,
    deviceId: string,
    patch: Record<string, unknown>,
  ) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, tenantId },
      select: { id: true, meta: true },
    });
    if (!device) return;
    const meta = this.asMeta(device.meta);
    const prev =
      meta.personsSync && typeof meta.personsSync === 'object' && !Array.isArray(meta.personsSync)
        ? (meta.personsSync as Record<string, unknown>)
        : {};
    const nextPatch = { ...patch };
    if (typeof nextPatch.message === 'string') {
      nextPatch.message = sanitizeGwErrorText(String(nextPatch.message));
    }
    meta.personsSync = {
      ...prev,
      ...nextPatch,
      updatedAt: new Date().toISOString(),
    };
    await this.prisma.device.update({
      where: { id: deviceId },
      data: { meta: meta as Prisma.InputJsonValue },
    });
  }

  async getDevicePersonsSyncProgress(tenantId: string, deviceId: string) {
    await this.getDevice(tenantId, deviceId);
    const counts = await this.faceSyncCounts(tenantId, deviceId);
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, tenantId },
      select: { meta: true },
    });
    const meta = this.asMeta(device?.meta);
    const stored =
      meta.personsSync && typeof meta.personsSync === 'object' && !Array.isArray(meta.personsSync)
        ? (meta.personsSync as Record<string, unknown>)
        : {};
    const inFlight = this.personsSyncInFlight.has(deviceId);
    const remaining = counts.pending + counts.syncing;
    const running =
      inFlight ||
      stored.running === true ||
      (remaining > 0 && stored.phase === 'uploading');
    const phase =
      typeof stored.phase === 'string'
        ? stored.phase
        : running
          ? 'uploading'
          : remaining > 0
            ? 'queued'
            : counts.total > 0 && counts.synced === counts.total
              ? 'completed'
              : 'idle';
    const currentNames = Array.isArray(stored.currentNames)
      ? stored.currentNames.filter((n): n is string => typeof n === 'string').slice(0, 5)
      : [];
    const messageRaw =
      typeof stored.message === 'string' && stored.message
        ? stored.message
        : running
          ? 'Загрузка сотрудников на терминал…'
          : remaining > 0
            ? 'Есть очередь на синхронизацию'
            : counts.failed > 0 && counts.synced > 0
              ? 'Синхронизация завершена с ошибками'
              : counts.total > 0 && remaining === 0
                ? 'Синхронизация завершена'
                : 'Синхронизация не запущена';
    const message = sanitizeGwErrorText(messageRaw);

    // Live error list so UI can retry only these (not full reload).
    const failureRows =
      counts.failed > 0
        ? await this.prisma.deviceFaceSync.findMany({
            where: {
              tenantId,
              deviceId,
              syncStatus: FaceSyncStatus.failed,
            },
            take: 50,
            orderBy: { updatedAt: 'desc' },
            include: {
              faceProfile: {
                select: {
                  employee: {
                    select: {
                      id: true,
                      firstName: true,
                      lastName: true,
                      tabNumber: true,
                    },
                  },
                },
              },
            },
          })
        : [];
    const failures = failureRows.map((row) => {
      const emp = row.faceProfile?.employee;
      const name = emp
        ? [emp.lastName, emp.firstName].filter(Boolean).join(' ')
        : '';
      return {
        employeeId: row.employeeId,
        name: name || emp?.tabNumber || row.employeeId,
        error: sanitizeGwErrorText(String(row.lastError || 'Ошибка')),
      };
    });

    return {
      running,
      inFlight,
      phase,
      message,
      currentNames,
      failures,
      total: counts.total,
      synced: counts.synced,
      pending: counts.pending,
      syncing: counts.syncing,
      failed: counts.failed,
      done: counts.done,
      percent: counts.percent,
      startedAt: typeof stored.startedAt === 'string' ? stored.startedAt : null,
      updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : null,
      finishedAt: typeof stored.finishedAt === 'string' ? stored.finishedAt : null,
    };
  }

  private deviceIgnoreSets(meta: unknown): {
    personIds: Set<string>;
    divisionIds: Set<string>;
  } {
    const m = this.asMeta(meta);
    const personRaw = m.ignoredPersonIds;
    const divisionRaw = m.ignoredDivisionIds;
    const personIds = new Set(
      Array.isArray(personRaw)
        ? personRaw.filter((x): x is string => typeof x === 'string' && !!x)
        : [],
    );
    const divisionIds = new Set(
      Array.isArray(divisionRaw)
        ? divisionRaw.filter((x): x is string => typeof x === 'string' && !!x)
        : [],
    );
    return { personIds, divisionIds };
  }

  /** Active employees with faces for a device location (grants + division + global locations). */
  private async employeesForDeviceLocation(
    tenantId: string,
    device: { id: string; locationId: string | null; meta: unknown },
  ) {
    if (!device.locationId) {
      throw new BadRequestException('Сначала назначьте локацию устройству');
    }
    const locationId = device.locationId;
    const { personIds: ignoredPersons, divisionIds: ignoredDivisions } =
      this.deviceIgnoreSets(device.meta);

    const globalIds = await this.globalLocationIds(tenantId);
    const locationScope = [...new Set([locationId, ...globalIds])];

    const grantRows = await this.prisma.employeeAccessGrant.findMany({
      where: {
        tenantId,
        accessType: 'location',
        resource: { in: locationScope },
        isActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { employeeId: true },
    });
    const grantIds = [...new Set(grantRows.map((g) => g.employeeId))];

    const orFilters: Prisma.EmployeeWhereInput[] = [
      { division: { locationId: { in: locationScope } } },
    ];
    if (grantIds.length) {
      orFilters.unshift({ id: { in: grantIds } });
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        tenantId,
        status: 'active',
        faceProfile: {
          OR: [{ photoUrl: { not: null } }, { photoKey: { not: null } }],
        },
        OR: orFilters,
      },
      orderBy: { lastName: 'asc' },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        tabNumber: true,
        externalId: true,
        divisionId: true,
        faceProfile: true,
      },
    });

    return employees.filter((emp) => {
      if (ignoredPersons.has(emp.id)) return false;
      if (emp.divisionId && ignoredDivisions.has(emp.divisionId)) return false;
      return true;
    });
  }

  async employeeBelongsToLocation(
    tenantId: string,
    employeeId: string,
    locationId: string,
  ): Promise<boolean> {
    if (await this.employeeIsGlobalAccess(tenantId, employeeId)) return true;

    const grant = await this.prisma.employeeAccessGrant.findFirst({
      where: {
        tenantId,
        employeeId,
        accessType: 'location',
        resource: locationId,
        isActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (grant) return true;
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenantId },
      select: { division: { select: { locationId: true } } },
    });
    return emp?.division?.locationId === locationId;
  }

  /** Employee of a global location (division or grant) may pass any device. */
  private async employeeIsGlobalAccess(
    tenantId: string,
    employeeId: string,
  ): Promise<boolean> {
    const globalIds = await this.globalLocationIds(tenantId);
    if (!globalIds.length) return false;
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenantId },
      select: { division: { select: { locationId: true } } },
    });
    if (emp?.division?.locationId && globalIds.includes(emp.division.locationId)) {
      return true;
    }
    const grant = await this.prisma.employeeAccessGrant.findFirst({
      where: {
        tenantId,
        employeeId,
        accessType: 'location',
        resource: { in: globalIds },
        isActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    return Boolean(grant);
  }

  /** Enroll one employee face onto a device (visitor / on-demand). */
  async ensureEmployeeOnDevice(
    tenantId: string,
    deviceId: string,
    employeeId: string,
  ): Promise<void> {
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenantId },
      include: { faceProfile: true },
    });
    if (!emp?.faceProfile) return;
    const profile = emp.faceProfile;
    if (!profile.photoUrl && !profile.photoKey) return;

    const existing = await this.prisma.deviceFaceSync.findUnique({
      where: {
        deviceId_faceProfileId: { deviceId, faceProfileId: profile.id },
      },
    });
    if (!existing) {
      await this.prisma.deviceFaceSync.create({
        data: {
          tenantId,
          deviceId,
          faceProfileId: profile.id,
          employeeId: emp.id,
          syncStatus: FaceSyncStatus.pending,
        },
      });
      await this.appendCommand(tenantId, deviceId, {
        type: 'Person Add',
        employeeName: [emp.lastName, emp.firstName].filter(Boolean).join(' '),
      });
    } else if (existing.syncStatus === FaceSyncStatus.synced) {
      return;
    } else {
      await this.prisma.deviceFaceSync.update({
        where: { id: existing.id },
        data: { syncStatus: FaceSyncStatus.pending, lastError: null },
      });
    }

    const device = await this.getDevice(tenantId, deviceId);
    await this.ensureGwRegistered(device);
    const refreshed = await this.getDevice(tenantId, deviceId);
    const gatewayRef = refreshed.gatewayRef;
    if (!gatewayRef) return;

    const faceB64 = await this.resolveFaceBase64(profile);
    if (!faceB64) return;
    const name = [emp.lastName, emp.firstName].filter(Boolean).join(' ');
    try {
      const res = await this.gw.syncFace(gatewayRef, {
        employee_external_id: this.deviceEmployeeNo(emp),
        employee_name: name,
        face_image_base64: faceB64,
      });
      const ok = Boolean(res.synced && res.face_enrolled);
      await this.prisma.deviceFaceSync.updateMany({
        where: { deviceId, faceProfileId: profile.id },
        data: {
          syncStatus: ok ? FaceSyncStatus.synced : FaceSyncStatus.failed,
          lastSyncedAt: ok ? new Date() : undefined,
          lastError: ok ? null : 'Device rejected face enroll',
        },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.prisma.deviceFaceSync.updateMany({
        where: { deviceId, faceProfileId: profile.id },
        data: { syncStatus: FaceSyncStatus.failed, lastError: msg },
      });
      this.logger.warn(
        `ensureEmployeeOnDevice failed device=${deviceId} emp=${employeeId}: ${msg}`,
      );
    }
  }

  private async ensureVisitLocationGrant(
    tenantId: string,
    employeeId: string,
    locationId: string,
  ) {
    const existing = await this.prisma.employeeAccessGrant.findFirst({
      where: {
        tenantId,
        employeeId,
        accessType: 'location',
        resource: locationId,
        isActive: true,
      },
    });
    if (existing) return;
    await this.prisma.employeeAccessGrant.create({
      data: {
        tenantId,
        employeeId,
        accessType: 'location',
        resource: locationId,
        note: 'visit',
        isActive: true,
      },
    });
  }

  private scheduleLocationPersonsSync(tenantId: string, deviceId: string) {
    void this.syncDevicePersons(tenantId, deviceId).catch((e) => {
      this.logger.warn(
        `Background location persons sync failed device=${deviceId}: ${
          e instanceof Error ? e.message : e
        }`,
      );
    });
  }

  private isHikPushMode(meta: unknown): boolean {
    const m = this.asMeta(meta);
    const hik =
      m.hikPush && typeof m.hikPush === 'object' && !Array.isArray(m.hikPush)
        ? (m.hikPush as Record<string, unknown>)
        : {};
    return (
      hik.mode === 'device_http_host' ||
      Boolean(String(hik.pushToken || '').trim())
    );
  }

  private async purgeStaleDeviceFaces(
    tenantId: string,
    deviceId: string,
    desiredEmployeeIds: Set<string>,
  ): Promise<{ removed: number; failed: number }> {
    const extras =
      desiredEmployeeIds.size === 0
        ? await this.prisma.deviceFaceSync.findMany({
            where: { tenantId, deviceId },
            include: {
              faceProfile: {
                select: {
                  employee: {
                    select: {
                      id: true,
                      firstName: true,
                      lastName: true,
                      tabNumber: true,
                      externalId: true,
                    },
                  },
                },
              },
            },
          })
        : await this.prisma.deviceFaceSync.findMany({
            where: {
              tenantId,
              deviceId,
              employeeId: { notIn: [...desiredEmployeeIds] },
            },
            include: {
              faceProfile: {
                select: {
                  employee: {
                    select: {
                      id: true,
                      firstName: true,
                      lastName: true,
                      tabNumber: true,
                      externalId: true,
                    },
                  },
                },
              },
            },
          });

    if (!extras.length) return { removed: 0, failed: 0 };

    const device = await this.getDevice(tenantId, deviceId);
    const reachUrl = this.deviceReachBaseUrl(device.meta);
    const plain =
      (await this.passwordForGw(tenantId, device.id)) || '';
    const username = (device.username || 'admin').trim() || 'admin';

    let gatewayRef: string | null = null;
    if (!reachUrl || !plain) {
      try {
        gatewayRef = await this.ensureGwRegistered(device);
      } catch (e) {
        this.logger.warn(
          `purge stale faces: GW unavailable device=${deviceId}: ${
            e instanceof Error ? e.message : e
          }`,
        );
        return { removed: 0, failed: extras.length };
      }
    }

    let removed = 0;
    let failed = 0;
    for (const row of extras) {
      const emp = row.faceProfile?.employee ?? {
        id: row.employeeId,
        firstName: null,
        lastName: null,
        tabNumber: null,
        externalId: null,
      };
      const empNo = this.deviceEmployeeNo(emp);
      const name =
        [emp.lastName, emp.firstName].filter(Boolean).join(' ') || empNo;
      try {
        if (reachUrl && plain) {
          const ok = await this.reach.deleteUser(
            reachUrl,
            username,
            plain,
            empNo,
          );
          if (!ok) throw new Error('Reach delete failed');
        } else if (gatewayRef) {
          await this.gw.deleteUser(gatewayRef, empNo);
        } else {
          throw new Error('No reach/GW');
        }
        await this.prisma.deviceFaceSync.delete({ where: { id: row.id } });
        removed += 1;
        await this.appendCommand(tenantId, deviceId, {
          type: 'Person Delete',
          employeeName: name,
          status: 'completed',
        });
      } catch (e) {
        failed += 1;
        const msg = e instanceof Error ? e.message : String(e);
        await this.prisma.deviceFaceSync.update({
          where: { id: row.id },
          data: { lastError: `purge: ${msg}`.slice(0, 500) },
        });
        this.logger.warn(
          `purge face failed device=${deviceId} emp=${empNo}: ${msg}`,
        );
      }
    }
    return { removed, failed };
  }

  private async runPersonsSyncWaves(
    tenantId: string,
    deviceId: string,
    opts: { skipPurge?: boolean; failedOnly?: boolean } = {},
  ) {
    let totalSynced = 0;
    let totalFailed = 0;
    let purgedRemoved = 0;
    let purgedFailed = 0;
    const startedAt = new Date().toISOString();
    const device = await this.getDevice(tenantId, deviceId);
    const skipPurge = Boolean(opts.skipPurge || opts.failedOnly);

    if (!skipPurge) {
      const desiredEmps = await this.employeesForDeviceLocation(
        tenantId,
        device,
      );
      const desiredIds = new Set(
        desiredEmps.filter((e) => e.faceProfile).map((e) => e.id),
      );

      await this.writePersonsSyncProgress(tenantId, deviceId, {
        running: true,
        phase: 'purging',
        message: 'Очистка лишних лиц на терминале…',
        currentNames: [],
        startedAt,
        finishedAt: null,
      });
      const purged = await this.purgeStaleDeviceFaces(
        tenantId,
        deviceId,
        desiredIds,
      );
      purgedRemoved = purged.removed;
      purgedFailed = purged.failed;

      // Also remove users that exist only on the terminal (manual admin adds, etc.).
      try {
        const keepNos = new Set(
          desiredEmps.map((e) => this.deviceEmployeeNo(e)).filter(Boolean),
        );
        const reachUrl = this.deviceReachBaseUrl(device.meta);
        const plain =
          (await this.passwordForGw(tenantId, device.id)) ||
          '';
        const username = (device.username || 'admin').trim() || 'admin';
        if (reachUrl && plain) {
          const orphan = await this.reach.purgeOrphanUsers(
            reachUrl,
            username,
            plain,
            keepNos,
          );
          purgedRemoved += orphan.removed;
          purgedFailed += orphan.failed;
        }
      } catch (e) {
        this.logger.warn(
          `terminal orphan purge skipped device=${deviceId}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }

    const initial = await this.faceSyncCounts(tenantId, deviceId);
    await this.writePersonsSyncProgress(tenantId, deviceId, {
      running: true,
      phase: 'uploading',
      message: opts.failedOnly
        ? `Повтор ошибок… 0 из ${initial.pending + initial.syncing}`
        : skipPurge
          ? `Загрузка лиц… 0 из ${initial.total}`
          : `Очистка: −${purgedRemoved}${
              purgedFailed ? ` (ошибок ${purgedFailed})` : ''
            }. Загрузка лиц… 0 из ${initial.total}`,
      currentNames: [],
      startedAt,
      finishedAt: null,
      total: initial.total,
      synced: initial.synced,
      pending: initial.pending,
      syncing: initial.syncing,
      failed: initial.failed,
      percent: initial.percent,
      purged: purgedRemoved,
      purgeFailed: purgedFailed,
      failedOnly: Boolean(opts.failedOnly),
    });
    try {
      // More waves for large location queues (batch size in syncDevice is 500).
      for (let wave = 0; wave < 80; wave += 1) {
        const result = await this.syncDevice(tenantId, deviceId, {
          skipHeartbeat: wave > 0,
        });
        totalSynced += result.synced;
        totalFailed += result.failed ?? 0;
        if (!result.pending) break;
      }
      const finalCounts = await this.faceSyncCounts(tenantId, deviceId);
      const remaining = finalCounts.pending + finalCounts.syncing;
      await this.writePersonsSyncProgress(tenantId, deviceId, {
        running: false,
        phase: remaining > 0 ? 'queued' : totalFailed && !totalSynced ? 'failed' : 'completed',
        message: remaining > 0
          ? `Очередь ещё есть: ${remaining}. Нажмите «Повторить ошибки» или «Синхронизировать».`
          : totalFailed
            ? `Готово: ${finalCounts.synced} ок, ${finalCounts.failed} с ошибкой — нажмите «Повторить ошибки» (только они, не все).`
            : `Готово: ${finalCounts.synced} из ${finalCounts.total}${
                purgedRemoved ? `; очищено −${purgedRemoved}` : ''
              }`,
        currentNames: [],
        finishedAt: new Date().toISOString(),
        total: finalCounts.total,
        synced: finalCounts.synced,
        pending: finalCounts.pending,
        syncing: finalCounts.syncing,
        failed: finalCounts.failed,
        percent: finalCounts.percent,
        purged: purgedRemoved,
        purgeFailed: purgedFailed,
      });
      await this.appendCommand(tenantId, deviceId, {
        type: 'Person Sync',
        employeeName: `synced=${totalSynced}; failed=${totalFailed}; purged=${purgedRemoved}`,
        status: totalFailed && !totalSynced ? 'failed' : 'completed',
      });
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const msg = sanitizeGwErrorText(raw, {
        fallback:
          'Ofis tunnel uzildi. Tunnelni ochiq qoldiring va «Синхронизировать» ni qayta bosing.',
      });
      await this.writePersonsSyncProgress(tenantId, deviceId, {
        running: false,
        phase: 'failed',
        message: `Синхронизация прервана: ${msg}`,
        finishedAt: new Date().toISOString(),
        purged: purgedRemoved,
        purgeFailed: purgedFailed,
      });
      throw e;
    }
  }

  async syncDevicePersons(
    tenantId: string,
    deviceId: string,
    opts: {
      force?: boolean;
      failedOnly?: boolean;
      skipPurge?: boolean;
      employeeIds?: string[];
    } = {},
  ) {
    const alreadyRunning = this.personsSyncInFlight.has(deviceId);
    // Claim lock synchronously before any await so parallel requests cannot both start waves.
    if (!alreadyRunning) {
      this.personsSyncInFlight.set(deviceId, Promise.resolve());
    }

    try {
      const device = await this.getDevice(tenantId, deviceId);
      if (!device.locationId) {
        throw new BadRequestException('Сначала назначьте локацию устройству');
      }
      const failedOnly = Boolean(opts.failedOnly) && !opts.force;
      const onlyEmpIds = new Set(
        (opts.employeeIds || [])
          .map((x) => String(x || '').trim())
          .filter(Boolean),
      );
      const employees = await this.employeesForDeviceLocation(tenantId, device);
      const withFace = employees.filter((emp) => {
        if (!emp.faceProfile) return false;
        if (onlyEmpIds.size && !onlyEmpIds.has(emp.id)) return false;
        return true;
      });
      const faceIds = withFace.map((e) => e.faceProfile!.id).filter(Boolean);

      const existing = faceIds.length
        ? await this.prisma.deviceFaceSync.findMany({
            where: { deviceId, faceProfileId: { in: faceIds } },
            select: {
              id: true,
              faceProfileId: true,
              syncStatus: true,
              lastSyncedAt: true,
            },
          })
        : [];
      const existingByFace = new Map(existing.map((r) => [r.faceProfileId, r]));

      const toCreate: Prisma.DeviceFaceSyncCreateManyInput[] = [];
      const toRequeueIds: string[] = [];

      if (failedOnly) {
        // Only re-queue failed rows — synced faces stay untouched.
        for (const emp of withFace) {
          const profile = emp.faceProfile!;
          const row = existingByFace.get(profile.id);
          if (row && row.syncStatus === FaceSyncStatus.failed) {
            toRequeueIds.push(row.id);
          }
        }
        if (!toRequeueIds.length) {
          if (!alreadyRunning) {
            this.personsSyncInFlight.delete(deviceId);
          }
          const counts = await this.faceSyncCounts(tenantId, deviceId);
          return {
            ok: true,
            queued: false,
            alreadyRunning,
            created: 0,
            requeued: 0,
            requeuedFailed: 0,
            withPhoto: withFace.length,
            force: false,
            failedOnly: true,
            locationId: device.locationId,
            message: 'Нет ошибок для повтора',
            ...counts,
          };
        }
      } else {
        for (const emp of withFace) {
          const profile = emp.faceProfile!;
          const row = existingByFace.get(profile.id);
          if (!row) {
            toCreate.push({
              tenantId,
              deviceId,
              faceProfileId: profile.id,
              employeeId: emp.id,
              syncStatus: FaceSyncStatus.pending,
            });
          } else {
            const photoNewer =
              row.lastSyncedAt != null &&
              profile.updatedAt != null &&
              profile.updatedAt.getTime() > row.lastSyncedAt.getTime();
            if (
              opts.force ||
              row.syncStatus !== FaceSyncStatus.synced ||
              photoNewer
            ) {
              toRequeueIds.push(row.id);
            }
          }
        }
      }

      if (toCreate.length) {
        await this.prisma.deviceFaceSync.createMany({
          data: toCreate,
          skipDuplicates: true,
        });
      }
      if (toRequeueIds.length) {
        await this.prisma.deviceFaceSync.updateMany({
          where: { id: { in: toRequeueIds } },
          data: { syncStatus: FaceSyncStatus.pending, lastError: null },
        });
      }

      const created = toCreate.length;
      const requeued = toRequeueIds.length;
      const counts = await this.faceSyncCounts(tenantId, deviceId);
      const pushMode = this.isHikPushMode(device.meta);
      // Faces: upload current location set + purge orphans (via PC GW).
      // Punches may still use HttpHost without the Link app.
      const skipPurge = Boolean(opts.skipPurge || failedOnly);

      await this.writePersonsSyncProgress(tenantId, deviceId, {
        running: true,
        phase: alreadyRunning ? 'uploading' : 'queuing',
        message: alreadyRunning
          ? `Синхронизация уже идёт… ${counts.done} из ${counts.total}`
          : failedOnly
            ? `Повтор только ошибок: ${requeued} в очереди (успешные не трогаем).`
            : `Очередь: +${created}, обновление ${requeued} (всего ${counts.total}). Serverdan ofis agentiga…`,
        currentNames: [],
        ...(alreadyRunning ? {} : { startedAt: new Date().toISOString() }),
        finishedAt: null,
        total: counts.total,
        synced: counts.synced,
        pending: counts.pending,
        syncing: counts.syncing,
        failed: counts.failed,
        percent: counts.percent,
        failedOnly,
      });

      await this.appendCommand(tenantId, deviceId, {
        type: failedOnly ? 'Person Sync Retry' : 'Person Sync',
        employeeName: `queued +${created}/requeue ${requeued}${
          opts.force ? ' force' : failedOnly ? ' failedOnly' : ''
        }${pushMode ? ' (hikPush punches)' : ''} (loc employees ${withFace.length})`,
        status: 'completed',
      });

      if (!alreadyRunning) {
        const reachUrl = this.deviceReachBaseUrl(device.meta);
        const gwHealth = await this.gw.health();
        if (reachUrl || gwHealth.ok) {
          const run = this.runPersonsSyncWaves(tenantId, deviceId, {
            skipPurge,
            failedOnly,
          })
            .catch((e) => {
              this.logger.warn(
                `Persons sync waves failed device=${deviceId}: ${
                  e instanceof Error ? e.message : e
                }`,
              );
            })
            .finally(() => {
              this.personsSyncInFlight.delete(deviceId);
            });
          this.personsSyncInFlight.set(deviceId, run);
        } else {
          await this.writePersonsSyncProgress(tenantId, deviceId, {
            running: counts.pending + counts.syncing > 0,
            phase: 'awaiting_office_agent',
            message:
              `Navbat tayyor (${counts.pending}). ` +
              `Ofis PC tunnel yo‘q — bir marta PC Link Ulash qiling (keyin GUI yopiladi; sync faqat Web).`,
            finishedAt: null,
            total: counts.total,
            synced: counts.synced,
            pending: counts.pending,
            syncing: counts.syncing,
            failed: counts.failed,
            percent: counts.percent,
          });
          this.personsSyncInFlight.delete(deviceId);
        }
      }

      return {
        ok: true,
        queued: true,
        alreadyRunning,
        created,
        pushMode,
        awaitingPhone: false,
        awaitingOfficeAgent: true,
        requeued,
        withPhoto: withFace.length,
        force: Boolean(opts.force),
        failedOnly,
        locationId: device.locationId,
      };
    } catch (e) {
      if (!alreadyRunning) {
        this.personsSyncInFlight.delete(deviceId);
      }
      throw e;
    }
  }

  /** Re-queue failed face sync rows only (synced stay) and kick sync without full purge. */
  async retryFailedFaceSyncs(
    tenantId: string,
    deviceId: string,
    opts: { employeeIds?: string[] } = {},
  ) {
    const employeeIds = (opts.employeeIds || [])
      .map((x) => String(x || '').trim())
      .filter(Boolean);
    // failedOnly path itself moves failed→pending; do not pre-update or it finds 0.
    const kicked = await this.syncDevicePersons(tenantId, deviceId, {
      failedOnly: true,
      skipPurge: true,
      employeeIds,
    });
    const n = Number(kicked.requeued || 0);
    return {
      ...kicked,
      requeuedFailed: n,
      message:
        n > 0
          ? `Повтор только ошибок: ${n} в очереди`
          : 'Нет ошибок для повтора',
    };
  }

  async listDeviceMarks(
    tenantId: string,
    deviceId: string,
    opts: { page?: string | number; limit?: string | number; all?: boolean } = {},
  ) {
    await this.getDevice(tenantId, deviceId);
    const where: Prisma.AttendanceMarkWhereInput = { tenantId, deviceId };
    const { page, limit, skip } = parsePagination(opts.page, opts.limit, {
      defaultLimit: 50,
      maxLimit: 500,
    });
    const [total, items] = await Promise.all([
      this.prisma.attendanceMark.count({ where }),
      this.prisma.attendanceMark.findMany({
        where,
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, tabNumber: true },
          },
          device: {
            select: {
              id: true,
              name: true,
              model: true,
              adapterType: true,
              location: { select: { id: true, name: true, code: true } },
            },
          },
        },
        orderBy: { occurredAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    const enriched = items.map((m) => this.enrichMark(m));

    // "Все отметки" may also include door events stored in meta.doorEvents
    if (opts.all) {
      const device = await this.getDevice(tenantId, deviceId);
      const meta = this.asMeta(device.meta);
      const doorEvents = Array.isArray(meta.doorEvents)
        ? (meta.doorEvents as Array<Record<string, unknown>>)
        : [];
      const extra = doorEvents.map((ev, i) => ({
        id: `door-${i}-${String(ev.at || i)}`,
        photoUrl: null,
        employee: null,
        fullName: null,
        markTypeLabel: String(ev.type || 'Door Event'),
        markTypeKey: 'mark' as const,
        occurredAt: ev.at || null,
        locationName: device.location?.name ?? null,
        identificationType: null,
        source: 'device',
        isDoorEvent: true,
      }));
      return pageResult([...enriched, ...extra], total + extra.length, page, limit);
    }

    return pageResult(enriched, total, page, limit);
  }

  async listDeviceCommands(tenantId: string, deviceId: string) {
    const device = await this.getDevice(tenantId, deviceId);
    const meta = this.asMeta(device.meta);
    const commands = Array.isArray(meta.commands) ? meta.commands : [];
    return { items: commands, total: commands.length };
  }

  async listIgnoredPersons(
    tenantId: string,
    deviceId: string,
    scope: 'attached' | 'available' = 'attached',
  ) {
    const device = await this.getDevice(tenantId, deviceId);
    const meta = this.asMeta(device.meta);
    const ignored = Array.isArray(meta.ignoredPersonIds)
      ? (meta.ignoredPersonIds as string[])
      : [];

    if (scope === 'attached') {
      if (!ignored.length) return [];
      const employees = await this.prisma.employee.findMany({
        where: { tenantId, id: { in: ignored } },
        include: {
          division: { select: { id: true, name: true } },
          position: { select: { id: true, name: true } },
        },
        orderBy: { lastName: 'asc' },
      });
      return employees.map((e) => ({
        id: e.id,
        fullName: [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '),
        photoUrl: null as string | null,
        divisionName: e.division?.name ?? null,
        positionName: e.position?.name ?? null,
      }));
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        tenantId,
        status: 'active',
        ...(ignored.length ? { id: { notIn: ignored } } : {}),
      },
      include: {
        division: { select: { id: true, name: true } },
        position: { select: { id: true, name: true } },
      },
      orderBy: { lastName: 'asc' },
      take: 200,
    });
    return employees.map((e) => ({
      id: e.id,
      fullName: [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '),
      photoUrl: null as string | null,
      divisionName: e.division?.name ?? null,
      positionName: e.position?.name ?? null,
    }));
  }

  async setIgnoredPersons(
    tenantId: string,
    deviceId: string,
    dto: DeviceIgnoreDto,
    mode: 'attach' | 'detach',
  ) {
    const device = await this.getDevice(tenantId, deviceId);
    const meta = this.asMeta(device.meta);
    const current = new Set(
      Array.isArray(meta.ignoredPersonIds) ? (meta.ignoredPersonIds as string[]) : [],
    );
    for (const id of dto.ids || []) {
      if (mode === 'attach') current.add(id);
      else current.delete(id);
    }
    meta.ignoredPersonIds = [...current];
    await this.prisma.device.update({
      where: { id: deviceId },
      data: { meta: meta as Prisma.InputJsonValue },
    });
    return this.listIgnoredPersons(tenantId, deviceId, 'attached');
  }

  async listIgnoredDivisions(
    tenantId: string,
    deviceId: string,
    scope: 'attached' | 'available' = 'attached',
  ) {
    const device = await this.getDevice(tenantId, deviceId);
    const meta = this.asMeta(device.meta);
    const ignored = Array.isArray(meta.ignoredDivisionIds)
      ? (meta.ignoredDivisionIds as string[])
      : [];

    if (scope === 'attached') {
      if (!ignored.length) return [];
      return this.prisma.division.findMany({
        where: { tenantId, id: { in: ignored } },
        include: { divisionGroup: { select: { id: true, name: true } } },
        orderBy: { name: 'asc' },
      });
    }

    return this.prisma.division.findMany({
      where: {
        tenantId,
        isActive: true,
        ...(ignored.length ? { id: { notIn: ignored } } : {}),
      },
      include: { divisionGroup: { select: { id: true, name: true } } },
      orderBy: { name: 'asc' },
      take: 200,
    });
  }

  async setIgnoredDivisions(
    tenantId: string,
    deviceId: string,
    dto: DeviceIgnoreDto,
    mode: 'attach' | 'detach',
  ) {
    const device = await this.getDevice(tenantId, deviceId);
    const meta = this.asMeta(device.meta);
    const current = new Set(
      Array.isArray(meta.ignoredDivisionIds) ? (meta.ignoredDivisionIds as string[]) : [],
    );
    for (const id of dto.ids || []) {
      if (mode === 'attach') current.add(id);
      else current.delete(id);
    }
    meta.ignoredDivisionIds = [...current];
    await this.prisma.device.update({
      where: { id: deviceId },
      data: { meta: meta as Prisma.InputJsonValue },
    });
    return this.listIgnoredDivisions(tenantId, deviceId, 'attached');
  }

  async heartbeat(tenantId: string, deviceId: string) {
    const d = await this.prisma.device.findFirst({ where: { id: deviceId, tenantId } });
    if (!d) throw new NotFoundException('Device not found');

    if (d.gatewayRef) {
      const gw = await this.gw.heartbeat(d.gatewayRef);
      if (gw) {
        return this.prisma.device.update({
          where: { id: deviceId },
          data: {
            status: gw.status || 'online',
            lastSeenAt: new Date(),
          },
        });
      }
    }

    // GW restarted or device never registered — re-register, then probe again.
    const reg = await this.gw.registerFromDevice(d);
    if (reg?.id) {
      const probe = await this.gw.heartbeat(reg.id);
      return this.prisma.device.update({
        where: { id: deviceId },
        data: {
          gatewayRef: reg.id,
          status: probe?.status || reg.status || 'offline',
          lastSeenAt: new Date(),
        },
      });
    }

    return this.prisma.device.update({
      where: { id: deviceId },
      data: { status: 'offline', lastSeenAt: d.lastSeenAt },
    });
  }

  async registerTenantDevices(tenantId: string) {
    const devices = await this.prisma.device.findMany({
      where: { tenantId, isActive: true },
    });
    const results: { id: string; name: string; gatewayRef: string | null; ok: boolean }[] =
      [];
    for (const d of devices) {
      const reg = await this.gw.registerFromDevice(d);
      if (reg?.id) {
        await this.prisma.device.update({
          where: { id: d.id },
          data: {
            gatewayRef: reg.id,
            status: reg.status || 'online',
            lastSeenAt: new Date(),
          },
        });
        results.push({ id: d.id, name: d.name, gatewayRef: reg.id, ok: true });
      } else {
        results.push({
          id: d.id,
          name: d.name,
          gatewayRef: d.gatewayRef,
          ok: false,
        });
      }
    }
    return { registered: results.filter((r) => r.ok).length, results };
  }

  async resolveTenantByCode(code: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { code: (code || 'demo').trim() || 'demo' },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');
    return tenant;
  }

  async officeLinkPing(tenantCode: string) {
    const tenant = await this.resolveTenantByCode(tenantCode);
    return { ok: true, tenantCode: tenant.code, tenantId: tenant.id };
  }

  async officeLinkAnnounce(
    tenantCode: string,
    tunnelUrl: string,
    deviceId?: string,
    reachModeHint?: string,
  ) {
    const tenant = await this.resolveTenantByCode(tenantCode);
    const url = (tunnelUrl || '').trim().replace(/\/$/, '');
    // Production: Cloudflare https://*.trycloudflare.com (or named tunnel).
    // Local/dev: allow http:// LAN / loopback so office-link can bind without cloudflared.
    const httpsOk = /^https:\/\/[a-z0-9.-]+/i.test(url);
    const httpLocalOk =
      /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?(\/.*)?$/i.test(
        url,
      );
    if (!httpsOk && !httpLocalOk) {
      throw new BadRequestException(
        'Tunnel URL https (Cloudflare) yoki lokal http://LAN/loopback bo‘lishi kerak',
      );
    }

    const id = (deviceId || '').trim();
    const lanTerminal = this.gw.isTerminalLanUrl(url);
    const hint = (reachModeHint || '').trim().toLowerCase();
    // deviceId (DTO) or explicit device/lan ⇒ ISAPI reach only — never DeviceGw /devices/*.
    const asDeviceReach =
      lanTerminal ||
      hint === 'device' ||
      hint === 'lan_device' ||
      (Boolean(id) && hint !== 'gw');
    const asGw = !asDeviceReach && (hint === 'gw' || !id);

    if (asDeviceReach) {
      // Drop poisoned gwUrl if this same CF/LAN URL was previously stored as GW.
      await this.gw.clearGwUrlIfMatches(tenant.id, url);
    } else if (asGw) {
      await this.gw.announceUrl(tenant.id, url);
    }

    let reachModeOut: string | null = null;
    if (id && asDeviceReach) {
      const device = await this.prisma.device.findFirst({
        where: { id, tenantId: tenant.id },
      });
      if (device) {
        const meta = this.asMeta(device.meta);
        const mode = lanTerminal ? 'lan_device' : 'cloudflare_device';
        meta.reach = {
          baseUrl: url,
          mode,
          at: new Date().toISOString(),
        };
        reachModeOut = mode;
        await this.prisma.device.update({
          where: { id: device.id },
          data: {
            meta: meta as Prisma.InputJsonValue,
            status: 'online',
            lastSeenAt: new Date(),
          },
        });
      }
    } else if (id && asGw) {
      // GW tunnel must not become meta.reach (ISAPI against FastAPI → 404).
      const device = await this.prisma.device.findFirst({
        where: { id, tenantId: tenant.id },
      });
      if (device) {
        const meta = this.asMeta(device.meta);
        const prev =
          meta.reach && typeof meta.reach === 'object' && !Array.isArray(meta.reach)
            ? (meta.reach as Record<string, unknown>)
            : null;
        const prevMode = String(prev?.mode || '');
        if (
          prev &&
          (prevMode === 'cloudflare_device' || prevMode === 'lan_device') &&
          typeof prev.baseUrl === 'string' &&
          prev.baseUrl.replace(/\/$/, '') === url
        ) {
          delete meta.reach;
          await this.prisma.device.update({
            where: { id: device.id },
            data: { meta: meta as Prisma.InputJsonValue },
          });
        }
        await this.prisma.device.update({
          where: { id: device.id },
          data: { status: 'online', lastSeenAt: new Date() },
        });
      }
      reachModeOut = 'gw';
    } else if (asGw) {
      reachModeOut = 'gw';
    }

    return {
      ok: true,
      gwUrl: asGw ? url : null,
      reachUrl: asDeviceReach ? url : null,
      reachMode: reachModeOut,
      reachDeviceId: id || null,
    };
  }

  private deviceReachBaseUrl(meta: unknown): string | null {
    const m = this.asMeta(meta);
    const reach =
      m.reach && typeof m.reach === 'object' && !Array.isArray(m.reach)
        ? (m.reach as Record<string, unknown>)
        : null;
    const base = typeof reach?.baseUrl === 'string' ? reach.baseUrl.trim() : '';
    if (!/^https?:\/\//i.test(base)) return null;
    const mode = String(reach?.mode || '').toLowerCase();
    // Only use ISAPI reach for device-direct / LAN — never a mistaken GW URL.
    if (mode === 'gw') return null;
    return base.replace(/\/$/, '');
  }

  async officeLinkListDevicesByCode(tenantCode: string) {
    const tenant = await this.resolveTenantByCode(tenantCode);
    return this.officeLinkListDevices(tenant.id);
  }

  /**
   * Pairing/link-key: return active devices with vault passwords for
   * network reconnect (auto admin login without Ulash rotate).
   */
  async officeLinkListDevices(
    tenantId: string,
    actor?: AuditActor,
  ) {
    const rows = await this.prisma.device.findMany({
      where: {
        tenantId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        serialNumber: true,
        host: true,
        port: true,
        username: true,
        status: true,
        locationId: true,
        model: true,
        adapterType: true,
      },
      orderBy: { name: 'asc' },
    });

    const eligible = rows.filter((row) => {
      const adapter = (row.adapterType || '').trim().toLowerCase();
      return (
        !adapter ||
        adapter === 'hikvision' ||
        adapter === 'hikvision_isapi'
      );
    });

    const devices = [];
    for (const row of eligible) {
      const password =
        (await this.passwordForGw(tenantId, row.id)) || '';
      if (password) {
        await this.credentialAudit.record(tenantId, row.id, 'view', actor);
      }
      devices.push({
        id: row.id,
        name: row.name,
        serialNumber: row.serialNumber,
        host: row.host,
        port: row.port ?? 80,
        username: row.username || 'admin',
        password,
        status: row.status,
        locationId: row.locationId,
        model: row.model,
        adapterType: row.adapterType,
      });
    }
    return { ok: true, devices };
  }

  async officeLinkReconnectByCode(
    tenantCode: string,
    dto: {
      deviceId: string;
      host: string;
      port?: number;
      serialNumber?: string;
    },
  ) {
    const tenant = await this.resolveTenantByCode(tenantCode);
    return this.officeLinkReconnect(tenant.id, dto);
  }

  /**
   * After Wi‑Fi change: update LAN host/port only. Does not rotate password
   * or set pendingAdminConfirm.
   */
  async officeLinkReconnect(
    tenantId: string,
    dto: {
      deviceId: string;
      host: string;
      port?: number;
      serialNumber?: string;
    },
    actor?: AuditActor,
  ) {
    const host = (dto.host || '').trim();
    if (!host) throw new BadRequestException('host required');
    const port = dto.port ?? 80;
    const device = await this.prisma.device.findFirst({
      where: { id: dto.deviceId, tenantId },
    });
    if (!device) throw new NotFoundException('Device not found');

    const rawSerial = (dto.serialNumber || '').trim();
    // Reconnect may refresh host/IP only. Never write weak IDs (e.g. "255")
    // and never steal another terminal's serial/MAC.
    const serialKey = rawSerial
      ? deviceIdentityKey({ serialNumber: rawSerial })
      : null;
    if (rawSerial && !serialKey) {
      throw new BadRequestException(
        'Reconnect seriyasi ishonchsiz (masalan «255»). Mavjud identifikator saqlanadi — IP o‘zgarishi alohida qurilma yaratmaydi.',
      );
    }
    if (serialKey && serialKey !== device.serialNumber) {
      await this.ensureDeviceSerialAvailable(tenantId, serialKey, device.id);
    }
    const meta = this.asMeta(device.meta);
    const prevAuth =
      meta.auth && typeof meta.auth === 'object' && !Array.isArray(meta.auth)
        ? { ...(meta.auth as Record<string, unknown>) }
        : {};
    meta.auth = {
      ...prevAuth,
      passwordOutOfSync: false,
      lastError: null,
      reconnectedAt: new Date().toISOString(),
      // Keep seal / confirm flags as-is (do not re-open pending confirm).
      pendingAdminConfirm: prevAuth.pendingAdminConfirm === true,
    };

    let gatewayRef = device.gatewayRef;
    const plain =
      (await this.passwordForGw(tenantId, device.id)) || '';

    const updated = await this.prisma.device.update({
      where: { id: device.id },
      data: {
        host,
        port,
        ...(serialKey ? { serialNumber: serialKey } : {}),
        meta: meta as Prisma.InputJsonValue,
        lastSeenAt: new Date(),
        isActive: true,
      },
      include: this.deviceInclude,
    });

    // Always try GW register: punches use hikPush; faces still need office GW+tunnel.
    let gwOk = false;
    if (plain) {
      try {
        const reg = await this.gw.registerFromDevice({
          ...updated,
          passwordEnc: plain,
        });
        if (reg?.id) {
          gatewayRef = reg.id;
          await this.gw.verifyPassword(reg.id, plain);
          gwOk = true;
        }
      } catch (e) {
        this.logger.warn(
          `officeLinkReconnect GW failed for ${device.id}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }

    const pendingConfirm =
      updated.status === 'pending_confirm' ||
      (meta.auth as Record<string, unknown>).pendingAdminConfirm === true;
    const pushMode = this.isHikPushMode(meta);
    const nextStatus = gwOk
      ? pendingConfirm
        ? 'pending_confirm'
        : 'online'
      : pushMode && !pendingConfirm
        ? 'registered'
        : pendingConfirm
          ? 'pending_confirm'
          : 'registered';

    const final = await this.prisma.device.update({
      where: { id: device.id },
      data: {
        gatewayRef: gatewayRef || device.gatewayRef,
        status: nextStatus,
        lastSeenAt: new Date(),
      },
      include: this.deviceInclude,
    });

    await this.credentialAudit.record(tenantId, device.id, 'sync', actor);

    const hikPush = await this.ensureHikPushConfig(device.id, tenantId);

    return {
      ok: true,
      reconnected: true,
      gwVerified: gwOk,
      hikPush,
      device: {
        id: final.id,
        name: final.name,
        serialNumber: final.serialNumber,
        host: final.host,
        port: final.port,
        locationId: final.locationId,
        status: final.status,
        gatewayRef: final.gatewayRef,
      },
    };
  }

  /** Ensure device.meta.hikPush.pushToken exists; return HttpHost config for Ulash. */
  async ensureHikPushConfig(deviceId: string, tenantId: string): Promise<HikPushHostConfig> {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, tenantId },
    });
    if (!device) throw new NotFoundException('Device not found');
    const meta = this.asMeta(device.meta);
    const prev =
      meta.hikPush && typeof meta.hikPush === 'object' && !Array.isArray(meta.hikPush)
        ? { ...(meta.hikPush as Record<string, unknown>) }
        : {};
    let token = String(prev.pushToken || '').trim();
    if (!token || token.length < 24) {
      token = randomBytes(24).toString('hex');
    }
    const apiBase = this.resolvePublicApiUrl();
    const cfg = buildHikPushHostConfig(apiBase, token);
    meta.hikPush = {
      ...prev,
      pushToken: token,
      protocol: cfg.protocolType,
      hostName: cfg.hostName,
      portNo: cfg.portNo,
      urlPath: cfg.urlPath,
      configuredAt: new Date().toISOString(),
      mode: 'device_http_host',
    };
    await this.prisma.device.update({
      where: { id: device.id },
      data: { meta: meta as Prisma.InputJsonValue },
    });
    return cfg;
  }

  /**
   * Terminal → cloud punch push (HttpHostNotification). Auth = URL pushToken.
   */
  async ingestHikvisionHttpHostEvent(
    pushToken: string,
    body: string | Buffer | Record<string, unknown> | null,
    contentType?: string,
  ) {
    const token = (pushToken || '').trim();
    if (!token || token.length < 16) {
      throw new BadRequestException('Invalid push token');
    }
    const device = await this.prisma.device.findFirst({
      where: {
        isActive: true,
        meta: { path: ['hikPush', 'pushToken'], equals: token },
      },
    });
    if (!device) {
      throw new NotFoundException('Unknown device push token');
    }

    const punches = parseHikvisionEventBody(body, contentType);
    if (!punches.length) {
      // Hikvision retries on non-2xx; acknowledge empty/keepalive payloads.
      return { ok: true, ingested: 0, ignored: true };
    }

    const results: Array<{ ok: boolean; reason?: string }> = [];
    for (const p of punches) {
      const dir =
        p.direction === 'IN'
          ? PunchDirection.IN
          : p.direction === 'OUT'
            ? PunchDirection.OUT
            : PunchDirection.AUTO;
      let occurredAt = p.occurredAt;
      try {
        const d = new Date(occurredAt);
        if (Number.isNaN(d.getTime())) occurredAt = new Date().toISOString();
        else occurredAt = d.toISOString();
      } catch {
        occurredAt = new Date().toISOString();
      }
      const res = await this.ingestPunch({
        tenantId: device.tenantId,
        deviceId: device.id,
        gatewayRef: device.gatewayRef || device.id,
        serialNumber: device.serialNumber || undefined,
        employeeExternalId: p.employeeExternalId,
        direction: dir,
        occurredAt,
        source: 'hikvision_http_host',
        photoBase64: p.photoBase64,
        raw: p.raw,
      });
      results.push(res as { ok: boolean; reason?: string });
    }

    const metaRow = await this.prisma.device.findFirst({
      where: { id: device.id },
      select: { meta: true, status: true },
    });
    const meta = this.asMeta(metaRow?.meta ?? device.meta);
    const prev =
      meta.hikPush && typeof meta.hikPush === 'object' && !Array.isArray(meta.hikPush)
        ? { ...(meta.hikPush as Record<string, unknown>) }
        : {};
    meta.hikPush = {
      ...prev,
      lastEventAt: new Date().toISOString(),
      lastIngested: results.filter((r) => r.ok).length,
    };
    const guard =
      meta.clockGuard && typeof meta.clockGuard === 'object' && !Array.isArray(meta.clockGuard)
        ? (meta.clockGuard as Record<string, unknown>)
        : {};
    const punchLock =
      guard.punchLock && typeof guard.punchLock === 'object' && !Array.isArray(guard.punchLock)
        ? (guard.punchLock as Record<string, unknown>)
        : {};
    const locked =
      punchLock.active === true || String(metaRow?.status || device.status) === 'locked';
    await this.prisma.device.update({
      where: { id: device.id },
      data: {
        status: locked ? 'locked' : 'online',
        lastSeenAt: new Date(),
        meta: meta as Prisma.InputJsonValue,
      },
    });

    return {
      ok: true,
      ingested: results.filter((r) => r.ok).length,
      results,
    };
  }

  /**
   * Pending face upserts + orphan deletes for office LAN agents (phone/PC).
   * Server queues work on Web sync; agent applies on the local network.
   */
  async officeLinkPendingFaces(tenantId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, tenantId },
      select: {
        id: true,
        host: true,
        port: true,
        username: true,
        locationId: true,
        meta: true,
      },
    });
    if (!device) throw new NotFoundException('Device not found');

    const vaultPassword =
      (await this.passwordForGw(tenantId, device.id)) || '';

    const rows = await this.prisma.deviceFaceSync.findMany({
      where: {
        tenantId,
        deviceId,
        syncStatus: {
          in: [FaceSyncStatus.pending, FaceSyncStatus.failed, FaceSyncStatus.syncing],
        },
      },
      include: {
        faceProfile: {
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                tabNumber: true,
                externalId: true,
              },
            },
          },
        },
      },
      take: 40,
      orderBy: { updatedAt: 'asc' },
    });

    const items: Array<{
      faceSyncId: string;
      employeeId: string;
      employeeNo: string;
      employeeName: string;
      faceBase64: string | null;
    }> = [];

    for (const row of rows) {
      const emp = row.faceProfile.employee;
      const faceB64 = await this.resolveFaceBase64(row.faceProfile);
      items.push({
        faceSyncId: row.id,
        employeeId: emp.id,
        employeeNo: this.deviceEmployeeNo(emp),
        employeeName: [emp.lastName, emp.firstName].filter(Boolean).join(' '),
        faceBase64: faceB64,
      });
    }

    let deletes: Array<{
      faceSyncId: string;
      employeeId: string;
      employeeNo: string;
      employeeName: string;
    }> = [];

    let keepEmployeeNos: string[] = [];
    if (device.locationId) {
      try {
        const desired = await this.employeesForDeviceLocation(tenantId, device);
        const desiredIds = new Set(desired.filter((e) => e.faceProfile).map((e) => e.id));
        keepEmployeeNos = [
          ...new Set(
            desired.map((e) => this.deviceEmployeeNo(e)).filter(Boolean),
          ),
        ];
        const extras =
          desiredIds.size === 0
            ? await this.prisma.deviceFaceSync.findMany({
                where: { tenantId, deviceId },
                include: {
                  faceProfile: {
                    select: {
                      employee: {
                        select: {
                          id: true,
                          firstName: true,
                          lastName: true,
                          tabNumber: true,
                          externalId: true,
                        },
                      },
                    },
                  },
                },
                take: 40,
              })
            : await this.prisma.deviceFaceSync.findMany({
                where: {
                  tenantId,
                  deviceId,
                  employeeId: { notIn: [...desiredIds] },
                },
                include: {
                  faceProfile: {
                    select: {
                      employee: {
                        select: {
                          id: true,
                          firstName: true,
                          lastName: true,
                          tabNumber: true,
                          externalId: true,
                        },
                      },
                    },
                  },
                },
                take: 40,
              });
        deletes = extras.map((row) => {
          const emp = row.faceProfile?.employee ?? {
            id: row.employeeId,
            firstName: null as string | null,
            lastName: null as string | null,
            tabNumber: null as string | null,
            externalId: null as string | null,
          };
          return {
            faceSyncId: row.id,
            employeeId: emp.id,
            employeeNo: this.deviceEmployeeNo(emp),
            employeeName: [emp.lastName, emp.firstName].filter(Boolean).join(' '),
          };
        });
      } catch (e) {
        this.logger.warn(
          `pending-faces deletes skipped device=${deviceId}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }

    const syncInFlight = this.personsSyncInFlight.has(deviceId);
    return {
      ok: true,
      device: {
        id: device.id,
        host: device.host,
        port: device.port || 80,
        username: device.username || 'admin',
        /** Current vault password — LAN agent refreshes local credential from this. */
        password: vaultPassword || undefined,
      },
      items,
      deletes,
      count: items.length,
      deleteCount: deletes.length,
      /** Terminal must only keep these employeeNos (server roster). */
      keepEmployeeNos,
      reconcileDevice: true,
      // Always force: Sinhron / password change must immediately drop terminal orphans.
      forceReconcile: true,
      syncInFlight,
    };
  }

  async officeLinkAckFaceSync(
    tenantId: string,
    deviceId: string,
    faceSyncId: string,
    dto: { ok: boolean; error?: string; action?: 'upsert' | 'delete' },
  ) {
    const row = await this.prisma.deviceFaceSync.findFirst({
      where: { id: faceSyncId, tenantId, deviceId },
    });
    if (!row) throw new NotFoundException('Face sync row not found');
    const ok = Boolean(dto.ok);
    const action = dto.action === 'delete' ? 'delete' : 'upsert';

    if (action === 'delete') {
      if (ok) {
        await this.prisma.deviceFaceSync.delete({ where: { id: row.id } });
      } else {
        await this.prisma.deviceFaceSync.update({
          where: { id: row.id },
          data: {
            lastError: (dto.error || 'LAN delete failed').slice(0, 400),
          },
        });
      }
      await this.refreshPersonsSyncProgressAfterAck(tenantId, deviceId);
      return { ok: true, faceSyncId, deleted: ok, action };
    }

    await this.prisma.deviceFaceSync.update({
      where: { id: row.id },
      data: {
        syncStatus: ok ? FaceSyncStatus.synced : FaceSyncStatus.failed,
        lastSyncedAt: ok ? new Date() : undefined,
        lastError: ok ? null : (dto.error || 'LAN enroll failed').slice(0, 400),
      },
    });
    await this.prisma.faceProfile.update({
      where: { id: row.faceProfileId },
      data: {
        syncStatus: ok ? FaceSyncStatus.synced : FaceSyncStatus.failed,
        lastSyncedAt: ok ? new Date() : undefined,
        lastError: ok ? null : (dto.error || 'LAN enroll failed').slice(0, 400),
      },
    });
    await this.refreshPersonsSyncProgressAfterAck(tenantId, deviceId);
    return { ok: true, faceSyncId, synced: ok, action };
  }

  private async refreshPersonsSyncProgressAfterAck(
    tenantId: string,
    deviceId: string,
  ) {
    try {
      const counts = await this.faceSyncCounts(tenantId, deviceId);
      const remaining = counts.pending + counts.syncing;
      const inFlight = this.personsSyncInFlight.has(deviceId);
      await this.writePersonsSyncProgress(tenantId, deviceId, {
        running: inFlight || remaining > 0,
        phase: inFlight
          ? 'uploading'
          : remaining > 0
            ? 'awaiting_office_agent'
            : 'completed',
        message: remaining > 0
          ? `Ofis agenti ishlayapti… qolgan ${remaining}`
          : `Готово: ${counts.synced} из ${counts.total}`,
        total: counts.total,
        synced: counts.synced,
        pending: counts.pending,
        syncing: counts.syncing,
        failed: counts.failed,
        percent: counts.percent,
        finishedAt: remaining > 0 || inFlight ? null : new Date().toISOString(),
      });
    } catch {
      /* best-effort */
    }
  }

  async officeLinkDevice(
    tenantCode: string,
    dto: {
      host: string;
      password: string;
      port?: number;
      username?: string;
      serialNumber?: string;
      macAddress?: string;
      name?: string;
      model?: string;
      locationId?: string;
    },
    opts?: { provisionSessionId?: string },
  ) {
    const tenant = await this.resolveTenantByCode(tenantCode);
    const host = dto.host.trim();
    const password = dto.password;
    const port = dto.port ?? 80;
    const username = (dto.username || 'admin').trim() || 'admin';
    const serial = deviceIdentityKey({
      serialNumber: dto.serialNumber,
      macAddress: dto.macAddress,
    });
    if (!serial) {
      throw new BadRequestException(
        'Qurilma aniqlanmadi: seriya raqami yoki MAC manzil o‘qilmadi. IP manzil bo‘yicha birlashtirilmaydi.',
      );
    }
    const name = (dto.name || '').trim() || serial;
    const locationId = (dto.locationId || '').trim() || null;
    const macNorm = (dto.macAddress || '').trim() || null;

    if (locationId) {
      const loc = await this.prisma.location.findFirst({
        where: { id: locationId, tenantId: tenant.id },
        select: { id: true },
      });
      if (!loc) {
        throw new BadRequestException('Локация не найдена для этого тенанта');
      }
    }

    // Prefer the provision session's already-linked device when the operator
    // re-runs Ulash for the same request — still keyed by serial/MAC, never by IP.
    const provisionSessionId = (opts?.provisionSessionId || '').trim();
    let device = null as Awaited<
      ReturnType<typeof this.prisma.device.findFirst>
    >;
    if (provisionSessionId) {
      const sess = await this.prisma.deviceProvisionSession.findFirst({
        where: { id: provisionSessionId, tenantId: tenant.id },
        select: { deviceId: true },
      });
      if (sess?.deviceId) {
        const linked = await this.prisma.device.findFirst({
          where: { id: sess.deviceId, tenantId: tenant.id },
        });
        if (linked) {
          if (
            linked.serialNumber &&
            linked.serialNumber !== serial &&
            deviceIdentityKey({ serialNumber: linked.serialNumber })
          ) {
            // Session pointed at a different physical terminal — do not overwrite it.
            device = null;
          } else {
            device = linked;
          }
        }
      }
    }
    if (!device) {
      device = await this.prisma.device.findFirst({
        where: { tenantId: tenant.id, serialNumber: serial },
      });
    }
    if (!device) {
      if (!locationId) {
        throw new BadRequestException(
          'locationId обязателен при создании нового устройства',
        );
      }
      await this.ensureDeviceSerialAvailable(tenant.id, serial);
      device = await this.prisma.device.create({
        data: {
          tenantId: tenant.id,
          name,
          serialNumber: serial,
          model: dto.model || 'Hikvision',
          adapterType: 'hikvision',
          host,
          port,
          username,
          locationId,
          isActive: true,
          status: 'registered',
          meta: {
            identity: {
              macAddress: macNorm,
              identityKey: serial,
              provisionedVia: 'office-link',
            },
          } as Prisma.InputJsonValue,
        },
      });
    } else {
      if (device.serialNumber !== serial) {
        await this.ensureDeviceSerialAvailable(tenant.id, serial, device.id);
      }
      const prevMeta = this.asMeta(device.meta);
      const prevIdentity =
        prevMeta.identity &&
        typeof prevMeta.identity === 'object' &&
        !Array.isArray(prevMeta.identity)
          ? { ...(prevMeta.identity as Record<string, unknown>) }
          : {};
      device = await this.prisma.device.update({
        where: { id: device.id },
        data: {
          serialNumber: serial,
          model: dto.model || device.model,
          adapterType: 'hikvision',
          host,
          port,
          username,
          isActive: true,
          ...(locationId ? { locationId } : {}),
          meta: {
            ...prevMeta,
            identity: {
              ...prevIdentity,
              macAddress: macNorm || prevIdentity.macAddress || null,
              identityKey: serial,
              provisionedVia: 'office-link',
            },
          } as Prisma.InputJsonValue,
        },
      });
    }

    await this.persistDevicePassword(tenant.id, device.id, password);
    await this.credentialAudit.record(tenant.id, device.id, 'vault_write');

    const meta = this.asMeta(device.meta);
    const prevAuth =
      meta.auth && typeof meta.auth === 'object' && !Array.isArray(meta.auth)
        ? { ...(meta.auth as Record<string, unknown>) }
        : {};
    // Password is on the terminal + vault, but link stays pending until
    // a tenant admin confirms in the web UI (notification inbox).
    meta.auth = {
      ...prevAuth,
      passwordOutOfSync: false,
      ownedByPlatform: true,
      passwordRotatedOnProvision: true,
      pendingAdminConfirm: true,
      provisionedAt: new Date().toISOString(),
    };
    device = await this.prisma.device.update({
      where: { id: device.id },
      data: {
        meta: meta as Prisma.InputJsonValue,
        status: 'pending_confirm',
      },
    });

    const plainForGw =
      (await this.passwordForGw(tenant.id, device.id)) || password;
    const reg = await this.gw.registerFromDevice({
      ...device,
      passwordEnc: plainForGw,
    });
    let gwOk = false;
    if (reg?.id) {
      device = await this.prisma.device.update({
        where: { id: device.id },
        data: {
          gatewayRef: reg.id,
          lastSeenAt: new Date(),
          status: 'pending_confirm',
        },
      });
      try {
        await this.gw.verifyPassword(reg.id, plainForGw);
        gwOk = true;
      } catch (e) {
        this.logger.warn(
          `Office-link GW verify after register failed for ${device.id}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }

    const href = `/catalog/devices/${device.id}`;
    const hostLabel = device.host || '—';
    let notificationSent = false;
    try {
      await this.notifications.notifyTenantAdmins(tenant.id, {
        kind: NotificationKind.approval,
        title: `Подтвердите привязку терминала: ${device.name}`,
        body:
          `Office-link установил новый пароль на устройстве ${hostLabel} ` +
          `(${device.serialNumber || 'без S/N'}) и отправил его на сервер.\n\n` +
          `Пароль терминала: ${plainForGw}\n\n` +
          `Откройте карточку устройства и нажмите «Подтвердить привязку» — ` +
          `после этого синхронизация лиц и полный контроль будут включены.`,
        entity: 'device',
        entityId: device.id,
        href,
      });
      notificationSent = true;
    } catch (e) {
      this.logger.warn(
        `Notify tenant admins failed for device ${device.id}: ${
          e instanceof Error ? e.message : e
        }`,
      );
    }

    // Persons sync waits for admin confirm (confirmDeviceLink).
    if (provisionSessionId) {
      const prev = await this.prisma.deviceProvisionSession.findFirst({
        where: { id: provisionSessionId, tenantId: tenant.id },
        select: { meta: true },
      });
      const prevMeta = this.asMeta(prev?.meta);
      await this.prisma.deviceProvisionSession.updateMany({
        where: { id: provisionSessionId, tenantId: tenant.id },
        data: {
          deviceId: device.id,
          host: device.host,
          serial: device.serialNumber,
          status: 'configuring',
          step: 'awaiting_admin_confirm',
          percent: 90,
          meta: {
            ...prevMeta,
            message: 'Parol o‘rnatildi — Web admindan tasdiq kutilmoqda',
            pendingAdminConfirm: true,
            gwVerified: gwOk,
            at: new Date().toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
    }

    return {
      ok: true,
      sealed: false,
      needsAdminConfirm: true,
      notificationSent,
      confirmUrl: href,
      gwVerified: gwOk,
      hikPush: await this.ensureHikPushConfig(device.id, tenant.id),
      device: {
        id: device.id,
        name: device.name,
        serialNumber: device.serialNumber,
        host: device.host,
        locationId: device.locationId,
        status: device.status,
        gatewayRef: device.gatewayRef,
      },
    };
  }

  /**
   * Tenant admin confirms office-link binding: accept vault password,
   * clear pending flag, seal link, and start persons sync.
   */
  async confirmDeviceLink(
    tenantId: string,
    id: string,
    actor?: AuditActor,
  ) {
    const device = await this.prisma.device.findFirst({
      where: { id, tenantId },
    });
    if (!device) throw new NotFoundException('Device not found');

    const plain =
      (await this.passwordForGw(tenantId, device.id)) || '';
    if (!plain) {
      throw new BadRequestException(
        'На сервере нет пароля терминала — сначала выполните Ulash или сохраните пароль',
      );
    }

    const meta = this.asMeta(device.meta);
    const prevAuth =
      meta.auth && typeof meta.auth === 'object' && !Array.isArray(meta.auth)
        ? { ...(meta.auth as Record<string, unknown>) }
        : {};
    meta.auth = {
      ...prevAuth,
      pendingAdminConfirm: false,
      passwordOutOfSync: false,
      ownedByPlatform: true,
      linkSealedAt: new Date().toISOString(),
      confirmedByUserId: actor?.userId ?? null,
      confirmedAt: new Date().toISOString(),
    };

    let gatewayRef = device.gatewayRef;
    const reg = await this.gw.registerFromDevice({
      ...device,
      passwordEnc: plain,
    });
    if (reg?.id) gatewayRef = reg.id;

    let gwOk = false;
    if (gatewayRef) {
      try {
        await this.gw.verifyPassword(gatewayRef, plain);
        gwOk = true;
      } catch (e) {
        this.logger.warn(
          `confirmDeviceLink GW verify failed for ${id}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }

    const updated = await this.prisma.device.update({
      where: { id: device.id },
      data: {
        meta: meta as Prisma.InputJsonValue,
        status: gwOk ? 'online' : device.status === 'pending_confirm' ? 'registered' : device.status,
        gatewayRef: gatewayRef || device.gatewayRef,
        lastSeenAt: new Date(),
        isActive: true,
      },
      include: this.deviceInclude,
    });

    await this.credentialAudit.record(tenantId, id, 'vault_write', actor);

    if (updated.locationId) {
      this.scheduleLocationPersonsSync(tenantId, updated.id);
    }

    await this.prisma.deviceProvisionSession.updateMany({
      where: {
        tenantId,
        deviceId: id,
        status: { in: ['configuring', 'scanning'] },
      },
      data: {
        status: 'linked',
        step: 'sealed',
        percent: 100,
      },
    });

    try {
      await this.notifications.notifyTenantAdmins(tenantId, {
        kind: NotificationKind.info,
        title: `Терминал подтверждён: ${updated.name}`,
        body:
          `Привязка подтверждена. Синхронизация сотрудников запущена` +
          (updated.host ? ` (${updated.host})` : '') +
          '.',
        entity: 'device',
        entityId: updated.id,
        href: `/catalog/devices/${updated.id}`,
      });
    } catch {
      /* ignore */
    }

    return this.getDevice(tenantId, id, Role.tenant_admin, actor);
  }

  async officeLinkLocations(tenantCode: string) {
    const tenant = await this.resolveTenantByCode(tenantCode);
    return this.officeLinkLocationsForTenant(tenant.id, tenant.code);
  }

  /** Prefer pairing-session tenant over query tenantCode (config may say demo). */
  async officeLinkLocationsForTenant(tenantId: string, tenantCode?: string) {
    const rows = await this.prisma.location.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        code: true,
        name: true,
        address: true,
        timezone: true,
      },
      orderBy: { name: 'asc' },
    });
    let code = (tenantCode || '').trim();
    if (!code) {
      const t = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { code: true },
      });
      code = t?.code || '';
    }
    return { ok: true, tenantCode: code, locations: rows };
  }

  async createPairingToken(
    tenantId: string,
    createdById: string,
    ttlSec?: number,
  ) {
    const defaultTtl = Number(
      this.config.get<string>('PAIRING_TOKEN_TTL_SEC') ?? '900',
    );
    const ttl =
      typeof ttlSec === 'number' && ttlSec > 0
        ? Math.min(ttlSec, 3600)
        : Number.isFinite(defaultTtl) && defaultTtl > 0
          ? defaultTtl
          : 900;
    const token = randomBytes(32).toString('hex');
    const pairingTokenHash = createHash('sha256')
      .update(token, 'utf8')
      .digest('hex');
    const expiresAt = new Date(Date.now() + ttl * 1000);
    const session = await this.prisma.deviceProvisionSession.create({
      data: {
        tenantId,
        createdById,
        status: 'scanning',
        step: 'awaiting_client',
        percent: 0,
        pairingTokenHash,
        expiresAt,
      },
    });
    const qrPayload = JSON.stringify({
      v: 1,
      token,
      sessionId: session.id,
      expiresAt: expiresAt.toISOString(),
    });
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      sessionId: session.id,
      qrPayload,
    };
  }

  listProvisionSessions(tenantId: string) {
    return this.prisma.deviceProvisionSession.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        status: true,
        step: true,
        percent: true,
        host: true,
        serial: true,
        deviceId: true,
        expiresAt: true,
        meta: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async clearProvisionSessions(tenantId: string) {
    const result = await this.prisma.deviceProvisionSession.deleteMany({
      where: { tenantId },
    });
    return { ok: true, deleted: result.count };
  }

  getOfficeLinkDownload() {
    const url = (this.config.get<string>('OFFICE_LINK_DOWNLOAD_URL') ?? '').trim();
    const version =
      (this.config.get<string>('OFFICE_LINK_VERSION') ?? '').trim() || null;
    if (!url) {
      return { url: null, version, message: 'OFFICE_LINK_DOWNLOAD_URL sozlanmagan' };
    }
    return { url, version };
  }

  /** In-memory cache for the base portable zip (shared across tenants). */
  private officeLinkBaseZipCache: {
    buf: Buffer;
    source: string;
    loadedAt: number;
  } | null = null;

  private officeLinkSetupCache: {
    buf: Buffer;
    source: string;
    loadedAt: number;
  } | null = null;

  private officeLinkApkCache: {
    buf: Buffer;
    source: string;
    loadedAt: number;
  } | null = null;

  private officeLinkAssetDirs(): string[] {
    const cwd = process.cwd();
    return [
      path.resolve(cwd, 'assets/office-link'),
      path.resolve(cwd, 'apps/api/assets/office-link'),
      path.resolve(__dirname, '../../assets/office-link'),
    ];
  }

  private officeLinkSetupCandidates(): string[] {
    const fromEnv = (this.config.get<string>('OFFICE_LINK_SETUP_EXE') ?? '').trim();
    return [
      fromEnv,
      ...this.officeLinkAssetDirs().map((d) =>
        path.join(d, 'HRHUB-Link-Setup.exe'),
      ),
    ].filter(Boolean);
  }

  private officeLinkApkCandidates(): string[] {
    const fromEnv = (this.config.get<string>('OFFICE_LINK_ANDROID_APK') ?? '').trim();
    return [
      fromEnv,
      ...this.officeLinkAssetDirs().map((d) =>
        path.join(d, 'HRHUB-Link-Android.apk'),
      ),
    ].filter(Boolean);
  }

  private officeLinkBaseZipCandidates(): string[] {
    const fromEnv = (this.config.get<string>('OFFICE_LINK_BASE_ZIP') ?? '').trim();
    return [
      fromEnv,
      ...this.officeLinkAssetDirs().map((d) =>
        path.join(d, 'HRHUB-Link-portable.zip'),
      ),
    ].filter(Boolean);
  }

  private hasOfficeLinkSetupSource(): boolean {
    return this.officeLinkSetupCandidates().some((p) => existsSync(p));
  }

  private hasOfficeLinkApkSource(): boolean {
    return this.officeLinkApkCandidates().some((p) => existsSync(p));
  }

  private hasOfficeLinkBaseZipSource(): boolean {
    if (this.hasOfficeLinkSetupSource()) return true;
    if (this.officeLinkBaseZipCandidates().some((p) => existsSync(p))) return true;
    return Boolean((this.config.get<string>('OFFICE_LINK_DOWNLOAD_URL') ?? '').trim());
  }

  async loadOfficeLinkAndroidApk(): Promise<{
    buf: Buffer;
    source: string;
  } | null> {
    const ttlMs = 60 * 60 * 1000;
    const cached = this.officeLinkApkCache;
    if (cached && Date.now() - cached.loadedAt < ttlMs) {
      return { buf: cached.buf, source: cached.source };
    }
    for (const p of this.officeLinkApkCandidates()) {
      if (!existsSync(p)) continue;
      const buf = await readFile(p);
      // APK is a zip; reject tiny/corrupt placeholders.
      if (buf.length < 100_000) continue;
      this.officeLinkApkCache = { buf, source: p, loadedAt: Date.now() };
      this.logger.log(`Office-link Android APK loaded (${buf.length} bytes)`);
      return { buf, source: p };
    }
    return null;
  }

  private async loadOfficeLinkSetupExe(): Promise<{
    buf: Buffer;
    source: string;
  } | null> {
    const ttlMs = 60 * 60 * 1000;
    const cached = this.officeLinkSetupCache;
    if (cached && Date.now() - cached.loadedAt < ttlMs) {
      return { buf: cached.buf, source: cached.source };
    }
    for (const p of this.officeLinkSetupCandidates()) {
      if (!existsSync(p)) continue;
      const buf = await readFile(p);
      if (buf.length < 1000) continue;
      this.officeLinkSetupCache = { buf, source: p, loadedAt: Date.now() };
      this.logger.log(`Office-link Setup.exe loaded (${buf.length} bytes)`);
      return { buf, source: p };
    }
    return null;
  }

  private async loadOfficeLinkBaseZip(): Promise<{
    buf: Buffer;
    source: string;
  } | null> {
    const ttlMs = 60 * 60 * 1000;
    const cached = this.officeLinkBaseZipCache;
    if (cached && Date.now() - cached.loadedAt < ttlMs) {
      return { buf: cached.buf, source: cached.source };
    }

    for (const p of this.officeLinkBaseZipCandidates()) {
      if (!existsSync(p)) continue;
      const buf = await readFile(p);
      this.officeLinkBaseZipCache = {
        buf,
        source: p,
        loadedAt: Date.now(),
      };
      this.logger.log(`Office-link base zip loaded from file (${buf.length} bytes)`);
      return { buf, source: p };
    }

    const url = (this.config.get<string>('OFFICE_LINK_DOWNLOAD_URL') ?? '').trim();
    if (!url) return null;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        this.logger.warn(
          `Office-link base zip fetch failed: ${res.status} ${url}`,
        );
        return null;
      }
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      if (buf.length < 1000 || buf.readUInt32LE(0) !== 0x04034b50) {
        this.logger.warn('Office-link DOWNLOAD_URL did not return a ZIP');
        return null;
      }
      this.officeLinkBaseZipCache = {
        buf,
        source: url,
        loadedAt: Date.now(),
      };
      this.logger.log(
        `Office-link base zip fetched from URL (${buf.length} bytes)`,
      );
      return { buf, source: url };
    } catch (e) {
      this.logger.warn(
        `Office-link base zip fetch error: ${e instanceof Error ? e.message : e}`,
      );
      return null;
    }
  }

  private officeLinkBindSecret(): string {
    const fromEnv =
      (this.config.get<string>('OFFICE_LINK_BIND_SECRET') ?? '').trim() ||
      (this.config.get<string>('JWT_SECRET') ?? '').trim();
    if (fromEnv) return fromEnv;
    const isProd =
      (process.env.NODE_ENV ?? '').toLowerCase() === 'production';
    if (isProd) {
      throw new Error(
        'OFFICE_LINK_BIND_SECRET (or JWT_SECRET) required in production',
      );
    }
    // Lab-only fallback — never used when NODE_ENV=production.
    return 'hrhub-office-link-bind-dev-secret!!';
  }

  private resolvePublicApiUrl(reqHost?: string | null): string {
    const fromEnv = (
      this.config.get<string>('API_PUBLIC_URL') ||
      this.config.get<string>('PUBLIC_API_URL') ||
      ''
    )
      .trim()
      .replace(/\/$/, '');
    if (fromEnv) return fromEnv;
    const railway =
      this.config.get<string>('RAILWAY_PUBLIC_DOMAIN') ||
      this.config.get<string>('RAILWAY_STATIC_URL') ||
      '';
    if (railway) {
      return `https://${String(railway).replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
    }
    if (reqHost) {
      const host = String(reqHost).split(',')[0].trim();
      if (host) return `https://${host.replace(/^https?:\/\//, '')}`;
    }
    const port = this.config.get<string>('API_PORT') || '3002';
    return `http://localhost:${port}`;
  }

  private resolvePublicWebUrl(): string {
    const fromEnv = (
      this.config.get<string>('WEB_PUBLIC_URL') ||
      this.config.get<string>('PUBLIC_WEB_URL') ||
      ''
    )
      .trim()
      .replace(/\/$/, '');
    if (fromEnv) return fromEnv;
    const cors = (this.config.get<string>('CORS_ORIGIN') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (cors[0] && cors[0] !== '*') return cors[0].replace(/\/$/, '');
    return 'http://localhost:3001';
  }

  async buildOfficeLinkBind(
    tenantId: string,
    opts?: { reqHost?: string | null },
  ) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { id: true, code: true, name: true },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');
    const download = this.getOfficeLinkDownload();
    const setupAvailable = this.hasOfficeLinkSetupSource();
    const fullPackageAvailable =
      setupAvailable || this.hasOfficeLinkBaseZipSource();
    const payload: OfficeLinkBindPayload = {
      v: 1,
      apiUrl: this.resolvePublicApiUrl(opts?.reqHost),
      webUrl: this.resolvePublicWebUrl(),
      tenantCode: tenant.code,
      tenantName: tenant.name,
      issuedAt: new Date().toISOString(),
      installerUrl: download.url,
      version: download.version,
    };
    const signed = signOfficeLinkBind(payload, this.officeLinkBindSecret());
    return {
      ...payload,
      connectionToken: encodeConnectionHrhub(signed),
      signed,
      installerAvailable: Boolean(download.url) || setupAvailable,
      fullPackageAvailable,
      setupAvailable,
      androidApkAvailable: this.hasOfficeLinkApkSource(),
    };
  }

  /**
   * Preferred: single Windows Setup.exe (normal app installer).
   * Fallback: portable zip or config-only zip if Setup.exe is missing.
   */
  async buildOfficeLinkBoundDownload(
    tenantId: string,
    opts?: { reqHost?: string | null },
  ) {
    const bind = await this.buildOfficeLinkBind(tenantId, opts);
    const configJson = {
      apiUrl: bind.apiUrl,
      webUrl: bind.webUrl,
      tenantCode: bind.tenantCode,
      tenantName: bind.tenantName,
      boundAt: bind.issuedAt,
      version: bind.version,
      recoveryEmail: '',
    };
    const configText = `${JSON.stringify(configJson, null, 2)}\n`;
    const connectionText = `${bind.connectionToken}\n`;
    const safeTenant = bind.tenantCode.replace(/[^a-zA-Z0-9_-]+/g, '_');

    const setup = await this.loadOfficeLinkSetupExe();
    if (setup) {
      return {
        body: setup.buf,
        filename: `Worklyn-Link-${safeTenant}-Setup.exe`,
        contentType: 'application/vnd.microsoft.portable-executable',
        bind,
        mode: 'setup' as const,
      };
    }

    const fullReadme = [
      'Worklyn Link — ushbu webga bog‘langan TO‘LIQ ilova',
      '================================================',
      '',
      `Web:    ${bind.webUrl}`,
      `API:    ${bind.apiUrl}`,
      `Tenant: ${bind.tenantCode}${bind.tenantName ? ` (${bind.tenantName})` : ''}`,
      '',
      'Qanday ishlatish:',
      '1) Zipni oching (masalan Desktop\\HRHUB-Link).',
      '2) BOSHLASH.bat ni ishga tushiring (Python va boshqa dastur kerak emas — hammasi paket ichida).',
      '3) Yuqorida shu web / tenant ko‘rinishi kerak.',
      '4) Web → Связь с офисом dan pairing token oling va Ulash qiling.',
      '',
      'Muhim: bu paket faqat shu platformaga tegishli. Boshqa mijoz webiga',
      'ulash uchun o‘sha webdan yangi paketni yuklab oling.',
      '',
    ].join('\n');

    const base = await this.loadOfficeLinkBaseZip();
    if (base) {
      const zip = await injectBoundConfigIntoPortableZip(base.buf, {
        configJson: configText,
        connectionHrhub: connectionText,
        readme: fullReadme,
      });
      return {
        body: zip,
        filename: `Worklyn-Link-${safeTenant}-portable.zip`,
        contentType: 'application/zip',
        bind,
        mode: 'full' as const,
      };
    }

    const configOnlyReadme = [
      'Worklyn Link — ushbu webga bog‘langan ulanish to‘plami',
      '====================================================',
      '',
      `Web:    ${bind.webUrl}`,
      `API:    ${bind.apiUrl}`,
      `Tenant: ${bind.tenantCode}${bind.tenantName ? ` (${bind.tenantName})` : ''}`,
      '',
      'DIQQAT: to‘liq ilova paketi serverda sozlanmagan.',
      'Shu zip faqat config.json + connection.hrhub beradi.',
      'To‘liq dasturni alohida oling yoki admin OFFICE_LINK_DOWNLOAD_URL /',
      'OFFICE_LINK_BASE_ZIP ni sozlasin.',
      '',
      'Qanday o‘rnatish:',
      '1) To‘liq dasturni oching, so‘ng config.json va connection.hrhub ni',
      '   dastur papkasiga nusxalang.',
      '2) BOSHLASH.bat ni oching.',
      '3) Web → Связь с офисом dan pairing token oling va Ulash qiling.',
      '',
    ].join('\n');

    const files: Array<{ name: string; content: string }> = [
      { name: 'config.json', content: configText },
      { name: 'connection.hrhub', content: connectionText },
      { name: 'OQISH.txt', content: configOnlyReadme },
    ];
    if (bind.installerUrl) {
      files.push({
        name: 'INSTALLER.url',
        content: `[InternetShortcut]\nURL=${bind.installerUrl}\n`,
      });
      files.push({
        name: 'INSTALLER.txt',
        content: `To‘liq dastur yuklash:\n${bind.installerUrl}\n`,
      });
    }

    const zip = buildStoreZip(files);
    return {
      body: zip,
      filename: `Worklyn-Link-${safeTenant}-bind.zip`,
      contentType: 'application/zip',
      bind,
      mode: 'config-only' as const,
    };
  }

  /** Field credential for GW punch ingest (same as DEVICE_LINK_KEY / PUNCH_INGEST_API_KEY). */
  private fieldLinkKey(): string {
    return (
      (this.config.get<string>('DEVICE_LINK_KEY') ?? '').trim() ||
      (this.config.get<string>('PUNCH_INGEST_API_KEY') ?? '').trim()
    );
  }

  async createOrRefreshProvisionSession(
    pairing: PairingAuthContext,
    dto: CreateProvisionSessionDto,
  ) {
    const meta =
      dto.meta !== undefined
        ? (dto.meta as Prisma.InputJsonValue)
        : undefined;
    const session = await this.prisma.deviceProvisionSession.update({
      where: { id: pairing.sessionId },
      data: {
        status: 'scanning',
        step: 'session_bound',
        percent: 5,
        ...(dto.host !== undefined ? { host: dto.host } : {}),
        ...(dto.serial !== undefined ? { serial: dto.serial } : {}),
        ...(meta !== undefined ? { meta } : {}),
      },
    });
    // Hand field link key to client over pairing channel (HTTPS + short TTL).
    // Operator never sees ADMIN-PAROL; GW still needs the punch key locally.
    const linkKey = this.fieldLinkKey() || undefined;
    return {
      ok: true,
      sessionId: session.id,
      status: session.status,
      step: session.step,
      percent: session.percent,
      expiresAt: pairing.expiresAt?.toISOString() ?? null,
      ...(linkKey ? { linkKey } : {}),
    };
  }

  /**
   * Office-link polls this while waiting for Web «Подтвердить привязку».
   * Returns sealed/pending without vault passwords.
   */
  async getProvisionSession(
    pairing: PairingAuthContext,
    sessionId: string,
  ) {
    const session = await this.prisma.deviceProvisionSession.findFirst({
      where: { id: sessionId, tenantId: pairing.tenantId },
      select: {
        id: true,
        status: true,
        step: true,
        percent: true,
        host: true,
        serial: true,
        deviceId: true,
        meta: true,
        updatedAt: true,
      },
    });
    if (!session) throw new NotFoundException('Provision session not found');

    const meta = this.asMeta(session.meta);
    let pendingAdminConfirm = meta.pendingAdminConfirm === true;
    let sealed = false;
    let deviceStatus: string | null = null;
    let deviceName: string | null = null;

    if (session.deviceId) {
      const device = await this.prisma.device.findFirst({
        where: { id: session.deviceId, tenantId: pairing.tenantId },
        select: { name: true, status: true, meta: true },
      });
      if (device) {
        deviceStatus = device.status;
        deviceName = device.name;
        const dMeta = this.asMeta(device.meta);
        const auth =
          dMeta.auth && typeof dMeta.auth === 'object' && !Array.isArray(dMeta.auth)
            ? (dMeta.auth as Record<string, unknown>)
            : {};
        if (auth.pendingAdminConfirm === true) pendingAdminConfirm = true;
        if (auth.pendingAdminConfirm === false) pendingAdminConfirm = false;
        sealed =
          auth.ownedByPlatform === true &&
          auth.pendingAdminConfirm !== true &&
          Boolean(auth.linkSealedAt);
      }
    }

    if (
      session.status === 'linked' &&
      (session.step === 'sealed' || session.percent >= 100)
    ) {
      sealed = true;
      pendingAdminConfirm = false;
    }

    return {
      ok: true,
      sessionId: session.id,
      status: session.status,
      step: session.step,
      percent: session.percent,
      host: session.host,
      serial: session.serial,
      deviceId: session.deviceId,
      deviceName,
      deviceStatus,
      pendingAdminConfirm,
      sealed,
      message: typeof meta.message === 'string' ? meta.message : null,
      updatedAt: session.updatedAt.toISOString(),
    };
  }

  async patchProvisionProgress(
    pairing: PairingAuthContext,
    sessionId: string,
    dto: PatchProvisionProgressDto,
  ) {
    const existing = await this.prisma.deviceProvisionSession.findFirst({
      where: { id: sessionId, tenantId: pairing.tenantId },
    });
    if (!existing) throw new NotFoundException('Provision session not found');

    const prevMeta = this.asMeta(existing.meta);
    const nextMeta: Record<string, unknown> = { ...prevMeta };
    if (dto.message !== undefined) nextMeta.message = dto.message;

    const session = await this.prisma.deviceProvisionSession.update({
      where: { id: sessionId },
      data: {
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.step !== undefined ? { step: dto.step } : {}),
        ...(dto.percent !== undefined ? { percent: dto.percent } : {}),
        ...(dto.host !== undefined ? { host: dto.host } : {}),
        ...(dto.serial !== undefined ? { serial: dto.serial } : {}),
        ...(dto.deviceId !== undefined ? { deviceId: dto.deviceId } : {}),
        meta: nextMeta as Prisma.InputJsonValue,
      },
    });
    return {
      ok: true,
      sessionId: session.id,
      status: session.status,
      step: session.step,
      percent: session.percent,
    };
  }

  async recordDeviceDetect(
    pairing: PairingAuthContext,
    dto: DetectDeviceStateDto,
  ) {
    const state = dto.state ?? 'configured';
    const prev = await this.prisma.deviceProvisionSession.findFirst({
      where: { id: pairing.sessionId, tenantId: pairing.tenantId },
    });
    if (!prev) throw new NotFoundException('Provision session not found');
    const prevMeta = this.asMeta(prev.meta);
    const meta = {
      ...prevMeta,
      detect: {
        state,
        host: dto.host ?? null,
        port: dto.port ?? null,
        ...(dto.meta ?? {}),
        at: new Date().toISOString(),
      },
    };
    await this.prisma.deviceProvisionSession.update({
      where: { id: pairing.sessionId },
      data: {
        status: 'configuring',
        step: `detect_${state}`,
        percent: 15,
        ...(dto.host !== undefined ? { host: dto.host } : {}),
        meta: meta as Prisma.InputJsonValue,
      },
    });
    return { ok: true, state, sessionId: pairing.sessionId };
  }

  async officeLinkSetDevicePassword(
    pairing: PairingAuthContext,
    dto: OfficeLinkDevicePasswordDto,
  ) {
    const device = await this.prisma.device.findFirst({
      where: { id: dto.deviceId, tenantId: pairing.tenantId },
    });
    if (!device) throw new NotFoundException('Device not found');

    const meta = this.asMeta(device.meta);
    const prevAuth =
      meta.auth && typeof meta.auth === 'object' && !Array.isArray(meta.auth)
        ? { ...(meta.auth as Record<string, unknown>) }
        : {};
    meta.auth = {
      ...prevAuth,
      passwordOutOfSync: false,
      provisionedAt: new Date().toISOString(),
    };

    await this.prisma.device.update({
      where: { id: device.id },
      data: {
        ...(dto.username ? { username: dto.username } : {}),
        meta: meta as Prisma.InputJsonValue,
      },
    });
    await this.persistDevicePassword(
      pairing.tenantId,
      device.id,
      dto.password,
      pairing.createdById ?? null,
    );
    await this.credentialAudit.record(pairing.tenantId, device.id, 'vault_write', {
      userId: pairing.createdById ?? null,
    });

    if (dto.provisionSessionId || pairing.sessionId) {
      const sid = dto.provisionSessionId || pairing.sessionId;
      await this.prisma.deviceProvisionSession.updateMany({
        where: { id: sid, tenantId: pairing.tenantId },
        data: {
          deviceId: device.id,
          step: 'password_stored',
          percent: 70,
          ...(dto.host ? { host: dto.host } : {}),
          ...(dto.serial ? { serial: dto.serial } : {}),
        },
      });
    }

    return { ok: true, deviceId: device.id };
  }

  listDeviceCredentialAudits(
    tenantId: string,
    deviceId: string,
    limit?: number,
  ) {
    return this.credentialAudit.listForDevice(tenantId, deviceId, limit);
  }

  // --- Schedules ---
  listSchedules(tenantId: string, mode?: string) {
    if (mode === 'rosters') {
      return this.prisma.workSchedule.findMany({
        where: { tenantId },
        include: {
          employees: {
            select: { id: true, firstName: true, lastName: true, tabNumber: true },
            orderBy: { lastName: 'asc' },
          },
          _count: { select: { employees: true } },
        },
        orderBy: { name: 'asc' },
      });
    }
    return this.prisma.workSchedule.findMany({
      where: { tenantId },
      include: { _count: { select: { employees: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async getSchedule(tenantId: string, id: string) {
    const row = await this.prisma.workSchedule.findFirst({
      where: { id, tenantId },
      include: { _count: { select: { employees: true } } },
    });
    if (!row) throw new NotFoundException('Schedule not found');
    return row;
  }

  private resolveKind(raw?: string | null): WorkScheduleKind {
    if (raw && isScheduleKind(raw)) return raw as WorkScheduleKind;
    return WorkScheduleKind.ordinary;
  }

  createSchedule(tenantId: string, dto: CreateScheduleDto) {
    const kind = this.resolveKind(dto.kind);
    const year =
      typeof dto.settings?.year === 'number'
        ? dto.settings.year
        : new Date().getFullYear();
    const settings = mergeScheduleSettings({
      year,
      yearGrid: emptyYearGrid(year, kind as ScheduleKind),
      ...(kind === 'hourly' || kind === 'multi_shift'
        ? { maxWorkdayDuration: kind === 'multi_shift' ? '24:00' : '12:00' }
        : {}),
      ...(dto.settings ?? {}),
    });
    const code =
      (dto.code || '').trim() ||
      `SCH-${kind.slice(0, 3).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    return this.prisma.workSchedule.create({
      data: {
        tenantId,
        code,
        name: dto.name,
        kind,
        startTime: dto.startTime ?? '09:00',
        endTime: dto.endTime ?? '18:00',
        graceMinutes: dto.graceMinutes ?? 15,
        isActive: dto.isActive ?? true,
        settings: settings as Prisma.InputJsonValue,
      },
    });
  }

  async updateSchedule(
    tenantId: string,
    id: string,
    dto: {
      name?: string;
      code?: string;
      startTime?: string;
      endTime?: string;
      graceMinutes?: number;
      isActive?: boolean;
      kind?: string;
      settings?: ScheduleSettings | Record<string, unknown>;
    },
  ) {
    const row = await this.prisma.workSchedule.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Schedule not found');
    const nextSettings =
      dto.settings !== undefined
        ? (mergeScheduleSettings(row.settings, dto.settings as ScheduleSettings) as Prisma.InputJsonValue)
        : undefined;
    return this.prisma.workSchedule.update({
      where: { id },
      data: {
        name: dto.name,
        code: dto.code,
        startTime: dto.startTime,
        endTime: dto.endTime,
        graceMinutes: dto.graceMinutes,
        isActive: dto.isActive,
        ...(dto.kind ? { kind: this.resolveKind(dto.kind) } : {}),
        ...(nextSettings !== undefined ? { settings: nextSettings } : {}),
      },
      include: { _count: { select: { employees: true } } },
    });
  }

  async deleteSchedule(tenantId: string, id: string) {
    const row = await this.prisma.workSchedule.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Schedule not found');
    await this.prisma.employee.updateMany({
      where: { tenantId, scheduleId: id },
      data: { scheduleId: null },
    });
    await this.prisma.workSchedule.delete({ where: { id } });
    return { ok: true };
  }

  async fillScheduleYear(
    tenantId: string,
    id: string,
    opts?: { year?: number; weekPattern?: WeekPattern; dayNormHours?: number },
  ) {
    const row = await this.prisma.workSchedule.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Schedule not found');
    const s = mergeScheduleSettings(row.settings, {
      year: opts?.year,
      weekPattern: opts?.weekPattern,
      dayNormHours: opts?.dayNormHours,
    });
    const y = opts?.year ?? s.year ?? new Date().getFullYear();
    const pattern = (opts?.weekPattern ?? s.weekPattern ?? '6/1') as WeekPattern;
    const norm = opts?.dayNormHours ?? s.dayNormHours ?? 8;
    const kind = (row.kind as ScheduleKind) || 'ordinary';
    const yearGrid = buildYearGrid(y, pattern, norm, kind);
    const settings = mergeScheduleSettings(row.settings, {
      year: y,
      yearGrid,
      weekPattern: pattern,
      dayNormHours: norm,
    });
    return this.prisma.workSchedule.update({
      where: { id },
      data: { settings: settings as Prisma.InputJsonValue },
    });
  }

  async assignSchedule(tenantId: string, scheduleId: string, employeeId: string) {
    const schedule = await this.prisma.workSchedule.findFirst({
      where: { id: scheduleId, tenantId },
    });
    if (!schedule) throw new NotFoundException('Schedule not found');
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenantId },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    return this.prisma.employee.update({
      where: { id: employeeId },
      data: { scheduleId },
      include: { schedule: true },
    });
  }

  // --- Production calendars ---
  listProductionCalendars(tenantId: string) {
    return this.prisma.productionCalendar.findMany({
      where: { tenantId },
      include: { _count: { select: { days: true } } },
      orderBy: [{ year: 'desc' }, { name: 'asc' }],
    });
  }

  async getProductionCalendar(tenantId: string, id: string) {
    const row = await this.prisma.productionCalendar.findFirst({
      where: { id, tenantId },
      include: { days: { orderBy: { day: 'asc' } } },
    });
    if (!row) throw new NotFoundException('Production calendar not found');
    return row;
  }

  private parseDayType(raw?: string): ProdCalendarDayType {
    const map: Record<string, ProdCalendarDayType> = {
      holiday: ProdCalendarDayType.holiday,
      day_off: ProdCalendarDayType.day_off,
      transfer: ProdCalendarDayType.transfer,
      short_day: ProdCalendarDayType.short_day,
      workday: ProdCalendarDayType.workday,
      праздник: ProdCalendarDayType.holiday,
      выходной: ProdCalendarDayType.day_off,
      перенос: ProdCalendarDayType.transfer,
    };
    if (raw && map[raw]) return map[raw];
    return ProdCalendarDayType.holiday;
  }

  private async replaceCalendarDays(
    calendarId: string,
    days?: CreateProductionCalendarDto['days'],
  ) {
    if (days === undefined) return;
    await this.prisma.productionCalendarDay.deleteMany({ where: { calendarId } });
    if (!days.length) return;
    await this.prisma.productionCalendarDay.createMany({
      data: days.map((d) => ({
        calendarId,
        day: new Date(d.day),
        dayType: this.parseDayType(d.dayType),
        name: d.name || null,
        replacementDay: d.replacementDay ? new Date(d.replacementDay) : null,
        hours: d.hours != null ? d.hours : null,
      })),
    });
  }

  computeCalendarTotals(
    year: number,
    weekendDays: number[],
    holidays: { day: Date; dayType: ProdCalendarDayType; hours?: number | null }[],
    dailyAttendance = '08:00',
  ) {
    const weekend = new Set(weekendDays);
    const toKey = (dt: Date) =>
      `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    const holidayMap = new Map(holidays.map((h) => [toKey(h.day), h]));
    const { h: attH, m: attM } = parseHm(dailyAttendance);
    const dayHours = attH + attM / 60;
    let workDays = 0;
    let dayOffs = 0;
    let holidayCount = 0;
    let shortDays = 0;
    let workHours = 0;
    const byMonth: { month: number; workDays: number; workHours: number }[] = [];

    for (let mi = 0; mi < 12; mi++) {
      let mDays = 0;
      let mHours = 0;
      const dim = new Date(year, mi + 1, 0).getDate();
      for (let d = 1; d <= dim; d++) {
        const key = `${year}-${String(mi + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const dt = new Date(year, mi, d);
        const special = holidayMap.get(key);
        const wd = dt.getDay();
        if (special) {
          if (special.dayType === ProdCalendarDayType.holiday) {
            holidayCount += 1;
            dayOffs += 1;
          } else if (special.dayType === ProdCalendarDayType.day_off) {
            dayOffs += 1;
          } else if (special.dayType === ProdCalendarDayType.short_day) {
            shortDays += 1;
            workDays += 1;
            mDays += 1;
            const hrs =
              special.hours != null ? Number(special.hours) : Math.max(0, dayHours - 1);
            workHours += hrs;
            mHours += hrs;
          } else if (special.dayType === ProdCalendarDayType.workday) {
            workDays += 1;
            mDays += 1;
            workHours += dayHours;
            mHours += dayHours;
          } else if (special.dayType === ProdCalendarDayType.transfer) {
            dayOffs += 1;
          }
        } else if (weekend.has(wd)) {
          dayOffs += 1;
        } else {
          workDays += 1;
          mDays += 1;
          workHours += dayHours;
          mHours += dayHours;
        }
      }
      byMonth.push({
        month: mi + 1,
        workDays: mDays,
        workHours: Math.round(mHours * 100) / 100,
      });
    }

    return {
      workDays,
      dayOffs,
      holidays: holidayCount,
      shortDays,
      workHours: Math.round(workHours * 100) / 100,
      byMonth,
    };
  }

  async createProductionCalendar(tenantId: string, dto: CreateProductionCalendarDto) {
    const code =
      (dto.code || '').trim() ||
      `PC-${dto.year}-${Date.now().toString(36).toUpperCase()}`;
    const weekendDays = dto.weekendDays?.length ? dto.weekendDays : [0, 6];
    const row = await this.prisma.productionCalendar.create({
      data: {
        tenantId,
        code,
        name: dto.name,
        year: dto.year,
        weekendDays: weekendDays as Prisma.InputJsonValue,
        preHolidayHours: dto.preHolidayHours,
        holidayHours: dto.holidayHours,
        dailyAttendance: dto.dailyAttendance ?? '08:00',
        monthlyLimit: dto.monthlyLimit ?? false,
        dailyLimit: dto.dailyLimit ?? false,
        isActive: dto.isActive !== false,
      },
    });
    await this.replaceCalendarDays(row.id, dto.days);
    return this.recalculateProductionCalendar(tenantId, row.id);
  }

  async updateProductionCalendar(
    tenantId: string,
    id: string,
    dto: UpdateProductionCalendarDto,
  ) {
    const row = await this.prisma.productionCalendar.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException('Production calendar not found');
    await this.prisma.productionCalendar.update({
      where: { id },
      data: {
        name: dto.name,
        code: dto.code,
        year: dto.year,
        ...(dto.weekendDays
          ? { weekendDays: dto.weekendDays as Prisma.InputJsonValue }
          : {}),
        preHolidayHours: dto.preHolidayHours,
        holidayHours: dto.holidayHours,
        dailyAttendance: dto.dailyAttendance,
        monthlyLimit: dto.monthlyLimit,
        dailyLimit: dto.dailyLimit,
        isActive: dto.isActive,
      },
    });
    if (dto.days !== undefined) await this.replaceCalendarDays(id, dto.days);
    return this.recalculateProductionCalendar(tenantId, id);
  }

  async deleteProductionCalendar(tenantId: string, id: string) {
    const row = await this.prisma.productionCalendar.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException('Production calendar not found');
    await this.prisma.productionCalendar.delete({ where: { id } });
    return { ok: true };
  }

  async recalculateProductionCalendar(tenantId: string, id: string) {
    const row = await this.prisma.productionCalendar.findFirst({
      where: { id, tenantId },
      include: { days: true },
    });
    if (!row) throw new NotFoundException('Production calendar not found');
    const weekendDays = Array.isArray(row.weekendDays)
      ? (row.weekendDays as number[])
      : [0, 6];
    const totals = this.computeCalendarTotals(
      row.year,
      weekendDays,
      row.days.map((d) => ({
        day: d.day,
        dayType: d.dayType,
        hours: d.hours != null ? Number(d.hours) : null,
      })),
      row.dailyAttendance,
    );
    return this.prisma.productionCalendar.update({
      where: { id },
      data: { totals: totals as Prisma.InputJsonValue },
      include: { days: { orderBy: { day: 'asc' } } },
    });
  }

  // --- QR codes ---
  listQrCodes(tenantId: string) {
    return this.prisma.qrCode.findMany({
      where: { tenantId },
      include: { location: { select: { id: true, name: true, code: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  createQrCode(tenantId: string, dto: CreateQrCodeDto) {
    const code =
      dto.code ||
      `QR-${Math.random().toString(36).slice(2, 8).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    return this.prisma.qrCode.create({
      data: {
        tenantId,
        code,
        label: dto.label,
        locationId: dto.locationId,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      },
      include: { location: true },
    });
  }

  async updateQrCode(
    tenantId: string,
    id: string,
    dto: { label?: string; locationId?: string; isActive?: boolean },
  ) {
    const row = await this.prisma.qrCode.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('QR not found');
    return this.prisma.qrCode.update({
      where: { id },
      data: {
        label: dto.label,
        locationId: dto.locationId,
        isActive: dto.isActive,
      },
      include: { location: { select: { id: true, name: true, code: true } } },
    });
  }

  async punchQr(tenantId: string, dto: QrPunchDto) {
    const qr = await this.prisma.qrCode.findFirst({
      where: { tenantId, code: dto.qrCode, isActive: true },
    });
    if (!qr) throw new BadRequestException('QR kod topilmadi yoki nofaol');
    if (qr.expiresAt && qr.expiresAt < new Date()) {
      throw new BadRequestException('QR kod muddati tugagan');
    }
    return this.ingestPunch({
      tenantId,
      employeeId: dto.employeeId,
      direction: dto.direction,
      occurredAt: new Date().toISOString(),
      source: 'qr',
      raw: { qrCode: dto.qrCode, locationId: qr.locationId },
    });
  }

  /**
   * Nearest active geofence to a point. With `locationId` only that location
   * is considered. Returns null when no location has coordinates.
   */
  async resolveGeofence(
    tenantId: string,
    latitude: number,
    longitude: number,
    locationId?: string,
  ) {
    const candidates = await this.prisma.location.findMany({
      where: {
        tenantId,
        ...(locationId ? { id: locationId } : { isActive: true }),
        latitude: { not: null },
        longitude: { not: null },
      },
      select: { id: true, name: true, latitude: true, longitude: true, geoRadiusM: true },
    });

    let best: {
      locationId: string;
      locationName: string;
      distanceM: number;
      radiusM: number;
      inside: boolean;
    } | null = null;
    for (const loc of candidates) {
      if (loc.latitude == null || loc.longitude == null) continue;
      const distanceM = Math.round(
        this.haversineM(latitude, longitude, loc.latitude, loc.longitude),
      );
      const radiusM = loc.geoRadiusM ?? 150;
      const inside = distanceM <= radiusM;
      // Prefer any fence we are inside; otherwise the closest edge.
      const better =
        !best ||
        (inside && !best.inside) ||
        (inside === best.inside && distanceM - radiusM < best.distanceM - best.radiusM);
      if (better) {
        best = { locationId: loc.id, locationName: loc.name, distanceM, radiusM, inside };
      }
    }
    return best;
  }

  async punchGps(tenantId: string, dto: GpsPunchDto) {
    const fence = await this.resolveGeofence(
      tenantId,
      dto.latitude,
      dto.longitude,
      dto.locationId,
    );

    if (!fence) {
      await this.prisma.problemMark.create({
        data: {
          tenantId,
          reason: 'gps_no_geofence',
          payload: dto as unknown as Prisma.InputJsonValue,
        },
      });
      throw new BadRequestException('Lokatsiyada GPS geofence sozlanmagan');
    }

    const comment = (dto.comment ?? '').trim();
    if (!fence.inside && comment.length < GPS_OUTSIDE_COMMENT_MIN) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'GPS_OUTSIDE_COMMENT_REQUIRED',
        message: `Hududdan tashqaridasiz: ${fence.distanceM} m (ruxsat ${fence.radiusM} m). Izoh majburiy.`,
        distanceM: fence.distanceM,
        radiusM: fence.radiusM,
        locationName: fence.locationName,
      });
    }

    const occurredAt = new Date().toISOString();
    const result = await this.ingestPunch({
      tenantId,
      employeeId: dto.employeeId,
      direction: dto.direction,
      occurredAt,
      source: 'gps',
      raw: {
        latitude: dto.latitude,
        longitude: dto.longitude,
        ...(dto.accuracy != null ? { accuracyM: Math.round(dto.accuracy) } : {}),
        distanceM: fence.distanceM,
        radiusM: fence.radiusM,
        locationId: fence.locationId,
        locationName: fence.locationName,
        identificationType: 'GPS',
        deviceType: 'Мобильное приложение',
        outsideGeofence: !fence.inside,
        ...(fence.inside
          ? {}
          : {
              geofenceComment: comment,
              note: `Вне территории (${fence.distanceM} м, радиус ${fence.radiusM} м): ${comment}`,
            }),
      },
    });
    return {
      ...result,
      direction: dto.direction,
      occurredAt,
      outsideGeofence: !fence.inside,
      distanceM: fence.distanceM,
      radiusM: fence.radiusM,
      locationName: fence.locationName,
    };
  }

  /**
   * Phone check-in/out: liveness-verified composite photo report + GPS.
   * The selfie must match the employee's profile photo before anything is stored;
   * the fence is optional — without one the punch is accepted as-is.
   */
  async punchMobile(tenantId: string, dto: PhonePunchInput) {
    const geo = await this.phonePunchFence(tenantId, dto);

    const faceMatch = await this.checkMobileFace(tenantId, dto.employeeId, {
      selfieBase64: dto.selfieBase64,
      reportBase64: dto.photoBase64,
    });
    if (faceMatch.status === 'no_face_selfie') {
      throw new BadRequestException({
        statusCode: 400,
        code: 'FACE_NOT_FOUND',
        message: FACE_NOT_FOUND_MESSAGE,
      });
    }
    if (faceMatch.status === 'mismatch') {
      await this.recordFaceMismatch(tenantId, dto.employeeId, dto.direction, faceMatch, dto.photoBase64);
      throw new ForbiddenException({
        statusCode: 403,
        code: 'FACE_MISMATCH',
        message: FACE_MISMATCH_MESSAGE,
      });
    }

    return this.savePhonePunch(tenantId, dto, geo, {
      source: 'mobile_app',
      identificationType: 'Телефон: лицо + фотоотчёт',
      deviceType: 'Мобильное приложение',
      extra: { faceMatch },
    });
  }

  /**
   * A manager's phone marks one of their subordinates, identified by face on the server.
   * Same fence, photo and storage rules as the employee's own phone punch.
   */
  async punchByManager(
    tenantId: string,
    dto: PhonePunchInput & {
      markedBy: { employeeId: string; name: string };
      faceMatch: Record<string, unknown>;
    },
    geo: PhonePunchFence,
  ) {
    return this.savePhonePunch(tenantId, dto, geo, {
      source: 'manager_kiosk',
      identificationType: 'Телефон руководителя: лицо + фотоотчёт',
      deviceType: `Телефон руководителя: ${dto.markedBy.name}`,
      extra: { markedBy: dto.markedBy, faceMatch: dto.faceMatch },
    });
  }

  /** Fence of a phone punch; outside it a comment is required, without any fence the punch is accepted. */
  async phonePunchFence(
    tenantId: string,
    dto: { latitude: number; longitude: number; comment?: string },
  ): Promise<PhonePunchFence> {
    const fence = await this.resolveGeofence(tenantId, dto.latitude, dto.longitude);
    const outside = fence ? !fence.inside : false;
    const comment = (dto.comment ?? '').trim();
    if (fence && outside && comment.length < GPS_OUTSIDE_COMMENT_MIN) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'GPS_OUTSIDE_COMMENT_REQUIRED',
        message: `Hududdan tashqaridasiz: ${fence.distanceM} m (ruxsat ${fence.radiusM} m). Izoh majburiy.`,
        distanceM: fence.distanceM,
        radiusM: fence.radiusM,
        locationName: fence.locationName,
      });
    }
    return { fence, outside, comment };
  }

  private async savePhonePunch(
    tenantId: string,
    dto: PhonePunchInput,
    { fence, outside, comment }: PhonePunchFence,
    how: { source: string; identificationType: string; deviceType: string; extra: Record<string, unknown> },
  ) {
    const stored = await this.storeCapturePhoto(tenantId, dto.photoBase64, {
      maxEdge: 1600,
      quality: 80,
    });
    if (!stored) {
      throw new BadRequestException('Foto-hisobot saqlanmadi — qayta urinib ko‘ring');
    }

    const occurredAt = new Date().toISOString();
    const result = await this.ingestPunch({
      tenantId,
      employeeId: dto.employeeId,
      direction: dto.direction,
      occurredAt,
      source: how.source,
      raw: {
        latitude: dto.latitude,
        longitude: dto.longitude,
        accuracyM: Math.round(dto.accuracy),
        identificationType: how.identificationType,
        deviceType: how.deviceType,
        requestedDirection: dto.direction,
        photoReport: true,
        photoUrl: stored.url,
        photoKey: stored.key,
        liveness: {
          passed: true,
          steps: dto.liveness.steps,
          ...(dto.liveness.durationMs != null
            ? { durationMs: Math.round(dto.liveness.durationMs) }
            : {}),
        },
        outsideGeofence: outside,
        ...(fence
          ? {
              distanceM: fence.distanceM,
              radiusM: fence.radiusM,
              locationId: fence.locationId,
              locationName: fence.locationName,
            }
          : { geofenceConfigured: false }),
        ...(outside && fence
          ? {
              geofenceComment: comment,
              note: `Вне территории (${fence.distanceM} м, радиус ${fence.radiusM} м): ${comment}`,
            }
          : {}),
        ...(dto.integrity ? { locationIntegrity: dto.integrity } : {}),
        ...how.extra,
      },
    });

    if ((result as { deduped?: boolean }).deduped) {
      await this.storage.deleteObject(stored.key).catch(() => undefined);
      throw new BadRequestException(
        'Oxirgi belgidan beri 1 daqiqa o‘tmadi — birozdan so‘ng qayta urinib ko‘ring',
      );
    }

    return {
      ...result,
      direction: dto.direction,
      occurredAt,
      outsideGeofence: outside,
      distanceM: fence?.distanceM ?? null,
      radiusM: fence?.radiusM ?? null,
      locationName: fence?.locationName ?? null,
      photoUrl: this.storage.mediaUrl(stored.key, stored.url),
    };
  }

  /**
   * Compares the phone selfie with the employee's reference photo. Without a usable
   * reference (no avatar, no face on it) or on an internal error the punch cannot be
   * verified and is let through with that status, so HR sees it on the mark.
   */
  private async checkMobileFace(
    tenantId: string,
    employeeId: string,
    photos: { selfieBase64?: string; reportBase64: string },
  ): Promise<MobileFaceMatch> {
    const threshold = this.faceMatch.threshold;
    const checkedAt = new Date().toISOString();
    try {
      const emp = await this.prisma.employee.findFirst({
        where: { tenantId, id: employeeId },
        select: {
          faceProfile: { select: { photoKey: true, photoUrl: true } },
          person: { select: { photoUrl: true } },
        },
      });
      const ref = await this.loadReferenceFace(emp);
      if (!ref) return { status: 'no_avatar', threshold, checkedAt };
      if (!ref.ok) return { status: 'no_face_avatar', threshold, checkedAt };
      const probe = await this.embedPunchSelfie(photos);
      if (!probe.ok) return { status: 'no_face_selfie', source: probe.source, threshold, checkedAt };
      const score = Math.round(this.faceMatch.similarity(probe.embedding, ref.embedding) * 1000) / 1000;
      return {
        status: score >= threshold ? 'match' : 'mismatch',
        score,
        source: probe.source,
        threshold,
        checkedAt,
      };
    } catch (e) {
      this.logger.warn(
        `face match failed employee=${employeeId}: ${e instanceof Error ? e.message : e}`,
      );
      return { status: 'error', threshold, checkedAt };
    }
  }

  /**
   * The employee's own reference embedding for the phone's instant pre-check. The phone
   * only uses it to fail fast; every punch is still verified here.
   */
  async faceReference(tenantId: string, employeeId: string) {
    const emp = await this.prisma.employee.findFirst({
      where: { tenantId, id: employeeId },
      select: {
        faceProfile: { select: { photoKey: true, photoUrl: true } },
        person: { select: { photoUrl: true } },
      },
    });
    const ref = await this.loadReferenceFace(emp);
    const base = { model: 'sface-2021dec', threshold: this.faceMatch.threshold };
    if (!ref) return { ...base, available: false, reason: 'no_avatar' as const };
    if (!ref.ok) return { ...base, available: false, reason: 'no_face_avatar' as const };
    return {
      ...base,
      available: true,
      embedding: Array.from(ref.embedding, (v) => Math.round(v * 1e5) / 1e5),
    };
  }

  /**
   * The phone's pre-check rejected this selfie. Re-checks it with the full model: a
   * confirmed mismatch is recorded for HR like a rejected punch, anything else lets
   * the employee continue to the photo report (the punch is verified again anyway).
   */
  async verifyFaceAttempt(
    tenantId: string,
    employeeId: string,
    direction: PunchDirection,
    selfieBase64: string,
  ) {
    const faceMatch = await this.checkMobileFace(tenantId, employeeId, {
      selfieBase64,
      reportBase64: selfieBase64,
    });
    if (faceMatch.status === 'mismatch') {
      await this.recordFaceMismatch(tenantId, employeeId, direction, faceMatch, selfieBase64);
      return { status: faceMatch.status, message: FACE_MISMATCH_MESSAGE };
    }
    if (faceMatch.status === 'no_face_selfie') {
      return { status: faceMatch.status, message: FACE_NOT_FOUND_MESSAGE };
    }
    return { status: faceMatch.status };
  }

  /**
   * Keeps the rejected attempt (with its photo report as evidence) and alerts approvers,
   * at most once per employee per 10 minutes.
   */
  private async recordFaceMismatch(
    tenantId: string,
    employeeId: string,
    direction: string,
    faceMatch: MobileFaceMatch,
    reportBase64: string,
  ) {
    try {
      const emp = await this.prisma.employee.findFirst({
        where: { tenantId, id: employeeId },
        select: { firstName: true, lastName: true, tabNumber: true },
      });
      const name = [emp?.lastName, emp?.firstName].filter(Boolean).join(' ') || 'xodim';
      const recent = await this.prisma.problemMark.findFirst({
        where: {
          tenantId,
          reason: 'face_mismatch',
          createdAt: { gte: new Date(Date.now() - 10 * 60_000) },
          payload: { path: ['employeeId'], equals: employeeId },
        },
        select: { id: true },
      });
      const evidence = await this.storeCapturePhoto(tenantId, reportBase64, {
        maxEdge: 1280,
        quality: 75,
      });
      await this.prisma.problemMark.create({
        data: {
          tenantId,
          reason: 'face_mismatch',
          payload: {
            employeeId,
            employeeName: name,
            tabNumber: emp?.tabNumber ?? null,
            deviceType: 'Телефон',
            markType: direction === 'OUT' ? 'Уход' : 'Приход',
            faceMatch,
            photoKey: evidence?.key ?? null,
            photoUrl: evidence?.url ?? null,
          } as unknown as Prisma.InputJsonValue,
        },
      });
      if (!recent) {
        const pct = Math.round(Math.max(0, faceMatch.score ?? 0) * 100);
        await this.notifications.notifyApprovers(tenantId, {
          kind: NotificationKind.alert,
          title: `Begona yuz bilan belgi urinishi: ${name}`,
          body: `Telefon orqali belgi rad etildi — selfi profil rasmiga mos kelmadi (o‘xshashlik ${pct}%).`,
          entity: 'employee',
          entityId: employeeId,
        });
      }
    } catch (e) {
      this.logger.warn(
        `face mismatch record failed employee=${employeeId}: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  async loadReferenceFace(
    emp: {
      faceProfile: { photoKey: string | null; photoUrl: string | null } | null;
      person: { photoUrl: string | null } | null;
    } | null,
  ) {
    const candidates = [
      emp?.faceProfile,
      emp?.person?.photoUrl ? { photoKey: null, photoUrl: emp.person.photoUrl } : null,
    ].filter((c): c is { photoKey: string | null; photoUrl: string | null } =>
      Boolean(c && (c.photoKey || c.photoUrl) && !this.isPlaceholderFacePhoto(c)),
    );
    for (const c of candidates) {
      const key =
        c.photoKey ||
        (c.photoUrl ? this.storageKeyFromUrl(c.photoUrl) : null);
      const cacheKey = key
        ? `key:${key}`
        : `url:${createHash('sha1').update(c.photoUrl ?? '').digest('hex')}`;
      const result = await this.faceMatch.embedCached(cacheKey, async () => {
        const stored = key ? await this.storage.getObjectBuffer(key) : null;
        if (stored?.length) return stored;
        const b64 = await this.resolveFaceBase64(c);
        return b64 ? Buffer.from(b64, 'base64') : null;
      });
      if (result) return result;
    }
    return null;
  }

  /** MinIO key from a signed URL or our own /api/storage/file?key=… proxy URL. */
  private storageKeyFromUrl(url: string): string | null {
    const direct = this.storage.extractKeyFromUrl(url);
    if (direct) return direct;
    try {
      const key = new URL(url, 'http://local').searchParams.get('key');
      return key && this.storage.isSafeKey(key) ? key : null;
    } catch {
      return null;
    }
  }

  /**
   * Prefers the liveness selfie; older app builds send only the photo report, whose
   * top-left inset (≈32% of the width) is the selfie.
   */
  private async embedPunchSelfie(photos: { selfieBase64?: string; reportBase64: string }) {
    if (photos.selfieBase64) {
      const r = await this.faceMatch.embed(Buffer.from(photos.selfieBase64, 'base64'));
      return { ...r, source: 'selfie' as const };
    }
    const report = Buffer.from(photos.reportBase64, 'base64');
    const meta = await sharp(report).metadata();
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (!w || !h) return { ok: false as const, reason: 'bad_image' as const, source: 'report' as const };
    const inset = await sharp(report)
      .extract({ left: 0, top: 0, width: Math.round(w * 0.4), height: Math.min(h, Math.round(w * 0.65)) })
      .jpeg({ quality: 92 })
      .toBuffer();
    const r = await this.faceMatch.embed(inset);
    return { ...r, source: 'report' as const };
  }

  private haversineM(lat1: number, lon1: number, lat2: number, lon2: number) {
    const R = 6371000;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  // --- Marks ---
  async listMarks(
    tenantId: string,
    opts: {
      from?: string;
      to?: string;
      employeeId?: string;
      locationId?: string;
      divisionId?: string;
      markTypes?: string;
      q?: string;
      page?: string | number;
      limit?: string | number;
    } = {},
  ) {
    const where: Prisma.AttendanceMarkWhereInput = { tenantId };
    const idList = (raw?: string) =>
      (raw || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    const employeeIds = idList(opts.employeeId);
    if (employeeIds.length === 1) where.employeeId = employeeIds[0];
    else if (employeeIds.length > 1) where.employeeId = { in: employeeIds };
    const localDay = (value: string, endOfDay: boolean) => {
      const ymd = value.trim().slice(0, 10);
      const bounds = dayBoundsFromYmd(ymd);
      if (bounds) return endOfDay ? bounds.end : bounds.start;
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) return null;
      return endOfDay ? endOfLocalDay(parsed) : startOfLocalDay(parsed);
    };
    if (opts.from || opts.to) {
      where.occurredAt = {};
      if (opts.from) {
        const start = localDay(opts.from, false);
        if (start) where.occurredAt.gte = start;
      }
      if (opts.to) {
        const end = localDay(opts.to, true);
        if (end) where.occurredAt.lte = end;
      }
    }
    const divisionIds = idList(opts.divisionId);
    if (divisionIds.length === 1) {
      where.employee = {
        ...(where.employee as object),
        divisionId: divisionIds[0],
      };
    } else if (divisionIds.length > 1) {
      where.employee = {
        ...(where.employee as object),
        divisionId: { in: divisionIds },
      };
    }
    const locationIds = idList(opts.locationId);
    if (locationIds.length === 1) {
      where.device = { locationId: locationIds[0] };
    } else if (locationIds.length > 1) {
      where.device = { locationId: { in: locationIds } };
    }
    if (opts.q?.trim()) {
      const nameWhere = employeeNameSearchWhere(opts.q);
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
        {
          OR: [
            ...(nameWhere
              ? [{ employee: nameWhere }]
              : []),
            { device: { name: { contains: opts.q.trim(), mode: 'insensitive' } } },
          ],
        },
      ];
    }
    const { page, limit, skip } = parsePagination(opts.page, opts.limit, {
      defaultLimit: 50,
      maxLimit: 500,
    });
    const [total, items] = await Promise.all([
      this.prisma.attendanceMark.count({ where }),
      this.prisma.attendanceMark.findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              middleName: true,
              tabNumber: true,
              phone: true,
              hiredAt: true,
              division: { select: { id: true, name: true } },
              position: { select: { id: true, name: true } },
              faceProfile: { select: { photoUrl: true, photoKey: true } },
            },
          },
          device: {
            select: {
              id: true,
              name: true,
              model: true,
              adapterType: true,
              serialNumber: true,
              location: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                  latitude: true,
                  longitude: true,
                  geoRadiusM: true,
                },
              },
            },
          },
        },
        orderBy: { occurredAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    let mapped = items.map((m) => this.enrichMark(m));
    if (opts.markTypes?.trim()) {
      const allowed = new Set(
        opts.markTypes
          .split(',')
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean),
      );
      if (allowed.size) {
        mapped = mapped.filter((m) => allowed.has(String(m.markType).toLowerCase()));
      }
    }

    // «Примерный уход» photo policy off: strip photos; hide from main Отметки list
    // (employee card / explicit markTypes filter still shows text-only rows).
    const estPolicy = await this.getEstimatedOutPhotoPolicy(tenantId);
    if (!estPolicy.enabled) {
      // Opportunistic cleanup if toggle was off before this fix shipped.
      if (!this.estimatedOutPurgeKickoff.has(tenantId)) {
        this.estimatedOutPurgeKickoff.add(tenantId);
        void this.purgeDisabledEstimatedOutPhotos(tenantId).catch(() => {
          this.estimatedOutPurgeKickoff.delete(tenantId);
        });
      }
      mapped = mapped.map((m) =>
        m.markType === 'estimated_out' && !m.photoReport ? { ...m, photoUrl: null } : m,
      );
      const wantEst =
        Boolean(opts.employeeId) ||
        (opts.markTypes || '')
          .toLowerCase()
          .split(',')
          .map((x) => x.trim())
          .includes('estimated_out');
      if (!wantEst) {
        // Outside-geofence marks and phone photo reports are evidence HR must review — never hide them.
        mapped = mapped.filter(
          (m) => m.markType !== 'estimated_out' || m.outsideGeofence || m.photoReport,
        );
      }
    }

    return pageResult(mapped, total, page, limit);
  }

  async createManualMark(
    tenantId: string,
    dto: {
      employeeId: string;
      occurredAt: string;
      direction?: PunchDirection;
      markType?: string;
      locationId?: string;
      locationName?: string;
      note?: string;
      identificationType?: string;
      deviceType?: string;
      isValid?: boolean;
    },
  ) {
    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, tenantId },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const markType = (dto.markType || 'mark').toLowerCase();
    let direction = dto.direction ?? PunchDirection.AUTO;
    if (!dto.direction) {
      if (markType === 'in' || markType === 'приход' || markType === 'break_in') {
        direction = PunchDirection.IN;
      } else if (
        markType === 'out' ||
        markType === 'уход' ||
        markType === 'break_out'
      ) {
        direction = PunchDirection.OUT;
      } else {
        direction = PunchDirection.AUTO;
      }
    }

    let locationName = dto.locationName ?? null;
    if (dto.locationId && !locationName) {
      const loc = await this.prisma.location.findFirst({
        where: { id: dto.locationId, tenantId },
        select: { name: true },
      });
      locationName = loc?.name ?? null;
    }

    const occurredAt = new Date(dto.occurredAt);
    const mark = await this.prisma.attendanceMark.create({
      data: {
        tenantId,
        employeeId: dto.employeeId,
        direction,
        occurredAt,
        source: 'manual',
        rawPayload: {
          markType,
          locationId: dto.locationId ?? null,
          locationName,
          note: dto.note ?? null,
          identificationType: dto.identificationType ?? 'Ручной ввод',
          deviceType: dto.deviceType ?? 'Ручной',
          isValid: dto.isValid !== false,
          photoUrl: null,
          createdByLabel: 'Admin',
          updatedByLabel: 'Admin',
          changeHistory: [
            {
              at: new Date().toISOString(),
              by: 'Admin',
              event: 'Добавлен',
              occurredAt: occurredAt.toISOString(),
              markType,
              isValid: dto.isValid !== false,
            },
          ],
        } as Prisma.InputJsonValue,
      },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, tabNumber: true },
        },
        device: {
          select: {
            id: true,
            name: true,
            model: true,
            adapterType: true,
            location: { select: { id: true, name: true, code: true } },
          },
        },
      },
    });

    await this.recalcDay(tenantId, dto.employeeId, occurredAt);
    return this.enrichMark(mark);
  }

  async updateMark(
    tenantId: string,
    markId: string,
    dto: {
      isValid?: boolean;
      note?: string;
      markType?: string;
      occurredAt?: string;
    },
  ) {
    const mark = await this.prisma.attendanceMark.findFirst({
      where: { id: markId, tenantId },
    });
    if (!mark) throw new NotFoundException('Mark not found');

    const prevPayload =
      mark.rawPayload &&
      typeof mark.rawPayload === 'object' &&
      !Array.isArray(mark.rawPayload)
        ? { ...(mark.rawPayload as Record<string, unknown>) }
        : {};

    if (dto.isValid !== undefined) prevPayload.isValid = dto.isValid;
    if (dto.note !== undefined) prevPayload.note = dto.note;
    if (dto.markType !== undefined) prevPayload.markType = dto.markType;

    let direction = mark.direction;
    if (dto.markType) {
      const mt = dto.markType.toLowerCase();
      if (mt === 'in' || mt === 'break_in') direction = PunchDirection.IN;
      else if (mt === 'out' || mt === 'break_out') direction = PunchDirection.OUT;
      else direction = PunchDirection.AUTO;
    }

    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : mark.occurredAt;

    const history = Array.isArray(prevPayload.changeHistory)
      ? [...(prevPayload.changeHistory as unknown[])]
      : [];
    const mtLabel = this.normalizeMarkType(
      String(dto.markType || prevPayload.markType || 'mark'),
    ).label;
    history.unshift({
      at: new Date().toISOString(),
      by: 'Admin',
      event:
        dto.isValid === false
          ? 'Сделана недействительной'
          : dto.isValid === true
            ? 'Сделана действительной'
            : dto.markType
              ? 'Рзменён тип'
              : 'Рзменена',
      occurredAt: occurredAt.toISOString(),
      markType: dto.markType || prevPayload.markType || 'mark',
      markTypeLabel: mtLabel,
      isValid: prevPayload.isValid !== false,
    });
    prevPayload.changeHistory = history.slice(0, 100);
    prevPayload.updatedByLabel = 'Admin';

    const updated = await this.prisma.attendanceMark.update({
      where: { id: markId },
      data: {
        direction,
        occurredAt,
        rawPayload: prevPayload as Prisma.InputJsonValue,
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            middleName: true,
            tabNumber: true,
            faceProfile: { select: { photoUrl: true, photoKey: true } },
          },
        },
        device: {
          select: {
            id: true,
            name: true,
            model: true,
            adapterType: true,
            serialNumber: true,
            location: {
              select: {
                id: true,
                name: true,
                code: true,
                latitude: true,
                longitude: true,
                geoRadiusM: true,
              },
            },
          },
        },
      },
    });

    if (mark.employeeId) {
      await this.recalcDay(tenantId, mark.employeeId, occurredAt);
      if (dto.occurredAt) {
        await this.recalcDay(tenantId, mark.employeeId, mark.occurredAt);
      }
    }
    return this.enrichMark(updated);
  }

  async deleteMark(tenantId: string, markId: string) {
    const mark = await this.prisma.attendanceMark.findFirst({
      where: { id: markId, tenantId },
    });
    if (!mark) throw new NotFoundException('Mark not found');
    await this.deleteMarkCapturePhoto(mark.rawPayload);
    await this.prisma.attendanceMark.delete({ where: { id: markId } });
    if (mark.employeeId) {
      await this.recalcDay(tenantId, mark.employeeId, mark.occurredAt);
    }
    return { ok: true, id: markId };
  }

  /**
   * Restore occurredAt from terminal stamp (deviceOccurredAt / raw.time) when
   * older ingest overwrote it with server receive time.
   * Also invalidate face-terminal marks that have no capture photo.
   */
  async repairMarksToDeviceTime(
    tenantId: string,
    opts?: { limit?: number; recalcDays?: number },
  ) {
    const limit = Math.min(Math.max(opts?.limit ?? 5000, 1), 50_000);
    const marks = await this.prisma.attendanceMark.findMany({
      where: { tenantId },
      orderBy: { occurredAt: 'desc' },
      take: limit,
      select: {
        id: true,
        employeeId: true,
        occurredAt: true,
        source: true,
        deviceId: true,
        rawPayload: true,
      },
    });
    let fixed = 0;
    let photoInvalidated = 0;
    const days = new Set<string>();
    const ignorePhotosByDevice = new Map<string, boolean>();

    for (const mark of marks) {
      const payload =
        mark.rawPayload &&
        typeof mark.rawPayload === 'object' &&
        !Array.isArray(mark.rawPayload)
          ? { ...(mark.rawPayload as Record<string, unknown>) }
          : {};
      let changed = false;

      const deviceIso =
        this.extractRawEventTime(payload) ||
        (typeof payload.deviceOccurredAt === 'string'
          ? payload.deviceOccurredAt
          : null);
      let nextOccurred = mark.occurredAt;
      if (deviceIso) {
        const deviceAt = new Date(deviceIso);
        if (
          !Number.isNaN(deviceAt.getTime()) &&
          Math.abs(deviceAt.getTime() - mark.occurredAt.getTime()) >= 2_000
        ) {
          payload.deviceOccurredAt = deviceAt.toISOString();
          payload.repairedFromOccurredAt = mark.occurredAt.toISOString();
          payload.repairedAt = new Date().toISOString();
          nextOccurred = deviceAt;
          changed = true;
          fixed += 1;
        }
      }

      let ignorePhotos = false;
      if (mark.deviceId) {
        if (!ignorePhotosByDevice.has(mark.deviceId)) {
          const d = await this.prisma.device.findFirst({
            where: { id: mark.deviceId, tenantId },
            select: { meta: true },
          });
          ignorePhotosByDevice.set(
            mark.deviceId,
            this.asMeta(d?.meta).ignorePhotos === true,
          );
        }
        ignorePhotos = ignorePhotosByDevice.get(mark.deviceId) === true;
      }
      if (
        this.sourceRequiresCapturePhoto(mark.source) &&
        !ignorePhotos &&
        !this.markHasCapturePhoto(payload) &&
        payload.isValid !== false
      ) {
        payload.isValid = false;
        payload.missingCapturePhoto = true;
        payload.note =
          (typeof payload.note === 'string' && payload.note) ||
          'Нет фото отметки с терминала — не учитывается в табеле';
        changed = true;
        photoInvalidated += 1;
      }

      if (!changed) continue;

      await this.prisma.attendanceMark.update({
        where: { id: mark.id },
        data: {
          occurredAt: nextOccurred,
          rawPayload: payload as Prisma.InputJsonValue,
        },
      });
      if (mark.employeeId) {
        const ymd = (d: Date) =>
          new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Tashkent',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(d);
        days.add(`${mark.employeeId}|${ymd(nextOccurred)}`);
        days.add(`${mark.employeeId}|${ymd(mark.occurredAt)}`);
      }
    }
    for (const key of days) {
      const [empId, day] = key.split('|');
      // Noon Tashkent → stable calendar day for recalcDay local midnight
      await this.recalcDay(
        tenantId,
        empId,
        new Date(`${day}T12:00:00+05:00`),
      );
    }

    // Re-aggregate recent days with Asia/Tashkent bounds (fixes UTC host drift).
    const recalcDays = Math.min(Math.max(opts?.recalcDays ?? 14, 0), 60);
    let daysForceRecalc = 0;
    if (recalcDays > 0) {
      const now = new Date();
      for (let i = 0; i < recalcDays; i++) {
        const at = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
        const r = await this.finalizeAttendanceDay(tenantId, at);
        daysForceRecalc += r.employees;
      }
    }

    return {
      ok: true,
      scanned: marks.length,
      fixed,
      photoInvalidated,
      daysRecalc: days.size,
      daysForceRecalc,
      recalcDays,
    };
  }

  async bulkMarks(
    tenantId: string,
    dto: { ids: string[]; action: string; markType?: string },
  ) {
    const ids = [...new Set(dto.ids || [])];
    if (!ids.length) return { ok: true, affected: 0 };
    const marks = await this.prisma.attendanceMark.findMany({
      where: { tenantId, id: { in: ids } },
    });
    if (!marks.length) return { ok: true, affected: 0 };

    const action = (dto.action || '').toLowerCase();
    const recalcKeys = new Map<string, { employeeId: string; at: Date }>();
    const rememberRecalc = (employeeId: string | null | undefined, at: Date) => {
      if (!employeeId) return;
      const key = `${employeeId}:${at.toISOString().slice(0, 10)}`;
      if (!recalcKeys.has(key)) recalcKeys.set(key, { employeeId, at });
    };

    if (action === 'delete') {
      for (const m of marks) {
        await this.deleteMarkCapturePhoto(m.rawPayload);
      }
      await this.prisma.attendanceMark.deleteMany({
        where: { tenantId, id: { in: marks.map((m) => m.id) } },
      });
      for (const m of marks) rememberRecalc(m.employeeId, m.occurredAt);
      for (const row of recalcKeys.values()) {
        await this.recalcDay(tenantId, row.employeeId, row.at);
      }
      return { ok: true, affected: marks.length };
    }

    if (
      action !== 'set_valid' &&
      action !== 'set_invalid' &&
      !(action === 'set_type' && dto.markType)
    ) {
      return { ok: true, affected: 0 };
    }

    const nowIso = new Date().toISOString();
    const chunkSize = 40;
    for (let i = 0; i < marks.length; i += chunkSize) {
      const chunk = marks.slice(i, i + chunkSize);
      await Promise.all(
        chunk.map(async (mark) => {
          const prevPayload =
            mark.rawPayload &&
            typeof mark.rawPayload === 'object' &&
            !Array.isArray(mark.rawPayload)
              ? { ...(mark.rawPayload as Record<string, unknown>) }
              : {};

          let direction = mark.direction;
          if (action === 'set_valid') prevPayload.isValid = true;
          if (action === 'set_invalid') prevPayload.isValid = false;
          if (action === 'set_type' && dto.markType) {
            prevPayload.markType = dto.markType;
            const mt = dto.markType.toLowerCase();
            if (mt === 'in' || mt === 'break_in') direction = PunchDirection.IN;
            else if (mt === 'out' || mt === 'break_out') direction = PunchDirection.OUT;
            else direction = PunchDirection.AUTO;
          }

          const history = Array.isArray(prevPayload.changeHistory)
            ? [...(prevPayload.changeHistory as unknown[])]
            : [];
          const mtLabel = this.normalizeMarkType(
            String(dto.markType || prevPayload.markType || 'mark'),
          ).label;
          history.unshift({
            at: nowIso,
            by: 'Admin',
            event:
              action === 'set_invalid'
                ? 'Сделана недействительной'
                : action === 'set_valid'
                  ? 'Сделана действительной'
                  : 'Рзменён тип',
            occurredAt: mark.occurredAt.toISOString(),
            markType: dto.markType || prevPayload.markType || 'mark',
            markTypeLabel: mtLabel,
            isValid: prevPayload.isValid !== false,
          });
          prevPayload.changeHistory = history.slice(0, 100);
          prevPayload.updatedByLabel = 'Admin';

          await this.prisma.attendanceMark.update({
            where: { id: mark.id },
            data: {
              direction,
              rawPayload: prevPayload as Prisma.InputJsonValue,
            },
          });
          rememberRecalc(mark.employeeId, mark.occurredAt);
        }),
      );
    }

    for (const row of recalcKeys.values()) {
      await this.recalcDay(tenantId, row.employeeId, row.at);
    }
    return { ok: true, affected: marks.length };
  }

  private copyMarksRange(fromRaw: string, toRaw: string, targetRaw?: string) {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const f = dayBoundsFromYmd(String(fromRaw).slice(0, 10));
    const t = dayBoundsFromYmd(String(toRaw).slice(0, 10));
    if (!f || !t || t.end < f.start) throw new BadRequestException('Некорректный период');
    const days = Math.round((t.end.getTime() + 1 - f.start.getTime()) / DAY_MS);
    if (days > COPY_MARKS_MAX_DAYS) {
      throw new BadRequestException(`Период не может быть больше ${COPY_MARKS_MAX_DAYS} дней`);
    }
    let target: { start: Date; end: Date } | null = null;
    if (targetRaw) {
      const tb = dayBoundsFromYmd(String(targetRaw).slice(0, 10));
      if (!tb) throw new BadRequestException('Некорректная дата копирования');
      target = { start: tb.start, end: new Date(tb.start.getTime() + days * DAY_MS - 1) };
    }
    return { source: { start: f.start, end: t.end }, days, target };
  }

  private async markCountsByEmployee(
    tenantId: string,
    ids: string[],
    range: { start: Date; end: Date } | null,
  ) {
    if (!range || !ids.length) return new Map<string, number>();
    const rows = await this.prisma.attendanceMark.groupBy({
      by: ['employeeId'],
      where: { tenantId, employeeId: { in: ids }, occurredAt: { gte: range.start, lte: range.end } },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.employeeId!, r._count._all]));
  }

  /**
   * Copy-marks screen data: employees (all active ones, or the given ids) with their mark counts in
   * the source period and in the matching target period, plus per-day totals for the calendar window.
   */
  async copyMarksPreview(
    tenantId: string,
    dto: {
      employeeIds?: string[];
      from: string;
      to: string;
      targetFrom?: string;
      windowFrom?: string;
      windowTo?: string;
    },
  ) {
    const { source, days, target } = this.copyMarksRange(dto.from, dto.to, dto.targetFrom);
    const onlyIds = dto.employeeIds?.length ? dto.employeeIds : null;
    const employees = await this.prisma.employee.findMany({
      where: onlyIds
        ? { tenantId, id: { in: onlyIds } }
        : {
            tenantId,
            OR: [
              { status: 'active' },
              { marks: { some: { occurredAt: { gte: source.start, lte: source.end } } } },
            ],
          },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        middleName: true,
        tabNumber: true,
        hiredAt: true,
        division: { select: { id: true, name: true } },
        position: { select: { name: true } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 3000,
    });
    const ids = employees.map((e) => e.id);
    const [sourceCounts, targetCounts] = await Promise.all([
      this.markCountsByEmployee(tenantId, ids, source),
      this.markCountsByEmployee(tenantId, ids, target),
    ]);

    const dayCounts: Record<string, number> = {};
    const wf = dto.windowFrom ? dayBoundsFromYmd(String(dto.windowFrom).slice(0, 10)) : null;
    const wt = dto.windowTo ? dayBoundsFromYmd(String(dto.windowTo).slice(0, 10)) : null;
    if (wf && wt && wt.end >= wf.start && wt.end.getTime() - wf.start.getTime() < 100 * 86400000) {
      const rows = await this.prisma.$queryRaw<Array<{ d: string; n: bigint }>>(Prisma.sql`
        SELECT to_char((occurred_at AT TIME ZONE 'UTC') AT TIME ZONE ${ATTENDANCE_TZ}, 'YYYY-MM-DD') AS d, count(*) AS n
        FROM attendance_marks
        WHERE tenant_id = ${tenantId}::uuid
          AND occurred_at BETWEEN ${wf.start} AND ${wt.end}
          AND employee_id IS NOT NULL
          ${onlyIds ? Prisma.sql`AND employee_id = ANY(${onlyIds}::uuid[])` : Prisma.empty}
        GROUP BY 1`);
      for (const r of rows) dayCounts[r.d] = Number(r.n);
    }

    return {
      days,
      targetTo: target ? ymdInTz(target.end) : null,
      dayCounts,
      employees: employees.map((e) => ({
        ...e,
        fullName: [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '),
        marksCount: sourceCounts.get(e.id) ?? 0,
        targetCount: targetCounts.get(e.id) ?? 0,
      })),
    };
  }

  async copyMarks(
    tenantId: string,
    dto: {
      employeeIds: string[];
      from: string;
      to: string;
      targetFrom: string;
      skipExisting?: boolean;
    },
  ) {
    const { source: range, target } = this.copyMarksRange(dto.from, dto.to, dto.targetFrom);
    const dayShiftMs = target!.start.getTime() - range.start.getTime();
    if (!dayShiftMs) {
      throw new BadRequestException('Дата копирования совпадает с началом источника');
    }

    const source = await this.prisma.attendanceMark.findMany({
      where: {
        tenantId,
        employeeId: { in: dto.employeeIds },
        occurredAt: { gte: range.start, lte: range.end },
      },
      orderBy: { occurredAt: 'asc' },
    });
    if (!source.length) {
      return { ok: false, copied: 0, skipped: 0, message: 'Не найдены отметки для копирования' };
    }

    const minuteKey = (employeeId: string, direction: string, at: Date) =>
      `${employeeId}|${direction}|${Math.floor(at.getTime() / 60000)}`;
    const taken = new Set<string>();
    if (dto.skipExisting !== false) {
      const existing = await this.prisma.attendanceMark.findMany({
        where: {
          tenantId,
          employeeId: { in: dto.employeeIds },
          occurredAt: { gte: target!.start, lte: target!.end },
        },
        select: { employeeId: true, direction: true, occurredAt: true },
      });
      for (const m of existing) {
        if (m.employeeId) taken.add(minuteKey(m.employeeId, m.direction, m.occurredAt));
      }
    }

    const data: Prisma.AttendanceMarkCreateManyInput[] = [];
    const recalc = new Map<string, Date>();
    let skipped = 0;
    for (const m of source) {
      if (!m.employeeId) continue;
      const occurredAt = new Date(m.occurredAt.getTime() + dayShiftMs);
      const key = minuteKey(m.employeeId, m.direction, occurredAt);
      if (taken.has(key)) {
        skipped += 1;
        continue;
      }
      taken.add(key);
      const payload =
        m.rawPayload && typeof m.rawPayload === 'object' && !Array.isArray(m.rawPayload)
          ? { ...(m.rawPayload as Record<string, unknown>), copiedFrom: m.id }
          : { copiedFrom: m.id };
      data.push({
        tenantId,
        employeeId: m.employeeId,
        deviceId: m.deviceId,
        employeeExternalId: m.employeeExternalId,
        direction: m.direction,
        occurredAt,
        source: 'manual',
        rawPayload: payload as Prisma.InputJsonValue,
      });
      recalc.set(`${m.employeeId}:${ymdInTz(occurredAt)}`, occurredAt);
    }
    if (data.length) await this.prisma.attendanceMark.createMany({ data });
    for (const [key, at] of recalc) {
      const empId = key.split(':')[0];
      await this.recalcDay(tenantId, empId, at);
    }
    return { ok: true, copied: data.length, skipped };
  }

  async listLatestMarks(tenantId: string, limit = 12) {
    const items = await this.prisma.attendanceMark.findMany({
      where: { tenantId },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            middleName: true,
            tabNumber: true,
            position: { select: { name: true } },
            faceProfile: { select: { photoUrl: true, photoKey: true } },
          },
        },
        device: {
          select: {
            id: true,
            name: true,
            model: true,
            adapterType: true,
            location: { select: { id: true, name: true, code: true } },
          },
        },
      },
      orderBy: { occurredAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 48),
    });
    return items.map((m) => this.enrichMark(m as never));
  }

  async locationTracking(
    tenantId: string,
    opts: {
      from?: string;
      to?: string;
      employeeId?: string;
      divisionId?: string;
    },
  ) {
    const from = opts.from ? new Date(opts.from) : new Date();
    from.setHours(0, 0, 0, 0);
    const to = opts.to ? new Date(opts.to) : new Date(from);
    to.setHours(23, 59, 59, 999);

    const locations = await this.prisma.location.findMany({
      where: {
        tenantId,
        isActive: true,
        latitude: { not: null },
        longitude: { not: null },
      },
      select: {
        id: true,
        name: true,
        code: true,
        latitude: true,
        longitude: true,
        geoRadiusM: true,
        locationType: { select: { id: true, name: true } },
      },
    });

    const trackWhere: Prisma.GpsTrackPointWhereInput = {
      tenantId,
      recordedAt: { gte: from, lte: to },
    };
    if (opts.employeeId) trackWhere.employeeId = opts.employeeId;
    if (opts.divisionId) {
      trackWhere.employee = { divisionId: opts.divisionId };
    }

    const tracks = opts.employeeId
      ? await this.prisma.gpsTrackPoint.findMany({
          where: trackWhere,
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                middleName: true,
                tabNumber: true,
              },
            },
          },
          orderBy: { recordedAt: 'asc' },
          take: 2000,
        })
      : [];

    const markWhere: Prisma.AttendanceMarkWhereInput = {
      tenantId,
      occurredAt: { gte: from, lte: to },
    };
    if (opts.employeeId) markWhere.employeeId = opts.employeeId;

    const marks = opts.employeeId
      ? (
          await this.prisma.attendanceMark.findMany({
            where: markWhere,
            include: {
              employee: {
                select: { id: true, firstName: true, lastName: true, tabNumber: true },
              },
              device: {
                select: {
                  id: true,
                  name: true,
                  model: true,
                  adapterType: true,
                  location: { select: { id: true, name: true, code: true } },
                },
              },
            },
            orderBy: { occurredAt: 'asc' },
            take: 500,
          })
        ).map((m) => this.enrichMark(m))
      : [];

    let distanceM = 0;
    for (let i = 1; i < tracks.length; i++) {
      distanceM += this.haversineM(
        tracks[i - 1].latitude,
        tracks[i - 1].longitude,
        tracks[i].latitude,
        tracks[i].longitude,
      );
    }

    return {
      locations,
      tracks,
      marks,
      distanceM: Math.round(distanceM),
      distanceKm: Math.round((distanceM / 1000) * 100) / 100,
    };
  }

  async gpsTrackingBoard(tenantId: string, opts: { q?: string; date?: string } = {}) {
    const employees = await this.prisma.employee.findMany({
      where: {
        tenantId,
        status: 'active',
        ...(opts.q?.trim()
          ? employeeNameSearchWhere(opts.q.trim()) ?? {}
          : {}),
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        middleName: true,
        tabNumber: true,
        phone: true,
        position: { select: { name: true, code: true } },
        faceProfile: { select: { photoUrl: true, photoKey: true } },
      },
      orderBy: { lastName: 'asc' },
      take: 80,
    });

    return employees.map((e) => ({
      ...e,
      fullName: [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '),
      code: e.position?.code || e.position?.name?.slice(0, 3)?.toUpperCase() || '—',
      photoUrl: this.storage.mediaUrl(
        e.faceProfile?.photoKey,
        e.faceProfile?.photoUrl,
      ),
    }));
  }

  async gpsTrackingDetail(tenantId: string, employeeId: string, date?: string) {
    const ymd =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date.slice(0, 10))
        ? date.slice(0, 10)
        : ymdInTz(new Date());
    const bounds = dayBoundsFromYmd(ymd)!;
    const day = bounds.start;
    const end = bounds.end;

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenantId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        middleName: true,
        tabNumber: true,
        phone: true,
        position: { select: { name: true, code: true } },
        faceProfile: { select: { photoUrl: true, photoKey: true } },
      },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const tracks = await this.prisma.gpsTrackPoint.findMany({
      where: { tenantId, employeeId, recordedAt: { gte: day, lte: end } },
      orderBy: { recordedAt: 'asc' },
      take: 2000,
    });
    const marks = (
      await this.prisma.attendanceMark.findMany({
        where: { tenantId, employeeId, occurredAt: { gte: day, lte: end } },
        include: {
          employee: {
            select: { id: true, firstName: true, lastName: true, tabNumber: true },
          },
          device: {
            select: {
              id: true,
              name: true,
              model: true,
              adapterType: true,
              location: { select: { id: true, name: true, code: true } },
            },
          },
        },
        orderBy: { occurredAt: 'asc' },
      })
    ).map((m) => this.enrichMark(m));

    const last = tracks[tracks.length - 1] || null;
    return {
      employee: {
        ...emp,
        fullName: [emp.lastName, emp.firstName, emp.middleName].filter(Boolean).join(' '),
        photoUrl: this.storage.mediaUrl(
          emp.faceProfile?.photoKey,
          emp.faceProfile?.photoUrl,
        ),
      },
      date: ymd,
      tracks,
      marks,
      lastPoint: last,
    };
  }

  private enrichMark(m: {
    id: string;
    direction: PunchDirection;
    occurredAt: Date;
    source: string;
    rawPayload: unknown;
    createdAt?: Date;
    device?: {
      id: string;
      name: string;
      model: string | null;
      adapterType: string;
      serialNumber?: string;
      location?: { id: string; name: string; code: string; latitude?: number | null; longitude?: number | null; geoRadiusM?: number } | null;
    } | null;
    employee?: {
      id: string;
      firstName: string;
      lastName: string;
      middleName?: string | null;
      tabNumber: string;
      faceProfile?: { photoUrl?: string | null; photoKey?: string | null } | null;
      position?: { name: string } | null;
    } | null;
  }) {
    const payload =
      m.rawPayload && typeof m.rawPayload === 'object' && !Array.isArray(m.rawPayload)
        ? (m.rawPayload as Record<string, unknown>)
        : {};
    const markTypeRaw = String(payload.markType ?? '').toLowerCase();
    let markTypeLabel = 'Отметка';
    let markTypeKey: 'mark' | 'in' | 'out' | 'break_out' | 'break_in' | 'estimated_out' =
      'mark';
    if (markTypeRaw === 'break_out' || markTypeRaw === 'перерыв уход') {
      markTypeLabel = 'Перерыв уход';
      markTypeKey = 'break_out';
    } else if (markTypeRaw === 'break_in' || markTypeRaw === 'перерыв приход') {
      markTypeLabel = 'Перерыв приход';
      markTypeKey = 'break_in';
    } else if (
      markTypeRaw === 'estimated_out' ||
      markTypeRaw === 'такминий уход' ||
      markTypeRaw === 'примерный уход' ||
      markTypeRaw === 'taxminiy' ||
      payload.dayRole === 'estimated_out'
    ) {
      markTypeLabel = 'Примерный уход';
      markTypeKey = 'estimated_out';
    } else if (
      markTypeRaw === 'приход' ||
      m.direction === PunchDirection.IN ||
      markTypeRaw === 'in'
    ) {
      markTypeLabel = 'Приход';
      markTypeKey = 'in';
    } else if (
      markTypeRaw === 'уход' ||
      m.direction === PunchDirection.OUT ||
      markTypeRaw === 'out'
    ) {
      markTypeLabel = 'Уход';
      markTypeKey = 'out';
    } else if (markTypeRaw === 'отметка' || markTypeRaw === 'mark') {
      markTypeLabel = 'Отметка';
      markTypeKey = 'mark';
    }

    const locationName =
      (payload.locationName as string) ||
      m.device?.location?.name ||
      null;
    const deviceType =
      (payload.deviceType as string) ||
      m.device?.model ||
      (m.device?.adapterType === 'hikvision' ? 'Hikvision' : null) ||
      (m.source === 'manual' ? 'Ручной' : m.source);
    const identificationType =
      (payload.identificationType as string) ||
      (m.source === 'face' || m.source === 'hikvision'
        ? 'Распознавание лица'
        : m.source === 'qr'
          ? 'QR-код'
          : m.source === 'gps'
            ? 'GPS'
            : m.source === 'manual'
              ? 'Ручной ввод'
              : m.source);

    const photoUrl = this.storage.mediaUrl(
      typeof payload.photoKey === 'string' ? payload.photoKey : null,
      typeof payload.photoUrl === 'string' ? payload.photoUrl : null,
    );

    const changeHistory = Array.isArray(payload.changeHistory)
      ? (payload.changeHistory as unknown[])
      : [];

    const lat =
      typeof payload.latitude === 'number'
        ? payload.latitude
        : m.device?.location?.latitude ?? null;
    const lon =
      typeof payload.longitude === 'number'
        ? payload.longitude
        : m.device?.location?.longitude ?? null;
    const accuracyM =
      typeof payload.accuracyM === 'number'
        ? payload.accuracyM
        : m.device?.location?.geoRadiusM ?? null;

    const offlineOnly =
      payload.offlineUnverified === true &&
      payload.clockSkew !== true &&
      payload.clockRollback !== true &&
      payload.adminLoginBlocked !== true &&
      payload.missingCapturePhoto !== true;
    const rawNote =
      typeof payload.note === 'string' && payload.note.trim() ? payload.note.trim() : '';
    const noteLooksOffline = /офлайн|offline/i.test(rawNote);
    const softAcceptOffline =
      offlineOnly ||
      (noteLooksOffline &&
        payload.clockSkew !== true &&
        payload.clockRollback !== true &&
        payload.adminLoginBlocked !== true &&
        payload.missingCapturePhoto !== true);
    const markValid = softAcceptOffline || payload.isValid !== false;

    // Always prefer terminal event time over server-receive / rewritten stamp.
    const deviceTimeRaw =
      (typeof payload.deviceOccurredAt === 'string' && payload.deviceOccurredAt) ||
      (typeof payload.device_occurred_at === 'string' && payload.device_occurred_at) ||
      this.extractRawEventTime(payload);
    let displayOccurredAt = m.occurredAt;
    if (deviceTimeRaw) {
      const d = new Date(deviceTimeRaw);
      if (!Number.isNaN(d.getTime())) displayOccurredAt = d;
    }

    return {
      ...m,
      occurredAt: displayOccurredAt,
      employee: m.employee
        ? {
            ...m.employee,
            faceProfile: m.employee.faceProfile
              ? {
                  ...m.employee.faceProfile,
                  photoUrl: this.storage.mediaUrl(
                    m.employee.faceProfile.photoKey,
                    m.employee.faceProfile.photoUrl,
                  ),
                }
              : m.employee.faceProfile,
          }
        : m.employee,
      markType: markTypeKey,
      markTypeLabel,
      locationName,
      deviceType,
      deviceSerial:
        (payload.deviceSerial as string) || m.device?.serialNumber || null,
      deviceName: (payload.deviceName as string) || m.device?.name || null,
      identificationType,
      bssid: (payload.bssid as string) || null,
      isValid: markValid,
      clockTamper:
        !softAcceptOffline &&
        (payload.clockTamper === true ||
          payload.clockSkew === true ||
          payload.clockRollback === true ||
          payload.adminLoginBlocked === true ||
          payload.missingCapturePhoto === true),
      note:
        softAcceptOffline
          ? null
          : rawNote ||
            (payload.missingCapturePhoto === true
              ? 'Нет фото отметки с терминала — не учитывается в табеле'
              : payload.clockSkew === true || payload.clockTamper === true
              ? `Время терминала не совпадает с сервером (сдвиг ${Number(payload.clockDriftSeconds || 0)} с)`
              : payload.clockRollback === true
                ? 'Время терминала откатили назад'
                : payload.adminLoginBlocked === true
                  ? 'Отметка после пароля администратора и смены времени (до синхронизации часов)'
                  : null),
      faceRecognized: payload.faceRecognized !== false && identificationType.includes('лиц'),
      photoUrl,
      latitude: lat,
      longitude: lon,
      accuracyM,
      outsideGeofence: payload.outsideGeofence === true,
      geofenceComment:
        typeof payload.geofenceComment === 'string' ? payload.geofenceComment : null,
      distanceM: typeof payload.distanceM === 'number' ? payload.distanceM : null,
      radiusM: typeof payload.radiusM === 'number' ? payload.radiusM : null,
      photoReport: payload.photoReport === true,
      livenessSteps:
        payload.liveness && typeof payload.liveness === 'object' && !Array.isArray(payload.liveness)
          ? ((payload.liveness as Record<string, unknown>).steps as unknown[] | undefined)?.length ?? 0
          : 0,
      faceMatch:
        payload.faceMatch && typeof payload.faceMatch === 'object' && !Array.isArray(payload.faceMatch)
          ? (payload.faceMatch as { status: string; score?: number; threshold?: number })
          : null,
      changeHistory,
      createdByLabel: (payload.createdByLabel as string) || 'System',
      updatedByLabel: (payload.updatedByLabel as string) || 'System',
      createdAt: m.createdAt ?? null,
    };
  }

  normalizeMarkType(raw: string): { key: string; direction: PunchDirection; label: string } {
    const s = raw.trim().toLowerCase();
    if (s === 'in' || s === 'приход' || s === 'arrival') {
      return { key: 'in', direction: PunchDirection.IN, label: 'Приход' };
    }
    if (s === 'out' || s === 'уход' || s === 'departure') {
      return { key: 'out', direction: PunchDirection.OUT, label: 'Уход' };
    }
    if (s === 'break_in' || s === 'перерыв приход') {
      return { key: 'break_in', direction: PunchDirection.IN, label: 'Перерыв приход' };
    }
    if (s === 'break_out' || s === 'перерыв уход') {
      return { key: 'break_out', direction: PunchDirection.OUT, label: 'Перерыв уход' };
    }
    return { key: 'mark', direction: PunchDirection.AUTO, label: 'Отметка' };
  }

  parseMarkDateTime(raw: string): Date | null {
    const s = raw.trim();
    if (!s) return null;
    // dd.mm.yyyy hh:mm[:ss]
    const m = s.match(
      /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
    );
    if (m) {
      const d = new Date(
        Number(m[3]),
        Number(m[2]) - 1,
        Number(m[1]),
        Number(m[4] || 0),
        Number(m[5] || 0),
        Number(m[6] || 0),
      );
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const iso = new Date(s);
    return Number.isNaN(iso.getTime()) ? null : iso;
  }

  async getMark(tenantId: string, id: string) {
    const mark = await this.prisma.attendanceMark.findFirst({
      where: { id, tenantId },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            middleName: true,
            tabNumber: true,
            position: { select: { name: true } },
            faceProfile: { select: { photoUrl: true, photoKey: true } },
          },
        },
        device: {
          select: {
            id: true,
            name: true,
            model: true,
            adapterType: true,
            serialNumber: true,
            location: {
              select: {
                id: true,
                name: true,
                code: true,
                latitude: true,
                longitude: true,
                geoRadiusM: true,
              },
            },
          },
        },
      },
    });
    if (!mark) throw new NotFoundException('Mark not found');
    const enriched = this.enrichMark(mark);
    const estPolicy = await this.getEstimatedOutPhotoPolicy(tenantId);
    if (!estPolicy.enabled && enriched.markType === 'estimated_out') {
      return { ...enriched, photoUrl: null };
    }
    return enriched;
  }

  async marksImportTemplate() {
    const columns = [
      'Физическое лицо',
      'Локация',
      'Дата и время отметки (дд.мм.гггг чч:мм)',
      'Тип отметки',
      'Является ли отметка действительной',
      'Примечание',
      'Фото (URL)',
    ];
    const rows = [
      {
        'Физическое лицо': 'IVANOV IVAN',
        Локация: 'Asosiy ofis — kirish',
        'Дата и время отметки (дд.мм.гггг чч:мм)': '03.08.2026 09:15',
        'Тип отметки': 'Приход',
        'Является ли отметка действительной': 'Y',
        Примечание: '',
        'Фото (URL)': '',
      },
    ];
    const buffer = await buildExcelBuffer({
      sheetName: 'Отметки',
      columns,
      rows,
    });
    return { buffer, filename: 'import-marks-template.xlsx' };
  }

  async importMarks(tenantId: string, rows: Record<string, unknown>[]) {
    const result = { created: 0, skipped: 0, errors: [] as { row: number; message: string }[] };
    const employees = await this.prisma.employee.findMany({
      where: { tenantId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        middleName: true,
        tabNumber: true,
        faceProfile: { select: { photoUrl: true, photoKey: true } },
      },
    });
    const locations = await this.prisma.location.findMany({
      where: { tenantId },
      select: { id: true, name: true, code: true },
    });

    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[^a-zа-я0-9]+/gi, ' ')
        .trim()
        .replace(/\s+/g, ' ');

    const empByName = new Map<string, (typeof employees)[0]>();
    for (const e of employees) {
      const full = norm([e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '));
      if (full) empByName.set(full, e);
      empByName.set(norm(e.tabNumber), e);
    }
    const locByName = new Map<string, (typeof locations)[0]>();
    for (const l of locations) {
      locByName.set(norm(l.name), l);
      if (l.code) locByName.set(norm(l.code), l);
    }

    const pick = (row: Record<string, unknown>, keys: string[]) => {
      for (const k of keys) {
        if (row[k] != null && String(row[k]).trim()) return String(row[k]).trim();
      }
      // case-insensitive key match
      const entries = Object.entries(row);
      for (const k of keys) {
        const found = entries.find(([ek]) => norm(ek) === norm(k));
        if (found && String(found[1]).trim()) return String(found[1]).trim();
      }
      return '';
    };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNum = i + 2;
      try {
        const person = pick(row, [
          'employeeName',
          'fullName',
          'person',
          'Физическое лицо',
          'fio',
        ]);
        const locName = pick(row, ['locationName', 'location', 'Локация']);
        const whenRaw = pick(row, [
          'occurredAt',
          'datetime',
          'Дата и время отметки (дд.мм.гггг чч:мм)',
          'Дата и время отметки',
          'time',
        ]);
        const typeRaw = pick(row, ['markType', 'type', 'Тип отметки']);
        const validRaw = pick(row, [
          'isValid',
          'valid',
          'Является ли отметка действительной',
          'Является ли отметка действительным',
          'Действительна (Y/N)',
        ]);
        const note = pick(row, ['note', 'Примечание']);
        const photoUrl = pick(row, ['photoUrl', 'photo', 'Фото (URL)', 'Фото']);

        if (!person || !whenRaw) {
          result.errors.push({
            row: rowNum,
            message: 'Нужны «Физическое лицо» и «Дата и время отметки»',
          });
          continue;
        }
        const emp = empByName.get(norm(person));
        if (!emp) {
          result.errors.push({
            row: rowNum,
            message: `Сотрудник не найден: ${person}`,
          });
          continue;
        }
        const occurredAt = this.parseMarkDateTime(whenRaw);
        if (!occurredAt) {
          result.errors.push({
            row: rowNum,
            message: `Некорректная дата/время: ${whenRaw}`,
          });
          continue;
        }
        const mt = this.normalizeMarkType(typeRaw || 'Отметка');
        const loc = locName ? locByName.get(norm(locName)) : null;
        const isValid =
          !validRaw ||
          ['y', 'yes', 'да', 'true', '1', 'действ'].includes(validRaw.toLowerCase());

        const resolvedPhoto = photoUrl || emp.faceProfile?.photoUrl || null;

        await this.prisma.attendanceMark.create({
          data: {
            tenantId,
            employeeId: emp.id,
            direction: mt.direction,
            occurredAt,
            source: 'import',
            rawPayload: {
              markType: mt.key,
              locationId: loc?.id ?? null,
              locationName: loc?.name || locName || null,
              note: note || null,
              identificationType: resolvedPhoto
                ? 'Распознавание лица'
                : 'Рмпорт',
              deviceType: 'Рмпорт',
              isValid,
              photoUrl: resolvedPhoto,
              faceRecognized: Boolean(resolvedPhoto),
              createdByLabel: 'Import',
              updatedByLabel: 'Import',
              changeHistory: [
                {
                  at: new Date().toISOString(),
                  by: 'Import',
                  event: 'Добавлен',
                  occurredAt: occurredAt.toISOString(),
                  markType: mt.key,
                  markTypeLabel: mt.label,
                  isValid,
                },
              ],
            } as Prisma.InputJsonValue,
          },
        });
        await this.recalcDay(tenantId, emp.id, occurredAt);
        result.created += 1;
      } catch (e) {
        result.errors.push({
          row: rowNum,
          message: e instanceof Error ? e.message : 'Ошибка строки',
        });
      }
    }
    return result;
  }

  /**
   * Month grid for manual DayStatus correction (SALEC-style tabel UX).
   * Cells come from AttendanceDay; missing days → not_started / day_off by schedule.
   */
  async correctionMatrix(
    tenantId: string,
    opts: {
      month: string;
      divisionIds?: string;
      positionIds?: string;
      scheduleIds?: string;
      locationIds?: string;
      q?: string;
      limit?: string | number;
    },
  ) {
    const month = String(opts.month || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) {
      throw new BadRequestException('month must be YYYY-MM');
    }
    const [yStr, mStr] = month.split('-');
    const year = Number(yStr);
    const mon = Number(mStr);
    const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
    const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
    const from = workDateOnly(new Date(`${month}-01T12:00:00+05:00`));
    const to = workDateOnly(
      new Date(`${month}-${String(daysInMonth).padStart(2, '0')}T12:00:00+05:00`),
    );

    const parseIds = (raw?: string) =>
      (raw || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);

    const employeeWhere: Prisma.EmployeeWhereInput = {
      tenantId,
      employmentType: 'staff',
      AND: [
        { OR: [{ hiredAt: null }, { hiredAt: { lte: to } }] },
        {
          OR: [
            { status: 'active', dismissedAt: null },
            { dismissedAt: { gte: from } },
          ],
        },
      ],
    };
    const divisionIds = parseIds(opts.divisionIds);
    const positionIds = parseIds(opts.positionIds);
    const scheduleIds = parseIds(opts.scheduleIds);
    const locationIds = parseIds(opts.locationIds);
    if (divisionIds.length) employeeWhere.divisionId = { in: divisionIds };
    if (positionIds.length) employeeWhere.positionId = { in: positionIds };
    if (scheduleIds.length) employeeWhere.scheduleId = { in: scheduleIds };
    if (locationIds.length) {
      const locClause: Prisma.EmployeeWhereInput = {
        OR: [
          { division: { locationId: { in: locationIds } } },
          {
            accessGrants: {
              some: {
                tenantId,
                accessType: 'location',
                resource: { in: locationIds },
                isActive: true,
              },
            },
          },
        ],
      };
      const prevAnd = employeeWhere.AND;
      employeeWhere.AND = [
        ...(Array.isArray(prevAnd) ? prevAnd : prevAnd ? [prevAnd] : []),
        locClause,
      ];
    }
    if (opts.q?.trim()) {
      const nameWhere = employeeNameSearchWhere(opts.q);
      if (nameWhere) {
        const prevAnd = employeeWhere.AND;
        employeeWhere.AND = [
          ...(Array.isArray(prevAnd) ? prevAnd : prevAnd ? [prevAnd] : []),
          nameWhere,
        ];
      } else {
        employeeWhere.OR = [
          { tabNumber: { contains: opts.q.trim(), mode: 'insensitive' } },
        ];
      }
    }

    const employees = await this.prisma.employee.findMany({
      where: employeeWhere,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        middleName: true,
        tabNumber: true,
        hiredAt: true,
        dismissedAt: true,
        division: { select: { id: true, name: true } },
        position: { select: { id: true, name: true } },
        schedule: {
          select: {
            id: true,
            name: true,
            startTime: true,
            endTime: true,
            settings: true,
          },
        },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: Math.min(Math.max(Number(opts.limit) || 100, 1), 200),
    });

    const empIds = employees.map((e) => e.id);
    const dayRows =
      empIds.length === 0
        ? []
        : await this.prisma.attendanceDay.findMany({
            where: {
              tenantId,
              employeeId: { in: empIds },
              workDate: { gte: from, lte: to },
            },
            select: {
              employeeId: true,
              workDate: true,
              status: true,
              firstInAt: true,
              lastOutAt: true,
              lateMinutes: true,
              earlyLeaveMinutes: true,
            },
          });
    const dayKey = (empId: string, ymd: string) => `${empId}|${ymd}`;
    const reasonRows =
      empIds.length === 0
        ? []
        : await this.prisma.timesheetAdjustment.findMany({
            where: {
              tenantId,
              employeeId: { in: empIds },
              workDate: { gte: from, lte: to },
            },
            select: {
              employeeId: true,
              workDate: true,
              reason: true,
              oldStatus: true,
              newStatus: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
          });
    const reasonByKey = new Map<string, string>();
    const historyByKey = new Map<
      string,
      Array<{ reason: string; oldStatus: string | null; newStatus: string; createdAt: string }>
    >();
    for (const r of reasonRows) {
      const ymd = r.workDate.toISOString().slice(0, 10);
      const key = dayKey(r.employeeId, ymd);
      if (!reasonByKey.has(key)) reasonByKey.set(key, r.reason);
      const list = historyByKey.get(key) || [];
      if (list.length < 8) {
        list.push({
          reason: r.reason,
          oldStatus: r.oldStatus,
          newStatus: r.newStatus,
          createdAt: r.createdAt.toISOString(),
        });
        historyByKey.set(key, list);
      }
    }

    const byKey = new Map<string, (typeof dayRows)[0]>();
    for (const d of dayRows) {
      const ymd = d.workDate.toISOString().slice(0, 10);
      byKey.set(dayKey(d.employeeId, ymd), d);
    }

    const postedSheets = await this.prisma.timesheetSheet.findMany({
      where: {
        tenantId,
        status: 'posted',
        month: { gte: from, lte: to },
      },
      select: { divisionId: true },
    });
    const monthLocked = postedSheets.some((s) => !s.divisionId);
    const lockedDivisionIds = new Set(
      postedSheets.map((s) => s.divisionId).filter((id): id is string => Boolean(id)),
    );

    const rules = await this.latenessRules(tenantId);
    const rows = employees.map((e) => {
      const pattern = (mergeScheduleSettings(e.schedule?.settings).weekPattern ??
        '6/1') as WeekPattern;
      const baseCells = days.map((day) => {
        const ymd = `${month}-${String(day).padStart(2, '0')}`;
        const rec = byKey.get(dayKey(e.id, ymd));
        const workDate = workDateOnly(new Date(`${ymd}T12:00:00+05:00`));
        const hiredYmd = e.hiredAt ? e.hiredAt.toISOString().slice(0, 10) : null;
        const firedYmd = e.dismissedAt ? e.dismissedAt.toISOString().slice(0, 10) : null;
        const outside =
          Boolean(hiredYmd && ymd < hiredYmd) || Boolean(firedYmd && ymd > firedYmd);
        const off = isDayOffByPattern(workDate, pattern);
        const status = outside
          ? DayStatus.day_off
          : rec?.status
            ? String(rec.status)
            : off
              ? DayStatus.day_off
              : DayStatus.not_started;
        return {
          day,
          date: ymd,
          status,
          lateMinutes: rec?.lateMinutes ?? 0,
          earlyLeaveMinutes: rec?.earlyLeaveMinutes ?? 0,
          firstInAt: rec?.firstInAt?.toISOString() ?? null,
          lastOutAt: rec?.lastOutAt?.toISOString() ?? null,
          reason: reasonByKey.get(dayKey(e.id, ymd)) ?? '',
          history: historyByKey.get(dayKey(e.id, ymd)) ?? [],
          outside,
        };
      });
      const cells = applyLateAllowance(baseCells, rules);
      const present = cells.filter(
        (c) => c.status === DayStatus.on_time || c.status === DayStatus.late,
      ).length;
      const notFullDays = cells.filter((c) => !c.fullDay).length;
      return {
        employeeId: e.id,
        fullName: [e.lastName, e.firstName, e.middleName]
          .filter(Boolean)
          .join(' '),
        tabNumber: e.tabNumber,
        hiredAt: e.hiredAt ? e.hiredAt.toISOString().slice(0, 10) : null,
        dismissedAt: e.dismissedAt ? e.dismissedAt.toISOString().slice(0, 10) : null,
        locked:
          monthLocked ||
          Boolean(e.division?.id && lockedDivisionIds.has(e.division.id)),
        division: e.division?.name ?? null,
        position: e.position?.name ?? null,
        schedule: e.schedule?.name ?? null,
        presentDays: present,
        notFullDays,
        cells,
      };
    });

    const todayYmd = ymdInTz(new Date());
    const refDate = todayYmd.startsWith(month)
      ? todayYmd
      : `${month}-${String(daysInMonth).padStart(2, '0')}`;
    const refDay = Number(refDate.slice(8, 10));
    let atWork = 0;
    let absent = 0;
    let onLeave = 0;
    let dayOff = 0;
    for (const r of rows) {
      const cell = r.cells.find((c) => c.day === refDay);
      if (!cell) continue;
      if (cell.status === DayStatus.on_time || cell.status === DayStatus.late)
        atWork += 1;
      else if (cell.status === DayStatus.absent) absent += 1;
      else if (cell.status === DayStatus.leave) onLeave += 1;
      else if (cell.status === DayStatus.day_off) dayOff += 1;
      else absent += 1;
    }

    return {
      month,
      days,
      lateness: rules,
      referenceDate: refDate,
      stats: {
        employees: rows.length,
        atWork,
        absent,
        leave: onLeave,
        dayOff,
      },
      rows,
    };
  }

  async applyCorrectionMatrixBatch(
    tenantId: string,
    dto: { entries: Array<{ employeeId: string; date: string; status: string; lateMinutes?: number; note?: string }> },
  ) {
    const entries = Array.isArray(dto.entries) ? dto.entries : [];
    if (!entries.length) return { ok: true, updated: 0 };

    const allowed = new Set<string>(Object.values(DayStatus));
    let updated = 0;
    const skipped: string[] = [];
    const seen = new Set<string>();
    const todayYmd = ymdInTz(new Date());

    for (const raw of entries) {
      const empId = String(raw.employeeId || '');
      const ymd = String(raw.date || '').slice(0, 10);
      const status = String(raw.status || '');
      if (!empId || !/^\d{4}-\d{2}-\d{2}$/.test(ymd) || !allowed.has(status)) {
        continue;
      }
      const key = `${empId}|${ymd}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (ymd > todayYmd) {
        skipped.push(`${ymd}: kelajak kun`);
        continue;
      }

      const emp = await this.prisma.employee.findFirst({
        where: { id: empId, tenantId },
        select: { id: true, hiredAt: true, dismissedAt: true, divisionId: true },
      });
      if (!emp) continue;
      const hiredYmd = emp.hiredAt ? emp.hiredAt.toISOString().slice(0, 10) : null;
      const firedYmd = emp.dismissedAt ? emp.dismissedAt.toISOString().slice(0, 10) : null;
      if ((hiredYmd && ymd < hiredYmd) || (firedYmd && ymd > firedYmd)) {
        skipped.push(`${ymd}: ish davridan tashqari`);
        continue;
      }
      const posted = await this.prisma.timesheetSheet.findFirst({
        where: {
          tenantId,
          status: 'posted',
          month: {
            gte: workDateOnly(new Date(`${ymd.slice(0, 7)}-01T12:00:00+05:00`)),
            lte: workDateOnly(new Date(`${ymd}T12:00:00+05:00`)),
          },
          OR: [{ divisionId: null }, { divisionId: emp.divisionId }],
        },
        select: { id: true },
      });
      if (posted) {
        skipped.push(`${ymd}: tabel yopilgan`);
        continue;
      }

      const workDate = workDateOnly(new Date(`${ymd}T12:00:00+05:00`));
      const existing = await this.prisma.attendanceDay.findUnique({
        where: {
          tenantId_employeeId_workDate: { tenantId, employeeId: empId, workDate },
        },
      });

      let lateMinutes = Number(raw.lateMinutes);
      if (!Number.isFinite(lateMinutes) || lateMinutes < 0) lateMinutes = 0;
      if (status === DayStatus.on_time) lateMinutes = 0;
      if (status === DayStatus.late && lateMinutes <= 0) {
        lateMinutes = existing?.lateMinutes && existing.lateMinutes > 0
          ? existing.lateMinutes
          : 15;
      }
      if (
        status === DayStatus.absent ||
        status === DayStatus.day_off ||
        status === DayStatus.leave ||
        status === DayStatus.sick ||
        status === DayStatus.trip ||
        status === DayStatus.not_started
      ) {
        lateMinutes = 0;
      }

      await this.prisma.attendanceDay.upsert({
        where: {
          tenantId_employeeId_workDate: { tenantId, employeeId: empId, workDate },
        },
        create: {
          tenantId,
          employeeId: empId,
          workDate,
          status: status as DayStatus,
          firstInAt: existing?.firstInAt ?? null,
          lastOutAt: existing?.lastOutAt ?? null,
          lateMinutes,
          earlyLeaveMinutes: existing?.earlyLeaveMinutes ?? 0,
        },
        update: {
          status: status as DayStatus,
          lateMinutes,
        },
      });
      await this.prisma.timesheetAdjustment.create({
        data: {
          tenantId,
          employeeId: empId,
          workDate,
          oldStatus: existing?.status ?? null,
          newStatus: status as DayStatus,
          reason: raw.note?.trim() || 'Корректировка табеля',
        },
      });
      updated += 1;
    }

    return { ok: true, updated, skipped };
  }

  async listDays(
    tenantId: string,
    opts: { date?: string; page?: string | number; limit?: string | number } = {},
  ) {
    const workDate = opts.date
      ? workDateOnly(new Date(`${opts.date}T12:00:00+05:00`))
      : workDateOnly(new Date());
    const where: Prisma.AttendanceDayWhereInput = { tenantId, workDate };
    const { page, limit, skip } = parsePagination(opts.page, opts.limit, {
      defaultLimit: 100,
      maxLimit: 500,
    });
    const [total, items] = await Promise.all([
      this.prisma.attendanceDay.count({ where }),
      this.prisma.attendanceDay.findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              tabNumber: true,
              division: { select: { name: true } },
            },
          },
        },
        orderBy: { status: 'asc' },
        skip,
        take: limit,
      }),
    ]);
    return pageResult(items, total, page, limit);
  }

  listProblems(tenantId: string) {
    return this.prisma.problemMark.findMany({
      where: { tenantId, resolved: false },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async resolveProblem(tenantId: string, id: string) {
    const row = await this.prisma.problemMark.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException('Problem not found');
    return this.prisma.problemMark.update({
      where: { id },
      data: { resolved: true },
    });
  }

  private extractPunchPhotoBase64(dto: IngestPunchDto): string | null {
    const pick = (value: unknown) => {
      if (typeof value !== 'string' || !value.trim()) return null;
      return value.trim().replace(/^data:image\/\w+;base64,/i, '');
    };
    const fromDto = pick(dto.photoBase64);
    if (fromDto) return fromDto;
    const raw = dto.raw;
    if (!raw) return null;
    return pick(raw.photoBase64) || pick(raw.photo_base64);
  }

  /** Face terminals must send a capture snapshot for the mark to count in timesheet. */
  private sourceRequiresCapturePhoto(source?: string | null): boolean {
    const s = String(source || '').toLowerCase();
    if (!s) return false;
    if (s === 'manual' || s === 'qr' || s === 'gps' || s.includes('mock')) return false;
    return (
      s.includes('hikvision') ||
      s.includes('http_host') ||
      s === 'face' ||
      s.includes('zkteco') ||
      s.includes('isapi')
    );
  }

  private markHasCapturePhoto(payload: Record<string, unknown> | null | undefined): boolean {
    if (!payload) return false;
    const key = typeof payload.photoKey === 'string' ? payload.photoKey.trim() : '';
    const url = typeof payload.photoUrl === 'string' ? payload.photoUrl.trim() : '';
    return Boolean(key || url);
  }

  private stripPunchPhoto(raw?: Record<string, unknown>) {
    if (!raw) return undefined;
    const {
      photoBase64: _photoBase64,
      photo_base64: _photoSnake,
      ...rest
    } = raw;
    return rest;
  }

  private async isMarkPhotoCaptureEnabled(
    tenantId: string,
    direction: PunchDirection | string | null | undefined,
  ): Promise<boolean> {
    try {
      const { system } = await this.settings.getSystemSettings(tenantId);
      const kind = markPhotoKindFromDirection(
        typeof direction === 'string' ? direction : String(direction || ''),
      );
      return Boolean(system.markPhotos?.[kind]?.enabled);
    } catch (e) {
      this.logger.warn(
        `markPhotos policy read failed tenant=${tenantId}: ${
          e instanceof Error ? e.message : e
        }`,
      );
      return true;
    }
  }

  /** Head-turn directions the phone liveness check draws from (company setting). */
  async livenessDirections(tenantId: string): Promise<4 | 8> {
    try {
      const { system } = await this.settings.getSystemSettings(tenantId);
      return system.hrStaff.livenessDirections;
    } catch {
      return 8;
    }
  }

  private async getEstimatedOutPhotoPolicy(
    tenantId: string,
  ): Promise<{ enabled: boolean }> {
    try {
      const { system } = await this.settings.getSystemSettings(tenantId);
      return {
        enabled: system.markPhotos?.estimated_out?.enabled !== false,
      };
    } catch {
      return { enabled: true };
    }
  }

  /** Drop punch snapshot when «Примерный уход» photo policy is off. */
  private async stripEstimatedOutPhotoIfDisabled(
    tenantId: string,
    payload: Record<string, unknown>,
  ) {
    // Phone photo reports are evidence of the punch itself, not a terminal snapshot.
    if (payload.photoReport === true) return;
    const policy = await this.getEstimatedOutPhotoPolicy(tenantId);
    if (policy.enabled) return;
    const key = typeof payload.photoKey === 'string' ? payload.photoKey.trim() : '';
    if (key) {
      try {
        await this.storage.deleteObject(key);
      } catch (e) {
        this.logger.warn(
          `estimated_out photo strip failed: ${e instanceof Error ? e.message : e}`,
        );
      }
    }
    if (payload.photoKey || payload.photoUrl) {
      delete payload.photoKey;
      delete payload.photoUrl;
      payload.photoSkippedReason = 'estimated_out_disabled';
    }
  }

  /**
   * When «Примерный уход → Сохранять фото» is OFF: delete all stored snapshots
   * for that kind immediately (not only on day recalc).
   */
  async purgeDisabledEstimatedOutPhotos(tenantId: string): Promise<{
    scanned: number;
    purged: number;
    errors: number;
  }> {
    const policy = await this.getEstimatedOutPhotoPolicy(tenantId);
    if (policy.enabled) {
      return { scanned: 0, purged: 0, errors: 0 };
    }

    const rows = await this.prisma.attendanceMark.findMany({
      where: { tenantId },
      select: { id: true, direction: true, rawPayload: true },
      take: 2000,
      orderBy: { occurredAt: 'desc' },
    });

    let scanned = 0;
    let purged = 0;
    let errors = 0;
    for (const row of rows) {
      const payload =
        row.rawPayload &&
        typeof row.rawPayload === 'object' &&
        !Array.isArray(row.rawPayload)
          ? { ...(row.rawPayload as Record<string, unknown>) }
          : null;
      if (!payload) continue;
      const kind = markPhotoKindFromMarkType(
        typeof payload.markType === 'string' ? payload.markType : null,
        row.direction,
      );
      const isEst =
        kind === 'estimated_out' ||
        payload.dayRole === 'estimated_out' ||
        String(payload.markTypeLabel || '')
          .toLowerCase()
          .includes('примерн');
      if (!isEst || payload.photoReport === true) continue;
      const photoKey =
        typeof payload.photoKey === 'string' ? payload.photoKey.trim() : '';
      if (!photoKey && !payload.photoUrl) continue;
      scanned += 1;
      try {
        if (photoKey) await this.storage.deleteObject(photoKey);
        delete payload.photoKey;
        delete payload.photoUrl;
        payload.photoSkippedReason = 'estimated_out_disabled';
        payload.photoPurgedAt = new Date().toISOString();
        await this.prisma.attendanceMark.update({
          where: { id: row.id },
          data: { rawPayload: payload as Prisma.InputJsonValue },
        });
        purged += 1;
      } catch (e) {
        errors += 1;
        this.logger.warn(
          `estimated_out bulk strip failed id=${row.id}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }
    if (purged > 0) {
      this.logger.log(
        `estimated_out photos purged tenant=${tenantId} purged=${purged}`,
      );
    }
    return { scanned, purged, errors };
  }

  private async deleteMarkCapturePhoto(
    rawPayload: Prisma.JsonValue | null | undefined,
  ) {
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      return;
    }
    const key = (rawPayload as Record<string, unknown>).photoKey;
    if (typeof key === 'string' && key.trim()) {
      await this.storage.deleteObject(key.trim());
    }
  }

  /**
   * Retention purge for punch capture photos (MinIO marks/… + rawPayload fields).
   * kind-specific cutoffs from tenant system.markPhotos settings.
   */
  async purgeExpiredMarkPhotos(tenantId: string): Promise<{
    scanned: number;
    purged: number;
    errors: number;
  }> {
    const { system } = await this.settings.getSystemSettings(tenantId);
    const policies = system.markPhotos;
    const now = Date.now();
    const cutoffs: Partial<Record<MarkPhotoKind, Date>> = {};
    for (const kind of ['in', 'out', 'mark', 'estimated_out'] as MarkPhotoKind[]) {
      const p = policies[kind];
      const days = retentionToDays(p.retentionValue, p.retentionUnit);
      if (days >= 1) {
        cutoffs[kind] = new Date(now - days * 24 * 60 * 60 * 1000);
      }
    }
    if (!Object.keys(cutoffs).length) {
      return { scanned: 0, purged: 0, errors: 0 };
    }
    const oldest = Object.values(cutoffs).reduce((a, b) =>
      a.getTime() < b.getTime() ? a : b,
    );

    const rows = await this.prisma.attendanceMark.findMany({
      where: {
        tenantId,
        occurredAt: { lt: oldest },
      },
      select: {
        id: true,
        direction: true,
        occurredAt: true,
        rawPayload: true,
      },
      take: 500,
      orderBy: { occurredAt: 'asc' },
    });

    let scanned = 0;
    let purged = 0;
    let errors = 0;
    for (const row of rows) {
      const payload =
        row.rawPayload &&
        typeof row.rawPayload === 'object' &&
        !Array.isArray(row.rawPayload)
          ? { ...(row.rawPayload as Record<string, unknown>) }
          : null;
      if (!payload) continue;
      const photoKey =
        typeof payload.photoKey === 'string' ? payload.photoKey.trim() : '';
      if (!photoKey) continue;
      scanned += 1;
      const kind = markPhotoKindFromMarkType(
        typeof payload.markType === 'string' ? payload.markType : null,
        row.direction,
      );
      const cutoff = cutoffs[kind];
      if (!cutoff || row.occurredAt >= cutoff) continue;
      try {
        await this.storage.deleteObject(photoKey);
        delete payload.photoKey;
        delete payload.photoUrl;
        payload.photoPurgedAt = new Date().toISOString();
        payload.photoPurgeReason = `retention_${kind}`;
        await this.prisma.attendanceMark.update({
          where: { id: row.id },
          data: { rawPayload: payload as Prisma.InputJsonValue },
        });
        purged += 1;
      } catch (e) {
        errors += 1;
        this.logger.warn(
          `mark photo purge failed id=${row.id}: ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }
    if (purged > 0) {
      try {
        await this.prisma.auditLog.create({
          data: {
            tenantId,
            action: 'mark.photo_retention_purge',
            entity: 'attendance_mark',
            entityId: tenantId,
            meta: { scanned, purged, errors } as Prisma.InputJsonValue,
          },
        });
      } catch (e) {
        this.logger.warn(
          `mark photo purge audit failed: ${e instanceof Error ? e.message : e}`,
        );
      }
    }
    return { scanned, purged, errors };
  }

  async storeCapturePhoto(
    tenantId: string,
    jpegB64: string,
    compressOverride?: { maxEdge: number; quality: number },
  ) {
    try {
      const raw = Buffer.from(jpegB64, 'base64');
      if (raw.length < 100) {
        return null;
      }
      // Accept JPEG SOI or other formats sharp can decode (some adapters send PNG).
      let compressOpts = {
        enabled: true,
        maxEdge: 720,
        quality: 62,
      };
      try {
        const { system } = await this.settings.getSystemSettings(tenantId);
        if (system.markPhotos?.compress) {
          compressOpts = { ...system.markPhotos.compress };
        }
      } catch {
        /* use defaults */
      }
      if (compressOverride) {
        compressOpts = { ...compressOpts, enabled: true, ...compressOverride };
      }
      const { buffer, compressed, bytesIn, bytesOut } =
        await compressMarkCaptureJpeg(raw, compressOpts);
      if (buffer.length < 80) return null;
      const key = `marks/${tenantId}/${randomUUID()}.jpg`;
      const stored = await this.storage.putObject(key, buffer, 'image/jpeg');
      if (compressed && bytesIn > bytesOut) {
        this.logger.debug(
          `mark photo compressed tenant=${tenantId} ${bytesIn}→${bytesOut}b`,
        );
      }
      return stored;
    } catch (e) {
      this.logger.warn(`Capture photo store failed: ${e}`);
      return null;
    }
  }

  private async mergeMarkCapturePhoto(
    mark: {
      id: string;
      rawPayload: Prisma.JsonValue | null;
      direction?: PunchDirection | string | null;
    },
    tenantId: string,
    jpegB64: string,
  ) {
    const allowed = await this.isMarkPhotoCaptureEnabled(
      tenantId,
      mark.direction,
    );
    if (!allowed) return;
    const payload =
      mark.rawPayload &&
      typeof mark.rawPayload === 'object' &&
      !Array.isArray(mark.rawPayload)
        ? { ...(mark.rawPayload as Record<string, unknown>) }
        : {};
    if (typeof payload.photoUrl === 'string' && payload.photoUrl) {
      return;
    }
    const stored = await this.storeCapturePhoto(tenantId, jpegB64);
    if (!stored) return;
    payload.photoUrl = stored.url;
    payload.photoKey = stored.key;
    await this.prisma.attendanceMark.update({
      where: { id: mark.id },
      data: { rawPayload: payload as Prisma.InputJsonValue },
    });
  }

  private extractRawEventTime(payload: Record<string, unknown>): string | null {
    const tryParse = (v: unknown): string | null => {
      if (typeof v !== 'string' || !v.trim()) return null;
      const d = new Date(v.includes('T') ? v : v.replace(' ', 'T'));
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };
    const direct = tryParse(payload.deviceOccurredAt) || tryParse(payload.device_occurred_at);
    if (direct) return direct;
    const nested =
      payload.raw && typeof payload.raw === 'object' && !Array.isArray(payload.raw)
        ? (payload.raw as Record<string, unknown>)
        : null;
    if (nested) {
      const fromNested =
        tryParse(nested.time) ||
        tryParse(nested.dateTime) ||
        tryParse(nested.device_occurred_at) ||
        tryParse(nested.deviceOccurredAt);
      if (fromNested) return fromNested;
      const alert =
        nested.alert && typeof nested.alert === 'object' && !Array.isArray(nested.alert)
          ? (nested.alert as Record<string, unknown>)
          : null;
      if (alert) {
        return tryParse(alert.dateTime) || tryParse(alert.time);
      }
    }
    return null;
  }

  private clockTamperFromRaw(raw?: Record<string, unknown>) {
    if (!raw) {
      return { tamper: false, drift: 0, deviceOccurredAt: null as string | null };
    }
    const nested =
      raw.raw && typeof raw.raw === 'object' && !Array.isArray(raw.raw)
        ? (raw.raw as Record<string, unknown>)
        : null;
    const src =
      nested && (nested.clock_tamper != null || nested.clockTamper != null)
        ? nested
        : raw;
    const tamper = src.clock_tamper === true || src.clockTamper === true;
    const drift = Number(src.clock_drift_seconds ?? src.clockDriftSeconds ?? 0);
    const deviceOccurredAt =
      (typeof src.device_occurred_at === 'string' && src.device_occurred_at) ||
      (typeof src.deviceOccurredAt === 'string' && src.deviceOccurredAt) ||
      null;
    return { tamper, drift: Number.isFinite(drift) ? drift : 0, deviceOccurredAt };
  }

  private adminLoginBlockedFromRaw(raw?: Record<string, unknown>): boolean {
    if (!raw) return false;
    const nested =
      raw.raw && typeof raw.raw === 'object' && !Array.isArray(raw.raw)
        ? (raw.raw as Record<string, unknown>)
        : raw;
    return (
      raw.admin_login_blocked === true ||
      raw.adminLoginBlocked === true ||
      nested.admin_login_blocked === true ||
      nested.adminLoginBlocked === true
    );
  }

  private extractAcsSerial(raw?: Record<string, unknown>): number | null {
    if (!raw) return null;
    const nested =
      raw.raw && typeof raw.raw === 'object' && !Array.isArray(raw.raw)
        ? (raw.raw as Record<string, unknown>)
        : raw;
    const src = nested.raw && typeof nested.raw === 'object' && !Array.isArray(nested.raw)
      ? (nested.raw as Record<string, unknown>)
      : nested;
    const val = src.serialNo ?? src.serial_no ?? nested.serial_no ?? raw.serial_no;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  private static readonly CLOCK_SKEW_MS = 180_000;
  private static readonly CLOCK_ONLINE_WINDOW_MS = 15 * 60_000;

  /**
   * Anti-fraud clock protections:
   * 1) Live online skew — |deviceTime−serverNow| > 3 min for a *recent* punch → invalid
   * 2) Rollback — punch behind last online watermark / late replay → invalid
   * 3) Admin login + time change — punches after that → invalid
   * Offline marks (before admin+time change) stay valid.
   */
  private async applyClockGuard(opts: {
    tenantId: string;
    deviceId: string | null;
    source?: string;
    occurredAt: Date;
    raw?: Record<string, unknown>;
    employeeExternalId?: string;
    employeeId: string;
  }): Promise<{
    occurredAt: Date;
    extra: Record<string, unknown>;
  }> {
    const extra: Record<string, unknown> = {};
    let occurredAt = opts.occurredAt;
    if (!opts.deviceId || (opts.source && opts.source.includes('mock'))) {
      return { occurredAt, extra };
    }
    const device = await this.prisma.device.findFirst({
      where: {
        tenantId: opts.tenantId,
        OR: [{ id: opts.deviceId }, { gatewayRef: opts.deviceId }],
      },
    });
    if (!device) return { occurredAt, extra };

    const meta = this.asMeta(device.meta);
    const guard =
      meta.clockGuard && typeof meta.clockGuard === 'object' && !Array.isArray(meta.clockGuard)
        ? { ...(meta.clockGuard as Record<string, unknown>) }
        : {};
    const lastEventAt = guard.lastEventAt ? new Date(String(guard.lastEventAt)) : null;
    const lastTrustedClock = guard.lastTrustedDeviceClockAt
      ? new Date(String(guard.lastTrustedDeviceClockAt))
      : null;
    const lastSerial = Number(guard.lastSerial || 0);
    const lastHb = guard.lastHeartbeatAt
      ? new Date(String(guard.lastHeartbeatAt))
      : device.lastSeenAt;
    const serial = this.extractAcsSerial(opts.raw);
    const now = new Date();
    const deviceOccurredAtIso = occurredAt.toISOString();
    const skewMs = occurredAt.getTime() - now.getTime();
    const absSkewMs = Math.abs(skewMs);
    const recentlyOnline =
      (lastHb &&
        !Number.isNaN(lastHb.getTime()) &&
        now.getTime() - lastHb.getTime() <= AttendanceService.CLOCK_ONLINE_WINDOW_MS) ||
      String(opts.source || '').includes('http_host');
    // Historical offline backfill must not look like "clock skew vs now".
    const isLivePunch = absSkewMs <= AttendanceService.CLOCK_ONLINE_WINDOW_MS;

    // (1) Live online skew only — not for old offline events pulled later.
    if (
      isLivePunch &&
      recentlyOnline &&
      absSkewMs > AttendanceService.CLOCK_SKEW_MS
    ) {
      const driftSec = Math.round(skewMs / 1000);
      extra.clockTamper = true;
      extra.clockSkew = true;
      extra.isValid = false;
      extra.deviceOccurredAt = deviceOccurredAtIso;
      extra.clockDriftSeconds = driftSec;
      extra.note =
        'Время терминала не совпадает с сервером (сдвиг ' +
        Math.round(absSkewMs / 60_000) +
        ' мин) — отметка недействительна';
      // Keep device event time — never replace with server "now" for display/storage.
      const emp = await this.prisma.employee.findFirst({
        where: { id: opts.employeeId, tenantId: opts.tenantId },
        select: { firstName: true, lastName: true, middleName: true },
      });
      await this.prisma.problemMark.create({
        data: {
          tenantId: opts.tenantId,
          reason: 'device_clock_skew',
          payload: {
            employeeExternalId: opts.employeeExternalId,
            employeeName: emp
              ? [emp.lastName, emp.firstName, emp.middleName].filter(Boolean).join(' ')
              : opts.employeeExternalId,
            deviceId: device.id,
            deviceOccurredAt: deviceOccurredAtIso,
            serverReceivedAt: now.toISOString(),
            clockDriftSeconds: driftSec,
            source: opts.source || null,
            note: extra.note,
          } as Prisma.InputJsonValue,
        },
      });
      this.logger.warn(
        'Clock skew punch employee=' +
          opts.employeeExternalId +
          ' drift=' +
          driftSec +
          's source=' +
          opts.source,
      );
    }

    const serialAdvanced = serial == null || serial > lastSerial;
    const behindEvent =
      lastEventAt &&
      !Number.isNaN(lastEventAt.getTime()) &&
      opts.occurredAt.getTime() < lastEventAt.getTime() - 30_000;
    const behindTrustedClock =
      lastTrustedClock &&
      !Number.isNaN(lastTrustedClock.getTime()) &&
      opts.occurredAt.getTime() < lastTrustedClock.getTime() - 30_000;
    const lateOnlineReplay =
      lastHb &&
      !Number.isNaN(lastHb.getTime()) &&
      opts.occurredAt.getTime() <= lastHb.getTime() + 60_000 &&
      now.getTime() - lastHb.getTime() > 60_000 &&
      opts.occurredAt.getTime() < now.getTime() - 60_000;

    const rolledBack = Boolean(
      ((behindEvent || behindTrustedClock) && serialAdvanced) || lateOnlineReplay,
    );

    // (2) Rollback / delayed online-period punch after clock was turned back.
    if (rolledBack) {
      extra.clockTamper = true;
      extra.clockRollback = true;
      extra.isValid = false;
      extra.deviceOccurredAt = deviceOccurredAtIso;
      extra.note =
        'Отметка с прошлым временем после онлайн-периода (откат часов) — недействительна';
      // Keep device event time (do not stamp server receive time).
      const emp = await this.prisma.employee.findFirst({
        where: { id: opts.employeeId, tenantId: opts.tenantId },
        select: { firstName: true, lastName: true, middleName: true },
      });
      await this.prisma.problemMark.create({
        data: {
          tenantId: opts.tenantId,
          reason: 'device_clock_rollback',
          payload: {
            employeeExternalId: opts.employeeExternalId,
            employeeName: emp
              ? [emp.lastName, emp.firstName, emp.middleName].filter(Boolean).join(' ')
              : opts.employeeExternalId,
            deviceId: device.id,
            deviceOccurredAt: extra.deviceOccurredAt,
            serverReceivedAt: now.toISOString(),
            lastOnlineEventAt: lastEventAt?.toISOString() ?? null,
            lastTrustedDeviceClockAt: lastTrustedClock?.toISOString() ?? null,
            lateOnlineReplay: Boolean(lateOnlineReplay),
            acsSerial: serial,
          } as Prisma.InputJsonValue,
        },
      });
      this.logger.warn(
        'Clock rollback punch employee=' +
          opts.employeeExternalId +
          ' deviceTime=' +
          String(extra.deviceOccurredAt) +
          ' lastEvent=' +
          (lastEventAt?.toISOString() ?? '-') +
          ' lastTrusted=' +
          (lastTrustedClock?.toISOString() ?? '-'),
      );
    }

    // (3) Admin login + time change — block that window; after online clock sync,
    // new punches are accepted again (lock inactive, occurredAt after blockUntil).
    const punchLock =
      guard.punchLock && typeof guard.punchLock === 'object' && !Array.isArray(guard.punchLock)
        ? { ...(guard.punchLock as Record<string, unknown>) }
        : {};
    const taggedBlocked = this.adminLoginBlockedFromRaw(opts.raw);
    const loginAt = punchLock.loginAt ? new Date(String(punchLock.loginAt)) : null;
    const blockFrom = punchLock.blockFrom
      ? new Date(String(punchLock.blockFrom))
      : loginAt;
    const blockUntil = punchLock.blockUntil
      ? new Date(String(punchLock.blockUntil))
      : null;
    const afterAdminLogin =
      loginAt &&
      !Number.isNaN(loginAt.getTime()) &&
      opts.occurredAt.getTime() >= loginAt.getTime() - 2000;
    const lockActive = punchLock.active === true;
    const timeChangedAfterLogin = punchLock.timeChanged === true;
    const inClosedFraudWindow =
      blockFrom &&
      !Number.isNaN(blockFrom.getTime()) &&
      blockUntil &&
      !Number.isNaN(blockUntil.getTime()) &&
      opts.occurredAt.getTime() >= blockFrom.getTime() - 2000 &&
      opts.occurredAt.getTime() <= blockUntil.getTime() + 2000;
    const inActiveFraudLock =
      lockActive &&
      timeChangedAfterLogin &&
      (!loginAt || Number.isNaN(loginAt.getTime()) || afterAdminLogin);
    if (taggedBlocked || inActiveFraudLock || inClosedFraudWindow) {
      extra.adminLoginBlocked = true;
      extra.isValid = false;
      extra.note = inClosedFraudWindow
        ? 'Отметка в окне после пароля администратора и смены времени (до синхронизации часов)'
        : 'Отметка после пароля администратора и смены времени терминала — недействительна';
    }

    const trustedMs = occurredAt.getTime();
    const prevMs = lastEventAt && !Number.isNaN(lastEventAt.getTime()) ? lastEventAt.getTime() : 0;
    const nextLastEventAt = extra.clockRollback || extra.clockSkew
      ? lastEventAt && !Number.isNaN(lastEventAt.getTime())
        ? lastEventAt.toISOString()
        : lastTrustedClock && !Number.isNaN(lastTrustedClock.getTime())
          ? lastTrustedClock.toISOString()
          : now.toISOString()
      : new Date(Math.max(trustedMs, prevMs, now.getTime())).toISOString();

    const punchClean =
      extra.isValid !== false &&
      !extra.clockRollback &&
      !extra.clockSkew &&
      !extra.adminLoginBlocked &&
      absSkewMs <= AttendanceService.CLOCK_SKEW_MS;

    meta.clockGuard = {
      ...guard,
      lastSerial: Math.max(serial || 0, lastSerial || 0),
      lastEventAt: nextLastEventAt,
      lastHeartbeatAt: now.toISOString(),
      punchLock,
      ...(punchClean
        ? {
            lastTrustedDeviceClockAt: new Date(
              Math.max(
                opts.occurredAt.getTime(),
                lastTrustedClock && !Number.isNaN(lastTrustedClock.getTime())
                  ? lastTrustedClock.getTime()
                  : 0,
              ),
            ).toISOString(),
          }
        : {}),
    };
    await this.prisma.device.update({
      where: { id: device.id },
      data: {
        meta: meta as Prisma.InputJsonValue,
        lastSeenAt: now,
        status: punchLock.active === true ? 'locked' : 'online',
      },
    });
    return { occurredAt, extra };
  }

  /** Body tenantId cannot attach a device that already belongs to another company. */
  private async rejectIngestDeviceTenantMismatch(dto: IngestPunchDto) {
    const uuidRe =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const or: Prisma.DeviceWhereInput[] = [];
    if (dto.deviceId) {
      if (uuidRe.test(dto.deviceId)) or.push({ id: dto.deviceId });
      or.push({ gatewayRef: dto.deviceId });
    }
    if (dto.gatewayRef) or.push({ gatewayRef: dto.gatewayRef });
    if (dto.serialNumber) or.push({ serialNumber: dto.serialNumber });
    if (!or.length) return;

    const foreign = await this.prisma.device.findFirst({
      where: { tenantId: { not: dto.tenantId }, OR: or },
      select: { id: true },
    });
    if (foreign) {
      throw new ForbiddenException('Device does not belong to tenant');
    }
  }

  async ingestPunch(dto: IngestPunchDto) {
    const tenantId = dto.tenantId;
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, isActive: true },
      select: { id: true },
    });
    if (!tenant) {
      throw new BadRequestException('Unknown or inactive tenant');
    }
    await this.rejectIngestDeviceTenantMismatch(dto);

    let deviceId: string | null = null;

    if (dto.deviceId) {
      const byId = await this.prisma.device.findFirst({
        where: { tenantId, id: dto.deviceId },
      });
      if (byId) deviceId = byId.id;
    }

    if (!deviceId && (dto.gatewayRef || dto.deviceId || dto.serialNumber)) {
      const device = await this.prisma.device.findFirst({
        where: {
          tenantId,
          OR: [
            dto.gatewayRef ? { gatewayRef: dto.gatewayRef } : undefined,
            dto.deviceId ? { gatewayRef: dto.deviceId } : undefined,
            dto.serialNumber ? { serialNumber: dto.serialNumber } : undefined,
          ].filter(Boolean) as Prisma.DeviceWhereInput[],
        },
      });
      if (device) {
        deviceId = device.id;
        const meta = this.asMeta(device.meta);
        const guard =
          meta.clockGuard && typeof meta.clockGuard === 'object' && !Array.isArray(meta.clockGuard)
            ? (meta.clockGuard as Record<string, unknown>)
            : {};
        const lock =
          guard.punchLock && typeof guard.punchLock === 'object' && !Array.isArray(guard.punchLock)
            ? (guard.punchLock as Record<string, unknown>)
            : {};
        await this.prisma.device.update({
          where: { id: device.id },
          data: {
            status: lock.active === true ? 'locked' : 'online',
            lastSeenAt: new Date(),
          },
        });
      }
    }

    let employeeId = dto.employeeId ?? null;
    if (!employeeId && dto.employeeExternalId) {
      const ext = dto.employeeExternalId.trim();
      const emp = await this.prisma.employee.findFirst({
        where: {
          tenantId,
          OR: [
            { externalId: ext },
            { tabNumber: ext },
            // Hikvision often sends "1"; HR may store "0001"
            ...(ext.match(/^\d+$/)
              ? [{ tabNumber: ext.padStart(4, '0') }, { tabNumber: ext.padStart(10, '0') }]
              : []),
          ],
        },
      });
      employeeId = emp?.id ?? null;
    }

    if (!employeeId) {
      await this.prisma.problemMark.create({
        data: {
          tenantId,
          reason: 'unknown_employee',
          payload: dto as unknown as Prisma.InputJsonValue,
        },
      });
      this.logger.warn(`Problem mark: unknown employee for punch ${dto.employeeExternalId}`);
      return { ok: false, reason: 'unknown_employee' };
    }

    let visitor = false;
    let visitorLocationId: string | null = null;
    if (deviceId) {
      const punchDevice = await this.prisma.device.findFirst({
        where: { id: deviceId, tenantId },
        select: { id: true, locationId: true, meta: true },
      });
      if (punchDevice?.locationId) {
        const belongs = await this.employeeBelongsToLocation(
          tenantId,
          employeeId,
          punchDevice.locationId,
        );
        if (!belongs) {
          visitor = true;
          visitorLocationId = punchDevice.locationId;
          void this.ensureEmployeeOnDevice(tenantId, punchDevice.id, employeeId).catch(
            (e) =>
              this.logger.warn(
                `visitor face sync failed device=${punchDevice.id} emp=${employeeId}: ${
                  e instanceof Error ? e.message : e
                }`,
              ),
          );
          void this.ensureVisitLocationGrant(
            tenantId,
            employeeId,
            punchDevice.locationId,
          ).catch((e) =>
            this.logger.warn(
              `visitor grant failed emp=${employeeId} loc=${punchDevice.locationId}: ${
                e instanceof Error ? e.message : e
              }`,
            ),
          );
        }
      }
    }

    let occurredAt = new Date(dto.occurredAt);
    const guardResult = await this.applyClockGuard({
      tenantId,
      deviceId,
      source: dto.source,
      occurredAt,
      raw: dto.raw,
      employeeExternalId: dto.employeeExternalId,
      employeeId,
    });
    occurredAt = guardResult.occurredAt;
    const photoB64 = this.extractPunchPhotoBase64(dto);
    const photoAllowed = photoB64
      ? await this.isMarkPhotoCaptureEnabled(tenantId, dto.direction)
      : false;

    // Dedupe: same employee within В±60s of this punch (not all future marks).
    const recent = await this.prisma.attendanceMark.findFirst({
      where: {
        tenantId,
        employeeId,
        occurredAt: {
          gte: new Date(occurredAt.getTime() - 60_000),
          lte: new Date(occurredAt.getTime() + 60_000),
        },
      },
      orderBy: { occurredAt: 'asc' },
    });
    if (recent) {
      if (photoB64 && photoAllowed) {
        await this.mergeMarkCapturePhoto(recent, tenantId, photoB64);
      }
      return { ok: true, deduped: true, markId: recent.id };
    }

    let rawPayload = this.stripPunchPhoto(dto.raw) as Prisma.InputJsonValue | undefined;
    if (photoB64 && photoAllowed) {
      const stored = await this.storeCapturePhoto(tenantId, photoB64);
      if (stored) {
        rawPayload = {
          ...((rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
            ? rawPayload
            : {}) as Record<string, unknown>),
          photoUrl: stored.url,
          photoKey: stored.key,
        } as Prisma.InputJsonValue;
      }
    }

    if (visitor) {
      rawPayload = {
        ...((rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
          ? rawPayload
          : {}) as Record<string, unknown>),
        visitor: true,
        visitorLocationId,
      } as Prisma.InputJsonValue;
    }

    const tamper = this.clockTamperFromRaw(dto.raw);
    if (tamper.tamper) {
      const mins = Math.round(Math.abs(tamper.drift) / 60);
      const note = `Время терминала не совпадает с сервером (сдвиг ${mins} мин) — отметка недействительна`;
      rawPayload = {
        ...((rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
          ? rawPayload
          : {}) as Record<string, unknown>),
        clockTamper: true,
        clockSkew: true,
        isValid: false,
        clockDriftSeconds: tamper.drift,
        deviceOccurredAt: tamper.deviceOccurredAt || dto.occurredAt,
        note,
      } as Prisma.InputJsonValue;
      const emp = await this.prisma.employee.findFirst({
        where: { id: employeeId, tenantId },
        select: { firstName: true, lastName: true, middleName: true },
      });
      await this.prisma.problemMark.create({
        data: {
          tenantId,
          reason: 'device_clock_skew',
          payload: {
            employeeExternalId: dto.employeeExternalId,
            employeeName: emp
              ? [emp.lastName, emp.firstName, emp.middleName].filter(Boolean).join(' ')
              : dto.employeeExternalId,
            deviceId,
            deviceOccurredAt: tamper.deviceOccurredAt || dto.occurredAt,
            serverReceivedAt: new Date().toISOString(),
            clockDriftSeconds: tamper.drift,
            note,
          },
        },
      });
      this.logger.warn(
        `Clock skew punch employee=${dto.employeeExternalId} drift=${tamper.drift}s`,
      );
    }

    // Always keep terminal stamp for display / later repair.
    {
      const base =
        rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
          ? { ...(rawPayload as Record<string, unknown>) }
          : {};
      if (!base.deviceOccurredAt && !base.device_occurred_at) {
        base.deviceOccurredAt = dto.occurredAt;
      }
      rawPayload = base as Prisma.InputJsonValue;
    }

    if (Object.keys(guardResult.extra).length) {
      rawPayload = {
        ...((rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
          ? rawPayload
          : {}) as Record<string, unknown>),
        ...guardResult.extra,
      } as Prisma.InputJsonValue;
    }

    // Face terminal punch without capture → keep row (red) but exclude from timesheet.
    {
      let ignorePhotos = false;
      if (deviceId) {
        const d = await this.prisma.device.findFirst({
          where: { id: deviceId, tenantId },
          select: { meta: true },
        });
        const meta = this.asMeta(d?.meta);
        ignorePhotos = meta.ignorePhotos === true;
      }
      const payloadObj =
        rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
          ? { ...(rawPayload as Record<string, unknown>) }
          : {};
      const needsPhoto =
        this.sourceRequiresCapturePhoto(dto.source) && !ignorePhotos;
      const hasPhoto = this.markHasCapturePhoto(payloadObj);
      if (needsPhoto && !hasPhoto && payloadObj.isValid !== false) {
        payloadObj.isValid = false;
        payloadObj.missingCapturePhoto = true;
        payloadObj.note =
          (typeof payloadObj.note === 'string' && payloadObj.note) ||
          'Нет фото отметки с терминала — не учитывается в табеле';
        rawPayload = payloadObj as Prisma.InputJsonValue;
        await this.prisma.problemMark.create({
          data: {
            tenantId,
            reason: 'missing_capture_photo',
            payload: {
              employeeExternalId: dto.employeeExternalId,
              employeeId,
              deviceId,
              occurredAt: occurredAt.toISOString(),
              source: dto.source || null,
              note: payloadObj.note,
            } as Prisma.InputJsonValue,
          },
        });
        this.logger.warn(
          `Mark without capture photo employee=${dto.employeeExternalId} source=${dto.source}`,
        );
      } else {
        rawPayload = payloadObj as Prisma.InputJsonValue;
      }
    }

    const mark = await this.prisma.attendanceMark.create({
      data: {
        tenantId,
        employeeId,
        deviceId,
        employeeExternalId: dto.employeeExternalId,
        direction: dto.direction,
        occurredAt,
        source: dto.source ?? 'manual',
        rawPayload,
      },
    });

    const day = await this.recalcDay(tenantId, employeeId, occurredAt);
    if (day) {
      await this.notifyTerminalArrival(tenantId, employeeId, mark, day).catch((e) =>
        this.logger.warn(`Terminal arrival notice failed: ${e instanceof Error ? e.message : e}`),
      );
    }
    void this.sendPunchToTelegram(tenantId, employeeId, mark, day).catch((e) =>
      this.logger.warn(`Telegram punch notice failed: ${e instanceof Error ? e.message : e}`),
    );
    return { ok: true, markId: mark.id, deviceId, visitor };
  }

  /**
   * Every live punch (terminal, phone, QR, HR-added) goes to the employee's linked Telegram chat.
   * History a device uploads later and bulk imports are skipped so a sync does not flood the chat.
   */
  private async sendPunchToTelegram(
    tenantId: string,
    employeeId: string,
    mark: { occurredAt: Date; source: string; deviceId: string | null; direction: PunchDirection; rawPayload: unknown },
    day: { status: DayStatus; lateMinutes: number; firstInAt: Date | null; lastOutAt: Date | null } | null,
  ) {
    if (mark.source === 'import') return;
    if (Date.now() - mark.occurredAt.getTime() > TERMINAL_NOTICE_MAX_AGE_MS) return;

    const device = mark.deviceId
      ? await this.prisma.device.findFirst({
          where: { id: mark.deviceId, tenantId },
          select: { name: true, location: { select: { name: true } } },
        })
      : null;
    const payload = this.asMeta(mark.rawPayload);
    const byManager = mark.source === 'manager_kiosk';
    const markedBy = this.asMeta(payload.markedBy);
    const place =
      device?.location?.name ||
      device?.name ||
      (byManager && typeof payload.locationName === 'string' ? payload.locationName : '');
    const time = new Intl.DateTimeFormat('ru-RU', {
      timeZone: ATTENDANCE_TZ,
      hour: '2-digit',
      minute: '2-digit',
    }).format(mark.occurredAt);
    const at = mark.occurredAt.getTime();
    const firstIn = day?.firstInAt?.getTime() === at;
    const isIn =
      mark.direction === PunchDirection.IN || (mark.direction === PunchDirection.AUTO && firstIn);
    const isOut =
      mark.direction === PunchDirection.OUT ||
      (mark.direction === PunchDirection.AUTO && !firstIn && day?.lastOutAt?.getTime() === at);
    const head = isIn ? '🟢 Kirish' : isOut ? '🔴 Chiqish' : '📍 Belgi';
    const via = device
      ? 'Terminal'
      : byManager
        ? `Rahbar telefoni${typeof markedBy.name === 'string' && markedBy.name ? ` (${markedBy.name})` : ''}`
        : mark.source === 'qr'
          ? 'QR-kod'
          : mark.source === 'manual'
            ? 'Qo‘lda qo‘shildi (HR)'
            : 'Telefon';

    const lines = [`${head} qayd etildi · ${time}`, `${via}${place ? `: ${place}` : ''}`];
    if (isIn && firstIn && day) {
      lines.push(day.status === DayStatus.late ? `⚠️ ${day.lateMinutes} daqiqa kechikish` : '✅ O‘z vaqtida');
    }
    if (payload.isValid === false) {
      const note = typeof payload.note === 'string' && payload.note ? `: ${payload.note}` : '';
      lines.push(`❗ Tabelda hisobga olinmadi${note}`);
    }
    await this.notifications.telegramToEmployee(tenantId, employeeId, 'attendance_arrival', lines.join('\n'));
  }

  async recalcDay(tenantId: string, employeeId: string, when: Date) {
    const rangeStart = startOfLocalDay(when);
    const next = startOfNextLocalDay(when);
    const workDate = workDateOnly(when);

    const marksRaw = await this.prisma.attendanceMark.findMany({
      where: {
        tenantId,
        employeeId,
        occurredAt: { gte: rangeStart, lt: next },
      },
      orderBy: { occurredAt: 'asc' },
    });

    const marks = marksRaw.filter((m) => {
      const payload =
        m.rawPayload &&
        typeof m.rawPayload === 'object' &&
        !Array.isArray(m.rawPayload)
          ? (m.rawPayload as Record<string, unknown>)
          : {};
      return payload.isValid !== false;
    });

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenantId },
      include: { schedule: true },
    });

    const settings = mergeScheduleSettings(employee?.schedule?.settings);
    const pattern = (settings.weekPattern ?? '6/1') as WeekPattern;
    const trackLate = settings.trackLate !== false;
    const trackEarly = settings.trackEarly !== false;
    const delayMode = settings.delayMode ?? 'allowed';
    const graceOut = settings.graceOutMinutes ?? 0;

    const firstIn = marks[0] ?? null;
    const lastOutOfficial = officialLastOutEnabled(
      marks.length,
      new Date(),
      workDate,
      employee?.schedule?.endTime ?? '18:00',
    );
    const lastOut = lastOutOfficial ? marks[marks.length - 1] : null;

    for (let i = 0; i < marks.length; i++) {
      const role = roleForDayMark(i, marks.length, lastOutOfficial);
      const mark = marks[i];
      const prev =
        mark.rawPayload &&
        typeof mark.rawPayload === 'object' &&
        !Array.isArray(mark.rawPayload)
          ? { ...(mark.rawPayload as Record<string, unknown>) }
          : {};
      const nextType =
        role === 'in' ? 'in' : role === 'out' ? 'out' : 'estimated_out';
      const nextDir =
        role === 'in'
          ? PunchDirection.IN
          : role === 'out'
            ? PunchDirection.OUT
            : PunchDirection.AUTO;
      const prevType = String(prev.markType || '');
      const keepManual =
        prevType === 'break_in' ||
        prevType === 'break_out' ||
        prevType === 'перерыв приход' ||
        prevType === 'перерыв уход';
      if (keepManual) continue;
      if (prev.markType === nextType && mark.direction === nextDir && prev.dayRole === role) {
        if (nextType === 'estimated_out' && (prev.photoKey || prev.photoUrl)) {
          const before = Boolean(prev.photoKey || prev.photoUrl);
          await this.stripEstimatedOutPhotoIfDisabled(tenantId, prev);
          if (before && !(prev.photoKey || prev.photoUrl)) {
            await this.prisma.attendanceMark.update({
              where: { id: mark.id },
              data: { rawPayload: prev as Prisma.InputJsonValue },
            });
          }
        }
        continue;
      }
      prev.markType = nextType;
      prev.dayRole = role;
      prev.markTypeLabel =
        role === 'in' ? 'Приход' : role === 'out' ? 'Уход' : 'Примерный уход';

      // If mid-day mark becomes «Примерный уход» and photo capture is disabled for it — drop stored photo.
      if (nextType === 'estimated_out') {
        await this.stripEstimatedOutPhotoIfDisabled(tenantId, prev);
      }

      await this.prisma.attendanceMark.update({
        where: { id: mark.id },
        data: {
          direction: nextDir,
          rawPayload: prev as Prisma.InputJsonValue,
        },
      });
    }

    let status: DayStatus = DayStatus.not_started;
    let lateMinutes = 0;
    let earlyLeaveMinutes = 0;

    // Approved leave wins over punch recalculation (unless forced later)
    const existingDay = await this.prisma.attendanceDay.findUnique({
      where: {
        tenantId_employeeId_workDate: { tenantId, employeeId, workDate },
      },
    });
    if (existingDay?.status === DayStatus.leave && !firstIn) {
      return existingDay;
    }
    if (existingDay?.status === DayStatus.leave && firstIn) {
      await this.prisma.attendanceDay.update({
        where: { id: existingDay.id },
        data: {
          firstInAt: firstIn.occurredAt,
          lastOutAt: lastOut?.occurredAt ?? existingDay.lastOutAt,
        },
      });
      return this.prisma.attendanceDay.findUniqueOrThrow({
        where: { id: existingDay.id },
      });
    }

    // A timesheet correction is an HR decision: later punches only refresh the times.
    if (existingDay && (await this.isDayCorrected(tenantId, existingDay))) {
      return this.prisma.attendanceDay.update({
        where: { id: existingDay.id },
        data: {
          firstInAt: firstIn?.occurredAt ?? existingDay.firstInAt,
          lastOutAt: lastOut?.occurredAt ?? existingDay.lastOutAt,
        },
      });
    }

    // Production / week pattern: day off (no punches в†’ day_off; punches still recorded as work)
    const plannedOff = isDayOffByPattern(workDate, pattern);
    if (plannedOff && !firstIn) {
      status = DayStatus.day_off;
      return this.prisma.attendanceDay.upsert({
        where: {
          tenantId_employeeId_workDate: { tenantId, employeeId, workDate },
        },
        create: {
          tenantId,
          employeeId,
          workDate,
          status,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
        },
        update: {
          status,
          firstInAt: null,
          lastOutAt: null,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
        },
      });
    }

    if (firstIn) {
      status = DayStatus.on_time;
      if (trackLate) {
        const start = employee?.schedule?.startTime ?? '09:00';
        const grace = employee?.schedule?.graceMinutes ?? 15;
        // Дозволено (allowed/loyal): late only after start+grace
        // Строго (strict): late counted from raw start
        const graceUsed = delayMode === 'strict' ? 0 : grace;
        const plannedFixed = parseHmToDate(workDate, start);
        const plannedWithGrace = new Date(
          plannedFixed.getTime() + graceUsed * 60_000,
        );
        if (firstIn.occurredAt > plannedWithGrace) {
          status = DayStatus.late;
          lateMinutes = Math.round(
            (firstIn.occurredAt.getTime() - plannedWithGrace.getTime()) / 60000,
          );
          // If «считать опоздание в дозволенной зоне» — also count minutes inside grace
          if (settings.lateInGraceZone && delayMode !== 'strict' && grace > 0) {
            if (firstIn.occurredAt > plannedFixed) {
              lateMinutes = Math.round(
                (firstIn.occurredAt.getTime() - plannedFixed.getTime()) / 60000,
              );
            }
          }
        }
      }

      if (trackEarly && lastOut) {
        const end = employee?.schedule?.endTime ?? '18:00';
        const plannedOutBase = parseHmToDate(workDate, end);
        const plannedOut = new Date(
          plannedOutBase.getTime() - graceOut * 60_000,
        );
        if (lastOut.occurredAt < plannedOut) {
          earlyLeaveMinutes = Math.round(
            (plannedOut.getTime() - lastOut.occurredAt.getTime()) / 60000,
          );
        }
      }
    }

    return this.prisma.attendanceDay.upsert({
      where: {
        tenantId_employeeId_workDate: { tenantId, employeeId, workDate },
      },
      create: {
        tenantId,
        employeeId,
        workDate,
        status,
        firstInAt: firstIn?.occurredAt ?? null,
        lastOutAt: lastOut?.occurredAt ?? null,
        lateMinutes,
        earlyLeaveMinutes,
      },
      update: {
        status,
        firstInAt: firstIn?.occurredAt ?? null,
        lastOutAt: lastOut?.occurredAt ?? null,
        lateMinutes,
        earlyLeaveMinutes,
      },
    });
  }

  private async isDayCorrected(
    tenantId: string,
    day: { employeeId: string; workDate: Date; correctionId: string | null },
  ) {
    if (day.correctionId) return true;
    const adjusted = await this.prisma.timesheetAdjustment.count({
      where: { tenantId, employeeId: day.employeeId, workDate: day.workDate },
    });
    return adjusted > 0;
  }

  async latenessRules(tenantId: string): Promise<LatenessRules> {
    const { system } = await this.settings.getSystemSettings(tenantId);
    return system.lateness;
  }

  /** Month's days with the excused-lateness verdict applied (allowance spent in date order). */
  async daysWithLateAllowance<T extends { workDate: Date; status: DayStatus; lateMinutes: number }>(
    tenantId: string,
    days: T[],
    rules?: LatenessRules,
  ) {
    const r = rules ?? (await this.latenessRules(tenantId));
    return applyLateAllowance(
      days.map((d) => ({ ...d, date: d.workDate.toISOString().slice(0, 10) })),
      r,
    );
  }

  /**
   * Phone punches already show the result on screen; a terminal does not, so the employee gets
   * an in-app notice for the first arrival of the day with the on-time / late verdict.
   */
  private async notifyTerminalArrival(
    tenantId: string,
    employeeId: string,
    mark: { id: string; occurredAt: Date; source: string; deviceId: string | null; rawPayload: unknown },
    day: { workDate: Date; status: DayStatus; lateMinutes: number; firstInAt: Date | null },
  ) {
    if (PHONE_PUNCH_SOURCES.has(mark.source)) return;
    if (!mark.deviceId && !this.sourceRequiresCapturePhoto(mark.source)) return;
    const payload = this.asMeta(mark.rawPayload);
    if (payload.isValid === false) return;
    if (day.firstInAt?.getTime() !== mark.occurredAt.getTime()) return;
    if (Date.now() - mark.occurredAt.getTime() > TERMINAL_NOTICE_MAX_AGE_MS) return;

    const rules = await this.latenessRules(tenantId);
    if (!rules.notifyTerminalArrival) return;

    const ymd = day.workDate.toISOString().slice(0, 10);
    const entityId = `${employeeId}:${ymd}`;
    const sent = await this.prisma.notification.findFirst({
      where: { tenantId, entity: 'attendance_arrival', entityId },
      select: { id: true },
    });
    if (sent) return;

    const device = mark.deviceId
      ? await this.prisma.device.findFirst({
          where: { id: mark.deviceId, tenantId },
          select: { name: true, location: { select: { name: true } } },
        })
      : null;
    const place = device?.location?.name || device?.name || '';
    const time = new Intl.DateTimeFormat('ru-RU', {
      timeZone: ATTENDANCE_TZ,
      hour: '2-digit',
      minute: '2-digit',
    }).format(mark.occurredAt);

    let verdict = 'o‘z vaqtida.';
    let tail = '';
    if (day.status === DayStatus.late) {
      verdict = `${day.lateMinutes} daqiqa kechikish.`;
      if (rules.excusedEnabled) {
        const monthStart = new Date(`${ymd.slice(0, 7)}-01T00:00:00.000Z`);
        const monthDays = await this.prisma.attendanceDay.findMany({
          where: {
            tenantId,
            employeeId,
            workDate: { gte: monthStart, lte: day.workDate },
          },
          select: { workDate: true, status: true, lateMinutes: true },
        });
        const judged = await this.daysWithLateAllowance(tenantId, monthDays, rules);
        const today = judged.find((d) => d.date === ymd);
        const used = judged.filter((d) => d.lateExcused).length;
        tail = today?.lateExcused
          ? ` Sababli deb hisoblandi (bu oy ${used}/${rules.excusedPerMonth}), ish kuni to‘liq.`
          : ' Bu kun to‘liq ish kuni hisoblanmaydi. Sababi bo‘lsa, HR korrektirovka qilishi mumkin.';
      }
    }

    await this.notifications.notifyEmployee(tenantId, employeeId, {
      kind: day.status === DayStatus.late ? 'alert' : 'info',
      title: `Ishga kelish qayd etildi · ${time}`,
      body: `Bugun ${time} da terminalda${place ? ` (${place})` : ''} belgi qo‘ydingiz — ${verdict}${tail}`,
      entity: 'attendance_arrival',
      entityId,
      href: '/calendar',
    });
  }

  async finalizeAttendanceDay(tenantId: string, when: Date) {
    const rangeStart = startOfLocalDay(when);
    const next = startOfNextLocalDay(when);
    const rows = await this.prisma.attendanceMark.findMany({
      where: {
        tenantId,
        employeeId: { not: null },
        occurredAt: { gte: rangeStart, lt: next },
      },
      select: { employeeId: true },
      distinct: ['employeeId'],
    });
    for (const row of rows) {
      if (!row.employeeId) continue;
      await this.recalcDay(tenantId, row.employeeId, when);
    }
    return { ok: true, employees: rows.length };
  }

  async finalizeOpenDays(at = new Date()) {
    const tenants = await this.prisma.tenant.findMany({ select: { id: true } });
    const today = startOfLocalDay(at);
    const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    let days = 0;
    for (const t of tenants) {
      await this.finalizeAttendanceDay(t.id, yesterday);
      await this.finalizeAttendanceDay(t.id, today);
      days += 2;
    }
    return { ok: true, tenants: tenants.length, days };
  }

  async markAbsentsForToday(tenantId: string) {
    const workDate = workDateOnly(new Date());
    const actives = await this.prisma.employee.findMany({
      where: { tenantId, status: 'active', employmentType: 'staff' },
      select: { id: true, schedule: { select: { settings: true } } },
    });
    for (const e of actives) {
      const settings = mergeScheduleSettings(e.schedule?.settings);
      if (settings.trackAbsent === false) continue;
      const pattern = (settings.weekPattern ?? '6/1') as WeekPattern;

      const existing = await this.prisma.attendanceDay.findUnique({
        where: {
          tenantId_employeeId_workDate: {
            tenantId,
            employeeId: e.id,
            workDate,
          },
        },
      });

      if (isDayOffByPattern(workDate, pattern)) {
        if (
          !existing ||
          existing.status === DayStatus.not_started ||
          existing.status === DayStatus.day_off
        ) {
          await this.prisma.attendanceDay.upsert({
            where: {
              tenantId_employeeId_workDate: {
                tenantId,
                employeeId: e.id,
                workDate,
              },
            },
            create: {
              tenantId,
              employeeId: e.id,
              workDate,
              status: DayStatus.day_off,
            },
            update: { status: DayStatus.day_off },
          });
        }
        continue;
      }

      if (!existing) {
        await this.prisma.attendanceDay.create({
          data: {
            tenantId,
            employeeId: e.id,
            workDate,
            status: DayStatus.absent,
          },
        });
      } else if (existing.status === DayStatus.not_started) {
        const noon = new Date(workDate);
        noon.setHours(12, 0, 0, 0);
        if (new Date() > noon) {
          await this.prisma.attendanceDay.update({
            where: { id: existing.id },
            data: { status: DayStatus.absent },
          });
        }
      }
    }
    return { ok: true, checked: actives.length };
  }
}
