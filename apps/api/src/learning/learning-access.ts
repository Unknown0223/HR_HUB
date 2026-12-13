/**
 * Pure ACL helpers for /api/learning — tested without Nest DI.
 * Write: HR/admins. HR progress reads: managers and staff; employees use /api/me/learning.
 */

const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);
const PROGRESS_READ = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);

/** Create / edit learning catalog and admin surfaces — HR and admins only. */
export function canWriteLearning(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

/** HR progress API — managers, HR, and admins; not employees. */
export function canReadLearningProgress(role?: string | null): boolean {
  return Boolean(role && PROGRESS_READ.has(role));
}

/** HR schedule, including hidden months — HR and admins only. Managers use /api/me/learning/schedule. */
export function canReadLearningSchedule(role?: string | null): boolean {
  return canWriteLearning(role);
}

export function learningWriteDenied(role?: string | null): boolean {
  return !canWriteLearning(role);
}

/** Pages a role may open when saved grants were written before learning existed. */
export function learningGrantFallback(role: string, grantKeys: string[]): string[] {
  if (grantKeys.some((key) => key.startsWith('/learning'))) return [];
  if (role === 'employee') {
    return ['/learning/my-courses', '/learning/my-certificates', '/learning/my-schedule'];
  }
  if (role === 'manager') {
    return [
      '/learning/progress',
      '/learning/students',
      '/learning/my-courses',
      '/learning/my-certificates',
      '/learning/my-schedule',
    ];
  }
  if (role === 'hr' || role === 'tenant_admin' || role === 'platform_admin') {
    return [
      '/learning/courses',
      '/learning/students',
      '/learning/progress',
      '/learning/certificates',
      '/learning/schedule',
    ];
  }
  return [];
}