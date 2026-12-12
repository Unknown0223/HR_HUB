'use client';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import {
  STAGE_COLORS,
  VACANCY_STATUS_LABELS,
  type CandidateStage,
  type RecruitMeta,
  type Vacancy,
  type VacancyStatus,
} from '@/lib/recruitment';
import { dayEndIso, dayStartIso, ymdToday } from '@/lib/tz';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import shared from '../../../page-shared.module.css';
import styles from '../recruitment.module.css';

type Summary = {
  total: number;
  interviews: number;
  internships: number;
  hired: number;
  rejected: number;
  conversion: number;
  avgDaysToHire: number | null;
};

type Analytics = {
  totals: {
    applications: number;
    inProgress: number;
    hired: number;
    rejected: number;
    reserve: number;
    conversion: number;
    avgDaysToHire: number | null;
    openVacancies: number;
  };
  funnel: { stage: CandidateStage; label: string; count: number; fromPrev: number; fromTotal: number }[];
  bySource: (Summary & { channel: string; label: string })[];
  byRecruiter: (Summary & { recruiterId: string | null; name: string })[];
  byVacancy: (Summary & { vacancyId: string | null; title: string; headcount: number | null; status: VacancyStatus | null })[];
  rejectReasons: { reason: string; count: number }[];
  timeline: { week: string; applications: number; hired: number }[];
  daily?: { day: string; applications: number; hired: number }[];
  heatmap?: { cells: number[][]; max: number };
  avgDaysOnStage?: { stage: CandidateStage; label: string; avgDays: number | null }[];
};

function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const PRESETS = [
  { id: '30', label: '30 дней', days: 30 },
  { id: '90', label: '90 дней', days: 90 },
  { id: '365', label: 'Год', days: 365 },
];

function SummaryTable<T extends Summary>({ rows, name, link }: { rows: T[]; name: (r: T) => string; link?: (r: T) => string | null }) {
  if (!rows.length) return <p className={styles.muted}>Нет данных</p>;
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th />
          <th className={styles.num}>Отклики</th>
          <th className={styles.num}>Собес.</th>
          <th className={styles.num}>Стаж.</th>
          <th className={styles.num}>Принято</th>
          <th className={styles.num}>Конв.</th>
          <th className={styles.num}>Дней до найма</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const href = link?.(r);
          return (
            <tr key={i}>
              <td>{href ? <Link href={href}>{name(r)}</Link> : name(r)}</td>
              <td className={styles.num}>{r.total}</td>
              <td className={styles.num}>{r.interviews}</td>
              <td className={styles.num}>{r.internships}</td>
              <td className={styles.num}>
                <b>{r.hired}</b>
              </td>
              <td className={styles.num}>{r.conversion}%</td>
              <td className={styles.num}>{r.avgDaysToHire ?? '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function AnalyticsInner() {
  const today = ymdToday();
  const [from] = useUrlParam('from', addDays(today, -29));
  const [to] = useUrlParam('to', today);
  const [vacancyId] = useUrlParam('vacancy', '');
  const [recruiterId] = useUrlParam('recruiter', '');
  const setParams = useSetUrlParams();
  const [meta, setMeta] = useState<RecruitMeta | null>(null);
  const [vacancies, setVacancies] = useState<Vacancy[]>([]);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([apiFetch<RecruitMeta>('/api/recruitment/meta'), apiFetch<Vacancy[]>('/api/recruitment/vacancies')])
      .then(([m, v]) => {
        setMeta(m);
        setVacancies(v);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const qs = new URLSearchParams({ from: dayStartIso(from), to: dayEndIso(to) });
    if (vacancyId) qs.set('vacancyId', vacancyId);
    if (recruiterId) qs.set('recruiterId', recruiterId);
    setLoading(true);
    apiFetch<Analytics>(`/api/recruitment/analytics?${qs.toString()}`)
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка загрузки'))
      .finally(() => setLoading(false));
  }, [from, to, vacancyId, recruiterId]);

  const activePreset = PRESETS.find((p) => to === today && from === addDays(today, -(p.days - 1)))?.id;
  const t = data?.totals;
  const funnelMax = Math.max(1, ...(data?.funnel.map((f) => f.count) ?? [1]));
  const weekMax = Math.max(1, ...(data?.timeline.flatMap((w) => [w.applications, w.hired]) ?? [1]));
  const dayMax = Math.max(1, ...(data?.daily?.flatMap((d) => [d.applications, d.hired]) ?? [1]));
  const heatMax = Math.max(1, data?.heatmap?.max ?? 1);
  const HEAT_DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const sourceMax = Math.max(1, ...(data?.bySource.map((s) => s.total) ?? [1]));
  const reasonMax = Math.max(1, ...(data?.rejectReasons.map((r) => r.count) ?? [1]));

  const kpis = useMemo(
    () =>
      t
        ? [
            { label: 'Откликов за период', value: t.applications, color: '#1768f5' },
            { label: 'В работе', value: t.inProgress, color: '#7c3aed' },
            { label: 'Принято', value: t.hired, color: '#0ca678' },
            { label: 'Конверсия в найм', value: `${t.conversion}%`, color: '#0ea5e9' },
            { label: 'Дней до найма (сред.)', value: t.avgDaysToHire ?? '—', color: '#e39b0b' },
            { label: 'Отказов', value: t.rejected, color: '#e5484d' },
            { label: 'В резерве', value: t.reserve, color: '#64748b' },
            { label: 'Открытых вакансий', value: t.openVacancies, color: '#14b8a6' },
          ]
        : [],
    [t],
  );

  return (
    <div className={styles.wrap}>
      <PageSubnav groupKey="recruitment-analytics" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-chart-bar" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Аналитика подбора</h1>
          <p className={shared.pageSubtitle}>Воронка, источники откликов, эффективность рекрутеров и вакансий</p>
        </div>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.tabs}>
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={activePreset === p.id ? styles.tabActive : styles.tab}
              onClick={() => setParams({ from: addDays(today, -(p.days - 1)), to: today })}
            >
              {p.label}
            </button>
          ))}
        </div>
        <input type="date" value={from} max={to} onChange={(e) => e.target.value && setParams({ from: e.target.value })} aria-label="С" />
        <input type="date" value={to} min={from} onChange={(e) => e.target.value && setParams({ to: e.target.value })} aria-label="По" />
        <select value={vacancyId} onChange={(e) => setParams({ vacancy: e.target.value })} aria-label="Вакансия">
          <option value="">Все вакансии</option>
          {vacancies.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title}
            </option>
          ))}
        </select>
        <select value={recruiterId} onChange={(e) => setParams({ recruiter: e.target.value })} aria-label="Рекрутер">
          <option value="">Все рекрутеры</option>
          {meta?.recruiters.map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName}
            </option>
          ))}
        </select>
        {loading ? <span className={styles.muted}>Обновление…</span> : null}
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      {data && t ? (
        <>
          <div className={styles.kpiRow}>
            {kpis.map((k) => (
              <div key={k.label} className={styles.kpi} style={{ ['--kpi-color' as string]: k.color }}>
                <div className={styles.kpiValue}>{k.value}</div>
                <div className={styles.kpiLabel}>{k.label}</div>
              </div>
            ))}
          </div>

          <div className={styles.chartGrid}>
            <section className={styles.chartCard}>
              <h2 className={styles.chartTitle}>Воронка подбора</h2>
              <div className={styles.funnel}>
                {data.funnel.map((f, i) => (
                  <div key={f.stage} className={styles.funnelRow}>
                    <span>{f.label}</span>
                    <div className={styles.funnelTrack}>
                      <div
                        className={styles.funnelFill}
                        style={{ width: `${Math.max(6, (f.count / funnelMax) * 100)}%`, background: STAGE_COLORS[f.stage] }}
                      >
                        {f.count}
                      </div>
                    </div>
                    <span className={styles.funnelRate}>
                      {i === 0 ? '100%' : `${f.fromPrev}% от пред. · ${f.fromTotal}%`}
                    </span>
                  </div>
                ))}
              </div>
              <p className={styles.muted} style={{ marginBottom: 0 }}>
                Кандидат учитывается на каждом этапе, до которого дошёл (даже если потом получил отказ).
              </p>
            </section>

            <section className={styles.chartCard}>
              <h2 className={styles.chartTitle}>Отклики и наймы по неделям</h2>
              {data.timeline.length ? (
                <>
                  <div className={styles.timelineChart}>
                    {data.timeline.map((w) => (
                      <div key={w.week} className={styles.weekCol} title={`Неделя с ${w.week}: ${w.applications} откл., ${w.hired} принято`}>
                        <div className={styles.weekBars}>
                          <div className={styles.weekBar} style={{ height: `${(w.applications / weekMax) * 100}%`, background: '#1768f5' }} />
                          <div className={styles.weekBar} style={{ height: `${(w.hired / weekMax) * 100}%`, background: '#0ca678' }} />
                        </div>
                        <span className={styles.weekLabel}>
                          {new Date(`${w.week}T00:00:00Z`).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className={styles.legend}>
                    <span>
                      <i style={{ background: '#1768f5' }} />
                      Отклики
                    </span>
                    <span>
                      <i style={{ background: '#0ca678' }} />
                      Принято
                    </span>
                  </div>
                </>
              ) : (
                <p className={styles.muted}>Нет данных</p>
              )}
            </section>

            <section className={styles.chartCard}>
              <h2 className={styles.chartTitle}>Динамика поступления заявок</h2>
              {data.daily?.length ? (
                <>
                  <div className={styles.timelineChart}>
                    {data.daily.map((d) => (
                      <div key={d.day} className={styles.weekCol} title={`${d.day}: ${d.applications} заявок, ${d.hired} принято`}>
                        <div className={styles.weekBars}>
                          <div className={styles.weekBar} style={{ height: `${(d.applications / dayMax) * 100}%`, background: '#1768f5' }} />
                          <div className={styles.weekBar} style={{ height: `${(d.hired / dayMax) * 100}%`, background: '#0ca678' }} />
                        </div>
                        <span className={styles.weekLabel}>
                          {new Date(`${d.day}T00:00:00Z`).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className={styles.legend}>
                    <span>
                      <i style={{ background: '#1768f5' }} />
                      Заявки
                    </span>
                    <span>
                      <i style={{ background: '#0ca678' }} />
                      Принято
                    </span>
                  </div>
                </>
              ) : (
                <p className={styles.muted}>Нет данных</p>
              )}
            </section>

            <section className={styles.chartCard}>
              <h2 className={styles.chartTitle}>Среднее время на этапе (дней)</h2>
              {data.avgDaysOnStage?.some((s) => s.avgDays != null) ? (
                <div className={styles.bars}>
                  {data.avgDaysOnStage
                    .filter((s) => s.avgDays != null)
                    .map((s) => (
                      <div key={s.stage} className={styles.barRow}>
                        <span>{s.label}</span>
                        <div className={styles.barTrack}>
                          <div
                            className={styles.barFill}
                            style={{
                              width: `${Math.min(100, ((s.avgDays ?? 0) / Math.max(1, ...data.avgDaysOnStage!.map((x) => x.avgDays ?? 0))) * 100)}%`,
                              background: STAGE_COLORS[s.stage],
                            }}
                          />
                        </div>
                        <span className={styles.barValue}>{s.avgDays}</span>
                      </div>
                    ))}
                </div>
              ) : (
                <p className={styles.muted}>Нет данных</p>
              )}
            </section>

            <section className={`${styles.chartCard} ${styles.chartWide}`}>
              <h2 className={styles.chartTitle}>Когда приходят заявки</h2>
              <p className={styles.muted}>Тепловая карта по дню недели и часу (Ташкент) — для планирования откликов.</p>
              {data.heatmap ? (
                <div className={styles.heatWrap}>
                  <div className={styles.heatHours}>
                    <span />
                    {Array.from({ length: 24 }, (_, h) => (
                      <span key={h}>{h}</span>
                    ))}
                  </div>
                  {data.heatmap.cells.map((row, day) => (
                    <div key={HEAT_DAYS[day]} className={styles.heatRow}>
                      <span>{HEAT_DAYS[day]}</span>
                      {row.map((n, hour) => (
                        <span
                          key={hour}
                          className={styles.heatCell}
                          title={`${HEAT_DAYS[day]} ${hour}:00 — ${n}`}
                          style={{ background: n ? `rgba(23, 104, 245, ${0.15 + (n / heatMax) * 0.85})` : 'var(--surface-muted)' }}
                        >
                          {n || ''}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.muted}>Нет данных</p>
              )}
            </section>

            <section className={styles.chartCard}>
              <h2 className={styles.chartTitle}>Источники откликов</h2>
              {data.bySource.length ? (
                <div className={styles.bars}>
                  {data.bySource.map((s) => (
                    <div key={s.channel} className={styles.barRow} title={`Принято: ${s.hired}, конверсия ${s.conversion}%`}>
                      <span>{s.label}</span>
                      <div className={styles.barTrack}>
                        <div className={styles.barFill} style={{ width: `${(s.total / sourceMax) * 100}%` }} />
                      </div>
                      <span className={styles.barValue}>{s.total}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.muted}>Нет данных</p>
              )}
            </section>

            <section className={styles.chartCard}>
              <h2 className={styles.chartTitle}>Причины отказов</h2>
              {data.rejectReasons.length ? (
                <div className={styles.bars}>
                  {data.rejectReasons.map((r) => (
                    <div key={r.reason} className={styles.barRow}>
                      <span title={r.reason}>{r.reason}</span>
                      <div className={styles.barTrack}>
                        <div className={styles.barFill} style={{ width: `${(r.count / reasonMax) * 100}%`, background: '#e5484d' }} />
                      </div>
                      <span className={styles.barValue}>{r.count}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.muted}>Отказов за период нет</p>
              )}
            </section>
          </div>

          <section className={styles.chartCard}>
            <h2 className={styles.chartTitle}>Эффективность источников</h2>
            <SummaryTable
              rows={data.bySource}
              name={(r) => r.label}
              link={(r) => `/catalog/candidates?channel=${r.channel}`}
            />
          </section>

          <section className={styles.chartCard}>
            <h2 className={styles.chartTitle}>Рекрутеры</h2>
            <SummaryTable
              rows={data.byRecruiter}
              name={(r) => r.name}
              link={(r) => (r.recruiterId ? `/catalog/candidates?recruiter=${r.recruiterId}` : null)}
            />
          </section>

          <section className={styles.chartCard}>
            <h2 className={styles.chartTitle}>Вакансии</h2>
            <SummaryTable
              rows={data.byVacancy}
              name={(r) =>
                `${r.title}${r.headcount ? ` (план ${r.headcount})` : ''}${r.status ? ` · ${VACANCY_STATUS_LABELS[r.status]}` : ''}`
              }
              link={(r) => (r.vacancyId ? `/catalog/candidates?vacancy=${r.vacancyId}` : null)}
            />
          </section>
        </>
      ) : null}
    </div>
  );
}

export default function RecruitmentAnalyticsPage() {
  return (
    <Suspense fallback={null}>
      <AnalyticsInner />
    </Suspense>
  );
}
