import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NO_MANAGER_LABEL,
  buildTurnoverMatrix,
  divisionSubtree,
  resolveManager,
  type TurnoverDivision,
  type TurnoverEmployee,
} from './manager-turnover';

const divisions: TurnoverDivision[] = [
  { id: 'root', parentId: null, managerId: 'ceo' },
  { id: 'sales', parentId: 'root', managerId: 'boss' },
  { id: 'sales-a', parentId: 'sales', managerId: null },
  { id: 'orphan', parentId: null, managerId: null },
];
const byId = new Map(divisions.map((d) => [d.id, d]));

const emp = (p: Partial<TurnoverEmployee> & { id: string }): TurnoverEmployee => ({
  name: p.id,
  divisionId: null,
  division: null,
  position: null,
  hiredAt: null,
  dismissedAt: null,
  reason: null,
  ...p,
});

test('resolveManager walks up to the nearest manager', () => {
  assert.equal(resolveManager('sales-a', 'x', byId), 'boss');
  assert.equal(resolveManager('sales', 'x', byId), 'boss');
});

test('division head reports to the manager above', () => {
  assert.equal(resolveManager('sales', 'boss', byId), 'ceo');
  assert.equal(resolveManager('root', 'ceo', byId), null);
});

test('no division / no manager in chain → null', () => {
  assert.equal(resolveManager(null, 'x', byId), null);
  assert.equal(resolveManager('orphan', 'x', byId), null);
});

test('resolveManager survives a parent cycle', () => {
  const cyc = new Map<string, TurnoverDivision>([
    ['a', { id: 'a', parentId: 'b', managerId: null }],
    ['b', { id: 'b', parentId: 'a', managerId: null }],
  ]);
  assert.equal(resolveManager('a', 'x', cyc), null);
});

test('divisionSubtree includes descendants', () => {
  assert.deepEqual([...divisionSubtree('sales', divisions)].sort(), ['sales', 'sales-a']);
});

test('buildTurnoverMatrix counts per manager and month, only for the year', () => {
  const m = buildTurnoverMatrix({
    year: 2026,
    divisions,
    managerNames: new Map([
      ['boss', 'Boss B'],
      ['ceo', 'Ceo C'],
    ]),
    employees: [
      emp({ id: 'e1', divisionId: 'sales-a', hiredAt: new Date('2026-01-10'), dismissedAt: new Date('2026-03-05'), reason: 'Зарплата' }),
      emp({ id: 'e2', divisionId: 'sales', hiredAt: new Date('2026-01-20') }),
      emp({ id: 'e3', divisionId: 'sales', hiredAt: new Date('2025-06-01'), dismissedAt: new Date('2026-03-31') }),
      emp({ id: 'boss', divisionId: 'sales', hiredAt: new Date('2026-02-01') }),
      emp({ id: 'e4', divisionId: 'orphan', dismissedAt: new Date('2026-12-31') }),
    ],
  });

  const boss = m.rows.find((r) => r.managerId === 'boss')!;
  assert.equal(boss.hired[0], 2);
  assert.equal(boss.dismissed[2], 2);
  assert.equal(boss.hiredTotal, 2);
  assert.equal(boss.dismissedTotal, 2);
  assert.equal(boss.net, 0);
  assert.equal(boss.events.find((e) => e.employeeId === 'e1' && e.kind === 'dismissed')?.reason, 'Зарплата');
  assert.equal(boss.events.find((e) => e.kind === 'hired')?.reason, null);

  const ceo = m.rows.find((r) => r.managerId === 'ceo')!;
  assert.equal(ceo.manager, 'Ceo C');
  assert.equal(ceo.hired[1], 1);

  const none = m.rows[m.rows.length - 1];
  assert.equal(none.managerId, null);
  assert.equal(none.manager, NO_MANAGER_LABEL);
  assert.equal(none.dismissed[11], 1);

  assert.equal(m.totals.hiredTotal, 3);
  assert.equal(m.totals.dismissedTotal, 3);
  assert.equal(m.totals.net, 0);
  assert.equal(m.totals.hired[0], 2);
});

test('rows sorted by dismissals desc, «Без руководителя» last', () => {
  const m = buildTurnoverMatrix({
    year: 2026,
    divisions,
    managerNames: new Map(),
    employees: [
      emp({ id: 'a', divisionId: 'orphan', dismissedAt: new Date('2026-05-01') }),
      emp({ id: 'b', divisionId: 'orphan', dismissedAt: new Date('2026-05-02') }),
      emp({ id: 'c', divisionId: 'sales', dismissedAt: new Date('2026-05-03') }),
    ],
  });
  assert.equal(m.rows[0].managerId, 'boss');
  assert.equal(m.rows[1].managerId, null);
});
