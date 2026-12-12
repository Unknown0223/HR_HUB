'use client';

import {
  QUESTION_TYPE_LABELS,
  newQuestionId,
  type QuestionType,
  type RecruitQuestion,
} from '@/lib/recruitment';
import styles from '../recruitment.module.css';

const TYPES = Object.keys(QUESTION_TYPE_LABELS) as QuestionType[];

export function QuestionsEditor({
  value,
  onChange,
}: {
  value: RecruitQuestion[];
  onChange: (next: RecruitQuestion[]) => void;
}) {
  const patch = (i: number, p: Partial<RecruitQuestion>) =>
    onChange(value.map((q, j) => (j === i ? { ...q, ...p } : q)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div className={styles.qList}>
      {value.length === 0 ? (
        <p className={styles.muted}>Вопросов нет — кандидат укажет только ФИО и телефон.</p>
      ) : null}
      {value.map((q, i) => {
        const options = q.options?.length ? q.options : [''];
        return (
          <div key={q.id} className={styles.qItem}>
            <div className={styles.qTop}>
              <span className={styles.qNum}>{i + 1}</span>
              <input
                value={q.label}
                placeholder="Текст вопроса (на языке кандидата)"
                maxLength={300}
                aria-label={`Вопрос ${i + 1}`}
                onChange={(e) => patch(i, { label: e.target.value })}
              />
              <select
                value={q.type}
                aria-label={`Тип вопроса ${i + 1}`}
                onChange={(e) => {
                  const type = e.target.value as QuestionType;
                  patch(i, { type, options: type === 'choice' ? q.options ?? [''] : undefined });
                }}
              >
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {QUESTION_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
              <div className={styles.qSide}>
                <button type="button" className={styles.iconBtn} title="Выше" disabled={i === 0} onClick={() => move(i, -1)}>
                  <i className="fas fa-arrow-up" aria-hidden />
                </button>
                <button
                  type="button"
                  className={styles.iconBtn}
                  title="Ниже"
                  disabled={i === value.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <i className="fas fa-arrow-down" aria-hidden />
                </button>
                <button
                  type="button"
                  className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                  title="Удалить вопрос"
                  onClick={() => onChange(value.filter((_, j) => j !== i))}
                >
                  <i className="fas fa-trash-alt" aria-hidden />
                </button>
              </div>
            </div>
            {q.type === 'choice' ? (
              <div className={styles.qOptions}>
                {options.map((option, oi) => (
                  <div key={oi} className={styles.qOption}>
                    <input
                      value={option}
                      maxLength={120}
                      placeholder="Вариант ответа"
                      aria-label={`Вариант ${oi + 1}`}
                      onChange={(e) =>
                        patch(i, {
                          options: options.map((item, j) => (j === oi ? e.target.value : item)),
                        })
                      }
                    />
                    <button
                      type="button"
                      className={styles.iconBtn}
                      title="Удалить вариант"
                      disabled={options.length === 1 && !option}
                      onClick={() => {
                        const next = options.filter((_, j) => j !== oi);
                        patch(i, { options: next.length ? next : [''] });
                      }}
                    >
                      <i className="fas fa-times" aria-hidden />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm}`}
                  disabled={options.length >= 20}
                  onClick={() => patch(i, { options: [...options, ''] })}
                >
                  <i className="fas fa-plus" aria-hidden /> Добавить вариант
                </button>
              </div>
            ) : null}
            <label className={styles.qReq}>
              <input
                type="checkbox"
                checked={q.required}
                onChange={(e) => patch(i, { required: e.target.checked })}
              />
              Обязательный вопрос
            </label>
          </div>
        );
      })}
      <div>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnSm}`}
          disabled={value.length >= 30}
          onClick={() =>
            onChange([...value, { id: newQuestionId(), label: '', type: 'text', required: true }])
          }
        >
          <i className="fas fa-plus" aria-hidden /> Добавить вопрос
        </button>
      </div>
    </div>
  );
}

/** Drops empty questions / options before saving. */
export function cleanQuestions(list: RecruitQuestion[]): RecruitQuestion[] {
  return list
    .map((q) => ({
      ...q,
      label: q.label.trim(),
      options:
        q.type === 'choice' ? (q.options ?? []).map((o) => o.trim()).filter(Boolean) : undefined,
    }))
    .filter((q) => q.label && (q.type !== 'choice' || (q.options?.length ?? 0) > 0));
}
