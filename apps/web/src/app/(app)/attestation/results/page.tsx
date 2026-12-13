'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageSubnav } from '@/components/PageSubnav';
import { apiDownload, apiFetch, getSession } from '@/lib/api';
import { attestationFileSrc } from '@/lib/attestation-api';
import { attestationScoreTone } from '@/lib/attestation-nav';
import { canMutateAttestation } from '@/lib/role-access';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import as from '../attestation.module.css';

type MonthCell = { label: string; score: number | 'skip' | null; source: 'manual' | 'test' };
type Monthly = {
  year: number;
  quarter: number;
  months: string[];
  positions: { id: string; name: string }[];
  rows: {
    employeeId: string;
    fullName: string;
    position: string;
    months: MonthCell[];
    averageLabel: string;
    quarterLabel: string;
  }[];
};

type AttemptRow = {
  id: string;
  employeeName: string;
  position: string;
  examTitle: string;
  examType: string;
  scorePercent: number | null;
  passed: boolean;
  pendingReview: boolean;
  finishedAt: string | null;
};

type AttemptDetail = {
  id: string;
  employeeName: string;
  examTitle: string;
  status: string;
  answers: Record<string, unknown>;
  questions: { id: string; questionText: string; questionType: string; points: number; options: string[] }[];
};

type SourceAttempt = {
  id?: string;
  examTitle: string;
  examType: string;
  finishedAt: string;
  scorePercent: number | null;
  passed: boolean;
  counted: boolean;
};

type ScoreSource = {
  kind: 'month' | 'quarter' | 'average';
  employeeId: string;
  fullName: string;
  position: string;
  year: number;
  month?: number;
  monthName?: string;
  quarter?: number;
  score: number | 'skip' | null;
  source: 'manual' | 'test' | null;
  label: string;
  storedSkipped?: boolean;
  testScore?: number | null;
  attempts?: SourceAttempt[];
  months?: { month: number; name: string; label: string; source: 'manual' | 'test'; counted: boolean }[];
};

function finishedLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Tashkent',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function sourceNote(source: ScoreSource): string {
  if (source.kind === 'average') {
    return 'Средний балл считается по месяцам, где есть оценка. Пустые и пропущенные месяцы не входят.';
  }
  if (source.kind === 'quarter') {
    return source.attempts?.length
      ? 'Квартальная оценка берётся из последнего сданного квартального теста этого квартала.'
      : 'В этом квартале нет сданного квартального теста.';
  }
  if (source.storedSkipped) return 'Месяц отмечен как «НЕ проходил» из импорта.';
  if (source.source === 'manual' && source.score != null) {
    return 'Оценка взята из импорта. Сданные тесты этого месяца её не меняют.';
  }
  if (source.source === 'test') return 'Оценка получена из среднего балла сданных месячных тестов.';
  return 'В этом месяце нет оценки: нет импорта и нет сданного месячного теста.';
}

function answerText(
  question: AttemptDetail['questions'][number],
  answer: unknown,
): string {
  if (answer == null || answer === '') return '—';
  if (question.questionType === 'true_false') return answer === true ? 'Верно' : answer === false ? 'Неверно' : '—';
  if (question.questionType === 'single' && typeof answer === 'number') return question.options[answer] ?? '—';
  if (question.questionType === 'multiple' && Array.isArray(answer)) {
    const labels = answer
      .filter((item): item is number => typeof item === 'number')
      .map((index) => question.options[index])
      .filter(Boolean);
    return labels.length ? labels.join(', ') : '—';
  }
  if (typeof answer === 'string' || typeof answer === 'number') return String(answer);
  return '—';
}

function ResultsInner() {
  const canWrite = canMutateAttestation(getSession()?.user?.role);
  const [tab, setTab] = useState<'monthly' | 'answers'>('monthly');
  const [year, setYear] = useState(new Date().getFullYear());
  const [quarter, setQuarter] = useState(Math.floor(new Date().getMonth() / 3) + 1);
  const [q, setQ] = useState('');
  const [positionId, setPositionId] = useState('');
  const [monthly, setMonthly] = useState<Monthly | null>(null);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [examType, setExamType] = useState('');
  const [examId, setExamId] = useState('');
  const [exams, setExams] = useState<{ id: string; title: string }[]>([]);
  const [detail, setDetail] = useState<AttemptDetail | null>(null);
  const [review, setReview] = useState<Record<string, string>>({});
  const [source, setSource] = useState<ScoreSource | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceMonth, setSourceMonth] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const monthlyQuery = `year=${year}&quarter=${quarter}&q=${encodeURIComponent(q)}&positionId=${positionId}`;
  const answersReady = Boolean(examType || examId || year || positionId);

  const loadMonthly = useCallback(async () => {
    try {
      setMonthly(await apiFetch<Monthly>(`/api/attestation/results/monthly?${monthlyQuery}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, [monthlyQuery]);

  const loadAttempts = useCallback(async () => {
    const qs = new URLSearchParams();
    if (examType) qs.set('examType', examType);
    if (examId) qs.set('examId', examId);
    if (year) qs.set('year', String(year));
    if (positionId) qs.set('positionId', positionId);
    try {
      setAttempts(await apiFetch<AttemptRow[]>(`/api/attestation/results/attempts?${qs}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, [examType, examId, year, positionId]);

  useEffect(() => {
    void loadMonthly();
  }, [loadMonthly]);

  useEffect(() => {
    if (tab === 'answers') void loadAttempts();
  }, [tab, loadAttempts]);

  useEffect(() => {
    void apiFetch<{ id: string; title: string }[]>('/api/attestation/exams')
      .then(setExams)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!sourceOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeSource();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sourceOpen]);

  const closeSource = () => {
    setSourceOpen(false);
    setDetail(null);
    setSourceMonth(null);
  };

  const openSource = async (kind: ScoreSource['kind'], employeeId: string, month?: number) => {
    setSourceOpen(true);
    setSourceLoading(true);
    setDetail(null);
    setSourceMonth(kind === 'month' ? month ?? null : null);
    const qs = new URLSearchParams({ employeeId, year: String(year), kind });
    if (kind === 'month' && month) qs.set('month', String(month));
    if (kind === 'quarter') qs.set('quarter', String(quarter));
    try {
      setSource(await apiFetch<ScoreSource>(`/api/attestation/results/monthly/source?${qs}`));
      setError('');
    } catch (e) {
      setSource(null);
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setSourceLoading(false);
    }
  };

  const openAttempt = (id: string) => {
    void apiFetch<AttemptDetail>(`/api/attestation/results/attempts/${id}`)
      .then((item) => {
        setDetail(item);
        setReview({});
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
  };

  const importFile = async (file: File) => {
    const data = new FormData();
    data.append('file', file);
    try {
      const result = await apiFetch<{ saved: number; errors: { row: number; message: string }[] }>(
        `/api/attestation/results/import?year=${year}`,
        { method: 'POST', body: data },
      );
      setInfo(`Сохранено: ${result.saved}. Ошибок: ${result.errors.length}`);
      await loadMonthly();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка импорта');
    }
  };

  return (
    <div className={`${shared.pageShell} ${as.surface}`}>
      <PageSubnav />
      <div className={as.tabs}>
        <button
          type="button"
          className={tab === 'monthly' ? `${as.tab} ${as.tabActive}` : as.tab}
          onClick={() => {
            closeSource();
            setTab('monthly');
          }}
        >
          Месячные оценки
        </button>
        <button
          type="button"
          className={tab === 'answers' ? `${as.tab} ${as.tabActive}` : as.tab}
          onClick={() => {
            closeSource();
            setTab('answers');
          }}
        >
          Ответы по тестам
        </button>
      </div>
      <div className={as.head}>
        <div>
          <h1>Аттестация — результаты</h1>
          <p>Месячная оценка ставится из сданного теста.</p>
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {info ? <p className={shared.formHint}>{info}</p> : null}

      {tab === 'monthly' ? (
        <>
          <div className={as.filters}>
            <label className={as.field}>
              Год
              <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Год" />
            </label>
            <label className={as.field}>
              Квартал
              <select value={quarter} onChange={(e) => setQuarter(Number(e.target.value))} aria-label="Квартал">
                <option value={1}>Q1 Янв–Мар</option>
                <option value={2}>Q2 Апр–Июн</option>
                <option value={3}>Q3 Июл–Сен</option>
                <option value={4}>Q4 Окт–Дек</option>
              </select>
            </label>
            <label className={as.field}>
              Должность
              <select value={positionId} onChange={(e) => setPositionId(e.target.value)} aria-label="Должность">
                <option value="">Все должности</option>
                {(monthly?.positions ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={as.field}>
              Поиск
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск сотрудника" />
            </label>
            <div className={as.filterActions}>
              {canWrite ? (
                <>
                  <button type="button" className={rs.btn} onClick={() => void apiDownload('/api/attestation/results/template', 'attestation-template.xlsx')}>
                    Шаблон
                  </button>
                  <label className={rs.btn}>
                    Импорт Excel
                    <input
                      type="file"
                      accept=".xlsx"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void importFile(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className={rs.btnDanger}
                    onClick={() => {
                      if (!window.confirm('Очистить оценки этого года? Тестовые баллы до очистки больше не попадут в таблицу.')) return;
                      void apiFetch(`/api/attestation/results/clear?year=${year}`, { method: 'POST' })
                        .then(() => loadMonthly())
                        .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
                    }}
                  >
                    Очистить год
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className={rs.btnPrimary}
                onClick={() => void apiDownload(`/api/attestation/results/export?${monthlyQuery}`, 'attestation-report.xlsx')}
              >
                Экспорт отчёта
              </button>
            </div>
          </div>
          <div className={as.legend}>
            <span className={`${as.pill} ${as.high}`}>80% и выше</span>
            <span className={`${as.pill} ${as.mid}`}>60–79%</span>
            <span className={`${as.pill} ${as.low}`}>ниже 60%</span>
            <span className={`${as.pill} ${as.skip}`}>НЕ проходил</span>
          </div>
          <div className={as.gridWrap}>
            <table className={as.grid}>
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Должность</th>
                  {(monthly?.months ?? []).map((month) => (
                    <th key={month}>{month}</th>
                  ))}
                  <th>Средний</th>
                  <th>Q{quarter} тест</th>
                </tr>
              </thead>
              <tbody>
                {(monthly?.rows ?? []).map((row) => (
                  <tr key={row.employeeId}>
                    <td>{row.fullName}</td>
                    <td>{row.position || '—'}</td>
                    {row.months.map((month, index) => {
                      const tone = attestationScoreTone(month.score);
                      const toneClass = tone === 'high' ? as.high : tone === 'mid' ? as.mid : tone === 'low' ? as.low : tone === 'skip' ? as.skip : '';
                      const open = sourceOpen && source?.employeeId === row.employeeId && sourceMonth === index + 1;
                      return (
                        <td key={index}>
                          <button
                            type="button"
                            className={`${as.score} ${toneClass} ${open ? as.scoreOpen : ''}`}
                            title={month.source === 'test' ? 'Авто: средний балл по тестам' : 'Оценка из теста или импорта'}
                            aria-label={`${row.fullName}, ${monthly?.months[index] ?? index + 1}: ${month.label}`}
                            onClick={() => void openSource('month', row.employeeId, index + 1)}
                          >
                            {month.label}
                          </button>
                        </td>
                      );
                    })}
                    <td>
                      <button
                        type="button"
                        className={as.score}
                        aria-label={`${row.fullName}, средний: ${row.averageLabel}`}
                        onClick={() => void openSource('average', row.employeeId)}
                      >
                        {row.averageLabel}
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className={as.score}
                        aria-label={`${row.fullName}, квартальный тест: ${row.quarterLabel}`}
                        onClick={() => void openSource('quarter', row.employeeId)}
                      >
                        {row.quarterLabel}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {monthly && !monthly.rows.length ? <p className={as.hint}>Сотрудников нет</p> : null}
        </>
      ) : (
        <>
          <h2>Ответы</h2>
          <p className={as.hint}>Результаты по сотрудникам и месяцам.</p>
          <div className={as.filters}>
            <label className={as.field}>
              Тип теста
              <select value={examType} onChange={(e) => setExamType(e.target.value)} aria-label="Тип теста">
                <option value="">Все типы</option>
                <option value="monthly">Ежемесячный</option>
                <option value="quarterly">Квартальный</option>
              </select>
            </label>
            <label className={as.field}>
              Экзамен
              <select value={examId} onChange={(e) => setExamId(e.target.value)} aria-label="Экзамен">
                <option value="">Все экзамены</option>
                {exams.map((exam) => (
                  <option key={exam.id} value={exam.id}>
                    {exam.title}
                  </option>
                ))}
              </select>
            </label>
            <label className={as.field}>
              Год
              <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Год" />
            </label>
            <label className={as.field}>
              Должность
              <select value={positionId} onChange={(e) => setPositionId(e.target.value)} aria-label="Должность">
                <option value="">Все должности</option>
                {(monthly?.positions ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <div className={as.filterActions}>
              <button
                type="button"
                className={rs.btnPrimary}
                disabled={!answersReady}
                onClick={() => {
                  const qs = new URLSearchParams();
                  if (examType) qs.set('examType', examType);
                  if (examId) qs.set('examId', examId);
                  if (year) qs.set('year', String(year));
                  if (positionId) qs.set('positionId', positionId);
                  void apiDownload(`/api/attestation/results/attempts/export?${qs}`, 'attestation-answers.xlsx');
                }}
              >
                Экспорт Excel
              </button>
            </div>
          </div>
          {!attempts.length ? (
            <div className={as.empty}>
              <strong>Ответов пока нет</strong>
              <p className={as.hint}>Когда сотрудник сдаст экзамен, попытка появится здесь.</p>
            </div>
          ) : (
          <div className={as.gridWrap}>
            <table className={as.grid}>
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Должность</th>
                  <th>Экзамен</th>
                  <th>Балл</th>
                  <th>Результат</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {attempts.map((row) => (
                  <tr key={row.id}>
                    <td>{row.employeeName}</td>
                    <td>{row.position || '—'}</td>
                    <td>{row.examTitle}</td>
                    <td>{row.scorePercent == null ? '—' : `${row.scorePercent.toFixed(2)}%`}</td>
                    <td>
                      <span className={`${as.pill} ${row.pendingReview ? as.pillWait : row.passed ? as.pillOn : as.pillOff}`}>
                        {row.pendingReview ? 'На проверке' : row.passed ? 'Сдан' : 'Не сдан'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className={rs.btn}
                        onClick={() => openAttempt(row.id)}
                      >
                        Открыть
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          {detail ? (
            <section className={as.panel}>
              <h2>
                {detail.employeeName} · {detail.examTitle}
              </h2>
              {detail.questions.map((question) => (
                <article key={question.id} className={as.question}>
                  <h3>{question.questionText}</h3>
                  {question.questionType === 'video' &&
                  detail.answers?.[question.id] &&
                  typeof detail.answers[question.id] === 'object' &&
                  Array.isArray((detail.answers[question.id] as { keys?: string[] }).keys) ? (
                    (detail.answers[question.id] as { keys: string[] }).keys.map((key) => (
                      <video key={key} src={attestationFileSrc(key, 'admin') ?? ''} controls />
                    ))
                  ) : (
                    <p>{answerText(question, detail.answers?.[question.id])}</p>
                  )}
                  {canWrite && detail.status === 'pending_review' && (question.questionType === 'text' || question.questionType === 'video') ? (
                    <label className={as.field}>
                      Баллы из {question.points}
                      <input
                        type="number"
                        value={review[question.id] ?? ''}
                        onChange={(e) => setReview({ ...review, [question.id]: e.target.value })}
                      />
                    </label>
                  ) : null}
                </article>
              ))}
              {canWrite && detail.status === 'pending_review' ? (
                <button
                  type="button"
                  className={rs.btnPrimary}
                  onClick={() => {
                    const points: Record<string, number> = {};
                    for (const [id, value] of Object.entries(review)) points[id] = Number(value);
                    void apiFetch(`/api/attestation/results/attempts/${detail.id}/review`, {
                      method: 'POST',
                      body: JSON.stringify({ points }),
                    })
                      .then(() => {
                        setDetail(null);
                        return Promise.all([loadAttempts(), loadMonthly()]);
                      })
                      .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка проверки'));
                  }}
                >
                  Сохранить проверку
                </button>
              ) : null}
            </section>
          ) : null}
        </>
      )}
      {mounted && sourceOpen
        ? createPortal(
            <>
              <div className={as.sourceOverlay} onClick={closeSource} />
              <aside className={as.sourceDrawer} role="dialog" aria-modal="true" aria-labelledby="score-source-title">
                <div className={as.sourceHead}>
                  <div>
                    <h2 id="score-source-title">Источник оценки</h2>
                    <p>
                      {source ? `${source.fullName}${source.position ? ` · ${source.position}` : ''}` : 'Загрузка…'}
                    </p>
                  </div>
                  <button type="button" className={as.sourceClose} onClick={closeSource} aria-label="Закрыть">
                    ×
                  </button>
                </div>
                <div className={as.sourceBody}>
                  {sourceLoading ? <p className={as.hint}>Загрузка…</p> : null}
                  {!sourceLoading && source && !detail ? (
                    <>
                      <div className={as.sourceHero}>
                        <span className={`${as.pill} ${source.source === 'test' ? as.pillOn : as.pillWait}`}>
                          {source.kind === 'average'
                            ? 'Средний балл'
                            : source.kind === 'quarter'
                              ? 'Квартальный тест'
                              : source.source === 'test'
                                ? 'Тест'
                                : source.storedSkipped
                                  ? 'НЕ проходил'
                                  : source.score == null
                                    ? 'Нет оценки'
                                    : 'Импорт'}
                        </span>
                        <strong>{source.label}</strong>
                        <p className={as.sourceNote}>
                          {source.kind === 'month' && source.monthName ? `${source.monthName} ${source.year}. ` : null}
                          {source.kind === 'quarter' ? `Q${source.quarter} ${source.year}. ` : null}
                          {sourceNote(source)}
                        </p>
                        {source.kind === 'month' && source.source === 'test' && source.testScore != null ? (
                          <p className={as.sourceNote}>
                            <span>Среднее по тестам</span> {source.testScore.toFixed(2)}%
                          </p>
                        ) : null}
                      </div>
                      {source.kind === 'average' ? (
                        <div className={as.sourceList}>
                          <p className={as.sourceNote}>Нажмите месяц, чтобы увидеть, из чего сложилась его оценка.</p>
                          {(source.months ?? []).map((item) => (
                            <button
                              key={item.month}
                              type="button"
                              className={as.sourceMonth}
                              onClick={() => void openSource('month', source.employeeId, item.month)}
                            >
                              <span>{item.name}</span>
                              <span>
                                {item.label}
                                {item.counted ? null : <span>не считается</span>}
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className={as.sourceList}>
                          <strong>
                            {source.kind === 'quarter'
                              ? 'Тест, из которого взята оценка'
                              : source.attempts?.some((item) => item.counted)
                                ? 'Тесты, из которых собрана оценка'
                                : 'Сданные тесты этого месяца'}
                          </strong>
                          {!source.attempts?.length ? <p className={as.hint}>Сданных тестов нет.</p> : null}
                          {(source.attempts ?? []).map((attempt) => (
                            <article key={attempt.id ?? attempt.finishedAt} className={as.sourceCard}>
                              <div className={as.sourceCardTop}>
                                <div>
                                  <h3>{attempt.examTitle || 'Экзамен'}</h3>
                                  <p>{finishedLabel(attempt.finishedAt)}</p>
                                </div>
                                <span className={`${as.pill} ${attempt.passed ? as.pillOn : as.pillOff}`}>
                                  {attempt.scorePercent == null ? '—' : `${attempt.scorePercent.toFixed(2)}%`}
                                </span>
                              </div>
                              <p>
                                {attempt.passed ? 'Сдан' : 'Не сдан'}
                                {' · '}
                                {attempt.counted ? 'Считается' : 'Не считается'}
                              </p>
                              {attempt.id ? (
                                <div className={as.sourceActions}>
                                  <button type="button" className={rs.btn} onClick={() => openAttempt(attempt.id!)}>
                                    Ответы теста
                                  </button>
                                </div>
                              ) : null}
                            </article>
                          ))}
                          {source.kind === 'month' && source.source === 'manual' && source.attempts?.length ? (
                            <p className={as.sourceNote}>Эти тесты не вошли в оценку, потому что месяц уже заполнен импортом.</p>
                          ) : null}
                        </div>
                      )}
                    </>
                  ) : null}
                  {detail ? (
                    <section>
                      <button type="button" className={as.sourceBack} onClick={() => setDetail(null)}>
                        К источнику
                      </button>
                      <h2>
                        {detail.employeeName} · {detail.examTitle}
                      </h2>
                      {detail.questions.map((question) => (
                        <article key={question.id} className={as.question}>
                          <h3>{question.questionText}</h3>
                          {question.questionType === 'video' &&
                          detail.answers?.[question.id] &&
                          typeof detail.answers[question.id] === 'object' &&
                          Array.isArray((detail.answers[question.id] as { keys?: string[] }).keys) ? (
                            (detail.answers[question.id] as { keys: string[] }).keys.map((key) => (
                              <video key={key} src={attestationFileSrc(key, 'admin') ?? ''} controls />
                            ))
                          ) : (
                            <p>{answerText(question, detail.answers?.[question.id])}</p>
                          )}
                        </article>
                      ))}
                    </section>
                  ) : null}
                </div>
              </aside>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}

export default function AttestationResultsPage() {
  return (
    <Suspense fallback={<p>Загрузка…</p>}>
      <ResultsInner />
    </Suspense>
  );
}
