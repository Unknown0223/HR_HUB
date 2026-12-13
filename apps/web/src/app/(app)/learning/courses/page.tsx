'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { learningFileSrc } from '@/lib/learning-api';
import { coverIsVideo } from '@/lib/learning-cover';
import { canMutateLearning } from '@/lib/role-access';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import ls from '../learning.module.css';

type CourseRow = {
  id: string;
  title: string;
  description: string;
  category: string | null;
  coverKey: string | null;
  status: string;
  lessonCount: number;
};

function CoursesInner() {
  const canWrite = canMutateLearning(getSession()?.user?.role);
  const [rows, setRows] = useState<CourseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(false);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setRows(await apiFetch<CourseRow[]>('/api/learning/courses'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      const created = await apiFetch<{ id: string }>('/api/learning/courses', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim() }),
      });
      setModal(false);
      setTitle('');
      window.location.href = `/learning/courses/${created.id}`;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  };

  const setPublished = async (id: string, next: boolean) => {
    setSaving(true);
    setError('');
    try {
      await apiFetch(`/api/learning/courses/${id}/${next ? 'publish' : 'unpublish'}`, {
        method: 'POST',
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <h1>Корпоративная академия</h1>
          <p>Создавайте курсы с видео, презентациями, материалами и тестами.</p>
        </div>
        <div className={ls.learnActions}>
          {canWrite ? (
            <button type="button" className={rs.btnPrimary} onClick={() => setModal(true)}>
              <i className="fas fa-plus" aria-hidden /> Новый курс
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {loading ? <p>Загрузка…</p> : null}
      {!loading && rows.length === 0 ? <p className={ls.hint}>Курсов пока нет</p> : null}
      <div className={ls.courseGrid}>
        {rows.map((r) => {
          const cover = learningFileSrc(r.coverKey, 'admin');
          const published = r.status === 'published';
          return (
            <article key={r.id} className={ls.courseTile}>
              <Link href={`/learning/courses/${r.id}`} className={ls.courseCover}>
                <span className={`${ls.coverBadge} ${published ? ls.statusPillPublished : ls.statusPillDraft}`}>
                  {published ? 'Опубликован' : 'Черновик'}
                </span>
                {cover ? (
                  coverIsVideo(r.coverKey) ? (
                    <video src={cover} muted loop playsInline autoPlay />
                  ) : (
                    <img src={cover} alt="" />
                  )
                ) : (
                  <>
                    <i className="fas fa-book-open" aria-hidden />
                    <span>Нет обложки</span>
                  </>
                )}
              </Link>
              <div className={ls.courseBody}>
                <h2>
                  <Link href={`/learning/courses/${r.id}`}>{r.title}</Link>
                </h2>
                {r.category ? <p className={ls.hint}>{r.category}</p> : null}
                {r.description ? <p className={ls.courseDesc}>{r.description}</p> : null}
                <div className={ls.courseMeta}>
                  <span>Уроков: {r.lessonCount}</span>
                  {canWrite ? (
                    <label className={ls.publishRow}>
                      <input
                        type="checkbox"
                        checked={published}
                        disabled={saving}
                        onChange={(e) => void setPublished(r.id, e.target.checked)}
                      />
                      {published ? 'Опубликован' : 'Скрыт'}
                    </label>
                  ) : null}
                </div>
                <div className={ls.courseFoot}>
                  <Link href={`/learning/courses/${r.id}`} className={rs.btnPrimary}>
                    Уроки
                  </Link>
                  {canWrite ? (
                    <button
                      type="button"
                      className={rs.btn}
                      onClick={() => {
                        if (!window.confirm('Удалить этот курс?')) return;
                        void apiFetch(`/api/learning/courses/${r.id}`, { method: 'DELETE' })
                          .then(() => load())
                          .catch((e) =>
                            setError(e instanceof Error ? e.message : 'Ошибка удаления'),
                          );
                      }}
                    >
                      Удалить
                    </button>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <FormModal open={modal} title="Новый курс" onClose={() => setModal(false)}>
        <div className={ls.learnSurface}>
        <label className={rs.field}>
          <span>Название</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        </div>
        <div className={rs.formActions}>
          <button
            type="button"
            className={rs.btnPrimary}
            disabled={saving || !title.trim()}
            onClick={() => void create()}
          >
            Создать
          </button>
        </div>
      </FormModal>
    </div>
  );
}

export default function LearningCoursesPage() {
  return (
    <Suspense>
      <CoursesInner />
    </Suspense>
  );
}
