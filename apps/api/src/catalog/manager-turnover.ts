export type TurnoverDivision = { id: string; parentId: string | null; managerId: string | null };

export type TurnoverEmployee = {
  id: string;
  name: string;
  divisionId: string | null;
  division: string | null;
  position: string | null;
  hiredAt: Date | null;
  dismissedAt: Date | null;
  reason: string | null;
};

export type TurnoverEvent = {
  employeeId: string;
  name: string;
  division: string | null;
  position: string | null;
  kind: 'hired' | 'dismissed';
  month: number;
  date: string;
  reason: string | null;
};

export type TurnoverRow = {
  managerId: string | null;
  manager: string;
  hired: number[];
  dismissed: number[];
  hiredTotal: number;
  dismissedTotal: number;
  net: number;
  events: TurnoverEvent[];
};

export const NO_MANAGER_LABEL = 'Без руководителя';

/**
 * Responsible manager = nearest division manager walking up from the employee's
 * division; a division head reports to the manager above their own division.
 */
export function resolveManager(
  divisionId: string | null,
  employeeId: string,
  byId: Map<string, TurnoverDivision>,
): string | null {
  const seen = new Set<string>();
  let cur = divisionId ? byId.get(divisionId) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.managerId && cur.managerId !== employeeId) return cur.managerId;
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return null;
}

export function divisionSubtree(rootId: string, divisions: TurnoverDivision[]): Set<string> {
  const children = new Map<string, string[]>();
  for (const d of divisions) {
    if (!d.parentId) continue;
    const list = children.get(d.parentId) ?? [];
    list.push(d.id);
    children.set(d.parentId, list);
  }
  const out = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    const id = queue.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    queue.push(...(children.get(id) ?? []));
  }
  return out;
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export function buildTurnoverMatrix(input: {
  year: number;
  divisions: TurnoverDivision[];
  employees: TurnoverEmployee[];
  managerNames: Map<string, string>;
}) {
  const byId = new Map(input.divisions.map((d) => [d.id, d]));
  const rows = new Map<string, TurnoverRow>();
  const rowFor = (managerId: string | null): TurnoverRow => {
    const key = managerId ?? '';
    let row = rows.get(key);
    if (!row) {
      row = {
        managerId,
        manager: managerId ? input.managerNames.get(managerId) ?? '—' : NO_MANAGER_LABEL,
        hired: Array(12).fill(0),
        dismissed: Array(12).fill(0),
        hiredTotal: 0,
        dismissedTotal: 0,
        net: 0,
        events: [],
      };
      rows.set(key, row);
    }
    return row;
  };

  const push = (e: TurnoverEmployee, kind: 'hired' | 'dismissed', date: Date | null) => {
    if (!date || date.getUTCFullYear() !== input.year) return;
    const month = date.getUTCMonth();
    const row = rowFor(resolveManager(e.divisionId, e.id, byId));
    row[kind][month] += 1;
    row.events.push({
      employeeId: e.id,
      name: e.name,
      division: e.division,
      position: e.position,
      kind,
      month,
      date: isoDate(date),
      reason: kind === 'dismissed' ? e.reason : null,
    });
  };

  for (const e of input.employees) {
    push(e, 'hired', e.hiredAt);
    push(e, 'dismissed', e.dismissedAt);
  }

  const totals = {
    hired: Array(12).fill(0) as number[],
    dismissed: Array(12).fill(0) as number[],
    hiredTotal: 0,
    dismissedTotal: 0,
    net: 0,
  };
  const out = [...rows.values()];
  for (const r of out) {
    r.hiredTotal = r.hired.reduce((a, b) => a + b, 0);
    r.dismissedTotal = r.dismissed.reduce((a, b) => a + b, 0);
    r.net = r.hiredTotal - r.dismissedTotal;
    r.events.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'ru'));
    for (let m = 0; m < 12; m++) {
      totals.hired[m] += r.hired[m];
      totals.dismissed[m] += r.dismissed[m];
    }
  }
  totals.hiredTotal = totals.hired.reduce((a, b) => a + b, 0);
  totals.dismissedTotal = totals.dismissed.reduce((a, b) => a + b, 0);
  totals.net = totals.hiredTotal - totals.dismissedTotal;

  out.sort(
    (a, b) =>
      Number(a.managerId === null) - Number(b.managerId === null) ||
      b.dismissedTotal - a.dismissedTotal ||
      a.manager.localeCompare(b.manager, 'ru'),
  );
  return { year: input.year, rows: out, totals };
}
