'use client';

import { confirm } from '@/lib/dialogs';
import { Fragment, Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FilterPanel, matchesFilterValue, useFilterFromUrl } from '@/components/FilterPanel';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateAllowancePolicies } from '@/lib/role-access';
import { downloadCsv } from '@/lib/csv';
import { formatMonthRu } from '@/lib/fine-policies';
import {
  ALLOWANCE_SCOPE_TABS,
  parseAllowanceScope,
  type AllowancePolicyRow,
  type AllowanceScope,
} from '@/lib/allowance-policies';
import { AllowancePolicyFormModal } from './AllowancePolicyFormModal';
import styles from './page.module.css';
import shared from '../../../page-shared.module.css';

const PATH = '/payroll/allowance-policies';
const PAGE_SIZE = 50;
const FILTER_KEYS = ['q', 'name', 'month', 'isActive', 'divisionId', 'scheduleId'] as const;

type Opt = { id: string; label: string };

function AllowancePoliciesInner() {
  const canWrite = canMutateAllowancePolicies(getSession()?.user?.role);
  const router = useRouter();
  const searchParams = useSearchParams();
  const filters = useFilterFromUrl([...FILTER_KEYS]);
  const q = filters.q;
  const scope: AllowanceScope = parseAllowanceScope(searchParams.get('tab'));

  const [rows, setRows] = useState<AllowancePolicyRow[]>([]);
  const [schedules, setSchedules] = useState<Opt[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [searchDraft, setSearchDraft] = useState(q);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(
    Boolean(
      filters.name ||
        filters.month ||
        filters.isActive ||
        filters.divisionId ||
        filters.scheduleId,
    ),
  );

  const colCount = scope === 'company' ? 4 : 5;

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (filters.name && !(r.name || '').toLowerCase().includes(filters.name.toLowerCase())) {
        return false;
      }
      if (filters.month) {
        const blob = `${formatMonthRu(r.month)} ${r.month}`.toLowerCase();
        if (!blob.includes(filters.month.toLowerCase())) return false;
      }
      if (filters.isActive === '1' && r.isActive === false) return false;
      if (filters.isActive === '0' && r.isActive !== false) return false;
      if (!matchesFilterValue(filters.divisionId, r.divisionId)) return false;
      if (!matchesFilterValue(filters.scheduleId, r.scheduleId)) return false;
      if (!qq) return true;
      return [formatMonthRu(r.month), r.name, r.division?.name, r.schedule?.name]
        .join(' ')
        .toLowerCase()
        .includes(qq);
    });
  }, [
    rows,
    q,
    filters.name,
    filters.month,
    filters.isActive,
    filters.divisionId,
    filters.scheduleId,
  ]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pageIds = paged.map((r) => r.id);

  const allPageChecked = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const somePageChecked = pageIds.some((id) => selected.has(id)) && !allPageChecked;

  const selectedRows = useMemo(
    () => rows.filter((r) => selected.has(r.id)),
    [rows, selected],
  );
  const activateCount = selectedRows.filter((r) => r.isActive === false).length;
  const deactivateCount = selectedRows.filter((r) => r.isActive !== false).length;

  useEffect(() => {
    setPage(1);
    setSelected(new Set());
    setFocusId(null);
  }, [
    q,
    scope,
    filters.name,
    filters.month,
    filters.isActive,
    filters.divisionId,
    filters.scheduleId,
  ]);

  useEffect(() => {
    setSearchDraft(q);
  }, [q]);

  useEffect(() => {
    if (canWrite && searchParams.get('create') === '1') setModalOpen(true);
  }, [searchParams]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<AllowancePolicyRow[]>(
        `/api/payroll/allowance-policies?scope=${encodeURIComponent(scope)}`,
      );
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  useEffect(() => {
    apiFetch<{ schedules?: Opt[] }>('/api/catalog/lookups')
      .then((d) => setSchedules(d.schedules || []))
      .catch(() => setSchedules([]));
  }, []);

  function patchUrl(patch: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    const qs = params.toString();
    router.replace(qs ? `${PATH}?${qs}` : PATH, { scroll: false });
  }

  function setScope(next: AllowanceScope) {
    patchUrl({ tab: next === 'company' ? null : next });
  }

  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllPage(on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of pageIds) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function closeModal() {
    setModalOpen(false);
    if (searchParams.get('create') === '1') patchUrl({ create: null });
  }

  function editHref(id: string) {
    return `${PATH}/${id}/edit${scope === 'company' ? '' : `?tab=${scope}`}`;
  }

  async function deleteIds(ids: string[], message?: string) {
    if (!ids.length) return;
    if (!(await confirm(message || `Удалить выбранные политики (${ids.length} шт.)?`))) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/payroll/allowance-policies/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      });
      setSelected(new Set());
      setFocusId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка удаления');
    } finally {
      setBusy(false);
    }
  }

  async function setActive(targets: AllowancePolicyRow[], value: boolean) {
    const list = targets.filter((r) => (r.isActive !== false) !== value);
    if (!list.length) return;
    setBusy(true);
    setError('');
    let failed = 0;
    try {
      for (const row of list) {
        try {
          await apiFetch(`/api/payroll/allowance-policies/${row.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive: value }),
          });
        } catch {
          failed += 1;
        }
      }
      await load();
      if (failed > 0) setError(`Часть операций не выполнена: ${failed}`);
    } finally {
      setBusy(false);
    }
  }

  async function copyRows(targets: AllowancePolicyRow[]) {
    if (!targets.length) return;
    setBusy(true);
    setError('');
    let failed = 0;
    try {
      for (const row of targets) {
        try {
          await apiFetch(`/api/payroll/allowance-policies/${row.id}/copy`, {
            method: 'POST',
          });
        } catch {
          failed += 1;
        }
      }
      setFocusId(null);
      await load();
      if (failed > 0) setError(`Часть операций не выполнена: ${failed}`);
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    downloadCsv(
      `allowance-policies-${scope}.csv`,
      filtered.map((r) => ({
        Месяц: formatMonthRu(r.month),
        Название: r.name || '',
        Подразделение: r.division?.name || '',
        'График работы': r.schedule?.name || '',
        Статус: r.isActive === false ? 'Неактивный' : 'Активный',
      })),
    );
  }

  const filterFields = [
    { type: 'text' as const, key: 'month', label: 'Месяц', placeholder: 'Поиск...' },
    { type: 'text' as const, key: 'name', label: 'Название', placeholder: 'Поиск...' },
    ...(scope === 'division'
      ? [{ type: 'divisionId' as const, key: 'divisionId', label: 'Подразделение' }]
      : []),
    ...(scope === 'schedule'
      ? [
          {
            type: 'select' as const,
            key: 'scheduleId',
            label: 'График работы',
            options: schedules.map((s) => ({ value: s.id, label: s.label })),
          },
        ]
      : []),
    { type: 'isActive' as const, key: 'isActive', label: 'Статус' },
  ];

  return (
    <div className={styles.wrap}>
      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeWage}`}>
          <i className="fas fa-hand-holding-usd" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Политика доплат</h1>
          <p className={shared.pageSubtitle}>
            Правила доплат по времени суток, подразделениям и графикам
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
                if (e.key === 'Enter') patchUrl({ q: searchDraft.trim() || null });
              }}
              aria-label="Поиск"
            />
          </div>
        </div>
      </div>

      <div className={styles.tabs}>
        {ALLOWANCE_SCOPE_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={scope === t.id ? styles.tabOn : styles.tab}
            onClick={() => setScope(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={styles.toolbar}>
        <div className={styles.leftActions}>
          {canWrite ? (
            <button
              type="button"
              className={styles.createBtn}
              onClick={() => setModalOpen(true)}
            >
              <i className="fas fa-plus" aria-hidden />
              Создать
            </button>
          ) : null}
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
            onClick={exportCsv}
            title="CSV"
            aria-label="Экспорт CSV"
          >
            <i className="fas fa-file-csv" aria-hidden />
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
        </div>
      </div>

      <div className={styles.filterBand}>
        <FilterPanel
          inline
          urlSync
          open={filtersOpen}
          onToggle={() => setFiltersOpen((v) => !v)}
          fields={filterFields}
        />
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      {canWrite && selected.size > 0 ? (
        <div className={styles.bulkBar}>
          <span className={styles.bulkMeta}>
            Выбрано: <strong>{selected.size}</strong>
          </span>
          <button
            type="button"
            className={styles.bulkBtn}
            disabled={busy || activateCount === 0}
            onClick={() => void setActive(selectedRows, true)}
          >
            <i className="fas fa-check" aria-hidden />
            Активировать{activateCount ? ` (${activateCount})` : ''}
          </button>
          <button
            type="button"
            className={styles.bulkBtn}
            disabled={busy || deactivateCount === 0}
            onClick={() => void setActive(selectedRows, false)}
          >
            <i className="fas fa-ban" aria-hidden />
            Деактивировать{deactivateCount ? ` (${deactivateCount})` : ''}
          </button>
          <button
            type="button"
            className={styles.bulkBtn}
            disabled={busy}
            onClick={() => void copyRows(selectedRows)}
          >
            <i className="fas fa-copy" aria-hidden />
            Скопировать
          </button>
          <button
            type="button"
            className={`${styles.bulkBtn} ${styles.bulkDanger}`}
            disabled={busy}
            onClick={() => void deleteIds(Array.from(selected))}
          >
            <i className="fas fa-trash" aria-hidden />
            Удалить
          </button>
          <button
            type="button"
            className={styles.bulkGhost}
            disabled={busy}
            onClick={() => setSelected(new Set())}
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
                <th>
                  Месяц
                  <span className={styles.sortMark}>↑</span>
                </th>
                <th>Название</th>
                {scope === 'division' ? <th>Подразделение</th> : null}
                {scope === 'schedule' ? <th>График работы</th> : null}
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {loading && filtered.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className={styles.empty}>
                    Загрузка…
                  </td>
                </tr>
              ) : null}
              {!loading && filtered.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className={styles.empty}>
                    Нет данных — нажмите «Создать»
                  </td>
                </tr>
              ) : null}
              {paged.map((row) => {
                const open = focusId === row.id;
                const isChecked = selected.has(row.id);
                const active = row.isActive !== false;
                return (
                  <Fragment key={row.id}>
                    <tr
                      className={open || isChecked ? styles.rowSelected : undefined}
                      onClick={() => setFocusId(open ? null : row.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td className={styles.checkCol}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleRow(row.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Выбрать ${formatMonthRu(row.month)}`}
                        />
                      </td>
                      <td className={styles.nameCell}>{formatMonthRu(row.month)}</td>
                      <td className={styles.textCell}>{row.name || '—'}</td>
                      {scope === 'division' ? (
                        <td className={styles.mutedCell}>{row.division?.name || '—'}</td>
                      ) : null}
                      {scope === 'schedule' ? (
                        <td className={styles.mutedCell}>{row.schedule?.name || '—'}</td>
                      ) : null}
                      <td>
                        {active ? (
                          <span className={styles.statusActive}>Активный</span>
                        ) : (
                          <span className={styles.statusMuted}>Неактивный</span>
                        )}
                      </td>
                    </tr>
                    {open && canWrite ? (
                      <tr className={styles.actionsRow}>
                        <td colSpan={colCount}>
                          <div className={styles.rowActions}>
                            <button
                              type="button"
                              onClick={() => router.push(editHref(row.id))}
                            >
                              <i className="fas fa-pen" aria-hidden />
                              Изменить
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void setActive([row], !active)}
                            >
                              <i
                                className={active ? 'fas fa-ban' : 'fas fa-check'}
                                aria-hidden
                              />
                              {active ? 'Деактивировать' : 'Активировать'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void copyRows([row])}
                            >
                              <i className="fas fa-copy" aria-hidden />
                              Скопировать
                            </button>
                            <button
                              type="button"
                              className={styles.danger}
                              disabled={busy}
                              onClick={() =>
                                void deleteIds(
                                  [row.id],
                                  `Удалить «${formatMonthRu(row.month)}»?`,
                                )
                              }
                            >
                              <i className="fas fa-trash" aria-hidden />
                              Удалить
                            </button>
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
            Показано <strong>{paged.length}</strong> из <strong>{filtered.length}</strong>
          </p>
          <div className={styles.pager}>
            <button
              type="button"
              className={styles.pagerBtn}
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Назад"
            >
              <i className="fas fa-chevron-left" aria-hidden />
            </button>
            <span className={styles.pagerMeta}>
              {Math.min(page, pageCount)} / {pageCount}
            </span>
            <button
              type="button"
              className={styles.pagerBtn}
              disabled={page >= pageCount}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Вперёд"
            >
              <i className="fas fa-chevron-right" aria-hidden />
            </button>
          </div>
        </div>
      </div>

      <AllowancePolicyFormModal
        open={canWrite && modalOpen}
        scope={scope}
        onClose={closeModal}
        onSaved={(id, openAfter) => {
          closeModal();
          if (openAfter && id) {
            router.push(editHref(id));
            return;
          }
          void load();
        }}
      />
    </div>
  );
}

export function AllowancePoliciesPage() {
  return (
    <Suspense fallback={<p className={styles.empty}>Загрузка…</p>}>
      <AllowancePoliciesInner />
    </Suspense>
  );
}
