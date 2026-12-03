/**
 * Pure ACL helpers for Главная / dashboard (#150).
 * Managers/HR read with /dashboard page grant; employees are role-denied (no mutate surface).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const DASHBOARD_PAGE = '/dashboard';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);

function pathOnly(href: string): string {
  return (href.split('?')[0] || '/').replace(/\/+$/, '') || '/';
}

export function dashboardPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  const p = pathOnly(DASHBOARD_PAGE);
  return access.allowed.some((g) => {
    const grant = pathOnly(g);
    return grant === p || grant.startsWith(`${p}/`);
  });
}

export function isDashboardStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}
