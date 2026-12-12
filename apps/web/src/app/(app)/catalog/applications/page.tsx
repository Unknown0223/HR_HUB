'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { SCORE_COLORS, scoreLabel, scoreTone } from '@/lib/candidate-score';
import { canMutateRecruitment } from '@/lib/role-access';
import {
  CHANNEL_LABELS,
  STAGES,
  STAGE_COLORS,
  STAGE_LABELS,
  type Candidate,
  type CandidateStage,
  type RecruitMeta,
  type Vacancy,
} from '@/lib/recruitment';
import { dayEndIso, dayStartIso, fmtDateTimeTz, ymdToday } from '@/lib/tz';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import shared from '../../../page-shared.module.css';
import styles from '../recruitment.module.css';
import { CandidateDrawer } from '../candidates/CandidateDrawer';
import { CandidateFormModal, HireModal, MoveStageModal } from '../candidates/StageModals';

function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function ApplicationsInner() {
  const today = ymdToday();
  const [from] = useUrlParam('from', addDays(today, -89));
  const [to] = useUrlParam('to', today);
  const [vacancyId] = useUrlParam('vacancy', '');
  const [stage] = useUrlParam('stage', '');
  const [channel] = useUrlParam('channel', '');
  const [openId] = useUrlParam('candidate', '');
  const setParams = useSetUrlParams();
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [meta, setMeta] = useState<RecruitMeta | null>(null);
  const [vacancies, setVacancies] = useState<Vacancy[]>([]);
  const [rows, setRows] = useState<Candidate[]>([]);
  const [stageCounts, setStageCounts] = useState<Record<CandidateStage, number> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [move, setMove] = useState<{ c: Candidate; stage: CandidateStage } | null>(null);
  const [hireFor, setHireFor] = useState<Candidate | null>(null);
  const [formFor, setFormFor] = useState<Candidate | null>(null);
  const [scoringId, setScoringId] = useState('');
  const [drawerKey, setDrawerKey] = useState(0);
  const canWrite = canMutateRecruitment(getSession()?.user?.role);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  useEffect(() => {
    Promise.all([
      apiFetch<RecruitMeta>('/api/recruitment/meta'),
      apiFetch<Vacancy[]>('/api/recruitment/vacancies'),
    ])
      .then(([m, v]) => {
        setMeta(m);
        setVacancies(v);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка загрузки'));
  }, []);

  const load = useCallback(async () => {
    const base = new URLSearchParams({ from: dayStartIso(from), to: dayEndIso(to) });
    if (vacancyId) base.set('vacancyId', vacancyId);
    if (channel) base.set('channel', channel);
    if (debouncedQ) base.set('q', debouncedQ);
    const qs = new URLSearchParams(base);
    if (stage) qs.set('stage', stage);
    try {
      const [list, countSource] = await Promise.all([
        apiFetch<Candidate[]>(`/api/recruitment/candidates?${qs.toString()}`),
        stage
          ? apiFetch<Candidate[]>(`/api/recruitment/candidates?${base.toString()}`)
          : Promise.resolve(null),
      ]);
      setRows([...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      const source = countSource ?? list;
      const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<CandidateStage, number>;
      for (const c of source) counts[c.stage] += 1;
      setStageCounts(counts);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, [from, to, vacancyId, stage, channel, debouncedQ]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    await load();
    setDrawerKey((k) => k + 1);
  }, [load]);

  const quickMove = async (c: Candidate, next: CandidateStage) => {
    setRows((list) => list.map((x) => (x.id === c.id ? { ...x, stage: next, stageChangedAt: new Date().toISOString() } : x)));
    try {
      await apiFetch(`/api/recruitment/candidates/${c.id}/stage`, {
        method: 'POST',
        body: JSON.stringify({ stage: next, notifyCandidate: false }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
    await refresh();
  };

  const requestMove = (c: Candidate, next: CandidateStage) => {
    if (!canWrite) return;
    if (c.stage === next) return;
    if (next === 'hired' && !c.employeeId) {
      setHireFor(c);
      return;
    }
    if (next === 'interview' || next === 'rejected' || c.telegramUserId) {
      setMove({ c, stage: next });
      return;
    }
    void quickMove(c, next);
  };

  const runScore = async (id: string) => {
    setScoringId(id);
    setError('');
    try {
      const row = await apiFetch<Candidate>(`/api/recruitment/candidates/${id}/evaluate`, { method: 'POST' });
      setRows((list) => list.map((c) => (c.id === id ? { ...c, ...row } : c)));
      setDrawerKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось получить AI-оценку');
    } finally {
      setScoringId('');
    }
  };

  const openCard = (id: string) => setParams({ candidate: id });
  const closeDrawer = useCallback(() => setParams({ candidate: '' }), [setParams]);

  const filtersOn = Boolean(vacancyId || stage || channel || q || from !== addDays(today, -89) || to !== today);
  const byStage = useMemo(() => {
    if (stageCounts) return stageCounts;
    const m = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<CandidateStage, number>;
    for (const c of rows) m[c.stage] += 1;
    return m;
  }, [rows, stageCounts]);

  return (
    <div className={styles.wrap}>
      <PageSubnav groupKey="applications" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-inbox" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Заявки кандидатов</h1>
          <p className={shared.pageSubtitle}>Таблица откликов: дата, вакансия, этап, источник и AI-оценка. Карточка открывается на этой странице.</p>
        </div>
        <div className={shared.pageHeaderActions}>
          <Link href="/catalog/candidates" className={styles.btn}>
            <i className="fas fa-columns" aria-hidden /> Воронка
          </Link>
          <Link href="/catalog/recruitment-analytics" className={styles.btn}>
            <i className="fas fa-chart-bar" aria-hidden /> Аналитика
          </Link>
        </div>
      </div>

      <div className={styles.toolbar}>
        <input type="search" placeholder="ФИО, телефон, e-mail…" value={q} onChange={(e) => setQ(e.target.value)} />
        <input type="date" value={from} max={to} onChange={(e) => e.target.value && setParams({ from: e.target.value })} aria-label="С" />
        <input type="date" value={to} min={from} onChange={(e) => e.target.value && setParams({ to: e.target.value })} aria-label="По" />
        <select value={vacancyId} onChange={(e) => setParams({ vacancy: e.target.value })} aria-label="Вакансия">
          <option value="">Все вакансии</option>
          <option value="none">Без вакансии</option>
          {vacancies.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title}
            </option>
          ))}
        </select>
        <select value={stage} onChange={(e) => setParams({ stage: e.target.value })} aria-label="Этап">
          <option value="">Все этапы</option>
          {STAGES.map((s) => (
            <option key={s} value={s}>
              {STAGE_LABELS[s]} ({byStage[s]})
            </option>
          ))}
        </select>
        <select value={channel} onChange={(e) => setParams({ channel: e.target.value })} aria-label="Источник">
          <option value="">Все источники</option>
          {Object.entries(CHANNEL_LABELS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        {filtersOn ? (
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSm}`}
            onClick={() => {
              setQ('');
              setParams({ from: addDays(today, -89), to: today, vacancy: '', stage: '', channel: '' });
            }}
          >
            <i className="fas fa-times" aria-hidden /> Сбросить
          </button>
        ) : null}
        <span className={styles.spacer} />
        <span className={styles.muted}>
          {rows.length} заявок
        </span>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}
      {loading ? <p className={styles.muted}>Загрузка…</p> : null}

      {!loading && rows.length === 0 ? (
        <div className={`${styles.panel} ${styles.empty}`}>
          <i className="fas fa-inbox" aria-hidden />
          Заявок за выбранный период нет
        </div>
      ) : null}

      {rows.length ? (
        <div className={styles.panel} style={{ overflowX: 'auto' }}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Кандидат</th>
                <th>Вакансия</th>
                <th>AI SCORE</th>
                <th>Этап</th>
                <th>Источник</th>
                <th>Рекрутер</th>
                <th>Дата</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    <button type="button" className={styles.nameBtn} onClick={() => openCard(c.id)}>
                      {c.fullName}
                    </button>
                    <div className={styles.muted}>{c.phone || c.email || '—'}</div>
                  </td>
                  <td>{c.vacancy?.title ?? 'Без вакансии'}</td>
                  <td>
                    <span
                      className={styles.score}
                      style={c.aiScore == null ? undefined : { color: SCORE_COLORS[scoreTone(c.aiScore)] }}
                    >
                      {scoringId === c.id ? '…' : scoreLabel(c.aiScore)}
                    </span>
                  </td>
                  <td>
                    <span className={styles.badge} style={{ background: `${STAGE_COLORS[c.stage]}22`, color: STAGE_COLORS[c.stage] }}>
                      {STAGE_LABELS[c.stage]}
                    </span>
                  </td>
                  <td>{CHANNEL_LABELS[c.channel] ?? c.channel}</td>
                  <td>{c.recruiter?.fullName ?? '—'}</td>
                  <td>{fmtDateTimeTz(c.createdAt)}</td>
                  <td>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnSm}`}
                      aria-label="Карточка кандидата"
                      onClick={() => openCard(c.id)}
                    >
                      <i className="fas fa-id-card" aria-hidden /> Карточка
                    </button>
                    {canWrite ? (
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnSm}`}
                        disabled={scoringId === c.id}
                        onClick={() => void runScore(c.id)}
                      >
                        <i className="fas fa-magic" aria-hidden /> AI
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <CandidateDrawer
        candidateId={openId || null}
        reloadKey={drawerKey}
        canWrite={canWrite}
        onClose={closeDrawer}
        onMove={requestMove}
        onHire={setHireFor}
        onEdit={setFormFor}
        onDeleted={() => {
          closeDrawer();
          void load();
        }}
        onScored={() => void load()}
      />

      <MoveStageModal
        candidate={move?.c ?? null}
        stage={move?.stage ?? null}
        onClose={() => setMove(null)}
        onDone={() => {
          setMove(null);
          void refresh();
        }}
      />

      <HireModal
        candidate={hireFor}
        meta={meta}
        onClose={() => setHireFor(null)}
        onDone={() => void refresh()}
      />

      <CandidateFormModal
        open={formFor !== null}
        candidate={formFor}
        meta={meta}
        vacancies={vacancies}
        onClose={() => setFormFor(null)}
        onSaved={() => {
          setFormFor(null);
          void refresh();
        }}
      />
    </div>
  );
}

export default function ApplicationsPage() {
  return (
    <Suspense fallback={null}>
      <ApplicationsInner />
    </Suspense>
  );
}
