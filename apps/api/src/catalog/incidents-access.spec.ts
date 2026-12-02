import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateIncidents,
  incidentsPageAllowed,
  isIncidentsStaffRole,
} from './incidents-access';

test('incidents page grant: bypass or /catalog/incidents', () => {
  assert.equal(incidentsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(incidentsPageAllowed({ bypass: false, allowed: ['/catalog/incidents'] }), true);
  assert.equal(
    incidentsPageAllowed({ bypass: false, allowed: ['/catalog/incident-types'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateIncidents('hr'), true);
  assert.equal(canMutateIncidents('manager'), false);
  assert.equal(isIncidentsStaffRole('manager'), true);
  assert.equal(isIncidentsStaffRole('employee'), false);
});
