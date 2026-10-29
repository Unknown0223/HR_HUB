import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { safeJsonForLog, sanitizeGwErrorText } from '../common/redact';

export type GwDeviceRegister = {
  id?: string;
  tenant_id: string;
  name: string;
  serial: string;
  adapter: 'mock' | 'hikvision_isapi' | 'zkteco_push';
  host?: string | null;
  port?: number | null;
  username?: string | null;
  password?: string | null;
  model?: string | null;
  punchLocked?: boolean;
  lastAdminLoginSerial?: number;
  adminLoginAt?: string | null;
};

export type DeviceForGw = {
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
};

export function punchLockFromMeta(meta: unknown): {
  active: boolean;
  lastSerial: number;
  loginAt: string | null;
} {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return { active: false, lastSerial: 0, loginAt: null };
  }
  const guard = (meta as Record<string, unknown>).clockGuard;
  if (!guard || typeof guard !== 'object' || Array.isArray(guard)) {
    return { active: false, lastSerial: 0, loginAt: null };
  }
  const g = guard as Record<string, unknown>;
  const lock =
    g.punchLock && typeof g.punchLock === 'object' && !Array.isArray(g.punchLock)
      ? (g.punchLock as Record<string, unknown>)
      : {};
  const lastSerial = Number(lock.lastSerial ?? g.lastAdminLoginSerial ?? 0);
  const loginAt =
    typeof lock.loginAt === 'string' && lock.loginAt.trim()
      ? lock.loginAt
      : null;
  return {
    active: lock.active === true,
    lastSerial: Number.isFinite(lastSerial) && lastSerial > 0 ? lastSerial : 0,
    loginAt,
  };
}

export type GwSyncFace = {
  employee_external_id: string;
  employee_name: string;
  face_image_base64?: string | null;
};

@Injectable()
export class DeviceGwClient implements OnModuleInit {
  private readonly logger = new Logger(DeviceGwClient.name);
  private announcedUrl: string | null = null;
  /** Short TTL so multi-instance Railway always sees the latest announce from DB. */
  private cachedDbUrl: string | null = null;
  private cachedDbUrlAt = 0;
  private readonly dbUrlTtlMs = 5_000;
  private readonly fetchTimeoutMs = 8_000;
  /** Face JPEG over trycloudflare often needs >8s; abort looked like Cloudflare 502 HTML. */
  private readonly syncFaceTimeoutMs = 90_000;
  private readonly fetchRetries = 1;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  private envBaseUrl(): string {
    return (
      this.config.get<string>('DEVICE_GW_URL') || 'http://127.0.0.1:8800'
    ).replace(/\/$/, '');
  }

  /** Prefer live office-link announce, then env DEVICE_GW_URL (skip dead trycloudflare hosts). */
  private async candidateBaseUrls(tenantId?: string): Promise<string[]> {
    const out: string[] = [];
    const add = (u: string | null | undefined) => {
      const clean = (u || '').trim().replace(/\/$/, '');
      if (!clean || !/^https?:\/\//i.test(clean)) return;
      // Terminal LAN IPs are reach targets, not device-gw (/health).
      if (this.isTerminalLanUrl(clean)) return;
      if (!out.includes(clean)) out.push(clean);
    };
    add(this.announcedUrl);
    const now = Date.now();
    if (this.cachedDbUrl && now - this.cachedDbUrlAt < this.dbUrlTtlMs) {
      add(this.cachedDbUrl);
    } else {
      try {
        const fromDb = await this.loadAnnouncedUrlFromDb(tenantId);
        this.cachedDbUrl = fromDb;
        this.cachedDbUrlAt = now;
        add(fromDb);
      } catch (e) {
        this.logger.warn(`Device GW URL DB refresh failed: ${e}`);
        this.cachedDbUrl = null;
        this.cachedDbUrlAt = now;
      }
    }
    add(this.envBaseUrl());
    return out;
  }

  private async resolveBaseUrl(tenantId?: string): Promise<string> {
    const urls = await this.candidateBaseUrls(tenantId);
    return urls[0] || this.envBaseUrl();
  }

  private clearAnnouncedCache() {
    this.announcedUrl = null;
    this.cachedDbUrl = null;
    this.cachedDbUrlAt = 0;
  }

  private async loadAnnouncedUrlFromDb(
    tenantId?: string,
  ): Promise<string | null> {
    const tid = (tenantId || '').trim();
    if (tid) {
      const row = await this.prisma.tenantSetting.findUnique({
        where: { tenantId: tid },
      });
      if (!row) return null;
      return this.gwUrlFromExtras(row.extras);
    }
    // Legacy boot path: first non-LAN gwUrl (prefer scoped calls with tenantId).
    const rows = await this.prisma.tenantSetting.findMany({ take: 30 });
    for (const row of rows) {
      const clean = this.gwUrlFromExtras(row.extras);
      if (clean) return clean;
    }
    return null;
  }

  private gwUrlFromExtras(extrasRaw: unknown): string | null {
    const extras =
      extrasRaw && typeof extrasRaw === 'object' && !Array.isArray(extrasRaw)
        ? (extrasRaw as Record<string, unknown>)
        : {};
    const link =
      extras.deviceLink &&
      typeof extras.deviceLink === 'object' &&
      !Array.isArray(extras.deviceLink)
        ? (extras.deviceLink as Record<string, unknown>)
        : null;
    if (typeof link?.gwUrl === 'string' && /^https?:\/\//i.test(link.gwUrl)) {
      const clean = link.gwUrl.replace(/\/$/, '');
      if (this.isTerminalLanUrl(clean)) return null;
      return clean;
    }
    return null;
  }

  private async gwFetch(
    path: string,
    init?: RequestInit,
    opts?: { timeoutMs?: number; retries?: number; tenantId?: string },
  ): Promise<Response> {
    const timeoutMs = opts?.timeoutMs ?? this.fetchTimeoutMs;
    const retries = opts?.retries ?? this.fetchRetries;
    const bases = await this.candidateBaseUrls(opts?.tenantId);
    let lastErr: unknown;
    for (const base of bases) {
      for (let attempt = 0; attempt <= retries; attempt++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await fetch(`${base}${path}`, {
            ...init,
            signal: ctrl.signal,
          });
          // Promote working URL so subsequent face sync / register stay on it.
          this.announcedUrl = base;
          this.cachedDbUrl = base;
          this.cachedDbUrlAt = Date.now();
          return res;
        } catch (e) {
          lastErr = e;
          if (attempt < retries) {
            await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
            continue;
          }
        } finally {
          clearTimeout(timer);
        }
      }
    }
    this.clearAnnouncedCache();
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  async onModuleInit() {
    try {
      const url = await this.loadAnnouncedUrlFromDb();
      if (url && this.isTerminalLanUrl(url)) {
        this.logger.warn(
          `Ignoring stored terminal LAN as Device GW URL: ${url}`,
        );
        this.announcedUrl = null;
        this.cachedDbUrl = null;
        this.cachedDbUrlAt = 0;
        return;
      }
      if (url) {
        this.announcedUrl = url;
        this.cachedDbUrl = url;
        this.cachedDbUrlAt = Date.now();
        this.logger.log(`Device GW URL from office-link: ${this.announcedUrl}`);
      }
    } catch (e) {
      this.logger.warn(`Device GW URL load skipped: ${e}`);
    }
  }

  async announceUrl(tenantId: string, url: string) {
    const clean = url.replace(/\/$/, '');
    if (!/^https?:\/\//i.test(clean)) {
      throw new Error('Invalid gateway URL');
    }
    // Never store bare terminal LAN IPs as device-gw base (no /health there).
    if (this.isTerminalLanUrl(clean)) {
      this.logger.warn(
        `Skipping GW announce for terminal LAN URL ${clean} — use reach mode instead`,
      );
      await this.clearGwUrlIfMatches(tenantId, clean);
      return;
    }
    this.announcedUrl = clean;
    this.cachedDbUrl = clean;
    this.cachedDbUrlAt = Date.now();
    const existing = await this.prisma.tenantSetting.findUnique({
      where: { tenantId },
    });
    const extras =
      existing?.extras &&
      typeof existing.extras === 'object' &&
      !Array.isArray(existing.extras)
        ? { ...(existing.extras as Record<string, unknown>) }
        : {};
    extras.deviceLink = {
      gwUrl: clean,
      at: new Date().toISOString(),
    };
    await this.prisma.tenantSetting.upsert({
      where: { tenantId },
      create: { tenantId, extras: extras as Prisma.InputJsonValue },
      update: { extras: extras as Prisma.InputJsonValue },
    });
  }

  /** True for http://192.168.x.x (Hikvision terminal), not cloudflared / local GW. */
  isTerminalLanUrl(url: string): boolean {
    const u = (url || '').trim().replace(/\/$/, '');
    if (!/^http:\/\//i.test(u)) return false;
    if (/trycloudflare\.com|cfargotunnel\.com/i.test(u)) return false;
    if (/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(u)) {
      return false;
    }
    return /^http:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?(\/|$)/i.test(
      u,
    );
  }

  /** Drop a poisoned gwUrl that pointed at the terminal instead of device-gw. */
  async clearGwUrlIfMatches(tenantId: string, url: string) {
    const clean = (url || '').trim().replace(/\/$/, '');
    if (!clean) return;
    if (this.announcedUrl?.replace(/\/$/, '') === clean) {
      this.announcedUrl = null;
    }
    if (this.cachedDbUrl?.replace(/\/$/, '') === clean) {
      this.cachedDbUrl = null;
      this.cachedDbUrlAt = 0;
    }
    const existing = await this.prisma.tenantSetting.findUnique({
      where: { tenantId },
    });
    if (!existing) return;
    const extras =
      existing.extras &&
      typeof existing.extras === 'object' &&
      !Array.isArray(existing.extras)
        ? { ...(existing.extras as Record<string, unknown>) }
        : {};
    const link =
      extras.deviceLink &&
      typeof extras.deviceLink === 'object' &&
      !Array.isArray(extras.deviceLink)
        ? { ...(extras.deviceLink as Record<string, unknown>) }
        : null;
    const current =
      typeof link?.gwUrl === 'string' ? link.gwUrl.replace(/\/$/, '') : '';
    if (!link || current !== clean) return;
    delete link.gwUrl;
    link.clearedAt = new Date().toISOString();
    link.clearReason = 'terminal_lan_not_gw';
    extras.deviceLink = link;
    await this.prisma.tenantSetting.update({
      where: { tenantId },
      data: { extras: extras as Prisma.InputJsonValue },
    });
  }

  /** Current public/base URL used for GW calls (memory → DB → env). */
  async currentBaseUrl(): Promise<string> {
    return this.resolveBaseUrl();
  }

  mapAdapter(adapterType?: string | null): 'mock' | 'hikvision_isapi' | 'zkteco_push' {
    const t = (adapterType || 'mock').toLowerCase();
    if (t === 'hikvision' || t === 'hikvision_isapi') return 'hikvision_isapi';
    if (t === 'zkteco' || t === 'zkteco_push') return 'zkteco_push';
    return 'mock';
  }

  registerFromDevice(d: DeviceForGw) {
    const lock = punchLockFromMeta(d.meta);
    return this.registerDevice({
      id: d.id,
      tenant_id: d.tenantId,
      name: d.name,
      serial: d.serialNumber,
      adapter: this.mapAdapter(d.adapterType),
      host: d.host,
      port: d.port,
      username: d.username,
      password: d.passwordEnc,
      model: d.model,
      punchLocked: lock.active,
      lastAdminLoginSerial: lock.lastSerial,
      adminLoginAt: lock.loginAt,
    });
  }

  async registerDevice(body: GwDeviceRegister) {
    try {
      const payload: Record<string, unknown> = {
        tenant_id: body.tenant_id,
        name: body.name,
        serial: body.serial,
        adapter: body.adapter,
      };
      if (body.id) payload.id = body.id;
      if (body.host) payload.host = body.host;
      if (body.port != null) payload.port = body.port;
      else payload.port = 80;
      if (body.username) payload.username = body.username;
      if (body.password) payload.password = body.password;
      if (body.model) payload.model = body.model;
      payload.punch_locked = body.punchLocked === true;
      payload.last_admin_login_serial = body.lastAdminLoginSerial ?? 0;
      if (body.adminLoginAt) payload.admin_login_at = body.adminLoginAt;

      const res = await this.gwFetch(
        `/devices`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        { tenantId: body.tenant_id },
      );
      if (!res.ok) {
        const text = await res.text();
        this.logger.warn(
          `GW register failed ${res.status}: ${text} payload=${safeJsonForLog(payload)}`,
        );
        return null;
      }
      return (await res.json()) as { id: string; status: string };
    } catch (e) {
      this.logger.warn(`GW register unavailable: ${e}`);
    }
    return null;
  }

  async heartbeat(gatewayRef: string) {
    try {
      const res = await this.gwFetch(`/devices/${gatewayRef}/heartbeat`, {
        method: 'POST',
      });
      if (!res.ok) return null;
      return (await res.json()) as { status: string };
    } catch {
      return null;
    }
  }

  async syncFace(gatewayRef: string, body: GwSyncFace) {
    const maxAttempts = 3;
    let lastErr: Error | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await this.gwFetch(
          `/devices/${gatewayRef}/sync-face`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          },
          { timeoutMs: this.syncFaceTimeoutMs, retries: 1 },
        );
        if (!res.ok) {
          const text = await res.text();
          const clean = sanitizeGwErrorText(text, { status: res.status });
          const err = new Error(`GW sync-face ${res.status}: ${clean}`);
          // Transient tunnel / proxy blips — retry a couple of times.
          if (
            (res.status === 502 || res.status === 503 || res.status === 504) &&
            attempt < maxAttempts
          ) {
            lastErr = err;
            await new Promise((r) => setTimeout(r, 800 * attempt));
            continue;
          }
          throw err;
        }
        return (await res.json()) as {
          synced: boolean;
          face_enrolled: boolean;
          adapter: string;
        };
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        lastErr = err;
        const msg = err.message.toLowerCase();
        const retryable =
          msg.includes('abort') ||
          msg.includes('timeout') ||
          msg.includes('fetch failed') ||
          msg.includes('502') ||
          msg.includes('503') ||
          msg.includes('504');
        if (retryable && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 800 * attempt));
          continue;
        }
        throw err;
      }
    }
    throw lastErr ?? new Error('GW sync-face failed');
  }

  async deleteUser(gatewayRef: string, employeeExternalId: string) {
    const res = await this.gwFetch(`/devices/${gatewayRef}/delete-user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employee_external_id: employeeExternalId }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(
        `GW delete-user ${res.status}: ${sanitizeGwErrorText(text, {
          status: res.status,
        })}`,
      );
    }
    return (await res.json()) as {
      deleted: boolean;
      adapter: string;
    };
  }

  async health() {
    try {
      const res = await this.gwFetch(`/health`);
      if (!res.ok) return { ok: false };
      return { ok: true, ...(await res.json()) };
    } catch {
      return { ok: false };
    }
  }

  async remoteCommand(
    gatewayRef: string,
    action: 'heartbeat' | 'sync_clock' | 'pull_events' | 'open_door' | 'reboot',
  ) {
    const res = await this.gwFetch(`/devices/${gatewayRef}/remote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      body = { detail: text };
    }
    if (!res.ok) {
      const err = new Error(
        typeof body.detail === 'string' ? body.detail : gwDetail(text, `GW remote ${res.status}`),
      ) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return body as { ok?: boolean; action?: string; status?: string; count?: number };
  }

  async changePassword(gatewayRef: string, newPassword: string) {
    const res = await this.gwFetch(`/devices/${gatewayRef}/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ new_password: newPassword }),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(gwDetail(text, `GW change-password ${res.status}`)) as Error & {
        status?: number;
      };
      err.status = res.status;
      throw err;
    }
    return (text ? JSON.parse(text) : {}) as { ok: boolean; device_id: string };
  }

  async verifyPassword(gatewayRef: string, password: string) {
    const res = await this.gwFetch(`/devices/${gatewayRef}/verify-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(gwDetail(text, `GW verify-password ${res.status}`)) as Error & {
        status?: number;
      };
      err.status = res.status;
      throw err;
    }
    return (text ? JSON.parse(text) : {}) as { ok: boolean; device_id: string };
  }
}

function gwDetail(text: string, fallback: string): string {
  const raw = (text || '').trim();
  if (!raw) return fallback;
  try {
    const body = JSON.parse(raw) as { detail?: unknown; message?: unknown };
    if (typeof body.detail === 'string' && body.detail.trim()) return body.detail;
    if (Array.isArray(body.detail)) {
      return body.detail
        .map((item) => {
          if (item && typeof item === 'object' && 'msg' in item) {
            return String((item as { msg: unknown }).msg);
          }
          return String(item);
        })
        .filter(Boolean)
        .join('; ');
    }
    if (typeof body.message === 'string' && body.message.trim()) return body.message;
  } catch {
    /* not JSON */
  }
  // Cloudflare / proxy HTML error pages must never leak into UI.
  const lower = raw.toLowerCase();
  if (
    lower.startsWith('<!doctype') ||
    lower.startsWith('<html') ||
    lower.includes('cloudflare tunnel error') ||
    lower.includes('<title>')
  ) {
    return (
      'Связь с терминалом недоступна (Cloudflare tunnel / office-link). ' +
      'Запустите Worklyn Link и повторите.'
    );
  }
  return raw.length > 400 ? `${raw.slice(0, 400)}…` : raw;
}
