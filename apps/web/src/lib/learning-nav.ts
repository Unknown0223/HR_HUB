/** Learning sidebar hrefs by auth role (before roleAccess grants). */

export const LEARNING_HR_HREFS = [
  '/learning/courses',
  '/learning/students',
  '/learning/progress',
  '/learning/certificates',
  '/learning/schedule',
] as const;

export const LEARNING_EMPLOYEE_HREFS = [
  '/learning/my-courses',
  '/learning/my-certificates',
  '/learning/my-schedule',
] as const;

export const LEARNING_MANAGER_HREFS = [
  '/learning/progress',
  '/learning/students',
  '/learning/my-courses',
  '/learning/my-certificates',
  '/learning/my-schedule',
] as const;

export function learningNavForRole(role: string): string[] {
  switch (role) {
    case 'employee':
      return [...LEARNING_EMPLOYEE_HREFS];
    case 'manager':
      return [...LEARNING_MANAGER_HREFS];
    case 'platform_admin':
    case 'tenant_admin':
    case 'hr':
      return [...LEARNING_HR_HREFS];
    default:
      return [];
  }
}

/** Detail routes under an allowed learning page. */
export function learningHrefAllowed(href: string, role?: string | null): boolean {
  const path = href.split('?')[0];
  if (!path.startsWith('/learning')) return true;
  const allowed = learningNavForRole(role ?? '');
  return allowed.some((a) => path === a || path.startsWith(`${a}/`));
}