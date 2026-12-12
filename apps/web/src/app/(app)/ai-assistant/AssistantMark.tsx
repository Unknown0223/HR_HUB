'use client';

import { useEffect, useRef, useState } from 'react';
import { assistantEyeLook, assistantIdleGlance, assistantMarkState, type AssistantMarkState } from '@/lib/assistant-mark';
import styles from './assistant-mark.module.css';

const REST = { x: 0, y: 0, looking: false };

export function AssistantMark({
  state,
  pending,
  waiting,
  failed,
  done,
  tone = 'blue',
  className,
}: {
  state?: AssistantMarkState;
  pending?: boolean;
  waiting?: boolean;
  failed?: boolean;
  done?: boolean;
  tone?: 'blue' | 'light' | 'ink';
  className?: string;
}) {
  const motion = state ?? assistantMarkState({ pending, waiting, failed, done });
  const ref = useRef<HTMLSpanElement>(null);
  const [pointer, setPointer] = useState(REST);
  const [glance, setGlance] = useState(assistantIdleGlance(0));
  const [shut, setShut] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = ref.current?.getBoundingClientRect();
        if (!box || box.width === 0) return;
        const next = assistantEyeLook({
          centerX: box.left + box.width / 2,
          centerY: box.top + box.height / 2,
          pointerX: event.clientX,
          pointerY: event.clientY,
          radius: Math.max(88, box.width * 3.2),
        });
        setPointer((prev) =>
          prev.looking === next.looking && Math.abs(prev.x - next.x) < 0.02 && Math.abs(prev.y - next.y) < 0.02
            ? prev
            : next,
        );
      });
    };
    const onLeave = () => setPointer(REST);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let step = Math.floor(Math.random() * 5);
    let glanceTimer = 0;
    let blinkTimer = 0;
    let openTimer = 0;
    const glanceStep = () => {
      step += 1;
      setGlance(assistantIdleGlance(step));
      glanceTimer = window.setTimeout(glanceStep, 2400 + Math.random() * 1600);
    };
    const blinkStep = () => {
      setShut(true);
      openTimer = window.setTimeout(() => setShut(false), 180);
      blinkTimer = window.setTimeout(blinkStep, 3200 + Math.random() * 2200);
    };
    glanceTimer = window.setTimeout(glanceStep, 1600 + Math.random() * 1000);
    blinkTimer = window.setTimeout(blinkStep, 1800 + Math.random() * 1400);
    return () => {
      window.clearTimeout(glanceTimer);
      window.clearTimeout(blinkTimer);
      window.clearTimeout(openTimer);
    };
  }, []);

  const look = pointer.looking ? pointer : glance;
  return (
    <span
      ref={ref}
      className={`${styles.mark} ${styles[motion]} ${styles[tone]} ${pointer.looking ? styles.looking : ''} ${shut ? styles.shut : ''} ${className ?? ''}`}
      aria-hidden
    >
      <svg viewBox="0 0 64 64" className={styles.svg}>
        <circle className={styles.body} cx="32" cy="33" r="26" />
        <g className={styles.gaze} style={{ transform: `translate(${look.x * 0.12}em, ${look.y * 0.12}em)` }}>
          <g className={styles.eyes}>
            <g transform="rotate(-20 31 26)">
              <rect className={styles.eye} x="27.4" y="20" width="7.4" height="12.2" rx="3.7" />
            </g>
            <g transform="rotate(-20 45 26)">
              <rect className={`${styles.eye} ${styles.eyeRight}`} x="41.2" y="20" width="7.4" height="12.2" rx="3.7" />
            </g>
          </g>
        </g>
      </svg>
      <span className={styles.orbit} />
    </span>
  );
}
