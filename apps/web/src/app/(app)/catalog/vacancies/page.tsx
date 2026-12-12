'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { FormModal } from '@/components/FormModal';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import { canMutateRecruitment } from '@/lib/role-access';
import { confirm } from '@/lib/dialogs';
import {
  STAGES,
  STAGE_COLORS,
  STAGE_LABELS,
  VACANCY_STATUS_LABELS,
  applyUrl,
  botUrl,
  fmtSalary,
  type RecruitMeta,
  type RecruitQuestion,
  type Vacancy,
  type VacancyStatus,
} from '@/lib/recruitment';
import { useUrlParam } from '@/lib/use-url-state';
import { VACANCY_VIEWS, vacancyViewFromParam } from '@/lib/vacancy-view';
import shared from '../../../page-shared.module.css';
import styles from '../recruitment.module.css';
import { CopyLink } from './CopyLink';
import { QuestionsEditor, cleanQuestions } from './QuestionsEditor';

const STATUS_TABS = ['active', 'closed', 'all'] as const;
type StatusTab = (typeof STATUS_TABS)[number];
const TAB_LABELS: Record<StatusTab, string> = { active: 'Активные', closed: 'Закрытые', all: 'Все' };
const ACTIVE: VacancyStatus[] = ['open', 'paused'];

type VacancyForm = {
  title: string;
  divisionId: string;
  positionId: string;
  headcount: string;
  recruiterId: string;
  salaryFrom: string;
  salaryTo: string;
  description: string;
  requirements: string;
  note: string;
  questions: RecruitQuestion[];
};

function toForm(v: Vacancy | null, defaults: RecruitQuestion[]): VacancyForm {
  return {
    title: v?.title ?? '',
    divisionId: v?.divisionId ?? '',
    positionId: v?.positionId ?? '',
    headcount: String(v?.headcount ?? 1),
    recruiterId: v?.recruiterId ?? '',
    salaryFrom: v?.salaryFrom != null ? String(Number(v.salaryFrom)) : '',
    salaryTo: v?.salaryTo != null ? String(Number(v.salaryTo)) : '',
    description: v?.description ?? '',
    requirements: v?.requirements ?? '',
    note: v?.note ?? '',
    questions: (v ? v.questions ?? [] : defaults).map((q) => ({ ...q })),
  };
}

function statusBadge(status: VacancyStatus) {
  const cls =
    status === 'open' ? styles.badgeOpen : status === 'paused' ? styles.badgePaused : styles.badgeClosed;
  return <span className={`${styles.badge} ${cls}`}>{VACANCY_STATUS_LABELS[status]}</span>;
}

function VacanciesInner() {
  const [meta, setMeta] = useState<RecruitMeta | null>(null);
  const [rows, setRows] = useState<Vacancy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useUrlParam('tab', 'active', STATUS_TABS);
  const [viewParam, setView] = useUrlParam('view', 'grid', VACANCY_VIEWS);
  const view = vacancyViewFromParam(viewParam);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Vacancy | 'new' | null>(null);
  const [form, setForm] = useState<VacancyForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const [defaults, setDefaults] = useState<RecruitQuestion[]>([]);
  const canWrite = canMutateRecruitment(getSession()?.user?.role);

  const load = useCallback(async () => {
    setError('');
    try {
      const [m, list] = await Promise.all([
        apiFetch<RecruitMeta>('/api/recruitment/meta'),
        apiFetch<Vacancy[]>('/api/recruitment/vacancies'),
      ]);
      setMeta(m);
      setRows(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(
    () => ({
      active: rows.filter((r) => ACTIVE.includes(r.status)).length,
      closed: rows.filter((r) => !ACTIVE.includes(r.status)).length,
      all: rows.length,
    }),
    [rows],
  );

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (tab === 'active' && !ACTIVE.includes(r.status)) return false;
      if (tab === 'closed' && ACTIVE.includes(r.status)) return false;
      if (!needle) return true;
      return [r.title, r.division?.name, r.position?.name, r.recruiter?.fullName]
        .filter(Boolean)
        .some((s) => s!.toLowerCase().includes(needle));
    });
  }, [rows, tab, q]);

  const openForm = (v: Vacancy | 'new') => {
    setEditing(v);
    setForm(toForm(v === 'new' ? null : v, meta?.defaultQuestions ?? []));
    setFormError('');
  };

  const closeForm = useCallback(() => {
    setEditing(null);
    setForm(null);
  }, []);

  const save = async () => {
    if (!form || !editing) return;
    if (form.title.trim().length < 2) {
      setFormError('Укажите название вакансии');
      return;
    }
    const num = (s: string) => (s.trim() ? Number(s.replace(/\s/g, '')) : null);
    const body = {
      title: form.title.trim(),
      divisionId: form.divisionId || null,
      positionId: form.positionId || null,
      headcount: Math.max(1, Number(form.headcount) || 1),
      recruiterId: form.recruiterId || null,
      salaryFrom: num(form.salaryFrom),
      salaryTo: num(form.salaryTo),
      description: form.description,
      requirements: form.requirements,
      note: form.note,
      questions: cleanQuestions(form.questions),
    };
    setSaving(true);
    setFormError('');
    try {
      if (editing === 'new') {
        await apiFetch('/api/recruitment/vacancies', { method: 'POST', body: JSON.stringify(body) });
      } else {
        await apiFetch(`/api/recruitment/vacancies/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      }
      closeForm();
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Не удалось сохранить');
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (v: Vacancy, status: VacancyStatus) => {
    if (status === 'cancelled' && !(await confirm(`Отменить вакансию «${v.title}»? Ссылки перестанут принимать отклики.`))) {
      return;
    }
    try {
      await apiFetch(`/api/recruitment/vacancies/${v.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  const remove = async (v: Vacancy) => {
    if (!(await confirm(`Удалить вакансию «${v.title}»?`))) return;
    try {
      await apiFetch(`/api/recruitment/vacancies/${v.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  const rotate = async (v: Vacancy) => {
    if (!(await confirm('Сгенерировать новую ссылку? Старая ссылка и QR перестанут работать.'))) return;
    try {
      await apiFetch(`/api/recruitment/vacancies/${v.id}/rotate-token`, { method: 'POST' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  const rotateCareer = async () => {
    if (!(await confirm('Сгенерировать новую общую ссылку? Старая перестанет работать.'))) return;
    await apiFetch('/api/recruitment/career-token/rotate', { method: 'POST' });
    await load();
  };

  const saveDefaults = async () => {
    setSaving(true);
    try {
      await apiFetch('/api/recruitment/default-questions', {
        method: 'PUT',
        body: JSON.stringify({ questions: cleanQuestions(defaults) }),
      });
      setDefaultsOpen(false);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const set = <K extends keyof VacancyForm>(k: K, v: VacancyForm[K]) =>
    setForm((f) => (f ? { ...f, [k]: v } : f));

  return (
    <div className={styles.wrap}>
      <PageSubnav groupKey="vacancies" />

      <div className={shared.pageHeader}>
        <div className={`${shared.pageIconBadge} ${shared.pageIconBadgeHr}`}>
          <i className="fas fa-door-open" aria-hidden />
        </div>
        <div className={shared.pageHeaderText}>
          <h1 className={shared.pageTitle}>Вакансии</h1>
          <p className={shared.pageSubtitle}>
            Открытые позиции, ссылки для откликов через сайт и Telegram-бот, анкета кандидата
          </p>
        </div>
        <div className={shared.pageHeaderActions}>
          {canWrite ? (
            <>
              <button
                type="button"
                className={styles.btn}
                onClick={() => {
                  setDefaults((meta?.defaultQuestions ?? []).map((x) => ({ ...x })));
                  setFormError('');
                  setDefaultsOpen(true);
                }}
              >
                <i className="fas fa-list-ol" aria-hidden /> Анкета по умолчанию
              </button>
              <button type="button" className={styles.btnPrimary} onClick={() => openForm('new')}>
                <i className="fas fa-plus" aria-hidden /> Вакансия
              </button>
            </>
          ) : null}
        </div>
      </div>

      {meta ? (
        <div className={`${styles.panel} ${styles.shareRow}`}>
          <span className={styles.shareLabel}>Все вакансии компании</span>
          <CopyLink url={applyUrl(meta.careerToken)} icon="fas fa-globe" title="Страница откликов" />
          {meta.botUsername ? (
            <CopyLink
              url={botUrl(meta.botUsername, `job_${meta.careerToken}`)}
              icon="fab fa-telegram-plane"
              title="Анкета в Telegram-боте"
            />
          ) : (
            <span className={styles.muted}>
              <i className="fab fa-telegram-plane" aria-hidden /> Telegram-бот не настроен —{' '}
              <Link href="/settings/telegram">Настройки</Link>
            </span>
          )}
          {canWrite ? (
            <>
              <span className={styles.spacer} />
              <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => void rotateCareer()}>
                <i className="fas fa-sync-alt" aria-hidden /> Новая ссылка
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <div className={styles.toolbar}>
        <div className={styles.tabs} role="tablist">
          {STATUS_TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? styles.tabActive : styles.tab}
              onClick={() => setTab(t)}
            >
              {TAB_LABELS[t]}
              <span className={styles.tabCount}>{counts[t]}</span>
            </button>
          ))}
        </div>
        <input type="search" placeholder="Поиск по названию, подразделению…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className={styles.viewToggle} role="group" aria-label="Вид вакансий">
          <button
            type="button"
            className={view === 'grid' ? styles.viewBtnActive : styles.viewBtn}
            aria-pressed={view === 'grid'}
            onClick={() => setView('grid')}
          >
            <i className="fas fa-th-large" aria-hidden /> Сетка
          </button>
          <button
            type="button"
            className={view === 'list' ? styles.viewBtnActive : styles.viewBtn}
            aria-pressed={view === 'list'}
            onClick={() => setView('list')}
          >
            <i className="fas fa-list" aria-hidden /> Список
          </button>
        </div>
        <span className={styles.spacer} />
        <Link href="/catalog/applications" className={styles.btn}>
          <i className="fas fa-inbox" aria-hidden /> Заявки
        </Link>
        <Link href="/catalog/candidates" className={styles.btn}>
          <i className="fas fa-columns" aria-hidden /> Воронка кандидатов
        </Link>
        <Link href="/catalog/recruitment-analytics" className={styles.btn}>
          <i className="fas fa-chart-bar" aria-hidden /> Аналитика
        </Link>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}
      {loading ? <p className={styles.muted}>Загрузка…</p> : null}

      {!loading && visible.length === 0 ? (
        <div className={`${styles.panel} ${styles.empty}`}>
          <i className="fas fa-door-open" aria-hidden />
          {rows.length ? 'Нет вакансий по фильтру' : 'Вакансий пока нет — создайте первую'}
        </div>
      ) : null}

      {view === 'list' && visible.length > 0 ? (
        <div className={styles.vacList}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Вакансия</th>
                <th>Статус</th>
                <th>Подразделение</th>
                <th>Должность</th>
                <th>Зарплата</th>
                <th className={styles.num}>Набрано</th>
                <th className={styles.num}>Отклики</th>
                <th>Рекрутер</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visible.map((v) => {
                const salary = fmtSalary(v.salaryFrom, v.salaryTo);
                const hired = v.hired ?? 0;
                const active = ACTIVE.includes(v.status);
                return (
                  <tr key={v.id}>
                    <td>
                      <div className={styles.vacListName}>{v.title}</div>
                      {active ? (
                        <div className={styles.shareRow} style={{ gap: 6, marginTop: 6 }}>
                          <CopyLink url={applyUrl(v.publicToken)} icon="fas fa-globe" title="Ссылка на анкету" />
                          {meta?.botUsername ? (
                            <CopyLink
                              url={botUrl(meta.botUsername, `vac_${v.publicToken}`)}
                              icon="fab fa-telegram-plane"
                              title="Анкета в Telegram"
                            />
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td>{statusBadge(v.status)}</td>
                    <td>{v.division?.name ?? '—'}</td>
                    <td>{v.position?.name ?? '—'}</td>
                    <td>{salary || '—'}</td>
                    <td className={styles.num}>
                      {hired} / {v.headcount}
                    </td>
                    <td className={styles.num}>{v.candidatesTotal ?? 0}</td>
                    <td>{v.recruiter?.fullName ?? 'Рекрутер не назначен'}</td>
                    <td>
                      {canWrite ? (
                        <div className={styles.vacListActions}>
                          <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => openForm(v)}>
                            <i className="fas fa-pen" aria-hidden /> Изменить
                          </button>
                          {v.status === 'open' ? (
                            <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => void setStatus(v, 'paused')}>
                              Пауза
                            </button>
                          ) : null}
                          {v.status !== 'open' ? (
                            <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => void setStatus(v, 'open')}>
                              Открыть
                            </button>
                          ) : null}
                          {active ? (
                            <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => void setStatus(v, 'filled')}>
                              Набрано
                            </button>
                          ) : null}
                          {active ? (
                            <button type="button" className={styles.iconBtn} title="Новая ссылка" onClick={() => void rotate(v)}>
                              <i className="fas fa-sync-alt" aria-hidden />
                            </button>
                          ) : null}
                          {active ? (
                            <button type="button" className={styles.iconBtn} title="Отменить вакансию" onClick={() => void setStatus(v, 'cancelled')}>
                              <i className="fas fa-ban" aria-hidden />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                            title="Удалить"
                            onClick={() => void remove(v)}
                          >
                            <i className="fas fa-trash-alt" aria-hidden />
                          </button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {view === 'grid' ? (
      <div className={styles.vacGrid}>
        {visible.map((v) => {
          const salary = fmtSalary(v.salaryFrom, v.salaryTo);
          const hired = v.hired ?? 0;
          const active = ACTIVE.includes(v.status);
          return (
            <article key={v.id} className={styles.vacCard}>
              <div className={styles.vacHead}>
                <h3 className={styles.vacTitle}>{v.title}</h3>
                {statusBadge(v.status)}
              </div>
              <div className={styles.vacMeta}>
                {v.division ? (
                  <span>
                    <i className="fas fa-sitemap" aria-hidden />
                    {v.division.name}
                  </span>
                ) : null}
                {v.position ? (
                  <span>
                    <i className="fas fa-briefcase" aria-hidden />
                    {v.position.name}
                  </span>
                ) : null}
                {salary ? (
                  <span>
                    <i className="fas fa-wallet" aria-hidden />
                    {salary}
                  </span>
                ) : null}
                <span>
                  <i className="fas fa-user-tie" aria-hidden />
                  {v.recruiter?.fullName ?? 'Рекрутер не назначен'}
                </span>
                <span>
                  <i className="far fa-calendar" aria-hidden />с {new Date(v.openedAt).toLocaleDateString('ru-RU')}
                </span>
              </div>
              <div>
                <div className={styles.vacMeta} style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                  <span>
                    Набрано {hired} из {v.headcount}
                  </span>
                  <span>Всего откликов: {v.candidatesTotal ?? 0}</span>
                </div>
                <div className={styles.progress}>
                  <div
                    className={styles.progressFill}
                    style={{ width: `${Math.min(100, (hired / Math.max(1, v.headcount)) * 100)}%` }}
                  />
                </div>
              </div>
              <div className={styles.miniFunnel}>
                {STAGES.map((s) => (
                  <Link
                    key={s}
                    href={`/catalog/candidates?vacancy=${v.id}`}
                    className={styles.miniStage}
                    style={{ ['--stage-color' as string]: STAGE_COLORS[s] }}
                    title={STAGE_LABELS[s]}
                  >
                    <b>{v.stageCounts?.[s] ?? 0}</b>
                    <span>{STAGE_LABELS[s]}</span>
                  </Link>
                ))}
              </div>
              {active ? (
                <div className={styles.shareRow} style={{ gap: 6 }}>
                  <CopyLink url={applyUrl(v.publicToken)} icon="fas fa-globe" title="Ссылка на анкету" />
                  {meta?.botUsername ? (
                    <CopyLink
                      url={botUrl(meta.botUsername, `vac_${v.publicToken}`)}
                      icon="fab fa-telegram-plane"
                      title="Анкета в Telegram"
                    />
                  ) : null}
                </div>
              ) : null}
              {canWrite ? (
                <div className={styles.vacActions}>
                  <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => openForm(v)}>
                    <i className="fas fa-pen" aria-hidden /> Изменить
                  </button>
                  {v.status === 'open' ? (
                    <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => void setStatus(v, 'paused')}>
                      <i className="fas fa-pause" aria-hidden /> Пауза
                    </button>
                  ) : null}
                  {v.status !== 'open' ? (
                    <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => void setStatus(v, 'open')}>
                      <i className="fas fa-play" aria-hidden /> Открыть
                    </button>
                  ) : null}
                  {active ? (
                    <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => void setStatus(v, 'filled')}>
                      <i className="fas fa-check" aria-hidden /> Набрано
                    </button>
                  ) : null}
                  <span className={styles.spacer} />
                  {active ? (
                    <button type="button" className={styles.iconBtn} title="Новая ссылка" onClick={() => void rotate(v)}>
                      <i className="fas fa-sync-alt" aria-hidden />
                    </button>
                  ) : null}
                  {active ? (
                    <button type="button" className={styles.iconBtn} title="Отменить вакансию" onClick={() => void setStatus(v, 'cancelled')}>
                      <i className="fas fa-ban" aria-hidden />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                    title="Удалить"
                    onClick={() => void remove(v)}
                  >
                    <i className="fas fa-trash-alt" aria-hidden />
                  </button>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
      ) : null}

      <FormModal
        open={Boolean(editing && form)}
        title={editing === 'new' ? 'Новая вакансия' : 'Вакансия'}
        onClose={closeForm}
        width="lg"
        footer={
          <>
            <button type="button" className={styles.btn} onClick={closeForm}>
              Отмена
            </button>
            <button type="button" className={styles.btnPrimary} disabled={saving} onClick={() => void save()}>
              {saving ? 'Сохранение…' : 'Сохранить'}
            </button>
          </>
        }
      >
        {form ? (
          <div className={styles.form}>
            {formError ? <p className={`${styles.error} ${styles.full}`}>{formError}</p> : null}
            <label className={`${styles.field} ${styles.full}`}>
              <span>
                Название<i className={styles.req}>*</i>
              </span>
              <input value={form.title} maxLength={200} onChange={(e) => set('title', e.target.value)} placeholder="Например: Продавец-консультант" />
            </label>
            <label className={styles.field}>
              <span>Подразделение</span>
              <select value={form.divisionId} onChange={(e) => set('divisionId', e.target.value)}>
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
              <select
                value={form.positionId}
                onChange={(e) => {
                  const id = e.target.value;
                  const name = meta?.positions.find((p) => p.id === id)?.name;
                  setForm((f) => (f ? { ...f, positionId: id, title: f.title || name || '' } : f));
                }}
              >
                <option value="">—</option>
                {meta?.positions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span>Сколько человек нужно</span>
              <input type="number" min={1} max={1000} value={form.headcount} onChange={(e) => set('headcount', e.target.value)} />
            </label>
            <label className={styles.field}>
              <span>Рекрутер</span>
              <select value={form.recruiterId} onChange={(e) => set('recruiterId', e.target.value)}>
                <option value="">Не назначен (уведомления всем HR)</option>
                {meta?.recruiters.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span>Зарплата от, сум</span>
              <input inputMode="numeric" value={form.salaryFrom} onChange={(e) => set('salaryFrom', e.target.value.replace(/[^\d]/g, ''))} />
            </label>
            <label className={styles.field}>
              <span>Зарплата до, сум</span>
              <input inputMode="numeric" value={form.salaryTo} onChange={(e) => set('salaryTo', e.target.value.replace(/[^\d]/g, ''))} />
            </label>
            <label className={`${styles.field} ${styles.full}`}>
              <span>Описание (видит кандидат)</span>
              <textarea value={form.description} maxLength={5000} onChange={(e) => set('description', e.target.value)} />
            </label>
            <label className={`${styles.field} ${styles.full}`}>
              <span>Требования (видит кандидат)</span>
              <textarea value={form.requirements} maxLength={5000} onChange={(e) => set('requirements', e.target.value)} />
            </label>
            <label className={`${styles.field} ${styles.full}`}>
              <span>Внутренний комментарий</span>
              <input value={form.note} maxLength={2000} onChange={(e) => set('note', e.target.value)} />
            </label>
            <div className={styles.sectionTitle}>
              <i className="fas fa-list-ol" aria-hidden /> Вопросы анкеты
              <span className={styles.muted}>— ФИО и телефон спрашиваются всегда</span>
            </div>
            <div className={styles.full}>
              <QuestionsEditor value={form.questions} onChange={(qs) => set('questions', qs)} />
            </div>
          </div>
        ) : null}
      </FormModal>

      <FormModal
        open={defaultsOpen}
        title="Анкета по умолчанию"
        onClose={() => setDefaultsOpen(false)}
        width="xl"
        footer={
          <>
            <button type="button" className={styles.btn} onClick={() => setDefaultsOpen(false)}>
              Отмена
            </button>
            <button type="button" className={styles.btnPrimary} disabled={saving} onClick={() => void saveDefaults()}>
              Сохранить
            </button>
          </>
        }
      >
        <p className={styles.defaultsLead}>
          Эти вопросы подставляются в каждую новую вакансию (и в вакансии из кадровых заявок). Уже созданные
          вакансии не меняются.
          <span className={styles.defaultsCount}>
            {defaults.length}{' '}
            {defaults.length % 10 === 1 && defaults.length % 100 !== 11
              ? 'вопрос'
              : defaults.length % 10 >= 2 &&
                  defaults.length % 10 <= 4 &&
                  (defaults.length % 100 < 12 || defaults.length % 100 > 14)
                ? 'вопроса'
                : 'вопросов'}
          </span>
        </p>
        {formError ? <p className={styles.error}>{formError}</p> : null}
        <QuestionsEditor value={defaults} onChange={setDefaults} />
      </FormModal>
    </div>
  );
}

export default function VacanciesPage() {
  return (
    <Suspense fallback={null}>
      <VacanciesInner />
    </Suspense>
  );
}
