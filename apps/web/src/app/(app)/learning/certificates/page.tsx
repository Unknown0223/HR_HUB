'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch, getSession } from '@/lib/api';
import {
  certificateColor,
  certificatePreview,
  filterIssuedCertificates,
  formatCertificateDate,
  formatCertificateScore,
} from '@/lib/learning-certificate-view';
import { learningFileSrc, openLearningPdf, uploadLearningFile } from '@/lib/learning-api';
import { canMutateLearning } from '@/lib/role-access';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import ls from '../learning.module.css';
import { FilePick } from '../FilePick';

type CertSettings = {
  title: string;
  subtitle: string;
  intro: string;
  nameCourseText: string;
  organization: string;
  leftSignature: string;
  rightSignature: string;
  topRightNote: string | null;
  showAverageScore: boolean;
  scoreLabel: string;
  showCertificateNumber: boolean;
  numberPrefix: string;
  colors: { primary?: string; accent?: string; background?: string } | null;
  logoKey: string | null;
  logoUrl: string | null;
};

type IssuedRow = {
  id: string;
  employeeName: string;
  courseTitle: string;
  certificateNumber: string;
  issuedAt: string;
  scorePercent: number | null;
};

const DEFAULT_PRIMARY = '#1a365d';
const DEFAULT_ACCENT = '#2b6cb0';
const DEFAULT_BACKGROUND = '#ffffff';

function hexColor(value: string, fallback: string) {
  return /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim() : fallback;
}

function CertificatesInner() {
  const canWrite = canMutateLearning(getSession()?.user?.role);
  const [form, setForm] = useState<CertSettings | null>(null);
  const [issued, setIssued] = useState<IssuedRow[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [settings, list] = await Promise.all([
        apiFetch<CertSettings>('/api/learning/certificate-settings'),
        apiFetch<{ certificates: IssuedRow[] }>('/api/learning/certificates'),
      ]);
      setForm(settings);
      setIssued(list.certificates);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => filterIssuedCertificates(issued, query), [issued, query]);

  const save = async () => {
    if (!form || !canWrite) return;
    setSaving(true);
    setError('');
    try {
      setForm(
        await apiFetch<CertSettings>('/api/learning/certificate-settings', {
          method: 'PUT',
          body: JSON.stringify(form),
        }),
      );
      setInfo('Настройки сохранены');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  };

  const testPdf = async () => {
    try {
      await openLearningPdf('/api/learning/certificate-settings/test-pdf', 'POST');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка PDF');
    }
  };

  const logoUpload = async (file: File) => {
    if (!form || !canWrite) return;
    try {
      const { key } = await uploadLearningFile(file, 'material');
      setForm({ ...form, logoKey: key, logoUrl: null });
      setInfo('Логотип загружен. Нажмите «Сохранить».');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка логотипа');
    }
  };

  if (!form) {
    return (
      <div className={`${shared.pageShell} ${ls.learnSurface}`}>
        <PageSubnav />
        {error ? <p className={shared.formError}>{error}</p> : <p className={ls.hint}>Загрузка…</p>}
      </div>
    );
  }

  const logoSrc = form.logoKey ? learningFileSrc(form.logoKey, 'admin') : form.logoUrl;
  const preview = certificatePreview(form);

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <h1>Настройки сертификата</h1>
          <p>Шаблон PDF-сертификата, который выдаётся после завершения курса.</p>
        </div>
        <div className={ls.learnActions}>
          <button type="button" className={rs.btn} onClick={() => void testPdf()}>
            Тестовый PDF
          </button>
          {canWrite ? (
            <button type="button" className={rs.btnPrimary} disabled={saving} onClick={() => void save()}>
              Сохранить
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className={shared.formError}>{error}</p> : null}
      {info ? <p className={shared.formHint}>{info}</p> : null}

      <div className={ls.certLayout}>
        <div className={ls.certForms}>
          <section className={ls.panel}>
            <h2>Содержание</h2>
            <div className={ls.fieldGrid}>
              <Field label="Заголовок" disabled={!canWrite} value={form.title} onChange={(title) => setForm({ ...form, title })} />
              <Field label="Подзаголовок" disabled={!canWrite} value={form.subtitle} onChange={(subtitle) => setForm({ ...form, subtitle })} />
              <Field label="Вступительный текст" disabled={!canWrite} value={form.intro} multiline onChange={(intro) => setForm({ ...form, intro })} />
              <Field
                label="Текст между именем и курсом"
                disabled={!canWrite}
                value={form.nameCourseText}
                onChange={(nameCourseText) => setForm({ ...form, nameCourseText })}
              />
              <Field label="Организация" disabled={!canWrite} value={form.organization} onChange={(organization) => setForm({ ...form, organization })} />
              <div className={ls.fieldGridTwo}>
                <Field label="Подпись слева" disabled={!canWrite} value={form.leftSignature} onChange={(leftSignature) => setForm({ ...form, leftSignature })} />
                <Field label="Подпись справа" disabled={!canWrite} value={form.rightSignature} onChange={(rightSignature) => setForm({ ...form, rightSignature })} />
              </div>
              <Field
                label="Примечание справа сверху"
                disabled={!canWrite}
                value={form.topRightNote ?? ''}
                multiline
                onChange={(topRightNote) => setForm({ ...form, topRightNote })}
              />
              <label className={ls.publishRow}>
                <input
                  type="checkbox"
                  disabled={!canWrite}
                  checked={form.showAverageScore}
                  onChange={(e) => setForm({ ...form, showAverageScore: e.target.checked })}
                />
                Показывать средний балл
              </label>
              <Field label="Подпись к баллу" disabled={!canWrite} value={form.scoreLabel} onChange={(scoreLabel) => setForm({ ...form, scoreLabel })} />
              <label className={ls.publishRow}>
                <input
                  type="checkbox"
                  disabled={!canWrite}
                  checked={form.showCertificateNumber}
                  onChange={(e) => setForm({ ...form, showCertificateNumber: e.target.checked })}
                />
                Показывать номер сертификата
              </label>
              <Field label="Префикс номера" disabled={!canWrite} value={form.numberPrefix} onChange={(numberPrefix) => setForm({ ...form, numberPrefix })} />
            </div>
          </section>
        </div>

        <div className={ls.certSide}>
          <section className={ls.panel}>
            <h2>Стиль</h2>
            <div className={ls.certColors}>
              <ColorField
                label="Основной цвет"
                disabled={!canWrite}
                value={certificateColor(form.colors, 'primary', DEFAULT_PRIMARY)}
                fallback={DEFAULT_PRIMARY}
                onChange={(primary) => setForm({ ...form, colors: { ...(form.colors ?? {}), primary } })}
              />
              <ColorField
                label="Дополнительный цвет"
                disabled={!canWrite}
                value={certificateColor(form.colors, 'accent', DEFAULT_ACCENT)}
                fallback={DEFAULT_ACCENT}
                onChange={(accent) => setForm({ ...form, colors: { ...(form.colors ?? {}), accent } })}
              />
              <ColorField
                label="Фон листа"
                disabled={!canWrite}
                value={certificateColor(form.colors, 'background', DEFAULT_BACKGROUND)}
                fallback={DEFAULT_BACKGROUND}
                onChange={(background) => setForm({ ...form, colors: { ...(form.colors ?? {}), background } })}
              />
            </div>
            <Field
              label="URL логотипа"
              disabled={!canWrite}
              value={form.logoUrl ?? ''}
              onChange={(logoUrl) => setForm({ ...form, logoUrl: logoUrl || null })}
            />
            {canWrite ? (
              <div className={ls.certLogoPick}>
                <span>Логотип PNG или JPG</span>
                <FilePick accept="image/png,image/jpeg" label="Выберите PNG/JPG" onFile={(file) => void logoUpload(file)} />
              </div>
            ) : null}
          </section>

          <section className={ls.panel}>
            <h2>Предпросмотр</h2>
            <div
              className={ls.certSheet}
              style={{
                background: preview.background,
                borderColor: preview.primary,
                color: '#1e293b',
              }}
            >
              {logoSrc ? <img src={logoSrc} alt="" className={ls.certLogo} /> : null}
              {preview.topRightNote ? <p className={ls.certNote}>{preview.topRightNote}</p> : null}
              <h3 style={{ color: preview.primary }}>{preview.title}</h3>
              <p className={ls.certSubtitle}>{preview.subtitle}</p>
              <p>{preview.intro}</p>
              <p className={ls.certName} style={{ color: preview.accent }}>
                {preview.employeeName}
              </p>
              <p>{preview.nameCourseText}</p>
              <p className={ls.certCourse} style={{ color: preview.primary }}>
                {preview.courseTitle}
              </p>
              {preview.scoreLine ? <p>{preview.scoreLine}</p> : null}
              {preview.organization ? <p>{preview.organization}</p> : null}
              <p className={ls.hint}>{formatCertificateDate(new Date())}</p>
              <div className={ls.certSigns}>
                <span>{preview.leftSignature || 'Подпись слева'}</span>
                <span>{preview.rightSignature || 'Подпись справа'}</span>
              </div>
              {preview.number ? <p className={ls.certNumber}>№ {preview.number}</p> : null}
            </div>
            <p className={ls.hint}>Превью. Итоговый PDF — A4, альбомная ориентация.</p>
          </section>
        </div>
      </div>

      <section className={ls.progressPanel}>
        <div className={ls.certIssuedHead}>
          <h2>Выданные сертификаты</h2>
          <input
            type="search"
            placeholder="Поиск по сотруднику, курсу или номеру"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Поиск сертификата"
          />
        </div>
        <div className={ls.progressTableWrap}>
          <table className={ls.progressTable}>
            <thead>
              <tr>
                <th>Сотрудник</th>
                <th>Курс</th>
                <th>Номер</th>
                <th>Дата</th>
                <th>Балл</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {issued.length === 0 ? (
                <tr>
                  <td colSpan={6} className={ls.progressEmpty}>
                    Нет выданных сертификатов
                  </td>
                </tr>
              ) : null}
              {issued.length > 0 && visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className={ls.progressEmpty}>
                    Ничего не найдено
                  </td>
                </tr>
              ) : null}
              {visible.map((row) => (
                <tr key={row.id}>
                  <td>{row.employeeName}</td>
                  <td>{row.courseTitle}</td>
                  <td>{row.certificateNumber}</td>
                  <td>{formatCertificateDate(row.issuedAt)}</td>
                  <td>{formatCertificateScore(row.scorePercent)}</td>
                  <td>
                    <button
                      type="button"
                      className={rs.btn}
                      onClick={() => void openLearningPdf(`/api/learning/certificates/${row.id}/pdf`)}
                    >
                      PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Field({
  label,
  value,
  disabled,
  multiline,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  multiline?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className={ls.certField}>
      <span>{label}</span>
      {multiline ? (
        <textarea disabled={disabled} rows={2} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

function ColorField({
  label,
  value,
  fallback,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  fallback: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className={ls.certField}>
      <span>{label}</span>
      <span className={ls.colorField}>
        <input
          type="color"
          disabled={disabled}
          value={hexColor(value, fallback)}
          onChange={(e) => onChange(e.target.value)}
        />
        <input disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} />
      </span>
    </label>
  );
}

export default function LearningCertificatesPage() {
  return (
    <Suspense>
      <CertificatesInner />
    </Suspense>
  );
}
