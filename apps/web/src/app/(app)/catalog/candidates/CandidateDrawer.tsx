'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '@/lib/api';
import { SCORE_COLORS, scoreLabel, scoreTone } from '@/lib/candidate-score';
import { confirm } from '@/lib/dialogs';
import {
  CHANNEL_ICONS,
  CHANNEL_LABELS,
  STAGES,
  STAGE_COLORS,
  STAGE_ICONS,
  STAGE_LABELS,
  type Candidate,
  type CandidateStage,
} from '@/lib/recruitment';
import { fmtDateTimeTz } from '@/lib/tz';
import styles from '../recruitment.module.css';

const GENDER_LABELS: Record<string, string> = { M: 'Мужской', F: 'Женский', male: 'Мужской', female: 'Женский' };

export function CandidateDrawer({
  candidateId,
  reloadKey,
  onClose,
  onMove,
  onHire,
  onEdit,
  onDeleted,
  onScored,
  canWrite = true,
}: {
  candidateId: string | null;
  reloadKey: number;
  canWrite?: boolean;
  onClose: () => void;
  onMove: (c: Candidate, stage: CandidateStage) => void;
  onHire: (c: Candidate) => void;
  onEdit: (c: Candidate) => void;
  onDeleted: () => void;
  onScored?: () => void;
}) {
  const [c, setC] = useState<Candidate | null>(null);
  const [error, setError] = useState('');
  const [scoring, setScoring] = useState(false);

  const load = useCallback(async () => {
    if (!candidateId) return;
    setError('');
    try {
      setC(await apiFetch<Candidate>(`/api/recruitment/candidates/${candidateId}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Кандидат не найден');
      setC(null);
    }
  }, [candidateId]);

  useEffect(() => {
    setC(null);
    void load();
  }, [load, reloadKey]);

  useEffect(() => {
    if (!candidateId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.documentElement.classList.contains('form-modal-open')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [candidateId, onClose]);

  if (!candidateId || typeof document === 'undefined') return null;

  const remove = async () => {
    if (!c || !(await confirm(`Удалить кандидата «${c.fullName}» вместе с историей?`))) return;
    try {
      await apiFetch(`/api/recruitment/candidates/${c.id}`, { method: 'DELETE' });
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  const rerun = async () => {
    if (!c) return;
    setScoring(true);
    setError('');
    try {
      setC(await apiFetch<Candidate>(`/api/recruitment/candidates/${c.id}/evaluate`, { method: 'POST' }));
      onScored?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось получить AI-оценку');
    } finally {
      setScoring(false);
    }
  };

  const answers = Array.isArray(c?.answers) ? c!.answers : [];

  return createPortal(
    <div className={styles.drawerRoot}>
      <div className={styles.drawerBackdrop} onClick={onClose} aria-hidden />
      <aside className={styles.drawer} role="dialog" aria-modal="true" aria-label="Карточка кандидата">
        <header className={styles.drawerHead}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 className={styles.drawerTitle}>{c?.fullName ?? 'Загрузка…'}</h2>
            {c ? (
              <div className={styles.muted} style={{ marginTop: 4 }}>
                <i className={CHANNEL_ICONS[c.channel] ?? 'fas fa-circle'} aria-hidden />{' '}
                {CHANNEL_LABELS[c.channel] ?? c.channel} · отклик {fmtDateTimeTz(c.createdAt)}
              </div>
            ) : null}
          </div>
          {c && canWrite ? (
            <>
              <button type="button" className={styles.iconBtn} title="Редактировать" onClick={() => onEdit(c)}>
                <i className="fas fa-pen" aria-hidden />
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                title="Удалить"
                onClick={() => void remove()}
              >
                <i className="fas fa-trash-alt" aria-hidden />
              </button>
            </>
          ) : null}
          <button type="button" className={styles.iconBtn} title="Закрыть" onClick={onClose}>
            <i className="fas fa-times" aria-hidden />
          </button>
        </header>

        <div className={styles.drawerBody}>
          {error ? <p className={styles.error}>{error}</p> : null}
          {c ? (
            <>
              {c.employeeId ? (
                <div className={styles.hiredBanner}>
                  <i className="fas fa-user-check" aria-hidden />
                  <span>
                    Оформлен сотрудником
                    {c.employee?.tabNumber ? `, таб. № ${c.employee.tabNumber}` : ''}.{' '}
                    <Link href={`/employees/${c.employeeId}`}>Открыть карточку</Link>
                  </span>
                </div>
              ) : null}

              <section className={styles.block}>
                <h3 className={styles.blockTitle}>Этап</h3>
                {canWrite ? (
                  <>
                    <div className={styles.stagePills}>
                      {STAGES.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={c.stage === s ? styles.stagePillActive : styles.stagePill}
                          style={{ ['--stage-color' as string]: STAGE_COLORS[s] }}
                          disabled={c.stage === s}
                          onClick={() => (s === 'hired' && !c.employeeId ? onHire(c) : onMove(c, s))}
                        >
                          <i className={`fas ${STAGE_ICONS[s]}`} aria-hidden />
                          {STAGE_LABELS[s]}
                        </button>
                      ))}
                    </div>
                    {!c.employeeId && c.stage !== 'rejected' ? (
                      <div>
                        <button type="button" className={styles.btnSuccess} onClick={() => onHire(c)}>
                          <i className="fas fa-user-check" aria-hidden /> Принять на работу
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    {STAGE_LABELS[c.stage]}
                  </p>
                )}
                {c.stage === 'rejected' && c.rejectReason ? (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    Причина отказа: <b>{c.rejectReason}</b>
                  </p>
                ) : null}
                {c.interviewAt ? (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    <i className="far fa-clock" aria-hidden /> Собеседование: <b>{fmtDateTimeTz(c.interviewAt)}</b>
                  </p>
                ) : null}
              </section>

              <section className={styles.block}>
                <h3 className={styles.blockTitle}>Контакты</h3>
                <dl className={styles.kv}>
                  <dt>Телефон</dt>
                  <dd>{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : '—'}</dd>
                  {c.telegramUsername || c.telegramUserId ? (
                    <>
                      <dt>Telegram</dt>
                      <dd>
                        {c.telegramUsername ? (
                          <a href={`https://t.me/${c.telegramUsername}`} target="_blank" rel="noreferrer">
                            @{c.telegramUsername}
                          </a>
                        ) : (
                          'есть (без username)'
                        )}
                      </dd>
                    </>
                  ) : null}
                  {c.email ? (
                    <>
                      <dt>E-mail</dt>
                      <dd>{c.email}</dd>
                    </>
                  ) : null}
                  <dt>Вакансия</dt>
                  <dd>{c.vacancy?.title ?? 'Без вакансии'}</dd>
                  <dt>Рекрутер</dt>
                  <dd>{c.recruiter?.fullName ?? 'Не назначен'}</dd>
                  {c.birthDate ? (
                    <>
                      <dt>Дата рождения</dt>
                      <dd>{new Date(c.birthDate).toLocaleDateString('ru-RU', { timeZone: 'UTC' })}</dd>
                    </>
                  ) : null}
                  {c.gender ? (
                    <>
                      <dt>Пол</dt>
                      <dd>{GENDER_LABELS[c.gender] ?? c.gender}</dd>
                    </>
                  ) : null}
                  {c.education ? (
                    <>
                      <dt>Образование</dt>
                      <dd>{c.education}</dd>
                    </>
                  ) : null}
                  {c.note ? (
                    <>
                      <dt>Комментарий</dt>
                      <dd style={{ whiteSpace: 'pre-wrap' }}>{c.note}</dd>
                    </>
                  ) : null}
                </dl>
              </section>

              <section className={styles.block}>
                <div className={styles.scoreHead}>
                  <h3 className={styles.blockTitle}>AI-анализ</h3>
                  {canWrite ? (
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnSm}`}
                      disabled={scoring}
                      onClick={() => void rerun()}
                    >
                      <i className="fas fa-magic" aria-hidden /> {scoring ? 'Считаем…' : 'Пересчитать'}
                    </button>
                  ) : null}
                </div>
                <p className={styles.scoreBig} style={c.aiScore == null ? undefined : { color: SCORE_COLORS[scoreTone(c.aiScore)] }}>
                  AI-оценка: {scoreLabel(c.aiScore)}
                </p>
                {c.aiSummary ? <p className={styles.scoreText}>{c.aiSummary}</p> : null}
                {c.aiReasoning ? <p className={styles.scoreReason}>{c.aiReasoning}</p> : null}
                {c.aiScore == null && !c.aiSummary ? (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    Оценки ещё нет. Анализ читает требования вакансии и ответы анкеты.
                  </p>
                ) : null}
              </section>

              <section className={styles.block}>
                <h3 className={styles.blockTitle}>Анкета ({answers.length})</h3>
                {answers.length ? (
                  <div className={styles.answers}>
                    {answers.map((a) => (
                      <div key={a.questionId} className={styles.answer}>
                        <small>{a.label}</small>
                        {a.value}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    Ответов нет
                  </p>
                )}
              </section>

              <section className={styles.block}>
                <h3 className={styles.blockTitle}>История</h3>
                <ul className={styles.timeline}>
                  {(c.stageEvents ?? []).map((e) => (
                    <li key={e.id} style={{ ['--stage-color' as string]: STAGE_COLORS[e.toStage] }}>
                      <b>
                        {e.fromStage && e.fromStage !== e.toStage
                          ? `${STAGE_LABELS[e.fromStage]} → ${STAGE_LABELS[e.toStage]}`
                          : STAGE_LABELS[e.toStage]}
                      </b>
                      <small>
                        {fmtDateTimeTz(e.createdAt)}
                        {e.user?.fullName ? ` · ${e.user.fullName}` : ''}
                      </small>
                      {e.note ? <p>{e.note}</p> : null}
                    </li>
                  ))}
                </ul>
              </section>
            </>
          ) : null}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
