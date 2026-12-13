export type CertificatePreviewInput = {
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
};

export type IssuedCertificateSearch = {
  employeeName?: string;
  courseTitle: string;
  certificateNumber: string;
};

const DEFAULT_PRIMARY = '#1a365d';
const DEFAULT_ACCENT = '#2b6cb0';
const DEFAULT_BACKGROUND = '#ffffff';

export function certificateColor(
  colors: CertificatePreviewInput['colors'],
  key: 'primary' | 'accent' | 'background',
  fallback: string,
): string {
  const value = colors?.[key];
  return value && value.trim() ? value.trim() : fallback;
}

export function certificatePreview(input: CertificatePreviewInput) {
  const scoreLabel = input.scoreLabel.trim();
  return {
    title: input.title.trim() || 'Заголовок',
    subtitle: input.subtitle.trim() || 'Подзаголовок',
    intro: input.intro.trim() || 'Настоящим подтверждается, что',
    employeeName: 'Иванов Иван Иванович',
    nameCourseText: input.nameCourseText.trim() || 'успешно прошёл(ла) обучение по курсу',
    courseTitle: '«Пример курса»',
    organization: input.organization.trim(),
    leftSignature: input.leftSignature.trim(),
    rightSignature: input.rightSignature.trim(),
    topRightNote: input.topRightNote?.trim() || '',
    scoreLine:
      input.showAverageScore && scoreLabel ? `${scoreLabel}: 92%` : null,
    number: input.showCertificateNumber ? `${input.numberPrefix}1001` : null,
    primary: certificateColor(input.colors, 'primary', DEFAULT_PRIMARY),
    accent: certificateColor(input.colors, 'accent', DEFAULT_ACCENT),
    background: certificateColor(input.colors, 'background', DEFAULT_BACKGROUND),
  };
}

export function filterIssuedCertificates<T extends IssuedCertificateSearch>(
  rows: T[],
  query: string,
): T[] {
  const needle = query.trim().toLocaleLowerCase('ru-RU');
  if (!needle) return rows;
  return rows.filter((row) =>
    [row.employeeName, row.courseTitle, row.certificateNumber]
      .filter((value): value is string => Boolean(value && value.trim()))
      .some((value) => value.toLocaleLowerCase('ru-RU').includes(needle)),
  );
}

export function formatCertificateScore(score: number | null): string {
  if (score == null) return '—';
  return `${Math.round(score)}%`;
}

export function formatCertificateDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('ru-RU');
}
