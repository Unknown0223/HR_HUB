'use client';
import { confirm } from '@/lib/dialogs';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react';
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
import { canMutatePositions } from '@/lib/role-access';
import type { ColumnDef } from '@/lib/catalog-columns';
import { downloadCsv } from '@/lib/csv';
import { prefsConfigFromColumns } from '@/lib/table-field-defs/from-columns';
import { useUrlParam } from '@/lib/use-url-state';
import dynamic from 'next/dynamic';
import list from './list.module.css';
import shared from '../../page-shared.module.css';

const PositionForm = dynamic(
  () =>
    import('./PositionForm').then((m) => ({ default: m.PositionForm })),
  { ssr: false },
);

type Tab = 'positions' | 'groups';
const TABS = ['positions', 'groups'] as const;

const POS_FILTER_KEYS = [
  'code',
  'name',
  'groupId',
  'createdBy',
  'from',
  'to',
  'status',
] as const;

const POSITION_COLUMNS: ColumnDef[] = [
  { key: 'code', label: 'Код' },
  { key: 'name', label: 'Название' },
  { key: 'positionGroup', label: 'Группа должностей' },
  { key: 'createdBy', label: 'Создал' },
  { key: 'createdAt', label: 'Дата создания' },
  { key: 'isActive', label: 'Статус' },
];

const POSITION_GROUP_COLUMNS: ColumnDef[] = [
  { key: 'code', label: 'Код' },
  { key: 'name', label: 'Название' },
  { key: 'positionsCount', label: 'Кол-во должностей' },
  { key: 'createdBy', label: 'Создал' },
  { key: 'createdAt', label: 'Дата создания' },
  { key: 'isActive', label: 'Статус' },
];

const positionPrefsCfg = prefsConfigFromColumns({
  storageKey: 'hrhub.table.positions.v1',
  title: 'Должности',
  columns: POSITION_COLUMNS,
  defaultColumns: POSITION_COLUMNS.map((c) => c.key),
  defaultSearchKeys: ['code', 'name'],
  defaultSort: [{ key: 'name', dir: 'asc' }],
});

const positionGroupPrefsCfg = prefsConfigFromColumns({
  storageKey: 'hrhub.table.position-groups.v1',
  title: 'Группы должностей',
  columns: POSITION_GROUP_COLUMNS,
  defaultColumns: POSITION_GROUP_COLUMNS.map((c) => c.key),
  defaultSearchKeys: ['code', 'name'],
  defaultSort: [{ key: 'name', dir: 'asc' }],
});

type Position = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt?: string;
  createdByLabel?: string | null;
  positionGroup?: { id: string; name: string; code: string } | null;
};

type PositionGroupRow = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt?: string;
  _count?: { positions?: number };
};

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span className={active ? list.badgeOk : list.badgeWarn}>
      {active ? 'Активный' : 'Неактивный'}
    </span>
  );
}

function fmtCreated(iso?: string) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU');
}

function positionCell(row: Position, key: string): string {
  switch (key) {
    case 'code':
      return row.code || '';
    case 'name':
      return row.name || '';
    case 'positionGroup':
      return row.positionGroup?.name || '';
    case 'createdBy':
      return row.createdByLabel || 'Admin';
    case 'createdAt':
      return fmtCreated(row.createdAt);
    case 'isActive':
      return row.isActive ? 'Активный' : 'Неактивный';
    default:
      return '';
  }
}

function positionGroupCell(row: PositionGroupRow, key: string): string {
  switch (key) {
    case 'code':
      return row.code || '';
    case 'name':
      return row.name || '';
    case 'positionsCount':
      return String(row._count?.positions ?? 0);
    case 'createdBy':
      return 'Admin';
    case 'createdAt':
      return fmtCreated(row.createdAt);
    case 'isActive':
      return row.isActive ? 'Активный' : 'Неактивный';
    default:
      return '';
  }
}

const CREATE_FORM_ID = 'position-create-form';

function PositionsPageInner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [tab] = useUrlParam('tab', 'positions', TABS);
  const filters = useFilterFromUrl(POS_FILTER_KEYS);
  const posPrefs = useTablePrefs(positionPrefsCfg);
  const groupPrefs = useTablePrefs(positionGroupPrefsCfg);
  const prefs = tab === 'groups' ? groupPrefs : posPrefs;
  const canWrite = canMutatePositions(getSession()?.user?.role);
  const [positions, setPositions] = useState<Position[]>([]);
  const [groups, setGroups] = useState<PositionGroupRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [checkedPos, setCheckedPos] = useState<Record<string, boolean>>({});
  const [checkedGroup, setCheckedGroup] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createSaving, setCreateSaving] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupEditId, setGroupEditId] = useState<string | null>(null);
  const [groupSaving, setGroupSaving] = useState(false);
  const [groupError, setGroupError] = useState('');
  const [groupCode, setGroupCode] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupActive, setGroupActive] = useState(true);

  async function load() {
    try {
      const [p, g] = await Promise.all([
        apiFetch<Position[]>('/api/organization/positions'),
        apiFetch<PositionGroupRow[]>('/api/catalog/position-groups'),
      ]);
      setPositions(Array.isArray(p) ? p : []);
      setGroups(Array.isArray(g) ? g : []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function clearCreateParam() {
    if (searchParams?.get('create') !== '1') return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete('create');
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function openCreate() {
    setCreateSaving(false);
    setCreateOpen(true);
  }

  function closeCreate() {
    setCreateOpen(false);
    setCreateSaving(false);
    clearCreateParam();
  }

  function openGroupForm(row?: PositionGroupRow) {
    setGroupEditId(row?.id ?? null);
    setGroupCode(row?.code ?? '');
    setGroupName(row?.name ?? '');
    setGroupActive(row ? row.isActive !== false : true);
    setGroupError('');
    setGroupSaving(false);
    setGroupOpen(true);
  }

  function closeGroupForm() {
    setGroupOpen(false);
    setGroupSaving(false);
    clearCreateParam();
  }

  const createParamHandled = useRef(false);

  useEffect(() => {
    if (searchParams?.get('create') !== '1') {
      createParamHandled.current = false;
      return;
    }
    if (createParamHandled.current) return;
    createParamHandled.current = true;
    if (tab === 'groups') openGroupForm();
    else openCreate();
  }, [searchParams, tab]);

  async function saveGroup() {
    if (!groupName.trim()) {
      setGroupError('Название обязательно');
      return;
    }
    setGroupSaving(true);
    setGroupError('');
    try {
      const body = {
        code: groupCode.trim() || `PG-${Date.now().toString(36).toUpperCase()}`,
        name: groupName.trim(),
        isActive: groupActive,
      };
      if (groupEditId) {
        await apiFetch(`/api/catalog/position-groups/${groupEditId}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await apiFetch('/api/catalog/position-groups', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }
      closeGroupForm();
      await load();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      setGroupSaving(false);
    }
  }

  const filteredPositions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const codeF = (filters.code || '').trim().toLowerCase();
    const nameF = (filters.name || '').trim().toLowerCase();
    const groupF = (filters.groupId || '').trim();
    const createdByF = (filters.createdBy || '').trim().toLowerCase();
    const statusF = (filters.status || '').trim();
    const from = filters.from ? new Date(filters.from) : null;
    const to = filters.to ? new Date(filters.to) : null;
    if (to) to.setHours(23, 59, 59, 999);

    return positions.filter((d) => {
      if (codeF && !(d.code || '').toLowerCase().includes(codeF)) return false;
      if (nameF && !(d.name || '').toLowerCase().includes(nameF)) return false;
      if (groupF && d.positionGroup?.id !== groupF) return false;
      if (
        createdByF &&
        !(d.createdByLabel || 'Admin').toLowerCase().includes(createdByF)
      ) {
        return false;
      }
      if (statusF === 'active' && !d.isActive) return false;
      if (statusF === 'inactive' && d.isActive) return false;
      if (from || to) {
        if (!d.createdAt) return false;
        const created = new Date(d.createdAt);
        if (Number.isNaN(created.getTime())) return false;
        if (from && created < from) return false;
        if (to && created > to) return false;
      }
      if (!q) return true;
      const blob = [d.code, d.name, d.createdByLabel, d.positionGroup?.name]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return blob.includes(q);
    });
  }, [positions, search, filters]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const codeF = (filters.code || '').trim().toLowerCase();
    const nameF = (filters.name || '').trim().toLowerCase();
    const statusF = (filters.status || '').trim();
    return groups.filter((g) => {
      if (codeF && !(g.code || '').toLowerCase().includes(codeF)) return false;
      if (nameF && !(g.name || '').toLowerCase().includes(nameF)) return false;
      if (statusF === 'active' && !g.isActive) return false;
      if (statusF === 'inactive' && g.isActive) return false;
      if (!q) return true;
      return [g.code, g.name].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [groups, search, filters]);

  const displayPositions = useMemo(
    () => posPrefs.applySortToRows(filteredPositions, positionCell),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredPositions, posPrefs.state.sort],
  );
  const displayGroups = useMemo(
    () => groupPrefs.applySortToRows(filteredGroups, positionGroupCell),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredGroups, groupPrefs.state.sort],
  );

  const visiblePosCols = posPrefs.columns.length
    ? posPrefs.columns
    : positionPrefsCfg.defaultColumns;
  const visibleGroupCols = groupPrefs.columns.length
    ? groupPrefs.columns
    : positionGroupPrefsCfg.defaultColumns;
  const posColCount = 1 + visiblePosCols.length;
  const groupColCount = 1 + visibleGroupCols.length;

  const groupFilterOptions = useMemo(
    () => groups.map((g) => ({ value: g.id, label: g.name })),
    [groups],
  );

  const checkedPosIds = useMemo(
    () => Object.keys(checkedPos).filter((id) => checkedPos[id]),
    [checkedPos],
  );
  const checkedGroupIds = useMemo(
    () => Object.keys(checkedGroup).filter((id) => checkedGroup[id]),
    [checkedGroup],
  );

  const allPosChecked =
    displayPositions.length > 0 && displayPositions.every((d) => checkedPos[d.id]);
  const somePosChecked =
    displayPositions.some((d) => checkedPos[d.id]) && !allPosChecked;

  const allGroupChecked =
    displayGroups.length > 0 && displayGroups.every((g) => checkedGroup[g.id]);
  const someGroupChecked =
    displayGroups.some((g) => checkedGroup[g.id]) && !allGroupChecked;

  useEffect(() => {
    setCheckedPos({});
    setCheckedGroup({});
  }, [
    tab,
    search,
    filters.code,
    filters.name,
    filters.groupId,
    filters.createdBy,
    filters.from,
    filters.to,
    filters.status,
  ]);

  function togglePosCheck(id: string) {
    setCheckedPos((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function toggleAllPos(on: boolean) {
    setCheckedPos((prev) => {
      const next = { ...prev };
      for (const d of displayPositions) {
        if (on) next[d.id] = true;
        else delete next[d.id];
      }
      return next;
    });
  }

  function toggleGroupCheck(id: string) {
    setCheckedGroup((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function toggleAllGroup(on: boolean) {
    setCheckedGroup((prev) => {
      const next = { ...prev };
      for (const g of displayGroups) {
        if (on) next[g.id] = true;
        else delete next[g.id];
      }
      return next;
    });
  }

  function exportTableCsv() {
    if (tab === 'groups') {
      downloadCsv(
        `position-groups-${new Date().toISOString().slice(0, 10)}.csv`,
        displayGroups.map((r) => {
          const obj: Record<string, string> = {};
          for (const k of visibleGroupCols)
            obj[groupPrefs.labelOf(k)] = positionGroupCell(r, k);
          return obj;
        }),
      );
      return;
    }
    downloadCsv(
      `positions-${new Date().toISOString().slice(0, 10)}.csv`,
      displayPositions.map((r) => {
        const obj: Record<string, string> = {};
        for (const k of visiblePosCols) obj[posPrefs.labelOf(k)] = positionCell(r, k);
        return obj;
      }),
    );
  }

  async function deletePosition(id: string) {
    if (!(await confirm('Удалить должность?'))) return;
    setBusy(true);
    try {
      await apiFetch(`/api/organization/positions/${id}`, { method: 'DELETE' });
      setSelectedId(null);
      setCheckedPos((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка удаления');
    } finally {
      setBusy(false);
    }
  }

  async function runBulkPositions(action: 'activate' | 'deactivate' | 'delete') {
    const targets = filteredPositions.filter((d) => checkedPos[d.id]);
    if (!targets.length) return;

    if (action === 'delete') {
      if (!(await confirm(`Удалить выбранные должности (${targets.length} шт.)?`))) {
        return;
      }
    }

    setBusy(true);
    setError('');
    let failed = 0;
    try {
      for (const d of targets) {
        try {
          if (action === 'delete') {
            await apiFetch(`/api/organization/positions/${d.id}`, {
              method: 'DELETE',
            });
          } else {
            const isActive = action === 'activate';
            if (d.isActive === isActive) continue;
            await apiFetch(`/api/organization/positions/${d.id}/active`, {
              method: 'PATCH',
              body: JSON.stringify({ isActive }),
            });
          }
        } catch {
          failed += 1;
        }
      }
      setCheckedPos({});
      setSelectedId(null);
      await load();
      if (failed > 0) setError(`Часть операций не выполнена: ${failed}`);
    } finally {
      setBusy(false);
    }
  }

  async function runBulkGroups(action: 'activate' | 'deactivate' | 'delete') {
    const targets = filteredGroups.filter((g) => checkedGroup[g.id]);
    if (!targets.length) return;

    if (action === 'delete') {
      if (!(await confirm(`Удалить выбранные группы (${targets.length} шт.)?`))) {
        return;
      }
    }

    setBusy(true);
    setError('');
    let failed = 0;
    try {
      for (const g of targets) {
        try {
          if (action === 'delete') {
            await apiFetch(`/api/catalog/position-groups/${g.id}`, {
              method: 'DELETE',
            });
          } else {
            const isActive = action === 'activate';
            if (g.isActive === isActive) continue;
            await apiFetch(`/api/catalog/position-groups/${g.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ isActive }),
            });
          }
        } catch {
          failed += 1;
        }
      }
      setCheckedGroup({});
      setSelectedGroupId(null);
      await load();
      if (failed > 0) setError(`Часть операций не выполнена: ${failed}`);
    } finally {
      setBusy(false);
    }
  }

  const pageTitle = tab === 'groups' ? 'Группы должностей' : 'Должности';
  const pageSubtitle =
    tab === 'groups'
      ? 'Группы должностей организации'
      : 'Штатные должности организации';

  return (
    <div className={list.wrap}>
      <TablePrefsModals prefs={prefs} />
      <PageSubnav groupKey="positions" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-id-badge" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>{pageTitle}</h1>
          <p className={shared.pageSubtitle}>{pageSubtitle}</p>
        </div>
        <div className={shared.pageHeaderActions}>
          <div className={list.searchWrap}>
            <i className={`fas fa-search ${list.searchIcon}`} aria-hidden />
            <input
              className={list.search}
              placeholder="Поиск…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Поиск"
            />
          </div>
        </div>
      </div>

      <div className={list.toolbar}>
        <div className={list.leftActions}>
          {tab === 'groups' ? (
            canWrite ? (
              <button
                type="button"
                className={list.createBtn}
                onClick={() => openGroupForm()}
              >
                <i className="fas fa-plus" aria-hidden />
                Создать
              </button>
            ) : null
          ) : canWrite ? (
            <>
              <button type="button" className={list.createBtn} onClick={openCreate}>
                <i className="fas fa-plus" aria-hidden />
                Создать
              </button>
              <Link href="/positions/import" className={list.importBtn}>
                <i className="fas fa-file-import" aria-hidden />
                Импорт
              </Link>
            </>
          ) : null}
        </div>

        <div className={list.rightTools}>
          <span className={list.countBadge}>
            {tab === 'positions'
              ? `${filteredPositions.length} / ${positions.length}`
              : `${filteredGroups.length} / ${groups.length}`}
          </span>
          <button
            type="button"
            className={
              filtersOpen ? `${list.iconBtn} ${list.iconBtnActive}` : list.iconBtn
            }
            onClick={() => setFiltersOpen((v) => !v)}
            title="Фильтр"
            aria-label="Фильтр"
          >
            <i className="fas fa-filter" aria-hidden />
          </button>
          <button
            type="button"
            className={list.iconBtn}
            onClick={() => void load()}
            title="Обновить"
            aria-label="Обновить"
          >
            <i className="fas fa-sync-alt" aria-hidden />
          </button>
          <TablePrefsMenuButton prefs={prefs} onExport={exportTableCsv} />
        </div>
      </div>

      {filtersOpen ? (
        <div className={list.filterBand}>
          <FilterPanel
            inline
            urlSync
            fields={
              tab === 'positions'
                ? [
                    { type: 'text', key: 'code', label: 'Код', placeholder: 'Поиск...' },
                    { type: 'text', key: 'name', label: 'Название', placeholder: 'Поиск...' },
                    {
                      type: 'select',
                      key: 'groupId',
                      label: 'Группа должностей',
                      multiple: false,
                      options: groupFilterOptions,
                    },
                    {
                      type: 'text',
                      key: 'createdBy',
                      label: 'Создал',
                      placeholder: 'Поиск...',
                    },
                    {
                      type: 'dateRange',
                      fromKey: 'from',
                      toKey: 'to',
                      label: 'Дата создания',
                    },
                    {
                      type: 'select',
                      key: 'status',
                      label: 'Статус',
                      multiple: false,
                      options: [
                        { value: 'active', label: 'Активный' },
                        { value: 'inactive', label: 'Неактивный' },
                      ],
                    },
                  ]
                : [
                    { type: 'text', key: 'code', label: 'Код', placeholder: 'Поиск...' },
                    { type: 'text', key: 'name', label: 'Название', placeholder: 'Поиск...' },
                    {
                      type: 'select',
                      key: 'status',
                      label: 'Статус',
                      multiple: false,
                      options: [
                        { value: 'active', label: 'Активный' },
                        { value: 'inactive', label: 'Неактивный' },
                      ],
                    },
                  ]
            }
          />
        </div>
      ) : null}

      {error ? <p className={list.error}>{error}</p> : null}

      {tab === 'positions' && canWrite && checkedPosIds.length > 0 ? (
        <div className={list.bulkBar}>
          <span className={list.bulkMeta}>
            Выбрано: <strong>{checkedPosIds.length}</strong>
          </span>
          <button
            type="button"
            className={list.bulkBtn}
            disabled={busy}
            onClick={() => void runBulkPositions('activate')}
          >
            <i className="fas fa-check" aria-hidden />
            Активный
          </button>
          <button
            type="button"
            className={list.bulkBtn}
            disabled={busy}
            onClick={() => void runBulkPositions('deactivate')}
          >
            <i className="fas fa-pause" aria-hidden />
            Неактивный
          </button>
          <button
            type="button"
            className={`${list.bulkBtn} ${list.bulkDanger}`}
            disabled={busy}
            onClick={() => void runBulkPositions('delete')}
          >
            <i className="fas fa-trash-alt" aria-hidden />
            Удалить
          </button>
          <button
            type="button"
            className={list.bulkGhost}
            disabled={busy}
            onClick={() => setCheckedPos({})}
          >
            Снять выделение
          </button>
        </div>
      ) : null}

      {tab === 'groups' && canWrite && checkedGroupIds.length > 0 ? (
        <div className={list.bulkBar}>
          <span className={list.bulkMeta}>
            Выбрано: <strong>{checkedGroupIds.length}</strong>
          </span>
          <button
            type="button"
            className={list.bulkBtn}
            disabled={busy}
            onClick={() => void runBulkGroups('activate')}
          >
            <i className="fas fa-check" aria-hidden />
            Активный
          </button>
          <button
            type="button"
            className={list.bulkBtn}
            disabled={busy}
            onClick={() => void runBulkGroups('deactivate')}
          >
            <i className="fas fa-pause" aria-hidden />
            Неактивный
          </button>
          <button
            type="button"
            className={`${list.bulkBtn} ${list.bulkDanger}`}
            disabled={busy}
            onClick={() => void runBulkGroups('delete')}
          >
            <i className="fas fa-trash-alt" aria-hidden />
            Удалить
          </button>
          <button
            type="button"
            className={list.bulkGhost}
            disabled={busy}
            onClick={() => setCheckedGroup({})}
          >
            Снять выделение
          </button>
        </div>
      ) : null}

      {tab === 'positions' ? (
        <div className={list.tableWrap}>
          <div className={list.tableScroll}>
            <table className={list.table}>
              <thead>
                <tr>
                  <th className={list.checkCol}>
                    <input
                      type="checkbox"
                      checked={allPosChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = somePosChecked;
                      }}
                      onChange={(e) => toggleAllPos(e.target.checked)}
                      aria-label="Выбрать все"
                    />
                  </th>
                  {visiblePosCols.map((key) => (
                    <th key={key}>{posPrefs.labelOf(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayPositions.map((d) => {
                  const open = selectedId === d.id;
                  const isChecked = Boolean(checkedPos[d.id]);
                  return (
                    <Fragment key={d.id}>
                      <tr
                        className={open || isChecked ? list.rowSelected : undefined}
                        onClick={() => setSelectedId(open ? null : d.id)}
                        style={{ cursor: 'pointer' }}
                      >
                        <td className={list.checkCol}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => togglePosCheck(d.id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Выбрать ${d.code || d.name}`}
                          />
                        </td>
                        {visiblePosCols.map((key) => {
                          if (key === 'name') {
                            return (
                              <td key={key} className={list.nameCell}>
                                {d.name}
                              </td>
                            );
                          }
                          if (key === 'isActive') {
                            return (
                              <td key={key}>
                                <StatusBadge active={d.isActive} />
                              </td>
                            );
                          }
                          return (
                            <td key={key}>{positionCell(d, key) || '—'}</td>
                          );
                        })}
                      </tr>
                      {open ? (
                        <tr className={list.actionsRow}>
                          <td colSpan={posColCount}>
                            <div className={list.rowActions}>
                              {canWrite ? (
                                <Link href={`/positions/${d.id}/edit`}>
                                  <i className="fas fa-pen" aria-hidden />
                                  Изменить
                                </Link>
                              ) : null}
                              <Link href={`/employees?positionId=${d.id}`}>
                                <i className="fas fa-users" aria-hidden />
                                Сотрудники
                              </Link>
                              {canWrite ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    try {
                                      await apiFetch(
                                        `/api/organization/positions/${d.id}/active`,
                                        {
                                          method: 'PATCH',
                                          body: JSON.stringify({
                                            isActive: !d.isActive,
                                          }),
                                        },
                                      );
                                      await load();
                                    } catch (err) {
                                      setError(
                                        err instanceof Error ? err.message : 'Ошибка',
                                      );
                                    }
                                  }}
                                >
                                  <i
                                    className={`fas ${d.isActive ? 'fa-pause' : 'fa-check'}`}
                                    aria-hidden
                                  />
                                  {d.isActive ? 'Неактивный' : 'Активный'}
                                </button>
                              ) : null}
                              {canWrite ? (
                                <button
                                  type="button"
                                  className={list.danger}
                                  disabled={busy}
                                  onClick={() => void deletePosition(d.id)}
                                >
                                  <i className="fas fa-trash-alt" aria-hidden />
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
                {displayPositions.length === 0 ? (
                  <tr>
                    <td colSpan={posColCount} className={list.empty}>
                      Нет данных
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <div className={list.footer}>
            <p>
              Показано{' '}
              <strong>
                {filteredPositions.length === 0 ? 0 : 1}–{filteredPositions.length}
              </strong>{' '}
              из <strong>{filteredPositions.length}</strong>
            </p>
          </div>
        </div>
      ) : null}

      {tab === 'groups' ? (
        <div className={list.tableWrap}>
          <div className={list.tableScroll}>
            <table className={list.table}>
              <thead>
                <tr>
                  <th className={list.checkCol}>
                    <input
                      type="checkbox"
                      checked={allGroupChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = someGroupChecked;
                      }}
                      onChange={(e) => toggleAllGroup(e.target.checked)}
                      aria-label="Выбрать все"
                    />
                  </th>
                  {visibleGroupCols.map((key) => (
                    <th key={key}>{groupPrefs.labelOf(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayGroups.map((g) => {
                  const open = selectedGroupId === g.id;
                  const isChecked = Boolean(checkedGroup[g.id]);
                  return (
                    <Fragment key={g.id}>
                      <tr
                        className={open || isChecked ? list.rowSelected : undefined}
                        onClick={() => setSelectedGroupId(open ? null : g.id)}
                        style={{ cursor: 'pointer' }}
                      >
                        <td className={list.checkCol}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleGroupCheck(g.id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Выбрать ${g.code || g.name}`}
                          />
                        </td>
                        {visibleGroupCols.map((key) => {
                          if (key === 'name') {
                            return (
                              <td key={key} className={list.nameCell}>
                                {g.name}
                              </td>
                            );
                          }
                          if (key === 'isActive') {
                            return (
                              <td key={key}>
                                <StatusBadge active={g.isActive} />
                              </td>
                            );
                          }
                          return (
                            <td key={key}>{positionGroupCell(g, key) || '—'}</td>
                          );
                        })}
                      </tr>
                      {open ? (
                        <tr className={list.actionsRow}>
                          <td colSpan={groupColCount}>
                            <div className={list.rowActions}>
                              {canWrite ? (
                                <button type="button" onClick={() => openGroupForm(g)}>
                                  <i className="fas fa-pen" aria-hidden />
                                  Изменить
                                </button>
                              ) : null}
                              <Link href={`/positions?tab=positions&groupId=${g.id}`}>
                                <i className="fas fa-id-badge" aria-hidden />
                                Должности
                              </Link>
                              {canWrite ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    try {
                                      await apiFetch(
                                        `/api/catalog/position-groups/${g.id}`,
                                        {
                                          method: 'PATCH',
                                          body: JSON.stringify({
                                            isActive: !g.isActive,
                                          }),
                                        },
                                      );
                                      await load();
                                    } catch (err) {
                                      setError(
                                        err instanceof Error ? err.message : 'Ошибка',
                                      );
                                    }
                                  }}
                                >
                                  <i
                                    className={`fas ${g.isActive ? 'fa-pause' : 'fa-check'}`}
                                    aria-hidden
                                  />
                                  {g.isActive ? 'Неактивный' : 'Активный'}
                                </button>
                              ) : null}
                              {canWrite ? (
                                <button
                                  type="button"
                                  className={list.danger}
                                  disabled={busy}
                                  onClick={async () => {
                                    if (!(await confirm('Удалить группу?'))) return;
                                    try {
                                      await apiFetch(
                                        `/api/catalog/position-groups/${g.id}`,
                                        { method: 'DELETE' },
                                      );
                                      setSelectedGroupId(null);
                                      await load();
                                    } catch (err) {
                                      setError(
                                        err instanceof Error ? err.message : 'Ошибка',
                                      );
                                    }
                                  }}
                                >
                                  <i className="fas fa-trash-alt" aria-hidden />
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
                {displayGroups.length === 0 ? (
                  <tr>
                    <td colSpan={groupColCount} className={list.empty}>
                      Нет данных
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <div className={list.footer}>
            <p>
              Показано{' '}
              <strong>
                {filteredGroups.length === 0 ? 0 : 1}–{filteredGroups.length}
              </strong>{' '}
              из <strong>{filteredGroups.length}</strong>
            </p>
          </div>
        </div>
      ) : null}

      <FormModal
        open={canWrite && createOpen}
        title="Должность (создание)"
        onClose={closeCreate}
        width="lg"
        footer={
          <>
            <button
              type="submit"
              form={CREATE_FORM_ID}
              className={modal.btnPrimary}
              disabled={createSaving}
            >
              {createSaving ? 'Сохранение…' : 'Сохранить'}
            </button>
            <button type="button" className={modal.btnGhost} onClick={closeCreate}>
              Закрыть
            </button>
          </>
        }
      >
        <PositionForm
          mode="create"
          variant="modal"
          formId={CREATE_FORM_ID}
          onSavingChange={setCreateSaving}
          onSaved={() => {
            closeCreate();
            void load();
          }}
        />
      </FormModal>

      <FormModal
        open={canWrite && groupOpen}
        title={
          groupEditId ? 'Группа должностей (изменение)' : 'Группа должностей (создание)'
        }
        onClose={closeGroupForm}
        width="sm"
        footer={
          <>
            <button
              type="button"
              className={modal.btnPrimary}
              disabled={groupSaving}
              onClick={() => void saveGroup()}
            >
              {groupSaving ? 'Сохранение…' : 'Сохранить'}
            </button>
            <button type="button" className={modal.btnGhost} onClick={closeGroupForm}>
              Закрыть
            </button>
          </>
        }
      >
        {groupError ? <p className={modal.error}>{groupError}</p> : null}
        <div className={modal.fields}>
          <label className={modal.field}>
            <span>
              Название <em className={modal.req}>*</em>
            </span>
            <input value={groupName} onChange={(e) => setGroupName(e.target.value)} />
          </label>
          <label className={modal.field}>
            <span>Код</span>
            <input
              value={groupCode}
              onChange={(e) => setGroupCode(e.target.value)}
              placeholder="авто"
            />
          </label>
          <label className={modal.radio}>
            <input
              type="checkbox"
              checked={groupActive}
              onChange={(e) => setGroupActive(e.target.checked)}
            />
            Активный
          </label>
        </div>
      </FormModal>
    </div>
  );
}

export default function PositionsPage() {
  return (
    <Suspense fallback={<p className={list.empty}>Загрузка…</p>}>
      <PositionsPageInner />
    </Suspense>
  );
}
