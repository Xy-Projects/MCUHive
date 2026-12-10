import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Download } from 'lucide-react';
import { api } from '../api';
import type { Device, TelemetryPoint } from '../types';

const PALETTE = ['#f59e0b', '#38bdf8', '#a78bfa', '#10b981', '#fb7185', '#f97316', '#2dd4bf'];
const WINDOWS = ['5m', '15m', '1h', '6h', '24h', '7d'];

interface Series {
  key: string;
  label: string;
  unit: string;
  color: string;
  dashed: boolean;
  points: { t: number; v: number; ts: string }[];
}

interface TrendChartProps {
  device: Device;
  points: TelemetryPoint[];
  window: string;
  onWindowChange: (w: string) => void;
  height?: number;
}

export const TrendChart: React.FC<TrendChartProps> = ({
  device,
  points,
  window: activeWindow,
  onWindowChange,
  height = 240,
}) => {
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(620);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const applyWidth = (w: number) => {
      if (w > 0) setChartWidth(Math.max(300, Math.round(w)));
    };
    const cs = getComputedStyle(el);
    applyWidth(
      el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0),
    );
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        applyWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const compLookup = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of device.components) {
      m.set(c.id, c.name);
    }
    return m;
  }, [device.components]);

  const seriesList: Series[] = useMemo(() => {
    const grouped = new Map<string, Series>();
    let colorIdx = 0;

    for (const pt of points) {
      const key = `${pt.component_id}::${pt.metric}`;
      let s = grouped.get(key);
      if (!s) {
        const compName = compLookup.get(pt.component_id) ?? pt.component_id;
        const metricTag =
          pt.metric === 'setpoint'
            ? 'Setpoint'
            : pt.metric === 'secondary'
              ? pt.unit
              : !pt.metric || pt.metric === 'value'
                ? 'Readback'
                : pt.metric;
        s = {
          key,
          label: `${compName} (${metricTag})`,
          unit: pt.unit,
          color: PALETTE[colorIdx % PALETTE.length],
          dashed: pt.metric === 'setpoint',
          points: [],
        };
        colorIdx++;
        grouped.set(key, s);
      }
      const t = Date.parse(pt.timestamp);
      if (!Number.isNaN(t)) {
        s.points.push({ t, v: pt.value, ts: pt.timestamp });
      }
    }

    const list = Array.from(grouped.values());
    for (const s of list) {
      s.points.sort((a, b) => a.t - b.t);
    }
    return list;
  }, [points, compLookup]);

  const visibleSeries = seriesList.filter((s) => !hiddenKeys.has(s.key));

  // Compute global time domain and per-series normalized Y or shared Y if same unit
  const allTimes = visibleSeries.flatMap((s) => s.points.map((p) => p.t));
  const minT = allTimes.length ? Math.min(...allTimes) : Date.now() - 60_000;
  const maxT = allTimes.length ? Math.max(...allTimes) : Date.now();
  const spanT = Math.max(1000, maxT - minT);

  // Use shared Y scale when all visible series share a unit; otherwise normalize each series cleanly
  const distinctUnits = new Set(visibleSeries.map((s) => s.unit));
  const sharedScale = distinctUnits.size <= 1;

  const sharedMinMax = useMemo(() => {
    const vals = visibleSeries.flatMap((s) => s.points.map((p) => p.v));
    if (!vals.length) return { min: 0, max: 100 };
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = Math.max(1, (hi - lo) * 0.14);
    return { min: lo - pad, max: hi + pad };
  }, [visibleSeries]);

  const svgW = chartWidth;
  const svgH = height;
  const padL = 52;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const plotW = Math.max(80, svgW - padL - padR);
  const plotH = svgH - padT - padB;
  const timeFracs = svgW >= 780 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1];

  const mapX = (t: number) => padL + ((t - minT) / spanT) * plotW;

  const mapYForSeries = (s: Series, v: number) => {
    let lo = sharedMinMax.min;
    let hi = sharedMinMax.max;
    if (!sharedScale) {
      const vals = s.points.map((p) => p.v);
      lo = Math.min(...vals);
      hi = Math.max(...vals);
      const pad = Math.max(1, (hi - lo) * 0.15);
      lo -= pad;
      hi += pad;
    }
    const frac = (v - lo) / Math.max(0.001, hi - lo);
    return padT + (1 - frac) * plotH;
  };

  // Distinct sorted timestamps for hover snapping
  const timeline = useMemo(() => {
    const set = new Set<number>();
    for (const s of visibleSeries) {
      for (const p of s.points) set.add(p.t);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [visibleSeries]);

  const hoverTime = hoverIdx !== null && timeline[hoverIdx] !== undefined ? timeline[hoverIdx] : null;

  const updateHoverAtClientX = (svg: SVGSVGElement, clientX: number, clientY: number) => {
    if (!timeline.length) return;
    let relX: number;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      relX = pt.matrixTransform(ctm.inverse()).x;
    } else {
      const rect = svg.getBoundingClientRect();
      relX = ((clientX - rect.left) / Math.max(1, rect.width)) * svgW;
    }
    const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
    const targetT = minT + ratio * spanT;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < timeline.length; i++) {
      const d = Math.abs(timeline[i] - targetT);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    updateHoverAtClientX(e.currentTarget, e.clientX, e.clientY);
  };

  const handleTouch = (e: React.TouchEvent<SVGSVGElement>) => {
    const t = e.touches[0];
    if (t) updateHoverAtClientX(e.currentTarget, t.clientX, t.clientY);
  };

  const toggleSeries = (key: string) => {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const formatTime = (ms: number) => {
    const d = new Date(ms);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  const nearestPoint = (s: Series, t: number) => {
    if (!s.points.length) return null;
    let best = s.points[0];
    let bestD = Math.abs(best.t - t);
    for (const p of s.points) {
      const d = Math.abs(p.t - t);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  };

  return (
    <div ref={containerRef} className="chart-container">
      <div className="chart-controls">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 600 }}>
          <Activity size={15} color="#38bdf8" />
          <span>{device.name} — Pin & Setpoint Trends</span>
          {!sharedScale && visibleSeries.length > 1 && (
            <span className="tag" style={{ fontSize: 10 }}>
              Normalized multi-unit scale
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="window-pills">
            {WINDOWS.map((w) => (
              <button
                key={w}
                className={`window-pill ${activeWindow === w ? 'active' : ''}`}
                onClick={() => onWindowChange(w)}
              >
                {w}
              </button>
            ))}
          </div>
          <a
            href={api.getTelemetryExportUrl(device.id, activeWindow, 'raw', 'csv')}
            className="btn btn-sm"
            style={{ textDecoration: 'none', padding: '4px 8px', fontSize: 11 }}
            title="Download CSV telemetry export"
          >
            <Download size={11} /> CSV
          </a>
          <a
            href={api.getTelemetryExportUrl(device.id, activeWindow, 'raw', 'json')}
            className="btn btn-sm"
            style={{ textDecoration: 'none', padding: '4px 8px', fontSize: 11 }}
            title="Download JSON telemetry export"
          >
            <Download size={11} /> JSON
          </a>
        </div>
      </div>

      {seriesList.length === 0 ? (
        <div
          style={{
            height: 160,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-muted)',
            fontSize: 13,
          }}
        >
          No telemetry recorded in the last {activeWindow} yet. Connect this device or adjust a control to start logging trends.
        </div>
      ) : (
        <>
          <div className="legend-row">
            {seriesList.map((s) => {
              const latest = s.points[s.points.length - 1];
              const muted = hiddenKeys.has(s.key);
              const hovered = hoverTime !== null ? nearestPoint(s, hoverTime) : null;
              const shown = hovered ?? latest;
              return (
                <button
                  key={s.key}
                  className={`legend-item ${muted ? 'muted' : ''}`}
                  onClick={() => toggleSeries(s.key)}
                  title="Click to toggle series"
                >
                  <span
                    style={{
                      width: 10,
                      height: 3,
                      borderRadius: 2,
                      background: s.color,
                      borderBottom: s.dashed ? '1px dashed #fff' : undefined,
                    }}
                  />
                  <span>{s.label}</span>
                  {shown && (
                    <strong className="mono" style={{ color: s.color }}>
                      {shown.v}
                      {s.unit !== 'state' ? ` ${s.unit}` : ''}
                    </strong>
                  )}
                </button>
              );
            })}
          </div>

          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            width={svgW}
            height={svgH}
            style={{ width: '100%', height, display: 'block', overflow: 'visible', cursor: 'crosshair', touchAction: 'pan-y' }}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHoverIdx(null)}
            onTouchStart={handleTouch}
            onTouchMove={handleTouch}
            onTouchEnd={() => setHoverIdx(null)}
          >
            {/* Horizontal grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = padT + frac * plotH;
              const labelVal = sharedScale
                ? (sharedMinMax.max - frac * (sharedMinMax.max - sharedMinMax.min)).toFixed(1)
                : `${Math.round((1 - frac) * 100)}%`;
              return (
                <g key={frac}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={svgW - padR}
                    y2={y}
                    stroke="var(--border)"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 7}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="var(--text-muted)"
                    fontSize="10"
                    fontFamily="var(--mono)"
                  >
                    {labelVal}
                  </text>
                </g>
              );
            })}

            {/* Time ticks */}
            {timeFracs.map((frac) => {
              const x = padL + frac * plotW;
              const t = minT + frac * spanT;
              return (
                <text
                  key={frac}
                  x={x}
                  y={svgH - 6}
                  textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
                  fill="var(--text-muted)"
                  fontSize="10"
                  fontFamily="var(--mono)"
                >
                  {formatTime(t)}
                </text>
              );
            })}

            {/* Data paths */}
            {visibleSeries.map((s) => {
              if (s.points.length === 0) return null;
              if (s.points.length === 1) {
                const p = s.points[0];
                return (
                  <circle
                    key={s.key}
                    cx={mapX(p.t)}
                    cy={mapYForSeries(s, p.v)}
                    r="4"
                    fill={s.color}
                    stroke="var(--bg-surface)"
                    strokeWidth="1.5"
                  />
                );
              }
              const d = s.points
                .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapYForSeries(s, p.v).toFixed(1)}`)
                .join(' ');
              return (
                <path
                  key={s.key}
                  d={d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.dashed ? 1.8 : 2.1}
                  strokeDasharray={s.dashed ? '5 4' : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              );
            })}

            {/* Hover crosshair */}
            {hoverTime !== null && (() => {
              const hx = mapX(hoverTime);
              const labelW = 84;
              const pillX = hx + 8 + labelW > svgW - padR ? Math.max(padL + 2, hx - labelW - 8) : hx + 8;
              return (
                <g style={{ pointerEvents: 'none' }}>
                  <line
                    x1={hx}
                    y1={padT}
                    x2={hx}
                    y2={padT + plotH}
                    stroke="var(--text-muted)"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  {visibleSeries.map((s) => {
                    const pt = nearestPoint(s, hoverTime);
                    if (!pt) return null;
                    return (
                      <circle
                        key={s.key}
                        cx={mapX(pt.t)}
                        cy={mapYForSeries(s, pt.v)}
                        r="3.8"
                        fill={s.color}
                        stroke="var(--bg-surface)"
                        strokeWidth="1.5"
                      />
                    );
                  })}
                  <rect
                    x={pillX}
                    y={padT + 2}
                    width={labelW}
                    height={17}
                    rx={4}
                    fill="var(--bg-surface)"
                    stroke="var(--border-strong)"
                    strokeWidth="1"
                    opacity="0.95"
                  />
                  <text
                    x={pillX + labelW / 2}
                    y={padT + 13.5}
                    textAnchor="middle"
                    fill="var(--text-primary)"
                    fontSize="10"
                    fontFamily="var(--mono)"
                  >
                    {formatTime(hoverTime)}
                  </text>
                </g>
              );
            })()}
          </svg>
        </>
      )}
    </div>
  );
};
