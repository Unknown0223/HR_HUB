'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { AI_WATCH_EVENT, AI_WATCH_KEY, buildNavMap, type AiConversation, type AiFilters, type AiPageContext } from '@/lib/ai';
import { storedLang } from '@/lib/i18n';
import { UZ } from '@/lib/i18n-uz';

const POLL_MS = 1500;

/** Conversation the web is following page by page, or '' (shared across tabs via storage). */
export function useAiWatchId(): string {
  const [id, setId] = useState('');
  useEffect(() => {
    const sync = () => setId(window.localStorage.getItem(AI_WATCH_KEY) ?? '');
    sync();
    window.addEventListener(AI_WATCH_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(AI_WATCH_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return id;
}

/**
 * One conversation's state, shared by the full page and the floating dock: loading, polling
 * while the assistant works, sending with attachments, and confirming prepared actions.
 */
export function useAiChat(opts: {
  convId: string;
  onConvCreated: (id: string) => void;
  /** Called when a reply finishes or a conversation is created, to refresh lists. */
  onChanged?: () => void;
  page?: () => AiPageContext | null;
  draftFilters?: AiFilters;
}) {
  const { convId, onConvCreated, onChanged, page, draftFilters } = opts;
  const [conv, setConv] = useState<AiConversation | null>(null);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  useEffect(() => {
    if (!convId) {
      setConv(null);
      return;
    }
    let alive = true;
    apiFetch<AiConversation>(`/api/ai/conversations/${convId}`)
      .then((c) => alive && (setConv(c), setError('')))
      .catch((e) => {
        if (!alive) return;
        setConv(null);
        setError(e instanceof Error ? e.message : 'Беседа не найдена');
      });
    return () => {
      alive = false;
    };
  }, [convId]);

  const pending = conv?.messages.some((m) => m.status === 'pending') ?? false;
  const pollFails = useRef(0);

  useEffect(() => {
    if (!pending || !conv) {
      pollFails.current = 0;
      return;
    }
    const id = conv.id;
    const t = window.setTimeout(() => {
      apiFetch<AiConversation>(`/api/ai/conversations/${id}`)
        .then((c) => {
          pollFails.current = 0;
          setConv((cur) => (cur?.id === c.id ? c : cur));
          if (!c.messages.some((m) => m.status === 'pending')) changedRef.current?.();
        })
        .catch((e) => {
          pollFails.current += 1;
          setConv((cur) => (cur ? { ...cur } : cur));
          if (pollFails.current >= 3) {
            setError(e instanceof Error ? e.message : 'Не удалось обновить ответ ассистента');
          }
        });
    }, POLL_MS);
    return () => window.clearTimeout(t);
  }, [conv, pending]);

  const ensureConv = useCallback(async (): Promise<string> => {
    if (conv?.id) return conv.id;
    const created = await apiFetch<AiConversation>('/api/ai/conversations', {
      method: 'POST',
      body: JSON.stringify({ filters: draftFilters ?? {} }),
    });
    setConv(created);
    onConvCreated(created.id);
    return created.id;
  }, [conv?.id, draftFilters, onConvCreated]);

  const context = () => {
    const lang = storedLang();
    const tr = (ru: string) => (lang === 'uz' ? (UZ[ru] ?? ru) : ru);
    const p = page?.() ?? undefined;
    const title = p?.title?.split(' → ').map(tr).join(' → ');
    return { navMap: buildNavMap(tr), page: p && { ...p, title }, lang };
  };

  const send = async (raw: string): Promise<boolean> => {
    const content = raw.trim();
    const attachmentIds = conv?.pendingAttachments.map((a) => a.id) ?? [];
    if ((!content && !attachmentIds.length) || sending || pending || uploading) return false;
    setSending(true);
    setError('');
    try {
      const id = await ensureConv();
      const next = await apiFetch<AiConversation>(`/api/ai/conversations/${id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content, attachmentIds, ...context() }),
      });
      setConv(next);
      changedRef.current?.();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось отправить');
      return false;
    } finally {
      setSending(false);
    }
  };

  const upload = async (files: File[]) => {
    if (!files.length || uploading) return;
    setUploading(true);
    setError('');
    try {
      const id = await ensureConv();
      const form = new FormData();
      files.slice(0, 5).forEach((f) => form.append('files', f, f.name));
      await apiFetch(`/api/ai/conversations/${id}/attachments`, { method: 'POST', body: form });
      setConv(await apiFetch<AiConversation>(`/api/ai/conversations/${id}`));
      if (files.length > 5) setError('За один раз можно приложить не более 5 файлов');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить файл');
    } finally {
      setUploading(false);
    }
  };

  const removeAttachment = async (attachmentId: string) => {
    if (!conv) return;
    setConv({ ...conv, pendingAttachments: conv.pendingAttachments.filter((a) => a.id !== attachmentId) });
    try {
      await apiFetch(`/api/ai/attachments/${attachmentId}`, { method: 'DELETE' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить вложение');
    }
  };

  const decide = async (messageId: string, approve: boolean, actionIds?: string[]) => {
    if (!conv) return;
    setError('');
    try {
      const next = await apiFetch<AiConversation>(`/api/ai/conversations/${conv.id}/actions`, {
        method: 'POST',
        body: JSON.stringify({ messageId, approve, ...(actionIds ? { actionIds } : {}), ...context() }),
      });
      setConv(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось выполнить');
    }
  };

  const [stopping, setStopping] = useState(false);
  const stop = async () => {
    if (!conv || stopping) return;
    setStopping(true);
    try {
      setConv(await apiFetch<AiConversation>(`/api/ai/conversations/${conv.id}/stop`, { method: 'POST' }));
      changedRef.current?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось остановить');
    } finally {
      setStopping(false);
    }
  };

  const patch = async (body: { filters?: AiFilters; autoApprove?: boolean }) => {
    setConv((c) => (c ? { ...c, ...body } : c));
    try {
      const id = await ensureConv();
      setConv(await apiFetch<AiConversation>(`/api/ai/conversations/${id}`, { method: 'PATCH', body: JSON.stringify(body) }));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не сохранено');
    }
  };

  return { conv, setConv, pending, sending, uploading, error, setError, send, upload, removeAttachment, decide, patch, stop, stopping };
}

export type AiChat = ReturnType<typeof useAiChat>;
