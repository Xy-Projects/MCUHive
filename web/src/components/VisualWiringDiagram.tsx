import React, { useId } from 'react';
import { AlertTriangle, ExternalLink } from 'lucide-react';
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
  { phys: 40, label: '5V', kind: 'pwr' },
  { phys: 39, label: 'VSYS', kind: 'pwr' },
  { phys: 38, label: 'GND', kind: 'gnd' },
  { phys: 37, label: '3V3_EN', kind: 'pwr' },
  { phys: 36, label: '3V3', kind: 'pwr' },
  { phys: 35, label: 'VREF', kind: 'pwr' },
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

// Layout geometry constants (860px wide CAD canvas)
const SVG_W = 860;
const PICO_X = 88;
const PICO_Y = 24;
const PICO_W = 92;
const PICO_H = 244;
const LEFT_PAD_X = PICO_X + 6; // 94
const RIGHT_PAD_X = PICO_X + PICO_W - 6; // 174
const WIRE_STAGE_START_X = 298;
const WIRE_STAGE_END_X = 478;
const CARD_X = 482;
const CARD_W = 366;
const PAD_CX = 496;
const TEXT_X = 510;

interface WireInlineBadge {
  label: string;
  topology: 'series' | 'shunt_gnd' | 'pull_up';
  partType: string;
  rail?: string;
}

interface ResolvedRow {
  row: ModulePinGuide;
  catKey: string;
  style: { stroke: string; fill: string; text: string };
  srcPhys: number | null;
  srcPt: { x: number; y: number; side: 'L' | 'R' } | null;
  tgtText: string;
  wireParts: WireInlineBadge[];
  externalInlineLabel: string | null;
  isExternal: boolean;
  y: number;
  rowH: number;
}

function findPhysPinCoords(phys: number): { x: number; y: number; side: 'L' | 'R' } | null {
  const idxL = PICO_LEFT_PINS.findIndex((p) => p.phys === phys);
  if (idxL >= 0) return { x: LEFT_PAD_X, y: 40 + idxL * 11.5, side: 'L' };
  const idxR = PICO_RIGHT_PINS.findIndex((p) => p.phys === phys);
  if (idxR >= 0) return { x: RIGHT_PAD_X, y: 40 + idxR * 11.5, side: 'R' };
  return null;
}

function gpioToPhys(gpio: number): number | null {
  const l = PICO_LEFT_PINS.find((p) => p.gpio === gpio);
  if (l) return l.phys;
  const r = PICO_RIGHT_PINS.find((p) => p.gpio === gpio);
  if (r) return r.phys;
  return null;
}

function normVal(s: string): string {
  return s.toLowerCase().replace(/\s+/g, '').replace('ohm', 'ω');
}

function shortPartValue(inl: InlineComponent): string {
  const raw = (inl.value || inl.name).trim();
  return raw.length > 12 ? raw.slice(0, 12) : raw;
}

function targetMentionsValue(text: string, inl: InlineComponent): boolean {
  const v = (inl.value || '').trim();
  if (!v) return false;
  const hay = normVal(text);
  const needle = normVal(v);
  if (hay.includes(needle)) return true;
  // Also match e.g. "100 µF" against "100 µF 25V"
  const baseToken = needle.replace(/\d+v$/, '');
  return baseToken.length >= 3 && hay.includes(baseToken);
}

/**
 * Draw a crisp schematic component symbol + label directly inline on a horizontal wire.
 */
function renderInlineBadge(
  badge: WireInlineBadge,
  cx: number,
  wireY: number,
  wireColor: string,
  key: string,
) {
  const isRes = badge.partType === 'resistor';
  const isCap = badge.partType === 'capacitor';
  const isTrans = badge.partType === 'transistor';
  const isOpto = badge.partType === 'optocoupler';

  const stroke = isOpto
    ? '#38bdf8'
    : isTrans
      ? '#a78bfa'
      : isCap
        ? '#2dd4bf'
        : '#f59e0b';
  const fill = isOpto
    ? '#0c2438'
    : isTrans
      ? '#1f1636'
      : isCap
        ? '#0c2b2c'
        : '#271e0b';
  const textFill = isOpto
    ? '#7dd3fc'
    : isTrans
      ? '#ddd6fe'
      : isCap
        ? '#99f6e4'
        : '#fde68a';

  if (badge.topology === 'shunt_gnd') {
    const railLabel = badge.rail || 'GND';
    const labelText = `${badge.label} → ${railLabel}`;
    const pillW = Math.max(58, Math.min(92, labelText.length * 4.9 + 14));
    return (
      <g key={key}>
        {/* Junction dot on main signal wire */}
        <circle cx={cx} cy={wireY} r="2.7" fill={wireColor} stroke="#0b1220" strokeWidth="1" />
        {/* Vertical shunt drop */}
        <line x1={cx} y1={wireY + 2.5} x2={cx} y2={wireY + 9} stroke={stroke} strokeWidth="1.4" />
        {/* Shunt component pill */}
        <rect
          x={cx - pillW / 2}
          y={wireY + 9}
          width={pillW}
          height={14}
          rx={3.5}
          fill={fill}
          stroke={stroke}
          strokeWidth="1"
        />
        {isCap && (
          <g stroke={stroke} strokeWidth="1.2">
            <line x1={cx - pillW / 2 + 5} y1={wireY + 13} x2={cx - pillW / 2 + 5} y2={wireY + 19} />
            <line x1={cx - pillW / 2 + 8} y1={wireY + 13} x2={cx - pillW / 2 + 8} y2={wireY + 19} />
          </g>
        )}
        <text
          x={isCap ? cx + 4 : cx}
          y={wireY + 18.6}
          textAnchor="middle"
          fill={textFill}
          fontSize="7.4"
          fontWeight="700"
          fontFamily="monospace"
        >
          {labelText}
        </text>
      </g>
    );
  }

  if (badge.topology === 'pull_up') {
    const railLabel = badge.rail || '3V3';
    const labelText = `${railLabel} → ${badge.label}`;
    const pillW = Math.max(58, Math.min(90, labelText.length * 4.9 + 12));
    return (
      <g key={key}>
        <circle cx={cx} cy={wireY} r="2.7" fill={wireColor} stroke="#0b1220" strokeWidth="1" />
        <line x1={cx} y1={wireY - 2.5} x2={cx} y2={wireY - 8} stroke={stroke} strokeWidth="1.4" />
        <rect
          x={cx - pillW / 2}
          y={wireY - 21}
          width={pillW}
          height={13.5}
          rx={3.5}
          fill={fill}
          stroke={stroke}
          strokeWidth="1"
        />
        <text
          x={cx}
          y={wireY - 11.7}
          textAnchor="middle"
          fill={textFill}
          fontSize="7.4"
          fontWeight="700"
          fontFamily="monospace"
        >
          {labelText}
        </text>
      </g>
    );
  }

  // Inline series component centered directly on wireY (masks underlying wire cleanly)
  const pillW = Math.max(46, Math.min(76, badge.label.length * 5.6 + 18));
  const pillH = 16;
  const x0 = cx - pillW / 2;
  const y0 = wireY - pillH / 2;

  return (
    <g key={key}>
      <rect
        x={x0}
        y={y0}
        width={pillW}
        height={pillH}
        rx={isTrans ? 8 : 3.5}
        fill={fill}
        stroke={stroke}
        strokeWidth="1.2"
      />
      {/* Mini schematic glyph on left edge of pill */}
      {isRes && (
        <path
          d={`M ${x0 + 4} ${wireY} l 2 -3 l 2.5 6 l 2.5 -6 l 2 3`}
          fill="none"
          stroke={stroke}
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {isCap && (
        <g stroke={stroke} strokeWidth="1.2">
          <line x1={x0 + 6} y1={wireY - 4} x2={x0 + 6} y2={wireY + 4} />
          <line x1={x0 + 9.5} y1={wireY - 4} x2={x0 + 9.5} y2={wireY + 4} />
        </g>
      )}
      {isOpto && <circle cx={x0 + 7} cy={y0 + 5} r="1.8" fill="#38bdf8" />}
      <text
        x={isRes || isCap ? cx + 5 : cx}
        y={wireY + 2.8}
        textAnchor="middle"
        fill={textFill}
        fontSize="7.8"
        fontWeight="700"
        fontFamily="monospace"
      >
        {badge.label}
      </text>
    </g>
  );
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
  const uid = useId().replace(/:/g, '');
  const gridId = `pcbGrid_${uid}`;
  const glowId = `glowPin_${uid}`;

  // Pull out safety banners (⚡ ...) so contact rows represent real electrical pads only
  const safetyRows = pinGuide.filter((r) => r.pin.startsWith('⚡'));
  const rawContactRows = pinGuide
    .filter(
      (r) =>
        !r.pin.startsWith('📖') &&
        !r.pin.startsWith('🔍') &&
        !r.pin.startsWith('⚡'),
    )
    .slice(0, 12);

  // Determine highlighted Pico physical pins
  const highlightedPhys = new Map<
    number,
    { color: string; tag: string; isMonitor?: boolean }
  >();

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

  const guideBlob = rawContactRows.map((r) => `${r.pin} ${r.target}`).join(' ').toLowerCase();
  if (guideBlob.includes('vbus') || guideBlob.includes('pin 40')) {
    highlightedPhys.set(40, { color: '#f43f5e', tag: '5V' });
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

  const hasIsolationBarrier =
    retrofitPlan?.control === 'opto' ||
    retrofitPlan?.monitor === 'pcb_led_opto' ||
    retrofitPlan?.control === 'ac_relay' ||
    retrofitPlan?.control === 'dry_relay' ||
    retrofitPlan?.monitor === 'acs712' ||
    retrofitPlan?.monitor === 'sct013' ||
    safetyRows.some((r) => r.target.toLowerCase().includes('isolated') || r.target.toLowerCase().includes('never share'));

  const targetMentionsPc817 = rawContactRows.some((r) => r.pin.toUpperCase().includes('PC817'));

  // Track consumed inline components so each inline part is mapped cleanly to its exact wire
  const consumedIds = new Set<string>();
  const externalRowsRaw = rawContactRows.filter((r) => r.category === 'external');
  const picoRowsRaw = rawContactRows.filter((r) => r.category !== 'external');

  // Pre-claim any inline part that explicitly belongs to an appliance-side external row (e.g., 470 Ω on Appliance LED +)
  const externalInlineMap = new Map<ModulePinGuide, string | null>();
  for (const row of externalRowsRaw) {
    let claimedLabel: string | null = null;
    for (const inl of inlineComponents) {
      if (consumedIds.has(inl.id)) continue;
      if (inl.part_type === 'optocoupler' && targetMentionsPc817) continue;
      if (targetMentionsValue(row.target, inl)) {
        consumedIds.add(inl.id);
        claimedLabel = shortPartValue(inl);
        break;
      }
    }
    if (!claimedLabel) {
      const m = row.target.match(/\bvia\s+([^,()]+)/i);
      if (m) claimedLabel = m[1].trim().slice(0, 14);
    }
    externalInlineMap.set(row, claimedLabel);
  }

  // Mark optocouplers already depicted as target contacts so they aren't duplicated as loose pills
  for (const inl of inlineComponents) {
    if (
      (inl.part_type === 'optocoupler' || inl.value.toUpperCase().includes('PC817')) &&
      targetMentionsPc817
    ) {
      consumedIds.add(inl.id);
    }
  }

  const buildResolvedRow = (row: ModulePinGuide): Omit<ResolvedRow, 'y' | 'rowH'> => {
    const isMonRow = row.pin.startsWith('[Monitor]');
    const lowerTarget = row.target.toLowerCase();
    const is5v = lowerTarget.includes('5v') || lowerTarget.includes('vbus');
    const isAgnd = lowerTarget.includes('agnd');
    const catKey =
      row.category === 'gpio' && isMonRow
        ? 'monitor'
        : row.category === 'power' && is5v
          ? 'power5v'
          : row.category;
    const style = CAT_COLORS[catKey] ?? CAT_COLORS.optional;

    let srcPhys: number | null = null;
    let boundGpio: number | null = null;
    if (row.pin_role) {
      const bound = activePins.find((p) => p.role === row.pin_role);
      if (bound) {
        boundGpio = bound.gpio;
        srcPhys = gpioToPhys(bound.gpio);
      }
    } else if (row.category === 'power') {
      srcPhys = is5v ? 40 : 36;
    } else if (row.category === 'ground') {
      srcPhys = isAgnd ? 33 : 38;
    }
    const srcPt = srcPhys != null ? findPhysPinCoords(srcPhys) : null;

    // Resolve live target text with active GPIO
    let tgtText = row.target;
    if (row.pin_role) {
      const bound = activePins.find((p) => p.role === row.pin_role);
      if (bound) {
        const pnum = gpioToPhys(bound.gpio);
        const viaIdx = row.target.indexOf('via ');
        const parenIdx = row.target.indexOf('(+ ');
        const suffix =
          viaIdx >= 0
            ? ` ${row.target.slice(viaIdx)}`
            : parenIdx >= 0
              ? ` ${row.target.slice(parenIdx)}`
              : '';
        tgtText = `Pico GP${bound.gpio}${pnum ? ` (Pin ${pnum})` : ''}${suffix}`;
      }
    }

    const wireParts: WireInlineBadge[] = [];
    const isExternal = row.category === 'external';

    if (!isExternal && srcPt) {
      // 1. Collect matching unconsumed inline components for this wire
      const matched: InlineComponent[] = [];
      for (const inl of inlineComponents) {
        if (consumedIds.has(inl.id)) continue;

        const roleMatch =
          !!row.pin_role &&
          (inl.pin_role === row.pin_role ||
            (boundGpio !== null && inl.gpio === boundGpio));

        const isControlInl = inl.id.startsWith('ctrl_') || /\b(servo|relay|button)\b/i.test(inl.notes);
        const isMonitorInl = inl.id.startsWith('mon_') || /\bmonitoring\b/i.test(inl.notes);
        const sideConflict =
          (row.pin.startsWith('[Control]') && isMonitorInl && !isControlInl) ||
          (row.pin.startsWith('[Monitor]') && isControlInl && !isMonitorInl);

        const powerDecouplingMatch =
          !sideConflict &&
          row.category === 'power' &&
          inl.pin_role === 'power' &&
          inl.placement === 'decoupling' &&
          !lowerTarget.includes('via ');

        const explicitMention = !sideConflict && targetMentionsValue(`${row.pin} ${tgtText}`, inl);

        if (roleMatch || powerDecouplingMatch || explicitMention) {
          matched.push(inl);
          // For multi-quantity bias parts like 2x 10kΩ on SCT-013 (used on both 3V3 Bias & AGND Bias),
          // only consume permanently if quantity <= 1 or this is the second use
          if (inl.quantity <= 1 || row.category === 'ground') {
            consumedIds.add(inl.id);
          }
        }
      }

      // 2. Convert matched inline parts into electrically accurate wire topologies
      const dividers = matched.filter((m) => m.placement === 'voltage_divider');
      const nonDividers = matched.filter((m) => m.placement !== 'voltage_divider');

      if (dividers.length >= 2) {
        // True 2-resistor voltage divider (e.g. 2.2 kΩ series to 5V module + 3.3 kΩ shunt to GND on Pico side)
        const top = dividers[0];
        const bot = dividers[1];
        const rail = guideBlob.includes('agnd') ? 'AGND' : 'GND';
        wireParts.push({
          label: shortPartValue(bot),
          topology: 'shunt_gnd',
          partType: bot.part_type,
          rail,
        });
        wireParts.push({
          label: shortPartValue(top),
          topology: 'series',
          partType: top.part_type,
        });
      } else if (dividers.length === 1) {
        const d = dividers[0];
        if (lowerTarget.includes('via ')) {
          wireParts.push({
            label: shortPartValue(d),
            topology: 'series',
            partType: d.part_type,
          });
        } else {
          // Single lower divider resistor (e.g. GL5528 LDR 10 kΩ to AGND)
          const rail = guideBlob.includes('agnd') ? 'AGND' : 'GND';
          wireParts.push({
            label: shortPartValue(d),
            topology: 'shunt_gnd',
            partType: d.part_type,
            rail,
          });
        }
      }

      // Order series parts cleanly (resistor before transistor, e.g. Pico → 1 kΩ → 2N2222A → Relay IN)
      const ordered = [...nonDividers].sort((a, b) => {
        const rank = (x: InlineComponent) =>
          x.part_type === 'resistor' ? 0 : x.part_type === 'transistor' ? 1 : x.part_type === 'capacitor' ? 2 : 3;
        return rank(a) - rank(b);
      });

      for (const inl of ordered) {
        if (inl.placement === 'pull_up') {
          wireParts.push({
            label: shortPartValue(inl),
            topology: 'pull_up',
            partType: inl.part_type,
            rail: '3V3',
          });
        } else if (inl.placement === 'pull_down') {
          wireParts.push({
            label: shortPartValue(inl),
            topology: 'shunt_gnd',
            partType: inl.part_type,
            rail: 'GND',
          });
        } else if (inl.placement === 'decoupling' && !lowerTarget.includes('via ')) {
          const rail =
            row.category === 'power'
              ? 'GND'
              : guideBlob.includes('agnd') && row.pin.toLowerCase().includes('ldr')
                ? 'AGND'
                : 'GND';
          wireParts.push({
            label: shortPartValue(inl),
            topology: 'shunt_gnd',
            partType: inl.part_type,
            rail,
          });
        } else {
          wireParts.push({
            label: shortPartValue(inl),
            topology: 'series',
            partType: inl.part_type,
          });
        }
      }

      // 3. Fallback: if text says "via <val>" (e.g. text-only catalog pin_guide) and no inline part was matched
      if (wireParts.length === 0) {
        const viaMatch = tgtText.match(/\bvia\s+([^,()]+)/i);
        if (viaMatch) {
          wireParts.push({
            label: viaMatch[1].trim().slice(0, 14),
            topology: 'series',
            partType: 'resistor',
          });
        }
      }
    }

    return {
      row,
      catKey,
      style,
      srcPhys,
      srcPt,
      tgtText,
      wireParts: wireParts.slice(0, 2),
      externalInlineLabel: isExternal ? (externalInlineMap.get(row) ?? null) : null,
      isExternal,
    };
  };

  // Group Pico-wired rows cleanly above the isolation barrier, external/appliance rows cleanly below
  const picoEntries = picoRowsRaw.map(buildResolvedRow);
  const extEntries = externalRowsRaw.map(buildResolvedRow);

  // Assign vertical Y coordinates with generous headroom for shunt/pull-up badges so ZERO overlap occurs
  let cursorY = 64;
  const resolvedPico: ResolvedRow[] = picoEntries.map((entry) => {
    const hasPullUp = entry.wireParts.some((p) => p.topology === 'pull_up');
    const hasShunt = entry.wireParts.some((p) => p.topology === 'shunt_gnd');
    if (hasPullUp) cursorY += 10;
    const y = cursorY;
    const rowH = hasShunt ? 40 : 30;
    cursorY += rowH;
    return { ...entry, y, rowH };
  });

  const barrierY = extEntries.length > 0 && resolvedPico.length > 0 ? cursorY + 4 : null;
  if (barrierY !== null) {
    cursorY = barrierY + 26;
  }

  const resolvedExternal: ResolvedRow[] = extEntries.map((entry) => {
    const y = cursorY;
    const rowH = 30;
    cursorY += rowH;
    return { ...entry, y, rowH };
  });

  const allResolvedRows = [...resolvedPico, ...resolvedExternal];
  const cardBottomY = Math.max(PICO_Y + PICO_H, cursorY + 6);

  // Collect left-side wired rows so each gets a clean non-overlapping gutter + under-Pico return lane
  const leftWiredPhysOrder: number[] = [];
  for (const r of resolvedPico) {
    if (r.srcPt?.side === 'L' && r.srcPhys !== null && !leftWiredPhysOrder.includes(r.srcPhys)) {
      leftWiredPhysOrder.push(r.srcPhys);
    }
  }
  const underPicoBottomY =
    leftWiredPhysOrder.length > 0
      ? PICO_Y + PICO_H + 10 + leftWiredPhysOrder.length * 8
      : PICO_Y + PICO_H;

  // Determine bottom reference pictograms (always placed BELOW both Pico and Target Card — zero wire crossings!)
  const showPc817Pinout =
    retrofitPlan?.control === 'opto' ||
    retrofitPlan?.monitor === 'pcb_led_opto' ||
    targetMentionsPc817;
  const showServoPicto = retrofitPlan?.control === 'servo';
  const showSplitCordPicto = retrofitPlan?.monitor === 'sct013';
  const showAcsBoxPicto = retrofitPlan?.monitor === 'acs712';
  const show2n2222Picto =
    retrofitPlan?.control === 'dry_relay' ||
    inlineComponents.some((i) => i.value.toUpperCase().includes('2N2222'));

  const extraInlineParts = inlineComponents.filter((i) => !consumedIds.has(i.id));
  const hasFooterStrip =
    showPc817Pinout ||
    showServoPicto ||
    showSplitCordPicto ||
    showAcsBoxPicto ||
    show2n2222Picto ||
    extraInlineParts.length > 0;

  const footerTopY = Math.max(cardBottomY, underPicoBottomY) + 12;
  const svgH = hasFooterStrip ? footerTopY + 72 : Math.max(cardBottomY, underPicoBottomY) + 14;

  // Count how many wires share each Pico physical pin so we can render clean branch junction dots
  const pinWireCounts = new Map<number, number>();
  for (const r of resolvedPico) {
    if (r.srcPhys !== null) {
      pinWireCounts.set(r.srcPhys, (pinWireCounts.get(r.srcPhys) ?? 0) + 1);
    }
  }

  // Build ordered footer cards for neat horizontal layout
  const footerCards: { id: string; width: number; render: (x: number, y: number) => React.ReactNode }[] = [];

  if (showPc817Pinout) {
    footerCards.push({
      id: 'pc817',
      width: 190,
      render: (x, y) => (
        <g key="pc817" transform={`translate(${x}, ${y})`}>
          <rect x="0" y="0" width="190" height="60" rx="6" fill="#111827" stroke="#38bdf8" strokeWidth="1" />
          <text x="10" y="13" fill="#7dd3fc" fontSize="8" fontWeight="700" fontFamily="monospace">
            PC817 4-Pin DIP (5 kV Isolated)
          </text>
          {/* IC body */}
          <rect x="74" y="20" width="38" height="24" rx="2" fill="#0f172a" stroke="#94a3b8" strokeWidth="1" />
          <circle cx="80" cy="25" r="2" fill="#38bdf8" />
          {/* Internal isolation line */}
          <line x1="93" y1="21" x2="93" y2="43" stroke="#f43f5e" strokeWidth="0.9" strokeDasharray="2 2" />
          <text x="70" y="27" textAnchor="end" fill="#38bdf8" fontSize="7.4" fontFamily="monospace">1 Anode (+)</text>
          <text x="70" y="41" textAnchor="end" fill="#cbd5e1" fontSize="7.4" fontFamily="monospace">2 Cathode (-)</text>
          <text x="116" y="27" textAnchor="start" fill="#f43f5e" fontSize="7.4" fontFamily="monospace">4 Collector</text>
          <text x="116" y="41" textAnchor="start" fill="#fda4af" fontSize="7.4" fontFamily="monospace">3 Emitter</text>
          <text x="95" y="54" textAnchor="middle" fill="#94a3b8" fontSize="6.8">
            Dot = Pin 1 · Button: 1/2=Pico · LED Tap: 4/3=Pico
          </text>
        </g>
      ),
    });
  }

  if (show2n2222Picto) {
    footerCards.push({
      id: '2n2222a',
      width: 175,
      render: (x, y) => (
        <g key="2n2222a" transform={`translate(${x}, ${y})`}>
          <rect x="0" y="0" width="175" height="60" rx="6" fill="#111827" stroke="#a78bfa" strokeWidth="1" />
          <text x="10" y="13" fill="#ddd6fe" fontSize="8" fontWeight="700" fontFamily="monospace">
            2N2222A (Flat Face Front)
          </text>
          <path d="M 66 32 A 22 14 0 0 1 110 32 Z" fill="#1e293b" stroke="#94a3b8" strokeWidth="1" />
          <line x1="74" y1="32" x2="74" y2="43" stroke="#cbd5e1" strokeWidth="1.5" />
          <line x1="88" y1="32" x2="88" y2="43" stroke="#f59e0b" strokeWidth="1.5" />
          <line x1="102" y1="32" x2="102" y2="43" stroke="#38bdf8" strokeWidth="1.5" />
          <text x="74" y="53" textAnchor="middle" fill="#cbd5e1" fontSize="7" fontFamily="monospace">E→GND</text>
          <text x="88" y="53" textAnchor="middle" fill="#fde68a" fontSize="7" fontFamily="monospace">B←1kΩ</text>
          <text x="108" y="53" textAnchor="start" fill="#7dd3fc" fontSize="7" fontFamily="monospace">C→IN</text>
        </g>
      ),
    });
  }

  if (showServoPicto) {
    footerCards.push({
      id: 'servo',
      width: 180,
      render: (x, y) => (
        <g key="servo" transform={`translate(${x}, ${y})`}>
          <rect x="0" y="0" width="180" height="60" rx="6" fill="#111827" stroke="#38bdf8" strokeWidth="1" />
          <text x="10" y="13" fill="#7dd3fc" fontSize="8" fontWeight="700" fontFamily="monospace">
            SG90 Zero-Opening Pusher
          </text>
          <rect x="18" y="21" width="38" height="22" rx="3" fill="#2563eb" stroke="#93c5fd" />
          <circle cx="48" cy="32" r="4.2" fill="#e2e8f0" />
          <line x1="48" y1="32" x2="78" y2="23" stroke="#f8fafc" strokeWidth="3.5" strokeLinecap="round" />
          <circle cx="83" cy="22" r="5" fill="rgba(244,63,94,0.35)" stroke="#f43f5e" strokeWidth="1.2" />
          <text x="98" y="29" fill="#cbd5e1" fontSize="7.2" fontFamily="monospace">50 Hz PWM</text>
          <text x="98" y="40" fill="#94a3b8" fontSize="7" fontFamily="monospace">600 ms Press</text>
          <text x="90" y="54" textAnchor="middle" fill="#94a3b8" fontSize="6.8">
            Auto-returns to 0° &amp; relaxes coil silently
          </text>
        </g>
      ),
    });
  }

  if (showSplitCordPicto) {
    footerCards.push({
      id: 'sct013',
      width: 190,
      render: (x, y) => (
        <g key="sct013" transform={`translate(${x}, ${y})`}>
          <rect x="0" y="0" width="190" height="60" rx="6" fill="#111827" stroke="#10b981" strokeWidth="1" />
          <text x="10" y="13" fill="#34d399" fontSize="8" fontWeight="700" fontFamily="monospace">
            SCT-013 Split AC Cord Guide
          </text>
          <rect x="34" y="20" width="32" height="22" rx="4" fill="none" stroke="#38bdf8" strokeWidth="2.4" />
          <line x1="14" y1="31" x2="86" y2="31" stroke="#f43f5e" strokeWidth="2.4" />
          <line x1="14" y1="46" x2="86" y2="46" stroke="#94a3b8" strokeWidth="1.8" strokeDasharray="3 2" />
          <text x="94" y="33" fill="#fda4af" fontSize="7.3" fontWeight="700" fontFamily="monospace">Clamp 1 Wire!</text>
          <text x="94" y="45" fill="#94a3b8" fontSize="6.9" fontFamily="monospace">Use AC Splitter</text>
          <text x="95" y="56" textAnchor="middle" fill="#94a3b8" fontSize="6.6">
            Both wires together cancel magnetic field to 0 A
          </text>
        </g>
      ),
    });
  }

  if (showAcsBoxPicto) {
    footerCards.push({
      id: 'acs712',
      width: 195,
      render: (x, y) => (
        <g key="acs712" transform={`translate(${x}, ${y})`}>
          <rect x="0" y="0" width="195" height="60" rx="6" fill="#111827" stroke="#f43f5e" strokeWidth="1" />
          <text x="10" y="13" fill="#fda4af" fontSize="8" fontWeight="700" fontFamily="monospace">
            ACS712 Inline Mains Box
          </text>
          <rect x="14" y="20" width="54" height="24" rx="4" fill="#1e293b" stroke="#f43f5e" strokeDasharray="3 2" />
          <line x1="4" y1="32" x2="28" y2="32" stroke="#f43f5e" strokeWidth="2" />
          <line x1="54" y1="32" x2="78" y2="32" stroke="#f43f5e" strokeWidth="2" />
          <rect x="28" y="25" width="26" height="14" rx="2" fill="#064e3b" stroke="#10b981" />
          <text x="41" y="34.5" textAnchor="middle" fill="#6ee7b7" fontSize="6.5" fontFamily="monospace">IP±</text>
          <text x="84" y="29" fill="#fde68a" fontSize="7.2" fontFamily="monospace">2.2k / 3.3k Div</text>
          <text x="84" y="40" fill="#94a3b8" fontSize="7" fontFamily="monospace">5V OUT → 3.0V</text>
          <text x="97" y="54" textAnchor="middle" fill="#fda4af" fontSize="6.6">
            Enclose IP+/IP- mains terminals in insulated UL box
          </text>
        </g>
      ),
    });
  }

  if (extraInlineParts.length > 0) {
    const labelStr = extraInlineParts
      .slice(0, 4)
      .map((p) => (p.quantity > 1 ? `${p.quantity}× ` : '') + shortPartValue(p))
      .join(' · ');
    footerCards.push({
      id: 'extra',
      width: Math.min(260, Math.max(165, labelStr.length * 5.2 + 24)),
      render: (x, y) => (
        <g key="extra" transform={`translate(${x}, ${y})`}>
          <rect x="0" y="0" width={Math.min(260, Math.max(165, labelStr.length * 5.2 + 24))} height="60" rx="6" fill="#111827" stroke="#f59e0b" strokeWidth="1" />
          <text x="10" y="14" fill="#fde68a" fontSize="8" fontWeight="700" fontFamily="monospace">
            Additional Inline BOM Parts
          </text>
          <text x="10" y="32" fill="#f8fafc" fontSize="8.2" fontWeight="700" fontFamily="monospace">
            {labelStr.slice(0, 42)}
          </text>
          <text x="10" y="48" fill="#94a3b8" fontSize="7">
            See Pin Wiring Guide below for exact placement
          </text>
        </g>
      ),
    });
  }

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
      {/* Header & Legend */}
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
            Visual Pin &amp; Inline Wiring Schematic
          </strong>
          <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            Inline parts shown directly on each wire
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 10 }}>
          <span style={{ color: '#38bdf8' }}>● Control GPIO</span>
          <span style={{ color: '#10b981' }}>● Monitor / Strap</span>
          <span style={{ color: '#f59e0b' }}>● 3.3V / Resistor</span>
          <span style={{ color: '#2dd4bf' }}>● Capacitor</span>
          <span style={{ color: '#f43f5e' }}>● 5V / Isolated External</span>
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

      {/* Compact Safety Callout Strip (extracted from ⚡ rows so contact pads stay 100% electrical) */}
      {safetyRows.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            padding: '6px 9px',
            borderRadius: 6,
            background: 'rgba(244, 63, 94, 0.12)',
            border: '1px solid rgba(244, 63, 94, 0.45)',
            fontSize: 10.8,
            color: '#fda4af',
          }}
        >
          <AlertTriangle size={13} style={{ color: '#f43f5e', flexShrink: 0 }} />
          {safetyRows.map((sr, i) => (
            <span key={i}>
              <strong style={{ color: '#fecdd3' }}>{sr.pin.replace(/^⚡\s*/, '')}:</strong>{' '}
              {sr.target}
              {i < safetyRows.length - 1 ? '  •  ' : ''}
            </span>
          ))}
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: imageUrl && !compact ? 'minmax(0, 1fr) 128px' : '1fr',
          gap: 10,
          alignItems: 'start',
        }}
      >
        <svg
          viewBox={`0 0 ${SVG_W} ${svgH}`}
          style={{
            width: '100%',
            height: 'auto',
            maxHeight: compact ? 310 : 440,
            borderRadius: 8,
            background: '#0b1220',
            border: '1px solid rgba(148,163,184,0.2)',
            display: 'block',
          }}
          role="img"
          aria-label={`Visual wiring schematic for ${title}`}
        >
          <defs>
            <pattern id={gridId} width="16" height="16" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.6" fill="rgba(148,163,184,0.15)" />
            </pattern>
            <filter id={glowId} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <rect width={SVG_W} height={svgH} fill={`url(#${gridId})`} />

          {/* ==================== WIRE STAGE HEADER ==================== */}
          <text
            x={(WIRE_STAGE_START_X + WIRE_STAGE_END_X) / 2}
            y="16"
            textAnchor="middle"
            fill="#64748b"
            fontSize="8.8"
            fontWeight="700"
            fontFamily="monospace"
          >
            INLINE CIRCUIT STAGE (ON WIRE)
          </text>
          <line
            x1={WIRE_STAGE_START_X}
            y1="21"
            x2={WIRE_STAGE_END_X}
            y2="21"
            stroke="rgba(148,163,184,0.16)"
            strokeDasharray="3 3"
          />

          {/* ==================== LEFT: RASPBERRY PI PICO W PCB ==================== */}
          <g>
            <text
              x={PICO_X + PICO_W / 2}
              y="16"
              textAnchor="middle"
              fill="#cbd5e1"
              fontSize="10"
              fontWeight="700"
              fontFamily="monospace"
            >
              Raspberry Pi Pico W
            </text>
            {/* PCB Body */}
            <rect
              x={PICO_X}
              y={PICO_Y}
              width={PICO_W}
              height={PICO_H}
              rx="6"
              fill="#0f3d2e"
              stroke="#10b981"
              strokeWidth="1.4"
            />
            {/* Micro-USB connector */}
            <rect x={PICO_X + 30} y={PICO_Y - 4} width="32" height="14" rx="2" fill="#94a3b8" stroke="#cbd5e1" strokeWidth="1" />
            <text x={PICO_X + 46} y={PICO_Y + 6} textAnchor="middle" fill="#0f172a" fontSize="7" fontWeight="700">USB</text>
            {/* RP2040 Chip */}
            <rect x={PICO_X + 30} y={PICO_Y + 72} width="32" height="32" rx="3" fill="#1e293b" stroke="#475569" strokeWidth="1" />
            <text x={PICO_X + 46} y={PICO_Y + 91} textAnchor="middle" fill="#94a3b8" fontSize="6.5" fontFamily="monospace">RP2040</text>
            {/* CYW43439 Wi-Fi Shield */}
            <rect x={PICO_X + 24} y={PICO_Y + 184} width="44" height="44" rx="3" fill="#64748b" stroke="#cbd5e1" strokeWidth="1" />
            <text x={PICO_X + 46} y={PICO_Y + 209} textAnchor="middle" fill="#0f172a" fontSize="7" fontWeight="700">Wi-Fi</text>

            {/* Left Header Pins (1..20) */}
            {PICO_LEFT_PINS.map((p, idx) => {
              const y = 40 + idx * 11.5;
              const hi = highlightedPhys.get(p.phys);
              return (
                <g key={`L${p.phys}`}>
                  {hi && (
                    <circle
                      cx={LEFT_PAD_X}
                      cy={y}
                      r="5.5"
                      fill={hi.color}
                      opacity="0.35"
                      filter={`url(#${glowId})`}
                    />
                  )}
                  <circle
                    cx={LEFT_PAD_X}
                    cy={y}
                    r={hi ? 3.5 : 2.1}
                    fill={hi ? hi.color : p.kind === 'gnd' ? '#475569' : '#d97706'}
                    stroke={hi ? '#ffffff' : 'none'}
                    strokeWidth={hi ? 1 : 0}
                  />
                  {hi && (
                    <g>
                      <rect
                        x="6"
                        y={y - 5.5}
                        width="58"
                        height="11"
                        rx="3"
                        fill="#0f172a"
                        stroke={hi.color}
                        strokeWidth="0.9"
                      />
                      <text
                        x="35"
                        y={y + 2.5}
                        textAnchor="middle"
                        fill={hi.color}
                        fontSize="7.3"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {hi.tag} · P{p.phys}
                      </text>
                    </g>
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
                      cx={RIGHT_PAD_X}
                      cy={y}
                      r="5.5"
                      fill={hi.color}
                      opacity="0.35"
                      filter={`url(#${glowId})`}
                    />
                  )}
                  <circle
                    cx={RIGHT_PAD_X}
                    cy={y}
                    r={hi ? 3.5 : 2.1}
                    fill={hi ? hi.color : p.kind === 'gnd' ? '#475569' : p.kind === 'pwr' ? '#ef4444' : '#d97706'}
                    stroke={hi ? '#ffffff' : 'none'}
                    strokeWidth={hi ? 1 : 0}
                  />
                  {hi && (
                    <g>
                      <line x1={RIGHT_PAD_X + 3.5} y1={y} x2="184" y2={y} stroke={hi.color} strokeWidth="1.4" />
                      <rect
                        x="184"
                        y={y - 5.5}
                        width="60"
                        height="11"
                        rx="3"
                        fill="#0f172a"
                        stroke={hi.color}
                        strokeWidth="0.9"
                      />
                      <text
                        x="214"
                        y={y + 2.5}
                        textAnchor="middle"
                        fill={hi.color}
                        fontSize="7.3"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        P{p.phys} · {hi.tag}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* ==================== RIGHT: TARGET CONTACTS CARD ==================== */}
          <g>
            <rect
              x={CARD_X}
              y={PICO_Y}
              width={CARD_W}
              height={cardBottomY - PICO_Y}
              rx="8"
              fill="#111827"
              stroke="rgba(148,163,184,0.38)"
              strokeWidth="1.2"
            />
            <text x={CARD_X + 12} y="41" fill="#f8fafc" fontSize="10" fontWeight="700">
              Target Contacts: {title.slice(0, 44)}
            </text>
            <line
              x1={CARD_X + 10}
              y1="48"
              x2={CARD_X + CARD_W - 10}
              y2="48"
              stroke="rgba(148,163,184,0.22)"
            />

            {/* Isolation / External Barrier separating Pico-side wiring from Isolated Appliance contacts */}
            {barrierY !== null && (
              <g>
                <line
                  x1={CARD_X + 8}
                  y1={barrierY}
                  x2={CARD_X + CARD_W - 8}
                  y2={barrierY}
                  stroke={hasIsolationBarrier ? '#f43f5e' : '#64748b'}
                  strokeWidth="1.4"
                  strokeDasharray="5 4"
                />
                <rect
                  x={CARD_X + 58}
                  y={barrierY - 8.5}
                  width={250}
                  height={16}
                  rx="4"
                  fill={hasIsolationBarrier ? '#2b0d17' : '#1e293b'}
                  stroke={hasIsolationBarrier ? '#f43f5e' : '#64748b'}
                  strokeWidth="0.9"
                />
                <text
                  x={CARD_X + CARD_W / 2}
                  y={barrierY + 2.4}
                  textAnchor="middle"
                  fill={hasIsolationBarrier ? '#fda4af' : '#cbd5e1'}
                  fontSize="7.7"
                  fontWeight="700"
                  fontFamily="monospace"
                >
                  {hasIsolationBarrier
                    ? '⚡ ISOLATION BARRIER — NEVER SHARE PICO GND'
                    : 'EXTERNAL / APPLIANCE SIDE (NO PICO WIRE)'}
                </text>
              </g>
            )}
          </g>

          {/* ==================== CLEAN ORTHOGONAL WIRES + INLINE PARTS + CONTACT PADS ==================== */}
          {allResolvedRows.map((entry, idx) => {
            const { row, style, srcPhys, srcPt, tgtText, wireParts, externalInlineLabel, isExternal, y } = entry;
            const isGround = row.category === 'ground';

            // Compute clean orthogonal wire path (never crosses Pico PCB or any text!)
            let wirePath: string | null = null;
            let branchDot: { x: number; y: number } | null = null;

            if (!isExternal && srcPt && srcPhys !== null) {
              const busX = 252 + (idx % 7) * 6;
              if (srcPt.side === 'R') {
                const startX = 244;
                wirePath = `M ${startX} ${srcPt.y} H ${busX} V ${y} H ${PAD_CX - 6}`;
                if ((pinWireCounts.get(srcPhys) ?? 0) > 1) {
                  branchDot = { x: busX, y: srcPt.y };
                }
              } else {
                // Left-side Pico pin: exit left into dedicated gutter -> drop below Pico PCB -> run under -> rise to wire lane
                const leftLane = Math.max(0, leftWiredPhysOrder.indexOf(srcPhys));
                const gutterX = 82 - leftLane * 5;
                const underY = PICO_Y + PICO_H + 10 + leftLane * 8;
                wirePath = `M ${LEFT_PAD_X - 3.5} ${srcPt.y} H ${gutterX} V ${underY} H ${busX} V ${y} H ${PAD_CX - 6}`;
              }
            }

            // Compute X coordinates for inline component badges centered directly on the horizontal wire segment
            const badgePositions: number[] =
              wireParts.length === 1
                ? [(WIRE_STAGE_START_X + WIRE_STAGE_END_X) / 2]
                : wireParts.length === 2
                  ? [WIRE_STAGE_START_X + 44, WIRE_STAGE_END_X - 44]
                  : [];

            return (
              <g key={`${row.pin}-${idx}`}>
                {/* Wire trace */}
                {wirePath && (
                  <path
                    d={wirePath}
                    fill="none"
                    stroke={style.stroke}
                    strokeWidth="1.6"
                    strokeOpacity="0.88"
                    strokeLinejoin="round"
                    strokeDasharray={isGround ? '4 2.5' : undefined}
                  />
                )}

                {/* Branch junction dot when multiple wires tap the same pin (e.g. GND Pin 38) */}
                {branchDot && (
                  <circle cx={branchDot.x} cy={branchDot.y} r="2.6" fill={style.stroke} />
                )}

                {/* Inline components drawn DIRECTLY ON THIS WIRE */}
                {wireParts.map((badge, bIdx) =>
                  renderInlineBadge(badge, badgePositions[bIdx], y, style.stroke, `inl-${idx}-${bIdx}`),
                )}

                {/* Highlighted Target Contact Pad */}
                <circle
                  cx={PAD_CX}
                  cy={y}
                  r="5.2"
                  fill={style.fill}
                  stroke={style.stroke}
                  strokeWidth="1.5"
                />
                <circle cx={PAD_CX} cy={y} r="2" fill={style.stroke} />

                {/* Full, untruncated Contact Name */}
                <text
                  x={TEXT_X}
                  y={y - 1.2}
                  fill="#f8fafc"
                  fontSize="8.8"
                  fontWeight="700"
                  fontFamily="monospace"
                >
                  {row.pin.slice(0, isExternal && hasIsolationBarrier ? 42 : 48)}
                </text>

                {/* Isolated micro-tag on external rows */}
                {isExternal && hasIsolationBarrier && (
                  <g>
                    <rect
                      x={CARD_X + CARD_W - 60}
                      y={y - 9.5}
                      width="52"
                      height="11.5"
                      rx="3"
                      fill="rgba(244,63,94,0.18)"
                      stroke="rgba(244,63,94,0.55)"
                      strokeWidth="0.7"
                    />
                    <text
                      x={CARD_X + CARD_W - 34}
                      y={y - 1.5}
                      textAnchor="middle"
                      fill="#fda4af"
                      fontSize="6.6"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      ISOLATED
                    </text>
                  </g>
                )}

                {/* Connection Subtitle (with inline amber pill for appliance-side resistors like 470 Ω!) */}
                {isExternal && externalInlineLabel ? (
                  <g>
                    <text x={TEXT_X} y={y + 9.5} fill={style.text} fontSize="8" fontFamily="monospace">
                      →
                    </text>
                    <rect
                      x={TEXT_X + 11}
                      y={y + 1.5}
                      width={Math.max(38, externalInlineLabel.length * 5.2 + 10)}
                      height="11.5"
                      rx="3"
                      fill="#271e0b"
                      stroke="#f59e0b"
                      strokeWidth="0.9"
                    />
                    <text
                      x={TEXT_X + 11 + Math.max(38, externalInlineLabel.length * 5.2 + 10) / 2}
                      y={y + 9.5}
                      textAnchor="middle"
                      fill="#fde68a"
                      fontSize="7.4"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      {externalInlineLabel}
                    </text>
                    <text
                      x={TEXT_X + 16 + Math.max(38, externalInlineLabel.length * 5.2 + 10)}
                      y={y + 9.5}
                      fill={style.text}
                      fontSize="8"
                      fontFamily="monospace"
                    >
                      → {tgtText.replace(/\s*via\s+[^,()]+/i, '').slice(0, 40)}
                    </text>
                  </g>
                ) : (
                  <text
                    x={TEXT_X}
                    y={y + 9.5}
                    fill={style.text}
                    fontSize="8"
                    fontFamily="monospace"
                  >
                    → {tgtText.slice(0, 56)}
                  </text>
                )}
              </g>
            );
          })}

          {/* ==================== DEDICATED BOTTOM REFERENCE STRIP (CLEAR OF ALL WIRES) ==================== */}
          {hasFooterStrip && (() => {
            let fx = 14;
            return (
              <g>
                {footerCards.map((card) => {
                  const node = card.render(fx, footerTopY);
                  fx += card.width + 10;
                  return node;
                })}
              </g>
            );
          })()}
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
