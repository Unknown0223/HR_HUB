'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import { attestationFileSrc } from '@/lib/attestation-api';
import rs from '../../../catalog/recruitment.module.css';
import shared from '../../../../page-shared.module.css';
import as from '../../attestation.module.css';

type Question = {
  id: string;
  questionText: string;
  questionType: string;
  options: string[];
  points: number;
  imageKey: string | null;
  explanation: string;
  correct?: unknown;
};

type TakeData = {
  examTitle: string;
  description: string;
  timeLimitMin: number | null;
  deadline: string | null;
  passScore: number;
  rules: string[];
  canStart: boolean;
  questions: Question[];
  blocks?: { id: string; title: string; questions: Question[] }[];
  attempt: {
    id: string;
    status: string;
    answers: Record<string, unknown>;
    flags: string[];
    scorePercent: number | null;
    passed: boolean;
    startedAt: string;
    timedOut: boolean;
  } | null;
};

function TakeInner() {
  const params = useParams<{ assignmentId: string }>();
  const [data, setData] = useState<TakeData | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [flags, setFlags] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const next = await apiFetch<TakeData>(`/api/me/attestation/assignments/${params.assignmentId}`);
    setData(next);
    setAnswers((next.attempt?.answers as Record<string, unknown>) ?? {});
    setFlags(Array.isArray(next.attempt?.flags) ? next.attempt.flags : []);
  }, [params.assignmentId]);

  useEffect(() => {
    void load().catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
  }, [load]);

  const open = data?.attempt?.status === 'in_progress';

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  const remain = useMemo(() => {
    if (!open || !data?.timeLimitMin || !data.attempt) return null;
    const end = new Date(data.attempt.startedAt).getTime() + data.timeLimitMin * 60_000;
    return Math.max(0, Math.floor((end - now) / 1000));
  }, [open, data, now]);

  useEffect(() => {
    if (remain !== 0 || !open) return;
    void apiFetch(`/api/me/attestation/assignments/${params.assignmentId}/submit`, {
      method: 'POST',
      body: JSON.stringify({ answers, flags }),
    })
      .then(() => load())
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
  }, [remain, open, params.assignmentId, answers, flags, load]);

  const persist = async (nextAnswers: Record<string, unknown>, nextFlags: string[]) => {
    if (!open) return;
    await apiFetch(`/api/me/attestation/assignments/${params.assignmentId}/answers`, {
      method: 'POST',
      body: JSON.stringify({ answers: nextAnswers, flags: nextFlags }),
    });
  };

  const setAnswer = (id: string, value: unknown) => {
    const next = { ...answers, [id]: value };
    setAnswers(next);
    void persist(next, flags).catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
  };

  const uploadVideo = async (questionId: string, files: FileList | null) => {
    if (!files?.length) return;
    const dataForm = new FormData();
    const current = answers[questionId];
    const already =
      current && typeof current === 'object' && Array.isArray((current as { keys?: string[] }).keys)
        ? (current as { keys: string[] }).keys.length
        : 0;
    Array.from(files)
      .slice(0, Math.max(0, 3 - already))
      .forEach((file) => dataForm.append('files', file));
    if (!dataForm.has('files')) {
      setError('Можно загрузить до 3 видео');
      return;
    }
    const saved = await apiFetch<{ keys: string[] }>(
      `/api/me/attestation/assignments/${params.assignmentId}/questions/${questionId}/video`,
      { method: 'POST', body: dataForm },
    );
    setAnswers((current) => ({ ...current, [questionId]: { keys: saved.keys } }));
  };

  return (
    <div className={`${shared.pageShell} ${as.surface}`}>
      <PageSubnav />
      <div className={as.head}>
        <div>
          <h1>{data?.examTitle ?? 'Экзамен'}</h1>
          <p>
            <Link href="/attestation/my">К моим экзаменам</Link>
            {data?.passScore != null ? ` · проходной ${data.passScore}%` : ''}
            {data?.timeLimitMin ? ` · ${data.timeLimitMin} мин` : ''}
            {data?.deadline ? ` · до ${new Date(data.deadline).toLocaleDateString('ru-RU')}` : ''}
          </p>
          {data?.description ? <p>{data.description}</p> : null}
        </div>
      </div>
      {open ? (
        <div className={as.stickyBar}>
          <span>
            Отвечено{' '}
            {(data?.questions ?? []).filter((question) => answers[question.id] != null && answers[question.id] !== '').length}
            {' '}из {data?.questions.length ?? 0}
          </span>
          <div className={as.actions}>
            {remain != null ? (
              <div className={as.timer}>
                {Math.floor(remain / 60)}:{String(remain % 60).padStart(2, '0')}
              </div>
            ) : null}
            <button
              type="button"
              className={rs.btnPrimary}
              onClick={() => {
                if (!window.confirm('Сдать экзамен?')) return;
                void apiFetch(`/api/me/attestation/assignments/${params.assignmentId}/submit`, {
                  method: 'POST',
                  body: JSON.stringify({ answers, flags }),
                })
                  .then(() => load())
                  .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
              }}
            >
              Сдать экзамен
            </button>
          </div>
        </div>
      ) : null}
      {error ? <p className={shared.formError}>{error}</p> : null}
      {data?.rules?.length ? (
        <ul className={as.rules}>
          {data.rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      ) : null}
      {data?.attempt?.status === 'pending_review' ? <p>Результат появится после проверки.</p> : null}
      {data?.attempt?.status === 'finished' ? (
        <p>
          {data.attempt.scorePercent?.toFixed(2)}% · {data.attempt.passed ? 'Сдан' : 'Не сдан'}
          {data.attempt.timedOut ? ' · время истекло' : ''}
        </p>
      ) : null}
      {data?.canStart ? (
        <button
          type="button"
          className={rs.btnPrimary}
          onClick={() =>
            void apiFetch(`/api/me/attestation/assignments/${params.assignmentId}/start`, { method: 'POST' })
              .then(() => load())
              .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'))
          }
        >
          {data.attempt ? 'Пройти ещё раз' : 'Начать экзамен'}
        </button>
      ) : null}
      {open
        ? (data?.blocks?.length ? data.blocks : [{ id: 'all', title: '', questions: data?.questions ?? [] }]).map((block) => (
          <section key={block.id}>
            {block.title ? <h2>{block.title}</h2> : null}
            {block.questions.map((question) => (
            <article key={question.id} className={`${as.question} ${flags.includes(question.id) ? as.flagged : ''}`}>
              <h3>{question.questionText}</h3>
              {question.imageKey ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={attestationFileSrc(question.imageKey, 'me') ?? ''} alt="" />
              ) : null}
              {question.questionType === 'single' || question.questionType === 'true_false'
                ? question.options.map((option, index) => (
                    <label key={option} className={as.choice}>
                      <input
                        type="radio"
                        name={question.id}
                        checked={
                          question.questionType === 'true_false'
                            ? answers[question.id] === (index === 0)
                            : answers[question.id] === index
                        }
                        onChange={() =>
                          setAnswer(question.id, question.questionType === 'true_false' ? index === 0 : index)
                        }
                      />
                      {option}
                    </label>
                  ))
                : null}
              {question.questionType === 'multiple'
                ? question.options.map((option, index) => {
                    const current = Array.isArray(answers[question.id]) ? (answers[question.id] as number[]) : [];
                    return (
                      <label key={option} className={as.choice}>
                        <input
                          type="checkbox"
                          checked={current.includes(index)}
                          onChange={() =>
                            setAnswer(
                              question.id,
                              current.includes(index) ? current.filter((item) => item !== index) : [...current, index],
                            )
                          }
                        />
                        {option}
                      </label>
                    );
                  })
                : null}
              {question.questionType === 'text' ? (
                <textarea
                  value={String(answers[question.id] ?? '')}
                  onChange={(e) => setAnswer(question.id, e.target.value)}
                />
              ) : null}
              {question.questionType === 'number' ? (
                <input
                  type="number"
                  value={answers[question.id] == null ? '' : String(answers[question.id])}
                  onChange={(e) => setAnswer(question.id, e.target.value === '' ? '' : Number(e.target.value))}
                />
              ) : null}
              {question.questionType === 'video' ? (
                <>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime"
                    multiple
                    onChange={(e) => void uploadVideo(question.id, e.target.files).catch((err) => setError(err instanceof Error ? err.message : 'Ошибка'))}
                  />
                  <p>
                    Загружено{' '}
                    {answers[question.id] &&
                    typeof answers[question.id] === 'object' &&
                    Array.isArray((answers[question.id] as { keys?: string[] }).keys)
                      ? (answers[question.id] as { keys: string[] }).keys.length
                      : 0}{' '}
                    из 3
                  </p>
                  {answers[question.id] &&
                  typeof answers[question.id] === 'object' &&
                  Array.isArray((answers[question.id] as { keys?: string[] }).keys)
                    ? (answers[question.id] as { keys: string[] }).keys.map((key) => (
                        <video key={key} src={attestationFileSrc(key, 'me') ?? ''} controls />
                      ))
                    : null}
                </>
              ) : null}
              <button
                type="button"
                className={rs.btn}
                onClick={() => {
                  const next = flags.includes(question.id)
                    ? flags.filter((id) => id !== question.id)
                    : [...flags, question.id];
                  setFlags(next);
                  void persist(answers, next).catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
                }}
              >
                {flags.includes(question.id) ? 'Снять отметку' : 'Отметить'}
              </button>
            </article>
            ))}
          </section>
        ))
        : null}
      {open ? (
        <button
          type="button"
          className={rs.btnPrimary}
          style={{ marginTop: '1rem' }}
          onClick={() => {
            if (!window.confirm('Сдать экзамен?')) return;
            void apiFetch(`/api/me/attestation/assignments/${params.assignmentId}/submit`, {
              method: 'POST',
              body: JSON.stringify({ answers, flags }),
            })
              .then(() => load())
              .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
          }}
        >
          Сдать экзамен
        </button>
      ) : null}
      {data?.attempt?.status === 'finished'
        ? data.questions.map((question) => {
            const answer = data.attempt?.answers?.[question.id];
            const videoKeys =
              answer && typeof answer === 'object' && Array.isArray((answer as { keys?: string[] }).keys)
                ? (answer as { keys: string[] }).keys
                : [];
            let text = '—';
            if (question.questionType === 'true_false') text = answer === true ? 'Верно' : answer === false ? 'Неверно' : '—';
            else if (question.questionType === 'single' && typeof answer === 'number') text = question.options[answer] ?? '—';
            else if (question.questionType === 'multiple' && Array.isArray(answer)) {
              const labels = answer
                .filter((item): item is number => typeof item === 'number')
                .map((index) => question.options[index])
                .filter(Boolean);
              text = labels.length ? labels.join(', ') : '—';
            } else if (typeof answer === 'string' || typeof answer === 'number') text = String(answer);
            return (
              <article key={question.id} className={as.question}>
                <h3>{question.questionText}</h3>
                {videoKeys.length
                  ? videoKeys.map((key) => <video key={key} src={attestationFileSrc(key, 'me') ?? ''} controls />)
                  : <p>{text}</p>}
                {question.explanation ? <p>{question.explanation}</p> : null}
              </article>
            );
          })
        : null}
    </div>
  );
}

export default function TakeAttestationPage() {
  return (
    <Suspense fallback={<p>Загрузка…</p>}>
      <TakeInner />
    </Suspense>
  );
}
