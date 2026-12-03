'use client';

import { confirm } from '@/lib/dialogs';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FilterPanel, useFilterFromUrl } from '@/components/FilterPanel';
import { FormModal } from '@/components/FormModal';
import modal from '@/components/form-modal.module.css';
import { PageSubnav } from '@/components/PageSubnav';
import {
  TablePrefsMenuButton,
  TablePrefsModals,
  useTablePrefs,
} from '@/components/table-prefs';
import { apiFetch, getSession } from '@/lib/api';
import {
  canDeleteDictionaryItems,
  canMutateDictionaries,
} from '@/lib/role-access';
import { downloadCsv } from '@/lib/csv';
import {
  EMPLOYMENT_SOURCE_TYPES,
  parseSourceType,
  sourceTypeLabel,
  type EmploymentSourceType,
} from '@/lib/employment-sources';
import { prefsConfigFromColumns } from '@/lib/table-field-defs/from-columns';
import styles from '../absence-types/page.module.css';
import formStyles from '../report-templates/form.module.css';
import extra from './page.module.css';
import shared from '../../../page-shared.module.css';

type Dict = {
  id: string;
  code: string;
  name: string;
  items?: DictItem[];
};

type DictItem = {
  id: string;
  code: string;
  name: string;
  sortOrder?: number;
  isActive?: boolean;
  meta?: { sourceType?: string } | null;
};

const DICT_CODE = 'employment_sources';
const FILTER_KEYS = ['q', 'sourceType', 'isActive'] as const;

const employmentSourcesListPrefs = prefsConfigFromColumns({
  storageKey: 'hrhub.table.employment-sources.v1',
  title: 'Источники занятости',
  columns: [
    { key: 'name', label: 'Название' },
    { key: 'sourceKind', label: 'Вид источника' },
  ],
  defaultColumns: ['name', 'sourceKind'],
  defaultSearchKeys: ['name', 'sourceKind'],
  defaultSort: [{ key: 'name', dir: 'asc' }],
});

function slugCode(name: string) {
  return name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9А-ЯЁ]+/gi, '_')
    .slice(0, 32);
}

function employmentSourceCell(row: DictItem, key: string): string {
  switch (key) {
    case 'name':
      return row.name || '';
    case 'sourceKind':
      return sourceTypeLabel(parseSourceType(row.meta));
    default:
      return '';
  }
}

function EmploymentSourcesPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const filters = useFilterFromUrl([...FILTER_KEYS]);
  const prefs = useTablePrefs(employmentSourcesListPrefs);
  const role = getSession()?.user?.role;
  const canWrite = canMutateDictionaries(role);
  const canDelete = canDeleteDictionaryItems(role);
  const q = filters.q;
  const typeFilter = filters.sourceType;
  const activeFilter = filters.isActive;

  const [dictId, setDictId] = useState<string | null>(null);
  const [rows, setRows] = useState<DictItem[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [searchDraft, setSearchDraft] = useState(q);
  const [filtersOpen, setFiltersOpen] = useState(
    Boolean(typeFilter || activeFilter),
  );

  const [mode, setMode] = useState<'none' | 'create' | 'edit'>('none');
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [sourceType, setSourceType] =
    useState<EmploymentSourceType>('hire_and_dismissal');
  const [sortOrder, setSortOrder] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const visibleCols = prefs.columns.length
    ? prefs.columns
    : employmentSourcesListPrefs.defaultColumns;
  const colCount = (canWrite || canDelete ? 1 : 0) + visibleCols.length;

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return rows.filter((r) => {
      const kind = parseSourceType(r.meta);
      if (typeFilter && kind !== typeFilter) return false;
      if (activeFilter === '1' && r.isActive === false) return false;
      if (activeFilter === '0' && r.isActive !== false) return false;
      if (!qq) return true;
      const blob = [r.name, sourceTypeLabel(kind)].join(' ').toLowerCase();
      return blob.includes(qq);
    });
  }, [rows, q, typeFilter, activeFilter]);

  const displayRows = useMemo(
    () => prefs.applySortToRows(filtered, employmentSourceCell),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, prefs.state.sort],
  );

  async function load() {
    setLoading(true);
    setError('');
    try {
      const list = await apiFetch<Dict[]>(
        '/api/settings/dictionaries?kind=extra',
      );
      const dict = (list || []).find((d) => d.code === DICT_CODE);
      if (!dict) {
        setError('Справочник «Источники занятости» не найден');
        setRows([]);
        setDictId(null);
        return;
      }
      setDictId(dict.id);
      const items = [...(dict.items || [])].sort(
        (a, b) =>
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
          a.name.localeCompare(b.name, 'ru'),
      );
      setRows(items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function openCreate() {
    setEditId(null);
    setName('');
    setSourceType('hire_and_dismissal');
    setSortOrder(
      String((rows.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0) || 0) + 1),
    );
    setActive(true);
    setMode('create');
    setError('');
  }

  function openEdit(row: DictItem) {
    setEditId(row.id);
    setName(row.name);
    setSourceType(parseSourceType(row.meta));
    setSortOrder(row.sortOrder != null ? String(row.sortOrder) : '');
    setActive(row.isActive !== false);
    setMode('edit');
    setError('');
  }

  async function save() {
    if (!dictId) return;
    if (!name.trim()) {
      setError('Укажите название');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const existing = editId ? rows.find((r) => r.id === editId) : null;
      const body = {
        code: existing?.code || slugCode(name) || `SRC_${Date.now()}`,
        name: name.trim(),
        sortOrder: sortOrder.trim() === '' ? 0 : Number(sortOrder) || 0,
        isActive: active,
        meta: { sourceType },
      };
      if (editId) {
        await apiFetch(`/api/settings/dictionaries/${dictId}/items/${editId}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await apiFetch(`/api/settings/dictionaries/${dictId}/items`, {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }
      setMode('none');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  }

  async function runDelete(row: DictItem) {
    if (!dictId) return;
    if (!(await confirm(`Удалить источник занятости «${row.name}»?`))) return;
    setBusy(true);
    try {
      await apiFetch(
        `/api/settings/dictionaries/${dictId}/items/${row.id}/delete`,
        { method: 'POST' },
      );
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
      if (focusId === row.id) setFocusId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  }

  function toggleAll(checked: boolean) {
    if (!checked) {
      setSelected(new Set());
      return;
    }
    setSelected(new Set(displayRows.map((r) => r.id)));
  }

  function toggleOne(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function deleteSelected() {
    if (!dictId || !selected.size) return;
    if (
      !(await confirm({
        title: 'Удаление',
        message: `Удалить выбранные источники (${selected.size})?`,
        confirmText: 'Да',
        cancelText: 'Нет',
        variant: 'danger',
      }))
    ) {
      return;
    }
    setBusy(true);
    try {
      for (const id of selected) {
        await apiFetch(
          `/api/settings/dictionaries/${dictId}/items/${id}/delete`,
          { method: 'POST' },
        );
      }
      setSelected(new Set());
      setFocusId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка группового удаления');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    downloadCsv(
      `employment-sources-${new Date().toISOString().slice(0, 10)}.csv`,
      displayRows.map((r) => {
        const obj: Record<string, string> = {};
        for (const k of visibleCols) {
          obj[prefs.labelOf(k)] = employmentSourceCell(r, k);
        }
        return obj;
      }),
    );
  }

  function applySearch() {
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    if (searchDraft.trim()) params.set('q', searchDraft.trim());
    else params.delete('q');
    const qs = params.toString();
    router.replace(
      qs ? `/catalog/employment-sources?${qs}` : '/catalog/employment-sources',
      { scroll: false },
    );
  }

  return (
    <div className={styles.wrap}>
      <TablePrefsModals prefs={prefs} />
      <PageSubnav
        group={{
          title: 'Источники занятости',
          siblings: [],
        }}
      />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-handshake" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Источники занятости</h1>
          <p className={shared.pageSubtitle}>
            Справочник источников найма и увольнения
          </p>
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
            urlSync
            open={filtersOpen}
            onToggle={() => setFiltersOpen((v) => !v)}
            fields={[
              {
                type: 'select',
                key: 'sourceType',
                label: 'Вид источника',
                options: EMPLOYMENT_SOURCE_TYPES.map((o) => ({
                  value: o.value,
                  label: o.label,
                })),
              },
              { type: 'isActive', key: 'isActive', label: 'Статус' },
                          ]}
          />
          {canDelete && selected.size > 0 ? (
            <button
              type="button"
              className={extra.btnDanger}
              disabled={busy}
              onClick={() => void deleteSelected()}
            >
              Удалить {selected.size}
            </button>
          ) : null}
        </div>
        <div className={styles.rightTools}>
          <input
            className={styles.search}
            placeholder="Поиск..."
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applySearch();
            }}
            aria-label="Поиск"
          />
          <span className={styles.pagerMeta}>
            {filtered.length} / {rows.length}
          </span>
          <button
            type="button"
            className={styles.toolBtn}
            onClick={() => void load()}
            title="Обновить"
            aria-label="Обновить"
          >
            <i className="fas fa-sync-alt" aria-hidden />
            Обновить
          </button>
          <TablePrefsMenuButton prefs={prefs} onExport={exportCsv} />
        </div>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              {canWrite || canDelete ? (
                <th style={{ width: 36 }}>
                  <input
                    type="checkbox"
                    checked={
                      displayRows.length > 0 &&
                      displayRows.every((r) => selected.has(r.id))
                    }
                    onChange={(e) => toggleAll(e.target.checked)}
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
                  Нет данных
                </td>
              </tr>
            ) : null}
            {displayRows.map((row) => {
              const open = focusId === row.id;
              return (
                <tr
                  key={row.id}
                  className={open ? styles.rowSelected : undefined}
                  onClick={() => setFocusId(open ? null : row.id)}
                  style={{ cursor: 'pointer' }}
                >
                  {canWrite || canDelete ? (
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selected.has(row.id)}
                        onChange={(e) => toggleOne(row.id, e.target.checked)}
                        aria-label={`Выбрать ${row.name}`}
                      />
                    </td>
                  ) : null}
                  {visibleCols.map((key) => {
                    if (key === 'name') {
                      return (
                        <td key={key} className={styles.nameCell}>
                          <span className={styles.nameText}>{row.name}</span>
                          {row.isActive === false ? (
                            <span className={styles.statusMuted}>Неактивный</span>
                          ) : null}
                          {open && (canWrite || canDelete) ? (
                            <div
                              className={`${styles.inlineActions} ${styles.rowActions}`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {canWrite ? (
                                <button type="button" onClick={() => openEdit(row)}>
                                  Изменить
                                </button>
                              ) : null}
                              {canDelete ? (
                                <button
                                  type="button"
                                  className={styles.danger}
                                  disabled={busy}
                                  onClick={() => void runDelete(row)}
                                >
                                  Удалить
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </td>
                      );
                    }
                    if (key === 'sourceKind') {
                      return (
                        <td key={key}>
                          <span className={extra.typeChip}>
                            {sourceTypeLabel(parseSourceType(row.meta))}
                          </span>
                        </td>
                      );
                    }
                    return (
                      <td key={key}>{employmentSourceCell(row, key) || '—'}</td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <FormModal
        open={canWrite && mode !== 'none'}
        title={
          mode === 'edit'
            ? 'Источник занятости (изменение)'
            : 'Источник занятости (создание)'
        }
        width="md"
        onClose={() => {
          setMode('none');
          setError('');
        }}
        footer={
          <>
            <button
              type="button"
              className={modal.btnPrimary}
              disabled={saving}
              onClick={() => void save()}
            >
              {saving ? '…' : 'Сохранить'}
            </button>
            <button
              type="button"
              className={modal.btnGhost}
              onClick={() => {
                setMode('none');
                setError('');
              }}
            >
              Закрыть
            </button>
          </>
        }
      >
        {error ? <p className={modal.error}>{error}</p> : null}
        <div className={modal.field}>
          <label>
            Название <span className={modal.req}>*</span>
          </label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </div>
        <div className={modal.field}>
          <span>Вид источника</span>
          <div className={modal.radioRow} role="radiogroup">
            {EMPLOYMENT_SOURCE_TYPES.map((opt) => (
              <label key={opt.value} className={modal.radio}>
                <input
                  type="radio"
                  name="sourceType"
                  checked={sourceType === opt.value}
                  onChange={() => setSourceType(opt.value)}
                />
                {opt.label}
              </label>
            ))}
          </div>
        </div>
        <div className={modal.field}>
          <label>Порядковый номер</label>
          <input
            type="number"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
          />
        </div>
        <div className={modal.field}>
          <span>Статус</span>
          <label className={formStyles.toggleRow}>
            <button
              type="button"
              className={`${formStyles.toggle} ${active ? formStyles.toggleOn : ''}`}
              onClick={() => setActive((v) => !v)}
              aria-pressed={active}
            />
            <span>{active ? 'Активный' : 'Неактивный'}</span>
          </label>
        </div>
      </FormModal>
    </div>
  );
}

export default function EmploymentSourcesPage() {
  return (
    <Suspense fallback={<p className={shared.muted}>Загрузка…</p>}>
      <EmploymentSourcesPageInner />
    </Suspense>
  );
}
