import { PALETTE, type Slide } from '@/lib/ai';
import { useI18n } from '@/lib/i18n';
import { AssistantMark } from './AssistantMark';
import ai from './ai.module.css';

const fmt = (n: number) =>
  Math.abs(n) >= 1000 ? n.toLocaleString('ru-RU', { maximumFractionDigits: 0 }) : String(Math.round(n * 10) / 10);

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function Legend({ names }: { names: string[] }) {
  if (names.length < 2) return null;
  return (
    <div className={ai.legend}>
      {names.map((n, i) => (
        <span key={n}>
          <i style={{ background: PALETTE[i % PALETTE.length] }} />
          {n}
        </span>
      ))}
    </div>
  );
}

function ColumnChart({ chart }: { chart: NonNullable<Slide['chart']> }) {
  const W = 800;
  const H = 340;
  const pad = { l: 16, r: 16, t: 24, b: 56 };
  const max = Math.max(1, ...chart.series.flatMap((s) => s.values));
  const groupW = (W - pad.l - pad.r) / chart.labels.length;
  const barW = Math.min(56, (groupW * 0.72) / chart.series.length);
  const plotH = H - pad.t - pad.b;
  const rotate = chart.labels.length > 8;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={ai.chartSvg} role="img">
      <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} stroke="#cbd5e1" />
      {chart.labels.map((label, li) => {
        const gx = pad.l + li * groupW + (groupW - barW * chart.series.length) / 2;
        return (
          <g key={li}>
            {chart.series.map((s, si) => {
              const v = s.values[li] ?? 0;
              const h = (Math.max(0, v) / max) * plotH;
              const x = gx + si * barW;
              return (
                <g key={si}>
                  <rect x={x + 2} y={H - pad.b - h} width={barW - 4} height={h} rx={4} fill={PALETTE[si % PALETTE.length]} />
                  <text x={x + barW / 2} y={H - pad.b - h - 6} textAnchor="middle" className={ai.chartValue}>
                    {fmt(v)}
                  </text>
                </g>
              );
            })}
            <text
              x={pad.l + li * groupW + groupW / 2}
              y={H - pad.b + 18}
              textAnchor={rotate ? 'end' : 'middle'}
              transform={rotate ? `rotate(-35 ${pad.l + li * groupW + groupW / 2} ${H - pad.b + 18})` : undefined}
              className={ai.chartLabel}
            >
              {short(label, rotate ? 16 : 14)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function BarChart({ chart }: { chart: NonNullable<Slide['chart']> }) {
  const rows = chart.labels.length;
  const rowH = Math.min(38, 320 / rows);
  const W = 800;
  const H = Math.max(120, rows * rowH + 20);
  const labelW = 220;
  const max = Math.max(1, ...chart.series.flatMap((s) => s.values));
  const bh = (rowH * 0.7) / chart.series.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={ai.chartSvg} role="img">
      {chart.labels.map((label, li) => (
        <g key={li}>
          <text x={labelW - 10} y={10 + li * rowH + rowH / 2 + 4} textAnchor="end" className={ai.chartLabel}>
            {short(label, 30)}
          </text>
          {chart.series.map((s, si) => {
            const v = s.values[li] ?? 0;
            const w = (Math.max(0, v) / max) * (W - labelW - 80);
            const y = 10 + li * rowH + rowH * 0.15 + si * bh;
            return (
              <g key={si}>
                <rect x={labelW} y={y} width={Math.max(2, w)} height={bh - 2} rx={3} fill={PALETTE[si % PALETTE.length]} />
                <text x={labelW + w + 6} y={y + bh / 2 + 3} className={ai.chartValue}>
                  {fmt(v)}
                </text>
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}

function LineChart({ chart }: { chart: NonNullable<Slide['chart']> }) {
  const W = 800;
  const H = 340;
  const pad = { l: 24, r: 24, t: 28, b: 44 };
  const all = chart.series.flatMap((s) => s.values);
  const max = Math.max(1, ...all);
  const min = Math.min(0, ...all);
  const n = chart.labels.length;
  const x = (i: number) => pad.l + (n === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (n - 1));
  const y = (v: number) => pad.t + (1 - (v - min) / (max - min || 1)) * (H - pad.t - pad.b);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={ai.chartSvg} role="img">
      <line x1={pad.l} x2={W - pad.r} y1={y(min)} y2={y(min)} stroke="#cbd5e1" />
      {chart.series.map((s, si) => {
        const c = PALETTE[si % PALETTE.length];
        return (
          <g key={si}>
            <polyline
              fill="none"
              stroke={c}
              strokeWidth={3}
              strokeLinejoin="round"
              points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
            />
            {s.values.map((v, i) => (
              <g key={i}>
                <circle cx={x(i)} cy={y(v)} r={4.5} fill="#fff" stroke={c} strokeWidth={2.5} />
                <text x={x(i)} y={y(v) - 10} textAnchor="middle" className={ai.chartValue}>
                  {fmt(v)}
                </text>
              </g>
            ))}
          </g>
        );
      })}
      {chart.labels.map((l, i) => (
        <text key={i} x={x(i)} y={H - pad.b + 22} textAnchor="middle" className={ai.chartLabel}>
          {short(l, n > 8 ? 6 : 12)}
        </text>
      ))}
    </svg>
  );
}

function PieChart({ chart, hole }: { chart: NonNullable<Slide['chart']>; hole: boolean }) {
  const values = chart.series[0]?.values ?? [];
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  const R = 130;
  const cx = 170;
  const cy = 170;
  let angle = -Math.PI / 2;
  const arcs = values.map((v, i) => {
    const share = total ? Math.max(0, v) / total : 0;
    const a0 = angle;
    const a1 = angle + share * Math.PI * 2;
    angle = a1;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (a: number) => `${cx + R * Math.cos(a)} ${cy + R * Math.sin(a)}`;
    const d =
      share >= 0.9999
        ? `M ${cx - R} ${cy} a ${R} ${R} 0 1 0 ${2 * R} 0 a ${R} ${R} 0 1 0 ${-2 * R} 0`
        : `M ${cx} ${cy} L ${p(a0)} A ${R} ${R} 0 ${large} 1 ${p(a1)} Z`;
    return { d, color: PALETTE[i % PALETTE.length], share, label: chart.labels[i], v };
  });
  return (
    <svg viewBox="0 0 800 340" className={ai.chartSvg} role="img">
      {total ? arcs.map((a, i) => (a.share > 0 ? <path key={i} d={a.d} fill={a.color} stroke="#fff" strokeWidth={2} /> : null)) : (
        <circle cx={cx} cy={cy} r={R} fill="#e2e8f0" />
      )}
      {hole ? <circle cx={cx} cy={cy} r={R * 0.55} fill="#fff" /> : null}
      {hole ? (
        <text x={cx} y={cy + 8} textAnchor="middle" className={ai.chartTotal}>
          {fmt(total)}
        </text>
      ) : null}
      {arcs.slice(0, 10).map((a, i) => (
        <g key={i} transform={`translate(360 ${30 + i * 30})`}>
          <rect width={16} height={16} rx={4} fill={a.color} />
          <text x={26} y={13} className={ai.chartLegendText}>
            {short(a.label ?? '', 30)} — {fmt(a.v)} ({Math.round(a.share * 1000) / 10}%)
          </text>
        </g>
      ))}
    </svg>
  );
}

export function SlideChartView({ chart }: { chart: NonNullable<Slide['chart']> }) {
  return (
    <div className={ai.chartBox}>
      {chart.kind === 'bar' ? (
        <BarChart chart={chart} />
      ) : chart.kind === 'line' ? (
        <LineChart chart={chart} />
      ) : chart.kind === 'pie' || chart.kind === 'doughnut' ? (
        <PieChart chart={chart} hole={chart.kind === 'doughnut'} />
      ) : (
        <ColumnChart chart={chart} />
      )}
      {chart.kind !== 'pie' && chart.kind !== 'doughnut' ? <Legend names={chart.series.map((s) => s.name)} /> : null}
      {chart.unit ? <div className={ai.chartUnit}>{chart.unit}</div> : null}
    </div>
  );
}

export function SlideView({ slide, index, total, deckTitle }: { slide: Slide; index: number; total: number; deckTitle: string }) {
  const { t } = useI18n();
  if (slide.type === 'title') {
    return (
      <div className={`${ai.slide} ${ai.slideTitle}`}>
        <div className={ai.slideTitleInner}>
          <div className={ai.slideBrand}>
            <AssistantMark /> {t('Worklyn · AI-ассистент')}
          </div>
          <h2 data-no-translate>{slide.title}</h2>
          {slide.subtitle ? <p data-no-translate>{slide.subtitle}</p> : null}
          {slide.bullets?.length ? (
            <ul data-no-translate>
              {slide.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className={ai.slide}>
      <div className={ai.slideHead} data-no-translate>
        <h3>{slide.title}</h3>
        {slide.subtitle ? <p>{slide.subtitle}</p> : null}
      </div>
      <div className={ai.slideBody} data-no-translate>
        {slide.type === 'kpis' && slide.kpis ? (
          <div className={ai.kpiGrid} data-count={slide.kpis.length}>
            {slide.kpis.map((k, i) => (
              <div key={i} className={ai.kpiCard} style={{ ['--kpi-color' as string]: PALETTE[i % PALETTE.length] }}>
                <span className={ai.kpiValue}>{k.value}</span>
                <span className={ai.kpiLabel}>{k.label}</span>
                {k.hint ? <span className={ai.kpiHint}>{k.hint}</span> : null}
              </div>
            ))}
          </div>
        ) : null}
        {slide.type === 'chart' && slide.chart ? <SlideChartView chart={slide.chart} /> : null}
        {slide.type === 'table' && slide.table ? (
          <div className={ai.slideTableWrap}>
            <table className={ai.slideTable}>
              <thead>
                <tr>
                  {slide.table.columns.map((c, i) => (
                    <th key={i}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {slide.table.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((c, ci) => (
                      <td key={ci} className={typeof c === 'number' ? ai.num : undefined}>
                        {typeof c === 'number' ? fmt(c) : c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {slide.bullets?.length ? (
          <ul className={slide.type === 'bullets' ? ai.slideBullets : ai.slideBulletsSmall}>
            {slide.bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className={ai.slideFoot}>
        <span data-no-translate>{deckTitle}</span>
        <span>
          {index + 1} / {total}
        </span>
      </div>
    </div>
  );
}
