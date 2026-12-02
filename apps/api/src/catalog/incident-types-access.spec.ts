import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateIncidentTypes,
  incidentTypesPageAllowed,
  isIncidentTypesStaffRole,
} from './incident-types-access';

test('incident-types page grant: bypass or /catalog/incident-types', () => {
  assert.equal(incidentTypesPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    incidentTypesPageAllowed({ bypass: false, allowed: ['/catalog/incident-types'] }),
    true,
  );
  assert.equal(
    incidentTypesPageAllowed({ bypass: false, allowed: ['/catalog/incidents'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateIncidentTypes('hr'), true);
  assert.equal(canMutateIncidentTypes('manager'), false);
  assert.equal(isIncidentTypesStaffRole('manager'), true);
  assert.equal(isIncidentTypesStaffRole('employee'), false);
});
