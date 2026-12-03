'use client';

import { Fragment, Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { confirm } from '@/lib/dialogs';
import { FilterPanel, matchesFilterValue, useFilterFromUrl } from '@/components/FilterPanel';
import { MonthPeriodPicker } from '@/components/MonthPeriodPicker';
import { runListBulk, togglePage, toggleSelect } from '@/components/ListBulkBar';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateTimesheets } from '@/lib/role-access';
import { downloadCsv } from '@/lib/csv';
import { formatMonthRu } from '@/lib/fine-policies';
import { padNumber, type TimesheetSheetRow } from '@/lib/timesheets';
import { TimesheetFormModal } from './TimesheetFormModal';
import { TimesheetSettingsModal } from './TimesheetSettingsModal';
import styles from './page.module.css';
import shared from '../../../page-shared.module.css';

const PATH = '/payroll/timesheets';
const PAGE_SIZE = 50;
const COL_COUNT = 6;
const FILTER_KEYS = ['q', 'number', 'posted', 'from', 'to', 'divisionId', 'month'] as const;

type Opt = { id: string; label: string };

function fmtDate(iso?: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('ru-RU', { timeZone: 'UTC' });
}

function TimesheetsInner() {
  const canWrite = canMutateTimesheets(getSession()?.user?.role);
  const router = useRouter();
  const searchParams = useSearchParams();
  const filters = useFilterFromUrl([...FILTER_KEYS]);
  const q = filters.q;

  const [sheets, setSheets] = useState<TimesheetSheetRow[]>([]);
  const [divisions, setDivisions] = useState<Opt[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [searchDraft, setSearchDraft] = useState(q);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(
    Boolean(filters.number || filters.posted || filters.from || filters.to || filters.divisionId),
  );

  const monthFilter = filters.month;

  async function load() {
    setError('');
    setLoading(true);
    const attempt = async () => {
      const lookups = await apiFetch<{ divisions?: Opt[] }>('/api/catalog/lookups');
      setDivisions(lookups.divisions || []);
      setSheets(await apiFetch<TimesheetSheetRow[]>('/api/payroll/timesheets'));
    };
    try {
      await attempt();
    } catch (e) {
      try {
        await new Promise((r) => setTimeout(r, 400));
        await attempt();
      } catch (e2) {
        setError(e2 instanceof Error ? e2.message : 'Ошибка загрузки');
        setSheets([]);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setSearchDraft(q);
  }, [q]);

  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setModalOpen(true);
    }
  }, [searchParams]);

  const filteredRows = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return sheets.filter((r) => {
      if (filters.number && !String(r.number || '').includes(filters.number.trim())) return false;
      if (filters.posted === 'yes' && r.status !== 'posted') return false;
      if (filters.posted === 'no' && r.status === 'posted') return false;
      if (!matchesFilterValue(filters.divisionId, r.divisionId)) return false;
      if (monthFilter) {
        const m = monthFilter.slice(0, 7);
        if (r.month.slice(0, 7) !== m && r.docDate.slice(0, 7) !== m) return false;
      }
      if (filters.from && r.docDate < filters.from) return false;
      if (filters.to && r.docDate > filters.to) return false;
      if (!qq) return true;
      return [fmtDate(r.docDate), padNumber(r.number), formatMonthRu(r.month), r.division?.name]
        .join(' ')
        .toLowerCase()
        .includes(qq);
    });
  }, [sheets, q, filters.number, filters.posted, filters.divisionId, filters.from, filters.to, monthFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const paged = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const pageIds = paged.map((r) => r.id);
  const allPageChecked = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const somePageChecked = pageIds.some((id) => selected.has(id)) && !allPageChecked;
  const selectedRows = sheets.filter((r) => selected.has(r.id));
  const postCount = selectedRows.filter((r) => r.status === 'draft').length;
  const cancelCount = selectedRows.filter((r) => r.status === 'posted').length;
  const deleteCount = selectedRows.filter((r) => r.status !== 'posted').length;

  function patchUrl(next: Record<string, string | null>) {
    const sp = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(next)) {
      if (!v) sp.delete(k);
      else sp.set(k, v);
    }
    const qs = sp.toString();
    router.replace(qs ? `${PATH}?${qs}` : PATH, { scroll: false });
  }

  function openCreate() {
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    if (searchParams.get('create') === '1') {
      patchUrl({ create: null });
    }
  }

  async function bulk(kind: 'post' | 'cancel' | 'delete') {
    const ids =
      kind === 'post'
        ? selectedRows.filter((r) => r.status === 'draft').map((r) => r.id)
        : kind === 'cancel'
          ? selectedRows.filter((r) => r.status === 'posted').map((r) => r.id)
          : selectedRows.filter((r) => r.status !== 'posted').map((r) => r.id);
    if (!ids.length) return;
    setBusy(true);
    setError('');
    try {
      const ok = await runListBulk({
        path:
          kind === 'post'
            ? '/api/payroll/timesheets/bulk-post'
            : kind === 'cancel'
              ? '/api/payroll/timesheets/bulk-cancel'
              : '/api/payroll/timesheets/bulk-delete',
        ids,
        message:
          kind === 'delete'
            ? 'Удалить выбранные документы?'
            : kind === 'post'
              ? 'Провести выбранные документы?'
              : 'Отменить проведение выбранных документов?',
        variant: kind === 'delete' ? 'danger' : undefined,
      });
      if (!ok) return;
      setSelected(new Set());
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  }

  async function runSheet(row: TimesheetSheetRow, action: 'post' | 'cancel' | 'delete') {
    setBusy(true);
    setError('');
    try {
      if (action === 'delete') {
        if (!(await confirm({ message: 'Удалить документ?', variant: 'danger' }))) return;
        await apiFetch(`/api/payroll/timesheets/${row.id}`, { method: 'DELETE' });
      } else {
        await apiFetch(`/api/payroll/timesheets/${row.id}/${action}`, { method: 'POST' });
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    downloadCsv(
      `timesheets.csv`,
      filteredRows.map((r) => ({
        Дата: fmtDate(r.docDate),
        Номер: padNumber(r.number),
        Месяц: formatMonthRu(r.month),
        Подразделение: r.division?.name || '',
        Проведен: r.status === 'posted' ? 'Да' : 'Нет',
      })),
    );
  }

  return (
    <div className={styles.wrap}>
      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeWage}`}>
          <i className="fas fa-calendar-check" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Табели</h1>
          <p className={shared.pageSubtitle}>
            Учёт рабочего времени по подразделениям и проведение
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

      <div className={styles.toolbar}>
        <div className={styles.leftActions}>
          {canWrite ? (
            <button type="button" className={styles.createBtn} onClick={openCreate}>
              <i className="fas fa-plus" aria-hidden />
              Создать
            </button>
          ) : null}
          {canWrite ? (
            <button
              type="button"
              className={styles.toolBtn}
              onClick={() => setSettingsOpen(true)}
            >
              <i className="fas fa-cog" aria-hidden />
              Настройки
            </button>
          ) : null}
        </div>

        <div className={styles.rightTools}>
          <span className={styles.countBadge}>
            {filteredRows.length} / {sheets.length}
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
          <div className={styles.pager}>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Предыдущая страница"
            >
              <i className="fas fa-chevron-left" aria-hidden />
            </button>
            <span className={styles.pagerMeta}>
              {Math.min(page, pageCount)} / {pageCount}
            </span>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={page >= pageCount}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Следующая страница"
            >
              <i className="fas fa-chevron-right" aria-hidden />
            </button>
          </div>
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
          fields={[
            { type: 'text', key: 'number', label: 'Номер', placeholder: 'Поиск...' },
            { type: 'dateRange', label: 'Период' },
            {
              type: 'divisionId',
              key: 'divisionId',
              label: 'Подразделение',
              searchable: true,
              options: divisions.map((d) => ({ value: d.id, label: d.label })),
            },
            { type: 'postedChecks', key: 'posted', label: 'Проведен' },
          ]}
        />
        <MonthPeriodPicker
          className={styles.monthPicker}
          label="Месяц"
          value={monthFilter}
          onChange={(next) => patchUrl({ month: next })}
        />
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      {canWrite && selected.size > 0 ? (
        <div className={styles.bulkBar}>
          <span className={styles.bulkMeta}>
            Выбрано: <strong>{selected.size}</strong>
          </span>
          {postCount > 0 ? (
            <button
              type="button"
              className={styles.bulkBtn}
              disabled={busy}
              onClick={() => void bulk('post')}
            >
              <i className="fas fa-check" aria-hidden />
              Провести ({postCount})
            </button>
          ) : null}
          {cancelCount > 0 ? (
            <button
              type="button"
              className={styles.bulkBtn}
              disabled={busy}
              onClick={() => void bulk('cancel')}
            >
              <i className="fas fa-rotate-left" aria-hidden />
              Отменить ({cancelCount})
            </button>
          ) : null}
          {deleteCount > 0 ? (
            <button
              type="button"
              className={`${styles.bulkBtn} ${styles.bulkDanger}`}
              disabled={busy}
              onClick={() => void bulk('delete')}
            >
              <i className="fas fa-trash" aria-hidden />
              Удалить ({deleteCount})
            </button>
          ) : null}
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
                    onChange={(e) =>
                      setSelected(togglePage(selected, pageIds, e.target.checked))
                    }
                    aria-label="Выбрать все"
                  />
                </th>
                <th>
                  Дата <span className={styles.sortMark}>↑</span>
                </th>
                <th>Номер</th>
                <th>Месяц</th>
                <th>Подразделение</th>
                <th>Проведен</th>
              </tr>
            </thead>
            <tbody>
              {loading && paged.length === 0 ? (
                <tr>
                  <td colSpan={COL_COUNT} className={styles.empty}>
                    Загрузка…
                  </td>
                </tr>
              ) : null}
              {!loading && paged.length === 0 ? (
                <tr>
                  <td colSpan={COL_COUNT} className={styles.empty}>
                    Нет данных — нажмите «Создать»
                  </td>
                </tr>
              ) : null}
              {paged.map((row) => {
                const open = focusId === row.id;
                const isChecked = selected.has(row.id);
                return (
                  <Fragment key={row.id}>
                    <tr
                      onClick={() => setFocusId(open ? null : row.id)}
                      style={{ cursor: 'pointer' }}
                      className={open || isChecked ? styles.rowSelected : undefined}
                    >
                      <td
                        className={styles.checkCol}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) =>
                            setSelected(toggleSelect(selected, row.id, e.target.checked))
                          }
                          aria-label={`Выбрать ${padNumber(row.number) || 'табель'}`}
                        />
                      </td>
                      <td className={styles.dateCell}>{fmtDate(row.docDate)}</td>
                      <td className={styles.docNumber}>{padNumber(row.number) || '—'}</td>
                      <td className={styles.nameCell}>{formatMonthRu(row.month)}</td>
                      <td className={styles.noteCell}>
                        {row.division?.name ? (
                          <span className={styles.divisionChip} title={row.division.name}>
                            <i className="fas fa-sitemap" aria-hidden />
                            {row.division.name}
                          </span>
                        ) : (
                          <span className={styles.divisionEmpty}>Не указано</span>
                        )}
                      </td>
                      <td>
                        {row.status === 'posted' ? (
                          <span className={styles.statusPosted}>Проведен</span>
                        ) : row.status === 'cancelled' ? (
                          <span className={styles.statusCancelled}>Отменен</span>
                        ) : (
                          <span className={styles.statusDraft}>Черновик</span>
                        )}
                      </td>
                    </tr>
                    {open ? (
                      <tr className={styles.actionsRow}>
                        <td colSpan={COL_COUNT}>
                          <div className={styles.rowActions}>
                            <Link href={`${PATH}/${row.id}`}>
                              <i className="fas fa-eye" aria-hidden />
                              Просмотреть
                            </Link>
                            {row.status === 'draft' ? (
                              <Link href={`${PATH}/${row.id}/edit`}>
                                <i className="fas fa-pen" aria-hidden />
                                Изменить
                              </Link>
                            ) : null}
                            {row.status === 'draft' ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void runSheet(row, 'post')}
                              >
                                <i className="fas fa-check" aria-hidden />
                                Провести
                              </button>
                            ) : null}
                            {row.status === 'posted' ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void runSheet(row, 'cancel')}
                              >
                                <i className="fas fa-rotate-left" aria-hidden />
                                Отменить
                              </button>
                            ) : null}
                            {row.status !== 'posted' ? (
                              <button
                                type="button"
                                className={styles.danger}
                                disabled={busy}
                                onClick={() => void runSheet(row, 'delete')}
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
            Показано <strong>{paged.length}</strong> из <strong>{filteredRows.length}</strong>
          </p>
        </div>
      </div>

      <TimesheetFormModal
        open={canWrite && modalOpen}
        onClose={closeModal}
        onSaved={(id, openAfter) => {
          closeModal();
          if (openAfter && id) router.push(`${PATH}/${id}/edit`);
          else void load();
        }}
      />

      <TimesheetSettingsModal
        open={canWrite && settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => undefined}
      />
    </div>
  );
}

export function TimesheetsPage() {
  return (
    <Suspense fallback={<p className={shared.muted}>Загрузка…</p>}>
      <TimesheetsInner />
    </Suspense>
  );
}
