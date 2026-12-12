import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTurnoverOverview, type TurnoverPerson } from './turnover-overview';
import type { TurnoverDivision } from './manager-turnover';

const asOf = new Date('2026-12-12T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const divisions: TurnoverDivision[] = [
  { id: 'sales', parentId: null, managerId: 'boss' },
  { id: 'warehouse', parentId: null, managerId: null },
];

const person = (p: Partial<TurnoverPerson> & { id: string }): TurnoverPerson => ({
  name: p.id,
  status: 'active',
  hiredAt: null,
  dismissedAt: null,
  divisionId: null,
  division: null,
  regionId: null,
  ...p,
});

const sample: TurnoverPerson[] = [
  person({ id: 'a', hiredAt: day('2026-03-01'), divisionId: 'sales', division: 'Продажи', regionId: 'r1' }),
  person({ id: 'b', hiredAt: day('2024-01-01'), divisionId: 'sales', division: 'Продажи' }),
  person({
    id: 'c',
    status: 'dismissed',
    hiredAt: day('2026-10-01'),
    dismissedAt: day('2026-11-01'),
    divisionId: 'sales',
    division: 'Продажи',
  }),
  person({
    id: 'd',
    status: 'dismissed',
    hiredAt: day('2020-01-01'),
    dismissedAt: day('2026-12-05'),
    divisionId: 'warehouse',
    division: 'Склад',
  }),
  person({
    id: 'e',
    status: 'dismissed',
    hiredAt: day('2025-05-01'),
    dismissedAt: day('2025-06-01'),
    divisionId: 'sales',
    division: 'Продажи',
  }),
];

test('annual turnover uses dismissals in the last year against average headcount', () => {
  const out = buildTurnoverOverview({
    asOf,
    employees: sample,
    divisions,
    managerNames: new Map([['boss', 'Иванов Иван']]),
    period: 'year',
  });
  assert.equal(out.active, 2);
  assert.equal(out.dismissed365, 2);
  assert.equal(out.hired365, 2);
  assert.equal(out.annualTurnoverPct, 100);
  assert.equal(out.earlyAttrition, 1);
  assert.equal(out.earlyAttritionPct, 50);
  assert.equal(out.avgTenureDays, 1281);
  assert.equal(out.medianTenureDays, 1281);
  assert.equal(out.veteranLoss, 1);
  assert.equal(out.hireToDismissPct, 100);
  assert.equal(out.dismissed7, 1);
  assert.equal(out.dismissed30, 1);
  assert.equal(out.dismissed60, 2);
  assert.equal(out.dismissed90, 2);
  assert.equal(out.dismissed180, 2);
  assert.equal(out.velocityDeltaPct, 0);
});

test('riskiest department falls back to the highest dismissal count when no department meets the bar', () => {
  const out = buildTurnoverOverview({
    asOf,
    employees: sample,
    divisions,
    managerNames: new Map([['boss', 'Иванов Иван']]),
    period: 'year',
  });
  assert.equal(out.topDepartment?.name, 'Склад');
  assert.equal(out.topDepartment?.dismissed, 1);
  assert.equal(out.topDepartment?.headcount, 1);
  assert.equal(out.topManager, null);
});

test('manager with a large enough team is ranked by loss percent', () => {
  const team: TurnoverPerson[] = [
    ...Array.from({ length: 4 }, (_, i) =>
      person({ id: `s${i}`, divisionId: 'sales', division: 'Продажи', hiredAt: day('2024-01-01') }),
    ),
    person({
      id: 'gone1',
      status: 'dismissed',
      divisionId: 'sales',
      division: 'Продажи',
      hiredAt: day('2026-01-01'),
      dismissedAt: day('2026-06-01'),
    }),
    person({
      id: 'gone2',
      status: 'dismissed',
      divisionId: 'sales',
      division: 'Продажи',
      hiredAt: day('2026-02-01'),
      dismissedAt: day('2026-07-01'),
    }),
  ];
  const out = buildTurnoverOverview({
    asOf,
    employees: team,
    divisions,
    managerNames: new Map([['boss', 'Иванов Иван']]),
    period: 'year',
  });
  assert.equal(out.topManager?.name, 'Иванов Иван');
  assert.equal(out.topManager?.team, 6);
  assert.equal(out.topManager?.dismissed, 2);
  assert.equal(out.topManager?.pct, 33.3);
});

test('hierarchy counts hires and dismissals inside the selected period', () => {
  const out = buildTurnoverOverview({
    asOf,
    employees: sample,
    divisions,
    managerNames: new Map([['boss', 'Иванов Иван']]),
    period: 'year',
  });
  const boss = out.hierarchy.find((row) => row.managerId === 'boss');
  const none = out.hierarchy.find((row) => row.managerId === null);
  assert.equal(boss?.staff, 2);
  assert.equal(boss?.hired, 2);
  assert.equal(boss?.dismissed, 1);
  assert.equal(boss?.turnoverPct, 33.3);
  assert.equal(none?.dismissed, 1);
  assert.equal(none?.staff, 0);
});

test('a later dismissal stays in headcount when the as-of date is earlier', () => {
  const out = buildTurnoverOverview({
    asOf: day('2026-11-15'),
    employees: sample,
    divisions,
    managerNames: new Map([['boss', 'Иванов Иван']]),
    period: 'year',
  });
  assert.equal(out.active, 3);
  assert.equal(out.dismissed365, 1);
  assert.equal(out.dismissed30, 1);
});
