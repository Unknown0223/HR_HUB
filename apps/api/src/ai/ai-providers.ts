/** OpenAI-compatible chat providers with a free tier. Base URLs end without a trailing slash. */
export type ProviderKind = 'gemini' | 'groq' | 'openrouter' | 'anyrouter' | 'github' | 'custom';

export type ProviderPreset = {
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  defaultModel: string;
  /** Where the admin gets a free key. */
  keyUrl: string;
  note: string;
  envKey: string;
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    kind: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    note: 'Бесплатный уровень: лимит запросов в минуту и в сутки.',
    envKey: 'GEMINI_API_KEY',
  },
  {
    kind: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-120b',
    keyUrl: 'https://console.groq.com/keys',
    note: 'Очень быстрый, бесплатный лимит токенов в минуту и в сутки.',
    envKey: 'GROQ_API_KEY',
  },
  {
    kind: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemma-4-31b-it:free',
    keyUrl: 'https://openrouter.ai/settings/keys',
    note: 'Бесплатны только модели с суффиксом «:free».',
    envKey: 'OPENROUTER_API_KEY',
  },
  {
    kind: 'anyrouter',
    label: 'AnyRouter',
    baseUrl: 'https://anyrouter.dev/api/v1',
    defaultModel: 'anyrouter/auto',
    keyUrl: 'https://anyrouter.dev/dashboard/keys',
    note: 'Нужны credits или BYOK на anyrouter.dev. Модель anyrouter/auto подбирает маршрут сама.',
    envKey: 'ANYROUTER_API_KEY',
  },
  {
    kind: 'github',
    label: 'GitHub Models',
    baseUrl: 'https://models.github.ai/inference',
    defaultModel: 'openai/gpt-4.1-mini',
    keyUrl: 'https://github.com/settings/personal-access-tokens',
    note: 'Токен GitHub с правом «Models: read».',
    envKey: 'GITHUB_MODELS_TOKEN',
  },
  {
    kind: 'custom',
    label: 'Другой (OpenAI-совместимый)',
    baseUrl: '',
    defaultModel: '',
    keyUrl: '',
    note: 'Любой сервис с API /chat/completions (например, Ollama).',
    envKey: '',
  },
];

export const presetOf = (kind: string) => PROVIDER_PRESETS.find((p) => p.kind === kind) ?? null;

/** Chat models with tool calling, best first, used when the configured model is retired. */
const PREFERRED: Partial<Record<ProviderKind, RegExp[]>> = {
  gemini: [/^gemini-\d+(\.\d+)?-flash$/, /^gemini-\d+(\.\d+)?-flash-lite$/, /^gemini-\d+(\.\d+)?-pro$/],
  groq: [/gpt-oss-120b/, /llama-4-maverick/, /llama-4-scout/, /qwen3/, /gpt-oss-20b/, /llama-3\.3-70b/],
  openrouter: [/gemma-4-31b.*:free$/, /nemotron-3-super.*:free$/, /gpt-oss-120b:free$/, /gemma.*:free$/, /:free$/],
  anyrouter: [/^anyrouter\/auto$/, /^anyrouter\/free$/, /^google\/gemma-4/, /^deepseek\//],
  github: [/gpt-4\.1-mini$/, /gpt-4o-mini$/, /gpt-4\.1$/],
};

const NOT_CHAT = /guard|whisper|tts|orpheus|embed|image|audio|live|transcri|moderation|preview-\d{2}-\d{2}/i;

export function pickReplacementModel(kind: ProviderKind, available: string[], current: string): string | null {
  const usable = available.filter((m) => m !== current && !NOT_CHAT.test(m));
  for (const re of PREFERRED[kind] ?? []) {
    const hits = usable.filter((m) => re.test(m)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    if (hits.length) return hits[0];
  }
  return null;
}

/** A provider ready to call. `source` tells the UI whether it can be edited. */
export type ResolvedProvider = {
  id: string;
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  source: 'tenant' | 'env';
};
