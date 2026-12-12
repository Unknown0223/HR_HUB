'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import { downloadStyledXlsx } from '@/lib/xlsx-download';
import shared from '../../../page-shared.module.css';
import { ManagerTurnoverMatrix } from '../../catalog/dismissal-analytics/ManagerTurnoverMatrix';
import styles from './page.module.css';

type Period = 'month' | 'quarter' | 'half' | 'year';
type SortKey = 'manager' | 'staff' | 'hired' | 'dismissed' | 'turnoverPct';

type Risk = { name: string; dismissed: number; headcount: number; pct: number };
type HierarchyRow = {
  managerId: string | null;
  manager: string;
  staff: number;
  hired: number;
  dismissed: number;
  turnoverPct: number;
};

type Overview = {
  asOf: string;
  year: number;
  period: Period;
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
  topDepartment: Risk | null;
  topManager: (Risk & { managerId: string; team: number }) | null;
  hierarchy: HierarchyRow[];
  divisions: { id: string; name: string }[];
  managers: { id: string; name: string }[];
};

type Dict = { code: string; items?: { id: string; name: string }[] };

const PERIODS: { id: Period; label: string }[] = [
  { id: 'month', label: 'Месяц' },
  { id: 'quarter', label: 'Квартал' },
  { id: 'half', label: 'Полугодие' },
  { id: 'year', label: 'Год' },
];

const MONTHS = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
];

function fmtPct(n: number | null) {
  if (n === null) return '—';
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
}

export default function TurnoverPage() {
  const today = new Date();
  const [period, setPeriod] = useState<Period>('year');
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [divisionId, setDivisionId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [managerId, setManagerId] = useState('');
  const [q, setQ] = useState('');
  const [regions, setRegions] = useState<{ id: string; name: string }[]>([]);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'dismissed', dir: -1 });

  useEffect(() => {
    apiFetch<Dict[]>('/api/settings/dictionaries?kind=admin')
      .then((dicts) => {
        const dict = (dicts || []).find((d) => d.code === 'regions' || d.code === 'region');
        setRegions((dict?.items || []).map((item) => ({ id: item.id, name: item.name })));
      })
      .catch(() => setRegions([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ period, year: String(year) });
      if (month) qs.set('month', month);
      if (day) qs.set('day', day);
      if (divisionId) qs.set('divisionId', divisionId);
      if (regionId) qs.set('regionId', regionId);
      if (managerId) qs.set('managerId', managerId);
      setData(await apiFetch<Overview>(`/api/catalog/analytics/turnover-overview?${qs}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [period, year, month, day, divisionId, regionId, managerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => {
    const list = (data?.hierarchy ?? []).filter((row) =>
      row.manager.toLowerCase().includes(q.trim().toLowerCase()),
    );
    const value = (row: HierarchyRow): number | string => (sort.key === 'manager' ? row.manager : row[sort.key]);
    return [...list].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      const cmp = typeof va === 'string' ? va.localeCompare(String(vb), 'ru') : va - (vb as number);
      return cmp * sort.dir || a.manager.localeCompare(b.manager, 'ru');
    });
  }, [data, q, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'manager' ? 1 : -1 }));

  const exportExcel = () => {
    if (!data) return;
    void downloadStyledXlsx({
      filename: `tekuchest-ierarhiya-${data.asOf}.xlsx`,
      sheetName: 'Иерархия',
      title: 'Иерархия руководителей',
      subtitle: `На дату ${data.asOf}. Годовая текучесть ${data.annualTurnoverPct}%. Штат ${data.active}.`,
      columns: ['Руководитель', 'Штат', 'Нанято', 'Уволено', 'Текучесть, %'],
      rows: rows.map((row) => [row.manager, row.staff, row.hired, row.dismissed, row.turnoverPct]),
    });
    void downloadStyledXlsx({
      filename: `tekuchest-pokazateli-${data.asOf}.xlsx`,
      sheetName: 'Показатели',
      title: 'Показатели текучести',
      subtitle: `На дату ${data.asOf}`,
      columns: ['Показатель', 'Значение'],
      rows: [
        ['Сейчас в штате', data.active],
        ['Уволено за 12 месяцев', data.dismissed365],
        ['Нанято за 12 месяцев', data.hired365],
        ['Годовая текучесть, %', data.annualTurnoverPct],
        ['Ранний уход', data.earlyAttrition],
        ['Ранний уход, %', data.earlyAttritionPct],
        ['Средний стаж, дней', data.avgTenureDays],
        ['Медиана стажа, дней', data.medianTenureDays],
        ['Потеря опытных', data.veteranLoss],
        ['Найм к увольнению, %', data.hireToDismissPct ?? '—'],
        ['Уволено за 7 дней', data.dismissed7],
        ['Уволено за 30 дней', data.dismissed30],
        ['Уволено за 60 дней', data.dismissed60],
        ['Уволено за 90 дней', data.dismissed90],
        ['Уволено за 180 дней', data.dismissed180],
        ['Скорость к прошлым 30 дням, %', data.velocityDeltaPct],
        ['Отдел с наибольшим риском', data.topDepartment ? `${data.topDepartment.name}: ${data.topDepartment.dismissed} из ${data.topDepartment.headcount}` : 'Нет данных'],
        ['Команда с наибольшим риском', data.topManager ? `${data.topManager.name}: ${data.topManager.dismissed} из ${data.topManager.team}` : 'Нет данных'],
      ],
      colWidths: [42, 48],
    });
  };

  const years = Array.from({ length: 6 }, (_, i) => today.getFullYear() - i);

  return (
    <div className={styles.wrap}>
      <PageSubnav groupKey="offboarding-turnover" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeIncident}`}>
          <i className="fas fa-chart-line" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Текучесть кадров</h1>
          <p className={shared.pageSubtitle}>
            Найм и увольнения за последние 12 месяцев
            {data ? ` · на ${data.asOf.split('-').reverse().join('.')}` : ''}
          </p>
        </div>
        <div className={shared.pageHeaderActions}>
          <Link href="/catalog/dismissal-analytics" className={styles.linkBtn}>
            Причины увольнений
          </Link>
          <button type="button" className={styles.excelBtn} onClick={exportExcel} disabled={!data}>
            Excel
          </button>
        </div>
      </div>

      <div className={styles.filters}>
        <label>
          Год
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </label>
        <label>
          Месяц
          <select value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">Весь год</option>
            {MONTHS.map((name, i) => (
              <option key={name} value={String(i + 1)}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          День
          <input
            type="number"
            min={1}
            max={31}
            value={day}
            placeholder="—"
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <label>
          Подразделение
          <select value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
            <option value="">Все</option>
            {(data?.divisions ?? []).map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
        <label>
          Регион
          <select value={regionId} onChange={(e) => setRegionId(e.target.value)}>
            <option value="">Все регионы</option>
            {regions.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        </label>
        <label>
          Руководитель
          <select value={managerId} onChange={(e) => setManagerId(e.target.value)}>
            <option value="">Все руководители</option>
            <option value="none">Без руководителя</option>
            {(data?.managers ?? []).map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>
        <label className={styles.search}>
          Поиск руководителя
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Фамилия" />
        </label>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}
      {loading && !data ? <p className={styles.loading}>Загрузка…</p> : null}

      {data ? (
        <>
          <div className={styles.kpiRow}>
            <article className={styles.kpi}>
              <span>Годовая текучесть</span>
              <strong>{fmtPct(data.annualTurnoverPct)}</strong>
              <small>{data.dismissed365} ушли при среднем штате</small>
            </article>
            <article className={styles.kpi}>
              <span>Ранний уход</span>
              <strong>{fmtPct(data.earlyAttritionPct)}</strong>
              <small>{data.earlyAttrition} · Ушли за первые 90 дней</small>
            </article>
            <article className={styles.kpi}>
              <span>Средний стаж ушедших</span>
              <strong>{data.avgTenureDays} <em>дн.</em></strong>
              <small>Медиана стажа: {data.medianTenureDays} дн.</small>
            </article>
            <article className={styles.kpi}>
              <span>Потеря опытных</span>
              <strong>{data.veteranLoss}</strong>
              <small>Стаж больше 2 лет</small>
            </article>
            <article className={styles.kpi}>
              <span>Найм к увольнению</span>
              <strong>{data.dismissed365 ? fmtPct(data.hireToDismissPct) : 'Нет увольнений за 12 месяцев'}</strong>
              <small>{data.hired365} нанято, {data.dismissed365} уволено</small>
            </article>
            <article className={styles.kpi}>
              <span>Скорость увольнений</span>
              <strong>{fmtPct(data.velocityDeltaPct)}</strong>
              <small>{data.dismissed30} за 30 дней · к прошлым 30 дням</small>
            </article>
          </div>

          <div className={styles.metaRow}>
            <div><b>{data.active}</b><span>Сейчас в штате</span></div>
            <div><b>{data.hired365}</b><span>Нанято за 12 месяцев</span></div>
            <div><b>{data.dismissed365}</b><span>Уволено за 12 месяцев</span></div>
            <div><b>{data.dismissed7}</b><span>7 дней</span></div>
            <div><b>{data.dismissed30}</b><span>30 дней</span></div>
            <div><b>{data.dismissed60}</b><span>60 дней</span></div>
            <div><b>{data.dismissed90}</b><span>90 дней</span></div>
            <div><b>{data.dismissed180}</b><span>180 дней</span></div>
          </div>

          <div className={styles.riskRow}>
            <article className={styles.risk}>
              <h2>Отдел с наибольшим риском</h2>
              {data.topDepartment ? (
                <>
                  <strong>{data.topDepartment.name}</strong>
                  <p>{data.topDepartment.dismissed} ушли из {data.topDepartment.headcount} · {fmtPct(data.topDepartment.pct)}</p>
                  {data.topDepartment.headcount < 3 || data.topDepartment.dismissed < 2 ? (
                    <small>Отдел меньше порога, показан наибольший уход</small>
                  ) : null}
                </>
              ) : (
                <p>Нет данных</p>
              )}
            </article>
            <article className={styles.risk}>
              <h2>Команда с наибольшим риском</h2>
              {data.topManager ? (
                <>
                  <strong>{data.topManager.name}</strong>
                  <p>{data.topManager.dismissed} ушли из {data.topManager.team} · {fmtPct(data.topManager.pct)}</p>
                </>
              ) : (
                <p>Команда от 5 человек и от 2 увольнений</p>
              )}
            </article>
          </div>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2>Иерархия руководителей</h2>
                <p>Руководитель команды — ближайший менеджер подразделения</p>
              </div>
              <div className={styles.periods} role="tablist" aria-label="Период иерархии">
                {PERIODS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={period === item.id}
                    className={period === item.id ? styles.periodOn : undefined}
                    onClick={() => setPeriod(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.tableWrap}>
              <table>
                <thead>
                  <tr>
                    {(
                      [
                        ['manager', 'Руководитель'],
                        ['staff', 'Штат'],
                        ['hired', 'Нанято'],
                        ['dismissed', 'Уволено'],
                        ['turnoverPct', 'Текучесть'],
                      ] as [SortKey, string][]
                    ).map(([key, label]) => (
                      <th key={key}>
                        <button type="button" onClick={() => toggleSort(key)}>{label}</button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.managerId ?? 'none'}>
                      <td>{row.manager}</td>
                      <td>{row.staff}</td>
                      <td>{row.hired}</td>
                      <td>{row.dismissed}</td>
                      <td>{fmtPct(row.turnoverPct)}</td>
                    </tr>
                  ))}
                  {!rows.length ? (
                    <tr>
                      <td colSpan={5}>Нет данных</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}

      <ManagerTurnoverMatrix />
    </div>
  );
}
