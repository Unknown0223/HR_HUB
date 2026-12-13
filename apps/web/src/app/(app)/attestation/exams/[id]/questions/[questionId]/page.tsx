'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { attestationFileSrc } from '@/lib/attestation-api';
import { canMutateAttestation } from '@/lib/role-access';
import rs from '../../../../../catalog/recruitment.module.css';
import shared from '../../../../../../page-shared.module.css';
import as from '../../../../attestation.module.css';

const TYPES = [
  ['single', 'Один из списка'],
  ['multiple', 'Несколько из списка'],
  ['true_false', 'Верно / Неверно'],
  ['text', 'Текстовый ответ'],
  ['number', 'Числовой ответ'],
  ['video', 'Видео-ответ (загрузка видео)'],
] as const;

type Question = {
  id: string;
  questionText: string;
  questionType: (typeof TYPES)[number][0];
  options: string[];
  correct: number | number[] | boolean | null;
  points: number;
  displayOrder: number;
  imageKey: string | null;
  explanation: string;
};

type Block = { id: string; title: string; questions: Question[] };
type Exam = { id: string; title: string; blocks: Block[] };

const EMPTY_Q = {
  questionText: '',
  questionType: 'single' as Question['questionType'],
  options: ['', ''],
  correct: 0 as number | number[] | boolean,
  points: 1,
  displayOrder: 1,
  imageKey: '',
  explanation: '',
};

function QuestionInner() {
  const params = useParams<{ id: string; questionId: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const canWrite = canMutateAttestation(getSession()?.user?.role);
  const creating = params.questionId === 'new';
  const blockQuery = search.get('block') ?? '';
  const examHref = `/attestation/exams/${params.id}`;
  const [exam, setExam] = useState<Exam | null>(null);
  const [blockId, setBlockId] = useState('');
  const [blockTitle, setBlockTitle] = useState('');
  const [form, setForm] = useState(EMPTY_Q);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await apiFetch<Exam>(`/api/attestation/exams/${params.id}`);
      setExam(next);
      if (creating) {
        const block = next.blocks.find((item) => item.id === blockQuery);
        if (!block) {
          setError('Блок не найден');
          return;
        }
        setBlockId(block.id);
        setBlockTitle(block.title);
        setForm({ ...EMPTY_Q, displayOrder: block.questions.length + 1 });
        return;
      }
      const block = next.blocks.find((item) => item.questions.some((question) => question.id === params.questionId));
      const question = block?.questions.find((item) => item.id === params.questionId);
      if (!block || !question) {
        setError('Вопрос не найден');
        return;
      }
      setBlockId(block.id);
      setBlockTitle(block.title);
      setForm({
        questionText: question.questionText,
        questionType: question.questionType,
        options: question.options.length ? question.options : ['', ''],
        correct: (question.correct ?? 0) as number | number[] | boolean,
        points: question.points,
        displayOrder: question.displayOrder,
        imageKey: question.imageKey ?? '',
        explanation: question.explanation,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, [blockQuery, creating, params.id, params.questionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const uploadImage = async (file: File) => {
    const data = new FormData();
    data.append('file', file);
    const saved = await apiFetch<{ key: string }>('/api/attestation/uploads/image', {
      method: 'POST',
      body: data,
    });
    setForm((current) => ({ ...current, imageKey: saved.key }));
  };

  const saveQuestion = async () => {
    if (!form.questionText.trim()) {
      setError('Введите текст вопроса');
      return;
    }
    if (form.questionType === 'single' || form.questionType === 'multiple') {
      const filled = form.options.filter((option) => option.trim()).length;
      if (filled < 2) {
        setError('Заполните хотя бы два варианта');
        return;
      }
      if (form.questionType === 'multiple' && (!Array.isArray(form.correct) || form.correct.length === 0)) {
        setError('Отметьте правильный ответ');
        return;
      }
    }
    const body = {
      ...form,
      questionText: form.questionText.trim(),
      imageKey: form.imageKey || null,
      correct:
        form.questionType === 'multiple'
          ? Array.isArray(form.correct)
            ? form.correct
            : []
          : form.correct,
    };
    setSaving(true);
    setError('');
    try {
      if (creating) {
        await apiFetch(`/api/attestation/exams/${params.id}/blocks/${blockId}/questions`, {
          method: 'POST',
          body: JSON.stringify(body),
        });
      } else {
        await apiFetch(`/api/attestation/exams/${params.id}/questions/${params.questionId}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      }
      router.push(examHref);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
      setSaving(false);
    }
  };

  const hasChoices = form.questionType === 'single' || form.questionType === 'multiple';

  return (
    <div className={`${shared.pageShell} ${as.surface}`}>
      <PageSubnav />
      <div className={as.head}>
        <div>
          <h1>{creating ? 'Новый вопрос' : 'Вопрос'}</h1>
          <p>
            <Link href={examHref}>К экзамену</Link>
            {exam ? ` · ${exam.title}` : ''}
            {blockTitle ? ` · ${blockTitle}` : ''}
          </p>
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {!canWrite ? (
        <p className={as.hint}>Недостаточно прав.</p>
      ) : (
        <div className={as.questionForm}>
          <label className={as.field}>
            Тип вопроса
            <select
              value={form.questionType}
              onChange={(e) =>
                setForm({
                  ...form,
                  questionType: e.target.value as Question['questionType'],
                  correct: e.target.value === 'multiple' ? [] : e.target.value === 'true_false' ? true : 0,
                })
              }
            >
              {TYPES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className={as.field}>
            Текст вопроса *
            <textarea
              value={form.questionText}
              onChange={(e) => setForm({ ...form, questionText: e.target.value })}
            />
          </label>
          <label className={as.field}>
            Изображение (опц.)
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void uploadImage(file).catch((err) => setError(err instanceof Error ? err.message : 'Ошибка'));
              }}
            />
          </label>
          {form.imageKey ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className={as.questionImage} src={attestationFileSrc(form.imageKey, 'admin') ?? ''} alt="" />
          ) : null}
          {hasChoices ? (
            <div>
              <p className={as.formLabel}>Варианты ответов (отметьте правильные)</p>
              {form.options.map((option, index) => (
                <div key={index} className={as.optionRow}>
                  <input
                    type={form.questionType === 'multiple' ? 'checkbox' : 'radio'}
                    name="attestation-correct"
                    checked={
                      form.questionType === 'multiple'
                        ? Array.isArray(form.correct) && form.correct.includes(index)
                        : form.correct === index
                    }
                    onChange={() => {
                      if (form.questionType === 'multiple') {
                        const current = Array.isArray(form.correct) ? form.correct : [];
                        setForm({
                          ...form,
                          correct: current.includes(index)
                            ? current.filter((item) => item !== index)
                            : [...current, index],
                        });
                      } else {
                        setForm({ ...form, correct: index });
                      }
                    }}
                    aria-label={`Правильный ответ ${index + 1}`}
                  />
                  <input
                    value={option}
                    onChange={(e) => {
                      const options = [...form.options];
                      options[index] = e.target.value;
                      setForm({ ...form, options });
                    }}
                  />
                  <button
                    type="button"
                    className={rs.btnDanger}
                    disabled={form.options.length <= 2}
                    aria-label="Удалить вариант"
                    onClick={() => {
                      const options = form.options.filter((_, item) => item !== index);
                      const correct =
                        form.questionType === 'multiple' && Array.isArray(form.correct)
                          ? form.correct.filter((item) => item !== index).map((item) => (item > index ? item - 1 : item))
                          : typeof form.correct === 'number'
                            ? form.correct === index
                              ? 0
                              : form.correct > index
                                ? form.correct - 1
                                : form.correct
                            : form.correct;
                      setForm({ ...form, options, correct });
                    }}
                  >
                    Удалить
                  </button>
                </div>
              ))}
              <button
                type="button"
                className={rs.btn}
                onClick={() => setForm({ ...form, options: [...form.options, ''] })}
              >
                Добавить вариант
              </button>
            </div>
          ) : null}
          {form.questionType === 'true_false' ? (
            <label className={as.field}>
              Правильный ответ
              <select
                value={form.correct === false ? 'false' : 'true'}
                onChange={(e) => setForm({ ...form, correct: e.target.value === 'true' })}
              >
                <option value="true">Верно</option>
                <option value="false">Неверно</option>
              </select>
            </label>
          ) : null}
          {form.questionType === 'number' ? (
            <label className={as.field}>
              Правильное число
              <input
                type="number"
                value={typeof form.correct === 'number' ? form.correct : ''}
                onChange={(e) => setForm({ ...form, correct: Number(e.target.value) })}
              />
            </label>
          ) : null}
          <div className={as.pair}>
            <label className={as.field}>
              Баллы
              <input
                type="number"
                value={form.points}
                onChange={(e) => setForm({ ...form, points: Number(e.target.value) })}
              />
            </label>
            <label className={as.field}>
              Порядок
              <input
                type="number"
                value={form.displayOrder}
                onChange={(e) => setForm({ ...form, displayOrder: Number(e.target.value) })}
              />
            </label>
          </div>
          <label className={as.field}>
            Пояснение (опц.)
            <textarea
              value={form.explanation}
              onChange={(e) => setForm({ ...form, explanation: e.target.value })}
            />
          </label>
          <div className={as.formActions}>
            <Link href={examHref} className={rs.btn}>
              Отмена
            </Link>
            <button
              type="button"
              className={rs.btnPrimary}
              disabled={saving || !blockId}
              onClick={() => void saveQuestion()}
            >
              Сохранить
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AttestationQuestionPage() {
  return (
    <Suspense fallback={<p>Загрузка…</p>}>
      <QuestionInner />
    </Suspense>
  );
}
