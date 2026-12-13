/** Attestation sidebar hrefs by auth role (before roleAccess grants). */

export const ATTESTATION_HR_HREFS = [
  '/attestation/exams',
  '/attestation/assign',
  '/attestation/results',
] as const;

export const ATTESTATION_EMPLOYEE_HREFS = ['/attestation/my'] as const;

export const ATTESTATION_MANAGER_HREFS = ['/attestation/results', '/attestation/my'] as const;

export function attestationNavForRole(role: string): string[] {
  switch (role) {
    case 'employee':
      return [...ATTESTATION_EMPLOYEE_HREFS];
    case 'manager':
      return [...ATTESTATION_MANAGER_HREFS];
    case 'platform_admin':
    case 'tenant_admin':
    case 'hr':
      return [...ATTESTATION_HR_HREFS];
    default:
      return [];
  }
}

export function attestationScoreTone(score: number | 'skip' | null): 'empty' | 'skip' | 'high' | 'mid' | 'low' {
  if (score === null) return 'empty';
  if (score === 'skip') return 'skip';
  if (score >= 80) return 'high';
  if (score >= 60) return 'mid';
  return 'low';
}

export function attestationQuestionHref(examId: string, blockId: string, questionId?: string): string {
  if (questionId) return `/attestation/exams/${examId}/questions/${questionId}`;
  return `/attestation/exams/${examId}/questions/new?block=${encodeURIComponent(blockId)}`;
}

export function attestationHrefAllowed(href: string, role?: string | null): boolean {
  const path = href.split('?')[0];
  if (!path.startsWith('/attestation')) return true;
  const allowed = attestationNavForRole(role ?? '');
  if (allowed.some((item) => path === item || path.startsWith(`${item}/`))) return true;
  if (
    (role === 'platform_admin' || role === 'tenant_admin' || role === 'hr') &&
    path.startsWith('/attestation/exams/')
  ) {
    return true;
  }
  return false;
}
