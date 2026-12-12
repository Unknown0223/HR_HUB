'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { confirm } from '@/lib/dialogs';
import { AssistantMark } from './AssistantMark';
import {
  ATTACH_ACCEPT,
  attachmentUrl,
  fileIcon,
  fmtSize,
  AI_DATA_CHANGED_EVENT,
  menuHasPage,
  pageTitleFor,
  startWatch,
  stopWatch,
  type AiAction,
  type AiAttachment,
  type AiConversation,
  type AiMessage,
} from '@/lib/ai';
import rs from '../catalog/recruitment.module.css';
import ai from './ai.module.css';
import { Markdown } from './Markdown';
import { PresentationCard } from './PresentationCard';
import { getSession } from '@/lib/api';
import { useAiWatchId, type AiChat } from './useAiChat';

function canShowAutoApprove() {
  const role = getSession()?.user?.role;
  return role === 'platform_admin' || role === 'tenant_admin' || role === 'hr';
}

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

const METHOD_ICON: Record<AiAction['method'], string> = {
  GET: 'fa-search',
  POST: 'fa-plus',
  PUT: 'fa-pen',
  PATCH: 'fa-pen',
  DELETE: 'fa-trash-alt',
};

const ACTION_STATUS: Record<AiAction['status'], { label: string; cls: string; icon: string }> = {
  awaiting: { label: 'Ждёт подтверждения', cls: ai.chipWarn, icon: 'fa-hourglass-half' },
  running: { label: 'Выполняется', cls: ai.chipMuted, icon: 'fa-spinner fa-spin' },
  done: { label: 'Выполнено', cls: ai.chipOk, icon: 'fa-check' },
  error: { label: 'Ошибка', cls: ai.chipBad, icon: 'fa-times' },
  cancelled: { label: 'Отменено', cls: ai.chipMuted, icon: 'fa-ban' },
};

/** Where a finished change can be seen: open its page, or refresh it when the user is already there. */
export function ActionPageLink({ action }: { action: AiAction }) {
  const pathname = usePathname() ?? '';
  const page = action.view ?? action.page;
  if (!page || !menuHasPage(page)) return null;
  const record = Boolean(action.view && action.view !== action.page);
  const here = record ? pathname === page : pathname === page || pathname.startsWith(`${page}/`);
  return here ? (
    <button
      type="button"
      className={ai.actionLink}
      onClick={() => window.dispatchEvent(new Event(AI_DATA_CHANGED_EVENT))}
      title="Обновить данные страницы, чтобы увидеть изменения"
    >
      <i className="fas fa-sync-alt" aria-hidden /> Обновить страницу
    </button>
  ) : (
    <Link className={ai.actionLink} href={page}>
      <i className="fas fa-external-link-alt" aria-hidden />{' '}
      {record ? 'Открыть карточку' : pageTitleFor(page)?.split(' → ').pop() ?? 'Открыть страницу'}
    </Link>
  );
}

/** Follow the assistant's work on the site: it opens each page it changes, the mini card shows the steps. */
export function WatchButton({ convId, compact }: { convId?: string; compact?: boolean }) {
  const watching = useAiWatchId();
  if (!convId) return null;
  const on = watching === convId;
  return (
    <button
      type="button"
      className={`${ai.watchBtn} ${on ? ai.watchOn : ''}`}
      onClick={() => (on ? stopWatch() : startWatch(convId))}
      title={on ? 'Перестать следить за ходом работы на сайте' : 'Смотреть, что ассистент делает на сайте: он откроет каждую изменённую страницу'}
      aria-pressed={on}
    >
      <i className={`fas ${on ? 'fa-eye-slash' : 'fa-eye'}`} aria-hidden />
      {compact ? null : <span>{on ? 'Не следить' : 'Смотреть на сайте'}</span>}
    </button>
  );
}

function ActionList({
  actions,
  convId,
  canDecide,
  onDecide,
}: {
  actions: AiAction[];
  convId?: string;
  canDecide: boolean;
  onDecide: (approve: boolean, ids?: string[]) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const awaiting = actions.filter((a) => a.status === 'awaiting');
  const run = async (approve: boolean, ids?: string[], watch = false) => {
    if (approve && !ids && awaiting.some((a) => a.method === 'DELETE')) {
      if (!(await confirm('Среди действий есть удаление. Выполнить все?'))) return;
    }
    if (watch && convId) startWatch(convId);
    setBusy(true);
    try {
      await onDecide(approve, ids);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={ai.actions}>
      <div className={ai.actionsHead}>
        <i className="fas fa-tasks" aria-hidden /> Действия в системе
      </div>
      <ul>
        {actions.map((a) => {
          const st = ACTION_STATUS[a.status];
          return (
            <li key={a.id} className={a.method === 'DELETE' ? ai.actionDanger : undefined}>
              <span className={ai.actionIcon}>
                <i className={`fas ${METHOD_ICON[a.method]}`} aria-hidden />
              </span>
              <div className={ai.actionMain}>
                <div>
                  {a.ref ? <span className={ai.actionRef}>{a.ref}</span> : null}
                  {a.summary}
                </div>
                {a.status === 'done' || (a.status === 'error' && a.view) ? <ActionPageLink action={a} /> : null}
                <details>
                  <summary>
                    {a.method} {a.path.replace(/^\/api/, '')}
                  </summary>
                  {a.body !== undefined ? <pre>{JSON.stringify(a.body, null, 2)}</pre> : null}
                  {a.status === 'error' && a.result ? <p className={ai.actionErr}>{a.result}</p> : null}
                </details>
              </div>
              <span className={`${ai.chip} ${st.cls}`}>
                <i className={`fas ${st.icon}`} aria-hidden /> {st.label}
              </span>
              {canDecide && a.status === 'awaiting' ? (
                <span className={ai.actionBtns}>
                  <button type="button" className={ai.iconBtn} disabled={busy} title="Выполнить" onClick={() => void run(true, [a.id])}>
                    <i className="fas fa-check" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className={`${ai.iconBtn} ${ai.iconDanger}`}
                    disabled={busy}
                    title="Отменить"
                    onClick={() => void run(false, [a.id])}
                  >
                    <i className="fas fa-times" aria-hidden />
                  </button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {canDecide && awaiting.length ? (
        <div className={ai.actionsFoot}>
          <button type="button" className={rs.btnPrimary} disabled={busy} onClick={() => void run(true)}>
            <i className={`fas ${busy ? 'fa-spinner fa-spin' : 'fa-check-double'}`} aria-hidden />{' '}
            {awaiting.length > 1 ? `Подтвердить все (${awaiting.length})` : 'Подтвердить'}
          </button>
          {convId ? (
            <button
              type="button"
              className={rs.btn}
              disabled={busy}
              onClick={() => void run(true, undefined, true)}
              title="Выполнить и смотреть: ассистент по очереди откроет каждую страницу, которую меняет"
            >
              <i className="fas fa-eye" aria-hidden /> Подтвердить и смотреть
            </button>
          ) : null}
          <button type="button" className={rs.btn} disabled={busy} onClick={() => void run(false)}>
            Отменить
          </button>
          <span className={ai.actionsHint}>или напишите в чат «да» / «нет»</span>
        </div>
      ) : null}
    </div>
  );
}

const ERROR_KIND_ICON: Record<string, string> = {
  rate_limit: 'fa-hourglass-half',
  quota: 'fa-battery-empty',
  auth: 'fa-key',
  model: 'fa-cube',
  too_large: 'fa-compress-alt',
  unavailable: 'fa-plug',
};

function useSecondsLeft(until?: string) {
  const target = until ? Date.parse(until) : NaN;
  const calc = () => (Number.isFinite(target) ? Math.max(0, Math.ceil((target - Date.now()) / 1000)) : 0);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (!Number.isFinite(target) || target <= Date.now()) return;
    const t = window.setInterval(() => {
      const v = calc();
      setLeft(v);
      if (!v) window.clearInterval(t);
    }, 1000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  return left;
}

function ErrorCard({ m, onRetry }: { m: AiMessage; onRetry?: () => void }) {
  const err = m.meta?.error;
  const left = useSecondsLeft(err?.retryAt);
  const providers = err?.providers ?? [];
  const details = providers.filter((p) => p.detail);
  return (
    <div className={err?.stopped ? `${ai.errorCard} ${ai.errorStopped}` : ai.errorCard}>
      <div className={ai.errorHead}>
        <span className={ai.errorIcon}>
          <i className={`fas ${err?.stopped ? 'fa-stop' : 'fa-exclamation'}`} aria-hidden />
        </span>
        <div>
          <div className={ai.errorTitle}>{err?.title ?? 'Не удалось получить ответ'}</div>
          {err?.hint ? (
            <div className={ai.errorHint}>{err.hint}</div>
          ) : !err && m.content ? (
            <div className={ai.errorHint}>
              <Markdown text={m.content} />
            </div>
          ) : null}
        </div>
      </div>
      {providers.length ? (
        <ul className={ai.errorList}>
          {providers.map((p, i) => (
            <li key={i}>
              <i className={`fas ${ERROR_KIND_ICON[p.kind ?? ''] ?? 'fa-times-circle'}`} aria-hidden />
              <span>
                <b>{p.label}</b> <span className={ai.errorModel}>{p.model}</span> — {p.reason}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={ai.errorActions}>
        {onRetry ? (
          <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={onRetry} disabled={left > 0}>
            <i className={`fas ${left > 0 ? 'fa-clock' : 'fa-redo'}`} aria-hidden />{' '}
            {left > 0
              ? `Повторить через ${left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : `${left} с`}`
              : 'Повторить'}
          </button>
        ) : null}
        {details.length ? (
          <details className={ai.errorDetails}>
            <summary>Подробнее</summary>
            {details.map((p, i) => (
              <div key={i}>
                <b>{p.label}:</b> {p.detail}
              </div>
            ))}
          </details>
        ) : null}
      </div>
    </div>
  );
}

export function AssistantMessage({
  m,
  convId,
  onRetry,
  onDecide,
  canDecide,
  latest,
}: {
  m: AiMessage;
  convId?: string;
  onRetry?: () => void;
  onDecide?: (approve: boolean, ids?: string[]) => Promise<void>;
  canDecide?: boolean;
  latest?: boolean;
}) {
  const steps = m.meta?.steps ?? [];
  const failed = m.meta?.failedAttempts ?? [];
  const actions = m.meta?.actions ?? [];
  return (
    <div className={ai.botRow}>
      <div className={ai.botAvatar}>
        <AssistantMark
          pending={m.status === 'pending'}
          waiting={actions.some((a) => a.status === 'awaiting')}
          failed={m.status === 'error'}
          done={Boolean(latest) && m.status !== 'pending' && m.status !== 'error' && !actions.some((a) => a.status === 'awaiting')}
        />
      </div>
      <div className={ai.botBody}>
        {m.status === 'pending' ? (
          <div className={ai.progress}>
            <div className={ai.typing}>
              <span />
              <span />
              <span />
            </div>
            <ol className={ai.steps}>
              {steps.map((s, i) => (
                <li
                  key={i}
                  className={
                    s.kind === 'provider' ? ai.stepProvider : s.kind === 'warn' ? ai.stepWarn : s.kind === 'action' ? ai.stepAction : undefined
                  }
                >
                  <i
                    className={`fas ${
                      i === steps.length - 1
                        ? 'fa-spinner fa-spin'
                        : s.kind === 'provider'
                          ? 'fa-random'
                          : s.kind === 'warn'
                            ? 'fa-exclamation-triangle'
                            : s.kind === 'action'
                              ? 'fa-bolt'
                              : 'fa-check'
                    }`}
                    aria-hidden
                  />{' '}
                  {s.text}
                </li>
              ))}
            </ol>
          </div>
        ) : m.status === 'error' ? (
          <ErrorCard m={m} onRetry={onRetry} />
        ) : (
          <>
            {m.content ? (
              <div data-no-translate style={{ display: 'contents' }}>
                <Markdown text={m.content} />
              </div>
            ) : null}
            {m.presentation ? <PresentationCard p={m.presentation} /> : null}
          </>
        )}
        {actions.length && m.status !== 'pending' ? (
          <ActionList
            actions={actions}
            convId={convId}
            canDecide={Boolean(canDecide && onDecide)}
            onDecide={onDecide ?? (async () => undefined)}
          />
        ) : null}
        {m.status !== 'pending' && (m.meta?.provider || failed.length) ? (
          <div className={ai.msgFoot}>
            {m.meta?.provider ? (
              <span>
                <i className="fas fa-microchip" aria-hidden /> {m.meta.provider}
                {m.meta.model ? ` · ${m.meta.model}` : ''}
              </span>
            ) : null}
            {failed.length ? (
              <span title={failed.map((f) => `${f.label}: ${f.error ?? f.kind ?? ''}`).join('\n')}>
                <i className="fas fa-random" aria-hidden /> переключений: {failed.length}
              </span>
            ) : null}
            {m.meta?.tools?.length ? (
              <span>
                <i className="fas fa-database" aria-hidden /> источников данных: {m.meta.tools.length}
              </span>
            ) : null}
            <span>{fmtTime(m.createdAt)}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function AttachmentChips({ items, onRemove, light }: { items: AiAttachment[]; onRemove?: (id: string) => void; light?: boolean }) {
  return (
    <div className={light ? ai.attachRowLight : ai.attachRow}>
      {items.map((a) =>
        a.kind === 'image' ? (
          <span key={a.id} className={ai.attachThumb} title={a.name}>
            <a href={attachmentUrl(a.id)} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={attachmentUrl(a.id)} alt={a.name} />
            </a>
            {onRemove ? (
              <button type="button" onClick={() => onRemove(a.id)} aria-label={`Убрать ${a.name}`}>
                <i className="fas fa-times" aria-hidden />
              </button>
            ) : null}
          </span>
        ) : (
          <span key={a.id} className={ai.attachChip} title={a.name}>
            <i className={`fas ${fileIcon(a)}`} aria-hidden />
            <span className={ai.attachName}>{a.name}</span>
            <small>{fmtSize(a.size)}</small>
            {onRemove ? (
              <button type="button" onClick={() => onRemove(a.id)} aria-label={`Убрать ${a.name}`}>
                <i className="fas fa-times" aria-hidden />
              </button>
            ) : null}
          </span>
        ),
      )}
    </div>
  );
}

export function MessageList({ conv, chat, onRetry }: { conv: AiConversation; chat: AiChat; onRetry: (text: string) => void }) {
  const lastUser = [...conv.messages].reverse().find((m) => m.role === 'user');
  const last = conv.messages.at(-1);
  return (
    <>
      {conv.messages.map((m) =>
        m.role === 'user' ? (
          <div key={m.id} className={ai.userRow}>
            <div className={ai.userBubble}>
              {m.attachments?.length ? <AttachmentChips items={m.attachments} light /> : null}
              <span data-no-translate>{m.content}</span>
            </div>
          </div>
        ) : (
          <AssistantMessage
            key={m.id}
            m={m}
            convId={conv.id}
            canDecide={!chat.pending}
            onDecide={(approve, ids) => chat.decide(m.id, approve, ids)}
            latest={m === last}
            onRetry={m.status === 'error' && lastUser && m === last ? () => onRetry(lastUser.content) : undefined}
          />
        ),
      )}
    </>
  );
}

/** Keeps the newest message in view as replies and progress steps arrive. */
export function useAutoScroll(conv: AiConversation | null) {
  const ref = useRef<HTMLDivElement>(null);
  const sig = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || !conv) return;
    const last = conv.messages.at(-1);
    const next = conv.messages.length * 1000 + (last?.meta?.steps?.length ?? 0) * 10 + (last?.meta?.actions?.length ?? 0);
    if (next !== sig.current) {
      sig.current = next;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [conv]);
  return ref;
}

export function Composer({
  chat,
  disabled,
  placeholder,
  compact,
}: {
  chat: AiChat;
  disabled?: boolean;
  placeholder?: string;
  compact?: boolean;
}) {
  const [text, setText] = useState('');
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingFiles = chat.conv?.pendingAttachments ?? [];
  const busy = chat.sending || chat.pending;
  const canSend = (text.trim() || pendingFiles.length) && !busy && !chat.uploading && !disabled;

  const submit = async () => {
    if (!canSend) return;
    if (await chat.send(text)) setText('');
  };

  const onFiles = (list: FileList | null) => {
    if (list?.length) void chat.upload([...list]);
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className={compact ? ai.composerWrapCompact : ai.composerWrap}>
      <form
        className={`${ai.composer} ${drag ? ai.composerDrag : ''}`}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onDragOver={(e) => {
          if (disabled) return;
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (!disabled) onFiles(e.dataTransfer.files);
        }}
      >
        <div className={ai.composerMain}>
          {pendingFiles.length || chat.uploading ? (
            <div className={ai.composerFiles}>
              <AttachmentChips items={pendingFiles} onRemove={(id) => void chat.removeAttachment(id)} />
              {chat.uploading ? (
                <span className={ai.attachChip}>
                  <i className="fas fa-spinner fa-spin" aria-hidden /> Загрузка…
                </span>
              ) : null}
            </div>
          ) : null}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (files.length && !disabled) {
                e.preventDefault();
                void chat.upload(files);
              }
            }}
            placeholder={chat.pending ? 'Ассистент работает…' : placeholder ?? 'Спросите или поручите задачу…'}
            rows={compact ? 1 : 2}
            maxLength={4000}
            disabled={disabled}
          />
        </div>
        <input ref={fileRef} type="file" hidden multiple accept={ATTACH_ACCEPT} onChange={(e) => onFiles(e.target.files)} />
        <button
          type="button"
          className={ai.attachBtn}
          disabled={disabled || chat.uploading}
          onClick={() => fileRef.current?.click()}
          title="Приложить файлы или изображения (до 5 шт., 10 МБ)"
          aria-label="Приложить файл"
        >
          <i className="fas fa-paperclip" aria-hidden />
        </button>
        {chat.pending ? <WatchButton convId={chat.conv?.id} compact={compact} /> : null}
        {chat.pending ? (
          <button
            type="button"
            className={ai.stopBtn}
            onClick={() => void chat.stop()}
            disabled={chat.stopping}
            title="Остановить выполнение"
            aria-label="Остановить"
          >
            <i className={`fas ${chat.stopping ? 'fa-spinner fa-spin' : 'fa-stop'}`} aria-hidden />
          </button>
        ) : (
          <button type="submit" className={ai.sendBtn} disabled={!canSend} aria-label="Отправить">
            <i className={`fas ${busy ? 'fa-spinner fa-spin' : 'fa-paper-plane'}`} aria-hidden />
          </button>
        )}
      </form>
      <div className={ai.composerBar}>
        {canShowAutoApprove() ? (
          <label className={ai.autoToggle} title="Если включено, изменения выполняются без подтверждения (кроме удаления)">
            <input
              type="checkbox"
              checked={chat.conv?.autoApprove ?? false}
              disabled={disabled}
              onChange={(e) => void chat.patch({ autoApprove: e.target.checked })}
            />
            Выполнять без подтверждения
          </label>
        ) : (
          <span />
        )}
        {chat.error ? <span className={ai.errorText}>{chat.error}</span> : null}
      </div>
    </div>
  );
}
