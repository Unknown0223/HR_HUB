import type { Presentation, Slide } from '@/lib/ai';
import { PALETTE } from '@/lib/ai';

const hex = (c: string) => c.replace('#', '').toUpperCase();
const COLORS = PALETTE.map(hex);
const INK = '0F172A';
const MUTED = '64748B';
const ACCENT = '1768F5';
const FONT = 'Calibri';

function fileName(title: string) {
  const base = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'presentation';
  return `${base}.pptx`;
}

/** Native PowerPoint charts and tables, so the deck stays editable after download. */
export async function exportPptx(p: Presentation) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = p.title;
  pptx.company = 'Worklyn';
  const W = 13.333;
  const total = p.slides.length;

  type PSlide = ReturnType<typeof pptx.addSlide>;
  const head = (s: PSlide, slide: Slide) => {
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.12, fill: { color: ACCENT } });
    s.addText(slide.title, { x: 0.5, y: 0.3, w: W - 1, h: 0.6, fontFace: FONT, fontSize: 26, bold: true, color: INK });
    if (slide.subtitle) {
      s.addText(slide.subtitle, { x: 0.5, y: 0.88, w: W - 1, h: 0.4, fontFace: FONT, fontSize: 14, color: MUTED });
    }
  };
  const foot = (s: PSlide, i: number) => {
    s.addText(p.title, { x: 0.5, y: 7.05, w: 9, h: 0.3, fontFace: FONT, fontSize: 10, color: MUTED });
    s.addText(`${i + 1} / ${total}`, { x: W - 1.5, y: 7.05, w: 1, h: 0.3, fontFace: FONT, fontSize: 10, color: MUTED, align: 'right' });
  };

  p.slides.forEach((slide, i) => {
    const s = pptx.addSlide();
    if (slide.notes) s.addNotes(slide.notes);

    if (slide.type === 'title') {
      s.background = { color: '0B1F4D' };
      s.addText('Worklyn · AI-ассистент', { x: 0.8, y: 1.2, w: 8, h: 0.4, fontFace: FONT, fontSize: 14, color: '93C5FD' });
      s.addText(slide.title, { x: 0.8, y: 1.9, w: W - 1.6, h: 1.6, fontFace: FONT, fontSize: 40, bold: true, color: 'FFFFFF', valign: 'top' });
      if (slide.subtitle) {
        s.addText(slide.subtitle, { x: 0.8, y: 3.6, w: W - 1.6, h: 0.6, fontFace: FONT, fontSize: 18, color: 'CBD5E1' });
      }
      if (slide.bullets?.length) {
        s.addText(
          slide.bullets.map((b) => ({ text: b, options: { bullet: true } })),
          { x: 0.8, y: 4.4, w: W - 1.6, h: 2.2, fontFace: FONT, fontSize: 16, color: 'E2E8F0', valign: 'top' },
        );
      }
      return;
    }

    head(s, slide);
    const top = slide.subtitle ? 1.45 : 1.15;
    const bulletsBelow = slide.type !== 'bullets' && slide.bullets?.length;
    const bodyH = (bulletsBelow ? 5.0 : 5.75) - (top - 1.15);

    if (slide.type === 'kpis' && slide.kpis) {
      const n = slide.kpis.length;
      const cols = n <= 3 ? n : n === 4 ? 2 : 3;
      const rows = Math.ceil(n / cols);
      const gap = 0.3;
      const cw = (W - 1 - gap * (cols - 1)) / cols;
      const ch = Math.min(2.2, (bodyH - gap * (rows - 1)) / rows);
      slide.kpis.forEach((k, j) => {
        const x = 0.5 + (j % cols) * (cw + gap);
        const y = top + 0.2 + Math.floor(j / cols) * (ch + gap);
        const color = COLORS[j % COLORS.length];
        s.addShape(pptx.ShapeType.roundRect, { x, y, w: cw, h: ch, fill: { color: 'F8FAFC' }, line: { color: 'E2E8F0' }, rectRadius: 0.12 });
        s.addShape(pptx.ShapeType.rect, { x, y: y + 0.15, w: 0.08, h: ch - 0.3, fill: { color } });
        s.addText(k.value, { x: x + 0.3, y: y + 0.2, w: cw - 0.5, h: ch * 0.5, fontFace: FONT, fontSize: 34, bold: true, color });
        s.addText(k.label, { x: x + 0.3, y: y + ch * 0.55, w: cw - 0.5, h: 0.45, fontFace: FONT, fontSize: 15, color: INK });
        if (k.hint) s.addText(k.hint, { x: x + 0.3, y: y + ch * 0.55 + 0.4, w: cw - 0.5, h: 0.35, fontFace: FONT, fontSize: 11, color: MUTED });
      });
    }

    if (slide.type === 'chart' && slide.chart) {
      const c = slide.chart;
      const data = c.series.map((se) => ({ name: se.name, labels: c.labels, values: se.values }));
      const type =
        c.kind === 'line'
          ? pptx.ChartType.line
          : c.kind === 'pie'
            ? pptx.ChartType.pie
            : c.kind === 'doughnut'
              ? pptx.ChartType.doughnut
              : pptx.ChartType.bar;
      const pieLike = c.kind === 'pie' || c.kind === 'doughnut';
      s.addChart(type, data, {
        x: 0.5,
        y: top + 0.1,
        w: W - 1,
        h: bodyH,
        barDir: c.kind === 'bar' ? 'bar' : 'col',
        chartColors: COLORS,
        showLegend: pieLike || c.series.length > 1,
        legendPos: pieLike ? 'r' : 'b',
        legendFontSize: 12,
        showValue: !pieLike,
        showPercent: pieLike,
        dataLabelFontSize: 11,
        catAxisLabelFontSize: 12,
        valAxisLabelFontSize: 11,
        lineDataSymbolSize: 8,
        ...(c.unit ? { valAxisTitle: c.unit, showValAxisTitle: !pieLike } : {}),
      });
    }

    if (slide.type === 'table' && slide.table) {
      const t = slide.table;
      const header = t.columns.map((col) => ({
        text: col,
        options: { bold: true, color: 'FFFFFF', fill: { color: ACCENT } },
      }));
      const body = t.rows.map((r, ri) =>
        r.map((cell) => ({
          text: typeof cell === 'number' ? cell.toLocaleString('ru-RU') : String(cell),
          options: {
            align: typeof cell === 'number' ? ('right' as const) : ('left' as const),
            fill: { color: ri % 2 ? 'F8FAFC' : 'FFFFFF' },
          },
        })),
      );
      s.addTable([header, ...body], {
        x: 0.5,
        y: top + 0.1,
        w: W - 1,
        fontFace: FONT,
        fontSize: t.rows.length > 15 ? 10 : 12,
        color: INK,
        border: { type: 'solid', pt: 0.5, color: 'E2E8F0' },
        autoPage: true,
        autoPageRepeatHeader: true,
      });
    }

    if (slide.bullets?.length) {
      const y = slide.type === 'bullets' ? top + 0.2 : 6.25;
      const h = slide.type === 'bullets' ? 5.4 : 0.75;
      s.addText(
        slide.bullets.map((b) => ({ text: b, options: { bullet: true, breakLine: true } })),
        {
          x: 0.6,
          y,
          w: W - 1.2,
          h,
          fontFace: FONT,
          fontSize: slide.type === 'bullets' ? 20 : 13,
          color: INK,
          valign: 'top',
          paraSpaceAfter: slide.type === 'bullets' ? 10 : 2,
        },
      );
    }
    foot(s, i);
  });

  await pptx.writeFile({ fileName: fileName(p.title) });
}
