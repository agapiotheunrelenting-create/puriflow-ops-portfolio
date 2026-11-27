import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/* Small charts for Activity, drawn in SVG with the app's tokens (no chart library). Two waters, two validated colours
   (--s-remin, --s-alk; light and dark checked with the dataviz validator, 12 November). Bars at most 24px thick with
   a 4px rounded end, 2px surface gaps between stacked segments, hairline grid, a legend whenever two series show,
   a tooltip on hover or focus, and every chart's numbers in a table for screen readers. */

export interface Seg { label: string; value: number; tone: 'remin' | 'alk' | 'one' }
const fmt = (n: number) => n.toLocaleString('en-ZA');

/* The chart draws at its real width, so its text stays at its true size on any screen. */
function useWidth(fallback = 640) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => setW(Math.max(260, Math.round(el.getBoundingClientRect().width)));
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = [1, 2, 2.5, 5, 10].find((m) => m * p >= v)!;
  return n * p;
}

/** A rounded-end bar: 4px radius at the data end, square at the baseline. */
function barPath(x: number, y: number, w: number, h: number, horizontal: boolean, rounded: boolean) {
  const r = rounded ? Math.min(4, (horizontal ? h : w) / 2, horizontal ? w : h) : 0;
  if (h <= 0 || w <= 0) return '';
  if (!horizontal) return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}

export function Legend({ items }: { items: { label: string; tone: Seg['tone'] }[] }) {
  return (
    <ul className="legend">
      {items.map((i) => <li key={i.label}><span className={`legend__sw tone--${i.tone}`} aria-hidden="true" />{i.label}</li>)}
    </ul>
  );
}

function Tip({ tip }: { tip: { x: number; y: number; lines: string[]; w?: number } | null }) {
  if (!tip) return null;
  /* kept inside the chart: at a right-edge bar on a phone it never widens the page */
  const half = 80;
  const left = tip.w ? Math.min(Math.max(tip.x, half), Math.max(half, tip.w - half)) : tip.x;
  return <div className="chart-tip" style={{ left, top: tip.y }} role="status">{tip.lines.map((l, i) => <div key={i} className={i ? '' : 'chart-tip__head'}>{l}</div>)}</div>;
}

/** Columns over a category axis (days, hours): stacked when a column has two segments. */
export function Columns({ data, label, height = 190, tick }: { data: { key: string; label: string; segs: Seg[] }[]; label: string; height?: number; tick: (i: number) => string }) {
  const [tip, setTip] = useState<{ x: number; y: number; lines: string[]; w?: number } | null>(null);
  const [box, W] = useWidth();
  const H = height; const left = 40; const bottom = 24; const top = 10;
  const max = niceMax(Math.max(1, ...data.map((d) => d.segs.reduce((s, x) => s + x.value, 0))));
  const plotH = H - bottom - top; const plotW = W - left - 4;
  const band = plotW / Math.max(1, data.length);
  const bw = Math.min(24, Math.max(3, band * 0.62));
  const ticks = [0, max / 2, max];
  const every = Math.max(1, Math.ceil(46 / band)); /* an axis label at least every 46px, never touching */
  return (
    <div className="chart" ref={box} onMouseLeave={() => setTip(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label} className="chart__svg">
        {ticks.map((t) => {
          const y = top + plotH - (t / max) * plotH;
          return <g key={t}><line x1={left} x2={W} y1={y} y2={y} className="chart__grid" /><text x={left - 6} y={y + 4} className="chart__tick" textAnchor="end">{fmt(Math.round(t))}</text></g>;
        })}
        {data.map((d, i) => {
          const x = left + i * band + (band - bw) / 2;
          let y = top + plotH;
          const total = d.segs.reduce((s, x2) => s + x2.value, 0);
          const shown = d.segs.filter((s) => s.value > 0);
          return (
            <g key={d.key} tabIndex={0} className="chart__hit"
              onMouseEnter={(e) => { const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); setTip({ w: r.width, x: ((x + bw / 2) / W) * r.width, y: ((top + plotH - (total / max) * plotH) / H) * r.height, lines: [d.label, ...d.segs.map((s) => `${s.label}: ${fmt(s.value)}`)] }); }}
              onFocus={(e) => { const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); setTip({ w: r.width, x: ((x + bw / 2) / W) * r.width, y: ((top + plotH - (total / max) * plotH) / H) * r.height, lines: [d.label, ...d.segs.map((s) => `${s.label}: ${fmt(s.value)}`)] }); }}
              onBlur={() => setTip(null)}>
              <rect x={left + i * band} y={top} width={band} height={plotH} fill="transparent" />
              {shown.map((s, j) => {
                const h = (s.value / max) * plotH;
                y -= h;
                const last = j === shown.length - 1;
                const gap = j > 0 ? 2 : 0; /* the 2px surface gap between stacked segments */
                return <path key={s.label} d={barPath(x, y, bw, Math.max(0, h - gap), false, last)} className={`tone--${s.tone}`} />;
              })}
              {i % every === 0 && <text x={x + bw / 2} y={H - 6} className="chart__tick" textAnchor="middle">{tick(i)}</text>}
            </g>
          );
        })}
      </svg>
      <Tip tip={tip} />
      <div className="sr-only"><table><caption>{label}</caption><tbody>{data.map((d) => <tr key={d.key}><th>{d.label}</th>{d.segs.map((s) => <td key={s.label}>{s.label}: {s.value}</td>)}</tr>)}</tbody></table></div>
    </div>
  );
}

/** Horizontal bars, one row each (bottle sizes, how often customers came), the total at the bar's end. */
export function Bars({ data, label, unit }: { data: { key: string; label: string; segs: Seg[] }[]; label: string; unit: string }) {
  const [tip, setTip] = useState<{ x: number; y: number; lines: string[]; w?: number } | null>(null);
  const [box, W] = useWidth();
  const rowH = 30; const left = 110; const right = 64;
  const H = Math.max(rowH, data.length * rowH) + 4;
  const max = Math.max(1, ...data.map((d) => d.segs.reduce((s, x) => s + x.value, 0)));
  const plotW = W - left - right;
  return (
    <div className="chart" ref={box} onMouseLeave={() => setTip(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label} className="chart__svg">
        {data.map((d, i) => {
          const y = i * rowH + (rowH - 18) / 2;
          const total = d.segs.reduce((s, x) => s + x.value, 0);
          let x = left;
          const shown = d.segs.filter((s) => s.value > 0);
          const show = (e: React.SyntheticEvent<SVGGElement>) => { const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect(); setTip({ w: r.width, x: ((left + (total / max) * plotW) / W) * r.width, y: (y / H) * r.height, lines: [d.label, ...d.segs.map((s) => `${s.label}: ${fmt(s.value)}`)] }); };
          return (
            <g key={d.key} tabIndex={0} className="chart__hit" onMouseEnter={show} onFocus={show} onBlur={() => setTip(null)}>
              <rect x={0} y={i * rowH} width={W} height={rowH} fill="transparent" />
              <text x={left - 10} y={y + 13} className="chart__label" textAnchor="end">{d.label}</text>
              {shown.map((s, j) => {
                const w = (s.value / max) * plotW;
                const gap = j > 0 ? 2 : 0;
                const path = barPath(x + gap, y, Math.max(0, w - gap), 18, true, j === shown.length - 1);
                x += w;
                return <path key={s.label} d={path} className={`tone--${s.tone}`} />;
              })}
              <text x={left + (total / max) * plotW + 8} y={y + 13} className="chart__value">{fmt(total)} {unit}</text>
            </g>
          );
        })}
      </svg>
      <Tip tip={tip} />
      <div className="sr-only"><table><caption>{label}</caption><tbody>{data.map((d) => <tr key={d.key}><th>{d.label}</th><td>{d.segs.map((s) => `${s.label}: ${s.value}`).join(', ')}</td></tr>)}</tbody></table></div>
    </div>
  );
}

export const ChartCard = ({ title, legend, children, wide }: { title: string; legend?: ReactNode; children: ReactNode; wide?: boolean }) => (
  <section className={`panel chart-card${wide ? ' chart-card--wide' : ''}`} aria-label={title}>
    <div className="chart-card__head"><h2 className="section-title">{title}</h2>{legend}</div>
    {children}
  </section>
);
