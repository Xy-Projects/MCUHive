import React, { useId, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Cpu,
  ExternalLink,
  FileText,
  Maximize2,
  Package,
  ShoppingCart,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { ApplianceRetrofitPlan } from '../applianceRetrofit';
import type { BundledBusPlan } from '../bundledBus';
import {
  applyDiscreteSubstitutions,
  extractSchematicParts,
  resolveBoxCatalogRef,
  type CatalogPartRef,
} from '../intermediateParts';
import {
  ADOPTABLE_BOARDS,
  adaptSchematicResistorLabel,
  computeBoardScaling,
  formatBoardGpioLabel,
  getBoardProfile,
  isBoardPin5vTolerant,
  isStandaloneBoard,
  STANDALONE_BOARDS,
} from '../mcuBoards';
import {
  buildSchematicGraph,
  type ExternalPowerSupply,
  type IntermediateBox,
  type SchematicGraph,
  type SeriesPart,
} from '../schematicModel';
import type {
  CatalogHardware,
  HandshakeStep,
  InlineComponent,
  McuBoardProfile,
  ModulePinGuide,
  PinBinding,
  ProjectAnnotation,
  SpiSlaveConfig,
} from '../types';

const catalogPartCache = new Map<string, CatalogHardware | null>();

interface VisualWiringDiagramProps {
  title: string;
  pinGuide: ModulePinGuide[];
  activePins: PinBinding[];
  inlineComponents?: InlineComponent[];
  retrofitPlan?: ApplianceRetrofitPlan | null;
  bundledBusPlan?: BundledBusPlan | null;
  handshakeSteps?: HandshakeStep[];
  spiSlave?: SpiSlaveConfig | null;
  supplyVoltage?: string | null;
  imageUrl?: string | null;
  datasheetUrl?: string | null;
  boardType?: string | null;
  companionMcuId?: string | null;
  companionBoardsSummary?: Array<{
    boardId: string;
    label: string;
    linkBus: string;
    partsCount: number;
    handshakeStepsCount: number;
  }>;
  projectAnnotations?: ProjectAnnotation[];
  compact?: boolean;
  onInspectCatalogPart?: (catalogId: string, label?: string) => void;
}

function isFullSizePico(board: McuBoardProfile): boolean {
  return board.id === 'pico_w' || board.id === 'pico_2_w' || board.id === 'pico_usb';
}

function remapPinTagForBoard(picoTag: string, phys: number, board: McuBoardProfile): string {
  if (isFullSizePico(board)) return `${picoTag}·P${phys}`;
  if (phys === 38 || phys === 33) return phys === 33 ? 'AGND' : 'GND';
  if (phys === 36) return board.logic_voltage_v >= 4.5 ? '5V' : '3V3';
  if (phys === 40) return '5V';
  const m = picoTag.match(/GP(\d+)/i);
  if (!m) return picoTag;
  const gp = parseInt(m[1], 10);
  const fmt = (g: number) => {
    const lbl = formatBoardGpioLabel(board, g);
    return !board.five_volt_tolerant && isBoardPin5vTolerant(board, g) ? `${lbl}·FT` : lbl;
  };
  if (gp === 4) return fmt(board.default_i2c_sda);
  if (gp === 5) return fmt(board.default_i2c_scl);
  if (gp === 0) return fmt(board.default_uart_tx);
  if (gp === 1) return fmt(board.default_uart_rx);
  if (gp === 16 && board.default_spi_mosi !== undefined) return fmt(board.default_spi_mosi);
  if (gp === 17 && board.default_spi_cs !== undefined) return fmt(board.default_spi_cs);
  if (gp === 18 && board.default_spi_sck !== undefined) return fmt(board.default_spi_sck);
  if (gp === 19 && board.default_spi_miso !== undefined) return fmt(board.default_spi_miso);
  if (gp >= 26 && gp <= 28) {
    const adcIdx = gp - 26;
    const mapped = board.adc_gpios[adcIdx] ?? board.adc_gpios[0];
    if (mapped !== undefined) return formatBoardGpioLabel(board, mapped);
    return 'ADS1115';
  }
  const safeIdx = gp % Math.max(1, board.valid_gpios.length);
  const mappedGpio = board.valid_gpios.includes(gp) ? gp : board.valid_gpios[safeIdx];
  return fmt(mappedGpio);
}

function adaptGraphForBoard(raw: SchematicGraph, boardType: string): SchematicGraph {
  const scaling = computeBoardScaling(boardType);
  if (isFullSizePico(scaling.board)) return raw;
  const is5v = scaling.board.logic_voltage_v >= 4.5;

  const adaptSeries = (parts?: SeriesPart[]): SeriesPart[] | undefined =>
    parts?.map((sp) => ({
      ...sp,
      label: adaptSchematicResistorLabel(sp.label, boardType),
    }));

  const picoToBox = raw.picoToBox.map((w) => ({
    ...w,
    seriesParts: adaptSeries(w.seriesParts),
  }));
  const picoToTarget = raw.picoToTarget.map((w) => ({
    ...w,
    seriesParts: adaptSeries(w.seriesParts),
  }));
  const boxToBox = raw.boxToBox.map((w) => ({
    ...w,
    seriesParts: adaptSeries(w.seriesParts),
  }));

  // Drop 3.3k bottom divider shunt on 5V-native ADC boards; scale 10V divider 4.7k -> 10k
  const railBridges = raw.railBridges
    .filter((br) => !(is5v && /^3\.3\s*k[Ωω]?$/i.test(br.label.trim())))
    .map((br) => ({
      ...br,
      label: is5v && /^4\.7\s*k[Ωω]?$/i.test(br.label.trim())
        ? '10 kΩ'
        : adaptSchematicResistorLabel(br.label, boardType),
    }));

  const boxes = raw.boxes.map((bx) => ({
    ...bx,
    subtitle:
      is5v && bx.subtitle
        ? bx.subtitle
            .replace(/150\s*[Ωω]/g, scaling.shunt420Resistor)
            .replace(/0–3\.00V/g, '0–4.40V')
            .replace(/3\.3V/g, '5.0V')
        : bx.subtitle,
  }));

  return {
    ...raw,
    boxes,
    picoToBox,
    picoToTarget,
    boxToBox,
    railBridges,
  };
}

// Physical 40-pin Raspberry Pi Pico W / Pico 2 W pin map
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

const PICO_Y = 26;
const PICO_W = 92;
const PICO_H = 244;

function findPhysPinCoords(
  phys: number,
  picoX: number,
): { x: number; y: number; side: 'L' | 'R' } | null {
  const idxL = PICO_LEFT_PINS.findIndex((p) => p.phys === phys);
  if (idxL >= 0) return { x: picoX + 6, y: PICO_Y + 16 + idxL * 11.5, side: 'L' };
  const idxR = PICO_RIGHT_PINS.findIndex((p) => p.phys === phys);
  if (idxR >= 0) return { x: picoX + PICO_W - 6, y: PICO_Y + 16 + idxR * 11.5, side: 'R' };
  return null;
}

function railColor(phys: number): string {
  if (phys === 40) return '#f43f5e';
  if (phys === 36) return '#f59e0b';
  if (phys === 38 || phys === 33) return '#94a3b8';
  return '#38bdf8';
}

/**
 * Draw a crisp horizontal inline series part (resistor zigzag / capacitor plates / diode) directly ON a horizontal wire.
 */
function renderSeriesPart(part: SeriesPart, cx: number, y: number, key: string) {
  const isCap = part.partType === 'capacitor';
  const isTrans = part.partType === 'transistor';
  const stroke = isCap ? '#2dd4bf' : isTrans ? '#a78bfa' : '#f59e0b';
  const fill = isCap ? '#0c2b2c' : isTrans ? '#1f1636' : '#271e0b';
  const textFill = isCap ? '#99f6e4' : isTrans ? '#ddd6fe' : '#fde68a';

  const pillW = Math.max(46, Math.min(72, part.label.length * 5.4 + 18));
  const pillH = 16;
  const x0 = cx - pillW / 2;
  const y0 = y - pillH / 2;

  return (
    <g key={key}>
      <rect
        x={x0}
        y={y0}
        width={pillW}
        height={pillH}
        rx="3.5"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.2"
      />
      {!isCap && !isTrans && (
        <path
          d={`M ${x0 + 4} ${y} l 2 -3 l 2.3 6 l 2.3 -6 l 2 3`}
          fill="none"
          stroke={stroke}
          strokeWidth="1.15"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {isCap && (
        <g stroke={stroke} strokeWidth="1.3">
          <line x1={x0 + 6} y1={y - 4.5} x2={x0 + 6} y2={y + 4.5} />
          <line x1={x0 + 9.5} y1={y - 4.5} x2={x0 + 9.5} y2={y + 4.5} />
        </g>
      )}
      <text
        x={cx + 5}
        y={y + 2.8}
        textAnchor="middle"
        fill={textFill}
        fontSize="7.7"
        fontWeight="700"
        fontFamily="monospace"
      >
        {part.label}
      </text>
    </g>
  );
}

/**
 * Draw a TRUE two-terminal vertical bridge component (capacitor or resistor) physically wired
 * between horizontal wire y1 and horizontal rail wire y2 with real solder dots on BOTH wires!
 */
function renderVerticalBridge(
  x: number,
  y1: number,
  y2: number,
  label: string,
  partType: 'resistor' | 'capacitor',
  topWireColor: string,
  botWireColor: string,
  key: string,
) {
  const yTop = Math.min(y1, y2);
  const yBot = Math.max(y1, y2);
  const midY = (yTop + yBot) / 2;
  const isCap = partType === 'capacitor';
  const symStroke = isCap ? '#2dd4bf' : '#f59e0b';
  const tagFill = isCap ? '#0c2b2c' : '#271e0b';
  const tagText = isCap ? '#99f6e4' : '#fde68a';
  const tagW = Math.max(36, label.length * 5.2 + 8);

  return (
    <g key={key}>
      {/* Upper vertical lead */}
      <line
        x1={x}
        y1={yTop}
        x2={x}
        y2={isCap ? midY - 3 : midY - 10}
        stroke={symStroke}
        strokeWidth="1.45"
      />
      {/* Lower vertical lead */}
      <line
        x1={x}
        y1={isCap ? midY + 3 : midY + 10}
        x2={x}
        y2={yBot}
        stroke={symStroke}
        strokeWidth="1.45"
      />

      {/* Genuine electrical symbol */}
      {isCap ? (
        <g stroke={symStroke} strokeWidth="2" strokeLinecap="round">
          <line x1={x - 8} y1={midY - 3} x2={x + 8} y2={midY - 3} />
          <line x1={x - 8} y1={midY + 3} x2={x + 8} y2={midY + 3} />
        </g>
      ) : (
        <path
          d={`M ${x} ${midY - 10} l -4 2.5 l 8 3.3 l -8 3.4 l 8 3.4 l -8 3.4 l 4 2`}
          fill="none"
          stroke={symStroke}
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {/* Compact value label right next to symbol */}
      <rect
        x={x + 9}
        y={midY - 6.5}
        width={tagW}
        height={13}
        rx="3"
        fill={tagFill}
        stroke={symStroke}
        strokeWidth="0.9"
      />
      <text
        x={x + 9 + tagW / 2}
        y={midY + 2.5}
        textAnchor="middle"
        fill={tagText}
        fontSize="7.3"
        fontWeight="700"
        fontFamily="monospace"
      >
        {label}
      </text>

      {/* REAL solder junction dots on BOTH wires! */}
      <circle cx={x} cy={y1} r="2.8" fill={topWireColor} stroke="#0b1220" strokeWidth="1" />
      <circle cx={x} cy={y2} r="2.8" fill={botWireColor} stroke="#0b1220" strokeWidth="1" />
    </g>
  );
}

interface PlacedBox {
  box: IntermediateBox;
  x: number;
  y: number;
  w: number;
  h: number;
  pinPos: Map<string, { x: number; y: number; side: 'left' | 'right' | 'bottom' }>;
  extraBelow: number;
}

interface PlacedPsu {
  psu: ExternalPowerSupply;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface WireGeo {
  id: string;
  y: number;
  xStart: number;
  xEnd: number;
  color: string;
  picoPhys: number;
  seriesCenterX?: number;
}

export const VisualWiringDiagram: React.FC<VisualWiringDiagramProps> = ({
  title,
  pinGuide,
  activePins,
  inlineComponents = [],
  retrofitPlan,
  bundledBusPlan,
  handshakeSteps,
  spiSlave,
  supplyVoltage,
  imageUrl,
  datasheetUrl,
  boardType,
  companionMcuId,
  companionBoardsSummary,
  projectAnnotations,
  compact = false,
  onInspectCatalogPart,
}) => {
  const uid = useId().replace(/:/g, '');
  const gridId = `pcbGrid_${uid}`;
  const glowId = `glowPin_${uid}`;
  const [selectedBoardId, setSelectedBoardId] = useState<string>(boardType || 'pico_w');
  const activeBoardId = boardType || selectedBoardId;
  const boardProfile = getBoardProfile(activeBoardId);
  const boardScaling = computeBoardScaling(activeBoardId);
  const [wiringStyle, setWiringStyle] = useState<'breakout' | 'discrete'>('breakout');
  const [inspectedRef, setInspectedRef] = useState<CatalogPartRef | null>(null);
  const [inspectedItem, setInspectedItem] = useState<CatalogHardware | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [zoom, setZoom] = useState<'fit' | '100' | '150'>(() =>
    typeof window !== 'undefined' && window.innerWidth <= 768 ? '100' : 'fit',
  );
  const [fullscreen, setFullscreen] = useState(false);

  const rawGraph = buildSchematicGraph(
    title,
    pinGuide,
    activePins,
    inlineComponents,
    retrofitPlan,
    supplyVoltage ?? undefined,
    bundledBusPlan,
    handshakeSteps,
    spiSlave,
  );
  const discreteResult = applyDiscreteSubstitutions(rawGraph, boardProfile);
  const effectiveWiringStyle =
    wiringStyle === 'discrete' && discreteResult.hasDiscreteOption ? 'discrete' : 'breakout';
  const chosenRawGraph =
    effectiveWiringStyle === 'discrete' ? discreteResult.graph : rawGraph;
  const graph = adaptGraphForBoard(chosenRawGraph, activeBoardId);
  const schematicParts = extractSchematicParts(graph);

  const handleInspectPart = async (ref: CatalogPartRef) => {
    if (inspectedRef?.catalogId === ref.catalogId) {
      setInspectedRef(null);
      setInspectedItem(null);
      return;
    }
    setInspectedRef(ref);
    if (catalogPartCache.has(ref.catalogId)) {
      setInspectedItem(catalogPartCache.get(ref.catalogId) ?? null);
      setInspectLoading(false);
      return;
    }
    setInspectedItem(null);
    setInspectLoading(true);
    try {
      const item = await api.getCatalogItem(ref.catalogId);
      catalogPartCache.set(ref.catalogId, item);
      setInspectedItem(item);
    } catch {
      catalogPartCache.set(ref.catalogId, null);
      setInspectedItem(null);
    } finally {
      setInspectLoading(false);
    }
  };

  // ==================== 1. CHOOSE RESPONSIVE COLUMN GEOMETRY ====================
  const hasBoxes = graph.boxes.length > 0;
  const twoStage = graph.hasTwoStages;
  // Give col-0 extra horizontal span when a 2-stage schematic has rail bridges on col-0 (e.g. Zygo AM26LS32 dividers)
  const hasCol0Bridges =
    twoStage &&
    graph.railBridges.some((br) => {
      const w = graph.picoToBox.find((pw) => pw.id === br.fromWireId);
      const b = w ? graph.boxes.find((bx) => bx.id === w.toBoxId) : undefined;
      return b?.column === 0;
    });

  const SVG_W = twoStage ? (hasCol0Bridges ? 1212 : 1080) : hasBoxes ? 1040 : 860;
  const PICO_X = 76;
  const LEFT_PAD_X = PICO_X + 6;
  const RIGHT_PAD_X = PICO_X + PICO_W - 6;
  const RIGHT_PILL_X = PICO_X + PICO_W + 6; // 174
  const RIGHT_PILL_W = 58;
  const RIGHT_PILL_END = RIGHT_PILL_X + RIGHT_PILL_W; // 232

  const BUS_START_X = RIGHT_PILL_END + 10; // 242

  const COL0_X = twoStage ? (hasCol0Bridges ? 492 : 336) : 488;
  const COL0_W = twoStage ? 128 : 198;
  const COL1_X = hasCol0Bridges ? 696 : 562;
  const COL1_W = 192;

  const TARGET_X = twoStage ? (hasCol0Bridges ? 962 : 832) : hasBoxes ? 784 : 494;
  const TARGET_W = SVG_W - TARGET_X - 12;

  // ==================== 2. PLACE INTERMEDIATE MULTI-PIN BOXES ====================
  const placedBoxes = new Map<string, PlacedBox>();

  const layoutBoxAt = (box: IntermediateBox, x: number, y: number, w: number): PlacedBox => {
    const maxRows = Math.max(box.leftPins.length, box.rightPins.length, 1);
    const rowYs: number[] = [];
    let curY = y + 44;
    for (let r = 0; r < maxRows; r++) {
      rowYs.push(curY);
      if (r < maxRows - 1) {
        curY += box.rowGaps?.[r] ?? 28;
      }
    }
    const extraBelow = box.rowGaps?.[maxRows - 1] ?? 0;
    const bottomPins = box.bottomPins ?? [];
    const hasBottomPins = bottomPins.length > 0;
    const bottomSpace = hasBottomPins ? (box.isolated ? 42 : 30) : box.isolated ? 28 : 20;
    const h = rowYs[maxRows - 1] - y + bottomSpace;
    const pinPos = new Map<string, { x: number; y: number; side: 'left' | 'right' | 'bottom' }>();
    box.leftPins.forEach((p, idx) => {
      pinPos.set(p.id, { x, y: rowYs[idx], side: 'left' });
    });
    box.rightPins.forEach((p, idx) => {
      pinPos.set(p.id, { x: x + w, y: rowYs[idx], side: 'right' });
    });
    bottomPins.forEach((p, idx) => {
      const n = bottomPins.length;
      const px =
        n === 1
          ? box.isolated
            ? x + w * 0.74
            : x + w * 0.5
          : n === 2
            ? idx === 0
              ? x + w * 0.28
              : x + w * 0.72
            : x + ((idx + 1) / (n + 1)) * w;
      pinPos.set(p.id, { x: px, y: y + h, side: 'bottom' });
    });
    return { box, x, y, w, h, pinPos, extraBelow };
  };

  // Layout primary column first (col 1 if twoStage, else col 0)
  const primaryCol: 0 | 1 = twoStage ? 1 : 0;
  let colCursorY = 30;
  for (const box of graph.boxes.filter((b) => b.column === primaryCol)) {
    const x = primaryCol === 1 ? COL1_X : COL0_X;
    const w = primaryCol === 1 ? COL1_W : COL0_W;
    const placed = layoutBoxAt(box, x, colCursorY, w);
    placedBoxes.set(box.id, placed);
    colCursorY = placed.y + placed.h + 22 + placed.extraBelow;
  }

  // Layout secondary driver column (col 0 in twoStage, aligned cleanly with its col 1 destination pin!)
  if (twoStage) {
    let col0CursorY = 30;
    for (const box of graph.boxes.filter((b) => b.column === 0)) {
      let desiredY = col0CursorY;
      const outWire = graph.boxToBox.find((w) => w.fromBoxId === box.id);
      if (outWire) {
        const destBox = placedBoxes.get(outWire.toBoxId);
        const destPin = destBox?.pinPos.get(outWire.toPinId);
        if (destPin) {
          desiredY = Math.max(col0CursorY, destPin.y - 44);
        }
      }
      const placed = layoutBoxAt(box, COL0_X, desiredY, COL0_W);
      placedBoxes.set(box.id, placed);
      col0CursorY = placed.y + placed.h + 22 + placed.extraBelow;
    }
  }

  // ==================== 3. PLACE TARGET MACHINE / MODULE TERMINALS ====================
  const targetPos = new Map<string, { x: number; y: number }>();
  let targetCursorY = 68;
  for (const t of graph.targets) {
    let y = targetCursorY;
    if (t.alignBoxId && t.alignPinId) {
      const pb = placedBoxes.get(t.alignBoxId);
      const pin = pb?.pinPos.get(t.alignPinId);
      if (pin) {
        y = Math.max(targetCursorY, pin.y);
      }
    } else if (hasBoxes && graph.picoToTarget.some((pt) => pt.toTargetId === t.id)) {
      let lowestBox = 0;
      for (const pb of placedBoxes.values()) {
        lowestBox = Math.max(lowestBox, pb.y + pb.h + pb.extraBelow);
      }
      if (lowestBox > 0) {
        y = Math.max(targetCursorY, lowestBox + 22);
      }
    }
    targetPos.set(t.id, { x: TARGET_X, y });
    // If direct Pico-to-Target has a rail bridge attached to this terminal's wire, leave generous gap below
    const hasBridgeOnTarget =
      !hasBoxes &&
      graph.railBridges.some((br) => {
        const w = graph.picoToTarget.find((pt) => pt.id === br.fromWireId);
        return w?.toTargetId === t.id;
      });
    targetCursorY = y + (hasBridgeOnTarget ? 54 : 32);
  }

  // ==================== 4. COLLECT ALL ACTIVE PICO PINS & SHARED TRUNKS ====================
  const highlightedPhys = new Map<number, { color: string; tag: string }>();

  const registerPicoPin = (phys: number, tag: string, color: string) => {
    if (!highlightedPhys.has(phys)) {
      highlightedPhys.set(phys, { color, tag });
    }
  };

  const powerSupplies = graph.powerSupplies ?? [];
  const powerWires = graph.powerWires ?? [];

  for (const w of graph.picoToBox) registerPicoPin(w.picoPhys, w.picoTag, w.color);
  for (const w of graph.picoToTarget) registerPicoPin(w.picoPhys, w.picoTag, w.color);
  for (const br of graph.railBridges) {
    registerPicoPin(br.toRailPhys, br.toRailTag, railColor(br.toRailPhys));
  }
  // Register Pico GND (Pin 38) or AGND (Pin 33) for every tied/shield external PSU so STAGE 2 creates a clean shared trunk!
  for (const psu of powerSupplies) {
    if (psu.groundRelation === 'tied_agnd') {
      registerPicoPin(33, 'AGND', railColor(33));
    } else if (psu.groundRelation === 'tied_gnd' || psu.groundRelation === 'shield_only') {
      registerPicoPin(38, 'GND', railColor(38));
    }
  }

  // Assign ONE clean shared vertical bus trunk per unique active Pico physical pin!
  const activePhysOrdered = Array.from(highlightedPhys.keys()).sort((a, b) => {
    const pa = findPhysPinCoords(a, PICO_X);
    const pb = findPhysPinCoords(b, PICO_X);
    if (!pa || !pb) return a - b;
    // Left-side pins first on outermost trunks, then right-side pins top-to-bottom
    if (pa.side !== pb.side) return pa.side === 'L' ? -1 : 1;
    return pa.y - pb.y;
  });

  const pinTrunkX = new Map<number, number>();
  const leftLaneOrder: number[] = [];
  activePhysOrdered.forEach((phys, idx) => {
    pinTrunkX.set(phys, BUS_START_X + idx * 7);
    const pt = findPhysPinCoords(phys, PICO_X);
    if (pt?.side === 'L') leftLaneOrder.push(phys);
  });

  const busMaxX = BUS_START_X + Math.max(1, activePhysOrdered.length) * 7 + 8;

  // ==================== 5. COMPUTE WIRE GEOMETRY FOR BRIDGES & SERIES PARTS ====================
  const wireGeoMap = new Map<string, WireGeo>();
  const trunkBranchYs = new Map<number, number[]>();

  const recordBranchY = (phys: number, y: number) => {
    const list = trunkBranchYs.get(phys) ?? [];
    list.push(y);
    trunkBranchYs.set(phys, list);
  };

  for (const w of graph.picoToBox) {
    const pb = placedBoxes.get(w.toBoxId);
    const pin = pb?.pinPos.get(w.toPinId);
    if (!pb || !pin) continue;
    const xStart = pinTrunkX.get(w.picoPhys) ?? busMaxX;
    const xEnd = pin.x;
    recordBranchY(w.picoPhys, pin.y);
    const stageLeft = pb.box.column === 1 && twoStage ? COL0_X + COL0_W + 8 : Math.max(busMaxX + 4, xStart + 10);
    const hasBoxSideBridges = graph.railBridges.some((b) => b.fromWireId === w.id && b.sideOfSeries === 'box');
    const hasPicoSideBridges = graph.railBridges.some((b) => b.fromWireId === w.id && b.sideOfSeries === 'pico');
    const seriesCenterX =
      w.seriesParts && w.seriesParts.length > 0
        ? hasBoxSideBridges
          ? stageLeft + 34
          : hasPicoSideBridges
            ? xEnd - 38
            : (stageLeft + xEnd) / 2
        : undefined;
    wireGeoMap.set(w.id, {
      id: w.id,
      y: pin.y,
      xStart,
      xEnd,
      color: w.color,
      picoPhys: w.picoPhys,
      seriesCenterX,
    });
  }

  for (const w of graph.picoToTarget) {
    const tp = targetPos.get(w.toTargetId);
    if (!tp) continue;
    const xStart = pinTrunkX.get(w.picoPhys) ?? busMaxX;
    const xEnd = tp.x;
    recordBranchY(w.picoPhys, tp.y);
    const stageLeft = Math.max(busMaxX + 4, xStart + 10);
    const seriesCenterX =
      w.seriesParts && w.seriesParts.length > 0
        ? (stageLeft + xEnd) / 2 + (graph.railBridges.some((b) => b.fromWireId === w.id && b.sideOfSeries === 'pico') ? 24 : 0)
        : undefined;
    wireGeoMap.set(w.id, {
      id: w.id,
      y: tp.y,
      xStart,
      xEnd,
      color: w.color,
      picoPhys: w.picoPhys,
      seriesCenterX,
    });
  }

  // Synthesize REAL return-rail wires for any RailBridgePart whose return rail (e.g. AGND Pin 33)
  // does not already have a horizontal wire at a box/target pin nearby!
  const syntheticRails: {
    id: string;
    phys: number;
    y: number;
    xEnd: number;
    color: string;
  }[] = [];
  const bridgeCoords: {
    id: string;
    x: number;
    y1: number;
    y2: number;
    label: string;
    partType: 'resistor' | 'capacitor';
    topColor: string;
    botColor: string;
  }[] = [];

  // Group bridges without an existing toWireId by (fromWireId, toRailPhys) so they share one neat return rail
  const synthRailLookup = new Map<string, { y: number; xEnd: number; color: string; phys: number }>();

  for (const br of graph.railBridges) {
    const fromGeo = wireGeoMap.get(br.fromWireId);
    if (!fromGeo) continue;

    // Resolve y2 first so we know the bridge's exact vertical span for col-0 obstacle checks
    let y2: number;
    let botColor = railColor(br.toRailPhys);
    const existingTo = br.toWireId ? wireGeoMap.get(br.toWireId) : undefined;
    if (existingTo) {
      y2 = existingTo.y;
      botColor = existingTo.color;
    } else {
      const synthKey = `${br.fromWireId}::${br.toRailPhys}`;
      const existingSr = synthRailLookup.get(synthKey);
      const goUp = br.toRailPhys === 36 || br.toRailPhys === 40;
      y2 = existingSr ? existingSr.y : goUp ? Math.max(36, fromGeo.y - 46) : fromGeo.y + 46;
    }

    const yMin = Math.min(fromGeo.y, y2);
    const yMax = Math.max(fromGeo.y, y2);
    // Only restrict stageLeft past col-0 if a col-0 box actually occupies this vertical band!
    const blockedByCol0 =
      twoStage &&
      fromGeo.xEnd >= COL1_X &&
      Array.from(placedBoxes.values()).some(
        (ob) => ob.box.column === 0 && !(ob.y + ob.h + 8 < yMin || ob.y - 8 > yMax),
      );
    const stageLeft = blockedByCol0
      ? COL0_X + COL0_W + 14
      : Math.max(busMaxX + 14, fromGeo.xStart + 18);
    const stageRight = fromGeo.xEnd - 52;
    const slot = br.slot ?? 0;

    let bx: number;
    if (fromGeo.seriesCenterX !== undefined) {
      if (br.sideOfSeries === 'pico') {
        // Leave >= 78px to the left of series resistor center so bridge's right-side value tag never overlaps it,
        // and stagger each additional slot leftward by 66px!
        bx = Math.max(stageLeft, fromGeo.seriesCenterX - 80 - slot * 66);
      } else {
        bx = Math.min(stageRight, fromGeo.seriesCenterX + 44 + slot * 66);
      }
    } else {
      const totalOnWire = graph.railBridges.filter((b) => b.fromWireId === br.fromWireId).length;
      if (totalOnWire > 1) {
        bx = Math.min(stageRight, stageLeft + 10 + slot * 66);
      } else {
        bx = (stageLeft + Math.max(stageLeft + 24, stageRight)) / 2;
      }
    }

    // Post-placement collision avoidance against any already-placed bridge whose Y-span overlaps!
    const MIN_BRIDGE_DX = 64;
    for (let attempt = 0; attempt < 6; attempt++) {
      const clash = bridgeCoords.find((prev) => {
        const pyMin = Math.min(prev.y1, prev.y2);
        const pyMax = Math.max(prev.y1, prev.y2);
        const yOverlaps = !(pyMax + 4 < yMin || pyMin - 4 > yMax);
        return yOverlaps && Math.abs(prev.x - bx) < MIN_BRIDGE_DX;
      });
      if (!clash) break;
      const preferLeft = br.sideOfSeries === 'pico';
      const tryLeft = clash.x - MIN_BRIDGE_DX;
      const tryRight = clash.x + MIN_BRIDGE_DX;
      const rightLimit =
        fromGeo.seriesCenterX !== undefined && br.sideOfSeries === 'pico'
          ? fromGeo.seriesCenterX - 78
          : stageRight;
      if (preferLeft && tryLeft >= stageLeft) {
        bx = tryLeft;
      } else if (tryRight <= rightLimit) {
        bx = tryRight;
      } else if (tryLeft >= Math.max(busMaxX + 8, fromGeo.xStart + 10)) {
        bx = tryLeft;
      } else {
        break;
      }
    }

    if (!existingTo) {
      const synthKey = `${br.fromWireId}::${br.toRailPhys}`;
      let sr = synthRailLookup.get(synthKey);
      if (!sr) {
        sr = { y: y2, xEnd: bx + 6, color: botColor, phys: br.toRailPhys };
        synthRailLookup.set(synthKey, sr);
        syntheticRails.push({
          id: `sr_${synthKey}`,
          phys: br.toRailPhys,
          y: y2,
          xEnd: bx + 6,
          color: botColor,
        });
        recordBranchY(br.toRailPhys, y2);
      } else {
        sr.xEnd = Math.max(sr.xEnd, bx + 6);
        const found = syntheticRails.find((s) => s.id === `sr_${synthKey}`);
        if (found) found.xEnd = sr.xEnd;
      }
    }

    bridgeCoords.push({
      id: br.id,
      x: bx,
      y1: fromGeo.y,
      y2,
      label: br.label,
      partType: br.partType,
      topColor: fromGeo.color,
      botColor,
    });
  }

  // ==================== 6. COMPUTE EXTERNAL POWER SUPPLY DOCK & FINAL CANVAS HEIGHT ====================
  const underPicoBottom =
    leftLaneOrder.length > 0 ? PICO_Y + PICO_H + 12 + leftLaneOrder.length * 8 : PICO_Y + PICO_H;

  let maxBoxBottom = PICO_Y + PICO_H;
  for (const pb of placedBoxes.values()) {
    maxBoxBottom = Math.max(maxBoxBottom, pb.y + pb.h + pb.extraBelow);
  }
  for (const sr of syntheticRails) {
    maxBoxBottom = Math.max(maxBoxBottom, sr.y + 18);
  }
  const targetCardBottom = Math.max(PICO_Y + PICO_H, targetCursorY + 8, maxBoxBottom);
  const upperBottom = Math.max(underPicoBottom, targetCardBottom);

  // Place External Power Supply cards below the upper schematic:
  // TIED / SHIELD supplies sit on the LEFT (adjacent to Pico's vertical GND/AGND bus trunk),
  // ISOLATED supplies sit on the RIGHT behind a crimson dashed ⚡ ISOLATION barrier!
  const tiedPsus = powerSupplies.filter((p) => p.groundRelation !== 'isolated');
  const isoPsus = powerSupplies.filter((p) => p.groundRelation === 'isolated');
  const orderedPsus = [...tiedPsus, ...isoPsus];

  const PSU_H = 82;
  const placedPsus: PlacedPsu[] = [];
  const psuTermPos = new Map<
    string,
    { x: number; y: number; color: string; isGround: boolean; psu: ExternalPowerSupply }
  >();
  const groundTieRoutes: {
    id: string;
    psu: ExternalPowerSupply;
    startX: number;
    gndPhys: number;
    trunkX: number;
    laneY: number;
    color: string;
    badge: string;
  }[] = [];

  let dockY = upperBottom;
  let channelStartY = upperBottom + 20;
  let isoDividerX: number | null = null;
  const powerWireLanes = new Map<string, number>();

  if (orderedPsus.length > 0) {
    const dockLeft = 22;
    const dockRight = SVG_W - 16;
    const availW = dockRight - dockLeft;
    const hasBothGroups = tiedPsus.length > 0 && isoPsus.length > 0;
    const isoGap = hasBothGroups ? 56 : 0;
    const cardGap = 18;
    const n = orderedPsus.length;
    const psuW = Math.min(
      310,
      Math.max(205, Math.floor((availW - isoGap - Math.max(0, n - 1) * cardGap) / n)),
    );
    const totalGroupW =
      n * psuW + Math.max(0, n - 1) * cardGap + (hasBothGroups ? isoGap - cardGap : 0);

    // Count how many tied PSUs have a ground terminal that will tie to Pico's vertical trunk
    const tiedWithGndCount = tiedPsus.filter((p) => p.terminals.some((t) => t.isGround)).length;
    const LANE_STEP = 14;
    channelStartY = upperBottom + 22;
    const totalLanes = Math.max(1, powerWires.length + tiedWithGndCount);
    dockY = channelStartY + totalLanes * LANE_STEP + 20;

    // Assign each power wire its own horizontal routing lane (upper lanes),
    // and ground-tie wires the lower lanes right above the PSU dock (prevents crossings!)
    powerWires.forEach((pw, idx) => {
      powerWireLanes.set(pw.id, channelStartY + idx * LANE_STEP);
    });

    // Compute horizontal start X for the PSU row
    let startX: number;
    if (tiedPsus.length === 0) {
      // Isolated-only PSU(s): anchor toward the right under the isolated target/box, leaving room for left isolation barrier
      startX = Math.max(dockLeft + 52, Math.min(TARGET_X - 96, dockRight - totalGroupW));
    } else if (n === 1) {
      // Single tied/shield PSU: anchor right next to Pico's vertical GND/AGND trunk
      startX = Math.max(dockLeft, Math.min(BUS_START_X + 26, dockRight - psuW));
    } else {
      // Multi-PSU row: start just right of Pico's trunk, clamped cleanly to available width
      startX = Math.max(dockLeft, Math.min(BUS_START_X + 18, dockRight - totalGroupW));
    }

    let cursorX = startX;
    let lastTiedRight: number | null = null;
    let firstIsoLeft: number | null = null;

    orderedPsus.forEach((psu, idx) => {
      if (idx === tiedPsus.length && hasBothGroups) {
        cursorX += isoGap - cardGap;
      }
      const placed: PlacedPsu = { psu, x: cursorX, y: dockY, w: psuW, h: PSU_H };
      placedPsus.push(placed);
      if (psu.groundRelation !== 'isolated') {
        lastTiedRight = cursorX + psuW;
      } else if (firstIsoLeft === null) {
        firstIsoLeft = cursorX;
      }

      // Compute terminal positions along top edge of PSU card
      const terms = psu.terminals;
      terms.forEach((t, ti) => {
        const tn = terms.length;
        const tx =
          tn === 1
            ? cursorX + psuW * 0.5
            : tn === 2
              ? ti === 0
                ? cursorX + psuW * 0.27
                : cursorX + psuW * 0.73
              : cursorX + 34 + (ti / (tn - 1)) * (psuW - 68);
        psuTermPos.set(`${psu.id}::${t.id}`, {
          x: tx,
          y: dockY,
          color: t.color,
          isGround: !!t.isGround,
          psu,
        });
      });

      cursorX += psuW + cardGap;
    });

    if (firstIsoLeft !== null) {
      isoDividerX =
        lastTiedRight !== null ? (lastTiedRight + firstIsoLeft) / 2 : firstIsoLeft - 24;
    }

    // Build real ground-tie routes & register their Y with STAGE 2 Pico vertical trunks!
    let tieIdx = 0;
    for (const placed of placedPsus) {
      const { psu } = placed;
      if (psu.groundRelation === 'isolated') continue;
      const gndTerm = psu.terminals.find((t) => t.isGround);
      if (!gndTerm) continue;
      const pos = psuTermPos.get(`${psu.id}::${gndTerm.id}`);
      if (!pos) continue;
      const gndPhys = psu.groundRelation === 'tied_agnd' ? 33 : 38;
      const trunkX = pinTrunkX.get(gndPhys) ?? BUS_START_X;
      const laneY = channelStartY + (powerWires.length + tieIdx) * LANE_STEP;
      recordBranchY(gndPhys, laneY);
      groundTieRoutes.push({
        id: `gtie_${psu.id}`,
        psu,
        startX: pos.x,
        gndPhys,
        trunkX,
        laneY,
        color: railColor(gndPhys),
        badge:
          psu.groundRelation === 'tied_agnd'
            ? 'TIED AGND · P33'
            : psu.groundRelation === 'shield_only'
              ? 'SHIELD GND · P38'
              : 'TIED GND · P38',
      });
      tieIdx += 1;
    }
  }

  const svgH = orderedPsus.length > 0 ? dockY + PSU_H + 18 : upperBottom + 18;

  // ==================== 7. RENDER ====================
  return (
    <div
      className={fullscreen ? 'wiring-fullscreen-shell' : undefined}
      style={
        fullscreen
          ? undefined
          : {
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-canvas)',
              padding: compact ? 8 : 11,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }
      }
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
            Interactive Pin &amp; Inline Circuit Schematic
          </strong>
          {!boardType ? (
            <select
              className="select mono"
              aria-label="Target MCU board"
              value={selectedBoardId}
              onChange={(e) => setSelectedBoardId(e.target.value)}
              style={{
                fontSize: 10.5,
                padding: '2px 6px',
                height: 24,
                minWidth: 0,
                width: 'auto',
                borderColor: 'var(--accent)',
              }}
            >
              <optgroup label="Adoptable Hub Boards (Wi-Fi / USB Bridge)">
                {ADOPTABLE_BOARDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.short_name} ({b.logic_voltage_v}V)
                  </option>
                ))}
              </optgroup>
              <optgroup label='Standalone ("Flash-and-Forget") MCUs'>
                {STANDALONE_BOARDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.short_name} ({b.logic_voltage_v}V · Standalone)
                  </option>
                ))}
              </optgroup>
            </select>
          ) : (
            <span className="tag mono" style={{ fontSize: 10, padding: '1px 6px' }}>
              {boardProfile.short_name} · {boardProfile.logic_voltage_v}V
            </span>
          )}
          {discreteResult.hasDiscreteOption && (
            <div
              className="wiring-zoom-bar"
              role="group"
              aria-label="Intermediate circuit style"
              title="Switch between pre-made breakout modules and cheaper discrete/simple electronics"
            >
              <button
                type="button"
                className={`wiring-zoom-btn ${effectiveWiringStyle === 'breakout' ? 'active' : ''}`}
                onClick={() => {
                  setWiringStyle('breakout');
                  setInspectedRef(null);
                  setInspectedItem(null);
                }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 7px' }}
              >
                <Package size={10} /> Breakout / Module
              </button>
              <button
                type="button"
                className={`wiring-zoom-btn ${effectiveWiringStyle === 'discrete' ? 'active' : ''}`}
                onClick={() => {
                  setWiringStyle('discrete');
                  setInspectedRef(null);
                  setInspectedItem(null);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 7px',
                  ...(effectiveWiringStyle === 'discrete'
                    ? { background: 'rgba(16, 185, 129, 0.22)', color: '#6ee7b7', borderColor: '#10b981' }
                    : {}),
                }}
              >
                <Wrench size={10} /> Simple / Discrete Parts
              </button>
            </div>
          )}
          <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            {boardProfile.short_name} → {effectiveWiringStyle === 'discrete' ? 'Discrete / Simple Parts' : 'Intermediate Modules & Passives'} → Target
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 10 }}>
          <span style={{ color: '#38bdf8' }}>● Control</span>
          <span style={{ color: '#10b981' }}>● Monitor</span>
          <span style={{ color: '#f59e0b' }}>● 3.3V / Resistor</span>
          <span style={{ color: '#2dd4bf' }}>● Capacitor</span>
          <span style={{ color: '#94a3b8' }}>┄ GND / AGND</span>
          <span style={{ color: '#f43f5e' }}>● 5V / Isolated Target</span>
          {orderedPsus.length > 0 && (
            <>
              <span style={{ color: '#34d399' }}>🔗 Tied Ext PSU</span>
              <span style={{ color: '#fb7185' }}>⚡ Isolated Ext PSU</span>
            </>
          )}
          <div className="wiring-zoom-bar" role="group" aria-label="Schematic zoom">
            {(['fit', '100', '150'] as const).map((z) => (
              <button
                key={z}
                type="button"
                className={`wiring-zoom-btn ${zoom === z ? 'active' : ''}`}
                onClick={() => setZoom(z)}
              >
                {z === 'fit' ? 'Fit' : `${z}%`}
              </button>
            ))}
            <button
              type="button"
              className="wiring-zoom-btn"
              onClick={() => setFullscreen((f) => !f)}
              title={fullscreen ? 'Exit Fullscreen' : 'Fullscreen Schematic'}
            >
              {fullscreen ? <X size={11} /> : <Maximize2 size={11} />}
            </button>
          </div>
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

      {/* Companion MCU Bridge Strip(s) (Multi-MCU Builds e.g. RPi + ATtiny85 / CH32V003) */}
      {(companionBoardsSummary && companionBoardsSummary.length > 0
        ? companionBoardsSummary
        : companionMcuId
          ? [{ boardId: companionMcuId, label: getBoardProfile(companionMcuId).short_name, linkBus: 'spi', partsCount: 0, handshakeStepsCount: 0 }]
          : []
      ).map((cb, idx) => {
        const compBoard = getBoardProfile(cb.boardId);
        return (
          <div
            key={`${cb.boardId}-${idx}`}
            className="callout"
            style={{
              fontSize: 11,
              padding: '6px 9px',
              borderColor: 'var(--accent)',
              background: 'rgba(56, 189, 248, 0.08)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <strong>Companion MCU ({cb.linkBus.toUpperCase()} Bridge):</strong>{' '}
              <span className="mono">{compBoard.name}</span> ({compBoard.logic_voltage_v}V · Flash:{' '}
              <span className="mono">{(compBoard.flash_methods ?? []).join(', ') || 'standalone'}</span>)
              {(cb.partsCount > 0 || cb.handshakeStepsCount > 0) && (
                <span>
                  {' '}
                  — {cb.partsCount} part(s), {cb.handshakeStepsCount} handshake step(s)
                </span>
              )}
            </div>
            <span className="tag mono" style={{ fontSize: 10 }}>
              SPI: {formatBoardGpioLabel(compBoard, compBoard.default_spi_mosi ?? 0)}/
              {formatBoardGpioLabel(compBoard, compBoard.default_spi_miso ?? 0)}/
              {formatBoardGpioLabel(compBoard, compBoard.default_spi_sck ?? 0)}
            </span>
          </div>
        );
      })}

      {projectAnnotations && projectAnnotations.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {projectAnnotations.slice(0, 4).map((ann) => (
            <div
              key={ann.id}
              className={ann.kind === 'warning' || ann.kind === 'caution' ? 'callout warn' : 'callout'}
              style={{ fontSize: 11, padding: '5px 8px' }}
            >
              <strong>
                [{ann.kind.toUpperCase()}] {ann.title}
                {ann.target_ref ? ` (${ann.target_ref})` : ''}:
              </strong>{' '}
              {ann.body}
            </div>
          ))}
        </div>
      )}

      {boardScaling.adaptations.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            padding: '5px 9px',
            borderRadius: 6,
            background: boardProfile.logic_voltage_v >= 4.5 ? 'rgba(6, 182, 212, 0.12)' : 'rgba(56, 189, 248, 0.1)',
            border: `1px solid ${boardProfile.logic_voltage_v >= 4.5 ? 'rgba(6, 182, 212, 0.45)' : 'rgba(56, 189, 248, 0.35)'}`,
            fontSize: 10.6,
            color: '#bae6fd',
          }}
        >
          <strong style={{ color: '#67e8f9' }}>⚡ {boardProfile.short_name} Scaling:</strong>
          <span>{boardScaling.adaptations.join('  •  ')}</span>
        </div>
      )}

      {/* Discrete / Simple-Electronics Substitution Callout */}
      {effectiveWiringStyle === 'discrete' && discreteResult.substitutions.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            padding: '7px 10px',
            borderRadius: 6,
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.42)',
            fontSize: 10.8,
            color: '#d1fae5',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#6ee7b7' }}>
            <Wrench size={12} />
            Simple / Discrete Electronics Alternative Active (No Obscure Breakout PCBs Needed)
          </div>
          {discreteResult.substitutions.map((sub, idx) => (
            <div key={idx} style={{ lineHeight: 1.45 }}>
              <span style={{ color: '#a7f3d0', fontWeight: 600 }}>
                {sub.from} → {sub.to}
              </span>{' '}
              <span className="mono" style={{ fontSize: 10, color: '#34d399' }}>
                ({sub.savings})
              </span>
              : {sub.summary}
              {sub.caveat && (
                <span style={{ color: '#fde68a' }}> Note: {sub.caveat}</span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Compact Safety Callout Banner */}
      {graph.safetyBanners.length > 0 && (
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
          {graph.safetyBanners.map((sb, i) => (
            <span key={i}>
              <strong style={{ color: '#fecdd3' }}>{sb.title}:</strong> {sb.text}
              {i < graph.safetyBanners.length - 1 ? '  •  ' : ''}
            </span>
          ))}
        </div>
      )}

      <div className={`wiring-diagram-grid ${imageUrl && !compact && !fullscreen ? 'has-photo' : ''}`}>
        <div className="wiring-svg-scroll">
          {zoom !== 'fit' && (
            <div className="wiring-pan-hint mono">← Swipe to pan schematic · tap Fit or Fullscreen →</div>
          )}
          <svg
            viewBox={`0 0 ${SVG_W} ${svgH}`}
            style={{
              width:
                zoom === 'fit'
                  ? '100%'
                  : zoom === '150'
                    ? `${Math.round(SVG_W * 1.18)}px`
                    : `${Math.round(SVG_W * 0.82)}px`,
              minWidth: zoom === 'fit' ? undefined : `${Math.round(SVG_W * (zoom === '150' ? 1.18 : 0.82))}px`,
              height: 'auto',
              maxHeight:
                fullscreen || zoom !== 'fit'
                  ? undefined
                  : compact
                    ? orderedPsus.length > 0
                      ? 390
                      : 320
                    : orderedPsus.length > 0
                      ? 580
                      : 480,
              borderRadius: 8,
              background: '#0b1220',
              border: '1px solid rgba(148,163,184,0.2)',
              display: 'block',
            }}
            role="img"
            aria-label={`Interactive circuit schematic for ${title}`}
          >
          <defs>
            <pattern id={gridId} width="16" height="16" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.6" fill="rgba(148,163,184,0.14)" />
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

          {/* Column Stage Headers */}
          <text
            x={PICO_X + PICO_W / 2}
            y="16"
            textAnchor="middle"
            fill="#cbd5e1"
            fontSize="9.4"
            fontWeight="700"
            fontFamily="monospace"
          >
            {boardProfile.short_name} ({boardProfile.logic_voltage_v}V)
          </text>
          {hasBoxes && (
            <text
              x={twoStage ? (COL0_X + COL1_X + COL1_W) / 2 : COL0_X + COL0_W / 2}
              y="16"
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="9"
              fontWeight="700"
              fontFamily="monospace"
            >
              INTERMEDIATE MODULES &amp; ISOLATION
            </text>
          )}
          <text
            x={TARGET_X + TARGET_W / 2}
            y="16"
            textAnchor="middle"
            fill={graph.hasIsolation ? '#fda4af' : '#cbd5e1'}
            fontSize="9.2"
            fontWeight="700"
            fontFamily="monospace"
          >
            {graph.hasIsolation ? 'TARGET APPLIANCE (ISOLATED SIDE)' : 'TARGET HARDWARE'}
          </text>

          {/* ==================== STAGE 1: TARGET MCU / SBC BOARD PCB ==================== */}
          <g>
            <rect
              x={PICO_X}
              y={PICO_Y}
              width={PICO_W}
              height={PICO_H}
              rx="6"
              fill={
                boardProfile.family === 'arduino'
                  ? '#0c3b4a'
                  : boardProfile.family === 'stm32'
                    ? boardProfile.id.includes('f411')
                      ? '#111827'
                      : '#172554'
                    : boardProfile.family === 'ch32v' || boardProfile.family === 'attiny' || boardProfile.family === 'avr_dx'
                      ? '#271a3d'
                      : boardProfile.family === 'pic' || boardProfile.family === 'msp430' || boardProfile.family === 'stm8' || boardProfile.family === 'mcs51'
                        ? '#2b1d12'
                        : boardProfile.family === 'esp32' || boardProfile.family === 'esp8266'
                          ? '#141b2d'
                          : boardProfile.family === 'linux_rpi' || boardProfile.family === 'teensy'
                            ? '#133a27'
                            : '#0f3d2e'
              }
              stroke={
                boardProfile.family === 'arduino'
                  ? '#06b6d4'
                  : boardProfile.family === 'stm32'
                    ? '#60a5fa'
                    : boardProfile.family === 'ch32v' || boardProfile.family === 'attiny' || boardProfile.family === 'avr_dx'
                      ? '#a78bfa'
                      : boardProfile.family === 'pic' || boardProfile.family === 'msp430' || boardProfile.family === 'stm8' || boardProfile.family === 'mcs51'
                        ? '#f59e0b'
                        : boardProfile.family === 'esp32' || boardProfile.family === 'esp8266'
                          ? '#38bdf8'
                          : boardProfile.family === 'linux_rpi' || boardProfile.family === 'teensy'
                            ? '#22c55e'
                            : '#10b981'
              }
              strokeWidth="1.4"
            />
            <rect x={PICO_X + 30} y={PICO_Y - 4} width="32" height="14" rx="2" fill="#94a3b8" stroke="#cbd5e1" strokeWidth="1" />
            <text x={PICO_X + 46} y={PICO_Y + 6} textAnchor="middle" fill="#0f172a" fontSize="6.4" fontWeight="700">
              {boardProfile.family === 'linux_rpi'
                ? '40-PIN'
                : boardProfile.id === 'microbit_v2'
                  ? 'EDGE'
                  : boardProfile.family === 'ch32v'
                    ? 'SWIO'
                    : boardProfile.family === 'attiny' || boardProfile.family === 'avr_dx'
                      ? boardProfile.flash_methods?.includes('webserial_updi')
                        ? 'UPDI'
                        : 'ISP'
                      : boardProfile.family === 'pic'
                        ? 'ICSP'
                        : boardProfile.family === 'esp32' || boardProfile.id === 'stm32f411_blackpill' || boardProfile.id === 'rp2040_zero' || boardProfile.id.startsWith('xiao_')
                          ? 'USB-C'
                          : 'USB'}
            </text>
            <rect x={PICO_X + 24} y={PICO_Y + 68} width="44" height="36" rx="3" fill="#1e293b" stroke="#475569" strokeWidth="1" />
            <text x={PICO_X + 46} y={PICO_Y + 85} textAnchor="middle" fill="#cbd5e1" fontSize="6.0" fontFamily="monospace" fontWeight="700">
              {boardProfile.id === 'pico_2_w'
                ? 'RP2350'
                : boardProfile.family === 'pico'
                  ? 'RP2040'
                  : boardProfile.id === 'ch32v003'
                    ? 'CH32V003'
                    : boardProfile.id === 'ch32v203'
                      ? 'CH32V203'
                      : boardProfile.id === 'stm32f411_blackpill'
                        ? 'STM32F4'
                        : boardProfile.family === 'stm32'
                          ? 'STM32F1'
                          : boardProfile.id === 'attiny85'
                            ? 'ATtiny85'
                            : boardProfile.id === 'attiny1616'
                              ? 'tiny1616'
                              : boardProfile.id === 'avr128db28'
                                ? 'AVR128DB'
                                : boardProfile.id === 'arduino_pro_micro'
                                  ? 'ATm32U4'
                                  : boardProfile.id === 'teensy_40'
                                    ? 'RT1062'
                                    : boardProfile.id === 'xiao_samd21'
                                      ? 'SAMD21'
                                      : boardProfile.id === 'feather_m4_samd51'
                                        ? 'SAMD51'
                                        : boardProfile.family === 'nrf52'
                                          ? 'nRF528x'
                                          : boardProfile.family === 'pic'
                                            ? 'PIC16/18'
                                            : boardProfile.family === 'msp430'
                                              ? 'MSP430'
                                              : boardProfile.family === 'stm8'
                                                ? 'STM8S'
                                                : boardProfile.family === 'mcs51'
                                                  ? '8051/STC'
                                                  : boardProfile.id === 'esp32_s3'
                                                    ? 'ESP32-S3'
                                                    : boardProfile.id === 'esp32_c6'
                                                      ? 'ESP32-C6'
                                                      : boardProfile.id === 'esp32_h2'
                                                        ? 'ESP32-H2'
                                                        : boardProfile.id === 'esp32_s2'
                                                          ? 'ESP32-S2'
                                                          : boardProfile.id === 'esp32_c3'
                                                            ? 'ESP32-C3'
                                                            : boardProfile.family === 'esp32'
                                                              ? 'ESP32'
                                                              : boardProfile.family === 'esp8266'
                                                                ? 'ESP8266'
                                                                : boardProfile.id === 'arduino_uno_r4_wifi'
                                                                  ? 'RA4M1'
                                                                  : boardProfile.id === 'arduino_mega_2560'
                                                                    ? 'ATm2560'
                                                                    : boardProfile.family === 'arduino'
                                                                      ? 'ATm328P'
                                                                      : 'BCM271x'}
            </text>
            <text x={PICO_X + 46} y={PICO_Y + 96} textAnchor="middle" fill={boardProfile.logic_voltage_v >= 4.5 ? '#22d3ee' : '#34d399'} fontSize="5.8" fontFamily="monospace" fontWeight="700">
              {boardProfile.logic_voltage_v}V · {boardProfile.gpio_max_ma}mA
            </text>
            <rect x={PICO_X + 24} y={PICO_Y + 184} width="44" height="44" rx="3" fill="#64748b" stroke="#cbd5e1" strokeWidth="1" />
            <text x={PICO_X + 46} y={PICO_Y + 209} textAnchor="middle" fill="#0f172a" fontSize="6.4" fontWeight="700">
              {boardProfile.has_wifi
                ? 'Wi-Fi'
                : boardProfile.family === 'nrf52' || boardProfile.id === 'esp32_h2'
                  ? 'BLE / RF'
                  : isStandaloneBoard(boardProfile)
                    ? 'Flash-Only'
                    : 'Bridge'}
            </text>

            {/* Left Header Pins (1..20) */}
            {PICO_LEFT_PINS.map((p, idx) => {
              const y = PICO_Y + 16 + idx * 11.5;
              const hi = highlightedPhys.get(p.phys);
              return (
                <g key={`L${p.phys}`}>
                  {hi && (
                    <circle cx={LEFT_PAD_X} cy={y} r="5.5" fill={hi.color} opacity="0.35" filter={`url(#${glowId})`} />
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
                      <rect x="4" y={y - 5.5} width="56" height="11" rx="3" fill="#0f172a" stroke={hi.color} strokeWidth="0.9" />
                      <text x="32" y={y + 2.5} textAnchor="middle" fill={hi.color} fontSize="7.0" fontWeight="700" fontFamily="monospace">
                        {remapPinTagForBoard(hi.tag, p.phys, boardProfile)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Right Header Pins (40..21) */}
            {PICO_RIGHT_PINS.map((p, idx) => {
              const y = PICO_Y + 16 + idx * 11.5;
              const hi = highlightedPhys.get(p.phys);
              return (
                <g key={`R${p.phys}`}>
                  {hi && (
                    <circle cx={RIGHT_PAD_X} cy={y} r="5.5" fill={hi.color} opacity="0.35" filter={`url(#${glowId})`} />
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
                      <line x1={RIGHT_PAD_X + 3.5} y1={y} x2={RIGHT_PILL_X} y2={y} stroke={hi.color} strokeWidth="1.4" />
                      <rect x={RIGHT_PILL_X} y={y - 5.5} width={RIGHT_PILL_W} height="11" rx="3" fill="#0f172a" stroke={hi.color} strokeWidth="0.9" />
                      <text x={RIGHT_PILL_X + RIGHT_PILL_W / 2} y={y + 2.5} textAnchor="middle" fill={hi.color} fontSize="7.0" fontWeight="700" fontFamily="monospace">
                        {isFullSizePico(boardProfile) ? `P${p.phys}·${hi.tag}` : remapPinTagForBoard(hi.tag, p.phys, boardProfile)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* ==================== STAGE 2: SHARED PICO TRUNKS (ONE CLEAN TRUNK PER PIN) ==================== */}
          {activePhysOrdered.map((phys) => {
            const pt = findPhysPinCoords(phys, PICO_X);
            const hi = highlightedPhys.get(phys);
            const ys = trunkBranchYs.get(phys);
            const trunkX = pinTrunkX.get(phys);
            if (!pt || !hi || !ys || !ys.length || trunkX === undefined) return null;

            const isDashed = phys === 38 || phys === 33;
            const minY = Math.min(pt.y, ...ys);
            const maxY = Math.max(pt.y, ...ys);

            if (pt.side === 'R') {
              return (
                <g key={`trunk_${phys}`}>
                  {/* Horizontal feed from right pin pill to vertical trunk */}
                  <line
                    x1={RIGHT_PILL_END}
                    y1={pt.y}
                    x2={trunkX}
                    y2={pt.y}
                    stroke={hi.color}
                    strokeWidth="1.6"
                    strokeOpacity="0.9"
                    strokeDasharray={isDashed ? '4 2.5' : undefined}
                  />
                  {/* Shared vertical trunk spanning all branches on this pin */}
                  <line
                    x1={trunkX}
                    y1={minY}
                    x2={trunkX}
                    y2={maxY}
                    stroke={hi.color}
                    strokeWidth="1.6"
                    strokeOpacity="0.9"
                    strokeDasharray={isDashed ? '4 2.5' : undefined}
                  />
                  {/* Solder junction dots where intermediate branches tap off the trunk */}
                  {ys.length > 1 &&
                    ys.map((by, bi) =>
                      by > minY && by < maxY ? (
                        <circle key={bi} cx={trunkX} cy={by} r="2.6" fill={hi.color} />
                      ) : null,
                    )}
                </g>
              );
            }

            // Left-side pin: exit left into dedicated outer gutter -> drop under Pico -> rise up shared trunk!
            const leftLane = Math.max(0, leftLaneOrder.indexOf(phys));
            const gutterX = PICO_X - 6 - leftLane * 5.5;
            const underY = PICO_Y + PICO_H + 10 + leftLane * 8;
            const topBranchY = Math.min(...ys);
            const d = `M ${LEFT_PAD_X - 3.5} ${pt.y} H ${gutterX} V ${underY} H ${trunkX} V ${topBranchY}`;
            return (
              <g key={`trunk_${phys}`}>
                <path
                  d={d}
                  fill="none"
                  stroke={hi.color}
                  strokeWidth="1.6"
                  strokeOpacity="0.9"
                  strokeLinejoin="round"
                  strokeDasharray={isDashed ? '4 2.5' : undefined}
                />
                {ys.length > 1 &&
                  ys.map((by, bi) =>
                    by > topBranchY ? (
                      <circle key={bi} cx={trunkX} cy={by} r="2.6" fill={hi.color} />
                    ) : null,
                  )}
              </g>
            );
          })}

          {/* ==================== STAGE 3: HORIZONTAL BRANCHES (PICO → BOX / PICO → TARGET / SYNTHETIC RAILS) ==================== */}
          {graph.picoToBox.map((w) => {
            const geo = wireGeoMap.get(w.id);
            if (!geo) return null;
            return (
              <g key={w.id}>
                <line
                  x1={geo.xStart}
                  y1={geo.y}
                  x2={geo.xEnd}
                  y2={geo.y}
                  stroke={w.color}
                  strokeWidth="1.6"
                  strokeOpacity="0.92"
                  strokeDasharray={w.dashed ? '4 2.5' : undefined}
                />
                {w.seriesParts?.map((sp, si) =>
                  renderSeriesPart(
                    sp,
                    (geo.seriesCenterX ?? (geo.xStart + geo.xEnd) / 2) + si * 58,
                    geo.y,
                    `${w.id}_sp_${si}`,
                  ),
                )}
              </g>
            );
          })}

          {graph.picoToTarget.map((w) => {
            const geo = wireGeoMap.get(w.id);
            if (!geo) return null;
            return (
              <g key={w.id}>
                <line
                  x1={geo.xStart}
                  y1={geo.y}
                  x2={geo.xEnd}
                  y2={geo.y}
                  stroke={w.color}
                  strokeWidth="1.6"
                  strokeOpacity="0.92"
                  strokeDasharray={w.dashed ? '4 2.5' : undefined}
                />
                {w.seriesParts?.map((sp, si) =>
                  renderSeriesPart(
                    sp,
                    (geo.seriesCenterX ?? (geo.xStart + geo.xEnd) / 2) + si * 58,
                    geo.y,
                    `${w.id}_sp_${si}`,
                  ),
                )}
              </g>
            );
          })}

          {/* Real horizontal return-rail wires for bridges like LDR 10kΩ/100nF → AGND (Pin 33) */}
          {syntheticRails.map((sr) => {
            const startX = pinTrunkX.get(sr.phys) ?? BUS_START_X;
            const isDashed = sr.phys === 38 || sr.phys === 33;
            return (
              <line
                key={sr.id}
                x1={startX}
                y1={sr.y}
                x2={sr.xEnd}
                y2={sr.y}
                stroke={sr.color}
                strokeWidth="1.6"
                strokeOpacity="0.9"
                strokeDasharray={isDashed ? '4 2.5' : undefined}
              />
            );
          })}

          {/* ==================== STAGE 4: TRUE TWO-TERMINAL RAIL BRIDGES (REAL WIRES TO GND/3V3!) ==================== */}
          {bridgeCoords.map((b) =>
            renderVerticalBridge(b.x, b.y1, b.y2, b.label, b.partType, b.topColor, b.botColor, b.id),
          )}

          {/* ==================== STAGE 5: BOX-TO-BOX, BUS BRIDGES (120 Ω TERM) & BOX-TO-TARGET WIRES ==================== */}
          {graph.boxToBox.map((w) => {
            const fromPin = placedBoxes.get(w.fromBoxId)?.pinPos.get(w.fromPinId);
            const toPin = placedBoxes.get(w.toBoxId)?.pinPos.get(w.toPinId);
            if (!fromPin || !toPin) return null;
            const midX = (fromPin.x + toPin.x) / 2;
            const d =
              Math.abs(fromPin.y - toPin.y) < 1
                ? `M ${fromPin.x} ${fromPin.y} H ${toPin.x}`
                : `M ${fromPin.x} ${fromPin.y} H ${midX} V ${toPin.y} H ${toPin.x}`;
            return (
              <g key={w.id}>
                <path
                  d={d}
                  fill="none"
                  stroke={w.color}
                  strokeWidth="1.7"
                  strokeDasharray={w.dashed ? '4 2.5' : undefined}
                />
                {w.seriesParts?.map((sp, si) =>
                  renderSeriesPart(sp, midX + si * 54, toPin.y, `${w.id}_sp_${si}`),
                )}
              </g>
            );
          })}

          {(graph.busBridges ?? []).map((bb) => {
            const b2bFrom = graph.boxToBox.find((w) => w.id === bb.fromWireId);
            const b2bTo = graph.boxToBox.find((w) => w.id === bb.toWireId);
            if (b2bFrom && b2bTo) {
              const p1 = placedBoxes.get(b2bFrom.fromBoxId)?.pinPos.get(b2bFrom.fromPinId);
              const p1End = placedBoxes.get(b2bFrom.toBoxId)?.pinPos.get(b2bFrom.toPinId);
              const p2 = placedBoxes.get(b2bTo.fromBoxId)?.pinPos.get(b2bTo.fromPinId);
              if (!p1 || !p1End || !p2) return null;
              const bx = p1.x + (p1End.x - p1.x) * 0.36;
              return renderVerticalBridge(bx, p1.y, p2.y, bb.label, bb.partType, b2bFrom.color, b2bTo.color, bb.id);
            }
            const b2tFrom = graph.boxToTarget.find((w) => w.id === bb.fromWireId);
            const b2tTo = graph.boxToTarget.find((w) => w.id === bb.toWireId);
            if (b2tFrom && b2tTo) {
              const p1 = placedBoxes.get(b2tFrom.fromBoxId)?.pinPos.get(b2tFrom.fromPinId);
              const t1 = targetPos.get(b2tFrom.toTargetId);
              const p2 = placedBoxes.get(b2tTo.fromBoxId)?.pinPos.get(b2tTo.fromPinId);
              if (!p1 || !t1 || !p2) return null;
              const bx = p1.x + (t1.x - p1.x) * 0.38;
              return renderVerticalBridge(bx, p1.y, p2.y, bb.label, bb.partType, b2tFrom.color, b2tTo.color, bb.id);
            }
            return null;
          })}

          {graph.boxToTarget.map((w) => {
            const fromPin = placedBoxes.get(w.fromBoxId)?.pinPos.get(w.fromPinId);
            const tp = targetPos.get(w.toTargetId);
            if (!fromPin || !tp) return null;
            const midX = (fromPin.x + tp.x) / 2;
            const d =
              Math.abs(fromPin.y - tp.y) < 1
                ? `M ${fromPin.x} ${fromPin.y} H ${tp.x}`
                : `M ${fromPin.x} ${fromPin.y} H ${midX} V ${tp.y} H ${tp.x}`;

            return (
              <g key={w.id}>
                <path
                  d={d}
                  fill="none"
                  stroke={w.color}
                  strokeWidth="1.8"
                  strokeOpacity="0.95"
                  strokeDasharray={w.dashed ? '4 3' : undefined}
                />
                {/* Crisp arrowhead for non-electrical links (Optical Light / Servo Press / Clamp / Sonar) */}
                {w.dashed && (
                  <polygon
                    points={`${tp.x - 10},${tp.y - 3.5} ${tp.x - 3},${tp.y} ${tp.x - 10},${tp.y + 3.5}`}
                    fill={w.color}
                  />
                )}
                {w.seriesParts?.map((sp, si) =>
                  renderSeriesPart(sp, midX + si * 54, tp.y, `${w.id}_sp_${si}`),
                )}
                {w.wireTag && (!w.seriesParts || w.seriesParts.length === 0) && (
                  <g>
                    <rect
                      x={midX - 26}
                      y={tp.y - 17}
                      width="52"
                      height="12"
                      rx="3"
                      fill="#0f172a"
                      stroke={w.color}
                      strokeWidth="0.8"
                    />
                    <text
                      x={midX}
                      y={tp.y - 8.5}
                      textAnchor="middle"
                      fill={w.color}
                      fontSize="7.2"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      {w.wireTag}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* ==================== STAGE 6: GENERALIZABLE MULTI-PIN INTERMEDIATE BOXES ==================== */}
          {Array.from(placedBoxes.values()).map((pb) => {
            const { box, x, y, w, h, pinPos } = pb;
            const centerX = x + w / 2;
            const boxRef = resolveBoxCatalogRef(box);
            const isInspected = Boolean(boxRef && inspectedRef?.catalogId === boxRef.catalogId);
            return (
              <g
                key={box.id}
                onClick={boxRef ? () => void handleInspectPart(boxRef) : undefined}
                style={boxRef ? { cursor: 'pointer' } : undefined}
              >
                {boxRef && (
                  <title>{`${boxRef.label} — Click to view catalog entry, pinout & where to buy`}</title>
                )}
                {/* IC / Module Body */}
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx="7"
                  fill={isInspected ? '#172554' : '#111827'}
                  stroke={isInspected ? '#38bdf8' : box.accentColor}
                  strokeWidth={isInspected ? '2.2' : '1.4'}
                  strokeDasharray={box.isDiscreteSubstitute && !isInspected ? '4 2' : undefined}
                />
                {/* Header bar */}
                <path
                  d={`M ${x} ${y + 7} Q ${x} ${y} ${x + 7} ${y} H ${x + w - 7} Q ${x + w} ${y} ${x + w} ${y + 7} V ${y + 29} H ${x} Z`}
                  fill={isInspected ? 'rgba(30, 58, 138, 0.85)' : 'rgba(30, 41, 59, 0.9)'}
                />
                <line x1={x} y1={y + 29} x2={x + w} y2={y + 29} stroke="rgba(148,163,184,0.28)" strokeWidth="1" />
                <text
                  x={boxRef ? centerX - 6 : centerX}
                  y={y + 13}
                  textAnchor="middle"
                  fill="#f8fafc"
                  fontSize="8.6"
                  fontWeight="700"
                  fontFamily="monospace"
                >
                  {box.title.slice(0, 23)}
                </text>
                {boxRef && (
                  <g>
                    <rect
                      x={x + w - 18}
                      y={y + 4}
                      width="14"
                      height="11"
                      rx="3"
                      fill={isInspected ? '#38bdf8' : 'rgba(56, 189, 248, 0.18)'}
                      stroke="rgba(56, 189, 248, 0.6)"
                      strokeWidth="0.7"
                    />
                    <text
                      x={x + w - 11}
                      y={y + 12}
                      textAnchor="middle"
                      fill={isInspected ? '#0f172a' : '#7dd3fc'}
                      fontSize="7.4"
                      fontWeight="700"
                    >
                      ↗
                    </text>
                  </g>
                )}
                {box.subtitle && (
                  <text
                    x={centerX}
                    y={y + 24}
                    textAnchor="middle"
                    fill={box.isDiscreteSubstitute ? '#6ee7b7' : '#94a3b8'}
                    fontSize="7.2"
                    fontFamily="monospace"
                  >
                    {box.subtitle.slice(0, 30)}
                  </text>
                )}

                {/* Internal Galvanic Isolation Barrier (directly inside PC817 / Relay / ACS712 / SCT-013!) */}
                {box.isolated && (
                  <g>
                    <line
                      x1={centerX}
                      y1={y + 31}
                      x2={centerX}
                      y2={y + h - 3}
                      stroke="#f43f5e"
                      strokeWidth="1.2"
                      strokeDasharray="3.5 3"
                    />
                    <rect
                      x={centerX - 18}
                      y={y + h - ((box.bottomPins?.length ?? 0) > 0 ? 27 : 14)}
                      width="36"
                      height="11"
                      rx="3"
                      fill="#2b0d17"
                      stroke="#f43f5e"
                      strokeWidth="0.7"
                    />
                    <text
                      x={centerX}
                      y={y + h - ((box.bottomPins?.length ?? 0) > 0 ? 19.2 : 6.2)}
                      textAnchor="middle"
                      fill="#fda4af"
                      fontSize="6.4"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      ⚡ {box.isolationLabel || 'ISOL'}
                    </text>
                  </g>
                )}

                {/* Left Pins */}
                {box.leftPins.map((p) => {
                  const pos = pinPos.get(p.id);
                  if (!pos) return null;
                  const pColor = p.color ?? box.accentColor;
                  return (
                    <g key={p.id}>
                      <circle cx={pos.x} cy={pos.y} r="4.2" fill="#0f172a" stroke={pColor} strokeWidth="1.5" />
                      <circle cx={pos.x} cy={pos.y} r="1.6" fill={pColor} />
                      {p.dot && <circle cx={pos.x + 8} cy={pos.y - 5} r="2" fill="#38bdf8" />}
                      <text
                        x={pos.x + 9}
                        y={pos.y + 2.8}
                        textAnchor="start"
                        fill="#e2e8f0"
                        fontSize="7.8"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {p.label.slice(0, 17)}
                      </text>
                    </g>
                  );
                })}

                {/* Right Pins */}
                {box.rightPins.map((p) => {
                  const pos = pinPos.get(p.id);
                  if (!pos) return null;
                  const pColor = p.color ?? '#f43f5e';
                  return (
                    <g key={p.id}>
                      <circle cx={pos.x} cy={pos.y} r="4.2" fill="#0f172a" stroke={pColor} strokeWidth="1.5" />
                      <circle cx={pos.x} cy={pos.y} r="1.6" fill={pColor} />
                      {p.dot && <circle cx={pos.x - 8} cy={pos.y - 5} r="2" fill="#38bdf8" />}
                      <text
                        x={pos.x - 9}
                        y={pos.y + 2.8}
                        textAnchor="end"
                        fill="#fecdd3"
                        fontSize="7.8"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {p.label.slice(0, 17)}
                      </text>
                    </g>
                  );
                })}

                {/* Bottom Power-Entry Pins (fed from External Power Supply Dock below) */}
                {(box.bottomPins ?? []).map((p) => {
                  const pos = pinPos.get(p.id);
                  if (!pos) return null;
                  const pColor = p.color ?? '#f43f5e';
                  return (
                    <g key={p.id}>
                      <circle cx={pos.x} cy={pos.y} r="4.2" fill="#0f172a" stroke={pColor} strokeWidth="1.5" />
                      <circle cx={pos.x} cy={pos.y} r="1.6" fill={pColor} />
                      <text
                        x={pos.x}
                        y={pos.y - 8}
                        textAnchor="middle"
                        fill="#fde68a"
                        fontSize="7.1"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {p.label.slice(0, 18)}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}

          {/* ==================== STAGE 7: RIGHT TARGET APPLIANCE / HARDWARE CARD ==================== */}
          <g>
            <rect
              x={TARGET_X}
              y={PICO_Y}
              width={TARGET_W}
              height={targetCardBottom - PICO_Y}
              rx="8"
              fill="#111827"
              stroke={graph.hasIsolation ? 'rgba(244,63,94,0.48)' : 'rgba(148,163,184,0.38)'}
              strokeWidth="1.3"
            />
            <text x={TARGET_X + 12} y={PICO_Y + 16} fill="#f8fafc" fontSize="9.6" fontWeight="700">
              {graph.targetTitle.slice(0, hasBoxes ? 30 : 42)}
            </text>
            {graph.targetSubtitle && (
              <text
                x={TARGET_X + 12}
                y={PICO_Y + 27}
                fill={graph.hasIsolation ? '#fda4af' : '#94a3b8'}
                fontSize="7.6"
                fontFamily="monospace"
              >
                {graph.targetSubtitle}
              </text>
            )}
            <line
              x1={TARGET_X + 10}
              y1={PICO_Y + 33}
              x2={TARGET_X + TARGET_W - 10}
              y2={PICO_Y + 33}
              stroke="rgba(148,163,184,0.22)"
            />

            {graph.targets.map((t) => {
              const pos = targetPos.get(t.id);
              if (!pos) return null;
              return (
                <g key={t.id}>
                  {/* Terminal contact pad on left edge of Target Card */}
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r="5"
                    fill="#0f172a"
                    stroke={t.color}
                    strokeWidth="1.6"
                  />
                  <circle cx={pos.x} cy={pos.y} r="2" fill={t.color} />

                  {/* Terminal label */}
                  <text
                    x={pos.x + 11}
                    y={t.sublabel ? pos.y - 0.5 : pos.y + 3}
                    fill="#f8fafc"
                    fontSize="8.4"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {t.label.slice(0, hasBoxes ? 28 : 42)}
                  </text>

                  {/* Optional sublabel */}
                  {t.sublabel && (
                    <text
                      x={pos.x + 11}
                      y={pos.y + 9.5}
                      fill={t.isolated ? '#fda4af' : '#94a3b8'}
                      fontSize="7.4"
                      fontFamily="monospace"
                    >
                      {t.sublabel.slice(0, hasBoxes ? 34 : 50)}
                    </text>
                  )}

                  {/* Optional status badge on right edge */}
                  {t.badge && (
                    <g>
                      <rect
                        x={TARGET_X + TARGET_W - 56}
                        y={pos.y - 8}
                        width="48"
                        height="11"
                        rx="3"
                        fill={t.isolated ? 'rgba(244,63,94,0.18)' : 'rgba(148,163,184,0.14)'}
                        stroke={t.isolated ? 'rgba(244,63,94,0.55)' : 'rgba(148,163,184,0.35)'}
                        strokeWidth="0.7"
                      />
                      <text
                        x={TARGET_X + TARGET_W - 32}
                        y={pos.y - 0.3}
                        textAnchor="middle"
                        fill={t.isolated ? '#fda4af' : '#cbd5e1'}
                        fontSize="6.3"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {t.badge}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* ==================== STAGE 8: EXTERNAL POWER SUPPLIES, POWER WIRES & GROUND-TIE / ISOLATION ==================== */}
          {orderedPsus.length > 0 && (() => {
            // Track multi-wire fanout from the same PSU terminal (draw clean tee-junction solder dots!)
            const termFanoutLanes = new Map<string, number[]>();
            powerWires.forEach((pw) => {
              const lane = powerWireLanes.get(pw.id);
              if (lane === undefined) return;
              const k = `${pw.fromSupplyId}::${pw.fromTerminalId}`;
              const list = termFanoutLanes.get(k) ?? [];
              list.push(lane);
              termFanoutLanes.set(k, list);
            });

            // Track multiple power wires entering the same target terminal so each gets a distinct Y offset
            const targetInCounts = new Map<string, number>();
            const targetInSeen = new Map<string, number>();
            powerWires.forEach((pw) => {
              if (pw.toTargetId) {
                targetInCounts.set(pw.toTargetId, (targetInCounts.get(pw.toTargetId) ?? 0) + 1);
              }
            });

            let targetGutterIdx = 0;
            const dockLabelFitsLeft = placedPsus.length > 0 && placedPsus[0].x >= 176;

            return (
              <g>
                {/* Subtle horizontal separator between upper schematic & external PSU dock */}
                <line
                  x1={14}
                  y1={upperBottom + 9}
                  x2={SVG_W - 14}
                  y2={upperBottom + 9}
                  stroke="rgba(148,163,184,0.22)"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />

                {/* Section header placed cleanly in open space on the left */}
                {dockLabelFitsLeft ? (
                  <g>
                    <text
                      x={18}
                      y={dockY + 26}
                      fill="#e2e8f0"
                      fontSize="8.8"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      EXTERNAL POWER
                    </text>
                    <text
                      x={18}
                      y={dockY + 38}
                      fill="#e2e8f0"
                      fontSize="8.8"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      SUPPLIES ({orderedPsus.length})
                    </text>
                    <text
                      x={18}
                      y={dockY + 53}
                      fill="#34d399"
                      fontSize="7.1"
                      fontFamily="monospace"
                    >
                      🔗 Left = Tied GND
                    </text>
                    <text
                      x={18}
                      y={dockY + 65}
                      fill="#fb7185"
                      fontSize="7.1"
                      fontFamily="monospace"
                    >
                      ⚡ Right = Isolated
                    </text>
                  </g>
                ) : (
                  <text
                    x={18}
                    y={upperBottom + 18}
                    fill="#cbd5e1"
                    fontSize="8.2"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    EXTERNAL POWER SUPPLIES ({orderedPsus.length}) · TIED vs. ISOLATED GROUNDING
                  </text>
                )}

                {/* Vertical Crimson Galvanic Isolation Divider separating Pico/TIED zone from ISOLATED PSU(s) */}
                {isoDividerX !== null && (
                  <g>
                    <line
                      x1={isoDividerX}
                      y1={channelStartY - 8}
                      x2={isoDividerX}
                      y2={dockY + PSU_H + 6}
                      stroke="#f43f5e"
                      strokeWidth="1.5"
                      strokeDasharray="4.5 3.5"
                    />
                    <rect
                      x={isoDividerX - 22}
                      y={dockY + PSU_H / 2 - 12}
                      width="44"
                      height="24"
                      rx="4"
                      fill="#2b0d17"
                      stroke="#f43f5e"
                      strokeWidth="1"
                    />
                    <text
                      x={isoDividerX}
                      y={dockY + PSU_H / 2 - 2}
                      textAnchor="middle"
                      fill="#fda4af"
                      fontSize="6.6"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      ⚡ ISOL
                    </text>
                    <text
                      x={isoDividerX}
                      y={dockY + PSU_H / 2 + 8}
                      textAnchor="middle"
                      fill="#fecdd3"
                      fontSize="6.1"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      NO TIE!
                    </text>
                  </g>
                )}

                {/* Ground-Tie Wires: physically link tied PSU 0V/COM directly to Pico GND (P38) or AGND (P33) trunk! */}
                {groundTieRoutes.map((rt) => {
                  const midX = (rt.trunkX + rt.startX) / 2;
                  const isAgnd = rt.psu.groundRelation === 'tied_agnd';
                  const isShield = rt.psu.groundRelation === 'shield_only';
                  const pillStroke = isAgnd ? '#2dd4bf' : isShield ? '#f59e0b' : '#34d399';
                  const pillFill = isAgnd ? '#083344' : isShield ? '#362407' : '#064e3b';
                  const pillText = isAgnd ? '#5eead4' : isShield ? '#fde68a' : '#6ee7b7';
                  const badgeW = Math.max(66, rt.badge.length * 4.5 + 10);
                  const showInlinePill = Math.abs(rt.startX - rt.trunkX) >= badgeW + 10;

                  return (
                    <g key={rt.id}>
                      <path
                        d={`M ${rt.trunkX} ${rt.laneY} H ${rt.startX} V ${dockY}`}
                        fill="none"
                        stroke={rt.color}
                        strokeWidth="1.8"
                        strokeDasharray="4.5 2.5"
                        strokeLinejoin="round"
                      />
                      {/* Solder junction dot right onto Pico's vertical GND / AGND bus trunk */}
                      <circle
                        cx={rt.trunkX}
                        cy={rt.laneY}
                        r="3.2"
                        fill={pillStroke}
                        stroke="#0b1220"
                        strokeWidth="1"
                      />
                      {showInlinePill && (
                        <g>
                          <rect
                            x={midX - badgeW / 2}
                            y={rt.laneY - 6.5}
                            width={badgeW}
                            height="13"
                            rx="3"
                            fill={pillFill}
                            stroke={pillStroke}
                            strokeWidth="0.9"
                          />
                          <text
                            x={midX}
                            y={rt.laneY + 2.5}
                            textAnchor="middle"
                            fill={pillText}
                            fontSize="6.8"
                            fontWeight="700"
                            fontFamily="monospace"
                          >
                            {rt.badge}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Power Feed Wires from External PSU top terminals -> Intermediate Box bottomPins OR Target Terminals */}
                {powerWires.map((pw, wireIdx) => {
                  const src = psuTermPos.get(`${pw.fromSupplyId}::${pw.fromTerminalId}`);
                  const laneY = powerWireLanes.get(pw.id);
                  if (!src || laneY === undefined) return null;

                  let pathD = '';
                  let tagX = src.x;
                  let tagY = dockY - 12;

                  if (pw.toBoxId && pw.toPinId) {
                    const destBox = placedBoxes.get(pw.toBoxId);
                    const destPin = destBox?.pinPos.get(pw.toPinId);
                    if (!destBox || !destPin) return null;

                    // Check if another intermediate box sits directly underneath destBox along x = destPin.x
                    const blocker = Array.from(placedBoxes.values()).find(
                      (other) =>
                        other.box.id !== destBox.box.id &&
                        other.y + other.h > destPin.y &&
                        destPin.x >= other.x - 8 &&
                        destPin.x <= other.x + other.w + 8,
                    );

                    if (!blocker) {
                      pathD = `M ${src.x} ${dockY} V ${laneY} H ${destPin.x} V ${destPin.y}`;
                      if (Math.abs(destPin.x - src.x) >= 54) {
                        tagX = (src.x + destPin.x) / 2;
                        tagY = laneY;
                      } else {
                        tagX = destPin.x;
                        tagY = (laneY + destPin.y) / 2;
                      }
                    } else {
                      const bypassX =
                        Math.max(blocker.x + blocker.w, destBox.x + destBox.w) + 12 + wireIdx * 6;
                      pathD = `M ${src.x} ${dockY} V ${laneY} H ${bypassX} V ${destPin.y + 10} H ${destPin.x} V ${destPin.y}`;
                      tagX = Math.abs(bypassX - src.x) >= 54 ? (src.x + bypassX) / 2 : src.x;
                      tagY = Math.abs(bypassX - src.x) >= 54 ? laneY : dockY - 12;
                    }
                  } else if (pw.toTargetId) {
                    const tp = targetPos.get(pw.toTargetId);
                    if (!tp) return null;
                    const gIdx = targetGutterIdx++;
                    const totalForTarget = targetInCounts.get(pw.toTargetId) ?? 1;
                    const seenForTarget = targetInSeen.get(pw.toTargetId) ?? 0;
                    targetInSeen.set(pw.toTargetId, seenForTarget + 1);
                    const yOffset =
                      totalForTarget > 1 ? (seenForTarget - (totalForTarget - 1) / 2) * 5.5 : 0;
                    const gutterX = TARGET_X - 14 - gIdx * 9;
                    const entryY = tp.y + yOffset;
                    pathD = `M ${src.x} ${dockY} V ${laneY} H ${gutterX} V ${entryY} H ${TARGET_X}`;
                    if (Math.abs(gutterX - src.x) >= 56) {
                      tagX = (src.x + gutterX) / 2;
                      tagY = laneY;
                    } else {
                      tagX = src.x;
                      tagY = dockY - 12;
                    }
                  } else {
                    return null;
                  }

                  const fanout = termFanoutLanes.get(`${pw.fromSupplyId}::${pw.fromTerminalId}`) ?? [];
                  const minFanoutY = fanout.length > 1 ? Math.min(...fanout) : laneY;
                  const showTeeDot = fanout.length > 1 && laneY > minFanoutY;

                  const tagW = pw.wireTag ? Math.max(40, pw.wireTag.length * 4.8 + 10) : 0;

                  return (
                    <g key={pw.id}>
                      <path
                        d={pathD}
                        fill="none"
                        stroke={pw.color}
                        strokeWidth="1.8"
                        strokeOpacity="0.95"
                        strokeLinejoin="round"
                        strokeDasharray={pw.dashed ? '4 2.5' : undefined}
                      />
                      {showTeeDot && (
                        <circle
                          cx={src.x}
                          cy={laneY}
                          r="2.8"
                          fill={pw.color}
                          stroke="#0b1220"
                          strokeWidth="1"
                        />
                      )}
                      {pw.wireTag && (
                        <g>
                          <rect
                            x={tagX - tagW / 2}
                            y={tagY - 6}
                            width={tagW}
                            height="12"
                            rx="3"
                            fill="#0f172a"
                            stroke={pw.color}
                            strokeWidth="0.85"
                          />
                          <text
                            x={tagX}
                            y={tagY + 2.4}
                            textAnchor="middle"
                            fill={pw.color}
                            fontSize="6.9"
                            fontWeight="700"
                            fontFamily="monospace"
                          >
                            {pw.wireTag}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* External Power Supply Cards */}
                {placedPsus.map(({ psu, x, y, w, h }) => {
                  const isIso = psu.groundRelation === 'isolated';
                  const isAgnd = psu.groundRelation === 'tied_agnd';
                  const isShield = psu.groundRelation === 'shield_only';
                  const borderStroke = isIso
                    ? '#f43f5e'
                    : isAgnd
                      ? '#2dd4bf'
                      : isShield
                        ? '#f59e0b'
                        : '#10b981';
                  const badgeFill = isIso
                    ? '#3b0d1b'
                    : isAgnd
                      ? '#083344'
                      : isShield
                        ? '#362407'
                        : '#064e3b';
                  const badgeText = isIso
                    ? '#fda4af'
                    : isAgnd
                      ? '#5eead4'
                      : isShield
                        ? '#fde68a'
                        : '#6ee7b7';
                  const badgeIcon = isIso ? '⚡' : '🔗';
                  const maxTitleChars = Math.max(22, Math.floor((w - 16) / 5.4));
                  const maxNoteChars = Math.max(26, Math.floor((w - 22) / 4.2));
                  const clippedTitle =
                    psu.title.length > maxTitleChars
                      ? `${psu.title.slice(0, maxTitleChars - 1)}…`
                      : psu.title;
                  const fullNote = `${badgeIcon} ${psu.groundNote}`;
                  const clippedNote =
                    fullNote.length > maxNoteChars
                      ? `${fullNote.slice(0, maxNoteChars - 1)}…`
                      : fullNote;

                  return (
                    <g key={psu.id}>
                      <title>{`${psu.title} (${psu.voltage}) — ${psu.groundNote}`}</title>
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        rx="7"
                        fill="#0f172a"
                        stroke={borderStroke}
                        strokeWidth="1.45"
                      />
                      {/* Top terminal bar background */}
                      <path
                        d={`M ${x} ${y + 7} Q ${x} ${y} ${x + 7} ${y} H ${x + w - 7} Q ${x + w} ${y} ${x + w} ${y + 7} V ${y + 20} H ${x} Z`}
                        fill="rgba(30, 41, 59, 0.72)"
                      />
                      <line
                        x1={x}
                        y1={y + 20}
                        x2={x + w}
                        y2={y + 20}
                        stroke="rgba(148,163,184,0.22)"
                        strokeWidth="0.9"
                      />

                      {/* Output Terminals along top edge */}
                      {psu.terminals.map((t) => {
                        const tpos = psuTermPos.get(`${psu.id}::${t.id}`);
                        if (!tpos) return null;
                        const maxTermChars = Math.max(
                          14,
                          Math.floor((w / Math.max(1, psu.terminals.length) - 10) / 4.4),
                        );
                        const termLabel =
                          t.label.length > maxTermChars
                            ? `${t.label.slice(0, maxTermChars - 1)}…`
                            : t.label;
                        return (
                          <g key={t.id}>
                            <circle
                              cx={tpos.x}
                              cy={tpos.y}
                              r="4.4"
                              fill="#0f172a"
                              stroke={t.color}
                              strokeWidth="1.6"
                            />
                            <circle cx={tpos.x} cy={tpos.y} r="1.8" fill={t.color} />
                            <text
                              x={tpos.x}
                              y={tpos.y + 13.5}
                              textAnchor="middle"
                              fill={t.color}
                              fontSize="7.1"
                              fontWeight="700"
                              fontFamily="monospace"
                            >
                              {termLabel}
                            </text>
                          </g>
                        );
                      })}

                      {/* PSU Title & Voltage */}
                      <text
                        x={x + w / 2}
                        y={y + 34}
                        textAnchor="middle"
                        fill="#f8fafc"
                        fontSize="8.8"
                        fontWeight="700"
                      >
                        {clippedTitle}
                      </text>
                      <text
                        x={x + w / 2}
                        y={y + 47.5}
                        textAnchor="middle"
                        fill={isIso ? '#fda4af' : '#fbbf24'}
                        fontSize="8"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        ⚡ {psu.voltage.slice(0, Math.max(24, Math.floor((w - 20) / 4.8)))}
                      </text>

                      {/* Unmistakable Grounding Status Banner (TIED vs. ISOLATED!) */}
                      <rect
                        x={x + 6}
                        y={y + 55}
                        width={w - 12}
                        height="20"
                        rx="4"
                        fill={badgeFill}
                        stroke={borderStroke}
                        strokeWidth="0.95"
                      />
                      <text
                        x={x + w / 2}
                        y={y + 68}
                        textAnchor="middle"
                        fill={badgeText}
                        fontSize="6.9"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {clippedNote}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })()}
          </svg>
        </div>

        {imageUrl && !compact && !fullscreen && (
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

      {/* Interactive Intermediate Boards & Parts Catalog Strip */}
      {schematicParts.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            paddingTop: 4,
            borderTop: '1px solid rgba(148, 163, 184, 0.16)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flexWrap: 'wrap',
              fontSize: 10.5,
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontWeight: 700,
                color: 'var(--text-secondary)',
                marginRight: 2,
              }}
            >
              <BookOpen size={11} color="var(--accent)" />
              Parts in Diagram (Catalog &amp; Buy Links):
            </span>
            {schematicParts.map((part) => {
              const active = inspectedRef?.catalogId === part.catalogId;
              const isPrimary = part.role !== 'passive';
              const isDiscrete = part.role === 'discrete';
              return (
                <button
                  key={part.catalogId}
                  type="button"
                  onClick={() => void handleInspectPart(part)}
                  title={`Inspect ${part.label} in the hardware catalog & view buy links`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 7px',
                    borderRadius: 999,
                    fontSize: 10.2,
                    fontWeight: isPrimary ? 600 : 500,
                    cursor: 'pointer',
                    border: `1px solid ${
                      active
                        ? 'var(--accent)'
                        : isDiscrete
                          ? 'rgba(16, 185, 129, 0.5)'
                          : isPrimary
                            ? 'rgba(56, 189, 248, 0.42)'
                            : 'var(--border)'
                    }`,
                    background: active
                      ? 'rgba(56, 189, 248, 0.2)'
                      : isDiscrete
                        ? 'rgba(16, 185, 129, 0.1)'
                        : isPrimary
                          ? 'rgba(56, 189, 248, 0.08)'
                          : 'var(--bg-subtle)',
                    color: active
                      ? '#e0f2fe'
                      : isDiscrete
                        ? '#6ee7b7'
                        : isPrimary
                          ? '#bae6fd'
                          : 'var(--text-secondary)',
                  }}
                >
                  {isDiscrete ? <Wrench size={9} /> : isPrimary ? <Cpu size={9} /> : null}
                  <span>{part.label}</span>
                  {part.approxCost && (
                    <span className="mono" style={{ opacity: 0.72, fontSize: 9.4 }}>
                      {part.approxCost}
                    </span>
                  )}
                  <span style={{ opacity: 0.75, fontSize: 9.5 }}>↗</span>
                </button>
              );
            })}
          </div>

          {/* Inline Catalog Part Quick-Inspector Drawer */}
          {inspectedRef && (
            <div
              style={{
                border: '1px solid var(--accent)',
                borderRadius: 8,
                background: 'var(--bg-panel)',
                padding: '9px 11px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                fontSize: 11.5,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                      {inspectedItem?.name ?? inspectedRef.label}
                    </strong>
                    {inspectedItem?.part_number && (
                      <span className="tag mono" style={{ fontSize: 9.8 }}>
                        {inspectedItem.part_number}
                      </span>
                    )}
                    {inspectedItem?.supply_voltage && (
                      <span className="tag mono" style={{ fontSize: 9.8, color: 'var(--amber-text)' }}>
                        {inspectedItem.supply_voltage}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    {inspectedItem
                      ? `${inspectedItem.manufacturer} · ${inspectedItem.category} · Catalog ID: ${inspectedItem.id}`
                      : inspectLoading
                        ? 'Loading catalog entry…'
                        : `Catalog ID: ${inspectedRef.catalogId}`}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {inspectedItem?.purchase_url ? (
                    <a
                      href={inspectedItem.purchase_url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm btn-primary"
                      style={{ textDecoration: 'none', padding: '3px 9px', fontSize: 11 }}
                    >
                      <ShoppingCart size={11} />
                      Buy ({inspectedItem.vendor ?? 'Store'}) <ExternalLink size={10} />
                    </a>
                  ) : (
                    <a
                      href={`https://www.digikey.com/en/products/result?keywords=${encodeURIComponent(
                        inspectedItem?.part_number || inspectedItem?.name || inspectedRef.label,
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm btn-primary"
                      style={{ textDecoration: 'none', padding: '3px 9px', fontSize: 11 }}
                    >
                      <ShoppingCart size={11} />
                      Search DigiKey <ExternalLink size={10} />
                    </a>
                  )}
                  {inspectedItem?.datasheet_url && (
                    <a
                      href={inspectedItem.datasheet_url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm"
                      style={{ textDecoration: 'none', padding: '3px 8px', fontSize: 11 }}
                    >
                      <FileText size={11} /> Datasheet
                    </a>
                  )}
                  {onInspectCatalogPart && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '3px 8px', fontSize: 11 }}
                      onClick={() =>
                        onInspectCatalogPart(
                          inspectedItem?.id ?? inspectedRef.catalogId,
                          inspectedItem?.name ?? inspectedRef.label,
                        )
                      }
                    >
                      <BookOpen size={11} /> Open in Catalog ↗
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ padding: '3px 5px' }}
                    onClick={() => {
                      setInspectedRef(null);
                      setInspectedItem(null);
                    }}
                    title="Close part inspector"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              {inspectedItem?.description && (
                <div style={{ color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                  {inspectedItem.description}
                </div>
              )}
              {inspectedItem?.wiring_notes && (
                <div
                  style={{
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '5px 8px',
                    lineHeight: 1.4,
                  }}
                >
                  <strong style={{ color: 'var(--text-primary)' }}>Wiring Tip:</strong>{' '}
                  {inspectedItem.wiring_notes}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
