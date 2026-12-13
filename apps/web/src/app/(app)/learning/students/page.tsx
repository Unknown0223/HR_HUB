'use client';

import { createPortal } from 'react-dom';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateLearningAssignments } from '@/lib/role-access';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import ls from '../learning.module.css';

type AssignmentRow = {
  id: string;
  courseId: string;
  courseTitle: string;
  courseStatus: string;
};

type StudentRow = {
  id: string;
  fullName: string;
  tabNumber: string | null;
  division: { id: string; name: string } | null;
  position: { name: string } | null;
  assignments: AssignmentRow[];
};

type CourseOption = { id: string; title: string; status: string };

function StudentsInner() {
  const canAssign = canMutateLearningAssignments(getSession()?.user?.role);
  const [rows, setRows] = useState<StudentRow[]>([]);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [divisions, setDivisions] = useState<{ id: string; name: string }[]>([]);
  const [filter, setFilter] = useState('all');
  const [courseId, setCourseId] = useState('');
  const [divisionId, setDivisionId] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [pickedCourses, setPickedCourses] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [bulkCourseId, setBulkCourseId] = useState('');

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (filter) qs.set('filter', filter);
    if (courseId) qs.set('courseId', courseId);
    if (divisionId) qs.set('divisionId', divisionId);
    if (q.trim()) qs.set('q', q.trim());
    try {
      const next = await apiFetch<StudentRow[]>(`/api/learning/students?${qs}`);
      setRows(next);
      return next;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
      return null;
    }
  }, [filter, courseId, divisionId, q]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void Promise.all([
      apiFetch<CourseOption[]>('/api/learning/courses'),
      apiFetch<{ id: string; name: string }[]>('/api/organization/divisions'),
    ])
      .then(([c, d]) => {
        setCourses(c.filter((x) => x.status === 'published'));
        setDivisions(d);
      })
      .catch(() => undefined);
  }, []);

  const visible = rows;
  const allChecked =
    visible.length > 0 && visible.every((r) => selected[r.id]);

  const toggleAll = () => {
    if (allChecked) setSelected({});
    else {
      const next: Record<string, boolean> = {};
      visible.forEach((r) => {
        next[r.id] = true;
      });
      setSelected(next);
    }
  };

  const drawerStudent = rows.find((r) => r.id === drawerId) ?? null;
  const assignedIds = useMemo(
    () => new Set(drawerStudent?.assignments.map((a) => a.courseId) ?? []),
    [drawerStudent],
  );
  const newCoursePicked = courses.some(
    (c) => pickedCourses[c.id] && !assignedIds.has(c.id),
  );

  const openDrawer = (id: string, source = rows) => {
    const student = source.find((r) => r.id === id);
    setDrawerId(id);
    const init: Record<string, boolean> = {};
    student?.assignments.forEach((a) => {
      init[a.courseId] = true;
    });
    setPickedCourses(init);
  };

  const confirmAssign = async () => {
    if (!drawerStudent || !newCoursePicked) return;
    const courseIds = courses
      .filter((c) => pickedCourses[c.id] && !assignedIds.has(c.id))
      .map((c) => c.id);
    if (!courseIds.length) return;
    setBusy(true);
    try {
      await apiFetch('/api/learning/assignments', {
        method: 'POST',
        body: JSON.stringify({ employeeId: drawerStudent.id, courseIds }),
      });
      setDrawerId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка назначения');
    } finally {
      setBusy(false);
    }
  };

  const selectedIds = visible.filter((r) => selected[r.id]).map((r) => r.id);

  const assignSelected = async () => {
    if (!canAssign || !bulkCourseId || selectedIds.length === 0) return;
    setBusy(true);
    try {
      for (const employeeId of selectedIds) {
        await apiFetch('/api/learning/assignments', {
          method: 'POST',
          body: JSON.stringify({ employeeId, courseIds: [bulkCourseId] }),
        });
      }
      setSelected({});
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка назначения');
    } finally {
      setBusy(false);
    }
  };

  const removeAssignment = async (assignmentId: string) => {
    if (!canAssign) return;
    setBusy(true);
    try {
      await apiFetch(`/api/learning/assignments/${assignmentId}`, { method: 'DELETE' });
      const next = await load();
      if (drawerId && next) openDrawer(drawerId, next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <h1>Ученики</h1>
          <p>{canAssign ? 'Назначение курсов сотрудникам' : 'Курсы сотрудников'}</p>
        </div>
        {canAssign ? (
          <label className={ls.publishRow}>
            <input type="checkbox" checked={allChecked} onChange={toggleAll} />
            Все
          </label>
        ) : null}
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      <div className={ls.filterBar}>
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">Все сотрудники</option>
          <option value="unassigned">Без назначений</option>
        </select>
        <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
          <option value="">Все курсы</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <select value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
          <option value="">Все подразделения</option>
          {divisions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <input type="search" placeholder="Поиск по имени" value={q} onChange={(e) => setQ(e.target.value)} />
        {canAssign ? (
          <>
            <select value={bulkCourseId} onChange={(e) => setBulkCourseId(e.target.value)}>
              <option value="">Курс для выбранных</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={rs.btnPrimary}
              disabled={busy || !bulkCourseId || selectedIds.length === 0}
              onClick={() => void assignSelected()}
            >
              Назначить выбранным
            </button>
          </>
        ) : null}
      </div>
      {visible.length === 0 ? <p className={ls.hint}>Никого не найдено</p> : null}
      <div className={ls.studentList}>
        {visible.map((r) => (
          <article key={r.id} className={ls.studentCard}>
            {canAssign ? (
              <input
                type="checkbox"
                checked={Boolean(selected[r.id])}
                onChange={(e) => setSelected({ ...selected, [r.id]: e.target.checked })}
                aria-label={r.fullName}
              />
            ) : (
              <span />
            )}
            <div>
              <h2>
                {r.fullName}
                {r.tabNumber ? ` · ${r.tabNumber}` : ''}
              </h2>
              <p className={ls.hint}>
                {r.division?.name ?? '—'}
                {r.position?.name ? ` · ${r.position.name}` : ''}
              </p>
              <p className={ls.courseDesc}>{r.assignments.map((a) => a.courseTitle).join(', ') || 'Курсы не назначены'}</p>
            </div>
            <button type="button" className={rs.btnPrimary} onClick={() => openDrawer(r.id)}>
              {canAssign ? 'Назначить' : 'Просмотр'}
            </button>
          </article>
        ))}
      </div>
      {drawerId && drawerStudent && typeof document !== 'undefined'
        ? createPortal(
            <div className={ls.learnSurface}>
              <div className={ls.drawerOverlay} onClick={() => setDrawerId(null)} />
              <div className={ls.drawer}>
                <div className={ls.drawerHead}>
                  <strong>{drawerStudent.fullName}</strong>
                  <button type="button" className={ls.drawerClose} onClick={() => setDrawerId(null)}>
                    ×
                  </button>
                </div>
                <div className={ls.drawerBody}>
                  <p>Назначенные курсы</p>
                  {drawerStudent.assignments.length === 0 ? <p className={ls.hint}>Курсы не назначены</p> : null}
                  <ul>
                    {drawerStudent.assignments.map((a) => (
                      <li key={a.id}>
                        {a.courseTitle}{' '}
                        {canAssign ? (
                          <button type="button" className={rs.btn} onClick={() => void removeAssignment(a.id)}>
                            Снять
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  <p>Опубликованные курсы</p>
                  {courses.map((c) => (
                    <label key={c.id} className={ls.coursePick}>
                      <input
                        type="checkbox"
                        disabled={!canAssign}
                        checked={Boolean(pickedCourses[c.id])}
                        onChange={(e) =>
                          setPickedCourses({ ...pickedCourses, [c.id]: e.target.checked })
                        }
                      />
                      {c.title}
                      {assignedIds.has(c.id) ? ' (уже назначен)' : ''}
                    </label>
                  ))}
                </div>
                <div className={ls.drawerFoot}>
                  <button
                    type="button"
                    className={rs.btnPrimary}
                    disabled={!canAssign || !newCoursePicked || busy}
                    onClick={() => void confirmAssign()}
                  >
                    Подтвердить
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export default function LearningStudentsPage() {
  return (
    <Suspense>
      <StudentsInner />
    </Suspense>
  );
}