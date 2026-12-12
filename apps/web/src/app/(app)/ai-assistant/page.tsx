'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateAiProviders } from '@/lib/role-access';
import { confirm } from '@/lib/dialogs';
import { AI_ACTIVE_CONV_KEY, SUGGESTIONS, groupConversations, type AiConversationItem, type AiFilters, type AiStatus } from '@/lib/ai';
import { useSetUrlParams, useUrlParam } from '@/lib/use-url-state';
import shared from '../../page-shared.module.css';
import rs from '../catalog/recruitment.module.css';
import ai from './ai.module.css';
import { Composer, MessageList, useAutoScroll } from './ChatThread';
import { ProvidersSettings } from './ProvidersSettings';
import { AssistantMark } from './AssistantMark';
import { useAiChat } from './useAiChat';

type Division = { id: string; name: string; isActive?: boolean };

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function periodPresets(now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const q = Math.floor(m / 3) * 3;
  return [
    { id: 'month', label: 'Этот месяц', from: ymd(new Date(y, m, 1)), to: ymd(now) },
    { id: 'prev', label: 'Прошлый месяц', from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) },
    { id: 'quarter', label: 'Этот квартал', from: ymd(new Date(y, q, 1)), to: ymd(now) },
    { id: 'year', label: 'Этот год', from: ymd(new Date(y, 0, 1)), to: ymd(now) },
    { id: 'last-year', label: 'Прошлый год', from: ymd(new Date(y - 1, 0, 1)), to: ymd(new Date(y - 1, 11, 31)) },
  ];
}

function FilterBar({
  filters,
  divisions,
  disabled,
  onChange,
}: {
  filters: AiFilters;
  divisions: Division[];
  disabled: boolean;
  onChange: (f: AiFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  const presets = useMemo(() => periodPresets(), []);
  const preset = presets.find((p) => p.from === filters.from && p.to === filters.to)?.id ?? (filters.from || filters.to ? 'custom' : '');
  const selected = new Set(filters.divisionIds ?? []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const toggleDivision = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange({ ...filters, divisionIds: [...next] });
  };

  const names = divisions.filter((d) => selected.has(d.id)).map((d) => d.name);
  const shown = divisions.filter((d) => !q || d.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className={ai.filterBar}>
      <span className={ai.filterLabel}>
        <i className="fas fa-filter" aria-hidden /> Фильтры отчёта
      </span>
      <select
        value={preset}
        disabled={disabled}
        aria-label="Период"
        onChange={(e) => {
          const p = presets.find((x) => x.id === e.target.value);
          if (p) onChange({ ...filters, from: p.from, to: p.to });
          else if (!e.target.value) onChange({ ...filters, from: undefined, to: undefined });
        }}
      >
        <option value="">Период: по запросу</option>
        {presets.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
        {preset === 'custom' ? <option value="custom">Свой период</option> : null}
      </select>
      <input
        type="date"
        value={filters.from ?? ''}
        max={filters.to || undefined}
        disabled={disabled}
        aria-label="С"
        onChange={(e) => onChange({ ...filters, from: e.target.value || undefined })}
      />
      <span className={rs.muted}>—</span>
      <input
        type="date"
        value={filters.to ?? ''}
        min={filters.from || undefined}
        disabled={disabled}
        aria-label="По"
        onChange={(e) => onChange({ ...filters, to: e.target.value || undefined })}
      />
      <div className={ai.divPicker} ref={boxRef}>
        <button type="button" className={ai.divBtn} onClick={() => setOpen((o) => !o)} disabled={disabled} title={names.join(', ')}>
          <i className="fas fa-sitemap" aria-hidden />{' '}
          {names.length === 0 ? 'Все подразделения' : names.length === 1 ? names[0] : `Подразделений: ${names.length}`}
          <i className="fas fa-chevron-down" aria-hidden />
        </button>
        {open ? (
          <div className={ai.divMenu}>
            <input type="search" placeholder="Найти подразделение…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            <div className={ai.divList}>
              {shown.map((d) => (
                <label key={d.id} className={ai.divItem}>
                  <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggleDivision(d.id)} />
                  {d.name}
                </label>
              ))}
              {!shown.length ? <p className={rs.muted}>Ничего не найдено</p> : null}
            </div>
            {selected.size ? (
              <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => onChange({ ...filters, divisionIds: [] })}>
                Сбросить выбор
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {filters.from || filters.to || selected.size ? (
        <button type="button" className={`${rs.btn} ${rs.btnSm}`} disabled={disabled} onClick={() => onChange({})}>
          <i className="fas fa-times" aria-hidden /> Сбросить
        </button>
      ) : null}
    </div>
  );
}

function ChatTab({
  isAdmin,
  onOpenSettings,
  onBusy,
}: {
  isAdmin: boolean;
  onOpenSettings: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [convId] = useUrlParam('c', '');
  const setParams = useSetUrlParams();
  const [items, setItems] = useState<AiConversationItem[]>([]);
  const [draftFilters, setDraftFilters] = useState<AiFilters>({});
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [name, setName] = useState('');
  const [listError, setListError] = useState('');

  useEffect(() => {
    const parts = (getSession()?.user.fullName ?? '').trim().split(/\s+/);
    setName(parts[1] ?? parts[0] ?? '');
  }, []);

  const loadList = useCallback(async () => {
    try {
      setItems(await apiFetch<AiConversationItem[]>('/api/ai/conversations'));
      setListError('');
    } catch (e) {
      setListError(e instanceof Error ? e.message : 'Не удалось загрузить список бесед');
    }
  }, []);

  const onConvCreated = useCallback((id: string) => setParams({ c: id }), [setParams]);
  const chat = useAiChat({
    convId,
    onConvCreated,
    onChanged: loadList,
    draftFilters,
    page: () => ({ path: '/ai-assistant', title: 'AI-ассистент' }),
  });
  const { conv } = chat;
  useEffect(() => {
    onBusy(chat.sending || chat.pending);
    return () => onBusy(false);
  }, [chat.sending, chat.pending, onBusy]);
  const scrollRef = useAutoScroll(conv);

  useEffect(() => {
    if (convId) window.localStorage.setItem(AI_ACTIVE_CONV_KEY, convId);
  }, [convId]);

  useEffect(() => {
    void loadList();
    apiFetch<AiStatus>('/api/ai/status')
      .then(setStatus)
      .catch(() => setStatus(null));
    apiFetch<Division[]>('/api/organization/divisions')
      .then((d) => setDivisions(d.filter((x) => x.isActive !== false).sort((a, b) => a.name.localeCompare(b.name, 'ru'))))
      .catch(() => setDivisions([]));
  }, [loadList]);

  const filters = conv ? conv.filters : draftFilters;

  const changeFilters = (f: AiFilters) => {
    if (!conv) setDraftFilters(f);
    else void chat.patch({ filters: f });
  };

  const newChat = () => {
    setParams({ c: '' });
    chat.setConv(null);
    setDraftFilters({});
    chat.setError('');
  };

  const remove = async (item: AiConversationItem) => {
    if (!(await confirm(`Удалить беседу «${item.title}»?`))) return;
    try {
      await apiFetch(`/api/ai/conversations/${item.id}`, { method: 'DELETE' });
      setItems((list) => list.filter((x) => x.id !== item.id));
      if (item.id === convId) newChat();
    } catch (e) {
      chat.setError(e instanceof Error ? e.message : 'Не удалось удалить');
    }
  };

  const groups = groupConversations(items);
  const notConfigured = status !== null && !status.configured;

  return (
    <div className={ai.layout}>
      <aside className={ai.side}>
        <button type="button" className={ai.newBtn} onClick={newChat}>
          <i className="fas fa-plus" aria-hidden /> Новая беседа
        </button>
        <div className={ai.convList}>
          {groups.map((g) => (
            <div key={g.label}>
              <div className={ai.groupLabel}>{g.label}</div>
              {g.items.map((c) => (
                <div key={c.id} className={c.id === convId ? ai.convActive : ai.conv}>
                  <button type="button" className={ai.convTitle} onClick={() => setParams({ c: c.id })} title={c.title}>
                    <i className="far fa-comment-dots" aria-hidden /> {c.title}
                  </button>
                  <button type="button" className={ai.convDel} onClick={() => void remove(c)} aria-label="Удалить беседу">
                    <i className="fas fa-trash-alt" aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          ))}
          {listError ? (
            <p className={ai.sideEmpty} role="alert">
              {listError}{' '}
              <button type="button" className={ai.newBtn} style={{ marginTop: 8 }} onClick={() => void loadList()}>
                Повторить
              </button>
            </p>
          ) : !items.length ? (
            <p className={ai.sideEmpty}>Бесед пока нет</p>
          ) : null}
        </div>
      </aside>

      <section className={ai.chat}>
        <FilterBar filters={filters} divisions={divisions} disabled={chat.pending} onChange={changeFilters} />

        <div className={ai.messages} ref={scrollRef}>
          {notConfigured ? (
            <div className={ai.setupCard}>
              <i className="fas fa-key" aria-hidden />
              <div>
                <strong>AI-модели ещё не подключены</strong>
                {isAdmin ? (
                  <p>
                    Добавьте хотя бы один бесплатный ключ (Google Gemini, Groq, OpenRouter и др.). Лучше несколько — если у
                    одного закончится лимит, ассистент продолжит на следующем.
                  </p>
                ) : (
                  <p>Попросите администратора подключить AI-модели в разделе «AI-ассистент → Настройки».</p>
                )}
                {isAdmin ? (
                  <button type="button" className={rs.btnPrimary} onClick={onOpenSettings}>
                    <i className="fas fa-cog" aria-hidden /> Открыть настройки
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {!conv?.messages.length ? (
            <div className={ai.hello}>
              <div className={ai.helloIcon}>
                <AssistantMark pending={chat.sending || chat.pending} />
              </div>
              <h2>{name ? `${name}, чем помочь?` : 'Чем помочь?'}</h2>
              <p className={rs.muted}>
                Спросите о данных платформы, поручите задачу (создать, изменить, согласовать запись) или приложите файл —
                ассистент выполнит её в пределах ваших прав, покажет каждый шаг и объяснит, как сделать это самому.
              </p>
              <div className={ai.suggest}>
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" onClick={() => void chat.send(s)} disabled={notConfigured || chat.sending}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <MessageList conv={conv} chat={chat} onRetry={(t) => void chat.send(t)} />
          )}
        </div>

        <Composer chat={chat} disabled={notConfigured} placeholder="Спросите, поручите задачу или приложите файл…" />
        <p className={ai.hint}>
          Ассистент действует с вашими правами доступа. Изменения в системе выполняются только после вашего подтверждения.
        </p>
      </section>
    </div>
  );
}

function AssistantInner() {
  const [tab] = useUrlParam('tab', 'chat');
  const setParams = useSetUrlParams();
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setRole(getSession()?.user.role ?? ''), []);
  const isAdmin = canMutateAiProviders(role);
  const current = isAdmin && tab === 'settings' ? 'settings' : 'chat';

  return (
    <div className={rs.wrap}>
      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${ai.markBadge}`}>
          <AssistantMark pending={busy} />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>AI-ассистент</h1>
          <p className={shared.pageSubtitle}>Ответы, презентации и выполнение задач по данным платформы</p>
        </div>
        {isAdmin ? (
          <div className={shared.pageHeaderActions}>
            <div className={rs.tabs} role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={current === 'chat'}
                className={current === 'chat' ? rs.tabActive : rs.tab}
                onClick={() => setParams({ tab: '' })}
              >
                <i className="fas fa-comments" aria-hidden /> Чат
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={current === 'settings'}
                className={current === 'settings' ? rs.tabActive : rs.tab}
                onClick={() => setParams({ tab: 'settings' })}
              >
                <i className="fas fa-cog" aria-hidden /> Настройки
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {current === 'settings' ? (
        <ProvidersSettings />
      ) : (
        <ChatTab isAdmin={isAdmin} onOpenSettings={() => setParams({ tab: 'settings' })} onBusy={setBusy} />
      )}
    </div>
  );
}

export default function AiAssistantPage() {
  return (
    <Suspense fallback={null}>
      <AssistantInner />
    </Suspense>
  );
}
