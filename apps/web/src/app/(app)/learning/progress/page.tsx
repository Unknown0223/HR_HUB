'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import {
  filterProgressEmployees,
  formatProgressScore,
  formatTests,
  formatViewedLessons,
  pickDefaultProgressCourseId,
  progressStatus,
} from '@/lib/learning-progress-view';
import shared from '../../../page-shared.module.css';
import ls from '../learning.module.css';

type CourseOption = {
  id: string;
  title: string;
  status: string;
  lessonCount: number;
  assignedCount?: number;
};

type ProgressEmployee = {
  employeeId: string;
  fullName: string;
  tabNumber: string | null;
  divisionName: string;
  positionName: string | null;
  lessonCount: number;
  lessonsViewed: number;
  testsPassed: number;
  testsTotal: number;
  progressPercent: number;
  score: number | null;
  completed: boolean;
  lastActivityAt: string | null;
};

type ProgressPayload = {
  courseTitle: string;
  courseStatus: string;
  summary: {
    assigned: number;
    completed: number;
    completionPercent: number;
    averageScore: number | null;
  };
  employees: ProgressEmployee[];
  divisions: Array<{
    label: string;
    assigned: number;
    completed: number;
    completionPercent: number;
    averageScore: number | null;
  }>;
  lessons: Array<{
    id: string;
    title: string;
    required: boolean;
    completed: number;
    completionPercent: number;
    averageScore: number | null;
  }>;
};

const STATUS_LABEL = {
  completed: 'Завершил',
  in_progress: 'В процессе',
  not_started: 'Не начат',
} as const;

function statusClass(status: keyof typeof STATUS_LABEL) {
  if (status === 'completed') return ls.statusPillPublished;
  if (status === 'in_progress') return ls.statusPillProgress;
  return ls.statusPillIdle;
}

function ProgressInner() {
  const params = useSearchParams();
  const requestedCourseId = params.get('courseId') ?? '';
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [courseId, setCourseId] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<ProgressPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void apiFetch<CourseOption[]>('/api/learning/courses')
      .then((list) => {
        setCourses(list);
        setCourseId(pickDefaultProgressCourseId(list, requestedCourseId || undefined));
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Ошибка загрузки');
        setLoading(false);
      });
  }, [requestedCourseId]);

  const load = useCallback(async () => {
    if (!courseId) return;
    setError('');
    setLoading(true);
    setData(null);
    try {
      setData(await apiFetch<ProgressPayload>(`/api/learning/progress?courseId=${courseId}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(
    () => filterProgressEmployees(data?.employees ?? [], query),
    [data, query],
  );
  const selected = courses.find((course) => course.id === courseId);
  const lessonCount = data?.lessons.length ?? selected?.lessonCount ?? 0;

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <h1>Прогресс обучения</h1>
          <p>Статистика прохождения курсов учениками — по каждому курсу.</p>
        </div>
      </div>
      <div className={ls.filterBar}>
        <select
          aria-label="Курс"
          value={courseId}
          onChange={(e) => setCourseId(e.target.value)}
        >
          {courses.map((course) => (
            <option key={course.id} value={course.id}>
              {course.status === 'published' ? course.title : `${course.title} (черновик)`}
            </option>
          ))}
        </select>
        <input
          type="search"
          placeholder="Поиск ученика…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Поиск ученика"
        />
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {loading && !data ? <p className={ls.hint}>Загрузка…</p> : null}
      {data ? (
        <>
          <div className={ls.statGrid}>
            <div className={ls.statCard}>
              <p className={ls.hint}>Учеников</p>
              <strong>{data.summary.assigned}</strong>
            </div>
            <div className={ls.statCard}>
              <p className={ls.hint}>Завершили</p>
              <strong>{data.summary.completed}</strong>
              <p className={ls.hint}>{data.summary.completionPercent}%</p>
            </div>
            <div className={ls.statCard}>
              <p className={ls.hint}>Средний балл</p>
              <strong>{formatProgressScore(data.summary.averageScore)}</strong>
            </div>
            <div className={ls.statCard}>
              <p className={ls.hint}>Уроков в курсе</p>
              <strong>{lessonCount}</strong>
            </div>
          </div>

          <section className={ls.progressPanel}>
            <div className={ls.progressTableWrap}>
              <table className={ls.progressTable}>
                <thead>
                  <tr>
                    <th>Ученик</th>
                    <th>Должность</th>
                    <th>Просмотр / уроки</th>
                    <th>Тесты пройдено</th>
                    <th>Прогресс</th>
                    <th>Балл</th>
                    <th>Активность</th>
                  </tr>
                </thead>
                <tbody>
                  {data.employees.length === 0 ? (
                    <tr>
                      <td colSpan={7} className={ls.progressEmpty}>
                        Нет назначений на этом курсе
                      </td>
                    </tr>
                  ) : null}
                  {data.employees.length > 0 && visible.length === 0 ? (
                    <tr>
                      <td colSpan={7} className={ls.progressEmpty}>
                        Никого не найдено
                      </td>
                    </tr>
                  ) : null}
                  {visible.map((row) => {
                    const status = progressStatus(row);
                    return (
                      <tr key={row.employeeId}>
                        <td>
                          <strong>{row.fullName}</strong>
                          <div className={ls.hint}>
                            {row.tabNumber ? `Таб. ${row.tabNumber}` : 'Без табельного номера'}
                          </div>
                        </td>
                        <td>
                          {row.positionName || '—'}
                          <div className={ls.hint}>{row.divisionName}</div>
                        </td>
                        <td>{formatViewedLessons(row.lessonsViewed, row.lessonCount)}</td>
                        <td>{formatTests(row.testsPassed, row.testsTotal)}</td>
                        <td>
                          <div className={ls.progressMeter}>
                            <div className={ls.progressBar}>
                              <div
                                className={ls.progressFill}
                                style={{ width: `${row.progressPercent}%` }}
                              />
                            </div>
                            <span>{row.progressPercent}%</span>
                          </div>
                          <span className={`${ls.statusPill} ${statusClass(status)}`}>
                            {STATUS_LABEL[status]}
                          </span>
                        </td>
                        <td>{formatProgressScore(row.score)}</td>
                        <td>
                          {row.lastActivityAt
                            ? new Date(row.lastActivityAt).toLocaleString('ru-RU')
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className={ls.progressPanel}>
            <h2>По подразделениям</h2>
            {data.divisions.length === 0 ? (
              <p className={ls.hint}>Нет назначений на этом курсе</p>
            ) : (
              <ul className={ls.lessonRows}>
                {data.divisions.map((division) => (
                  <li key={division.label} className={ls.lessonRow}>
                    <div>
                      <strong>{division.label}</strong>
                      <div className={ls.progressBar} style={{ marginTop: 8 }}>
                        <div
                          className={ls.progressFill}
                          style={{ width: `${division.completionPercent}%` }}
                        />
                      </div>
                    </div>
                    <span className={ls.hint}>
                      {division.completed} из {division.assigned} · {division.completionPercent}%
                      {division.averageScore == null
                        ? ''
                        : ` · ${formatProgressScore(division.averageScore)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={ls.progressPanel}>
            <h2>По урокам</h2>
            {data.lessons.length === 0 ? (
              <p className={ls.hint}>Уроков пока нет</p>
            ) : (
              <ul className={ls.lessonRows}>
                {data.lessons.map((lesson) => (
                  <li key={lesson.id} className={ls.lessonRow}>
                    <div>
                      <strong>{lesson.title || 'Без названия'}</strong>
                      <div className={ls.chips}>
                        <span className={ls.chip}>
                          {lesson.required ? 'Обязательный урок' : 'Необязательный'}
                        </span>
                      </div>
                      <div className={ls.progressBar} style={{ marginTop: 8 }}>
                        <div
                          className={ls.progressFill}
                          style={{ width: `${lesson.completionPercent}%` }}
                        />
                      </div>
                    </div>
                    <span className={ls.hint}>
                      {lesson.completed} · {lesson.completionPercent}%
                      {lesson.averageScore == null
                        ? ''
                        : ` · ${formatProgressScore(lesson.averageScore)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

export default function LearningProgressPage() {
  return (
    <Suspense>
      <ProgressInner />
    </Suspense>
  );
}
