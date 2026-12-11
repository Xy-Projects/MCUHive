import type { ApplianceRetrofitPlan } from './applianceRetrofit';
import type { BundledBusPlan } from './bundledBus';
import type { HandshakeStep, InlineComponent, ModulePinGuide, PinBinding, SpiSlaveConfig } from './types';

export type PowerGroundRelation =
  | 'tied_gnd'
  | 'tied_agnd'
  | 'isolated'
  | 'shield_only';

export interface PowerSupplyTerminal {
  id: string;
  label: string;
  color: string;
  isGround?: boolean;
}

export interface ExternalPowerSupply {
  id: string;
  title: string;
  voltage: string;
  groundRelation: PowerGroundRelation;
  groundNote: string;
  terminals: PowerSupplyTerminal[];
}

export interface PowerWire {
  id: string;
  fromSupplyId: string;
  fromTerminalId: string;
  toBoxId?: string;
  toPinId?: string;
  toTargetId?: string;
  color: string;
  dashed?: boolean;
  wireTag?: string;
}

export interface SchematicPin {
  id: string;
  label: string;
  side: 'left' | 'right' | 'bottom';
  color?: string;
  dot?: boolean; // Pin 1 orientation dot for DIP/SMD ICs
}

export interface IntermediateBox {
  id: string;
  column: 0 | 1; // 0 = primary middle stage (or driver stage in 2-stage chains), 1 = secondary stage (e.g. Relay after 2N2222A)
  title: string;
  subtitle?: string;
  accentColor: string;
  isolated?: boolean; // Renders internal red dashed galvanic isolation barrier between left & right pins
  isolationLabel?: string;
  /** Optional explicit catalog part ID so clicking the box opens its catalog entry & buy links */
  catalogId?: string;
  /** True when this box represents a discrete / DIY simple-electronics replacement for a breakout board */
  isDiscreteSubstitute?: boolean;
  leftPins: SchematicPin[];
  rightPins: SchematicPin[];
  /** Optional bottom power-entry pins fed from External Power Supplies below */
  bottomPins?: SchematicPin[];
  /** Optional minimum gap (px) after row index i so a vertical rail bridge fits cleanly between two adjacent pins */
  rowGaps?: Record<number, number>;
}

export interface TargetTerminal {
  id: string;
  label: string;
  sublabel?: string;
  color: string;
  isolated?: boolean;
  badge?: string;
  /** Optional alignment hint: align vertically with this source box pin if present */
  alignBoxId?: string;
  alignPinId?: string;
}

export interface SeriesPart {
  label: string;
  partType: 'resistor' | 'capacitor' | 'diode' | 'transistor' | 'fuse' | 'inductor';
}

export interface PicoToBoxWire {
  id: string;
  picoPhys: number;
  picoTag: string;
  toBoxId: string;
  toPinId: string;
  color: string;
  dashed?: boolean;
  seriesParts?: SeriesPart[];
}

export interface BoxToBoxWire {
  id: string;
  fromBoxId: string;
  fromPinId: string;
  toBoxId: string;
  toPinId: string;
  color: string;
  dashed?: boolean;
  seriesParts?: SeriesPart[];
}

export interface BoxToTargetWire {
  id: string;
  fromBoxId: string;
  fromPinId: string;
  toTargetId: string;
  color: string;
  dashed?: boolean;
  wireTag?: string; // e.g., "120VAC", "24VAC", "Optical", "Press", "Clamp 1 Wire"
  seriesParts?: SeriesPart[];
}

export interface PicoToTargetWire {
  id: string;
  picoPhys: number;
  picoTag: string;
  toTargetId: string;
  color: string;
  dashed?: boolean;
  seriesParts?: SeriesPart[];
}

export interface RailBridgePart {
  id: string;
  label: string;
  partType: 'resistor' | 'capacitor';
  /** Wire ID whose horizontal segment is the first terminal of this bridge */
  fromWireId: string;
  /** Physical Pico pin of the second terminal rail (38 = GND, 33 = AGND, 36 = 3V3, 40 = 5V) */
  toRailPhys: number;
  toRailTag: string;
  /** If another horizontal wire already carries this rail near fromWireId, tap directly onto it */
  toWireId?: string;
  /** Place bridge on the Pico side or Box side of any series resistor on fromWireId */
  sideOfSeries?: 'pico' | 'box';
  /** Slot index (0, 1) when two bridges share the same signal wire (e.g. 10kΩ + 100nF) */
  slot?: number;
}

export interface BusBridgePart {
  id: string;
  label: string;
  partType: 'resistor' | 'capacitor';
  /** Box-to-Box or Box-to-Target wire IDs bridged vertically (e.g., 120 Ω termination across RS-485 A+ and B-!) */
  fromWireId: string;
  toWireId: string;
}

export interface SafetyBannerItem {
  title: string;
  text: string;
}

export interface SchematicGraph {
  targetTitle: string;
  targetSubtitle?: string;
  hasTwoStages: boolean;
  hasIsolation: boolean;
  safetyBanners: SafetyBannerItem[];
  boxes: IntermediateBox[];
  targets: TargetTerminal[];
  picoToBox: PicoToBoxWire[];
  boxToBox: BoxToBoxWire[];
  boxToTarget: BoxToTargetWire[];
  picoToTarget: PicoToTargetWire[];
  railBridges: RailBridgePart[];
  busBridges?: BusBridgePart[];
  powerSupplies: ExternalPowerSupply[];
  powerWires: PowerWire[];
}

const GPIO_TO_PHYS: Record<number, number> = {
  0: 1, 1: 2, 2: 4, 3: 5, 4: 6, 5: 7, 6: 9, 7: 10, 8: 11, 9: 12,
  10: 14, 11: 15, 12: 16, 13: 17, 14: 19, 15: 20,
  16: 21, 17: 22, 18: 24, 19: 25, 20: 26, 21: 27, 22: 29,
  26: 31, 27: 32, 28: 34,
};

export function gpioToPhysicalPin(gpio: number): number | null {
  return GPIO_TO_PHYS[gpio] ?? null;
}

function resolveGpioPhys(
  activePins: PinBinding[],
  roles: string[],
  fallbackGpio: number,
): { gpio: number; phys: number } {
  for (const role of roles) {
    const found = activePins.find((p) => p.role === role);
    if (found) {
      const phys = gpioToPhysicalPin(found.gpio);
      if (phys !== null) return { gpio: found.gpio, phys };
    }
  }
  return {
    gpio: fallbackGpio,
    phys: gpioToPhysicalPin(fallbackGpio) ?? 19,
  };
}

function cleanTargetTitle(title: string): string {
  return title
    .replace(/\s*—\s*All Models Retrofit/i, '')
    .replace(/\s*—\s*Dual-Path Smart Retrofit.*/i, '')
    .replace(/\s*—\s*Smart Timer \+ Brew-Complete Monitor.*/i, '')
    .trim();
}

function shortVal(inl: InlineComponent): string {
  const raw = (inl.value || inl.name).trim();
  return raw.length > 12 ? raw.slice(0, 12) : raw;
}

function isMultiPinInlineType(inl: InlineComponent): boolean {
  const pt = (inl.part_type || '').toLowerCase();
  const blob = `${inl.name} ${inl.value}`.toLowerCase();
  if (
    pt === 'optocoupler' ||
    pt === 'transistor' ||
    pt === 'mosfet' ||
    pt === 'level_shifter' ||
    pt === 'regulator' ||
    pt === 'ic' ||
    pt === 'relay' ||
    pt === 'driver' ||
    pt === 'module' ||
    pt === 'adc' ||
    pt === 'transceiver' ||
    pt === 'connector'
  ) {
    return true;
  }
  return /\b(pc817|ltv-?817|2n2222|bc547|irlz44|2n7000|bss138|74ahct125|txs0108|uln2803|ams1117|lm7805|ads1115|l298n|sp3485|max3485|max485|rj45|rj11|rj12|rfm69|cc1101|pca9615|mcp2515|max3232|lm358|am26ls32|max31855|max31856|max31865|db15|db9|m12|din43650|bnc|shv|gp8403)\b/i.test(
    blob,
  );
}

/**
 * Build a complete 3-stage netlist schematic for any Appliance Retrofit Plan
 * (Control + Monitoring combinations across all 4,899 appliances & control boards).
 */
function buildRetrofitSchematic(
  title: string,
  pinGuide: ModulePinGuide[],
  activePins: PinBinding[],
  plan: ApplianceRetrofitPlan,
): SchematicGraph {
  const safetyBanners: SafetyBannerItem[] = pinGuide
    .filter((r) => r.pin.startsWith('⚡'))
    .map((r) => ({
      title: r.pin.replace(/^⚡\s*/, ''),
      text: r.target,
    }));

  const boxes: IntermediateBox[] = [];
  const targets: TargetTerminal[] = [];
  const picoToBox: PicoToBoxWire[] = [];
  const boxToBox: BoxToBoxWire[] = [];
  const boxToTarget: BoxToTargetWire[] = [];
  const picoToTarget: PicoToTargetWire[] = [];
  const railBridges: RailBridgePart[] = [];
  const busBridges: BusBridgePart[] = [];
  const powerSupplies: ExternalPowerSupply[] = [];
  const powerWires: PowerWire[] = [];

  const usesTwoStages =
    plan.control === 'dry_relay' ||
    plan.control === 'wx_rs485' ||
    plan.control === 'mfc_dac_0_5v' ||
    plan.control === 'laser_dac_mod' ||
    plan.control === 'mfc_rs232_db9' ||
    plan.control === 'mfc_rs485';
  const mainCol: 0 | 1 = usesTwoStages ? 1 : 0;
  let hasIsolation = false;

  // ==================== 1. CONTROL CHANNEL ====================
  if (plan.control === 'native_pcb' && plan.controlChannel) {
    // Smart PCB native decoded pins alongside an optional external monitor
    const nativePins = plan.controlChannel.pins.slice(0, 4);
    if (nativePins.length > 0) {
      boxes.push({
        id: 'ctrl_native',
        column: mainCol,
        title: 'Decoded Smart PCB',
        subtitle: 'Native Control Board Pins',
        accentColor: '#38bdf8',
        leftPins: [
          ...nativePins.map((np, i) => ({
            id: `np_${i}`,
            label: `${np.role.toUpperCase()}`,
            side: 'left' as const,
            color: '#38bdf8',
          })),
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'load', label: 'Onboard Load', side: 'right', color: '#f59e0b' },
        ],
      });
      nativePins.forEach((np, i) => {
        const phys = gpioToPhysicalPin(np.gpio);
        if (phys != null) {
          picoToBox.push({
            id: `w_nat_${i}`,
            picoPhys: phys,
            picoTag: `GP${np.gpio}`,
            toBoxId: 'ctrl_native',
            toPinId: `np_${i}`,
            color: '#38bdf8',
          });
        }
      });
      picoToBox.push({
        id: 'w_nat_gnd',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'ctrl_native',
        toPinId: 'gnd',
        color: '#94a3b8',
        dashed: true,
      });
      targets.push({
        id: 't_nat_load',
        label: 'Appliance Output Stage',
        sublabel: 'Driven by decoded PCB pins',
        color: '#f59e0b',
        alignBoxId: 'ctrl_native',
        alignPinId: 'load',
      });
      boxToTarget.push({
        id: 'bt_nat_load',
        fromBoxId: 'ctrl_native',
        fromPinId: 'load',
        toTargetId: 't_nat_load',
        color: '#f59e0b',
      });
    }
  } else if (plan.control === 'opto') {
    hasIsolation = true;
    const ctrl = resolveGpioPhys(activePins, ['button'], 14);
    boxes.push({
      id: 'ctrl_pc817',
      column: mainCol,
      title: 'PC817 · Button Tap',
      subtitle: '4-Pin DIP · Dot = Pin 1',
      accentColor: '#38bdf8',
      isolated: true,
      isolationLabel: '5 kV',
      leftPins: [
        { id: 'p1', label: '1 · Anode (+)', side: 'left', color: '#38bdf8', dot: true },
        { id: 'p2', label: '2 · Cathode (-)', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'p4', label: '4 · Collector', side: 'right', color: '#f43f5e' },
        { id: 'p3', label: '3 · Emitter', side: 'right', color: '#fb7185' },
      ],
    });

    picoToBox.push(
      {
        id: 'w_ctrl_anode',
        picoPhys: ctrl.phys,
        picoTag: `GP${ctrl.gpio}`,
        toBoxId: 'ctrl_pc817',
        toPinId: 'p1',
        color: '#38bdf8',
        seriesParts: [{ label: '220 Ω', partType: 'resistor' }],
      },
      {
        id: 'w_ctrl_cathode',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'ctrl_pc817',
        toPinId: 'p2',
        color: '#94a3b8',
        dashed: true,
      },
    );

    targets.push(
      {
        id: 't_sw_pos',
        label: 'Start / Brew Switch (+)',
        sublabel: 'Tactile switch (+) pad',
        color: '#f43f5e',
        isolated: true,
        badge: 'ISOLATED',
        alignBoxId: 'ctrl_pc817',
        alignPinId: 'p4',
      },
      {
        id: 't_sw_neg',
        label: 'Start / Brew Switch (-)',
        sublabel: 'Tactile switch (-) pad',
        color: '#fb7185',
        isolated: true,
        badge: 'ISOLATED',
        alignBoxId: 'ctrl_pc817',
        alignPinId: 'p3',
      },
    );

    boxToTarget.push(
      {
        id: 'bt_ctrl_sw_pos',
        fromBoxId: 'ctrl_pc817',
        fromPinId: 'p4',
        toTargetId: 't_sw_pos',
        color: '#f43f5e',
      },
      {
        id: 'bt_ctrl_sw_neg',
        fromBoxId: 'ctrl_pc817',
        fromPinId: 'p3',
        toTargetId: 't_sw_neg',
        color: '#fb7185',
      },
    );
    targets.push({
      id: 't_app_mains',
      label: 'Appliance AC Power Cord',
      sublabel: '120VAC Mains Input (Internal PSU)',
      color: '#f43f5e',
      isolated: true,
      badge: '120VAC',
    });
    powerSupplies.push({
      id: 'psu_app_mains',
      title: 'Appliance AC Mains / PCB PSU',
      voltage: '120VAC (Hot-Chassis PCB)',
      groundRelation: 'isolated',
      groundNote: 'ISOLATED — NEVER TIE TO PICO GND!',
      terminals: [
        { id: 'pwr', label: '120VAC L/N', color: '#f43f5e' },
      ],
    });
    powerWires.push({
      id: 'pw_opto_app',
      fromSupplyId: 'psu_app_mains',
      fromTerminalId: 'pwr',
      toTargetId: 't_app_mains',
      color: '#f43f5e',
      dashed: true,
      wireTag: '120VAC ISO',
    });
  } else if (plan.control === 'servo') {
    const ctrl = resolveGpioPhys(activePins, ['pwm'], 14);
    boxes.push({
      id: 'ctrl_servo',
      column: mainCol,
      title: 'SG90 Micro Servo',
      subtitle: '50 Hz · 600 ms Press & Relax',
      accentColor: '#38bdf8',
      leftPins: [
        { id: 'sig', label: 'Orange (SIG)', side: 'left', color: '#38bdf8' },
        { id: 'vcc', label: 'Red (+5V)', side: 'left', color: '#f43f5e' },
        { id: 'gnd', label: 'Brown (GND)', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'horn', label: 'Servo Horn Tip', side: 'right', color: '#f59e0b' },
      ],
      rowGaps: { 1: 54 }, // Room for 100 µF cap wired between +5V (row 1) and GND (row 2)
    });

    picoToBox.push(
      {
        id: 'w_srv_sig',
        picoPhys: ctrl.phys,
        picoTag: `GP${ctrl.gpio}`,
        toBoxId: 'ctrl_servo',
        toPinId: 'sig',
        color: '#38bdf8',
        seriesParts: [{ label: '330 Ω', partType: 'resistor' }],
      },
      {
        id: 'w_srv_5v',
        picoPhys: 40,
        picoTag: '5V',
        toBoxId: 'ctrl_servo',
        toPinId: 'vcc',
        color: '#f43f5e',
      },
      {
        id: 'w_srv_gnd',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'ctrl_servo',
        toPinId: 'gnd',
        color: '#94a3b8',
        dashed: true,
      },
    );

    railBridges.push({
      id: 'br_srv_cap',
      label: '100 µF',
      partType: 'capacitor',
      fromWireId: 'w_srv_5v',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_srv_gnd',
      sideOfSeries: 'pico',
    });

    targets.push({
      id: 't_btn_ext',
      label: 'Front-Panel Button',
      sublabel: 'External press (0 wiring inside)',
      color: '#f59e0b',
      badge: 'ZERO-OPEN',
      alignBoxId: 'ctrl_servo',
      alignPinId: 'horn',
    });

    boxToTarget.push({
      id: 'bt_srv_horn',
      fromBoxId: 'ctrl_servo',
      fromPinId: 'horn',
      toTargetId: 't_btn_ext',
      color: '#f59e0b',
      dashed: true,
      wireTag: 'Press',
    });
  } else if (plan.control === 'ac_relay') {
    hasIsolation = true;
    const ctrl = resolveGpioPhys(activePins, ['relay'], 14);
    boxes.push({
      id: 'ctrl_ac_relay',
      column: mainCol,
      title: 'IoT Power Relay',
      subtitle: 'UL-Listed Enclosed 120VAC',
      accentColor: '#38bdf8',
      isolated: true,
      isolationLabel: 'UL ISOL',
      leftPins: [
        { id: 'pos', label: 'CTRL (+)', side: 'left', color: '#38bdf8' },
        { id: 'neg', label: 'CTRL (-)', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'ac_out', label: 'Switched AC', side: 'right', color: '#f43f5e' },
      ],
      bottomPins: [
        { id: 'ac_in', label: '120VAC In', side: 'bottom', color: '#f43f5e' },
      ],
    });

    picoToBox.push(
      {
        id: 'w_acr_pos',
        picoPhys: ctrl.phys,
        picoTag: `GP${ctrl.gpio}`,
        toBoxId: 'ctrl_ac_relay',
        toPinId: 'pos',
        color: '#38bdf8',
      },
      {
        id: 'w_acr_neg',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'ctrl_ac_relay',
        toPinId: 'neg',
        color: '#94a3b8',
        dashed: true,
      },
    );

    targets.push({
      id: 't_ac_plug',
      label: 'Appliance AC Power Plug',
      sublabel: 'Plug into Normally-OFF outlet',
      color: '#f43f5e',
      isolated: true,
      badge: '120VAC',
      alignBoxId: 'ctrl_ac_relay',
      alignPinId: 'ac_out',
    });

    boxToTarget.push({
      id: 'bt_ac_plug',
      fromBoxId: 'ctrl_ac_relay',
      fromPinId: 'ac_out',
      toTargetId: 't_ac_plug',
      color: '#f43f5e',
      wireTag: '120VAC',
    });
    powerSupplies.push({
      id: 'psu_120vac',
      title: '120VAC Wall Mains Outlet',
      voltage: '120VAC · 60 Hz',
      groundRelation: 'isolated',
      groundNote: 'ISOLATED AC MAINS — DO NOT TIE TO PICO!',
      terminals: [
        { id: 'ac', label: '120VAC L/N/G', color: '#f43f5e' },
      ],
    });
    powerWires.push({
      id: 'pw_acr_mains',
      fromSupplyId: 'psu_120vac',
      fromTerminalId: 'ac',
      toBoxId: 'ctrl_ac_relay',
      toPinId: 'ac_in',
      color: '#f43f5e',
      wireTag: '120VAC',
    });
  } else if (plan.control === 'dry_relay') {
    hasIsolation = true;
    const ctrl = resolveGpioPhys(activePins, ['relay'], 14);
    const isGarage = plan.domain === 'garage_gate';
    const isHvac = plan.domain === 'hvac_valve';

    // Stage 0: 2N2222A Low-Side Driver Box
    boxes.push({
      id: 'ctrl_bjt',
      column: 0,
      title: '2N2222A',
      subtitle: 'NPN · Flat Front',
      accentColor: '#a78bfa',
      leftPins: [
        { id: 'b', label: 'B (Base)', side: 'left', color: '#38bdf8' },
        { id: 'e', label: 'E (Emit)', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'c', label: 'C (Coll)', side: 'right', color: '#a78bfa' },
      ],
    });

    // Stage 1: 5V Opto-Isolated Relay Board Box (DC+ & GND on top rows so wires never cross 2N2222A below!)
    boxes.push({
      id: 'ctrl_relay',
      column: 1,
      title: '5V Relay Module',
      subtitle: 'HW-803 / JQC-3F',
      accentColor: '#38bdf8',
      isolated: true,
      isolationLabel: 'ISOL',
      leftPins: [
        { id: 'vcc', label: 'DC+ (+5V)', side: 'left', color: '#f43f5e' },
        { id: 'gnd', label: 'DC- (GND)', side: 'left', color: '#94a3b8' },
        { id: 'in', label: 'IN (Low Trig)', side: 'left', color: '#a78bfa' },
      ],
      rightPins: [
        { id: 'com', label: 'COM', side: 'right', color: '#f43f5e' },
        { id: 'no', label: 'NO (Normally Open)', side: 'right', color: '#fb7185' },
      ],
      bottomPins: !isGarage
        ? [
            {
              id: 'load_in',
              label: isHvac ? '24VAC R (COM)' : 'Load In (COM)',
              side: 'bottom',
              color: '#f43f5e',
            },
          ]
        : undefined,
      rowGaps: { 0: 52, 1: 58, 2: 24 }, // Row 0→1: 100 µF cap; Row 1→2: clears 2N2222A header; Row 2+: clears 2N2222A bottom!
    });

    picoToBox.push(
      {
        id: 'w_bjt_b',
        picoPhys: ctrl.phys,
        picoTag: `GP${ctrl.gpio}`,
        toBoxId: 'ctrl_bjt',
        toPinId: 'b',
        color: '#38bdf8',
        seriesParts: [{ label: '1 kΩ', partType: 'resistor' }],
      },
      {
        id: 'w_bjt_e',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'ctrl_bjt',
        toPinId: 'e',
        color: '#94a3b8',
        dashed: true,
      },
      {
        id: 'w_rly_vcc',
        picoPhys: 40,
        picoTag: '5V',
        toBoxId: 'ctrl_relay',
        toPinId: 'vcc',
        color: '#f43f5e',
      },
      {
        id: 'w_rly_gnd',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'ctrl_relay',
        toPinId: 'gnd',
        color: '#94a3b8',
        dashed: true,
      },
    );

    boxToBox.push({
      id: 'bb_bjt_rly',
      fromBoxId: 'ctrl_bjt',
      fromPinId: 'c',
      toBoxId: 'ctrl_relay',
      toPinId: 'in',
      color: '#a78bfa',
    });

    railBridges.push({
      id: 'br_rly_cap',
      label: '100 µF',
      partType: 'capacitor',
      fromWireId: 'w_rly_vcc',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_rly_gnd',
      sideOfSeries: 'box',
    });

    targets.push(
      {
        id: 't_rly_com',
        label: isGarage
          ? 'Wall Button Terminal 1'
          : isHvac
            ? '24VAC Common (R)'
            : 'Dry-Contact Loop A',
        sublabel: isGarage ? 'Red / White wall-button pair' : isHvac ? '24VAC transformer hot' : 'Isolated switch contact',
        color: '#f43f5e',
        isolated: true,
        badge: isHvac ? '24VAC' : 'ISOLATED',
        alignBoxId: 'ctrl_relay',
        alignPinId: 'com',
      },
      {
        id: 't_rly_no',
        label: isGarage
          ? 'Wall Button Terminal 2'
          : isHvac
            ? 'Zone Call (W / Y / G)'
            : 'Dry-Contact Loop B',
        sublabel: isGarage ? '500 ms pulse closure' : isHvac ? 'Heat, Cool, Fan, or Valve' : 'Isolated return',
        color: '#fb7185',
        isolated: true,
        badge: isHvac ? '24VAC' : 'ISOLATED',
        alignBoxId: 'ctrl_relay',
        alignPinId: 'no',
      },
    );
    if (isHvac) {
      powerSupplies.push({
        id: 'psu_24vac_hvac',
        title: '24VAC HVAC / Sprinkler Transformer',
        voltage: '24VAC · 50/60 Hz',
        groundRelation: 'isolated',
        groundNote: 'ISOLATED 24VAC — DO NOT TIE TO PICO GND!',
        terminals: [
          { id: 'r', label: '24VAC Hot (R)', color: '#f43f5e' },
        ],
      });
      powerWires.push({
        id: 'pw_hvac_24',
        fromSupplyId: 'psu_24vac_hvac',
        fromTerminalId: 'r',
        toBoxId: 'ctrl_relay',
        toPinId: 'load_in',
        color: '#f43f5e',
        wireTag: '24VAC',
      });
    } else if (!isGarage) {
      powerSupplies.push({
        id: 'psu_dry_load',
        title: 'External Switched Load Supply',
        voltage: '12–24VDC or AC Load',
        groundRelation: 'isolated',
        groundNote: 'ISOLATED ACROSS RELAY — DO NOT TIE!',
        terminals: [
          { id: 'load', label: 'Load Power (+/L)', color: '#f43f5e' },
        ],
      });
      powerWires.push({
        id: 'pw_dry_load',
        fromSupplyId: 'psu_dry_load',
        fromTerminalId: 'load',
        toBoxId: 'ctrl_relay',
        toPinId: 'load_in',
        color: '#f43f5e',
        dashed: true,
        wireTag: 'Load V+',
      });
    }

    boxToTarget.push(
      {
        id: 'bt_rly_com',
        fromBoxId: 'ctrl_relay',
        fromPinId: 'com',
        toTargetId: 't_rly_com',
        color: '#f43f5e',
      },
      {
        id: 'bt_rly_no',
        fromBoxId: 'ctrl_relay',
        fromPinId: 'no',
        toTargetId: 't_rly_no',
        color: '#fb7185',
      },
    );
  } else if (plan.control === 'wx_rj11_wind') {
    const spd = resolveGpioPhys(activePins, ['speed'], 14);
    const vane = resolveGpioPhys(activePins, ['vane'], 26);
    const isDavis = /davis/i.test(title);
    boxes.push({
      id: 'wx_rj11_box',
      column: mainCol,
      title: 'RJ11/RJ12 · Anemometer',
      subtitle: isDavis ? '6P6C Breakout · Davis Colors' : '6P6C Modular Breakout',
      accentColor: '#38bdf8',
      leftPins: [
        { id: 'vref', label: 'Pin 6 · +V Ref', side: 'left', color: '#f59e0b' },
        { id: 'spd', label: 'Pin 4 · Speed', side: 'left', color: '#38bdf8' },
        { id: 'gnd', label: 'Pin 3 · GND', side: 'left', color: '#94a3b8' },
        { id: 'vane', label: 'Pin 5 · Vane', side: 'left', color: '#10b981' },
      ],
      rightPins: [
        { id: 'c_yel', label: isDavis ? 'Yellow (+3.3V)' : 'Divider +3V3', side: 'right', color: '#f59e0b' },
        { id: 'c_blk', label: isDavis ? 'Black (Reed)' : 'Speed Reed', side: 'right', color: '#38bdf8' },
        { id: 'c_red', label: isDavis ? 'Red (Common)' : 'Common GND', side: 'right', color: '#94a3b8' },
        { id: 'c_grn', label: isDavis ? 'Green (Wiper)' : 'Vane Analog', side: 'right', color: '#10b981' },
      ],
      rowGaps: { 0: 52, 1: 52, 2: 28 }, // Row 0→1: 10kΩ pull-up; Row 1→2: 100nF debounce to AGND!
    });

    picoToBox.push(
      { id: 'w_wx_3v3', picoPhys: 36, picoTag: '3V3', toBoxId: 'wx_rj11_box', toPinId: 'vref', color: '#f59e0b' },
      { id: 'w_wx_spd', picoPhys: spd.phys, picoTag: `GP${spd.gpio}`, toBoxId: 'wx_rj11_box', toPinId: 'spd', color: '#38bdf8' },
      { id: 'w_wx_gnd', picoPhys: 33, picoTag: 'AGND', toBoxId: 'wx_rj11_box', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      { id: 'w_wx_vane', picoPhys: vane.phys, picoTag: `GP${vane.gpio}`, toBoxId: 'wx_rj11_box', toPinId: 'vane', color: '#10b981' },
    );

    railBridges.push(
      { id: 'br_wx_pu', label: '10 kΩ', partType: 'resistor', fromWireId: 'w_wx_spd', toRailPhys: 36, toRailTag: '3V3', toWireId: 'w_wx_3v3' },
      { id: 'br_wx_deb', label: '100 nF', partType: 'capacitor', fromWireId: 'w_wx_spd', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_wx_gnd' },
    );

    targets.push(
      { id: 't_wx_vref', label: 'Wind Vane +3.3V Ref', sublabel: isDavis ? '20 kΩ pot top leg' : 'Vane excitation', color: '#f59e0b', alignBoxId: 'wx_rj11_box', alignPinId: 'c_yel' },
      { id: 't_wx_spd', label: 'Anemometer Reed SW', sublabel: isDavis ? '1 Hz = 2.25 mph' : '1 Hz = 1.492 mph', color: '#38bdf8', badge: 'PULSE', alignBoxId: 'wx_rj11_box', alignPinId: 'c_blk' },
      { id: 't_wx_gnd', label: 'Anemometer Common GND', sublabel: 'Shared reed + pot return', color: '#94a3b8', alignBoxId: 'wx_rj11_box', alignPinId: 'c_red' },
      { id: 't_wx_vane', label: '360° Wind Vane Wiper', sublabel: '0–3.3V = 0–360° compass', color: '#10b981', badge: 'ADC', alignBoxId: 'wx_rj11_box', alignPinId: 'c_grn' },
    );

    boxToTarget.push(
      { id: 'bt_wx_vref', fromBoxId: 'wx_rj11_box', fromPinId: 'c_yel', toTargetId: 't_wx_vref', color: '#f59e0b' },
      { id: 'bt_wx_spd', fromBoxId: 'wx_rj11_box', fromPinId: 'c_blk', toTargetId: 't_wx_spd', color: '#38bdf8' },
      { id: 'bt_wx_gnd', fromBoxId: 'wx_rj11_box', fromPinId: 'c_red', toTargetId: 't_wx_gnd', color: '#94a3b8', dashed: true },
      { id: 'bt_wx_vane', fromBoxId: 'wx_rj11_box', fromPinId: 'c_grn', toTargetId: 't_wx_vane', color: '#10b981' },
    );
  } else if (plan.control === 'wx_rfm69') {
    boxes.push({
      id: 'wx_rfm_box',
      column: mainCol,
      title: 'RFM69HCW / CC1101',
      subtitle: '3.3V SPI · 915/868 MHz',
      accentColor: '#38bdf8',
      isolated: true,
      isolationLabel: 'RF',
      leftPins: [
        { id: 'vcc', label: 'VCC (3.3V)', side: 'left', color: '#f59e0b' },
        { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        { id: 'sck', label: 'SCK', side: 'left', color: '#38bdf8' },
        { id: 'mosi', label: 'MOSI', side: 'left', color: '#38bdf8' },
        { id: 'miso', label: 'MISO', side: 'left', color: '#10b981' },
        { id: 'cs', label: 'CS', side: 'left', color: '#a78bfa' },
      ],
      rightPins: [
        { id: 'ant', label: 'ANT (82mm)', side: 'right', color: '#f59e0b' },
      ],
      rowGaps: { 0: 50 }, // 100 nF RF decoupling between VCC and GND
    });

    picoToBox.push(
      { id: 'w_rf_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'wx_rfm_box', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_rf_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'wx_rfm_box', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      { id: 'w_rf_sck', picoPhys: 24, picoTag: 'GP18', toBoxId: 'wx_rfm_box', toPinId: 'sck', color: '#38bdf8' },
      { id: 'w_rf_mosi', picoPhys: 25, picoTag: 'GP19', toBoxId: 'wx_rfm_box', toPinId: 'mosi', color: '#38bdf8' },
      { id: 'w_rf_miso', picoPhys: 21, picoTag: 'GP16', toBoxId: 'wx_rfm_box', toPinId: 'miso', color: '#10b981' },
      { id: 'w_rf_cs', picoPhys: 22, picoTag: 'GP17', toBoxId: 'wx_rfm_box', toPinId: 'cs', color: '#a78bfa' },
    );

    railBridges.push({
      id: 'br_rf_cap',
      label: '100 nF',
      partType: 'capacitor',
      fromWireId: 'w_rf_vcc',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_rf_gnd',
    });

    targets.push({
      id: 't_rf_iss',
      label: 'Wireless Outdoor ISS',
      sublabel: 'Zero outdoor rewiring · 915/868 MHz',
      color: '#f59e0b',
      badge: 'WIRELESS',
      alignBoxId: 'wx_rfm_box',
      alignPinId: 'ant',
    });

    boxToTarget.push({
      id: 'bt_rf_link',
      fromBoxId: 'wx_rfm_box',
      fromPinId: 'ant',
      toTargetId: 't_rf_iss',
      color: '#f59e0b',
      dashed: true,
      wireTag: '915 MHz',
    });
  } else if (plan.control === 'wx_console_uart') {
    boxes.push({
      id: 'wx_uart_box',
      column: mainCol,
      title: 'WeatherLink 20-Pin',
      subtitle: '19200 8N1 · 3.3V TTL',
      accentColor: '#38bdf8',
      leftPins: [
        { id: 'rx', label: 'Pin 5 · RXD0', side: 'left', color: '#38bdf8' },
        { id: 'tx', label: 'Pin 6 · TXD0', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'Pin 15/16 · GND', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'loop', label: 'LOOP / LOOP2', side: 'right', color: '#38bdf8' },
      ],
    });

    picoToBox.push(
      { id: 'w_wl_tx', picoPhys: 1, picoTag: 'GP0', toBoxId: 'wx_uart_box', toPinId: 'rx', color: '#38bdf8' },
      { id: 'w_wl_rx', picoPhys: 2, picoTag: 'GP1', toBoxId: 'wx_uart_box', toPinId: 'tx', color: '#10b981' },
      { id: 'w_wl_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'wx_uart_box', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );

    targets.push({
      id: 't_wl_console',
      label: 'Davis VP2 / Vue Console',
      sublabel: 'Rear WeatherLink expansion bay',
      color: '#38bdf8',
      badge: 'UART',
      alignBoxId: 'wx_uart_box',
      alignPinId: 'loop',
    });

    boxToTarget.push({
      id: 'bt_wl_loop',
      fromBoxId: 'wx_uart_box',
      fromPinId: 'loop',
      toTargetId: 't_wl_console',
      color: '#38bdf8',
      wireTag: '19200',
    });
  } else if (plan.control === 'wx_rs485') {
    boxes.push(
      {
        id: 'wx_sp3485',
        column: 0,
        title: 'SP3485 (3.3V)',
        subtitle: 'RS-485 Transceiver',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'di', label: 'DI (TX)', side: 'left', color: '#38bdf8' },
          { id: 'ro', label: 'RO (RX)', side: 'left', color: '#10b981' },
          { id: 'de', label: 'DE + /RE', side: 'left', color: '#a78bfa' },
          { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'a', label: 'A (D+)', side: 'right', color: '#f59e0b' },
          { id: 'b', label: 'B (D-)', side: 'right', color: '#38bdf8' },
          { id: 'rgnd', label: 'GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 48 }, // Room for 120 Ω differential terminator between A (row 0) & B (row 1)!
      },
      {
        id: 'wx_rj45',
        column: 1,
        title: 'RJ45 8P8C Breakout',
        subtitle: 'Cat5/Cat6 · Verify Pinout',
        accentColor: '#f59e0b',
        leftPins: [
          { id: 'p4', label: 'Pin 4 · A (D+)', side: 'left', color: '#f59e0b' },
          { id: 'p5', label: 'Pin 5 · B (D-)', side: 'left', color: '#38bdf8' },
          { id: 'p78', label: 'Pins 7/8 · GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'out_a', label: 'Blue · A+', side: 'right', color: '#f59e0b' },
          { id: 'out_b', label: 'Blu/Wht · B-', side: 'right', color: '#38bdf8' },
          { id: 'out_g', label: 'Brn · GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 48 },
      },
    );

    picoToBox.push(
      { id: 'w_485_tx', picoPhys: 1, picoTag: 'GP0', toBoxId: 'wx_sp3485', toPinId: 'di', color: '#38bdf8' },
      { id: 'w_485_rx', picoPhys: 2, picoTag: 'GP1', toBoxId: 'wx_sp3485', toPinId: 'ro', color: '#10b981' },
      { id: 'w_485_de', picoPhys: 4, picoTag: 'GP2', toBoxId: 'wx_sp3485', toPinId: 'de', color: '#a78bfa' },
      { id: 'w_485_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'wx_sp3485', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_485_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'wx_sp3485', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );

    boxToBox.push(
      { id: 'bb_485_a', fromBoxId: 'wx_sp3485', fromPinId: 'a', toBoxId: 'wx_rj45', toPinId: 'p4', color: '#f59e0b' },
      { id: 'bb_485_b', fromBoxId: 'wx_sp3485', fromPinId: 'b', toBoxId: 'wx_rj45', toPinId: 'p5', color: '#38bdf8' },
      { id: 'bb_485_g', fromBoxId: 'wx_sp3485', fromPinId: 'rgnd', toBoxId: 'wx_rj45', toPinId: 'p78', color: '#94a3b8', dashed: true },
    );

    busBridges.push({
      id: 'bbr_wx_120',
      label: '120 Ω',
      partType: 'resistor',
      fromWireId: 'bb_485_a',
      toWireId: 'bb_485_b',
    });

    targets.push(
      { id: 't_485_a', label: 'RS-485 Data A (D+)', sublabel: 'Modbus RTU 9600 8N1', color: '#f59e0b', badge: 'RS-485', alignBoxId: 'wx_rj45', alignPinId: 'out_a' },
      { id: 't_485_b', label: 'RS-485 Data B (D-)', sublabel: 'Differential pair', color: '#38bdf8', badge: 'RS-485', alignBoxId: 'wx_rj45', alignPinId: 'out_b' },
      { id: 't_485_g', label: 'RS-485 Reference GND', sublabel: 'Keep 12V/24V off Pico!', color: '#94a3b8', alignBoxId: 'wx_rj45', alignPinId: 'out_g' },
    );

    boxToTarget.push(
      { id: 'bt_485_a', fromBoxId: 'wx_rj45', fromPinId: 'out_a', toTargetId: 't_485_a', color: '#f59e0b' },
      { id: 'bt_485_b', fromBoxId: 'wx_rj45', fromPinId: 'out_b', toTargetId: 't_485_b', color: '#38bdf8' },
      { id: 'bt_485_g', fromBoxId: 'wx_rj45', fromPinId: 'out_g', toTargetId: 't_485_g', color: '#94a3b8', dashed: true },
    );
  } else if (plan.control === 'mfc_dac_0_5v' || plan.control === 'laser_dac_mod') {
    const isLaser = plan.control === 'laser_dac_mod';
    boxes.push(
      {
        id: 'ind_mcp4725',
        column: 0,
        title: 'MCP4725 (0x60)',
        subtitle: '12-Bit I2C DAC · 0–3.3V',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'sda', label: 'SDA', side: 'left', color: '#38bdf8' },
          { id: 'scl', label: 'SCL', side: 'left', color: '#10b981' },
          { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'vout', label: 'VOUT (0–3.3V)', side: 'right', color: '#38bdf8' },
          { id: 'ognd', label: 'GND', side: 'right', color: '#94a3b8' },
        ],
      },
      {
        id: 'ind_lm358',
        column: 1,
        title: 'LM358 Op-Amp',
        subtitle: isLaser ? 'G=3.0× · 0–10V (+12–15V)' : 'G=1.52× · 0–5V (+12–15V)',
        accentColor: '#f59e0b',
        leftPins: [
          { id: 'inp', label: 'Pin 3 (+IN)', side: 'left', color: '#38bdf8' },
          { id: 'gnd', label: 'Pin 4 (GND)', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'out', label: isLaser ? 'Pin 1 · 0–10V' : 'Pin 1 · 0–5V', side: 'right', color: '#f59e0b' },
          { id: 'ret', label: 'Sig Common', side: 'right', color: '#94a3b8' },
        ],
        bottomPins: [
          { id: 'vcc', label: isLaser ? 'Pin 8 (+12–15V)' : 'Pin 8 (+15V)', side: 'bottom', color: '#f43f5e' },
        ],
      },
    );
    picoToBox.push(
      { id: 'w_idac_sda', picoPhys: 6, picoTag: 'GP4', toBoxId: 'ind_mcp4725', toPinId: 'sda', color: '#38bdf8' },
      { id: 'w_idac_scl', picoPhys: 7, picoTag: 'GP5', toBoxId: 'ind_mcp4725', toPinId: 'scl', color: '#10b981' },
      { id: 'w_idac_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'ind_mcp4725', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_idac_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'ind_mcp4725', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    boxToBox.push(
      { id: 'bb_idac_v', fromBoxId: 'ind_mcp4725', fromPinId: 'vout', toBoxId: 'ind_lm358', toPinId: 'inp', color: '#38bdf8' },
      { id: 'bb_idac_g', fromBoxId: 'ind_mcp4725', fromPinId: 'ognd', toBoxId: 'ind_lm358', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    targets.push(
      {
        id: 't_idac_sp',
        label: isLaser ? 'BNC Ext Modulation In' : 'DB15 P8 / DB9 P4 Setpoint',
        sublabel: isLaser ? '0–10V analog power/current mod' : '0–5.00VDC flow setpoint (+15V ext PSU)',
        color: '#f59e0b',
        badge: isLaser ? '0–10V BNC' : '0–5V SP',
        alignBoxId: 'ind_lm358',
        alignPinId: 'out',
      },
      {
        id: 't_idac_ret',
        label: 'Analog Setpoint Return',
        sublabel: isLaser ? 'BNC shield / AGND' : 'DB15 Pin 11 / DB9 Pin 5',
        color: '#94a3b8',
        alignBoxId: 'ind_lm358',
        alignPinId: 'ret',
      },
    );
    boxToTarget.push(
      { id: 'bt_idac_sp', fromBoxId: 'ind_lm358', fromPinId: 'out', toTargetId: 't_idac_sp', color: '#f59e0b', wireTag: isLaser ? '0–10V' : '0–5V' },
      { id: 'bt_idac_ret', fromBoxId: 'ind_lm358', fromPinId: 'ret', toTargetId: 't_idac_ret', color: '#94a3b8', dashed: true },
    );
    if (isLaser) {
      targets.push({
        id: 't_las_mains',
        label: 'Laser Controller AC Mains',
        sublabel: '120VAC Wall Power Input (Isolated)',
        color: '#f43f5e',
        isolated: true,
        badge: '120VAC',
      });
      powerSupplies.push(
        {
          id: 'psu_las_opamp',
          title: 'Linear +12–15VDC Op-Amp PSU',
          voltage: '+12V to +15VDC',
          groundRelation: 'tied_gnd',
          groundNote: '0V TIED TO PICO GND (Pin 38)',
          terminals: [
            { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
            { id: 'vp', label: '+12–15V', color: '#f43f5e' },
          ],
        },
        {
          id: 'psu_las_mains',
          title: 'Laser & TEC Controller PSU',
          voltage: '120VAC Mains',
          groundRelation: 'isolated',
          groundNote: 'ISOLATED MAINS — BNC SHIELD ONLY',
          terminals: [
            { id: 'ac', label: '120VAC L/N', color: '#f43f5e' },
          ],
        },
      );
      powerWires.push(
        { id: 'pw_las_op', fromSupplyId: 'psu_las_opamp', fromTerminalId: 'vp', toBoxId: 'ind_lm358', toPinId: 'vcc', color: '#f43f5e', wireTag: '+12–15V' },
        { id: 'pw_las_m', fromSupplyId: 'psu_las_mains', fromTerminalId: 'ac', toTargetId: 't_las_mains', color: '#f43f5e', dashed: true, wireTag: '120VAC' },
      );
    } else {
      targets.push(
        {
          id: 't_mfc_p15',
          label: 'DB15 Pin 7 (+15VDC)',
          sublabel: 'MFC positive power rail (Pin 5 COM)',
          color: '#f43f5e',
          badge: '+15VDC',
        },
        {
          id: 't_mfc_m15',
          label: 'DB15 Pin 6 (-15VDC)',
          sublabel: 'MFC negative power rail (Pin 5 COM)',
          color: '#fb7185',
          badge: '-15VDC',
        },
      );
      powerSupplies.push({
        id: 'psu_mfc_dual',
        title: 'External ±15VDC Dual PSU',
        voltage: '+15V / 0V / -15V (0.5–1A)',
        groundRelation: 'tied_agnd',
        groundNote: 'COM TIED TO PICO AGND (Pin 33)',
        terminals: [
          { id: 'com', label: 'COM (0V TIED)', color: '#94a3b8', isGround: true },
          { id: 'vp', label: '+15V', color: '#f43f5e' },
          { id: 'vm', label: '-15V', color: '#fb7185' },
        ],
      });
      powerWires.push(
        { id: 'pw_mfc_op', fromSupplyId: 'psu_mfc_dual', fromTerminalId: 'vp', toBoxId: 'ind_lm358', toPinId: 'vcc', color: '#f43f5e', wireTag: '+15V' },
        { id: 'pw_mfc_p15', fromSupplyId: 'psu_mfc_dual', fromTerminalId: 'vp', toTargetId: 't_mfc_p15', color: '#f43f5e', wireTag: '+15V' },
        { id: 'pw_mfc_m15', fromSupplyId: 'psu_mfc_dual', fromTerminalId: 'vm', toTargetId: 't_mfc_m15', color: '#fb7185', wireTag: '-15V' },
      );
    }
  } else if (plan.control === 'mfc_rs232_db9') {
    boxes.push(
      {
        id: 'mfc_max3232',
        column: 0,
        title: 'MAX3232 (3.3V)',
        subtitle: '±12V RS-232 ↔ 3.3V TTL',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'tx', label: 'T1IN (TX)', side: 'left', color: '#38bdf8' },
          { id: 'rx', label: 'R1OUT (RX)', side: 'left', color: '#10b981' },
          { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 't1o', label: 'T1OUT (±9V)', side: 'right', color: '#38bdf8' },
          { id: 'r1i', label: 'R1IN (±12V)', side: 'right', color: '#10b981' },
          { id: 'og', label: 'GND', side: 'right', color: '#94a3b8' },
        ],
      },
      {
        id: 'mfc_db9',
        column: 1,
        title: 'DB9 9-Pin Breakout',
        subtitle: 'Bronkhorst / RS-232 Pinout',
        accentColor: '#f59e0b',
        leftPins: [
          { id: 'p6', label: 'Pin 6 · RxD', side: 'left', color: '#38bdf8' },
          { id: 'p1', label: 'Pin 1 · TxD', side: 'left', color: '#10b981' },
          { id: 'p8', label: 'Pin 8 · GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'o_rx', label: 'MFC RxD', side: 'right', color: '#38bdf8' },
          { id: 'o_tx', label: 'MFC TxD', side: 'right', color: '#10b981' },
          { id: 'o_g', label: 'Common (+24V Ext)', side: 'right', color: '#94a3b8' },
        ],
        bottomPins: [
          { id: 'p7_v', label: 'Pin 7 (+15–24V)', side: 'bottom', color: '#f43f5e' },
        ],
      },
    );
    picoToBox.push(
      { id: 'w_m232_tx', picoPhys: 1, picoTag: 'GP0', toBoxId: 'mfc_max3232', toPinId: 'tx', color: '#38bdf8' },
      { id: 'w_m232_rx', picoPhys: 2, picoTag: 'GP1', toBoxId: 'mfc_max3232', toPinId: 'rx', color: '#10b981' },
      { id: 'w_m232_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'mfc_max3232', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_m232_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'mfc_max3232', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    boxToBox.push(
      { id: 'bb_m232_tx', fromBoxId: 'mfc_max3232', fromPinId: 't1o', toBoxId: 'mfc_db9', toPinId: 'p6', color: '#38bdf8' },
      { id: 'bb_m232_rx', fromBoxId: 'mfc_max3232', fromPinId: 'r1i', toBoxId: 'mfc_db9', toPinId: 'p1', color: '#10b981' },
      { id: 'bb_m232_g', fromBoxId: 'mfc_max3232', fromPinId: 'og', toBoxId: 'mfc_db9', toPinId: 'p8', color: '#94a3b8', dashed: true },
    );
    targets.push(
      { id: 't_m232_rx', label: 'MFC RS-232 RxD', sublabel: '38400 8N1 ProPar / ASCII', color: '#38bdf8', badge: 'RS-232', alignBoxId: 'mfc_db9', alignPinId: 'o_rx' },
      { id: 't_m232_tx', label: 'MFC RS-232 TxD', sublabel: 'Live digital flow + setpoint', color: '#10b981', badge: 'RS-232', alignBoxId: 'mfc_db9', alignPinId: 'o_tx' },
      { id: 't_m232_g', label: 'DB9 Pin 8 Com / Pin 7 +24V', sublabel: 'External +15–24VDC PSU ONLY', color: '#94a3b8', alignBoxId: 'mfc_db9', alignPinId: 'o_g' },
    );
    boxToTarget.push(
      { id: 'bt_m232_rx', fromBoxId: 'mfc_db9', fromPinId: 'o_rx', toTargetId: 't_m232_rx', color: '#38bdf8' },
      { id: 'bt_m232_tx', fromBoxId: 'mfc_db9', fromPinId: 'o_tx', toTargetId: 't_m232_tx', color: '#10b981' },
      { id: 'bt_m232_g', fromBoxId: 'mfc_db9', fromPinId: 'o_g', toTargetId: 't_m232_g', color: '#94a3b8', dashed: true },
    );
    powerSupplies.push({
      id: 'psu_mfc_24v',
      title: 'External +15–24VDC MFC PSU',
      voltage: '+15V to +24VDC',
      groundRelation: 'tied_gnd',
      groundNote: '0V TIED TO PICO GND (Pin 38)',
      terminals: [
        { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
        { id: 'vp', label: '+15–24V', color: '#f43f5e' },
      ],
    });
    powerWires.push({
      id: 'pw_m232_v',
      fromSupplyId: 'psu_mfc_24v',
      fromTerminalId: 'vp',
      toBoxId: 'mfc_db9',
      toPinId: 'p7_v',
      color: '#f43f5e',
      wireTag: '+24V',
    });
  } else if (plan.control === 'mfc_rs485') {
    boxes.push(
      {
        id: 'mfc_sp3485',
        column: 0,
        title: 'SP3485 (3.3V)',
        subtitle: 'RS-485 Transceiver',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'di', label: 'DI (TX)', side: 'left', color: '#38bdf8' },
          { id: 'ro', label: 'RO (RX)', side: 'left', color: '#10b981' },
          { id: 'de', label: 'DE + /RE', side: 'left', color: '#a78bfa' },
          { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'a', label: 'A (D+)', side: 'right', color: '#f59e0b' },
          { id: 'b', label: 'B (D-)', side: 'right', color: '#38bdf8' },
          { id: 'rg', label: 'GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 48 },
      },
      {
        id: 'mfc_bus_term',
        column: 1,
        title: 'DB9 / RJ45 RS-485',
        subtitle: '120 Ω Terminated Bus',
        accentColor: '#f59e0b',
        leftPins: [
          { id: 'pa', label: 'Bus A (D+)', side: 'left', color: '#f59e0b' },
          { id: 'pb', label: 'Bus B (D-)', side: 'left', color: '#38bdf8' },
          { id: 'pg', label: 'Ref GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'oa', label: 'MFC A+', side: 'right', color: '#f59e0b' },
          { id: 'ob', label: 'MFC B-', side: 'right', color: '#38bdf8' },
          { id: 'og', label: 'MFC GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 48 },
      },
    );
    picoToBox.push(
      { id: 'w_m485_tx', picoPhys: 1, picoTag: 'GP0', toBoxId: 'mfc_sp3485', toPinId: 'di', color: '#38bdf8' },
      { id: 'w_m485_rx', picoPhys: 2, picoTag: 'GP1', toBoxId: 'mfc_sp3485', toPinId: 'ro', color: '#10b981' },
      { id: 'w_m485_de', picoPhys: 4, picoTag: 'GP2', toBoxId: 'mfc_sp3485', toPinId: 'de', color: '#a78bfa' },
      { id: 'w_m485_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'mfc_sp3485', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_m485_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'mfc_sp3485', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    boxToBox.push(
      { id: 'bb_m485_a', fromBoxId: 'mfc_sp3485', fromPinId: 'a', toBoxId: 'mfc_bus_term', toPinId: 'pa', color: '#f59e0b' },
      { id: 'bb_m485_b', fromBoxId: 'mfc_sp3485', fromPinId: 'b', toBoxId: 'mfc_bus_term', toPinId: 'pb', color: '#38bdf8' },
      { id: 'bb_m485_g', fromBoxId: 'mfc_sp3485', fromPinId: 'rg', toBoxId: 'mfc_bus_term', toPinId: 'pg', color: '#94a3b8', dashed: true },
    );
    busBridges.push({ id: 'bbr_mfc_120', label: '120 Ω', partType: 'resistor', fromWireId: 'bb_m485_a', toWireId: 'bb_m485_b' });
    targets.push(
      { id: 't_m485_a', label: 'MFC RS-485 A+', sublabel: 'Modbus / FLOW-BUS', color: '#f59e0b', badge: 'RS-485', alignBoxId: 'mfc_bus_term', alignPinId: 'oa' },
      { id: 't_m485_b', label: 'MFC RS-485 B-', sublabel: 'Twisted pair', color: '#38bdf8', badge: 'RS-485', alignBoxId: 'mfc_bus_term', alignPinId: 'ob' },
      { id: 't_m485_g', label: 'MFC Reference GND', sublabel: 'External 24V stays off Pico!', color: '#94a3b8', alignBoxId: 'mfc_bus_term', alignPinId: 'og' },
    );
    boxToTarget.push(
      { id: 'bt_m485_a', fromBoxId: 'mfc_bus_term', fromPinId: 'oa', toTargetId: 't_m485_a', color: '#f59e0b' },
      { id: 'bt_m485_b', fromBoxId: 'mfc_bus_term', fromPinId: 'ob', toTargetId: 't_m485_b', color: '#38bdf8' },
      { id: 'bt_m485_g', fromBoxId: 'mfc_bus_term', fromPinId: 'og', toTargetId: 't_m485_g', color: '#94a3b8', dashed: true },
    );
    targets.push({
      id: 't_m485_pwr',
      label: 'MFC Power Input (+24VDC)',
      sublabel: 'DB9 Pin 7 / Dedicated power port',
      color: '#f43f5e',
      badge: '+24VDC',
    });
    powerSupplies.push({
      id: 'psu_mfc485_24v',
      title: 'External +24VDC MFC PSU',
      voltage: '+15V to +24VDC',
      groundRelation: 'tied_gnd',
      groundNote: '0V TIED TO RS-485 REF / PICO GND',
      terminals: [
        { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
        { id: 'vp', label: '+24VDC', color: '#f43f5e' },
      ],
    });
    powerWires.push({
      id: 'pw_m485_v',
      fromSupplyId: 'psu_mfc485_24v',
      fromTerminalId: 'vp',
      toTargetId: 't_m485_pwr',
      color: '#f43f5e',
      wireTag: '+24V Ext',
    });
  } else if (plan.control === 'det_tia_zero_bias' || plan.control === 'det_bnc_load_clamp') {
    const isTia = plan.control === 'det_tia_zero_bias';
    boxes.push({
      id: 'det_bnc_box',
      column: mainCol,
      title: isTia ? 'Photovoltaic TIA + BNC' : 'BNC Breakout (0–10V)',
      subtitle: isTia ? '100 kΩ || 100 pF · Zero Ge Bias' : '22 kΩ / 10 kΩ + 3.3V Zener',
      accentColor: '#38bdf8',
      leftPins: [
        { id: 'out', label: isTia ? 'TIA Out (0–3.3V)' : 'BNC Center (0–10V)', side: 'left', color: '#38bdf8' },
        { id: 'gnd', label: 'BNC Shield / AGND', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'sig', label: 'Coax Center', side: 'right', color: '#f59e0b' },
        { id: 'shd', label: 'Coax Shield', side: 'right', color: '#94a3b8' },
      ],
      rowGaps: { 0: 54 },
    });
    picoToBox.push(
      {
        id: 'w_det_sig',
        picoPhys: 31,
        picoTag: 'GP26',
        toBoxId: 'det_bnc_box',
        toPinId: 'out',
        color: '#38bdf8',
        seriesParts: isTia ? [] : [{ label: '22 kΩ', partType: 'resistor' }],
      },
      { id: 'w_det_gnd', picoPhys: 33, picoTag: 'AGND', toBoxId: 'det_bnc_box', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    railBridges.push({
      id: 'br_det_clamp',
      label: isTia ? '3.3V Zener' : '10 kΩ',
      partType: 'resistor',
      fromWireId: 'w_det_sig',
      toRailPhys: 33,
      toRailTag: 'AGND',
      toWireId: 'w_det_gnd',
      sideOfSeries: 'pico',
    });
    targets.push(
      { id: 't_det_pd', label: 'Si / Ge Photodiode Element', sublabel: isTia ? 'Photocurrent → Vout = I × 100 kΩ' : 'Biased DET BNC (clamped ≤3.3V)', color: '#f59e0b', badge: 'BNC', alignBoxId: 'det_bnc_box', alignPinId: 'sig' },
      { id: 't_det_sh', label: 'Optical Housing Shield', sublabel: 'Single-point AGND return', color: '#94a3b8', alignBoxId: 'det_bnc_box', alignPinId: 'shd' },
    );
    boxToTarget.push(
      { id: 'bt_det_pd', fromBoxId: 'det_bnc_box', fromPinId: 'sig', toTargetId: 't_det_pd', color: '#f59e0b', wireTag: 'Coax' },
      { id: 'bt_det_sh', fromBoxId: 'det_bnc_box', fromPinId: 'shd', toTargetId: 't_det_sh', color: '#94a3b8', dashed: true },
    );
  } else if (plan.control === 'det_photon_pulse') {
    const p = resolveGpioPhys(activePins, ['pulse'], 14);
    boxes.push({
      id: 'det_ttl_bnc',
      column: mainCol,
      title: 'BNC Discriminator Tap',
      subtitle: '5V NIM/TTL → 3.0V Pico',
      accentColor: '#38bdf8',
      leftPins: [
        { id: 'ttl', label: 'BNC TTL (5V)', side: 'left', color: '#38bdf8' },
        { id: 'gnd', label: 'BNC Shield', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'in', label: 'Fast Pulse In', side: 'right', color: '#f59e0b' },
        { id: 'ret', label: 'Shield', side: 'right', color: '#94a3b8' },
      ],
      rowGaps: { 0: 54 },
    });
    picoToBox.push(
      { id: 'w_dttl_p', picoPhys: p.phys, picoTag: `GP${p.gpio}`, toBoxId: 'det_ttl_bnc', toPinId: 'ttl', color: '#38bdf8', seriesParts: [{ label: '2.2 kΩ', partType: 'resistor' }] },
      { id: 'w_dttl_g', picoPhys: 38, picoTag: 'GND', toBoxId: 'det_ttl_bnc', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    railBridges.push({
      id: 'br_dttl_r',
      label: '3.3 kΩ',
      partType: 'resistor',
      fromWireId: 'w_dttl_p',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_dttl_g',
      sideOfSeries: 'pico',
    });
    targets.push(
      { id: 't_dttl_in', label: 'Discriminator / SCA Out', sublabel: 'Photon pulses counted in CPS', color: '#f59e0b', badge: 'CPS', alignBoxId: 'det_ttl_bnc', alignPinId: 'in' },
      { id: 't_dttl_ret', label: 'NIM / Table Ground', sublabel: 'Coax shield', color: '#94a3b8', alignBoxId: 'det_ttl_bnc', alignPinId: 'ret' },
    );
    boxToTarget.push(
      { id: 'bt_dttl_in', fromBoxId: 'det_ttl_bnc', fromPinId: 'in', toTargetId: 't_dttl_in', color: '#f59e0b' },
      { id: 'bt_dttl_ret', fromBoxId: 'det_ttl_bnc', fromPinId: 'ret', toTargetId: 't_dttl_ret', color: '#94a3b8', dashed: true },
    );
  } else if (plan.control === 'laser_opto_shutter') {
    hasIsolation = true;
    const sh = resolveGpioPhys(activePins, ['shutter'], 14);
    boxes.push({
      id: 'las_pc817',
      column: mainCol,
      title: 'PC817 · Laser Shutter',
      subtitle: '5 kV Isolated · Series w/ Interlock',
      accentColor: '#38bdf8',
      isolated: true,
      isolationLabel: '5 kV',
      leftPins: [
        { id: 'p1', label: '1 · Anode (+)', side: 'left', color: '#38bdf8', dot: true },
        { id: 'p2', label: '2 · Cathode (-)', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'p4', label: '4 · Collector', side: 'right', color: '#f43f5e' },
        { id: 'p3', label: '3 · Emitter', side: 'right', color: '#fb7185' },
      ],
    });
    picoToBox.push(
      { id: 'w_las_a', picoPhys: sh.phys, picoTag: `GP${sh.gpio}`, toBoxId: 'las_pc817', toPinId: 'p1', color: '#38bdf8', seriesParts: [{ label: '220 Ω', partType: 'resistor' }] },
      { id: 'w_las_k', picoPhys: 38, picoTag: 'GND', toBoxId: 'las_pc817', toPinId: 'p2', color: '#94a3b8', dashed: true },
    );
    targets.push(
      { id: 't_las_en', label: 'DB9 Enable / Beam Shutter (+)', sublabel: 'Keep hardware key-switch IN SERIES!', color: '#f43f5e', isolated: true, badge: '⚡ LASER', alignBoxId: 'las_pc817', alignPinId: 'p4' },
      { id: 't_las_ret', label: 'DB9 Enable / Shutter (-)', sublabel: 'Isolated from Pico GND', color: '#fb7185', isolated: true, badge: 'ISOLATED', alignBoxId: 'las_pc817', alignPinId: 'p3' },
    );
    boxToTarget.push(
      { id: 'bt_las_en', fromBoxId: 'las_pc817', fromPinId: 'p4', toTargetId: 't_las_en', color: '#f43f5e' },
      { id: 'bt_las_ret', fromBoxId: 'las_pc817', fromPinId: 'p3', toTargetId: 't_las_ret', color: '#fb7185' },
    );
    targets.push({
      id: 't_las_pwr',
      label: 'Laser Controller AC Mains',
      sublabel: '120VAC Wall Power Input (Isolated)',
      color: '#f43f5e',
      isolated: true,
      badge: '120VAC',
    });
    powerSupplies.push({
      id: 'psu_las_ctrl',
      title: 'Laser & TEC Controller PSU',
      voltage: '120VAC Mains (Isolated)',
      groundRelation: 'isolated',
      groundNote: 'ISOLATED — NEVER TIE TO PICO GND!',
      terminals: [
        { id: 'ac', label: '120VAC L/N', color: '#f43f5e' },
      ],
    });
    powerWires.push({
      id: 'pw_las_ctrl',
      fromSupplyId: 'psu_las_ctrl',
      fromTerminalId: 'ac',
      toTargetId: 't_las_pwr',
      color: '#f43f5e',
      dashed: true,
      wireTag: '120VAC',
    });
  }

  // ==================== 2. MONITORING CHANNEL ====================
  if (plan.monitor === 'pcb_led_opto') {
    hasIsolation = true;
    const mon = resolveGpioPhys(activePins, ['monitor_led', 'led_sense'], 16);
    boxes.push({
      id: 'mon_pc817',
      column: mainCol,
      title: 'PC817 · PCB LED Tap',
      subtitle: '4-Pin DIP · Dot = Pin 1',
      accentColor: '#10b981',
      isolated: true,
      isolationLabel: '5 kV',
      leftPins: [
        { id: 'p4', label: '4 · Collector', side: 'left', color: '#10b981' },
        { id: 'p3', label: '3 · Emitter', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'p1', label: '1 · Anode (+)', side: 'right', color: '#f43f5e', dot: true },
        { id: 'p2', label: '2 · Cathode (-)', side: 'right', color: '#fb7185' },
      ],
      rowGaps: { 0: 54 }, // Room for 100 nF filter cap wired directly between GP16 (row 0) and GND (row 1)
    });

    picoToBox.push(
      {
        id: 'w_mon_coll',
        picoPhys: mon.phys,
        picoTag: `GP${mon.gpio}`,
        toBoxId: 'mon_pc817',
        toPinId: 'p4',
        color: '#10b981',
      },
      {
        id: 'w_mon_emit',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'mon_pc817',
        toPinId: 'p3',
        color: '#94a3b8',
        dashed: true,
      },
    );

    railBridges.push({
      id: 'br_mon_led_cap',
      label: '100 nF',
      partType: 'capacitor',
      fromWireId: 'w_mon_coll',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_mon_emit',
      sideOfSeries: 'pico',
    });

    targets.push(
      {
        id: 't_led_pos',
        label: 'Status / Brew LED (+)',
        sublabel: 'Internal board LED anode',
        color: '#f43f5e',
        isolated: true,
        badge: 'ISOLATED',
        alignBoxId: 'mon_pc817',
        alignPinId: 'p1',
      },
      {
        id: 't_led_neg',
        label: 'Status / Brew LED (-)',
        sublabel: 'Internal board LED cathode',
        color: '#fb7185',
        isolated: true,
        badge: 'ISOLATED',
        alignBoxId: 'mon_pc817',
        alignPinId: 'p2',
      },
    );

    boxToTarget.push(
      {
        id: 'bt_mon_led_pos',
        fromBoxId: 'mon_pc817',
        fromPinId: 'p1',
        toTargetId: 't_led_pos',
        color: '#f43f5e',
        seriesParts: [{ label: '470 Ω', partType: 'resistor' }],
      },
      {
        id: 'bt_mon_led_neg',
        fromBoxId: 'mon_pc817',
        fromPinId: 'p2',
        toTargetId: 't_led_neg',
        color: '#fb7185',
      },
    );
  } else if (plan.monitor === 'optical_led') {
    const mon = resolveGpioPhys(activePins, ['monitor_adc', 'adc'], 26);
    boxes.push({
      id: 'mon_ldr',
      column: mainCol,
      title: 'GL5528 Photoresistor',
      subtitle: 'Optical Divider · Non-Invasive',
      accentColor: '#10b981',
      leftPins: [
        { id: 'l1', label: 'Lead 1 (3.3V)', side: 'left', color: '#f59e0b' },
        { id: 'l2', label: 'Lead 2 (ADC)', side: 'left', color: '#10b981' },
      ],
      rightPins: [
        { id: 'face', label: 'Sensor Face', side: 'right', color: '#f59e0b' },
      ],
      rowGaps: { 1: 56 }, // Room below Lead 2 for AGND return rail + 10 kΩ & 100 nF bridges
    });

    picoToBox.push(
      {
        id: 'w_ldr_3v3',
        picoPhys: 36,
        picoTag: '3V3',
        toBoxId: 'mon_ldr',
        toPinId: 'l1',
        color: '#f59e0b',
      },
      {
        id: 'w_ldr_adc',
        picoPhys: mon.phys,
        picoTag: `GP${mon.gpio}`,
        toBoxId: 'mon_ldr',
        toPinId: 'l2',
        color: '#10b981',
      },
    );

    railBridges.push(
      {
        id: 'br_ldr_r10k',
        label: '10 kΩ',
        partType: 'resistor',
        fromWireId: 'w_ldr_adc',
        toRailPhys: 33,
        toRailTag: 'AGND',
        slot: 0,
      },
      {
        id: 'br_ldr_c100n',
        label: '100 nF',
        partType: 'capacitor',
        fromWireId: 'w_ldr_adc',
        toRailPhys: 33,
        toRailTag: 'AGND',
        slot: 1,
      },
    );

    targets.push({
      id: 't_opt_led',
      label: 'Front-Panel Ready LED',
      sublabel: 'Tape LDR face-down w/ black tape',
      color: '#f59e0b',
      badge: 'OPTICAL',
      alignBoxId: 'mon_ldr',
      alignPinId: 'face',
    });

    boxToTarget.push({
      id: 'bt_ldr_face',
      fromBoxId: 'mon_ldr',
      fromPinId: 'face',
      toTargetId: 't_opt_led',
      color: '#f59e0b',
      dashed: true,
      wireTag: 'Light',
    });
  } else if (plan.monitor === 'sct013') {
    hasIsolation = true;
    const mon = resolveGpioPhys(activePins, ['monitor_adc', 'adc'], 26);
    boxes.push({
      id: 'mon_sct013',
      column: mainCol,
      title: 'SCT-013-030 Clamp',
      subtitle: '30A/1V · 1.65V Mid-Rail Bias',
      accentColor: '#10b981',
      isolated: true,
      isolationLabel: 'CLAMP',
      leftPins: [
        { id: 'tip', label: 'CT Tip (Signal)', side: 'left', color: '#10b981' },
        { id: 'slv', label: 'CT Sleeve (1.65V)', side: 'left', color: '#f59e0b' },
      ],
      rightPins: [
        { id: 'core', label: 'Split Core', side: 'right', color: '#f43f5e' },
      ],
      rowGaps: { 1: 56 }, // Room below Sleeve for AGND return rail + 10kΩ & 10µF bias bridges
    });

    picoToBox.push(
      {
        id: 'w_ct_tip',
        picoPhys: mon.phys,
        picoTag: `GP${mon.gpio}`,
        toBoxId: 'mon_sct013',
        toPinId: 'tip',
        color: '#10b981',
        seriesParts: [{ label: '1 kΩ', partType: 'resistor' }],
      },
      {
        id: 'w_ct_bias',
        picoPhys: 36,
        picoTag: '3V3',
        toBoxId: 'mon_sct013',
        toPinId: 'slv',
        color: '#f59e0b',
        seriesParts: [{ label: '10 kΩ', partType: 'resistor' }],
      },
    );

    // 1.65V virtual ground lower leg (10 kΩ || 10 µF) on BOX side of upper 10 kΩ → wired directly to AGND!
    railBridges.push(
      {
        id: 'br_ct_r10k',
        label: '10 kΩ',
        partType: 'resistor',
        fromWireId: 'w_ct_bias',
        toRailPhys: 33,
        toRailTag: 'AGND',
        sideOfSeries: 'box',
        slot: 0,
      },
      {
        id: 'br_ct_c10u',
        label: '10 µF',
        partType: 'capacitor',
        fromWireId: 'w_ct_bias',
        toRailPhys: 33,
        toRailTag: 'AGND',
        sideOfSeries: 'box',
        slot: 1,
      },
    );

    targets.push({
      id: 't_ac_split',
      label: 'ONE Split AC Cord Wire',
      sublabel: 'Use AC Line Splitter (never 2 wires!)',
      color: '#f43f5e',
      isolated: true,
      badge: 'NON-INVASIVE',
      alignBoxId: 'mon_sct013',
      alignPinId: 'core',
    });

    boxToTarget.push({
      id: 'bt_ct_core',
      fromBoxId: 'mon_sct013',
      fromPinId: 'core',
      toTargetId: 't_ac_split',
      color: '#f43f5e',
      dashed: true,
      wireTag: '1 Wire',
    });
  } else if (plan.monitor === 'acs712') {
    hasIsolation = true;
    const mon = resolveGpioPhys(activePins, ['monitor_adc', 'adc'], 26);
    boxes.push({
      id: 'mon_acs712',
      column: mainCol,
      title: 'ACS712-20A Hall',
      subtitle: '2.1 kVrms · UL Insulated Box',
      accentColor: '#10b981',
      isolated: true,
      isolationLabel: '2.1 kV',
      leftPins: [
        { id: 'out', label: 'OUT (0–5V)', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        { id: 'vcc', label: 'VCC (+5V)', side: 'left', color: '#f43f5e' },
      ],
      rightPins: [
        { id: 'ipp', label: 'IP+ (Mains In)', side: 'right', color: '#f43f5e' },
        { id: 'ipm', label: 'IP- (Mains Out)', side: 'right', color: '#fb7185' },
      ],
      rowGaps: { 0: 54, 1: 54 }, // GND in middle: 3.3kΩ drops OUT→GND (above), 100nF rises VCC→GND (below) with ZERO wire crossings!
    });

    picoToBox.push(
      {
        id: 'w_acs_vcc',
        picoPhys: 40,
        picoTag: '5V',
        toBoxId: 'mon_acs712',
        toPinId: 'vcc',
        color: '#f43f5e',
      },
      {
        id: 'w_acs_out',
        picoPhys: mon.phys,
        picoTag: `GP${mon.gpio}`,
        toBoxId: 'mon_acs712',
        toPinId: 'out',
        color: '#10b981',
        seriesParts: [{ label: '2.2 kΩ', partType: 'resistor' }],
      },
      {
        id: 'w_acs_gnd',
        picoPhys: 33,
        picoTag: 'AGND',
        toBoxId: 'mon_acs712',
        toPinId: 'gnd',
        color: '#94a3b8',
        dashed: true,
      },
    );

    railBridges.push(
      {
        id: 'br_acs_div',
        label: '3.3 kΩ',
        partType: 'resistor',
        fromWireId: 'w_acs_out',
        toRailPhys: 33,
        toRailTag: 'AGND',
        toWireId: 'w_acs_gnd',
        sideOfSeries: 'pico', // Midpoint on Pico side of 2.2 kΩ!
        slot: 0,
      },
      {
        id: 'br_acs_cap',
        label: '100 nF',
        partType: 'capacitor',
        fromWireId: 'w_acs_vcc',
        toRailPhys: 33,
        toRailTag: 'AGND',
        toWireId: 'w_acs_gnd',
        sideOfSeries: 'pico',
        slot: 1,
      },
    );

    targets.push(
      {
        id: 't_acs_in',
        label: 'AC Live (Hot) Supply',
        sublabel: 'Break Hot conductor ONLY',
        color: '#f43f5e',
        isolated: true,
        badge: '120VAC',
        alignBoxId: 'mon_acs712',
        alignPinId: 'ipp',
      },
      {
        id: 't_acs_out',
        label: 'Appliance Live (Hot)',
        sublabel: 'In series inside insulated box',
        color: '#fb7185',
        isolated: true,
        badge: '120VAC',
        alignBoxId: 'mon_acs712',
        alignPinId: 'ipm',
      },
    );

    boxToTarget.push(
      {
        id: 'bt_acs_in',
        fromBoxId: 'mon_acs712',
        fromPinId: 'ipp',
        toTargetId: 't_acs_in',
        color: '#f43f5e',
      },
      {
        id: 'bt_acs_out',
        fromBoxId: 'mon_acs712',
        fromPinId: 'ipm',
        toTargetId: 't_acs_out',
        color: '#fb7185',
      },
    );
  } else if (plan.monitor === 'float_switch' || plan.monitor === 'reed_switch') {
    const isFloat = plan.monitor === 'float_switch';
    const mon = resolveGpioPhys(activePins, ['monitor_sw', 'float_sw', 'door_reed'], 16);
    boxes.push({
      id: 'mon_sw',
      column: mainCol,
      title: isFloat ? 'Float Switch' : 'Magnetic Reed SW',
      subtitle: 'Passive Dry-Contact Pull-Up',
      accentColor: '#10b981',
      leftPins: [
        { id: 'w1', label: 'Switch Wire 1', side: 'left', color: '#10b981' },
        { id: 'w2', label: 'Switch Wire 2', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'act', label: isFloat ? 'Buoyant Float' : 'Reed Contact', side: 'right', color: '#10b981' },
      ],
      rowGaps: { 0: 54 }, // Room for 100 nF debounce cap wired between Wire 1 (GP16) & Wire 2 (GND)
    });

    picoToBox.push(
      {
        id: 'w_sw_sig',
        picoPhys: mon.phys,
        picoTag: `GP${mon.gpio}`,
        toBoxId: 'mon_sw',
        toPinId: 'w1',
        color: '#10b981',
      },
      {
        id: 'w_sw_gnd',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'mon_sw',
        toPinId: 'w2',
        color: '#94a3b8',
        dashed: true,
      },
    );

    railBridges.push({
      id: 'br_sw_cap',
      label: '100 nF',
      partType: 'capacitor',
      fromWireId: 'w_sw_sig',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_sw_gnd',
      sideOfSeries: 'pico',
    });

    targets.push({
      id: 't_sw_env',
      label: isFloat ? 'High-Water Sump Level' : 'Door Track Magnet',
      sublabel: isFloat ? 'Mount above normal cut-in height' : '< 15 mm gap when door closed',
      color: '#10b981',
      badge: isFloat ? 'ALARM' : 'MAGNETIC',
      alignBoxId: 'mon_sw',
      alignPinId: 'act',
    });

    boxToTarget.push({
      id: 'bt_sw_act',
      fromBoxId: 'mon_sw',
      fromPinId: 'act',
      toTargetId: 't_sw_env',
      color: '#10b981',
      dashed: true,
      wireTag: isFloat ? 'Water' : 'Magnet',
    });
  } else if (plan.monitor === 'ultrasonic_level') {
    const trig = resolveGpioPhys(activePins, ['monitor_trig', 'trig'], 16);
    const echo = resolveGpioPhys(activePins, ['monitor_echo', 'echo'], 17);
    boxes.push({
      id: 'mon_us',
      column: mainCol,
      title: 'HC-SR04 / JSN-SR04T',
      subtitle: '5V Ultrasonic Distance (cm)',
      accentColor: '#10b981',
      leftPins: [
        { id: 'vcc', label: 'VCC (+5V)', side: 'left', color: '#f43f5e' },
        { id: 'trig', label: 'TRIG', side: 'left', color: '#38bdf8' },
        { id: 'echo', label: 'ECHO (5V)', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'ping', label: '40 kHz Transducer', side: 'right', color: '#10b981' },
      ],
      rowGaps: { 2: 54 }, // Room for 3.3 kΩ divider leg wired between ECHO (row 2) and GND (row 3)
    });

    picoToBox.push(
      {
        id: 'w_us_vcc',
        picoPhys: 40,
        picoTag: '5V',
        toBoxId: 'mon_us',
        toPinId: 'vcc',
        color: '#f43f5e',
      },
      {
        id: 'w_us_trig',
        picoPhys: trig.phys,
        picoTag: `GP${trig.gpio}`,
        toBoxId: 'mon_us',
        toPinId: 'trig',
        color: '#38bdf8',
      },
      {
        id: 'w_us_echo',
        picoPhys: echo.phys,
        picoTag: `GP${echo.gpio}`,
        toBoxId: 'mon_us',
        toPinId: 'echo',
        color: '#10b981',
        seriesParts: [{ label: '2.2 kΩ', partType: 'resistor' }],
      },
      {
        id: 'w_us_gnd',
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: 'mon_us',
        toPinId: 'gnd',
        color: '#94a3b8',
        dashed: true,
      },
    );

    railBridges.push({
      id: 'br_us_div',
      label: '3.3 kΩ',
      partType: 'resistor',
      fromWireId: 'w_us_echo',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_us_gnd',
      sideOfSeries: 'pico',
    });

    targets.push({
      id: 't_us_surf',
      label: plan.domain === 'sump_water' ? 'Sump Pit Water Surface' : 'Door / Bay Target',
      sublabel: 'Measures live distance in cm',
      color: '#10b981',
      badge: 'SONAR',
      alignBoxId: 'mon_us',
      alignPinId: 'ping',
    });

    boxToTarget.push({
      id: 'bt_us_ping',
      fromBoxId: 'mon_us',
      fromPinId: 'ping',
      toTargetId: 't_us_surf',
      color: '#10b981',
      dashed: true,
      wireTag: 'Echo',
    });
  } else if (plan.monitor === 'wx_rain_bucket') {
    const rain = resolveGpioPhys(activePins, ['monitor_rain', 'rain_tip'], 15);
    boxes.push({
      id: 'mon_rain_rj11',
      column: mainCol,
      title: 'RJ11 · Rain Collector',
      subtitle: 'Davis 6463 / 7852 · 0.01 in',
      accentColor: '#10b981',
      leftPins: [
        { id: 'tip', label: 'Pin 3 · Tip IRQ', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'Pin 2/4 · GND', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'red', label: 'Red (Reed A)', side: 'right', color: '#10b981' },
        { id: 'gy', label: 'Grn+Yel (Reed B)', side: 'right', color: '#94a3b8' },
      ],
      rowGaps: { 0: 54 }, // 100 nF debounce cap wired between Tip IRQ & GND
    });

    picoToBox.push(
      { id: 'w_rain_tip', picoPhys: rain.phys, picoTag: `GP${rain.gpio}`, toBoxId: 'mon_rain_rj11', toPinId: 'tip', color: '#10b981' },
      { id: 'w_rain_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'mon_rain_rj11', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );

    railBridges.push({
      id: 'br_rain_deb',
      label: '100 nF',
      partType: 'capacitor',
      fromWireId: 'w_rain_tip',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_rain_gnd',
    });

    targets.push(
      { id: 't_rain_a', label: 'Rain Bucket Reed A', sublabel: '0.01 in / 0.2 mm per tip', color: '#10b981', badge: 'PULSE', alignBoxId: 'mon_rain_rj11', alignPinId: 'red' },
      { id: 't_rain_b', label: 'Rain Bucket Reed B', sublabel: 'Dry-contact return', color: '#94a3b8', alignBoxId: 'mon_rain_rj11', alignPinId: 'gy' },
    );

    boxToTarget.push(
      { id: 'bt_rain_a', fromBoxId: 'mon_rain_rj11', fromPinId: 'red', toTargetId: 't_rain_a', color: '#10b981' },
      { id: 'bt_rain_b', fromBoxId: 'mon_rain_rj11', fromPinId: 'gy', toTargetId: 't_rain_b', color: '#94a3b8', dashed: true },
    );
  } else if (plan.monitor === 'wx_sht31') {
    boxes.push({
      id: 'mon_sht31',
      column: mainCol,
      title: 'SHT31 Shield Probe',
      subtitle: 'I2C 0x44 · ±0.2°C / %RH',
      accentColor: '#10b981',
      leftPins: [
        { id: 'vcc', label: 'VCC (3.3V)', side: 'left', color: '#f59e0b' },
        { id: 'sda', label: 'SDA', side: 'left', color: '#10b981' },
        { id: 'scl', label: 'SCL', side: 'left', color: '#38bdf8' },
        { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'env', label: 'Radiation Shield', side: 'right', color: '#10b981' },
      ],
      rowGaps: { 0: 50 }, // 4.7 kΩ pull-up between 3V3 & SDA
    });

    picoToBox.push(
      { id: 'w_sht_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'mon_sht31', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_sht_sda', picoPhys: 6, picoTag: 'GP4', toBoxId: 'mon_sht31', toPinId: 'sda', color: '#10b981' },
      { id: 'w_sht_scl', picoPhys: 7, picoTag: 'GP5', toBoxId: 'mon_sht31', toPinId: 'scl', color: '#38bdf8' },
      { id: 'w_sht_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'mon_sht31', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );

    railBridges.push({
      id: 'br_sht_pu',
      label: '4.7 kΩ',
      partType: 'resistor',
      fromWireId: 'w_sht_sda',
      toRailPhys: 36,
      toRailTag: '3V3',
      toWireId: 'w_sht_vcc',
    });

    targets.push({
      id: 't_sht_env',
      label: 'Ambient Air Temp & %RH',
      sublabel: 'Inside solar radiation shield',
      color: '#10b981',
      badge: 'I2C 0x44',
      alignBoxId: 'mon_sht31',
      alignPinId: 'env',
    });

    boxToTarget.push({
      id: 'bt_sht_env',
      fromBoxId: 'mon_sht31',
      fromPinId: 'env',
      toTargetId: 't_sht_env',
      color: '#10b981',
      dashed: true,
      wireTag: 'Air',
    });
  } else if (plan.monitor === 'wx_solar_uv') {
    const sol = resolveGpioPhys(activePins, ['monitor_adc', 'adc'], 27);
    boxes.push({
      id: 'mon_sol',
      column: mainCol,
      title: 'Davis 6450 / 6490',
      subtitle: '0–3.0V Analog Solar / UV',
      accentColor: '#f59e0b',
      leftPins: [
        { id: 'vcc', label: 'VCC (+3.3V)', side: 'left', color: '#f59e0b' },
        { id: 'out', label: 'SIG OUT', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'AGND', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'pd', label: 'Photodiode', side: 'right', color: '#f59e0b' },
      ],
      rowGaps: { 1: 54 }, // 100 nF filter cap wired between SIG OUT & AGND
    });

    picoToBox.push(
      { id: 'w_sol_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'mon_sol', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_sol_out', picoPhys: sol.phys, picoTag: `GP${sol.gpio}`, toBoxId: 'mon_sol', toPinId: 'out', color: '#10b981' },
      { id: 'w_sol_gnd', picoPhys: 33, picoTag: 'AGND', toBoxId: 'mon_sol', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );

    railBridges.push({
      id: 'br_sol_c',
      label: '100 nF',
      partType: 'capacitor',
      fromWireId: 'w_sol_out',
      toRailPhys: 33,
      toRailTag: 'AGND',
      toWireId: 'w_sol_gnd',
    });

    targets.push({
      id: 't_sol_sun',
      label: 'Solar Irradiance / UV Index',
      sublabel: '6450: ×600 W/m² · 6490: ×6.67 UVI',
      color: '#f59e0b',
      badge: 'ADC',
      alignBoxId: 'mon_sol',
      alignPinId: 'pd',
    });

    boxToTarget.push({
      id: 'bt_sol_sun',
      fromBoxId: 'mon_sol',
      fromPinId: 'pd',
      toTargetId: 't_sol_sun',
      color: '#f59e0b',
      dashed: true,
      wireTag: 'Sun',
    });
  } else if (plan.monitor === 'mfc_analog_0_5v' || plan.monitor === 'laser_pd_mon') {
    const isLaser = plan.monitor === 'laser_pd_mon';
    const mon = resolveGpioPhys(activePins, ['monitor_adc', 'flow_out'], 26);
    boxes.push({
      id: 'mon_05v_box',
      column: mainCol,
      title: isLaser ? 'BNC Photodiode Mon' : 'DB15/DB9 Flow Out',
      subtitle: '0–5V → 0–3.00V Divider',
      accentColor: '#10b981',
      leftPins: [
        { id: 'sig', label: isLaser ? 'Mon Out (0–5V)' : 'Pin 2 (0–5V)', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'Sig Common', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'o_sig', label: isLaser ? 'Cavity Monitor' : 'Flow Readback', side: 'right', color: '#10b981' },
        { id: 'o_gnd', label: 'Return', side: 'right', color: '#94a3b8' },
      ],
      rowGaps: { 0: 54 },
    });
    picoToBox.push(
      { id: 'w_m5v_sig', picoPhys: mon.phys, picoTag: `GP${mon.gpio}`, toBoxId: 'mon_05v_box', toPinId: 'sig', color: '#10b981', seriesParts: [{ label: '2.2 kΩ', partType: 'resistor' }] },
      { id: 'w_m5v_gnd', picoPhys: 33, picoTag: 'AGND', toBoxId: 'mon_05v_box', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    railBridges.push(
      { id: 'br_m5v_r', label: '3.3 kΩ', partType: 'resistor', fromWireId: 'w_m5v_sig', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_m5v_gnd', sideOfSeries: 'pico', slot: 0 },
      { id: 'br_m5v_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_m5v_sig', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_m5v_gnd', sideOfSeries: 'pico', slot: 1 },
    );
    targets.push(
      { id: 't_m5v_o', label: isLaser ? 'Cavity Power Readout' : 'Actual Mass Flow (%)', sublabel: '0–5V scaled cleanly to 0–3.00V', color: '#10b981', badge: 'ADC', alignBoxId: 'mon_05v_box', alignPinId: 'o_sig' },
      { id: 't_m5v_g', label: 'Analog Reference Com', sublabel: 'Tied to Pico AGND', color: '#94a3b8', alignBoxId: 'mon_05v_box', alignPinId: 'o_gnd' },
    );
    boxToTarget.push(
      { id: 'bt_m5v_o', fromBoxId: 'mon_05v_box', fromPinId: 'o_sig', toTargetId: 't_m5v_o', color: '#10b981' },
      { id: 'bt_m5v_g', fromBoxId: 'mon_05v_box', fromPinId: 'o_gnd', toTargetId: 't_m5v_g', color: '#94a3b8', dashed: true },
    );
  } else if (plan.monitor === 'mfc_loop_4_20ma') {
    const mon = resolveGpioPhys(activePins, ['monitor_loop', 'loop'], 26);
    boxes.push({
      id: 'mon_420_box',
      column: mainCol,
      title: '4–20 mA Receiver',
      subtitle: '150 Ω 0.1% → 0.60–3.00V',
      accentColor: '#10b981',
      leftPins: [
        { id: 'shunt', label: 'Shunt Top (+)', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'Shunt Bot (0V)', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'l_ret', label: 'Loop I-Out', side: 'right', color: '#f59e0b' },
        { id: 'l_0v', label: '24V PSU (-)', side: 'right', color: '#94a3b8' },
      ],
      rowGaps: { 0: 54 },
    });
    picoToBox.push(
      { id: 'w_m420_s', picoPhys: mon.phys, picoTag: `GP${mon.gpio}`, toBoxId: 'mon_420_box', toPinId: 'shunt', color: '#10b981' },
      { id: 'w_m420_g', picoPhys: 33, picoTag: 'AGND', toBoxId: 'mon_420_box', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    railBridges.push(
      { id: 'br_m420_r', label: '150 Ω', partType: 'resistor', fromWireId: 'w_m420_s', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_m420_g', slot: 0 },
      { id: 'br_m420_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_m420_s', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_m420_g', slot: 1 },
    );
    targets.push(
      { id: 't_m420_l', label: '4–20 mA MFC Loop Out', sublabel: 'NAMUR fault <3.2 mA / >21 mA', color: '#f59e0b', badge: '4–20mA', alignBoxId: 'mon_420_box', alignPinId: 'l_ret' },
      { id: 't_m420_0', label: '24VDC Loop Return (0V)', sublabel: '+24V feeds transmitter (+)', color: '#94a3b8', alignBoxId: 'mon_420_box', alignPinId: 'l_0v' },
    );
    boxToTarget.push(
      { id: 'bt_m420_l', fromBoxId: 'mon_420_box', fromPinId: 'l_ret', toTargetId: 't_m420_l', color: '#f59e0b' },
      { id: 'bt_m420_0', fromBoxId: 'mon_420_box', fromPinId: 'l_0v', toTargetId: 't_m420_0', color: '#94a3b8', dashed: true },
    );
    if (!powerSupplies.some((p) => p.id.includes('24v'))) {
      targets.push({
        id: 't_m420_24',
        label: 'Transmitter (+24V Loop In)',
        sublabel: 'Fed from Ext 24VDC PSU (+)',
        color: '#f43f5e',
        badge: '+24VDC',
      });
      powerSupplies.push({
        id: 'psu_mon_24v_loop',
        title: 'External +24VDC Loop PSU',
        voltage: '+24VDC (4–20 mA Loop)',
        groundRelation: 'tied_agnd',
        groundNote: '0V TIED TO PICO AGND (Pin 33)',
        terminals: [
          { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
          { id: 'vp', label: '+24V Loop', color: '#f43f5e' },
        ],
      });
      powerWires.push({
        id: 'pw_mon_24v',
        fromSupplyId: 'psu_mon_24v_loop',
        fromTerminalId: 'vp',
        toTargetId: 't_m420_24',
        color: '#f43f5e',
        wireTag: '+24V',
      });
    }
  } else if (plan.monitor === 'det_rtd_temp' || plan.monitor === 'laser_tec_rtd') {
    boxes.push({
      id: 'mon_rtd_box',
      column: mainCol,
      title: 'MAX31865 RTD (SPI0)',
      subtitle: 'PT100 / PT1000 · 0.03°C',
      accentColor: '#10b981',
      leftPins: [
        { id: 'sck', label: 'CLK', side: 'left', color: '#38bdf8' },
        { id: 'mosi', label: 'SDI', side: 'left', color: '#38bdf8' },
        { id: 'miso', label: 'SDO', side: 'left', color: '#10b981' },
        { id: 'cs', label: 'CS', side: 'left', color: '#a78bfa' },
        { id: 'vcc', label: '3V3 / GND', side: 'left', color: '#f59e0b' },
      ],
      rightPins: [
        { id: 'rp', label: 'F+ / RTD+', side: 'right', color: '#f43f5e' },
        { id: 'rm', label: 'RTD- / F-', side: 'right', color: '#38bdf8' },
      ],
    });
    picoToBox.push(
      { id: 'w_mrtd_sck', picoPhys: 24, picoTag: 'GP18', toBoxId: 'mon_rtd_box', toPinId: 'sck', color: '#38bdf8' },
      { id: 'w_mrtd_mosi', picoPhys: 25, picoTag: 'GP19', toBoxId: 'mon_rtd_box', toPinId: 'mosi', color: '#38bdf8' },
      { id: 'w_mrtd_miso', picoPhys: 21, picoTag: 'GP16', toBoxId: 'mon_rtd_box', toPinId: 'miso', color: '#10b981' },
      { id: 'w_mrtd_cs', picoPhys: 22, picoTag: 'GP17', toBoxId: 'mon_rtd_box', toPinId: 'cs', color: '#a78bfa' },
      { id: 'w_mrtd_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'mon_rtd_box', toPinId: 'vcc', color: '#f59e0b' },
    );
    targets.push(
      { id: 't_mrtd_p', label: 'PT100 / PT1000 Probe (+)', sublabel: '3-wire / 4-wire Kelvin sense', color: '#f43f5e', badge: 'RTD', alignBoxId: 'mon_rtd_box', alignPinId: 'rp' },
      { id: 't_mrtd_m', label: 'PT100 / PT1000 Probe (-)', sublabel: 'Cryostat / TEC block temp', color: '#38bdf8', alignBoxId: 'mon_rtd_box', alignPinId: 'rm' },
    );
    boxToTarget.push(
      { id: 'bt_mrtd_p', fromBoxId: 'mon_rtd_box', fromPinId: 'rp', toTargetId: 't_mrtd_p', color: '#f43f5e' },
      { id: 'bt_mrtd_m', fromBoxId: 'mon_rtd_box', fromPinId: 'rm', toTargetId: 't_mrtd_m', color: '#38bdf8' },
    );
  } else if (plan.monitor === 'det_interlock_in') {
    boxes.push({
      id: 'mon_lid_box',
      column: mainCol,
      title: 'Dark-Box Lid Switch',
      subtitle: 'Dry Contact · PULL_UP',
      accentColor: '#10b981',
      leftPins: [
        { id: 'sw', label: 'Switch Sense', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
      ],
      rightPins: [
        { id: 'lid', label: 'Lid Microswitch', side: 'right', color: '#f59e0b' },
      ],
      rowGaps: { 0: 54 },
    });
    picoToBox.push(
      { id: 'w_mlid_s', picoPhys: 21, picoTag: 'GP16', toBoxId: 'mon_lid_box', toPinId: 'sw', color: '#10b981' },
      { id: 'w_mlid_g', picoPhys: 38, picoTag: 'GND', toBoxId: 'mon_lid_box', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    );
    railBridges.push({
      id: 'br_mlid_c',
      label: '100 nF',
      partType: 'capacitor',
      fromWireId: 'w_mlid_s',
      toRailPhys: 38,
      toRailTag: 'GND',
      toWireId: 'w_mlid_g',
    });
    targets.push({
      id: 't_mlid_sw',
      label: 'Detector Enclosure Lid',
      sublabel: '0 = Closed/Dark · 1 = Lid Open!',
      color: '#f59e0b',
      badge: 'INTERLOCK',
      alignBoxId: 'mon_lid_box',
      alignPinId: 'lid',
    });
    boxToTarget.push({
      id: 'bt_mlid_sw',
      fromBoxId: 'mon_lid_box',
      fromPinId: 'lid',
      toTargetId: 't_mlid_sw',
      color: '#f59e0b',
    });
  }

  // Ensure standalone monitors that sense 120VAC / ±15VDC MFC still show their external supply
  if (
    (plan.monitor === 'sct013' || plan.monitor === 'acs712') &&
    !powerSupplies.some((p) => p.id.includes('120vac') || p.id.includes('mains'))
  ) {
    const acTarget = targets.find((t) => /ac|cord|live|hot/i.test(`${t.label} ${t.sublabel ?? ''}`));
    if (acTarget) {
      powerSupplies.push({
        id: 'psu_mon_120vac',
        title: '120VAC Appliance Wall Mains',
        voltage: '120VAC · 60 Hz',
        groundRelation: 'isolated',
        groundNote: 'ISOLATED AC MAINS — DO NOT TIE TO PICO!',
        terminals: [{ id: 'ac', label: '120VAC L/N', color: '#f43f5e' }],
      });
      powerWires.push({
        id: 'pw_mon_ac',
        fromSupplyId: 'psu_mon_120vac',
        fromTerminalId: 'ac',
        toTargetId: acTarget.id,
        color: '#f43f5e',
        dashed: true,
        wireTag: '120VAC',
      });
    }
  }
  if (
    plan.monitor === 'mfc_analog_0_5v' &&
    !powerSupplies.some((p) => p.id.includes('mfc'))
  ) {
    targets.push(
      {
        id: 't_mfc_only_p15',
        label: 'DB15 Pin 7 (+15VDC)',
        sublabel: 'MFC positive rail (Pin 5 COM → AGND)',
        color: '#f43f5e',
        badge: '+15VDC',
      },
      {
        id: 't_mfc_only_m15',
        label: 'DB15 Pin 6 (-15VDC)',
        sublabel: 'MFC negative rail (Pin 5 COM → AGND)',
        color: '#fb7185',
        badge: '-15VDC',
      },
    );
    powerSupplies.push({
      id: 'psu_mfc_mon_dual',
      title: 'External ±15VDC Dual PSU',
      voltage: '+15V / 0V / -15V',
      groundRelation: 'tied_agnd',
      groundNote: 'COM TIED TO PICO AGND (Pin 33)',
      terminals: [
        { id: 'com', label: 'COM (0V TIED)', color: '#94a3b8', isGround: true },
        { id: 'vp', label: '+15V', color: '#f43f5e' },
        { id: 'vm', label: '-15V', color: '#fb7185' },
      ],
    });
    powerWires.push(
      { id: 'pw_mfc_mo_p', fromSupplyId: 'psu_mfc_mon_dual', fromTerminalId: 'vp', toTargetId: 't_mfc_only_p15', color: '#f43f5e', wireTag: '+15V' },
      { id: 'pw_mfc_mo_m', fromSupplyId: 'psu_mfc_mon_dual', fromTerminalId: 'vm', toTargetId: 't_mfc_only_m15', color: '#fb7185', wireTag: '-15V' },
    );
  }

  return {
    targetTitle: cleanTargetTitle(title),
    targetSubtitle: hasIsolation ? 'Appliance / Isolated Load Side' : 'Target Hardware / Environment',
    hasTwoStages: usesTwoStages,
    hasIsolation,
    safetyBanners,
    boxes,
    targets,
    picoToBox,
    boxToBox,
    boxToTarget,
    picoToTarget,
    railBridges,
    busBridges,
    powerSupplies,
    powerWires,
  };
}

/**
 * Universal auto-detector for External Power Supplies across all 20,076 catalog items
 * when rendered by buildGenericSchematic(). Detects single or dual supplies (e.g. ±15VDC,
 * 24VDC, 12VDC, VMOT, External 5V, 24VAC, 120/240VAC, SHV HV) and accurately classifies
 * TIED GND vs TIED AGND vs ISOLATED GND!
 */
function detectGenericPowerSupplies(
  title: string,
  supplyVoltage: string,
  pinGuide: ModulePinGuide[],
  targets: TargetTerminal[],
  hasIsolation: boolean,
): { powerSupplies: ExternalPowerSupply[]; powerWires: PowerWire[] } {
  const powerSupplies: ExternalPowerSupply[] = [];
  const powerWires: PowerWire[] = [];

  const guideText = pinGuide.map((r) => `${r.pin} ${r.target} ${r.notes}`).join(' ');
  const hay = `${title} ${supplyVoltage} ${guideText}`.toLowerCase();

  // Skip pure Pico-only 3.3V / VBUS boards with no external power supply
  const extScopeText = `${supplyVoltage} ${pinGuide
    .filter((r) => r.category === 'external' || r.category === 'power')
    .map((r) => `${r.pin} ${r.target}`)
    .join(' ')}`;
  const hasExplicitExt =
    /(?:±|\+\/-)\s*1[25]\s*v(?:dc)?\b|\b(?:vmot|mains|shv|high[- ]voltage|external\s+(?:\d+v|psu|power|supply|dc|ac|rail|battery)|ext\s*5v|5v\s*psu|\d+\s*[–-]\s*(?:12|15|18|24|28|30|32|35|36|40|48)\s*v(?:dc)?|(?:9|12|15|18|24|28|30|36|48)\s*v(?:dc)?|24\s*vac|100\s*[–-]\s*240\s*vac|120\s*\/\s*240\s*vac|(?:110|120|220|230|240)\s*vac|(?:500|1000|2000|5000)\s*v(?:dc)?|\d+\s*kv)\b/i.test(
      extScopeText,
    );
  if (!hasExplicitExt) {
    return { powerSupplies, powerWires };
  }

  // Track claimed targets so TWO distinct power rails NEVER get shorted onto the same target pin,
  // and NEVER land a power supply wire on a GND, Signal, Data, Switch, or GPIO terminal!
  const claimedTargetIds = new Set<string>();
  const isForbiddenPowerTarget = (t: TargetTerminal): boolean => {
    const txt = `${t.label} ${t.sublabel ?? ''}`;
    // Explicitly reject ground/reference/data/signal/switch/output pads unless explicitly named as a live power input rail
    if (
      /\b(gnd|agnd|ground|earth|pe|return|common|bus\s+ref|shield|sda|scl|txd?|rxd?|mosi|miso|sck|clk|cs|ss|gpio|pwm|adc|int\d*|switch|button|tactile|quadrature|data\s+[ab]|rs-?485|rs-?232|modbus|out(?:put)?|echo|trig|signal|sio|tach)\b/i.test(
        t.label,
      ) &&
      !/\b(vmot|12v|24v|48v|15v|ac\s*hot|ac\s*live|ac\s*in|mains|line|power\s*in|v\+|v_?mot|v_?ext)\b/i.test(t.label)
    ) {
      return true;
    }
    return /\b(gnd|agnd|ground|bus\s+ref)\b/i.test(txt) && !/\b(vmot|12v|24v|48v|15v|ac\s*hot|mains|power\s*in|supply\s*\+)\b/i.test(t.label);
  };

  const findCleanPowerTarget = (re: RegExp): TargetTerminal | undefined =>
    targets.find(
      (t) =>
        !claimedTargetIds.has(t.id) &&
        !isForbiddenPowerTarget(t) &&
        re.test(`${t.label} ${t.sublabel ?? ''}`),
    );

  const isGndIsolated =
    hasIsolation ||
    /\b(isolat|opto|pc817|ssr|solid[- ]state|never share|hot[- ]chassis|floating|galvanic|relay\s+contact|com\s*\/\s*no)\b/i.test(hay);
  const useAgnd = /\bagnd\b|\badc\b/i.test(guideText);

  // 1. Check for Dual ±15VDC / ±12VDC Analog Supply — ALWAYS wire +15V and -15V to TWO SEPARATE target pins!
  if (/(?:±|\+\/-)\s*1[25]\s*v|\+15\s*v.*-15\s*v/i.test(hay)) {
    let tPos = findCleanPowerTarget(/\+\s*1[25]\s*v|v\+|vcc\+/i);
    if (!tPos) {
      tPos = {
        id: 't_ext_p15',
        label: 'Positive Supply (+15VDC)',
        sublabel: 'External dual PSU (+) rail',
        color: '#f43f5e',
        badge: '+15VDC',
      };
      targets.push(tPos);
    }
    claimedTargetIds.add(tPos.id);

    let tNeg = findCleanPowerTarget(/-\s*1[25]\s*v|v-|vee/i);
    if (!tNeg) {
      tNeg = {
        id: 't_ext_m15',
        label: 'Negative Supply (-15VDC)',
        sublabel: 'External dual PSU (-) rail',
        color: '#fb7185',
        badge: '-15VDC',
      };
      targets.push(tNeg);
    }
    claimedTargetIds.add(tNeg.id);

    powerSupplies.push({
      id: 'psu_gen_dual15',
      title: 'External ±15VDC Dual PSU',
      voltage: '+15V / 0V / -15V',
      groundRelation: useAgnd ? 'tied_agnd' : 'tied_gnd',
      groundNote: useAgnd ? 'COM TIED TO PICO AGND (Pin 33)' : 'COM TIED TO PICO GND (Pin 38)',
      terminals: [
        { id: 'com', label: 'COM (0V TIED)', color: '#94a3b8', isGround: true },
        { id: 'vp', label: '+15V', color: '#f43f5e' },
        { id: 'vm', label: '-15V', color: '#fb7185' },
      ],
    });
    powerWires.push(
      { id: 'pw_g_p15', fromSupplyId: 'psu_gen_dual15', fromTerminalId: 'vp', toTargetId: tPos.id, color: '#f43f5e', wireTag: '+15V' },
      { id: 'pw_g_m15', fromSupplyId: 'psu_gen_dual15', fromTerminalId: 'vm', toTargetId: tNeg.id, color: '#fb7185', wireTag: '-15V' },
    );
  } else {
    // 2. Check for External DC Supply (48V, 24VDC, 12VDC, 10–30VDC, VMOT, External 5V)
    const dcScope = `${supplyVoltage} ${guideText}`;
    const dcMatch =
      dcScope.match(/\b(\d+\s*[–-]\s*(?:12|15|18|24|28|30|32|35|36|40|48)\s*v(?:dc)?|(?:9|12|15|18|24|28|30|36|48)\s*vdc|(?:9|12|15|18|24|28|30|36|48)\s*v\s*dc)\b/i) ||
      (!/24\s*vac/i.test(dcScope)
        ? dcScope.match(/\b((?:9|12|15|18|24|28|30|36|48)\s*V)\b/i)
        : null) ||
      (/external\s+5v|5v\s+external|ext\s*5v|5v\s*psu/i.test(hay) ? ['External 5VDC'] : null);

    if (dcMatch) {
      const vLabel = dcMatch[0].toUpperCase().replace(/\s+/g, ' ');
      const isMotor = /vmot|motor|stepper|servo|fan|solenoid|pump|heater|led\s*strip|neopixel/i.test(hay);
      const dcIso = isGndIsolated && !isMotor && !/shared|common\s+gnd|mosfet|irlz44|2n2222/i.test(hay);
      let t = findCleanPowerTarget(/\b(vmot|v_?mot|v_?ext|vin|vcc|12v|24v|48v|9v|15v|power\s*in|supply|coil\s*\+|load\s*v\+|v\+)\b/i);
      if (!t) {
        t = {
          id: 't_ext_dc_in',
          label: isMotor ? `Motor / Load Power (+${vLabel.replace(/EXTERNAL\s*/i, '')})` : `Power Input (+${vLabel.replace(/EXTERNAL\s*/i, '')})`,
          sublabel: dcIso ? 'Isolated external DC supply (+)' : 'External DC supply (+) terminal',
          color: '#f43f5e',
          isolated: dcIso,
          badge: vLabel.replace(/EXTERNAL\s*/i, '').slice(0, 8),
        };
        targets.push(t);
      }
      claimedTargetIds.add(t.id);

      powerSupplies.push({
        id: 'psu_gen_dc',
        title: isMotor ? `External ${vLabel} Load / Motor PSU` : `External ${vLabel} Power Supply`,
        voltage: vLabel,
        groundRelation: dcIso ? 'isolated' : useAgnd ? 'tied_agnd' : 'tied_gnd',
        groundNote: dcIso
          ? 'ISOLATED GND — DO NOT TIE TO PICO!'
          : useAgnd
            ? '0V TIED TO PICO AGND (Pin 33)'
            : '0V TIED TO PICO GND (Pin 38)',
        terminals: dcIso
          ? [
              { id: 'vp', label: `+${vLabel.replace(/EXTERNAL\s*/i, '')}`, color: '#f43f5e' },
              { id: 'vn', label: '0V (ISO)', color: '#fb7185' },
            ]
          : [
              { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
              { id: 'vp', label: `+${vLabel.replace(/EXTERNAL\s*/i, '')}`, color: '#f43f5e' },
            ],
      });
      powerWires.push({
        id: 'pw_g_dc',
        fromSupplyId: 'psu_gen_dc',
        fromTerminalId: 'vp',
        toTargetId: t.id,
        color: '#f43f5e',
        wireTag: vLabel.replace(/EXTERNAL\s*/i, '').slice(0, 10),
      });
    }
  }

  // 3. Check for Isolated AC Mains (120VAC / 240VAC / 24VAC) — CAN COEXIST as a 2nd Supply!
  const acMatch = `${supplyVoltage} ${guideText}`.match(/\b(100[–-]240VAC|120\/240VAC|120VAC|240VAC|230VAC|24VAC)\b/i);
  if (acMatch) {
    const acV = acMatch[0].toUpperCase();
    let tAc = findCleanPowerTarget(/\b(ac\s*hot|ac\s*live|ac\s*in|mains|line|120vac|240vac|24vac|outlet|ssr\s*load)\b/i);
    if (!tAc) {
      tAc = {
        id: 't_ext_ac_in',
        label: acV.includes('24VAC') ? '24VAC Power Input' : `${acV} AC Mains Input`,
        sublabel: 'Isolated AC power feed (L / N)',
        color: '#f43f5e',
        isolated: true,
        badge: acV.slice(0, 8),
      };
      targets.push(tAc);
    }
    claimedTargetIds.add(tAc.id);

    powerSupplies.push({
      id: 'psu_gen_ac',
      title: acV.includes('24VAC') ? 'External 24VAC Transformer' : `External ${acV} AC Mains`,
      voltage: `${acV} (50/60 Hz)`,
      groundRelation: 'isolated',
      groundNote: `ISOLATED ${acV} — DO NOT TIE TO PICO!`,
      terminals: [{ id: 'ac', label: `${acV} L/N`, color: '#f43f5e' }],
    });
    powerWires.push({
      id: 'pw_g_ac',
      fromSupplyId: 'psu_gen_ac',
      fromTerminalId: 'ac',
      toTargetId: tAc.id,
      color: '#f43f5e',
      wireTag: acV,
    });
  }

  return { powerSupplies, powerWires };
}

/**
 * Generalizable schematic builder for ALL 20,000+ regular catalog parts, native decoded PCBs,
 * and arbitrary multi-pin inline ICs / level shifters / transistors / jumper boards.
 */
function buildGenericSchematic(
  title: string,
  pinGuide: ModulePinGuide[],
  activePins: PinBinding[],
  inlineComponents: InlineComponent[],
  supplyVoltage: string = '',
): SchematicGraph {
  const safetyBanners: SafetyBannerItem[] = pinGuide
    .filter((r) => r.pin.startsWith('⚡'))
    .map((r) => ({
      title: r.pin.replace(/^⚡\s*/, ''),
      text: r.target,
    }));

  const contactRows = pinGuide
    .filter((r) => !r.pin.startsWith('📖') && !r.pin.startsWith('🔍') && !r.pin.startsWith('⚡'))
    .slice(0, 12);

  const boxes: IntermediateBox[] = [];
  const targets: TargetTerminal[] = [];
  const picoToBox: PicoToBoxWire[] = [];
  const boxToBox: BoxToBoxWire[] = [];
  const boxToTarget: BoxToTargetWire[] = [];
  const picoToTarget: PicoToTargetWire[] = [];
  const railBridges: RailBridgePart[] = [];

  // Partition inline parts into multi-pin intermediate boxes vs 2-terminal passives
  const multiPinInlines = inlineComponents.filter(isMultiPinInlineType);
  const passiveInlines = inlineComponents.filter((i) => !isMultiPinInlineType(i));

  const guideBlob = contactRows.map((r) => `${r.pin} ${r.target}`).join(' ').toLowerCase();
  const hasIsolation =
    safetyBanners.some((s) => /isol|mains|hot-chassis|never share/i.test(`${s.title} ${s.text}`)) ||
    multiPinInlines.some((i) => i.part_type === 'optocoupler' || /pc817/i.test(i.value));

  // Build Target Terminals for every real pinGuide row
  const rowToTargetId = new Map<ModulePinGuide, string>();
  const rowToBoundGpio = new Map<ModulePinGuide, number | null>();

  contactRows.forEach((row, idx) => {
    const tid = `tgt_${idx}`;
    rowToTargetId.set(row, tid);
    const bound = row.pin_role ? activePins.find((p) => p.role === row.pin_role) : undefined;
    rowToBoundGpio.set(row, bound ? bound.gpio : null);

    const is5v = /5v|vbus/i.test(row.target);
    const isExt = row.category === 'external';
    const isTie = row.category === 'tie';
    const color =
      row.category === 'gpio'
        ? '#38bdf8'
        : row.category === 'power'
          ? is5v
            ? '#f43f5e'
            : '#f59e0b'
          : row.category === 'ground'
            ? '#94a3b8'
            : isTie
              ? '#10b981'
              : isExt
                ? '#f43f5e'
                : '#64748b';

    targets.push({
      id: tid,
      label: row.pin.slice(0, 36),
      sublabel: isExt || row.category === 'optional' ? row.target.slice(0, 42) : undefined,
      color,
      isolated: isExt && hasIsolation,
      badge: isExt ? (hasIsolation ? 'ISOLATED' : 'EXT') : isTie ? 'STRAP' : undefined,
    });
  });

  // Track which passives get placed on wires
  const usedPassives = new Set<string>();
  const handledTargets = new Set<string>();

  // 1. Instantiate generalizable multi-pin intermediate boxes (Optocouplers, Transistors, MOSFETs, Level Shifters, Regulators, Custom ICs)
  multiPinInlines.forEach((inl, idx) => {
    const boxId = `inl_box_${idx}`;
    const lowerVal = `${inl.name} ${inl.value}`.toLowerCase();
    const pt = (inl.part_type || '').toLowerCase();

    // Find matching target row by pin_role or gpio
    const matchedRow =
      contactRows.find(
        (r) =>
          (inl.pin_role && r.pin_role === inl.pin_role) ||
          (inl.gpio != null && rowToBoundGpio.get(r) === inl.gpio),
      ) ?? contactRows.find((r) => r.category === 'gpio');

    const boundGpio = matchedRow ? rowToBoundGpio.get(matchedRow) : inl.gpio;
    const sigPhys = boundGpio != null ? gpioToPhysicalPin(boundGpio) : null;
    const targetId = matchedRow ? rowToTargetId.get(matchedRow) : undefined;

    // Collect passives sharing the same pin_role / gpio for series or bridge placement
    const linkedPassives = passiveInlines.filter(
      (p) =>
        !usedPassives.has(p.id) &&
        ((inl.pin_role && p.pin_role === inl.pin_role) ||
          (boundGpio != null && p.gpio === boundGpio)),
    );
    const seriesForSig: SeriesPart[] = [];
    for (const p of linkedPassives) {
      if (p.placement === 'inline_series' || p.part_type === 'resistor') {
        seriesForSig.push({ label: shortVal(p), partType: 'resistor' });
        usedPassives.add(p.id);
      }
    }

    if (pt === 'optocoupler' || /pc817|ltv-?817/i.test(lowerVal)) {
      boxes.push({
        id: boxId,
        column: 0,
        title: shortVal(inl) || 'PC817 Opto',
        subtitle: '4-Pin DIP · Dot = Pin 1',
        accentColor: '#38bdf8',
        isolated: true,
        isolationLabel: '5 kV',
        leftPins: [
          { id: 'p1', label: '1 · Anode (+)', side: 'left', color: '#38bdf8', dot: true },
          { id: 'p2', label: '2 · Cathode (-)', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'p4', label: '4 · Collector', side: 'right', color: '#f43f5e' },
          { id: 'p3', label: '3 · Emitter', side: 'right', color: '#fb7185' },
        ],
      });
      if (sigPhys != null && boundGpio != null) {
        picoToBox.push(
          {
            id: `w_${boxId}_in`,
            picoPhys: sigPhys,
            picoTag: `GP${boundGpio}`,
            toBoxId: boxId,
            toPinId: 'p1',
            color: '#38bdf8',
            seriesParts: seriesForSig,
          },
          {
            id: `w_${boxId}_gnd`,
            picoPhys: 38,
            picoTag: 'GND',
            toBoxId: boxId,
            toPinId: 'p2',
            color: '#94a3b8',
            dashed: true,
          },
        );
      }
      if (targetId) {
        handledTargets.add(targetId);
        boxToTarget.push({
          id: `bt_${boxId}_out`,
          fromBoxId: boxId,
          fromPinId: 'p4',
          toTargetId: targetId,
          color: '#f43f5e',
        });
      }
    } else if (pt === 'transistor' || /2n2222|bc547|s8050|npn|pnp/i.test(lowerVal)) {
      boxes.push({
        id: boxId,
        column: 0,
        title: shortVal(inl) || 'NPN BJT',
        subtitle: 'TO-92 Low-Side Driver',
        accentColor: '#a78bfa',
        leftPins: [
          { id: 'b', label: 'B (Base)', side: 'left', color: '#38bdf8' },
          { id: 'e', label: 'E (Emitter)', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'c', label: 'C (Collector)', side: 'right', color: '#a78bfa' },
        ],
      });
      if (sigPhys != null && boundGpio != null) {
        picoToBox.push(
          {
            id: `w_${boxId}_b`,
            picoPhys: sigPhys,
            picoTag: `GP${boundGpio}`,
            toBoxId: boxId,
            toPinId: 'b',
            color: '#38bdf8',
            seriesParts: seriesForSig,
          },
          {
            id: `w_${boxId}_e`,
            picoPhys: 38,
            picoTag: 'GND',
            toBoxId: boxId,
            toPinId: 'e',
            color: '#94a3b8',
            dashed: true,
          },
        );
      }
      if (targetId) {
        handledTargets.add(targetId);
        boxToTarget.push({
          id: `bt_${boxId}_c`,
          fromBoxId: boxId,
          fromPinId: 'c',
          toTargetId: targetId,
          color: '#a78bfa',
        });
      }
    } else if (pt === 'mosfet' || /irlz44|2n7000|bs170|fet/i.test(lowerVal)) {
      boxes.push({
        id: boxId,
        column: 0,
        title: shortVal(inl) || 'MOSFET',
        subtitle: 'Logic-Level Switch',
        accentColor: '#a78bfa',
        leftPins: [
          { id: 'g', label: 'G (Gate)', side: 'left', color: '#38bdf8' },
          { id: 's', label: 'S (Source)', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'd', label: 'D (Drain)', side: 'right', color: '#f43f5e' },
        ],
      });
      if (sigPhys != null && boundGpio != null) {
        picoToBox.push(
          {
            id: `w_${boxId}_g`,
            picoPhys: sigPhys,
            picoTag: `GP${boundGpio}`,
            toBoxId: boxId,
            toPinId: 'g',
            color: '#38bdf8',
            seriesParts: seriesForSig,
          },
          {
            id: `w_${boxId}_s`,
            picoPhys: 38,
            picoTag: 'GND',
            toBoxId: boxId,
            toPinId: 's',
            color: '#94a3b8',
            dashed: true,
          },
        );
      }
      if (targetId) {
        handledTargets.add(targetId);
        boxToTarget.push({
          id: `bt_${boxId}_d`,
          fromBoxId: boxId,
          fromPinId: 'd',
          toTargetId: targetId,
          color: '#f43f5e',
        });
      }
    } else if (pt === 'level_shifter' || /bss138|74ahct125|txs0108|shifter/i.test(lowerVal)) {
      const isBuffer = /74ahct125/i.test(lowerVal);
      boxes.push({
        id: boxId,
        column: 0,
        title: shortVal(inl) || 'Level Shifter',
        subtitle: isBuffer ? '3.3V → 5V Buffer' : '3.3V ↔ 5V Bidir',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'lv', label: isBuffer ? '1OE (GND)' : 'LV (3.3V)', side: 'left', color: isBuffer ? '#94a3b8' : '#f59e0b' },
          { id: 'lv1', label: isBuffer ? '1A (3.3V)' : 'LV1 (3.3V)', side: 'left', color: '#38bdf8' },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'hv', label: isBuffer ? 'VCC (5V)' : 'HV (5V)', side: 'right', color: '#f43f5e' },
          { id: 'hv1', label: isBuffer ? '1Y (5V)' : 'HV1 (5V)', side: 'right', color: '#10b981' },
        ],
      });
      picoToBox.push(
        {
          id: `w_${boxId}_lv`,
          picoPhys: isBuffer ? 38 : 36,
          picoTag: isBuffer ? 'GND' : '3V3',
          toBoxId: boxId,
          toPinId: 'lv',
          color: isBuffer ? '#94a3b8' : '#f59e0b',
          dashed: isBuffer,
        },
        {
          id: `w_${boxId}_gnd`,
          picoPhys: 38,
          picoTag: 'GND',
          toBoxId: boxId,
          toPinId: 'gnd',
          color: '#94a3b8',
          dashed: true,
        },
      );
      if (sigPhys != null && boundGpio != null) {
        picoToBox.push({
          id: `w_${boxId}_sig`,
          picoPhys: sigPhys,
          picoTag: `GP${boundGpio}`,
          toBoxId: boxId,
          toPinId: 'lv1',
          color: '#38bdf8',
          seriesParts: seriesForSig,
        });
      }
      if (targetId) {
        handledTargets.add(targetId);
        boxToTarget.push({
          id: `bt_${boxId}_hv1`,
          fromBoxId: boxId,
          fromPinId: 'hv1',
          toTargetId: targetId,
          color: '#10b981',
        });
      }
      const pwr5vRow = contactRows.find((r) => r.category === 'power' && /5v|vbus/i.test(r.target));
      if (pwr5vRow) {
        const p5Tid = rowToTargetId.get(pwr5vRow);
        if (p5Tid) {
          boxToTarget.push({
            id: `bt_${boxId}_hv`,
            fromBoxId: boxId,
            fromPinId: 'hv',
            toTargetId: p5Tid,
            color: '#f43f5e',
          });
        }
      }
    } else {
      // Generalizable multi-pin IC / jumper board box
      boxes.push({
        id: boxId,
        column: 0,
        title: shortVal(inl) || inl.name.slice(0, 18),
        subtitle: inl.part_type || 'Inline IC / Board',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'in', label: 'IN (Pico)', side: 'left', color: '#38bdf8', dot: true },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'out', label: 'OUT (Target)', side: 'right', color: '#10b981' },
        ],
      });
      if (sigPhys != null && boundGpio != null) {
        picoToBox.push({
          id: `w_${boxId}_in`,
          picoPhys: sigPhys,
          picoTag: `GP${boundGpio}`,
          toBoxId: boxId,
          toPinId: 'in',
          color: '#38bdf8',
          seriesParts: seriesForSig,
        });
      }
      picoToBox.push({
        id: `w_${boxId}_gnd`,
        picoPhys: 38,
        picoTag: 'GND',
        toBoxId: boxId,
        toPinId: 'gnd',
        color: '#94a3b8',
        dashed: true,
      });
      if (targetId) {
        handledTargets.add(targetId);
        boxToTarget.push({
          id: `bt_${boxId}_out`,
          fromBoxId: boxId,
          fromPinId: 'out',
          toTargetId: targetId,
          color: '#10b981',
        });
      }
    }
  });

  // 2. Wire remaining direct Pico-to-Target contacts (including real wires for Tie straps & passives!)
  const wireByTargetId = new Map<string, string>();
  let firstGndWireId: string | undefined;
  let firstAgndWireId: string | undefined;
  let first3v3WireId: string | undefined;

  contactRows.forEach((row) => {
    const tid = rowToTargetId.get(row)!;
    if (handledTargets.has(tid)) return;

    const lowerTarget = row.target.toLowerCase();
    const is5v = lowerTarget.includes('5v') || lowerTarget.includes('vbus');
    const isAgnd = lowerTarget.includes('agnd');
    const boundGpio = rowToBoundGpio.get(row) ?? null;

    let srcPhys: number | null = null;
    let srcTag = '';
    let color = '#64748b';
    let dashed = false;

    if (row.category === 'gpio' && boundGpio != null) {
      srcPhys = gpioToPhysicalPin(boundGpio);
      srcTag = `GP${boundGpio}`;
      color = '#38bdf8';
    } else if (row.category === 'power') {
      srcPhys = is5v ? 40 : 36;
      srcTag = is5v ? '5V' : '3V3';
      color = is5v ? '#f43f5e' : '#f59e0b';
    } else if (row.category === 'ground') {
      srcPhys = isAgnd ? 33 : 38;
      srcTag = isAgnd ? 'AGND' : 'GND';
      color = '#94a3b8';
      dashed = true;
    } else if (row.category === 'tie') {
      if (lowerTarget.includes('3v3') || lowerTarget.includes('3.3v') || lowerTarget.includes('vcc')) {
        srcPhys = 36;
        srcTag = '3V3';
        color = '#f59e0b';
        dashed = true;
      } else if (lowerTarget.includes('gnd')) {
        srcPhys = 38;
        srcTag = 'GND';
        color = '#94a3b8';
        dashed = true;
      }
    }

    if (srcPhys == null) return;

    const wid = `pt_${tid}`;
    wireByTargetId.set(tid, wid);
    if (srcPhys === 38 && !firstGndWireId) firstGndWireId = wid;
    if (srcPhys === 33 && !firstAgndWireId) firstAgndWireId = wid;
    if (srcPhys === 36 && !first3v3WireId) first3v3WireId = wid;

    const matchedPassives = passiveInlines.filter((p) => {
      if (usedPassives.has(p.id)) return false;
      const roleHit =
        (row.pin_role && p.pin_role === row.pin_role) ||
        (boundGpio != null && p.gpio === boundGpio);
      const pwrHit =
        row.category === 'power' &&
        p.pin_role === 'power' &&
        p.placement === 'decoupling';
      return Boolean(roleHit || pwrHit);
    });

    const seriesParts: SeriesPart[] = [];
    const dividers = matchedPassives.filter((p) => p.placement === 'voltage_divider');
    const others = matchedPassives.filter((p) => p.placement !== 'voltage_divider');

    if (dividers.length >= 2) {
      seriesParts.push({ label: shortVal(dividers[0]), partType: 'resistor' });
      usedPassives.add(dividers[0].id);
      const railPhys = guideBlob.includes('agnd') ? 33 : 38;
      railBridges.push({
        id: `br_${wid}_div`,
        label: shortVal(dividers[1]),
        partType: 'resistor',
        fromWireId: wid,
        toRailPhys: railPhys,
        toRailTag: railPhys === 33 ? 'AGND' : 'GND',
        toWireId: railPhys === 33 ? firstAgndWireId : firstGndWireId,
        sideOfSeries: 'pico',
      });
      usedPassives.add(dividers[1].id);
    } else if (dividers.length === 1) {
      const d = dividers[0];
      const railPhys = guideBlob.includes('agnd') ? 33 : 38;
      railBridges.push({
        id: `br_${wid}_div1`,
        label: shortVal(d),
        partType: 'resistor',
        fromWireId: wid,
        toRailPhys: railPhys,
        toRailTag: railPhys === 33 ? 'AGND' : 'GND',
        toWireId: railPhys === 33 ? firstAgndWireId : firstGndWireId,
      });
      usedPassives.add(d.id);
    }

    let bridgeSlot = dividers.length > 0 ? 1 : 0;
    for (const p of others) {
      if (p.placement === 'pull_up') {
        railBridges.push({
          id: `br_${wid}_${p.id}`,
          label: shortVal(p),
          partType: 'resistor',
          fromWireId: wid,
          toRailPhys: 36,
          toRailTag: '3V3',
          toWireId: first3v3WireId,
          slot: bridgeSlot++,
        });
      } else if (p.placement === 'pull_down' || p.placement === 'decoupling') {
        const railPhys = isAgnd ? 33 : 38;
        railBridges.push({
          id: `br_${wid}_${p.id}`,
          label: shortVal(p),
          partType: p.part_type === 'capacitor' ? 'capacitor' : 'resistor',
          fromWireId: wid,
          toRailPhys: railPhys,
          toRailTag: railPhys === 33 ? 'AGND' : 'GND',
          toWireId: railPhys === 33 ? firstAgndWireId : firstGndWireId,
          slot: bridgeSlot++,
        });
      } else {
        seriesParts.push({
          label: shortVal(p),
          partType: p.part_type === 'capacitor' ? 'capacitor' : p.part_type === 'diode' ? 'diode' : 'resistor',
        });
      }
      usedPassives.add(p.id);
    }

    // Fallback: parse "via 220 Ω" from text if no explicit passive matched
    if (seriesParts.length === 0) {
      const m = row.target.match(/\bvia\s+([^,()]+)/i);
      if (m) {
        seriesParts.push({ label: m[1].trim().slice(0, 12), partType: 'resistor' });
      }
    }

    picoToTarget.push({
      id: wid,
      picoPhys: srcPhys,
      picoTag: srcTag,
      toTargetId: tid,
      color,
      dashed,
      seriesParts,
    });
  });

  // Backfill toWireId on railBridges created before the GND/3V3 row was visited
  for (const br of railBridges) {
    if (!br.toWireId) {
      if (br.toRailPhys === 38 && firstGndWireId) br.toWireId = firstGndWireId;
      else if (br.toRailPhys === 33 && firstAgndWireId) br.toWireId = firstAgndWireId;
      else if (br.toRailPhys === 36 && first3v3WireId) br.toWireId = first3v3WireId;
    }
  }

  const { powerSupplies, powerWires } = detectGenericPowerSupplies(
    title,
    supplyVoltage,
    pinGuide,
    targets,
    hasIsolation,
  );

  return {
    targetTitle: cleanTargetTitle(title),
    targetSubtitle: boxes.length > 0 ? 'Target Hardware Module' : 'Module / Board Pinout',
    hasTwoStages: false,
    hasIsolation,
    safetyBanners,
    boxes,
    targets,
    picoToBox,
    boxToBox,
    boxToTarget,
    picoToTarget,
    railBridges,
    powerSupplies,
    powerWires,
  };
}

function buildSpecializedBusSchematic(
  title: string,
  pinGuide: ModulePinGuide[],
  activePins: PinBinding[],
  inlineComponents: InlineComponent[],
  supplyVoltage: string = '',
): SchematicGraph | null {
  const hay = `${title} ${supplyVoltage} ${inlineComponents.map((i) => `${i.catalog_id ?? ''} ${i.name} ${i.value}`).join(' ')}`.toLowerCase();
  const safetyBanners: SafetyBannerItem[] = pinGuide
    .filter((r) => r.pin.startsWith('⚡'))
    .map((r) => ({ title: r.pin.replace(/^⚡\s*/, ''), text: r.target }));

  // 1. RS-485 / Modbus RTU / DMX512 over RJ45 (2-Stage: Pico -> SP3485 -> 120 Ω -> RJ45 8P8C -> Target!)
  const hasSp3485 = inlineComponents.some((i) => /sp3485|max3485|max485/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`));
  if (hasSp3485 || (activePins.some((p) => p.mode === 'uart_tx') && /rs-?485|modbus|dmx512/i.test(hay))) {
    const tx = resolveGpioPhys(activePins, ['tx'], 0);
    const rxPin = activePins.find((p) => p.role === 'rx' || p.mode === 'uart_rx');
    const rxPhys = rxPin ? gpioToPhysicalPin(rxPin.gpio) : null;
    const dePin = activePins.find((p) => p.role === 'de_re' || p.role === 'de');
    const dePhys = dePin ? gpioToPhysicalPin(dePin.gpio) : 4;

    // Vendor-specific RJ45 pin labels
    let pinALabel = 'Pin 4 · A (D+)';
    let pinBLabel = 'Pin 5 · B (D-)';
    let pinGLabel = 'Pins 7/8 · GND';
    let rjSub = 'Cat5/Cat6 · Verify Pinout';
    if (hay.includes('renogy')) {
      pinALabel = 'Pin 3/4 · A+';
      pinBLabel = 'Pin 1/2 · B-';
      pinGLabel = 'Pin 5/6 · GND';
      rjSub = 'Renogy · Pin 7/8=+12V NC!';
    } else if (hay.includes('epever')) {
      pinALabel = 'Pin 5/6 · A+';
      pinBLabel = 'Pin 3/4 · B-';
      pinGLabel = 'Pin 7/8 · GND';
      rjSub = 'EPEVER · Pin 1/2=+5V NC!';
    } else if (hay.includes('pylontech')) {
      pinALabel = 'Pin 7 · A+';
      pinBLabel = 'Pin 8 · B-';
      pinGLabel = 'Pin 6 · GND';
      rjSub = 'Pylontech RS-485 Port';
    } else if (hay.includes('dmx512')) {
      pinALabel = 'Pin 1 · Data 1+';
      pinBLabel = 'Pin 2 · Data 1-';
      pinGLabel = 'Pins 7/8 · GND';
      rjSub = 'ANSI E1.27-2 DMX512';
    }

    const spLeft: SchematicPin[] = [
      { id: 'di', label: 'DI (TX)', side: 'left', color: '#38bdf8' },
      ...(rxPhys != null ? [{ id: 'ro', label: 'RO (RX)', side: 'left' as const, color: '#10b981' }] : []),
      { id: 'de', label: 'DE + /RE', side: 'left', color: '#a78bfa' },
      { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
      { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
    ];

    const boxes: IntermediateBox[] = [
      {
        id: 'bus_sp3485',
        column: 0,
        title: 'SP3485 (3.3V)',
        subtitle: 'RS-485 Transceiver',
        accentColor: '#38bdf8',
        leftPins: spLeft,
        rightPins: [
          { id: 'a', label: 'A (D+)', side: 'right', color: '#f59e0b' },
          { id: 'b', label: 'B (D-)', side: 'right', color: '#38bdf8' },
          { id: 'rgnd', label: 'GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 48 },
      },
      {
        id: 'bus_rj45',
        column: 1,
        title: 'RJ45 8P8C Breakout',
        subtitle: rjSub,
        accentColor: '#f59e0b',
        leftPins: [
          { id: 'pa', label: pinALabel, side: 'left', color: '#f59e0b' },
          { id: 'pb', label: pinBLabel, side: 'left', color: '#38bdf8' },
          { id: 'pg', label: pinGLabel, side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'oa', label: 'Bus A (D+)', side: 'right', color: '#f59e0b' },
          { id: 'ob', label: 'Bus B (D-)', side: 'right', color: '#38bdf8' },
          { id: 'og', label: 'Bus GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 48 },
      },
    ];

    const picoToBox: PicoToBoxWire[] = [
      { id: 'w_s_tx', picoPhys: tx.phys, picoTag: `GP${tx.gpio}`, toBoxId: 'bus_sp3485', toPinId: 'di', color: '#38bdf8' },
      ...(rxPhys != null && rxPin ? [{ id: 'w_s_rx', picoPhys: rxPhys, picoTag: `GP${rxPin.gpio}`, toBoxId: 'bus_sp3485', toPinId: 'ro', color: '#10b981' }] : []),
      { id: 'w_s_de', picoPhys: dePhys ?? 4, picoTag: dePin ? `GP${dePin.gpio}` : 'GP2', toBoxId: 'bus_sp3485', toPinId: 'de', color: '#a78bfa' },
      { id: 'w_s_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'bus_sp3485', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_s_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'bus_sp3485', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    ];

    const boxToBox: BoxToBoxWire[] = [
      { id: 'bb_s_a', fromBoxId: 'bus_sp3485', fromPinId: 'a', toBoxId: 'bus_rj45', toPinId: 'pa', color: '#f59e0b' },
      { id: 'bb_s_b', fromBoxId: 'bus_sp3485', fromPinId: 'b', toBoxId: 'bus_rj45', toPinId: 'pb', color: '#38bdf8' },
      { id: 'bb_s_g', fromBoxId: 'bus_sp3485', fromPinId: 'rgnd', toBoxId: 'bus_rj45', toPinId: 'pg', color: '#94a3b8', dashed: true },
    ];

    const targets: TargetTerminal[] = [
      { id: 't_s_a', label: hay.includes('dmx512') ? 'DMX512 Data 1+ (Hot)' : 'RS-485 Data A (D+)', sublabel: hay.includes('dmx512') ? '250 kbps 8N2' : 'Modbus RTU differential (+)', color: '#f59e0b', badge: hay.includes('dmx512') ? 'DMX512' : 'MODBUS', alignBoxId: 'bus_rj45', alignPinId: 'oa' },
      { id: 't_s_b', label: hay.includes('dmx512') ? 'DMX512 Data 1- (Cold)' : 'RS-485 Data B (D-)', sublabel: 'Twisted pair w/ 120 Ω term', color: '#38bdf8', badge: hay.includes('dmx512') ? 'DMX512' : 'MODBUS', alignBoxId: 'bus_rj45', alignPinId: 'ob' },
      { id: 't_s_g', label: 'Bus Reference GND', sublabel: 'External power stays off Pico!', color: '#94a3b8', alignBoxId: 'bus_rj45', alignPinId: 'og' },
    ];

    const rs485PowerSupplies: ExternalPowerSupply[] = [];
    const rs485PowerWires: PowerWire[] = [];
    if (/omron|e5cc|e5cn|e5dc|100[–-]240vac|120vac|240vac|mains|inverter|wallbox|eastron|sdm/i.test(hay)) {
      targets.push({
        id: 't_s_ac',
        label: 'AC Mains Power Input',
        sublabel: '100–240VAC Panel Feed (Isolated)',
        color: '#f43f5e',
        isolated: true,
        badge: 'AC MAINS',
      });
      rs485PowerSupplies.push({
        id: 'psu_485_ac',
        title: 'Equipment AC Panel / Mains Supply',
        voltage: '100–240VAC (Isolated)',
        groundRelation: 'isolated',
        groundNote: 'ISOLATED FROM RS-485 — DO NOT TIE TO PICO!',
        terminals: [{ id: 'ac', label: '100–240VAC L/N', color: '#f43f5e' }],
      });
      rs485PowerWires.push({
        id: 'pw_485_ac',
        fromSupplyId: 'psu_485_ac',
        fromTerminalId: 'ac',
        toTargetId: 't_s_ac',
        color: '#f43f5e',
        dashed: true,
        wireTag: 'AC ISO',
      });
    } else if (/renogy|epever|pylontech|12v|24v|48v|battery|solar|weather|soil/i.test(hay)) {
      targets.push({
        id: 't_s_dc',
        label: 'Equipment Power Input (+V)',
        sublabel: '12V–24VDC Supply (Never on Pico!)',
        color: '#f43f5e',
        badge: '12–24VDC',
      });
      rs485PowerSupplies.push({
        id: 'psu_485_dc',
        title: 'External 12V–24VDC Sensor / Device PSU',
        voltage: '12V–24VDC',
        groundRelation: 'shield_only',
        groundNote: 'REF GND ONLY — KEEP +12V/24V OFF PICO!',
        terminals: [
          { id: 'gnd', label: '0V Ref', color: '#94a3b8', isGround: true },
          { id: 'vp', label: '+12V / +24V', color: '#f43f5e' },
        ],
      });
      rs485PowerWires.push({
        id: 'pw_485_dc',
        fromSupplyId: 'psu_485_dc',
        fromTerminalId: 'vp',
        toTargetId: 't_s_dc',
        color: '#f43f5e',
        dashed: true,
        wireTag: 'Ext +V',
      });
    }

    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: hay.includes('dmx512') ? 'DMX512 Fixture Chain' : 'RS-485 / Modbus RTU Equipment',
      hasTwoStages: true,
      hasIsolation: false,
      safetyBanners,
      boxes,
      targets,
      picoToBox,
      boxToBox,
      boxToTarget: [
        { id: 'bt_s_a', fromBoxId: 'bus_rj45', fromPinId: 'oa', toTargetId: 't_s_a', color: '#f59e0b' },
        { id: 'bt_s_b', fromBoxId: 'bus_rj45', fromPinId: 'ob', toTargetId: 't_s_b', color: '#38bdf8' },
        { id: 'bt_s_g', fromBoxId: 'bus_rj45', fromPinId: 'og', toTargetId: 't_s_g', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [],
      busBridges: [
        { id: 'bbr_s_120', label: '120 Ω', partType: 'resistor', fromWireId: 'bb_s_a', toWireId: 'bb_s_b' },
      ],
      powerSupplies: rs485PowerSupplies,
      powerWires: rs485PowerWires,
    };
  }

  // 2. RJ11 / RJ12 Modular Weather Sensors (Davis 6410, Davis 6463, SparkFun, Fine Offset/Misol)
  const hasRj11 = inlineComponents.some((i) => /rj11|rj12/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`));
  if (hasRj11 && activePins.some((p) => p.mode === 'pulse_counter')) {
    const isRain = /rain|6463|7852|bucket/i.test(hay);
    const isDavis = /davis/i.test(hay);
    if (isRain) {
      const rain = resolveGpioPhys(activePins, ['rain_tip', 'monitor_rain', 'speed'], 15);
      return {
        targetTitle: cleanTargetTitle(title),
        targetSubtitle: 'Tipping-Bucket Rain Sensor',
        hasTwoStages: false,
        hasIsolation: false,
        safetyBanners,
        boxes: [{
          id: 'g_rj11_rain',
          column: 0,
          title: 'RJ11/RJ12 Breakout',
          subtitle: '6P6C · 0.01 in/tip',
          accentColor: '#10b981',
          leftPins: [
            { id: 'tip', label: 'Pin 3 · Tip IRQ', side: 'left', color: '#10b981' },
            { id: 'gnd', label: 'Pin 2/4 · GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'red', label: 'Red (Reed A)', side: 'right', color: '#10b981' },
            { id: 'gy', label: 'Grn+Yel (Reed B)', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 54 },
        }],
        targets: [
          { id: 't_gr_a', label: 'Rain Reed Switch A', sublabel: 'Momentary closure on tip', color: '#10b981', badge: 'PULSE', alignBoxId: 'g_rj11_rain', alignPinId: 'red' },
          { id: 't_gr_b', label: 'Rain Reed Switch B', sublabel: 'Dry-contact return', color: '#94a3b8', alignBoxId: 'g_rj11_rain', alignPinId: 'gy' },
        ],
        picoToBox: [
          { id: 'w_gr_tip', picoPhys: rain.phys, picoTag: `GP${rain.gpio}`, toBoxId: 'g_rj11_rain', toPinId: 'tip', color: '#10b981' },
          { id: 'w_gr_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_rj11_rain', toPinId: 'gnd', color: '#94a3b8', dashed: true },
        ],
        boxToBox: [],
        boxToTarget: [
          { id: 'bt_gr_a', fromBoxId: 'g_rj11_rain', fromPinId: 'red', toTargetId: 't_gr_a', color: '#10b981' },
          { id: 'bt_gr_b', fromBoxId: 'g_rj11_rain', fromPinId: 'gy', toTargetId: 't_gr_b', color: '#94a3b8', dashed: true },
        ],
        picoToTarget: [],
        railBridges: [
          { id: 'br_gr_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_gr_tip', toRailPhys: 38, toRailTag: 'GND', toWireId: 'w_gr_gnd' },
        ],
        powerSupplies: [],
        powerWires: [],
      };
    }

    const spd = resolveGpioPhys(activePins, ['speed'], 14);
    const vane = resolveGpioPhys(activePins, ['vane'], 26);
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: 'Outdoor Wind Speed & Direction',
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners,
      boxes: [{
        id: 'g_rj11_wind',
        column: 0,
        title: 'RJ11/RJ12 Breakout',
        subtitle: isDavis ? '6P6C · Davis Wire Colors' : '6P6C Modular Breakout',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'vref', label: 'Pin 6 · +V Ref', side: 'left', color: '#f59e0b' },
          { id: 'spd', label: 'Pin 4 · Speed', side: 'left', color: '#38bdf8' },
          { id: 'gnd', label: 'Pin 3 · GND', side: 'left', color: '#94a3b8' },
          { id: 'vane', label: 'Pin 5 · Vane', side: 'left', color: '#10b981' },
        ],
        rightPins: [
          { id: 'c_yel', label: isDavis ? 'Yellow (+3.3V)' : 'Divider +3V3', side: 'right', color: '#f59e0b' },
          { id: 'c_blk', label: isDavis ? 'Black (Reed)' : 'Speed Reed', side: 'right', color: '#38bdf8' },
          { id: 'c_red', label: isDavis ? 'Red (Common)' : 'Common GND', side: 'right', color: '#94a3b8' },
          { id: 'c_grn', label: isDavis ? 'Green (Wiper)' : 'Vane Analog', side: 'right', color: '#10b981' },
        ],
        rowGaps: { 0: 52, 1: 52, 2: 28 },
      }],
      targets: [
        { id: 't_gw_v', label: 'Wind Vane +3.3V Ref', sublabel: isDavis ? '20 kΩ pot excitation' : 'Upper divider ref', color: '#f59e0b', alignBoxId: 'g_rj11_wind', alignPinId: 'c_yel' },
        { id: 't_gw_s', label: 'Wind Speed Reed SW', sublabel: isDavis ? '1 Hz = 2.25 mph' : '1 Hz = 1.492 mph', color: '#38bdf8', badge: 'PULSE', alignBoxId: 'g_rj11_wind', alignPinId: 'c_blk' },
        { id: 't_gw_g', label: 'Common Ground', sublabel: 'Shared reed + vane return', color: '#94a3b8', alignBoxId: 'g_rj11_wind', alignPinId: 'c_red' },
        { id: 't_gw_d', label: 'Wind Vane Wiper (ADC)', sublabel: '0–3.3V → 0–360° compass', color: '#10b981', badge: 'ADC', alignBoxId: 'g_rj11_wind', alignPinId: 'c_grn' },
      ],
      picoToBox: [
        { id: 'w_gw_3v3', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_rj11_wind', toPinId: 'vref', color: '#f59e0b' },
        { id: 'w_gw_spd', picoPhys: spd.phys, picoTag: `GP${spd.gpio}`, toBoxId: 'g_rj11_wind', toPinId: 'spd', color: '#38bdf8' },
        { id: 'w_gw_gnd', picoPhys: 33, picoTag: 'AGND', toBoxId: 'g_rj11_wind', toPinId: 'gnd', color: '#94a3b8', dashed: true },
        { id: 'w_gw_vane', picoPhys: vane.phys, picoTag: `GP${vane.gpio}`, toBoxId: 'g_rj11_wind', toPinId: 'vane', color: '#10b981' },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_gw_v', fromBoxId: 'g_rj11_wind', fromPinId: 'c_yel', toTargetId: 't_gw_v', color: '#f59e0b' },
        { id: 'bt_gw_s', fromBoxId: 'g_rj11_wind', fromPinId: 'c_blk', toTargetId: 't_gw_s', color: '#38bdf8' },
        { id: 'bt_gw_g', fromBoxId: 'g_rj11_wind', fromPinId: 'c_red', toTargetId: 't_gw_g', color: '#94a3b8', dashed: true },
        { id: 'bt_gw_d', fromBoxId: 'g_rj11_wind', fromPinId: 'c_grn', toTargetId: 't_gw_d', color: '#10b981' },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_gw_pu', label: '10 kΩ', partType: 'resistor', fromWireId: isDavis ? 'w_gw_spd' : 'w_gw_vane', toRailPhys: 36, toRailTag: '3V3', toWireId: 'w_gw_3v3' },
        { id: 'br_gw_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_gw_spd', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_gw_gnd' },
      ],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 3. Sub-GHz SPI Radio Receiver (RFM69HCW / CC1101 — all 131 rtl_433 weather stations!)
  if (inlineComponents.some((i) => /rfm69|cc1101/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))) {
    const freqMatch = title.match(/\b(315|433(?:\.92)?|868|915)(?:\/\d+)*\s*MHz/i);
    const freqTag = freqMatch ? freqMatch[0] : '433/915 MHz';
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: 'Wireless Outdoor Weather Sensor',
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners,
      boxes: [{
        id: 'g_rfm',
        column: 0,
        title: 'RFM69 / CC1101 SPI',
        subtitle: 'Strictly 3.3V · Sub-GHz',
        accentColor: '#38bdf8',
        isolated: true,
        isolationLabel: 'RF',
        leftPins: [
          { id: 'vcc', label: 'VCC (3.3V)', side: 'left', color: '#f59e0b' },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
          { id: 'sck', label: 'SCK', side: 'left', color: '#38bdf8' },
          { id: 'mosi', label: 'MOSI', side: 'left', color: '#38bdf8' },
          { id: 'miso', label: 'MISO', side: 'left', color: '#10b981' },
          { id: 'cs', label: 'CS', side: 'left', color: '#a78bfa' },
        ],
        rightPins: [{ id: 'ant', label: 'Wire Antenna', side: 'right', color: '#f59e0b' }],
      }],
      targets: [{
        id: 't_grf_wx',
        label: 'Wireless Weather Array',
        sublabel: `Decoded via ${freqTag} RF packets`,
        color: '#f59e0b',
        badge: 'RF',
        alignBoxId: 'g_rfm',
        alignPinId: 'ant',
      }],
      picoToBox: [
        { id: 'w_grf_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_rfm', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_grf_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_rfm', toPinId: 'gnd', color: '#94a3b8', dashed: true },
        { id: 'w_grf_sck', picoPhys: 24, picoTag: 'GP18', toBoxId: 'g_rfm', toPinId: 'sck', color: '#38bdf8' },
        { id: 'w_grf_mosi', picoPhys: 25, picoTag: 'GP19', toBoxId: 'g_rfm', toPinId: 'mosi', color: '#38bdf8' },
        { id: 'w_grf_miso', picoPhys: 21, picoTag: 'GP16', toBoxId: 'g_rfm', toPinId: 'miso', color: '#10b981' },
        { id: 'w_grf_cs', picoPhys: 22, picoTag: 'GP17', toBoxId: 'g_rfm', toPinId: 'cs', color: '#a78bfa' },
      ],
      boxToBox: [],
      boxToTarget: [{
        id: 'bt_grf_link',
        fromBoxId: 'g_rfm',
        fromPinId: 'ant',
        toTargetId: 't_grf_wx',
        color: '#f59e0b',
        dashed: true,
        wireTag: freqTag.slice(0, 10),
      }],
      picoToTarget: [],
      railBridges: [],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 4. Differential I2C over RJ45 (QwiicBus PCA9615)
  if (inlineComponents.some((i) => /pca9615|qwiicbus/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))) {
    const sda = resolveGpioPhys(activePins, ['sda'], 4);
    const scl = resolveGpioPhys(activePins, ['scl'], 5);
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: 'Remote I2C Bus (Up to 100 ft)',
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners,
      boxes: [{
        id: 'g_qwiicbus',
        column: 0,
        title: 'QwiicBus PCA9615',
        subtitle: 'Diff-I2C over Cat5 RJ45',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'vcc', label: '3V3', side: 'left', color: '#f59e0b' },
          { id: 'sda', label: 'SDA', side: 'left', color: '#38bdf8' },
          { id: 'scl', label: 'SCL', side: 'left', color: '#10b981' },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'dsda', label: 'RJ45 P1/2 DSDA±', side: 'right', color: '#38bdf8' },
          { id: 'dscl', label: 'RJ45 P3/6 DSCL±', side: 'right', color: '#10b981' },
          { id: 'pwr', label: 'RJ45 P4-5/7-8', side: 'right', color: '#f59e0b' },
        ],
      }],
      targets: [
        { id: 't_qb_sda', label: 'Remote PCA9615 DSDA±', sublabel: 'Straight Cat5e/Cat6 cable', color: '#38bdf8', badge: 'RJ45', alignBoxId: 'g_qwiicbus', alignPinId: 'dsda' },
        { id: 't_qb_scl', label: 'Remote PCA9615 DSCL±', sublabel: 'Differential twisted pair', color: '#10b981', badge: 'RJ45', alignBoxId: 'g_qwiicbus', alignPinId: 'dscl' },
        { id: 't_qb_pwr', label: 'Remote 3.3V / GND', sublabel: 'NEVER plug into Ethernet!', color: '#f59e0b', alignBoxId: 'g_qwiicbus', alignPinId: 'pwr' },
      ],
      picoToBox: [
        { id: 'w_qb_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_qwiicbus', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_qb_sda', picoPhys: sda.phys, picoTag: `GP${sda.gpio}`, toBoxId: 'g_qwiicbus', toPinId: 'sda', color: '#38bdf8' },
        { id: 'w_qb_scl', picoPhys: scl.phys, picoTag: `GP${scl.gpio}`, toBoxId: 'g_qwiicbus', toPinId: 'scl', color: '#10b981' },
        { id: 'w_qb_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_qwiicbus', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_qb_sda', fromBoxId: 'g_qwiicbus', fromPinId: 'dsda', toTargetId: 't_qb_sda', color: '#38bdf8', wireTag: '100 ft' },
        { id: 'bt_qb_scl', fromBoxId: 'g_qwiicbus', fromPinId: 'dscl', toTargetId: 't_qb_scl', color: '#10b981' },
        { id: 'bt_qb_pwr', fromBoxId: 'g_qwiicbus', fromPinId: 'pwr', toTargetId: 't_qb_pwr', color: '#f59e0b' },
      ],
      picoToTarget: [],
      railBridges: [],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 5. MCP2515 CAN Bus over RJ45 (CiA 303-1 — 2-stage with 120 Ω termination!)
  if (inlineComponents.some((i) => /mcp2515/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))) {
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: 'CANopen / Solar BMS RJ45 Bus',
      hasTwoStages: true,
      hasIsolation: false,
      safetyBanners,
      boxes: [
        {
          id: 'g_mcp',
          column: 0,
          title: 'MCP2515 CAN',
          subtitle: '3.3V SPI + SN65HVD230',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'sck', label: 'SCK', side: 'left', color: '#38bdf8' },
            { id: 'mosi', label: 'MOSI', side: 'left', color: '#38bdf8' },
            { id: 'miso', label: 'MISO', side: 'left', color: '#10b981' },
            { id: 'cs', label: 'CS', side: 'left', color: '#a78bfa' },
            { id: 'vcc', label: '3V3 / GND', side: 'left', color: '#f59e0b' },
          ],
          rightPins: [
            { id: 'ch', label: 'CAN_H', side: 'right', color: '#f59e0b' },
            { id: 'cl', label: 'CAN_L', side: 'right', color: '#38bdf8' },
            { id: 'cg', label: 'GND', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 48 },
        },
        {
          id: 'g_can_rj45',
          column: 1,
          title: 'RJ45 (CiA 303-1)',
          subtitle: 'Victron/BMS: Check P4/P5',
          accentColor: '#f59e0b',
          leftPins: [
            { id: 'p1', label: 'Pin 1 · CAN_H', side: 'left', color: '#f59e0b' },
            { id: 'p2', label: 'Pin 2 · CAN_L', side: 'left', color: '#38bdf8' },
            { id: 'p37', label: 'Pin 3/7 · GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'oh', label: 'CAN_H Bus', side: 'right', color: '#f59e0b' },
            { id: 'ol', label: 'CAN_L Bus', side: 'right', color: '#38bdf8' },
            { id: 'og', label: 'CAN_GND', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 48 },
        },
      ],
      targets: [
        { id: 't_can_h', label: 'CAN_H Differential', sublabel: '250/500 kbps CAN 2.0B', color: '#f59e0b', badge: 'CAN', alignBoxId: 'g_can_rj45', alignPinId: 'oh' },
        { id: 't_can_l', label: 'CAN_L Differential', sublabel: '120 Ω bus termination', color: '#38bdf8', badge: 'CAN', alignBoxId: 'g_can_rj45', alignPinId: 'ol' },
        { id: 't_can_g', label: 'CAN Common GND', sublabel: 'Shield / reference', color: '#94a3b8', alignBoxId: 'g_can_rj45', alignPinId: 'og' },
      ],
      picoToBox: [
        { id: 'w_c_sck', picoPhys: 24, picoTag: 'GP18', toBoxId: 'g_mcp', toPinId: 'sck', color: '#38bdf8' },
        { id: 'w_c_mosi', picoPhys: 25, picoTag: 'GP19', toBoxId: 'g_mcp', toPinId: 'mosi', color: '#38bdf8' },
        { id: 'w_c_miso', picoPhys: 21, picoTag: 'GP16', toBoxId: 'g_mcp', toPinId: 'miso', color: '#10b981' },
        { id: 'w_c_cs', picoPhys: 22, picoTag: 'GP17', toBoxId: 'g_mcp', toPinId: 'cs', color: '#a78bfa' },
        { id: 'w_c_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_mcp', toPinId: 'vcc', color: '#f59e0b' },
      ],
      boxToBox: [
        { id: 'bb_can_h', fromBoxId: 'g_mcp', fromPinId: 'ch', toBoxId: 'g_can_rj45', toPinId: 'p1', color: '#f59e0b' },
        { id: 'bb_can_l', fromBoxId: 'g_mcp', fromPinId: 'cl', toBoxId: 'g_can_rj45', toPinId: 'p2', color: '#38bdf8' },
        { id: 'bb_can_g', fromBoxId: 'g_mcp', fromPinId: 'cg', toBoxId: 'g_can_rj45', toPinId: 'p37', color: '#94a3b8', dashed: true },
      ],
      boxToTarget: [
        { id: 'bt_can_h', fromBoxId: 'g_can_rj45', fromPinId: 'oh', toTargetId: 't_can_h', color: '#f59e0b' },
        { id: 'bt_can_l', fromBoxId: 'g_can_rj45', fromPinId: 'ol', toTargetId: 't_can_l', color: '#38bdf8' },
        { id: 'bt_can_g', fromBoxId: 'g_can_rj45', fromPinId: 'og', toTargetId: 't_can_g', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [],
      busBridges: [
        { id: 'bbr_can_120', label: '120 Ω', partType: 'resistor', fromWireId: 'bb_can_h', toWireId: 'bb_can_l' },
      ],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 6. 1-Wire Network over RJ45 (Maxim / Hobby Boards standard)
  if (activePins.some((p) => p.mode === 'onewire') && inlineComponents.some((i) => /rj45/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))) {
    const dq = resolveGpioPhys(activePins, ['data', 'dq'], 6);
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: 'Maxim 1-Wire RJ45 Sensor Chain',
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners,
      boxes: [{
        id: 'g_1w_rj45',
        column: 0,
        title: 'RJ45 8P8C (1-Wire)',
        subtitle: 'Maxim / Hobby Boards Pinout',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'vcc', label: 'Pin 7 · 3V3', side: 'left', color: '#f59e0b' },
          { id: 'dq', label: 'Pin 4 · DQ Data', side: 'left', color: '#38bdf8' },
          { id: 'gnd', label: 'Pin 5/8 · GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'ov', label: 'Brn/Wht · 3V3', side: 'right', color: '#f59e0b' },
          { id: 'od', label: 'Blue · 1-Wire DQ', side: 'right', color: '#38bdf8' },
          { id: 'og', label: 'Blu/Wht · GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 52 }, // 4.7 kΩ pull-up between 3V3 and DQ!
      }],
      targets: [
        { id: 't_1w_v', label: 'Sensor Chain +3.3V', sublabel: 'Powered 1-Wire mode', color: '#f59e0b', alignBoxId: 'g_1w_rj45', alignPinId: 'ov' },
        { id: 't_1w_d', label: 'DS18B20 / 1-Wire DQ', sublabel: 'Multi-drop Cat5 twisted pair', color: '#38bdf8', badge: '1-WIRE', alignBoxId: 'g_1w_rj45', alignPinId: 'od' },
        { id: 't_1w_g', label: 'Sensor Chain GND', sublabel: 'Twisted return pair', color: '#94a3b8', alignBoxId: 'g_1w_rj45', alignPinId: 'og' },
      ],
      picoToBox: [
        { id: 'w_1w_v', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_1w_rj45', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_1w_d', picoPhys: dq.phys, picoTag: `GP${dq.gpio}`, toBoxId: 'g_1w_rj45', toPinId: 'dq', color: '#38bdf8' },
        { id: 'w_1w_g', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_1w_rj45', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_1w_v', fromBoxId: 'g_1w_rj45', fromPinId: 'ov', toTargetId: 't_1w_v', color: '#f59e0b' },
        { id: 'bt_1w_d', fromBoxId: 'g_1w_rj45', fromPinId: 'od', toTargetId: 't_1w_d', color: '#38bdf8' },
        { id: 'bt_1w_g', fromBoxId: 'g_1w_rj45', fromPinId: 'og', toTargetId: 't_1w_g', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_1w_pu', label: '4.7 kΩ', partType: 'resistor', fromWireId: 'w_1w_d', toRailPhys: 36, toRailTag: '3V3', toWireId: 'w_1w_v' },
      ],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 7. 4–20 mA Industrial Current Loop Receiver (150 Ω 0.1% Shunt + 100 nF + 3.3V Zener + M12/Loop)
  if (
    activePins.some((p) => p.mode === 'adc_4_20ma') ||
    inlineComponents.some((i) => /150_01pct|150\s*ω\s*0\.1%/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))
  ) {
    const lp = resolveGpioPhys(activePins, ['loop', 'adc'], 26);
    const hasM12 = hay.includes('m12');
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: '24VDC 4–20 mA Industrial Current Loop',
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners,
      boxes: [{
        id: 'g_420_rx',
        column: 0,
        title: hasM12 ? 'M12 4-Pin · 4–20 mA' : '4–20 mA Loop Shunt',
        subtitle: '150 Ω 0.1% → 0.60–3.00V',
        accentColor: '#10b981',
        leftPins: [
          { id: 'shunt_top', label: 'Shunt Top (0.6–3V)', side: 'left', color: '#10b981' },
          { id: 'shunt_bot', label: 'Shunt Bot (AGND)', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'p_24', label: hasM12 ? 'P1 Brn (+24V Ext)' : 'Loop (+24V Ext)', side: 'right', color: '#f43f5e' },
          { id: 'p_ret', label: hasM12 ? 'P3 Blu (I-Return)' : 'Loop Return (-)', side: 'right', color: '#f59e0b' },
          { id: 'p_0v', label: '24V PSU (0V)', side: 'right', color: '#94a3b8' },
        ],
        bottomPins: [
          { id: 'p24_in', label: '+24V In', side: 'bottom', color: '#f43f5e' },
        ],
        rowGaps: { 0: 56 },
      }],
      targets: [
        { id: 't_420_24', label: 'Transmitter (+24V Loop In)', sublabel: 'Fed from Ext 24VDC PSU (+)', color: '#f43f5e', badge: '24VDC', alignBoxId: 'g_420_rx', alignPinId: 'p_24' },
        { id: 't_420_sig', label: 'Transmitter 4–20 mA Out', sublabel: 'NAMUR fault <3.2 mA / >21 mA', color: '#f59e0b', badge: '4–20mA', alignBoxId: 'g_420_rx', alignPinId: 'p_ret' },
        { id: 't_420_0v', label: '24VDC Supply Return (0V)', sublabel: 'Star-ground to Pico AGND', color: '#94a3b8', alignBoxId: 'g_420_rx', alignPinId: 'p_0v' },
      ],
      picoToBox: [
        { id: 'w_420_adc', picoPhys: lp.phys, picoTag: `GP${lp.gpio}`, toBoxId: 'g_420_rx', toPinId: 'shunt_top', color: '#10b981' },
        { id: 'w_420_gnd', picoPhys: 33, picoTag: 'AGND', toBoxId: 'g_420_rx', toPinId: 'shunt_bot', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_420_24', fromBoxId: 'g_420_rx', fromPinId: 'p_24', toTargetId: 't_420_24', color: '#f43f5e', wireTag: '+24V' },
        { id: 'bt_420_sig', fromBoxId: 'g_420_rx', fromPinId: 'p_ret', toTargetId: 't_420_sig', color: '#f59e0b' },
        { id: 'bt_420_0v', fromBoxId: 'g_420_rx', fromPinId: 'p_0v', toTargetId: 't_420_0v', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_420_r', label: '150 Ω', partType: 'resistor', fromWireId: 'w_420_adc', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_420_gnd', slot: 0 },
        { id: 'br_420_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_420_adc', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_420_gnd', slot: 1 },
      ],
      powerSupplies: [
        {
          id: 'psu_420_24v',
          title: 'External +24VDC Loop PSU',
          voltage: '+24VDC (10–30V Loop)',
          groundRelation: 'tied_agnd',
          groundNote: '0V TIED TO PICO AGND (Pin 33)',
          terminals: [
            { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
            { id: 'vp', label: '+24V (+)', color: '#f43f5e' },
          ],
        },
      ],
      powerWires: [
        { id: 'pw_420_24', fromSupplyId: 'psu_420_24v', fromTerminalId: 'vp', toBoxId: 'g_420_rx', toPinId: 'p24_in', color: '#f43f5e', wireTag: '+24V' },
      ],
    };
  }

  // 8. RS-422 Differential Quadrature Receiver (Zygo / Renishaw Interferometer / Optical Encoder -> Pico PIO)
  if (
    activePins.some((p) => p.mode === 'quadrature_a' || p.mode === 'quadrature_b') ||
    inlineComponents.some((i) => /am26ls32/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))
  ) {
    const qa = resolveGpioPhys(activePins, ['quad_a'], 14);
    const qb = resolveGpioPhys(activePins, ['quad_b'], 15);
    const hasRx = inlineComponents.some((i) => /am26ls32/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`));
    if (hasRx) {
      return {
        targetTitle: cleanTargetTitle(title),
        targetSubtitle: 'RS-422 Differential Quadrature Output',
        hasTwoStages: true,
        hasIsolation: false,
        safetyBanners,
        boxes: [
          {
            id: 'g_am26',
            column: 0,
            title: 'AM26LS32 (5V)',
            subtitle: 'Quad RS-422 Receiver',
            accentColor: '#38bdf8',
            leftPins: [
              { id: 'oa', label: 'Pin 3 · Out A (5V)', side: 'left', color: '#38bdf8' },
              { id: 'ob', label: 'Pin 5 · Out B (5V)', side: 'left', color: '#10b981' },
              { id: 'vcc', label: 'Pin 16/4 · +5V', side: 'left', color: '#f43f5e' },
              { id: 'gnd', label: 'Pin 8/12 · GND', side: 'left', color: '#94a3b8' },
            ],
            rightPins: [
              { id: 'ap', label: 'Pin 1 · A+', side: 'right', color: '#38bdf8' },
              { id: 'am', label: 'Pin 2 · A-', side: 'right', color: '#0ea5e9' },
              { id: 'bp', label: 'Pin 6 · B+', side: 'right', color: '#10b981' },
              { id: 'bm', label: 'Pin 7 · B-', side: 'right', color: '#34d399' },
            ],
            rowGaps: { 0: 48, 1: 48, 2: 48 },
          },
          {
            id: 'g_qconn',
            column: 1,
            title: 'Interferometer / DB15',
            subtitle: '120 Ω Diff Termination',
            accentColor: '#f59e0b',
            leftPins: [
              { id: 'ia_p', label: 'Diff A+', side: 'left', color: '#38bdf8' },
              { id: 'ia_m', label: 'Diff A-', side: 'left', color: '#0ea5e9' },
              { id: 'ib_p', label: 'Diff B+', side: 'left', color: '#10b981' },
              { id: 'ib_m', label: 'Diff B-', side: 'left', color: '#34d399' },
            ],
            rightPins: [
              { id: 'ta', label: 'RS-422 Ch A±', side: 'right', color: '#38bdf8' },
              { id: 'tb', label: 'RS-422 Ch B±', side: 'right', color: '#10b981' },
            ],
            rowGaps: { 0: 48, 2: 48 },
          },
        ],
        targets: [
          { id: 't_qa_pair', label: 'Quadrature Ch A (A+/A-)', sublabel: 'Differential RS-422 pair', color: '#38bdf8', badge: 'PIO A', alignBoxId: 'g_qconn', alignPinId: 'ta' },
          { id: 't_qb_pair', label: 'Quadrature Ch B (B+/B-)', sublabel: '90° shifted RS-422 pair', color: '#10b981', badge: 'PIO B', alignBoxId: 'g_qconn', alignPinId: 'tb' },
          { id: 't_q_pwr', label: 'Laser Head Power Input', sublabel: '120VAC Mains / Head PSU', color: '#f43f5e', badge: 'POWER' },
        ],
        picoToBox: [
          { id: 'w_q_a', picoPhys: qa.phys, picoTag: `GP${qa.gpio}`, toBoxId: 'g_am26', toPinId: 'oa', color: '#38bdf8', seriesParts: [{ label: '2.2 kΩ', partType: 'resistor' }] },
          { id: 'w_q_b', picoPhys: qb.phys, picoTag: `GP${qb.gpio}`, toBoxId: 'g_am26', toPinId: 'ob', color: '#10b981', seriesParts: [{ label: '2.2 kΩ', partType: 'resistor' }] },
          { id: 'w_q_5v', picoPhys: 40, picoTag: '5V', toBoxId: 'g_am26', toPinId: 'vcc', color: '#f43f5e' },
          { id: 'w_q_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_am26', toPinId: 'gnd', color: '#94a3b8', dashed: true },
        ],
        boxToBox: [
          { id: 'bb_q_ap', fromBoxId: 'g_am26', fromPinId: 'ap', toBoxId: 'g_qconn', toPinId: 'ia_p', color: '#38bdf8' },
          { id: 'bb_q_am', fromBoxId: 'g_am26', fromPinId: 'am', toBoxId: 'g_qconn', toPinId: 'ia_m', color: '#0ea5e9' },
          { id: 'bb_q_bp', fromBoxId: 'g_am26', fromPinId: 'bp', toBoxId: 'g_qconn', toPinId: 'ib_p', color: '#10b981' },
          { id: 'bb_q_bm', fromBoxId: 'g_am26', fromPinId: 'bm', toBoxId: 'g_qconn', toPinId: 'ib_m', color: '#34d399' },
        ],
        boxToTarget: [
          { id: 'bt_q_a', fromBoxId: 'g_qconn', fromPinId: 'ta', toTargetId: 't_qa_pair', color: '#38bdf8' },
          { id: 'bt_q_b', fromBoxId: 'g_qconn', fromPinId: 'tb', toTargetId: 't_qb_pair', color: '#10b981' },
        ],
        picoToTarget: [],
        railBridges: [
          { id: 'br_q_da', label: '3.3 kΩ', partType: 'resistor', fromWireId: 'w_q_a', toRailPhys: 38, toRailTag: 'GND', toWireId: 'w_q_gnd', sideOfSeries: 'pico' },
          { id: 'br_q_db', label: '3.3 kΩ', partType: 'resistor', fromWireId: 'w_q_b', toRailPhys: 38, toRailTag: 'GND', toWireId: 'w_q_gnd', sideOfSeries: 'pico' },
        ],
        busBridges: [
          { id: 'bbr_q_120a', label: '120 Ω', partType: 'resistor', fromWireId: 'bb_q_ap', toWireId: 'bb_q_am' },
          { id: 'bbr_q_120b', label: '120 Ω', partType: 'resistor', fromWireId: 'bb_q_bp', toWireId: 'bb_q_bm' },
        ],
        powerSupplies: [
          {
            id: 'psu_zygo_mains',
            title: 'Interferometer / Laser Head PSU',
            voltage: '120VAC Mains (or 5–24VDC)',
            groundRelation: 'shield_only',
            groundNote: 'SHIELD / RS-422 COMMON GND TIED',
            terminals: [
              { id: 'gnd', label: 'Shield GND', color: '#94a3b8', isGround: true },
              { id: 'pwr', label: 'Laser Head Power', color: '#f43f5e' },
            ],
          },
        ],
        powerWires: [
          { id: 'pw_zygo_p', fromSupplyId: 'psu_zygo_mains', fromTerminalId: 'pwr', toTargetId: 't_q_pwr', color: '#f43f5e', dashed: true, wireTag: 'Head PSU' },
        ],
      };
    }
  }

  // 9. SHV High-Voltage Safety Barrier (Hamamatsu PMT / ORTEC-Canberra HPGe Detectors!)
  if (/pmt|photomultiplier|hpge|ortec|canberra|shv/i.test(hay)) {
    const p = resolveGpioPhys(activePins, ['pulse', 'sca'], 14);
    const isHpge = /hpge|ortec|canberra/i.test(hay);
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: isHpge ? 'HPGe Cryostat + NIM Spectroscopy Chain' : 'PMT Housing + Photon Discriminator',
      hasTwoStages: false,
      hasIsolation: true,
      safetyBanners,
      boxes: [{
        id: 'g_shv_barrier',
        column: 0,
        title: 'BNC TTL Tap · SHV Barrier',
        subtitle: isHpge ? '⚡ ±5kV SHV Isolated · NIM SCA' : '⚡ -2kV SHV Isolated · BNC TTL',
        accentColor: '#f43f5e',
        isolated: true,
        isolationLabel: 'HV SAFE',
        leftPins: [
          { id: 'ttl', label: '5V TTL Out', side: 'left', color: '#38bdf8' },
          { id: 'gnd', label: 'NIM/BNC GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'hv', label: isHpge ? '⚡ SHV ±5kV Bias' : '⚡ SHV -2kV HV', side: 'right', color: '#f43f5e' },
          { id: 'sig', label: isHpge ? 'NIM SCA BNC Out' : 'Discriminator BNC', side: 'right', color: '#10b981' },
        ],
        rowGaps: { 0: 54 },
      }],
      targets: [
        { id: 't_shv_hv', label: isHpge ? 'SHV Bias PSU w/ LN₂ Interlock' : 'External SHV High-Voltage PSU', sublabel: 'LETHAL HV — NEVER touch Pico!', color: '#f43f5e', isolated: true, badge: '⚡ HV ONLY', alignBoxId: 'g_shv_barrier', alignPinId: 'hv' },
        { id: 't_shv_ttl', label: isHpge ? 'NIM SCA TTL Counter Out' : 'Photon Discriminator Out', sublabel: '5V→3.0V scaled CPS pulse rate', color: '#10b981', badge: 'CPS', alignBoxId: 'g_shv_barrier', alignPinId: 'sig' },
        { id: 't_shv_lv', label: isHpge ? 'NIM Bin LV Power Input' : 'Preamp / SCA LV Power In', sublabel: '±12V / ±24V / +5V Power Rails', color: '#10b981', badge: 'NIM LV' },
      ],
      picoToBox: [
        { id: 'w_shv_p', picoPhys: p.phys, picoTag: `GP${p.gpio}`, toBoxId: 'g_shv_barrier', toPinId: 'ttl', color: '#38bdf8', seriesParts: [{ label: '2.2 kΩ', partType: 'resistor' }] },
        { id: 'w_shv_g', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_shv_barrier', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_shv_hv', fromBoxId: 'g_shv_barrier', fromPinId: 'hv', toTargetId: 't_shv_hv', color: '#f43f5e', dashed: true, wireTag: 'HV ONLY' },
        { id: 'bt_shv_ttl', fromBoxId: 'g_shv_barrier', fromPinId: 'sig', toTargetId: 't_shv_ttl', color: '#10b981' },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_shv_div', label: '3.3 kΩ', partType: 'resistor', fromWireId: 'w_shv_p', toRailPhys: 38, toRailTag: 'GND', toWireId: 'w_shv_g', sideOfSeries: 'pico' },
      ],
      powerSupplies: [
        {
          id: 'psu_nim_bin',
          title: isHpge ? 'NIM Bin / Shaping Amp PSU' : 'Preamp / Discriminator PSU',
          voltage: '±12V / ±24V / +5V (NIM)',
          groundRelation: 'shield_only',
          groundNote: 'BNC SHIELD TIED TO PICO GND (Pin 38)',
          terminals: [
            { id: 'gnd', label: 'BNC Shield GND', color: '#94a3b8', isGround: true },
            { id: 'lv', label: 'Preamp / SCA LV', color: '#10b981' },
          ],
        },
        {
          id: 'psu_shv_hv',
          title: isHpge ? '⚡ External SHV Cryostat HV Bias PSU' : '⚡ External SHV PMT HV Supply',
          voltage: isHpge ? '±2000V to ±5000VDC' : '-500V to -2000VDC',
          groundRelation: 'isolated',
          groundNote: 'LETHAL HV ISOLATED — NEVER NEAR PICO!',
          terminals: [
            { id: 'hv', label: isHpge ? 'SHV ±5kV Out' : 'SHV -2kV Out', color: '#f43f5e' },
          ],
        },
      ],
      powerWires: [
        { id: 'pw_shv_lv', fromSupplyId: 'psu_nim_bin', fromTerminalId: 'lv', toTargetId: 't_shv_lv', color: '#10b981', dashed: true, wireTag: 'NIM LV' },
        { id: 'pw_shv_hv', fromSupplyId: 'psu_shv_hv', fromTerminalId: 'hv', toTargetId: 't_shv_hv', color: '#f43f5e', wireTag: isHpge ? '±5kV SHV' : '-2kV SHV' },
      ],
    };
  }

  // 10. RS-232 DB9 Instrument Bridge (MAX3232 3.3V — PyMeasure, QCoDeS, pyLabLib, EPICS, Fisher/Orion, Alicat)
  if (inlineComponents.some((i) => /max3232/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))) {
    const tx = resolveGpioPhys(activePins, ['tx'], 0);
    const rx = resolveGpioPhys(activePins, ['rx'], 1);
    const isBronkhorst = hay.includes('bronkhorst');
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: 'RS-232 / SCPI Lab & Plant Instrument',
      hasTwoStages: true,
      hasIsolation: false,
      safetyBanners,
      boxes: [
        {
          id: 'g_m3232',
          column: 0,
          title: 'MAX3232 (3.3V)',
          subtitle: '±12V RS-232 ↔ 3.3V TTL',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'tx', label: 'T1IN (TX)', side: 'left', color: '#38bdf8' },
            { id: 'rx', label: 'R1OUT (RX)', side: 'left', color: '#10b981' },
            { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
            { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 't1o', label: 'T1OUT (±9V)', side: 'right', color: '#38bdf8' },
            { id: 'r1i', label: 'R1IN (±12V)', side: 'right', color: '#10b981' },
            { id: 'og', label: 'GND', side: 'right', color: '#94a3b8' },
          ],
        },
        {
          id: 'g_db9',
          column: 1,
          title: 'DB9 9-Pin Breakout',
          subtitle: isBronkhorst ? 'Bronkhorst Pinout' : 'Standard EIA-232 DB9',
          accentColor: '#f59e0b',
          leftPins: [
            { id: 'prx', label: isBronkhorst ? 'Pin 6 · RxD' : 'Pin 3 · Tx/Rx', side: 'left', color: '#38bdf8' },
            { id: 'ptx', label: isBronkhorst ? 'Pin 1 · TxD' : 'Pin 2 · Rx/Tx', side: 'left', color: '#10b981' },
            { id: 'pg', label: isBronkhorst ? 'Pin 8 · GND' : 'Pin 5 · GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'orx', label: 'Instr RxD', side: 'right', color: '#38bdf8' },
            { id: 'otx', label: 'Instr TxD', side: 'right', color: '#10b981' },
            { id: 'og', label: 'Instr GND', side: 'right', color: '#94a3b8' },
          ],
          bottomPins: isBronkhorst || hay.includes('alicat')
            ? [{ id: 'p_ext', label: 'Pin 7 (+15–24V)', side: 'bottom', color: '#f43f5e' }]
            : undefined,
        },
      ],
      targets: [
        { id: 't_232_rx', label: 'Instrument RS-232 RxD', sublabel: 'SCPI / ASCII query TX', color: '#38bdf8', badge: 'RS-232', alignBoxId: 'g_db9', alignPinId: 'orx' },
        { id: 't_232_tx', label: 'Instrument RS-232 TxD', sublabel: 'Live measurement RX', color: '#10b981', badge: 'RS-232', alignBoxId: 'g_db9', alignPinId: 'otx' },
        { id: 't_232_g', label: 'Signal Ground (DB9)', sublabel: 'Swap Pins 2/3 if null-modem', color: '#94a3b8', alignBoxId: 'g_db9', alignPinId: 'og' },
        ...(!(isBronkhorst || hay.includes('alicat'))
          ? [{ id: 't_232_pwr', label: 'Instrument AC Mains Input', sublabel: '120/240VAC Wall Power Cord', color: '#f43f5e', isolated: true, badge: 'AC MAINS' }]
          : []),
      ],
      picoToBox: [
        { id: 'w_232_tx', picoPhys: tx.phys, picoTag: `GP${tx.gpio}`, toBoxId: 'g_m3232', toPinId: 'tx', color: '#38bdf8' },
        { id: 'w_232_rx', picoPhys: rx.phys, picoTag: `GP${rx.gpio}`, toBoxId: 'g_m3232', toPinId: 'rx', color: '#10b981' },
        { id: 'w_232_v', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_m3232', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_232_g', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_m3232', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [
        { id: 'bb_232_tx', fromBoxId: 'g_m3232', fromPinId: 't1o', toBoxId: 'g_db9', toPinId: 'prx', color: '#38bdf8' },
        { id: 'bb_232_rx', fromBoxId: 'g_m3232', fromPinId: 'r1i', toBoxId: 'g_db9', toPinId: 'ptx', color: '#10b981' },
        { id: 'bb_232_g', fromBoxId: 'g_m3232', fromPinId: 'og', toBoxId: 'g_db9', toPinId: 'pg', color: '#94a3b8', dashed: true },
      ],
      boxToTarget: [
        { id: 'bt_232_rx', fromBoxId: 'g_db9', fromPinId: 'orx', toTargetId: 't_232_rx', color: '#38bdf8' },
        { id: 'bt_232_tx', fromBoxId: 'g_db9', fromPinId: 'otx', toTargetId: 't_232_tx', color: '#10b981' },
        { id: 'bt_232_g', fromBoxId: 'g_db9', fromPinId: 'og', toTargetId: 't_232_g', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [],
      powerSupplies: isBronkhorst || hay.includes('alicat')
        ? [
            {
              id: 'psu_232_dc',
              title: 'External +15–24VDC Instrument PSU',
              voltage: '+15V to +24VDC',
              groundRelation: 'tied_gnd',
              groundNote: '0V TIED TO DB9 GND & PICO GND',
              terminals: [
                { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
                { id: 'vp', label: '+15–24V', color: '#f43f5e' },
              ],
            },
          ]
        : [
            {
              id: 'psu_232_ac',
              title: 'Benchtop Instrument Mains PSU',
              voltage: '120/240VAC Mains',
              groundRelation: 'shield_only',
              groundNote: 'RS-232 PIN 5 GND TIED TO PICO GND',
              terminals: [
                { id: 'gnd', label: 'RS-232 Pin 5 GND', color: '#94a3b8', isGround: true },
                { id: 'ac', label: '120/240VAC L/N', color: '#f43f5e' },
              ],
            },
          ],
      powerWires: isBronkhorst || hay.includes('alicat')
        ? [{ id: 'pw_232_v', fromSupplyId: 'psu_232_dc', fromTerminalId: 'vp', toBoxId: 'g_db9', toPinId: 'p_ext', color: '#f43f5e', wireTag: '+24V' }]
        : [{ id: 'pw_232_ac', fromSupplyId: 'psu_232_ac', fromTerminalId: 'ac', toTargetId: 't_232_pwr', color: '#f43f5e', dashed: true, wireTag: 'AC Mains' }],
    };
  }

  // 11. 24VDC Industrial Solenoid Valve (IRLZ44N + 1N4007 Flyback + DIN 43650 Form A)
  if (
    inlineComponents.some((i) => /din43650/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`)) ||
    (inlineComponents.some((i) => /irlz44n/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`)) &&
      /solenoid|valve|din\s*43650/i.test(hay))
  ) {
    const gv = resolveGpioPhys(activePins, ['valve', 'signal'], 14);
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: '24VDC Process Solenoid Coil',
      hasTwoStages: true,
      hasIsolation: false,
      safetyBanners,
      boxes: [
        {
          id: 'g_sol_fet',
          column: 0,
          title: 'IRLZ44N MOSFET',
          subtitle: '3.3V Logic NMOS · 55V 47A',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'g', label: 'Gate (3.3V)', side: 'left', color: '#38bdf8' },
            { id: 's', label: 'Source (GND)', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'd', label: 'Drain (Sw -)', side: 'right', color: '#f59e0b' },
            { id: 'sg', label: '24V Return', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 54 },
        },
        {
          id: 'g_din43650',
          column: 1,
          title: 'DIN 43650 Form A',
          subtitle: '1N4007 Flyback Across P1/P2!',
          accentColor: '#f59e0b',
          leftPins: [
            { id: 'p2', label: 'Pin 2 · Coil (-)', side: 'left', color: '#f59e0b' },
            { id: 'p1', label: 'Pin 1 · +24V Ext', side: 'left', color: '#f43f5e' },
          ],
          rightPins: [
            { id: 'c2', label: 'Coil Low (-)', side: 'right', color: '#f59e0b' },
            { id: 'c1', label: 'Coil High (+24V)', side: 'right', color: '#f43f5e' },
            { id: 'pe', label: 'PE (⏚ Earth)', side: 'right', color: '#94a3b8' },
          ],
          bottomPins: [
            { id: 'p24_in', label: 'Pin 1 (+24V In)', side: 'bottom', color: '#f43f5e' },
          ],
          rowGaps: { 0: 48 },
        },
      ],
      targets: [
        { id: 't_sol_c2', label: 'Solenoid Coil Pin 2 (-)', sublabel: '1N4007 Anode → Pin 2, Cathode → +24V', color: '#f59e0b', badge: 'FLYBACK', alignBoxId: 'g_din43650', alignPinId: 'c2' },
        { id: 't_sol_c1', label: 'Solenoid Coil Pin 1 (+24V)', sublabel: 'Fed from Ext 24VDC PSU (+)', color: '#f43f5e', badge: '24VDC', alignBoxId: 'g_din43650', alignPinId: 'c1' },
        { id: 't_sol_pe', label: 'Valve Body Earth (⏚)', sublabel: 'Protective chassis ground', color: '#94a3b8', alignBoxId: 'g_din43650', alignPinId: 'pe' },
      ],
      picoToBox: [
        { id: 'w_sol_g', picoPhys: gv.phys, picoTag: `GP${gv.gpio}`, toBoxId: 'g_sol_fet', toPinId: 'g', color: '#38bdf8', seriesParts: [{ label: '100 Ω', partType: 'resistor' }] },
        { id: 'w_sol_s', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_sol_fet', toPinId: 's', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [
        { id: 'bb_sol_d', fromBoxId: 'g_sol_fet', fromPinId: 'd', toBoxId: 'g_din43650', toPinId: 'p2', color: '#f59e0b' },
      ],
      boxToTarget: [
        { id: 'bt_sol_c2', fromBoxId: 'g_din43650', fromPinId: 'c2', toTargetId: 't_sol_c2', color: '#f59e0b' },
        { id: 'bt_sol_c1', fromBoxId: 'g_din43650', fromPinId: 'c1', toTargetId: 't_sol_c1', color: '#f43f5e', wireTag: '+24V' },
        { id: 'bt_sol_pe', fromBoxId: 'g_din43650', fromPinId: 'pe', toTargetId: 't_sol_pe', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_sol_pd', label: '10 kΩ', partType: 'resistor', fromWireId: 'w_sol_g', toRailPhys: 38, toRailTag: 'GND', toWireId: 'w_sol_s', sideOfSeries: 'box' },
      ],
      busBridges: [
        { id: 'bbr_sol_fly', label: '1N4007', partType: 'resistor', fromWireId: 'bt_sol_c2', toWireId: 'bt_sol_c1' },
      ],
      powerSupplies: [
        {
          id: 'psu_sol_24v',
          title: 'External +24VDC Solenoid PSU',
          voltage: '+24VDC (1–2A Fused)',
          groundRelation: 'tied_gnd',
          groundNote: '0V TIED TO PICO GND & MOSFET SOURCE',
          terminals: [
            { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
            { id: 'vp', label: '+24V (+)', color: '#f43f5e' },
          ],
        },
      ],
      powerWires: [
        { id: 'pw_sol_24', fromSupplyId: 'psu_sol_24v', fromTerminalId: 'vp', toBoxId: 'g_din43650', toPinId: 'p24_in', color: '#f43f5e', wireTag: '+24V' },
      ],
    };
  }

  // 12. M12 4-Pin A-Coded 24VDC Sensor + PC817 5 kV Isolator (1,619 IODDfinder + Allen-Bradley / Rockwell!)
  if (
    inlineComponents.some((i) => /pc817/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`)) &&
    (/m12|24vdc|io-?link|plc|allen-?bradley|rockwell/i.test(hay) ||
      inlineComponents.some((i) => /m12/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`)))
  ) {
    const sig = resolveGpioPhys(activePins, ['sio', 'signal'], 16);
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: '24VDC Industrial Field Sensor / PLC',
      hasTwoStages: true,
      hasIsolation: true,
      safetyBanners,
      boxes: [
        {
          id: 'g_m12_opto',
          column: 0,
          title: 'PC817 (5 kV Isolator)',
          subtitle: '24VDC Field → 3.3V Pico',
          accentColor: '#10b981',
          isolated: true,
          isolationLabel: '5 kV',
          leftPins: [
            { id: 'p4', label: '4 · Collector', side: 'left', color: '#10b981' },
            { id: 'p3', label: '3 · Emitter', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'p1', label: '1 · Anode (+)', side: 'right', color: '#f43f5e', dot: true },
            { id: 'p2', label: '2 · Cathode (-)', side: 'right', color: '#fb7185' },
          ],
          rowGaps: { 0: 54 },
        },
        {
          id: 'g_m12_plug',
          column: 1,
          title: 'M12 4-Pin A-Coded',
          subtitle: 'IEC: 1=Brn 3=Blu 4=Blk',
          accentColor: '#f59e0b',
          leftPins: [
            { id: 'p4_blk', label: 'Pin 4 Blk (Q/C)', side: 'left', color: '#f43f5e' },
            { id: 'p3_blu', label: 'Pin 3 Blu (0V)', side: 'left', color: '#fb7185' },
          ],
          rightPins: [
            { id: 'o_brn', label: 'P1 Brown (+24V)', side: 'right', color: '#f43f5e' },
            { id: 'o_blk', label: 'P4 Black (SIO)', side: 'right', color: '#f59e0b' },
            { id: 'o_blu', label: 'P3 Blue (0V)', side: 'right', color: '#94a3b8' },
          ],
          bottomPins: [
            { id: 'p_24', label: 'P1 (+24V)', side: 'bottom', color: '#f43f5e' },
            { id: 'p_0v', label: 'P3 (0V ISO)', side: 'bottom', color: '#fb7185' },
          ],
        },
      ],
      targets: [
        { id: 't_m12_24', label: 'Sensor +24V Power (L+)', sublabel: 'M12 Pin 1 (Brown) from 24V Field PSU', color: '#f43f5e', isolated: true, badge: '24VDC', alignBoxId: 'g_m12_plug', alignPinId: 'o_brn' },
        { id: 't_m12_q', label: 'Sensor PNP Output (Q/C)', sublabel: 'M12 Pin 4 (Black) via 2.2 kΩ 0.5W', color: '#f59e0b', isolated: true, badge: 'ISOLATED', alignBoxId: 'g_m12_plug', alignPinId: 'o_blk' },
        { id: 't_m12_0', label: '24VDC Field Common (L-)', sublabel: 'M12 Pin 3 (Blue — ISOLATED from Pico!)', color: '#94a3b8', isolated: true, alignBoxId: 'g_m12_plug', alignPinId: 'o_blu' },
      ],
      picoToBox: [
        { id: 'w_m12_s', picoPhys: sig.phys, picoTag: `GP${sig.gpio}`, toBoxId: 'g_m12_opto', toPinId: 'p4', color: '#10b981' },
        { id: 'w_m12_g', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_m12_opto', toPinId: 'p3', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [
        { id: 'bb_m12_a', fromBoxId: 'g_m12_opto', fromPinId: 'p1', toBoxId: 'g_m12_plug', toPinId: 'p4_blk', color: '#f43f5e', seriesParts: [{ label: '2.2 kΩ', partType: 'resistor' }] },
        { id: 'bb_m12_k', fromBoxId: 'g_m12_opto', fromPinId: 'p2', toBoxId: 'g_m12_plug', toPinId: 'p3_blu', color: '#fb7185' },
      ],
      boxToTarget: [
        { id: 'bt_m12_24', fromBoxId: 'g_m12_plug', fromPinId: 'o_brn', toTargetId: 't_m12_24', color: '#f43f5e', wireTag: '+24V' },
        { id: 'bt_m12_q', fromBoxId: 'g_m12_plug', fromPinId: 'o_blk', toTargetId: 't_m12_q', color: '#f59e0b' },
        { id: 'bt_m12_0', fromBoxId: 'g_m12_plug', fromPinId: 'o_blu', toTargetId: 't_m12_0', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_m12_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_m12_s', toRailPhys: 38, toRailTag: 'GND', toWireId: 'w_m12_g' },
      ],
      powerSupplies: [
        {
          id: 'psu_m12_24v_iso',
          title: 'External 24VDC Field / PLC PSU',
          voltage: '24VDC Industrial Rail',
          groundRelation: 'isolated',
          groundNote: 'ISOLATED GND — DO NOT TIE TO PICO!',
          terminals: [
            { id: 'vp', label: '+24V (L+)', color: '#f43f5e' },
            { id: 'vn', label: '0V (L- ISO)', color: '#fb7185' },
          ],
        },
      ],
      powerWires: [
        { id: 'pw_m12_24', fromSupplyId: 'psu_m12_24v_iso', fromTerminalId: 'vp', toBoxId: 'g_m12_plug', toPinId: 'p_24', color: '#f43f5e', wireTag: '+24V' },
        { id: 'pw_m12_0', fromSupplyId: 'psu_m12_24v_iso', fromTerminalId: 'vn', toBoxId: 'g_m12_plug', toPinId: 'p_0v', color: '#fb7185', dashed: true, wireTag: '0V ISO' },
      ],
    };
  }

  // 13. MKS DB15 Analog Vacuum Manometer / MFC (0–10V / 0–5V ±15VDC)
  if (inlineComponents.some((i) => /db15/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))) {
    const a = resolveGpioPhys(activePins, ['pressure', 'flow_out', 'adc'], 26);
    const is10v = /10v|baratron|22\s*k/i.test(hay);
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: 'MKS DB15 ±15VDC Process Instrument',
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners,
      boxes: [{
        id: 'g_db15',
        column: 0,
        title: 'DB15 15-Pin (MKS)',
        subtitle: is10v ? '0–10V → 3.12V Divider' : '0–5V → 3.00V Divider',
        accentColor: '#f59e0b',
        leftPins: [
          { id: 'p2', label: is10v ? 'Pin 2 · 0–10V' : 'Pin 2 · 0–5V', side: 'left', color: '#10b981' },
          { id: 'p12', label: 'Pin 12 · Sig Com', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'o_sig', label: 'Analog Out', side: 'right', color: '#10b981' },
          { id: 'o_p15', label: 'Pin 7 · +15V', side: 'right', color: '#f43f5e' },
          { id: 'o_m15', label: 'Pin 6 · -15V', side: 'right', color: '#fb7185' },
          { id: 'o_com', label: 'Pin 5/12 · Com', side: 'right', color: '#94a3b8' },
        ],
        bottomPins: [
          { id: 'p7_p15', label: 'P7 (+15V)', side: 'bottom', color: '#f43f5e' },
          { id: 'p6_m15', label: 'P6 (-15V)', side: 'bottom', color: '#fb7185' },
        ],
        rowGaps: { 0: 56 },
      }],
      targets: [
        { id: 't_db15_s', label: is10v ? 'Baratron Pressure Out' : 'MFC Flow Signal Out', sublabel: is10v ? '0–10VDC linear Torr' : '0–5VDC linear flow', color: '#10b981', badge: 'DB15', alignBoxId: 'g_db15', alignPinId: 'o_sig' },
        { id: 't_db15_p15', label: 'DB15 Pin 7 (+15VDC)', sublabel: 'Positive rail from Ext Dual PSU', color: '#f43f5e', badge: '+15VDC', alignBoxId: 'g_db15', alignPinId: 'o_p15' },
        { id: 't_db15_m15', label: 'DB15 Pin 6 (-15VDC)', sublabel: 'Negative rail from Ext Dual PSU', color: '#fb7185', badge: '-15VDC', alignBoxId: 'g_db15', alignPinId: 'o_m15' },
        { id: 't_db15_c', label: 'Power & Signal Common', sublabel: 'Star-ground to Pico AGND', color: '#94a3b8', alignBoxId: 'g_db15', alignPinId: 'o_com' },
      ],
      picoToBox: [
        { id: 'w_db15_a', picoPhys: a.phys, picoTag: `GP${a.gpio}`, toBoxId: 'g_db15', toPinId: 'p2', color: '#10b981', seriesParts: [{ label: is10v ? '22 kΩ' : '2.2 kΩ', partType: 'resistor' }] },
        { id: 'w_db15_g', picoPhys: 33, picoTag: 'AGND', toBoxId: 'g_db15', toPinId: 'p12', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_db15_s', fromBoxId: 'g_db15', fromPinId: 'o_sig', toTargetId: 't_db15_s', color: '#10b981' },
        { id: 'bt_db15_p15', fromBoxId: 'g_db15', fromPinId: 'o_p15', toTargetId: 't_db15_p15', color: '#f43f5e', wireTag: '+15V' },
        { id: 'bt_db15_m15', fromBoxId: 'g_db15', fromPinId: 'o_m15', toTargetId: 't_db15_m15', color: '#fb7185', wireTag: '-15V' },
        { id: 'bt_db15_c', fromBoxId: 'g_db15', fromPinId: 'o_com', toTargetId: 't_db15_c', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_db15_r', label: is10v ? '10 kΩ' : '3.3 kΩ', partType: 'resistor', fromWireId: 'w_db15_a', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_db15_g', sideOfSeries: 'pico', slot: 0 },
        { id: 'br_db15_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_db15_a', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_db15_g', sideOfSeries: 'pico', slot: 1 },
      ],
      powerSupplies: [
        {
          id: 'psu_db15_dual15',
          title: 'External ±15VDC Dual PSU',
          voltage: '+15V / 0V / -15V (1A)',
          groundRelation: 'tied_agnd',
          groundNote: 'COM TIED TO PICO AGND (Pin 33)',
          terminals: [
            { id: 'com', label: 'COM (0V TIED)', color: '#94a3b8', isGround: true },
            { id: 'vp', label: '+15V', color: '#f43f5e' },
            { id: 'vm', label: '-15V', color: '#fb7185' },
          ],
        },
      ],
      powerWires: [
        { id: 'pw_db15_p', fromSupplyId: 'psu_db15_dual15', fromTerminalId: 'vp', toBoxId: 'g_db15', toPinId: 'p7_p15', color: '#f43f5e', wireTag: '+15V' },
        { id: 'pw_db15_m', fromSupplyId: 'psu_db15_dual15', fromTerminalId: 'vm', toBoxId: 'g_db15', toPinId: 'p6_m15', color: '#fb7185', wireTag: '-15V' },
      ],
    };
  }

  // 14. 0–10V Analog Setpoint Output (MCP4725 I2C DAC + LM358 3× Op-Amp — Piezo Stages, VFDs, Valves)
  if (
    activePins.some((p) => p.mode === 'i2c_sda') &&
    inlineComponents.some((i) => /lm358/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))
  ) {
    const sda = resolveGpioPhys(activePins, ['sda'], 4);
    const scl = resolveGpioPhys(activePins, ['scl'], 5);
    const hasBnc = inlineComponents.some((i) => /bnc/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`));
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: hasBnc ? '0–10V BNC External Modulation' : '0–10V Industrial Analog Setpoint',
      hasTwoStages: true,
      hasIsolation: false,
      safetyBanners,
      boxes: [
        {
          id: 'g_dac_4725',
          column: 0,
          title: 'MCP4725 (0x60)',
          subtitle: '12-Bit I2C DAC · 0–3.3V',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'sda', label: 'SDA', side: 'left', color: '#38bdf8' },
            { id: 'scl', label: 'SCL', side: 'left', color: '#10b981' },
            { id: 'vcc', label: '3V3', side: 'left', color: '#f59e0b' },
            { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'vout', label: 'VOUT (0–3.3V)', side: 'right', color: '#38bdf8' },
            { id: 'og', label: 'GND', side: 'right', color: '#94a3b8' },
          ],
        },
        {
          id: 'g_dac_lm358',
          column: 1,
          title: 'LM358 (3.03× Gain)',
          subtitle: 'Ext +12–24V · 22k/10k',
          accentColor: '#f59e0b',
          leftPins: [
            { id: 'inp', label: 'Pin 3 (+IN)', side: 'left', color: '#38bdf8' },
            { id: 'gnd', label: 'Pin 4 (GND)', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'out', label: hasBnc ? 'BNC · 0–10V' : 'Pin 1 · 0–10V', side: 'right', color: '#f59e0b' },
            { id: 'ret', label: 'Analog Return', side: 'right', color: '#94a3b8' },
          ],
          bottomPins: [
            { id: 'vcc', label: hasBnc ? 'Pin 8 (+12–15V)' : 'Pin 8 (+12–24V)', side: 'bottom', color: '#f43f5e' },
          ],
        },
      ],
      targets: [
        { id: 't_dac_out', label: hasBnc ? 'Piezo / Mod BNC Input' : 'VFD / Valve 0–10V Input', sublabel: '12-bit smooth DC control voltage', color: '#f59e0b', badge: '0–10V', alignBoxId: 'g_dac_lm358', alignPinId: 'out' },
        { id: 't_dac_ret', label: 'Analog Common / Shield', sublabel: 'Shared with +12–24V op-amp PSU', color: '#94a3b8', alignBoxId: 'g_dac_lm358', alignPinId: 'ret' },
        ...(hasBnc
          ? [{ id: 't_dac_mains', label: 'Piezo Controller AC Mains', sublabel: '120VAC → 75–150V HV Stage', color: '#f43f5e', isolated: true, badge: '120VAC' }]
          : []),
      ],
      picoToBox: [
        { id: 'w_d010_sda', picoPhys: sda.phys, picoTag: `GP${sda.gpio}`, toBoxId: 'g_dac_4725', toPinId: 'sda', color: '#38bdf8' },
        { id: 'w_d010_scl', picoPhys: scl.phys, picoTag: `GP${scl.gpio}`, toBoxId: 'g_dac_4725', toPinId: 'scl', color: '#10b981' },
        { id: 'w_d010_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_dac_4725', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_d010_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'g_dac_4725', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [
        { id: 'bb_d010_v', fromBoxId: 'g_dac_4725', fromPinId: 'vout', toBoxId: 'g_dac_lm358', toPinId: 'inp', color: '#38bdf8' },
        { id: 'bb_d010_g', fromBoxId: 'g_dac_4725', fromPinId: 'og', toBoxId: 'g_dac_lm358', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToTarget: [
        { id: 'bt_d010_o', fromBoxId: 'g_dac_lm358', fromPinId: 'out', toTargetId: 't_dac_out', color: '#f59e0b', wireTag: '0–10V' },
        { id: 'bt_d010_g', fromBoxId: 'g_dac_lm358', fromPinId: 'ret', toTargetId: 't_dac_ret', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [],
      powerSupplies: hasBnc
        ? [
            {
              id: 'psu_dac_lin',
              title: 'Linear +12–15VDC Op-Amp PSU',
              voltage: '+12V to +15VDC (Low-Noise)',
              groundRelation: 'tied_gnd',
              groundNote: '0V TIED TO PICO GND (Pin 38)',
              terminals: [
                { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
                { id: 'vp', label: '+12–15V', color: '#f43f5e' },
              ],
            },
            {
              id: 'psu_piezo_hv',
              title: 'Piezo Controller Mains / HV Stage',
              voltage: '120VAC → 75–150V Piezo Out',
              groundRelation: 'isolated',
              groundNote: '75–150V HV ISOLATED — BNC MOD ONLY!',
              terminals: [
                { id: 'hv', label: '120VAC L/N', color: '#f43f5e' },
              ],
            },
          ]
        : [
            {
              id: 'psu_dac_24v',
              title: 'External +12–24VDC Op-Amp PSU',
              voltage: '+12V to +24VDC',
              groundRelation: 'tied_gnd',
              groundNote: '0V TIED TO PICO GND (Pin 38)',
              terminals: [
                { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
                { id: 'vp', label: '+12–24V', color: '#f43f5e' },
              ],
            },
          ],
      powerWires: hasBnc
        ? [
            { id: 'pw_pz_lin', fromSupplyId: 'psu_dac_lin', fromTerminalId: 'vp', toBoxId: 'g_dac_lm358', toPinId: 'vcc', color: '#f43f5e', wireTag: '+12–15V' },
            { id: 'pw_pz_hv', fromSupplyId: 'psu_piezo_hv', fromTerminalId: 'hv', toTargetId: 't_dac_mains', color: '#f43f5e', dashed: true, wireTag: '120VAC' },
          ]
        : [
            { id: 'pw_dac_v', fromSupplyId: 'psu_dac_24v', fromTerminalId: 'vp', toBoxId: 'g_dac_lm358', toPinId: 'vcc', color: '#f43f5e', wireTag: '+12–24V' },
          ],
    };
  }

  // 15. BNC High-Z Glass pH Buffer / Photodiode TIA (BNC Breakout + Op-Amp -> Pico GP26)
  if (
    inlineComponents.some((i) => /bnc/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`)) &&
    inlineComponents.some((i) => /lm358|tia|high-?z/i.test(`${i.catalog_id ?? ''} ${i.value} ${i.name}`))
  ) {
    const a = resolveGpioPhys(activePins, ['ph_v', 'vout', 'adc'], 26);
    const isPh = /\bph\b|orp|electrode/i.test(hay);
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: isPh ? 'Coaxial Glass pH / ORP Electrode' : 'Coaxial Optical Photodiode',
      hasTwoStages: true,
      hasIsolation: false,
      safetyBanners,
      boxes: [
        {
          id: 'g_bnc_amp',
          column: 0,
          title: isPh ? 'High-Z pH Buffer' : 'Photodiode TIA',
          subtitle: isPh ? '>10¹² Ω Input · 0–3.0V' : '100 kΩ || 100 pF Feedback',
          accentColor: '#10b981',
          leftPins: [
            { id: 'vout', label: 'Buffered Out', side: 'left', color: '#10b981' },
            { id: 'vcc', label: '3V3', side: 'left', color: '#f59e0b' },
            { id: 'gnd', label: 'AGND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'in_c', label: isPh ? 'Glass Bulb (+)' : 'Op-Amp (-IN)', side: 'right', color: '#38bdf8' },
            { id: 'in_s', label: isPh ? 'Ref / Shield' : 'Virtual GND', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 54 },
        },
        {
          id: 'g_bnc_jack',
          column: 1,
          title: 'BNC Coax Breakout',
          subtitle: 'Shielded Coaxial Tap',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'lc', label: 'Center Pin', side: 'left', color: '#38bdf8' },
            { id: 'ls', label: 'Outer Shield', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'rc', label: 'Coax Core', side: 'right', color: '#38bdf8' },
            { id: 'rs', label: 'Coax Braid', side: 'right', color: '#94a3b8' },
          ],
        },
      ],
      targets: [
        { id: 't_bnc_c', label: isPh ? 'pH / ORP Glass Bulb' : 'Si / Ge Photodiode', sublabel: isPh ? '±414 mV Nernst · 2-pt buffer cal' : 'Linear photocurrent readout', color: '#38bdf8', badge: 'BNC', alignBoxId: 'g_bnc_jack', alignPinId: 'rc' },
        { id: 't_bnc_s', label: 'Reference / Coax Shield', sublabel: 'Keep free of tank earth loops', color: '#94a3b8', alignBoxId: 'g_bnc_jack', alignPinId: 'rs' },
      ],
      picoToBox: [
        { id: 'w_bnc_o', picoPhys: a.phys, picoTag: `GP${a.gpio}`, toBoxId: 'g_bnc_amp', toPinId: 'vout', color: '#10b981' },
        { id: 'w_bnc_v', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_bnc_amp', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_bnc_g', picoPhys: 33, picoTag: 'AGND', toBoxId: 'g_bnc_amp', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [
        { id: 'bb_bnc_c', fromBoxId: 'g_bnc_amp', fromPinId: 'in_c', toBoxId: 'g_bnc_jack', toPinId: 'lc', color: '#38bdf8' },
        { id: 'bb_bnc_s', fromBoxId: 'g_bnc_amp', fromPinId: 'in_s', toBoxId: 'g_bnc_jack', toPinId: 'ls', color: '#94a3b8', dashed: true },
      ],
      boxToTarget: [
        { id: 'bt_bnc_c', fromBoxId: 'g_bnc_jack', fromPinId: 'rc', toTargetId: 't_bnc_c', color: '#38bdf8', wireTag: 'Coax' },
        { id: 'bt_bnc_s', fromBoxId: 'g_bnc_jack', fromPinId: 'rs', toTargetId: 't_bnc_s', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_bnc_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_bnc_o', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_bnc_g' },
      ],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 16. MAX31856 / MAX31855 Industrial Thermocouple & MAX31865 PT100/PT1000 RTD (SPI0)
  if (/max31855|max31856|max31865/i.test(hay)) {
    const isRtd = /max31865/i.test(hay);
    const isM55 = /max31855/i.test(hay);
    const leftPins: SchematicPin[] = [
      { id: 'sck', label: 'CLK / SCK', side: 'left', color: '#38bdf8' },
      ...(!isM55 ? [{ id: 'mosi', label: 'SDI (MOSI)', side: 'left' as const, color: '#38bdf8' }] : []),
      { id: 'miso', label: 'SDO (MISO)', side: 'left', color: '#10b981' },
      { id: 'cs', label: 'CS', side: 'left', color: '#a78bfa' },
      { id: 'vcc', label: '3V3 / GND', side: 'left', color: '#f59e0b' },
    ];
    return {
      targetTitle: cleanTargetTitle(title),
      targetSubtitle: isRtd ? '2/3/4-Wire Platinum RTD Probe' : 'Industrial Thermocouple Probe',
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners,
      boxes: [{
        id: 'g_max_temp',
        column: 0,
        title: isRtd ? 'MAX31865 RTD' : isM55 ? 'MAX31855 K-Type' : 'MAX31856 Universal',
        subtitle: isRtd ? 'SPI · PT100 / PT1000' : 'SPI · Cold-Junction Comp',
        accentColor: '#38bdf8',
        leftPins,
        rightPins: isRtd
          ? [
              { id: 'tp', label: 'F+ / RTD+', side: 'right', color: '#f43f5e' },
              { id: 'tm', label: 'RTD- / F-', side: 'right', color: '#38bdf8' },
            ]
          : [
              { id: 'tp', label: 'T+ (Alloy +)', side: 'right', color: '#f59e0b' },
              { id: 'tm', label: 'T- (Alloy -)', side: 'right', color: '#f43f5e' },
            ],
        rowGaps: { 0: 48 },
      }],
      targets: [
        { id: 't_mt_p', label: isRtd ? 'RTD Lead (+ / Force+)' : 'Thermocouple Lead (+)', sublabel: isRtd ? 'Set 2/3/4-wire solder jumpers' : 'ANSI Yellow (+) for Type K', color: isRtd ? '#f43f5e' : '#f59e0b', badge: isRtd ? 'RTD' : 'TC+', alignBoxId: 'g_max_temp', alignPinId: 'tp' },
        { id: 't_mt_m', label: isRtd ? 'RTD Lead (- / Force-)' : 'Thermocouple Lead (-)', sublabel: isRtd ? 'Verify Rref (430Ω / 4.3kΩ)' : 'ANSI Red (-) · Ungrounded probe!', color: isRtd ? '#38bdf8' : '#f43f5e', badge: isRtd ? 'KELVIN' : 'TC-', alignBoxId: 'g_max_temp', alignPinId: 'tm' },
      ],
      picoToBox: [
        { id: 'w_mt_sck', picoPhys: 24, picoTag: 'GP18', toBoxId: 'g_max_temp', toPinId: 'sck', color: '#38bdf8' },
        ...(!isM55 ? [{ id: 'w_mt_mosi', picoPhys: 25, picoTag: 'GP19', toBoxId: 'g_max_temp', toPinId: 'mosi', color: '#38bdf8' }] : []),
        { id: 'w_mt_miso', picoPhys: 21, picoTag: 'GP16', toBoxId: 'g_max_temp', toPinId: 'miso', color: '#10b981' },
        { id: 'w_mt_cs', picoPhys: 22, picoTag: 'GP17', toBoxId: 'g_max_temp', toPinId: 'cs', color: '#a78bfa' },
        { id: 'w_mt_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'g_max_temp', toPinId: 'vcc', color: '#f59e0b' },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_mt_p', fromBoxId: 'g_max_temp', fromPinId: 'tp', toTargetId: 't_mt_p', color: isRtd ? '#f43f5e' : '#f59e0b' },
        { id: 'bt_mt_m', fromBoxId: 'g_max_temp', fromPinId: 'tm', toTargetId: 't_mt_m', color: isRtd ? '#38bdf8' : '#f43f5e' },
      ],
      picoToTarget: [],
      railBridges: [],
      busBridges: isRtd ? [] : [{ id: 'bbr_tc_10n', label: '10 nF', partType: 'capacitor', fromWireId: 'bt_mt_p', toWireId: 'bt_mt_m' }],
      powerSupplies: [],
      powerWires: [],
    };
  }

  return null;
}

/**
 * Builds a single-cable bundled multi-sensor bus schematic (Davis Vantage Pro2 Console 20-Pin,
 * Direct Cabled ISS Single RJ11 COMM + Ext 9-12VDC PSU, Wireless RFM69, RS-485 Modbus, CAN BMS, 1-Wire)
 * where ALL checked sensors travel over ONE shared bus cable instead of fake duplicate cables!
 */
function buildBundledBusSchematic(
  title: string,
  activePins: PinBinding[],
  plan: BundledBusPlan,
): SchematicGraph {
  const clean = cleanTargetTitle(title);
  const enabled = plan.enabledChannels;
  const outdoorChs = enabled.filter((c) => c.source_group !== 'indoor_console');
  const indoorChs = enabled.filter((c) => c.source_group === 'indoor_console');
  const summarizeChs = (list: typeof enabled, maxItems = 4) => {
    const shown = list.slice(0, maxItems).map((c) => `${c.label} (${c.unit})`);
    return list.length > maxItems ? `${shown.join(' · ')} +${list.length - maxItems} more` : shown.join(' · ');
  };

  // 1. Direct Cabled ISS RJ11 COMM Line (Skipping Indoor Console + External 9-12VDC PSU)
  if (plan.interfaceId === 'wx_cabled_iss_rj11') {
    const tx = resolveGpioPhys(activePins, ['tx'], 0);
    const rx = resolveGpioPhys(activePins, ['rx'], 1);
    const de = resolveGpioPhys(activePins, ['de_re'], 2);

    const sensorTargets: TargetTerminal[] = [
      {
        id: 't_iss_comm',
        label: 'ISS SIM · COMM Jack (1× RJ11)',
        sublabel: 'Single 4-wire cable carries Power + ALL outdoor sensors',
        color: '#f59e0b',
        badge: `${outdoorChs.length} CH`,
        alignBoxId: 'bus_iss_rj11',
        alignPinId: 'out_a',
      },
      {
        id: 't_iss_b',
        label: 'ISS SIM · Differential Data B-',
        sublabel: '2.5 s multiplexed digital packet stream',
        color: '#38bdf8',
        badge: 'RS-485',
        alignBoxId: 'bus_iss_rj11',
        alignPinId: 'out_b',
      },
      {
        id: 't_iss_pwr',
        label: 'ISS SIM · +9–12VDC & GND',
        sublabel: 'Supplied by External PSU (Console skipped!)',
        color: '#f43f5e',
        badge: '9–12VDC',
        alignBoxId: 'bus_iss_rj11',
        alignPinId: 'out_g',
      },
    ];

    // Add concise multiplexed sensor readout rows right inside the single outdoor ISS SIM node!
    if (outdoorChs.length > 0) {
      const half = Math.ceil(outdoorChs.length / 2);
      const row1 = outdoorChs.slice(0, half);
      const row2 = outdoorChs.slice(half);
      sensorTargets.push({
        id: 't_iss_grp1',
        label: `SIM Sensors: ${row1.map((c) => c.label).join(', ')}`,
        sublabel: row1.map((c) => `${c.address} (${c.unit})`).join(' · '),
        color: '#10b981',
        badge: 'MUX',
      });
      if (row2.length > 0) {
        sensorTargets.push({
          id: 't_iss_grp2',
          label: `SIM Sensors: ${row2.map((c) => c.label).join(', ')}`,
          sublabel: row2.map((c) => `${c.address} (${c.unit})`).join(' · '),
          color: '#10b981',
          badge: 'MUX',
        });
      }
    }

    return {
      targetTitle: `${clean} — Outdoor ISS (SIM Board)`,
      targetSubtitle: `Single 4-Wire RJ11 COMM · ${outdoorChs.length} Sensors Multiplexed`,
      hasTwoStages: true,
      hasIsolation: false,
      safetyBanners: [
        {
          title: 'External 9–12VDC ISS Power Safety',
          text: 'Keep +9–12VDC strictly on RJ11 Yellow (Pin 4) — NEVER connect to 3.3V/5V MCU pins! Verify straight-through cable (not reversed phone handset cord).',
        },
      ],
      boxes: [
        {
          id: 'bus_iss_sp3485',
          column: 0,
          title: 'SP3485 (3.3V)',
          subtitle: 'RS-485 Receiver (RX Only)',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'di', label: 'DI (TX)', side: 'left', color: '#38bdf8' },
            { id: 'ro', label: 'RO (RX)', side: 'left', color: '#10b981' },
            { id: 'de', label: 'DE + /RE (LOW)', side: 'left', color: '#a78bfa' },
            { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
            { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'a', label: 'A (D+)', side: 'right', color: '#f59e0b' },
            { id: 'b', label: 'B (D-)', side: 'right', color: '#38bdf8' },
            { id: 'rgnd', label: 'GND', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 48 },
        },
        {
          id: 'bus_iss_rj11',
          column: 1,
          title: 'RJ11 6P4C · ISS COMM',
          subtitle: '1× Straight-Through Cable',
          accentColor: '#f59e0b',
          leftPins: [
            { id: 'p2', label: 'P2 Red · A (D+)', side: 'left', color: '#f59e0b' },
            { id: 'p3', label: 'P3 Grn · B (D-)', side: 'left', color: '#38bdf8' },
            { id: 'p1', label: 'P1 Blk · GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'out_a', label: 'Red · COMM A+', side: 'right', color: '#f59e0b' },
            { id: 'out_b', label: 'Grn · COMM B-', side: 'right', color: '#38bdf8' },
            { id: 'out_g', label: 'Yel+12V / Blk GND', side: 'right', color: '#f43f5e' },
          ],
          bottomPins: [
            { id: 'p4_v', label: 'P4 Yel (+9–12V)', side: 'bottom', color: '#f43f5e' },
          ],
          rowGaps: { 0: 48 },
        },
      ],
      targets: sensorTargets,
      picoToBox: [
        { id: 'w_iss_tx', picoPhys: tx.phys, picoTag: `GP${tx.gpio}`, toBoxId: 'bus_iss_sp3485', toPinId: 'di', color: '#38bdf8' },
        { id: 'w_iss_rx', picoPhys: rx.phys, picoTag: `GP${rx.gpio}`, toBoxId: 'bus_iss_sp3485', toPinId: 'ro', color: '#10b981' },
        { id: 'w_iss_de', picoPhys: de.phys, picoTag: `GP${de.gpio}`, toBoxId: 'bus_iss_sp3485', toPinId: 'de', color: '#a78bfa' },
        { id: 'w_iss_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'bus_iss_sp3485', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_iss_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'bus_iss_sp3485', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [
        { id: 'bb_iss_a', fromBoxId: 'bus_iss_sp3485', fromPinId: 'a', toBoxId: 'bus_iss_rj11', toPinId: 'p2', color: '#f59e0b' },
        { id: 'bb_iss_b', fromBoxId: 'bus_iss_sp3485', fromPinId: 'b', toBoxId: 'bus_iss_rj11', toPinId: 'p3', color: '#38bdf8' },
        { id: 'bb_iss_g', fromBoxId: 'bus_iss_sp3485', fromPinId: 'rgnd', toBoxId: 'bus_iss_rj11', toPinId: 'p1', color: '#94a3b8', dashed: true },
      ],
      busBridges: [
        { id: 'bbr_iss_120', label: '120 Ω', partType: 'resistor', fromWireId: 'bb_iss_a', toWireId: 'bb_iss_b' },
      ],
      boxToTarget: [
        { id: 'bt_iss_a', fromBoxId: 'bus_iss_rj11', fromPinId: 'out_a', toTargetId: 't_iss_comm', color: '#f59e0b', wireTag: '1× RJ11' },
        { id: 'bt_iss_b', fromBoxId: 'bus_iss_rj11', fromPinId: 'out_b', toTargetId: 't_iss_b', color: '#38bdf8' },
        { id: 'bt_iss_g', fromBoxId: 'bus_iss_rj11', fromPinId: 'out_g', toTargetId: 't_iss_pwr', color: '#f43f5e' },
      ],
      picoToTarget: [],
      railBridges: [],
      powerSupplies: [
        {
          id: 'psu_iss_12v',
          title: 'External 9V–12VDC ISS Power Supply',
          voltage: '9–12VDC (≥250 mA)',
          groundRelation: 'tied_gnd',
          groundNote: '0V TIED TO MCU GND (Powers Outdoor ISS SIM)',
          terminals: [
            { id: 'gnd', label: '0V (TIED)', color: '#94a3b8', isGround: true },
            { id: 'vp', label: '+9–12VDC', color: '#f43f5e' },
          ],
        },
      ],
      powerWires: [
        {
          id: 'pw_iss_12v',
          fromSupplyId: 'psu_iss_12v',
          fromTerminalId: 'vp',
          toBoxId: 'bus_iss_rj11',
          toPinId: 'p4_v',
          color: '#f43f5e',
          wireTag: '+9–12V',
        },
      ],
    };
  }

  // 2. Vantage Pro2 Console 20-Pin WeatherLink Header (Includes Indoor Sensors + Console Powers ISS!)
  if (plan.interfaceId === 'wx_console_uart') {
    const tx = resolveGpioPhys(activePins, ['tx'], 0);
    const rx = resolveGpioPhys(activePins, ['rx'], 1);

    const targets: TargetTerminal[] = [
      {
        id: 't_con_uart',
        label: 'Console LOOP / LOOP2 UART',
        sublabel: `19200 8N1 3.3V TTL · ${enabled.length} total channels`,
        color: '#38bdf8',
        badge: `${enabled.length} CH`,
        alignBoxId: 'bus_con_20p',
        alignPinId: 'loop',
      },
    ];
    if (indoorChs.length > 0) {
      targets.push({
        id: 't_con_in',
        label: 'Built-In Indoor Console Sensors',
        sublabel: summarizeChs(indoorChs, 4),
        color: '#a78bfa',
        badge: 'INDOOR',
      });
    }
    if (outdoorChs.length > 0) {
      targets.push({
        id: 't_con_out',
        label: 'Existing Single RJ11 → Outdoor ISS',
        sublabel: summarizeChs(outdoorChs, 5),
        color: '#10b981',
        badge: `${outdoorChs.length} OUT`,
      });
    }
    targets.push({
      id: 't_con_pwr',
      label: 'Console 5VDC Adapter + ISS Power',
      sublabel: 'Console powers outdoor ISS over existing RJ11!',
      color: '#f59e0b',
      badge: 'CONSOLE PSU',
    });

    return {
      targetTitle: `${clean} — Console + Outdoor ISS`,
      targetSubtitle: `20-Pin WeatherLink Header · ${enabled.length} Channels (Outdoor + Indoor)`,
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners: [
        {
          title: '20-Pin Back-View Orientation & 3.3V Logic (Pin 1 = Bottom-Right)',
          text: 'Viewed from back of Console: Pin 5 (RXD0) ← MCU TX, Pin 6 (TXD0) → MCU RX, Pin 15 or 16 = GND. Do NOT connect Pin 7 (RST), Pin 8 (PC4), Pin 13/14 (VCC), or Pin 18 (DC IN)!',
        },
      ],
      boxes: [
        {
          id: 'bus_con_20p',
          column: 0,
          title: '20-Pin WeatherLink',
          subtitle: 'Back View · P1 Bottom-Right',
          accentColor: '#38bdf8',
          catalogId: 'passive_basic_terminal_2pin',
          leftPins: [
            { id: 'rxd', label: 'Pin 5 · RXD0 (In)', side: 'left', color: '#38bdf8' },
            { id: 'txd', label: 'Pin 6 · TXD0 (Out)', side: 'left', color: '#10b981' },
            { id: 'gnd', label: 'Pin 15/16 · GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'loop', label: 'LOOP / LOOP2 Stream', side: 'right', color: '#38bdf8' },
          ],
        },
      ],
      targets,
      picoToBox: [
        { id: 'w_con_tx', picoPhys: tx.phys, picoTag: `GP${tx.gpio}`, toBoxId: 'bus_con_20p', toPinId: 'rxd', color: '#38bdf8' },
        { id: 'w_con_rx', picoPhys: rx.phys, picoTag: `GP${rx.gpio}`, toBoxId: 'bus_con_20p', toPinId: 'txd', color: '#10b981' },
        { id: 'w_con_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'bus_con_20p', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_con_loop', fromBoxId: 'bus_con_20p', fromPinId: 'loop', toTargetId: 't_con_uart', color: '#38bdf8', wireTag: '19200' },
      ],
      picoToTarget: [],
      railBridges: [],
      powerSupplies: [
        {
          id: 'psu_con_5v',
          title: 'Davis Console 5VDC Wall Adapter',
          voltage: '5VDC (Original Console Supply)',
          groundRelation: 'tied_gnd',
          groundNote: 'CONSOLE POWERS OUTDOOR ISS OVER EXISTING RJ11',
          terminals: [
            { id: 'gnd', label: 'GND (Shared)', color: '#94a3b8', isGround: true },
            { id: 'vp', label: '5VDC Barrel', color: '#f59e0b' },
          ],
        },
      ],
      powerWires: [
        {
          id: 'pw_con_5v',
          fromSupplyId: 'psu_con_5v',
          fromTerminalId: 'vp',
          toTargetId: 't_con_pwr',
          color: '#f59e0b',
          wireTag: 'Console PSU',
        },
      ],
    };
  }

  // 3. Wireless 915/868 MHz RFM69HCW SPI Radio
  if (plan.interfaceId === 'wx_rfm69') {
    return {
      targetTitle: `${clean} — Wireless Outdoor ISS`,
      targetSubtitle: `915/868 MHz RF · ${outdoorChs.length} Channels Received Wirelessly`,
      hasTwoStages: false,
      hasIsolation: true,
      safetyBanners: [],
      boxes: [
        {
          id: 'bus_rf_box',
          column: 0,
          title: 'RFM69HCW / CC1101',
          subtitle: '3.3V SPI · 915/868 MHz',
          accentColor: '#38bdf8',
          isolated: true,
          isolationLabel: 'RF',
          leftPins: [
            { id: 'vcc', label: 'VCC (3.3V)', side: 'left', color: '#f59e0b' },
            { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
            { id: 'sck', label: 'SCK', side: 'left', color: '#38bdf8' },
            { id: 'mosi', label: 'MOSI', side: 'left', color: '#38bdf8' },
            { id: 'miso', label: 'MISO', side: 'left', color: '#10b981' },
            { id: 'cs', label: 'CS', side: 'left', color: '#a78bfa' },
          ],
          rightPins: [
            { id: 'ant', label: 'ANT (82mm)', side: 'right', color: '#f59e0b' },
          ],
          rowGaps: { 0: 50 },
        },
      ],
      targets: [
        {
          id: 't_rf_iss',
          label: `Wireless ISS (${outdoorChs.length} Channels)`,
          sublabel: summarizeChs(outdoorChs, 5),
          color: '#f59e0b',
          badge: 'WIRELESS',
          alignBoxId: 'bus_rf_box',
          alignPinId: 'ant',
        },
      ],
      picoToBox: [
        { id: 'w_brf_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'bus_rf_box', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_brf_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'bus_rf_box', toPinId: 'gnd', color: '#94a3b8', dashed: true },
        { id: 'w_brf_sck', picoPhys: 24, picoTag: 'GP18', toBoxId: 'bus_rf_box', toPinId: 'sck', color: '#38bdf8' },
        { id: 'w_brf_mosi', picoPhys: 25, picoTag: 'GP19', toBoxId: 'bus_rf_box', toPinId: 'mosi', color: '#38bdf8' },
        { id: 'w_brf_miso', picoPhys: 21, picoTag: 'GP16', toBoxId: 'bus_rf_box', toPinId: 'miso', color: '#10b981' },
        { id: 'w_brf_cs', picoPhys: 22, picoTag: 'GP17', toBoxId: 'bus_rf_box', toPinId: 'cs', color: '#a78bfa' },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_brf', fromBoxId: 'bus_rf_box', fromPinId: 'ant', toTargetId: 't_rf_iss', color: '#f59e0b', dashed: true, wireTag: '915 MHz' },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_brf_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_brf_vcc', toRailPhys: 38, toRailTag: 'GND', toWireId: 'w_brf_gnd' },
      ],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 4. Standalone Bare Anemometer (Davis 6410 Direct — No ISS SIM)
  if (plan.interfaceId === 'wx_rj11_wind') {
    const spd = resolveGpioPhys(activePins, ['speed'], 14);
    const vane = resolveGpioPhys(activePins, ['vane'], 26);
    return {
      targetTitle: 'Standalone Bare Anemometer (6410)',
      targetSubtitle: 'Direct 4-Wire Wind Sensor (No ISS SIM Board)',
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners: [],
      boxes: [
        {
          id: 'bus_w6410',
          column: 0,
          title: 'RJ11/RJ12 · 6410 Wind',
          subtitle: 'Bare Anemometer Lead Only',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'vref', label: 'Yellow · +3V3 Ref', side: 'left', color: '#f59e0b' },
            { id: 'spd', label: 'Black · Speed Reed', side: 'left', color: '#38bdf8' },
            { id: 'gnd', label: 'Red · Common GND', side: 'left', color: '#94a3b8' },
            { id: 'vane', label: 'Green · Vane Wiper', side: 'left', color: '#10b981' },
          ],
          rightPins: [
            { id: 'o1', label: '20 kΩ Pot +3.3V', side: 'right', color: '#f59e0b' },
            { id: 'o2', label: 'Reed Switch', side: 'right', color: '#38bdf8' },
            { id: 'o3', label: 'Common Return', side: 'right', color: '#94a3b8' },
            { id: 'o4', label: 'Vane Wiper', side: 'right', color: '#10b981' },
          ],
          rowGaps: { 0: 52, 1: 52, 2: 28 },
        },
      ],
      targets: [
        { id: 't_b6_v', label: 'Wind Vane +3.3V Ref', sublabel: '20 kΩ pot top leg', color: '#f59e0b', alignBoxId: 'bus_w6410', alignPinId: 'o1' },
        { id: 't_b6_s', label: 'Wind Speed Reed (mph)', sublabel: '1 Hz = 2.25 mph', color: '#38bdf8', badge: 'PULSE', alignBoxId: 'bus_w6410', alignPinId: 'o2' },
        { id: 't_b6_g', label: 'Common Return GND', sublabel: 'Shared reed + vane', color: '#94a3b8', alignBoxId: 'bus_w6410', alignPinId: 'o3' },
        { id: 't_b6_d', label: 'Wind Direction (°)', sublabel: '0–3.3V = 0–360°', color: '#10b981', badge: 'ADC', alignBoxId: 'bus_w6410', alignPinId: 'o4' },
      ],
      picoToBox: [
        { id: 'w_b6_v', picoPhys: 36, picoTag: '3V3', toBoxId: 'bus_w6410', toPinId: 'vref', color: '#f59e0b' },
        { id: 'w_b6_s', picoPhys: spd.phys, picoTag: `GP${spd.gpio}`, toBoxId: 'bus_w6410', toPinId: 'spd', color: '#38bdf8' },
        { id: 'w_b6_g', picoPhys: 33, picoTag: 'AGND', toBoxId: 'bus_w6410', toPinId: 'gnd', color: '#94a3b8', dashed: true },
        { id: 'w_b6_d', picoPhys: vane.phys, picoTag: `GP${vane.gpio}`, toBoxId: 'bus_w6410', toPinId: 'vane', color: '#10b981' },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_b6_v', fromBoxId: 'bus_w6410', fromPinId: 'o1', toTargetId: 't_b6_v', color: '#f59e0b' },
        { id: 'bt_b6_s', fromBoxId: 'bus_w6410', fromPinId: 'o2', toTargetId: 't_b6_s', color: '#38bdf8' },
        { id: 'bt_b6_g', fromBoxId: 'bus_w6410', fromPinId: 'o3', toTargetId: 't_b6_g', color: '#94a3b8', dashed: true },
        { id: 'bt_b6_d', fromBoxId: 'bus_w6410', fromPinId: 'o4', toTargetId: 't_b6_d', color: '#10b981' },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_b6_pu', label: '10 kΩ', partType: 'resistor', fromWireId: 'w_b6_s', toRailPhys: 36, toRailTag: '3V3', toWireId: 'w_b6_v' },
        { id: 'br_b6_c', label: '100 nF', partType: 'capacitor', fromWireId: 'w_b6_s', toRailPhys: 33, toRailTag: 'AGND', toWireId: 'w_b6_g' },
      ],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 5. CANopen / Solar BMS over Single RJ45 Cable
  if (plan.interfaceId === 'can_rj45') {
    return {
      targetTitle: clean,
      targetSubtitle: `Single CAN RJ45 Bus · ${enabled.length} Address-Mapped Frames`,
      hasTwoStages: true,
      hasIsolation: false,
      safetyBanners: [],
      boxes: [
        {
          id: 'bus_can_mcp',
          column: 0,
          title: 'MCP2515 CAN',
          subtitle: '3.3V SPI + SN65HVD230',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'sck', label: 'SCK', side: 'left', color: '#38bdf8' },
            { id: 'mosi', label: 'MOSI', side: 'left', color: '#38bdf8' },
            { id: 'miso', label: 'MISO', side: 'left', color: '#10b981' },
            { id: 'cs', label: 'CS', side: 'left', color: '#a78bfa' },
            { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
            { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'ch', label: 'CAN_H', side: 'right', color: '#f59e0b' },
            { id: 'cl', label: 'CAN_L', side: 'right', color: '#38bdf8' },
            { id: 'cg', label: 'CAN_GND', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 48 },
        },
        {
          id: 'bus_can_rj45',
          column: 1,
          title: 'RJ45 (CiA 303-1)',
          subtitle: '1× Cat5e · Check P4/P5',
          accentColor: '#f59e0b',
          leftPins: [
            { id: 'h', label: 'CAN_H', side: 'left', color: '#f59e0b' },
            { id: 'l', label: 'CAN_L', side: 'left', color: '#38bdf8' },
            { id: 'g', label: 'CAN_GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'oh', label: 'Bus CAN_H', side: 'right', color: '#f59e0b' },
            { id: 'ol', label: 'Bus CAN_L', side: 'right', color: '#38bdf8' },
            { id: 'og', label: 'Bus GND', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 48 },
        },
      ],
      targets: [
        { id: 't_bc_h', label: 'CAN_H (Single RJ45)', sublabel: summarizeChs(enabled, 4), color: '#f59e0b', badge: `${enabled.length} CH`, alignBoxId: 'bus_can_rj45', alignPinId: 'oh' },
        { id: 't_bc_l', label: 'CAN_L (Twisted Pair)', sublabel: '500 kbps · 120 Ω term', color: '#38bdf8', badge: 'CAN', alignBoxId: 'bus_can_rj45', alignPinId: 'ol' },
        { id: 't_bc_g', label: 'CAN Reference GND', sublabel: 'Keep battery DC+ off MCU!', color: '#94a3b8', alignBoxId: 'bus_can_rj45', alignPinId: 'og' },
      ],
      picoToBox: [
        { id: 'w_bc_sck', picoPhys: 24, picoTag: 'GP18', toBoxId: 'bus_can_mcp', toPinId: 'sck', color: '#38bdf8' },
        { id: 'w_bc_mo', picoPhys: 25, picoTag: 'GP19', toBoxId: 'bus_can_mcp', toPinId: 'mosi', color: '#38bdf8' },
        { id: 'w_bc_mi', picoPhys: 21, picoTag: 'GP16', toBoxId: 'bus_can_mcp', toPinId: 'miso', color: '#10b981' },
        { id: 'w_bc_cs', picoPhys: 22, picoTag: 'GP17', toBoxId: 'bus_can_mcp', toPinId: 'cs', color: '#a78bfa' },
        { id: 'w_bc_v', picoPhys: 36, picoTag: '3V3', toBoxId: 'bus_can_mcp', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_bc_g', picoPhys: 38, picoTag: 'GND', toBoxId: 'bus_can_mcp', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [
        { id: 'bb_bc_h', fromBoxId: 'bus_can_mcp', fromPinId: 'ch', toBoxId: 'bus_can_rj45', toPinId: 'h', color: '#f59e0b' },
        { id: 'bb_bc_l', fromBoxId: 'bus_can_mcp', fromPinId: 'cl', toBoxId: 'bus_can_rj45', toPinId: 'l', color: '#38bdf8' },
        { id: 'bb_bc_g', fromBoxId: 'bus_can_mcp', fromPinId: 'cg', toBoxId: 'bus_can_rj45', toPinId: 'g', color: '#94a3b8', dashed: true },
      ],
      busBridges: [{ id: 'bbr_bc_120', label: '120 Ω', partType: 'resistor', fromWireId: 'bb_bc_h', toWireId: 'bb_bc_l' }],
      boxToTarget: [
        { id: 'bt_bc_h', fromBoxId: 'bus_can_rj45', fromPinId: 'oh', toTargetId: 't_bc_h', color: '#f59e0b' },
        { id: 'bt_bc_l', fromBoxId: 'bus_can_rj45', fromPinId: 'ol', toTargetId: 't_bc_l', color: '#38bdf8' },
        { id: 'bt_bc_g', fromBoxId: 'bus_can_rj45', fromPinId: 'og', toTargetId: 't_bc_g', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 6. 1-Wire RJ45 Multi-Probe Chain
  if (plan.interfaceId === 'onewire_rj45') {
    const dq = resolveGpioPhys(activePins, ['data'], 15);
    return {
      targetTitle: clean,
      targetSubtitle: `Single 1-Wire Bus · ${enabled.length} ROM-Addressed Probes`,
      hasTwoStages: false,
      hasIsolation: false,
      safetyBanners: [],
      boxes: [
        {
          id: 'bus_ow_rj45',
          column: 0,
          title: 'RJ45 8P8C (1-Wire)',
          subtitle: 'Single DQ Bus + 4.7 kΩ PU',
          accentColor: '#38bdf8',
          leftPins: [
            { id: 'vcc', label: '3V3 (+V)', side: 'left', color: '#f59e0b' },
            { id: 'dq', label: 'DQ Data', side: 'left', color: '#38bdf8' },
            { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
          ],
          rightPins: [
            { id: 'ov', label: 'Chain +3V3', side: 'right', color: '#f59e0b' },
            { id: 'od', label: 'Chain DQ', side: 'right', color: '#38bdf8' },
            { id: 'og', label: 'Chain GND', side: 'right', color: '#94a3b8' },
          ],
          rowGaps: { 0: 50 },
        },
      ],
      targets: [
        { id: 't_ow_v', label: 'Daisy-Chain +3.3V', sublabel: 'Powers all probes', color: '#f59e0b', alignBoxId: 'bus_ow_rj45', alignPinId: 'ov' },
        { id: 't_ow_d', label: `${enabled.length}× 1-Wire Probes (Shared DQ)`, sublabel: summarizeChs(enabled, 4), color: '#38bdf8', badge: '1-WIRE', alignBoxId: 'bus_ow_rj45', alignPinId: 'od' },
        { id: 't_ow_g', label: 'Daisy-Chain GND', sublabel: 'Common return', color: '#94a3b8', alignBoxId: 'bus_ow_rj45', alignPinId: 'og' },
      ],
      picoToBox: [
        { id: 'w_bow_v', picoPhys: 36, picoTag: '3V3', toBoxId: 'bus_ow_rj45', toPinId: 'vcc', color: '#f59e0b' },
        { id: 'w_bow_d', picoPhys: dq.phys, picoTag: `GP${dq.gpio}`, toBoxId: 'bus_ow_rj45', toPinId: 'dq', color: '#38bdf8' },
        { id: 'w_bow_g', picoPhys: 38, picoTag: 'GND', toBoxId: 'bus_ow_rj45', toPinId: 'gnd', color: '#94a3b8', dashed: true },
      ],
      boxToBox: [],
      boxToTarget: [
        { id: 'bt_bow_v', fromBoxId: 'bus_ow_rj45', fromPinId: 'ov', toTargetId: 't_ow_v', color: '#f59e0b' },
        { id: 'bt_bow_d', fromBoxId: 'bus_ow_rj45', fromPinId: 'od', toTargetId: 't_ow_d', color: '#38bdf8' },
        { id: 'bt_bow_g', fromBoxId: 'bus_ow_rj45', fromPinId: 'og', toTargetId: 't_ow_g', color: '#94a3b8', dashed: true },
      ],
      picoToTarget: [],
      railBridges: [
        { id: 'br_bow_pu', label: '4.7 kΩ', partType: 'resistor', fromWireId: 'w_bow_d', toRailPhys: 36, toRailTag: '3V3', toWireId: 'w_bow_v' },
      ],
      powerSupplies: [],
      powerWires: [],
    };
  }

  // 7. Default: RS-485 Modbus RTU Single RJ45 Cable (wx_rs485 / rs485_rj45)
  const tx = resolveGpioPhys(activePins, ['tx'], 0);
  const rx = resolveGpioPhys(activePins, ['rx'], 1);
  const de = resolveGpioPhys(activePins, ['de_re'], 2);
  const targets: TargetTerminal[] = [
    {
      id: 't_bmb_a',
      label: 'RS-485 Data A (D+)',
      sublabel: `Single Bus · ${enabled.length} Register Channels`,
      color: '#f59e0b',
      badge: `${enabled.length} CH`,
      alignBoxId: 'bus_mb_rj45',
      alignPinId: 'out_a',
    },
    {
      id: 't_bmb_b',
      label: 'RS-485 Data B (D-)',
      sublabel: 'Twisted pair w/ 120 Ω term',
      color: '#38bdf8',
      badge: 'MODBUS',
      alignBoxId: 'bus_mb_rj45',
      alignPinId: 'out_b',
    },
    {
      id: 't_bmb_g',
      label: 'RS-485 Reference GND',
      sublabel: 'External power stays off MCU!',
      color: '#94a3b8',
      alignBoxId: 'bus_mb_rj45',
      alignPinId: 'out_g',
    },
  ];
  if (enabled.length > 0) {
    targets.push({
      id: 't_bmb_chs',
      label: `Mapped Registers (${enabled.length})`,
      sublabel: summarizeChs(enabled, 5),
      color: '#10b981',
      badge: 'MUX',
    });
  }

  return {
    targetTitle: clean,
    targetSubtitle: `Single RS-485 Modbus Bus · ${enabled.length} Channels`,
    hasTwoStages: true,
    hasIsolation: false,
    safetyBanners: [],
    boxes: [
      {
        id: 'bus_mb_sp3485',
        column: 0,
        title: 'SP3485 (3.3V)',
        subtitle: 'RS-485 Transceiver',
        accentColor: '#38bdf8',
        leftPins: [
          { id: 'di', label: 'DI (TX)', side: 'left', color: '#38bdf8' },
          { id: 'ro', label: 'RO (RX)', side: 'left', color: '#10b981' },
          { id: 'de', label: 'DE + /RE', side: 'left', color: '#a78bfa' },
          { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
          { id: 'gnd', label: 'GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'a', label: 'A (D+)', side: 'right', color: '#f59e0b' },
          { id: 'b', label: 'B (D-)', side: 'right', color: '#38bdf8' },
          { id: 'rgnd', label: 'GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 48 },
      },
      {
        id: 'bus_mb_rj45',
        column: 1,
        title: 'RJ45 8P8C Breakout',
        subtitle: '1× Cat5e · Verify Pinout',
        accentColor: '#f59e0b',
        leftPins: [
          { id: 'p4', label: 'Pin 4 · A (D+)', side: 'left', color: '#f59e0b' },
          { id: 'p5', label: 'Pin 5 · B (D-)', side: 'left', color: '#38bdf8' },
          { id: 'p78', label: 'Pins 7/8 · GND', side: 'left', color: '#94a3b8' },
        ],
        rightPins: [
          { id: 'out_a', label: 'Bus A (D+)', side: 'right', color: '#f59e0b' },
          { id: 'out_b', label: 'Bus B (D-)', side: 'right', color: '#38bdf8' },
          { id: 'out_g', label: 'Bus GND', side: 'right', color: '#94a3b8' },
        ],
        rowGaps: { 0: 48 },
      },
    ],
    targets,
    picoToBox: [
      { id: 'w_bmb_tx', picoPhys: tx.phys, picoTag: `GP${tx.gpio}`, toBoxId: 'bus_mb_sp3485', toPinId: 'di', color: '#38bdf8' },
      { id: 'w_bmb_rx', picoPhys: rx.phys, picoTag: `GP${rx.gpio}`, toBoxId: 'bus_mb_sp3485', toPinId: 'ro', color: '#10b981' },
      { id: 'w_bmb_de', picoPhys: de.phys, picoTag: `GP${de.gpio}`, toBoxId: 'bus_mb_sp3485', toPinId: 'de', color: '#a78bfa' },
      { id: 'w_bmb_vcc', picoPhys: 36, picoTag: '3V3', toBoxId: 'bus_mb_sp3485', toPinId: 'vcc', color: '#f59e0b' },
      { id: 'w_bmb_gnd', picoPhys: 38, picoTag: 'GND', toBoxId: 'bus_mb_sp3485', toPinId: 'gnd', color: '#94a3b8', dashed: true },
    ],
    boxToBox: [
      { id: 'bb_bmb_a', fromBoxId: 'bus_mb_sp3485', fromPinId: 'a', toBoxId: 'bus_mb_rj45', toPinId: 'p4', color: '#f59e0b' },
      { id: 'bb_bmb_b', fromBoxId: 'bus_mb_sp3485', fromPinId: 'b', toBoxId: 'bus_mb_rj45', toPinId: 'p5', color: '#38bdf8' },
      { id: 'bb_bmb_g', fromBoxId: 'bus_mb_sp3485', fromPinId: 'rgnd', toBoxId: 'bus_mb_rj45', toPinId: 'p78', color: '#94a3b8', dashed: true },
    ],
    busBridges: [{ id: 'bbr_bmb_120', label: '120 Ω', partType: 'resistor', fromWireId: 'bb_bmb_a', toWireId: 'bb_bmb_b' }],
    boxToTarget: [
      { id: 'bt_bmb_a', fromBoxId: 'bus_mb_rj45', fromPinId: 'out_a', toTargetId: 't_bmb_a', color: '#f59e0b' },
      { id: 'bt_bmb_b', fromBoxId: 'bus_mb_rj45', fromPinId: 'out_b', toTargetId: 't_bmb_b', color: '#38bdf8' },
      { id: 'bt_bmb_g', fromBoxId: 'bus_mb_rj45', fromPinId: 'out_g', toTargetId: 't_bmb_g', color: '#94a3b8', dashed: true },
    ],
    picoToTarget: [],
    railBridges: [],
    powerSupplies: [
      {
        id: 'psu_bmb_ext',
        title: 'External 12–24VDC Sensor / Meter PSU',
        voltage: '12–24VDC (or AC Panel)',
        groundRelation: 'isolated',
        groundNote: 'KEEP EXTERNAL POWER OFF MCU PINS!',
        terminals: [{ id: 'pwr', label: 'Ext Power', color: '#f43f5e' }],
      },
    ],
    powerWires: [],
  };
}

function appendHandshakeWires(
  graph: SchematicGraph,
  activePins: PinBinding[],
  handshakeSteps?: HandshakeStep[],
  spiSlave?: SpiSlaveConfig | null,
): SchematicGraph {
  const slaveOn = Boolean(spiSlave?.enabled);
  if ((!handshakeSteps || handshakeSteps.length === 0) && !slaveOn) return graph;
  const referencedRoles = new Set<string>();
  for (const s of handshakeSteps ?? []) {
    if (s.pin_role) referencedRoles.add(s.pin_role);
    if (s.trigger_pin_role) referencedRoles.add(s.trigger_pin_role);
    if (s.condition_pin_role) referencedRoles.add(s.condition_pin_role);
  }
  for (const p of activePins) {
    if (p.mode.startsWith('spi_')) referencedRoles.add(p.role);
  }
  if (referencedRoles.size === 0) return graph;

  const wiredPhys = new Set<number>();
  for (const w of graph.picoToBox) wiredPhys.add(w.picoPhys);
  for (const w of graph.picoToTarget) wiredPhys.add(w.picoPhys);

  const extraTargets: TargetTerminal[] = [];
  const extraWires: PicoToTargetWire[] = [];

  const spiSlaveLabels: Record<string, { label: string; sub: string }> = {
    spi_mosi: { label: 'Master MOSI → SPIx RX', sub: 'SPI Slave input from board' },
    spi_miso: { label: 'Master MISO ← SPIx TX', sub: 'SPI Slave response output' },
    spi_sck: { label: 'Master SCK → SPIx SCK', sub: 'SPI Slave clock input' },
    spi_cs: { label: 'Master CS → SPIx CSn', sub: 'SPI Slave chip select' },
  };

  const fallbackSlots = [19, 20, 21, 22, 24, 25, 26, 27, 29, 14, 15, 16, 17];
  for (const pin of activePins) {
    if (!referencedRoles.has(pin.role)) continue;
    const rawPhys = gpioToPhysicalPin(pin.gpio);
    if (rawPhys !== null && wiredPhys.has(rawPhys)) continue;
    const phys = rawPhys ?? fallbackSlots.find((s) => !wiredPhys.has(s)) ?? 19;
    wiredPhys.add(phys);
    const slvInfo = slaveOn ? spiSlaveLabels[pin.mode] : undefined;
    const triggers = Array.from(
      new Set(
        (handshakeSteps ?? [])
          .filter(
            (s) =>
              s.pin_role === pin.role ||
              s.trigger_pin_role === pin.role ||
              s.condition_pin_role === pin.role,
          )
          .map((s) => s.trigger.replace(/_/g, '-')),
      ),
    ).join(', ');
    const pullLabel = pin.pull ? ` · ${pin.pull}` : '';
    const targetId = `t_hs_${pin.role}_${pin.gpio}`;
    extraTargets.push({
      id: targetId,
      label: slvInfo ? slvInfo.label : `Handshake: ${pin.role.toUpperCase()}`,
      sublabel: slvInfo ? slvInfo.sub : `${pin.mode}${pullLabel} · ${triggers || 'handshake'}`,
      color: slvInfo ? '#38bdf8' : '#a78bfa',
      badge: slvInfo ? 'SPI SLAVE' : 'HANDSHAKE',
    });
    extraWires.push({
      id: `w_hs_${pin.role}_${pin.gpio}`,
      picoPhys: phys,
      picoTag: `GP${pin.gpio}`,
      toTargetId: targetId,
      color: slvInfo ? '#38bdf8' : '#a78bfa',
    });
  }

  if (extraTargets.length === 0) return graph;
  return {
    ...graph,
    targets: [...graph.targets, ...extraTargets],
    picoToTarget: [...graph.picoToTarget, ...extraWires],
  };
}

export function buildSchematicGraph(
  title: string,
  pinGuide: ModulePinGuide[],
  activePins: PinBinding[],
  inlineComponents: InlineComponent[],
  retrofitPlan?: ApplianceRetrofitPlan | null,
  supplyVoltage?: string,
  bundledBusPlan?: BundledBusPlan | null,
  handshakeSteps?: HandshakeStep[],
  spiSlave?: SpiSlaveConfig | null,
): SchematicGraph {
  let base: SchematicGraph;
  if (bundledBusPlan) {
    base = buildBundledBusSchematic(title, activePins, bundledBusPlan);
  } else {
    const hasRetrofitBox =
      retrofitPlan &&
      ((retrofitPlan.control !== 'none' && retrofitPlan.control !== 'native_pcb') ||
        retrofitPlan.monitor !== 'none');

    if (hasRetrofitBox) {
      base = buildRetrofitSchematic(title, pinGuide, activePins, retrofitPlan);
    } else {
      const specialized = buildSpecializedBusSchematic(
        title,
        pinGuide,
        activePins,
        inlineComponents,
        supplyVoltage ?? '',
      );
      base =
        specialized ??
        buildGenericSchematic(title, pinGuide, activePins, inlineComponents, supplyVoltage ?? '');
    }
  }
  return appendHandshakeWires(base, activePins, handshakeSteps, spiSlave);
}
