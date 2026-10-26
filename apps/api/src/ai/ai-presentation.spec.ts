import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectNumbers, sanitizePresentation, toNumber, ungroundedValues } from './ai-presentation';
import { sanitizeFilters } from './ai-assistant.service';
import { normalizeBaseUrl } from './ai-settings.service';

test('toNumber parses localized numbers', () => {
  assert.equal(toNumber('1 234,5'), 1234.5);
  assert.equal(toNumber('12%'), 12);
  assert.equal(toNumber(7), 7);
  assert.equal(toNumber('abc'), null);
  assert.equal(toNumber(Number.NaN), null);
});

test('valid deck passes; chart values coerced, short series padded', () => {
  const { presentation, problems } = sanitizePresentation({
    title: 'Отчёт',
    slides: [
      { type: 'title', title: 'Отчёт', subtitle: 'Октябрь 2026' },
      { type: 'kpis', title: 'Итоги', kpis: [{ label: 'Численность', value: '24 чел.' }] },
      { type: 'chart', title: 'По месяцам', chart: { kind: 'line', labels: ['Янв', 'Фев', 'Мар'], series: [{ name: 'Нанято', values: ['3', 5] }] } },
      { type: 'table', title: 'Таблица', table: { columns: ['A', 'B'], rows: [['x'], ['y', 2]] } },
    ],
  });
  assert.ok(presentation);
  assert.equal(presentation!.slides.length, 4);
  assert.deepEqual(presentation!.slides[2].chart!.series[0].values, [3, 5, 0]);
  assert.deepEqual(presentation!.slides[3].table!.rows[0], ['x', '']);
  assert.ok(problems.some((p) => p.includes('меньше значений')));
});

test('broken slides are dropped with a reason; empty deck is rejected', () => {
  const r = sanitizePresentation({
    title: 'X',
    slides: [{ type: 'video', title: 'a' }, { type: 'chart', title: 'b', chart: { labels: [] } }, { type: 'bullets', title: 'c' }],
  });
  assert.equal(r.presentation, null);
  assert.equal(r.problems.length, 4);
  assert.equal(sanitizePresentation({ slides: [{ type: 'title', title: 'a' }] }).presentation, null);
});

test('pie charts keep only the first series', () => {
  const { presentation } = sanitizePresentation({
    title: 'P',
    slides: [{ type: 'chart', title: 'Доли', chart: { kind: 'pie', labels: ['a', 'b'], series: [{ name: 's1', values: [1, 2] }, { name: 's2', values: [3, 4] }] } }],
  });
  assert.equal(presentation!.slides[0].chart!.series.length, 1);
});

test('grounding: values from tool output pass, invented ones are reported', () => {
  const known = collectNumbers(['{"headcount":24,"turnoverPct":12.5,"avgSalary":6530000}']);
  const { presentation } = sanitizePresentation({
    title: 'G',
    slides: [
      { type: 'kpis', title: 'K', kpis: [{ label: 'Штат', value: '24 чел.' }, { label: 'Текучесть', value: '12,5%' }, { label: 'Выдумка', value: '777' }] },
      { type: 'chart', title: 'C', chart: { kind: 'column', labels: ['2026', 'x'], series: [{ name: 's', values: [6530000, 1] }] } },
    ],
  });
  assert.deepEqual(ungroundedValues(presentation!, known), ['777']);
});

test('grounding accepts values rounded the way a model would', () => {
  const known = collectNumbers(['{"pct":33.333}']);
  const { presentation } = sanitizePresentation({ title: 'R', slides: [{ type: 'kpis', title: 'K', kpis: [{ label: 'a', value: '33.3%' }, { label: 'b', value: '33' }] }] });
  assert.deepEqual(ungroundedValues(presentation!, known), []);
});

test('sanitizeFilters keeps valid dates and uuids only', () => {
  const id = '3046cf7c-cb1d-4e78-b8e0-5201541cb887';
  assert.deepEqual(sanitizeFilters({ from: '2026-01-01', to: 'bad', divisionIds: [id, 'x', id] }), { from: '2026-01-01', divisionIds: [id] });
  assert.throws(() => sanitizeFilters({ from: '2026-05-01', to: '2026-01-01' }));
  assert.deepEqual(sanitizeFilters(null), {});
});

test('custom base URL: https only, internal hosts blocked in production', () => {
  assert.equal(normalizeBaseUrl('https://api.example.com/v1/chat/completions', false), 'https://api.example.com/v1');
  assert.throws(() => normalizeBaseUrl('http://api.example.com/v1', false));
  assert.throws(() => normalizeBaseUrl('https://10.0.0.5/v1', false));
  assert.throws(() => normalizeBaseUrl('https://api.railway.internal/v1', false));
  assert.equal(normalizeBaseUrl('http://localhost:11434/v1', true), 'http://localhost:11434/v1');
  assert.throws(() => normalizeBaseUrl('not a url', true));
});
