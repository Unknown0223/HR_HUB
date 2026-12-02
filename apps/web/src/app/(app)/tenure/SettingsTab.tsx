'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SecretInput } from '@/components/SecretInput';
import { apiFetch } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { MATCHED_BY_LABELS, type BitrixStatus, type RaiseSettings } from '@/lib/tenure';
import { fmtDateTimeTz } from '@/lib/tz';
import rs from '../catalog/recruitment.module.css';
import ts from './tenure.module.css';

function NumField({
  label,
  value,
  onChange,
  step = 1,
  suffix,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  suffix?: string;
}) {
  return (
    <label>
      <span>
        {label}
        {suffix ? <span style={{ fontWeight: 500 }}> ({suffix})</span> : null}
      </span>
      <input type="number" min={0} step={step} value={value} onChange={(e) => onChange(Number(e.target.value) || 0)} />
    </label>
  );
}

function RulesCard({ canWrite, onSaved }: { canWrite: boolean; onSaved: (m: string) => void }) {
  const [s, setS] = useState<RaiseSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<RaiseSettings>('/api/tenure/settings')
      .then(setS)
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка загрузки'));
  }, []);

  if (!s) return <section className={rs.panel}>{error ? <p className={rs.error}>{error}</p> : <p className={rs.muted}>Загрузка…</p>}</section>;

  const set = <K extends keyof RaiseSettings>(k: K, v: RaiseSettings[K]) => {
    if (!canWrite) return;
    setS({ ...s, [k]: v });
  };
  const weightSum = s.weights.bitrix + s.weights.discipline + s.weights.incidents;

  const save = async () => {
    if (!canWrite) return;
    setBusy(true);
    try {
      const next = await apiFetch<RaiseSettings>('/api/tenure/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings: s }),
      });
      setS(next);
      setError('');
      onSaved('Правила сохранены. Рекомендации пересчитаются при следующем пересчёте.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${rs.panel} ${rs.block}`} style={{ gap: 14 }}>
      <div className={ts.statusLine}>
        <h3 className={ts.lifeTitle}>Правила повышения оклада</h3>
        <span className={rs.spacer} />
        <label className={rs.check}>
          <input type="checkbox" checked={s.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Рекомендации включены
        </label>
      </div>

      <div className={rs.block}>
        <h4 className={rs.blockTitle}>Рубежи стажа</h4>
        {s.milestones.map((m, i) => (
          <div key={i} className={ts.msRow}>
            <NumField
              label="Стаж"
              suffix="мес."
              value={m.months}
              onChange={(v) => set('milestones', s.milestones.map((x, j) => (j === i ? { ...x, months: v } : x)))}
            />
            <NumField
              label="Базовое повышение"
              suffix="%"
              step={0.5}
              value={m.percent}
              onChange={(v) => set('milestones', s.milestones.map((x, j) => (j === i ? { ...x, percent: v } : x)))}
            />
            <button
              type="button"
              className={`${rs.iconBtn} ${rs.iconBtnDanger}`}
              title="Удалить рубеж"
              onClick={() => set('milestones', s.milestones.filter((_, j) => j !== i))}
            >
              <i className="fas fa-trash-alt" aria-hidden />
            </button>
          </div>
        ))}
        <div>
          <button
            type="button"
            className={`${rs.btn} ${rs.btnSm}`}
            onClick={() => {
              const last = s.milestones[s.milestones.length - 1];
              set('milestones', [...s.milestones, { months: (last?.months ?? 0) + 12, percent: last?.percent ?? 10 }]);
            }}
          >
            <i className="fas fa-plus" aria-hidden /> Добавить рубеж
          </button>
        </div>
        <div className={ts.formGrid}>
          <NumField label="Далее каждые" suffix="мес., 0 — нет" value={s.repeatEveryMonths} onChange={(v) => set('repeatEveryMonths', v)} />
          <NumField label="Повышение после рубежей" suffix="%" step={0.5} value={s.repeatPercent} onChange={(v) => set('repeatPercent', v)} />
          <NumField
            label="Не чаще, чем раз в"
            suffix="мес."
            value={s.minMonthsSinceRaise}
            onChange={(v) => set('minMonthsSinceRaise', v)}
          />
        </div>
      </div>

      <div className={rs.block}>
        <h4 className={rs.blockTitle}>Оценка сотрудника</h4>
        <div className={ts.formGrid}>
          <NumField label="Период оценки" suffix="мес." value={s.lookbackMonths} onChange={(v) => set('lookbackMonths', v)} />
          <NumField label="Мин. задач Bitrix24" value={s.minTasks} onChange={(v) => set('minTasks', v)} />
          <NumField label="Округлять оклад до" suffix="сум" step={1000} value={s.roundTo} onChange={(v) => set('roundTo', v)} />
          <NumField label="Вес: задачи Bitrix24" value={s.weights.bitrix} onChange={(v) => set('weights', { ...s.weights, bitrix: v })} />
          <NumField
            label="Вес: опоздания"
            value={s.weights.discipline}
            onChange={(v) => set('weights', { ...s.weights, discipline: v })}
          />
          <NumField label="Вес: инциденты" value={s.weights.incidents} onChange={(v) => set('weights', { ...s.weights, incidents: v })} />
        </div>
        {weightSum === 0 ? <p className={rs.error}>Хотя бы один вес должен быть больше нуля.</p> : null}
        <p className={ts.hint}>
          Вес учитывается, только если по фактору есть данные. Задачи: выполнено в срок = 1, выполнено с опозданием = 0,5. Опоздания: 1 −
          2 × доля опозданий. Инциденты: −25 баллов за каждый.
        </p>
      </div>

      <div className={rs.block}>
        <h4 className={rs.blockTitle}>Оценка → множитель процента</h4>
        <div className={ts.formGrid}>
          <NumField label="Отлично от" suffix="балл" value={s.bands.excellent} onChange={(v) => set('bands', { ...s.bands, excellent: v })} />
          <NumField label="Хорошо от" suffix="балл" value={s.bands.good} onChange={(v) => set('bands', { ...s.bands, good: v })} />
          <NumField label="Удовлетворительно от" suffix="балл" value={s.bands.fair} onChange={(v) => set('bands', { ...s.bands, fair: v })} />
          <NumField
            label="Множитель «Отлично»"
            step={0.05}
            value={s.multipliers.excellent}
            onChange={(v) => set('multipliers', { ...s.multipliers, excellent: v })}
          />
          <NumField
            label="Множитель «Хорошо»"
            step={0.05}
            value={s.multipliers.good}
            onChange={(v) => set('multipliers', { ...s.multipliers, good: v })}
          />
          <NumField
            label="Множитель «Удовл.»"
            step={0.05}
            value={s.multipliers.fair}
            onChange={(v) => set('multipliers', { ...s.multipliers, fair: v })}
          />
        </div>
        <p className={ts.hint}>
          Ниже порога «Удовлетворительно» рекомендация не создаётся. Пример: рубеж 10% × «Отлично» {s.multipliers.excellent} ={' '}
          {Math.round(10 * s.multipliers.excellent * 100) / 100}%.
        </p>
      </div>

      <label className={rs.check}>
        <input type="checkbox" checked={s.notifyEmployees} onChange={(e) => set('notifyEmployees', e.target.checked)} /> Поздравлять
        сотрудников с годовщиной в приложении и Telegram
      </label>

      {error ? <p className={rs.error}>{error}</p> : null}
      <div>
        {canWrite ? (
          <button type="button" className={`${rs.btn} ${rs.btnPrimary}`} onClick={() => void save()} disabled={busy || weightSum === 0}>
            Сохранить правила
          </button>
        ) : (
          <p className={ts.hint}>Изменение правил доступно HR и администраторам.</p>
        )}
      </div>
    </section>
  );
}

function BitrixCard({ isAdmin, onChanged }: { isAdmin: boolean; onChanged: (m: string) => void }) {
  const [b, setB] = useState<BitrixStatus | null>(null);
  const [webhook, setWebhook] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [onlyUnmatched, setOnlyUnmatched] = useState(true);
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    try {
      setB(await apiFetch<BitrixStatus>('/api/tenure/bitrix'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    setError('');
    try {
      const msg = await fn();
      await load();
      if (msg) onChanged(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy('');
    }
  };

  const connect = () =>
    run('save', async () => {
      await apiFetch('/api/tenure/bitrix', { method: 'PUT', body: JSON.stringify({ webhookUrl: webhook.trim() }) });
      setWebhook('');
      return 'Bitrix24 подключён. Запустите синхронизацию.';
    });

  const disconnect = async () => {
    if (!(await confirm('Отключить Bitrix24? Сопоставления сохранятся, но задачи перестанут обновляться.'))) return;
    await run('save', async () => {
      await apiFetch('/api/tenure/bitrix', { method: 'PUT', body: JSON.stringify({ webhookUrl: '' }) });
      return 'Bitrix24 отключён';
    });
  };

  const test = () =>
    run('test', async () => {
      const r = await apiFetch<{ portalUser: string; users: number }>('/api/tenure/bitrix/test', { method: 'POST' });
      return `Подключение работает: ${r.portalUser}, пользователей ${r.users}`;
    });

  const sync = () =>
    run('sync', async () => {
      const r = await apiFetch<{ users: number; tasks: number; matched: number; unmatched: number }>('/api/tenure/bitrix/sync', {
        method: 'POST',
      });
      return `Синхронизировано: пользователей ${r.users}, задач ${r.tasks}, сопоставлено ${r.matched}, без пары ${r.unmatched}`;
    });

  const link = (employeeId: string, bitrixUserId: string) =>
    run(`link:${employeeId}`, async () => {
      await apiFetch(`/api/tenure/bitrix/links/${employeeId}`, {
        method: 'PUT',
        body: JSON.stringify({ bitrixUserId: bitrixUserId || null }),
      });
    });

  const rows = useMemo(() => {
    if (!b) return [];
    const needle = q.trim().toLowerCase();
    return b.employees.filter(
      (e) =>
        (!onlyUnmatched || !e.bitrixUserId || e.matchedBy === 'manual') &&
        (!needle || e.name.toLowerCase().includes(needle) || e.tabNumber.toLowerCase().includes(needle)),
    );
  }, [b, onlyUnmatched, q]);

  if (!b) return <section className={rs.panel}>{error ? <p className={rs.error}>{error}</p> : <p className={rs.muted}>Загрузка…</p>}</section>;

  return (
    <section className={`${rs.panel} ${rs.block}`} style={{ gap: 14 }}>
      <div className={ts.statusLine}>
        <h3 className={ts.lifeTitle}>
          <i className="fas fa-tasks" aria-hidden style={{ color: '#2fc6f6' }} /> Bitrix24
        </h3>
        <span className={ts.pill} style={{ ['--pill-color' as string]: b.configured && b.isActive ? '#0ca678' : '#64748b' }}>
          {b.configured && b.isActive ? 'Подключён' : 'Не подключён'}
        </span>
        {b.portal ? <span className={rs.muted}>{b.portal}</span> : null}
        {b.portalUser ? <span className={rs.muted}>· {b.portalUser}</span> : null}
      </div>

      {b.configured ? (
        <div className={ts.statusLine}>
          <span>
            Сопоставлено: <b>{b.linked}</b> из {b.employees.length}
          </span>
          {Object.entries(b.byMethod).map(([k, v]) => (
            <span key={k} className={rs.muted}>
              {MATCHED_BY_LABELS[k] ?? k}: {v}
            </span>
          ))}
          <span className={rs.muted}>· Синхронизация: {b.lastSyncAt ? fmtDateTimeTz(b.lastSyncAt) : 'не было'}</span>
          {b.lastSummary ? (
            <span className={rs.muted}>
              · задач с {b.lastSummary.from.split('-').reverse().join('.')}: {b.lastSummary.tasks}
              {b.lastSummary.truncated ? ' (не все — слишком много)' : ''}
            </span>
          ) : null}
        </div>
      ) : null}
      {b.lastError ? <p className={rs.error}>Последняя ошибка: {b.lastError}</p> : null}

      {isAdmin ? (
        <div className={rs.block}>
          <ol className={ts.steps}>
            <li>В Bitrix24 откройте «Разработчикам» → «Другое» → «Входящий вебхук».</li>
            <li>
              Выдайте права <b>Пользователи (user)</b> и <b>Задачи (task)</b>, сохраните.
            </li>
            <li>Скопируйте адрес вида https://ваш-портал.bitrix24.ru/rest/1/xxxxxxxx/ и вставьте ниже.</li>
          </ol>
          <div className={rs.toolbar}>
            <div style={{ flex: 1, minWidth: 260 }}>
              <SecretInput
                value={webhook}
                onChange={setWebhook}
                placeholder={b.configured ? 'Новый адрес вебхука (заменит текущий)' : 'https://…/rest/1/…/'}
              />
            </div>
            <button type="button" className={`${rs.btn} ${rs.btnPrimary}`} onClick={() => void connect()} disabled={!webhook.trim() || !!busy}>
              {b.configured ? 'Заменить' : 'Подключить'}
            </button>
            {b.configured ? (
              <button type="button" className={`${rs.btn} ${rs.btnDanger}`} onClick={() => void disconnect()} disabled={!!busy}>
                Отключить
              </button>
            ) : null}
          </div>
          <p className={ts.hint}>Адрес вебхука хранится на сервере и больше не показывается.</p>
        </div>
      ) : !b.configured ? (
        <p className={ts.hint}>Подключить Bitrix24 может администратор компании.</p>
      ) : null}

      {b.configured ? (
        <div className={rs.toolbar}>
          {isAdmin ? (
            <>
              <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => void test()} disabled={!!busy}>
                <i className={`fas fa-plug ${busy === 'test' ? 'fa-spin' : ''}`} aria-hidden /> Проверить
              </button>
              <button type="button" className={`${rs.btn} ${rs.btnSm} ${rs.btnPrimary}`} onClick={() => void sync()} disabled={!!busy}>
                <i className={`fas fa-sync-alt ${busy === 'sync' ? 'fa-spin' : ''}`} aria-hidden /> Синхронизировать
              </button>
            </>
          ) : (
            <span className={ts.hint}>Проверка и синхронизация — только администратор.</span>
          )}
          <span className={rs.muted}>Автоматически — каждое утро.</span>
        </div>
      ) : null}

      {error ? <p className={rs.error}>{error}</p> : null}

      {b.configured && b.users.length ? (
        <div className={rs.block}>
          <h4 className={rs.blockTitle}>Сопоставление сотрудников</h4>
          <p className={ts.hint}>
            Автоматически — по e-mail, телефону или уникальному ФИО. Для остальных выберите пользователя вручную, ручной выбор не
            сбрасывается при синхронизации.
          </p>
          <div className={rs.toolbar}>
            <input type="search" placeholder="ФИО или таб. номер" value={q} onChange={(e) => setQ(e.target.value)} />
            <label className={rs.check}>
              <input type="checkbox" checked={onlyUnmatched} onChange={(e) => setOnlyUnmatched(e.target.checked)} /> Только без пары и ручные
            </label>
            <span className={rs.spacer} />
            <span className={rs.muted}>Показано: {rows.length}</span>
          </div>
          <div className={ts.mapTable}>
            <table className={rs.table}>
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Пользователь Bitrix24</th>
                  <th className={rs.num}>Задач</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td>
                      {e.name}
                      <span className={ts.sub}>
                        {e.tabNumber}
                        {e.email ? ` · ${e.email}` : ''}
                      </span>
                    </td>
                    <td>
                      <select
                        value={e.bitrixUserId ?? ''}
                        disabled={busy === `link:${e.id}`}
                        onChange={(ev) => void link(e.id, ev.target.value)}
                        aria-label="Пользователь Bitrix24"
                      >
                        <option value="">— не сопоставлен —</option>
                        {e.bitrixUserId && !b.users.some((u) => u.id === e.bitrixUserId) ? (
                          <option value={e.bitrixUserId}>{e.bitrixName ?? `#${e.bitrixUserId}`}</option>
                        ) : null}
                        {b.users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                            {u.email ? ` (${u.email})` : ''}
                          </option>
                        ))}
                      </select>
                      {e.matchedBy ? <span className={ts.sub}>{MATCHED_BY_LABELS[e.matchedBy] ?? e.matchedBy}</span> : null}
                    </td>
                    <td className={rs.num}>{e.tasksTotal ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function SettingsTab({
  isAdmin,
  canWrite,
  onChanged,
}: {
  isAdmin: boolean;
  canWrite: boolean;
  onChanged: (m: string) => void;
}) {
  return (
    <div className={ts.settingsGrid}>
      <RulesCard canWrite={canWrite} onSaved={onChanged} />
      <BitrixCard isAdmin={isAdmin} onChanged={onChanged} />
    </div>
  );
}
