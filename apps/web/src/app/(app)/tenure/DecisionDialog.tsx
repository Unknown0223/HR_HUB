'use client';

import { useEffect, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { apiFetch } from '@/lib/api';
import { fmtMoney } from '@/lib/tenure';
import rs from '../catalog/recruitment.module.css';

export type DecisionMode = 'accept' | 'postpone' | 'reject';

export type DecisionTarget = {
  id: string;
  employeeName: string;
  percent: number;
  currentSalary: number | null;
  recommendedSalary: number | null;
};

function firstOfNextMonth() {
  const d = new Date();
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-01`;
}

function plusMonths(months: number) {
  const d = new Date();
  const n = new Date(d.getFullYear(), d.getMonth() + months, d.getDate());
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

const TITLES: Record<DecisionMode, string> = {
  accept: 'Принять рекомендацию',
  postpone: 'Отложить рекомендацию',
  reject: 'Отклонить рекомендацию',
};

export function DecisionDialog({
  mode,
  target,
  onClose,
  onDone,
}: {
  mode: DecisionMode | null;
  target: DecisionTarget | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  const [effectiveAt, setEffectiveAt] = useState('');
  const [until, setUntil] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!target) return;
    setPercent(String(target.percent));
    setAmount(target.recommendedSalary ? String(target.recommendedSalary) : '');
    setEffectiveAt(firstOfNextMonth());
    setUntil(plusMonths(3));
    setNote('');
    setError('');
  }, [target, mode]);

  if (!mode || !target) return null;

  const onPercent = (v: string) => {
    setPercent(v);
    const p = Number(v.replace(',', '.'));
    if (target.currentSalary && Number.isFinite(p) && p > 0) {
      setAmount(String(Math.round(target.currentSalary * (1 + p / 100))));
    }
  };

  const onAmount = (v: string) => {
    const clean = v.replace(/[^\d]/g, '');
    setAmount(clean);
    const a = Number(clean);
    if (target.currentSalary && a > 0) {
      setPercent(String(Math.round(((a / target.currentSalary - 1) * 100) * 100) / 100));
    }
  };

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'accept') {
        const p = Number(percent.replace(',', '.'));
        const a = Number(amount);
        const r = await apiFetch<{ newAmount: number; effectiveAt: string }>(`/api/tenure/recommendations/${target.id}/accept`, {
          method: 'POST',
          body: JSON.stringify({
            ...(Number.isFinite(p) && p > 0 ? { percent: p } : {}),
            ...(a > 0 ? { newAmount: a } : {}),
            effectiveAt,
            ...(note.trim() ? { note: note.trim() } : {}),
          }),
        });
        onDone(`Создан черновик изменения оплаты труда: ${fmtMoney(r.newAmount)} с ${r.effectiveAt.split('-').reverse().join('.')}`);
      } else if (mode === 'postpone') {
        await apiFetch(`/api/tenure/recommendations/${target.id}/postpone`, {
          method: 'POST',
          body: JSON.stringify({ until, ...(note.trim() ? { note: note.trim() } : {}) }),
        });
        onDone('Рекомендация отложена');
      } else {
        await apiFetch(`/api/tenure/recommendations/${target.id}/reject`, {
          method: 'POST',
          body: JSON.stringify(note.trim() ? { note: note.trim() } : {}),
        });
        onDone('Рекомендация отклонена');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormModal
      open
      width="sm"
      title={TITLES[mode]}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={rs.btn} onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button
            type="button"
            className={`${rs.btn} ${mode === 'reject' ? rs.btnDanger : mode === 'accept' ? rs.btnSuccess : rs.btnPrimary}`}
            onClick={() => void submit()}
            disabled={busy || (mode === 'accept' && !target.currentSalary && !(Number(amount) > 0))}
          >
            {mode === 'accept' ? 'Создать черновик' : mode === 'postpone' ? 'Отложить' : 'Отклонить'}
          </button>
        </>
      }
    >
      <div className={rs.form}>
        <p className={`${rs.muted} ${rs.full}`} style={{ margin: 0 }}>
          {target.employeeName}
          {target.currentSalary ? ` · текущий оклад ${fmtMoney(target.currentSalary)}` : ' · текущий оклад не указан'}
        </p>
        {mode === 'accept' ? (
          <>
            <label className={rs.field}>
              <span>Повышение, %</span>
              <input inputMode="decimal" value={percent} onChange={(e) => onPercent(e.target.value)} />
            </label>
            <label className={rs.field}>
              <span>Новый оклад{target.currentSalary ? '' : ' *'}</span>
              <input inputMode="numeric" value={amount} onChange={(e) => onAmount(e.target.value)} placeholder="сум" />
            </label>
            <label className={`${rs.field} ${rs.full}`}>
              <span>Дата вступления в силу</span>
              <input type="date" value={effectiveAt} onChange={(e) => setEffectiveAt(e.target.value)} />
            </label>
            <p className={`${rs.muted} ${rs.full}`} style={{ margin: 0 }}>
              Будет создан черновик «Изменение оплаты труда». Оклад изменится после его проведения в справочнике.
            </p>
          </>
        ) : null}
        {mode === 'postpone' ? (
          <label className={`${rs.field} ${rs.full}`}>
            <span>Вернуться к рекомендации</span>
            <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
        ) : null}
        <label className={`${rs.field} ${rs.full}`}>
          <span>Комментарий</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
        </label>
        {error ? <p className={`${rs.error} ${rs.full}`}>{error}</p> : null}
      </div>
    </FormModal>
  );
}
