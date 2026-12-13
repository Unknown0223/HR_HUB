'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateAttestation } from '@/lib/role-access';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import as from '../attestation.module.css';

type AssignmentStatus = 'waiting' | 'in_progress' | 'review' | 'passed' | 'failed' | 'expired';

type AssignData = {
  exams: { id: string; title: string; examType: string }[];
  positions: { id: string; name: string }[];
  divisions: { id: string; name: string }[];
  employees: { id: string; fullName: string; position: string; division: string; assigned: boolean }[];
  assignments: {
    id: string;
    employeeName: string;
    position: string;
    division: string;
    examTitle: string;
    deadline: string | null;
    status: AssignmentStatus;
  }[];
};

const STATUS: Record<AssignmentStatus, string> = {
  waiting: 'Ожидает',
  in_progress: 'В процессе',
  review: 'На проверке',
  passed: 'Сдан',
  failed: 'Не сдан',
  expired: 'Срок истёк',
};

function deadlineLabel(value: string | null) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });
}

function statusClass(status: AssignmentStatus) {
  if (status === 'passed') return as.pillOn;
  if (status === 'failed' || status === 'expired') return as.pillOff;
  return as.pillWait;
}

function AssignInner() {
  const canWrite = canMutateAttestation(getSession()?.user?.role);
  const [data, setData] = useState<AssignData | null>(null);
  const [examId, setExamId] = useState('');
  const [deadline, setDeadline] = useState('');
  const [positionId, setPositionId] = useState('');
  const [divisionId, setDivisionId] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (positionId) qs.set('positionId', positionId);
    if (divisionId) qs.set('divisionId', divisionId);
    if (examId) qs.set('examId', examId);
    try {
      setData(await apiFetch<AssignData>(`/api/attestation/assign?${qs}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, [q, positionId, divisionId, examId]);

  useEffect(() => {
    void load();
  }, [load]);

  const picked = useMemo(
    () => Object.entries(selected).filter(([, on]) => on).map(([id]) => id),
    [selected],
  );

  const assign = async () => {
    if (!examId || !picked.length) return;
    try {
      const result = await apiFetch<{ count: number }>('/api/attestation/assign', {
        method: 'POST',
        body: JSON.stringify({ examId, employeeIds: picked, deadline: deadline || null }),
      });
      setInfo(`Назначено: ${result.count}`);
      setSelected({});
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка назначения');
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Снять это назначение?')) return;
    try {
      await apiFetch(`/api/attestation/assign/${id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка удаления');
    }
  };

  const assignments = data?.assignments ?? [];

  return (
    <div className={`${shared.pageShell} ${as.surface}`}>
      <PageSubnav />
      <div className={as.head}>
        <div>
          <h1>Назначение экзаменов</h1>
          <p>Выдайте экзамены сотрудникам.</p>
        </div>
        {canWrite ? (
          <button type="button" className={rs.btnPrimary} disabled={!examId || !picked.length} onClick={() => void assign()}>
            Назначить <span>({picked.length})</span>
          </button>
        ) : null}
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {info ? <p className={shared.formHint}>{info}</p> : null}
      <div className={as.filters}>
        <label className={as.field}>
          Экзамен
          <select value={examId} onChange={(e) => setExamId(e.target.value)} aria-label="Экзамен">
            <option value="">Выберите экзамен</option>
            {(data?.exams ?? []).map((exam) => (
              <option key={exam.id} value={exam.id}>
                {exam.title}
                {exam.examType === 'quarterly' ? ' · Квартальный' : ' · Ежемесячный'}
              </option>
            ))}
          </select>
        </label>
        <label className={as.field}>
          Срок (опц.)
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label="Срок" />
        </label>
        <label className={as.field}>
          Должность
          <select value={positionId} onChange={(e) => setPositionId(e.target.value)} aria-label="Должность">
            <option value="">Все должности</option>
            {(data?.positions ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className={as.field}>
          Отдел
          <select value={divisionId} onChange={(e) => setDivisionId(e.target.value)} aria-label="Отдел">
            <option value="">Все отделы</option>
            {(data?.divisions ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className={as.field}>
          Поиск
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Поиск сотрудника"
          />
        </label>
      </div>
      {!data?.exams.length ? (
        <div className={as.empty}>
          <strong>Активных экзаменов пока нет</strong>
          <p className={as.hint}>Сначала составьте экзамен и включите его для назначения.</p>
        </div>
      ) : null}
      {picked.length ? (
        <div className={as.bulk}>
          <span>Выбрано сотрудников</span>
          <span>{picked.length}</span>
        </div>
      ) : null}
      <div className={as.gridWrap}>
        <table className={as.grid}>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  checked={Boolean(data?.employees.length) && data!.employees.every((row) => selected[row.id])}
                  onChange={(e) => {
                    const next: Record<string, boolean> = {};
                    if (e.target.checked) data?.employees.forEach((row) => { next[row.id] = true; });
                    setSelected(next);
                  }}
                  aria-label="Выбрать всех"
                />
              </th>
              <th>Сотрудник</th>
              <th>Должность</th>
              <th>Отдел</th>
              <th>Статус</th>
            </tr>
          </thead>
          <tbody>
            {(data?.employees ?? []).map((row) => (
              <tr key={row.id}>
                <td>
                  <input
                    type="checkbox"
                    checked={Boolean(selected[row.id])}
                    onChange={(e) => setSelected({ ...selected, [row.id]: e.target.checked })}
                    aria-label={row.fullName}
                  />
                </td>
                <td>{row.fullName}</td>
                <td>{row.position || '—'}</td>
                <td>{row.division || '—'}</td>
                <td>{examId && row.assigned ? 'Уже назначен' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && !data.employees.length ? <p className={as.hint}>Сотрудников нет</p> : null}
      <section className={as.assignList}>
        <h2>
          Текущие назначения <span>({assignments.length})</span>
        </h2>
        {assignments.length ? (
          <div className={as.gridWrap}>
            <table className={as.grid}>
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Экзамен</th>
                  <th>Срок</th>
                  <th>Статус</th>
                  {canWrite ? <th> </th> : null}
                </tr>
              </thead>
              <tbody>
                {assignments.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.employeeName}</strong>
                      <div className={as.hint}>
                        {row.position || '—'} · {row.division || '—'}
                      </div>
                    </td>
                    <td>{row.examTitle}</td>
                    <td>{deadlineLabel(row.deadline)}</td>
                    <td>
                      <span className={`${as.pill} ${statusClass(row.status)}`}>{STATUS[row.status]}</span>
                    </td>
                    {canWrite ? (
                      <td>
                        <button type="button" className={rs.btnDanger} onClick={() => void remove(row.id)}>
                          Снять
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className={as.empty}>
            <strong>Назначений пока нет</strong>
            <p className={as.hint}>Выберите экзамен и сотрудников, затем нажмите «Назначить».</p>
          </div>
        )}
      </section>
    </div>
  );
}

export default function AttestationAssignPage() {
  return (
    <Suspense fallback={<p>Загрузка…</p>}>
      <AssignInner />
    </Suspense>
  );
}
