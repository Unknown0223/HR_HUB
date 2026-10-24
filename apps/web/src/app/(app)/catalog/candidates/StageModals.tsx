'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { apiFetch } from '@/lib/api';
import {
  STAGE_LABELS,
  type Candidate,
  type CandidateStage,
  type RecruitMeta,
  type Vacancy,
} from '@/lib/recruitment';
import { ymdToday } from '@/lib/tz';
import styles from '../recruitment.module.css';

const REJECT_REASONS = [
  'Не подходит по опыту',
  'Не подходит по требованиям',
  'Не пришёл на собеседование',
  'Не прошёл стажировку',
  'Отказался сам',
  'Не устроила зарплата',
  'Нет связи',
];

function localInputToIso(v: string) {
  return v ? new Date(`${v}:00+05:00`).toISOString() : undefined;
}

export function MoveStageModal({
  candidate,
  stage,
  onClose,
  onDone,
}: {
  candidate: Candidate | null;
  stage: CandidateStage | null;
  onClose: () => void;
  onDone: (c: Candidate) => void;
}) {
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [interviewAt, setInterviewAt] = useState('');
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setNote('');
    setReason('');
    setInterviewAt('');
    setNotify(true);
    setError('');
  }, [candidate?.id, stage]);

  if (!candidate || !stage) return null;
  const hasTelegram = Boolean(candidate.telegramUserId);

  const submit = async () => {
    if (stage === 'rejected' && !reason.trim()) {
      setError('Укажите причину отказа');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await apiFetch<Candidate>(`/api/recruitment/candidates/${candidate.id}/stage`, {
        method: 'POST',
        body: JSON.stringify({
          stage,
          note: note.trim() || undefined,
          rejectReason: stage === 'rejected' ? reason.trim() : undefined,
          interviewAt: stage === 'interview' ? localInputToIso(interviewAt) : undefined,
          notifyCandidate: hasTelegram ? notify : false,
        }),
      });
      onDone(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open
      title={`${candidate.fullName} → ${STAGE_LABELS[stage]}`}
      onClose={onClose}
      width="sm"
      footer={
        <>
          <button type="button" className={styles.btn} onClick={onClose}>
            Отмена
          </button>
          <button
            type="button"
            className={stage === 'rejected' ? styles.btnDanger : styles.btnPrimary}
            disabled={saving}
            onClick={() => void submit()}
          >
            {saving ? 'Сохранение…' : 'Перевести'}
          </button>
        </>
      }
    >
      <div className={styles.form} style={{ gridTemplateColumns: '1fr' }}>
        {error ? <p className={styles.error}>{error}</p> : null}
        {stage === 'interview' ? (
          <label className={styles.field}>
            <span>Дата и время собеседования</span>
            <input type="datetime-local" value={interviewAt} onChange={(e) => setInterviewAt(e.target.value)} />
          </label>
        ) : null}
        {stage === 'rejected' ? (
          <label className={styles.field}>
            <span>
              Причина отказа<i className={styles.req}>*</i>
            </span>
            <input list="reject-reasons" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            <datalist id="reject-reasons">
              {REJECT_REASONS.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </label>
        ) : null}
        <label className={styles.field}>
          <span>Комментарий</span>
          <textarea value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
        </label>
        {hasTelegram ? (
          <label className={styles.check}>
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Отправить кандидату сообщение в Telegram
          </label>
        ) : (
          <p className={styles.muted}>Кандидат откликнулся не через Telegram — сообщите ему по телефону.</p>
        )}
      </div>
    </FormModal>
  );
}

export function HireModal({
  candidate,
  meta,
  onClose,
  onDone,
}: {
  candidate: Candidate | null;
  meta: RecruitMeta | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [tabNumber, setTabNumber] = useState('');
  const [hiredAt, setHiredAt] = useState(ymdToday());
  const [divisionId, setDivisionId] = useState('');
  const [positionId, setPositionId] = useState('');
  const [scheduleId, setScheduleId] = useState('');
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ employeeId: string; tabNumber: string } | null>(null);

  useEffect(() => {
    if (!candidate) return;
    setTabNumber('');
    setHiredAt(ymdToday());
    setScheduleId('');
    setNotify(true);
    setError('');
    setDone(null);
    setDivisionId('');
    setPositionId('');
    if (candidate.vacancyId) {
      apiFetch<Candidate & { vacancy: Vacancy | null }>(`/api/recruitment/candidates/${candidate.id}`)
        .then((c) => {
          setDivisionId(c.vacancy?.divisionId ?? '');
          setPositionId(c.vacancy?.positionId ?? '');
        })
        .catch(() => undefined);
    }
  }, [candidate]);

  if (!candidate) return null;

  const submit = async () => {
    if (!tabNumber.trim()) {
      setError('Укажите табельный номер');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await apiFetch<{ employeeId: string; tabNumber: string }>(
        `/api/recruitment/candidates/${candidate.id}/hire`,
        {
          method: 'POST',
          body: JSON.stringify({
            tabNumber: tabNumber.trim(),
            hiredAt,
            divisionId: divisionId || undefined,
            positionId: positionId || undefined,
            scheduleId: scheduleId || undefined,
            notifyCandidate: candidate.telegramUserId ? notify : false,
          }),
        },
      );
      setDone(res);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open
      title={`Принять на работу: ${candidate.fullName}`}
      onClose={onClose}
      width="md"
      footer={
        done ? (
          <>
            <button type="button" className={styles.btn} onClick={onClose}>
              Закрыть
            </button>
            <Link href={`/employees/${done.employeeId}`} className={styles.btnPrimary}>
              Открыть карточку сотрудника
            </Link>
          </>
        ) : (
          <>
            <button type="button" className={styles.btn} onClick={onClose}>
              Отмена
            </button>
            <button type="button" className={styles.btnSuccess} disabled={saving} onClick={() => void submit()}>
              <i className="fas fa-user-check" aria-hidden /> {saving ? 'Оформление…' : 'Принять'}
            </button>
          </>
        )
      }
    >
      {done ? (
        <div className={styles.hiredBanner}>
          <i className="fas fa-check-circle" aria-hidden />
          Сотрудник создан, табельный № {done.tabNumber}. ФИО, телефон и данные анкеты перенесены в карточку.
        </div>
      ) : (
        <div className={styles.form}>
          {error ? <p className={`${styles.error} ${styles.full}`}>{error}</p> : null}
          <p className={`${styles.muted} ${styles.full}`} style={{ margin: 0 }}>
            Будет создана карточка сотрудника из данных кандидата (ФИО, телефон, e-mail, дата рождения, пол), а
            кандидат перейдёт в «Принят».
          </p>
          <label className={styles.field}>
            <span>
              Табельный номер<i className={styles.req}>*</i>
            </span>
            <input value={tabNumber} maxLength={40} autoFocus onChange={(e) => setTabNumber(e.target.value)} />
          </label>
          <label className={styles.field}>
            <span>
              Дата приёма<i className={styles.req}>*</i>
            </span>
            <input type="date" value={hiredAt} onChange={(e) => setHiredAt(e.target.value)} />
          </label>
          <label className={styles.field}>
            <span>Подразделение</span>
            <select value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
              <option value="">—</option>
              {meta?.divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Должность</span>
            <select value={positionId} onChange={(e) => setPositionId(e.target.value)}>
              <option value="">—</option>
              {meta?.positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className={`${styles.field} ${styles.full}`}>
            <span>График работы</span>
            <select value={scheduleId} onChange={(e) => setScheduleId(e.target.value)}>
              <option value="">По подразделению</option>
              {meta?.schedules.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {candidate.telegramUserId ? (
            <label className={`${styles.check} ${styles.full}`}>
              <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
              Поздравить кандидата в Telegram
            </label>
          ) : null}
        </div>
      )}
    </FormModal>
  );
}

type CandForm = {
  fullName: string;
  phone: string;
  email: string;
  vacancyId: string;
  recruiterId: string;
  birthDate: string;
  gender: string;
  education: string;
  note: string;
};

export function CandidateFormModal({
  open,
  candidate,
  meta,
  vacancies,
  defaultVacancyId,
  onClose,
  onSaved,
}: {
  open: boolean;
  candidate: Candidate | null;
  meta: RecruitMeta | null;
  vacancies: Vacancy[];
  defaultVacancyId?: string;
  onClose: () => void;
  onSaved: (c: Candidate) => void;
}) {
  const [form, setForm] = useState<CandForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setForm({
      fullName: candidate?.fullName ?? '',
      phone: candidate?.phone ?? '',
      email: candidate?.email ?? '',
      vacancyId: candidate ? candidate.vacancyId ?? '' : defaultVacancyId ?? '',
      recruiterId: candidate?.recruiterId ?? '',
      birthDate: candidate?.birthDate?.slice(0, 10) ?? '',
      gender: candidate?.gender ?? '',
      education: candidate?.education ?? '',
      note: candidate?.note ?? '',
    });
  }, [open, candidate, defaultVacancyId]);

  if (!open || !form) return null;
  const set = <K extends keyof CandForm>(k: K, v: CandForm[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const submit = async () => {
    if (form.fullName.trim().length < 2) {
      setError('Укажите ФИО');
      return;
    }
    const body = {
      fullName: form.fullName.trim(),
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      vacancyId: form.vacancyId || null,
      recruiterId: form.recruiterId || null,
      birthDate: form.birthDate || null,
      gender: form.gender || null,
      education: form.education.trim() || null,
      note: form.note.trim() || null,
    };
    setSaving(true);
    setError('');
    try {
      const res = candidate
        ? await apiFetch<Candidate>(`/api/recruitment/candidates/${candidate.id}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        : await apiFetch<Candidate>('/api/recruitment/candidates', { method: 'POST', body: JSON.stringify(body) });
      onSaved(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const vacancyOptions = vacancies.filter(
    (v) => v.status === 'open' || v.status === 'paused' || v.id === form.vacancyId,
  );

  return (
    <FormModal
      open
      title={candidate ? 'Редактировать кандидата' : 'Новый кандидат'}
      onClose={onClose}
      width="md"
      footer={
        <>
          <button type="button" className={styles.btn} onClick={onClose}>
            Отмена
          </button>
          <button type="button" className={styles.btnPrimary} disabled={saving} onClick={() => void submit()}>
            {saving ? 'Сохранение…' : 'Сохранить'}
          </button>
        </>
      }
    >
      <div className={styles.form}>
        {error ? <p className={`${styles.error} ${styles.full}`}>{error}</p> : null}
        <label className={`${styles.field} ${styles.full}`}>
          <span>
            ФИО<i className={styles.req}>*</i>
          </span>
          <input value={form.fullName} maxLength={200} onChange={(e) => set('fullName', e.target.value)} placeholder="Фамилия Имя Отчество" />
        </label>
        <label className={styles.field}>
          <span>Телефон</span>
          <input value={form.phone} maxLength={40} onChange={(e) => set('phone', e.target.value)} placeholder="+998 90 123 45 67" />
        </label>
        <label className={styles.field}>
          <span>E-mail</span>
          <input value={form.email} maxLength={200} onChange={(e) => set('email', e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Вакансия</span>
          <select value={form.vacancyId} onChange={(e) => set('vacancyId', e.target.value)}>
            <option value="">Без вакансии</option>
            {vacancyOptions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>Рекрутер</span>
          <select value={form.recruiterId} onChange={(e) => set('recruiterId', e.target.value)}>
            <option value="">Как у вакансии</option>
            {meta?.recruiters.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>Дата рождения</span>
          <input type="date" value={form.birthDate} onChange={(e) => set('birthDate', e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Пол</span>
          <select value={form.gender} onChange={(e) => set('gender', e.target.value)}>
            <option value="">—</option>
            <option value="M">Мужской</option>
            <option value="F">Женский</option>
          </select>
        </label>
        <label className={`${styles.field} ${styles.full}`}>
          <span>Образование</span>
          <input value={form.education} maxLength={200} onChange={(e) => set('education', e.target.value)} />
        </label>
        <label className={`${styles.field} ${styles.full}`}>
          <span>Комментарий</span>
          <textarea value={form.note} maxLength={4000} onChange={(e) => set('note', e.target.value)} />
        </label>
      </div>
    </FormModal>
  );
}
