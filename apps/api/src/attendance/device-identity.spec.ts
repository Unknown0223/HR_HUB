import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deviceIdentityKey } from './device-identity';

describe('deviceIdentityKey', () => {
  it('keeps a real serial and ignores the IP-like fallback', () => {
    assert.equal(deviceIdentityKey({ serialNumber: 'DS-K1T343-ABC123' }), 'DS-K1T343-ABC123');
  });

  it('does not treat Hikvision deviceID 255 as a serial', () => {
    assert.equal(deviceIdentityKey({ serialNumber: '255' }), null);
    assert.equal(
      deviceIdentityKey({ serialNumber: '255', macAddress: 'A4:D5:C2:11:22:33' }),
      'mac-a4d5c2112233',
    );
  });

  it('gives two terminals with the same deviceID different keys', () => {
    const a = deviceIdentityKey({ serialNumber: '255', macAddress: 'aa:bb:cc:dd:ee:01' });
    const b = deviceIdentityKey({ serialNumber: '255', macAddress: 'aa:bb:cc:dd:ee:02' });
    assert.notEqual(a, b);
  });

  it('accepts a mac key already computed by the link client', () => {
    assert.equal(deviceIdentityKey({ serialNumber: 'mac-aabbccddeeff' }), 'mac-aabbccddeeff');
  });

  it('keeps two provisioned terminals distinct even when both claim deviceID 255', () => {
    const left = deviceIdentityKey({
      serialNumber: '255',
      macAddress: '11:22:33:44:55:66',
    });
    const right = deviceIdentityKey({
      serialNumber: '255',
      macAddress: 'AA:BB:CC:DD:EE:FF',
    });
    assert.equal(left, 'mac-112233445566');
    assert.equal(right, 'mac-aabbccddeeff');
    assert.notEqual(left, right);
  });
});
