'use client';

import { confirm } from '@/lib/dialogs';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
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
import { prefsConfigFromColumns } from '@/lib/table-field-defs/from-columns';
import styles from '../absence-types/page.module.css';
import formStyles from '../report-templates/form.module.css';
import shared from '../../../page-shared.module.css';

type Dict = {
  id: string;
  code: string;
  name: string;
  items?: DictItem[];
};

type ItemKind = 'specialty' | 'group';

type DictItem = {
  id: string;
  code: string;
  name: string;
  sortOrder?: number;
  isActive?: boolean;
  meta?: { kind?: ItemKind } | null;
};

const DICT_CODE = 'specialties';

const specialtiesListPrefs = prefsConfigFromColumns({
  storageKey: 'hrhub.table.specialties.v1',
  title: 'Специальности',
  columns: [
    { key: 'code', label: 'Код' },
    { key: 'name', label: 'Название' },
    { key: 'type', label: 'Тип' },
  ],
  defaultColumns: ['code', 'name', 'type'],
  defaultSearchKeys: ['code', 'name', 'type'],
  defaultSort: [{ key: 'name', dir: 'asc' }],
});

function itemKind(row: DictItem): ItemKind {
  return row.meta?.kind === 'group' ? 'group' : 'specialty';
}

function kindLabel(kind: ItemKind) {
  return kind === 'group' ? 'Группа' : 'Специальность';
}

function specialtyCell(row: DictItem, key: string): string {
  switch (key) {
    case 'code':
      return row.code || '';
    case 'name':
      return row.name || '';
    case 'type':
      return kindLabel(itemKind(row));
    default:
      return '';
  }
}

function SpecialtiesPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const prefs = useTablePrefs(specialtiesListPrefs);
  const role = getSession()?.user?.role;
  const canWrite = canMutateDictionaries(role);
  const canDelete = canDeleteDictionaryItems(role);
  const q = searchParams?.get('q') || '';

  const [dictId, setDictId] = useState<string | null>(null);
  const [rows, setRows] = useState<DictItem[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [searchDraft, setSearchDraft] = useState(q);

  const [mode, setMode] = useState<'none' | 'create' | 'create-group' | 'edit'>(
    'none',
  );
  const [editId, setEditId] = useState<string | null>(null);
  const [editKind, setEditKind] = useState<ItemKind>('specialty');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const visibleCols = prefs.columns.length
    ? prefs.columns
    : specialtiesListPrefs.defaultColumns;
  const colCount = (canWrite || canDelete ? 1 : 0) + visibleCols.length;

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    if (!qq) return rows;
    return rows.filter((r) => {
      const blob = [r.code, r.name, kindLabel(itemKind(r))]
        .join(' ')
        .toLowerCase();
      return blob.includes(qq);
    });
  }, [rows, q]);

  const displayRows = useMemo(
    () => prefs.applySortToRows(filtered, specialtyCell),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, prefs.state.sort],
  );

  async function load() {
    setLoading(true);
    setError('');
    try {
      const list = await apiFetch<Dict[]>('/api/settings/dictionaries?kind=core');
      const dict = (list || []).find((d) => d.code === DICT_CODE);
      if (!dict) {
        setError('Справочник «Специальности» не найден');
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

  function openCreate(kind: ItemKind) {
    setEditId(null);
    setEditKind(kind);
    setCode('');
    setName('');
    setActive(true);
    setMode(kind === 'group' ? 'create-group' : 'create');
    setError('');
  }

  function openEdit(row: DictItem) {
    const kind = itemKind(row);
    setEditId(row.id);
    setEditKind(kind);
    setCode(row.code);
    setName(row.name);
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
      const body = {
        code:
          code.trim() ||
          name
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9А-ЯЁ]+/gi, '_')
            .slice(0, 32),
        name: name.trim(),
        sortOrder: editId
          ? undefined
          : (rows.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0) || 0) + 1,
        isActive: active,
        meta: { kind: editKind },
      };
      if (editId) {
        await apiFetch(`/api/settings/dictionaries/${dictId}/items/${editId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            code: body.code,
            name: body.name,
            isActive: body.isActive,
            meta: body.meta,
          }),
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
    const label =
      itemKind(row) === 'group' ? 'группу специальностей' : 'специальность';
    if (!(await confirm(`Удалить ${label} «${row.name}»?`))) return;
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

  function exportCsv() {
    downloadCsv(
      `specialties-${new Date().toISOString().slice(0, 10)}.csv`,
      displayRows.map((r) => {
        const obj: Record<string, string> = {};
        for (const k of visibleCols) obj[prefs.labelOf(k)] = specialtyCell(r, k);
        return obj;
      }),
    );
  }

  function applySearch() {
    const params = new URLSearchParams();
    if (searchDraft.trim()) params.set('q', searchDraft.trim());
    const qs = params.toString();
    router.replace(
      qs ? `/catalog/specialties?${qs}` : '/catalog/specialties',
      { scroll: false },
    );
  }

  const formTitle =
    mode === 'edit'
      ? editKind === 'group'
        ? 'Группа специальностей (изменение)'
        : 'Специальность (изменение)'
      : mode === 'create-group'
        ? 'Группа специальностей (создание)'
        : 'Специальность (создание)';

  return (
    <div className={styles.wrap}>
      <TablePrefsModals prefs={prefs} />
      <PageSubnav
        group={{
          title: 'Специальности',
          siblings: [
            { label: 'Виды образования', href: '/catalog/education-types' },
            { label: 'Учебные заведения', href: '/catalog/institutions' },
          ],
        }}
      />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-user-graduate" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Специальности</h1>
          <p className={shared.pageSubtitle}>
            Справочник специальностей и групп специальностей
          </p>
        </div>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.leftActions}>
          {canWrite ? (
            <button
              type="button"
              className={styles.createBtn}
              onClick={() => openCreate('specialty')}
            >
              <i className="fas fa-plus" aria-hidden />
              Создать
            </button>
          ) : null}
          {canWrite ? (
            <button
              type="button"
              className={styles.createBtn}
              onClick={() => openCreate('group')}
            >
              <i className="fas fa-folder-plus" aria-hidden />
              Создать группу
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
                  нет данных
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
                    if (key === 'code') {
                      return <td key={key}>{row.code}</td>;
                    }
                    if (key === 'name') {
                      return (
                        <td key={key} className={styles.nameCell}>
                          <span className={styles.nameText}>{row.name}</span>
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
                    if (key === 'type') {
                      return <td key={key}>{kindLabel(itemKind(row))}</td>;
                    }
                    return (
                      <td key={key}>{specialtyCell(row, key) || '—'}</td>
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
        title={formTitle}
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
          <label>Код</label>
          <input value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className={modal.field}>
          <label>
            Название <span className={modal.req}>*</span>
          </label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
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

export default function SpecialtiesPage() {
  return (
    <Suspense fallback={<p className={shared.muted}>Загрузка…</p>}>
      <SpecialtiesPageInner />
    </Suspense>
  );
}
