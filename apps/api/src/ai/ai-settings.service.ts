import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { isProductionEnv, resolveJwtSecret } from '../auth/jwt-secret';
import { PROVIDER_PRESETS, pickReplacementModel, presetOf, type ProviderKind, type ResolvedProvider } from './ai-providers';
import { callChat, errorKindFromText, LlmError, retryAfterFromText, type LlmErrorKind, type ToolSpec } from './llm-client';
import { friendlyReason, LlmRouter } from './llm-router';

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The stored error is raw provider text; the settings page shows this plain-language version. */
function storedErrorReason(text: string | null, opts: { kind?: LlmErrorKind; at?: Date | null; until?: number } = {}): string | null {
  if (!text) return null;
  const k = opts.kind ?? errorKindFromText(text);
  let left: number | null = null;
  if (k === 'rate_limit' || k === 'quota') {
    if (opts.until) left = opts.until - Date.now();
    else {
      const retry = retryAfterFromText(text);
      left = retry && opts.at ? retry - (Date.now() - opts.at.getTime()) : retry;
    }
    if (left !== null && left <= 0) left = null;
  }
  return sentence(friendlyReason(k, left, text));
}

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;

export type ProviderInput = {
  kind?: string;
  label?: string;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  enabled?: boolean;
};

const PRIVATE_HOST =
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0|\[?::1\]?$)|\.internal$|\.local$/i;

/** Replacement model named in a "model retired" error, e.g. "use models/gemini-3.5-flash". */
export function suggestedModel(message: string): string | null {
  const m =
    /\buse\s+(?:the\s+)?(?:model\s+)?models\/([\w.:-]+)/i.exec(message) ??
    /\buse\s+(?:the\s+)?model\s+[`'"]?([\w.:\/-]+)/i.exec(message);
  const id = m?.[1].replace(/[.:]+$/, '') ?? '';
  return id.length >= 3 && id.length <= 120 ? id : null;
}

/** Custom endpoints must be public HTTPS: the key would otherwise be sent to an internal service. */
export function normalizeBaseUrl(raw: string, allowLocal = !isProductionEnv()): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new BadRequestException('Адрес API должен быть полной ссылкой, например https://api.example.com/v1');
  }
  const local = PRIVATE_HOST.test(u.hostname);
  if (local && !allowLocal) throw new BadRequestException('Внутренние адреса не допускаются');
  if (u.protocol !== 'https:' && !(local && allowLocal && u.protocol === 'http:')) {
    throw new BadRequestException('Адрес API должен начинаться с https://');
  }
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

@Injectable()
export class AiSettingsService {
  private readonly key: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly router: LlmRouter,
    config: ConfigService,
  ) {
    const secret = (config.get<string>('AI_KEYS_SECRET') ?? '').trim() || resolveJwtSecret(config);
    this.key = createHash('sha256').update(`ai-keys:${secret}`, 'utf8').digest();
  }

  private encrypt(plain: string): string {
    const iv = randomBytes(IV_LEN);
    const c = createCipheriv(ALGO, this.key, iv);
    const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
  }

  private decrypt(b64: string): string | null {
    try {
      const buf = Buffer.from(b64, 'base64');
      const d = createDecipheriv(ALGO, this.key, buf.subarray(0, IV_LEN));
      d.setAuthTag(buf.subarray(IV_LEN, IV_LEN + TAG_LEN));
      return Buffer.concat([d.update(buf.subarray(IV_LEN + TAG_LEN)), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  private envProviders(): ResolvedProvider[] {
    return PROVIDER_PRESETS.filter((p) => p.envKey && (process.env[p.envKey] ?? '').trim()).map((p) => ({
      id: `env:${p.kind}`,
      kind: p.kind,
      label: `${p.label} (сервер)`,
      baseUrl: p.baseUrl,
      model: (process.env[`${p.envKey.replace(/_(API_KEY|TOKEN)$/, '')}_MODEL`] ?? '').trim() || p.defaultModel,
      apiKey: (process.env[p.envKey] ?? '').trim(),
      source: 'env' as const,
    }));
  }

  /** Providers to call, in order: the company's own keys first, then server-wide keys. */
  async resolved(tenantId: string): Promise<ResolvedProvider[]> {
    const rows = await this.prisma.aiProvider.findMany({
      where: { tenantId, enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const own: ResolvedProvider[] = [];
    for (const r of rows) {
      const apiKey = this.decrypt(r.keyEnc);
      if (!apiKey) continue;
      if (r.lastError && r.lastErrorAt && (!r.lastOkAt || r.lastErrorAt > r.lastOkAt)) {
        this.router.restore(r.id, {
          kind: errorKindFromText(r.lastError),
          reason: r.lastError,
          at: r.lastErrorAt.getTime(),
          retryAfterMs: retryAfterFromText(r.lastError),
        });
      }
      own.push({
        id: r.id,
        kind: r.kind as ProviderKind,
        label: r.label,
        baseUrl: r.baseUrl,
        model: r.model,
        apiKey,
        source: 'tenant',
      });
    }
    return [...own, ...this.envProviders()];
  }

  async list(tenantId: string) {
    const rows = await this.prisma.aiProvider.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const status = (id: string) => {
      const c = this.router.cooldownOf(id);
      return c
        ? {
            cooldownUntil: new Date(c.until).toISOString(),
            cooldownReason: storedErrorReason(c.reason, { kind: c.kind, until: c.until }) ?? c.reason,
            cooldownKind: c.kind,
          }
        : null;
    };
    return {
      presets: PROVIDER_PRESETS.map(({ envKey: _e, ...p }) => p),
      providers: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        label: r.label,
        baseUrl: r.baseUrl,
        model: r.model,
        keyHint: r.keyHint,
        keyReadable: this.decrypt(r.keyEnc) !== null,
        enabled: r.enabled,
        lastOkAt: r.lastOkAt,
        lastError: r.lastError,
        lastErrorReason: storedErrorReason(r.lastError, { at: r.lastErrorAt }),
        lastErrorAt: r.lastErrorAt,
        status: status(r.id),
      })),
      serverProviders: this.envProviders().map((p) => ({
        id: p.id,
        kind: p.kind,
        label: p.label,
        model: p.model,
        status: status(p.id),
      })),
    };
  }

  private validated(input: ProviderInput, current?: { kind: string; baseUrl: string; model: string; label: string }) {
    const kind = (input.kind ?? current?.kind ?? '') as ProviderKind;
    const preset = presetOf(kind);
    if (!preset) throw new BadRequestException('Неизвестный тип провайдера');
    const baseUrl =
      kind === 'custom'
        ? normalizeBaseUrl(input.baseUrl ?? current?.baseUrl ?? '')
        : preset.baseUrl;
    const model = (input.model ?? current?.model ?? preset.defaultModel).trim();
    if (!model) throw new BadRequestException('Укажите модель');
    if (model.length > 120) throw new BadRequestException('Слишком длинное имя модели');
    const label = (input.label ?? current?.label ?? '').trim().slice(0, 60) || preset.label;
    return { kind, baseUrl, model, label };
  }

  private keyFields(apiKey: string) {
    const k = apiKey.trim();
    if (k.length < 8 || k.length > 400 || /\s/.test(k)) throw new BadRequestException('Неверный формат ключа API');
    return { keyEnc: this.encrypt(k), keyHint: k.slice(-4) };
  }

  async create(tenantId: string, input: ProviderInput) {
    const v = this.validated(input);
    if (!input.apiKey) throw new BadRequestException('Укажите ключ API');
    const last = await this.prisma.aiProvider.aggregate({ where: { tenantId }, _max: { sortOrder: true } });
    await this.prisma.aiProvider.create({
      data: {
        tenantId,
        ...v,
        ...this.keyFields(input.apiKey),
        enabled: input.enabled ?? true,
        sortOrder: (last._max.sortOrder ?? -1) + 1,
      },
    });
    return this.list(tenantId);
  }

  private async row(tenantId: string, id: string) {
    const row = await this.prisma.aiProvider.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Провайдер не найден');
    return row;
  }

  async update(tenantId: string, id: string, input: ProviderInput) {
    const row = await this.row(tenantId, id);
    const v = this.validated({ ...input, kind: row.kind }, row);
    await this.prisma.aiProvider.update({
      where: { id },
      data: {
        ...v,
        ...(input.apiKey ? this.keyFields(input.apiKey) : {}),
        ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
        ...(input.apiKey ? { lastError: null, lastErrorAt: null } : {}),
      },
    });
    this.router.clear(id);
    return this.list(tenantId);
  }

  async remove(tenantId: string, id: string) {
    await this.row(tenantId, id);
    await this.prisma.aiProvider.delete({ where: { id } });
    this.router.clear(id);
    return this.list(tenantId);
  }

  async reorder(tenantId: string, ids: string[]) {
    const rows = await this.prisma.aiProvider.findMany({ where: { tenantId }, select: { id: true } });
    const known = new Set(rows.map((r) => r.id));
    const ordered = ids.filter((id) => known.has(id));
    for (const r of rows) if (!ordered.includes(r.id)) ordered.push(r.id);
    await this.prisma.$transaction(
      ordered.map((id, i) => this.prisma.aiProvider.update({ where: { id }, data: { sortOrder: i } })),
    );
    return this.list(tenantId);
  }

  private async callable(tenantId: string, id: string): Promise<ResolvedProvider> {
    if (id.startsWith('env:')) {
      const p = this.envProviders().find((x) => x.id === id);
      if (!p) throw new NotFoundException('Провайдер не найден');
      return p;
    }
    const row = await this.row(tenantId, id);
    const apiKey = this.decrypt(row.keyEnc);
    if (!apiKey) throw new BadRequestException('Ключ не читается — введите его заново');
    return { id, kind: row.kind as ProviderKind, label: row.label, baseUrl: row.baseUrl, model: row.model, apiKey, source: 'tenant' };
  }

  /** Real request with a tiny tool: proves the key, the model and tool calling all work. */
  async test(tenantId: string, id: string, retried = false): Promise<{
    ok: boolean;
    tools: boolean;
    ms: number;
    message: string;
    kind?: string;
    detail?: string;
  }> {
    const p = await this.callable(tenantId, id);
    const tool: ToolSpec = {
      type: 'function',
      function: {
        name: 'ping',
        description: 'Проверка связи',
        parameters: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      },
    };
    const started = Date.now();
    try {
      const r = await callChat(
        p,
        {
          messages: [
            { role: 'system', content: 'Вызови инструмент ping с ok=true.' },
            { role: 'user', content: 'Проверка' },
          ],
          tools: [tool],
          maxTokens: 200,
        },
        { timeoutMs: 45_000 },
      );
      await this.recordResult(id, null);
      this.router.clear(id);
      const tools = r.toolCalls.some((c) => c.function.name === 'ping');
      return {
        ok: true,
        tools,
        ms: Date.now() - started,
        message: tools
          ? 'Ключ работает, модель поддерживает инструменты'
          : 'Ключ работает, но модель не вызвала инструмент — для отчётов лучше выбрать другую модель',
      };
    } catch (e) {
      const err = e instanceof LlmError ? e : new LlmError('unavailable', (e as Error).message);
      if (err.kind === 'model' && !retried) {
        const next = await this.adoptSuggestedModel(id, err.message);
        if (next) {
          const r = await this.test(tenantId, id, true);
          return r.ok ? { ...r, message: `Модель ${p.model} снята с поддержки — переключено на ${next}. ${r.message}` } : r;
        }
      }
      await this.recordResult(id, err.message);
      return {
        ok: false,
        tools: false,
        ms: Date.now() - started,
        kind: err.kind,
        message: storedErrorReason(err.message, { kind: err.kind, at: new Date() }) ?? sentence(friendlyReason(err.kind)),
        detail: err.message.slice(0, 500),
      };
    }
  }

  async models(tenantId: string, id: string) {
    const p = await this.callable(tenantId, id);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(`${p.baseUrl}/models`, {
        headers: { authorization: `Bearer ${p.apiKey}` },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new BadRequestException(`Список моделей недоступен (HTTP ${res.status})`);
      const j = (await res.json()) as { data?: Array<{ id?: string; name?: string }> } | Array<{ id?: string; name?: string }>;
      const list = Array.isArray(j) ? j : j.data ?? [];
      const ids = list
        .map((m) => String(m.id ?? m.name ?? '').replace(/^models\//, ''))
        .filter(Boolean);
      const free = p.kind === 'openrouter' ? ids.filter((x) => x.endsWith(':free')) : ids;
      return { models: [...new Set(free)].sort().slice(0, 300) };
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException(`Список моделей недоступен: ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Providers retire models with a hint like "use models/gemini-3.5-flash"; adopting it keeps
   * the assistant working without an admin. Returns the new model, or null if nothing changed.
   */
  async adoptSuggestedModel(providerId: string, message: string | undefined): Promise<string | null> {
    if (providerId.startsWith('env:') || !message) return null;
    const row = await this.prisma.aiProvider.findUnique({
      where: { id: providerId },
      select: { model: true, kind: true, tenantId: true },
    });
    if (!row) return null;
    let next = suggestedModel(message);
    if (!next) {
      const { models } = await this.models(row.tenantId, providerId).catch(() => ({ models: [] as string[] }));
      next = pickReplacementModel(row.kind as ProviderKind, models, row.model);
    }
    if (!next || row.model === next) return null;
    await this.prisma.aiProvider.update({ where: { id: providerId }, data: { model: next } });
    this.router.clear(providerId);
    return next;
  }

  async recordResult(providerId: string, error: string | null) {
    if (providerId.startsWith('env:')) return;
    await this.prisma.aiProvider
      .update({
        where: { id: providerId },
        data: error ? { lastError: error.slice(0, 500), lastErrorAt: new Date() } : { lastOkAt: new Date() },
      })
      .catch(() => undefined);
  }
}
