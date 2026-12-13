'use client';

import { Suspense, useEffect, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import {
  formatScheduleDate,
  monthLabel,
  weekdayLabel,
} from '@/lib/learning-schedule-view';
import shared from '../../../page-shared.module.css';
import ls from '../learning.module.css';

type SessionRow = {
  id: string;
  weekNumber: number;
  weekday: string;
  sessionDate: string;
  time: string | null;
  location: string | null;
  topic: string;
  audience: string;
};

type MonthRow = {
  year: number;
  month: number;
  sessions: SessionRow[];
};

function MyScheduleInner() {
  const [message, setMessage] = useState('');
  const [months, setMonths] = useState<MonthRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void apiFetch<{ message?: string; months: MonthRow[] }>('/api/me/learning/schedule')
      .then((data) => {
        setMessage(data.message ?? '');
        setMonths(data.months);
      })
      .catch((e) => setMessage(e instanceof Error ? e.message : 'Ошибка загрузки'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <h1>Моё расписание</h1>
          <p>Занятия из месяцев, которые открыты для сотрудников.</p>
        </div>
      </div>
      {message ? <p className={shared.formError}>{message}</p> : null}
      {loading ? <p className={ls.hint}>Загрузка…</p> : null}
      {!loading && !message && months.length === 0 ? <p className={ls.hint}>Нет сессий в показанных месяцах</p> : null}
      {months.map((month) => (
        <section key={`${month.year}-${month.month}`} className={ls.progressPanel}>
          <div className={ls.certIssuedHead}>
            <h2>{monthLabel(month.year, month.month)}</h2>
            <span className={ls.hint}>{month.sessions.length} занятий</span>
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
                </tr>
              </thead>
              <tbody>
                {month.sessions.map((session) => (
                  <tr key={session.id}>
                    <td>{weekdayLabel(session.weekday)}</td>
                    <td>{formatScheduleDate(session.sessionDate)}</td>
                    <td>{session.time || '—'}</td>
                    <td>{session.topic}</td>
                    <td>{session.location || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

export default function MySchedulePage() {
  return (
    <Suspense>
      <MyScheduleInner />
    </Suspense>
  );
}
