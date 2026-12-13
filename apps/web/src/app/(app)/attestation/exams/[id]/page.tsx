'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { attestationQuestionHref } from '@/lib/attestation-nav';
import { canMutateAttestation } from '@/lib/role-access';
import rs from '../../../catalog/recruitment.module.css';
import shared from '../../../../page-shared.module.css';
import as from '../../attestation.module.css';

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
  points: number;
};

type Block = { id: string; title: string; description: string; questions: Question[] };
type Exam = { id: string; title: string; blocks: Block[] };

function ExamInner() {
  const params = useParams<{ id: string }>();
  const canWrite = canMutateAttestation(getSession()?.user?.role);
  const [exam, setExam] = useState<Exam | null>(null);
  const [error, setError] = useState('');
  const [blockTitle, setBlockTitle] = useState('');
  const [renameId, setRenameId] = useState('');
  const [renameTitle, setRenameTitle] = useState('');

  const load = useCallback(async () => {
    try {
      setExam(await apiFetch<Exam>(`/api/attestation/exams/${params.id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className={`${shared.pageShell} ${as.surface}`}>
      <PageSubnav />
      <div className={as.head}>
        <div>
          <h1>{exam?.title ?? 'Экзамен'}</h1>
          <p>
            <Link href="/attestation/exams">К списку экзаменов</Link>
          </p>
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {canWrite ? (
        <div className={as.filters}>
          <label className={as.field} style={{ flex: 1 }}>
            Блок
            <input
              value={blockTitle}
              onChange={(e) => setBlockTitle(e.target.value)}
              placeholder="Название блока"
            />
          </label>
          <button
            type="button"
            className={rs.btnPrimary}
            disabled={!blockTitle.trim()}
            onClick={() =>
              void apiFetch(`/api/attestation/exams/${params.id}/blocks`, {
                method: 'POST',
                body: JSON.stringify({ title: blockTitle.trim() }),
              })
                .then(() => {
                  setBlockTitle('');
                  return load();
                })
                .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'))
            }
          >
            Добавить блок
          </button>
        </div>
      ) : null}
      {exam && !exam.blocks.length ? (
        <div className={as.empty}>
          <strong>Блоков пока нет</strong>
          <p className={as.hint}>Добавьте блок, затем вопросы внутри него.</p>
        </div>
      ) : null}
      {exam?.blocks.map((block) => (
        <section key={block.id} className={as.block}>
          <div className={as.head}>
            <div>
              <h2>{block.title}</h2>
              {block.description ? <p>{block.description}</p> : null}
            </div>
            {canWrite ? (
              <div className={as.actions}>
                <button
                  type="button"
                  className={rs.btn}
                  onClick={() => {
                    setRenameId(block.id);
                    setRenameTitle(block.title);
                  }}
                >
                  Изменить
                </button>
                <button
                  type="button"
                  className={rs.btn}
                  onClick={() =>
                    void apiFetch(`/api/attestation/exams/${params.id}/blocks/${block.id}/copy`, {
                      method: 'POST',
                    })
                      .then(() => load())
                      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'))
                  }
                >
                  Копировать блок
                </button>
                <button
                  type="button"
                  className={rs.btnDanger}
                  onClick={() => {
                    if (!window.confirm('Удалить этот блок?')) return;
                    void apiFetch(`/api/attestation/exams/${params.id}/blocks/${block.id}`, {
                      method: 'DELETE',
                    })
                      .then(() => load())
                      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
                  }}
                >
                  Удалить
                </button>
                <Link href={attestationQuestionHref(params.id, block.id)} className={rs.btnPrimary}>
                  Добавить вопрос
                </Link>
              </div>
            ) : null}
          </div>
          {block.questions.map((question) => (
            <article key={question.id} className={as.question}>
              <h3>{question.questionText}</h3>
              <p className={as.hint}>
                {TYPES.find((item) => item[0] === question.questionType)?.[1]} · {question.points} балл.
              </p>
              {canWrite ? (
                <div className={as.actions}>
                  <Link href={attestationQuestionHref(params.id, block.id, question.id)} className={rs.btn}>
                    Изменить
                  </Link>
                  <button
                    type="button"
                    className={rs.btn}
                    onClick={() =>
                      void apiFetch(`/api/attestation/exams/${params.id}/questions/${question.id}/copy`, {
                        method: 'POST',
                      })
                        .then(() => load())
                        .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'))
                    }
                  >
                    Копировать вопрос
                  </button>
                  <button
                    type="button"
                    className={rs.btnDanger}
                    onClick={() => {
                      if (!window.confirm('Удалить этот вопрос?')) return;
                      void apiFetch(`/api/attestation/exams/${params.id}/questions/${question.id}`, {
                        method: 'DELETE',
                      })
                        .then(() => load())
                        .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
                    }}
                  >
                    Удалить
                  </button>
                </div>
              ) : null}
            </article>
          ))}
        </section>
      ))}
      <FormModal
        open={Boolean(renameId)}
        title="Название блока"
        onClose={() => setRenameId('')}
        footer={
          <>
            <button type="button" className={rs.btn} onClick={() => setRenameId('')}>
              Отмена
            </button>
            <button
              type="button"
              className={rs.btnPrimary}
              onClick={() =>
                void apiFetch(`/api/attestation/exams/${params.id}/blocks/${renameId}`, {
                  method: 'PATCH',
                  body: JSON.stringify({ title: renameTitle }),
                })
                  .then(() => {
                    setRenameId('');
                    return load();
                  })
                  .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'))
              }
            >
              Сохранить
            </button>
          </>
        }
      >
        <label className={as.field}>
          Название
          <input value={renameTitle} onChange={(e) => setRenameTitle(e.target.value)} />
        </label>
      </FormModal>
    </div>
  );
}

export default function AttestationExamPage() {
  return (
    <Suspense fallback={<p>Загрузка…</p>}>
      <ExamInner />
    </Suspense>
  );
}
