/**
 * Pure ACL helpers for /catalog/persons — tested without Nest DI.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const PERSONS_PAGE = '/catalog/persons';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

/** Sidebar persons page, or /employees (attach-picker / hire flows). */
export function personsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, PERSONS_PAGE) || covers(g, '/employees'));
}

export function isPersonsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / bulk / delete — HR/admins only (managers read). */
export function canMutatePersons(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Managers get list/detail without government IDs / full addresses. */
export function redactPersonPii<T extends Record<string, unknown>>(row: T, role?: string | null): T {
  if (canMutatePersons(role)) return row;
  return {
    ...row,
    pinfl: null,
    passport: null,
    inn: null,
    inps: null,
    addressResidence: null,
    addressRegistration: null,
  };
}

export function redactPersonList<T extends Record<string, unknown>>(
  rows: T[],
  role?: string | null,
): T[] {
  if (canMutatePersons(role)) return rows;
  return rows.map((r) => redactPersonPii(r, role));
}
