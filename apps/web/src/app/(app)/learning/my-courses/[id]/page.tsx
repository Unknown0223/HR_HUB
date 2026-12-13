'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import rs from '../../../catalog/recruitment.module.css';
import shared from '../../../../page-shared.module.css';
import ls from '../../learning.module.css';
import { StudyFileViewer } from '../../StudyFileViewer';
import { learningFileSrc } from '@/lib/learning-api';
import { coverIsVideo } from '@/lib/learning-cover';

type LessonRow = {
  id: string;
  title: string;
  complete: boolean;
  bestScorePercent: number | null;
  passScore: number;
  blocks: Array<{
    kind: string;
    fileKey?: string | null;
    fileName?: string | null;
    contentType?: string | null;
    markdown?: string | null;
  }>;
  questions: Array<{
    id: string;
    prompt: string;
    points: number;
    options: Array<{ id: string; text: string }>;
  }>;
};

type MyCourseDetail = {
  id: string;
  title: string;
  coverKey: string | null;
  progressPercent: number;
  modules: Array<{ id: string; title: string; lessons: LessonRow[] }>;
};

type MyCourseResponse = MyCourseDetail | { message: string; course: null };

function MyCourseInner() {
  const courseId = String(useParams().id);
  const [missingMessage, setMissingMessage] = useState('');
  const [course, setCourse] = useState<MyCourseDetail | null>(null);
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const lessons = useMemo(
    () => course?.modules.flatMap((mod) => mod.lessons) ?? [],
    [course],
  );

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<MyCourseResponse>(`/api/me/learning/courses/${courseId}`);
      if (!('modules' in data)) {
        setMissingMessage(data.message);
        setCourse(null);
        return;
      }
      setCourse(data);
      const ids = data.modules.flatMap((mod) => mod.lessons.map((lesson) => lesson.id));
      setLessonId((prev) => (prev && ids.includes(prev) ? prev : ids[0] ?? null));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!lessonId) return;
    void apiFetch(`/api/me/learning/courses/${courseId}/lessons/${lessonId}/view`, {
      method: 'POST',
    }).catch(() => undefined);
  }, [courseId, lessonId]);

  const lesson = lessons.find((row) => row.id === lessonId) ?? null;
  const lessonIndex = lessons.findIndex((row) => row.id === lessonId);

  const openLesson = (id: string) => {
    setLessonId(id);
    setAnswers({});
    setInfo('');
    setError('');
  };

  const submitAttempt = async () => {
    if (!lessonId || !lesson?.questions.length) return;
    if (lesson.questions.some((q) => !answers[q.id])) {
      setError('Ответьте на все вопросы');
      return;
    }
    try {
      const result = await apiFetch<{ scorePercent: number; passed: boolean; progressPercent: number }>(
        `/api/me/learning/courses/${courseId}/lessons/${lessonId}/attempts`,
        {
          method: 'POST',
          body: JSON.stringify({
            answers: lesson.questions.map((q) => ({
              questionId: q.id,
              optionId: answers[q.id],
            })),
          }),
        },
      );
      setInfo(`Результат: ${result.scorePercent}% ${result.passed ? '(зачёт)' : '(не зачёт)'}`);
      setError('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка теста');
    }
  };

  if (missingMessage) {
    return (
      <div className={`${shared.pageShell} ${ls.learnSurface}`}>
        <PageSubnav />
        <p className={shared.formError}>{missingMessage}</p>
      </div>
    );
  }

  if (!course) {
    return (
      <div className={`${shared.pageShell} ${ls.learnSurface}`}>
        <PageSubnav />
        {error ? <p className={shared.formError}>{error}</p> : <p>Загрузка…</p>}
      </div>
    );
  }

  const doneCount = lessons.filter((row) => row.complete).length;

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <p>
            <Link href="/learning/my-courses">Мои курсы</Link>
          </p>
          {course.coverKey ? (
            coverIsVideo(course.coverKey) ? (
              <video
                className={ls.coverPreview}
                src={learningFileSrc(course.coverKey, 'me') ?? ''}
                muted
                loop
                playsInline
                autoPlay
                controls
              />
            ) : (
              <img className={ls.coverPreview} src={learningFileSrc(course.coverKey, 'me') ?? ''} alt="" />
            )
          ) : null}
          <h1>{course.title}</h1>
          <p>
            Пройдено {doneCount} из {lessons.length} · {course.progressPercent}%
          </p>
        </div>
      </div>
      <div className={ls.progressBar} style={{ margin: '0 0 1rem' }}>
        <div className={ls.progressFill} style={{ width: `${course.progressPercent}%` }} />
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {info ? <p className={shared.formHint}>{info}</p> : null}
      <div className={ls.studyLayout}>
        <div className={ls.studyLessons}>
          {course.modules.map((mod) => (
            <section key={mod.id}>
              <p className={ls.hint}>{mod.title || 'Модуль'}</p>
              <ul>
                {mod.lessons.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      className={lessonId === row.id ? ls.tabActive : ls.tab}
                      onClick={() => openLesson(row.id)}
                    >
                      {row.complete ? '✓ ' : ''}
                      {row.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className={ls.studyMain}>
          {lesson ? (
            <>
              <div className={ls.studyLessonHead}>
                <h2>{lesson.title}</h2>
                <span className={lesson.complete ? ls.statusPillPublished : ls.statusPillDraft}>
                  {lesson.complete ? 'Урок пройден' : 'Урок не завершён'}
                </span>
              </div>
              {lesson.blocks.length === 0 ? (
                <p className={ls.hint}>В этом уроке пока нет материалов.</p>
              ) : null}
              {lesson.blocks.map((block, i) => (
                <StudyBlock key={`${block.kind}-${block.fileKey ?? i}`} block={block} />
              ))}
              {lesson.questions.length ? (
                <div className={ls.panel}>
                  <h3>Тест</h3>
                  <p className={ls.hint}>Для зачёта нужно {lesson.passScore}%.</p>
                  {lesson.questions.map((q) => (
                    <QuestionBlock
                      key={q.id}
                      q={q}
                      answers={answers}
                      onPick={(oid) => setAnswers({ ...answers, [q.id]: oid })}
                    />
                  ))}
                  <button type="button" className={rs.btnPrimary} onClick={() => void submitAttempt()}>
                    Отправить ответы
                  </button>
                  {lesson.bestScorePercent != null ? (
                    <p>
                      Лучший результат: {lesson.bestScorePercent}% (порог {lesson.passScore}%)
                    </p>
                  ) : null}
                </div>
              ) : null}
              <div className={ls.studyNav}>
                <button
                  type="button"
                  className={rs.btn}
                  disabled={lessonIndex <= 0}
                  onClick={() => openLesson(lessons[lessonIndex - 1].id)}
                >
                  Предыдущий урок
                </button>
                <button
                  type="button"
                  className={rs.btnPrimary}
                  disabled={lessonIndex < 0 || lessonIndex >= lessons.length - 1}
                  onClick={() => openLesson(lessons[lessonIndex + 1].id)}
                >
                  Следующий урок
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function StudyBlock({ block }: { block: LessonRow['blocks'][number] }) {
  if (block.kind === 'markdown' && block.markdown) {
    return (
      <section className={ls.studyFile}>
        <p className={ls.hint}>Текст урока</p>
        <div className={ls.markdown}>{block.markdown}</div>
      </section>
    );
  }
  if (block.fileKey) {
    return (
      <StudyFileViewer
        fileKey={block.fileKey}
        fileName={block.fileName}
        contentType={block.contentType}
        surface="me"
      />
    );
  }
  return null;
}

function QuestionBlock({
  q,
  answers,
  onPick,
}: {
  q: LessonRow['questions'][number];
  answers: Record<string, string>;
  onPick: (optionId: string) => void;
}) {
  return (
    <div className={ls.questionCard}>
      <p>{q.prompt}</p>
      {q.options.map((o) => (
        <label key={o.id} className={ls.answerRow}>
          <input
            type="radio"
            name={q.id}
            checked={answers[q.id] === o.id}
            onChange={() => onPick(o.id)}
          />{' '}
          {o.text}
        </label>
      ))}
    </div>
  );
}

export default function MyCoursePage() {
  return (
    <Suspense>
      <MyCourseInner />
    </Suspense>
  );
}
