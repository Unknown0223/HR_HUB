'use client';
import { confirm } from '@/lib/dialogs';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { FilterPanel, matchesFilterValue, useFilterFromUrl } from '@/components/FilterPanel';
import { FormModal } from '@/components/FormModal';
import modal from '@/components/form-modal.module.css';
import { PageSubnav } from '@/components/PageSubnav';
import {
  TablePrefsMenuButton,
  TablePrefsModals,
  useTablePrefs,
} from '@/components/table-prefs';
import { apiDownload, apiFetch, getSession } from '@/lib/api';
import { canMutateDivisions } from '@/lib/role-access';
import type { ColumnDef } from '@/lib/catalog-columns';
import { downloadCsv } from '@/lib/csv';
import { downloadXlsxViaApi } from '@/lib/excel';
import { prefsConfigFromColumns } from '@/lib/table-field-defs/from-columns';
import { useUrlParam } from '@/lib/use-url-state';
import { DivisionForm } from './DivisionForm';
import list from './list.module.css';
import chart from './org-chart.module.css';
import shared from '../../page-shared.module.css';

type Tab = 'tree' | 'divisions' | 'groups';
const TABS = ['divisions', 'tree', 'groups'] as const;

const DIV_FILTER_KEYS = [
  'q',
  'code',
  'name',
  'groupId',
  'createdBy',
  'from',
  'to',
  'status',
] as const;

const DIVISION_COLUMNS: ColumnDef[] = [
  { key: 'code', label: 'Код' },
  { key: 'name', label: 'Название' },
  { key: 'manager', label: 'Руководитель' },
  { key: 'divisionGroup', label: 'Группа подразделений' },
  { key: 'createdBy', label: 'Создал' },
  { key: 'createdAt', label: 'Дата создания' },
  { key: 'isActive', label: 'Статус' },
  { key: 'childrenCount', label: 'Кол-во подразделений' },
];

const DIVISION_GROUP_COLUMNS: ColumnDef[] = [
  { key: 'code', label: 'Код' },
  { key: 'name', label: 'Название' },
  { key: 'divisionsCount', label: 'Количество отделов' },
  { key: 'createdBy', label: 'Создал' },
  { key: 'createdAt', label: 'Дата создания' },
  { key: 'isActive', label: 'Статус' },
];

const divisionPrefsCfg = prefsConfigFromColumns({
  storageKey: 'hrhub.table.divisions.v1',
  title: 'Подразделения',
  columns: DIVISION_COLUMNS,
  defaultColumns: [
    'code',
    'name',
    'manager',
    'divisionGroup',
    'createdBy',
    'createdAt',
    'isActive',
  ],
  defaultSearchKeys: ['code', 'name'],
  defaultSort: [{ key: 'name', dir: 'asc' }],
});

const divisionGroupPrefsCfg = prefsConfigFromColumns({
  storageKey: 'hrhub.table.division-groups.v1',
  title: 'Группы отделов',
  columns: DIVISION_GROUP_COLUMNS,
  defaultColumns: DIVISION_GROUP_COLUMNS.map((c) => c.key),
  defaultSearchKeys: ['code', 'name'],
  defaultSort: [{ key: 'name', dir: 'asc' }],
});

type Division = {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  isActive: boolean;
  createdAt?: string;
  createdByLabel?: string | null;
  manager?: {
    id: string;
    firstName: string;
    lastName: string;
    middleName?: string | null;
    tabNumber?: string;
    position?: { name: string; code?: string } | null;
  } | null;
  divisionGroup?: { id: string; name: string; code: string } | null;
  _count?: { children: number; employees: number };
};

type DivisionGroupRow = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt?: string;
  _count?: { divisions?: number };
};

type EmpPreview = {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string | null;
  photoUrl: string | null;
  positionName: string | null;
};

type TreeNode = {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  managerId: string | null;
  isActive: boolean;
  employeeCount: number;
  childDivisionCount: number;
  manager: {
    id: string;
    firstName: string;
    lastName: string;
    middleName: string | null;
    photoUrl: string | null;
    positionName: string | null;
  } | null;
  employeesPreview: EmpPreview[];
  children: TreeNode[];
};

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span className={active ? list.badgeOk : list.badgeWarn}>
      {active ? 'Активный' : 'Неактивный'}
    </span>
  );
}

function fullName(p: {
  lastName: string;
  firstName: string;
  middleName?: string | null;
}) {
  return [p.lastName, p.firstName, p.middleName].filter(Boolean).join(' ');
}

function headerClass(level: number) {
  if (level <= 0) return chart.lvl0;
  if (level === 1) return chart.lvl1;
  if (level === 2) return chart.lvl2;
  return chart.lvl3;
}

function isStubNode(node: TreeNode): boolean {
  const hasKids = (node.children?.length ?? 0) > 0;
  return !node.manager && node.employeeCount === 0 && !hasKids;
}

function preferredRoot(nodes: TreeNode[]): TreeNode | null {
  if (!nodes.length) return null;
  const hq = nodes.find((n) => n.code.toUpperCase() === 'HQ');
  if (hq) return hq;
  return [...nodes].sort(
    (a, b) =>
      b.childDivisionCount + b.employeeCount - (a.childDivisionCount + a.employeeCount),
  )[0];
}

function findChild(node: TreeNode, id: string): TreeNode | undefined {
  return (node.children ?? []).find((c) => c.id === id);
}

function empCountLabel(n: number) {
  return n === 1 ? '1 сотрудник' : `${n} сотрудника(ов)`;
}

function collectIds(nodes: TreeNode[], depth: number, maxDepth: number, out: Set<string>) {
  for (const n of nodes) {
    if (!n.children?.length) continue;
    if (depth < maxDepth) out.add(n.id);
    collectIds(n.children, depth + 1, maxDepth, out);
  }
  return out;
}

function LadderRow({
  node,
  level,
  open,
  onToggle,
}: {
  node: TreeNode;
  level: number;
  open: Set<string>;
  onToggle: (id: string) => void;
}) {
  const kids = node.children ?? [];
  const isOpen = open.has(node.id);
  return (
    <li className={chart.ladderItem}>
      <div className={chart.ladderRow}>
        {kids.length ? (
          <button
            type="button"
            className={chart.ladderToggle}
            onClick={() => onToggle(node.id)}
            aria-expanded={isOpen}
            aria-label={isOpen ? 'Свернуть' : 'Развернуть'}
          >
            <i className={`fas ${isOpen ? 'fa-minus' : 'fa-plus'}`} aria-hidden />
          </button>
        ) : (
          <span className={chart.ladderLeaf} aria-hidden />
        )}
        <span className={`${chart.ladderCode} ${headerClass(level)}`}>{node.code || node.name}</span>
        <div className={chart.ladderMain}>
          <div className={chart.ladderName}>{node.name}</div>
          <div className={chart.ladderMgr}>
            {node.manager ? (
              <>
                <i className="fas fa-user-tie" aria-hidden /> {fullName(node.manager)}
                {node.manager.positionName ? (
                  <span className={chart.ladderMgrPos}> · {node.manager.positionName}</span>
                ) : null}
              </>
            ) : (
              <span className={chart.emptyMgr}>Руководитель не назначен</span>
            )}
          </div>
        </div>
        <div className={chart.ladderStats}>
          <Link className={chart.empLink} href={`/employees?divisionId=${node.id}`}>
            <i className="fas fa-users" aria-hidden /> {empCountLabel(node.employeeCount)}
          </Link>
          {node.childDivisionCount ? (
            <span className={chart.ladderSub}>
              <i className="fas fa-sitemap" aria-hidden /> {node.childDivisionCount}
            </span>
          ) : null}
        </div>
      </div>
      {kids.length && isOpen ? (
        <ul className={chart.ladderList}>
          {kids.map((k) => (
            <LadderRow key={k.id} node={k} level={level + 1} open={open} onToggle={onToggle} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function LadderTree({ roots }: { roots: TreeNode[] }) {
  const visible = useMemo(
    () => roots.filter((r) => !isStubNode(r) || r.children?.length),
    [roots],
  );
  const [open, setOpen] = useState<Set<string>>(() => collectIds(visible, 0, 2, new Set()));

  function toggle(id: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className={chart.ladder}>
      <div className={chart.ladderActions}>
        <button
          type="button"
          className={chart.footerBtn}
          onClick={() => setOpen(collectIds(visible, 0, Infinity, new Set()))}
        >
          Развернуть все
        </button>
        <button type="button" className={chart.footerBtn} onClick={() => setOpen(new Set())}>
          Свернуть все
        </button>
      </div>
      <ul className={`${chart.ladderList} ${chart.ladderRoot}`}>
        {visible.map((r) => (
          <LadderRow key={r.id} node={r} level={0} open={open} onToggle={toggle} />
        ))}
      </ul>
    </div>
  );
}

function OrgCard({
  node,
  level,
  compact,
  stubsOpen,
  onToggleStubs,
}: {
  node: TreeNode;
  level: number;
  compact?: boolean;
  stubsOpen?: boolean;
  onToggleStubs?: () => void;
}) {
  const stubCount = (node.children ?? []).filter(isStubNode).length;

  return (
    <div className={[chart.card, compact ? chart.miniCard : ''].filter(Boolean).join(' ')}>
      <div className={`${chart.cardHeader} ${headerClass(level)}`}>
        <span>{node.code || node.name}</span>
      </div>
      <div className={chart.body}>
        <div className={chart.manager}>
          {node.manager ? (
            <div className={chart.managerMeta}>
              <div className={chart.managerName}>{fullName(node.manager)}</div>
              <div className={chart.managerTitle}>
                {node.manager.positionName || 'Руководитель'}
              </div>
            </div>
          ) : (
            <span className={chart.emptyMgr}>Руководитель не назначен</span>
          )}
        </div>
        <div className={chart.staffBlock}>
          <div className={chart.staffRow}>
            <i className="fas fa-users" aria-hidden />
            <Link
              className={chart.empLink}
              href={`/employees?divisionId=${node.id}`}
            >
              {empCountLabel(node.employeeCount)}
            </Link>
          </div>
        </div>
      </div>
      <div className={chart.cardFooter}>
        <span>Кол-во подразделений: {node.childDivisionCount}</span>
        {stubCount > 0 && onToggleStubs ? (
          <button type="button" className={chart.footerBtn} onClick={onToggleStubs}>
            {stubsOpen ? 'Скрыть' : 'Показать'}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function StubPanel({ nodes }: { nodes: TreeNode[] }) {
  if (!nodes.length) return null;
  return (
    <div className={chart.stubPanel}>
      <div className={chart.stubTitle}>Подразделения ({nodes.length})</div>
      <div className={chart.stubGrid}>
        {nodes.map((n) => (
          <Link
            key={n.id}
            className={chart.stubChip}
            href={`/employees?divisionId=${n.id}`}
            title={n.name}
          >
            {n.code || n.name}
          </Link>
        ))}
      </div>
    </div>
  );
}

function FocusChart({ roots }: { roots: TreeNode[] }) {
  const root = useMemo(() => preferredRoot(roots), [roots]);
  const [path, setPath] = useState<string[]>([]);
  const [openStubs, setOpenStubs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!root) {
      setPath([]);
      return;
    }
    const first = (root.children ?? []).find((c) => !isStubNode(c));
    setPath(first ? [first.id] : []);
    setOpenStubs({});
  }, [root?.id]);

  if (!root) return null;

  const chain: TreeNode[] = [root];
  let cursor = root;
  for (const id of path) {
    const next = findChild(cursor, id);
    if (!next || isStubNode(next)) break;
    chain.push(next);
    cursor = next;
  }

  return (
    <div className={chart.focusStack}>
      {chain.map((node, idx) => {
        const mainKids = (node.children ?? []).filter((c) => !isStubNode(c));
        const stubs = (node.children ?? []).filter(isStubNode);
        const selectedId = path[idx];
        const showStubs = Boolean(openStubs[node.id]);
        return (
          <div key={node.id} style={{ display: 'contents' }}>
            {idx > 0 ? <div className={chart.vline} /> : null}
            <OrgCard
              node={node}
              level={idx}
              stubsOpen={showStubs}
              onToggleStubs={
                stubs.length
                  ? () =>
                      setOpenStubs((s) => ({
                        ...s,
                        [node.id]: !s[node.id],
                      }))
                  : undefined
              }
            />
            {showStubs ? <StubPanel nodes={stubs} /> : null}
            {mainKids.length ? (
              <>
                <div className={chart.vline} />
                <div className={chart.siblingBar}>
                  {mainKids.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      className={
                        selectedId === k.id ? chart.sibChipActive : chart.sibChip
                      }
                      onClick={() =>
                        setPath((prev) => {
                          const next = prev.slice(0, idx);
                          next[idx] = k.id;
                          return next;
                        })
                      }
                    >
                      {k.code || k.name}
                      {k.employeeCount ? ` · ${k.employeeCount}` : ''}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function FullBranch({ nodes, level }: { nodes: TreeNode[]; level: number }) {
  if (!nodes.length) return null;
  const single = nodes.length === 1;
  return (
    <div className={chart.childrenBlock}>
      <div className={chart.vline} />
      <div
        className={[
          chart.childrenRow,
          single ? chart.childrenRowSingle : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {nodes.map((n) => (
          <div key={n.id} className={chart.childCol}>
            <FullNode node={n} level={level} />
          </div>
        ))}
      </div>
    </div>
  );
}

function FullNode({ node, level }: { node: TreeNode; level: number }) {
  const kids = node.children ?? [];
  const stubs = kids.filter(isStubNode);
  const mainKids = kids.filter((c) => !isStubNode(c));
  const [showStubs, setShowStubs] = useState(false);

  return (
    <div className={chart.level}>
      <OrgCard
        node={node}
        level={level}
        compact
        stubsOpen={showStubs}
        onToggleStubs={
          stubs.length ? () => setShowStubs((v) => !v) : undefined
        }
      />
      {showStubs ? <StubPanel nodes={stubs} /> : null}
      {mainKids.length ? <FullBranch nodes={mainKids} level={level + 1} /> : null}
    </div>
  );
}

function FullMap({ roots }: { roots: TreeNode[] }) {
  const visible = roots.filter((r) => !isStubNode(r) || r.children?.length);
  return (
    <div className={chart.fullMap}>
      <div className={chart.roots}>
        {visible.map((root) => (
          <FullNode key={root.id} node={root} level={0} />
        ))}
      </div>
    </div>
  );
}

const CREATE_FORM_ID = 'division-create-form';

function DivisionsPageInner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [tab] = useUrlParam('tab', 'divisions', TABS);
  const filters = useFilterFromUrl(DIV_FILTER_KEYS);
  const divPrefs = useTablePrefs(divisionPrefsCfg);
  const groupPrefs = useTablePrefs(divisionGroupPrefsCfg);
  const prefs = tab === 'groups' ? groupPrefs : divPrefs;
  const canWrite = canMutateDivisions(getSession()?.user?.role);
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [groups, setGroups] = useState<DivisionGroupRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [checkedDiv, setCheckedDiv] = useState<Record<string, boolean>>({});
  const [checkedGroup, setCheckedGroup] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chartMode, setChartMode] = useState<'ladder' | 'focus' | 'full'>('ladder');
  const [createOpen, setCreateOpen] = useState(false);
  const [createSaving, setCreateSaving] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupSaving, setGroupSaving] = useState(false);
  const [groupError, setGroupError] = useState('');
  const [groupCode, setGroupCode] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupActive, setGroupActive] = useState(true);
  const exportRef = useRef<HTMLDivElement>(null);

  async function load() {
    try {
      const [t, d, g] = await Promise.all([
        apiFetch<TreeNode[]>('/api/organization/divisions/tree'),
        apiFetch<Division[]>('/api/organization/divisions'),
        apiFetch<DivisionGroupRow[]>('/api/catalog/division-groups'),
      ]);
      setTree(t);
      setDivisions(d);
      setGroups(Array.isArray(g) ? g : []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (searchParams?.get('create') === '1') openCreate();
  }, [searchParams]);

  // Dashboard donut deep-link: ?highlight=<divisionId> selects + scrolls to the row.
  useEffect(() => {
    const highlight = searchParams?.get('highlight');
    if (!highlight || !divisions.length) return;
    if (!divisions.some((d) => d.id === highlight)) return;
    setSelectedId(highlight);
    const timer = window.setTimeout(() => {
      document
        .querySelector(`[data-division-id="${CSS.escape(highlight)}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const params = new URLSearchParams(searchParams.toString());
      params.delete('highlight');
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [divisions, searchParams, pathname, router]);

  function openCreate() {
    setCreateSaving(false);
    setCreateOpen(true);
  }

  function closeCreate() {
    setCreateOpen(false);
    setCreateSaving(false);
    if (searchParams?.get('create') === '1') {
      const params = new URLSearchParams(searchParams.toString());
      params.delete('create');
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
  }

  function openGroupCreate() {
    setGroupCode('');
    setGroupName('');
    setGroupActive(true);
    setGroupError('');
    setGroupSaving(false);
    setGroupOpen(true);
  }

  async function saveGroup() {
    if (!groupName.trim()) {
      setGroupError('Название обязательно');
      return;
    }
    setGroupSaving(true);
    setGroupError('');
    try {
      await apiFetch('/api/catalog/division-groups', {
        method: 'POST',
        body: JSON.stringify({
          code: groupCode.trim() || `DG-${Date.now().toString(36).toUpperCase()}`,
          name: groupName.trim(),
          isActive: groupActive,
        }),
      });
      setGroupOpen(false);
      await load();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      setGroupSaving(false);
    }
  }

  useEffect(() => {
    const ac = new AbortController();
    document.addEventListener(
      'mousedown',
      (e) => {
        if (!exportRef.current?.contains(e.target as Node)) {
          setExportOpen(false);
        }
      },
      { signal: ac.signal },
    );
    return () => ac.abort();
  }, []);

  const filteredDivisions = useMemo(() => {
    const q = (filters.q || '').trim().toLowerCase();
    const codeF = (filters.code || '').trim().toLowerCase();
    const nameF = (filters.name || '').trim().toLowerCase();
    const groupF = (filters.groupId || '').trim();
    const createdByF = (filters.createdBy || '').trim().toLowerCase();
    const statusF = (filters.status || '').trim();
    const from = filters.from ? new Date(filters.from) : null;
    const to = filters.to ? new Date(filters.to) : null;
    if (to) to.setHours(23, 59, 59, 999);

    return divisions.filter((d) => {
      if (codeF && !(d.code || '').toLowerCase().includes(codeF)) return false;
      if (nameF && !(d.name || '').toLowerCase().includes(nameF)) return false;
      if (!matchesFilterValue(groupF, d.divisionGroup?.id)) return false;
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
      const blob = [
        d.code,
        d.name,
        d.createdByLabel,
        d.divisionGroup?.name,
        d.manager?.lastName,
        d.manager?.firstName,
        d.manager?.tabNumber,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return blob.includes(q);
    });
  }, [divisions, filters]);

  const filteredGroups = useMemo(() => {
    const q = (filters.q || '').trim().toLowerCase();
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
  }, [groups, filters]);

  function managerLabel(d: Division) {
    const m = d.manager;
    if (!m) return '—';
    const name = [m.lastName, m.firstName, m.middleName].filter(Boolean).join(' ');
    const pos = m.position?.code || m.position?.name;
    return [name, pos, m.tabNumber ? `(${m.tabNumber})` : null].filter(Boolean).join(' ');
  }

  function fmtCreated(iso?: string) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('ru-RU');
  }

  function divisionCell(d: Division, key: string): string {
    switch (key) {
      case 'code':
        return d.code || '';
      case 'name':
        return d.name || '';
      case 'manager': {
        const label = managerLabel(d);
        return label === '—' ? '' : label;
      }
      case 'divisionGroup':
        return d.divisionGroup?.name || '';
      case 'createdBy':
        return d.createdByLabel || 'Admin';
      case 'createdAt':
        return fmtCreated(d.createdAt);
      case 'isActive':
        return d.isActive ? 'Активный' : 'Неактивный';
      case 'childrenCount':
        return String(d._count?.children ?? 0);
      default:
        return '';
    }
  }

  function divisionGroupCell(g: DivisionGroupRow, key: string): string {
    switch (key) {
      case 'code':
        return g.code || '';
      case 'name':
        return g.name || '';
      case 'divisionsCount':
        return String(g._count?.divisions ?? 0);
      case 'createdBy':
        return 'Admin';
      case 'createdAt':
        return fmtCreated(g.createdAt);
      case 'isActive':
        return g.isActive ? 'Активный' : 'Неактивный';
      default:
        return '';
    }
  }

  const displayDivisions = useMemo(
    () => divPrefs.applySortToRows(filteredDivisions, divisionCell),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredDivisions, divPrefs.state.sort],
  );
  const displayGroups = useMemo(
    () => groupPrefs.applySortToRows(filteredGroups, divisionGroupCell),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredGroups, groupPrefs.state.sort],
  );

  const visibleDivCols = divPrefs.columns.length
    ? divPrefs.columns
    : divisionPrefsCfg.defaultColumns;
  const visibleGroupCols = groupPrefs.columns.length
    ? groupPrefs.columns
    : divisionGroupPrefsCfg.defaultColumns;
  const divColCount = 1 + visibleDivCols.length;
  const groupColCount = 1 + visibleGroupCols.length;

  const groupFilterOptions = useMemo(
    () => groups.map((g) => ({ value: g.id, label: g.name })),
    [groups],
  );

  const checkedDivIds = useMemo(
    () => Object.keys(checkedDiv).filter((id) => checkedDiv[id]),
    [checkedDiv],
  );
  const checkedGroupIds = useMemo(
    () => Object.keys(checkedGroup).filter((id) => checkedGroup[id]),
    [checkedGroup],
  );

  const allDivChecked =
    displayDivisions.length > 0 &&
    displayDivisions.every((d) => checkedDiv[d.id]);
  const someDivChecked =
    displayDivisions.some((d) => checkedDiv[d.id]) && !allDivChecked;

  const allGroupChecked =
    displayGroups.length > 0 && displayGroups.every((g) => checkedGroup[g.id]);
  const someGroupChecked =
    displayGroups.some((g) => checkedGroup[g.id]) && !allGroupChecked;

  useEffect(() => {
    setCheckedDiv({});
    setCheckedGroup({});
  }, [
    tab,
    filters.q,
    filters.code,
    filters.name,
    filters.groupId,
    filters.createdBy,
    filters.from,
    filters.to,
    filters.status,
  ]);

  function toggleDivCheck(id: string) {
    setCheckedDiv((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function toggleAllDiv(on: boolean) {
    setCheckedDiv((prev) => {
      const next = { ...prev };
      for (const d of displayDivisions) {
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
        `division-groups-${new Date().toISOString().slice(0, 10)}.csv`,
        displayGroups.map((r) => {
          const obj: Record<string, string> = {};
          for (const k of visibleGroupCols)
            obj[groupPrefs.labelOf(k)] = divisionGroupCell(r, k);
          return obj;
        }),
      );
      return;
    }
    downloadCsv(
      `divisions-${new Date().toISOString().slice(0, 10)}.csv`,
      displayDivisions.map((r) => {
        const obj: Record<string, string> = {};
        for (const k of visibleDivCols) obj[divPrefs.labelOf(k)] = divisionCell(r, k);
        return obj;
      }),
    );
  }

  async function exportOrg(format: 'xlsx' | 'csv') {
    setExportBusy(true);
    setExportOpen(false);
    try {
      if (format === 'xlsx') {
        await downloadXlsxViaApi(
          '/api/organization/divisions/export.xlsx',
          'org-structure.xlsx',
        );
      } else {
        await apiDownload(
          '/api/organization/divisions/export.csv',
          'org-structure.csv',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка экспорта');
    } finally {
      setExportBusy(false);
    }
  }

  async function deleteDivision(id: string) {
    if (!(await confirm('Удалить подразделение?'))) return;
    setBusy(true);
    try {
      await apiFetch(`/api/organization/divisions/${id}`, { method: 'DELETE' });
      setSelectedId(null);
      setCheckedDiv((prev) => {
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

  async function runBulkDivisions(action: 'activate' | 'deactivate' | 'delete') {
    const targets = filteredDivisions.filter((d) => checkedDiv[d.id]);
    if (!targets.length) return;

    if (action === 'delete') {
      if (!(await confirm(`Удалить выбранные подразделения (${targets.length} шт.)?`))) {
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
            await apiFetch(`/api/organization/divisions/${d.id}`, {
              method: 'DELETE',
            });
          } else {
            const isActive = action === 'activate';
            if (d.isActive === isActive) continue;
            await apiFetch(`/api/organization/divisions/${d.id}/active`, {
              method: 'PATCH',
              body: JSON.stringify({ isActive }),
            });
          }
        } catch {
          failed += 1;
        }
      }
      setCheckedDiv({});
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
            await apiFetch(`/api/catalog/division-groups/${g.id}`, {
              method: 'DELETE',
            });
          } else {
            const isActive = action === 'activate';
            if (g.isActive === isActive) continue;
            await apiFetch(`/api/catalog/division-groups/${g.id}`, {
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

  const subnavKey = 'divisions';

  const pageTitle =
    tab === 'groups'
      ? 'Группы отделов'
      : tab === 'tree'
        ? 'Организационная структура'
        : 'Подразделения';
  const pageSubtitle =
    tab === 'groups'
      ? 'Группы подразделений организации'
      : tab === 'tree'
        ? 'Иерархия подразделений и руководителей'
        : 'Список подразделений организации';

  return (
    <div className={list.wrap}>
      {tab !== 'tree' ? <TablePrefsModals prefs={prefs} /> : null}
      <PageSubnav groupKey={subnavKey} />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-sitemap" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>{pageTitle}</h1>
          <p className={shared.pageSubtitle}>{pageSubtitle}</p>
        </div>
      </div>

      <div className={list.toolbar}>
        <div className={list.leftActions}>
          {tab === 'tree' ? (
            <div className={list.exportWrap} ref={exportRef}>
              <button
                type="button"
                className={list.exportBtn}
                disabled={exportBusy || !tree.length}
                onClick={() => setExportOpen((v) => !v)}
              >
                <i className="fas fa-download" aria-hidden />
                {exportBusy ? '…' : 'Экспорт'}
              </button>
              {exportOpen ? (
                <div className={list.exportMenu} role="menu">
                  <button type="button" role="menuitem" onClick={() => void exportOrg('xlsx')}>
                    Excel
                  </button>
                  <button type="button" role="menuitem" onClick={() => void exportOrg('csv')}>
                    CSV
                  </button>
                </div>
              ) : null}
            </div>
          ) : tab === 'groups' ? (
            canWrite ? (
              <button
                type="button"
                className={list.createBtn}
                onClick={openGroupCreate}
              >
                <i className="fas fa-plus" aria-hidden />
                Создать
              </button>
            ) : null
          ) : canWrite ? (
            <>
              <button
                type="button"
                className={list.createBtn}
                onClick={openCreate}
              >
                <i className="fas fa-plus" aria-hidden />
                Создать
              </button>
              <Link href="/divisions/import" className={list.importBtn}>
                <i className="fas fa-file-import" aria-hidden />
                Импорт
              </Link>
            </>
          ) : null}
          {tab === 'divisions' || tab === 'groups' ? (
            <FilterPanel
              inline
              urlSync
              open={filtersOpen}
              onToggle={() => setFiltersOpen((v) => !v)}
              fields={
                tab === 'divisions'
                  ? [
                      {
                        type: 'search',
                        key: 'q',
                        placeholder: 'Поиск…',
                      },
                      { type: 'text', key: 'code', label: 'Код', placeholder: 'Код' },
                      {
                        type: 'text',
                        key: 'name',
                        label: 'Название',
                        placeholder: 'Название',
                      },
                      {
                        type: 'select',
                        key: 'groupId',
                        label: 'Группа подразделений',
                        options: groupFilterOptions,
                      },
                      {
                        type: 'text',
                        key: 'createdBy',
                        label: 'Создал',
                        placeholder: 'Создал',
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
                        options: [
                          { value: 'active', label: 'Активный' },
                          { value: 'inactive', label: 'Неактивный' },
                        ],
                      },
                    ]
                  : [
                      {
                        type: 'search',
                        key: 'q',
                        placeholder: 'Поиск по коду и названию…',
                      },
                      {
                        type: 'select',
                        key: 'status',
                        label: 'Статус',
                        options: [
                          { value: 'active', label: 'Активный' },
                          { value: 'inactive', label: 'Неактивный' },
                        ],
                      },
                    ]
              }
            />
          ) : null}
        </div>

        <div className={list.rightTools}>
          {tab !== 'tree' ? (
            <span className={list.countBadge}>
              {tab === 'divisions'
                ? `${filteredDivisions.length} / ${divisions.length}`
                : `${filteredGroups.length} / ${groups.length}`}
            </span>
          ) : null}
          {tab === 'divisions' || tab === 'groups' ? (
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
          ) : null}
          <button
            type="button"
            className={list.iconBtn}
            onClick={() => void load()}
            title="Обновить"
            aria-label="Обновить"
          >
            <i className="fas fa-sync-alt" aria-hidden />
          </button>
          {tab === 'divisions' || tab === 'groups' ? (
            <TablePrefsMenuButton prefs={prefs} onExport={exportTableCsv} />
          ) : null}
        </div>
      </div>

      {error ? <p className={list.error}>{error}</p> : null}

      {tab === 'divisions' && canWrite && checkedDivIds.length > 0 ? (
        <div className={list.bulkBar}>
          <span className={list.bulkMeta}>
            Выбрано: <strong>{checkedDivIds.length}</strong>
          </span>
          <button
            type="button"
            className={list.bulkBtn}
            disabled={busy}
            onClick={() => void runBulkDivisions('activate')}
          >
            <i className="fas fa-check" aria-hidden />
            Активный
          </button>
          <button
            type="button"
            className={list.bulkBtn}
            disabled={busy}
            onClick={() => void runBulkDivisions('deactivate')}
          >
            <i className="fas fa-pause" aria-hidden />
            Неактивный
          </button>
          <button
            type="button"
            className={`${list.bulkBtn} ${list.bulkDanger}`}
            disabled={busy}
            onClick={() => void runBulkDivisions('delete')}
          >
            <i className="fas fa-trash-alt" aria-hidden />
            Удалить
          </button>
          <button
            type="button"
            className={list.bulkGhost}
            disabled={busy}
            onClick={() => setCheckedDiv({})}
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

      {tab === 'tree' ? (
        <div className={chart.chartWrap}>
          <div className={chart.toolbar}>
            <div className={chart.modeSwitch}>
              <button
                type="button"
                className={chartMode === 'ladder' ? chart.modeBtnActive : chart.modeBtn}
                onClick={() => setChartMode('ladder')}
              >
                Лесенка
              </button>
              <button
                type="button"
                className={chartMode === 'focus' ? chart.modeBtnActive : chart.modeBtn}
                onClick={() => setChartMode('focus')}
              >
                Ветка
              </button>
              <button
                type="button"
                className={chartMode === 'full' ? chart.modeBtnActive : chart.modeBtn}
                onClick={() => setChartMode('full')}
              >
                Вся схема
              </button>
            </div>
          </div>
          {tree.length ? (
            chartMode === 'ladder' ? (
              <LadderTree roots={tree} />
            ) : chartMode === 'focus' ? (
              <FocusChart roots={tree} />
            ) : (
              <FullMap roots={tree} />
            )
          ) : (
            <p className={list.empty}>Нет данных</p>
          )}
        </div>
      ) : null}

      {tab === 'divisions' ? (
        <div className={list.tableWrap}>
          <div className={list.tableScroll}>
            <table className={list.table}>
              <thead>
                <tr>
                  <th className={list.checkCol}>
                    <input
                      type="checkbox"
                      checked={allDivChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = someDivChecked;
                      }}
                      onChange={(e) => toggleAllDiv(e.target.checked)}
                      aria-label="Выбрать все"
                    />
                  </th>
                  {visibleDivCols.map((key) => (
                    <th key={key}>{divPrefs.labelOf(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayDivisions.map((d) => {
                  const open = selectedId === d.id;
                  const isChecked = Boolean(checkedDiv[d.id]);
                  return (
                    <Fragment key={d.id}>
                      <tr
                        data-division-id={d.id}
                        className={
                          open || isChecked ? list.rowSelected : undefined
                        }
                        onClick={() => setSelectedId(open ? null : d.id)}
                        style={{ cursor: 'pointer' }}
                      >
                        <td className={list.checkCol}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleDivCheck(d.id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`Выбрать ${d.code || d.name}`}
                          />
                        </td>
                        {visibleDivCols.map((key) => {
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
                            <td key={key}>{divisionCell(d, key) || '—'}</td>
                          );
                        })}
                      </tr>
                      {open ? (
                        <tr className={list.actionsRow}>
                          <td colSpan={divColCount}>
                            <div className={list.rowActions}>
                              <Link href={`/divisions/${d.id}`}>
                                <i className="fas fa-eye" aria-hidden />
                                Просмотреть
                              </Link>
                              {canWrite ? (
                                <Link href={`/divisions/${d.id}/edit`}>
                                  <i className="fas fa-pen" aria-hidden />
                                  Изменить
                                </Link>
                              ) : null}
                              <Link href="/divisions?tab=tree">
                                <i className="fas fa-project-diagram" aria-hidden />
                                Структура
                              </Link>
                              <Link href={`/employees?divisionId=${d.id}`}>
                                <i className="fas fa-users" aria-hidden />
                                Сотрудники
                              </Link>
                              {canWrite ? (
                                <button
                                  type="button"
                                  className={list.danger}
                                  disabled={busy}
                                  onClick={() => void deleteDivision(d.id)}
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
                {displayDivisions.length === 0 ? (
                  <tr>
                    <td colSpan={divColCount} className={list.empty}>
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
                {filteredDivisions.length === 0 ? 0 : 1}–{filteredDivisions.length}
              </strong>{' '}
              из <strong>{filteredDivisions.length}</strong>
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
                        className={
                          open || isChecked ? list.rowSelected : undefined
                        }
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
                            <td key={key}>{divisionGroupCell(g, key) || '—'}</td>
                          );
                        })}
                      </tr>
                      {open ? (
                        <tr className={list.actionsRow}>
                          <td colSpan={groupColCount}>
                            <div className={list.rowActions}>
                              <Link href="/catalog/division-groups">
                                <i className="fas fa-eye" aria-hidden />
                                Просмотреть
                              </Link>
                              {canWrite ? (
                                <Link href="/catalog/division-groups">
                                  <i className="fas fa-pen" aria-hidden />
                                  Изменить
                                </Link>
                              ) : null}
                              {canWrite ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    try {
                                      await apiFetch(
                                        `/api/catalog/division-groups/${g.id}`,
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
                                        `/api/catalog/division-groups/${g.id}`,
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
        title="Подразделение (создание)"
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
        <DivisionForm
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
        title="Группа отделов (создание)"
        onClose={() => setGroupOpen(false)}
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
            <button
              type="button"
              className={modal.btnGhost}
              onClick={() => setGroupOpen(false)}
            >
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

export default function DivisionsPage() {
  return (
    <Suspense fallback={<p className={list.empty}>Загрузка…</p>}>
      <DivisionsPageInner />
    </Suspense>
  );
}
