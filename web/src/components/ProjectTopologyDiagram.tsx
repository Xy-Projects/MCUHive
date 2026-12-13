import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Download,
  ExternalLink,
  Maximize2,
  Minimize2,
  Pencil,
  Trash2,
  Zap,
} from 'lucide-react';
import { formatBoardGpioLabel, getBoardProfile } from '../mcuBoards';
import {
  getNodeSelectablePins,
  type CompanionBoardDraft,
  type DetectedProjectPart,
} from '../projectCodeImporter';
import type { ProjectAnnotation, ProjectConnection, ProjectWireSignal } from '../types';

interface ProjectTopologyDiagramProps {
  title: string;
  primaryBoardId: string;
  parts: DetectedProjectPart[];
  companions: CompanionBoardDraft[];
  connections: ProjectConnection[];
  annotations?: ProjectAnnotation[];
  selectedWireId?: string | null;
  onInspectCatalogPart?: (catalogId: string, label?: string) => void;
  onSelectWire?: (wireId: string | null) => void;
  onUpdateWire?: (wire: ProjectConnection, patch: Partial<ProjectConnection>) => void;
  onDeleteWire?: (wireId: string) => void;
}

const SIGNAL_COLORS: Record<ProjectWireSignal, { stroke: string; dash?: string; label: string }> = {
  spi: { stroke: '#a78bfa', label: 'SPI' },
  uart: { stroke: '#38bdf8', label: 'UART' },
  i2c: { stroke: '#60a5fa', label: 'I2C' },
  gpio: { stroke: '#34d399', label: 'GPIO' },
  power: { stroke: '#fb7185', label: 'Power' },
  ground: { stroke: '#94a3b8', dash: '5 3', label: 'GND' },
  analog: { stroke: '#fbbf24', label: 'Analog' },
  pwm: { stroke: '#f59e0b', label: 'PWM' },
  onewire: { stroke: '#f472b6', label: '1-Wire' },
  custom: { stroke: '#cbd5e1', label: 'Signal' },
};

interface DiagramNode {
  id: string;
  column: 0 | 1 | 2;
  kind: 'primary' | 'companion' | 'device';
  title: string;
  subtitle: string;
  badge: string;
  voltageV: number | null;
  accent: string;
  catalogId?: string | null;
  leftPins: string[];
  rightPins: string[];
  unwiredHint?: string;
}

interface PlacedNode extends DiagramNode {
  x: number;
  y: number;
  w: number;
  h: number;
  leftPinY: Map<string, number>;
  rightPinY: Map<string, number>;
}

function parseSupplyVoltageNum(v?: string | null): number | null {
  if (!v) return null;
  const m = v.match(/(\d+(?:\.\d+)?)\s*v/i);
  return m ? parseFloat(m[1]) : null;
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

export const ProjectTopologyDiagram: React.FC<ProjectTopologyDiagramProps> = ({
  title,
  primaryBoardId,
  parts,
  companions,
  connections,
  annotations = [],
  selectedWireId: controlledSelectedWireId,
  onInspectCatalogPart,
  onSelectWire,
  onUpdateWire,
  onDeleteWire,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState<'fit' | '100' | '130'>('fit');
  const [internalSelectedWireId, setInternalSelectedWireId] = useState<string | null>(null);
  const selectedWireId =
    controlledSelectedWireId !== undefined ? controlledSelectedWireId : internalSelectedWireId;
  const setSelectedWire = (next: string | null) => {
    setInternalSelectedWireId(next);
    onSelectWire?.(next);
  };

  const primaryBoard = useMemo(() => getBoardProfile(primaryBoardId), [primaryBoardId]);

  const layout = useMemo(() => {
    const hasCompanions = companions.length > 0;

    // Collect every external device card to render in Column 2 (Right):
    // Always include every catalog/custom/sensor/actuator part.
    // If the user explicitly added Catalog Target Device(s) and wired bus interfaces directly into them,
    // hide pure abstract interface stubs ("UART Serial Interface", "SPI Slave Responder") that have zero wires to themselves
    // so the diagram stays ultra-clean — while keeping any part that IS wired or standalone!
    const wiredNodeIds = new Set<string>();
    for (const c of connections) {
      wiredNodeIds.add(c.from_node);
      wiredNodeIds.add(c.to_node);
    }

    const hasExplicitTargetDevice = parts.some((pt) => pt.isCatalogDevice);
    const deviceParts: DetectedProjectPart[] = parts.filter((pt) => {
      if (pt.isCatalogDevice) return true;
      if (wiredNodeIds.has(pt.id)) return true;
      // Hide pure bus-interface stubs (UART/SPI Slave) once an explicit target catalog device is wired from the board
      const isBusStub =
        !pt.linkedCatalogItem &&
        !pt.customPart &&
        !pt.catalogIdHint &&
        (pt.bus === 'uart' ||
          pt.bus === 'spi_slave' ||
          (pt.pins.length > 0 && pt.pins.every((p) => p.mode.startsWith('uart_') || p.mode.startsWith('spi_'))));
      if (hasExplicitTargetDevice && isBusStub) {
        return false;
      }
      return true;
    });

    // Also include any companion-owned peripheral parts that are explicitly wired as targets
    const companionDeviceParts = companions.flatMap((c) =>
      c.parts.filter((pt) => pt.isCatalogDevice || wiredNodeIds.has(pt.id)),
    );

    const allDeviceCards = Array.from(
      new Map([...deviceParts, ...companionDeviceParts].map((p) => [p.id, p])).values(),
    );

    // Build synthetic default wires ONLY for standalone primary parts that have NO explicit wires yet
    // (e.g. a BME280 or Relay extracted from single-board code before any manual connections exist!)
    const effectiveConnections: ProjectConnection[] = [...connections];
    const connNodePairs = new Set(
      connections.map((c) => `${c.from_node}->${c.to_node}`),
    );
    for (const pt of deviceParts) {
      if (pt.isCatalogDevice) continue; // Catalog devices rely on explicit/auto connections so user can wire to ANY board!
      if (wiredNodeIds.has(pt.id)) continue;
      if (connNodePairs.has(`primary->${pt.id}`)) continue;
      for (const p of pt.pins) {
        const gLbl = formatBoardGpioLabel(primaryBoard, p.gpio);
        const hiz = p.mode === 'spi_miso' && pt.config.spi_slave?.miso_high_z;
        const sig: ProjectWireSignal = p.mode.startsWith('spi_')
          ? 'spi'
          : p.mode.startsWith('uart_')
            ? 'uart'
            : p.mode.startsWith('i2c_')
              ? 'i2c'
              : p.mode === 'onewire'
                ? 'onewire'
                : p.mode.startsWith('adc')
                  ? 'analog'
                  : p.mode === 'pwm'
                    ? 'pwm'
                    : 'gpio';
        effectiveConnections.push({
          id: `synth-${pt.id}-${p.role}-${p.gpio}`,
          from_node: 'primary',
          from_pin: `${gLbl} · ${p.role.toUpperCase()}${hiz ? ' (High-Z)' : ''}`,
          to_node: pt.id,
          to_pin: p.role.toUpperCase(),
          signal: sig,
          inline_note: hiz ? 'High-Z MISO' : null,
          auto: true,
        });
      }
    }

    // Build nodes for all 3 columns
    const primarySpi = parts.find((p) => p.config.spi_slave?.enabled)?.config.spi_slave;
    const primaryNode: DiagramNode = {
      id: 'primary',
      column: 0,
      kind: 'primary',
      title: primaryBoard.short_name,
      subtitle: `${primaryBoard.chip} · ${primaryBoard.logic_voltage_v}V`,
      badge: primarySpi?.enabled
        ? `MAIN · SPI Slave${primarySpi.miso_high_z ? ' (High-Z)' : ''}`
        : 'MAIN CONTROLLER',
      voltageV: primaryBoard.logic_voltage_v,
      accent: '#38bdf8',
      leftPins: [],
      rightPins: [],
    };

    const compNodes: DiagramNode[] = companions.map((c, idx) => {
      const cb = getBoardProfile(c.boardId);
      const spi = c.analysis?.handshake.spiSlave ?? c.parts.find((p) => p.config.spi_slave?.enabled)?.config.spi_slave;
      const hsCount = c.analysis?.handshake.steps.length ?? 0;
      const roleBadge = spi?.enabled
        ? `SPI SLAVE${spi.miso_high_z ? ' · HIGH-Z MISO' : ''}`
        : hsCount > 0
          ? `${hsCount}-STEP HANDSHAKE`
          : `COMPANION #${idx + 1}`;
      return {
        id: c.id,
        column: 1,
        kind: 'companion',
        title: cb.short_name,
        subtitle: `${cb.chip} · ${cb.logic_voltage_v}V · ${c.linkBus.toUpperCase()}`,
        badge: roleBadge,
        voltageV: cb.logic_voltage_v,
        accent: '#a78bfa',
        leftPins: [],
        rightPins: [],
      };
    });

    const devNodes: DiagramNode[] = allDeviceCards.map((pt) => {
      const cat = pt.customPart ?? pt.linkedCatalogItem;
      const vNum = parseSupplyVoltageNum(cat?.supply_voltage);
      const guideLen = pt.activePinGuide?.length ?? cat?.pin_guide?.length ?? 0;
      const ifaceSub = pt.interfaceLabel
        ? `${pt.interfaceLabel}${pt.config.bus_protocol ? ` · ${pt.config.bus_protocol}` : ''}`
        : cat
          ? `${cat.category}${cat.supply_voltage ? ` · ${cat.supply_voltage}` : ''}`
          : pt.hardwareLabel;
      const badgeText = pt.customPart
        ? 'CUSTOM PART'
        : pt.linkedCatalogItem
          ? pt.config.bus_protocol
            ? `CATALOG · ${pt.config.bus_protocol.toUpperCase()}`
            : 'CATALOG DEVICE'
          : pt.bus?.toUpperCase() || pt.kind.toUpperCase();
      return {
        id: pt.id,
        column: 2,
        kind: 'device',
        title: pt.name,
        subtitle: ifaceSub,
        badge: badgeText,
        voltageV: vNum,
        accent: pt.isCatalogDevice ? '#10b981' : '#f59e0b',
        catalogId: pt.linkedCatalogItem?.id ?? null,
        leftPins: [],
        rightPins: [],
        unwiredHint: guideLen > 0
          ? `${guideLen} interface pins ready — click Auto-Wire or add connections above`
          : 'No wires assigned yet — add connections above',
      };
    });

    const nodeMap = new Map<string, DiagramNode>();
    nodeMap.set(primaryNode.id, primaryNode);
    for (const n of compNodes) nodeMap.set(n.id, n);
    for (const n of devNodes) nodeMap.set(n.id, n);

    const pushUnique = (arr: string[], val: string) => {
      if (!arr.includes(val)) arr.push(val);
    };

    // Assign pins to left or right sides of each node based on column ordering
    const validConns: ProjectConnection[] = [];
    for (const c of effectiveConnections) {
      const a = nodeMap.get(c.from_node);
      const b = nodeMap.get(c.to_node);
      if (!a || !b) continue;
      validConns.push(c);
      if (a.column < b.column) {
        pushUnique(a.rightPins, c.from_pin);
        pushUnique(b.leftPins, c.to_pin);
      } else if (a.column > b.column) {
        pushUnique(a.leftPins, c.from_pin);
        pushUnique(b.rightPins, c.to_pin);
      } else {
        // Same column (e.g. device-to-device or companion-to-companion)
        pushUnique(a.rightPins, c.from_pin);
        pushUnique(b.rightPins, c.to_pin);
      }
    }

    // Count express wires spanning Col 0 <-> Col 2 when Column 1 (companions) is occupied
    const expressConns = hasCompanions
      ? validConns.filter((c) => {
          const a = nodeMap.get(c.from_node);
          const b = nodeMap.get(c.to_node);
          return a && b && Math.abs(a.column - b.column) === 2;
        })
      : [];

    const ROW_H = 22;
    const HEADER_H = 54;
    const PAD_BOT = 14;
    const CARD_GAP = 20;
    const TOP_MARGIN = 26 + (expressConns.length > 0 ? expressConns.length * 20 + 18 : 0);

    const COL0_X = 22;
    const COL0_W = 240;
    const COL1_X = 368;
    const COL1_W = 244;
    const COL2_X = hasCompanions ? 718 : 418;
    const COL2_W = 266;
    const SVG_W = COL2_X + COL2_W + 24;

    const placeColumn = (nodes: DiagramNode[], x: number, w: number): PlacedNode[] => {
      let curY = TOP_MARGIN;
      return nodes.map((n) => {
        const pinRows = Math.max(n.leftPins.length, n.rightPins.length, 1);
        const h = HEADER_H + pinRows * ROW_H + PAD_BOT;
        const leftPinY = new Map<string, number>();
        const rightPinY = new Map<string, number>();
        n.leftPins.forEach((p, idx) => leftPinY.set(p, curY + HEADER_H + idx * ROW_H + ROW_H / 2));
        n.rightPins.forEach((p, idx) => rightPinY.set(p, curY + HEADER_H + idx * ROW_H + ROW_H / 2));
        const placed: PlacedNode = { ...n, x, y: curY, w, h, leftPinY, rightPinY };
        curY += h + CARD_GAP;
        return placed;
      });
    };

    const placedCol0 = placeColumn([primaryNode], COL0_X, COL0_W);
    const placedCol1 = hasCompanions ? placeColumn(compNodes, COL1_X, COL1_W) : [];
    const placedCol2 = placeColumn(devNodes, COL2_X, COL2_W);

    const allPlaced = [...placedCol0, ...placedCol1, ...placedCol2];
    const placedMap = new Map(allPlaced.map((p) => [p.id, p]));
    const maxY = allPlaced.reduce((m, n) => Math.max(m, n.y + n.h), TOP_MARGIN + 120);
    const SVG_H = Math.max(240, maxY + 26);

    // Compute wire geometry & detect 5V <-> 3.3V warnings
    const voltageWarnings: string[] = [];
    const col01Count = validConns.filter((c) => {
      const a = placedMap.get(c.from_node);
      const b = placedMap.get(c.to_node);
      return a && b && ((a.column === 0 && b.column === 1) || (a.column === 1 && b.column === 0));
    }).length;
    const col12Count = validConns.filter((c) => {
      const a = placedMap.get(c.from_node);
      const b = placedMap.get(c.to_node);
      return a && b && ((a.column === 1 && b.column === 2) || (a.column === 2 && b.column === 1));
    }).length;
    const direct02Count = !hasCompanions ? validConns.length : 0;

    let idx01 = 0;
    let idx12 = 0;
    let idxExp = 0;
    let idxDirect02 = 0;

    const wires = validConns.map((c) => {
      const a = placedMap.get(c.from_node)!;
      const b = placedMap.get(c.to_node)!;
      const isAtoB = a.column <= b.column;
      const leftN = isAtoB ? a : b;
      const rightN = isAtoB ? b : a;
      const leftPin = isAtoB ? c.from_pin : c.to_pin;
      const rightPin = isAtoB ? c.to_pin : c.from_pin;

      // Check 5V <-> 3.3V logic warning on non-power/ground signal lines without level-shifter note
      if (
        c.signal !== 'ground' &&
        c.signal !== 'power' &&
        a.voltageV !== null &&
        b.voltageV !== null &&
        Math.abs(a.voltageV - b.voltageV) >= 1.2 &&
        !/bss138|shifter|divider|74ahct|opto|pc817|ft\b/i.test(c.inline_note ?? '')
      ) {
        const msg = `Logic voltage mismatch (${a.title} ${a.voltageV}V ↔ ${b.title} ${b.voltageV}V on ${c.from_pin} → ${c.to_pin}) — add a BSS138 / 74AHCT125 level shifter or 2.2 kΩ / 3.3 kΩ input divider.`;
        if (!voltageWarnings.includes(msg)) voltageWarnings.push(msg);
      }

      const sameCol = leftN.column === rightN.column;
      const x1 = leftN.x + leftN.w;
      const y1 = leftN.rightPinY.get(leftPin) ?? leftN.y + HEADER_H + 10;
      const x2 = sameCol ? rightN.x + rightN.w : rightN.x;
      const y2 = sameCol
        ? rightN.rightPinY.get(rightPin) ?? rightN.y + HEADER_H + 10
        : rightN.leftPinY.get(rightPin) ?? rightN.y + HEADER_H + 10;

      const style = SIGNAL_COLORS[c.signal] ?? SIGNAL_COLORS.custom;
      let d = '';
      let labelX = (x1 + x2) / 2;
      let labelY = (y1 + y2) / 2;

      if (sameCol) {
        const loopX = x1 + 22 + (idx12++ % 5) * 10;
        d = `M ${x1} ${y1} L ${loopX} ${y1} L ${loopX} ${y2} L ${x2} ${y2}`;
        labelX = loopX;
        labelY = (y1 + y2) / 2;
      } else if (hasCompanions && leftN.column === 0 && rightN.column === 2) {
        // Express bus routing cleanly ABOVE the middle companion column!
        const lane = idxExp++;
        const topY = 20 + lane * 20;
        const leftGutterX = COL0_X + COL0_W + 18 + lane * 11;
        const rightGutterX = COL2_X - 18 - lane * 11;
        d = `M ${x1} ${y1} L ${leftGutterX} ${y1} L ${leftGutterX} ${topY} L ${rightGutterX} ${topY} L ${rightGutterX} ${y2} L ${x2} ${y2}`;
        labelX = (leftGutterX + rightGutterX) / 2;
        labelY = topY;
      } else {
        // Adjacent columns: staggered vertical lane inside the horizontal channel
        let frac = 0.5;
        if (leftN.column === 0 && rightN.column === 1) {
          frac = (idx01++ + 1) / (col01Count + 1);
        } else if (leftN.column === 1 && rightN.column === 2) {
          frac = (idx12++ + 1) / (col12Count + 1);
        } else {
          frac = (idxDirect02++ + 1) / (direct02Count + 1);
        }
        const pad = 20;
        const midX = x1 + pad + frac * Math.max(24, x2 - x1 - pad * 2);
        d = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
        labelX = midX;
        labelY = (y1 + y2) / 2;
      }

      return {
        conn: c,
        d,
        x1,
        y1,
        x2,
        y2,
        labelX,
        labelY,
        color: style.stroke,
        dash: style.dash,
      };
    });

    return {
      svgW: SVG_W,
      svgH: SVG_H,
      allPlaced,
      placedMap,
      wires,
      voltageWarnings,
      hasCompanions,
    };
  }, [primaryBoard, parts, companions, connections]);

  const activeWire = useMemo(
    () => (selectedWireId ? layout.wires.find((w) => w.conn.id === selectedWireId)?.conn ?? null : null),
    [selectedWireId, layout.wires],
  );
  const activeFromPins = useMemo(
    () =>
      activeWire
        ? getNodeSelectablePins({
            nodeId: activeWire.from_node,
            boardId: primaryBoardId,
            parts,
            companions,
            connections,
          })
        : [],
    [activeWire, primaryBoardId, parts, companions, connections],
  );
  const activeToPins = useMemo(
    () =>
      activeWire
        ? getNodeSelectablePins({
            nodeId: activeWire.to_node,
            boardId: primaryBoardId,
            parts,
            companions,
            connections,
          })
        : [],
    [activeWire, primaryBoardId, parts, companions, connections],
  );

  const handleDownloadSvg = () => {
    if (!svgRef.current) return;
    const blob = new Blob([svgRef.current.outerHTML], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'mcuhive_project').toLowerCase().replace(/[^a-z0-9]+/g, '_')}_diagram.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      style={{
        border: '1px solid var(--border-strong)',
        borderRadius: 'var(--radius-md)',
        background: 'var(--bg-surface)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Diagram Toolbar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          padding: '8px 12px',
          borderBottom: '1px solid var(--border)',
          background: 'var(--bg-panel)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Zap size={13} color="var(--accent)" />
            System Wiring Topology — {title || primaryBoard.short_name}
          </strong>
          <span className="tag mono" style={{ fontSize: 10 }}>
            {layout.allPlaced.length} node(s) · {layout.wires.length} wire(s)
          </span>
          {onUpdateWire && layout.wires.length > 0 && (
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              Click any wire to edit or rename pins
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {/* Signal color legend */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 10, color: 'var(--text-secondary)', marginRight: 4 }}>
            {(['uart', 'spi', 'i2c', 'gpio', 'power', 'ground'] as ProjectWireSignal[]).map((sig) => (
              <span key={sig} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <span
                  style={{
                    width: 10,
                    height: 3,
                    borderRadius: 2,
                    background: SIGNAL_COLORS[sig].stroke,
                    display: 'inline-block',
                  }}
                />
                {SIGNAL_COLORS[sig].label}
              </span>
            ))}
          </div>

          <div className="window-pills" style={{ padding: 2 }}>
            {(['fit', '100', '130'] as const).map((z) => (
              <button
                key={z}
                type="button"
                className={`window-pill ${zoom === z ? 'active' : ''}`}
                style={{ padding: '2px 7px', fontSize: 10 }}
                onClick={() => setZoom(z)}
              >
                {z === 'fit' ? <Minimize2 size={10} /> : z === '130' ? <Maximize2 size={10} /> : null}{' '}
                {z === 'fit' ? 'Fit' : `${z}%`}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-sm" style={{ padding: '3px 8px', fontSize: 10.5 }} onClick={handleDownloadSvg}>
            <Download size={11} /> SVG
          </button>
        </div>
      </div>

      {/* Automatic Voltage Mismatch Warnings */}
      {layout.voltageWarnings.length > 0 && (
        <div style={{ padding: '8px 12px 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {layout.voltageWarnings.slice(0, 3).map((w, i) => (
            <div key={i} className="callout warn" style={{ fontSize: 11, padding: '5px 8px' }}>
              <AlertTriangle size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              {w}
            </div>
          ))}
        </div>
      )}

      {/* Main SVG Canvas */}
      <div style={{ overflowX: 'auto', padding: '10px 12px' }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${layout.svgW} ${layout.svgH}`}
          style={{
            width: zoom === 'fit' ? '100%' : zoom === '100' ? `${layout.svgW}px` : `${Math.round(layout.svgW * 1.3)}px`,
            height: 'auto',
            display: 'block',
            minWidth: zoom === 'fit' ? 560 : undefined,
            background: '#080e1a',
            borderRadius: 8,
            border: '1px solid rgba(148, 163, 184, 0.16)',
          }}
        >
          <defs>
            <pattern id="proj-grid" width="20" height="20" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.8" fill="rgba(148,163,184,0.12)" />
            </pattern>
          </defs>
          <rect x="0" y="0" width={layout.svgW} height={layout.svgH} fill="url(#proj-grid)" />

          {/* Wires Layer */}
          {layout.wires.map((w) => {
            const isSel = selectedWireId === w.conn.id;
            const noteText = w.conn.inline_note?.trim();
            const pillW = noteText ? Math.min(138, Math.max(54, noteText.length * 6 + 14)) : 0;
            return (
              <g
                key={w.conn.id}
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  const next = isSel ? null : w.conn.id;
                  setSelectedWire(next);
                }}
              >
                {/* Wide invisible hit target */}
                <path d={w.d} fill="none" stroke="transparent" strokeWidth={12} />
                <path
                  d={w.d}
                  fill="none"
                  stroke={w.color}
                  strokeWidth={isSel ? 3.2 : 2}
                  strokeDasharray={w.dash}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  opacity={selectedWireId && !isSel ? 0.35 : 0.95}
                />
                <circle cx={w.x1} cy={w.y1} r={3.4} fill={w.color} stroke="#080e1a" strokeWidth={1.2} />
                <circle cx={w.x2} cy={w.y2} r={3.4} fill={w.color} stroke="#080e1a" strokeWidth={1.2} />

                {noteText && (
                  <g>
                    <rect
                      x={w.labelX - pillW / 2}
                      y={w.labelY - 8}
                      width={pillW}
                      height={16}
                      rx={4}
                      fill="#0f172a"
                      stroke={w.color}
                      strokeWidth={1.1}
                    />
                    <text
                      x={w.labelX}
                      y={w.labelY + 3.2}
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="8.5"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      {truncate(noteText, 20)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Nodes Layer */}
          {layout.allPlaced.map((node) => {
            const isUnwired = node.leftPins.length === 0 && node.rightPins.length === 0;
            return (
              <g key={node.id}>
                {/* Card Body */}
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.w}
                  height={node.h}
                  rx={8}
                  fill="#0f172a"
                  stroke={isUnwired && node.kind === 'device' ? '#f59e0b' : node.accent}
                  strokeWidth={1.6}
                  strokeDasharray={isUnwired && node.kind === 'device' ? '5 3' : undefined}
                />
                {/* Card Header Band */}
                <rect
                  x={node.x + 1}
                  y={node.y + 1}
                  width={node.w - 2}
                  height={48}
                  rx={7}
                  fill="rgba(30, 41, 59, 0.82)"
                />
                {/* Badge */}
                <text
                  x={node.x + 10}
                  y={node.y + 14}
                  fill={node.accent}
                  fontSize="8.2"
                  fontWeight="800"
                  fontFamily="monospace"
                  letterSpacing="0.4"
                >
                  {truncate(node.badge, 34)}
                </text>
                {/* Title */}
                <text
                  x={node.x + 10}
                  y={node.y + 29}
                  fill="#f8fafc"
                  fontSize="11.5"
                  fontWeight="700"
                  fontFamily="sans-serif"
                >
                  {truncate(node.title, 28)}
                </text>
                {/* Subtitle */}
                <text
                  x={node.x + 10}
                  y={node.y + 42}
                  fill="#94a3b8"
                  fontSize="8.8"
                  fontFamily="monospace"
                >
                  {truncate(node.subtitle, 34)}
                </text>

                {/* Left-Side Terminals */}
                {node.leftPins.map((pin) => {
                  const py = node.leftPinY.get(pin)!;
                  return (
                    <g key={`L-${pin}`}>
                      <circle cx={node.x} cy={py} r={3.6} fill={node.accent} stroke="#080e1a" strokeWidth={1.1} />
                      <text
                        x={node.x + 9}
                        y={py + 3.2}
                        fill="#e2e8f0"
                        fontSize="9.3"
                        fontWeight="600"
                        fontFamily="monospace"
                      >
                        {truncate(pin, node.rightPins.length > 0 ? 15 : 30)}
                      </text>
                    </g>
                  );
                })}

                {/* Right-Side Terminals */}
                {node.rightPins.map((pin) => {
                  const py = node.rightPinY.get(pin)!;
                  return (
                    <g key={`R-${pin}`}>
                      <circle cx={node.x + node.w} cy={py} r={3.6} fill={node.accent} stroke="#080e1a" strokeWidth={1.1} />
                      <text
                        x={node.x + node.w - 9}
                        y={py + 3.2}
                        textAnchor="end"
                        fill="#e2e8f0"
                        fontSize="9.3"
                        fontWeight="600"
                        fontFamily="monospace"
                      >
                        {truncate(pin, node.leftPins.length > 0 ? 15 : 30)}
                      </text>
                    </g>
                  );
                })}

                {/* Unwired Device Prompt */}
                {isUnwired && (
                  <text
                    x={node.x + 10}
                    y={node.y + 68}
                    fill="#fbbf24"
                    fontSize="8.8"
                    fontFamily="sans-serif"
                  >
                    {truncate(node.unwiredHint || 'Unwired — add connections above', 38)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Click-to-Edit Selected Wire Quick Bar */}
      {activeWire && onUpdateWire && (
        <div
          style={{
            padding: '9px 12px',
            borderTop: '1px solid var(--accent-border)',
            background: 'rgba(56, 189, 248, 0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 11.5 }}>
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--accent)' }}>
              <Pencil size={12} /> Editing Selected Wire
              <span className="mono" style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>
                ({layout.placedMap.get(activeWire.from_node)?.title ?? activeWire.from_node} →{' '}
                {layout.placedMap.get(activeWire.to_node)?.title ?? activeWire.to_node})
              </span>
            </strong>
            <div style={{ display: 'flex', gap: 5 }}>
              <button
                type="button"
                className="btn btn-sm"
                style={{ fontSize: 10.5, padding: '2px 7px' }}
                title="Swap From & To endpoints"
                onClick={() =>
                  onUpdateWire(activeWire, {
                    from_node: activeWire.to_node,
                    from_pin: activeWire.to_pin,
                    to_node: activeWire.from_node,
                    to_pin: activeWire.from_pin,
                  })
                }
              >
                <ArrowLeftRight size={11} /> Swap
              </button>
              {onDeleteWire && !activeWire.id.startsWith('synth-') && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ fontSize: 10.5, padding: '2px 7px', color: 'var(--rose)' }}
                  onClick={() => {
                    onDeleteWire(activeWire.id);
                    setSelectedWire(null);
                  }}
                >
                  <Trash2 size={11} /> Delete
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ fontSize: 10.5, padding: '2px 8px' }}
                onClick={() => setSelectedWire(null)}
              >
                <Check size={11} /> Done
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 6, alignItems: 'end' }}>
            <div className="field" style={{ gap: 2 }}>
              <label style={{ fontSize: 10 }}>
                From Pin ({layout.placedMap.get(activeWire.from_node)?.title ?? activeWire.from_node})
              </label>
              <input
                className="input mono"
                list={`diag-from-${activeWire.id}`}
                style={{ fontSize: 11, padding: '4px 7px' }}
                value={activeWire.from_pin}
                onChange={(e) => onUpdateWire(activeWire, { from_pin: e.target.value })}
              />
              <datalist id={`diag-from-${activeWire.id}`}>
                {activeFromPins.map((p, i) => (
                  <option key={`${p.label}-${i}`} value={p.label} />
                ))}
              </datalist>
            </div>

            <div className="field" style={{ gap: 2 }}>
              <label style={{ fontSize: 10 }}>
                To Pin ({layout.placedMap.get(activeWire.to_node)?.title ?? activeWire.to_node}) — select or rename
              </label>
              <input
                className="input mono"
                list={`diag-to-${activeWire.id}`}
                style={{ fontSize: 11, padding: '4px 7px' }}
                value={activeWire.to_pin}
                onChange={(e) => onUpdateWire(activeWire, { to_pin: e.target.value })}
              />
              <datalist id={`diag-to-${activeWire.id}`}>
                {activeToPins.map((p, i) => (
                  <option key={`${p.label}-${i}`} value={p.label} />
                ))}
              </datalist>
            </div>

            <div className="field" style={{ gap: 2 }}>
              <label style={{ fontSize: 10 }}>Signal Type</label>
              <select
                className="select"
                style={{ fontSize: 11, padding: '4px 7px' }}
                value={activeWire.signal}
                onChange={(e) =>
                  onUpdateWire(activeWire, { signal: e.target.value as ProjectWireSignal })
                }
              >
                <option value="uart">UART</option>
                <option value="spi">SPI</option>
                <option value="i2c">I2C</option>
                <option value="gpio">GPIO</option>
                <option value="power">Power (VCC)</option>
                <option value="ground">Ground (GND)</option>
                <option value="analog">Analog / ADC</option>
                <option value="pwm">PWM</option>
                <option value="onewire">1-Wire</option>
                <option value="custom">Custom</option>
              </select>
            </div>

            <div className="field" style={{ gap: 2 }}>
              <label style={{ fontSize: 10 }}>Inline Part / Note</label>
              <input
                className="input"
                style={{ fontSize: 11, padding: '4px 7px' }}
                value={activeWire.inline_note ?? ''}
                onChange={(e) =>
                  onUpdateWire(activeWire, { inline_note: e.target.value.trim() ? e.target.value : null })
                }
                placeholder="e.g. High-Z MISO, BSS138, 470 Ω"
              />
            </div>
          </div>
        </div>
      )}

      {/* Quick Catalog Links & Annotations Strip */}
      {(annotations.length > 0 || (onInspectCatalogPart && parts.some((p) => p.linkedCatalogItem))) && (
        <div
          style={{
            padding: '8px 12px',
            borderTop: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
            background: 'var(--bg-panel)',
          }}
        >
          {onInspectCatalogPart && parts.some((p) => p.linkedCatalogItem) && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
              <span style={{ color: 'var(--text-muted)' }}>Catalog Parts in Diagram:</span>
              {parts
                .filter((p) => p.linkedCatalogItem)
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="btn btn-sm"
                    style={{ fontSize: 10.5, padding: '2px 7px' }}
                    onClick={() => onInspectCatalogPart(p.linkedCatalogItem!.id, p.linkedCatalogItem!.name)}
                  >
                    {p.linkedCatalogItem!.name} <ExternalLink size={10} />
                  </button>
                ))}
            </div>
          )}
          {annotations.slice(0, 3).map((ann) => (
            <div
              key={ann.id}
              className={ann.kind === 'warning' || ann.kind === 'caution' ? 'callout warn' : 'callout'}
              style={{ fontSize: 11, padding: '4px 8px' }}
            >
              <strong>
                [{ann.kind.toUpperCase()}] {ann.title}:
              </strong>{' '}
              {ann.body}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
