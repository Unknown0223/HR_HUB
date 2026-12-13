import { API_URL, getAccessToken } from '@/lib/api';

export function attestationFileSrc(key: string | null | undefined, surface: 'admin' | 'me'): string | null {
  if (!key) return null;
  const base =
    surface === 'me'
      ? `/api/me/attestation/files?key=${encodeURIComponent(key)}`
      : `/api/attestation/files?key=${encodeURIComponent(key)}`;
  const token = getAccessToken();
  if (!token) return `${API_URL}${base}`;
  return `${API_URL}${base}&access_token=${encodeURIComponent(token)}`;
}
