'use client';
import { confirm } from '@/lib/dialogs';

import { Fragment, Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { FilterPanel, useFilterFromUrl } from '@/components/FilterPanel';
import { PageSubnav } from '@/components/PageSubnav';
import {
  TablePrefsMenuButton,
  TablePrefsModals,
  useTablePrefs,
} from '@/components/table-prefs';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateLocationRequests } from '@/lib/role-access';
import type { ColumnDef } from '@/lib/catalog-columns';
import { downloadCsv } from '@/lib/csv';
import { prefsConfigFromColumns } from '@/lib/table-field-defs/from-columns';
import {
  LocationRequestFormModal,
  type LocationKind,
  type LocationRequestFormValues,
} from './LocationRequestFormModal';
import styles from './page.module.css';
import shared from '../../../page-shared.module.css';

const FILTER_KEYS = ['status', 'q'] as const;

const LOCATION_REQ_COLUMNS: ColumnDef[] = [
  { key: 'employee', label: 'Сотрудник' },
  { key: 'requestDate', label: 'Дата запроса' },
  { key: 'location', label: 'Локация' },
  { key: 'time', label: 'Время' },
  { key: 'note', label: 'Примечание' },
  { key: 'managerNote', label: 'Примечание руководителя' },
  { key: 'status', label: 'Статус' },
];

const locationReqPrefsCfg = prefsConfigFromColumns({
  storageKey: 'hrhub.table.location-requests.v1',
  title: 'Запросы на локацию',
  columns: LOCATION_REQ_COLUMNS,
  defaultColumns: LOCATION_REQ_COLUMNS.map((c) => c.key),
  defaultSearchKeys: ['employee', 'location', 'note', 'status'],
  defaultSort: [{ key: 'requestDate', dir: 'desc' }],
});

type Emp = {
  id: string;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  tabNumber?: string | null;
};

type Row = {
  id: string;
  status: string;
  title: string;
  type: string;
  visibility?: string;
  createdAt: string;
  reviewNote?: string | null;
  payload?: Record<string, unknown> | null;
  employee: Emp;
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

function payloadOf(row: Row) {
  return (row.payload || {}) as Record<string, unknown>;
}

function locationOf(row: Row) {
  const p = payloadOf(row);
  return (typeof p.locationName === 'string' && p.locationName) || '—';
}

function timeLabel(row: Row) {
  const p = payloadOf(row);
  const kind = String(p.requestKind || '');
  const start = String(p.startDate || p.requestDate || '');
  const end = String(p.endDate || p.requestDate || start);
  const st = typeof p.startTime === 'string' ? p.startTime : '';
  const et = typeof p.endTime === 'string' ? p.endTime : '';

  if (kind === 'part_day' || (st && et)) {
    return `${fmtDate(start)} ${st}${st && et ? `-${et}` : et}`.trim();
  }
  if (kind === 'full_day' || (start && start === end)) {
    return `${fmtDate(start)} (полный день)`;
  }
  if (start && end && start !== end) {
    return `${fmtDate(start)} - ${fmtDate(end)}`;
  }
  return fmtDate(start);
}

function noteOf(row: Row) {
  const p = payloadOf(row);
  return (typeof p.note === 'string' && p.note) || '—';
}

function managerNoteOf(row: Row) {
  if (!row.reviewNote) return '—';
  // strip internal audit tags
  return row.reviewNote.replace(/\[[^\]]+\]/g, '').trim() || '—';
}

function statusLabel(status: string) {
  if (status === 'approved') return { text: 'Подтвержден', cls: styles.badgeOk };
  if (status === 'pending') return { text: 'В ожидании', cls: styles.badgePending };
  if (status === 'rejected') return { text: 'Отклонен', cls: styles.badgeBad };
  if (status === 'cancelled') return { text: 'Отменен', cls: styles.badgeMuted };
  if (status === 'draft') return { text: 'Черновик', cls: styles.badgeMuted };
  return { text: status, cls: styles.badgeMuted };
}

function toFormValues(row: Row): LocationRequestFormValues {
  const p = payloadOf(row);
  const kind = (String(p.requestKind || 'full_day') as LocationKind) || 'full_day';
  return {
    employeeId: row.employee.id,
    locationId: String(p.locationId || ''),
    locationName: typeof p.locationName === 'string' ? p.locationName : undefined,
    requestKind: kind,
    requestDate: String(p.requestDate || p.startDate || '').slice(0, 10),
    startDate: String(p.startDate || p.requestDate || '').slice(0, 10),
    endDate: String(p.endDate || p.startDate || p.requestDate || '').slice(0, 10),
    startTime: typeof p.startTime === 'string' ? p.startTime : '09:00',
    endTime: typeof p.endTime === 'string' ? p.endTime : '18:00',
    note: typeof p.note === 'string' ? p.note : '',
  };
}

function cellOf(row: Row, key: string): string {
  switch (key) {
    case 'employee':
      return empName(row.employee);
    case 'requestDate':
      return fmtDt(row.createdAt);
    case 'location':
      return locationOf(row);
    case 'time':
      return timeLabel(row);
    case 'note':
      return noteOf(row);
    case 'managerNote':
      return managerNoteOf(row);
    case 'status':
      return statusLabel(row.status).text;
    default:
      return '';
  }
}

function LocationRequestsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const scope = searchParams.get('scope') === 'available' ? 'available' : 'mine';
  const filters = useFilterFromUrl([...FILTER_KEYS]);
  const prefs = useTablePrefs(locationReqPrefsCfg);
  const canWrite = canMutateLocationRequests(getSession()?.user?.role);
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
  const [editRow, setEditRow] = useState<Row | null>(null);

  useEffect(() => {
    if (searchParams.get('create') === '1') setCreateOpen(true);
  }, [searchParams]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      qs.set('type', 'location');
      qs.set('scope', scope);
      if (filters.status) qs.set('status', filters.status);
      if (filters.q) qs.set('q', filters.q);
      const data = await apiFetch<Row[]>(`/api/hr/requests?${qs}`);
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
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [empName(r.employee), locationOf(r), noteOf(r), r.status, r.title]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [rows, search]);

  const scopeKeys =
    scope === 'available'
      ? ['employee', 'requestDate', 'location', 'time', 'note', 'status']
      : ['requestDate', 'location', 'time', 'note', 'managerNote', 'status'];
  const visibleCols = (prefs.columns.length
    ? prefs.columns
    : locationReqPrefsCfg.defaultColumns
  ).filter((k) => scopeKeys.includes(k));
  const colCount = (canWrite ? 1 : 0) + visibleCols.length;

  const displayRows = useMemo(
    () => prefs.applySortToRows(filtered, cellOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, prefs.state.sort],
  );

  const allFilteredChecked =
    displayRows.length > 0 && displayRows.every((r) => checked.has(r.id));
  const someFilteredChecked = displayRows.some((r) => checked.has(r.id));
  const selectedIds = useMemo(() => [...checked], [checked]);

  function toggleAll() {
    if (allFilteredChecked) {
      setChecked((prev) => {
        const next = new Set(prev);
        displayRows.forEach((r) => next.delete(r.id));
        return next;
      });
    } else {
      setChecked((prev) => {
        const next = new Set(prev);
        displayRows.forEach((r) => next.add(r.id));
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

  async function review(id: string, status: 'approved' | 'rejected') {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/hr/requests/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!(await confirm('Удалить запрос?'))) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/hr/requests/${id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  }

  async function bulkAction(act: string, label: string) {
    if (!selectedIds.length) return;
    if (!(await confirm(`${label} выбранные (${selectedIds.length})?`))) return;
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const result = await apiFetch<{ ok: number; skipped: number }>(
        '/api/hr/requests/bulk-action',
        {
          method: 'POST',
          body: JSON.stringify({ ids: selectedIds, action: act }),
        },
      );
      setChecked(new Set());
      await load();
      setInfo(`Обработано: ${result.ok}${result.skipped ? `, пропущено: ${result.skipped}` : ''}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка групповой обработки');
    } finally {
      setBusy(false);
    }
  }

  function setScope(next: 'mine' | 'available') {
    const p = new URLSearchParams(searchParams.toString());
    if (next === 'mine') p.delete('scope');
    else p.set('scope', 'available');
    router.push(`/catalog/location-requests?${p}`);
  }

  function exportCsv() {
    downloadCsv(
      `location-requests-${new Date().toISOString().slice(0, 10)}.csv`,
      displayRows.map((r) => {
        const obj: Record<string, string> = {};
        for (const k of visibleCols) obj[prefs.labelOf(k)] = cellOf(r, k);
        return obj;
      }),
    );
  }

  return (
    <div className={styles.wrap}>
      <TablePrefsModals prefs={prefs} />
      <PageSubnav groupKey="location-requests" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeRequest}`}>
          <i className="fas fa-map-marker-alt" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Запросы на локацию</h1>
          <p className={shared.pageSubtitle}>
            Согласование заявок на работу с другой локации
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
          <TablePrefsMenuButton prefs={prefs} onExport={exportCsv} />
        </div>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}
      {info ? <p className={styles.info}>{info}</p> : null}

      {canWrite && selectedIds.length > 0 ? (
        <div className={styles.bulkBar}>
          <span className={styles.bulkMeta}>
            Выбрано: <strong>{selectedIds.length}</strong>
          </span>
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
            className={`${styles.bulkBtn} ${styles.bulkDanger}`}
            disabled={busy}
            onClick={() => void bulkAction('reject', 'Отклонить')}
          >
            <i className="fas fa-times" aria-hidden />
            Отклонить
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
                    disabled={!displayRows.length}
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
              {loading ? (
                <tr>
                  <td colSpan={colCount} className={styles.empty}>
                    Загрузка…
                  </td>
                </tr>
              ) : displayRows.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className={styles.empty}>{canWrite ? 'Нет данных — нажмите «Создать»' : 'Нет данных'}</td>
                </tr>
              ) : (
                displayRows.map((row) => {
                  const st = statusLabel(row.status);
                  const isChecked = checked.has(row.id);
                  const expanded = expandedId === row.id;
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
                          if (key === 'employee') {
                            return (
                              <td key={key} className={styles.empName}>
                                {cellOf(row, key) || '—'}
                              </td>
                            );
                          }
                          if (key === 'status') {
                            return (
                              <td key={key}>
                                <span className={st.cls}>{st.text}</span>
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
                              {canWrite &&
                              (row.status === 'pending' ||
                                row.status === 'draft' ||
                                row.status === 'rejected') ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setEditRow(row)}
                                >
                                  <i className="fas fa-pen" aria-hidden />
                                  Изменить
                                </button>
                              ) : null}
                              {canWrite && row.status === 'pending' ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void review(row.id, 'approved')}
                                  >
                                    <i className="fas fa-check" aria-hidden />
                                    Подтвердить
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void review(row.id, 'rejected')}
                                  >
                                    <i className="fas fa-times" aria-hidden />
                                    Отклонить
                                  </button>
                                </>
                              ) : null}
                              {canWrite ? (
                                <button
                                  type="button"
                                  className={styles.danger}
                                  disabled={busy}
                                  onClick={() => void remove(row.id)}
                                >
                                  <i className="fas fa-trash" aria-hidden />
                                  Удалить
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <LocationRequestFormModal
        open={canWrite && createOpen}
        mode={scope === 'mine' ? 'personal' : 'manager'}
        onClose={() => {
          setCreateOpen(false);
          if (searchParams.get('create') === '1') {
            const p = new URLSearchParams(searchParams.toString());
            p.delete('create');
            const qs = p.toString();
            router.replace(
              qs ? `/catalog/location-requests?${qs}` : '/catalog/location-requests',
            );
          }
        }}
        onSaved={() => {
          setCreateOpen(false);
          void load();
        }}
      />

      <LocationRequestFormModal
        open={canWrite && Boolean(editRow)}
        mode={scope === 'mine' ? 'personal' : 'manager'}
        editId={editRow?.id}
        initial={editRow ? toFormValues(editRow) : null}
        onClose={() => setEditRow(null)}
        onSaved={() => {
          setEditRow(null);
          void load();
        }}
      />
    </div>
  );
}

export default function LocationRequestsPage() {
  return (
    <Suspense fallback={<p className={shared.muted}>Загрузка…</p>}>
      <LocationRequestsInner />
    </Suspense>
  );
}
