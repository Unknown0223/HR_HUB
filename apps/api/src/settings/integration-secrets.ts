/** Top-level integration config keys that hold credentials. */
export const INTEGRATION_SECRET_KEYS = [
  'password',
  'botToken',
  'token',
  'webhookSecret',
  'apiKey',
  'apiSecret',
  'secret',
  'secretKey',
  'secretToken',
] as const;

export const secretFlag = (key: string) => `has${key.charAt(0).toUpperCase()}${key.slice(1)}`;

/**
 * Credentials are write-only: they go out blank with a `has<Key>` flag. Nested data (e.g. Artix
 * cashier logins, which admins hand out) is left as is.
 */
export function maskSecrets(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  for (const key of INTEGRATION_SECRET_KEYS) {
    if (!(key in out)) continue;
    out[secretFlag(key)] = Boolean(out[key]);
    out[key] = '';
  }
  return out;
}

/** A blank secret in a save means "keep the stored one"; `null` clears it. */
export function secretPatch(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };
  for (const key of INTEGRATION_SECRET_KEYS) {
    delete out[secretFlag(key)];
    if (out[key] === '' || out[key] === undefined) delete out[key];
    else if (out[key] === null) out[key] = '';
  }
  return out;
}
