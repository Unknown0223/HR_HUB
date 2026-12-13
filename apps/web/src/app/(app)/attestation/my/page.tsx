'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import as from '../attestation.module.css';

type Assignment = {
  id: string;
  examTitle: string;
  examType: string;
  timeLimitMin: number | null;
  deadline: string | null;
  status: string;
  scorePercent: number | null;
  passed: boolean;
  canStart: boolean;
};

function resultLabel(row: Assignment): string {
  if (row.status === 'pending_review') return 'На проверке';
  if (row.scorePercent == null) return 'Не проходил';
  return `${row.scorePercent.toFixed(2)}% · ${row.passed ? 'Сдан' : 'Не сдан'}`;
}

function MyInner() {
  const [rows, setRows] = useState<Assignment[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void apiFetch<{ message?: string; assignments: Assignment[] }>('/api/me/attestation')
      .then((data) => {
        setMessage(data.message ?? '');
        setRows(data.assignments);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
  }, []);

  return (
    <div className={`${shared.pageShell} ${as.surface}`}>
      <PageSubnav />
      <div className={as.head}>
        <div>
          <h1>Мои экзамены</h1>
          <p>Назначенные экзамены аттестации.</p>
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {message ? <p className={as.hint}>{message}</p> : null}
      {!rows.length ? (
        <div className={as.empty}>
          <strong>Назначенных экзаменов пока нет</strong>
          <p className={as.hint}>Когда HR назначит экзамен, он появится здесь.</p>
        </div>
      ) : (
        <div className={as.cards}>
          {rows.map((row) => (
            <article key={row.id} className={as.card}>
              <div>
                <h2>{row.examTitle}</h2>
                <p>
                  {row.examType === 'quarterly' ? 'Квартальный' : 'Ежемесячный'}
                  {row.timeLimitMin ? ` · ${row.timeLimitMin} мин` : ''}
                  {row.deadline ? ` · до ${new Date(row.deadline).toLocaleDateString('ru-RU')}` : ''}
                </p>
                <p>{resultLabel(row)}</p>
              </div>
              <Link href={`/attestation/my/${row.id}`} className={rs.btnPrimary}>
                {row.canStart ? 'Пройти' : 'Открыть'}
              </Link>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export default function MyAttestationPage() {
  return (
    <Suspense fallback={<p>Загрузка…</p>}>
      <MyInner />
    </Suspense>
  );
}
