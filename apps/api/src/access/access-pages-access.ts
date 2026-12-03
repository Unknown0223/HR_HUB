/**
 * Pure ACL helpers for Доступы / access nav pages (#76–#82).
 * Managers: page-grant read where product allows. Mutate: HR or admins (varies by page).
 */

export type MyAccess = { bypass: boolean; allowed: string[] };

export const ACCESS_OVERVIEW_PAGE = '/access';
export const ACCESS_EMPLOYEES_PAGE = '/access/employees';
export const ACCESS_EMPLOYEES_ALIAS = '/catalog/access-grants';
export const USERS_PAGE = '/settings/users';
export const ROLES_PAGE = '/settings/users/roles';
export const ROLES_PRODUCTS_PAGE = '/settings/users/roles/products';
export const ROLE_ACCESS_PAGE = '/settings/users/roles/access';
export const MOBILE_ACCESS_PAGE = '/settings/mobile-access';
export const AUDIT_PAGE = '/settings/audit';

const STAFF = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);
const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);
const ADMIN = new Set(['platform_admin', 'tenant_admin']);

function norm(href: string): string {
  return href.split('?')[0].replace(/\/+$/, '') || '/';
}

/** Exact path match (hub pages that must not unlock children). */
function exactAllowed(access: MyAccess, ...pages: string[]): boolean {
  if (access.bypass) return true;
  const want = new Set(pages.map(norm));
  return access.allowed.some((g) => want.has(norm(g)));
}

function pageOrDeeper(access: MyAccess, page: string): boolean {
  if (access.bypass) return true;
  const p = norm(page);
  return access.allowed.some((g) => {
    const grant = norm(g);
    return grant === p || grant.startsWith(`${p}/`);
  });
}

export function accessOverviewPageAllowed(access: MyAccess): boolean {
  return exactAllowed(access, ACCESS_OVERVIEW_PAGE);
}

export function accessEmployeesPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, ACCESS_EMPLOYEES_PAGE) || exactAllowed(access, ACCESS_EMPLOYEES_ALIAS);
}

/** Overview hub may open when any Доступы page is granted (matches web accessHubAllowed). */
export function accessSectionPageAllowed(access: MyAccess): boolean {
  if (access.bypass) return true;
  return (
    accessOverviewPageAllowed(access) ||
    accessEmployeesPageAllowed(access) ||
    usersPageAllowed(access) ||
    rolesPageAllowed(access) ||
    roleAccessPageAllowed(access) ||
    mobileAccessPageAllowed(access) ||
    auditPageAllowed(access)
  );
}

/** Exact `/settings/users` — must not unlock via `/settings/users/roles`. */
export function usersPageAllowed(access: MyAccess): boolean {
  return exactAllowed(access, USERS_PAGE);
}

export function rolesPageAllowed(access: MyAccess): boolean {
  return exactAllowed(access, ROLES_PAGE, ROLES_PRODUCTS_PAGE);
}

export function roleAccessPageAllowed(access: MyAccess): boolean {
  return exactAllowed(access, ROLE_ACCESS_PAGE) || pageOrDeeper(access, ROLE_ACCESS_PAGE);
}

export function mobileAccessPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, MOBILE_ACCESS_PAGE);
}

export function auditPageAllowed(access: MyAccess): boolean {
  return pageOrDeeper(access, AUDIT_PAGE);
}

export function isAccessStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF.has(role));
}

/** Employee access grants mutate — HR/admins. */
export function canMutateAccessGrants(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** Users/roles/role-access privileged mutate — tenant/platform admins. */
export function canMutateUsersAdmin(role?: string | null): boolean {
  return Boolean(role && ADMIN.has(role));
}

export function canMutateMobileAccess(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}
