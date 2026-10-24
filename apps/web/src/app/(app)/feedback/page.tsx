'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import {
  CHANNEL_ICONS,
  CHANNEL_LABELS,
  FEEDBACK_STATUSES,
  FEEDBACK_TYPES,
  STATUS_COLORS,
  STATUS_LABELS,
  TYPE_COLORS,
  TYPE_ICONS,
  TYPE_LABELS,
  hoursLabel,
  pct,
  type FeedbackCounts,
  type FeedbackRow,
  type FeedbackStats,
  type StaffUser,
} from '@/lib/feedback';
import { fmtDateTimeTz } from '@/lib/tz';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import shared from '../../page-shared.module.css';
import rs from '../catalog/recruitment.module.css';
import fs from './feedback.module.css';
import { FeedbackDrawer } from './FeedbackDrawer';

const STATUS_TABS: { id: string; label: string; count: (c: FeedbackCounts) => number }[] = [
  { id: 'open', label: 'Открытые', count: (c) => c.open },
  { id: 'new', label: 'Новые', count: (c) => c.new },
  { id: 'in_progress', label: 'В работе', count: (c) => c.in_progress },
  { id: 'closed', label: 'Закрытые', count: (c) => c.resolved + c.rejected },
  { id: 'all', label: 'Все', count: (c) => c.new + c.in_progress + c.resolved + c.rejected },
];

function ago(iso: string) {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин назад`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ч назад`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'вчера' : `${d} дн. назад`;
}

function Inbox() {
  const [user, setUser] = useState<{ id: string; role: string } | null>(null);
  useEffect(() => setUser(getSession()?.user ?? null), []);
  const [status] = useUrlParam('status', 'open');
  const [type] = useUrlParam('type', '');
  const [assignee] = useUrlParam('assignee', '');
  const [overdue] = useUrlParam('overdue', '');
  const [openId] = useUrlParam('id', '');
  const setParams = useSetUrlParams();
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [items, setItems] = useState<FeedbackRow[]>([]);
  const [counts, setCounts] = useState<FeedbackCounts | null>(null);
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  useEffect(() => {
    apiFetch<StaffUser[]>('/api/feedback/staff')
      .then(setStaff)
      .catch(() => setStaff([]));
  }, []);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ status });
    if (type) qs.set('type', type);
    if (assignee) qs.set('assignee', assignee);
    if (overdue) qs.set('overdue', '1');
    if (debouncedQ) qs.set('q', debouncedQ);
    try {
      const r = await apiFetch<{ counts: FeedbackCounts; items: FeedbackRow[] }>(`/api/feedback?${qs.toString()}`);
      setItems(r.items);
      setCounts(r.counts);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, [status, type, assignee, overdue, debouncedQ]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  const closeDrawer = useCallback(() => setParams({ id: '' }), [setParams]);
  const filtersOn = Boolean(type || assignee || overdue || q);

  return (
    <>
      <div className={rs.toolbar}>
        <div className={rs.tabs} role="tablist">
          {STATUS_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={status === t.id}
              className={status === t.id ? rs.tabActive : rs.tab}
              onClick={() => setParams({ status: t.id === 'open' ? '' : t.id })}
            >
              {t.label}
              {counts ? <span className={rs.tabCount}>{t.count(counts)}</span> : null}
            </button>
          ))}
        </div>
        {counts?.overdue ? (
          <button
            type="button"
            className={`${rs.btn} ${rs.btnSm}`}
            style={overdue ? { borderColor: '#e5484d', color: '#e5484d' } : undefined}
            onClick={() => setParams({ overdue: overdue ? '' : '1', status: overdue ? '' : 'new' })}
          >
            <i className="fas fa-hourglass-end" aria-hidden /> Без ответа &gt; 48 ч: {counts.overdue}
          </button>
        ) : null}
      </div>

      <div className={rs.toolbar}>
        <input type="search" placeholder="№, текст, ФИО или таб. номер…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={type} onChange={(e) => setParams({ type: e.target.value })} aria-label="Тип">
          <option value="">Все типы</option>
          {FEEDBACK_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <select value={assignee} onChange={(e) => setParams({ assignee: e.target.value })} aria-label="Ответственный">
          <option value="">Все ответственные</option>
          <option value="me">Назначенные мне</option>
          <option value="none">Без ответственного</option>
          {staff
            .filter((u) => u.id !== user?.id)
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
        </select>
        {filtersOn ? (
          <button
            type="button"
            className={`${rs.btn} ${rs.btnSm}`}
            onClick={() => {
              setQ('');
              setParams({ type: '', assignee: '', overdue: '' });
            }}
          >
            <i className="fas fa-times" aria-hidden /> Сбросить
          </button>
        ) : null}
        <span className={rs.spacer} />
        <span className={rs.muted}>Показано: {items.length}</span>
      </div>

      {error ? <p className={rs.error}>{error}</p> : null}
      {loading ? <p className={rs.muted}>Загрузка…</p> : null}

      {!loading && items.length === 0 ? (
        <div className={`${rs.panel} ${rs.empty}`}>
          <i className="fas fa-inbox" aria-hidden />
          {filtersOn || status !== 'open'
            ? 'Ничего не найдено'
            : 'Открытых обращений нет. Сотрудники пишут из мобильного приложения или Telegram-бота (/murojaat).'}
        </div>
      ) : null}

      {items.length ? (
        <div className={fs.list}>
          {items.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`${fs.row} ${r.id === openId ? fs.rowActive : ''} ${r.unread ? fs.rowUnread : ''}`}
              onClick={() => setParams({ id: r.id })}
            >
              <span className={fs.typeIcon} style={{ ['--type-color' as string]: TYPE_COLORS[r.type] }} title={TYPE_LABELS[r.type]}>
                <i className={`fas ${TYPE_ICONS[r.type]}`} aria-hidden />
              </span>
              <span className={fs.rowMain}>
                <span className={fs.rowTitle}>
                  <span>
                    №{r.number} · {r.subject || TYPE_LABELS[r.type]}
                  </span>
                  {r.unread ? <span className={fs.dot} title="Новое сообщение" /> : null}
                  {r.anonymous ? (
                    <span className={fs.anonBadge}>
                      <i className="fas fa-user-secret" aria-hidden /> Аноним
                    </span>
                  ) : null}
                  {r.overdue ? (
                    <span className={fs.overdueBadge}>
                      <i className="fas fa-hourglass-end" aria-hidden /> SLA
                    </span>
                  ) : null}
                </span>
                <span className={fs.rowPreview}>{r.preview}</span>
              </span>
              <span className={fs.rowWho}>
                <span>{r.author ? r.author.name : <span className={rs.muted}>Скрыто</span>}</span>
                <span className={rs.muted}>
                  {r.author ? [r.author.position, r.author.division].filter(Boolean).join(' · ') : 'анонимное обращение'}
                </span>
              </span>
              <span className={fs.rowSide}>
                <span className={fs.statusBadge} style={{ ['--status-color' as string]: STATUS_COLORS[r.status] }}>
                  {STATUS_LABELS[r.status]}
                </span>
                <span title={fmtDateTimeTz(r.lastMessageAt)}>
                  <i className={CHANNEL_ICONS[r.channel] ?? 'fas fa-circle'} title={CHANNEL_LABELS[r.channel]} aria-hidden />{' '}
                  {r.replies ? (
                    <>
                      <i className="far fa-comment" aria-hidden /> {r.replies} ·{' '}
                    </>
                  ) : null}
                  {ago(r.lastMessageAt)}
                </span>
                {r.assignee ? <span>{r.assignee.fullName}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      <FeedbackDrawer
        feedbackId={openId || null}
        staff={staff}
        canDelete={user?.role === 'tenant_admin' || user?.role === 'platform_admin'}
        onClose={closeDrawer}
        onChanged={() => void load()}
      />
    </>
  );
}

function Bars({ rows }: { rows: { label: string; value: number; color?: string; href?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className={rs.bars}>
      {rows.map((r) => (
        <div key={r.label} className={rs.barRow}>
          <span title={r.label}>{r.href ? <Link href={r.href}>{r.label}</Link> : r.label}</span>
          <div className={rs.barTrack}>
            <div className={rs.barFill} style={{ width: `${(r.value / max) * 100}%`, ...(r.color ? { background: r.color } : {}) }} />
          </div>
          <span className={rs.barValue}>{r.value}</span>
        </div>
      ))}
    </div>
  );
}

function Stats() {
  const [days, setDays] = useState(90);
  const [s, setS] = useState<FeedbackStats | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const from = new Date(Date.now() - days * 86400000).toISOString();
    apiFetch<FeedbackStats>(`/api/feedback/stats?from=${encodeURIComponent(from)}`)
      .then((r) => {
        setS(r);
        setError('');
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка загрузки'));
  }, [days]);

  if (error) return <p className={rs.error}>{error}</p>;
  if (!s) return <p className={rs.muted}>Загрузка…</p>;

  const kpis = [
    { label: 'Обращений за период', value: s.total, color: '#1768f5' },
    { label: 'Открыто сейчас', value: s.openNow, color: '#d97706' },
    { label: `Без ответа > ${s.slaHours} ч`, value: s.overdueNow, color: '#e5484d' },
    { label: 'Первый ответ (сред.)', value: hoursLabel(s.avgFirstResponseHours), color: '#7c3aed' },
    { label: 'Решение (сред.)', value: hoursLabel(s.avgResolveHours), color: '#0ca678' },
    { label: `Ответ в срок ${s.slaHours} ч`, value: s.slaPercent == null ? '—' : `${s.slaPercent}%`, color: '#0ca678' },
    {
      label: `Оценка сотрудников (${s.rating.count})`,
      value: s.rating.avg == null ? '—' : `${s.rating.avg.toFixed(1)} ★`,
      color: '#f59f00',
    },
    { label: 'Анонимных', value: `${s.anonymous} · ${pct(s.anonymous, s.total)}%`, color: '#64748b' },
  ];

  return (
    <>
      <div className={rs.toolbar}>
        <div className={rs.tabs}>
          {[30, 90, 365].map((d) => (
            <button key={d} type="button" className={days === d ? rs.tabActive : rs.tab} onClick={() => setDays(d)}>
              {d === 365 ? 'Год' : `${d} дней`}
            </button>
          ))}
        </div>
      </div>
      <div className={rs.kpiRow}>
        {kpis.map((k) => (
          <div key={k.label} className={rs.kpi} style={{ ['--kpi-color' as string]: k.color }}>
            <div className={rs.kpiValue}>{k.value}</div>
            <div className={rs.kpiLabel}>{k.label}</div>
          </div>
        ))}
      </div>
      <div className={rs.chartGrid}>
        <section className={rs.chartCard}>
          <h3 className={rs.chartTitle}>По типу</h3>
          <Bars
            rows={FEEDBACK_TYPES.map((t) => ({
              label: TYPE_LABELS[t],
              value: s.byType[t] ?? 0,
              color: TYPE_COLORS[t],
              href: `/feedback?status=all&type=${t}`,
            }))}
          />
        </section>
        <section className={rs.chartCard}>
          <h3 className={rs.chartTitle}>По статусу</h3>
          <Bars
            rows={FEEDBACK_STATUSES.map((st) => ({
              label: STATUS_LABELS[st],
              value: s.byStatus[st] ?? 0,
              color: STATUS_COLORS[st],
              href: `/feedback?status=${st}`,
            }))}
          />
        </section>
        <section className={rs.chartCard}>
          <h3 className={rs.chartTitle}>Канал</h3>
          <Bars rows={Object.entries(CHANNEL_LABELS).map(([id, label]) => ({ label, value: s.byChannel[id] ?? 0 }))} />
        </section>
        <section className={rs.chartCard}>
          <h3 className={rs.chartTitle}>По месяцам</h3>
          {s.byMonth.length ? (
            <Bars rows={s.byMonth.map((m) => ({ label: m.month, value: m.count }))} />
          ) : (
            <p className={rs.muted}>Нет данных</p>
          )}
        </section>
        <section className={rs.chartCard} style={{ gridColumn: '1 / -1' }}>
          <h3 className={rs.chartTitle}>Подразделения (без анонимных обращений)</h3>
          {s.byDivision.length ? (
            <table className={rs.table}>
              <thead>
                <tr>
                  <th>Подразделение</th>
                  <th className={rs.num}>Обращений</th>
                  <th className={rs.num}>Из них жалоб</th>
                </tr>
              </thead>
              <tbody>
                {s.byDivision.map((d) => (
                  <tr key={d.name}>
                    <td>{d.name}</td>
                    <td className={rs.num}>{d.total}</td>
                    <td className={rs.num}>{d.complaints}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className={rs.muted}>Нет данных</p>
          )}
          <p className={rs.muted} style={{ marginBottom: 0 }}>
            Анонимные обращения не попадают в разрез по подразделениям, чтобы по маленькому отделу нельзя было вычислить автора.
          </p>
        </section>
      </div>
    </>
  );
}

function FeedbackInner() {
  const [tab] = useUrlParam('tab', 'inbox');
  const setParams = useSetUrlParams();

  return (
    <div className={rs.wrap}>
      <PageSubnav groupKey="feedback" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-comment-dots" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Предложения и жалобы</h1>
          <p className={shared.pageSubtitle}>
Обращения сотрудников из приложения и Telegram-бота
          </p>
        </div>
        <div className={shared.pageHeaderActions}>
          <div className={rs.tabs} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab !== 'stats'}
              className={tab !== 'stats' ? rs.tabActive : rs.tab}
              onClick={() => setParams({ tab: '' })}
            >
              <i className="fas fa-inbox" aria-hidden /> Обращения
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'stats'}
              className={tab === 'stats' ? rs.tabActive : rs.tab}
              onClick={() => setParams({ tab: 'stats', id: '' })}
            >
              <i className="fas fa-chart-bar" aria-hidden /> Статистика
            </button>
          </div>
          <Link href="/broadcasts" className={rs.btn}>
            <i className="fas fa-bullhorn" aria-hidden /> Рассылка
          </Link>
        </div>
      </div>

      {tab === 'stats' ? <Stats /> : <Inbox />}
    </div>
  );
}

export default function FeedbackPage() {
  return (
    <Suspense fallback={null}>
      <FeedbackInner />
    </Suspense>
  );
}
