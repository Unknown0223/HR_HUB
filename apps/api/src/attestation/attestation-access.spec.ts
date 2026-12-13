import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attestationGrantFallback,
  canReadAttestationResults,
  canWriteAttestation,
} from './attestation-access';

test('attestation writes stay with HR and admins', () => {
  assert.equal(canWriteAttestation('hr'), true);
  assert.equal(canWriteAttestation('tenant_admin'), true);
  assert.equal(canWriteAttestation('platform_admin'), true);
  assert.equal(canWriteAttestation('manager'), false);
  assert.equal(canWriteAttestation('employee'), false);
});

test('a role grant saved before attestation still opens the pages that role may use', () => {
  assert.deepEqual(attestationGrantFallback('manager', ['/dashboard', '/employees']), [
    '/attestation/results',
    '/attestation/my',
  ]);
  assert.deepEqual(attestationGrantFallback('employee', ['/dashboard']), ['/attestation/my']);
  assert.deepEqual(attestationGrantFallback('manager', ['/attestation/my']), []);
});

test('results are readable by HR, admins, and managers', () => {
  assert.equal(canReadAttestationResults('manager'), true);
  assert.equal(canReadAttestationResults('hr'), true);
  assert.equal(canReadAttestationResults('employee'), false);
});
