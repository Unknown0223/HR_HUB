/**
 * Physical terminal identity. IP is not an identity: two devices can share a
 * subnet and a terminal keeps its identity when its address changes.
 * Hikvision often reports deviceID "255" instead of a serial — that value
 * must never merge two terminals into one row.
 */
export function deviceIdentityKey(input: {
  serialNumber?: string | null;
  macAddress?: string | null;
}): string | null {
  const serial = (input.serialNumber || '').trim();
  if (isStableSerial(serial)) return serial;
  const mac = normalizeMac(input.macAddress);
  if (mac) return `mac-${mac}`;
  const embedded = serial.match(/^mac-([0-9a-f]{12})$/i);
  if (embedded) return `mac-${embedded[1].toLowerCase()}`;
  return null;
}

export function isStableSerial(serial: string): boolean {
  const v = serial.trim();
  if (v.length < 5 || v.length > 64) return false;
  if (/^lan-/i.test(v)) return false;
  if (/^mac-[0-9a-f]{12}$/i.test(v)) return false;
  if (/^\d{1,6}$/.test(v)) return false;
  return true;
}

export function normalizeMac(raw?: string | null): string | null {
  const hex = (raw || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  if (hex.length !== 12 || /^0+$/.test(hex)) return null;
  return hex;
}

