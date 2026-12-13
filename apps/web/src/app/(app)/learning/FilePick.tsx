'use client';

import ls from './learning.module.css';

export function FilePick({
  accept,
  disabled,
  label,
  fileName,
  onFile,
}: {
  accept?: string;
  disabled?: boolean;
  label: string;
  fileName?: string | null;
  onFile: (file: File) => void;
}) {
  return (
    <label className={ls.filePick}>
      <strong>Выбрать файл</strong>
      <span>{fileName || label}</span>
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = '';
        }}
      />
    </label>
  );
}
