'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { downloadXlsxViaApi } from '@/lib/excel';
import { dayEndIso, dayStartIso, fmtDateTimeTz, ymdToday } from '@/lib/tz';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import styles from '../../page-shared.module.css';
import qr from './quick-reports.module.css';
import hub from './reports-hub.module.css';

type Tab = 'overview' | 't13' | 'lateness' | 'marks' | 'hr' | 'fot';
const TABS = ['overview', 't13', 'lateness', 'marks', 'hr', 'fot'] as const;

type Period = { id: string; year: number; month: number; status: string };

function toCsv(rows: (string | number)[][]) {
  return rows
    .map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob(['\ufeff' + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const DIRECTION_LABELS: Record<string, string> = {
  IN: 'Вход',
  OUT: 'Выход',
  AUTO: 'Авто',
};

const SOURCE_LABELS: Record<string, string> = {
  manual: 'Вручную',
  import: 'Импорт',
  punch: 'Мобильное приложение',
  mobile: 'Мобильное приложение',
  mobile_face: 'Мобильное (Face ID)',
  mobile_video: 'Мобильное (видео)',
  hikvision: 'Терминал Hikvision',
  hikvision_http_host: 'Терминал Hikvision',
};

function addDaysYmd(ymd: string, days: number) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function qs(params: Record<string, string>) {
  return `?${new URLSearchParams(params).toString()}`;
}

type ReportTab = Exclude<Tab, 'overview'>;

const REPORT_CARDS: {
  id: ReportTab;
  title: string;
  description: string;
  faIcon: string;
}[] = [
  {
    id: 't13',
    title: 'Табель Т-13',
    description: 'Табель учёта рабочего времени за месяц: явки, опоздания, неявки. Печать и Excel.',
    faIcon: 'fa-calendar-alt',
  },
  {
    id: 'lateness',
    title: 'Опоздания',
    description: 'Кто и сколько опаздывал за период: число дней и минуты опоздания.',
    faIcon: 'fa-user-clock',
  },
  {
    id: 'marks',
    title: 'Отметки',
    description: 'Все отметки прихода и ухода за период: время, сотрудник, направление, источник.',
    faIcon: 'fa-fingerprint',
  },
  {
    id: 'hr',
    title: 'Кадровое движение',
    description: 'Приёмы и увольнения за год, численность по подразделениям и должностям.',
    faIcon: 'fa-exchange-alt',
  },
  {
    id: 'fot',
    title: 'ФОТ',
    description: 'Фонд оплаты труда за расчётный период: итог, штрафы, разбивка по подразделениям.',
    faIcon: 'fa-money-bill-wave',
  },
];

type Overview = {
  employees?: number;
  marksToday?: number;
  pendingRequests?: number;
  openProblems?: number;
  periods?: number;
};

export function QuickReports() {
  const [tab, setTab] = useUrlParam('tab', 'overview', TABS);
  const [groupBy, setGroupBy] = useUrlParam('groupBy', 'division');
  const [year, setYear] = useUrlParam('year', String(new Date().getFullYear()));
  const [month] = useUrlParam('month', String(new Date().getMonth() + 1));
  const [periodId, setPeriodId] = useUrlParam('periodId', '');
  const [dateFrom, setDateFrom] = useUrlParam('dateFrom', '');
  const [dateTo, setDateTo] = useUrlParam('dateTo', '');
  const setUrlParams = useSetUrlParams();
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    url: string;
    data: Record<string, unknown>;
  } | null>(null);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const reportRef = useRef<HTMLElement>(null);

  const yearNum = Number(year) || new Date().getFullYear();
  const monthNum = Math.min(12, Math.max(1, Number(month) || new Date().getMonth() + 1));

  const today = ymdToday();
  const monthStart = `${today.slice(0, 7)}-01`;
  const from = dateFrom || monthStart;
  const to = dateTo || today;

  const yearOptions = useMemo(() => {
    const y = new Date().getFullYear();
    return Array.from({ length: 7 }, (_, i) => String(y - 3 + i));
  }, []);

  function setRange(nextFrom: string, nextTo: string) {
    setUrlParams({ dateFrom: nextFrom, dateTo: nextTo });
  }

  const latenessQs = qs({ from, to });
  const marksQs = qs({ from: dayStartIso(from), to: dayEndIso(to) });

  const requestUrl = {
    overview: '',
    t13: `/api/reports/attendance/t13?year=${yearNum}&month=${monthNum}`,
    lateness: `/api/reports/attendance/lateness${latenessQs}`,
    marks: `/api/reports/attendance/marks${marksQs}`,
    hr: `/api/reports/hr/movement?year=${yearNum}&groupBy=${groupBy === 'staff' ? 'staff' : 'division'}`,
    fot: `/api/reports/payroll/fot${periodId ? `?periodId=${periodId}` : ''}`,
  }[tab as Tab];

  // Each tab renders `data` with its own shape, so only the payload of the current request is used.
  const data = result?.url === requestUrl ? result.data : null;

  useEffect(() => {
    setError('');
    if (!requestUrl) return;
    let cancelled = false;
    apiFetch<Record<string, unknown>>(requestUrl)
      .then((d) => {
        if (!cancelled) setResult({ url: requestUrl, data: d });
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Ошибка');
      });
    return () => {
      cancelled = true;
    };
  }, [requestUrl]);

  useEffect(() => {
    apiFetch<Overview>('/api/reports/overview')
      .then(setOverview)
      .catch(() => setOverview({}));
  }, []);

  function openReport(id: ReportTab) {
    setTab(id);
    requestAnimationFrame(() =>
      reportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  }

  useEffect(() => {
    apiFetch<Period[]>('/api/payroll/periods')
      .then((p) => {
        setPeriods(p);
        if (p[0] && !periodId) setPeriodId(p[0].id);
      })
      .catch(() => undefined);
  }, []);

  function printReport() {
    if (tab !== 't13' || !data) return;
    window.print();
  }

  async function exportXlsx() {
    if (!data) return;
    try {
      if (tab === 't13') {
        await downloadXlsxViaApi(
          `/api/reports/attendance/t13.xlsx?year=${yearNum}&month=${monthNum}`,
          `t13-${yearNum}-${String(monthNum).padStart(2, '0')}.xlsx`,
        );
        return;
      }
      if (tab === 'lateness') {
        await downloadXlsxViaApi(
          `/api/reports/attendance/lateness.xlsx${latenessQs}`,
          `lateness-${from}_${to}.xlsx`,
        );
        return;
      }
      if (tab === 'marks') {
        await downloadXlsxViaApi(
          `/api/reports/attendance/marks.xlsx${marksQs}`,
          `marks-${from}_${to}.xlsx`,
        );
        return;
      }
      if (tab === 'hr') {
        await downloadXlsxViaApi(
          `/api/reports/hr/movement.xlsx?year=${yearNum}`,
          `hr-movement-${yearNum}.xlsx`,
        );
        return;
      }
      if (tab === 'fot') {
        const q = periodId ? `?periodId=${periodId}` : '';
        await downloadXlsxViaApi(
          `/api/reports/payroll/fot.xlsx${q}`,
          `fot-${yearNum}-${monthNum}.xlsx`,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось экспортировать Excel');
    }
  }

  function exportReport() {
    if (!data) return;
    const base = `hrhub-${tab}-${yearNum}-${monthNum}`;

    if (tab === 't13') {
      const t13 = data as {
        daysInMonth?: number;
        rows?: {
          employee: { tabNumber: string; lastName: string; firstName: string };
          cells: Record<string, string>;
          worked: number;
          late: number;
          absent: number;
        }[];
      };
      const days = t13.daysInMonth ?? 0;
      const header = [
        'Tab№',
        'F.I.O.',
        ...Array.from({ length: days }, (_, i) => String(i + 1)),
        'Я',
        'О',
        'Н',
      ];
      const rows = (t13.rows ?? []).map((r) => [
        r.employee.tabNumber,
        `${r.employee.lastName} ${r.employee.firstName}`,
        ...Array.from({ length: days }, (_, i) => {
          const key = String(i + 1).padStart(2, '0');
          return r.cells[key] ?? '';
        }),
        r.worked,
        r.late,
        r.absent,
      ]);
      downloadText(`${base}.csv`, toCsv([header, ...rows]), 'text/csv;charset=utf-8');
      return;
    }

    if (tab === 'lateness') {
      const lateness = data as {
        summary?: {
          employee: { lastName: string; firstName: string };
          count: number;
          totalMinutes: number;
        }[];
      };
      const rows = [
        ['Сотрудник', 'Дни', 'Всего мин'],
        ...(lateness.summary ?? []).map((r) => [
          `${r.employee.lastName} ${r.employee.firstName}`,
          r.count,
          r.totalMinutes,
        ]),
      ];
      downloadText(`${base}.csv`, toCsv(rows), 'text/csv;charset=utf-8');
      return;
    }

    if (tab === 'fot') {
      const fot = data as {
        byDivision?: { name: string; amount: number }[];
        byType?: Record<string, number>;
        total?: number;
        penalties?: number;
      };
      const rows = [
        ['Метрика', 'Значение'],
        ['Итого ФОТ', fot.total ?? 0],
        ['Штрафы', fot.penalties ?? 0],
        ...Object.entries(fot.byType ?? {}).map(([t, n]) => [`Тип: ${t}`, n]),
        ...((fot.byDivision ?? []).map((d) => [`Подразделение: ${d.name}`, d.amount]) as [
          string,
          number,
        ][]),
      ];
      downloadText(`${base}.csv`, toCsv(rows), 'text/csv;charset=utf-8');
      return;
    }

    if (tab === 'marks') {
      const marks = data as {
        marks?: {
          occurredAt: string;
          source: string;
          direction: string;
          employee?: { lastName: string; firstName: string } | null;
        }[];
      };
      const rows = [
        ['Время', 'Сотрудник', 'Направление', 'Источник'],
        ...(marks.marks ?? []).map((m) => [
          fmtDateTimeTz(m.occurredAt),
          m.employee ? `${m.employee.lastName} ${m.employee.firstName}` : '',
          DIRECTION_LABELS[m.direction] ?? m.direction,
          SOURCE_LABELS[m.source] ?? m.source,
        ]),
      ];
      downloadText(`${base}.csv`, toCsv(rows), 'text/csv;charset=utf-8');
      return;
    }

    if (tab === 'hr') {
      const hr = data as {
        hired?: number;
        dismissed?: number;
        byDivision?: { name: string; count: number }[];
      };
      const rows = [
        ['Метрика', 'Значение'],
        ['Приёмы', hr.hired ?? 0],
        ['Увольнения', hr.dismissed ?? 0],
        ...(hr.byDivision ?? []).map((d) => [d.name, d.count]),
      ];
      downloadText(`${base}.csv`, toCsv(rows), 'text/csv;charset=utf-8');
    }
  }

  function exportOverview() {
    if (!overview) return;
    const rows = [
      ['Метрика', 'Значение'],
      ['Активные сотрудники', overview.employees ?? 0],
      ['Отметки сегодня', overview.marksToday ?? 0],
      ['Ожидающие заявки', overview.pendingRequests ?? 0],
      ['Проблемные отметки', overview.openProblems ?? 0],
      ['Расчётные периоды', overview.periods ?? 0],
    ];
    downloadText(`hrhub-overview-${today}.csv`, toCsv(rows), 'text/csv;charset=utf-8');
  }

  const activeReport = REPORT_CARDS.find((c) => c.id === tab) ?? null;

  const t13 = data as {
    title?: string;
    daysInMonth?: number;
    legend?: Record<string, string>;
    rows?: {
      employee: { lastName: string; firstName: string; tabNumber: string };
      cells: Record<string, string>;
      worked: number;
      late: number;
      absent: number;
    }[];
  } | null;

  const lateness = data as {
    summary?: {
      employee: { lastName: string; firstName: string };
      count: number;
      totalMinutes: number;
    }[];
  } | null;

  const marks = data as {
    total?: number;
    bySource?: Record<string, number>;
    marks?: {
      id: string;
      occurredAt: string;
      source: string;
      direction: string;
      employee?: { lastName: string; firstName: string } | null;
    }[];
  } | null;

  const hr = data as {
    hired?: number;
    dismissed?: number;
    byDivision?: { name: string; count: number }[];
    byStaff?: { name: string; count: number }[];
    rows?: { name: string; count: number }[];
    gender?: { gender: string | null; _count: number }[];
    documents?: {
      id: string;
      title: string;
      type: string;
      documentDate: string;
      employee?: { lastName: string; firstName: string };
    }[];
  } | null;

  const fot = data as {
    empty?: boolean;
    message?: string;
    title?: string;
    total?: number;
    penalties?: number;
    byType?: Record<string, number>;
    byDivision?: { name: string; amount: number }[];
  } | null;

  return (
    <div className={styles.wrap}>
      <header className={styles.header} data-no-print>
        <div>
          <p className={styles.lead}>
            <Link href="/reports">← Все отчёты</Link>
          </p>
          <h1 className={styles.h1}>Быстрые отчёты</h1>
          <p className={styles.lead}>
            Сводка по компании и основные отчёты — экспорт в CSV и Excel, печать Т-13.
          </p>
        </div>
      </header>

      <section className={hub.group} aria-labelledby="qr-summary" data-no-print>
        <h2 id="qr-summary" className={hub.groupTitle}>
          <i className="fas fa-chart-pie" aria-hidden /> Сводка
          <button
            type="button"
            className={qr.linkBtn}
            onClick={exportOverview}
            disabled={!overview}
          >
            <i className="fas fa-file-csv" aria-hidden /> CSV
          </button>
        </h2>
        {overview ? (
          <div className={qr.stats}>
            <div className={styles.card}>
              <h2>Активные сотрудники</h2>
              <p className={styles.stat}>{overview.employees ?? 0}</p>
            </div>
            <div className={styles.card}>
              <h2>Отметки сегодня</h2>
              <p className={styles.stat}>{overview.marksToday ?? 0}</p>
            </div>
            <div className={styles.card}>
              <h2>Ожидающие заявки</h2>
              <p className={styles.stat}>{overview.pendingRequests ?? 0}</p>
            </div>
            <div className={styles.card}>
              <h2>Проблемные отметки</h2>
              <p className={styles.stat}>{overview.openProblems ?? 0}</p>
            </div>
            <div className={styles.card}>
              <h2>Расчётные периоды</h2>
              <p className={styles.stat}>{overview.periods ?? 0}</p>
            </div>
          </div>
        ) : (
          <p className={styles.muted}>Загрузка…</p>
        )}
      </section>

      <section className={hub.group} aria-labelledby="qr-reports" data-no-print>
        <h2 id="qr-reports" className={hub.groupTitle}>
          <i className="fas fa-file-alt" aria-hidden /> Отчёты
          <span className={hub.groupCount}>{REPORT_CARDS.length}</span>
        </h2>
        <ul className={hub.grid}>
          {REPORT_CARDS.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className={`${hub.card} ${qr.cardButton} ${tab === r.id ? qr.cardActive : ''}`}
                aria-pressed={tab === r.id}
                onClick={() => openReport(r.id)}
              >
                <span className={hub.cardIcon} aria-hidden>
                  <i className={`fas ${r.faIcon}`} />
                </span>
                <span className={hub.cardText}>
                  <span className={hub.cardTitle}>{r.title}</span>
                  <span className={hub.cardDesc}>{r.description}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {activeReport ? (
        <section ref={reportRef} className={qr.report} aria-labelledby="qr-active">
          <div className={qr.reportHead} data-no-print>
            <h2 id="qr-active" className={hub.groupTitle}>
              <i className={`fas ${activeReport.faIcon}`} aria-hidden /> {activeReport.title}
            </h2>
            <div className={qr.actions}>
              {tab === 't13' ? (
                <button type="button" className={styles.btnSecondary} onClick={printReport}>
                  PDF / Печать
                </button>
              ) : null}
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={exportXlsx}
                disabled={!data}
              >
                Экспорт Excel
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={exportReport}
                disabled={!data}
              >
                Экспорт CSV
              </button>
              <button
                type="button"
                className={qr.closeBtn}
                onClick={() => setTab('overview')}
                aria-label="Закрыть отчёт"
                title="Закрыть отчёт"
              >
                <i className="fas fa-times" aria-hidden />
              </button>
            </div>
          </div>

          <div className={qr.bar} data-no-print>
            {tab === 'lateness' || tab === 'marks' ? (
              <>
                <label className={qr.field}>
                  <span>С</span>
                  <input
                    type="date"
                    value={from}
                    max={to}
                    onChange={(e) => setDateFrom(e.target.value)}
                  />
                </label>
                <label className={qr.field}>
                  <span>По</span>
                  <input
                    type="date"
                    value={to}
                    min={from}
                    onChange={(e) => setDateTo(e.target.value)}
                  />
                </label>
                <div className={qr.presets}>
                  <button
                    type="button"
                    className={from === today && to === today ? qr.presetActive : qr.preset}
                    onClick={() => setRange(today, today)}
                  >
                    Сегодня
                  </button>
                  <button
                    type="button"
                    className={
                      from === addDaysYmd(today, -6) && to === today ? qr.presetActive : qr.preset
                    }
                    onClick={() => setRange(addDaysYmd(today, -6), today)}
                  >
                    7 дней
                  </button>
                  <button
                    type="button"
                    className={from === monthStart && to === today ? qr.presetActive : qr.preset}
                    onClick={() => setRange('', '')}
                  >
                    Этот месяц
                  </button>
                </div>
              </>
            ) : null}
            {tab === 't13' ? (
              <label className={qr.field}>
                <span>Месяц</span>
                <input
                  type="month"
                  value={`${yearNum}-${String(monthNum).padStart(2, '0')}`}
                  onChange={(e) => {
                    const [y, m] = e.target.value.split('-');
                    if (!y || !m) return;
                    setUrlParams({ year: y, month: String(Number(m)) });
                  }}
                />
              </label>
            ) : null}
            {tab === 'hr' ? (
              <label className={qr.field}>
                <span>Год</span>
                <select value={String(yearNum)} onChange={(e) => setYear(e.target.value)}>
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {tab === 'fot' ? (
              <label className={qr.field}>
                <span>Период</span>
                <select value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
                  {periods.length === 0 ? <option value="">Нет периодов</option> : null}
                  {periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {`${p.year}-${String(p.month).padStart(2, '0')} (${p.status})`}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          {error ? <p className={styles.error}>{error}</p> : null}
          {!error && !data ? <p className={styles.muted}>Загрузка…</p> : null}

          {tab === 't13' && t13 ? (
            <div className={styles.panel} data-print="report">
              <div style={{ padding: '0.85rem 1rem' }} className={styles.muted}>
                {t13.title} —{' '}
                {t13.legend
                  ? Object.entries(t13.legend)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(' · ')
                  : null}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Tab№</th>
                    <th>F.I.O.</th>
                    {Array.from({ length: t13.daysInMonth ?? 0 }, (_, i) => (
                      <th key={i}>{i + 1}</th>
                    ))}
                    <th>Я</th>
                    <th>О</th>
                    <th>Н</th>
                  </tr>
                </thead>
                <tbody>
                  {(t13.rows ?? []).map((r) => (
                    <tr key={r.employee.tabNumber}>
                      <td>{r.employee.tabNumber}</td>
                      <td>
                        {r.employee.lastName} {r.employee.firstName}
                      </td>
                      {Array.from({ length: t13.daysInMonth ?? 0 }, (_, i) => {
                        const key = String(i + 1).padStart(2, '0');
                        return <td key={key}>{r.cells[key]}</td>;
                      })}
                      <td>{r.worked}</td>
                      <td>{r.late}</td>
                      <td>{r.absent}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {tab === 'lateness' && lateness ? (
            <div className={styles.panel}>
              <table>
                <thead>
                  <tr>
                    <th>Сотрудник</th>
                    <th>Дни</th>
                    <th>Всего мин</th>
                  </tr>
                </thead>
                <tbody>
                  {(lateness.summary ?? []).map((r, i) => (
                    <tr key={i}>
                      <td>
                        {r.employee.lastName} {r.employee.firstName}
                      </td>
                      <td>{r.count}</td>
                      <td>{r.totalMinutes}</td>
                    </tr>
                  ))}
                  {(lateness.summary ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={3} className={styles.muted}>
                        Опозданий нет
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {tab === 'marks' && marks ? (
            <>
              <div className={styles.grid} style={{ marginBottom: '1rem' }}>
                <div className={styles.card}>
                  <h2>Итого</h2>
                  <p className={styles.stat}>{marks.total ?? 0}</p>
                </div>
                {Object.entries(marks.bySource ?? {}).map(([src, n]) => (
                  <div className={styles.card} key={src}>
                    <h2>{SOURCE_LABELS[src] ?? src}</h2>
                    <p className={styles.stat}>{n}</p>
                  </div>
                ))}
              </div>
              {(marks.marks ?? []).length < (marks.total ?? 0) ? (
                <p className={styles.muted}>
                  Показаны последние {(marks.marks ?? []).length} из {marks.total}. Полный список —
                  в «Экспорт Excel».
                </p>
              ) : null}
              <div className={styles.panel}>
                <table>
                  <thead>
                    <tr>
                      <th>Время</th>
                      <th>Сотрудник</th>
                      <th>Направление</th>
                      <th>Источник</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(marks.marks ?? []).map((m) => (
                      <tr key={m.id}>
                        <td>{fmtDateTimeTz(m.occurredAt)}</td>
                        <td>
                          {m.employee ? `${m.employee.lastName} ${m.employee.firstName}` : '—'}
                        </td>
                        <td>{DIRECTION_LABELS[m.direction] ?? m.direction}</td>
                        <td>
                          <span className={styles.badge}>
                            {SOURCE_LABELS[m.source] ?? m.source}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {(marks.marks ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={4} className={styles.muted}>
                          За выбранный период отметок нет
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {tab === 'hr' && hr ? (
            <>
              <div className={styles.rowActions} style={{ marginBottom: '0.75rem' }} data-no-print>
                <button
                  type="button"
                  className={groupBy !== 'staff' ? styles.tabActive : styles.tab}
                  onClick={() => setGroupBy('division')}
                >
                  По подразделениям
                </button>
                <button
                  type="button"
                  className={groupBy === 'staff' ? styles.tabActive : styles.tab}
                  onClick={() => setGroupBy('staff')}
                >
                  По должностям
                </button>
              </div>
              <div className={styles.grid} style={{ marginBottom: '1rem' }}>
                <div className={styles.card}>
                  <h2>Приёмы</h2>
                  <p className={styles.stat}>{hr.hired ?? 0}</p>
                </div>
                <div className={styles.card}>
                  <h2>Увольнения</h2>
                  <p className={styles.stat}>{hr.dismissed ?? 0}</p>
                </div>
                {(
                  (groupBy === 'staff' ? hr.byStaff : hr.byDivision) ??
                  hr.rows ??
                  hr.byDivision ??
                  []
                ).map((d) => (
                  <div className={styles.card} key={d.name}>
                    <h2>{d.name}</h2>
                    <p className={styles.stat}>{d.count}</p>
                  </div>
                ))}
              </div>
              <div className={styles.panel}>
                <table>
                  <thead>
                    <tr>
                      <th>Документ</th>
                      <th>Тип</th>
                      <th>Сотрудник</th>
                      <th>Дата</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(hr.documents ?? []).map((d) => (
                      <tr key={d.id}>
                        <td>{d.title}</td>
                        <td>{d.type}</td>
                        <td>
                          {d.employee ? `${d.employee.lastName} ${d.employee.firstName}` : '—'}
                        </td>
                        <td>{String(d.documentDate).slice(0, 10)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {tab === 'fot' && fot ? (
            fot.empty ? (
              <p className={styles.muted}>{fot.message}</p>
            ) : (
              <>
                <div className={styles.grid} style={{ marginBottom: '1rem' }}>
                  <div className={styles.card}>
                    <h2>{fot.title}</h2>
                    <p className={styles.stat}>{(fot.total ?? 0).toLocaleString('ru-RU')}</p>
                  </div>
                  <div className={styles.card}>
                    <h2>Штрафы</h2>
                    <p className={styles.stat}>{(fot.penalties ?? 0).toLocaleString('ru-RU')}</p>
                  </div>
                  {Object.entries(fot.byType ?? {}).map(([t, n]) => (
                    <div className={styles.card} key={t}>
                      <h2>{t}</h2>
                      <p className={styles.stat}>{Number(n).toLocaleString('ru-RU')}</p>
                    </div>
                  ))}
                </div>
                <div className={styles.panel}>
                  <table>
                    <thead>
                      <tr>
                        <th>Подразделение</th>
                        <th>Сумма</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(fot.byDivision ?? []).map((d) => (
                        <tr key={d.name}>
                          <td>{d.name}</td>
                          <td>{Number(d.amount ?? 0).toLocaleString('ru-RU')}</td>
                        </tr>
                      ))}
                      {(fot.byDivision ?? []).length === 0 ? (
                        <tr>
                          <td colSpan={2} className={styles.muted}>
                            За выбранный период начислений нет
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </>
            )
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
