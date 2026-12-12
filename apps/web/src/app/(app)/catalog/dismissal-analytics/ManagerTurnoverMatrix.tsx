'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { apiFetch } from '@/lib/api';
import { downloadStyledXlsx, type XlsxCell } from '@/lib/xlsx-download';
import styles from './page.module.css';
import mx from './matrix.module.css';

type Kind = 'hired' | 'dismissed';

type TurnoverEvent = {
  employeeId: string;
  name: string;
  division: string | null;
  position: string | null;
  kind: Kind;
  month: number;
  date: string;
  reason: string | null;
};

type TurnoverRow = {
  managerId: string | null;
  manager: string;
  hired: number[];
  dismissed: number[];
  hiredTotal: number;
  dismissedTotal: number;
  net: number;
  events: TurnoverEvent[];
};

type Matrix = {
  year: number;
  rows: TurnoverRow[];
  totals: Omit<TurnoverRow, 'managerId' | 'manager' | 'events'>;
};

type Division = { id: string; name: string; isActive: boolean };

type SortKey = 'manager' | 'hired' | 'dismissed' | 'net' | `m${number}`;

type Picked = { title: string; events: TurnoverEvent[] };

const MONTHS = ['ЯНВ', 'ФЕВ', 'МАР', 'АПР', 'МАЙ', 'ИЮН', 'ИЮЛ', 'АВГ', 'СЕН', 'ОКТ', 'НОЯ', 'ДЕК'];
const MONTHS_FULL = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
];

const fmtDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
};
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export function ManagerTurnoverMatrix() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [divisionId, setDivisionId] = useState('');
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [data, setData] = useState<Matrix | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'dismissed', dir: -1 });
  const [picked, setPicked] = useState<Picked | null>(null);

  useEffect(() => {
    apiFetch<Division[]>('/api/organization/divisions')
      .then((list) => setDivisions(list.filter((d) => d.isActive)))
      .catch(() => setDivisions([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ year: String(year) });
      if (divisionId) qs.set('divisionId', divisionId);
      setData(await apiFetch<Matrix>(`/api/catalog/analytics/manager-turnover?${qs}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [year, divisionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => {
    if (!data) return [];
    const value = (r: TurnoverRow): number | string => {
      if (sort.key === 'manager') return r.manager;
      if (sort.key === 'hired') return r.hiredTotal;
      if (sort.key === 'dismissed') return r.dismissedTotal;
      if (sort.key === 'net') return r.net;
      const m = Number(sort.key.slice(1));
      return r.dismissed[m] * 1000 + r.hired[m];
    };
    return [...data.rows].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      const cmp =
        typeof va === 'string' ? va.localeCompare(String(vb), 'ru') : va - (vb as number);
      return cmp * sort.dir || a.manager.localeCompare(b.manager, 'ru');
    });
  }, [data, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'manager' ? 1 : -1 }));

  const arrow = (key: SortKey) =>
    sort.key === key ? (
      <i className={`fas fa-sort-${sort.dir === 1 ? 'up' : 'down'} ${mx.sortIcon}`} aria-hidden />
    ) : (
      <i className={`fas fa-sort ${mx.sortIcon} ${mx.sortIdle}`} aria-hidden />
    );

  const allEvents = useMemo(() => data?.rows.flatMap((r) => r.events) ?? [], [data]);

  const pick = (who: string, events: TurnoverEvent[], kind: Kind | null, month: number | null) => {
    const list = events.filter(
      (e) => (kind === null || e.kind === kind) && (month === null || e.month === month),
    );
    if (!list.length) return;
    const what = kind === 'hired' ? 'Нанято' : kind === 'dismissed' ? 'Уволено' : 'Движение';
    const when = month === null ? `${year}` : `${MONTHS_FULL[month]} ${year}`;
    setPicked({ title: `${what} · ${who} · ${when}`, events: list });
  };

  const numBtn = (n: number, kind: Kind, onClick: () => void) => (
    <button
      type="button"
      className={`${mx.num} ${kind === 'hired' ? mx.hired : mx.dismissed}`}
      onClick={onClick}
      title="Показать список ФИО"
    >
      {kind === 'hired' ? `+${n}` : `-${n}`}
    </button>
  );

  const cell = (hired: number, dismissed: number, events: TurnoverEvent[], who: string, m: number) => {
    if (!hired && !dismissed) return <span className={mx.empty}>·</span>;
    return (
      <span className={mx.pair}>
        {hired ? numBtn(hired, 'hired', () => pick(who, events, 'hired', m)) : null}
        {hired && dismissed ? <span className={mx.slash}>/</span> : null}
        {dismissed ? numBtn(dismissed, 'dismissed', () => pick(who, events, 'dismissed', m)) : null}
      </span>
    );
  };

  const exportXlsx = () => {
    if (!data) return;
    const fmtCell = (h: number, d: number): XlsxCell =>
      !h && !d ? '' : [h ? `+${h}` : '', d ? `-${d}` : ''].filter(Boolean).join(' / ');
    const body: XlsxCell[][] = rows.map((r) => [
      r.manager,
      ...MONTHS.map((_, m) => fmtCell(r.hired[m], r.dismissed[m])),
      { v: r.hiredTotal, s: { fontColor: 'FF16A34A', bold: true, align: 'center' } },
      { v: r.dismissedTotal, s: { fontColor: 'FFDC2626', bold: true, align: 'center' } },
      { v: signed(r.net), s: { bold: true, align: 'center' } },
    ]);
    body.push([
      { v: 'Итого по месяцу', s: { bold: true } },
      ...MONTHS.map((_, m) => fmtCell(data.totals.hired[m], data.totals.dismissed[m])),
      { v: data.totals.hiredTotal, s: { fontColor: 'FF16A34A', bold: true, align: 'center' } },
      { v: data.totals.dismissedTotal, s: { fontColor: 'FFDC2626', bold: true, align: 'center' } },
      { v: signed(data.totals.net), s: { bold: true, align: 'center' } },
    ]);
    const div = divisions.find((d) => d.id === divisionId)?.name;
    void downloadStyledXlsx({
      filename: `matrica-rukovoditel-mesyac-${year}.xlsx`,
      sheetName: 'Матрица',
      title: `Матрица: руководитель × месяц — ${year}`,
      subtitle: div ? `Подразделение: ${div}` : 'Все подразделения',
      columns: ['Руководитель', ...MONTHS, 'Σ нанято', 'Σ уволено', 'Прирост'],
      rows: body,
      colWidths: [34, ...MONTHS.map(() => 10), 11, 11, 10],
    });
  };

  const years = Array.from({ length: 6 }, (_, i) => thisYear - i);

  return (
    <section className={`${styles.card} ${mx.card}`}>
      <div className={mx.head}>
        <div>
          <h2 className={styles.cardTitle}>Матрица: руководитель × месяц</h2>
          <p className={styles.cardSub}>
            <span className={mx.legendHired}>Зелёное — нанято</span>,{' '}
            <span className={mx.legendDismissed}>красное — уволено</span>. Клик по числу — список ФИО.
          </p>
        </div>
        <div className={mx.controls}>
          <select
            className={mx.select}
            value={divisionId}
            onChange={(e) => setDivisionId(e.target.value)}
            aria-label="Подразделение"
          >
            <option value="">Все подразделения</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            className={mx.select}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="Год"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <button type="button" className={styles.filterBtn} onClick={exportXlsx} disabled={!data?.rows.length}>
            <i className="fas fa-file-excel" aria-hidden />
            Excel
          </button>
        </div>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}
      {loading && !data ? <p className={styles.loading}>Загрузка…</p> : null}

      {data && !data.rows.length ? (
        <p className={mx.noData}>{`За ${year} год нет приёмов и увольнений`}</p>
      ) : null}

      {data && data.rows.length ? (
        <div className={`${mx.scroll} ${loading ? mx.busy : ''}`}>
          <table className={mx.table}>
            <thead>
              <tr>
                <th className={`${mx.sticky} ${mx.th}`} onClick={() => toggleSort('manager')}>
                  Руководитель {arrow('manager')}
                </th>
                {MONTHS.map((m, i) => (
                  <th key={m} className={mx.th} onClick={() => toggleSort(`m${i}`)}>
                    {m} {arrow(`m${i}`)}
                  </th>
                ))}
                <th className={`${mx.th} ${mx.hired}`} onClick={() => toggleSort('hired')}>
                  Σ нанято {arrow('hired')}
                </th>
                <th className={`${mx.th} ${mx.dismissed}`} onClick={() => toggleSort('dismissed')}>
                  Σ уволено {arrow('dismissed')}
                </th>
                <th className={mx.th} onClick={() => toggleSort('net')}>
                  Прирост {arrow('net')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.managerId ?? 'none'}>
                  <td className={`${mx.sticky} ${mx.manager} ${r.managerId ? '' : mx.noManager}`}>
                    {r.manager}
                  </td>
                  {MONTHS.map((_, m) => (
                    <td key={m} className={mx.cell}>
                      {cell(r.hired[m], r.dismissed[m], r.events, r.manager, m)}
                    </td>
                  ))}
                  <td className={mx.total}>
                    {r.hiredTotal ? (
                      numBtn(r.hiredTotal, 'hired', () => pick(r.manager, r.events, 'hired', null))
                    ) : (
                      <span className={mx.empty}>0</span>
                    )}
                  </td>
                  <td className={mx.total}>
                    {r.dismissedTotal ? (
                      numBtn(r.dismissedTotal, 'dismissed', () => pick(r.manager, r.events, 'dismissed', null))
                    ) : (
                      <span className={mx.empty}>0</span>
                    )}
                  </td>
                  <td className={`${mx.total} ${r.net > 0 ? mx.hired : r.net < 0 ? mx.dismissed : ''}`}>
                    {signed(r.net)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className={`${mx.sticky} ${mx.manager}`}>Итого по месяцу</td>
                {MONTHS.map((_, m) => (
                  <td key={m} className={mx.cell}>
                    {cell(data.totals.hired[m], data.totals.dismissed[m], allEvents, 'все руководители', m)}
                  </td>
                ))}
                <td className={mx.total}>
                  {data.totals.hiredTotal
                    ? numBtn(data.totals.hiredTotal, 'hired', () => pick('все руководители', allEvents, 'hired', null))
                    : <span className={mx.empty}>0</span>}
                </td>
                <td className={mx.total}>
                  {data.totals.dismissedTotal
                    ? numBtn(data.totals.dismissedTotal, 'dismissed', () =>
                        pick('все руководители', allEvents, 'dismissed', null),
                      )
                    : <span className={mx.empty}>0</span>}
                </td>
                <td
                  className={`${mx.total} ${data.totals.net > 0 ? mx.hired : data.totals.net < 0 ? mx.dismissed : ''}`}
                >
                  {signed(data.totals.net)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : null}

      <FormModal open={!!picked} title={picked?.title ?? ''} onClose={() => setPicked(null)} width="lg">
        {picked ? (
          <table className={mx.list}>
            <thead>
              <tr>
                <th>#</th>
                <th>ФИО</th>
                <th>Дата</th>
                <th>Подразделение</th>
                <th>Должность</th>
                {picked.events.some((e) => e.kind === 'dismissed') ? <th>Причина</th> : null}
              </tr>
            </thead>
            <tbody>
              {picked.events.map((e, i) => (
                <tr key={`${e.employeeId}-${e.kind}`}>
                  <td>{i + 1}</td>
                  <td>
                    <a href={`/employees/${e.employeeId}`} className={mx.link}>
                      {e.name}
                    </a>
                  </td>
                  <td className={e.kind === 'hired' ? mx.hired : mx.dismissed}>
                    {e.kind === 'hired' ? '+ ' : '− '}
                    {fmtDate(e.date)}
                  </td>
                  <td>{e.division ?? '—'}</td>
                  <td>{e.position ?? '—'}</td>
                  {picked.events.some((x) => x.kind === 'dismissed') ? (
                    <td>{e.kind === 'dismissed' ? e.reason ?? '—' : ''}</td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </FormModal>
    </section>
  );
}
