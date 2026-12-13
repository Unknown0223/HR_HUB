'use client';

import { useEffect, useState } from 'react';
import { learningFileSrc } from '@/lib/learning-api';
import { slideTextsFromXml, stripUnsafeHtml, studyFileKind } from '@/lib/learning-study-file';
import ls from './learning.module.css';

type SheetPreview = { name: string; rows: string[][] };

export function StudyFileViewer({
  fileKey,
  fileName,
  contentType,
  surface,
}: {
  fileKey: string;
  fileName?: string | null;
  contentType?: string | null;
  surface: 'admin' | 'me';
}) {
  const src = learningFileSrc(fileKey, surface) ?? '';
  const kind = studyFileKind(fileName, contentType);
  const [html, setHtml] = useState('');
  const [text, setText] = useState('');
  const [sheets, setSheets] = useState<SheetPreview[]>([]);
  const [slides, setSlides] = useState<string[][]>([]);
  const [note, setNote] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!src || kind === 'image' || kind === 'pdf' || kind === 'video' || kind === 'file') return;
      try {
        const res = await fetch(src, { credentials: 'include' });
        if (!res.ok) throw new Error('Файл не открылся');
        const buffer = await res.arrayBuffer();
        if (cancelled) return;
        if (kind === 'text') {
          setText(new TextDecoder().decode(buffer));
          return;
        }
        if (kind === 'word' && (fileName ?? '').toLowerCase().endsWith('.docx')) {
          const mammoth = await import('mammoth');
          const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
          if (!cancelled) setHtml(stripUnsafeHtml(result.value));
          return;
        }
        if (kind === 'sheet' && !(fileName ?? '').toLowerCase().endsWith('.xls')) {
          if ((fileName ?? '').toLowerCase().endsWith('.csv') || (contentType ?? '').includes('csv')) {
            const raw = new TextDecoder().decode(buffer);
            const rows = raw
              .split(/\r?\n/)
              .filter((line) => line.trim())
              .slice(0, 80)
              .map((line) => line.split(/[;,]/).map((cell) => cell.trim()));
            if (!cancelled) setSheets([{ name: fileName || 'CSV', rows }]);
            return;
          }
          const ExcelJS = (await import('exceljs')).default;
          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(buffer);
          const next: SheetPreview[] = [];
          workbook.eachSheet((sheet) => {
            const rows: string[][] = [];
            sheet.eachRow({ includeEmpty: false }, (row) => {
              if (rows.length >= 80) return;
              const values = Array.isArray(row.values) ? row.values.slice(1) : [];
              rows.push(values.map((cell) => (cell == null ? '' : String(cell))));
            });
            next.push({ name: sheet.name, rows });
          });
          if (!cancelled) setSheets(next);
          return;
        }
        if (kind === 'slides' && (fileName ?? '').toLowerCase().endsWith('.pptx')) {
          const JSZip = (await import('jszip')).default;
          const zip = await JSZip.loadAsync(buffer);
          const names = Object.keys(zip.files)
            .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          const next: string[][] = [];
          for (const name of names) {
            const xml = await zip.files[name]?.async('string');
            next.push(slideTextsFromXml(xml ?? ''));
          }
          if (!cancelled) setSlides(next);
          return;
        }
        if (!cancelled) {
          setNote('Этот формат открывается скачиванием. Сохраните файл и изучите его.');
        }
      } catch {
        if (!cancelled) setNote('Предпросмотр не открылся. Файл можно скачать.');
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [contentType, fileName, kind, src]);

  return (
    <section className={ls.studyFile}>
      <div className={ls.studyFileHead}>
        <strong>{fileName || 'Файл'}</strong>
        <a href={src || '#'} target="_blank" rel="noreferrer">
          Скачать
        </a>
      </div>
      {kind === 'image' && src ? <img className={ls.studyImage} src={src} alt={fileName || ''} /> : null}
      {kind === 'video' && src ? <video className={ls.video} controls src={src} /> : null}
      {kind === 'pdf' && src ? (
        <iframe className={ls.pdfFrame} title={fileName || 'PDF'} src={src} />
      ) : null}
      {html ? <div className={ls.studyHtml} dangerouslySetInnerHTML={{ __html: html }} /> : null}
      {text ? <div className={ls.markdown}>{text}</div> : null}
      {sheets.map((sheet) => (
        <div key={sheet.name} className={ls.sheetWrap}>
          <p className={ls.hint}>{sheet.name}</p>
          <table className={ls.sheetTable}>
            <tbody>
              {sheet.rows.map((row, i) => (
                <tr key={`${sheet.name}-${i}`}>
                  {row.map((cell, j) => (
                    <td key={`${i}-${j}`}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {slides.map((slide, i) => (
        <article key={`slide-${i}`} className={ls.slideCard}>
          <p className={ls.hint}>Слайд {i + 1}</p>
          {slide.length ? slide.map((line, j) => <p key={`${i}-${j}`}>{line}</p>) : <p>На слайде нет текста</p>}
        </article>
      ))}
      {note ? <p className={ls.hint}>{note}</p> : null}
    </section>
  );
}
