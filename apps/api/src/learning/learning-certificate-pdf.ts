import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';

export type CertificatePdfInput = {
  title: string;
  subtitle: string;
  intro: string;
  nameCourseText: string;
  organization: string;
  leftSignature: string;
  rightSignature: string;
  topRightNote?: string | null;
  showAverageScore: boolean;
  scoreLabel: string;
  showCertificateNumber: boolean;
  certificateNumber?: string | null;
  employeeName: string;
  courseTitle: string;
  issuedAt: Date;
  /** Null when the course has no test questions — score line stays hidden. */
  scorePercent: number | null;
  colors?: unknown;
  logoBuffer?: Buffer | null;
};

const CERT_FONT_NAME = 'CertificateBody';

const FONT_CANDIDATES = [
  path.join(__dirname, '..', '..', 'assets', 'fonts', 'arial.ttf'),
  'C:\\Windows\\Fonts\\arial.ttf',
];

export function resolveCertificateFontPath(): string | null {
  for (const candidate of FONT_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * After atomic counter allocation, `next_number` in the DB is bumped first.
 * Initial insert stores 2 (first issued sequence is 1); each conflict increment adds 1.
 */
export function issuedSequenceFromCounterNextNumber(nextNumberAfterAllocation: number): number {
  return nextNumberAfterAllocation - 1;
}

export function nextCertificateNumber(prefix: string, sequence: number): string {
  return `${prefix}${sequence}`;
}

export function certificateAlreadyIssued(existing: boolean): boolean {
  return existing;
}

export function certificatePdfColor(colors: unknown, key: string, fallback: string): string {
  if (colors && typeof colors === 'object' && !Array.isArray(colors)) {
    const value = (colors as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) {
      return value;
    }
  }
  return fallback;
}

function pickColor(colors: unknown, key: string, fallback: string): string {
  return certificatePdfColor(colors, key, fallback);
}

function formatIssueDate(date: Date): string {
  const d = date.getUTCDate().toString().padStart(2, '0');
  const m = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  const y = date.getUTCFullYear();
  return `${d}.${m}.${y}`;
}

function useCertificateFont(doc: InstanceType<typeof PDFDocument>): void {
  const fontPath = resolveCertificateFontPath();
  if (!fontPath) {
    throw new Error('Certificate Cyrillic font not found');
  }
  doc.registerFont(CERT_FONT_NAME, fontPath);
  doc.font(CERT_FONT_NAME);
}

export function renderCertificatePdf(input: CertificatePdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer | Uint8Array) =>
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
    );
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    try {
      useCertificateFont(doc);
    } catch (err) {
      reject(err);
      return;
    }

    const primary = pickColor(input.colors, 'primary', '#1a365d');
    const accent = pickColor(input.colors, 'accent', '#2b6cb0');
    const background = pickColor(input.colors, 'background', '#ffffff');

    doc.rect(0, 0, doc.page.width, doc.page.height).fill(background);

    if (input.logoBuffer && input.logoBuffer.length > 0) {
      try {
        doc.image(input.logoBuffer, doc.page.width - 48 - 80, 36, { width: 80 });
      } catch {
        /* ignore bad logo bytes */
      }
    }

    if (input.topRightNote) {
      doc
        .fontSize(9)
        .fillColor('#4a5568')
        .text(input.topRightNote, 48, 40, { width: doc.page.width - 96, align: 'right' });
    }

    doc.y = 72;
    doc.fillColor(primary);
    if (input.title) {
      doc.fontSize(28).text(input.title, { align: 'center' });
    }
    if (input.subtitle) {
      doc.moveDown(0.3).fontSize(14).fillColor('#4a5568').text(input.subtitle, { align: 'center' });
    }

    doc.moveDown(1.2).fillColor('#2d3748').fontSize(12);
    if (input.intro) {
      doc.text(input.intro, { align: 'center' });
      doc.moveDown(0.5);
    }

    doc.fontSize(22).fillColor(accent).text(input.employeeName, { align: 'center' });
    doc.moveDown(0.4).fontSize(12).fillColor('#2d3748');

    const middle = input.nameCourseText?.trim() || '';
    if (middle) {
      doc.text(middle, { align: 'center' });
      doc.moveDown(0.3);
    }
    doc.fontSize(18).fillColor(primary).text(input.courseTitle, { align: 'center' });

    const showScore =
      input.showAverageScore &&
      input.scorePercent !== null &&
      input.scoreLabel.trim().length > 0;
    if (showScore) {
      doc
        .moveDown(0.8)
        .fontSize(12)
        .fillColor('#2d3748')
        .text(`${input.scoreLabel}: ${input.scorePercent}%`, { align: 'center' });
    }

    if (input.organization) {
      doc.moveDown(0.6).fontSize(11).text(input.organization, { align: 'center' });
    }

    doc.moveDown(0.4).fontSize(10).fillColor('#718096').text(formatIssueDate(input.issuedAt), {
      align: 'center',
    });

    if (input.showCertificateNumber && input.certificateNumber) {
      doc
        .fontSize(9)
        .fillColor('#718096')
        .text(input.certificateNumber, 48, doc.page.height - 56, {
          width: doc.page.width - 96,
          align: 'center',
        });
    }

    const sigY = doc.page.height - 100;
    doc.fontSize(10).fillColor('#2d3748');
    if (input.leftSignature) {
      doc.text(input.leftSignature, 72, sigY, { width: 200, align: 'center' });
    }
    if (input.rightSignature) {
      doc.text(input.rightSignature, doc.page.width - 272, sigY, { width: 200, align: 'center' });
    }

    doc.end();
  });
}