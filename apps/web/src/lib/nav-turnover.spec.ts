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

test('analytics keeps one personnel-changes page and the old position URL as its alias', () => {
  const analytics = NAV_ITEMS.filter((item) => item.section === 'analytics');
  const changes = analytics.filter((item) => item.href.split('?')[0] === '/catalog/personnel-changes');
  assert.equal(changes.length, 1);
  assert.equal(changes[0].label, 'Кадровые изменения');
  assert.equal(analytics.some((item) => item.label === 'Кадровые перемещения'), false);
  assert.deepEqual(changes[0].aliases, ['/catalog/personnel-changes?groupBy=position']);
});
