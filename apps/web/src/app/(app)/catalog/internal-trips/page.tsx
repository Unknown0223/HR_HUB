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
import { apiFetch, getSession } from '@/lib/api';
import { canMutateInternalTrips } from '@/lib/role-access';
import { downloadCsv } from '@/lib/csv';
import { prefsConfigFromColumns } from '@/lib/table-field-defs/from-columns';
import { InternalTripCreateModal } from './InternalTripCreateModal';
import styles from './page.module.css';
import shared from '../../../page-shared.module.css';

const FILTER_KEYS = ['status', 'q'] as const;

type Emp = {
  id: string;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  tabNumber?: string | null;
};

type Div = { id: string; name: string; code?: string } | null;
type Loc = { id: string; name: string; code?: string } | null;
type Pos = { id: string; name: string; code?: string } | null;

type Row = {
  id: string;
  title: string;
  requestStatus: string;
  status: string;
  visibility: string;
  note?: string | null;
  reviewNote?: string | null;
  startDate: string;
  endDate: string;
  requestDate?: string | null;
  createdAt: string;
  quantity?: number;
  amount?: string | number | null;
  accrualName?: string | null;
  employee: Emp;
  location?: Loc;
  recipientDivision?: Div;
  senderDivision?: Div;
  position?: Pos;
};

type Scope = 'to_me' | 'mine' | 'shared';

const internalTripPrefs = prefsConfigFromColumns({
  storageKey: 'hrhub.table.internal-trips.v1',
  title: 'Внутренние командировки',
  columns: [
    { key: 'createdAt', label: 'Дата создания' },
    { key: 'recipientDivision', label: 'Подразделение (получатель)' },
    { key: 'senderDivision', label: 'Подразделение (отправитель)' },
    { key: 'employee', label: 'Сотрудник' },
    { key: 'location', label: 'Локация' },
    { key: 'position', label: 'Позиция' },
    { key: 'startDate', label: 'Дата начала' },
    { key: 'endDate', label: 'Дата окончания' },
    { key: 'status', label: 'Статус' },
  ],
  defaultColumns: [
    'createdAt',
    'recipientDivision',
    'senderDivision',
    'employee',
    'location',
    'position',
    'startDate',
    'endDate',
    'status',
  ],
  defaultSearchKeys: ['employee', 'recipientDivision', 'senderDivision'],
  defaultSort: [{ key: 'createdAt', dir: 'desc' }],
});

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
  return d.toLocaleDateString('ru-RU');
}

function statusLabel(row: Row) {
  if (row.requestStatus === 'approved') return { text: 'Подтвержден', cls: styles.badgeOk };
  if (row.requestStatus === 'pending') return { text: 'В ожидании', cls: styles.badgePending };
  if (row.requestStatus === 'rejected') return { text: 'Отклонен', cls: styles.badgeBad };
  if (row.requestStatus === 'cancelled') return { text: 'Отменен', cls: styles.badgeMuted };
  if (row.requestStatus === 'draft') return { text: 'Черновик', cls: styles.badgeMuted };
  return { text: row.requestStatus, cls: styles.badgeMuted };
}

function tripCell(row: Row, key: string): string {
  switch (key) {
    case 'createdAt':
      return fmtDt(row.createdAt);
    case 'recipientDivision':
      return row.recipientDivision?.name || '';
    case 'senderDivision':
      return row.senderDivision?.name || '';
    case 'employee':
      return empName(row.employee);
    case 'location':
      return row.location?.name || '';
    case 'position':
      return row.position?.name || '';
    case 'startDate':
      return fmtDate(row.startDate);
    case 'endDate':
      return fmtDate(row.endDate);
    case 'status':
      return statusLabel(row).text;
    default:
      return '';
  }
}

function parseScope(raw: string | null): Scope {
  if (raw === 'mine') return 'mine';
  if (raw === 'shared' || raw === 'all') return 'shared';
  return 'to_me';
}

function InternalTripsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const scope = parseScope(searchParams.get('scope'));
  const filters = useFilterFromUrl([...FILTER_KEYS]);
  const prefs = useTablePrefs(internalTripPrefs);
  const canWrite = canMutateInternalTrips(getSession()?.user?.role);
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

  const visibleCols = prefs.columns.length
    ? prefs.columns
    : internalTripPrefs.defaultColumns;
  const colCount = (canWrite ? 1 : 0) + visibleCols.length;

  useEffect(() => {
    if (searchParams.get('create') === '1') setCreateOpen(true);
  }, [searchParams]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      qs.set('scope', scope);
      if (filters.status) qs.set('status', filters.status);
      if (filters.q) qs.set('q', filters.q);
      const data = await apiFetch<Row[]>(`/api/hr/internal-trips?${qs}`);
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
      [
        empName(r.employee),
        r.recipientDivision?.name,
        r.senderDivision?.name,
        r.location?.name,
        r.position?.name,
        r.note,
        r.requestStatus,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [rows, search]);

  const displayRows = useMemo(
    () => prefs.applySortToRows(filtered, tripCell),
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
      await apiFetch(`/api/hr/internal-trips/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/hr/internal-trips/${id}/cancel`, { method: 'POST' });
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
      const result = await apiFetch<{ ok: number; total: number }>(
        '/api/hr/internal-trips/bulk-action',
        {
          method: 'POST',
          body: JSON.stringify({ ids: selectedIds, action: act }),
        },
      );
      setChecked(new Set());
      setExpandedId(null);
      await load();
      setInfo(`Обработано: ${result.ok} / ${result.total}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка групповой обработки');
    } finally {
      setBusy(false);
    }
  }

  function setScope(next: Scope) {
    const p = new URLSearchParams(searchParams.toString());
    if (next === 'to_me') p.delete('scope');
    else p.set('scope', next);
    router.push(`/catalog/internal-trips?${p}`);
  }

  const showCreate = scope === 'mine';

  function exportCsv() {
    downloadCsv(
      `internal-trips-${new Date().toISOString().slice(0, 10)}.csv`,
      displayRows.map((r) => {
        const obj: Record<string, string> = {};
        for (const k of visibleCols) obj[prefs.labelOf(k)] = tripCell(r, k);
        return obj;
      }),
    );
  }

  return (
    <div className={styles.wrap}>
      <TablePrefsModals prefs={prefs} />
      <PageSubnav groupKey="internal-trips" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeTransfer}`}>
          <i className="fas fa-route" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Внутренние командировки</h1>
          <p className={shared.pageSubtitle}>
            Заявки на временный перевод сотрудников между подразделениями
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
          {canWrite && showCreate ? (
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
              className={scope === 'to_me' ? styles.scopeActive : styles.scopeTab}
              onClick={() => setScope('to_me')}
            >
              Запросы мне
            </button>
            <button
              type="button"
              className={scope === 'mine' ? styles.scopeActive : styles.scopeTab}
              onClick={() => setScope('mine')}
            >
              Мои запросы
            </button>
            <button
              type="button"
              className={scope === 'shared' ? styles.scopeActive : styles.scopeTab}
              onClick={() => setScope('shared')}
            >
              Общие запросы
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
            {displayRows.length} / {rows.length}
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
                  <td colSpan={colCount} className={styles.empty}>
                    {canWrite && showCreate ? 'Нет данных — нажмите «Создать»' : 'Нет данных'}
                  </td>
                </tr>
              ) : (
                displayRows.map((row) => {
                  const st = statusLabel(row);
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
                                {empName(row.employee)}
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
                          return <td key={key}>{tripCell(row, key) || '—'}</td>;
                        })}
                      </tr>
                      {expanded ? (
                        <tr className={styles.actionsRow}>
                          <td colSpan={colCount}>
                            <div className={styles.rowActions}>
                              <Link href={`/catalog/internal-trips/${row.id}`}>
                                <i className="fas fa-eye" aria-hidden />
                                Открыть
                              </Link>
                              {canWrite && row.requestStatus === 'pending' ? (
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
                                  <button
                                    type="button"
                                    className={styles.danger}
                                    disabled={busy}
                                    onClick={() => void cancel(row.id)}
                                  >
                                    <i className="fas fa-ban" aria-hidden />
                                    Отменить
                                  </button>
                                </>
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

      <InternalTripCreateModal
        open={canWrite && createOpen}
        onClose={() => {
          setCreateOpen(false);
          if (searchParams.get('create') === '1') {
            const p = new URLSearchParams(searchParams.toString());
            p.delete('create');
            const qs = p.toString();
            router.replace(
              qs ? `/catalog/internal-trips?${qs}` : '/catalog/internal-trips',
            );
          }
        }}
        onCreated={(id) => {
          setCreateOpen(false);
          void load();
          router.push(`/catalog/internal-trips/${id}`);
        }}
      />
    </div>
  );
}

export default function InternalTripsPage() {
  return (
    <Suspense fallback={<p className={shared.muted}>Загрузка…</p>}>
      <InternalTripsInner />
    </Suspense>
  );
}
