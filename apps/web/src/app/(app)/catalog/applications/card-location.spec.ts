import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applicationsCardLocation } from '../../../../lib/recruitment';

describe('applications card location', () => {
  it('opens the candidate card on the applications page', () => {
    assert.deepEqual(applicationsCardLocation('d1d1382e-4168-4d75-bd85-3b6418c06014'), {
      pathname: '/catalog/applications',
      search: '?candidate=d1d1382e-4168-4d75-bd85-3b6418c06014',
    });
  });

  it('does not send the applications action to the funnel page', () => {
    const loc = applicationsCardLocation('abc');
    assert.equal(loc.pathname.includes('/catalog/candidates'), false);
    assert.equal(loc.search.includes('/catalog/candidates'), false);
  });
});
