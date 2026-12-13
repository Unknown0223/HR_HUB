'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateAttestation } from '@/lib/role-access';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import as from '../attestation.module.css';

type ExamRow = {
  id: string;
  title: string;
  description: string;
  examType: 'monthly' | 'quarterly';
  passScore: number;
  timeLimitMin: number | null;
  isActive: boolean;
};

const EMPTY = {
  title: '',
  description: '',
  examType: 'monthly' as 'monthly' | 'quarterly',
  passScore: 70,
  timeLimitMin: '',
  isActive: false,
};

function ExamsInner() {
  const router = useRouter();
  const params = useSearchParams();
  const canWrite = canMutateAttestation(getSession()?.user?.role);
  const [rows, setRows] = useState<ExamRow[]>([]);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<ExamRow | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [selected, setSelected] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      setRows(await apiFetch<ExamRow[]>('/api/attestation/exams'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY);
    setModal(true);
  };

  useEffect(() => {
    if (params.get('create') === '1' && canWrite) openCreate();
  }, [params, canWrite]);

  const closeModal = () => {
    setModal(false);
    if (params.get('create') === '1') router.replace('/attestation/exams');
  };

  const openEdit = (row: ExamRow) => {
    setEditing(row);
    setForm({
      title: row.title,
      description: row.description,
      examType: row.examType,
      passScore: row.passScore,
      timeLimitMin: row.timeLimitMin == null ? '' : String(row.timeLimitMin),
      isActive: row.isActive,
    });
    setModal(true);
  };

  const save = async () => {
    const body = {
      title: form.title,
      description: form.description,
      examType: form.examType,
      passScore: Number(form.passScore),
      timeLimitMin: form.timeLimitMin ? Number(form.timeLimitMin) : null,
      isActive: form.isActive,
    };
    try {
      if (editing) {
        await apiFetch(`/api/attestation/exams/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await apiFetch('/api/attestation/exams', { method: 'POST', body: JSON.stringify(body) });
      }
      closeModal();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
    }
  };

  const picked = rows.filter((row) => selected[row.id]).map((row) => row.id);

  const removePicked = async () => {
    if (!picked.length || !window.confirm('Удалить выбранные экзамены?')) return;
    try {
      for (const id of picked) {
        await apiFetch(`/api/attestation/exams/${id}`, { method: 'DELETE' });
      }
      setSelected({});
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  return (
    <div className={`${shared.pageShell} ${as.surface}`}>
      <PageSubnav />
      <div className={as.head}>
        <div>
          <h1>Экзамены</h1>
          <p>Составление экзаменов: блоки, вопросы, варианты.</p>
        </div>
        {canWrite ? (
          <button type="button" className={rs.btnPrimary} onClick={openCreate}>
            Новый экзамен
          </button>
        ) : null}
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {!rows.length ? (
        <div className={as.empty}>
          <strong>Экзаменов пока нет</strong>
          <p className={as.hint}>Составьте первый экзамен: блоки, вопросы и проходной балл.</p>
          {canWrite ? (
            <button type="button" className={rs.btnPrimary} onClick={openCreate}>
              Новый экзамен
            </button>
          ) : null}
        </div>
      ) : null}
      {picked.length ? (
        <div className={as.bulk}>
          <span>Выбрано: {picked.length}</span>
          <button type="button" className={rs.btnDanger} onClick={() => void removePicked()}>
            Удалить
          </button>
        </div>
      ) : null}
      {rows.length ? (
        <div className={as.gridWrap}>
          <table className={as.grid}>
            <thead>
              <tr>
                {canWrite ? (
                  <th>
                    <input
                      type="checkbox"
                      checked={rows.every((row) => selected[row.id])}
                      onChange={(e) => {
                        const next: Record<string, boolean> = {};
                        if (e.target.checked) rows.forEach((row) => { next[row.id] = true; });
                        setSelected(next);
                      }}
                      aria-label="Выбрать все"
                    />
                  </th>
                ) : null}
                <th>Название</th>
                <th>Тип</th>
                <th>Описание</th>
                <th>Проходной</th>
                <th>Время</th>
                <th>Статус</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  {canWrite ? (
                    <td>
                      <input
                        type="checkbox"
                        checked={Boolean(selected[row.id])}
                        onChange={(e) => setSelected({ ...selected, [row.id]: e.target.checked })}
                        aria-label={row.title}
                      />
                    </td>
                  ) : null}
                  <td>
                    <Link href={`/attestation/exams/${row.id}`}>{row.title}</Link>
                  </td>
                  <td>{row.examType === 'quarterly' ? 'Квартальный' : 'Ежемесячный'}</td>
                  <td>{row.description || '—'}</td>
                  <td>{row.passScore}%</td>
                  <td>{row.timeLimitMin ? `${row.timeLimitMin} мин` : '—'}</td>
                  <td>
                    <span className={`${as.pill} ${row.isActive ? as.pillOn : as.pillOff}`}>
                      {row.isActive ? 'Активен' : 'Черновик'}
                    </span>
                  </td>
                  <td>
                    <div className={as.actions}>
                      <Link href={`/attestation/exams/${row.id}`} className={rs.btn}>
                        Вопросы
                      </Link>
                      {canWrite ? (
                        <>
                          <button type="button" className={rs.btn} onClick={() => openEdit(row)}>
                            Настройки
                          </button>
                          <button
                            type="button"
                            className={rs.btn}
                            onClick={() =>
                              void apiFetch(`/api/attestation/exams/${row.id}/copy`, { method: 'POST' })
                                .then(() => load())
                                .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'))
                            }
                          >
                            Копировать экзамен
                          </button>
                          <button
                            type="button"
                            className={rs.btnDanger}
                            onClick={() => {
                              if (!window.confirm('Удалить этот экзамен?')) return;
                              void apiFetch(`/api/attestation/exams/${row.id}`, { method: 'DELETE' })
                                .then(() => load())
                                .catch((e) => setError(e instanceof Error ? e.message : 'Ошибка'));
                            }}
                          >
                            Удалить
                          </button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <FormModal
        open={modal}
        title={editing ? 'Настройки экзамена' : 'Новый экзамен'}
        onClose={closeModal}
        footer={
          <>
            <button type="button" className={rs.btn} onClick={closeModal}>
              Отмена
            </button>
            <button type="button" className={rs.btnPrimary} onClick={() => void save()}>
              Сохранить
            </button>
          </>
        }
      >
        <div className={as.surface} style={{ display: 'grid', gap: '0.75rem' }}>
          <label className={as.field}>
            Название
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className={as.field}>
            Описание
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <label className={as.field}>
            Тип аттестации
            <select
              value={form.examType}
              onChange={(e) => setForm({ ...form, examType: e.target.value as 'monthly' | 'quarterly' })}
            >
              <option value="monthly">Ежемесячный</option>
              <option value="quarterly">Квартальный</option>
            </select>
          </label>
          <label className={as.field}>
            Проходной балл %
            <input
              type="number"
              value={form.passScore}
              onChange={(e) => setForm({ ...form, passScore: Number(e.target.value) })}
            />
          </label>
          <label className={as.field}>
            Лимит времени мин
            <input
              type="number"
              value={form.timeLimitMin}
              onChange={(e) => setForm({ ...form, timeLimitMin: e.target.value })}
            />
          </label>
          <label className={as.choice}>
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
            />
            Активен (доступен для назначения)
          </label>
        </div>
      </FormModal>
    </div>
  );
}

export default function AttestationExamsPage() {
  return (
    <Suspense fallback={<p>Загрузка…</p>}>
      <ExamsInner />
    </Suspense>
  );
}
