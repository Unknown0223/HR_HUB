'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { SecretInput } from '@/components/SecretInput';
import { apiFetch } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import type { ProviderRow, ProviderStatus, ProvidersResponse } from '@/lib/ai';
import rs from '../catalog/recruitment.module.css';
import ai from './ai.module.css';

type TestResult = { ok: boolean; tools: boolean; ms: number; message: string; detail?: string };

function ErrorLine({ reason, detail, when }: { reason: string; detail?: string | null; when?: string }) {
  return (
    <div className={ai.providerErr}>
      <div className={ai.providerErrHead}>
        <i className="fas fa-exclamation-circle" aria-hidden />
        <span>{reason}</span>
        {when ? <span className={ai.providerErrWhen}>{when}</span> : null}
      </div>
      {detail && detail !== reason ? (
        <details className={ai.errorDetails}>
          <summary>Подробнее</summary>
          <div>{detail}</div>
        </details>
      ) : null}
    </div>
  );
}

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const errorIsLatest = (r: ProviderRow) =>
  Boolean(r.lastError && (!r.lastOkAt || (r.lastErrorAt && r.lastErrorAt > r.lastOkAt)));

function StatusChip({ row, status }: { row?: ProviderRow; status: ProviderStatus }) {
  if (row && !row.enabled) return <span className={`${ai.chip} ${ai.chipMuted}`}>Выключен</span>;
  if (row && !row.keyReadable) return <span className={`${ai.chip} ${ai.chipBad}`}>Введите ключ заново</span>;
  if (status) {
    return (
      <span className={`${ai.chip} ${ai.chipWarn}`} title={status.cooldownReason}>
        Пауза до {new Date(status.cooldownUntil).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
      </span>
    );
  }
  if (row && errorIsLatest(row)) {
    return (
      <span className={`${ai.chip} ${ai.chipBad}`} title={row.lastErrorReason ?? row.lastError ?? undefined}>
        Ошибка {row.lastErrorAt ? fmtTime(row.lastErrorAt) : ''}
      </span>
    );
  }
  if (row?.lastOkAt) return <span className={`${ai.chip} ${ai.chipOk}`}>Работает · {fmtTime(row.lastOkAt)}</span>;
  return <span className={`${ai.chip} ${ai.chipMuted}`}>Не проверялся</span>;
}

type Form = { id?: string; kind: string; label: string; baseUrl: string; model: string; apiKey: string };

export function ProvidersSettings() {
  const [data, setData] = useState<ProvidersResponse | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [modelsBusy, setModelsBusy] = useState(false);
  const [tests, setTests] = useState<Record<string, TestResult | 'busy'>>({});
  const listId = useId();

  const load = useCallback(async () => {
    try {
      setData(await apiFetch<ProvidersResponse>('/api/ai/providers'));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const preset = data?.presets.find((p) => p.kind === form?.kind);

  const openNew = () => {
    const p = data?.presets[0];
    setForm({ kind: p?.kind ?? 'gemini', label: '', baseUrl: '', model: p?.defaultModel ?? '', apiKey: '' });
    setModels([]);
    setFormError('');
  };

  const openEdit = (r: ProviderRow) => {
    setForm({ id: r.id, kind: r.kind, label: r.label, baseUrl: r.baseUrl, model: r.model, apiKey: '' });
    setModels([]);
    setFormError('');
  };

  const save = async () => {
    if (!form) return;
    setSaving(true);
    setFormError('');
    try {
      const body = {
        label: form.label.trim() || undefined,
        model: form.model.trim() || undefined,
        ...(form.kind === 'custom' ? { baseUrl: form.baseUrl.trim() } : {}),
        ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
      };
      const next = form.id
        ? await apiFetch<ProvidersResponse>(`/api/ai/providers/${form.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await apiFetch<ProvidersResponse>('/api/ai/providers', {
            method: 'POST',
            body: JSON.stringify({ kind: form.kind, ...body }),
          });
      const before = new Set(data?.providers.map((p) => p.id));
      setData(next);
      setForm(null);
      const fresh = next.providers.find((p) => !before.has(p.id));
      if (fresh) void test(fresh.id);
      else if (form.id && body.apiKey) void test(form.id);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Не удалось сохранить');
    } finally {
      setSaving(false);
    }
  };

  const loadModels = async () => {
    if (!form?.id) return;
    setModelsBusy(true);
    setFormError('');
    try {
      const r = await apiFetch<{ models: string[] }>(`/api/ai/providers/${form.id}/models`);
      setModels(r.models);
      if (!r.models.length) setFormError('Провайдер не вернул список моделей');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Список моделей недоступен');
    } finally {
      setModelsBusy(false);
    }
  };

  const test = async (id: string) => {
    setTests((t) => ({ ...t, [id]: 'busy' }));
    try {
      const r = await apiFetch<TestResult>(`/api/ai/providers/${encodeURIComponent(id)}/test`, { method: 'POST' });
      setTests((t) => ({ ...t, [id]: r }));
    } catch (e) {
      setTests((t) => ({ ...t, [id]: { ok: false, tools: false, ms: 0, message: e instanceof Error ? e.message : 'Ошибка' } }));
    }
    void load();
  };

  const toggle = async (r: ProviderRow) => {
    setData(
      await apiFetch<ProvidersResponse>(`/api/ai/providers/${r.id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !r.enabled }),
      }),
    );
  };

  const remove = async (r: ProviderRow) => {
    if (!(await confirm(`Удалить провайдера «${r.label}»? Ключ будет удалён.`))) return;
    setData(await apiFetch<ProvidersResponse>(`/api/ai/providers/${r.id}`, { method: 'DELETE' }));
  };

  const move = async (idx: number, dir: -1 | 1) => {
    if (!data) return;
    const ids = data.providers.map((p) => p.id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    setData(await apiFetch<ProvidersResponse>('/api/ai/providers/order', { method: 'PUT', body: JSON.stringify({ ids }) }));
  };

  const testLine = (id: string) => {
    const t = tests[id];
    if (!t) return null;
    if (t === 'busy') return <div className={ai.testLine}><i className="fas fa-spinner fa-spin" aria-hidden /> Проверяю…</div>;
    if (!t.ok) return <ErrorLine reason={t.message} detail={t.detail} when={t.ms ? `${(t.ms / 1000).toFixed(1)} с` : undefined} />;
    return (
      <div className={`${ai.testLine} ${t.ok ? (t.tools ? ai.testOk : ai.testWarn) : ai.testBad}`}>
        <i className={`fas ${t.ok ? 'fa-check-circle' : 'fa-times-circle'}`} aria-hidden /> {t.message}
        {t.ms ? ` · ${(t.ms / 1000).toFixed(1)} с` : ''}
      </div>
    );
  };

  const total = (data?.providers.filter((p) => p.enabled).length ?? 0) + (data?.serverProviders.length ?? 0);

  return (
    <div className={ai.settings}>
      <div className={ai.infoCard}>
        <i className="fas fa-layer-group" aria-hidden />
        <div>
          <strong>Несколько бесплатных AI-моделей по очереди</strong>
          <p>
            Ассистент обращается к провайдерам сверху вниз. Если у одного закончился лимит, ключ не работает или сервис
            недоступен — ответ без потери контекста продолжает следующий, а первый получает паузу и позже снова
            используется. Добавьте 2–4 ключа от разных сервисов, чтобы ассистент работал весь день.
          </p>
          <p className={rs.muted}>Ключи хранятся в зашифрованном виде и не показываются после сохранения.</p>
        </div>
      </div>

      {error ? <p className={ai.errorText}>{error}</p> : null}

      <div className={ai.settingsHead}>
        <h3>
          Провайдеры <span className={rs.muted}>· активных: {total}</span>
        </h3>
        <button type="button" className={rs.btnPrimary} onClick={openNew} disabled={!data}>
          <i className="fas fa-plus" aria-hidden /> Добавить ключ
        </button>
      </div>

      {data && !data.providers.length && !data.serverProviders.length ? (
        <div className={rs.empty}>
          <i className="fas fa-key" aria-hidden />
          <p>Ключей пока нет. Получите бесплатный ключ у любого провайдера ниже и добавьте его.</p>
        </div>
      ) : null}

      <ol className={ai.providerList}>
        {data?.providers.map((r, i) => (
          <li key={r.id} className={r.enabled ? ai.providerRow : `${ai.providerRow} ${ai.providerOff}`}>
            <span className={ai.providerNum}>{i + 1}</span>
            <div className={ai.providerMain}>
              <div className={ai.providerTitle}>
                <strong>{r.label}</strong>
                <StatusChip row={r} status={r.status} />
              </div>
              <div className={ai.providerSub}>
                {data.presets.find((p) => p.kind === r.kind)?.label ?? r.kind} · <code>{r.model}</code> · ключ ••••{r.keyHint}
              </div>
              {r.enabled && errorIsLatest(r) && !tests[r.id] ? (
                <ErrorLine reason={r.lastErrorReason ?? 'Последняя проверка не удалась'} detail={r.lastError} />
              ) : null}
              {testLine(r.id)}
            </div>
            <div className={ai.providerActions}>
              <button type="button" className={ai.iconBtn} onClick={() => void move(i, -1)} disabled={i === 0} title="Выше">
                <i className="fas fa-arrow-up" aria-hidden />
              </button>
              <button
                type="button"
                className={ai.iconBtn}
                onClick={() => void move(i, 1)}
                disabled={i === data.providers.length - 1}
                title="Ниже"
              >
                <i className="fas fa-arrow-down" aria-hidden />
              </button>
              <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => void test(r.id)} disabled={tests[r.id] === 'busy'}>
                <i className="fas fa-plug" aria-hidden /> Проверить
              </button>
              <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => void toggle(r)}>
                {r.enabled ? 'Выключить' : 'Включить'}
              </button>
              <button type="button" className={ai.iconBtn} onClick={() => openEdit(r)} title="Изменить">
                <i className="fas fa-pen" aria-hidden />
              </button>
              <button type="button" className={`${ai.iconBtn} ${ai.iconDanger}`} onClick={() => void remove(r)} title="Удалить">
                <i className="fas fa-trash" aria-hidden />
              </button>
            </div>
          </li>
        ))}
        {data?.serverProviders.map((r, i) => (
          <li key={r.id} className={ai.providerRow}>
            <span className={ai.providerNum}>{(data.providers.length ?? 0) + i + 1}</span>
            <div className={ai.providerMain}>
              <div className={ai.providerTitle}>
                <strong>{r.label}</strong>
                <StatusChip status={r.status} />
              </div>
              <div className={ai.providerSub}>
                Ключ из настроек сервера · <code>{r.model}</code>
              </div>
              {testLine(r.id)}
            </div>
            <div className={ai.providerActions}>
              <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => void test(r.id)} disabled={tests[r.id] === 'busy'}>
                <i className="fas fa-plug" aria-hidden /> Проверить
              </button>
            </div>
          </li>
        ))}
      </ol>

      <h3 className={ai.settingsH}>Где взять бесплатный ключ</h3>
      <div className={ai.presetGrid}>
        {data?.presets
          .filter((p) => p.keyUrl)
          .map((p) => (
            <a key={p.kind} className={ai.presetCard} href={p.keyUrl} target="_blank" rel="noreferrer">
              <strong>
                {p.label} <i className="fas fa-external-link-alt" aria-hidden />
              </strong>
              <span>{p.note}</span>
              <code>{p.defaultModel}</code>
            </a>
          ))}
      </div>

      <FormModal
        open={!!form}
        title={form?.id ? 'Изменить провайдера' : 'Новый AI-провайдер'}
        onClose={() => setForm(null)}
        footer={
          <>
            <button type="button" className={rs.btn} onClick={() => setForm(null)}>
              Отмена
            </button>
            <button
              type="button"
              className={rs.btnPrimary}
              onClick={() => void save()}
              disabled={saving || !form?.model.trim() || (!form?.id && !form?.apiKey.trim())}
            >
              {saving ? 'Сохраняю…' : 'Сохранить'}
            </button>
          </>
        }
      >
        {form ? (
          <div className={ai.formGrid}>
            {!form.id ? (
              <label className={rs.field}>
                <span>Провайдер</span>
                <select
                  value={form.kind}
                  onChange={(e) => {
                    const p = data?.presets.find((x) => x.kind === e.target.value);
                    setForm({ ...form, kind: e.target.value, model: p?.defaultModel ?? '' });
                  }}
                >
                  {data?.presets.map((p) => (
                    <option key={p.kind} value={p.kind}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {preset ? (
              <p className={ai.formNote}>
                {preset.note}{' '}
                {preset.keyUrl ? (
                  <a href={preset.keyUrl} target="_blank" rel="noreferrer">
                    Получить ключ <i className="fas fa-external-link-alt" aria-hidden />
                  </a>
                ) : null}
              </p>
            ) : null}
            <label className={rs.field}>
              <span>Название (необязательно)</span>
              <input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder={preset?.label} maxLength={60} />
            </label>
            {form.kind === 'custom' ? (
              <label className={rs.field}>
                <span>Адрес API</span>
                <input
                  value={form.baseUrl}
                  onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                  placeholder="https://api.example.com/v1"
                />
              </label>
            ) : null}
            <label className={rs.field}>
              <span>Модель</span>
              <div className={ai.inline}>
                <input
                  value={form.model}
                  onChange={(e) => setForm({ ...form, model: e.target.value })}
                  list={listId}
                  placeholder={preset?.defaultModel}
                  maxLength={120}
                />
                {form.id ? (
                  <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => void loadModels()} disabled={modelsBusy}>
                    {modelsBusy ? <i className="fas fa-spinner fa-spin" aria-hidden /> : 'Список'}
                  </button>
                ) : null}
              </div>
              <datalist id={listId}>
                {models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              {models.length ? <small className={rs.muted}>Доступно моделей: {models.length} — начните вводить название</small> : null}
            </label>
            <label className={rs.field}>
              <span>{form.id ? 'Новый ключ API (оставьте пустым, чтобы не менять)' : 'Ключ API'}</span>
              <SecretInput
                value={form.apiKey}
                onChange={(apiKey) => setForm((f) => (f ? { ...f, apiKey } : f))}
                placeholder={form.id ? 'Вставьте новый ключ' : 'Вставьте ключ'}
              />
            </label>
            {formError ? <p className={ai.errorText}>{formError}</p> : null}
          </div>
        ) : null}
      </FormModal>
    </div>
  );
}
