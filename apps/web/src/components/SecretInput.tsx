'use client';

import { useRef, useState } from 'react';
import s from './secret-input.module.css';

type Props = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** A value is already stored on the server (it is never sent back to the browser). */
  stored?: boolean;
  disabled?: boolean;
  maxLength?: number;
};

/**
 * Write-only field for API keys, tokens and service passwords. Outside of typing the value lives
 * only in React state: the DOM shows a mask, so it can't be read by flipping the input type, and
 * with no password field the browser never offers to save it as a login.
 */
export function SecretInput({ value, onChange, placeholder, stored, disabled, maxLength }: Props) {
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  if (value && !editing) {
    return (
      <div className={s.row}>
        <input
          className={s.masked}
          value={`${'•'.repeat(12)}${value.length > 8 ? value.slice(-4) : ''}`}
          readOnly
          tabIndex={-1}
          aria-label="Значение введено"
        />
        <button
          type="button"
          className={s.btn}
          disabled={disabled}
          onClick={() => {
            onChange('');
            setEditing(true);
            requestAnimationFrame(() => ref.current?.focus());
          }}
        >
          Заменить
        </button>
      </div>
    );
  }
  return (
    <input
      ref={ref}
      type="text"
      name="secret-value"
      className={s.input}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onFocus={() => setEditing(true)}
      onBlur={() => {
        setEditing(false);
        if (value !== value.trim()) onChange(value.trim());
      }}
      onPaste={(e) => {
        e.preventDefault();
        const v = e.clipboardData.getData('text').trim();
        if (!v) return;
        onChange(v);
        setEditing(false);
        e.currentTarget.blur();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && value) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      placeholder={stored ? 'Сохранено — вставьте новое значение, чтобы заменить' : placeholder}
      disabled={disabled}
      maxLength={maxLength}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      data-1p-ignore
      data-lpignore="true"
      data-bwignore
      data-form-type="other"
    />
  );
}
