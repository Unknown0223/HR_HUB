'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import {
  BAND_COLORS,
  REC_STATUS_COLORS,
  REC_STATUS_LABELS,
  WAGE_STATUS_LABELS,
  fmtDate,
  fmtMoney,
  monthsLabel,
  type RecommendationRow,
} from '@/lib/tenure';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import rs from '../catalog/recruitment.module.css';
import type { DecisionMode, DecisionTarget } from './DecisionDialog';
import ts from './tenure.module.css';

const STATUS_TABS = ['pending', 'postponed', 'accepted', 'rejected', 'expired', 'all'] as const;

export function RecommendationsTab({
  reloadKey,
  canWrite,
  onDecide,
  onOpenEmployee,
  onChanged,
}: {
  reloadKey: number;
  canWrite: boolean;
  onDecide: (mode: DecisionMode, target: DecisionTarget) => void;
  onOpenEmployee: (id: string) => void;
  onChanged: (message: string) => void;
}) {
  const [status] = useUrlParam('rs', 'pending');
  const setParams = useSetUrlParams();
  const [items, setItems] = useState<RecommendationRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await apiFetch<{ counts: Record<string, number>; items: RecommendationRow[] }>(
        `/api/tenure/recommendations?status=${status}`,
      );
      setItems(r.items);
      setCounts(r.counts);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const recalc = async () => {
    setBusy(true);
    try {
      const r = await apiFetch<{ created: number; updated: number; expired: number }>('/api/tenure/recommendations/recalculate', {
        method: 'POST',
      });
      onChanged(`Пересчитано: новых ${r.created}, обновлено ${r.updated}, неактуальных ${r.expired}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <>
      <div className={rs.toolbar}>
        <div className={rs.tabs} role="tablist">
          {STATUS_TABS.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={status === s}
              className={status === s ? rs.tabActive : rs.tab}
              onClick={() => setParams({ rs: s === 'pending' ? '' : s })}
            >
              {s === 'all' ? 'Все' : REC_STATUS_LABELS[s]}
              <span className={rs.tabCount}>{s === 'all' ? total : (counts[s] ?? 0)}</span>
            </button>
          ))}
        </div>
        <span className={rs.spacer} />
        {canWrite ? (
          <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => void recalc()} disabled={busy}>
            <i className={`fas fa-sync-alt ${busy ? 'fa-spin' : ''}`} aria-hidden /> Пересчитать
          </button>
        ) : null}
      </div>

      <p className={ts.hint}>
        Рекомендация появляется, когда сотрудник достигает рубежа стажа (по умолчанию 1, 2, 3 года и далее каждый год), а с последнего
        повышения прошло достаточно времени. Процент зависит от оценки: задачи Bitrix24, опоздания и инциденты. Список
        пересчитывается каждое утро.
      </p>

      {error ? <p className={rs.error}>{error}</p> : null}
      {loading ? <p className={rs.muted}>Загрузка…</p> : null}

      {!loading && !items.length ? (
        <div className={`${rs.panel} ${rs.empty}`}>
          <i className="fas fa-hand-holding-usd" aria-hidden />
          {status === 'pending' ? 'Новых рекомендаций нет' : 'Ничего не найдено'}
        </div>
      ) : null}

      {items.length ? (
        <div className={`${rs.panel} ${ts.tableWrap}`}>
          <table className={rs.table}>
            <thead>
              <tr>
                <th>Сотрудник</th>
                <th>Стаж</th>
                <th>Рубеж</th>
                <th className={rs.num}>Оценка</th>
                <th className={rs.num}>Текущий оклад</th>
                <th className={rs.num}>Повышение</th>
                <th className={rs.num}>Новый оклад</th>
                <th>Статус</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((r) => {
                const band = r.factors?.band ?? null;
                const target: DecisionTarget = {
                  id: r.id,
                  employeeName: r.employee.name,
                  percent: r.percent,
                  currentSalary: r.employee.currentSalary,
                  recommendedSalary: r.recommendedSalary,
                };
                const open = r.status === 'pending' || r.status === 'postponed';
                return (
                  <tr key={r.id} onClick={() => onOpenEmployee(r.employee.id)}>
                    <td>
                      <span className={ts.who}>
                        <b>{r.employee.name}</b>
                        <span className={ts.sub}>
                          {r.employee.tabNumber}
                          {r.employee.position ? ` · ${r.employee.position}` : ''}
                          {r.employee.division ? ` · ${r.employee.division}` : ''}
                        </span>
                      </span>
                    </td>
                    <td className={ts.nowrap}>
                      {r.employee.durationLabel ?? '—'}
                      <span className={ts.sub}>с {fmtDate(r.employee.hiredAt)}</span>
                    </td>
                    <td className={ts.nowrap}>{monthsLabel(r.milestoneMonths)}</td>
                    <td className={rs.num}>
                      {r.score == null ? (
                        <span className={rs.muted}>—</span>
                      ) : r.factors?.lowData ? (
                        <span className={rs.muted} title="Мало данных: нет задач Bitrix24 и отметок посещаемости">
                          {r.score}*
                        </span>
                      ) : (
                        <b style={{ color: band ? BAND_COLORS[band] : undefined }}>{r.score}</b>
                      )}
                    </td>
                    <td className={rs.num}>{fmtMoney(r.employee.currentSalary)}</td>
                    <td className={rs.num}>
                      <span className={ts.up}>+{r.percent}%</span>
                      {r.basePercent !== r.percent ? <span className={ts.sub}>база {r.basePercent}%</span> : null}
                    </td>
                    <td className={rs.num}>
                      {r.wageChange?.newAmount ? fmtMoney(r.wageChange.newAmount) : fmtMoney(r.recommendedSalary)}
                    </td>
                    <td>
                      <span className={ts.pill} style={{ ['--pill-color' as string]: REC_STATUS_COLORS[r.status] }}>
                        {REC_STATUS_LABELS[r.status] ?? r.status}
                      </span>
                      {r.postponedUntil && r.status === 'postponed' ? (
                        <span className={ts.sub}>до {fmtDate(r.postponedUntil)}</span>
                      ) : null}
                      {r.wageChange ? (
                        <span className={ts.sub}>
                          <Link href={`/catalog/wage-changes?employeeId=${r.employee.id}`} onClick={(e) => e.stopPropagation()}>
                            {WAGE_STATUS_LABELS[r.wageChange.status] ?? r.wageChange.status} с {fmtDate(r.wageChange.effectiveAt)}
                          </Link>
                        </span>
                      ) : null}
                      {r.decidedBy ? <span className={ts.sub}>{r.decidedBy}</span> : null}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {open && canWrite ? (
                        <div className={ts.actions} style={{ flexWrap: 'nowrap' }}>
                          <button
                            type="button"
                            className={`${rs.btn} ${rs.btnSuccess} ${rs.btnSm}`}
                            onClick={() => onDecide('accept', target)}
                          >
                            Принять
                          </button>
                          {r.status === 'pending' ? (
                            <button
                              type="button"
                              className={`${rs.btn} ${rs.btnSm}`}
                              title="Отложить"
                              onClick={() => onDecide('postpone', target)}
                            >
                              <i className="far fa-clock" aria-hidden />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className={`${rs.btn} ${rs.btnSm}`}
                            title="Отклонить"
                            onClick={() => onDecide('reject', target)}
                          >
                            <i className="fas fa-times" aria-hidden />
                          </button>
                        </div>
                      ) : null}
                    </td>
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
