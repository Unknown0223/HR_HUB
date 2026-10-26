'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Presentation } from '@/lib/ai';
import rs from '../catalog/recruitment.module.css';
import ai from './ai.module.css';
import { exportPptx } from './pptx-export';
import { SlideView } from './SlideView';

function useDownload(p: Presentation) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await exportPptx(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сформировать файл');
    } finally {
      setBusy(false);
    }
  }, [p]);
  return { busy, error, download };
}

function Viewer({ p, start, onClose }: { p: Presentation; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const { busy, error, download } = useDownload(p);
  const n = p.slides.length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') setI((x) => Math.min(n - 1, x + 1));
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') setI((x) => Math.max(0, x - 1));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [n, onClose]);

  return createPortal(
    <div className={ai.viewer} role="dialog" aria-modal="true" aria-label={p.title}>
      <div className={ai.viewerBar}>
        <strong data-no-translate>{p.title}</strong>
        <span className={ai.viewerCount}>
          {i + 1} / {n}
        </span>
        <div className={ai.viewerActions}>
          <button type="button" className={`${rs.btnPrimary} ${rs.btnSm}`} onClick={() => void download()} disabled={busy}>
            <i className={`fas ${busy ? 'fa-spinner fa-spin' : 'fa-file-powerpoint'}`} aria-hidden /> Скачать PPTX
          </button>
          <button type="button" className={ai.viewerClose} onClick={onClose} aria-label="Закрыть">
            <i className="fas fa-times" aria-hidden />
          </button>
        </div>
      </div>
      {error ? <div className={ai.viewerError}>{error}</div> : null}
      <div className={ai.viewerStage}>
        <button type="button" className={ai.navBtn} onClick={() => setI((x) => Math.max(0, x - 1))} disabled={i === 0} aria-label="Назад">
          <i className="fas fa-chevron-left" aria-hidden />
        </button>
        <div className={ai.viewerSlide}>
          <SlideView slide={p.slides[i]} index={i} total={n} deckTitle={p.title} />
          {p.slides[i].notes ? (
            <div className={ai.viewerNotes} data-no-translate>
              {p.slides[i].notes}
            </div>
          ) : null}
        </div>
        <button type="button" className={ai.navBtn} onClick={() => setI((x) => Math.min(n - 1, x + 1))} disabled={i === n - 1} aria-label="Вперёд">
          <i className="fas fa-chevron-right" aria-hidden />
        </button>
      </div>
      <div className={ai.thumbs} data-no-translate>
        {p.slides.map((s, j) => (
          <button key={j} type="button" className={j === i ? ai.thumbActive : ai.thumb} onClick={() => setI(j)} title={s.title}>
            <span>{j + 1}</span>
            {s.title}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}

export function PresentationCard({ p }: { p: Presentation }) {
  const [open, setOpen] = useState<number | null>(null);
  const { busy, error, download } = useDownload(p);
  return (
    <div className={ai.deckCard}>
      <div className={ai.deckHead}>
        <div className={ai.deckIcon}>
          <i className="fas fa-file-powerpoint" aria-hidden />
        </div>
        <div className={ai.deckText}>
          <strong data-no-translate>{p.title}</strong>
          <span>
            {p.slides.length} слайдов
            {p.subtitle ? <span data-no-translate>{` · ${p.subtitle}`}</span> : null}
          </span>
        </div>
        <div className={ai.deckActions}>
          <button type="button" className={`${rs.btn} ${rs.btnSm}`} onClick={() => setOpen(0)}>
            <i className="fas fa-expand" aria-hidden /> Открыть
          </button>
          <button type="button" className={`${rs.btnPrimary} ${rs.btnSm}`} onClick={() => void download()} disabled={busy}>
            <i className={`fas ${busy ? 'fa-spinner fa-spin' : 'fa-download'}`} aria-hidden /> PPTX
          </button>
        </div>
      </div>
      {p.warnings?.length ? (
        <div className={ai.deckWarn}>
          <i className="fas fa-exclamation-triangle" aria-hidden /> {p.warnings.join(' · ')}
        </div>
      ) : null}
      {error ? <div className={ai.deckWarn}>{error}</div> : null}
      <div className={ai.deckStrip}>
        {p.slides.map((s, i) => (
          <button key={i} type="button" className={ai.miniSlide} onClick={() => setOpen(i)} title={s.title} data-no-translate>
            <div className={ai.miniInner}>
              <SlideView slide={s} index={i} total={p.slides.length} deckTitle={p.title} />
            </div>
          </button>
        ))}
      </div>
      {open !== null ? <Viewer p={p} start={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
