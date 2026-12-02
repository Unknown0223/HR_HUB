/**
 * Pure ACL helpers for /catalog/hr-documents (+ shared /api/hr/documents used by transfers).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const HR_DOCUMENTS_PAGE = '/catalog/hr-documents';
export const TRANSFERS_PAGE = '/catalog/transfers';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);

function covers(grant: string, prefix: string): boolean {
  const g = grant.split('?')[0].replace(/\/+$/, '');
  const p = prefix.replace(/\/+$/, '');
  return g === p || g.startsWith(`${p}/`) || p.startsWith(`${g}/`);
}

/** All HR docs list, or transfers (same documents API filtered by type). */
export function hrDocumentsPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return access.allowed.some(
    (g) => covers(g, HR_DOCUMENTS_PAGE) || covers(g, TRANSFERS_PAGE),
  );
}

export function isHrDocumentsStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Create / edit / post / unpost / cancel / files — HR/admins only (managers read). */
export function canMutateHrDocuments(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** /catalog/transfers — same page-grant surface as all HR documents API. */
export function transfersPageAllowed(access: MyAccess): boolean {
  return hrDocumentsPageAllowed(access);
}

/** Transfer create/post/unpost/cancel — same mutate ACL as HR documents. */
export function canMutateTransfers(role?: string | null): boolean {
  return canMutateHrDocuments(role);
}
