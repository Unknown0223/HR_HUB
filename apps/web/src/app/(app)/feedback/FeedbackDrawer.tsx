'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import {
  CHANNEL_ICONS,
  CHANNEL_LABELS,
  FEEDBACK_STATUSES,
  STATUS_COLORS,
  STATUS_LABELS,
  TYPE_COLORS,
  TYPE_ICONS,
  TYPE_LABELS,
  type FeedbackDetail,
  type FeedbackStatus,
  type StaffUser,
} from '@/lib/feedback';
import { fmtDateTimeTz } from '@/lib/tz';
import rs from '../catalog/recruitment.module.css';
import fs from './feedback.module.css';

export function FeedbackDrawer({
  feedbackId,
  staff,
  canDelete,
  onClose,
  onChanged,
}: {
  feedbackId: string | null;
  staff: StaffUser[];
  canDelete: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [f, setF] = useState<FeedbackDetail | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    if (!feedbackId) return;
    try {
      setF(await apiFetch<FeedbackDetail>(`/api/feedback/${feedbackId}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Обращение не найдено');
      setF(null);
    }
  }, [feedbackId]);

  useEffect(() => {
    setF(null);
    setText('');
    setInternal(false);
    void load();
  }, [load]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [f?.messages.length]);

  useEffect(() => {
    if (!feedbackId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.documentElement.classList.contains('form-modal-open')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [feedbackId, onClose]);

  if (!feedbackId || typeof document === 'undefined') return null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
      onChanged();
      setError('');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const body = text.trim();
    if (!f || !body) return;
    const ok = await run(() =>
      apiFetch(`/api/feedback/${f.id}/messages`, { method: 'POST', body: JSON.stringify({ body, internal }) }),
    );
    if (ok) setText('');
  };

  const setStatus = async (status: FeedbackStatus) => {
    if (!f || status === f.status) return;
    const comment = text.trim();
    const ok = await run(() =>
      apiFetch(`/api/feedback/${f.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(comment && !internal ? { comment } : {}) }),
      }),
    );
    if (ok && comment && !internal) setText('');
  };

  const setAssignee = (assigneeId: string) =>
    f && run(() => apiFetch(`/api/feedback/${f.id}`, { method: 'PATCH', body: JSON.stringify({ assigneeId: assigneeId || null }) }));

  const remove = async () => {
    if (!f || !(await confirm(`Удалить обращение №${f.number} вместе с перепиской?`))) return;
    try {
      await apiFetch(`/api/feedback/${f.id}`, { method: 'DELETE' });
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  const closed = f?.status === 'resolved' || f?.status === 'rejected';

  return createPortal(
    <div className={rs.drawerRoot}>
      <div className={rs.drawerBackdrop} onClick={onClose} aria-hidden />
      <aside className={rs.drawer} style={{ width: 'min(640px, 100vw)' }} role="dialog" aria-modal="true" aria-label="Обращение">
        <header className={rs.drawerHead}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 className={rs.drawerTitle}>
              {f ? (
                <>
                  <i className={`fas ${TYPE_ICONS[f.type]}`} style={{ color: TYPE_COLORS[f.type] }} aria-hidden /> №{f.number} ·{' '}
                  {f.subject || TYPE_LABELS[f.type]}
                </>
              ) : (
                'Загрузка…'
              )}
            </h2>
            {f ? (
              <div className={rs.muted} style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <span className={fs.statusBadge} style={{ ['--status-color' as string]: STATUS_COLORS[f.status] }}>
                  {STATUS_LABELS[f.status]}
                </span>
                <span>{TYPE_LABELS[f.type]}</span>
                <span>
                  <i className={CHANNEL_ICONS[f.channel] ?? 'fas fa-circle'} aria-hidden /> {CHANNEL_LABELS[f.channel] ?? f.channel}
                </span>
                <span>{fmtDateTimeTz(f.createdAt)}</span>
                {f.anonymous ? (
                  <span className={fs.anonBadge}>
                    <i className="fas fa-user-secret" aria-hidden /> Аноним
                  </span>
                ) : null}
                {f.overdue ? (
                  <span className={fs.overdueBadge}>
                    <i className="fas fa-hourglass-end" aria-hidden /> Нет ответа &gt; {f.slaHours} ч
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          {f && canDelete ? (
            <button type="button" className={`${rs.iconBtn} ${rs.iconBtnDanger}`} title="Удалить" onClick={() => void remove()}>
              <i className="fas fa-trash-alt" aria-hidden />
            </button>
          ) : null}
          <button type="button" className={rs.iconBtn} title="Закрыть" onClick={onClose}>
            <i className="fas fa-times" aria-hidden />
          </button>
        </header>

        <div className={rs.drawerBody}>
          {error ? <p className={rs.error}>{error}</p> : null}
          {f ? (
            <>
              <section className={rs.block}>
                <h3 className={rs.blockTitle}>Автор</h3>
                {f.author ? (
                  <dl className={rs.kv}>
                    <dt>Сотрудник</dt>
                    <dd>
                      {f.author.employeeId ? <Link href={`/employees/${f.author.employeeId}`}>{f.author.name}</Link> : f.author.name}
                      {f.author.tabNumber ? <span className={rs.muted}> · таб. {f.author.tabNumber}</span> : null}
                    </dd>
                    {f.author.position || f.author.division ? (
                      <>
                        <dt>Должность</dt>
                        <dd>{[f.author.position, f.author.division].filter(Boolean).join(' · ')}</dd>
                      </>
                    ) : null}
                    {f.author.phone ? (
                      <>
                        <dt>Телефон</dt>
                        <dd>{f.author.phone}</dd>
                      </>
                    ) : null}
                    {f.authorHistory > 1 ? (
                      <>
                        <dt>Всего обращений</dt>
                        <dd>{f.authorHistory}</dd>
                      </>
                    ) : null}
                  </dl>
                ) : (
                  <p className={rs.muted} style={{ margin: 0 }}>
                    <i className="fas fa-user-secret" aria-hidden /> Сотрудник отправил обращение анонимно — имя не сохраняется в карточке
                    и не показывается никому. Ответить можно здесь: сотрудник увидит ответ в приложении.
                  </p>
                )}
              </section>

              <section className={fs.controls}>
                <label>
                  Статус
                  <select value={f.status} disabled={busy} onChange={(e) => void setStatus(e.target.value as FeedbackStatus)}>
                    {FEEDBACK_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Ответственный
                  <select value={f.assignee?.id ?? ''} disabled={busy} onChange={(e) => void setAssignee(e.target.value)}>
                    <option value="">— не назначен —</option>
                    {staff.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName}
                      </option>
                    ))}
                    {f.assignee && !staff.some((u) => u.id === f.assignee!.id) ? (
                      <option value={f.assignee.id}>{f.assignee.fullName}</option>
                    ) : null}
                  </select>
                </label>
              </section>

              <section className={rs.block}>
                <h3 className={rs.blockTitle}>Обращение</h3>
                <div className={fs.originalBody}>{f.body}</div>
                {f.rating ? (
                  <div className={rs.muted}>
                    Оценка сотрудника: <span className={fs.stars}>{'★'.repeat(f.rating) + '☆'.repeat(5 - f.rating)}</span>
                  </div>
                ) : null}
              </section>

              <section className={rs.block}>
                <h3 className={rs.blockTitle}>Переписка</h3>
                <div className={fs.thread}>
                  {f.messages.length === 0 ? <p className={rs.muted}>Ответов пока нет</p> : null}
                  {f.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`${fs.msg} ${
                        m.side === 'system'
                          ? fs.msgSystem
                          : m.side === 'author'
                            ? fs.msgAuthor
                            : m.internal
                              ? fs.msgInternal
                              : fs.msgStaff
                      }`}
                    >
                      {m.side === 'system' ? (
                        <>
                          {m.body} · {fmtDateTimeTz(m.createdAt)}
                        </>
                      ) : (
                        <>
                          <small>
                            {m.side === 'author' ? (f.anonymous ? 'Аноним' : f.author?.name ?? 'Сотрудник') : m.authorName ?? 'HR'}
                            {m.internal ? ' · внутренняя заметка' : ''} · {fmtDateTimeTz(m.createdAt)}
                            {m.channel === 'telegram' ? ' · Telegram' : ''}
                          </small>
                          {m.body}
                        </>
                      )}
                    </div>
                  ))}
                  <div ref={endRef} />
                </div>
              </section>
            </>
          ) : null}
        </div>

        {f ? (
          <footer className={`${fs.composer} ${internal ? fs.composerInternal : ''}`}>
            <textarea
              value={text}
              placeholder={
                internal
                  ? 'Заметка для коллег — сотрудник её не увидит'
                  : closed
                    ? 'Ответ сотруднику (обращение закрыто, ответ его не откроет)'
                    : 'Ответ сотруднику… (Ctrl+Enter — отправить)'
              }
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void send();
                }
              }}
              maxLength={4000}
            />
            <div className={fs.composerRow}>
              <label className={rs.check}>
                <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                Внутренняя заметка
              </label>
              <span className={rs.spacer} />
              {!closed ? (
                <>
                  <button
                    type="button"
                    className={`${rs.btn} ${rs.btnSm}`}
                    disabled={busy}
                    title={text.trim() && !internal ? 'Текст будет отправлен сотруднику как комментарий' : undefined}
                    onClick={() => void setStatus('rejected')}
                  >
                    <i className="fas fa-ban" aria-hidden /> Отклонить
                  </button>
                  <button
                    type="button"
                    className={`${rs.btnSuccess} ${rs.btnSm}`}
                    disabled={busy}
                    title={text.trim() && !internal ? 'Текст будет отправлен сотруднику как комментарий' : undefined}
                    onClick={() => void setStatus('resolved')}
                  >
                    <i className="fas fa-check" aria-hidden /> Решено
                  </button>
                </>
              ) : (
                <button type="button" className={`${rs.btn} ${rs.btnSm}`} disabled={busy} onClick={() => void setStatus('in_progress')}>
                  <i className="fas fa-undo" aria-hidden /> Вернуть в работу
                </button>
              )}
              <button type="button" className={rs.btnPrimary} disabled={busy || !text.trim()} onClick={() => void send()}>
                <i className={`fas ${internal ? 'fa-sticky-note' : 'fa-paper-plane'}`} aria-hidden />
                {internal ? 'Сохранить заметку' : 'Ответить'}
              </button>
            </div>
          </footer>
        ) : null}
      </aside>
    </div>,
    document.body,
  );
}
