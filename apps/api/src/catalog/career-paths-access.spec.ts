import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canMutateCareerPaths,
  careerPathsPageAllowed,
  isCareerPathsStaffRole,
} from './career-paths-access';

test('career-paths page grant: bypass, paths, or steps alias', () => {
  assert.equal(careerPathsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    careerPathsPageAllowed({ bypass: false, allowed: ['/catalog/career-paths'] }),
    true,
  );
  assert.equal(
    careerPathsPageAllowed({ bypass: false, allowed: ['/catalog/career-steps'] }),
    true,
  );
  assert.equal(
    careerPathsPageAllowed({ bypass: false, allowed: ['/catalog/grades'] }),
    false,
  );
});

test('mutate: HR yes, manager no', () => {
  assert.equal(canMutateCareerPaths('hr'), true);
  assert.equal(canMutateCareerPaths('manager'), false);
  assert.equal(isCareerPathsStaffRole('manager'), true);
  assert.equal(isCareerPathsStaffRole('employee'), false);
});
