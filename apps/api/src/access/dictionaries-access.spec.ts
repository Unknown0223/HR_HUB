import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  absenceTypesPageAllowed,
  canMutateDictionaries,
  canMutateHireDocumentExceptions,
  dictCodePageAllowed,
  dictMutateRequiresPageGrant,
  dismissalReasonsPageAllowed,
  documentTypesPageAllowed,
  hireDocumentExceptionsPageAllowed,
  timeTypesPageAllowed,
} from './dictionaries-access';

test('catalog dictionary pages', () => {
  assert.equal(
    documentTypesPageAllowed({ bypass: false, allowed: ['/catalog/document-types'] }),
    true,
  );
  assert.equal(
    hireDocumentExceptionsPageAllowed({
      bypass: false,
      allowed: ['/catalog/hire-document-exceptions'],
    }),
    true,
  );
  assert.equal(
    dismissalReasonsPageAllowed({ bypass: false, allowed: ['/catalog/dismissal-reasons'] }),
    true,
  );
  assert.equal(
    timeTypesPageAllowed({ bypass: false, allowed: ['/catalog/time-types'] }),
    true,
  );
  assert.equal(
    absenceTypesPageAllowed({ bypass: false, allowed: ['/catalog/absence-types'] }),
    true,
  );
  assert.equal(
    dismissalReasonsPageAllowed({ bypass: false, allowed: ['/catalog/time-types'] }),
    false,
  );
});

test('dict code → settings / catalog grants', () => {
  assert.equal(
    dictCodePageAllowed({ bypass: false, allowed: ['/catalog/document-types'] }, 'doc_types'),
    true,
  );
  assert.equal(
    dictCodePageAllowed({ bypass: false, allowed: ['/catalog/education-types'] }, 'edu'),
    true,
  );
  assert.equal(
    dictCodePageAllowed(
      { bypass: false, allowed: ['/settings?tab=dictionaries&dict=kinship'] },
      'kinship',
    ),
    true,
  );
  assert.equal(
    dictCodePageAllowed(
      { bypass: false, allowed: ['/settings?tab=extra&dict=trip_reasons'] },
      'trip_reasons',
    ),
    true,
  );
  assert.equal(
    dictCodePageAllowed(
      { bypass: false, allowed: ['/settings?tab=dictionaries&dict=awards'] },
      'kinship',
    ),
    false,
  );
  assert.equal(dictCodePageAllowed({ bypass: false, allowed: ['/news'] }, 'doc_types'), false);
});

test('mutate roles', () => {
  assert.equal(canMutateDictionaries('hr'), true);
  assert.equal(canMutateDictionaries('manager'), false);
  assert.equal(canMutateHireDocumentExceptions('hr'), true);
  assert.equal(canMutateHireDocumentExceptions('manager'), false);
  assert.equal(dictMutateRequiresPageGrant('doc_types'), true);
  assert.equal(dictMutateRequiresPageGrant('cashboxes'), false);
  assert.equal(dictMutateRequiresPageGrant('app_roles'), false);
});
