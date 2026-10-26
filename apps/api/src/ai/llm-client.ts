import { randomBytes } from 'crypto';
import type { ResolvedProvider } from './ai-providers';

export type ToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
  /** Provider-specific payload that must be echoed back (Gemini thought signatures). */
  extra_content?: Record<string, unknown>;
};

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; content: string; tool_call_id: string; name: string };

export type ToolSpec = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

/** Top-level arguments sent as null mean "not given"; models emit them for optional parameters. */
export function dropNulls<T extends Record<string, unknown>>(args: T): T {
  return Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null)) as T;
}

/**
 * Groq validates tool arguments against the schema and rejects the whole reply when a model
 * passes null for an optional parameter, so optional parameters are declared nullable there.
 */
export function toolsFor(provider: Pick<ResolvedProvider, 'kind'>, tools: ToolSpec[]): ToolSpec[] {
  if (provider.kind !== 'groq') return tools;
  return tools.map((t) => {
    const params = t.function.parameters as { properties?: Record<string, Record<string, unknown>>; required?: string[] };
    if (!params.properties) return t;
    const required = new Set(params.required ?? []);
    const properties = Object.fromEntries(
      Object.entries(params.properties).map(([k, v]) => {
        if (required.has(k) || typeof v.type !== 'string') return [k, v];
        return [k, { ...v, type: [v.type, 'null'], ...(Array.isArray(v.enum) ? { enum: [...v.enum, null] } : {}) }];
      }),
    );
    return { ...t, function: { ...t.function, parameters: { ...params, properties } } };
  });
}

export type LlmErrorKind =
  | 'auth'
  | 'quota'
  | 'rate_limit'
  | 'model'
  | 'too_large'
  | 'bad_request'
  | 'unavailable'
  | 'bad_response';

export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    readonly status: number | null = null,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** 9 alphanumerics: the strictest id format among providers (Mistral). */
export function newToolCallId(): string {
  const bytes = randomBytes(9);
  let s = '';
  for (const b of bytes) s += ALNUM[b % ALNUM.length];
  return s;
}

function parseRetryAfter(res: Response, body: string): number | null {
  const header = res.headers.get('retry-after');
  if (header) {
    const sec = Number(header);
    if (Number.isFinite(sec)) return Math.max(1, sec) * 1000;
    const at = Date.parse(header);
    if (Number.isFinite(at)) return Math.max(1000, at - Date.now());
  }
  return retryAfterFromText(body);
}

export function retryAfterFromText(text: string): number | null {
  const m = /(?:re)?try(?:\s+(?:again\s+)?in|Delay"?\s*:\s*"?)\s*(?:(\d+)m(?!s))?\s*([\d.]+)\s*(ms|s)?/i.exec(text);
  if (m) {
    const n = Number(m[2]);
    const min = m[1] ? Number(m[1]) * 60_000 : 0;
    if (Number.isFinite(n)) return min + (m[3] === 'ms' ? n : n * 1000);
  }
  return null;
}

/** Best-effort kind for a stored provider error, where only the message survived. */
export function errorKindFromText(text: string): LlmErrorKind {
  const low = text.toLowerCase();
  if (/per.?day|daily|\b(tpd|rpd)\b/.test(low)) return 'quota';
  if (/rate.?limit|too many requests|per.?minute|\b(tpm|rpm)\b/.test(low)) return 'rate_limit';
  if (/quota|billing|insufficient|credits?\b|free.?tier/.test(low)) return 'quota';
  if (/api.?key|unauthori[sz]ed|forbidden|permission|invalid.*(key|token)|authenticat/.test(low)) return 'auth';
  if (/model.*(not found|does not exist|decommissioned|not supported|invalid)|no such model|no endpoints found/.test(low)) return 'model';
  if (/context.?length|too many tokens|maximum context|too large/.test(low)) return 'too_large';
  if (/time.?out|timed out|econn|enotfound|fetch failed|unavailable|overloaded|bad gateway|\b50[234]\b/.test(low)) return 'unavailable';
  if (/заглушкой|недоступн|время ожидания|^сеть:/.test(low)) return 'unavailable';
  if (/не в формате json/.test(low)) return 'bad_response';
  return 'bad_request';
}

type ErrorDetail = { violations?: { quotaId?: string }[]; retryDelay?: string };

function shortError(body: string): string {
  try {
    const j = JSON.parse(body) as
      | { error?: { message?: string; details?: ErrorDetail[] } | string; message?: string }
      | Array<{ error?: { message?: string; details?: ErrorDetail[] } }>;
    const first = Array.isArray(j) ? j[0] : j;
    const err = first?.error;
    const msg = typeof err === 'string' ? err : err?.message ?? (first as { message?: string })?.message;
    if (msg) {
      // Gemini words per-minute and daily limits identically; only the details tell them apart.
      const details = typeof err === 'object' ? err?.details ?? [] : [];
      const quotaId = details.flatMap((d) => d.violations ?? []).find((v) => v.quotaId)?.quotaId;
      const retry = details.find((d) => d.retryDelay)?.retryDelay;
      const extra = [quotaId ? `[${quotaId}]` : '', retry ? `Retry in ${retry}.` : ''].filter(Boolean).join(' ');
      return `${msg.slice(0, 300)}${extra ? ` ${extra}` : ''}`;
    }
  } catch {
    /* not JSON */
  }
  return body.replace(/\s+/g, ' ').slice(0, 300);
}

export function classifyHttpError(res: Response, body: string): LlmError {
  const status = res.status;
  const msg = shortError(body) || `HTTP ${status}`;
  const low = body.toLowerCase();
  if (status === 401 || status === 403) return new LlmError('auth', msg, status);
  if (status === 402) return new LlmError('quota', msg, status);
  if (status === 429) {
    const daily = /per.?day|daily|requests per day|quota exceeded|free.?tier.*exhaust|insufficient/.test(low);
    const retries = [parseRetryAfter(res, body), retryAfterFromText(msg)].filter((n): n is number => n !== null);
    return new LlmError(daily ? 'quota' : 'rate_limit', msg, status, retries.length ? Math.max(...retries) : null);
  }
  if (status === 404) return new LlmError('model', msg, status);
  if (status === 413 || /context.?length|too many tokens|maximum context|too large/.test(low)) {
    return new LlmError('too_large', msg, status);
  }
  if (status === 400 && /model.*(not found|does not exist|decommissioned|not supported|invalid)/.test(low)) {
    return new LlmError('model', msg, status);
  }
  if (status >= 500) return new LlmError('unavailable', msg, status, parseRetryAfter(res, body));
  return new LlmError('bad_request', msg, status);
}

export type ChatResult = {
  content: string;
  toolCalls: ToolCall[];
  usage: { prompt: number; completion: number } | null;
};

/** Gemini's documented placeholder for tool calls that were produced by another model. */
const GEMINI_SKIP_SIGNATURE = 'skip_thought_signature_validator';

const isGemini = (p: ResolvedProvider) => p.kind === 'gemini' || p.baseUrl.includes('generativelanguage.googleapis.com');

/**
 * Gemini thinking models reject a history whose function calls lack their thought signature;
 * other providers may reject the unknown field, so it is sent to Gemini only.
 */
const VISION_MODEL = /gemini|gemma-[34]|gpt-4|gpt-5|vision|pixtral|llava|llama-4|qwen.*vl|mistral-(small|medium)/i;

export function supportsVision(p: ResolvedProvider): boolean {
  return isGemini(p) || p.kind === 'github' || VISION_MODEL.test(p.model);
}

export function messagesFor(provider: ResolvedProvider, messages: ChatMessage[]): ChatMessage[] {
  const gemini = isGemini(provider);
  const vision = supportsVision(provider);
  return messages.map((m) => {
    if (m.role === 'user' && Array.isArray(m.content) && !vision) {
      const images = m.content.filter((c) => c.type === 'image_url').length;
      const text = m.content.map((c) => (c.type === 'text' ? c.text : '')).filter(Boolean).join('\n');
      return {
        role: 'user',
        content: `${text}\n\n[Приложено изображений: ${images}. Текущая модель не видит их содержимое, но файлы приложены: их можно загрузить в систему через files по attachmentId (например, фото лица сотрудника). Данные бери из текста. Скажи, что не видишь изображение, только если без его содержимого задачу не выполнить (например, нужно прочитать паспорт).]`,
      };
    }
    if (m.role !== 'assistant' || !m.tool_calls?.length) return m;
    if (!gemini) return { ...m, tool_calls: m.tool_calls.map(({ extra_content: _x, ...c }) => c) };
    const signed = m.tool_calls.some((c) => (c.extra_content?.google as { thought_signature?: string } | undefined)?.thought_signature);
    if (signed) return m;
    return {
      ...m,
      tool_calls: m.tool_calls.map((c, i) =>
        i === 0 ? { ...c, extra_content: { google: { thought_signature: GEMINI_SKIP_SIGNATURE } } } : c,
      ),
    };
  });
}

/**
 * Last resort when a request fits no model: earlier tool results and replies are cut down in place,
 * so later steps of the same turn stay small too. Returns false when there was nothing to cut.
 */
export function shrinkMessages(messages: ChatMessage[], toolChars = 2500, oldChars = 1200): boolean {
  const cut = '…(сокращено)';
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  let changed = false;
  messages.forEach((m, i) => {
    if (typeof m.content !== 'string' || m.role === 'system') return;
    const limit = m.role === 'tool' ? toolChars : i < lastUser ? oldChars : 0;
    if (limit && m.content.length > limit + cut.length) {
      m.content = `${m.content.slice(0, limit)}${cut}`;
      changed = true;
    }
  });
  return changed;
}

const MIN_COMPLETION_TOKENS = 1024;

/**
 * Groq counts the reserved max_tokens against the per-minute budget ("Limit 8000, Requested 8250"),
 * so a smaller reservation often fits. Input-only limits (ITPM) cannot be fixed this way.
 */
export function fitMaxTokens(message: string, maxTokens: number): number | null {
  if (/ITPM|input tokens/i.test(message)) return null;
  const m = /Limit\s+(\d+),\s*Requested\s+(\d+)/i.exec(message);
  if (!m) return null;
  const next = maxTokens - (Number(m[2]) - Number(m[1])) - 200;
  return next >= MIN_COMPLETION_TOKENS && next < maxTokens ? next : null;
}

const isGroq = (p: ResolvedProvider) => p.kind === 'groq' || p.baseUrl.includes('api.groq.com');

/** Groq's free tier allows ~8K tokens per minute per model, and every agent step resends the whole context. */
const GROQ_MAX_TOKENS = 2560;

export type ChatRequest = {
  messages: ChatMessage[];
  tools?: ToolSpec[];
  maxTokens?: number;
  /** Shorter system prompt for providers with a small per-request budget (Groq). */
  compactSystem?: string;
};

export async function callChat(
  provider: ResolvedProvider,
  req: ChatRequest,
  opts: { fetch?: FetchLike; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ChatResult> {
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 90_000);
  const cancel = () => ctrl.abort();
  opts.signal?.addEventListener('abort', cancel, { once: true });
  if (opts.signal?.aborted) ctrl.abort();
  const groq = isGroq(provider);
  const messages =
    groq && req.compactSystem && req.messages[0]?.role === 'system'
      ? [{ role: 'system' as const, content: req.compactSystem }, ...req.messages.slice(1)]
      : req.messages;
  const body: Record<string, unknown> = {
    model: provider.model,
    messages: messagesFor(provider, messages),
    temperature: 0.2,
    max_tokens: req.maxTokens ?? (groq ? GROQ_MAX_TOKENS : 4096),
  };
  // Reasoning tokens count against the per-minute budget too and slow every step.
  if (groq && /gpt-oss/i.test(provider.model)) body.reasoning_effort = 'low';
  if (req.tools?.length) {
    body.tools = toolsFor(provider, req.tools);
    body.tool_choice = 'auto';
  }
  let res: Response;
  let text: string;
  try {
    res = await doFetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${provider.apiKey}`,
        'HTTP-Referer': 'https://worklyn.uz',
        'X-Title': 'Worklyn HR',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    text = await res.text();
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    throw new LlmError('unavailable', aborted ? 'Превышено время ожидания ответа' : `Сеть: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', cancel);
  }
  if (!res.ok) {
    const err = classifyHttpError(res, text);
    const fitted = err.kind === 'too_large' ? fitMaxTokens(err.message, body.max_tokens as number) : null;
    if (fitted) return callChat(provider, { ...req, maxTokens: fitted }, opts);
    throw err;
  }

  let json: {
    choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    error?: unknown;
  };
  try {
    json = JSON.parse(text);
  } catch {
    const head = text.replace(/\s+/g, ' ').trim().slice(0, 120);
    const type = res.headers?.get?.('content-type') ?? '';
    if (type && !/json/i.test(type)) {
      throw new LlmError(
        'unavailable',
        `Сервис ответил заглушкой: пришёл ${type.split(';')[0]}${head ? ` «${head}»` : ''} вместо JSON. API недоступно из этой сети или региона`,
      );
    }
    throw new LlmError('bad_response', `Ответ не в формате JSON (HTTP ${res.status}${head ? `: ${head}` : ', пустой ответ'})`);
  }
  if (json.error) throw new LlmError('bad_response', shortError(text));
  const msg = json.choices?.[0]?.message;
  if (!msg) throw new LlmError('bad_response', 'Пустой ответ модели');

  const content = typeof msg.content === 'string' ? msg.content : '';
  const toolCalls: ToolCall[] = [];
  if (Array.isArray(msg.tool_calls)) {
    for (const raw of msg.tool_calls as Array<{ function?: { name?: unknown; arguments?: unknown }; extra_content?: unknown }>) {
      const name = raw?.function?.name;
      if (typeof name !== 'string' || !name) continue;
      const args = raw.function?.arguments;
      const extra = raw.extra_content;
      toolCalls.push({
        id: newToolCallId(),
        type: 'function',
        function: {
          name,
          arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
        },
        ...(extra && typeof extra === 'object' && !Array.isArray(extra) ? { extra_content: extra as Record<string, unknown> } : {}),
      });
    }
  }
  if (!content.trim() && !toolCalls.length) throw new LlmError('bad_response', 'Модель вернула пустой ответ');
  return {
    content,
    toolCalls,
    usage: json.usage
      ? { prompt: json.usage.prompt_tokens ?? 0, completion: json.usage.completion_tokens ?? 0 }
      : null,
  };
}
