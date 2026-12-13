'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import { learningFileSrc } from '@/lib/learning-api';
import { coverIsVideo } from '@/lib/learning-cover';
import shared from '../../../page-shared.module.css';
import ls from '../learning.module.css';

type MyCourse = {
  id: string;
  title: string;
  description: string;
  coverKey: string | null;
  progressPercent: number;
  completed: boolean;
};

function MyCoursesInner() {
  const [message, setMessage] = useState('');
  const [courses, setCourses] = useState<MyCourse[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    void apiFetch<{ message?: string; courses: MyCourse[] }>('/api/me/learning/courses')
      .then((data) => {
        setMessage(data.message ?? '');
        setCourses(data.courses);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
  }, []);

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={shared.pageHeader}>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Мои курсы</h1>
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {message ? <p className={shared.formError}>{message}</p> : null}
      {!message && courses.length === 0 ? <p>Нет назначенных курсов</p> : null}
      <div style={{ display: 'grid', gap: '0.75rem' }}>
        {courses.map((c) => {
          const cover = learningFileSrc(c.coverKey, 'me');
          return (
          <div key={c.id} className={ls.courseCard}>
            {cover ? (
              coverIsVideo(c.coverKey) ? (
                <video className={ls.coverPreview} src={cover} muted loop playsInline autoPlay />
              ) : (
                <img className={ls.coverPreview} src={cover} alt="" />
              )
            ) : null}
            <Link href={`/learning/my-courses/${c.id}`}>
              <strong>{c.title}</strong>
            </Link>
            <p>{c.description}</p>
            <div className={ls.progressBar}>
              <div className={ls.progressFill} style={{ width: `${c.progressPercent}%` }} />
            </div>
            <p>
              {c.progressPercent}% {c.completed ? '· Завершён' : ''}
            </p>
          </div>
          );
        })}
      </div>
    </div>
  );
}

export default function MyCoursesPage() {
  return (
    <Suspense>
      <MyCoursesInner />
    </Suspense>
  );
}