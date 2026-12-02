'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '@/lib/api';
import {
  BAND_COLORS,
  FACTOR_LABELS,
  MATCHED_BY_LABELS,
  REC_STATUS_COLORS,
  REC_STATUS_LABELS,
  STAGE_COLORS,
  WAGE_STATUS_LABELS,
  fmtDate,
  fmtMoney,
  monthsLabel,
  type EmployeeTenure,
  type Factor,
} from '@/lib/tenure';
import { fmtDateTimeTz } from '@/lib/tz';
import rs from '../catalog/recruitment.module.css';
import type { DecisionMode, DecisionTarget } from './DecisionDialog';
import ts from './tenure.module.css';

function scoreColor(score: number | null) {
  if (score == null) return '#94a3b8';
  if (score >= 85) return BAND_COLORS.excellent;
  if (score >= 70) return BAND_COLORS.good;
  if (score >= 50) return BAND_COLORS.fair;
  return BAND_COLORS.low;
}

export function FactorBars({ factors }: { factors: Factor[] }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      {factors.map((f) => (
        <div key={f.key} className={ts.factor}>
          <span>
            {FACTOR_LABELS[f.key]} <span className={rs.muted}>· вес {f.weight}</span>
          </span>
          <div className={ts.factorTrack}>
            <span style={{ width: `${f.score ?? 0}%`, ['--factor-color' as string]: scoreColor(f.score) }} />
          </div>
          <b>{f.score == null ? '—' : f.score}</b>
          <small>{f.detail}</small>
        </div>
      ))}
    </div>
  );
}

export function TenureDrawer({
  employeeId,
  reloadKey,
  canWrite,
  onClose,
  onDecide,
}: {
  employeeId: string | null;
  reloadKey: number;
  canWrite: boolean;
  onClose: () => void;
  onDecide: (mode: DecisionMode, target: DecisionTarget) => void;
}) {
  const [d, setD] = useState<EmployeeTenure | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!employeeId) return;
    try {
      setD(await apiFetch<EmployeeTenure>(`/api/tenure/employees/${employeeId}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Сотрудник не найден');
      setD(null);
    }
  }, [employeeId]);

  useEffect(() => {
    setD(null);
    void load();
  }, [load, reloadKey]);

  useEffect(() => {
    if (!employeeId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.documentElement.classList.contains('form-modal-open')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [employeeId, onClose]);

  if (!employeeId || typeof document === 'undefined') return null;

  const open = d?.recommendations.find((r) => r.status === 'pending' || r.status === 'postponed') ?? null;
  const raise = d?.raise ?? null;
  const target: DecisionTarget | null =
    d && open
      ? {
          id: open.id,
          employeeName: d.name,
          percent: open.percent,
          currentSalary: d.baseSalary,
          recommendedSalary: open.recommendedSalary,
        }
      : null;

  return createPortal(
    <div className={rs.drawerRoot}>
      <div className={rs.drawerBackdrop} onClick={onClose} aria-hidden />
      <aside className={rs.drawer} style={{ width: 'min(620px, 100vw)' }} role="dialog" aria-modal="true" aria-label="Стаж сотрудника">
        <header className={rs.drawerHead}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 className={rs.drawerTitle}>{d ? d.name : 'Загрузка…'}</h2>
            {d ? (
              <div className={rs.muted} style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                {d.stage ? (
                  <span className={ts.pill} style={{ ['--pill-color' as string]: STAGE_COLORS[d.stage] }}>
                    {d.timeline.find((t) => t.current)?.title}
                  </span>
                ) : null}
                <span>таб. {d.tabNumber}</span>
                {d.position || d.division ? <span>{[d.position, d.division].filter(Boolean).join(' · ')}</span> : null}
              </div>
            ) : null}
          </div>
          {d ? (
            <Link href={`/employees/${d.id}`} className={rs.iconBtn} title="Карточка сотрудника">
              <i className="fas fa-id-card" aria-hidden />
            </Link>
          ) : null}
          <button type="button" className={rs.iconBtn} title="Закрыть" onClick={onClose}>
            <i className="fas fa-times" aria-hidden />
          </button>
        </header>

        <div className={rs.drawerBody}>
          {error ? <p className={rs.error}>{error}</p> : null}
          {d ? (
            <>
              <section className={rs.block}>
                <h3 className={rs.blockTitle}>Стаж</h3>
                <dl className={rs.kv}>
                  <dt>Дата приёма</dt>
                  <dd>{fmtDate(d.hiredAt)}</dd>
                  {d.dismissedAt ? (
                    <>
                      <dt>Дата увольнения</dt>
                      <dd>{fmtDate(d.dismissedAt)}</dd>
                    </>
                  ) : null}
                  <dt>Длительность</dt>
                  <dd>
                    <b>{d.durationLabel ?? '—'}</b>
                    {d.duration ? <span className={rs.muted}> · {d.duration.totalDays.toLocaleString('ru-RU')} дн.</span> : null}
                  </dd>
                  <dt>Текущий оклад</dt>
                  <dd>{fmtMoney(d.baseSalary)}</dd>
                  <dt>Последнее повышение</dt>
                  <dd>{d.lastRaiseAt ? fmtDate(d.lastRaiseAt) : 'не было'}</dd>
                </dl>
              </section>

              {d.timeline.length ? (
                <section className={rs.block}>
                  <h3 className={rs.blockTitle}>Жизнь в компании</h3>
                  <ol className={ts.timeline}>
                    {d.timeline.map((t) => (
                      <li
                        key={t.key}
                        className={`${ts.tlItem} ${t.reached ? ts.tlReached : ''} ${t.current ? ts.tlCurrent : ''}`}
                        style={{ ['--stage-color' as string]: t.color }}
                      >
                        <span className={ts.tlDot} />
                        <span>
                          <b>{t.title}</b> <span className={rs.muted}>· {t.label}</span>
                        </span>
                        <span className={ts.tlDate}>
                          {fmtDate(t.startsAt)}
                          {t.endsAt ? ` — ${fmtDate(t.endsAt)}` : ''}
                        </span>
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}

              {raise ? (
                <section className={rs.block}>
                  <h3 className={rs.blockTitle}>Рекомендация по окладу</h3>
                  <div className={ts.scoreBox}>
                    <div>
                      <b style={{ color: raise.band && !raise.lowData ? BAND_COLORS[raise.band] : undefined }}>{raise.score ?? '—'}</b>
                      Оценка{raise.lowData ? ' · мало данных' : raise.bandLabel ? ` · ${raise.bandLabel}` : ''}
                    </div>
                    <div>
                      <b>{raise.milestoneMonths ? monthsLabel(raise.milestoneMonths) : '—'}</b>
                      Рубеж стажа
                    </div>
                    <div>
                      <b>{raise.basePercent ? `${raise.basePercent}%` : '—'}</b>
                      Базовый процент
                    </div>
                  </div>
                  {raise.lowData ? (
                    <p className={ts.hint}>
                      Мало данных для оценки (нет задач Bitrix24 и отметок посещаемости) — применён нейтральный коэффициент.
                    </p>
                  ) : null}

                  {open ? (
                    <div className={ts.recBox}>
                      <div className={ts.recBig}>
                        <b>+{open.percent}%</b>
                        {open.recommendedSalary ? (
                          <span>
                            {fmtMoney(open.baseSalary)} → <b style={{ fontSize: 16 }}>{fmtMoney(open.recommendedSalary)}</b>
                          </span>
                        ) : (
                          <span className={rs.muted}>оклад не указан — сумму введёте при принятии</span>
                        )}
                        <span className={ts.pill} style={{ ['--pill-color' as string]: REC_STATUS_COLORS[open.status] }}>
                          {REC_STATUS_LABELS[open.status]}
                          {open.postponedUntil ? ` до ${fmtDate(open.postponedUntil)}` : ''}
                        </span>
                      </div>
                      {target && canWrite ? (
                        <div className={ts.actions}>
                          <button type="button" className={`${rs.btn} ${rs.btnSuccess} ${rs.btnSm}`} onClick={() => onDecide('accept', target)}>
                            <i className="fas fa-check" aria-hidden /> Принять
                          </button>
                          {open.status === 'pending' ? (
                            <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => onDecide('postpone', target)}>
                              <i className="far fa-clock" aria-hidden /> Отложить
                            </button>
                          ) : null}
                          <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => onDecide('reject', target)}>
                            <i className="fas fa-times" aria-hidden /> Отклонить
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : raise.eligible ? (
                    <p className={ts.hint}>
                      Рекомендуется +{raise.percent}%
                      {raise.recommendedSalary ? ` (${fmtMoney(raise.recommendedSalary)})` : ''}. Нажмите «Пересчитать» на вкладке
                      рекомендаций, чтобы создать её.
                    </p>
                  ) : (
                    <p className={ts.hint}>
                      {raise.reasonLabel ?? 'Рекомендации нет'}
                      {raise.nextReviewAt ? `. Следующий пересмотр: ${fmtDate(raise.nextReviewAt)}` : ''}
                    </p>
                  )}

                  <FactorBars factors={raise.factors} />
                  <p className={ts.hint}>
                    Оценка за последние {d.lookbackMonths} мес.
                    {d.attendance ? ` Отмечено дней: ${d.attendance.worked}, опозданий: ${d.attendance.late}.` : ''}
                  </p>
                </section>
              ) : null}

              <section className={rs.block}>
                <h3 className={rs.blockTitle}>Bitrix24</h3>
                {d.bitrix ? (
                  <dl className={rs.kv}>
                    <dt>Пользователь</dt>
                    <dd>
                      {d.bitrix.bitrixName ?? `#${d.bitrix.bitrixUserId}`}{' '}
                      <span className={rs.muted}>· {MATCHED_BY_LABELS[d.bitrix.matchedBy] ?? d.bitrix.matchedBy}</span>
                    </dd>
                    <dt>Задачи</dt>
                    <dd>
                      всего {d.bitrix.tasksTotal}, выполнено {d.bitrix.tasksDone}, в срок {d.bitrix.tasksDoneOnTime}, просрочено{' '}
                      {d.bitrix.tasksOverdue}
                    </dd>
                    <dt>Синхронизация</dt>
                    <dd>{d.bitrix.syncedAt ? fmtDateTimeTz(d.bitrix.syncedAt) : '—'}</dd>
                  </dl>
                ) : (
                  <p className={ts.hint}>
                    Не сопоставлен с пользователем Bitrix24. Сопоставление — во вкладке <Link href="/tenure?tab=settings">Настройки</Link>.
                  </p>
                )}
              </section>

              <section className={rs.block}>
                <h3 className={rs.blockTitle}>Изменения оплаты труда</h3>
                {d.wageChanges.length ? (
                  <table className={rs.table}>
                    <thead>
                      <tr>
                        <th>Дата</th>
                        <th className={rs.num}>Было</th>
                        <th className={rs.num}>Стало</th>
                        <th>Статус</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.wageChanges.map((w) => (
                        <tr key={w.id}>
                          <td>{fmtDate(w.effectiveAt)}</td>
                          <td className={rs.num}>{fmtMoney(w.oldAmount)}</td>
                          <td className={rs.num}>{fmtMoney(w.newAmount)}</td>
                          <td>{WAGE_STATUS_LABELS[w.status] ?? w.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className={ts.hint}>Изменений не было.</p>
                )}
                <Link href={`/catalog/wage-changes?employeeId=${d.id}`} className={rs.muted}>
                  Открыть в справочнике →
                </Link>
              </section>

              {d.recommendations.length ? (
                <section className={rs.block}>
                  <h3 className={rs.blockTitle}>История рекомендаций</h3>
                  <table className={rs.table}>
                    <thead>
                      <tr>
                        <th>Рубеж</th>
                        <th className={rs.num}>%</th>
                        <th className={rs.num}>Оклад</th>
                        <th>Статус</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.recommendations.map((r) => (
                        <tr key={r.id}>
                          <td>{monthsLabel(r.milestoneMonths)}</td>
                          <td className={rs.num}>+{r.percent}%</td>
                          <td className={rs.num}>{fmtMoney(r.recommendedSalary)}</td>
                          <td>
                            <span className={ts.pill} style={{ ['--pill-color' as string]: REC_STATUS_COLORS[r.status] }}>
                              {REC_STATUS_LABELS[r.status] ?? r.status}
                            </span>
                            {r.decidedBy ? <span className={ts.sub}>{r.decidedBy}</span> : null}
                            {r.note ? <span className={ts.sub}>{r.note}</span> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
