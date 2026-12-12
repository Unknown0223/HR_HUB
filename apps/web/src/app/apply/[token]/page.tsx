'use client';

import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { formatUzPhone, uzPhoneComplete } from '@/lib/apply-form';
import { botUrl, type RecruitQuestion } from '@/lib/recruitment';
import styles from './apply.module.css';

type PublicVacancy = {
  id: string;
  title: string;
  division: string | null;
  position: string | null;
  headcount: number;
  salaryFrom: number | null;
  salaryTo: number | null;
  description: string | null;
  requirements: string | null;
  questions: RecruitQuestion[];
};

type Career = {
  company: string;
  botUsername: string | null;
  botStart: string;
  preselectedVacancyId: string | null;
  vacancyClosed: boolean;
  vacancies: PublicVacancy[];
};

const YES_NO = ['Ha', 'Yo‘q'];

function salary(v: PublicVacancy) {
  const f = (n: number) => n.toLocaleString('ru-RU');
  if (v.salaryFrom != null && v.salaryTo != null) return `${f(v.salaryFrom)} – ${f(v.salaryTo)} so‘m`;
  if (v.salaryFrom != null) return `${f(v.salaryFrom)} so‘mdan`;
  if (v.salaryTo != null) return `${f(v.salaryTo)} so‘mgacha`;
  return '';
}

async function readError(res: Response) {
  try {
    const body = await res.json();
    return Array.isArray(body.message) ? body.message.join(', ') : String(body.message || res.statusText);
  } catch {
    return res.statusText;
  }
}

export default function ApplyPage() {
  const params = useParams<{ token: string }>();
  const token = String(params?.token ?? '');
  const [career, setCareer] = useState<Career | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('+998 ');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [website, setWebsite] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/public/careers/${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(res.status === 404 ? 'not_found' : await readError(res));
        return res.json() as Promise<Career>;
      })
      .then((c) => {
        setCareer(c);
        setSelectedId(c.preselectedVacancyId ?? (c.vacancies.length === 1 ? c.vacancies[0].id : null));
      })
      .catch((e: Error) => setLoadError(e.message));
  }, [token]);

  const vacancy = useMemo(
    () => career?.vacancies.find((v) => v.id === selectedId) ?? null,
    [career, selectedId],
  );

  useEffect(() => {
    setAnswers({});
    setError('');
  }, [selectedId]);

  const tgLink = career ? botUrl(career.botUsername, career.botStart) : '';

  const requiredTotal = vacancy ? 2 + vacancy.questions.filter((q) => q.required).length : 0;
  const requiredDone = vacancy
    ? (fullName.trim().split(/\s+/).filter(Boolean).length >= 2 ? 1 : 0) +
      (uzPhoneComplete(phone) ? 1 : 0) +
      vacancy.questions.filter((q) => q.required && answers[q.id]?.trim()).length
    : 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!vacancy) return;
    if (fullName.trim().split(/\s+/).filter(Boolean).length < 2) {
      setError('Familiya va ismingizni to‘liq yozing');
      return;
    }
    if (!uzPhoneComplete(phone)) {
      setError('Telefon raqamini to‘liq kiriting');
      return;
    }
    const missing = vacancy.questions.find((q) => q.required && !answers[q.id]?.trim());
    if (missing) {
      setError(`Javob bering: «${missing.label}»`);
      return;
    }
    setSending(true);
    setError('');
    try {
      const res = await fetch(`/api/public/careers/${encodeURIComponent(token)}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vacancyId: vacancy.id,
          fullName: fullName.trim(),
          phone: phone.trim(),
          answers: vacancy.questions
            .filter((q) => answers[q.id]?.trim())
            .map((q) => ({ questionId: q.id, value: answers[q.id].trim() })),
          ...(website ? { website } : {}),
        }),
      });
      if (!res.ok) throw new Error(await readError(res));
      setDone(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi');
    } finally {
      setSending(false);
    }
  };

  if (loadError) {
    return (
      <main className={styles.page}>
        <div className={styles.card}>
          <div className={styles.state}>
            <i className="fas fa-link" aria-hidden />
            <h1>Havola ishlamayapti</h1>
            <p>
              {loadError === 'not_found'
                ? 'Havola eskirgan yoki noto‘g‘ri. Kompaniyadan yangi havola so‘rang.'
                : loadError}
            </p>
          </div>
        </div>
      </main>
    );
  }

  if (!career) {
    return (
      <main className={styles.page}>
        <div className={styles.card}>
          <p className={styles.muted}>Yuklanmoqda…</p>
        </div>
      </main>
    );
  }

  if (done && vacancy) {
    return (
      <main className={styles.page}>
        <div className={styles.card}>
          <div className={`${styles.state} ${styles.stateOk}`}>
            <i className="fas fa-check-circle" aria-hidden />
            <h1>Rahmat, anketangiz qabul qilindi!</h1>
            <p>
              «{vacancy.title}» vakansiyasi bo‘yicha arizangiz {career.company} HR bo‘limiga yuborildi. Tez orada siz
              bilan bog‘lanishadi.
            </p>
            {tgLink ? (
              <a className={styles.tgBtn} href={tgLink} target="_blank" rel="noreferrer">
                <i className="fab fa-telegram-plane" aria-hidden /> Natijani Telegramda olish
              </a>
            ) : null}
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <span className={styles.company}>{career.company}</span>
        <h1>{vacancy ? vacancy.title : 'Ochiq vakansiyalar'}</h1>
        {vacancy?.position ? <p>{vacancy.position}</p> : null}
        {!vacancy ? <p>O‘zingizga mos vakansiyani tanlang va qisqa anketani to‘ldiring.</p> : null}
      </header>

      {career.vacancyClosed ? (
        <div className={styles.notice}>Bu vakansiya yopilgan. Quyidagi boshqa vakansiyalarni ko‘rib chiqing.</div>
      ) : null}

      {!vacancy ? (
        career.vacancies.length ? (
          <div className={styles.list}>
            {career.vacancies.map((v) => (
              <button key={v.id} type="button" className={styles.vacancy} onClick={() => setSelectedId(v.id)}>
                <span className={styles.vacTitle}>{v.title}</span>
                <span className={styles.vacMeta}>
                  {[v.division, v.position, salary(v)].filter(Boolean).join(' · ') || 'Batafsil'}
                </span>
                <i className="fas fa-chevron-right" aria-hidden />
              </button>
            ))}
          </div>
        ) : (
          <div className={styles.card}>
            <div className={styles.state}>
              <i className="fas fa-door-closed" aria-hidden />
              <h1>Hozircha ochiq vakansiyalar yo‘q</h1>
              <p>Keyinroq qayta tashrif buyuring.</p>
            </div>
          </div>
        )
      ) : (
        <div className={styles.layout}>
          <section className={`${styles.card} ${styles.aside}`}>
            {career.vacancies.length > 1 ? (
              <button type="button" className={styles.back} onClick={() => setSelectedId(null)}>
                <i className="fas fa-arrow-left" aria-hidden /> Barcha vakansiyalar
              </button>
            ) : null}
            <div className={styles.facts}>
              {vacancy.division ? (
                <span>
                  <i className="fas fa-building" aria-hidden /> {vacancy.division}
                </span>
              ) : null}
              {salary(vacancy) ? (
                <span>
                  <i className="fas fa-wallet" aria-hidden /> {salary(vacancy)}
                </span>
              ) : null}
              {vacancy.headcount > 1 ? (
                <span>
                  <i className="fas fa-users" aria-hidden /> {vacancy.headcount} ta o‘rin
                </span>
              ) : null}
            </div>
            {vacancy.description ? (
              <>
                <h2 className={styles.h2}>Ish haqida</h2>
                <p className={styles.text}>{vacancy.description}</p>
              </>
            ) : null}
            {vacancy.requirements ? (
              <>
                <h2 className={styles.h2}>Talablar</h2>
                <p className={styles.text}>{vacancy.requirements}</p>
              </>
            ) : null}
          </section>

          <div className={styles.formCol}>
            {tgLink ? (
              <a className={styles.tgCard} href={tgLink} target="_blank" rel="noreferrer">
                <i className="fab fa-telegram-plane" aria-hidden />
                <span>
                  <b>Telegram orqali to‘ldirish</b>
                  <small>Anketani bot savollariga javob berib yuboring</small>
                </span>
                <i className="fas fa-chevron-right" aria-hidden />
              </a>
            ) : null}

            <form className={styles.card} onSubmit={(e) => void submit(e)} noValidate>
              <div className={styles.formHead}>
                <h2 className={styles.h2}>Anketa</h2>
                <span className={styles.progress}>
                  {requiredDone} / {requiredTotal} majburiy javob
                </span>
              </div>
              <label className={styles.field}>
                <span>
                  Familiya va ism <em>*</em>
                </span>
                <input
                  value={fullName}
                  autoComplete="name"
                  maxLength={200}
                  placeholder="Karimov Ali"
                  onChange={(e) => setFullName(e.target.value)}
                />
              </label>
              <label className={styles.field}>
                <span>
                  Telefon raqami <em>*</em>
                </span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={phone}
                  autoComplete="tel"
                  maxLength={17}
                  placeholder="+998 90 123 45 67"
                  onChange={(e) => setPhone(formatUzPhone(e.target.value))}
                />
                <small className={styles.hint}>Raqam +998 bilan yoziladi</small>
              </label>
              {vacancy.questions.map((q) => {
                const options = q.type === 'yesno' ? YES_NO : q.type === 'choice' ? q.options ?? [] : null;
                const Wrap = options ? 'div' : 'label';
                return (
                  <Wrap key={q.id} className={styles.field}>
                    <span>
                      {q.label} {q.required ? <em>*</em> : null}
                    </span>
                    {options ? (
                      <div className={styles.options} role="group" aria-label={q.label}>
                        {options.map((o) => (
                          <button
                            key={o}
                            type="button"
                            aria-pressed={answers[q.id] === o}
                            className={answers[q.id] === o ? styles.optionActive : styles.option}
                            onClick={() => setAnswers((a) => ({ ...a, [q.id]: o }))}
                          >
                            {answers[q.id] === o ? <i className="fas fa-check" aria-hidden /> : null}
                            {o}
                          </button>
                        ))}
                      </div>
                    ) : q.type === 'textarea' ? (
                      <textarea
                        value={answers[q.id] ?? ''}
                        maxLength={2000}
                        onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                      />
                    ) : (
                      <input
                        inputMode={q.type === 'number' ? 'numeric' : undefined}
                        value={answers[q.id] ?? ''}
                        maxLength={q.type === 'number' ? 10 : 500}
                        onChange={(e) =>
                          setAnswers((a) => ({
                            ...a,
                            [q.id]: q.type === 'number' ? e.target.value.replace(/[^\d.,]/g, '') : e.target.value,
                          }))
                        }
                      />
                    )}
                  </Wrap>
                );
              })}
              <input
                className={styles.hp}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                name="website"
              />
              {error ? <p className={styles.error}>{error}</p> : null}
              <div className={styles.actions}>
                <button type="submit" className={styles.submit} disabled={sending}>
                  {sending ? 'Yuborilmoqda…' : 'Anketani yuborish'}
                </button>
                <p className={styles.muted}>
                  Yuborish orqali siz ma’lumotlaringiz {career.company} tomonidan ishga qabul qilish maqsadida ishlatilishiga
                  rozilik bildirasiz.
                </p>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
