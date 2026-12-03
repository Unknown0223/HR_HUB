'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateBroadcasts } from '@/lib/role-access';
import { confirm } from '@/lib/dialogs';
import { pct, type BroadcastDetail, type BroadcastRow } from '@/lib/feedback';
import { fmtDateTimeTz } from '@/lib/tz';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import shared from '../../page-shared.module.css';
import rs from '../catalog/recruitment.module.css';
import fs from '../feedback/feedback.module.css';
import { BroadcastComposer } from './BroadcastComposer';

function Meter({ label, value, total, color }: { label: string; value: number; total: number; color: string }) {
  return (
    <div className={fs.meter}>
      <span>{label}</span>
      <div className={fs.meterTrack}>
        <div className={fs.meterFill} style={{ width: `${pct(value, total)}%`, ['--meter-color' as string]: color }} />
      </div>
      <b>
        {value}/{total}
      </b>
    </div>
  );
}

type RecFilter = 'all' | 'unread' | 'unacked' | 'acked';

function RecipientsDrawer({
  id,
  canDelete,
  onClose,
  onChanged,
}: {
  id: string | null;
  canDelete: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [b, setB] = useState<BroadcastDetail | null>(null);
  const [filter, setFilter] = useState<RecFilter>('all');
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setB(await apiFetch<BroadcastDetail>(`/api/broadcasts/${id}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Рассылка не найдена');
    }
  }, [id]);

  useEffect(() => {
    setB(null);
    setFilter('all');
    setQ('');
    setInfo('');
    void load();
  }, [load]);

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id, onClose]);

  const rows = useMemo(() => {
    if (!b) return [];
    const needle = q.trim().toLowerCase();
    return b.recipients.filter((r) => {
      if (filter === 'unread' && r.readAt) return false;
      if (filter === 'unacked' && r.ackAt) return false;
      if (filter === 'acked' && !r.ackAt) return false;
      if (needle && !`${r.name} ${r.tabNumber ?? ''} ${r.position ?? ''} ${r.division ?? ''}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [b, filter, q]);

  if (!id || typeof document === 'undefined') return null;

  const pending = b ? b.recipients.filter((r) => (b.requireAck ? !r.ackAt : !r.readAt)).length : 0;

  const remind = async () => {
    if (!b || !(await confirm(`Отправить повторное напоминание ${pending} сотрудникам?`))) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ reminded: number; telegram: number }>(`/api/broadcasts/${b.id}/remind`, { method: 'POST' });
      setInfo(`Напоминание отправлено: ${r.reminded} (в Telegram: ${r.telegram})`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!b || !(await confirm(`Удалить рассылку «${b.title}»? Сотрудники перестанут её видеть.`))) return;
    try {
      await apiFetch(`/api/broadcasts/${b.id}`, { method: 'DELETE' });
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  const filters: { id: RecFilter; label: string; count: number }[] = b
    ? [
        { id: 'all', label: 'Все', count: b.recipients.length },
        { id: 'unread', label: 'Не прочитали', count: b.recipients.filter((r) => !r.readAt).length },
        ...(b.requireAck
          ? [
              { id: 'unacked' as const, label: 'Не подтвердили', count: b.recipients.filter((r) => !r.ackAt).length },
              { id: 'acked' as const, label: 'Ознакомлены', count: b.recipients.filter((r) => r.ackAt).length },
            ]
          : []),
      ]
    : [];

  return createPortal(
    <div className={rs.drawerRoot}>
      <div className={rs.drawerBackdrop} onClick={onClose} aria-hidden />
      <aside className={rs.drawer} style={{ width: 'min(760px, 100vw)' }} role="dialog" aria-modal="true" aria-label="Рассылка">
        <header className={rs.drawerHead}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 className={rs.drawerTitle}>{b?.title ?? 'Загрузка…'}</h2>
            {b ? (
              <div className={rs.muted} style={{ marginTop: 4 }}>
                {fmtDateTimeTz(b.createdAt)} · {b.author ?? '—'} · {b.audienceLabels.join(', ')}
              </div>
            ) : null}
          </div>
          {b && canDelete ? (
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
          {info ? <p className={rs.hiredBanner}>{info}</p> : null}
          {b ? (
            <>
              <div className={fs.originalBody}>{b.body}</div>
              <div className={rs.toolbar}>
                <div className={rs.tabs}>
                  {filters.map((f) => (
                    <button key={f.id} type="button" className={filter === f.id ? rs.tabActive : rs.tab} onClick={() => setFilter(f.id)}>
                      {f.label}
                      <span className={rs.tabCount}>{f.count}</span>
                    </button>
                  ))}
                </div>
                <input type="search" placeholder="ФИО, должность…" value={q} onChange={(e) => setQ(e.target.value)} />
                <span className={rs.spacer} />
                <button type="button" className={`${rs.btn} ${rs.btnSm}`} disabled={busy || pending === 0} onClick={() => void remind()}>
                  <i className="fas fa-bell" aria-hidden /> Напомнить ({pending})
                </button>
              </div>
              <table className={`${rs.table} ${fs.recTable}`}>
                <thead>
                  <tr>
                    <th>Сотрудник</th>
                    <th>Должность / подразделение</th>
                    <th>Прочитано</th>
                    {b.requireAck ? <th>Ознакомлен</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.userId}>
                      <td>
                        {r.employeeId ? <Link href={`/employees/${r.employeeId}`}>{r.name}</Link> : r.name}
                        {r.telegramSent ? (
                          <i className="fab fa-telegram-plane" style={{ marginLeft: 6, color: '#229ed9' }} title="Отправлено в Telegram" aria-hidden />
                        ) : null}
                      </td>
                      <td className={rs.muted}>{[r.position, r.division].filter(Boolean).join(' · ') || '—'}</td>
                      <td>{r.readAt ? fmtDateTimeTz(r.readAt) : <span className={rs.muted}>—</span>}</td>
                      {b.requireAck ? (
                        <td>
                          {r.ackAt ? (
                            <span style={{ color: '#0ca678' }}>
                              <i className="fas fa-check" aria-hidden /> {fmtDateTimeTz(r.ackAt)}
                            </span>
                          ) : (
                            <span className={rs.muted}>—</span>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 ? <p className={rs.muted}>Никого нет</p> : null}
            </>
          ) : null}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

function BroadcastsInner() {
  const [rows, setRows] = useState<BroadcastRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [composer, setComposer] = useState(false);
  const [role, setRole] = useState('');
  const [openId] = useUrlParam('id', '');
  const setParams = useSetUrlParams();

  useEffect(() => setRole(getSession()?.user.role ?? ''), []);

  const load = useCallback(async () => {
    try {
      setRows(await apiFetch<BroadcastRow[]>('/api/broadcasts'));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const closeDrawer = useCallback(() => setParams({ id: '' }), [setParams]);

  return (
    <div className={rs.wrap}>
      <PageSubnav groupKey="broadcasts" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-bullhorn" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Рассылка новостей и решений</h1>
          <p className={shared.pageSubtitle}>
            Всем или выбранным должностям и подразделениям — в приложение и Telegram
          </p>
        </div>
        <div className={shared.pageHeaderActions}>
          <Link href="/feedback" className={rs.btn}>
            <i className="fas fa-comment-dots" aria-hidden /> Обращения
          </Link>
          {canMutateBroadcasts(role) ? (
            <button type="button" className={rs.btnPrimary} onClick={() => setComposer(true)}>
              <i className="fas fa-plus" aria-hidden /> Новая рассылка
            </button>
          ) : null}
        </div>
      </div>

      {error ? <p className={rs.error}>{error}</p> : null}
      {loading ? <p className={rs.muted}>Загрузка…</p> : null}

      {!loading && rows.length === 0 ? (
        <div className={`${rs.panel} ${rs.empty}`}>
          <i className="fas fa-bullhorn" aria-hidden />
          Рассылок пока не было. Нажмите «Новая рассылка».
        </div>
      ) : null}

      <div className={fs.bcGrid}>
        {rows.map((b) => (
          <article key={b.id} className={fs.bcCard}>
            <div className={rs.vacHead}>
              <h3 className={rs.vacTitle}>{b.title}</h3>
              <span className={`${rs.badge} ${b.kind === 'decision' ? rs.badgePaused : rs.badgeOpen}`}>{b.kindLabel}</span>
            </div>
            <div className={rs.vacMeta}>
              <span>
                <i className="far fa-clock" aria-hidden />
                {fmtDateTimeTz(b.createdAt)}
              </span>
              {b.author ? (
                <span>
                  <i className="fas fa-user" aria-hidden />
                  {b.author}
                </span>
              ) : null}
            </div>
            <p className={fs.bcBody}>{b.body}</p>
            <div className={fs.chips}>
              {b.audienceLabels.slice(0, 6).map((l) => (
                <span key={l} className={fs.chip}>
                  {l}
                </span>
              ))}
              {b.audienceLabels.length > 6 ? <span className={fs.chip}>+{b.audienceLabels.length - 6}</span> : null}
            </div>
            <Meter label="Прочитали" value={b.read} total={b.recipients} color="#1768f5" />
            {b.requireAck ? <Meter label="Ознакомлены" value={b.acked} total={b.recipients} color="#0ca678" /> : null}
            {b.telegram ? <Meter label="Telegram" value={b.telegramSent} total={b.recipients} color="#229ed9" /> : null}
            <div className={rs.vacActions}>
              <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => setParams({ id: b.id })}>
                <i className="fas fa-list-ul" aria-hidden /> Получатели ({b.recipients})
              </button>
            </div>
          </article>
        ))}
      </div>

      <BroadcastComposer
        open={composer}
        onClose={() => setComposer(false)}
        onSent={() => {
          setComposer(false);
          void load();
        }}
      />

      <RecipientsDrawer
        id={openId || null}
        canDelete={role === 'tenant_admin' || role === 'platform_admin'}
        onClose={closeDrawer}
        onChanged={() => void load()}
      />
    </div>
  );
}

export default function BroadcastsPage() {
  return (
    <Suspense fallback={null}>
      <BroadcastsInner />
    </Suspense>
  );
}
