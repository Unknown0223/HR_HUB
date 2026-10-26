import type { ResolvedProvider } from './ai-providers';
import {
  callChat,
  LlmError,
  supportsVision,
  type ChatMessage,
  type ChatRequest,
  type ChatResult,
  type FetchLike,
  type LlmErrorKind,
} from './llm-client';

const hasImages = (messages: ChatMessage[]) =>
  messages.some((m) => m.role === 'user' && Array.isArray(m.content) && m.content.some((c) => c.type === 'image_url'));

const MIN = 60_000;

/** How long a provider is skipped after a failure of each kind (0 = try it again next time). */
export const COOLDOWN_MS: Record<LlmErrorKind, number> = {
  auth: 30 * MIN,
  quota: 60 * MIN,
  rate_limit: MIN,
  model: 30 * MIN,
  too_large: 0,
  bad_request: 0,
  unavailable: 30_000,
  bad_response: 0,
};

/** A placeholder page instead of the API means the network or region is blocked: that does not clear in seconds. */
const BLOCKED_COOLDOWN_MS = 30 * MIN;
const isBlockedStub = (kind: LlmErrorKind, reason: string) => kind === 'unavailable' && /заглушкой/i.test(reason);

/** Short provider-requested pauses are worth waiting out when nothing else is left. */
const MAX_INLINE_WAIT_MS = 10_000;

export type Attempt = {
  providerId: string;
  label: string;
  model: string;
  ok: boolean;
  kind?: LlmErrorKind;
  error?: string;
  retryAfterMs?: number | null;
  ms: number;
};

/** Plain-language reason for the chat UI; the raw provider text stays in `error` for details. */
export function friendlyReason(kind: LlmErrorKind | undefined, retryAfterMs?: number | null, error?: string | null): string {
  const sec = retryAfterMs ? Math.ceil(retryAfterMs / 1000) : null;
  if (kind === 'unavailable' && error && /заглушкой/i.test(error)) {
    return 'API недоступно из этой сети или региона — сервис отвечает заглушкой вместо ответа';
  }
  switch (kind) {
    case 'rate_limit':
      return sec ? `превышен лимит запросов в минуту — освободится через ${sec} с` : 'превышен лимит запросов в минуту';
    case 'quota': {
      if (!retryAfterMs || retryAfterMs < MIN) return 'исчерпан бесплатный лимит на сегодня';
      const hours = Math.floor(retryAfterMs / (60 * MIN));
      const mins = Math.ceil((retryAfterMs % (60 * MIN)) / MIN);
      return `исчерпан бесплатный лимит на сегодня — восстановится через ${hours ? `${hours} ч ` : ''}${mins} мин`;
    }
    case 'auth':
      return 'ключ недействителен или отозван — проверьте его в настройках';
    case 'model':
      return 'модель недоступна для этого ключа';
    case 'too_large':
      return 'запрос слишком большой для этой модели';
    case 'unavailable':
      return 'сервис временно недоступен';
    case 'bad_response':
      return 'сервис вернул повреждённый ответ';
    default:
      return 'провайдер отклонил запрос';
  }
}

export type Cooldown = { until: number; kind: LlmErrorKind; reason: string };

export class AllProvidersFailedError extends Error {
  constructor(readonly attempts: Attempt[]) {
    super(
      attempts.length
        ? `Все AI-провайдеры недоступны: ${attempts.map((a) => `${a.label} — ${a.error}`).join('; ')}`
        : 'AI-провайдеры не настроены',
    );
  }
}

export class LlmRouter {
  private readonly cooldowns = new Map<string, Cooldown>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly opts: {
      fetch?: FetchLike;
      now?: () => number;
      sleep?: (ms: number) => Promise<void>;
      timeoutMs?: number;
    } = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  cooldownOf(providerId: string): Cooldown | null {
    const c = this.cooldowns.get(providerId);
    if (!c) return null;
    if (c.until <= this.now()) {
      this.cooldowns.delete(providerId);
      return null;
    }
    return c;
  }

  private sleepUnless(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return this.sleep(ms);
    if (signal.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => {
        signal.removeEventListener('abort', done);
        resolve();
      };
      signal.addEventListener('abort', done, { once: true });
      void this.sleep(ms).then(done);
    });
  }

  clear(providerId?: string) {
    if (providerId) this.cooldowns.delete(providerId);
    else this.cooldowns.clear();
  }

  private static pauseFor(kind: LlmErrorKind, retryAfterMs: number | null, reason = ''): number {
    if (isBlockedStub(kind, reason)) return BLOCKED_COOLDOWN_MS;
    if (retryAfterMs && (kind === 'rate_limit' || kind === 'unavailable')) {
      return Math.min(Math.max(retryAfterMs, 5_000), 15 * MIN);
    }
    if (retryAfterMs && kind === 'quota') {
      return Math.min(Math.max(retryAfterMs, COOLDOWN_MS.quota), 24 * 60 * MIN);
    }
    return COOLDOWN_MS[kind];
  }

  private penalize(p: ResolvedProvider, e: LlmError) {
    const ms = LlmRouter.pauseFor(e.kind, e.retryAfterMs, e.message);
    if (ms > 0) this.cooldowns.set(p.id, { until: this.now() + ms, kind: e.kind, reason: e.message });
  }

  /**
   * Re-applies a pause recorded before a restart (or by another server instance), so a key whose
   * limit is spent is not asked again first on every request.
   */
  restore(providerId: string, failure: { kind: LlmErrorKind; reason: string; at: number; retryAfterMs: number | null }) {
    if (this.cooldowns.has(providerId)) return;
    const until = failure.at + LlmRouter.pauseFor(failure.kind, failure.retryAfterMs, failure.reason);
    if (until > this.now()) this.cooldowns.set(providerId, { until, kind: failure.kind, reason: failure.reason });
  }

  /**
   * Tries providers in order, skipping ones on cooldown; the first answer wins.
   * The conversation is plain OpenAI format, so any provider can continue where another stopped.
   */
  async chat(
    providers: ResolvedProvider[],
    req: ChatRequest,
    onAttempt?: (a: Attempt) => void,
    wait?: { maxMs: number; onWait?: (label: string, ms: number) => void; signal?: AbortSignal },
  ): Promise<{ result: ChatResult; provider: ResolvedProvider; attempts: Attempt[] }> {
    const maxWait = wait?.maxMs ?? MAX_INLINE_WAIT_MS;
    const attempts: Attempt[] = [];
    let queue = providers.filter((p) => !this.cooldownOf(p.id));
    if (!queue.length && providers.length) {
      // Everything is cooling down: the soonest-to-recover provider is still the best bet.
      queue = [...providers].sort((a, b) => (this.cooldownOf(a.id)?.until ?? 0) - (this.cooldownOf(b.id)?.until ?? 0)).slice(0, 1);
    }
    if (hasImages(req.messages)) {
      // Photos (passports, forms) must be read by a model that sees them; others only get a note.
      queue = [...queue.filter(supportsVision), ...queue.filter((p) => !supportsVision(p))];
    }

    const tryOne = async (p: ResolvedProvider) => {
      if (wait?.signal?.aborted) throw new AllProvidersFailedError(attempts);
      const started = this.now();
      try {
        const result = await callChat(p, req, { fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs, signal: wait?.signal });
        this.cooldowns.delete(p.id);
        const a: Attempt = { providerId: p.id, label: p.label, model: p.model, ok: true, ms: this.now() - started };
        attempts.push(a);
        onAttempt?.(a);
        return result;
      } catch (e) {
        // A user stop is not the provider's fault: no cooldown, no attempt record.
        if (wait?.signal?.aborted) throw new AllProvidersFailedError(attempts);
        const err = e instanceof LlmError ? e : new LlmError('unavailable', (e as Error).message);
        this.penalize(p, err);
        const a: Attempt = {
          providerId: p.id,
          label: p.label,
          model: p.model,
          ok: false,
          kind: err.kind,
          error: err.message,
          retryAfterMs: err.retryAfterMs,
          ms: this.now() - started,
        };
        attempts.push(a);
        onAttempt?.(a);
        return { err };
      }
    };

    let shortWait: { p: ResolvedProvider; ms: number; limit?: boolean } | null = null;
    for (const p of queue) {
      const r = await tryOne(p);
      if (!('err' in r)) return { result: r, provider: p, attempts };
      const { err } = r;
      if (
        !shortWait &&
        err.kind === 'rate_limit' &&
        err.retryAfterMs !== null &&
        err.retryAfterMs <= maxWait
      ) {
        shortWait = { p, ms: err.retryAfterMs, limit: true };
      } else if (!shortWait && err.kind === 'bad_response') {
        // A garbled body is usually a one-off glitch on the provider's side.
        shortWait = { p, ms: 1000 };
      }
    }
    if (shortWait) {
      if (shortWait.limit) wait?.onWait?.(shortWait.p.label, shortWait.ms);
      await this.sleepUnless(shortWait.ms + 500, wait?.signal);
      if (wait?.signal?.aborted) throw new AllProvidersFailedError(attempts);
      const r = await tryOne(shortWait.p);
      if (!('err' in r)) return { result: r, provider: shortWait.p, attempts };
    }
    throw new AllProvidersFailedError(attempts);
  }
}
