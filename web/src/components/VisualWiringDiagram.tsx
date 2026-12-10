import React from 'react';
import { ExternalLink } from 'lucide-react';
import type { ApplianceRetrofitPlan } from '../applianceRetrofit';
import type { InlineComponent, ModulePinGuide, PinBinding } from '../types';

interface VisualWiringDiagramProps {
  title: string;
  pinGuide: ModulePinGuide[];
  activePins: PinBinding[];
  inlineComponents?: InlineComponent[];
  retrofitPlan?: ApplianceRetrofitPlan | null;
  imageUrl?: string | null;
  datasheetUrl?: string | null;
  compact?: boolean;
}

// Physical 40-pin Raspberry Pi Pico W / Pico 2 W pin map
// Left side: pins 1..20 (top to bottom); Right side: pins 40..21 (top to bottom)
const PICO_LEFT_PINS: { phys: number; label: string; gpio?: number; kind: 'gpio' | 'gnd' | 'pwr' }[] = [
  { phys: 1, label: 'GP0', gpio: 0, kind: 'gpio' },
  { phys: 2, label: 'GP1', gpio: 1, kind: 'gpio' },
  { phys: 3, label: 'GND', kind: 'gnd' },
  { phys: 4, label: 'GP2', gpio: 2, kind: 'gpio' },
  { phys: 5, label: 'GP3', gpio: 3, kind: 'gpio' },
  { phys: 6, label: 'GP4', gpio: 4, kind: 'gpio' },
  { phys: 7, label: 'GP5', gpio: 5, kind: 'gpio' },
  { phys: 8, label: 'GND', kind: 'gnd' },
  { phys: 9, label: 'GP6', gpio: 6, kind: 'gpio' },
  { phys: 10, label: 'GP7', gpio: 7, kind: 'gpio' },
  { phys: 11, label: 'GP8', gpio: 8, kind: 'gpio' },
  { phys: 12, label: 'GP9', gpio: 9, kind: 'gpio' },
  { phys: 13, label: 'GND', kind: 'gnd' },
  { phys: 14, label: 'GP10', gpio: 10, kind: 'gpio' },
  { phys: 15, label: 'GP11', gpio: 11, kind: 'gpio' },
  { phys: 16, label: 'GP12', gpio: 12, kind: 'gpio' },
  { phys: 17, label: 'GP13', gpio: 13, kind: 'gpio' },
  { phys: 18, label: 'GND', kind: 'gnd' },
  { phys: 19, label: 'GP14', gpio: 14, kind: 'gpio' },
  { phys: 20, label: 'GP15', gpio: 15, kind: 'gpio' },
];

const PICO_RIGHT_PINS: { phys: number; label: string; gpio?: number; kind: 'gpio' | 'gnd' | 'pwr' }[] = [
  { phys: 40, label: 'VBUS 5V', kind: 'pwr' },
  { phys: 39, label: 'VSYS', kind: 'pwr' },
  { phys: 38, label: 'GND', kind: 'gnd' },
  { phys: 37, label: '3V3_EN', kind: 'pwr' },
  { phys: 36, label: '3V3', kind: 'pwr' },
  { phys: 35, label: 'ADC_VREF', kind: 'pwr' },
  { phys: 34, label: 'GP28', gpio: 28, kind: 'gpio' },
  { phys: 33, label: 'AGND', kind: 'gnd' },
  { phys: 32, label: 'GP27', gpio: 27, kind: 'gpio' },
  { phys: 31, label: 'GP26', gpio: 26, kind: 'gpio' },
  { phys: 30, label: 'RUN', kind: 'pwr' },
  { phys: 29, label: 'GP22', gpio: 22, kind: 'gpio' },
  { phys: 28, label: 'GND', kind: 'gnd' },
  { phys: 27, label: 'GP21', gpio: 21, kind: 'gpio' },
  { phys: 26, label: 'GP20', gpio: 20, kind: 'gpio' },
  { phys: 25, label: 'GP19', gpio: 19, kind: 'gpio' },
  { phys: 24, label: 'GP18', gpio: 18, kind: 'gpio' },
  { phys: 23, label: 'GND', kind: 'gnd' },
  { phys: 22, label: 'GP17', gpio: 17, kind: 'gpio' },
  { phys: 21, label: 'GP16', gpio: 16, kind: 'gpio' },
];

const CAT_COLORS: Record<string, { stroke: string; fill: string; text: string }> = {
  gpio: { stroke: '#38bdf8', fill: 'rgba(56,189,248,0.22)', text: '#7dd3fc' },
  monitor: { stroke: '#10b981', fill: 'rgba(16,185,129,0.22)', text: '#34d399' },
  power: { stroke: '#f59e0b', fill: 'rgba(245,158,11,0.22)', text: '#fbbf24' },
  power5v: { stroke: '#f43f5e', fill: 'rgba(244,63,94,0.22)', text: '#fb7185' },
  ground: { stroke: '#94a3b8', fill: 'rgba(148,163,184,0.22)', text: '#cbd5e1' },
  tie: { stroke: '#10b981', fill: 'rgba(16,185,129,0.18)', text: '#34d399' },
  external: { stroke: '#f43f5e', fill: 'rgba(244,63,94,0.18)', text: '#fda4af' },
  optional: { stroke: '#64748b', fill: 'rgba(100,116,139,0.12)', text: '#94a3b8' },
};

function findPhysPinCoords(phys: number): { x: number; y: number; side: 'L' | 'R' } | null {
  const idxL = PICO_LEFT_PINS.findIndex((p) => p.phys === phys);
  if (idxL >= 0) return { x: 48, y: 40 + idxL * 11.5, side: 'L' };
  const idxR = PICO_RIGHT_PINS.findIndex((p) => p.phys === phys);
  if (idxR >= 0) return { x: 132, y: 40 + idxR * 11.5, side: 'R' };
  return null;
}

function gpioToPhys(gpio: number): number | null {
  const l = PICO_LEFT_PINS.find((p) => p.gpio === gpio);
  if (l) return l.phys;
  const r = PICO_RIGHT_PINS.find((p) => p.gpio === gpio);
  if (r) return r.phys;
  return null;
}

export const VisualWiringDiagram: React.FC<VisualWiringDiagramProps> = ({
  title,
  pinGuide,
  activePins,
  inlineComponents = [],
  retrofitPlan,
  imageUrl,
  datasheetUrl,
  compact = false,
}) => {
  // Determine highlighted Pico physical pins
  const highlightedPhys = new Map<
    number,
    { color: string; tag: string; isMonitor?: boolean }
  >();

  // Match active GPIOs
  for (const p of activePins) {
    const phys = gpioToPhys(p.gpio);
    if (phys == null) continue;
    const isMon =
      p.role.startsWith('monitor') ||
      p.mode === 'adc' ||
      p.mode === 'adc_ac_rms' ||
      p.role === 'led_sense' ||
      p.role === 'float_sw' ||
      p.role === 'door_reed';
    highlightedPhys.set(phys, {
      color: isMon ? '#10b981' : '#38bdf8',
      tag: `GP${p.gpio}`,
      isMonitor: isMon,
    });
  }

  // Detect used power & ground rails from pinGuide
  const guideBlob = pinGuide.map((r) => `${r.pin} ${r.target}`).join(' ').toLowerCase();
  if (guideBlob.includes('vbus') || guideBlob.includes('pin 40')) {
    highlightedPhys.set(40, { color: '#f43f5e', tag: '5V VBUS' });
  }
  if (guideBlob.includes('3v3') || guideBlob.includes('pin 36')) {
    highlightedPhys.set(36, { color: '#f59e0b', tag: '3V3' });
  }
  if (guideBlob.includes('agnd') || guideBlob.includes('pin 33')) {
    highlightedPhys.set(33, { color: '#cbd5e1', tag: 'AGND' });
  }
  if (guideBlob.includes('pin 38') || guideBlob.includes('pico gnd')) {
    highlightedPhys.set(38, { color: '#cbd5e1', tag: 'GND' });
  }

  // Filter contact rows to display on the target schematic card (prioritize gpio, power, ground, tie, external)
  const displayRows = pinGuide
    .filter((r) => !r.pin.startsWith('📖') && !r.pin.startsWith('🔍'))
    .slice(0, 9);

  const hasIsolationBarrier =
    retrofitPlan?.control === 'opto' ||
    retrofitPlan?.monitor === 'pcb_led_opto' ||
    retrofitPlan?.control === 'ac_relay' ||
    retrofitPlan?.control === 'dry_relay' ||
    retrofitPlan?.monitor === 'acs712' ||
    retrofitPlan?.monitor === 'sct013';

  const svgH = Math.max(286, 62 + displayRows.length * 26);

  return (
    <div
      style={{
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-md)',
        background: 'var(--bg-canvas)',
        padding: compact ? 8 : 11,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: compact ? 11.2 : 12, color: 'var(--text-primary)' }}>
            Visual Pin &amp; Contact Wiring Map
          </strong>
          <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            Highlighted Pico pins &amp; target contacts
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 10 }}>
          <span style={{ color: '#38bdf8' }}>● Control GPIO</span>
          <span style={{ color: '#10b981' }}>● Monitor / Strap</span>
          <span style={{ color: '#f59e0b' }}>● 3.3V</span>
          <span style={{ color: '#f43f5e' }}>● 5V / External Contact</span>
          {datasheetUrl && (
            <a
              href={datasheetUrl}
              target="_blank"
              rel="noreferrer"
              className="buy-link"
              style={{ fontSize: 10, padding: '1px 6px' }}
            >
              Board / Teardown Photos <ExternalLink size={9} />
            </a>
          )}
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: imageUrl && !compact ? 'minmax(0, 1fr) 124px' : '1fr',
          gap: 10,
          alignItems: 'start',
        }}
      >
        <svg
          viewBox={`0 0 640 ${svgH}`}
          style={{
            width: '100%',
            height: 'auto',
            maxHeight: compact ? 245 : 320,
            borderRadius: 8,
            background: '#0b1220',
            border: '1px solid rgba(148,163,184,0.2)',
            display: 'block',
          }}
          role="img"
          aria-label={`Visual wiring diagram for ${title}`}
        >
          {/* Subtle dot grid */}
          <defs>
            <pattern id="pcbGrid" width="16" height="16" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.6" fill="rgba(148,163,184,0.16)" />
            </pattern>
            <filter id="glowPin" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <rect width="640" height={svgH} fill="url(#pcbGrid)" />

          {/* ==================== LEFT: RASPBERRY PI PICO W PCB ==================== */}
          <g>
            <text x="90" y="16" textAnchor="middle" fill="#cbd5e1" fontSize="10" fontWeight="700" fontFamily="monospace">
              Raspberry Pi Pico W
            </text>
            {/* PCB Body */}
            <rect
              x="44"
              y="24"
              width="92"
              height="244"
              rx="6"
              fill="#0f3d2e"
              stroke="#10b981"
              strokeWidth="1.4"
            />
            {/* Micro-USB connector */}
            <rect x="74" y="20" width="32" height="14" rx="2" fill="#94a3b8" stroke="#cbd5e1" strokeWidth="1" />
            <text x="90" y="30" textAnchor="middle" fill="#0f172a" fontSize="7" fontWeight="700">USB</text>
            {/* RP2040 Chip */}
            <rect x="74" y="96" width="32" height="32" rx="3" fill="#1e293b" stroke="#475569" strokeWidth="1" />
            <text x="90" y="115" textAnchor="middle" fill="#94a3b8" fontSize="6.5" fontFamily="monospace">RP2040</text>
            {/* CYW43439 Wi-Fi Shield */}
            <rect x="68" y="208" width="44" height="44" rx="3" fill="#64748b" stroke="#cbd5e1" strokeWidth="1" />
            <text x="90" y="233" textAnchor="middle" fill="#0f172a" fontSize="7" fontWeight="700">Wi-Fi</text>

            {/* Left Header Pins (1..20) */}
            {PICO_LEFT_PINS.map((p, idx) => {
              const y = 40 + idx * 11.5;
              const hi = highlightedPhys.get(p.phys);
              return (
                <g key={`L${p.phys}`}>
                  {hi && (
                    <circle
                      cx="50"
                      cy={y}
                      r="5.6"
                      fill={hi.color}
                      opacity="0.35"
                      filter="url(#glowPin)"
                    />
                  )}
                  <circle
                    cx="50"
                    cy={y}
                    r={hi ? 3.5 : 2.2}
                    fill={hi ? hi.color : p.kind === 'gnd' ? '#475569' : '#d97706'}
                    stroke={hi ? '#ffffff' : 'none'}
                    strokeWidth={hi ? 1 : 0}
                  />
                  {hi && (
                    <text
                      x="38"
                      y={y + 3}
                      textAnchor="end"
                      fill={hi.color}
                      fontSize="8.2"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      {hi.tag} ({p.phys})
                    </text>
                  )}
                </g>
              );
            })}

            {/* Right Header Pins (40..21) */}
            {PICO_RIGHT_PINS.map((p, idx) => {
              const y = 40 + idx * 11.5;
              const hi = highlightedPhys.get(p.phys);
              return (
                <g key={`R${p.phys}`}>
                  {hi && (
                    <circle
                      cx="130"
                      cy={y}
                      r="5.6"
                      fill={hi.color}
                      opacity="0.35"
                      filter="url(#glowPin)"
                    />
                  )}
                  <circle
                    cx="130"
                    cy={y}
                    r={hi ? 3.5 : 2.2}
                    fill={hi ? hi.color : p.kind === 'gnd' ? '#475569' : p.kind === 'pwr' ? '#ef4444' : '#d97706'}
                    stroke={hi ? '#ffffff' : 'none'}
                    strokeWidth={hi ? 1 : 0}
                  />
                  {hi && (
                    <text
                      x="141"
                      y={y + 3}
                      textAnchor="start"
                      fill={hi.color}
                      fontSize="8.2"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      ({p.phys}) {hi.tag}
                    </text>
                  )}
                </g>
              );
            })}
          </g>

          {/* ==================== CENTER: INLINE / ISOLATION STAGE ==================== */}
          <g>
            {hasIsolationBarrier && (
              <>
                <line
                  x1="286"
                  y1="26"
                  x2="286"
                  y2={svgH - 14}
                  stroke="#f43f5e"
                  strokeWidth="1.4"
                  strokeDasharray="5 4"
                />
                <rect x="234" y="8" width="104" height="15" rx="4" fill="rgba(244,63,94,0.2)" stroke="#f43f5e" strokeWidth="0.9" />
                <text x="286" y="18.5" textAnchor="middle" fill="#fda4af" fontSize="8" fontWeight="700" fontFamily="monospace">
                  ⚡ ISOLATION BARRIER
                </text>
              </>
            )}

            {/* Inline component pills */}
            {inlineComponents.length > 0 && (
              <g>
                <text x="242" y={hasIsolationBarrier ? 38 : 18} textAnchor="middle" fill="#94a3b8" fontSize="8.5" fontWeight="600">
                  Inline Parts
                </text>
                {inlineComponents.slice(0, 5).map((inl, i) => {
                  const y = (hasIsolationBarrier ? 46 : 26) + i * 26;
                  const isOpto = inl.part_type === 'optocoupler' || inl.value.toUpperCase().includes('PC817');
                  return (
                    <g key={`${inl.id}-${i}`}>
                      <rect
                        x="196"
                        y={y}
                        width="86"
                        height="20"
                        rx="4"
                        fill={isOpto ? 'rgba(56,189,248,0.18)' : 'rgba(245,158,11,0.16)'}
                        stroke={isOpto ? '#38bdf8' : '#f59e0b'}
                        strokeWidth="1"
                      />
                      {isOpto && <circle cx="203" cy={y + 6} r="2" fill="#38bdf8" />}
                      <text
                        x="239"
                        y={y + 13}
                        textAnchor="middle"
                        fill={isOpto ? '#7dd3fc' : '#fde68a'}
                        fontSize="8.5"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {(inl.quantity > 1 ? `${inl.quantity}× ` : '') + (inl.value || inl.name).slice(0, 11)}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Visual mini-pictograms for specific appliance contact types */}
            {retrofitPlan?.control === 'opto' && (
              <g transform={`translate(200, ${Math.min(svgH - 72, 185)})`}>
                <rect x="0" y="0" width="80" height="58" rx="6" fill="#1e293b" stroke="#38bdf8" strokeWidth="1" />
                <text x="40" y="13" textAnchor="middle" fill="#7dd3fc" fontSize="7.5" fontWeight="700">PC817 Pinout</text>
                {/* DIP-4 IC */}
                <rect x="24" y="20" width="32" height="24" rx="2" fill="#0f172a" stroke="#94a3b8" />
                <circle cx="29" cy="25" r="2" fill="#38bdf8" />
                <text x="20" y="27" textAnchor="end" fill="#38bdf8" fontSize="7" fontFamily="monospace">1(+)</text>
                <text x="20" y="42" textAnchor="end" fill="#cbd5e1" fontSize="7" fontFamily="monospace">2(-)</text>
                <text x="60" y="27" textAnchor="start" fill="#f43f5e" fontSize="7" fontFamily="monospace">4(C)</text>
                <text x="60" y="42" textAnchor="start" fill="#fda4af" fontSize="7" fontFamily="monospace">3(E)</text>
                <text x="40" y="54" textAnchor="middle" fill="#94a3b8" fontSize="6.5">Dot = Pin 1 (Anode)</text>
              </g>
            )}

            {retrofitPlan?.control === 'servo' && (
              <g transform={`translate(198, ${Math.min(svgH - 72, 185)})`}>
                <rect x="0" y="0" width="84" height="58" rx="6" fill="#1e293b" stroke="#38bdf8" strokeWidth="1" />
                <text x="42" y="13" textAnchor="middle" fill="#7dd3fc" fontSize="7.5" fontWeight="700">SG90 Button Arm</text>
                <rect x="14" y="20" width="34" height="22" rx="3" fill="#2563eb" stroke="#93c5fd" />
                <circle cx="42" cy="31" r="4" fill="#e2e8f0" />
                <line x1="42" y1="31" x2="66" y2="23" stroke="#f8fafc" strokeWidth="3.5" strokeLinecap="round" />
                <circle cx="70" cy="22" r="5" fill="rgba(244,63,94,0.35)" stroke="#f43f5e" strokeWidth="1.2" />
                <text x="42" y="53" textAnchor="middle" fill="#94a3b8" fontSize="6.5">50 Hz · Press &amp; Relax</text>
              </g>
            )}

            {retrofitPlan?.monitor === 'sct013' && retrofitPlan?.control !== 'opto' && retrofitPlan?.control !== 'servo' && (
              <g transform={`translate(198, ${Math.min(svgH - 72, 185)})`}>
                <rect x="0" y="0" width="84" height="58" rx="6" fill="#1e293b" stroke="#10b981" strokeWidth="1" />
                <text x="42" y="13" textAnchor="middle" fill="#34d399" fontSize="7.5" fontWeight="700">Split AC Cord</text>
                <rect x="26" y="19" width="32" height="24" rx="4" fill="none" stroke="#38bdf8" strokeWidth="2.5" />
                <line x1="10" y1="31" x2="74" y2="31" stroke="#f43f5e" strokeWidth="2.5" />
                <line x1="10" y1="47" x2="74" y2="47" stroke="#94a3b8" strokeWidth="1.8" strokeDasharray="3 2" />
                <text x="42" y="55" textAnchor="middle" fill="#fda4af" fontSize="6.4">Clamp 1 Wire ONLY!</text>
              </g>
            )}
          </g>

          {/* ==================== RIGHT: TARGET BOARD / HIGHLIGHTED CONTACTS ==================== */}
          <g>
            <rect
              x="312"
              y="24"
              width="314"
              height={svgH - 36}
              rx="8"
              fill="#111827"
              stroke="rgba(148,163,184,0.38)"
              strokeWidth="1.2"
            />
            <text x="324" y="42" fill="#f8fafc" fontSize="10" fontWeight="700">
              Target Contacts: {title.slice(0, 36)}
            </text>
            <line x1="322" y1="49" x2="616" y2="49" stroke="rgba(148,163,184,0.22)" />

            {displayRows.map((row, idx) => {
              const y = 64 + idx * 25;
              const isMonRow = row.pin.startsWith('[Monitor]');
              const is5v = row.target.toLowerCase().includes('5v') || row.target.toLowerCase().includes('vbus');
              const catKey =
                row.category === 'gpio' && isMonRow
                  ? 'monitor'
                  : row.category === 'power' && is5v
                    ? 'power5v'
                    : row.category;
              const style = CAT_COLORS[catKey] ?? CAT_COLORS.optional;

              // Find live Pico pin coordinate to draw a subtle connecting bus trace!
              let srcPhys: number | null = null;
              if (row.pin_role) {
                const bound = activePins.find((p) => p.role === row.pin_role);
                if (bound) srcPhys = gpioToPhys(bound.gpio);
              } else if (row.category === 'power') {
                srcPhys = is5v ? 40 : 36;
              } else if (row.category === 'ground') {
                srcPhys = row.target.toLowerCase().includes('agnd') ? 33 : 38;
              }
              const srcPt = srcPhys != null ? findPhysPinCoords(srcPhys) : null;

              // Resolve live target text
              let tgtText = row.target;
              if (row.pin_role) {
                const bound = activePins.find((p) => p.role === row.pin_role);
                if (bound) {
                  const pnum = gpioToPhys(bound.gpio);
                  const viaIdx = row.target.indexOf('via ');
                  const suffix = viaIdx >= 0 ? ` ${row.target.slice(viaIdx)}` : '';
                  tgtText = `Pico GP${bound.gpio}${pnum ? ` (Pin ${pnum})` : ''}${suffix}`;
                }
              }

              return (
                <g key={`${row.pin}-${idx}`}>
                  {/* Connecting wire curve from highlighted Pico pin to target contact pad */}
                  {srcPt && (
                    <path
                      d={`M ${srcPt.side === 'R' ? 136 : 44} ${srcPt.y} C ${srcPt.side === 'R' ? 190 : 12} ${srcPt.y}, 270 ${y}, 322 ${y}`}
                      fill="none"
                      stroke={style.stroke}
                      strokeWidth="1.4"
                      strokeOpacity="0.65"
                      strokeDasharray={row.category === 'ground' ? '3 2' : undefined}
                    />
                  )}
                  {/* Highlighted Solder Pad / Contact Ring */}
                  <circle
                    cx="326"
                    cy={y}
                    r="5.5"
                    fill={style.fill}
                    stroke={style.stroke}
                    strokeWidth="1.5"
                  />
                  <circle cx="326" cy={y} r="2" fill={style.stroke} />
                  {/* Contact Label */}
                  <text
                    x="337"
                    y={y - 1}
                    fill="#f8fafc"
                    fontSize="8.8"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {row.pin.slice(0, 26)}
                  </text>
                  {/* Target Connection */}
                  <text
                    x="337"
                    y={y + 9}
                    fill={style.text}
                    fontSize="8"
                    fontFamily="monospace"
                  >
                    → {tgtText.slice(0, 44)}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {imageUrl && !compact && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              alignItems: 'center',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: 6,
            }}
          >
            <img
              src={imageUrl}
              alt={title}
              loading="lazy"
              style={{
                width: '100%',
                height: 112,
                objectFit: 'contain',
                borderRadius: 5,
                background: '#0f172a',
              }}
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
            <span style={{ fontSize: 10, color: 'var(--text-muted)', textAlign: 'center', lineHeight: 1.3 }}>
              Reference Photo
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
