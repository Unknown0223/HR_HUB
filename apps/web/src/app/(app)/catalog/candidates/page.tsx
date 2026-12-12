'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { SCORE_COLORS, scoreLabel, scoreTone } from '@/lib/candidate-score';
import { canMutateRecruitment } from '@/lib/role-access';
import {
  CHANNEL_ICONS,
  CHANNEL_LABELS,
  STAGES,
  STAGE_COLORS,
  STAGE_ICONS,
  STAGE_LABELS,
  type Candidate,
  type CandidateStage,
  type RecruitMeta,
  type Vacancy,
} from '@/lib/recruitment';
import { fmtDateTimeTz } from '@/lib/tz';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import shared from '../../../page-shared.module.css';
import styles from '../recruitment.module.css';
import { CandidateDrawer } from './CandidateDrawer';
import { CandidateFormModal, HireModal, MoveStageModal } from './StageModals';

function daysAgo(iso: string | null) {
  if (!iso) return '';
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (d <= 0) return 'сегодня';
  if (d === 1) return 'вчера';
  return `${d} дн.`;
}

function CandidatesInner() {
  const [meta, setMeta] = useState<RecruitMeta | null>(null);
  const [vacancies, setVacancies] = useState<Vacancy[]>([]);
  const [rows, setRows] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [vacancyId] = useUrlParam('vacancy', '');
  const [recruiterId] = useUrlParam('recruiter', '');
  const [channel] = useUrlParam('channel', '');
  const [openId] = useUrlParam('candidate', '');
  const setParams = useSetUrlParams();
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<CandidateStage | null>(null);
  const [move, setMove] = useState<{ c: Candidate; stage: CandidateStage } | null>(null);
  const [hireFor, setHireFor] = useState<Candidate | null>(null);
  const [formFor, setFormFor] = useState<Candidate | 'new' | null>(null);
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
    const qs = new URLSearchParams();
    if (vacancyId) qs.set('vacancyId', vacancyId);
    if (recruiterId) qs.set('recruiterId', recruiterId);
    if (channel) qs.set('channel', channel);
    if (debouncedQ) qs.set('q', debouncedQ);
    try {
      setRows(await apiFetch<Candidate[]>(`/api/recruitment/candidates?${qs.toString()}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, [vacancyId, recruiterId, channel, debouncedQ]);

  useEffect(() => {
    void load();
  }, [load]);

  const byStage = useMemo(() => {
    const m = Object.fromEntries(STAGES.map((s) => [s, [] as Candidate[]])) as Record<CandidateStage, Candidate[]>;
    for (const c of rows) m[c.stage]?.push(c);
    return m;
  }, [rows]);

  const refresh = useCallback(async () => {
    await load();
    setDrawerKey((k) => k + 1);
  }, [load]);

  const quickMove = async (c: Candidate, stage: CandidateStage) => {
    setRows((list) => list.map((x) => (x.id === c.id ? { ...x, stage, stageChangedAt: new Date().toISOString() } : x)));
    try {
      await apiFetch(`/api/recruitment/candidates/${c.id}/stage`, {
        method: 'POST',
        body: JSON.stringify({ stage, notifyCandidate: false }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
    await refresh();
  };

  const requestMove = (c: Candidate, stage: CandidateStage) => {
    if (!canWrite) return;
    if (c.stage === stage) return;
    if (stage === 'hired' && !c.employeeId) {
      setHireFor(c);
      return;
    }
    if (stage === 'interview' || stage === 'rejected' || c.telegramUserId) {
      setMove({ c, stage });
      return;
    }
    void quickMove(c, stage);
  };

  const onDrop = (stage: CandidateStage) => {
    const c = rows.find((x) => x.id === dragId);
    setDragId(null);
    setOverStage(null);
    if (c) requestMove(c, stage);
  };

  const closeDrawer = useCallback(() => setParams({ candidate: '' }), [setParams]);
  const activeVacancies = vacancies.filter((v) => v.status === 'open' || v.status === 'paused');
  const filtersOn = Boolean(vacancyId || recruiterId || channel || q);

  return (
    <div className={styles.wrap}>
      <PageSubnav groupKey="candidates" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-user-plus" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Кандидаты</h1>
          <p className={shared.pageSubtitle}>
            Воронка подбора: отклик → собеседование → стажировка → принят. Перетащите карточку, чтобы сменить этап
          </p>
        </div>
        <div className={shared.pageHeaderActions}>
          <Link href="/catalog/applications" className={styles.btn}>
            <i className="fas fa-inbox" aria-hidden /> Заявки
          </Link>
          <Link href="/catalog/recruitment-analytics" className={styles.btn}>
            <i className="fas fa-chart-bar" aria-hidden /> Аналитика
          </Link>
          {canWrite ? (
            <button type="button" className={styles.btnPrimary} onClick={() => setFormFor('new')}>
              <i className="fas fa-plus" aria-hidden /> Кандидат
            </button>
          ) : null}
        </div>
      </div>

      <div className={styles.toolbar}>
        <input type="search" placeholder="ФИО, телефон, e-mail…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={vacancyId} onChange={(e) => setParams({ vacancy: e.target.value })} aria-label="Вакансия">
          <option value="">Все вакансии</option>
          <option value="none">Без вакансии</option>
          {(activeVacancies.some((v) => v.id === vacancyId) || !vacancyId
            ? activeVacancies
            : [...activeVacancies, ...vacancies.filter((v) => v.id === vacancyId)]
          ).map((v) => (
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
              setParams({ vacancy: '', recruiter: '', channel: '' });
            }}
          >
            <i className="fas fa-times" aria-hidden /> Сбросить
          </button>
        ) : null}
        <span className={styles.spacer} />
        <span className={styles.muted}>Всего: {rows.length}</span>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}
      {loading ? <p className={styles.muted}>Загрузка…</p> : null}

      <div className={styles.board}>
        {STAGES.map((stage) => (
          <section
            key={stage}
            className={`${styles.column} ${overStage === stage ? styles.columnOver : ''}`}
            style={{ ['--stage-color' as string]: STAGE_COLORS[stage] }}
            onDragOver={(e) => {
              if (!dragId) return;
              e.preventDefault();
              if (overStage !== stage) setOverStage(stage);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverStage(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              onDrop(stage);
            }}
          >
            <header className={styles.columnHead}>
              <i className={`fas ${STAGE_ICONS[stage]}`} aria-hidden />
              {STAGE_LABELS[stage]}
              <span className={styles.columnCount}>{byStage[stage].length}</span>
            </header>
            <div className={styles.columnBody}>
              {byStage[stage].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  draggable={canWrite}
                  className={`${styles.candCard} ${dragId === c.id ? styles.candCardDragging : ''}`}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', c.id);
                    setDragId(c.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverStage(null);
                  }}
                  onClick={() => setParams({ candidate: c.id })}
                >
                  <span className={styles.candName}>
                    {c.fullName}
                    <span
                      className={styles.score}
                      style={c.aiScore == null ? undefined : { color: SCORE_COLORS[scoreTone(c.aiScore)] }}
                    >
                      {scoreLabel(c.aiScore)}
                    </span>
                  </span>
                  <span className={styles.candLine}>
                    <i className="fas fa-briefcase" aria-hidden />
                    <span>{c.vacancy?.title ?? 'Без вакансии'}</span>
                  </span>
                  {c.phone ? (
                    <span className={styles.candLine}>
                      <i className="fas fa-phone" aria-hidden />
                      <span>{c.phone}</span>
                    </span>
                  ) : null}
                  {stage === 'interview' && c.interviewAt ? (
                    <span className={styles.candLine} style={{ color: STAGE_COLORS.interview }}>
                      <i className="far fa-clock" aria-hidden />
                      <span>{fmtDateTimeTz(c.interviewAt)}</span>
                    </span>
                  ) : null}
                  {stage === 'rejected' && c.rejectReason ? (
                    <span className={styles.candLine}>
                      <i className="fas fa-comment-slash" aria-hidden />
                      <span>{c.rejectReason}</span>
                    </span>
                  ) : null}
                  <span className={styles.candFoot}>
                    <i className={CHANNEL_ICONS[c.channel] ?? 'fas fa-circle'} title={CHANNEL_LABELS[c.channel] ?? c.channel} aria-hidden />
                    {c.recruiter?.fullName ? <span>{c.recruiter.fullName}</span> : null}
                    <span className={styles.spacer} />
                    {c.employeeId ? <i className="fas fa-id-badge" title="Оформлен сотрудником" aria-hidden /> : null}
                    <span title="В этапе">{daysAgo(c.stageChangedAt ?? c.createdAt)}</span>
                  </span>
                </button>
              ))}
              {byStage[stage].length === 0 ? <p className={styles.muted} style={{ textAlign: 'center' }}>—</p> : null}
            </div>
          </section>
        ))}
      </div>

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
        candidate={formFor === 'new' ? null : formFor}
        meta={meta}
        vacancies={vacancies}
        defaultVacancyId={vacancyId && vacancyId !== 'none' ? vacancyId : undefined}
        onClose={() => setFormFor(null)}
        onSaved={(c) => {
          setFormFor(null);
          void refresh();
          if (formFor === 'new') setParams({ candidate: c.id });
        }}
      />
    </div>
  );
}

export default function CandidatesPage() {
  return (
    <Suspense fallback={null}>
      <CandidatesInner />
    </Suspense>
  );
}
