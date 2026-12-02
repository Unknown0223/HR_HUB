'use client';
import { confirm } from '@/lib/dialogs';

import Link from 'next/link';
import { Fragment, Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { FilterPanel, useFilterFromUrl } from '@/components/FilterPanel';
import { PageSubnav } from '@/components/PageSubnav';
import {
  TablePrefsMenuButton,
  TablePrefsModals,
  useTablePrefs,
} from '@/components/table-prefs';
import { absenceRequestsPrefs } from '@/lib/table-field-defs/absence-requests';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateAbsenceRequests } from '@/lib/role-access';
import { AbsenceRequestCreateModal } from './AbsenceRequestCreateModal';
import styles from './page.module.css';
import shared from '../../../page-shared.module.css';

const FILTER_KEYS = ['status', 'q'] as const;

type Emp = {
  id: string;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  tabNumber?: string | null;
  division?: { name?: string | null } | null;
  position?: { name?: string | null } | null;
};

type Row = {
  id: string;
  status: string;
  note?: string | null;
  managerNote?: string | null;
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  createdAt: string;
  updatedAt?: string;
  employee: Emp;
  absenceType: { id: string; name: string };
  meta?: Record<string, unknown> | null;
};

function empName(e: Emp) {
  return [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ').toUpperCase();
}

function fmtDt(iso?: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU');
}

function fmtDate(iso?: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}

function timeLabel(row: Row) {
  const meta = row.meta || {};
  const kind = String(meta.requestKind || '');
  const start = row.startDate;
  const end = row.endDate;
  const st = row.startTime || (typeof meta.startTime === 'string' ? meta.startTime : '');
  const et = row.endTime || (typeof meta.endTime === 'string' ? meta.endTime : '');
  const daySpan =
    Math.floor((new Date(end).getTime() - new Date(start).getTime()) / 86400000) + 1;

  if (kind === 'part_day' || (st && et && daySpan <= 1)) {
    return `${fmtDate(start)} ${st || ''}${st && et ? `-${et}` : et || ''}`.trim();
  }
  if (kind === 'full_day' || daySpan === 1) {
    return `${fmtDate(start)} (Полный день)`;
  }
  return `${fmtDate(start)} - ${fmtDate(end)} (${daySpan} дн.)`;
}

function statusLabel(row: Row) {
  const meta = row.meta || {};
  if (meta.completed) return { text: 'Завершён', cls: styles.badgeDone };
  if (row.status === 'approved') return { text: 'Подтвержден', cls: styles.badgeOk };
  if (row.status === 'pending') return { text: 'В ожидании', cls: styles.badgePending };
  if (row.status === 'rejected') return { text: 'Отклонен', cls: styles.badgeBad };
  if (row.status === 'cancelled') return { text: 'Отменен', cls: styles.badgeMuted };
  if (row.status === 'draft') return { text: 'Черновик', cls: styles.badgeMuted };
  return { text: row.status, cls: styles.badgeMuted };
}

function cellOf(row: Row, key: string): string {
  const meta = row.meta || {};
  switch (key) {
    case 'staff_name':
      return empName(row.employee);
    case 'request_date':
      return fmtDt(row.createdAt);
    case 'request_kind_name':
      return row.absenceType?.name || '';
    case 'request_time':
      return timeLabel(row);
    case 'note':
      return row.note || '';
    case 'manager_note':
      return row.managerNote || '';
    case 'status_name':
      return statusLabel(row).text;
    case 'division_name':
      return row.employee?.division?.name || String(meta.divisionName || '');
    case 'job_name':
      return row.employee?.position?.name || String(meta.jobName || '');
    case 'request_type_name':
      return String(meta.requestKind || meta.requestTypeName || '');
    case 'begin_time':
      return row.startTime || String(meta.startTime || '') || fmtDate(row.startDate);
    case 'end_time':
      return row.endTime || String(meta.endTime || '') || fmtDate(row.endDate);
    case 'approved_by_name':
      return String(meta.approvedByName || '');
    case 'completed_by_name':
      return String(meta.completedByName || '');
    case 'created_by_name':
      return String(meta.createdByName || '');
    case 'created_on':
      return fmtDt(row.createdAt);
    case 'modified_by_name':
      return String(meta.modifiedByName || '');
    case 'modified_on':
      return fmtDt(row.updatedAt || null);
    case 'access_level_name':
      return String(meta.accessLevelName || '');
    case 'accrual_kind_name':
      return String(meta.accrualKindName || '');
    case 'barcode':
      return String(meta.barcode || row.id.slice(0, 8));
    case 'request_id':
      return row.id;
    default:
      return '';
  }
}

function AbsenceRequestsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const scope = searchParams.get('scope') === 'mine' ? 'mine' : 'available';
  const filters = useFilterFromUrl([...FILTER_KEYS]);
  const prefs = useTablePrefs(absenceRequestsPrefs(scope));
  const canWrite = canMutateAbsenceRequests(getSession()?.user?.role);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(filters.q || '');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(
    () => searchParams.get('create') === '1',
  );

  useEffect(() => {
    if (searchParams.get('create') === '1') setCreateOpen(true);
  }, [searchParams]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      qs.set('scope', scope === 'mine' ? 'mine' : 'available');
      if (filters.status) qs.set('status', filters.status);
      if (filters.q) qs.set('q', filters.q);
      const data = await apiFetch<Row[]>(`/api/hr/absences?${qs}`);
      setRows(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setChecked(new Set());
    setExpandedId(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, filters.status, filters.q]);

  const filtered = useMemo(() => {
    const matched = rows.filter((r) => prefs.matchesSearch(r, search, cellOf));
    return prefs.applySortToRows(matched, cellOf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefs methods stable enough via state
  }, [rows, search, prefs.state.columns, prefs.state.searchKeys, prefs.state.sort]);

  const visibleCols = prefs.columns.length
    ? prefs.columns
    : absenceRequestsPrefs(scope).defaultColumns;
  const colCount = (canWrite ? 1 : 0) + visibleCols.length;

  function exportExcel() {
    const head = visibleCols.map((k) => prefs.labelOf(k));
    const lines = filtered.map((r) =>
      visibleCols
        .map((k) => {
          if (k === 'status_name') {
            const st = statusLabel(r);
            return `"${st.text.replace(/"/g, '""')}"`;
          }
          return `"${String(cellOf(r, k) || '—').replace(/"/g, '""')}"`;
        })
        .join(';'),
    );
    const csv = `\uFEFF${[head.join(';'), ...lines].join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `absence-requests_${scope}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const allFilteredChecked =
    filtered.length > 0 && filtered.every((r) => checked.has(r.id));
  const someFilteredChecked = filtered.some((r) => checked.has(r.id));
  const selectedIds = useMemo(() => [...checked], [checked]);

  function toggleAll() {
    if (allFilteredChecked) {
      setChecked((prev) => {
        const next = new Set(prev);
        filtered.forEach((r) => next.delete(r.id));
        return next;
      });
    } else {
      setChecked((prev) => {
        const next = new Set(prev);
        filtered.forEach((r) => next.add(r.id));
        return next;
      });
    }
  }

  function toggleOne(id: string, e?: React.MouseEvent | React.ChangeEvent) {
    e?.stopPropagation();
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function action(id: string, act: string) {
    setBusy(true);
    setError('');
    try {
      if (act === 'approve' || act === 'reject') {
        await apiFetch(`/api/hr/absences/${id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ action: act }),
        });
      } else {
        await apiFetch(`/api/hr/absences/${id}/${act}`, { method: 'POST' });
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  }

  async function bulkAction(act: string, label: string) {
    if (!selectedIds.length) return;
    if (!(await confirm(`${label} выбранные запросы (${selectedIds.length})?`))) {
      return;
    }
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const result = await apiFetch<{
        ok: number;
        skipped: number;
        errors?: { id: string; message: string }[];
      }>('/api/hr/absences/bulk-action', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds, action: act }),
      });
      setChecked(new Set());
      setExpandedId(null);
      await load();
      if (result.skipped > 0) {
        const detail = (result.errors || [])
          .map((e) => e.message)
          .filter(Boolean)
          .slice(0, 3)
          .join('; ');
        setError(
          `Обработано: ${result.ok}, пропущено: ${result.skipped}${
            detail ? ` (${detail})` : ''
          }`,
        );
      } else {
        setInfo(`Обработано: ${result.ok}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка групповой обработки');
    } finally {
      setBusy(false);
    }
  }

  function setScope(next: 'mine' | 'available') {
    const p = new URLSearchParams(searchParams.toString());
    if (next === 'mine') p.set('scope', 'mine');
    else p.delete('scope');
    router.push(`/catalog/absence-requests?${p}`);
  }

  return (
    <div className={styles.wrap}>
      <PageSubnav groupKey="absence-requests" />
      <TablePrefsModals prefs={prefs} />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeAbsence}`}>
          <i className="fas fa-user-clock" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Запросы на отсутствие</h1>
          <p className={shared.pageSubtitle}>
            Согласование и обработка заявок сотрудников на отсутствие
          </p>
        </div>
        <div className={shared.pageHeaderActions}>
          <div className={styles.searchWrap}>
            <i className={`fas fa-search ${styles.searchIcon}`} aria-hidden />
            <input
              className={styles.search}
              placeholder="Поиск…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Поиск"
            />
          </div>
        </div>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.leftActions}>
          {canWrite ? (
            <button
              type="button"
              className={styles.createBtn}
              onClick={() => setCreateOpen(true)}
            >
              <i className="fas fa-plus" aria-hidden />
              Создать
            </button>
          ) : null}
          <div className={styles.scopeTabs}>
            <button
              type="button"
              className={scope === 'mine' ? styles.scopeActive : styles.scopeTab}
              onClick={() => setScope('mine')}
            >
              Мои
            </button>
            <button
              type="button"
              className={scope === 'available' ? styles.scopeActive : styles.scopeTab}
              onClick={() => setScope('available')}
            >
              Доступные
            </button>
          </div>
          <FilterPanel
            inline
            urlSync
            open={filtersOpen}
            onToggle={() => setFiltersOpen((v) => !v)}
            fields={[
              {
                type: 'select',
                key: 'status',
                label: 'Состояние',
                options: [
                  { value: 'pending', label: 'В ожидании' },
                  { value: 'approved', label: 'Подтвержден' },
                  { value: 'rejected', label: 'Отклонен' },
                  { value: 'cancelled', label: 'Отменен' },
                  { value: 'draft', label: 'Черновик' },
                ],
              },
                          ]}
          />
        </div>
        <div className={styles.rightTools}>
          <span className={styles.countBadge}>
            {filtered.length} / {rows.length}
          </span>
          <button
            type="button"
            className={
              filtersOpen ? `${styles.iconBtn} ${styles.iconBtnActive}` : styles.iconBtn
            }
            onClick={() => setFiltersOpen((v) => !v)}
            title="Фильтр"
            aria-label="Фильтр"
          >
            <i className="fas fa-filter" aria-hidden />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={loading}
            onClick={() => void load()}
            title="Обновить"
            aria-label="Обновить"
          >
            <i className="fas fa-sync-alt" aria-hidden />
          </button>
          <TablePrefsMenuButton prefs={prefs} onExport={exportExcel} />
        </div>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}
      {info ? <p className={styles.info}>{info}</p> : null}

      {canWrite && selectedIds.length > 0 ? (
        <div className={styles.bulkBar}>
          <span className={styles.bulkMeta}>
            Выбрано: <strong>{selectedIds.length}</strong>
          </span>
          {scope === 'available' ? (
            <>
              <button
                type="button"
                className={`${styles.bulkBtn} ${styles.bulkOk}`}
                disabled={busy}
                onClick={() => void bulkAction('approve', 'Подтвердить')}
              >
                <i className="fas fa-check" aria-hidden />
                Подтвердить
              </button>
              <button
                type="button"
                className={styles.bulkBtn}
                disabled={busy}
                onClick={() => void bulkAction('complete', 'Завершить')}
              >
                <i className="fas fa-flag-checkered" aria-hidden />
                Завершить
              </button>
              <button
                type="button"
                className={styles.bulkBtn}
                disabled={busy}
                onClick={() => void bulkAction('restore', 'Восстановить')}
              >
                <i className="fas fa-undo" aria-hidden />
                Восстановить
              </button>
            </>
          ) : null}
          <button
            type="button"
            className={styles.bulkBtn}
            disabled={busy}
            onClick={() => void bulkAction('cancel', 'Отменить')}
          >
            <i className="fas fa-ban" aria-hidden />
            Отменить
          </button>
          <button
            type="button"
            className={`${styles.bulkBtn} ${styles.bulkDanger}`}
            disabled={busy}
            onClick={() => void bulkAction('delete', 'Удалить')}
          >
            <i className="fas fa-trash" aria-hidden />
            Удалить
          </button>
          <button
            type="button"
            className={styles.bulkGhost}
            disabled={busy}
            onClick={() => setChecked(new Set())}
          >
            Снять выделение
          </button>
        </div>
      ) : null}

      <div className={styles.tableWrap}>
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                {canWrite ? (
                  <th className={styles.checkCol}>
                    <input
                      type="checkbox"
                      checked={allFilteredChecked}
                      ref={(el) => {
                        if (el)
                          el.indeterminate = someFilteredChecked && !allFilteredChecked;
                      }}
                      onChange={toggleAll}
                      disabled={!filtered.length}
                      title="Выбрать все"
                      aria-label="Выбрать все"
                    />
                  </th>
                ) : null}
                {visibleCols.map((key) => (
                  <th key={key}>{prefs.labelOf(key)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading && !filtered.length ? (
                <tr>
                  <td colSpan={colCount} className={styles.empty}>
                    Загрузка…
                  </td>
                </tr>
              ) : null}
              {!loading && !filtered.length ? (
                <tr>
                  <td colSpan={colCount} className={styles.empty}>
                    {canWrite ? 'Нет данных — нажмите «Создать»' : 'Нет данных'}
                  </td>
                </tr>
              ) : null}
              {filtered.map((row) => {
                const expanded = expandedId === row.id;
                const isChecked = checked.has(row.id);
                const st = statusLabel(row);
                return (
                  <Fragment key={row.id}>
                    <tr
                      className={
                        expanded || isChecked ? styles.rowSelected : undefined
                      }
                      onClick={() => setExpandedId(expanded ? null : row.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      {canWrite ? (
                        <td className={styles.checkCol}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => toggleOne(row.id, e)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Выбрать ${empName(row.employee)}`}
                          />
                        </td>
                      ) : null}
                      {visibleCols.map((key) => {
                        if (key === 'status_name') {
                          return (
                            <td key={key}>
                              <span className={st.cls}>{st.text}</span>
                            </td>
                          );
                        }
                        if (key === 'staff_name') {
                          return (
                            <td key={key} className={styles.empName}>
                              {cellOf(row, key) || '—'}
                            </td>
                          );
                        }
                        return <td key={key}>{cellOf(row, key) || '—'}</td>;
                      })}
                    </tr>
                    {expanded ? (
                      <tr className={styles.actionsRow}>
                        <td colSpan={colCount}>
                          <div className={styles.rowActions}>
                            <Link href={`/catalog/absence-requests/${row.id}`}>
                              <i className="fas fa-eye" aria-hidden />
                              Просмотреть
                            </Link>
                            {canWrite && scope === 'available' ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void action(row.id, 'approve')}
                                >
                                  <i className="fas fa-check" aria-hidden />
                                  Подтвердить
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void action(row.id, 'complete')}
                                >
                                  <i className="fas fa-flag-checkered" aria-hidden />
                                  Завершить
                                </button>
                                <button
                                  type="button"
                                  className={styles.danger}
                                  disabled={busy}
                                  onClick={() => void action(row.id, 'cancel')}
                                >
                                  <i className="fas fa-ban" aria-hidden />
                                  Отменить
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void action(row.id, 'restore')}
                                >
                                  <i className="fas fa-undo" aria-hidden />
                                  Восстановить
                                </button>
                              </>
                            ) : null}
                            {canWrite && scope !== 'available' ? (
                              <button
                                type="button"
                                className={styles.danger}
                                disabled={busy}
                                onClick={() => void action(row.id, 'cancel')}
                              >
                                <i className="fas fa-ban" aria-hidden />
                                Отменить
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <AbsenceRequestCreateModal
        open={canWrite && createOpen}
        onClose={() => {
          setCreateOpen(false);
          if (searchParams.get('create') === '1') {
            const p = new URLSearchParams(searchParams.toString());
            p.delete('create');
            const qs = p.toString();
            router.replace(
              qs
                ? `/catalog/absence-requests?${qs}`
                : '/catalog/absence-requests',
            );
          }
        }}
        onCreated={() => {
          void load();
        }}
      />
    </div>
  );
}

export default function AbsenceRequestsPage() {
  return (
    <Suspense fallback={<p className={shared.muted}>Загрузка…</p>}>
      <AbsenceRequestsInner />
    </Suspense>
  );
}
