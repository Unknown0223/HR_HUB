/**
 * Pure ACL helpers for /catalog/clearance-sheets.
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const CLEARANCE_SHEETS_PAGE = '/catalog/clearance-sheets';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

export function clearanceSheetsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some((g) => covers(g, CLEARANCE_SHEETS_PAGE));
}

export function isClearanceSheetsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / complete / cancel / delete / item updates — HR/admins only. */
export function canMutateClearanceSheets(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
