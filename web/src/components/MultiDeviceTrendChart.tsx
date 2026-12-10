import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity } from 'lucide-react';
import type { Device, TelemetryPoint } from '../types';

const PALETTE = [
  '#f59e0b',
  '#38bdf8',
  '#10b981',
  '#a78bfa',
  '#fb7185',
  '#f97316',
  '#2dd4bf',
  '#e879f9',
];
const WINDOWS = ['5m', '15m', '1h', '6h', '24h', '7d', '30d'];
const BUCKETS = [
  { id: 'raw', label: 'Raw' },
  { id: '1m', label: '1m avg' },
  { id: '5m', label: '5m avg' },
  { id: '1h', label: '1h avg' },
];

interface OverlaySeries {
  key: string;
  label: string;
  unit: string;
  color: string;
  dashed: boolean;
  points: { t: number; v: number }[];
}

interface MultiDeviceTrendChartProps {
  siteName: string;
  devices: Device[];
  points: TelemetryPoint[];
  window: string;
  bucket: string;
  onWindowChange: (w: string) => void;
  onBucketChange: (b: string) => void;
}

export const MultiDeviceTrendChart: React.FC<MultiDeviceTrendChartProps> = ({
  siteName,
  devices,
  points,
  window: activeWindow,
  bucket,
  onWindowChange,
  onBucketChange,
}) => {
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(860);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const applyWidth = (w: number) => {
      if (w > 0) setChartWidth(Math.max(320, Math.round(w)));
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

  const labelLookup = useMemo(() => {
    const devMap = new Map<string, string>();
    const compMap = new Map<string, string>();
    for (const d of devices) {
      devMap.set(d.id, d.name);
      for (const c of d.components) {
        compMap.set(c.id, c.name);
      }
    }
    return { devMap, compMap };
  }, [devices]);

  const seriesList: OverlaySeries[] = useMemo(() => {
    const grouped = new Map<string, OverlaySeries>();
    let idx = 0;
    for (const pt of points) {
      const key = `${pt.device_id}::${pt.component_id}::${pt.metric}`;
      let s = grouped.get(key);
      if (!s) {
        const dname = labelLookup.devMap.get(pt.device_id) ?? pt.device_id;
        const cname = labelLookup.compMap.get(pt.component_id) ?? pt.component_id;
        const mtag =
          pt.metric === 'setpoint'
            ? 'SP'
            : pt.metric === 'secondary'
              ? pt.unit
              : pt.metric && pt.metric !== 'value'
                ? pt.metric
                : '';
        s = {
          key,
          label: `${dname} · ${cname}${mtag ? ` (${mtag})` : ''}`,
          unit: pt.unit,
          color: PALETTE[idx % PALETTE.length],
          dashed: pt.metric === 'setpoint',
          points: [],
        };
        idx++;
        grouped.set(key, s);
      }
      const t = Date.parse(pt.timestamp);
      if (!Number.isNaN(t)) s.points.push({ t, v: pt.value });
    }
    const list = Array.from(grouped.values());
    for (const s of list) s.points.sort((a, b) => a.t - b.t);
    return list;
  }, [points, labelLookup]);

  const visibleSeries = seriesList.filter((s) => !hiddenKeys.has(s.key));
  const allTimes = visibleSeries.flatMap((s) => s.points.map((p) => p.t));
  const minT = allTimes.length ? Math.min(...allTimes) : Date.now() - 60_000;
  const maxT = allTimes.length ? Math.max(...allTimes) : Date.now();
  const spanT = Math.max(1000, maxT - minT);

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
  const svgH = 290;
  const padL = 52;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = Math.max(80, svgW - padL - padR);
  const plotH = svgH - padT - padB;
  const timeFracs = svgW >= 780 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1];

  const mapX = (t: number) => padL + ((t - minT) / spanT) * plotW;
  const mapY = (s: OverlaySeries, v: number) => {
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
    return padT + (1 - (v - lo) / Math.max(0.001, hi - lo)) * plotH;
  };

  const timeline = useMemo(() => {
    const set = new Set<number>();
    for (const s of visibleSeries) for (const p of s.points) set.add(p.t);
    return Array.from(set).sort((a, b) => a - b);
  }, [visibleSeries]);

  const hoverTime = hoverIdx !== null && timeline[hoverIdx] !== undefined ? timeline[hoverIdx] : null;

  const nearest = (s: OverlaySeries, t: number) => {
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

  const formatTime = (ms: number) =>
    new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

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
    let bestD = Infinity;
    for (let i = 0; i < timeline.length; i++) {
      const d = Math.abs(timeline[i] - targetT);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  return (
    <div ref={containerRef} className="chart-container">
      <div className="chart-controls">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700 }}>
          <Activity size={16} color="var(--accent)" />
          <span>{siteName} — Multi-Device Overlay Comparison</span>
          {!sharedScale && visibleSeries.length > 1 && (
            <span className="tag" style={{ fontSize: 10 }}>
              Normalized multi-unit scale
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="window-pills">
            {BUCKETS.map((b) => (
              <button
                key={b.id}
                className={`window-pill ${bucket === b.id ? 'active' : ''}`}
                onClick={() => onBucketChange(b.id)}
              >
                {b.label}
              </button>
            ))}
          </div>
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
        </div>
      </div>

      {seriesList.length === 0 ? (
        <div style={{ height: 150, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
          No telemetry found across {siteName} in the last {activeWindow}.
        </div>
      ) : (
        <>
          <div className="legend-row">
            {seriesList.map((s) => {
              const muted = hiddenKeys.has(s.key);
              const pt = hoverTime !== null ? nearest(s, hoverTime) : s.points[s.points.length - 1];
              return (
                <button
                  key={s.key}
                  className={`legend-item ${muted ? 'muted' : ''}`}
                  onClick={() =>
                    setHiddenKeys((prev) => {
                      const next = new Set(prev);
                      if (next.has(s.key)) next.delete(s.key);
                      else next.add(s.key);
                      return next;
                    })
                  }
                >
                  <span style={{ width: 10, height: 3, borderRadius: 2, background: s.color }} />
                  <span>{s.label}</span>
                  {pt && (
                    <strong className="mono" style={{ color: s.color }}>
                      {pt.v}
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
            style={{ width: '100%', height: svgH, display: 'block', overflow: 'visible', cursor: 'crosshair', touchAction: 'pan-y' }}
            onMouseMove={(e) => updateHoverAtClientX(e.currentTarget, e.clientX, e.clientY)}
            onMouseLeave={() => setHoverIdx(null)}
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) updateHoverAtClientX(e.currentTarget, t.clientX, t.clientY);
            }}
            onTouchMove={(e) => {
              const t = e.touches[0];
              if (t) updateHoverAtClientX(e.currentTarget, t.clientX, t.clientY);
            }}
            onTouchEnd={() => setHoverIdx(null)}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = padT + frac * plotH;
              const labelVal = sharedScale
                ? (sharedMinMax.max - frac * (sharedMinMax.max - sharedMinMax.min)).toFixed(1)
                : `${Math.round((1 - frac) * 100)}%`;
              return (
                <g key={frac}>
                  <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="var(--border)" strokeWidth="1" />
                  <text x={padL - 7} y={y + 3.5} textAnchor="end" fill="var(--text-muted)" fontSize="10" fontFamily="var(--mono)">
                    {labelVal}
                  </text>
                </g>
              );
            })}
            {timeFracs.map((frac) => (
              <text
                key={frac}
                x={padL + frac * plotW}
                y={svgH - 6}
                textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
                fill="var(--text-muted)"
                fontSize="10"
                fontFamily="var(--mono)"
              >
                {formatTime(minT + frac * spanT)}
              </text>
            ))}
            {visibleSeries.map((s) => {
              if (s.points.length === 0) return null;
              if (s.points.length === 1) {
                const p = s.points[0];
                return (
                  <circle
                    key={s.key}
                    cx={mapX(p.t)}
                    cy={mapY(s, p.v)}
                    r="4"
                    fill={s.color}
                    stroke="var(--bg-surface)"
                    strokeWidth="1.5"
                  />
                );
              }
              const d = s.points
                .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(s, p.v).toFixed(1)}`)
                .join(' ');
              return (
                <path
                  key={s.key}
                  d={d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.dashed ? 1.8 : 2.2}
                  strokeDasharray={s.dashed ? '5 4' : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              );
            })}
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
                    const pt = nearest(s, hoverTime);
                    if (!pt) return null;
                    return (
                      <circle
                        key={s.key}
                        cx={mapX(pt.t)}
                        cy={mapY(s, pt.v)}
                        r="4"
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
