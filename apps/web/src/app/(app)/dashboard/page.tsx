'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch, getSession } from '@/lib/api';
import { mediaSrc } from '@/lib/media';
import { useI18n, type Lang } from '@/lib/i18n';
import {
  canUseDashboardApi,
  filterMegaItems,
  homeHrefForRole,
  isAccessBypassRole,
} from '@/lib/role-access';
import css from './page.module.css';

/* ================= API contract (GET /api/dashboard/overview) ================= */

type SeriesPoint = { present: number; absent: number };
type MetricBlock = {
  value: number | null;
  prev: number | null;
  history: number[];
  baseFallback?: number | null;
};
type EmployeeStatus = 'active' | 'leave' | 'new';

type Overview = {
  date: string;
  kpi: {
  headcount: number;
    headcountPrev: number;
    present: number;
    presentPrev: number;
    away: number;
    awayPrev: number;
    payroll: number;
    payrollPrev: number;
  };
  attendance: {
    month: Array<SeriesPoint & { day: number }>;
    prev: Array<SeriesPoint & { day: number }>;
    year: Array<SeriesPoint & { month: number }>;
  };
  divisions: Array<{ id: string; name: string | null; count: number }>;
  recentEmployees: Array<{
    id: string;
    fullName: string;
    position: string | null;
    division: string | null;
    hiredAt: string | null;
    photoUrl: string | null;
    status: EmployeeStatus;
  }>;
  metrics: {
    avgSalary: MetricBlock;
    staffing: { value: number | null; planned: number; occupied: number };
    late: MetricBlock;
    leaveDays: MetricBlock;
  };
  calendar: Array<{
    id: string;
  date: string;
    kind: 'birthday' | 'holiday' | 'absence';
    title: string;
    subtitle: string | null;
    employeeId: string | null;
  }>;
  activity: Array<{
  id: string;
    at: string;
    kind: 'mark_in' | 'mark_out' | 'mark' | 'absence' | 'hire';
  name: string;
    detail: string | null;
    photoUrl: string | null;
    employeeId: string | null;
  }>;
};

type T = (ru: string, vars?: Record<string, string | number>) => string;

/* ================= Formatting ================= */

const MONTHS: Record<Lang, string[]> = {
  ru: ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'],
  uz: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'],
};
const MONTHS_GEN: Record<Lang, string[]> = {
  ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
  uz: MONTHS.uz,
};
const MONTHS_SHORT: Record<Lang, string[]> = {
  ru: ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'],
  uz: ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'],
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function localeOf(lang: Lang) {
  return lang === 'uz' ? 'uz-UZ' : 'ru-RU';
}

function formatNumber(n: number, digits = 0, lang: Lang = 'ru') {
  return new Intl.NumberFormat(localeOf(lang), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);
}

/** Percent change; null when there is nothing to compare with. */
function trendPct(cur: number | null | undefined, prev: number | null | undefined): number | null {
  if (cur == null || prev == null || !prev) return null;
  return ((cur - prev) / prev) * 100;
}

function dayLabel(ymd: string, todayYmd: string, lang: Lang, t: T) {
  const diff = Math.round(
    (Date.parse(`${ymd}T00:00:00Z`) - Date.parse(`${todayYmd}T00:00:00Z`)) / 86_400_000,
  );
  if (diff === 0) return t('Сегодня');
  if (diff === 1) return t('Завтра');
  const [, mm, dd] = ymd.split('-').map(Number);
  return `${dd} ${MONTHS_SHORT[lang][mm - 1].toLowerCase()}`;
}

function timeAgo(iso: string, todayYmd: string, lang: Lang, t: T) {
  const d = new Date(iso);
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(d);
  const hm = d.toLocaleTimeString(localeOf(lang), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Tashkent',
  });
  if (ymd === todayYmd) return hm;
  const diff = Math.round(
    (Date.parse(`${todayYmd}T00:00:00Z`) - Date.parse(`${ymd}T00:00:00Z`)) / 86_400_000,
  );
  if (diff === 1) return `${t('Вчера')}, ${hm}`;
  const [, mm, dd] = ymd.split('-').map(Number);
  return `${dd} ${MONTHS_SHORT[lang][mm - 1].toLowerCase()}`;
}

function useElementSize<E extends HTMLElement>() {
  const ref = useRef<E | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) =>
        Math.round(s.width) === Math.round(width) && Math.round(s.height) === Math.round(height)
          ? s
          : { width, height },
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/* ================= Page ================= */

export default function DashboardPage() {
  const { t } = useI18n();
  const router = useRouter();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await apiFetch<Overview>('/api/dashboard/overview'));
      setError(null);
      setRefreshError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      setRefreshError(msg);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | undefined;
    const role = getSession()?.user?.role;
    (async () => {
      let allowed: string[] = [];
      let bypass = false;
      try {
        const access = await apiFetch<{ bypass: boolean; allowed: string[] }>('/api/settings/my-access');
        allowed = access.allowed ?? [];
        bypass = Boolean(access.bypass);
      } catch {
        /* fall through */
      }
      const canLand =
        canUseDashboardApi(role) &&
        (bypass ||
          isAccessBypassRole(role) ||
          allowed.length === 0 ||
          allowed.some((h) => {
            const path = (h.split('?')[0] || '').replace(/\/+$/, '') || '/';
            return path === '/dashboard' || path.startsWith('/dashboard/');
          }));
      if (!canLand) {
        if (!cancelled) router.replace(homeHrefForRole(role, allowed));
        return;
      }
      if (cancelled) return;
      void load();
      intervalId = setInterval(() => void load(), 60_000);
      if (cancelled) clearInterval(intervalId);
    })();
    return () => {
      cancelled = true;
      if (intervalId != null) clearInterval(intervalId);
    };
  }, [load, router]);

  return (
    <div className={css.root}>
      {error && !data && (
        <div className={css.error} role="alert">
          <i className="fas fa-exclamation-triangle" aria-hidden />
          <span>{t('Не удалось загрузить данные')}: {error}</span>
          <button type="button" onClick={() => void load()}>
            {t('Повторить')}
          </button>
        </div>
      )}
      {refreshError && data && (
        <div className={css.error} role="status">
          <i className="fas fa-exclamation-triangle" aria-hidden />
          <span>{t('Данные могли устареть')}: {refreshError}</span>
          <button type="button" onClick={() => void load()}>
            {t('Повторить')}
          </button>
        </div>
      )}
      <div className={css.main}>
        <KpiRow data={data} />
        <div className={`${css.row} ${css.rowCharts}`}>
          <AttendanceChart data={data} />
          <DivisionChart data={data} />
        </div>
        <div className={`${css.row} ${css.rowTables}`}>
          <RecentEmployees data={data} />
          <WorkforceMetrics data={data} />
        </div>
      </div>
      <aside className={css.side}>
        <QuickActions />
        <CalendarPanel data={data} />
        <RecentActivity data={data} />
      </aside>
    </div>
  );
}

/* ================= Shared bits ================= */

function CardHeader({ icon, title, action }: { icon?: string; title: string; action?: ReactNode }) {
  return (
    <div className={css.cardHead}>
      <div className={css.cardHeadTitle}>
        {icon && <i className={`fas ${icon} ${css.cardIcon}`} aria-hidden />}
        <h2 className={css.cardTitle}>{title}</h2>
      </div>
      {action}
    </div>
  );
}

function PillLink({ href, children, label }: { href: string; children: ReactNode; label?: string }) {
  return (
    <Link href={href} className={css.pill} aria-label={label}>
      {children}
      <span className={css.pillArrow}>
        <i className="fas fa-arrow-right" aria-hidden />
      </span>
    </Link>
  );
}

function Trend({
  value,
  invert = false,
  signed = true,
  lang = 'ru',
}: {
  value: number | null;
  invert?: boolean;
  signed?: boolean;
  lang?: Lang;
}) {
  if (value == null || !Number.isFinite(value)) return <span className={css.trendNone}>—</span>;
  const up = value >= 0;
  const good = up !== invert;
  const num = formatNumber(Math.abs(value), Math.abs(value) < 10 ? 1 : 0, lang);
  return (
    <span className={good ? css.trendOk : css.trendBad}>
      <span aria-hidden>{up ? '↑' : '↓'}</span> {signed ? `${up ? '+' : '-'}${num}%` : `${num}%`}
    </span>
  );
}

function hueFromText(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return h;
}

function Avatar({ src, name, size }: { src: string | null; name: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const url = src && !failed ? mediaSrc(src) : null;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
  if (url) {
  return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        width={size}
        height={size}
        className={css.avatar}
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      className={css.avatarInitials}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.38),
        background: `hsl(${hueFromText(name)} 62% 48%)`,
      }}
      aria-hidden
    >
      {initials || '?'}
    </span>
  );
}

/* ================= KPI ================= */

function KpiRow({ data }: { data: Overview | null }) {
  const { t, lang } = useI18n();
  const k = data?.kpi;
  const n = (v: number, digits = 0) => formatNumber(v, digits, lang);
  const millions = (v: number) => `${n(v / 1e6, 1)} ${t('млн')}`;
  return (
    <div className={css.kpiRow} aria-busy={!data}>
      <KpiCard
        icon="fa-users"
        tone="blue"
        label={t('Всего сотрудников')}
        value={k ? n(k.headcount) : '—'}
        trend={k ? trendPct(k.headcount, k.headcountPrev) : null}
        compare={k ? `${t('Прошлый месяц')}: ${n(k.headcountPrev)}` : ''}
        skeleton={!data}
        lang={lang}
      />
      <KpiCard
        icon="fa-clock"
        tone="blue"
        label={t('Сегодня на работе')}
        value={
          k ? (
            <>
              {n(k.present)}
              <span className={css.kpiValueSub}> / {n(k.headcount)}</span>
            </>
          ) : (
            '—'
          )
        }
        trend={k ? trendPct(k.present, k.presentPrev) : null}
        compare={k ? `${t('Вчера')}: ${n(k.presentPrev)}` : ''}
        skeleton={!data}
        lang={lang}
      />
      <KpiCard
        icon="fa-calendar-check"
        tone="mint"
        label={t('Отпуска и отсутствия')}
        value={k ? n(k.away) : '—'}
        trend={k ? trendPct(k.away, k.awayPrev) : null}
        invert
        compare={k ? `${t('Месяц назад')}: ${n(k.awayPrev)}` : ''}
        skeleton={!data}
        lang={lang}
      />
      <KpiCard
        icon="fa-wallet"
        tone="blue"
        label={t('Фонд оплаты труда')}
        value={
          k ? (
            <>
              <span className={css.kpiMoney}>{n(k.payroll)}</span>
              <span className={css.kpiCurrency}>{t('сум')}</span>
            </>
          ) : (
            '—'
          )
        }
        trend={k ? trendPct(k.payroll, k.payrollPrev) : null}
        compare={k ? `${t('Прошлый месяц')}: ${millions(k.payrollPrev)}` : ''}
        compareTitle={k ? `${t('Прошлый месяц')}: ${n(k.payrollPrev)} ${t('сум')}` : undefined}
        skeleton={!data}
        lang={lang}
      />
    </div>
  );
}

function KpiCard({
  icon,
  tone,
  label,
  value,
  trend,
  signed = true,
  invert = false,
  compare,
  compareTitle,
  skeleton = false,
  lang = 'ru',
}: {
  icon: string;
  tone: 'blue' | 'mint';
  label: string;
  value: ReactNode;
  trend: number | null;
  signed?: boolean;
  invert?: boolean;
  compare: string;
  compareTitle?: string;
  skeleton?: boolean;
  lang?: Lang;
}) {
  return (
    <article className={`${css.card} ${css.kpi} ${skeleton ? css.skeleton : ''}`}>
      <span className={`${css.iconTile} ${tone === 'mint' ? css.toneMint : css.toneBlue}`}>
        <i className={`fas ${icon}`} aria-hidden />
      </span>
      <div className={css.kpiBody}>
        <div className={css.kpiLabel}>{label}</div>
        <div className={css.kpiValue}>{skeleton ? <span className={css.skeletonBar} /> : value}</div>
        <div className={css.kpiTrend}>
          {skeleton ? (
            <span className={css.skeletonBarSm} />
          ) : (
            <Trend value={trend} invert={invert} signed={signed} lang={lang} />
          )}
        </div>
        <div className={css.kpiCompare} title={compareTitle ?? compare}>
          {skeleton ? '\u00a0' : compare || '\u00a0'}
        </div>
      </div>
    </article>
  );
}

/* ================= Attendance area chart ================= */

type Period = 'month' | 'prev' | 'year';

const C_PRESENT = '#1768FF';
const C_ABSENT = '#27C6B5';

function niceMax(v: number) {
  if (v <= 5) return 5;
  const step = Math.pow(10, Math.floor(Math.log10(v)));
  for (const k of [1, 2, 2.5, 5, 10]) {
    if (k * step >= v) return k * step;
  }
  return 10 * step;
}

/** Monotone cubic curve (same shape as recharts `type="monotone"`): never overshoots the data. */
function monotonePath(pts: Array<[number, number]>) {
  const n = pts.length;
  if (!n) return '';
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  const slopes = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0] || 1));
  const tangents = pts.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === n - 1) return slopes[n - 2];
    const a = slopes[i - 1];
    const b = slopes[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const dx = (x1 - x0) / 3;
    d +=
      ` C${(x0 + dx).toFixed(1)},${(y0 + tangents[i] * dx).toFixed(1)}` +
      ` ${(x1 - dx).toFixed(1)},${(y1 - tangents[i + 1] * dx).toFixed(1)}` +
      ` ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

type ChartPoint = SeriesPoint & { slot: number; label: string; heading: string };

function AttendanceChart({ data }: { data: Overview | null }) {
  const { t, lang } = useI18n();
  const [period, setPeriod] = useState<Period>('month');
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const gid = `att${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  /** Every slot of the period (days or months) plus the ones that actually have marks. */
  const { slots, points } = useMemo(() => {
    if (!data) return { slots: [] as string[], points: [] as ChartPoint[] };
    const [y, m, d] = data.date.split('-').map(Number);
    if (period === 'year') {
      const all = Array.from({ length: 12 }, (_, i) => MONTHS_SHORT[lang][i]);
      const pts = data.attendance.year
        .filter((p) => p.month <= m && p.present + p.absent > 0)
        .map((p) => ({
          ...p,
          slot: p.month - 1,
          label: all[p.month - 1],
          heading: `${capitalize(MONTHS[lang][p.month - 1])} ${y} · ${t('в среднем за день')}`,
        }));
      return { slots: all, points: pts };
    }
    const src = period === 'month' ? data.attendance.month : data.attendance.prev;
    const monthIdx = period === 'month' ? m - 1 : (m + 10) % 12;
    const pts = src
      .filter((p) => (period !== 'month' || p.day <= d) && p.present + p.absent > 0)
      .map((p) => ({
        ...p,
        slot: p.day - 1,
        label: String(p.day),
        heading: `${p.day} ${MONTHS_GEN[lang][monthIdx]}`,
      }));
    return { slots: src.map((p) => String(p.day)), points: pts };
  }, [data, period, lang, t]);

  useEffect(() => setHover(null), [period]);

  const W = box.width;
  const H = box.height;
  const padL = 34;
  const padR = 8;
  const padT = 10;
  const padB = 24;
  const innerW = Math.max(0, W - padL - padR);
  const innerH = Math.max(0, H - padT - padB);
  const max = niceMax(Math.max(1, ...points.map((p) => Math.max(p.present, p.absent))));
  const ticks = Array.from({ length: 6 }, (_, i) => (max / 5) * i);
  const xAt = (slot: number) =>
    padL + 6 + (slots.length > 1 ? (slot / (slots.length - 1)) * (innerW - 12) : innerW / 2);
  const yAt = (v: number) => padT + innerH - (v / max) * innerH;

  const presentPts = points.map((p) => [xAt(p.slot), yAt(p.present)] as [number, number]);
  const absentPts = points.map((p) => [xAt(p.slot), yAt(p.absent)] as [number, number]);
  const presentLine = monotonePath(presentPts);
  const absentLine = monotonePath(absentPts);
  const baseY = padT + innerH;
  const presentArea =
    presentPts.length > 1
      ? `${presentLine} L${presentPts[presentPts.length - 1][0]},${baseY} L${presentPts[0][0]},${baseY} Z`
      : '';

  const xTicks = useMemo(() => {
    if (period === 'year') return slots.map((_, i) => i);
    const days = [1, 5, 10, 15, 20, 25, slots.length];
    return [...new Set(days.filter((d) => d <= slots.length).map((d) => d - 1))];
  }, [period, slots]);

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    if (!points.length) return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < points.length; i++) {
      if (Math.abs(xAt(points[i].slot) - x) < Math.abs(xAt(points[best].slot) - x)) best = i;
    }
    setHover(best);
  };

  const hp = hover != null ? points[hover] ?? null : null;
  const hx = hp ? xAt(hp.slot) : 0;
  const tipLeft = hp ? (hx + 160 > W ? Math.max(0, hx - 152) : hx + 12) : 0;

  return (
    <article className={`${css.card} ${css.attCard}`}>
      <CardHeader
        icon="fa-calendar-alt"
        title={t('Статистика посещаемости')}
        action={
          <label className={css.select}>
            <span className={css.srOnly}>{t('Период')}</span>
            <select value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
              <option value="month">{t('Текущий месяц')}</option>
              <option value="prev">{t('Прошлый месяц')}</option>
              <option value="year">{t('Текущий год')}</option>
            </select>
            <i className="fas fa-chevron-down" aria-hidden />
          </label>
        }
      />
      <div className={css.legend}>
        <LegendDot color={C_PRESENT} label={t('Пришли')} />
        <LegendDot color={C_ABSENT} label={t('Отсутствуют')} />
          </div>
      <div ref={boxRef} className={css.chartBox}>
        {W > 0 && H > 0 && (
          <svg
            width={W}
            height={H}
            className={css.chartSvg}
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
            role="img"
            aria-label={t('Статистика посещаемости')}
          >
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={C_PRESENT} stopOpacity={0.24} />
                <stop offset="100%" stopColor={C_PRESENT} stopOpacity={0.01} />
              </linearGradient>
            </defs>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={padL} x2={W - padR} y1={yAt(v)} y2={yAt(v)} className={css.gridLine} />
                <text x={padL - 6} y={yAt(v)} className={css.axisText} textAnchor="end" dominantBaseline="middle">
                  {formatNumber(v, 0, lang)}
                </text>
              </g>
            ))}
            {xTicks.map((i) => (
              <text key={i} x={xAt(i)} y={H - 6} className={css.axisText} textAnchor="middle">
                {slots[i]}
              </text>
            ))}
            <g key={`${period}-${points.length}`} className={css.series}>
              {presentArea && <path d={presentArea} fill={`url(#${gid})`} />}
              <path
                d={presentLine}
                fill="none"
                stroke={C_PRESENT}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <path
                d={absentLine}
                fill="none"
                stroke={C_ABSENT}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
            {points.length === 1 && (
              <>
                <circle cx={presentPts[0][0]} cy={presentPts[0][1]} r={4} fill={C_PRESENT} className={css.dot} />
                <circle cx={absentPts[0][0]} cy={absentPts[0][1]} r={4} fill={C_ABSENT} className={css.dot} />
              </>
            )}
            {hp && (
              <g>
                <line x1={hx} x2={hx} y1={padT} y2={baseY} className={css.cursorLine} />
                <circle cx={hx} cy={yAt(hp.present)} r={4} fill={C_PRESENT} className={css.dot} />
                <circle cx={hx} cy={yAt(hp.absent)} r={4} fill={C_ABSENT} className={css.dot} />
              </g>
            )}
          </svg>
        )}
        {data && !points.length && <div className={css.chartEmpty}>{t('Нет отметок за период')}</div>}
        {hp && (
          <div className={css.tooltip} style={{ left: tipLeft, top: 4 }}>
            <div className={css.tooltipHead}>{hp.heading}</div>
            <TooltipRow color={C_PRESENT} label={t('Пришли')} value={hp.present} lang={lang} />
            <TooltipRow color={C_ABSENT} label={t('Отсутствуют')} value={hp.absent} lang={lang} />
        </div>
      )}
    </div>
    </article>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className={css.legendItem}>
      <span className={css.legendDot} style={{ background: color }} aria-hidden />
      {label}
        </span>
  );
}

function TooltipRow({
  color,
  label,
  value,
  lang = 'ru',
}: {
  color: string;
  label: string;
  value: number;
  lang?: Lang;
}) {
  return (
    <div className={css.tooltipRow}>
      <span>
        <span className={css.legendDot} style={{ background: color }} aria-hidden />
        {label}
      </span>
      <b>{formatNumber(value, 0, lang)}</b>
    </div>
  );
}

/* ================= Division donut ================= */

const DIVISION_COLORS = ['#3B82F6', '#27C6B5', '#12B89B', '#1768FF', '#60A5FA', '#1D4ED8'];
const DIVISION_OTHER_COLOR = '#C4B5FD';

function arcPath(cx: number, cy: number, rO: number, rI: number, a0: number, a1: number) {
  const pt = (r: number, a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = pt(rO, a0);
  const [x1, y1] = pt(rO, a1);
  const [x2, y2] = pt(rI, a1);
  const [x3, y3] = pt(rI, a0);
  return `M${x0},${y0} A${rO},${rO} 0 ${large} 1 ${x1},${y1} L${x2},${y2} A${rI},${rI} 0 ${large} 0 ${x3},${y3} Z`;
}

function DivisionChart({ data }: { data: Overview | null }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const [active, setActive] = useState<number | null>(null);
  const items = useMemo(
    () =>
      (data?.divisions ?? []).map((d, i) => ({
        ...d,
        label: d.id === 'other' ? t('Прочие') : d.name ?? t('Без подразделения'),
        color: d.id === 'other' ? DIVISION_OTHER_COLOR : DIVISION_COLORS[i % DIVISION_COLORS.length],
      })),
    [data, t],
  );
  const [bodyRef, body] = useElementSize<HTMLDivElement>();
  const total = items.reduce((s, d) => s + d.count, 0);
  const size =
    body.height > 0
      ? Math.round(Math.max(140, Math.min(body.height - 8, 232, body.width * 0.5)))
      : 168;
  const outer = size / 2 - 2;
  const inner = Math.round(outer * 0.64);
  const current = active == null ? null : items[active];

  let angle = -Math.PI / 2;
  const gap = items.length > 1 ? 0.012 : 0;
  const arcs = items.map((d) => {
    const sweep = total ? (d.count / total) * Math.PI * 2 : 0;
    const a0 = angle + gap;
    const a1 = angle + sweep - gap;
    angle += sweep;
    return sweep >= Math.PI * 2 - 1e-6
      ? null
      : arcPath(size / 2, size / 2, outer, inner, a0, Math.max(a0, a1));
  });

  return (
    <article className={`${css.card} ${css.divCard}`}>
      <CardHeader title={t('Сотрудники по подразделениям')} />
      <div ref={bodyRef} className={css.divBody}>
        <div className={css.donut} style={{ width: size, height: size }}>
          <svg width={size} height={size} aria-hidden>
            {!total && (
              <circle cx={size / 2} cy={size / 2} r={(outer + inner) / 2} className={css.donutEmpty} strokeWidth={outer - inner} />
            )}
            {items.map((d, i) =>
              arcs[i] == null ? (
                <circle
                  key={d.id}
                  cx={size / 2}
                  cy={size / 2}
                  r={(outer + inner) / 2}
                  fill="none"
                  stroke={d.color}
                  strokeWidth={outer - inner}
                />
              ) : (
                <path
                  key={d.id}
                  d={arcs[i]!}
                  fill={d.color}
                  fillOpacity={active == null || active === i ? 1 : 0.35}
                  className={css.donutArc}
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                />
              ),
            )}
          </svg>
          <div className={css.donutCenter}>
            <div className={css.donutValue}>{formatNumber(current ? current.count : total, 0, lang)}</div>
            <div className={css.donutCaption}>{current ? current.label : t('всего сотрудников')}</div>
          </div>
                </div>
        <ul className={css.divList} aria-label={t('Подразделения')}>
          {items.map((d, i) => (
            <li key={d.id}>
                <button
                  type="button"
                className={`${css.divItem} ${active === i ? css.divItemActive : ''}`}
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                onClick={() => {
                  if (d.id === 'other' || d.id === 'none') {
                    router.push('/divisions');
                    return;
                  }
                  router.push(`/divisions?tab=divisions&highlight=${encodeURIComponent(d.id)}`);
                }}
              >
                <span className={css.divName}>
                  <span className={css.legendDot} style={{ background: d.color }} aria-hidden />
                  <span title={d.label}>{d.label}</span>
                </span>
                <span className={css.divCount}>{formatNumber(d.count, 0, lang)}</span>
                <span className={css.divPct}>{formatNumber(total ? (d.count / total) * 100 : 0, 1, lang)}%</span>
                </button>
            </li>
          ))}
          {data && !items.length && <li className={css.empty}>{t('Нет данных')}</li>}
        </ul>
                </div>
    </article>
  );
}

/* ================= Recent employees ================= */

function RecentEmployees({ data }: { data: Overview | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const rows = data?.recentEmployees ?? [];
  const statusLabel: Record<EmployeeStatus, string> = {
    active: t('Работает'),
    leave: t('В отпуске'),
    new: t('Новый'),
  };
  const open = (id: string) => router.push(`/employees/${id}`);

  return (
    <article className={`${css.card} ${css.empCard}`}>
      <CardHeader
        icon="fa-users"
        title={t('Последние сотрудники')}
        action={
          <Link href="/employees" className={css.textLink}>
            {t('Все сотрудники')} <i className="fas fa-arrow-right" aria-hidden />
          </Link>
        }
      />
      <div className={css.tableWrap}>
                <table className={css.table}>
          <colgroup>
            <col style={{ width: '7%' }} />
            <col style={{ width: '32%' }} />
            <col style={{ width: '25%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '19%' }} />
          </colgroup>
                  <thead>
                    <tr>
              <th scope="col">#</th>
              <th scope="col">{t('Ф.И.О.')}</th>
              <th scope="col">{t('Должность')}</th>
              <th scope="col">{t('Подразделение')}</th>
              <th scope="col">{t('Статус')}</th>
                    </tr>
                  </thead>
                  <tbody>
            {rows.map((e, i) => (
              <tr
                key={e.id}
                tabIndex={0}
                aria-label={`${t('Открыть карточку')}: ${e.fullName}`}
                onClick={() => open(e.id)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    open(e.id);
                  }
                }}
              >
                <td className={css.cellNum}>{i + 1}</td>
                <td>
                  <span className={css.nameCell}>
                    <Avatar src={e.photoUrl} name={e.fullName} size={24} />
                    <span className={css.nameText} title={e.fullName}>
                      {e.fullName}
                                    </span>
                                    </span>
                                </td>
                <td className={css.cellMuted} title={e.position ?? ''}>
                  {e.position ?? '—'}
                                </td>
                <td className={css.cellMuted} title={e.division ?? ''}>
                  {e.division ?? '—'}
                                </td>
                <td>
                  <span className={`${css.badge} ${css[`badge_${e.status}`]}`}>{statusLabel[e.status]}</span>
                                </td>
              </tr>
            ))}
            {data && !rows.length && (
              <tr>
                <td colSpan={5} className={css.empty}>
                  {t('Нет данных')}
                              </td>
                        </tr>
            )}
                  </tbody>
                </table>
              </div>
    </article>
  );
}

/* ================= Workforce metrics ================= */

function WorkforceMetrics({ data }: { data: Overview | null }) {
  const { t, lang } = useI18n();
  const mx = data?.metrics;
  const periodLabel = useMemo(() => {
    if (!data) return '';
    const [y, m] = data.date.split('-').map(Number);
    return `${capitalize(MONTHS[lang][m - 1])} ${y}`;
  }, [data, lang]);

  return (
    <article className={`${css.card} ${css.metricsCard}`}>
      <CardHeader title={t('Ключевые показатели')} action={periodLabel ? <span className={css.chip}>{periodLabel}</span> : null} />
      <div className={css.metricsGrid}>
        <MiniMetric
          icon="fa-wallet"
          tone="mint"
          label={t('Средняя заработная плата')}
          value={mx && mx.avgSalary.value != null ? `${formatNumber(mx.avgSalary.value, 0, lang)} ${t('сум')}` : '—'}
          trend={mx ? trendPct(mx.avgSalary.value, mx.avgSalary.prev) : null}
          caption={t('к прошлому месяцу')}
          history={mx?.avgSalary.history ?? []}
          lang={lang}
        />
        <MiniMetric
          icon="fa-user-check"
          tone="blue"
          label={t('Укомплектованность')}
          value={mx?.staffing.value != null ? `${formatNumber(mx.staffing.value, 1, lang)}%` : '—'}
          trend={null}
          caption={
            mx && mx.staffing.planned
              ? t('{occupied} из {planned} штатных единиц', {
                  occupied: formatNumber(mx.staffing.occupied, 0, lang),
                  planned: formatNumber(mx.staffing.planned, 0, lang),
                })
              : t('от штатного расписания')
          }
          history={[]}
          progress={mx?.staffing.value ?? null}
          lang={lang}
        />
        <MiniMetric
          icon="fa-stopwatch"
          tone="blue"
          label={t('Опоздания')}
          value={mx && mx.late.value != null ? formatNumber(mx.late.value, 0, lang) : '—'}
          trend={mx ? trendPct(mx.late.value, mx.late.prev) : null}
          invert
          caption={t('случаев за месяц')}
          history={mx?.late.history ?? []}
          lang={lang}
        />
        <MiniMetric
          icon="fa-umbrella-beach"
          tone="blue"
          label={t('Дни отсутствия')}
          value={mx && mx.leaveDays.value != null ? formatNumber(mx.leaveDays.value, 0, lang) : '—'}
          trend={mx ? trendPct(mx.leaveDays.value, mx.leaveDays.prev) : null}
          invert
          caption={t('отпуск, больничный, командировка')}
          history={mx?.leaveDays.history ?? []}
          lang={lang}
        />
                  </div>
    </article>
  );
}

function MiniMetric({
  icon,
  tone,
  label,
  value,
  trend,
  invert = false,
  caption,
  history,
  progress,
  lang = 'ru',
}: {
  icon: string;
  tone: 'blue' | 'mint';
  label: string;
  value: string;
  trend: number | null;
  invert?: boolean;
  caption: string;
  history: number[];
  progress?: number | null;
  lang?: Lang;
}) {
  const good = trend == null || trend >= 0 !== invert;
                      return (
    <div className={css.mini}>
      <div className={css.miniHead}>
        <span className={`${css.iconTileSm} ${tone === 'mint' ? css.toneMint : css.toneBlue}`}>
          <i className={`fas ${icon}`} aria-hidden />
                          </span>
        <span className={css.miniLabel} title={label}>
          {label}
                          </span>
        </div>
      <div className={css.miniValueRow}>
        <span className={css.miniValue}>{value}</span>
        {trend != null && <Trend value={trend} invert={invert} lang={lang} />}
      </div>
      <div className={css.miniCaption} title={caption}>
        {caption}
            </div>
      <div className={css.miniChart}>
        {progress != null ? (
          <div className={css.progress}>
            <span style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
                </div>
        ) : history.length > 1 && history.some((v) => v > 0) ? (
          <Sparkline data={history} color={good ? '#12B89B' : '#F25C63'} />
        ) : null}
              </div>
                </div>
  );
}

function Sparkline({ data, color }: { data: number[]; color: string }) {
  const gid = `spark${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const line = data
    .map((v, i) => `${((i / (data.length - 1)) * 100).toFixed(2)},${(90 - ((v - min) / span) * 78).toFixed(2)}`)
    .join(' ');
  return (
    <svg className={css.spark} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,100 ${line} 100,100`} fill={`url(#${gid})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/* ================= Right column ================= */

const QUICK_ACTIONS = [
  { label: 'Новый сотрудник', icon: 'fa-user-plus', href: '/employees/new' },
  { label: 'Посещаемость', icon: 'fa-clock', href: '/attendance' },
  { label: 'Отпуск', icon: 'fa-calendar-check', href: '/catalog/absences' },
  { label: 'Зарплата', icon: 'fa-wallet', href: '/payroll' },
  { label: 'Отчёт', icon: 'fa-chart-bar', href: '/reports' },
  { label: 'Интеграция', icon: 'fa-link', href: '/catalog/devices' },
];

function QuickActions() {
  const { t } = useI18n();
  const [items, setItems] = useState(QUICK_ACTIONS);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const access = await apiFetch<{ bypass: boolean; allowed: string[] }>('/api/settings/my-access');
        if (cancelled) return;
        if (access.bypass) {
          setItems(QUICK_ACTIONS);
          return;
        }
        setItems(filterMegaItems(QUICK_ACTIONS, { bypass: false, allowed: access.allowed }));
      } catch {
        // Fail closed: do not expose privileged shortcuts without ACL.
        if (!cancelled) setItems([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  if (!items.length) return null;
  return (
    <section className={`${css.card} ${css.qaCard}`}>
      <h2 className={css.cardTitle}>{t('Быстрые действия')}</h2>
      <div className={css.qaGrid}>
        {items.map((a) => (
          <Link key={a.href} href={a.href} className={css.qaTile}>
            <i className={`fas ${a.icon}`} aria-hidden />
            <span>{t(a.label)}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

const CAL_COLORS = { holiday: '#F25C63', birthday: '#7C6BFF', absence: '#1768F5' } as const;
const CAL_ICONS = { holiday: 'fa-flag', birthday: 'fa-birthday-cake', absence: 'fa-plane-departure' } as const;

function CalendarPanel({ data }: { data: Overview | null }) {
  const { t, lang } = useI18n();
  const today = data?.date ?? '';
  const dateLabel = useMemo(() => {
    if (!today) return '';
    const [, m, d] = today.split('-').map(Number);
    return `${d} ${MONTHS_GEN[lang][m - 1]}`;
  }, [today, lang]);
  const events = (data?.calendar ?? []).slice(0, 4);
  const kindLabel = { holiday: t('Праздник'), birthday: t('День рождения'), absence: '' };

                      return (
    <section className={`${css.card} ${css.calCard}`}>
      <CardHeader
        icon="fa-calendar-alt"
        title={t('Календарь')}
        action={
          <PillLink href="/catalog/production-calendars" label={t('Все события')}>
            {t('Все')}
          </PillLink>
        }
      />
      {dateLabel && (
        <div className={css.calToday}>
          {t('Сегодня')}, {dateLabel}
                </div>
              )}
      <ol className={css.timeline}>
        {events.length > 0 && <span aria-hidden className={css.timelineRail} />}
        {events.map((ev) => (
          <li key={ev.id} className={css.timelineItem}>
            <time className={css.timelineTime}>{dayLabel(ev.date, today, lang, t)}</time>
            <span className={css.timelineDotWrap}>
              <span className={css.timelineDot} style={{ background: CAL_COLORS[ev.kind] }} />
            </span>
            <div className={css.timelineBody}>
              {ev.employeeId ? (
                <Link href={`/employees/${ev.employeeId}`} className={css.timelineTitle} title={ev.title}>
                  {ev.title}
                </Link>
              ) : (
                <div className={css.timelineTitle} title={ev.title}>
                  {ev.title}
        </div>
      )}
              <div className={css.timelineSub}>
                <i className={`fas ${CAL_ICONS[ev.kind]}`} aria-hidden />{' '}
                {[kindLabel[ev.kind], ev.subtitle].filter(Boolean).join(' · ')}
              </div>
            </div>
                  </li>
                ))}
        {data && !events.length && <li className={css.empty}>{t('Ближайших событий нет')}</li>}
      </ol>
    </section>
  );
}

const ACTIVITY_ICON: Record<Overview['activity'][number]['kind'], string> = {
  mark_in: 'fa-sign-in-alt',
  mark_out: 'fa-sign-out-alt',
  mark: 'fa-fingerprint',
  absence: 'fa-calendar-plus',
  hire: 'fa-user-plus',
};

function RecentActivity({ data }: { data: Overview | null }) {
  const { t, lang } = useI18n();
  const items = (data?.activity ?? []).slice(0, 5);
  const describe = (a: Overview['activity'][number]) => {
    const base = {
      mark_in: t('Отметка прихода'),
      mark_out: t('Отметка ухода'),
      mark: t('Отметка'),
      absence: t('Заявка на отсутствие'),
      hire: t('Добавлен новый сотрудник'),
    }[a.kind];
    return a.detail ? `${base} · ${a.detail}` : base;
  };

  return (
    <section className={`${css.card} ${css.actCard}`}>
      <CardHeader
        icon="fa-wave-square"
        title={t('Последняя активность')}
        action={
          <PillLink href="/attendance/latest" label={t('Вся активность')}>
            {t('Все')}
          </PillLink>
        }
      />
      <ul className={css.actList}>
        {items.map((a) => (
          <li key={a.id} className={css.actItem}>
            {a.kind === 'hire' || !a.photoUrl ? (
              <span className={`${css.actIcon} ${css.toneBlue}`}>
                <i className={`fas ${ACTIVITY_ICON[a.kind]}`} aria-hidden />
              </span>
            ) : (
              <Avatar src={a.photoUrl} name={a.name} size={36} />
            )}
            <div className={css.actBody}>
              {a.employeeId ? (
                <Link href={`/employees/${a.employeeId}`} className={css.actName}>
                  {a.name}
                </Link>
              ) : (
                <div className={css.actName}>{a.name}</div>
              )}
              <div className={css.actText} title={describe(a)}>
                {describe(a)}
    </div>
            </div>
            <time className={css.actTime}>{data ? timeAgo(a.at, data.date, lang, t) : ''}</time>
          </li>
        ))}
        {data && !items.length && <li className={css.empty}>{t('Пока нет активности')}</li>}
      </ul>
    </section>
  );
}
