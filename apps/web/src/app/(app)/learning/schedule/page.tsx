'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import {
  formatScheduleDate,
  groupScheduleWeeks,
  monthLabel,
  SCHEDULE_WEEKDAYS,
  weekdayFromDate,
  weekdayLabel,
  type ScheduleMonth,
} from '@/lib/learning-schedule-view';
import { canMutateLearning } from '@/lib/role-access';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import ls from '../learning.module.css';
import { FilePick } from '../FilePick';

const TABS = ['Редактор', 'Импорт Excel', 'Месяцы'] as const;

const EMPTY_FORM = {
  year: new Date().getFullYear(),
  month: new Date().getMonth() + 1,
  weekNumber: 1,
  weekday: 'Пн',
  sessionDate: '',
  time: '',
  location: '',
  topic: '',
  audience: 'Торговые представители',
};

function ScheduleInner() {
  const canWrite = canMutateLearning(getSession()?.user?.role);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Редактор');
  const [months, setMonths] = useState<ScheduleMonth[]>([]);
  const [monthId, setMonthId] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [importReport, setImportReport] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ months: ScheduleMonth[] }>('/api/learning/schedule');
      setMonths(data.months);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const weeks = useMemo(() => groupScheduleWeeks(months, monthId, query), [months, monthId, query]);
  const sessionCount = weeks.reduce((sum, week) => sum + week.sessions.length, 0);

  const applyDate = (sessionDate: string) => {
    const weekday = weekdayFromDate(sessionDate);
    const [year, month] = sessionDate.split('-').map(Number);
    setForm((current) => ({
      ...current,
      sessionDate,
      weekday: weekday ?? current.weekday,
      year: year || current.year,
      month: month || current.month,
    }));
  };

  const resetForm = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      year: new Date().getFullYear(),
      month: new Date().getMonth() + 1,
    });
  };

  const saveSession = async () => {
    if (!canWrite) return;
    if (!form.sessionDate || !form.topic.trim()) {
      setError('Укажите дату и тему');
      return;
    }
    if (!Number.isInteger(form.weekNumber) || form.weekNumber < 1 || form.weekNumber > 5) {
      setError('Неделя должна быть от 1 до 5');
      return;
    }
    setBusy(true);
    setError('');
    const body = {
      year: form.year,
      month: form.month,
      weekNumber: form.weekNumber,
      weekday: form.weekday,
      sessionDate: form.sessionDate,
      time: form.time || null,
      location: form.location || null,
      topic: form.topic.trim(),
      audience: form.audience,
    };
    try {
      if (editingId) {
        await apiFetch(`/api/learning/schedule/sessions/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        setInfo('Сессия сохранена');
      } else {
        await apiFetch('/api/learning/schedule/sessions', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        setInfo('Сессия добавлена');
      }
      resetForm();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (session: (typeof weeks)[number]['sessions'][number]) => {
    setEditingId(session.id);
    setForm({
      year: session.year,
      month: session.month,
      weekNumber: session.weekNumber,
      weekday: session.weekday,
      sessionDate: session.sessionDate,
      time: session.time ?? '',
      location: session.location ?? '',
      topic: session.topic,
      audience: session.audience,
    });
    setTab('Редактор');
  };

  const importExcel = async (file: File) => {
    if (!canWrite) return;
    const body = new FormData();
    body.append('file', file);
    setError('');
    try {
      const res = await apiFetch<{ created: number; errors: { row: number; message: string }[] }>(
        '/api/learning/schedule/import',
        { method: 'POST', body },
      );
      const lines = [`Импортировано: ${res.created}`];
      res.errors.forEach((item) => lines.push(`Строка ${item.row}: ${item.message}`));
      setImportReport(lines.join('\n'));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка импорта');
    }
  };

  const removeSession = async (id: string) => {
    if (!canWrite || !window.confirm('Удалить эту сессию?')) return;
    try {
      await apiFetch(`/api/learning/schedule/sessions/${id}`, { method: 'DELETE' });
      if (editingId === id) resetForm();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка удаления');
    }
  };

  const setVisible = async (id: string, visible: boolean) => {
    if (!canWrite) return;
    setError('');
    try {
      await apiFetch(`/api/learning/schedule/months/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ visible }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <h1>Расписание тренингов</h1>
          <p>Управление расписанием обучения для сотрудников</p>
        </div>
      </div>
      <div className={ls.lessonTabs}>
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            className={tab === item ? `${ls.tab} ${ls.tabActive}` : ls.tab}
            onClick={() => setTab(item)}
          >
            {item}
          </button>
        ))}
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {info ? <p className={shared.formHint}>{info}</p> : null}

      {tab === 'Редактор' ? (
        <>
          <div className={ls.filterBar}>
            <select aria-label="Месяц" value={monthId} onChange={(e) => setMonthId(e.target.value)}>
              <option value="">Все месяцы</option>
              {months.map((month) => (
                <option key={month.id} value={month.id}>
                  {monthLabel(month.year, month.month)}
                  {month.visible ? '' : ' · скрыт'}
                </option>
              ))}
            </select>
            <input
              type="search"
              placeholder="Поиск по теме, месту или аудитории"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Поиск занятия"
            />
          </div>

          {canWrite ? (
            <section className={ls.panel}>
              <h2>{editingId ? 'Изменить занятие' : 'Новое занятие'}</h2>
              <div className={ls.fieldGridTwo}>
                <label className={ls.certField}>
                  <span>Дата</span>
                  <input type="date" value={form.sessionDate} onChange={(e) => applyDate(e.target.value)} />
                </label>
                <label className={ls.certField}>
                  <span>Неделя</span>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={form.weekNumber}
                    onChange={(e) => setForm({ ...form, weekNumber: Number(e.target.value) })}
                  />
                </label>
                <label className={ls.certField}>
                  <span>День недели</span>
                  <select value={form.weekday} onChange={(e) => setForm({ ...form, weekday: e.target.value })}>
                    {SCHEDULE_WEEKDAYS.map((day) => (
                      <option key={day} value={day}>
                        {weekdayLabel(day)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={ls.certField}>
                  <span>Время</span>
                  <input value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} placeholder="16:00-17:00" />
                </label>
                <label className={ls.certField}>
                  <span>Место</span>
                  <input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
                </label>
                <label className={ls.certField}>
                  <span>Тема</span>
                  <input value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
                </label>
                <label className={`${ls.certField} ${ls.span2}`}>
                  <span>Аудитория</span>
                  <input value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} />
                </label>
              </div>
              <div className={ls.learnActions} style={{ marginTop: '0.85rem' }}>
                <button type="button" className={rs.btnPrimary} disabled={busy} onClick={() => void saveSession()}>
                  {editingId ? 'Сохранить занятие' : 'Добавить занятие'}
                </button>
                {editingId ? (
                  <button type="button" className={rs.btn} onClick={resetForm}>
                    Отмена
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}

          {sessionCount === 0 ? <p className={ls.hint}>Сессий пока нет</p> : null}
          {weeks.map((week) => (
            <section key={week.weekNumber} className={ls.progressPanel}>
              <div className={ls.certIssuedHead}>
                <h2>Неделя {week.weekNumber}</h2>
                <span className={ls.hint}>{week.sessions.length} занятий</span>
              </div>
              <div className={ls.progressTableWrap}>
                <table className={ls.progressTable}>
                  <thead>
                    <tr>
                      <th>День</th>
                      <th>Дата</th>
                      <th>Время</th>
                      <th>Тема</th>
                      <th>Место</th>
                      <th>Аудитория</th>
                      {canWrite ? <th>Действия</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {week.sessions.map((session) => (
                      <tr key={session.id}>
                        <td>{weekdayLabel(session.weekday)}</td>
                        <td>
                          {formatScheduleDate(session.sessionDate)}
                          <div className={ls.hint}>{monthLabel(session.year, session.month)}</div>
                        </td>
                        <td>{session.time || '—'}</td>
                        <td>{session.topic}</td>
                        <td>{session.location || '—'}</td>
                        <td>{session.audience || 'Все'}</td>
                        {canWrite ? (
                          <td>
                            <div className={ls.rowActions}>
                              <button type="button" className={rs.btn} onClick={() => startEdit(session)}>
                                Изменить
                              </button>
                              <button type="button" className={rs.btn} onClick={() => void removeSession(session.id)}>
                                Удалить
                              </button>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </>
      ) : null}

      {tab === 'Импорт Excel' ? (
        <section className={ls.panel}>
          <h2>Импорт Excel</h2>
          <p className={ls.hint}>Файл .xlsx или .xls. Колонки: Месяц, Неделя, День, Дата, Время, Место, Тема, Аудитория.</p>
          <p className={ls.hint}>Импорт добавляет занятия и не удаляет уже сохранённые. Новый месяц сначала скрыт.</p>
          {canWrite ? <FilePick accept=".xlsx,.xls" label="Файл .xlsx или .xls" onFile={(file) => void importExcel(file)} /> : null}
          {importReport ? <div className={ls.scheduleReport}>{importReport}</div> : null}
        </section>
      ) : null}

      {tab === 'Месяцы' ? (
        <div className={ls.scheduleMonths}>
          {months.length === 0 ? <p className={ls.hint}>Месяцев пока нет</p> : null}
          {months.map((month) => (
            <article key={month.id} className={ls.scheduleMonth}>
              <div>
                <h2>{monthLabel(month.year, month.month)}</h2>
                <p className={ls.hint}>
                  {month.sessions.length} занятий · {month.visible ? 'Показан' : 'Скрыт'}
                </p>
              </div>
              {canWrite ? (
                <button type="button" className={rs.btn} onClick={() => void setVisible(month.id, !month.visible)}>
                  {month.visible ? 'Скрыть' : 'Показать'}
                </button>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function LearningSchedulePage() {
  return (
    <Suspense>
      <ScheduleInner />
    </Suspense>
  );
}
