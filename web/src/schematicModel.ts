import type { ApplianceRetrofitPlan } from './applianceRetrofit';
import type { InlineComponent, ModulePinGuide, PinBinding } from './types';

export interface SchematicPin {
  id: string;
  label: string;
  side: 'left' | 'right';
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
  leftPins: SchematicPin[];
  rightPins: SchematicPin[];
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
  return /\b(pc817|ltv-?817|2n2222|bc547|irlz44|2n7000|bss138|74ahct125|txs0108|uln2803|ams1117|lm7805|ads1115|l298n|sp3485|max3485|max485|rj45|rj11|rj12|rfm69|cc1101|pca9615|mcp2515)\b/i.test(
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

  const usesTwoStages = plan.control === 'dry_relay' || plan.control === 'wx_rs485';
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
        { id: 'rx', label: 'Pin 14 · RX', side: 'left', color: '#38bdf8' },
        { id: 'tx', label: 'Pin 16 · TX', side: 'left', color: '#10b981' },
        { id: 'gnd', label: 'Pin 18 · GND', side: 'left', color: '#94a3b8' },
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
        slot: 0,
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
  };
}

/**
 * Generalizable schematic builder for ALL 14,000+ regular catalog parts, native decoded PCBs,
 * and arbitrary multi-pin inline ICs / level shifters / transistors / jumper boards.
 */
function buildGenericSchematic(
  title: string,
  pinGuide: ModulePinGuide[],
  activePins: PinBinding[],
  inlineComponents: InlineComponent[],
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
  };
}

function buildSpecializedBusSchematic(
  title: string,
  pinGuide: ModulePinGuide[],
  activePins: PinBinding[],
  inlineComponents: InlineComponent[],
): SchematicGraph | null {
  const hay = `${title} ${inlineComponents.map((i) => `${i.catalog_id ?? ''} ${i.name} ${i.value}`).join(' ')}`.toLowerCase();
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
    };
  }

  return null;
}

export function buildSchematicGraph(
  title: string,
  pinGuide: ModulePinGuide[],
  activePins: PinBinding[],
  inlineComponents: InlineComponent[],
  retrofitPlan?: ApplianceRetrofitPlan | null,
): SchematicGraph {
  const hasRetrofitBox =
    retrofitPlan &&
    ((retrofitPlan.control !== 'none' && retrofitPlan.control !== 'native_pcb') ||
      retrofitPlan.monitor !== 'none');

  if (hasRetrofitBox) {
    return buildRetrofitSchematic(title, pinGuide, activePins, retrofitPlan);
  }
  const specialized = buildSpecializedBusSchematic(title, pinGuide, activePins, inlineComponents);
  if (specialized) return specialized;
  return buildGenericSchematic(title, pinGuide, activePins, inlineComponents);
}
