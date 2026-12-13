'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { learningFileSrc, uploadLearningFile } from '@/lib/learning-api';
import { canMutateLearning } from '@/lib/role-access';
import { StudyFileViewer } from '../../../../StudyFileViewer';
import { FilePick } from '../../../../FilePick';
import rs from '../../../../../catalog/recruitment.module.css';
import shared from '../../../../../../page-shared.module.css';
import ls from '../../../../learning.module.css';

type BlockKind = 'video' | 'presentation' | 'material' | 'markdown';

type BlockRow = {
  kind: BlockKind;
  sortOrder: number;
  fileKey?: string | null;
  fileName?: string | null;
  contentType?: string | null;
  fileSize?: number | null;
  markdown?: string | null;
};

type QuestionOption = { id: string; text: string; correct: boolean };
type QuestionRow = {
  id?: string;
  prompt: string;
  points: number;
  sortOrder: number;
  options: QuestionOption[];
};

type LessonDetail = {
  id: string;
  title: string;
  required: boolean;
  passScore: number;
  sortOrder: number;
  blocks: BlockRow[];
  questions: QuestionRow[];
};

const LESSON_TABS = [
  'Основное',
  'Порядок блоков',
  'Видео',
  'Презентация',
  'Материалы',
  'Тест',
] as const;

function newOption(): QuestionOption {
  return { id: crypto.randomUUID(), text: '', correct: false };
}

function newQuestion(sortOrder: number): QuestionRow {
  const opts = [newOption(), newOption()];
  opts[0].correct = true;
  return { prompt: '', points: 1, sortOrder, options: opts };
}

function LessonPageInner() {
  const params = useParams();
  const courseId = String(params.id);
  const lessonId = String(params.lessonId);
  const canWrite = canMutateLearning(getSession()?.user?.role);
  const [courseTitle, setCourseTitle] = useState('');
  const [lesson, setLesson] = useState<LessonDetail | null>(null);
  const [tab, setTab] = useState<(typeof LESSON_TABS)[number]>('Основное');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const [course, data] = await Promise.all([
        apiFetch<{ title: string }>(`/api/learning/courses/${courseId}`),
        apiFetch<LessonDetail>(`/api/learning/courses/${courseId}/lessons/${lessonId}`),
      ]);
      setCourseTitle(course.title);
      setLesson({
        ...data,
        questions: data.questions.map((q) => ({
          ...q,
          options: (q.options as QuestionOption[]).map((o) => ({ ...o })),
        })),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Урок не найден');
      setLesson(null);
    }
  }, [courseId, lessonId]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveLesson = async () => {
    if (!lesson || !canWrite) return;
    setSaving(true);
    setError('');
    try {
      await apiFetch(`/api/learning/courses/${courseId}/lessons/${lessonId}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: lesson.title,
          required: lesson.required,
          passScore: lesson.passScore,
          sortOrder: lesson.sortOrder,
          blocks: lesson.blocks,
          questions: lesson.questions.map((q, i) => ({
            prompt: q.prompt,
            points: q.points,
            sortOrder: q.sortOrder ?? i,
            options: q.options,
          })),
        }),
      });
      await load();
      setInfo('Урок сохранён');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения урока');
    } finally {
      setSaving(false);
    }
  };

  const uploadBlock = async (kind: 'video' | 'presentation' | 'material', file: File) => {
    if (!lesson || !canWrite) return;
    setUploading(true);
    try {
      const { key } = await uploadLearningFile(file, kind === 'video' ? 'video' : kind);
      const block: BlockRow = {
        kind,
        sortOrder:
          lesson.blocks.length > 0
            ? Math.max(...lesson.blocks.map((b) => b.sortOrder)) + 1
            : 0,
        fileKey: key,
        fileName: file.name,
        contentType: file.type,
        fileSize: file.size,
      };
      const without =
        kind === 'material' ? lesson.blocks : lesson.blocks.filter((b) => b.kind !== kind);
      setLesson({ ...lesson, blocks: [...without, block] });
      setInfo('Файл загружен — нажмите «Сохранить урок»');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setUploading(false);
    }
  };

  if (!lesson) {
    return (
      <div className={`${shared.pageShell} ${ls.learnSurface}`}>
        <PageSubnav />
        {error ? <p className={shared.formError}>{error}</p> : <p>Загрузка…</p>}
      </div>
    );
  }

  const videoBlock = lesson.blocks.find((b) => b.kind === 'video');
  const presBlock = lesson.blocks.find((b) => b.kind === 'presentation');
  const materialBlocks = lesson.blocks.filter((b) => b.kind === 'material');
  const markdownBlock = lesson.blocks.find((b) => b.kind === 'markdown');
  const testLabel = `Тест (${lesson.questions.length})`;

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <p>
            <Link href={`/learning/courses/${courseId}`}>К курсу</Link>
            {courseTitle ? ` · ${courseTitle}` : ''}
          </p>
          <h1>{lesson.title || 'Без названия'}</h1>
        </div>
        <div className={ls.learnActions}>
          {canWrite ? (
            <button
              type="button"
              className={rs.btnPrimary}
              disabled={saving}
              onClick={() => void saveLesson()}
            >
              Сохранить
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {info ? <p className={shared.formHint}>{info}</p> : null}

      <div className={ls.lessonTabs}>
        {LESSON_TABS.map((t) => (
          <button
            key={t}
            type="button"
            className={tab === t ? ls.tabActive : ls.tab}
            onClick={() => setTab(t)}
          >
            {t === 'Тест' ? testLabel : t}
          </button>
        ))}
      </div>

      {tab === 'Основное' ? (
        <div className={`${ls.panel} ${ls.fieldGridTwo}`}>
          <label className={`${rs.field} ${ls.span2}`}>
            <span>Название урока</span>
            <input
              disabled={!canWrite}
              value={lesson.title}
              onChange={(e) => setLesson({ ...lesson, title: e.target.value })}
            />
          </label>
          <label className={rs.field}>
            <span>Проходной балл (%)</span>
            <input
              type="number"
              min={0}
              max={100}
              disabled={!canWrite}
              value={lesson.passScore}
              onChange={(e) => setLesson({ ...lesson, passScore: Number(e.target.value) || 0 })}
            />
          </label>
          <label className={rs.field}>
            <span>Порядок в курсе</span>
            <input
              type="number"
              min={0}
              disabled={!canWrite}
              value={lesson.sortOrder}
              onChange={(e) => setLesson({ ...lesson, sortOrder: Number(e.target.value) || 0 })}
            />
          </label>
          <label className={`${ls.publishRow} ${ls.span2}`}>
            <input
              type="checkbox"
              disabled={!canWrite}
              checked={lesson.required}
              onChange={(e) => setLesson({ ...lesson, required: e.target.checked })}
            />
            Обязательный
          </label>
          {canWrite ? (
            <button
              type="button"
              className={rs.btnPrimary}
              disabled={saving}
              onClick={() => void saveLesson()}
            >
              Сохранить урок
            </button>
          ) : null}
        </div>
      ) : null}

      {tab === 'Порядок блоков' ? (
        <BlockOrder lesson={lesson} canWrite={canWrite} onLessonChange={setLesson} />
      ) : null}

      {tab === 'Видео' ? (
        <div className={ls.panel}>
          {videoBlock?.fileKey ? (
            <video className={ls.video} controls src={learningFileSrc(videoBlock.fileKey, 'admin') ?? ''} />
          ) : null}
          {canWrite ? (
            <div className={rs.field}>
              <span>Видео (MP4, WebM, MOV, до 2 ГБ, части по 8 МБ)</span>
              <FilePick
                accept="video/mp4,video/webm,video/quicktime"
                disabled={uploading}
                label="MP4, WebM или MOV"
                fileName={videoBlock?.fileName}
                onFile={(f) => void uploadBlock('video', f)}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'Презентация' ? (
        <div className={ls.panel}>
          {presBlock?.fileKey ? (
            <StudyFileViewer
              fileKey={presBlock.fileKey}
              fileName={presBlock.fileName}
              contentType={presBlock.contentType}
              surface="admin"
            />
          ) : null}
          <p className={shared.formHint}>PDF, PPT и PPTX. Сотрудник видит презентацию в уроке.</p>
          {canWrite ? (
            <FilePick
              accept=".pdf,.ppt,.pptx,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
              disabled={uploading}
              label="PDF, PPT или PPTX"
              fileName={presBlock?.fileName}
              onFile={(f) => void uploadBlock('presentation', f)}
            />
          ) : null}
        </div>
      ) : null}

      {tab === 'Материалы' ? (
        <div className={ls.panel}>
          {materialBlocks.map((b, i) =>
            b.fileKey ? (
              <StudyFileViewer
                key={`${b.fileKey}-${i}`}
                fileKey={b.fileKey}
                fileName={b.fileName}
                contentType={b.contentType}
                surface="admin"
              />
            ) : null,
          )}
          <label className={rs.field}>
            <span>Текст урока</span>
            <textarea
              disabled={!canWrite}
              rows={4}
              value={markdownBlock?.markdown ?? ''}
              onChange={(e) => {
                const blocks = lesson.blocks.filter((b) => b.kind !== 'markdown');
                if (e.target.value.trim()) {
                  blocks.push({
                    kind: 'markdown',
                    sortOrder: 99,
                    markdown: e.target.value,
                  });
                }
                setLesson({ ...lesson, blocks });
              }}
            />
          </label>
          {canWrite ? (
            <div className={rs.field}>
              <span>Файл: текст, изображение, PDF, Word, Excel, PowerPoint, до 50 МБ</span>
              <FilePick
                accept=".txt,.md,.csv,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,.gif,image/*,text/plain,application/pdf"
                disabled={uploading}
                label="Текст, изображение, PDF, Word, Excel или PowerPoint"
                onFile={(f) => void uploadBlock('material', f)}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'Тест' ? (
        <TestTab lesson={lesson} canWrite={canWrite} onLessonChange={setLesson} />
      ) : null}
    </div>
  );
}

function blockOrderLabel(kind: BlockKind) {
  if (kind === 'video') return 'Видео';
  if (kind === 'presentation') return 'Презентация';
  if (kind === 'markdown') return 'Markdown';
  return 'Материал';
}

function BlockOrder({
  lesson,
  canWrite,
  onLessonChange,
}: {
  lesson: LessonDetail;
  canWrite: boolean;
  onLessonChange: (l: LessonDetail) => void;
}) {
  const sortedIndices = lesson.blocks
    .map((b, idx) => ({ b, idx }))
    .sort((a, c) => a.b.sortOrder - c.b.sortOrder);

  const swap = (index: number, target: number) => {
    if (target < 0 || target >= sortedIndices.length) return;
    const blocks = lesson.blocks.map((b) => ({ ...b }));
    const a = blocks[sortedIndices[index].idx];
    const b = blocks[sortedIndices[target].idx];
    const tmp = a.sortOrder;
    a.sortOrder = b.sortOrder;
    b.sortOrder = tmp;
    onLessonChange({ ...lesson, blocks });
  };

  const ordered = sortedIndices.map((x) => x.b);

  return (
    <div className={ls.panel}>
      <p className={shared.formHint}>Порядок: видео → презентация → материалы</p>
      {ordered.map((b, i) => (
        <div
          key={`${b.kind}-${b.sortOrder}-${b.fileKey ?? i}`}
          style={{ display: 'flex', gap: 8, alignItems: 'center' }}
        >
          <span>{blockOrderLabel(b.kind)}</span>
          <span>{b.kind === 'markdown' ? 'Текст' : b.fileName || '—'}</span>
          {canWrite ? (
            <>
              <button type="button" className={rs.btn} onClick={() => swap(i, i - 1)} disabled={i === 0}>
                ↑
              </button>
              <button
                type="button"
                className={rs.btn}
                onClick={() => swap(i, i + 1)}
                disabled={i === ordered.length - 1}
              >
                ↓
              </button>
            </>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function TestTab({
  lesson,
  canWrite,
  onLessonChange,
}: {
  lesson: LessonDetail;
  canWrite: boolean;
  onLessonChange: (l: LessonDetail) => void;
}) {
  const moveQuestion = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= lesson.questions.length) return;
    const questions = lesson.questions.map((q) => ({ ...q }));
    const tmp = questions[index];
    questions[index] = questions[target];
    questions[target] = tmp;
    onLessonChange({
      ...lesson,
      questions: questions.map((q, i) => ({ ...q, sortOrder: i })),
    });
  };

  return (
    <div className={ls.panel}>
      {lesson.questions.map((q, qi) => (
        <div key={`${q.sortOrder}-${qi}`} className={ls.questionCard}>
          {canWrite ? (
            <div className={ls.rowActions}>
              <button type="button" className={rs.btn} disabled={qi === 0} onClick={() => moveQuestion(qi, -1)}>
                ↑
              </button>
              <button
                type="button"
                className={rs.btn}
                disabled={qi === lesson.questions.length - 1}
                onClick={() => moveQuestion(qi, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className={rs.btn}
                onClick={() =>
                  onLessonChange({
                    ...lesson,
                    questions: lesson.questions
                      .filter((_, i) => i !== qi)
                      .map((item, i) => ({ ...item, sortOrder: i })),
                  })
                }
              >
                Удалить вопрос
              </button>
            </div>
          ) : null}
          <label className={rs.field}>
            <span>Вопрос</span>
            <input
              disabled={!canWrite}
              value={q.prompt}
              onChange={(e) => {
                const questions = [...lesson.questions];
                questions[qi] = { ...q, prompt: e.target.value };
                onLessonChange({ ...lesson, questions });
              }}
            />
          </label>
          <label className={rs.field}>
            <span>Баллы</span>
            <input
              type="number"
              min={1}
              disabled={!canWrite}
              value={q.points}
              onChange={(e) => {
                const questions = [...lesson.questions];
                questions[qi] = { ...q, points: Number(e.target.value) || 1 };
                onLessonChange({ ...lesson, questions });
              }}
            />
          </label>
          {q.options.map((o, oi) => (
            <label key={o.id} className={rs.field} style={{ flexDirection: 'row', gap: 8 }}>
              <input
                type="radio"
                name={`correct-${qi}`}
                disabled={!canWrite}
                checked={o.correct}
                onChange={() => {
                  const questions = [...lesson.questions];
                  questions[qi] = {
                    ...q,
                    options: q.options.map((opt, j) => ({ ...opt, correct: j === oi })),
                  };
                  onLessonChange({ ...lesson, questions });
                }}
              />
              <input
                disabled={!canWrite}
                value={o.text}
                onChange={(e) => {
                  const questions = [...lesson.questions];
                  const options = [...q.options];
                  options[oi] = { ...o, text: e.target.value };
                  questions[qi] = { ...q, options };
                  onLessonChange({ ...lesson, questions });
                }}
              />
            </label>
          ))}
          {canWrite ? (
            <div className={ls.rowActions}>
              <button
                type="button"
                className={rs.btn}
                onClick={() => {
                  const questions = [...lesson.questions];
                  questions[qi] = { ...q, options: [...q.options, newOption()] };
                  onLessonChange({ ...lesson, questions });
                }}
              >
                Добавить вариант
              </button>
              {q.options.length > 2 ? (
                <button
                  type="button"
                  className={rs.btn}
                  onClick={() => {
                    const nextOptions = q.options.slice(0, -1).map((o) => ({ ...o }));
                    if (nextOptions[0] && !nextOptions.some((o) => o.correct)) {
                      nextOptions[0] = { ...nextOptions[0], correct: true };
                    }
                    const questions = [...lesson.questions];
                    questions[qi] = { ...q, options: nextOptions };
                    onLessonChange({ ...lesson, questions });
                  }}
                >
                  Удалить вариант
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ))}
      {canWrite ? (
        <button
          type="button"
          className={rs.btn}
          onClick={() =>
            onLessonChange({
              ...lesson,
              questions: [...lesson.questions, newQuestion(lesson.questions.length)],
            })
          }
        >
          Добавить вопрос
        </button>
      ) : null}
    </div>
  );
}

export default function LessonEditorPage() {
  return (
    <Suspense>
      <LessonPageInner />
    </Suspense>
  );
}
