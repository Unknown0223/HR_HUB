'use client';

import { confirm } from '@/lib/dialogs';

import { Fragment, Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FilterPanel, useFilterFromUrl } from '@/components/FilterPanel';
import { FormModal } from '@/components/FormModal';
import { ListBulkBar, togglePage, toggleSelect } from '@/components/ListBulkBar';
import { PageSubnav } from '@/components/PageSubnav';
import {
  TablePrefsMenuButton,
  TablePrefsModals,
  useTablePrefs,
} from '@/components/table-prefs';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateAbsenceTypes } from '@/lib/role-access';
import type { ColumnDef } from '@/lib/catalog-columns';
import { downloadCsv } from '@/lib/csv';
import { prefsConfigFromColumns } from '@/lib/table-field-defs/from-columns';
import { AbsenceTypeFormModal } from './AbsenceTypeFormModal';
import styles from './page.module.css';
import shared from '../../../page-shared.module.css';
import { AbsenceTypeForm } from './AbsenceTypeForm';

type TimeTypeRef = { id: string; code: string; name: string };

type AbsenceTypeRow = {
  id: string;
  code: string;
  name: string;
  calcKind: string;
  description?: string | null;
  accrualName?: string | null;
  timeTypeId?: string | null;
  paid: boolean;
  isActive: boolean;
  isAnnual?: boolean;
  requestTimeLimit?: boolean;
  allowEmployeeRequest?: boolean;
  trackUnusedTime?: boolean;
  carryoverPolicy?: string | null;
  timeType?: TimeTypeRef | null;
};

type FlagField =
  | 'isAnnual'
  | 'requestTimeLimit'
  | 'allowEmployeeRequest'
  | 'trackUnusedTime';

const FILTER_KEYS = ['q', 'status'] as const;

const ABSENCE_TYPE_COLUMNS: ColumnDef[] = [
  { key: 'name', label: 'Название' },
  { key: 'timeType', label: 'Вид времени' },
  { key: 'isAnnual', label: 'Ежегодный' },
  { key: 'requestTimeLimit', label: 'Огр. запроса' },
  { key: 'allowEmployeeRequest', label: 'Разрешить запрос' },
  { key: 'trackUnusedTime', label: 'Неисп. время' },
  { key: 'carryoverPolicy', label: 'Политика переноса' },
  { key: 'isActive', label: 'Статус' },
];

const absenceTypePrefs = prefsConfigFromColumns({
  storageKey: 'hrhub.table.absence-types.v1',
  title: 'Виды отсутствий',
  columns: ABSENCE_TYPE_COLUMNS,
  defaultColumns: ABSENCE_TYPE_COLUMNS.map((c) => c.key),
  defaultSearchKeys: ['name', 'timeType'],
  defaultSort: [{ key: 'name', dir: 'asc' }],
});

function yesNo(v?: boolean | null) {
  if (v == null) return '—';
  return v ? 'Да' : 'Нет';
}

function FlagSwitch({
  checked,
  onChange,
  title,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={styles.flagSwitch}
      title={title}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className={styles.flagTrack} />
      <span className={styles.flagHint}>{checked ? 'Да' : 'Нет'}</span>
    </label>
  );
}

function calcLabel(kind?: string | null) {
  return kind === 'one_time' ? 'Разовый' : 'Годовой';
}

function cellOf(row: AbsenceTypeRow, key: string): string {
  switch (key) {
    case 'name':
      return row.name || '';
    case 'timeType':
      return row.timeType?.name || '';
    case 'isAnnual':
      return yesNo(row.isAnnual ?? row.calcKind === 'annual');
    case 'requestTimeLimit':
      return row.requestTimeLimit ? 'Да' : 'Нет';
    case 'allowEmployeeRequest':
      return yesNo(row.allowEmployeeRequest ?? true);
    case 'trackUnusedTime':
      return yesNo(row.trackUnusedTime);
    case 'carryoverPolicy':
      return row.carryoverPolicy || '';
    case 'isActive':
      return row.isActive ? 'Активный' : 'Неактивный';
    default:
      return '';
  }
}

function AbsenceTypesPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const filters = useFilterFromUrl([...FILTER_KEYS]);
  const prefs = useTablePrefs(absenceTypePrefs);
  const canWrite = canMutateAbsenceTypes(getSession()?.user?.role);
  const q = filters.q;
  const statusFilter = filters.status;

  const [rows, setRows] = useState<AbsenceTypeRow[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(Boolean(q || statusFilter));
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [searchDraft, setSearchDraft] = useState(q);
  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  const visibleCols = prefs.columns.length
    ? prefs.columns
    : absenceTypePrefs.defaultColumns;
  const colCount = (canWrite ? 1 : 0) + visibleCols.length;

  const filtered = useMemo(() => {
    let list = rows;
    const qq = q.trim().toLowerCase();
    if (qq) {
      list = list.filter((r) => {
        const blob = [
          r.name,
          r.code,
          r.description,
          r.accrualName,
          r.timeType?.name,
          calcLabel(r.calcKind),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return blob.includes(qq);
      });
    }
    if (statusFilter === 'active') list = list.filter((r) => r.isActive);
    else if (statusFilter === 'inactive') list = list.filter((r) => !r.isActive);
    return list;
  }, [rows, q, statusFilter]);

  const displayRows = useMemo(
    () => prefs.applySortToRows(filtered, cellOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, prefs.state.sort],
  );

  const checkedIds = useMemo(
    () => Object.keys(checked).filter((id) => checked[id]),
    [checked],
  );

  const allPageChecked =
    displayRows.length > 0 && displayRows.every((r) => checked[r.id]);
  const somePageChecked = displayRows.some((r) => checked[r.id]) && !allPageChecked;

  function toggleCheck(id: string) {
    setChecked((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function toggleAllPage(on: boolean) {
    setChecked((prev) => {
      const next = { ...prev };
      for (const r of displayRows) {
        if (on) next[r.id] = true;
        else delete next[r.id];
      }
      return next;
    });
  }

  async function load() {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<AbsenceTypeRow[]>('/api/hr/absence-types?all=1');
      setRows(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    setSearchDraft(q);
  }, [q]);

  useEffect(() => {
    const create = searchParams.get('create') === '1';
    const edit = searchParams.get('edit');
    if (create || edit) {
      setEditId(edit || null);
      setModalOpen(true);
    }
  }, [searchParams]);

  function applySearch() {
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    if (searchDraft.trim()) params.set('q', searchDraft.trim());
    else params.delete('q');
    const qs = params.toString();
    router.replace(
      qs ? `/catalog/absence-types?${qs}` : '/catalog/absence-types',
      { scroll: false },
    );
  }

  function openCreate() {
    setEditId(null);
    setModalOpen(true);
  }

  function openEdit(id: string) {
    setEditId(id);
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setEditId(null);
    if (searchParams.get('create') === '1' || searchParams.get('edit')) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete('create');
      params.delete('edit');
      const qs = params.toString();
      router.replace(
        qs ? `/catalog/absence-types?${qs}` : '/catalog/absence-types',
        { scroll: false },
      );
    }
  }

  async function runDelete(row: AbsenceTypeRow) {
    if (!(await confirm(`Удалить / деактивировать «${row.name}»?`))) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/hr/absence-types/${row.id}`, { method: 'DELETE' });
      setSelectedId(null);
      setChecked((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка удаления');
    } finally {
      setBusy(false);
    }
  }

  async function runBulk(action: 'delete' | 'activate' | 'deactivate') {
    const targets = filtered.filter((r) => checked[r.id]);
    if (targets.length === 0) return;

    if (action === 'delete') {
      if (
        !(await confirm(
          `Удалить / деактивировать выбранные виды отсутствий (${targets.length} шт.)?`,
        ))
      ) {
        return;
      }
    }

    setBusy(true);
    setError('');
    let failed = 0;
    try {
      for (const row of targets) {
        try {
          if (action === 'delete') {
            await apiFetch(`/api/hr/absence-types/${row.id}`, { method: 'DELETE' });
          } else {
            const isActive = action === 'activate';
            if (row.isActive === isActive) continue;
            await apiFetch(`/api/hr/absence-types/${row.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ isActive }),
            });
          }
        } catch {
          failed += 1;
        }
      }
      setChecked({});
      setSelectedId(null);
      await load();
      if (failed > 0) setError(`Часть операций не выполнена: ${failed}`);
    } finally {
      setBusy(false);
    }
  }

  async function toggleFlag(row: AbsenceTypeRow, field: FlagField, value: boolean) {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/hr/absence-types/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: value }),
      });
      setRows((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, [field]: value } : r)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    downloadCsv(
      `absence-types-${new Date().toISOString().slice(0, 10)}.csv`,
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
      <PageSubnav groupKey="absence-types" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeAbsence}`}>
          <i className="fas fa-umbrella-beach" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Виды отсутствий</h1>
          <p className={shared.pageSubtitle}>
            Справочник видов отсутствий и правил их предоставления
          </p>
        </div>
        <div className={shared.pageHeaderActions}>
          <div className={styles.searchWrap}>
            <i className={`fas fa-search ${styles.searchIcon}`} aria-hidden />
            <input
              className={styles.search}
              placeholder="Поиск…"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applySearch();
              }}
              aria-label="Поиск"
            />
          </div>
        </div>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.leftActions}>
          {canWrite ? (
            <button type="button" className={styles.createBtn} onClick={openCreate}>
              <i className="fas fa-plus" aria-hidden />
              Создать
            </button>
          ) : null}
          <FilterPanel
            inline
            open={filtersOpen}
            onToggle={() => setFiltersOpen((v) => !v)}
            fields={[
                            {
                type: 'select',
                key: 'status',
                label: 'Статус',
                options: [
                  { value: 'active', label: 'Активный' },
                  { value: 'inactive', label: 'Неактивный' },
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

      {canWrite && checkedIds.length > 0 ? (
        <div className={styles.bulkBar}>
          <span className={styles.bulkMeta}>
            Выбрано: <strong>{checkedIds.length}</strong>
          </span>
          <button
            type="button"
            className={styles.bulkBtn}
            disabled={busy}
            onClick={() => void runBulk('activate')}
          >
            <i className="fas fa-check" aria-hidden />
            Активировать
          </button>
          <button
            type="button"
            className={styles.bulkBtn}
            disabled={busy}
            onClick={() => void runBulk('deactivate')}
          >
            <i className="fas fa-ban" aria-hidden />
            Деактивировать
          </button>
          <button
            type="button"
            className={`${styles.bulkBtn} ${styles.bulkDanger}`}
            disabled={busy}
            onClick={() => void runBulk('delete')}
          >
            <i className="fas fa-trash" aria-hidden />
            Удалить
          </button>
          <button
            type="button"
            className={styles.bulkGhost}
            disabled={busy}
            onClick={() => setChecked({})}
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
                      checked={allPageChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = somePageChecked;
                      }}
                      onChange={(e) => toggleAllPage(e.target.checked)}
                      aria-label="Выбрать все"
                    />
                  </th>
                ) : null}
                {visibleCols.map((key) => {
                  const flag =
                    key === 'isAnnual' ||
                    key === 'requestTimeLimit' ||
                    key === 'allowEmployeeRequest' ||
                    key === 'trackUnusedTime';
                  return (
                    <th key={key} className={flag ? styles.flagCell : undefined}>
                      {prefs.labelOf(key)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {loading && displayRows.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className={styles.empty}>
                    Загрузка…
                  </td>
                </tr>
              ) : null}
              {!loading && displayRows.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className={styles.empty}>
                    {canWrite ? 'Нет данных — нажмите «Создать»' : 'Нет данных'}
                  </td>
                </tr>
              ) : null}
              {displayRows.map((row) => {
                const open = selectedId === row.id;
                const isChecked = Boolean(checked[row.id]);
                return (
                  <Fragment key={row.id}>
                    <tr
                      className={open || isChecked ? styles.rowSelected : undefined}
                      onClick={() => setSelectedId(open ? null : row.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      {canWrite ? (
                        <td className={styles.checkCol}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleCheck(row.id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Выбрать ${row.name}`}
                          />
                        </td>
                      ) : null}
                      {visibleCols.map((key) => {
                        if (key === 'name') {
                          return (
                            <td key={key} className={styles.nameCell}>
                              {row.name}
                            </td>
                          );
                        }
                        if (key === 'isAnnual') {
                          return (
                            <td key={key} className={styles.flagCell}>
                              <FlagSwitch
                                title="Является ежегодным"
                                disabled={busy || !canWrite}
                                checked={!!(row.isAnnual ?? row.calcKind === 'annual')}
                                onChange={(v) => void toggleFlag(row, 'isAnnual', v)}
                              />
                            </td>
                          );
                        }
                        if (key === 'requestTimeLimit') {
                          return (
                            <td key={key} className={styles.flagCell}>
                              <FlagSwitch
                                title="Ограничение времени запроса"
                                disabled={busy || !canWrite}
                                checked={!!row.requestTimeLimit}
                                onChange={(v) =>
                                  void toggleFlag(row, 'requestTimeLimit', v)
                                }
                              />
                            </td>
                          );
                        }
                        if (key === 'allowEmployeeRequest') {
                          return (
                            <td key={key} className={styles.flagCell}>
                              <FlagSwitch
                                title="Разрешить сотрудникам создавать запрос"
                                disabled={busy || !canWrite}
                                checked={row.allowEmployeeRequest !== false}
                                onChange={(v) =>
                                  void toggleFlag(row, 'allowEmployeeRequest', v)
                                }
                              />
                            </td>
                          );
                        }
                        if (key === 'trackUnusedTime') {
                          return (
                            <td key={key} className={styles.flagCell}>
                              <FlagSwitch
                                title="Учитывать неиспользованное время"
                                disabled={busy || !canWrite}
                                checked={!!row.trackUnusedTime}
                                onChange={(v) =>
                                  void toggleFlag(row, 'trackUnusedTime', v)
                                }
                              />
                            </td>
                          );
                        }
                        if (key === 'isActive') {
                          return (
                            <td key={key}>
                              {row.isActive ? (
                                <span className={styles.statusActive}>Активный</span>
                              ) : (
                                <span className={styles.statusMuted}>Неактивный</span>
                              )}
                            </td>
                          );
                        }
                        return <td key={key}>{cellOf(row, key) || '—'}</td>;
                      })}
                    </tr>
                    {open ? (
                      <tr className={styles.actionsRow}>
                        <td colSpan={colCount}>
                          <div className={styles.rowActions}>
                            <Link href={`/catalog/absence-types/${row.id}`}>
                              <i className="fas fa-eye" aria-hidden />
                              Просмотреть
                            </Link>
                            {canWrite ? (
                              <button type="button" onClick={() => openEdit(row.id)}>
                                <i className="fas fa-pen" aria-hidden />
                                Изменить
                              </button>
                            ) : null}
                            <Link href={`/catalog/absence-types/${row.id}/employees`}>
                              <i className="fas fa-users" aria-hidden />
                              Сотрудники
                            </Link>
                            {canWrite ? (
                              <button
                                type="button"
                                className={styles.danger}
                                disabled={busy}
                                onClick={() => void runDelete(row)}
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
              })}
            </tbody>
          </table>
        </div>
        <div className={styles.footer}>
          <p>
            Показано <strong>{filtered.length}</strong> из <strong>{rows.length}</strong>
          </p>
        </div>
      </div>

      <AbsenceTypeFormModal
        open={canWrite && modalOpen}
        editId={editId}
        onClose={closeModal}
        onSaved={() => {
          closeModal();
          void load();
        }}
      />
    </div>
  );
}

export default function AbsenceTypesPage() {
  return (
    <Suspense fallback={<p className={shared.muted}>Загрузка…</p>}>
      <AbsenceTypesPageInner />
    </Suspense>
  );
}
