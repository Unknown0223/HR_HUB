import { NO_MANAGER_LABEL, resolveManager, type TurnoverDivision } from './manager-turnover';

const DAY = 86_400_000;

export type TurnoverPeriod = 'month' | 'quarter' | 'half' | 'year';

export type TurnoverPerson = {
  id: string;
  name: string;
  status: string;
  hiredAt: Date | null;
  dismissedAt: Date | null;
  divisionId: string | null;
  division: string | null;
  regionId: string | null;
};

export type TurnoverRisk = {
  name: string;
  dismissed: number;
  headcount: number;
  pct: number;
};

export type TurnoverManagerRisk = TurnoverRisk & {
  managerId: string;
  team: number;
};

export type TurnoverHierarchyRow = {
  managerId: string | null;
  manager: string;
  staff: number;
  hired: number;
  dismissed: number;
  turnoverPct: number;
};

export type TurnoverOverview = {
  asOf: string;
  active: number;
  dismissed365: number;
  hired365: number;
  annualTurnoverPct: number;
  earlyAttrition: number;
  earlyAttritionPct: number;
  avgTenureDays: number;
  medianTenureDays: number;
  veteranLoss: number;
  hireToDismissPct: number | null;
  dismissed7: number;
  dismissed30: number;
  dismissed60: number;
  dismissed90: number;
  dismissed180: number;
  velocityDeltaPct: number;
  topDepartment: TurnoverRisk | null;
  topManager: TurnoverManagerRisk | null;
  hierarchy: TurnoverHierarchyRow[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;

function daysBetween(from: Date, to: Date) {
  return Math.max(0, Math.round((to.getTime() - from.getTime()) / DAY));
}

function since(asOf: Date, days: number) {
  return new Date(asOf.getTime() - days * DAY);
}

function inWindow(date: Date | null, from: Date, to: Date) {
  return Boolean(date && date >= from && date <= to);
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function periodStart(asOf: Date, period: TurnoverPeriod) {
  const y = asOf.getUTCFullYear();
  const m = asOf.getUTCMonth();
  if (period === 'month') return new Date(Date.UTC(y, m, 1));
  if (period === 'quarter') return new Date(Date.UTC(y, Math.floor(m / 3) * 3, 1));
  if (period === 'half') return new Date(Date.UTC(y, m < 6 ? 0 : 6, 1));
  return new Date(Date.UTC(y, 0, 1));
}

function pickDepartment(rows: TurnoverRisk[]): TurnoverRisk | null {
  const withLoss = rows.filter((row) => row.dismissed > 0);
  if (!withLoss.length) return null;
  const qualified = withLoss.filter((row) => row.headcount >= 3 && row.dismissed >= 2);
  if (!qualified.length) {
    return [...withLoss].sort(
      (a, b) => b.dismissed - a.dismissed || b.pct - a.pct || a.name.localeCompare(b.name, 'ru'),
    )[0];
  }
  return [...qualified].sort(
    (a, b) => b.dismissed * Math.min(b.pct, 100) - a.dismissed * Math.min(a.pct, 100) || b.dismissed - a.dismissed || a.name.localeCompare(b.name, 'ru'),
  )[0];
}

export function buildTurnoverOverview(input: {
  asOf: Date;
  employees: TurnoverPerson[];
  divisions: TurnoverDivision[];
  managerNames: Map<string, string>;
  period: TurnoverPeriod;
}): TurnoverOverview {
  const asOf = input.asOf;
  const byId = new Map(input.divisions.map((d) => [d.id, d]));
  const from365 = since(asOf, 365);
  const from180 = since(asOf, 180);
  const from90 = since(asOf, 90);
  const from60 = since(asOf, 60);
  const from30 = since(asOf, 30);
  const from7 = since(asOf, 7);
  const periodFrom = periodStart(asOf, input.period);

  let active = 0;
  let dismissed365 = 0;
  let hired365 = 0;
  let dismissed7 = 0;
  let dismissed30 = 0;
  let dismissed60 = 0;
  let dismissed90 = 0;
  let dismissed180 = 0;
  let earlyAttrition = 0;
  let veteranLoss = 0;
  const tenures: number[] = [];
  const departments = new Map<string, { name: string; active: number; dismissed: number }>();
  const managers = new Map<string, { name: string; active: number; dismissed: number }>();
  const hierarchy = new Map<string, TurnoverHierarchyRow>();

  const managerOf = (e: TurnoverPerson) => resolveManager(e.divisionId, e.id, byId);
  const hierarchyRow = (managerId: string | null) => {
    const key = managerId ?? '';
    let row = hierarchy.get(key);
    if (!row) {
      row = {
        managerId,
        manager: managerId ? input.managerNames.get(managerId) ?? '—' : NO_MANAGER_LABEL,
        staff: 0,
        hired: 0,
        dismissed: 0,
        turnoverPct: 0,
      };
      hierarchy.set(key, row);
    }
    return row;
  };

  for (const e of input.employees) {
    const managerId = managerOf(e);
    const deptKey = e.division?.trim() || '';
    if (deptKey) {
      if (!departments.has(deptKey)) departments.set(deptKey, { name: deptKey, active: 0, dismissed: 0 });
    }
    if (managerId) {
      if (!managers.has(managerId)) {
        managers.set(managerId, { name: input.managerNames.get(managerId) ?? '—', active: 0, dismissed: 0 });
      }
    }
    const row = hierarchyRow(managerId);
    if (e.hiredAt && e.hiredAt > asOf) continue;
    if (inWindow(e.hiredAt, periodFrom, asOf)) row.hired += 1;

    const leftByAsOf = e.dismissedAt ? e.dismissedAt <= asOf : e.status === 'dismissed';
    if (!leftByAsOf) {
      active += 1;
      row.staff += 1;
      if (deptKey) departments.get(deptKey)!.active += 1;
      if (managerId) managers.get(managerId)!.active += 1;
      if (inWindow(e.hiredAt, from365, asOf)) hired365 += 1;
      continue;
    }

    if (inWindow(e.dismissedAt, periodFrom, asOf)) row.dismissed += 1;
    if (!e.dismissedAt) continue;
    if (e.dismissedAt >= from7 && e.dismissedAt <= asOf) dismissed7 += 1;
    if (e.dismissedAt >= from30 && e.dismissedAt <= asOf) dismissed30 += 1;
    if (e.dismissedAt >= from60 && e.dismissedAt <= asOf) dismissed60 += 1;
    if (e.dismissedAt >= from90 && e.dismissedAt <= asOf) dismissed90 += 1;
    if (e.dismissedAt >= from180 && e.dismissedAt <= asOf) dismissed180 += 1;
    if (e.hiredAt && inWindow(e.hiredAt, from365, asOf)) hired365 += 1;
    if (e.dismissedAt < from365 || e.dismissedAt > asOf) continue;

    dismissed365 += 1;
    if (deptKey) departments.get(deptKey)!.dismissed += 1;
    if (managerId) managers.get(managerId)!.dismissed += 1;
    if (!e.hiredAt) continue;
    const tenure = daysBetween(e.hiredAt, e.dismissedAt);
    tenures.push(tenure);
    if (tenure <= 90) earlyAttrition += 1;
    if (tenure > 730) veteranLoss += 1;
  }

  const averageHeadcount = (Math.max(0, active + dismissed365 - hired365) + active) / 2;
  const previous30 = Math.max(0, dismissed60 - dismissed30);
  const departmentRows = [...departments.values()].map((row) => {
    const headcount = row.active + row.dismissed;
    return {
      name: row.name,
      dismissed: row.dismissed,
      headcount,
      pct: headcount ? round1((row.dismissed / headcount) * 100) : 0,
    };
  });
  const managerRows = [...managers.entries()]
    .map(([managerId, row]) => {
      const team = row.active + row.dismissed;
      return {
        managerId,
        name: row.name,
        dismissed: row.dismissed,
        headcount: team,
        team,
        pct: team ? round1((row.dismissed / team) * 100) : 0,
      };
    })
    .filter((row) => row.team >= 5 && row.dismissed >= 2)
    .sort((a, b) => b.pct - a.pct || b.dismissed - a.dismissed || a.name.localeCompare(b.name, 'ru'));

  const hierarchyRows = [...hierarchy.values()].map((row) => {
    const base = row.staff + row.dismissed;
    return { ...row, turnoverPct: base ? round1((row.dismissed / base) * 100) : 0 };
  });
  hierarchyRows.sort(
    (a, b) =>
      Number(a.managerId === null) - Number(b.managerId === null) ||
      b.dismissed - a.dismissed ||
      a.manager.localeCompare(b.manager, 'ru'),
  );

  return {
    asOf: asOf.toISOString().slice(0, 10),
    active,
    dismissed365,
    hired365,
    annualTurnoverPct: averageHeadcount > 0 ? round1((dismissed365 / averageHeadcount) * 100) : 0,
    earlyAttrition,
    earlyAttritionPct: tenures.length ? round1((earlyAttrition / tenures.length) * 100) : 0,
    avgTenureDays: tenures.length ? Math.round(tenures.reduce((sum, n) => sum + n, 0) / tenures.length) : 0,
    medianTenureDays: median(tenures),
    veteranLoss,
    hireToDismissPct: dismissed365 > 0 ? Math.round((hired365 / dismissed365) * 100) : hired365 > 0 ? null : 0,
    dismissed7,
    dismissed30,
    dismissed60,
    dismissed90,
    dismissed180,
    velocityDeltaPct: previous30 > 0 ? round1(((dismissed30 - previous30) / previous30) * 100) : 0,
    topDepartment: pickDepartment(departmentRows),
    topManager: managerRows[0] ?? null,
    hierarchy: hierarchyRows,
  };
}
