export type ChartKind = 'bar' | 'column' | 'line' | 'pie' | 'doughnut';

export type SlideChart = {
  kind: ChartKind;
  labels: string[];
  series: { name: string; values: number[] }[];
  unit?: string;
};

export type SlideType = 'title' | 'kpis' | 'bullets' | 'chart' | 'table';

export type Slide = {
  type: SlideType;
  title: string;
  subtitle?: string;
  bullets?: string[];
  kpis?: { label: string; value: string; hint?: string }[];
  chart?: SlideChart;
  table?: { columns: string[]; rows: (string | number)[][] };
  notes?: string;
};

export type Presentation = {
  title: string;
  subtitle?: string;
  slides: Slide[];
  createdAt: string;
  /** Shown above the deck: values the model produced that are not in the platform data. */
  warnings?: string[];
};

export const LIMITS = {
  slides: 25,
  bullets: 8,
  kpis: 6,
  labels: 24,
  series: 4,
  columns: 8,
  rows: 30,
  text: 400,
};

const CHART_KINDS: ChartKind[] = ['bar', 'column', 'line', 'pie', 'doughnut'];
const SLIDE_TYPES: SlideType[] = ['title', 'kpis', 'bullets', 'chart', 'table'];

const str = (v: unknown, max = LIMITS.text): string =>
  (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '').trim().slice(0, max);

/** "1 234,5", "12%", "3.5 млн" → number; null when it is not a number. */
export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const cleaned = v.replace(/[\s\u00a0]/g, '').replace(/%$/, '').replace(',', '.');
  if (!/^[-+]?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function sanitizeChart(raw: unknown, problems: string[], where: string): SlideChart | null {
  const c = obj(raw);
  const kind = CHART_KINDS.includes(c.kind as ChartKind) ? (c.kind as ChartKind) : 'column';
  const labels = arr(c.labels).map((l) => str(l, 60)).slice(0, LIMITS.labels);
  if (!labels.length) {
    problems.push(`${where}: у диаграммы нет подписей (labels)`);
    return null;
  }
  const series = arr(c.series)
    .slice(0, LIMITS.series)
    .map((s, i) => {
      const so = obj(s);
      const values = arr(so.values)
        .slice(0, labels.length)
        .map((v) => toNumber(v) ?? 0);
      if (values.length < labels.length) {
        problems.push(`${where}: в ряду «${str(so.name) || i + 1}» меньше значений, чем подписей`);
        while (values.length < labels.length) values.push(0);
      }
      return { name: str(so.name, 60) || `Ряд ${i + 1}`, values };
    });
  if (!series.length) {
    problems.push(`${where}: у диаграммы нет данных (series)`);
    return null;
  }
  const pieLike = kind === 'pie' || kind === 'doughnut';
  return {
    kind,
    labels,
    series: pieLike ? series.slice(0, 1) : series,
    ...(str(c.unit, 20) ? { unit: str(c.unit, 20) } : {}),
  };
}

/** Coerces model output into a deck the UI and PPTX export can always render. */
export function sanitizePresentation(raw: unknown): { presentation: Presentation | null; problems: string[] } {
  const problems: string[] = [];
  const p = obj(raw);
  const title = str(p.title, 160);
  if (!title) problems.push('Нет заголовка презентации (title)');
  const slides: Slide[] = [];
  arr(p.slides)
    .slice(0, LIMITS.slides)
    .forEach((rs, i) => {
      const s = obj(rs);
      const where = `Слайд ${i + 1}`;
      const type = SLIDE_TYPES.includes(s.type as SlideType) ? (s.type as SlideType) : null;
      const stitle = str(s.title, 160);
      if (!type) {
        problems.push(`${where}: неизвестный тип «${str(s.type, 30)}»`);
        return;
      }
      const slide: Slide = { type, title: stitle || title };
      const sub = str(s.subtitle, 240);
      if (sub) slide.subtitle = sub;
      const notes = str(s.notes, 1200);
      if (notes) slide.notes = notes;
      const bullets = arr(s.bullets).map((b) => str(b, 300)).filter(Boolean).slice(0, LIMITS.bullets);
      if (bullets.length) slide.bullets = bullets;

      if (type === 'kpis') {
        const kpis = arr(s.kpis)
          .slice(0, LIMITS.kpis)
          .map((k) => {
            const ko = obj(k);
            const hint = str(ko.hint, 80);
            return { label: str(ko.label, 80), value: str(ko.value, 40), ...(hint ? { hint } : {}) };
          })
          .filter((k) => k.label && k.value);
        if (!kpis.length) {
          problems.push(`${where}: нет показателей (kpis)`);
          return;
        }
        slide.kpis = kpis;
      }
      if (type === 'chart') {
        const chart = sanitizeChart(s.chart, problems, where);
        if (!chart) return;
        slide.chart = chart;
      }
      if (type === 'table') {
        const t = obj(s.table);
        const columns = arr(t.columns).map((c) => str(c, 60)).slice(0, LIMITS.columns);
        const rows = arr(t.rows)
          .slice(0, LIMITS.rows)
          .map((r) =>
            arr(r)
              .slice(0, columns.length)
              .map((c) => (typeof c === 'number' && Number.isFinite(c) ? c : str(c, 120))),
          )
          .filter((r) => r.length);
        if (!columns.length || !rows.length) {
          problems.push(`${where}: таблица пуста`);
          return;
        }
        for (const r of rows) while (r.length < columns.length) r.push('');
        slide.table = { columns, rows };
      }
      if (type === 'bullets' && !slide.bullets) {
        problems.push(`${where}: нет пунктов (bullets)`);
        return;
      }
      if (!slide.title) {
        problems.push(`${where}: нет заголовка`);
        return;
      }
      slides.push(slide);
    });
  if (!slides.length) problems.push('В презентации нет ни одного корректного слайда');
  if (!title || !slides.length) return { presentation: null, problems };
  const subtitle = str(p.subtitle, 240);
  return {
    presentation: { title, ...(subtitle ? { subtitle } : {}), slides, createdAt: new Date().toISOString() },
    problems,
  };
}

const NUM_RE = /-?\d+(?:[.,]\d+)?/g;

/** Every number mentioned in tool outputs, at the precisions a model would round to. */
export function collectNumbers(texts: string[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) {
    for (const m of t.match(NUM_RE) ?? []) {
      const n = Number(m.replace(',', '.'));
      if (!Number.isFinite(n)) continue;
      out.add(n.toFixed(0));
      out.add(n.toFixed(1));
      out.add(n.toFixed(2));
    }
  }
  return out;
}

/** Years, zero and ±1 are everywhere and prove nothing. */
const trivial = (n: number) => Math.abs(n) <= 1 || (Number.isInteger(n) && n >= 1990 && n <= 2100);

function grounded(n: number, known: Set<string>): boolean {
  if (trivial(n)) return true;
  const decimals = Number.isInteger(n) ? 0 : Math.min(2, String(n).split('.')[1]?.length ?? 0);
  return known.has(n.toFixed(decimals));
}

/** Values in the deck that do not appear in the data the model received. */
export function ungroundedValues(p: Presentation, known: Set<string>): string[] {
  const bad = new Set<string>();
  const check = (raw: unknown) => {
    const n = toNumber(typeof raw === 'string' ? raw.replace(/\s*(сум|сўм|so'm|ч|чел\.?|дн\.?|%)$/i, '') : raw);
    if (n !== null && !grounded(n, known)) bad.add(String(raw));
  };
  for (const s of p.slides) {
    s.kpis?.forEach((k) => check(k.value));
    s.chart?.series.forEach((se) => se.values.forEach(check));
    s.table?.rows.forEach((r) => r.forEach((c) => typeof c === 'number' && check(c)));
  }
  return [...bad];
}
