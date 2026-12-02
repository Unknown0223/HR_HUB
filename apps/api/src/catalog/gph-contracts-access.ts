/**
 * Pure ACL helpers for /catalog/gph-contracts — tested without Nest DI.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const GPH_CONTRACTS_PAGE = '/catalog/gph-contracts';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function gphContractsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, GPH_CONTRACTS_PAGE));
}

export function isGphContractsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / lifecycle — HR/admins only (managers read-only). */
export function canMutateGphContracts(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}