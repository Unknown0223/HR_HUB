import { assistantMarkState, type AssistantMarkState } from '@/lib/assistant-mark';
import styles from './assistant-mark.module.css';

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
  return (
    <span className={`${styles.mark} ${styles[motion]} ${styles[tone]} ${className ?? ''}`} aria-hidden>
      <svg viewBox="0 0 64 64" className={styles.svg}>
        <circle className={styles.body} cx="32" cy="33" r="26" />
        <g className={styles.eyes}>
          <g transform="rotate(-18 33 26)">
            <rect className={styles.eye} x="29" y="16" width="8" height="18" rx="4" />
          </g>
          <g transform="rotate(-18 47 26)">
            <rect className={`${styles.eye} ${styles.eyeRight}`} x="43" y="16" width="8" height="18" rx="4" />
          </g>
        </g>
      </svg>
      <span className={styles.orbit} />
    </span>
  );
}
