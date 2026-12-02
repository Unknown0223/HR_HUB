import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutatePositions,
  isPositionsStaffRole,
  positionsPageAllowed,
} from './positions-access';

test('positions page grant: bypass, /positions, or position-groups alias', () => {
  assert.equal(positionsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    positionsPageAllowed({ bypass: false, allowed: ['/positions?tab=positions'] }),
    true,
  );
  assert.equal(
    positionsPageAllowed({ bypass: false, allowed: ['/catalog/position-groups'] }),
    true,
  );
  assert.equal(
    positionsPageAllowed({ bypass: false, allowed: ['/divisions'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutatePositions('hr'), true);
  assert.equal(canMutatePositions('manager'), false);
  assert.equal(isPositionsStaffRole('manager'), true);
  assert.equal(isPositionsStaffRole('employee'), false);
});
