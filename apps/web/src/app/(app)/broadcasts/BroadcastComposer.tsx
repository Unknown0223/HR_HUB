'use client';

import { useEffect, useMemo, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { apiFetch } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { BROADCAST_KIND_LABELS, type AudiencePreview, type BroadcastKind } from '@/lib/feedback';
import rs from '../catalog/recruitment.module.css';
import fs from '../feedback/feedback.module.css';

type Opt = { id: string; name: string; parentId?: string | null; isActive?: boolean };

function treeOrder(divisions: Opt[]) {
  const children = new Map<string | null, Opt[]>();
  const ids = new Set(divisions.map((d) => d.id));
  for (const d of divisions) {
    const parent = d.parentId && ids.has(d.parentId) ? d.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), d]);
  }
  const out: { opt: Opt; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const d of (children.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
      out.push({ opt: d, depth });
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function PickList({
  title,
  items,
  selected,
  onToggle,
}: {
  title: string;
  items: { opt: Opt; depth: number }[];
  selected: Set<string>;
  onToggle: (id: string, on: boolean) => void;
}) {
  const [q, setQ] = useState('');
  const shown = q ? items.filter((i) => i.opt.name.toLowerCase().includes(q.toLowerCase())) : items;
  return (
    <div className={rs.field}>
      <span>
        {title}
        {selected.size ? ` · выбрано ${selected.size}` : ''}
      </span>
      <input type="search" placeholder="Поиск…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className={fs.pickList}>
        {shown.length === 0 ? <span className={rs.muted} style={{ padding: 6 }}>Ничего не найдено</span> : null}
        {shown.map(({ opt, depth }) => (
          <label key={opt.id} style={{ paddingLeft: 7 + (q ? 0 : depth * 16) }}>
            <input type="checkbox" checked={selected.has(opt.id)} onChange={(e) => onToggle(opt.id, e.target.checked)} />
            {opt.name}
          </label>
        ))}
      </div>
    </div>
  );
}

export function BroadcastComposer({ open, onClose, onSent }: { open: boolean; onClose: () => void; onSent: () => void }) {
  const [kind, setKind] = useState<BroadcastKind>('news');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [all, setAll] = useState(true);
  const [positionIds, setPositionIds] = useState<Set<string>>(new Set());
  const [divisionIds, setDivisionIds] = useState<Set<string>>(new Set());
  const [telegram, setTelegram] = useState(true);
  const [requireAck, setRequireAck] = useState(false);
  const [publishToNews, setPublishToNews] = useState(false);
  const [positions, setPositions] = useState<Opt[]>([]);
  const [divisions, setDivisions] = useState<Opt[]>([]);
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setKind('news');
    setTitle('');
    setBody('');
    setAll(true);
    setPositionIds(new Set());
    setDivisionIds(new Set());
    setTelegram(true);
    setRequireAck(false);
    setPublishToNews(false);
    setError('');
    Promise.all([
      apiFetch<Opt[]>('/api/organization/positions').catch(() => []),
      apiFetch<Opt[]>('/api/organization/divisions').catch(() => []),
    ]).then(([p, d]) => {
      setPositions(p.filter((x) => x.isActive !== false));
      setDivisions(d.filter((x) => x.isActive !== false));
    });
  }, [open]);

  useEffect(() => {
    if (kind === 'decision') setRequireAck(true);
  }, [kind]);

  const audience = useMemo(
    () => (all ? { all: true } : { all: false, positionIds: [...positionIds], divisionIds: [...divisionIds] }),
    [all, positionIds, divisionIds],
  );

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    const t = window.setTimeout(() => {
      apiFetch<AudiencePreview>('/api/broadcasts/preview', { method: 'POST', body: JSON.stringify(audience) })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 250);
    return () => window.clearTimeout(t);
  }, [open, audience]);

  const positionItems = useMemo(
    () => [...positions].sort((a, b) => a.name.localeCompare(b.name)).map((opt) => ({ opt, depth: 0 })),
    [positions],
  );
  const divisionItems = useMemo(() => treeOrder(divisions), [divisions]);

  const toggle = (set: Set<string>, apply: (s: Set<string>) => void) => (id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    apply(next);
  };

  const canSend = title.trim().length > 0 && body.trim().length > 0 && (preview?.recipients ?? 0) > 0;

  const send = async () => {
    if (!canSend || !preview) return;
    const parts = [`Получат в приложении: ${preview.recipients}`];
    if (telegram) parts.push(`в Telegram: ${preview.telegram}`);
    if (preview.withoutAccount) parts.push(`без учётной записи (не получат): ${preview.withoutAccount}`);
    if (!(await confirm(`Отправить «${title.trim()}»?\n${parts.join('\n')}`))) return;
    setBusy(true);
    try {
      await apiFetch('/api/broadcasts', {
        method: 'POST',
        body: JSON.stringify({ kind, title: title.trim(), body: body.trim(), audience, telegram, requireAck, publishToNews }),
      });
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      open={open}
      title="Новая рассылка"
      onClose={onClose}
      width="lg"
      footer={
        <>
          <button type="button" className={rs.btn} onClick={onClose}>
            Отмена
          </button>
          <button type="button" className={rs.btnPrimary} disabled={!canSend || busy} onClick={() => void send()}>
            <i className="fas fa-paper-plane" aria-hidden /> {busy ? 'Отправка…' : 'Отправить'}
          </button>
        </>
      }
    >
      <div className={rs.form}>
        {error ? <p className={`${rs.error} ${rs.full}`}>{error}</p> : null}
        <label className={rs.field}>
          <span>Тип</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as BroadcastKind)}>
            {(Object.keys(BROADCAST_KIND_LABELS) as BroadcastKind[]).map((k) => (
              <option key={k} value={k}>
                {BROADCAST_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className={rs.field}>
          <span>
            Заголовок<span className={rs.req}>*</span>
          </span>
          <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Например: Изменение графика работы" />
        </label>
        <label className={`${rs.field} ${rs.full}`}>
          <span>
            Текст<span className={rs.req}>*</span>
          </span>
          <textarea value={body} maxLength={4000} rows={6} onChange={(e) => setBody(e.target.value)} />
        </label>

        <div className={rs.sectionTitle}>
          <i className="fas fa-users" aria-hidden /> Кому
        </div>
        <div className={`${rs.full}`} style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          <label className={rs.check}>
            <input type="radio" checked={all} onChange={() => setAll(true)} /> Всем сотрудникам
          </label>
          <label className={rs.check}>
            <input type="radio" checked={!all} onChange={() => setAll(false)} /> Выбранным должностям и подразделениям
          </label>
        </div>
        {!all ? (
          <>
            <PickList
              title="Должности"
              items={positionItems}
              selected={positionIds}
              onToggle={toggle(positionIds, setPositionIds)}
            />
            <PickList
              title="Подразделения (вместе с дочерними)"
              items={divisionItems}
              selected={divisionIds}
              onToggle={toggle(divisionIds, setDivisionIds)}
            />
            <p className={`${rs.muted} ${rs.full}`} style={{ margin: 0 }}>
              Получат сотрудники, у которых совпадает должность <b>или</b> подразделение.
            </p>
          </>
        ) : null}

        <div className={`${fs.previewBox} ${rs.full}`}>
          <div>
            <b>{preview?.employees ?? '…'}</b>сотрудников
          </div>
          <div>
            <b>{preview?.recipients ?? '…'}</b>получат в приложении
          </div>
          <div>
            <b>{preview ? (telegram ? preview.telegram : 0) : '…'}</b>в Telegram
          </div>
          <div title="У этих сотрудников нет учётной записи — сообщение им не дойдёт">
            <b style={preview?.withoutAccount ? { color: '#e5484d' } : undefined}>{preview?.withoutAccount ?? '…'}</b>без учётной записи
          </div>
        </div>

        <div className={rs.sectionTitle}>
          <i className="fas fa-sliders-h" aria-hidden /> Параметры
        </div>
        <div className={rs.full} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label className={rs.check}>
            <input type="checkbox" checked={telegram} onChange={(e) => setTelegram(e.target.checked)} />
            Продублировать в Telegram тем, кто подключил бота
          </label>
          <label className={rs.check}>
            <input type="checkbox" checked={requireAck} onChange={(e) => setRequireAck(e.target.checked)} />
            Требовать подтверждение «Ознакомлен» (видно, кто прочитал и подтвердил)
          </label>
          <label className={rs.check}>
            <input type="checkbox" checked={publishToNews} onChange={(e) => setPublishToNews(e.target.checked)} />
            Также опубликовать в новостной ленте (ленту видят все сотрудники)
          </label>
        </div>
      </div>
    </FormModal>
  );
}
