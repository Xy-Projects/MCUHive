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
    pt === 'adc'
  ) {
    return true;
  }
  return /\b(pc817|ltv-?817|2n2222|bc547|irlz44|2n7000|bss138|74ahct125|txs0108|uln2803|ams1117|lm7805|ads1115|l298n)\b/i.test(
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

  const usesTwoStages = plan.control === 'dry_relay';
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
  }

  return {
    targetTitle: cleanTargetTitle(title),
    targetSubtitle: hasIsolation ? 'Appliance / Isolated Load Side' : 'Target Appliance / Environment',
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
  return buildGenericSchematic(title, pinGuide, activePins, inlineComponents);
}
