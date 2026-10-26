'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { apiFetch } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import {
  AI_ACTIVE_CONV_KEY,
  AI_DATA_CHANGED_EVENT,
  menuHasPage,
  pageTitleFor,
  startWatch,
  stopWatch,
  type AiAction,
  type AiConversation,
  type AiMessage,
  type AiStatus,
} from '@/lib/ai';
import ai from './ai.module.css';
import { ActionPageLink, Composer, MessageList, useAutoScroll } from './ChatThread';
import { useAiChat, useAiWatchId, type AiChat } from './useAiChat';

/** Remounts the page content when the assistant changes data, so the open page shows fresh records. */
export function AiRefreshBoundary({ children }: { children: ReactNode }) {
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const bump = () => setEpoch((e) => e + 1);
    window.addEventListener(AI_DATA_CHANGED_EVENT, bump);
    return () => window.removeEventListener(AI_DATA_CHANGED_EVENT, bump);
  }, []);
  return <Fragment key={epoch}>{children}</Fragment>;
}

/** «Раздел → Страница», one text node per item so the Uzbek dictionary can translate each. */
function MenuPath({ title, fallback }: { title?: string | null; fallback: string }) {
  if (!title) return <>{fallback}</>;
  return (
    <>
      {title.split(' → ').map((part, i) => (
        <Fragment key={i}>
          {i ? ' → ' : null}
          <span>{part}</span>
        </Fragment>
      ))}
    </>
  );
}

const actionTarget = (a?: AiAction) => {
  const t = a?.view ?? a?.page;
  return t && menuHasPage(t) ? t : undefined;
};

const lastAssistant = (conv: AiConversation) =>
  [...conv.messages].reverse().find((m) => m.role === 'assistant') as AiMessage | undefined;

/**
 * While the user watches a conversation, open the page of every change the assistant makes
 * (or refresh it when already there), and stop once nothing is running or awaiting.
 */
function useFollowActions(watchId: string, conv: AiConversation | null, onStart: () => void) {
  const router = useRouter();
  const seen = useRef<Map<string, string> | null>(null);
  const startRef = useRef(onStart);
  startRef.current = onStart;

  useEffect(() => {
    if (!watchId) {
      seen.current = null;
      return;
    }
    if (!conv || conv.id !== watchId) return;
    const actions = conv.messages.flatMap((m) => m.meta?.actions ?? []);
    const go = (target?: string) => {
      if (!target) return;
      if (window.location.pathname === target) window.dispatchEvent(new Event(AI_DATA_CHANGED_EVENT));
      else router.push(target);
    };

    if (!seen.current) {
      seen.current = new Map(actions.map((a) => [a.id, a.status]));
      const live = actions.filter((a) => a.status === 'running' || a.status === 'awaiting');
      const done = actions.filter((a) => a.status === 'done');
      go(actionTarget(live.find((a) => actionTarget(a))) ?? actionTarget(done.at(-1)));
      startRef.current();
    } else {
      let target: string | undefined;
      for (const a of actions) {
        const prev = seen.current.get(a.id);
        if (prev === a.status) continue;
        seen.current.set(a.id, a.status);
        if (a.status === 'done') target = actionTarget(a) ?? target;
        else if (a.status === 'running' && !target && !window.location.pathname.startsWith(a.page ?? '\0')) target = actionTarget({ ...a, view: undefined });
      }
      go(target);
    }

    const last = lastAssistant(conv);
    const busy = conv.messages.some((m) => m.status === 'pending');
    const awaiting = last?.status === 'done' && (last.meta?.actions ?? []).some((a) => a.status === 'awaiting');
    const running = actions.some((a) => a.status === 'running');
    if (!busy && !awaiting && !running) stopWatch();
  }, [watchId, conv, router]);
}

const MODE_KEY = 'hrhub.ai.dock.mode';

/** open = full panel, mini = small live card in the bottom-left corner, closed = round button. */
type Mode = 'open' | 'mini' | 'closed';

const DOCK_SUGGESTIONS = [
  'Что можно сделать на этой странице?',
  'Покажи главное по данным этой страницы',
  'Научи меня работать с этим разделом',
];

const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_`>|]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

/** Floating assistant available on every page; the chat continues while the user navigates. */
export function AiDock() {
  const pathname = usePathname() ?? '';
  const onAiPage = pathname.startsWith('/ai-assistant');
  const [mode, setModeState] = useState<Mode>('closed');
  const [convId, setConvId] = useState('');
  const [status, setStatus] = useState<AiStatus | null>(null);

  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    window.localStorage.setItem(MODE_KEY, m);
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem(MODE_KEY);
    setModeState(saved === 'open' || saved === 'mini' ? saved : 'closed');
  }, []);

  useEffect(() => {
    // The full page may have switched conversations; follow it when the user leaves it.
    if (!onAiPage) setConvId(window.localStorage.getItem(AI_ACTIVE_CONV_KEY) ?? '');
  }, [onAiPage]);

  useEffect(() => {
    if (mode === 'open' && !status) {
      apiFetch<AiStatus>('/api/ai/status')
        .then(setStatus)
        .catch(() => setStatus(null));
    }
  }, [mode, status]);

  const remember = useCallback((id: string) => {
    setConvId(id);
    if (id) window.localStorage.setItem(AI_ACTIVE_CONV_KEY, id);
    else window.localStorage.removeItem(AI_ACTIVE_CONV_KEY);
  }, []);

  const watchId = useAiWatchId();
  useEffect(() => {
    if (watchId) remember(watchId);
  }, [watchId, remember]);

  const chat = useAiChat({
    convId: watchId || (onAiPage ? '' : convId),
    onConvCreated: remember,
    page: () => ({ path: window.location.pathname + window.location.search, title: pageTitleFor(window.location.pathname) }),
  });
  const scrollRef = useAutoScroll(mode === 'open' ? chat.conv : null);
  const working = chat.pending;
  const { setConv } = chat;

  useEffect(() => {
    // The confirmation may come from the full page or another tab: keep reloading while watching.
    if (!watchId || working) return;
    const t = window.setInterval(() => {
      apiFetch<AiConversation>(`/api/ai/conversations/${watchId}`)
        .then((c) => setConv(c))
        .catch(() => undefined);
    }, 1500);
    return () => window.clearInterval(t);
  }, [watchId, working, setConv]);

  useFollowActions(watchId, chat.conv, () => setMode('mini'));

  useEffect(() => {
    // A deleted conversation must not leave the dock stuck on an error.
    if (convId && chat.error === 'Беседа не найдена') {
      remember('');
      chat.setError('');
    }
  }, [convId, chat, remember]);

  const wasWorking = useRef(false);
  useEffect(() => {
    // A task started elsewhere (or before navigating) surfaces as the live mini card.
    if (working && !wasWorking.current && mode === 'closed') setMode('mini');
    wasWorking.current = working;
  }, [working, mode, setMode]);

  useEffect(() => {
    if (mode !== 'open') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]')) setMode('mini');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, setMode]);

  if (onAiPage) return null;

  const hasThread = Boolean(chat.conv?.messages.length);
  const notConfigured = status !== null && !status.configured;

  if (mode === 'mini' && hasThread) {
    return <MiniCard chat={chat} watching={Boolean(watchId)} onExpand={() => setMode('open')} onClose={() => setMode('closed')} />;
  }

  if (mode !== 'open') {
    return (
      <button type="button" className={ai.dockFab} onClick={() => setMode('open')} aria-label="Открыть AI-ассистента" title="AI-ассистент">
        <i className={`fas ${working ? 'fa-spinner fa-spin' : 'fa-robot'}`} aria-hidden />
        {working ? <span className={ai.dockFabBadge}>работает</span> : null}
      </button>
    );
  }

  return (
    <section className={ai.dock} aria-label="AI-ассистент">
      <header className={ai.dockHead}>
        <span className={ai.dockAvatar}>
          <i className="fas fa-robot" aria-hidden />
        </span>
        <div className={ai.dockTitle}>
          <strong>{chat.conv?.title && hasThread ? chat.conv.title : 'AI-ассистент'}</strong>
          <span>{working ? 'Выполняет задачу…' : <MenuPath title={pageTitleFor(pathname)} fallback="Готов помочь" />}</span>
        </div>
        <button
          type="button"
          className={ai.dockBtn}
          onClick={() => {
            remember('');
            chat.setConv(null);
            chat.setError('');
          }}
          disabled={working}
          title="Новая беседа"
          aria-label="Новая беседа"
        >
          <i className="fas fa-plus" aria-hidden />
        </button>
        <Link
          className={ai.dockBtn}
          href={chat.conv ? `/ai-assistant?c=${chat.conv.id}` : '/ai-assistant'}
          title="Открыть на всю страницу"
          aria-label="Открыть на всю страницу"
        >
          <i className="fas fa-expand-alt" aria-hidden />
        </Link>
        <button
          type="button"
          className={ai.dockBtn}
          onClick={() => setMode(hasThread ? 'mini' : 'closed')}
          title="Свернуть в мини-окно"
          aria-label="Свернуть"
        >
          <i className="fas fa-minus" aria-hidden />
        </button>
      </header>

      <div className={ai.dockMessages} ref={scrollRef}>
        {notConfigured ? (
          <div className={ai.setupCard}>
            <i className="fas fa-key" aria-hidden />
            <div>
              <strong>AI-модели ещё не подключены</strong>
              <p>Администратор может добавить ключи в разделе «AI-ассистент → Настройки».</p>
            </div>
          </div>
        ) : null}
        {hasThread && chat.conv ? (
          <MessageList conv={chat.conv} chat={chat} onRetry={(t) => void chat.send(t)} />
        ) : (
          <div className={ai.dockHello}>
            <p>
              Задайте вопрос, поручите задачу или приложите файл. Ассистент работает с вашими правами, показывает каждый шаг
              и спрашивает подтверждение перед изменениями. Сверните окно — ход работы останется виден в углу экрана.
            </p>
            {DOCK_SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => void chat.send(s)} disabled={notConfigured || chat.sending}>
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <Composer chat={chat} disabled={notConfigured} compact />
    </section>
  );
}

/** Compact live view of the latest reply: current steps, confirmations and finished changes. */
function MiniCard({
  chat,
  watching,
  onExpand,
  onClose,
}: {
  chat: AiChat;
  watching: boolean;
  onExpand: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const conv = chat.conv!;
  const last = [...conv.messages].reverse().find((m) => m.role === 'assistant') as AiMessage | undefined;
  const actions = last?.meta?.actions ?? [];
  const awaiting = last?.status === 'done' ? actions.filter((a) => a.status === 'awaiting') : [];
  // Confirmed actions run under a new reply, but their statuses stay on the message that proposed them.
  const latestActions = [...conv.messages].reverse().find((m) => m.role === 'assistant' && m.meta?.actions?.length)?.meta?.actions ?? [];
  const done = latestActions.filter((a) => a.status === 'done');
  const steps = (last?.meta?.steps ?? []).slice(-3);
  const state = chat.pending
    ? 'working'
    : awaiting.length
      ? 'confirm'
      : last?.status === 'error'
        ? last.meta?.error?.stopped
          ? 'stopped'
          : 'error'
        : 'done';

  const decide = async (approve: boolean, watch = false) => {
    if (!last) return;
    if (approve && awaiting.some((a) => a.method === 'DELETE') && !(await confirm('Среди действий есть удаление. Выполнить?'))) return;
    if (watch) startWatch(conv.id);
    setBusy(true);
    try {
      await chat.decide(last.id, approve);
    } finally {
      setBusy(false);
    }
  };

  const headline =
    state === 'working'
      ? 'Выполняю задачу…'
      : state === 'confirm'
        ? `Нужно подтверждение · ${awaiting.length}`
        : state === 'error' || state === 'stopped'
          ? last?.meta?.error?.title ?? 'Не удалось выполнить'
          : 'Готово';

  return (
    <section className={`${ai.mini} ${ai[`mini_${state}`] ?? ''}`} aria-label="Ход работы AI-ассистента" aria-live="polite">
      <header className={ai.miniHead}>
        <span className={ai.miniIcon}>
          <i
            className={`fas ${
              state === 'working'
                ? 'fa-spinner fa-spin'
                : state === 'confirm'
                  ? 'fa-hand-paper'
                  : state === 'error'
                    ? 'fa-exclamation'
                    : state === 'stopped'
                      ? 'fa-stop'
                      : 'fa-check'
            }`}
            aria-hidden
          />
        </span>
        <div className={ai.miniTitle}>
          <strong>{headline}</strong>
          {watching ? (
            <span className={ai.miniWatching}>
              <i className="fas fa-eye" aria-hidden /> Показываю ход работы на сайте
            </span>
          ) : (
            <span>{conv.title}</span>
          )}
        </div>
        <button type="button" className={ai.miniBtn} onClick={onExpand} title="Развернуть чат" aria-label="Развернуть">
          <i className="fas fa-expand-alt" aria-hidden />
        </button>
        <button
          type="button"
          className={ai.miniBtn}
          onClick={() => {
            if (watching) stopWatch();
            onClose();
          }}
          title="Скрыть"
          aria-label="Скрыть"
        >
          <i className="fas fa-times" aria-hidden />
        </button>
      </header>

      <div className={ai.miniBody}>
        {state === 'working' ? (
          <ol className={ai.miniSteps}>
            {steps.map((s, i) => (
              <li key={`${s.at}-${i}`} className={i === steps.length - 1 ? ai.miniStepNow : undefined}>
                <i className={`fas ${i === steps.length - 1 ? 'fa-circle-notch fa-spin' : 'fa-check'}`} aria-hidden /> {s.text}
              </li>
            ))}
          </ol>
        ) : null}

        {state === 'confirm' ? (
          <ul className={ai.miniList}>
            {awaiting.slice(0, 3).map((a) => (
              <li key={a.id}>
                <i className={`fas ${a.method === 'DELETE' ? 'fa-trash-alt' : 'fa-bolt'}`} aria-hidden /> {a.summary}
              </li>
            ))}
            {awaiting.length > 3 ? <li className={ai.miniMore}>и ещё {awaiting.length - 3}…</li> : null}
          </ul>
        ) : null}

        {state === 'done' && last?.content ? <p className={ai.miniText}>{plain(last.content).slice(0, 160)}</p> : null}
        {(state === 'error' || state === 'stopped') && last?.meta?.error?.hint ? (
          <p className={ai.miniText}>{last.meta.error.hint}</p>
        ) : null}

        {done.length && (!chat.pending || watching) ? (
          <ul className={ai.miniList}>
            {done.slice(-3).map((a) => (
              <li key={a.id}>
                <i className="fas fa-check-circle" aria-hidden /> <span>{a.summary}</span>
                <ActionPageLink action={a} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <footer className={ai.miniFoot}>
        {state === 'working' ? (
          <button type="button" className={ai.miniStop} onClick={() => void chat.stop()} disabled={chat.stopping}>
            <i className={`fas ${chat.stopping ? 'fa-spinner fa-spin' : 'fa-stop'}`} aria-hidden /> Остановить
          </button>
        ) : null}
        {state === 'confirm' ? (
          <>
            <button type="button" className={ai.miniPrimary} disabled={busy} onClick={() => void decide(true)}>
              <i className={`fas ${busy ? 'fa-spinner fa-spin' : 'fa-check'}`} aria-hidden /> Подтвердить
            </button>
            {watching ? null : (
              <button type="button" className={ai.miniGhost} disabled={busy} onClick={() => void decide(true, true)} title="Выполнить и смотреть на сайте">
                <i className="fas fa-eye" aria-hidden /> И смотреть
              </button>
            )}
            <button type="button" className={ai.miniGhost} disabled={busy} onClick={() => void decide(false)}>
              Отклонить
            </button>
          </>
        ) : null}
        {state === 'working' ? (
          <button
            type="button"
            className={ai.miniGhost}
            onClick={() => (watching ? stopWatch() : startWatch(conv.id))}
            title={watching ? 'Перестать открывать страницы' : 'Открывать каждую страницу, которую меняет ассистент'}
          >
            <i className={`fas ${watching ? 'fa-eye-slash' : 'fa-eye'}`} aria-hidden /> {watching ? 'Не следить' : 'Смотреть на сайте'}
          </button>
        ) : null}
        <button type="button" className={ai.miniGhost} onClick={onExpand}>
          Открыть чат
        </button>
      </footer>
      {chat.error ? <p className={ai.miniErr}>{chat.error}</p> : null}
    </section>
  );
}
