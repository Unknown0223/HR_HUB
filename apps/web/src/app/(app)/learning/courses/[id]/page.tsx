'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { learningFileSrc, uploadLearningFile } from '@/lib/learning-api';
import { coverFileProblem, coverIsVideo, readVideoDuration } from '@/lib/learning-cover';
import { canMutateLearning, canReadLearningProgressPage } from '@/lib/role-access';
import { FilePick } from '../../FilePick';
import rs from '../../../catalog/recruitment.module.css';
import shared from '../../../../page-shared.module.css';
import ls from '../../learning.module.css';

type LessonSummary = {
  id: string;
  title: string;
  required: boolean;
  passScore: number;
  blocks?: Array<{ kind: string }>;
  _count: { blocks: number; questions: number };
};

type CourseDetail = {
  id: string;
  title: string;
  description: string;
  category: string | null;
  status: string;
  coverKey: string | null;
  sortOrder: number;
  modules: Array<{
    id: string;
    title: string;
    sortOrder: number;
    lessons: LessonSummary[];
  }>;
};

type CourseAnalytics = {
  summary: {
    assigned: number;
    completed: number;
    completionPercent: number;
    averageScore: number | null;
  };
  lessons: Array<{
    id: string;
    title: string;
    completed: number;
    completionPercent: number;
    averageScore: number | null;
  }>;
};

function chipLabels(lesson: LessonSummary) {
  const kinds = new Set((lesson.blocks ?? []).map((b) => b.kind));
  const chips: string[] = [];
  if (kinds.has('video')) chips.push('Видео');
  if (kinds.has('presentation')) chips.push('Презентация');
  if (kinds.has('material') || kinds.has('markdown')) chips.push('Материалы');
  if (lesson._count.questions > 0) chips.push(`Тест · ${lesson.passScore}%`);
  return chips;
}

function CoursePageInner() {
  const params = useParams();
  const courseId = String(params.id);
  const role = getSession()?.user?.role;
  const canWrite = canMutateLearning(role);
  const canProgress = canReadLearningProgressPage(role);
  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [analytics, setAnalytics] = useState<CourseAnalytics | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [saving, setSaving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const loadCourse = useCallback(async () => {
    setError('');
    try {
      const data = await apiFetch<CourseDetail>(`/api/learning/courses/${courseId}`);
      setCourse(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Курс не найден');
    }
  }, [courseId]);

  const loadAnalytics = useCallback(async () => {
    if (!canProgress) return;
    try {
      const data = await apiFetch<CourseAnalytics>(
        `/api/learning/progress?courseId=${encodeURIComponent(courseId)}`,
      );
      setAnalytics(data);
    } catch {
      setAnalytics(null);
    }
  }, [canProgress, courseId]);

  useEffect(() => {
    void loadCourse();
    void loadAnalytics();
  }, [loadCourse, loadAnalytics]);

  const saveCourseMeta = async () => {
    if (!course || !canWrite) return;
    setSaving(true);
    try {
      await apiFetch(`/api/learning/courses/${courseId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: course.title,
          description: course.description,
          category: course.category,
          sortOrder: course.sortOrder,
        }),
      });
      setInfo('Курс сохранён');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const publish = async (next: boolean) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await apiFetch(`/api/learning/courses/${courseId}/${next ? 'publish' : 'unpublish'}`, {
        method: 'POST',
      });
      await loadCourse();
      setInfo(next ? 'Курс опубликован' : 'Курс снят с публикации');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const coverUpload = async (file: File) => {
    if (!course || !canWrite) return;
    setSaving(true);
    setError('');
    try {
      let duration: number | undefined;
      if (coverIsVideo(file.name, file.type)) {
        duration = await readVideoDuration(file);
      }
      const problem = coverFileProblem(file, duration ?? null);
      if (problem) {
        setError(problem);
        return;
      }
      const { key } = await uploadLearningFile(file, 'cover', duration);
      setCourse({ ...course, coverKey: key });
      await apiFetch(`/api/learning/courses/${courseId}`, {
        method: 'PATCH',
        body: JSON.stringify({ coverKey: key }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка обложки');
    } finally {
      setSaving(false);
    }
  };

  const addModule = async () => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await apiFetch(`/api/learning/courses/${courseId}/modules`, {
        method: 'POST',
        body: JSON.stringify({ title: 'Новый модуль' }),
      });
      await loadCourse();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const renameModule = async (moduleId: string, title: string) => {
    if (!canWrite || !title.trim()) return;
    try {
      await apiFetch(`/api/learning/courses/${courseId}/modules/${moduleId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: title.trim() }),
      });
      await loadCourse();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  const moveModule = async (index: number, dir: -1 | 1) => {
    if (!course || !canWrite) return;
    const target = index + dir;
    if (target < 0 || target >= course.modules.length) return;
    const current = course.modules[index];
    const other = course.modules[target];
    try {
      await apiFetch(`/api/learning/courses/${courseId}/modules/${current.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ sortOrder: other.sortOrder }),
      });
      await apiFetch(`/api/learning/courses/${courseId}/modules/${other.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ sortOrder: current.sortOrder }),
      });
      await loadCourse();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  const removeModule = async (moduleId: string) => {
    if (!canWrite) return;
    if (!window.confirm('Удалить этот модуль?')) return;
    try {
      await apiFetch(`/api/learning/courses/${courseId}/modules/${moduleId}`, {
        method: 'DELETE',
      });
      await loadCourse();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка удаления');
    }
  };

  const addLesson = async (moduleId: string, count: number) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      const created = await apiFetch<{ id: string }>(
        `/api/learning/courses/${courseId}/lessons`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: `Урок ${count + 1}`,
            required: true,
            passScore: 70,
            moduleId,
            blocks: [],
            questions: [],
          }),
        },
      );
      window.location.href = `/learning/courses/${courseId}/lessons/${created.id}`;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
      setSaving(false);
    }
  };

  const removeLesson = async (lessonId: string) => {
    if (!canWrite) return;
    if (!window.confirm('Удалить этот урок?')) return;
    try {
      await apiFetch(`/api/learning/courses/${courseId}/lessons/${lessonId}`, {
        method: 'DELETE',
      });
      await loadCourse();
      await loadAnalytics();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка удаления');
    }
  };

  if (!course) {
    return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      {error ? <p className={shared.formError}>{error}</p> : <p>Загрузка…</p>}
      </div>
    );
  }

  const coverSrc = learningFileSrc(course.coverKey, 'admin');

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <p>
            <Link href="/learning/courses">К списку курсов</Link>
          </p>
          <h1>{course.title}</h1>
          <p>
            <span
              className={`${ls.statusPill} ${
                course.status === 'published' ? ls.statusPillPublished : ls.statusPillDraft
              }`}
            >
              {course.status === 'published' ? 'Опубликован' : 'Черновик'}
            </span>
            {course.category ? ` · ${course.category}` : ''}
          </p>
        </div>
        <div className={ls.learnActions}>
          <button type="button" className={rs.btn} onClick={() => setSettingsOpen((open) => !open)}>
            Параметры курса
          </button>
          {canWrite ? (
            <>
              <button type="button" className={rs.btn} disabled={saving} onClick={() => void addModule()}>
                + Модуль
              </button>
              {course.status === 'published' ? (
                <button type="button" className={rs.btn} disabled={saving} onClick={() => void publish(false)}>
                  Снять с публикации
                </button>
              ) : (
                <button
                  type="button"
                  className={rs.btnPrimary}
                  disabled={saving}
                  onClick={() => void publish(true)}
                >
                  Опубликовать
                </button>
              )}
            </>
          ) : null}
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {info ? <p className={shared.formHint}>{info}</p> : null}

      {settingsOpen ? (
      <div className={ls.panel} style={{ marginBottom: '1rem' }}>
        <div className={ls.fieldGridTwo}>
          <label className={rs.field}>
            <span>Название</span>
            <input
              disabled={!canWrite}
              value={course.title}
              onChange={(e) => setCourse({ ...course, title: e.target.value })}
            />
          </label>
          <label className={`${rs.field} ${ls.span2}`}>
            <span>Описание</span>
            <textarea
              disabled={!canWrite}
              rows={3}
              value={course.description}
              onChange={(e) => setCourse({ ...course, description: e.target.value })}
            />
          </label>
          <label className={rs.field}>
            <span>Порядок</span>
            <input
              type="number"
              disabled={!canWrite}
              value={course.sortOrder}
              onChange={(e) =>
                setCourse({ ...course, sortOrder: Number(e.target.value) || 0 })
              }
            />
          </label>
          <label className={rs.field}>
            <span>Категория</span>
            <input
              disabled={!canWrite}
              value={course.category ?? ''}
              onChange={(e) => setCourse({ ...course, category: e.target.value || null })}
            />
          </label>
          {coverSrc ? (
            coverIsVideo(course.coverKey) ? (
              <video className={ls.coverPreview} src={coverSrc} muted loop playsInline autoPlay controls />
            ) : (
              <img src={coverSrc} alt="" className={ls.coverPreview} />
            )
          ) : null}
          {canWrite ? (
            <div className={`${ls.span2} ${ls.settingsFoot}`}>
              <div className={rs.field}>
                <span>Обложка: изображение или видео до 10 секунд</span>
                <FilePick
                  accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,.jpg,.jpeg,.png,.webp,.gif,.avif,.bmp,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                  label="Изображение до 10 МБ или видео до 20 МБ и 10 секунд"
                  onFile={(f) => void coverUpload(f)}
                />
                <p className={ls.hint}>Видео длиннее 10 секунд не принимается.</p>
              </div>
              <button type="button" className={rs.btnPrimary} disabled={saving} onClick={() => void saveCourseMeta()}>
                Сохранить курс
              </button>
            </div>
          ) : null}
        </div>
      </div>
      ) : null}

      {course.modules.length === 0 ? <p className={ls.hint}>Модулей пока нет</p> : null}
      <div className={ls.moduleList}>
        {course.modules.map((mod, index) => (
          <section key={mod.id} className={ls.moduleBlock}>
            <div className={ls.moduleHead}>
              {canWrite ? (
                <input
                  className={ls.moduleTitle}
                  defaultValue={mod.title}
                  aria-label="Название модуля"
                  onBlur={(e) => {
                    if (e.target.value.trim() !== mod.title) {
                      void renameModule(mod.id, e.target.value);
                    }
                  }}
                />
              ) : (
                <h2>{mod.title}</h2>
              )}
              <span className={ls.hint}>Уроков: {mod.lessons.length}</span>
              {canWrite ? (
                <div className={ls.rowActions}>
                  <button
                    type="button"
                    className={rs.btn}
                    disabled={index === 0}
                    onClick={() => void moveModule(index, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className={rs.btn}
                    disabled={index === course.modules.length - 1}
                    onClick={() => void moveModule(index, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className={rs.btnPrimary}
                    disabled={saving}
                    onClick={() => void addLesson(mod.id, mod.lessons.length)}
                  >
                    + Урок
                  </button>
                  <button type="button" className={rs.btn} onClick={() => void removeModule(mod.id)}>
                    Удалить
                  </button>
                </div>
              ) : null}
            </div>
            {mod.lessons.length === 0 ? <p className={ls.hint}>Уроков пока нет</p> : null}
            <ul className={ls.lessonRows}>
              {mod.lessons.map((lesson) => (
                <li key={lesson.id} className={ls.lessonRow}>
                  <div>
                    <strong>{lesson.title || 'Без названия'}</strong>
                    <div className={ls.chips}>
                      {chipLabels(lesson).map((chip) => (
                        <span key={chip} className={ls.chip}>
                          {chip}
                        </span>
                      ))}
                      <span className={ls.chip}>
                        {lesson.required ? 'Обязательный' : 'Необязательный'}
                      </span>
                    </div>
                  </div>
                  <div className={ls.rowActions}>
                    <Link
                      href={`/learning/courses/${courseId}/lessons/${lesson.id}`}
                      className={rs.btnPrimary}
                    >
                      Открыть
                    </Link>
                    {canWrite ? (
                      <button
                        type="button"
                        className={rs.btn}
                        onClick={() => void removeLesson(lesson.id)}
                      >
                        Удалить
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {canProgress && analytics ? (
        <section className={ls.panel} style={{ marginTop: '1rem' }}>
          <h2>Аналитика курса</h2>
          <div className={ls.statGrid}>
            <div className={ls.statCard}>
              <p className={ls.hint}>Назначено</p>
              <strong>{analytics.summary.assigned}</strong>
            </div>
            <div className={ls.statCard}>
              <p className={ls.hint}>Завершили</p>
              <strong>{analytics.summary.completed}</strong>
            </div>
            <div className={ls.statCard}>
              <p className={ls.hint}>Завершение</p>
              <strong>{analytics.summary.completionPercent}%</strong>
            </div>
            <div className={ls.statCard}>
              <p className={ls.hint}>Средний балл</p>
              <strong>
                {analytics.summary.averageScore == null ? '—' : analytics.summary.averageScore}
              </strong>
            </div>
          </div>
          <ul className={ls.lessonRows}>
            {(analytics.lessons ?? []).map((row) => (
              <li key={row.id} className={ls.lessonRow}>
                <div>
                  <strong>{row.title || 'Без названия'}</strong>
                  <div className={ls.progressBar} style={{ marginTop: 8 }}>
                    <div className={ls.progressFill} style={{ width: `${row.completionPercent}%` }} />
                  </div>
                </div>
                <span className={ls.hint}>
                  {row.completed} · {row.completionPercent}%
                  {row.averageScore == null ? '' : ` · ${row.averageScore}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export default function CoursePage() {
  return (
    <Suspense>
      <CoursePageInner />
    </Suspense>
  );
}
