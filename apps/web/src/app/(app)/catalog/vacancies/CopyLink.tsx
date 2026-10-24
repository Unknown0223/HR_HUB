'use client';

import { useState } from 'react';
import styles from '../recruitment.module.css';

export function CopyLink({ url, icon, title }: { url: string; icon: string; title: string }) {
  const [copied, setCopied] = useState(false);
  if (!url) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Скопируйте ссылку', url);
    }
  };
  return (
    <span className={styles.linkBox} title={title}>
      <i className={icon} aria-hidden />
      <code>{url.replace(/^https?:\/\//, '')}</code>
      <button type="button" className={styles.iconBtn} title="Скопировать" onClick={() => void copy()}>
        <i className={copied ? 'fas fa-check' : 'far fa-copy'} aria-hidden />
      </button>
      <a className={styles.iconBtn} href={url} target="_blank" rel="noreferrer" title="Открыть">
        <i className="fas fa-external-link-alt" aria-hidden />
      </a>
    </span>
  );
}
