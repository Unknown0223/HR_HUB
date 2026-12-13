const HR_ADMIN = new Set(['platform_admin', 'tenant_admin', 'hr']);
const RESULTS_READ = new Set(['platform_admin', 'tenant_admin', 'hr', 'manager']);

export function canWriteAttestation(role?: string | null): boolean {
  return Boolean(role && HR_ADMIN.has(role));
}

export function canReadAttestationResults(role?: string | null): boolean {
  return Boolean(role && RESULTS_READ.has(role));
}

export function attestationGrantFallback(role: string, grantKeys: string[]): string[] {
  if (grantKeys.some((key) => key.startsWith('/attestation'))) return [];
  if (role === 'employee') return ['/attestation/my'];
  if (role === 'manager') return ['/attestation/results', '/attestation/my'];
  if (role === 'hr' || role === 'tenant_admin' || role === 'platform_admin') {
    return ['/attestation/exams', '/attestation/assign', '/attestation/results'];
  }
  return [];
}
