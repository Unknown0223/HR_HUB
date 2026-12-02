'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateTenure, canOperateTenureBitrix } from '@/lib/role-access';
import {
  BAND_COLORS,
  REC_STATUS_COLORS,
  REC_STATUS_LABELS,
  STAGE_COLORS,
  fmtDate,
  fmtMoney,
  type StageKey,
  type TenureOverview,
  type TenureRow,
} from '@/lib/tenure';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import { downloadStyledXlsx } from '@/lib/xlsx-download';
import shared from '../../page-shared.module.css';
import rs from '../catalog/recruitment.module.css';
import { DecisionDialog, type DecisionMode, type DecisionTarget } from './DecisionDialog';
import { RecommendationsTab } from './RecommendationsTab';
import { SettingsTab } from './SettingsTab';
import { TenureDrawer } from './TenureDrawer';
import ts from './tenure.module.css';

type Opt = { id: string; name: string; isActive?: boolean };

const SORTS: { id: string; label: string; cmp: (a: TenureRow, b: TenureRow) => number }[] = [
  { id: 'long', label: 'Сначала с большим стажем', cmp: (a, b) => b.totalDays - a.totalDays },
  { id: 'short', label: 'Сначала новички', cmp: (a, b) => a.totalDays - b.totalDays },
  {
    id: 'next',
    label: 'Ближайший новый этап',
    cmp: (a, b) => (a.next?.daysLeft ?? Number.MAX_SAFE_INTEGER) - (b.next?.daysLeft ?? Number.MAX_SAFE_INTEGER),
  },
  { id: 'name', label: 'По ФИО', cmp: (a, b) => a.name.localeCompare(b.name, 'ru') },
  { id: 'score', label: 'По оценке', cmp: (a, b) => (b.raise?.score ?? -1) - (a.raise?.score ?? -1) },
];

function daysWord(n: number) {
  const a = n % 100;
  const b = n % 10;
  if (a > 10 && a < 20) return 'дней';
  if (b === 1) return 'день';
  if (b >= 2 && b <= 4) return 'дня';
  return 'дней';
}

function RaiseCell({ r }: { r: TenureRow }) {
  if (r.recommendation) {
    return (
      <>
        <span className={ts.up}>+{r.recommendation.percent}%</span>
        <span className={ts.sub}>
          <span className={ts.pill} style={{ ['--pill-color' as string]: REC_STATUS_COLORS[r.recommendation.status] }}>
            {REC_STATUS_LABELS[r.recommendation.status]}
          </span>
        </span>
      </>
    );
  }
  if (!r.raise) return <span className={rs.muted}>—</span>;
  if (r.raise.eligible) {
    return (
      <>
        <span className={ts.up}>+{r.raise.percent}%</span>
        {r.raise.recommendedSalary ? <span className={ts.sub}>{fmtMoney(r.raise.recommendedSalary)}</span> : null}
      </>
    );
  }
  return (
    <span className={ts.sub} title={r.raise.reasonLabel ?? ''} style={{ whiteSpace: 'normal', minWidth: 120 }}>
      {r.raise.nextReviewAt ? `с ${fmtDate(r.raise.nextReviewAt)}` : r.raise.reasonLabel}
    </span>
  );
}

function EmployeesTab({
  reloadKey,
  openId,
  onOpen,
  onLoaded,
}: {
  reloadKey: number;
  openId: string;
  onOpen: (id: string) => void;
  onLoaded: (o: TenureOverview) => void;
}) {
  const [stage] = useUrlParam('stage', '');
  const [division] = useUrlParam('division', '');
  const [position] = useUrlParam('position', '');
  const [dismissed] = useUrlParam('dismissed', '');
  const [sort] = useUrlParam('sort', 'long');
  const setParams = useSetUrlParams();
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [data, setData] = useState<TenureOverview | null>(null);
  const [divisions, setDivisions] = useState<Opt[]>([]);
  const [positions, setPositions] = useState<Opt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  useEffect(() => {
    Promise.all([
      apiFetch<Opt[]>('/api/organization/divisions').catch(() => []),
      apiFetch<Opt[]>('/api/organization/positions').catch(() => []),
    ]).then(([d, p]) => {
      const byName = (a: Opt, b: Opt) => a.name.localeCompare(b.name, 'ru');
      setDivisions(d.filter((x) => x.isActive !== false).sort(byName));
      setPositions(p.filter((x) => x.isActive !== false).sort(byName));
    });
  }, []);

  useEffect(() => {
    const qs = new URLSearchParams();
    if (dismissed) qs.set('dismissed', '1');
    if (division) qs.set('divisionId', division);
    if (position) qs.set('positionId', position);
    if (debouncedQ) qs.set('q', debouncedQ);
    setLoading(true);
    apiFetch<TenureOverview>(`/api/tenure?${qs.toString()}`)
      .then((r) => {
        setData(r);
        onLoaded(r);
        setError('');
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка загрузки'))
      .finally(() => setLoading(false));
  }, [dismissed, division, position, debouncedQ, reloadKey, onLoaded]);

  const rows = useMemo(() => {
    if (!data) return [];
    const cmp = (SORTS.find((s) => s.id === sort) ?? SORTS[0]).cmp;
    return data.rows.filter((r) => !stage || r.stage === stage).sort(cmp);
  }, [data, stage, sort]);

  const filtersOn = Boolean(stage || division || position || q);
  const stageInfo = data?.stages.find((s) => s.key === stage);

  const exportXlsx = () => {
    if (!data) return;
    const title = dismissed ? 'Выслуга лет (уволенные)' : 'Выслуга лет';
    void downloadStyledXlsx({
      filename: `vysluga-let-${data.asOf}.xlsx`,
      sheetName: 'Выслуга лет',
      title,
      subtitle: `На ${fmtDate(data.asOf)}${stageInfo ? ` · ${stageInfo.label} — ${stageInfo.title}` : ''}`,
      columns: [
        '№',
        'Сотрудник',
        'Таб. №',
        'Подразделение',
        'Должность',
        'Дата приёма',
        ...(dismissed ? ['Дата увольнения'] : []),
        'Стаж',
        'Дней',
        'Этап',
        ...(dismissed ? [] : ['Следующий этап', 'Дата']),
        'Оклад',
        'Последнее повышение',
        'Задач Bitrix24',
        'В срок',
        'Просрочено',
        'Оценка',
        'Рекомендация, %',
        'Рекомендуемый оклад',
      ],
      rows: rows.map((r, i) => {
        const st = data.stages.find((s) => s.key === r.stage);
        const pct = r.recommendation?.percent ?? (r.raise?.eligible ? r.raise.percent : null);
        const sum = r.recommendation?.recommendedSalary ?? (r.raise?.eligible ? r.raise.recommendedSalary : null);
        return [
          i + 1,
          r.name,
          r.tabNumber,
          r.division ?? '',
          r.position ?? '',
          fmtDate(r.hiredAt),
          ...(dismissed ? [fmtDate(r.dismissedAt)] : []),
          r.durationLabel,
          r.totalDays,
          st ? `${st.label} — ${st.title}` : r.stage,
          ...(dismissed ? [] : [r.next?.title ?? '', r.next ? fmtDate(r.next.date) : '']),
          r.baseSalary ?? '',
          fmtDate(r.lastRaiseAt) === '—' ? '' : fmtDate(r.lastRaiseAt),
          r.bitrix?.total ?? '',
          r.bitrix?.doneOnTime ?? '',
          r.bitrix?.overdue ?? '',
          r.raise?.score ?? '',
          pct ?? '',
          sum ?? '',
        ];
      }),
      colWidths: [5, 32, 10, 24, 24, 12, ...(dismissed ? [12] : []), 20, 8, 30, ...(dismissed ? [] : [22, 12]), 13, 13, 10, 8, 10, 8, 12, 15],
    });
  };

  return (
    <>
      <section className={rs.panel}>
        <div className={ts.lifeHead}>
          <h2 className={ts.lifeTitle}>Жизнь сотрудника внутри компании</h2>
          <span className={rs.muted}>Кликните на этап — список ниже отфильтруется</span>
          <span className={rs.spacer} />
          {data ? <span className={rs.muted}>{`По состоянию на ${fmtDate(data.asOf)}`}</span> : null}
        </div>
        <div className={ts.stageGrid}>
          <button
            type="button"
            className={`${ts.stageCard} ${!stage ? ts.stageCardActive : ''}`}
            style={{ ['--stage-color' as string]: '#1768f5' }}
            onClick={() => setParams({ stage: '' })}
          >
            <span className={ts.stageLabel}>Все</span>
            <span className={ts.stageCount}>
              {data?.total ?? '—'}
              <small>100%</small>
            </span>
            <span className={ts.stageTitle}>Всего сотрудников</span>
            <span className={ts.track}>
              <span className={ts.trackFill} style={{ display: 'block', width: '100%' }} />
            </span>
          </button>
          {(data?.stages ?? []).map((s) => (
            <button
              key={s.key}
              type="button"
              className={`${ts.stageCard} ${stage === s.key ? ts.stageCardActive : ''} ${s.count ? '' : ts.stageCardEmpty}`}
              style={{ ['--stage-color' as string]: s.color }}
              onClick={() => setParams({ stage: stage === s.key ? '' : s.key })}
              aria-pressed={stage === s.key}
            >
              <span className={ts.stageLabel}>{s.label}</span>
              <span className={ts.stageCount}>
                {s.count}
                <small>{s.percent}%</small>
              </span>
              <span className={ts.stageTitle}>{s.title}</span>
              <span className={ts.track}>
                <span className={ts.trackFill} style={{ display: 'block', width: `${s.percent}%` }} />
              </span>
            </button>
          ))}
        </div>
      </section>

      {data?.noHireDate ? (
        <div className={ts.warn}>
          <i className="fas fa-exclamation-triangle" aria-hidden />
          <span>
            {`У ${data.noHireDate} сотрудник(ов) не указана дата приёма — они не попали в расчёт. Заполните её в`}{' '}
            <Link href="/employees">карточке сотрудника</Link>.
          </span>
        </div>
      ) : null}

      <div className={rs.toolbar}>
        <div className={rs.tabs} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={!dismissed}
            className={!dismissed ? rs.tabActive : rs.tab}
            onClick={() => setParams({ dismissed: '', stage: '' })}
          >
            Работающие
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={Boolean(dismissed)}
            className={dismissed ? rs.tabActive : rs.tab}
            onClick={() => setParams({ dismissed: '1', stage: '' })}
          >
            Уволенные
          </button>
        </div>
        <input type="search" placeholder="ФИО или таб. номер…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={division} onChange={(e) => setParams({ division: e.target.value })} aria-label="Подразделение">
          <option value="">Все подразделения</option>
          {divisions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select value={position} onChange={(e) => setParams({ position: e.target.value })} aria-label="Должность">
          <option value="">Все должности</option>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select value={sort} onChange={(e) => setParams({ sort: e.target.value === 'long' ? '' : e.target.value })} aria-label="Сортировка">
          {SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        {filtersOn ? (
          <button
            type="button"
            className={`${rs.btn} ${rs.btnSm}`}
            onClick={() => {
              setQ('');
              setParams({ stage: '', division: '', position: '' });
            }}
          >
            <i className="fas fa-times" aria-hidden /> Сбросить
          </button>
        ) : null}
        <span className={rs.spacer} />
        <span className={rs.muted}>Показано: {rows.length}</span>
        <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={exportXlsx} disabled={!rows.length}>
          <i className="fas fa-file-excel" aria-hidden style={{ color: '#1d6f42' }} /> Excel
        </button>
      </div>

      {error ? <p className={rs.error}>{error}</p> : null}
      {loading && !data ? <p className={rs.muted}>Загрузка…</p> : null}

      {data && !rows.length ? (
        <div className={`${rs.panel} ${rs.empty}`}>
          <i className="fas fa-hourglass-half" aria-hidden />
          {filtersOn ? 'Никого не найдено' : 'Нет сотрудников с датой приёма'}
        </div>
      ) : null}

      {rows.length ? (
        <div className={`${rs.panel} ${ts.tableWrap}`} style={{ opacity: loading ? 0.6 : 1 }}>
          <table className={rs.table}>
            <thead>
              <tr>
                <th>Сотрудник</th>
                <th>Дата приёма</th>
                {dismissed ? <th>Увольнение</th> : null}
                <th>Стаж</th>
                <th>Этап</th>
                {dismissed ? null : <th>Следующий этап</th>}
                <th className={rs.num}>Оклад</th>
                {dismissed ? null : (
                  <>
                    <th className={rs.num} title={`Задачи Bitrix24 за ${data?.lookbackMonths ?? 6} мес.`}>
                      Bitrix24
                    </th>
                    <th className={rs.num}>Оценка</th>
                    <th>Повышение</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const color = STAGE_COLORS[r.stage as StageKey];
                const st = data?.stages.find((s) => s.key === r.stage);
                return (
                  <tr key={r.id} className={r.id === openId ? ts.rowActive : undefined} onClick={() => onOpen(r.id)}>
                    <td>
                      <span className={ts.who}>
                        <b>{r.name}</b>
                        <span className={ts.sub}>
                          {r.tabNumber}
                          {r.position ? ` · ${r.position}` : ''}
                          {r.division ? ` · ${r.division}` : ''}
                        </span>
                      </span>
                    </td>
                    <td className={ts.nowrap}>{fmtDate(r.hiredAt)}</td>
                    {dismissed ? <td className={ts.nowrap}>{fmtDate(r.dismissedAt)}</td> : null}
                    <td className={ts.nowrap}>
                      <b>{r.durationLabel}</b>
                      <span className={ts.sub}>
                        {r.totalDays.toLocaleString('ru-RU')} {daysWord(r.totalDays)}
                      </span>
                    </td>
                    <td>
                      <span className={ts.pill} style={{ ['--pill-color' as string]: color }}>
                        {st?.title ?? r.stage}
                      </span>
                      {r.stage !== 'y3plus' ? (
                        <div className={ts.miniTrack} style={{ ['--pill-color' as string]: color }}>
                          <span style={{ width: `${Math.round(r.stageProgress * 100)}%` }} />
                        </div>
                      ) : null}
                    </td>
                    {dismissed ? null : (
                      <td className={ts.nowrap}>
                        {r.next ? (
                          <>
                            {r.next.title}
                            <span className={ts.sub}>
                              {fmtDate(r.next.date)} · через {r.next.daysLeft} {daysWord(r.next.daysLeft)}
                            </span>
                          </>
                        ) : (
                          <span className={rs.muted}>—</span>
                        )}
                      </td>
                    )}
                    <td className={rs.num}>
                      {fmtMoney(r.baseSalary)}
                      {r.lastRaiseAt ? <span className={ts.sub}>↑ {fmtDate(r.lastRaiseAt)}</span> : null}
                    </td>
                    {dismissed ? null : (
                      <>
                        <td className={rs.num}>
                          {r.bitrix ? (
                            <>
                              {r.bitrix.doneOnTime}/{r.bitrix.total}
                              {r.bitrix.overdue ? (
                                <span className={ts.sub} style={{ color: '#e5484d' }}>
                                  просрочено {r.bitrix.overdue}
                                </span>
                              ) : null}
                            </>
                          ) : (
                            <span className={rs.muted}>—</span>
                          )}
                        </td>
                        <td className={rs.num}>
                          {r.raise?.score != null ? (
                            r.raise.lowData ? (
                              <span className={rs.muted} title="Мало данных: нет задач Bitrix24 и отметок посещаемости">
                                {r.raise.score}*
                              </span>
                            ) : (
                              <b style={{ color: r.raise.band ? BAND_COLORS[r.raise.band] : undefined }} title={r.raise.bandLabel ?? ''}>
                                {r.raise.score}
                              </b>
                            )
                          ) : (
                            <span className={rs.muted}>—</span>
                          )}
                        </td>
                        <td>
                          <RaiseCell r={r} />
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

function TenureInner() {
  const [tab] = useUrlParam('tab', 'employees');
  const [openId] = useUrlParam('id', '');
  const setParams = useSetUrlParams();
  const [role, setRole] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [pending, setPending] = useState<number | null>(null);
  const [decision, setDecision] = useState<{ mode: DecisionMode; target: DecisionTarget } | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => setRole(getSession()?.user.role ?? ''), []);

  useEffect(() => {
    apiFetch<{ counts: Record<string, number> }>('/api/tenure/recommendations?status=pending')
      .then((r) => setPending(r.counts.pending ?? 0))
      .catch(() => setPending(null));
  }, [reloadKey]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(''), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const onLoaded = useCallback((o: TenureOverview) => setPending(o.pendingRecommendations), []);
  const closeDrawer = useCallback(() => setParams({ id: '' }), [setParams]);
  const openEmployee = useCallback((id: string) => setParams({ id }), [setParams]);
  const onDecide = useCallback((mode: DecisionMode, target: DecisionTarget) => setDecision({ mode, target }), []);
  const closeDecision = useCallback(() => setDecision(null), []);
  const changed = useCallback((message: string) => {
    setNotice(message);
    setReloadKey((k) => k + 1);
  }, []);

  const tabs = [
    { id: 'employees', label: 'Сотрудники', icon: 'fa-users' },
    { id: 'raises', label: 'Повышение оклада', icon: 'fa-hand-holding-usd', count: pending },
    { id: 'settings', label: 'Настройки', icon: 'fa-sliders-h' },
  ];

  return (
    <div className={rs.wrap}>
      <PageSubnav groupKey="tenure" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-hourglass-half" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Выслуга лет</h1>
          <p className={shared.pageSubtitle}>Стаж сотрудников: даты найма, увольнения и точная длительность</p>
        </div>
        <div className={shared.pageHeaderActions}>
          <div className={rs.tabs} role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? rs.tabActive : rs.tab}
                onClick={() => setParams({ tab: t.id === 'employees' ? '' : t.id, rs: '' })}
              >
                <i className={`fas ${t.icon}`} aria-hidden /> {t.label}
                {t.count ? <span className={rs.tabCount}>{t.count}</span> : null}
              </button>
            ))}
          </div>
        </div>
      </div>

      {notice ? (
        <div className={ts.warn} style={{ background: '#ecfdf5', borderColor: '#a7f3d0', color: '#047857' }} role="status">
          <i className="fas fa-check-circle" aria-hidden /> {notice}
        </div>
      ) : null}

      {tab === 'raises' ? (
        <RecommendationsTab
          reloadKey={reloadKey}
          canWrite={canMutateTenure(role)}
          onDecide={onDecide}
          onOpenEmployee={openEmployee}
          onChanged={changed}
        />
      ) : tab === 'settings' ? (
        <SettingsTab
          isAdmin={canOperateTenureBitrix(role)}
          canWrite={canMutateTenure(role)}
          onChanged={changed}
        />
      ) : (
        <EmployeesTab reloadKey={reloadKey} openId={openId} onOpen={openEmployee} onLoaded={onLoaded} />
      )}

      <TenureDrawer
        employeeId={openId || null}
        reloadKey={reloadKey}
        canWrite={canMutateTenure(role)}
        onClose={closeDrawer}
        onDecide={onDecide}
      />
      <DecisionDialog
        mode={decision?.mode ?? null}
        target={decision?.target ?? null}
        onClose={closeDecision}
        onDone={(m) => {
          setDecision(null);
          changed(m);
        }}
      />
    </div>
  );
}

export default function TenurePage() {
  return (
    <Suspense fallback={null}>
      <TenureInner />
    </Suspense>
  );
}
