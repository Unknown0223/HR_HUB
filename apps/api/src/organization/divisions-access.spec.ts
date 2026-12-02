import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateDivisions,
  divisionsPageAllowed,
  isDivisionsStaffRole,
} from './divisions-access';

test('divisions page grant: bypass, /divisions, or division-groups alias', () => {
  assert.equal(divisionsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    divisionsPageAllowed({ bypass: false, allowed: ['/divisions?tab=divisions'] }),
    true,
  );
  assert.equal(
    divisionsPageAllowed({ bypass: false, allowed: ['/catalog/division-groups'] }),
    true,
  );
  assert.equal(
    divisionsPageAllowed({ bypass: false, allowed: ['/positions'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateDivisions('hr'), true);
  assert.equal(canMutateDivisions('manager'), false);
  assert.equal(isDivisionsStaffRole('manager'), true);
  assert.equal(isDivisionsStaffRole('employee'), false);
});
