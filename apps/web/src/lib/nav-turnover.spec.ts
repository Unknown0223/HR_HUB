import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findNavSection, NAV_ITEMS, NAV_SECTIONS } from './nav-registry';

test('turnover lives in analytics and offboarding is not a sidebar section', () => {
  assert.equal(
    NAV_SECTIONS.some((section) => section.label === 'Оффбординг'),
    false,
  );
  const analytics = NAV_ITEMS.filter((item) => item.section === 'analytics').map((item) => item.href);
  const reasons = analytics.indexOf('/catalog/dismissal-analytics');
  assert.equal(analytics[reasons + 1], '/offboarding/turnover');
  assert.equal(findNavSection('/offboarding/turnover'), 'analytics');
  assert.equal(NAV_SECTIONS.find((section) => section.id === 'analytics')?.label, 'Аналитика');
});
