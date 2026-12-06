import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RangeWheel, type RangeWheelOption } from '../../molecules/RangeWheel/RangeWheel';
import './SpendChart.css';

export interface SpendChartBar {
  /** Spend in this slot; null when it's still in the future (the line stops before it, not counted). */
  value: number | null;
  /** The same slot in the period it's compared with; null when that period has none. */
  prev: number | null;
  /** "Martes 27 oct", "Semana del 3 al 9 ago" */
  title: string;
  /** Quieter second line: "14:00 a 14:30", "Mañana · 6:00 a 12:00" */
  sub?: string;
  /** "Oct" / "Sep", "Hoy" / "Ayer", "3 ago" / "2 feb" */
  curLabel: string;
  prevLabel: string;
}

const H = 64; // px, the drawing area (the tooltip lives in the 40 px above it)
const PAD = 4; // px, breathing room at the top and bottom of the lines

/** Running total of a series; a null (future) slot stays null so the line stops there. */
function running(values: (number | null)[]): (number | null)[] {
  let sum = 0;
  return values.map((v) => (v === null ? null : (sum += v)));
}

/**
 * Spend as two quiet lines: the running total of this period and of the one before it, drawn on the same scale
 * so the gap between them is honest (above the old line means more spent by now). The ranges sit underneath on a
 * sideways wheel (the chosen one in the middle). Touch, drag or hover: a marker follows the finger and the
 * tooltip gives both totals up to that point. Both ends of the range are labeled under the lines.
 */
export function SpendChart<T extends string>({ bars, format, unit, ranges, range, onRange, label, ends }: {
  bars: SpendChartBar[];
  /** Number only, no currency: "100.000". */
  format: (n: number) => string;
  unit?: string;
  ranges: RangeWheelOption<T>[];
  range: T;
  onRange: (v: T) => void;
  label?: string;
  /** Labels under the first and last point: "1 oct" … "31 oct". */
  ends?: [string, string];
}) {
  const root = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [shift, setShift] = useState(0);
  const pressed = useRef(false);

  const n = bars.length;
  const cur = useMemo(() => running(bars.map((b) => b.value)), [bars]);
  const prev = useMemo(() => running(bars.map((b) => b.prev)), [bars]);
  // both lines share one scale
  const top = useMemo(() => Math.max(1, ...cur.map((v) => v ?? 0), ...prev.map((v) => v ?? 0)), [cur, prev]);
  const lastCur = useMemo(() => {
    for (let i = cur.length - 1; i >= 0; i--) if (cur[i] !== null) return i;
    return -1;
  }, [cur]);

  const px = (i: number) => (n > 1 ? (i / (n - 1)) * 100 : 50); // % across
  const py = (v: number) => PAD + (1 - v / top) * (H - PAD * 2); // px down from the top of the drawing
  const points = (series: (number | null)[]) =>
    series.flatMap((v, i) => (v === null ? [] : [`${px(i).toFixed(2)},${py(v).toFixed(2)}`])).join(' ');

  // a new range starts clean
  useEffect(() => setSel(null), [range, n]);

  // tapping anywhere else closes the tooltip
  useEffect(() => {
    if (sel === null) return;
    const off = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setSel(null);
    };
    addEventListener('pointerdown', off);
    return () => removeEventListener('pointerdown', off);
  }, [sel]);

  const pick = (clientX: number) => {
    const el = plot.current;
    if (!el || !n) return;
    const r = el.getBoundingClientRect();
    const t = r.width > 0 ? (clientX - r.left) / r.width : 0;
    const best = Math.max(0, Math.min(n - 1, Math.round(t * (n - 1))));
    setSel((s) => {
      // a light tick on each new point while scrubbing (Android; iOS ignores it)
      if (s !== null && s !== best) navigator.vibrate?.(1);
      return best;
    });
  };

  // keep the tooltip inside the screen
  useLayoutEffect(() => {
    if (sel === null || !plot.current) return;
    const W = plot.current.offsetWidth;
    const cx = (px(sel) / 100) * W;
    const w = tip.current?.offsetWidth ?? 0;
    const pad = 8;
    setShift(Math.max(-pad, Math.min(W + pad - w, cx - w / 2)) - (cx - w / 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, bars]);

  const b = sel !== null ? bars[sel] : null;
  const curAt = sel !== null ? cur[sel] : null;
  const prevAt = sel !== null ? prev[sel] : null;
  const total = cur[lastCur] ?? 0;
  const dotBottom = (v: number) => H - py(v) - 3; // px from the bottom of the plot box, centered on a 6 px marker

  return (
    <div ref={root} className="ds-chart">
      <div
        ref={plot}
        className={`ds-chart__plot${b ? ' is-picking' : ''}`}
        tabIndex={0}
        role="group"
        aria-label={`${label ?? 'Gasto'}: ${format(total)}${unit ? ` ${unit}` : ''}. Usá las flechas para recorrer el gráfico.`}
        onPointerDown={(e) => {
          pressed.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          pick(e.clientX);
        }}
        onPointerMove={(e) => (pressed.current || e.pointerType === 'mouse') && pick(e.clientX)}
        onPointerUp={() => (pressed.current = false)}
        onPointerCancel={() => (pressed.current = false)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && !pressed.current && setSel(null)}
        onKeyDown={(e) => {
          if (!n) return;
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            const d = e.key === 'ArrowRight' ? 1 : -1;
            setSel((s) => Math.max(0, Math.min(n - 1, (s ?? (d > 0 ? -1 : n)) + d)));
          } else if (e.key === 'Escape') setSel(null);
        }}
      >
        <svg className="ds-chart__svg" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <line className="ds-chart__base" x1="0" x2="100" y1={H - PAD} y2={H - PAD} />
          {n > 0 && <polyline className="ds-chart__path is-prev" points={points(prev)} />}
          {n > 0 && <polyline className="ds-chart__path is-cur" points={points(cur)} />}
        </svg>
        {/* today's end of the line (always there, so you can see where you are) */}
        {sel === null && lastCur >= 0 && cur[lastCur] !== null && (
          <span className="ds-chart__end" style={{ left: `${px(lastCur)}%`, bottom: dotBottom(cur[lastCur] as number) }} aria-hidden="true" />
        )}
        {b && sel !== null && (
          <>
            <span className="ds-chart__line" style={{ left: `${px(sel)}%` }} aria-hidden="true" />
            {prevAt !== null && <span className="ds-chart__pt is-prev" style={{ left: `${px(sel)}%`, bottom: dotBottom(prevAt) }} aria-hidden="true" />}
            {curAt !== null && <span className="ds-chart__pt is-cur" style={{ left: `${px(sel)}%`, bottom: dotBottom(curAt) }} aria-hidden="true" />}
            <div ref={tip} className="ds-chart__tip" style={{ left: `${px(sel)}%`, transform: `translateX(calc(-50% + ${shift}px))` }} role="status" aria-live="polite">
              <span className="ds-chart__tip-head">
                <span className="ds-chart__tip-title">{b.title}</span>
                {b.sub && <span className="ds-chart__tip-label">{b.sub}</span>}
              </span>
              {curAt !== null && (
                <span className="ds-chart__tip-row">
                  <span className="ds-chart__dot is-cur" aria-hidden="true" />
                  <span className="ds-chart__tip-label">{b.curLabel}</span>
                  <span>{format(curAt)}</span>
                  {unit && <span className="ds-chart__tip-label">{unit}</span>}
                </span>
              )}
              {prevAt !== null && (
                <span className="ds-chart__tip-row">
                  <span className="ds-chart__dot is-prev" aria-hidden="true" />
                  <span className="ds-chart__tip-label">{b.prevLabel}</span>
                  <span>{format(prevAt)}</span>
                  {unit && <span className="ds-chart__tip-label">{unit}</span>}
                </span>
              )}
            </div>
          </>
        )}
      </div>
      {ends && n > 0 && (
        <div className="ds-chart__ends" aria-hidden="true">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </div>
      )}
      <RangeWheel value={range} onChange={onRange} options={ranges} label="Rango del gráfico" />
    </div>
  );
}
