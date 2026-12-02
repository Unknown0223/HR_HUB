/**
 * Pure ACL helpers for /tenure (Выслуга лет) — tested without Nest DI.
 * Page grants (roleAccess) must match the web sidebar; Bitrix outbound hits the portal webhook.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const TENURE_PAGE = '/tenure';

const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);
const ADMIN = new Set(['platform_admin', 'tenant_admin']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

/** Same grant the sidebar uses for Выслуга лет. */
export function tenurePageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, TENURE_PAGE));
}

/** Raise-rule settings mutate — HR/admins (managers never). */
export function canMutateTenureSettings(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/**
 * Live Bitrix test/sync uses the stored inbound webhook (portal-wide).
 * Only admins who may set the webhook may trigger outbound calls.
 */
export function canOperateBitrixOutbound(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

type BitrixEmp = {
  id: string;
  name: string;
  tabNumber: string;
  email: string | null;
  bitrixUserId?: string | null;
  bitrixName?: string | null;
  matchedBy?: string | null;
  tasksTotal?: number | null;
};

type BitrixUser = { id: string; name: string; email: string | null };

/** Drop bulk employee emails from Bitrix status — matching UI uses name/tab. */
export function redactBitrixDirectory<T extends { employees: BitrixEmp[]; users: BitrixUser[] }>(
  raw: T,
  opts: { stripEmployeeEmail: boolean },
): T {
  if (!opts.stripEmployeeEmail) return raw;
  return {
    ...raw,
    employees: raw.employees.map((e) => ({ ...e, email: null })),
  };
}
