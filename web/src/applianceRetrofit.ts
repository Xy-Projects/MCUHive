import type {
  CatalogHardware,
  CompanionHardware,
  ComponentConfig,
  ComponentKind,
  InlineComponent,
  ModulePinGuide,
  PinBinding,
} from './types';

export type ControlOption = 'none' | 'opto' | 'servo' | 'ac_relay';
export type MonitorOption = 'none' | 'optical_led' | 'pcb_led_opto' | 'sct013' | 'acs712';

export function isMonitorAdcOption(opt: MonitorOption): boolean {
  return opt === 'optical_led' || opt === 'sct013' || opt === 'acs712';
}

export interface RetrofitOptionMeta<T extends string> {
  id: T;
  shortLabel: string;
  badge: string;
  summary: string;
}

export const CONTROL_OPTIONS: RetrofitOptionMeta<ControlOption>[] = [
  {
    id: 'none',
    shortLabel: 'None',
    badge: 'Monitor Only',
    summary: 'Do not wire start/power control on this Pico.',
  },
  {
    id: 'opto',
    shortLabel: 'Option A: PC817 Button Tap',
    badge: 'Internal · 5 kV Isolated',
    summary:
      'Solder a 5 kV-isolated PC817 optocoupler across a physical clicking Start/Brew switch (350 ms momentary tap).',
  },
  {
    id: 'servo',
    shortLabel: 'Option B: SG90 Servo Pusher',
    badge: 'Zero-Opening · Touch OK',
    summary:
      'Externally press any tactile or capacitive-touch button with a 50 Hz SG90 micro-servo (600 ms tap, auto-relaxes silently).',
  },
  {
    id: 'ac_relay',
    shortLabel: 'Option C: Enclosed AC Relay',
    badge: 'Mechanical Switch / Cutoff',
    summary:
      'Switch mains power safely through a UL-listed enclosed IoT Power Relay (best for mechanical switches or hard auto-off).',
  },
];

export const MONITOR_OPTIONS: RetrofitOptionMeta<MonitorOption>[] = [
  {
    id: 'none',
    shortLabel: 'None',
    badge: 'Control Only',
    summary: 'Do not attach a brew/cycle-complete monitor sensor.',
  },
  {
    id: 'optical_led',
    shortLabel: 'Option A: Optical Ready-LED',
    badge: 'Non-Invasive · GL5528',
    summary:
      'Tape a photoresistor (LDR) + black tape over the external Brew/Ready LED for zero-contact Cycle-Complete alerts.',
  },
  {
    id: 'pcb_led_opto',
    shortLabel: 'Option B: Direct PCB LED Tap (PC817)',
    badge: 'Internal · 5 kV Isolated',
    summary:
      'Tap directly across the internal Brew/Ready LED on the control board using a 5 kV-isolated PC817 optocoupler + 470 Ω resistor into a digital GPIO (keeps LED bright & Pico isolated).',
  },
  {
    id: 'sct013',
    shortLabel: 'Option C: SCT-013 Current Clamp',
    badge: 'Non-Invasive · Split Cord',
    summary:
      'Clamp an SCT-013-030 around ONE split AC cord wire (via line splitter) to detect heater/motor draw dropping to idle.',
  },
  {
    id: 'acs712',
    shortLabel: 'Option D: Inline ACS712 Current Sensor',
    badge: 'Invasive · Inline Series',
    summary:
      'Wire an ACS712-20A Hall-effect module in series with the AC Live conductor (inside an insulated enclosure) with a 2.2 kΩ + 3.3 kΩ 5V→3.0V Pico ADC divider.',
  },
];

const CURATED_DUAL_PATH_IDS = new Set([
  'appliance_coffee_maker_timer_monitor',
  'appliance_digital_coffee_maker_retrofit',
  'appliance_optocoupler_button_tapper',
  'appliance_servo_button_pusher',
  'appliance_optical_led_sensor',
  'appliance_washer_dryer_monitor',
  'appliance_crockpot_slow_cooker_timer',
  'appliance_space_heater_thermostat',
  'appliance_kettle_smart_switch',
  'appliance_humidifier_hygrostat',
]);

/**
 * Returns true when a catalog item supports the grouped interactive
 * Start Button / Power + Cycle Monitoring configurator (all iFixit consumer
 * appliances and curated appliance retrofit blueprints).
 * Decoded Wi-Fi/MCU PCB entries (Blakadder/OpenBeken/ESPHome Devices) keep
 * their real board pinouts by default.
 */
export function supportsDualPathRetrofit(item: CatalogHardware | null | undefined): boolean {
  if (!item) return false;
  if (item.source === 'iFixit') return true;
  if (CURATED_DUAL_PATH_IDS.has(item.id)) return true;
  return false;
}

const pendingSelections = new Map<
  string,
  { control: ControlOption; monitor: MonitorOption }
>();

export function setPendingRetrofitSelection(
  catalogId: string,
  sel: { control: ControlOption; monitor: MonitorOption },
): void {
  pendingSelections.set(catalogId, sel);
}

export function consumePendingRetrofitSelection(
  catalogId: string,
): { control: ControlOption; monitor: MonitorOption } | null {
  const found = pendingSelections.get(catalogId) ?? null;
  if (found) pendingSelections.delete(catalogId);
  return found;
}

export function getDefaultRetrofitSelection(item: CatalogHardware): {
  control: ControlOption;
  monitor: MonitorOption;
} {
  switch (item.id) {
    case 'appliance_coffee_maker_timer_monitor':
      return { control: 'ac_relay', monitor: 'sct013' };
    case 'appliance_servo_button_pusher':
      return { control: 'servo', monitor: 'none' };
    case 'appliance_optocoupler_button_tapper':
      return { control: 'opto', monitor: 'none' };
    case 'appliance_optical_led_sensor':
      return { control: 'none', monitor: 'optical_led' };
    case 'appliance_washer_dryer_monitor':
      return { control: 'none', monitor: 'sct013' };
    case 'appliance_crockpot_slow_cooker_timer':
    case 'appliance_space_heater_thermostat':
    case 'appliance_kettle_smart_switch':
    case 'appliance_humidifier_hygrostat':
      return { control: 'ac_relay', monitor: 'none' };
    default: {
      // iFixit mechanical defaults (e.g. basic toaster/mixer without pulse_ms) vs digital panels (Ninja/Keurig/etc.)
      const hasPulse = (item.default_config?.pulse_ms ?? 0) > 0;
      const isMech =
        !hasPulse &&
        item.pin_requirements.some((p) => p.role === 'relay');
      return {
        control: isMech ? 'ac_relay' : 'opto',
        monitor: 'none',
      };
    }
  }
}

export function cleanApplianceBaseName(rawName: string): string {
  return rawName
    .replace(/\s*—\s*All Models Retrofit/i, '')
    .replace(/\s*—\s*Dual-Path Smart Retrofit.*/i, '')
    .replace(/\s*—\s*Smart Timer \+ Brew-Complete Monitor.*/i, '')
    .trim();
}

export interface ChannelPlan {
  name: string;
  hardwareLabel: string;
  kind: ComponentKind;
  pins: PinBinding[];
  config: ComponentConfig;
  inlineComponents: InlineComponent[];
  pinGuide: ModulePinGuide[];
  parts: CompanionHardware[];
  wiringNote: string;
  formulaHint: string;
}

export interface ApplianceRetrofitPlan {
  control: ControlOption;
  monitor: MonitorOption;
  controlChannel: ChannelPlan | null;
  monitorChannel: ChannelPlan | null;
  combinedPinGuide: ModulePinGuide[];
  combinedParts: CompanionHardware[];
  combinedInline: InlineComponent[];
  combinedActivePins: PinBinding[];
  wiringSummary: string;
  formulaSummary: string;
}

const GPIO_TO_PHYS: Record<number, number> = {
  0: 1, 1: 2, 2: 4, 3: 5, 4: 6, 5: 7, 6: 9, 7: 10, 8: 11, 9: 12,
  10: 14, 11: 15, 12: 16, 13: 17, 14: 19, 15: 20,
  16: 21, 17: 22, 18: 24, 19: 25, 20: 26, 21: 27, 22: 29,
  26: 31, 27: 32, 28: 34,
};

function fmtGp(gpio: number): string {
  const phys = GPIO_TO_PHYS[gpio];
  return `Pico GP${gpio}${phys ? ` (Pin ${phys})` : ''}`;
}

export function buildApplianceRetrofitPlan(
  item: CatalogHardware,
  control: ControlOption,
  monitor: MonitorOption,
  controlGpio: number,
  monitorGpio: number,
  idGen: (prefix: string) => string = (p) => p,
): ApplianceRetrofitPlan {
  const baseName = cleanApplianceBaseName(item.name);
  let controlChannel: ChannelPlan | null = null;
  let monitorChannel: ChannelPlan | null = null;

  if (control === 'opto') {
    const pin: PinBinding = { role: 'button', gpio: controlGpio, mode: 'digital_out' };
    controlChannel = {
      name: `${baseName} — Start Button (PC817)`.slice(0, 64),
      hardwareLabel: `${baseName} via PC817 Optocoupler`,
      kind: 'relay_switch',
      pins: [pin],
      config: {
        unit: 'state',
        scale: 1,
        offset: 0,
        min_value: 0,
        max_value: 1,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: 350,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('ctrl_pc817'),
          catalog_id: 'passive_basic_pc817',
          name: 'PC817 / LTV-817 Optocoupler (4-Pin DIP, 5kV Isolation)',
          part_type: 'optocoupler',
          value: 'PC817',
          placement: 'inline_series',
          gpio: controlGpio,
          pin_role: 'button',
          quantity: 1,
          notes:
            'Start Button: Pin 1 (Anode) via 220 Ω to Pico GPIO, Pin 2 to Pico GND. Isolated Pin 4 (C) & Pin 3 (E) across tactile Start/Brew button (+)/(-) pads — NEVER tie Pico GND to appliance PCB!',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('ctrl_r220'),
          catalog_id: 'passive_res_220_ohm',
          name: '220 Ω 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '220 Ω',
          placement: 'inline_series',
          gpio: controlGpio,
          pin_role: 'button',
          quantity: 1,
          notes: 'Start Button: Limits PC817 IR LED current (~9 mA @ 3.3V) from Pico GPIO.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '⚡ Safety (Start Button)',
          target: 'UNPLUG AC First — Never Share PCB GND!',
          category: 'external',
          notes:
            'Many digital appliance control panels float on AC mains ("hot-chassis"). Unplug and wait 60s before opening; PC817 keeps your Pico 5 kV isolated.',
        },
        {
          pin: '🔍 Multimeter Check',
          target: 'Tactile Switch (+) & (-) Pads',
          category: 'optional',
          notes:
            '(1) Unplugged: find 2 diagonal legs of the Start/Brew button that beep in continuity when pressed. (2) Briefly powered: measure idle DC volts (3.3–5V → 0V pressed) to mark (+) and (-). Flat capacitive touch? Switch Start Button to Option B (SG90 Servo)!',
        },
        {
          pin: '[Start] PC817 Pin 1 (Anode)',
          target: `${fmtGp(controlGpio)} via 220 Ω`,
          category: 'gpio',
          pin_role: 'button',
          notes: 'Momentary 350 ms button tap output (auto-releases locally on Pico).',
        },
        {
          pin: '[Start] PC817 Pin 2 (Cathode)',
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Pico-side ground ONLY — do NOT connect to appliance board ground!',
        },
        {
          pin: '[Start] PC817 Pins 4 / 3',
          target: 'Appliance Start/Brew Switch (+) & (-)',
          category: 'external',
          notes:
            '5 kV isolated output: Pin 4 (Collector) → (+) pad, Pin 3 (Emitter) → (-) pad (swap 3 & 4 if button does not trigger).',
        },
      ],
      parts: [
        {
          name: 'PC817 / LTV-817 4-Pin Optocoupler (5 kV Isolation) + 220 Ω Resistor',
          role: 'Start Button (Option A)',
          required: true,
          connection: `Wire Pin 1 via 220 Ω to Pico GP${controlGpio}, Pin 2 to Pico GND, and isolated Pins 4/3 across the tactile Start/Brew switch pads.`,
          purchase_url: 'https://www.amazon.com/s?k=PC817+optocoupler+DIP-4',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Start Button (Option A — PC817 Isolated Tap): Unplug first, probe Start/Brew switch polarity with a multimeter, then wire Pico GP${controlGpio} → 220 Ω → PC817 Pin 1, Pico GND → Pin 2, and isolated Pins 4/3 → Button (+)/(-) (350 ms pulse).`,
      formulaHint: 'Start Button: 350 ms momentary tap (pulse_ms=350, works with One-Shot Daily Timers).',
    };
  } else if (control === 'servo') {
    const pin: PinBinding = { role: 'pwm', gpio: controlGpio, mode: 'pwm' };
    controlChannel = {
      name: `${baseName} — Servo Button Pusher`.slice(0, 64),
      hardwareLabel: `${baseName} via SG90 Servo Pusher`,
      kind: 'pwm_output',
      pins: [pin],
      config: {
        unit: '%',
        scale: 1,
        offset: 0,
        min_value: 0,
        max_value: 100,
        pwm_freq_hz: 50,
        poll_interval_ms: 2000,
        pulse_ms: 600,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('ctrl_srv_cap'),
          catalog_id: 'passive_cap_100uf_elec',
          name: '100 µF 25V Electrolytic Capacitor',
          part_type: 'capacitor',
          value: '100 µF 25V',
          placement: 'decoupling',
          gpio: null,
          pin_role: 'power',
          quantity: 1,
          notes:
            'Start Button (Servo): Across Pico VBUS (5V Pin 40) & GND right at the SG90 header to absorb startup spikes.',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('ctrl_srv_r330'),
          catalog_id: 'passive_res_330_ohm',
          name: '330 Ω 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '330 Ω',
          placement: 'inline_series',
          gpio: controlGpio,
          pin_role: 'pwm',
          quantity: 1,
          notes: 'Start Button (Servo): Optional signal protection resistor in series with SG90 Orange wire.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '[Start] SG90 Orange (SIG)',
          target: `${fmtGp(controlGpio)} via 330 Ω`,
          category: 'gpio',
          pin_role: 'pwm',
          notes:
            '50 Hz native servo PWM (0.5–2.4 ms): swings to Press %, holds 600 ms, returns to 0°, then de-energizes silently.',
        },
        {
          pin: '[Start] SG90 Red (+5V)',
          target: 'Pico VBUS 5V (Pin 40)',
          category: 'power',
          notes: '5V servo power — place 100 µF electrolytic cap across Red (+5V) and Brown (GND) near the servo.',
        },
        {
          pin: '[Start] SG90 Brown (GND)',
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Common Pico ground.',
        },
        {
          pin: '[Start] Servo Horn Tip',
          target: 'Mounted Over Start / Brew Button',
          category: 'external',
          notes:
            'Zero opening & zero mains exposure! Mount servo beside button with 3M VHB tape (wrap horn tip in conductive copper foil or stylus foam for flat capacitive-touch panels).',
        },
      ],
      parts: [
        {
          name: 'TowerPro SG90 / MG90S 9g Micro Servo Motor',
          role: 'Start Button (Option B — Zero-Opening)',
          required: true,
          connection: `Wire Orange→Pico GP${controlGpio} (via 330 Ω), Red→VBUS 5V (Pin 40, +100 µF cap), Brown→GND (Pin 38). Mount beside the Brew/Start button.`,
          purchase_url: 'https://www.adafruit.com/product/169',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: `Start Button (Option B — Zero-Opening SG90 Servo): Mount SG90 beside the Brew/Start button (copper foil/stylus tip for capacitive touch). Wire Orange→GP${controlGpio}, Red→VBUS 5V (+100 µF cap), Brown→GND (50 Hz, 600 ms press-and-relax).`,
      formulaHint: 'Start Button: 50 Hz Servo PWM (600 ms press → 0° return → silent coil relax).',
    };
  } else if (control === 'ac_relay') {
    const pin: PinBinding = { role: 'relay', gpio: controlGpio, mode: 'digital_out' };
    controlChannel = {
      name: `${baseName} — AC Power Relay`.slice(0, 64),
      hardwareLabel: `${baseName} via UL-Listed IoT Power Relay`,
      kind: 'relay_switch',
      pins: [pin],
      config: {
        unit: 'state',
        scale: 1,
        offset: 0,
        min_value: 0,
        max_value: 1,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [],
      pinGuide: [
        {
          pin: '⚡ Enclosed AC Safety',
          target: 'UL-Listed IoT Power Relay ONLY',
          category: 'external',
          notes:
            'Never cut bare 120VAC wires! Plug the appliance into the Normally-OFF receptacle. (Note: digital coffee makers wake in Standby when AC turns on — use Option A or B to press Start/Brew!)',
        },
        {
          pin: '[Power] Relay CTRL (+)',
          target: fmtGp(controlGpio),
          category: 'gpio',
          pin_role: 'relay',
          notes: 'Drives the opto-isolated 3–48V control input directly from 3.3V Pico GPIO.',
        },
        {
          pin: '[Power] Relay CTRL (-)',
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Control return ground (100% isolated from 120VAC inside the IoT Relay).',
        },
        {
          pin: '[Power] Normally-OFF Outlet',
          target: 'Appliance Power Plug (120VAC)',
          category: 'external',
          notes: 'Plug appliance in here (leave mechanical rocker switch ON for timer control).',
        },
      ],
      parts: [
        {
          name: 'Digital Loggers IoT Power Relay (UL-Listed Enclosed 120VAC)',
          role: 'Power Control (Option C)',
          required: true,
          connection: `Connect green terminal (+) to Pico GP${controlGpio} and (-) to Pico GND; plug appliance into Normally-OFF AC outlet.`,
          purchase_url: 'https://www.adafruit.com/product/2935',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: `Power Control (Option C — Enclosed AC Relay): Plug appliance into UL-listed IoT Power Relay Normally-OFF outlet and wire green terminal (+)/(-) to Pico GP${controlGpio} & GND (latched ON/OFF for Daily Timers).`,
      formulaHint: 'Power Control: Latched relay (1=ON, 0=OFF — works with Start → Auto-Off Daily Timers).',
    };
  }

  if (monitor === 'optical_led') {
    const monRole = control !== 'none' ? 'monitor_adc' : 'adc';
    const pin: PinBinding = { role: monRole, gpio: monitorGpio, mode: 'adc' };
    monitorChannel = {
      name: `${baseName} — Ready LED Sensor`.slice(0, 64),
      hardwareLabel: `${baseName} Optical LED Sensor (GL5528 LDR)`,
      kind: 'analog_sensor',
      pins: [pin],
      config: {
        unit: 'V',
        scale: 1,
        offset: 0,
        min_value: 0,
        max_value: 3.3,
        pwm_freq_hz: null,
        poll_interval_ms: 1000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('mon_ldr_r10k'),
          catalog_id: 'passive_res_10k',
          name: '10 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '10 kΩ',
          placement: 'voltage_divider',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes:
            'Monitoring (Optical LED): Lower voltage-divider resistor from Pico ADC pin to AGND (Pin 33); LDR connects from 3V3 (Pin 36) to ADC pin.',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_ldr_c100n'),
          catalog_id: 'passive_cap_100nf',
          name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
          part_type: 'capacitor',
          value: '100 nF',
          placement: 'decoupling',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes: 'Monitoring (Optical LED): Smooths PWM-dimmed/multiplexed front-panel LEDs for steady ADC readings.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '[Monitor] LDR Lead 1',
          target: 'Pico 3V3 (Pin 36)',
          category: 'power',
          notes: 'Top leg of the 3.3V optical voltage divider (zero electrical contact with appliance).',
        },
        {
          pin: '[Monitor] LDR Lead 2 + 10kΩ',
          target: fmtGp(monitorGpio),
          category: 'gpio',
          pin_role: monRole,
          notes: 'Divider midpoint into Pico ADC — voltage rises (>1.8V) when Brew/Ready LED lights up.',
        },
        {
          pin: '[Monitor] 10kΩ + 100nF Bottom',
          target: 'Pico AGND (Pin 33)',
          category: 'ground',
          notes: 'Analog ground return + 100 nF LED PWM-flicker smoothing cap.',
        },
        {
          pin: '[Monitor] LDR Face',
          target: 'Taped Over Brew / Ready LED',
          category: 'external',
          notes:
            'Tape face-down over the Brew or Ready indicator LED using opaque black electrical tape to block room light. Pair with Cycle-Complete Alert!',
        },
      ],
      parts: [
        {
          name: 'GL5528 Photoresistor (CdS LDR Light Sensor) + Black Electrical Tape',
          role: 'Monitoring (Option A — Non-Invasive)',
          required: true,
          connection: `Wire LDR from Pico 3V3 (Pin 36) to GP${monitorGpio} with 10 kΩ + 100 nF to AGND (Pin 33), and tape LDR face-down over the Brew/Ready LED.`,
          purchase_url: 'https://www.adafruit.com/product/161',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: `Monitoring (Option A — Optical Ready-LED): Wire GL5528 LDR (3V3 → GP${monitorGpio}) + 10 kΩ & 100 nF (GP${monitorGpio} → AGND), tape over Brew/Ready LED with black tape, then add a Cycle-Complete Alert.`,
      formulaHint: 'Monitoring: Optical LED Voltage (0–3.3V) → pair with Cycle-Complete or Threshold Alert.',
    };
  } else if (monitor === 'pcb_led_opto') {
    const monRole = control !== 'none' ? 'monitor_led' : 'led_sense';
    const pin: PinBinding = { role: monRole, gpio: monitorGpio, mode: 'digital_in' };
    monitorChannel = {
      name: `${baseName} — PCB LED Tap (PC817)`.slice(0, 64),
      hardwareLabel: `${baseName} Direct PCB LED Sense (PC817 Isolated)`,
      kind: 'digital_input',
      pins: [pin],
      config: {
        unit: 'state',
        scale: -1,
        offset: 1,
        min_value: 0,
        max_value: 1,
        pwm_freq_hz: null,
        poll_interval_ms: 1000,
        pulse_ms: null,
        invert: true,
      },
      inlineComponents: [
        {
          id: idGen('mon_opto_ic'),
          catalog_id: 'passive_basic_pc817',
          name: 'PC817 / LTV-817 Optocoupler (4-Pin DIP, 5kV Isolation)',
          part_type: 'optocoupler',
          value: 'PC817',
          placement: 'inline_series',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes:
            'Monitoring (Direct PCB LED Tap): Pin 1 (Anode) via 470 Ω to appliance LED (+), Pin 2 (Cathode) to LED (-). Isolated Pin 4 (Collector) → Pico GPIO (pull-up), Pin 3 (Emitter) → Pico GND. NEVER tie Pico GND to appliance PCB!',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_opto_r470'),
          catalog_id: 'passive_res_470_ohm',
          name: '470 Ω 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '470 Ω',
          placement: 'inline_series',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes:
            'Monitoring (Direct PCB LED Tap): Mandatory series resistor on PC817 Pin 1 so PC817 (~1.2V Vf) draws only ~1.5–4 mA without dimming or starving the appliance indicator LED (use 1 kΩ if tapping a 5V upstream LED driver pin).',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_opto_c100n'),
          catalog_id: 'passive_cap_100nf',
          name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
          part_type: 'capacitor',
          value: '100 nF',
          placement: 'decoupling',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes:
            'Monitoring (Direct PCB LED Tap): Placed between Pico GPIO and Pico GND to filter PWM-dimmed / multiplexed appliance LEDs into a rock-steady digital reading.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '⚡ Safety (PCB LED Tap)',
          target: '5 kV Isolated PC817 ONLY — Never Direct GPIO!',
          category: 'external',
          notes:
            'Unplug appliance before soldering! Never wire an appliance PCB LED directly to a Pico GPIO — hot-chassis boards can put 120VAC on the LED pads. Always isolate through a PC817.',
        },
        {
          pin: '🔍 LED Polarity Check',
          target: 'Appliance Brew/Ready LED (+) & (-)',
          category: 'optional',
          notes:
            'With a multimeter (briefly powered, insulated probes), measure across the indicator LED (typically 1.8–3.3V DC when lit, 0V when off) — or tap before its onboard resistor (3.3–5V DC) for strongest drive. Unplug before soldering!',
        },
        {
          pin: '[Monitor] PC817 Pin 1 (Anode)',
          target: 'Appliance LED (+) via 470 Ω',
          category: 'external',
          notes: 'Series 470 Ω prevents PC817 (1.2V Vf) from shorting/dimming a 2–3V green/blue/white front-panel LED.',
        },
        {
          pin: '[Monitor] PC817 Pin 2 (Cathode)',
          target: 'Appliance LED (-)',
          category: 'external',
          notes: 'Appliance-side LED return ONLY — completely isolated from Pico GND.',
        },
        {
          pin: '[Monitor] PC817 Pin 4 (Collector)',
          target: `${fmtGp(monitorGpio)} (+ 100 nF to GND)`,
          category: 'gpio',
          pin_role: monRole,
          notes:
            'Pico digital_in (internal pull-up enabled): calibrated scale=-1, offset=+1 so 1 = LED ON and 0 = LED OFF. Works with Cycle-Complete (Active ≥ 0.5 → Idle ≤ 0.5) or High alerts!',
        },
        {
          pin: '[Monitor] PC817 Pin 3 (Emitter)',
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Pico-side ground ONLY (never connected to appliance PCB).',
        },
      ],
      parts: [
        {
          name: 'PC817 / LTV-817 4-Pin Optocoupler (5 kV Isolation) + 470 Ω Resistor',
          role: 'Monitoring (Option B — Direct PCB LED Tap)',
          required: true,
          connection: `Wire Pin 1 via 470 Ω to appliance Ready/Brew LED (+), Pin 2 to LED (-); isolated Pin 4 → Pico GP${monitorGpio} (+ 100 nF to GND) and Pin 3 → Pico GND.`,
          purchase_url: 'https://www.amazon.com/s?k=PC817+optocoupler+DIP-4',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Monitoring (Option B — Direct PCB LED Tap, 5 kV Isolated): Tap appliance LED (+)/(-) into PC817 Pins 1/2 via 470 Ω (keeps LED bright & isolated), and wire isolated Pin 4 → GP${monitorGpio} (digital_in pull-up, + 100 nF to GND) & Pin 3 → Pico GND. Reads 1 = LED ON, 0 = LED OFF.`,
      formulaHint: 'Monitoring: Direct Isolated LED State (1 = ON, 0 = OFF via scale=-1, offset=1) → Cycle-Complete or High Alert.',
    };
  } else if (monitor === 'sct013') {
    const monRole = control !== 'none' ? 'monitor_adc' : 'adc';
    const pin: PinBinding = { role: monRole, gpio: monitorGpio, mode: 'adc_ac_rms' };
    monitorChannel = {
      name: `${baseName} — Brew Current (SCT-013)`.slice(0, 64),
      hardwareLabel: `${baseName} AC Current Monitor (SCT-013-030)`,
      kind: 'analog_sensor',
      pins: [pin],
      config: {
        unit: 'A',
        scale: 30,
        offset: 0,
        min_value: 0,
        max_value: 30,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('mon_ct_bias'),
          catalog_id: 'passive_res_10k',
          name: '10 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '10 kΩ',
          placement: 'voltage_divider',
          gpio: null,
          pin_role: 'power',
          quantity: 2,
          notes:
            'Monitoring (SCT-013): Two equal 10 kΩ resistors (3V3 → midpoint ← AGND) forming the 1.65V virtual ground.',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_ct_cap'),
          catalog_id: 'passive_cap_10uf_elec',
          name: '10 µF 50V Electrolytic Capacitor',
          part_type: 'capacitor',
          value: '10 µF',
          placement: 'decoupling',
          gpio: null,
          pin_role: 'power',
          quantity: 1,
          notes: 'Monitoring (SCT-013): Bypasses 1.65V virtual ground node to AGND for clean 60 Hz AC RMS sampling.',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_ct_r1k'),
          catalog_id: 'passive_res_1k',
          name: '1 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '1 kΩ',
          placement: 'inline_series',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes: 'Monitoring (SCT-013): Series protection resistor from SCT-013 Tip into Pico ADC pin.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '[Monitor] 3V3 Bias',
          target: 'Pico 3V3 (Pin 36) via 10 kΩ',
          category: 'power',
          notes: 'Upper leg of 1.65V virtual ground divider for AC waveform biasing.',
        },
        {
          pin: '[Monitor] AGND Bias',
          target: 'Pico AGND (Pin 33) via 10 kΩ + 10 µF',
          category: 'ground',
          notes: 'Lower leg + AC bypass cap of 1.65V virtual ground.',
        },
        {
          pin: '[Monitor] CT Sleeve',
          target: '1.65V Virtual Ground Midpoint',
          category: 'tie',
          notes: 'References the SCT-013-030 1Vrms AC output safely around 1.65V.',
        },
        {
          pin: '[Monitor] CT Tip',
          target: `${fmtGp(monitorGpio)} via 1 kΩ`,
          category: 'gpio',
          pin_role: monRole,
          notes: 'Sampled in adc_ac_rms mode (240 pts / 60 Hz) → scaled ×30 = live Amps RMS.',
        },
        {
          pin: '[Monitor] Clamp Core',
          target: 'ONE Split AC Cord Wire (Line Splitter)',
          category: 'external',
          notes:
            'Non-invasive clamp around ONE conductor ONLY via a plug-in AC line splitter (never clamp an unsplit cord!). Pair with Cycle-Complete Alert (Active > 4A for 60s → Idle < 1.5A).',
        },
      ],
      parts: [
        {
          name: 'YHDC SCT-013-030 (30A/1V) Non-Invasive AC Current Clamp + AC Line Splitter',
          role: 'Monitoring (Option C — Current Clamp)',
          required: true,
          connection: `Clamp around ONE cord leg using a plug-in AC line splitter; wire 10k/10k 1.65V bias + 10 µF + 1 kΩ to Pico GP${monitorGpio} (adc_ac_rms).`,
          purchase_url: 'https://www.amazon.com/s?k=SCT-013-030+AC+line+splitter',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Monitoring (Option C — SCT-013 Current Clamp): Clamp SCT-013-030 on ONE split AC wire via line splitter; wire 10k/10k 1.65V bias + 10 µF + 1 kΩ to GP${monitorGpio} (adc_ac_rms) + Cycle-Complete Alert.`,
      formulaHint: 'Monitoring: Amps_RMS = V_rms × 30.0 (Cycle-Complete Alert: Active >4A for 60s → Idle <1.5A).',
    };
  } else if (monitor === 'acs712') {
    const monRole = control !== 'none' ? 'monitor_adc' : 'adc';
    const pin: PinBinding = { role: monRole, gpio: monitorGpio, mode: 'adc_ac_rms' };
    monitorChannel = {
      name: `${baseName} — Inline Current (ACS712)`.slice(0, 64),
      hardwareLabel: `${baseName} Inline AC Current Sensor (ACS712-20A)`,
      kind: 'analog_sensor',
      pins: [pin],
      config: {
        unit: 'A',
        scale: 16.67,
        offset: 0,
        min_value: 0,
        max_value: 20,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('mon_acs_top'),
          catalog_id: 'passive_res_2_2k',
          name: '2.2 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '2.2 kΩ',
          placement: 'voltage_divider',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes:
            'Monitoring (ACS712): MANDATORY upper 5V→3.0V divider resistor between ACS712 OUT and Pico ADC pin (ACS712 swings up to 4.5V and would damage a 3.3V RP2040 pin directly!).',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_acs_bot'),
          catalog_id: 'passive_res_3_3k',
          name: '3.3 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '3.3 kΩ',
          placement: 'voltage_divider',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes:
            'Monitoring (ACS712): Lower divider resistor from Pico ADC pin to AGND (×0.60 scaling: 2.5V idle → 1.50V, 4.5V peak → 2.70V).',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_acs_cap'),
          catalog_id: 'passive_cap_100nf',
          name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
          part_type: 'capacitor',
          value: '100 nF',
          placement: 'decoupling',
          gpio: null,
          pin_role: 'power',
          quantity: 1,
          notes: 'Monitoring (ACS712): Decoupling cap across ACS712 VCC (5V) and GND.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '⚡ Mains Safety (Invasive)',
          target: 'Insulated Junction Box + Strain Relief ONLY!',
          category: 'external',
          notes:
            'DANGER: ACS712 screw terminals carry bare 120VAC/240VAC mains! Unplug AC before wiring, keep high-voltage clearance, and enclose the module completely in a UL-rated insulated box. (Want zero mains cutting? Pick Option C SCT-013 instead.)',
        },
        {
          pin: '[Monitor] ACS712 IP+ / IP-',
          target: 'In Series with AC Live (Hot) Wire',
          category: 'external',
          notes:
            'Break ONLY the Live (Black/Hot) AC wire and route it in series through the green screw terminals (2.1 kVrms internal Hall isolation from logic side).',
        },
        {
          pin: '[Monitor] ACS712 VCC',
          target: 'Pico VBUS 5V (Pin 40)',
          category: 'power',
          notes: 'ACS712 requires 5V supply (+ 100 nF decoupling cap to GND).',
        },
        {
          pin: '[Monitor] ACS712 GND',
          target: 'Pico AGND (Pin 33)',
          category: 'ground',
          notes: 'Logic-side ground return (isolated from IP+/IP- mains terminals inside the ACS712 IC).',
        },
        {
          pin: '[Monitor] ACS712 OUT',
          target: `${fmtGp(monitorGpio)} via 2.2 kΩ / 3.3 kΩ Divider`,
          category: 'gpio',
          pin_role: monRole,
          notes:
            'MANDATORY 2.2 kΩ (top) + 3.3 kΩ (to AGND) scales 0–5V → 0–3.0V (×0.60). Sampled in adc_ac_rms: scale=16.67 for ACS712-20A (100 mV/A), 25.25 for 30A (66 mV/A), or 9.01 for 5A (185 mV/A)!',
        },
      ],
      parts: [
        {
          name: 'ACS712-20A (or -30A) Inline Hall-Effect AC/DC Current Sensor Module + Insulated Enclosure',
          role: 'Monitoring (Option D — Invasive Inline Current)',
          required: true,
          connection: `Wire IP+/IP- in series with AC Hot inside an insulated box; power VCC from VBUS 5V and feed OUT through 2.2 kΩ / 3.3 kΩ divider into Pico GP${monitorGpio} (adc_ac_rms).`,
          purchase_url: 'https://www.amazon.com/s?k=ACS712+20A+current+sensor+module',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Monitoring (Option D — Inline ACS712-20A, Invasive): UNPLUG AC! Wire IP+/IP- in series with AC Hot inside an insulated box; VCC→5V VBUS, GND→AGND, and ACS712 OUT through mandatory 2.2 kΩ + 3.3 kΩ divider into GP${monitorGpio} (adc_ac_rms, scale=16.67 for 20A / 25.25 for 30A).`,
      formulaHint: 'Monitoring: Amps_RMS = V_rms × 16.67 (ACS712-20A w/ 0.60 divider; use 25.25 for 30A) → Cycle-Complete Alert.',
    };
  }

  // Preserve any real iFixit teardown guide row from the catalog item
  const teardownRows = (item.pin_guide ?? []).filter((r) =>
    r.pin.toLowerCase().includes('ifixit') || r.pin.includes('📖'),
  );

  const combinedPinGuide: ModulePinGuide[] = [
    ...(controlChannel?.pinGuide ?? []),
    ...(monitorChannel?.pinGuide ?? []),
    ...teardownRows,
  ];
  const combinedParts: CompanionHardware[] = [
    ...(controlChannel?.parts ?? []),
    ...(monitorChannel?.parts ?? []),
  ];
  const combinedInline: InlineComponent[] = [
    ...(controlChannel?.inlineComponents ?? []),
    ...(monitorChannel?.inlineComponents ?? []),
  ];
  const combinedActivePins: PinBinding[] = [
    ...(controlChannel?.pins ?? []),
    ...(monitorChannel?.pins ?? []),
  ];
  const wiringSummary = [controlChannel?.wiringNote, monitorChannel?.wiringNote]
    .filter(Boolean)
    .join('  •  ');
  const formulaSummary = [controlChannel?.formulaHint, monitorChannel?.formulaHint]
    .filter(Boolean)
    .join('  |  ');

  return {
    control,
    monitor,
    controlChannel,
    monitorChannel,
    combinedPinGuide,
    combinedParts,
    combinedInline,
    combinedActivePins,
    wiringSummary,
    formulaSummary,
  };
}
