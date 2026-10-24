'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import { mediaSrc } from '@/lib/media';
import { fmtDateTimeTz, ymdToday } from '@/lib/tz';
import { PhotoThumb, usePhotoLightbox } from '@/components/PhotoLightbox';
import styles from './page.module.css';

type Mark = {
  id: string;
  occurredAt: string;
  markType: string;
  markTypeLabel: string;
  photoUrl?: string | null;
  employee?: {
    id: string;
    firstName: string;
    lastName: string;
    middleName?: string | null;
    position?: { name: string } | null;
    person?: { photoUrl?: string | null } | null;
    faceProfile?: { photoUrl?: string | null } | null;
  } | null;
};

const PAGE_SIZE = 500;

type MarksPage = { items: Mark[]; total: number };

function LatestInner() {
  const router = useRouter();
  const [rows, setRows] = useState<Mark[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const photos = usePhotoLightbox();

  async function load() {
    setError('');
    try {
      const day = ymdToday();
      const all: Mark[] = [];
      for (let page = 1; ; page++) {
        const res = await apiFetch<MarksPage>(
          `/api/attendance/marks?from=${day}&to=${day}&page=${page}&limit=${PAGE_SIZE}`,
        );
        const items = Array.isArray(res?.items) ? res.items : [];
        all.push(...items);
        if (items.length < PAGE_SIZE || page * PAGE_SIZE >= (res?.total ?? 0)) break;
      }
      setRows(all);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className={styles.wrap}>
      <PageSubnav groupKey="marks" titleOverride="Отметки за сегодня" />
      <div className={styles.toolbar}>
        <span className={styles.count}>
          Всего отметок за сегодня: <strong>{rows.length}</strong>
        </span>
        <button
          type="button"
          className={styles.btnGhost}
          onClick={() => router.push('/attendance/marks')}
        >
          Закрыть
        </button>
        <button type="button" className={styles.btnPrimary} onClick={() => void load()}>
          Обновить
        </button>
      </div>
      {error ? <p className={styles.error}>{error}</p> : null}
      <div className={styles.grid}>
        {rows.length === 0 ? (
          <p className={styles.empty}>{loaded ? 'Сегодня отметок нет' : 'Загрузка…'}</p>
        ) : (
          rows.map((m) => {
            const e = m.employee;
            const name = e
              ? [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ')
              : '—';
            const photo = mediaSrc(m.photoUrl);
            const slides = rows
              .flatMap((x) => {
                const pe = x.employee;
                const nm = pe
                  ? [pe.lastName, pe.firstName, pe.middleName].filter(Boolean).join(' ')
                  : '—';
                const markSrc = mediaSrc(x.photoUrl);
                const items: { src: string; caption: string }[] = [];
                if (markSrc) items.push({ src: markSrc, caption: `${nm} · отметка` });
                return items;
              });
            const idx = photo ? slides.findIndex((s) => s.src === photo) : -1;
            const badge =
              m.markType === 'in'
                ? styles.badgeIn
                : m.markType === 'out'
                  ? styles.badgeOut
                  : styles.badgeMark;
            return (
              <article key={m.id} className={styles.card}>
                {photo ? (
                  <PhotoThumb
                    src={photo}
                    alt=""
                    className={styles.photo}
                    lightbox={photos}
                    slides={slides}
                    index={idx < 0 ? 0 : idx}
                  />
                ) : (
                  <span className={styles.photoEmpty} />
                )}
                <h3>
                  {e?.id ? (
                    <Link href={`/employees/${e.id}?tab=attendance`}>{name}</Link>
                  ) : (
                    name
                  )}
                </h3>
                <p className={styles.pos}>{e?.position?.name || '—'}</p>
                <span className={badge}>{m.markTypeLabel}</span>
                <time>{fmtDateTimeTz(m.occurredAt)}</time>
              </article>
            );
          })
        )}
      </div>
      {photos.node}
    </div>
  );
}

export default function LatestMarksPage() {
  return (
    <Suspense fallback={<p>Загрузка…</p>}>
      <LatestInner />
    </Suspense>
  );
}
