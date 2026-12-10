import type {
  CatalogHardware,
  CompanionHardware,
  ComponentConfig,
  ComponentKind,
  InlineComponent,
  ModulePinGuide,
  PinBinding,
} from './types';

export type ApplianceDomain =
  | 'sump_water'
  | 'garage_gate'
  | 'hvac_valve'
  | 'smart_pcb'
  | 'general_appliance';

export type ControlOption =
  | 'none'
  | 'native_pcb'
  | 'opto'
  | 'servo'
  | 'ac_relay'
  | 'dry_relay';

export type MonitorOption =
  | 'none'
  | 'optical_led'
  | 'pcb_led_opto'
  | 'sct013'
  | 'acs712'
  | 'float_switch'
  | 'reed_switch'
  | 'ultrasonic_level';

export interface RetrofitOptionMeta<T extends string> {
  id: T;
  shortLabel: string;
  badge: string;
  summary: string;
}

export interface DomainOptionConfig {
  domain: ApplianceDomain;
  controlGroupTitle: string;
  controlGroupSubtitle: string;
  monitorGroupTitle: string;
  monitorGroupSubtitle: string;
  controlOptions: RetrofitOptionMeta<ControlOption>[];
  monitorOptions: RetrofitOptionMeta<MonitorOption>[];
}

export function isMonitorAdcOption(opt: MonitorOption): boolean {
  return opt === 'optical_led' || opt === 'sct013' || opt === 'acs712';
}

export function isMonitorDualPinOption(opt: MonitorOption): boolean {
  return opt === 'ultrasonic_level';
}

/**
 * Returns true for ALL consumer appliances, retrofit blueprints, and decoded
 * consumer control boards (Blakadder, OpenBeken, ESPHome Devices, iFixit, Curated).
 */
export function supportsDualPathRetrofit(item: CatalogHardware | null | undefined): boolean {
  if (!item) return false;
  return (
    item.form_factor === 'appliance' ||
    item.category === 'Home Appliances & Retrofits' ||
    item.source === 'iFixit' ||
    item.source === 'Blakadder' ||
    item.source === 'OpenBeken' ||
    item.source === 'ESPHome Devices'
  );
}

export function detectApplianceDomain(item: CatalogHardware): ApplianceDomain {
  const blob = `${item.id} ${item.name} ${item.description}`.toLowerCase();
  if (
    item.source === 'Blakadder' ||
    item.source === 'OpenBeken' ||
    item.source === 'ESPHome Devices'
  ) {
    return 'smart_pcb';
  }
  if (/\b(sump|bilge|flood|water\s*level|cistern|sewage|pit\s*pump|drain\s*pump)\b/.test(blob)) {
    return 'sump_water';
  }
  if (/\b(garage\s*door|gate\s*opener|overhead\s*door)\b/.test(blob)) {
    return 'garage_gate';
  }
  if (/\b(hvac|furnace|boiler|thermostat|24vac|sprinkler|irrigation|solenoid\s*zone)\b/.test(blob)) {
    return 'hvac_valve';
  }
  return 'general_appliance';
}

export function getDomainOptionConfig(item: CatalogHardware): DomainOptionConfig {
  const domain = detectApplianceDomain(item);

  if (domain === 'sump_water') {
    return {
      domain,
      controlGroupTitle: '1. Pump Power / Alarm Relay Control',
      controlGroupSubtitle: 'optional — leave None for monitoring only',
      monitorGroupTitle: '2. Pit Water-Level & Pump Run Monitoring',
      monitorGroupSubtitle: 'pick how your Pico detects high water or pump cycles',
      controlOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Monitor Only',
          summary: 'Monitor water level / pump draw without switching pump AC power.',
        },
        {
          id: 'ac_relay',
          shortLabel: 'Option A: Enclosed AC Power Relay',
          badge: 'UL-Listed Cutoff / Override',
          summary:
            'Switch a plug-in pump or backup alarm safely via a UL-listed enclosed IoT Power Relay (GP14).',
        },
        {
          id: 'dry_relay',
          shortLabel: 'Option B: Isolated 5V Dry-Contact Relay',
          badge: 'Alarm / Backup Trigger',
          summary:
            'Drive an isolated 5V relay (via 2N2222A + 1 kΩ on GP14) to trigger an audible siren or dry-contact backup pump controller.',
        },
      ],
      monitorOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Control Only',
          summary: 'No level or current monitor on this Pico.',
        },
        {
          id: 'float_switch',
          shortLabel: 'Option A: High-Water Float Switch',
          badge: 'Digital Contact · GP16',
          summary:
            'Mount a waterproof reed float switch above normal pump cut-in height (between GP16 & GND pull-up) for instant flood alerts.',
        },
        {
          id: 'ultrasonic_level',
          shortLabel: 'Option B: Ultrasonic Pit Level',
          badge: 'Continuous Depth · cm',
          summary:
            'Mount an ultrasonic rangefinder (HC-SR04 / JSN-SR04T) under the pit lid to track live water distance in cm before flood level.',
        },
        {
          id: 'sct013',
          shortLabel: 'Option C: SCT-013 Pump Current Clamp',
          badge: 'Non-Invasive · Split Cord',
          summary:
            'Clamp an SCT-013-030 on ONE split AC cord wire to count pump cycles and detect stuck-ON or failed pumps.',
        },
        {
          id: 'acs712',
          shortLabel: 'Option D: Inline ACS712 Current Sensor',
          badge: 'Invasive · Inline Series',
          summary:
            'Wire an ACS712-20A Hall-effect module in series with the pump Hot wire inside an insulated junction box (with 2.2 kΩ / 3.3 kΩ Pico divider).',
        },
      ],
    };
  }

  if (domain === 'garage_gate') {
    return {
      domain,
      controlGroupTitle: '1. Door / Gate Trigger Control',
      controlGroupSubtitle: 'pick how your Pico triggers open/close',
      monitorGroupTitle: '2. Door Open / Closed State Monitoring',
      monitorGroupSubtitle: 'optional — combines cleanly with any trigger option',
      controlOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Monitor Only',
          summary: 'Read door open/closed state without controlling the opener.',
        },
        {
          id: 'dry_relay',
          shortLabel: 'Option A: Dry-Contact Wall-Button Relay',
          badge: '500 ms Pulse · Isolated',
          summary:
            'Pulse an isolated 5V relay (via 2N2222A + 1 kΩ on GP14, 500 ms) wired in parallel with standard Red/White wall-button terminals.',
        },
        {
          id: 'servo',
          shortLabel: 'Option B: Zero-Opening SG90 Servo Pusher',
          badge: 'Works w/ Security+ 2.0',
          summary:
            'Externally press an encrypted Security+ 2.0 wall button or spare remote with a 50 Hz SG90 micro-servo (zero wiring into opener).',
        },
        {
          id: 'opto',
          shortLabel: 'Option C: PC817 Spare-Remote Button Tap',
          badge: '5 kV Isolated · 350 ms',
          summary:
            'Solder a 5 kV-isolated PC817 optocoupler across a spare handheld remote tactile switch (works with rolling-code openers!).',
        },
      ],
      monitorOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Trigger Only',
          summary: 'No door-position sensor attached.',
        },
        {
          id: 'reed_switch',
          shortLabel: 'Option A: Magnetic Door Reed Switch',
          badge: 'Open/Closed · GP16',
          summary:
            'Wire a heavy-duty magnetic garage door reed switch between Pico GP16 & GND (pull-up: 0 = Closed, 1 = Open).',
        },
        {
          id: 'ultrasonic_level',
          shortLabel: 'Option B: Ultrasonic Overhead Sensor',
          badge: 'Door + Bay Presence',
          summary:
            'Mount an HC-SR04 overhead to detect both door open (close echo) and whether a car is parked in the bay.',
        },
        {
          id: 'pcb_led_opto',
          shortLabel: 'Option C: Direct PCB LED Tap (PC817)',
          badge: 'Internal · 5 kV Isolated',
          summary:
            'Tap the opener or wall-console status/obstruction LED via a 5 kV-isolated PC817 + 470 Ω resistor on GP16.',
        },
      ],
    };
  }

  if (domain === 'hvac_valve') {
    return {
      domain,
      controlGroupTitle: '1. 24VAC / Zone Control',
      controlGroupSubtitle: 'pick how your Pico calls Heat/Cool/Fan or opens a valve',
      monitorGroupTitle: '2. Run-State & Status Monitoring',
      monitorGroupSubtitle: 'optional — confirms when blower, burner, or valve is active',
      controlOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Monitor Only',
          summary: 'Monitor HVAC/valve operation without switching 24VAC lines.',
        },
        {
          id: 'dry_relay',
          shortLabel: 'Option A: Isolated 24VAC Relay Module',
          badge: 'R→W/Y/G or Solenoid',
          summary:
            'Drive an opto-isolated 5V relay (via 2N2222A + 1 kΩ on GP14) to switch isolated 24VAC thermostat or sprinkler solenoid terminals.',
        },
        {
          id: 'servo',
          shortLabel: 'Option B: Zero-Opening SG90 Button Pusher',
          badge: 'External Panel Press',
          summary:
            'Press physical/touch buttons on an existing thermostat or timer controller externally using a 50 Hz SG90 servo.',
        },
        {
          id: 'ac_relay',
          shortLabel: 'Option C: Enclosed 120VAC Power Relay',
          badge: 'Plug-In Load Cutoff',
          summary:
            'Switch a 120VAC plug-in heater, humidifier, or booster fan through a UL-listed enclosed IoT Power Relay.',
        },
      ],
      monitorOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Control Only',
          summary: 'No companion status sensor attached.',
        },
        {
          id: 'optical_led',
          shortLabel: 'Option A: Optical Status-LED (LDR)',
          badge: 'Non-Invasive · GL5528',
          summary:
            'Tape a GL5528 photoresistor over the furnace/controller call or fault LED (zero electrical contact).',
        },
        {
          id: 'pcb_led_opto',
          shortLabel: 'Option B: Direct PCB LED Tap (PC817)',
          badge: 'Internal · 5 kV Isolated',
          summary:
            'Tap an internal diagnostic/call LED with a 5 kV PC817 + 470 Ω resistor into Pico GP16.',
        },
        {
          id: 'sct013',
          shortLabel: 'Option C: SCT-013 Blower/Load Clamp',
          badge: 'Non-Invasive · Split Wire',
          summary:
            'Clamp an SCT-013-030 around ONE blower/pump power conductor to verify real current draw & cycle completion.',
        },
        {
          id: 'acs712',
          shortLabel: 'Option D: Inline ACS712 Current Sensor',
          badge: 'Invasive · Inline Series',
          summary:
            'Wire an ACS712-20A in series inside an insulated junction box with a 2.2 kΩ / 3.3 kΩ 5V→3.0V Pico divider.',
        },
      ],
    };
  }

  if (domain === 'smart_pcb') {
    return {
      domain,
      controlGroupTitle: '1. Control-Board Interface Method',
      controlGroupSubtitle: 'keep the native decoded PCB pin map or use an isolated retrofit',
      monitorGroupTitle: '2. External Cycle / Power Monitoring',
      monitorGroupSubtitle: 'optional — add external LED or AC current sensing alongside control',
      controlOptions: [
        {
          id: 'native_pcb',
          shortLabel: 'Option 0: Native Decoded PCB Pins',
          badge: 'Board Pinout',
          summary:
            'Use the authentic decoded GPIO/Relay/Button pinout mapped for this consumer smart control board (verify isolation before connecting USB!).',
        },
        {
          id: 'opto',
          shortLabel: 'Option A: PC817 Button Tap',
          badge: '5 kV Isolated · 350 ms',
          summary:
            'Keep Pico 5 kV isolated from mains by tapping the board’s tactile pushbutton through a PC817 + 220 Ω resistor.',
        },
        {
          id: 'servo',
          shortLabel: 'Option B: SG90 Servo Pusher',
          badge: 'Zero-Opening · External',
          summary:
            'Press the device’s physical/touch button externally with a 50 Hz SG90 servo without opening the mains housing.',
        },
        {
          id: 'ac_relay',
          shortLabel: 'Option C: Enclosed AC Power Relay',
          badge: 'External UL Relay',
          summary:
            'Switch AC power upstream via an enclosed UL-listed IoT Power Relay.',
        },
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Monitor Only',
          summary: 'Only attach external monitoring sensors on this Pico.',
        },
      ],
      monitorOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Control Only',
          summary: 'Do not attach an external monitoring channel.',
        },
        {
          id: 'optical_led',
          shortLabel: 'Option A: Optical Ready-LED',
          badge: 'Non-Invasive · GL5528',
          summary: 'Tape a GL5528 photoresistor over the device status LED (GP26 ADC).',
        },
        {
          id: 'pcb_led_opto',
          shortLabel: 'Option B: Direct PCB LED Tap (PC817)',
          badge: 'Internal · 5 kV Isolated',
          summary: 'Tap the onboard status LED via a 5 kV PC817 + 470 Ω resistor into GP16.',
        },
        {
          id: 'sct013',
          shortLabel: 'Option C: SCT-013 Current Clamp',
          badge: 'Non-Invasive · Split Cord',
          summary: 'Clamp an SCT-013-030 around ONE split AC cord wire (GP26 adc_ac_rms).',
        },
        {
          id: 'acs712',
          shortLabel: 'Option D: Inline ACS712 Current Sensor',
          badge: 'Invasive · Inline Series',
          summary: 'Wire an ACS712-20A in series inside an insulated box (GP26 adc_ac_rms + 2.2 kΩ / 3.3 kΩ divider).',
        },
      ],
    };
  }

  // General consumer appliances (Coffee makers, washers, dryers, dishwashers, air fryers, microwaves, kettles, etc.)
  return {
    domain,
    controlGroupTitle: '1. Start Button / Power Control',
    controlGroupSubtitle: 'pick how your Pico starts or switches this appliance',
    monitorGroupTitle: '2. Cycle Monitoring ("Ready!" Alert)',
    monitorGroupSubtitle: 'optional — combines with any Start Button option above',
    controlOptions: [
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
    ],
    monitorOptions: [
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
          'Tap directly across the internal Brew/Ready LED on the control board using a 5 kV-isolated PC817 + 470 Ω resistor into a digital GPIO (keeps LED bright & Pico isolated).',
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
    ],
  };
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
  const domain = detectApplianceDomain(item);
  if (domain === 'smart_pcb') {
    return { control: 'native_pcb', monitor: 'none' };
  }
  if (domain === 'sump_water') {
    return { control: 'none', monitor: 'float_switch' };
  }
  if (domain === 'garage_gate') {
    return { control: 'dry_relay', monitor: 'reed_switch' };
  }
  if (domain === 'hvac_valve') {
    return { control: 'dry_relay', monitor: 'none' };
  }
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
      const hasPulse = (item.default_config?.pulse_ms ?? 0) > 0;
      const isMech =
        !hasPulse && item.pin_requirements.some((p) => p.role === 'relay');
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
  domain: ApplianceDomain;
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
  monitorEchoGpio?: number,
): ApplianceRetrofitPlan {
  const domain = detectApplianceDomain(item);
  const baseName = cleanApplianceBaseName(item.name);
  let controlChannel: ChannelPlan | null = null;
  let monitorChannel: ChannelPlan | null = null;

  // ==================== CONTROL CHANNEL ====================
  if (control === 'native_pcb') {
    const nativePins: PinBinding[] =
      item.pin_requirements.length > 0
        ? item.pin_requirements.map((r, idx) => ({
            role: r.role,
            gpio: idx === 0 ? controlGpio : r.recommended_gpio,
            mode: r.mode,
          }))
        : [{ role: 'relay', gpio: controlGpio, mode: 'digital_out' }];
    controlChannel = {
      name: baseName.slice(0, 64),
      hardwareLabel: item.name,
      kind: item.kind,
      pins: nativePins,
      config: { ...item.default_config },
      inlineComponents: (item.default_inline_components ?? []).map((inl, i) => ({
        ...inl,
        id: idGen(`nat_${i}`),
      })),
      pinGuide: item.pin_guide ?? [],
      parts: item.companion_hardware ?? [],
      wiringNote: item.wiring_notes,
      formulaHint: item.formula_description,
    };
  } else if (control === 'opto') {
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
            'Button Tap: Pin 1 (Anode) via 220 Ω to Pico GPIO, Pin 2 to Pico GND. Isolated Pin 4 (C) & Pin 3 (E) across tactile Start/Brew switch (+)/(-) pads — NEVER tie Pico GND to appliance PCB!',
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
          notes: 'Button Tap: Limits PC817 IR LED current (~9 mA @ 3.3V) from Pico GPIO.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '⚡ Safety (Button Tap)',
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
            '(1) Unplugged: find 2 diagonal legs of the Start/Brew button that beep in continuity when pressed. (2) Briefly powered: measure idle DC volts (3.3–5V → 0V pressed) to mark (+) and (-). Flat capacitive touch? Pick SG90 Servo Pusher instead!',
        },
        {
          pin: '[Control] PC817 Pin 1 (Anode)',
          target: `${fmtGp(controlGpio)} via 220 Ω`,
          category: 'gpio',
          pin_role: 'button',
          notes: 'Momentary 350 ms button tap output (auto-releases locally on Pico).',
        },
        {
          pin: '[Control] PC817 Pin 2 (Cathode)',
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Pico-side ground ONLY — do NOT connect to appliance board ground!',
        },
        {
          pin: '[Control] PC817 Pins 4 / 3',
          target: 'Appliance Tactile Switch (+) & (-)',
          category: 'external',
          notes:
            '5 kV isolated output: Pin 4 (Collector) → (+) pad, Pin 3 (Emitter) → (-) pad (swap 3 & 4 if button does not trigger).',
        },
      ],
      parts: [
        {
          name: 'PC817 / LTV-817 4-Pin Optocoupler (5 kV Isolation) + 220 Ω Resistor',
          role: 'Button Control (PC817 Tap)',
          required: true,
          connection: `Wire Pin 1 via 220 Ω to Pico GP${controlGpio}, Pin 2 to Pico GND, and isolated Pins 4/3 across the tactile switch pads.`,
          purchase_url: 'https://www.amazon.com/s?k=PC817+optocoupler+DIP-4',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Control (PC817 Isolated Tap): Unplug first, verify tactile switch polarity with multimeter, wire Pico GP${controlGpio} → 220 Ω → PC817 Pin 1, Pico GND → Pin 2, and isolated Pins 4/3 → Switch (+)/(-) (350 ms pulse).`,
      formulaHint: 'Control: 350 ms momentary tap (pulse_ms=350, works with One-Shot Daily Timers).',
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
            'Servo Pusher: Across Pico VBUS (5V Pin 40) & GND right at the SG90 header to absorb startup spikes.',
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
          notes: 'Servo Pusher: Optional signal protection resistor in series with SG90 Orange wire.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '[Control] SG90 Orange (SIG)',
          target: `${fmtGp(controlGpio)} via 330 Ω`,
          category: 'gpio',
          pin_role: 'pwm',
          notes:
            '50 Hz native servo PWM (0.5–2.4 ms): swings to Press %, holds 600 ms, returns to 0°, then de-energizes silently.',
        },
        {
          pin: '[Control] SG90 Red (+5V)',
          target: 'Pico VBUS 5V (Pin 40)',
          category: 'power',
          notes: '5V servo power — place 100 µF electrolytic cap across Red (+5V) and Brown (GND) near the servo.',
        },
        {
          pin: '[Control] SG90 Brown (GND)',
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Common Pico ground.',
        },
        {
          pin: '[Control] Servo Horn Tip',
          target: 'Mounted Over Start / Control Button',
          category: 'external',
          notes:
            'Zero opening & zero mains exposure! Mount servo beside button with 3M VHB tape (wrap horn tip in conductive copper foil or stylus foam for flat capacitive-touch panels).',
        },
      ],
      parts: [
        {
          name: 'TowerPro SG90 / MG90S 9g Micro Servo Motor',
          role: 'Button Control (Zero-Opening Servo)',
          required: true,
          connection: `Wire Orange→Pico GP${controlGpio} (via 330 Ω), Red→VBUS 5V (Pin 40, +100 µF cap), Brown→GND (Pin 38). Mount beside the button.`,
          purchase_url: 'https://www.adafruit.com/product/169',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: `Control (Zero-Opening SG90 Servo): Mount SG90 beside button (copper foil/stylus tip for capacitive touch). Wire Orange→GP${controlGpio}, Red→VBUS 5V (+100 µF cap), Brown→GND (50 Hz, 600 ms press-and-relax).`,
      formulaHint: 'Control: 50 Hz Servo PWM (600 ms press → 0° return → silent coil relax).',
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
            'Never cut bare 120VAC wires! Plug the appliance into the Normally-OFF receptacle (or Normally-ON for a sump pump safety cutoff).',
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
          pin: '[Power] Switched AC Outlet',
          target: 'Appliance Power Plug (120VAC)',
          category: 'external',
          notes: 'Plug appliance in here (for mechanical switches, leave appliance rocker switch ON).',
        },
      ],
      parts: [
        {
          name: 'Digital Loggers IoT Power Relay (UL-Listed Enclosed 120VAC)',
          role: 'Power Control (Enclosed AC Relay)',
          required: true,
          connection: `Connect green terminal (+) to Pico GP${controlGpio} and (-) to Pico GND; plug appliance into switched AC outlet.`,
          purchase_url: 'https://www.adafruit.com/product/2935',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: `Power Control (Enclosed AC Relay): Plug appliance into UL-listed IoT Power Relay and wire green terminal (+)/(-) to Pico GP${controlGpio} & GND.`,
      formulaHint: 'Power Control: Latched relay (1=ON, 0=OFF — works with Start → Auto-Off Daily Timers).',
    };
  } else if (control === 'dry_relay') {
    const isGarage = domain === 'garage_gate';
    const isHvac = domain === 'hvac_valve';
    const pin: PinBinding = { role: 'relay', gpio: controlGpio, mode: 'digital_out' };
    controlChannel = {
      name: `${baseName} — ${isGarage ? 'Wall-Button Relay' : isHvac ? '24VAC Call Relay' : 'Dry-Contact Relay'}`.slice(0, 64),
      hardwareLabel: `${baseName} via Isolated 5V Relay (2N2222A Driver)`,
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
        pulse_ms: isGarage ? 500 : null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('ctrl_rly_bjt'),
          catalog_id: 'passive_trans_2n2222a',
          name: '2N2222A NPN BJT Transistor (40V 600mA)',
          part_type: 'transistor',
          value: '2N2222A',
          placement: 'inline_series',
          gpio: controlGpio,
          pin_role: 'relay',
          quantity: 1,
          notes: 'Safe low-side open-collector trigger so 5V relay module IN never back-feeds 5V into Pico 3.3V GPIO.',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('ctrl_rly_r1k'),
          catalog_id: 'passive_res_1k',
          name: '1 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '1 kΩ',
          placement: 'inline_series',
          gpio: controlGpio,
          pin_role: 'relay',
          quantity: 1,
          notes: 'Base current-limiting resistor between Pico GPIO and 2N2222A Base.',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('ctrl_rly_cap'),
          catalog_id: 'passive_cap_100uf_elec',
          name: '100 µF 25V Electrolytic Capacitor',
          part_type: 'capacitor',
          value: '100 µF 25V',
          placement: 'decoupling',
          gpio: null,
          pin_role: 'power',
          quantity: 1,
          notes: 'Across 5V VBUS & GND near relay board to absorb coil turn-on spikes.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '[Control] Relay DC+',
          target: 'Pico VBUS 5V (Pin 40)',
          category: 'power',
          notes: '5V relay coil supply (+ 100 µF cap across DC+ and DC-).',
        },
        {
          pin: '[Control] Relay GND',
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Common Pico ground (isolated from relay COM/NO load contacts!).',
        },
        {
          pin: '[Control] Relay IN',
          target: `${fmtGp(controlGpio)} via 2N2222A + 1 kΩ`,
          category: 'gpio',
          pin_role: 'relay',
          notes: isGarage
            ? 'Safe low-side trigger pulsed for 500 ms (pulse_ms=500) to simulate a wall-button press.'
            : 'Safe low-side trigger switching the isolated relay coil cleanly from 3.3V logic.',
        },
        {
          pin: '[Control] Relay COM / NO',
          target: isGarage
            ? 'Garage Wall-Button Terminals (Red/White)'
            : isHvac
              ? '24VAC Thermostat R → W/Y/G (or Solenoid Zone)'
              : 'Isolated Dry-Contact Load / Alarm Loop',
          category: 'external',
          notes: isGarage
            ? 'Dry-contact closure wired in parallel with existing 12–24V wall pushbutton (not for Security+ 2.0 encrypted serial buttons).'
            : isHvac
              ? 'NEVER connect 24VAC wires to Pico pins! COM receives 24VAC R; NO connects to W (Heat), Y (Cool), G (Fan), or irrigation valve.'
              : 'Galvanically isolated dry-contact switch terminals (COM/NO).',
        },
      ],
      parts: [
        {
          name: '5V Opto-Isolated Relay Module (HW-803 / JQC-3F / SRD-05VDC)',
          role: isGarage ? 'Door Trigger Relay (500 ms)' : isHvac ? '24VAC Isolated Switch' : 'Dry-Contact Relay',
          required: true,
          connection: `Power DC+ from VBUS 5V (+100 µF), drive IN from Pico GP${controlGpio} via 2N2222A + 1 kΩ, wire COM/NO to isolated target terminals.`,
          purchase_url: 'https://www.amazon.com/s?k=5V+relay+module+optocoupler',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Control (Isolated 5V Relay): Power relay from VBUS 5V (+100 µF), drive IN from Pico GP${controlGpio} via 2N2222A + 1 kΩ, and wire isolated COM/NO to ${isGarage ? 'wall-button terminals (500 ms pulse)' : isHvac ? '24VAC R→W/Y/G or valve terminals' : 'auxiliary dry-contact load'}.`,
      formulaHint: isGarage
        ? 'Control: 500 ms dry-contact pulse (pulse_ms=500).'
        : 'Control: Latched isolated dry-contact relay (1=Closed/Active, 0=Open/Off).',
    };
  }

  // ==================== MONITORING CHANNEL ====================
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
          target: 'Taped Over Status / Ready LED',
          category: 'external',
          notes:
            'Tape face-down over the indicator LED using opaque black electrical tape to block room light. Pair with Cycle-Complete Alert!',
        },
      ],
      parts: [
        {
          name: 'GL5528 Photoresistor (CdS LDR Light Sensor) + Black Electrical Tape',
          role: 'Monitoring (Optical LED — Non-Invasive)',
          required: true,
          connection: `Wire LDR from Pico 3V3 (Pin 36) to GP${monitorGpio} with 10 kΩ + 100 nF to AGND (Pin 33), and tape LDR face-down over the status LED.`,
          purchase_url: 'https://www.adafruit.com/product/161',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: `Monitoring (Optical LED): Wire GL5528 LDR (3V3 → GP${monitorGpio}) + 10 kΩ & 100 nF (GP${monitorGpio} → AGND), tape over LED with black tape, then add a Cycle-Complete Alert.`,
      formulaHint: 'Monitoring: Optical LED Voltage (0–3.3V) → Cycle-Complete or Threshold Alert.',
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
            'Monitoring (Direct PCB LED Tap): Mandatory series resistor on PC817 Pin 1 so PC817 (~1.2V Vf) draws only ~1.5–4 mA without dimming the appliance LED (use 1 kΩ if tapping a 5V upstream LED driver pin).',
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
            'Monitoring (Direct PCB LED Tap): Placed between Pico GPIO and Pico GND to smooth PWM-dimmed/multiplexed LEDs.',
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
            'Unplug appliance before soldering! Never wire an appliance PCB LED directly to a Pico GPIO — hot-chassis boards can put 120VAC on LED pads. Always isolate through a PC817.',
        },
        {
          pin: '🔍 LED Polarity Check',
          target: 'Appliance Status LED (+) & (-)',
          category: 'optional',
          notes:
            'With a multimeter (briefly powered, insulated probes), measure across the LED (1.8–3.3V DC when lit, 0V when off) — or tap before its onboard resistor (3.3–5V DC). Unplug before soldering!',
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
            'Pico digital_in (internal pull-up enabled): calibrated scale=-1, offset=+1 so 1 = LED ON and 0 = LED OFF.',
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
          role: 'Monitoring (Direct PCB LED Tap)',
          required: true,
          connection: `Wire Pin 1 via 470 Ω to appliance LED (+), Pin 2 to LED (-); isolated Pin 4 → Pico GP${monitorGpio} (+ 100 nF to GND) and Pin 3 → Pico GND.`,
          purchase_url: 'https://www.amazon.com/s?k=PC817+optocoupler+DIP-4',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Monitoring (Direct PCB LED Tap, 5 kV Isolated): Tap appliance LED (+)/(-) into PC817 Pins 1/2 via 470 Ω, and wire isolated Pin 4 → GP${monitorGpio} (digital_in pull-up + 100 nF) & Pin 3 → Pico GND (1 = ON, 0 = OFF).`,
      formulaHint: 'Monitoring: Direct Isolated LED State (1 = ON, 0 = OFF via scale=-1, offset=1).',
    };
  } else if (monitor === 'sct013') {
    const monRole = control !== 'none' ? 'monitor_adc' : 'adc';
    const pin: PinBinding = { role: monRole, gpio: monitorGpio, mode: 'adc_ac_rms' };
    monitorChannel = {
      name: `${baseName} — AC Current (SCT-013)`.slice(0, 64),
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
            'Non-invasive clamp around ONE conductor ONLY via a plug-in AC line splitter (never clamp an unsplit cord!). Pair with Cycle-Complete Alert.',
        },
      ],
      parts: [
        {
          name: 'YHDC SCT-013-030 (30A/1V) Non-Invasive AC Current Clamp + AC Line Splitter',
          role: 'Monitoring (Non-Invasive Current Clamp)',
          required: true,
          connection: `Clamp around ONE cord leg using a plug-in AC line splitter; wire 10k/10k 1.65V bias + 10 µF + 1 kΩ to Pico GP${monitorGpio} (adc_ac_rms).`,
          purchase_url: 'https://www.amazon.com/s?k=SCT-013-030+AC+line+splitter',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Monitoring (SCT-013 Clamp): Clamp SCT-013-030 on ONE split AC wire via line splitter; wire 10k/10k 1.65V bias + 10 µF + 1 kΩ to GP${monitorGpio} (adc_ac_rms) + Cycle-Complete Alert.`,
      formulaHint: 'Monitoring: Amps_RMS = V_rms × 30.0 → Cycle-Complete Alert.',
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
            'Monitoring (ACS712): MANDATORY upper 5V→3.0V divider resistor between ACS712 OUT and Pico ADC pin (ACS712 swings up to 4.5V!).',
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
            'DANGER: ACS712 screw terminals carry bare 120VAC/240VAC mains! Unplug AC before wiring, keep high-voltage clearance, and enclose completely in a UL-rated insulated box.',
        },
        {
          pin: '[Monitor] ACS712 IP+ / IP-',
          target: 'In Series with AC Live (Hot) Wire',
          category: 'external',
          notes:
            'Break ONLY the Live (Black/Hot) AC wire and route in series through the green screw terminals (2.1 kVrms internal Hall isolation).',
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
          notes: 'Logic-side ground return (isolated from IP+/IP- inside the ACS712 IC).',
        },
        {
          pin: '[Monitor] ACS712 OUT',
          target: `${fmtGp(monitorGpio)} via 2.2 kΩ / 3.3 kΩ Divider`,
          category: 'gpio',
          pin_role: monRole,
          notes:
            'MANDATORY 2.2 kΩ (top) + 3.3 kΩ (to AGND) scales 0–5V → 0–3.0V. In adc_ac_rms: scale=16.67 for 20A (100 mV/A), 25.25 for 30A, or 9.01 for 5A.',
        },
      ],
      parts: [
        {
          name: 'ACS712-20A (or -30A) Inline Hall-Effect AC/DC Current Sensor + Insulated Enclosure',
          role: 'Monitoring (Invasive Inline Current)',
          required: true,
          connection: `Wire IP+/IP- in series with AC Hot inside an insulated box; VCC→VBUS 5V; feed OUT through 2.2 kΩ / 3.3 kΩ divider into Pico GP${monitorGpio} (adc_ac_rms).`,
          purchase_url: 'https://www.amazon.com/s?k=ACS712+20A+current+sensor+module',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Monitoring (Inline ACS712-20A, Invasive): UNPLUG AC! Wire IP+/IP- in series with AC Hot in an insulated box; VCC→5V VBUS, GND→AGND, OUT via 2.2 kΩ + 3.3 kΩ divider → GP${monitorGpio} (scale=16.67 for 20A / 25.25 for 30A).`,
      formulaHint: 'Monitoring: Amps_RMS = V_rms × 16.67 (20A w/ 0.60 divider; 25.25 for 30A).',
    };
  } else if (monitor === 'float_switch' || monitor === 'reed_switch') {
    const isFloat = monitor === 'float_switch';
    const monRole = control !== 'none' ? 'monitor_sw' : isFloat ? 'float_sw' : 'door_reed';
    const pin: PinBinding = { role: monRole, gpio: monitorGpio, mode: 'digital_in' };
    monitorChannel = {
      name: `${baseName} — ${isFloat ? 'High-Water Float Switch' : 'Door Reed Switch'}`.slice(0, 64),
      hardwareLabel: isFloat
        ? `${baseName} Waterproof Float Switch`
        : `${baseName} Magnetic Door Reed Switch`,
      kind: 'digital_input',
      pins: [pin],
      config: {
        unit: 'state',
        scale: isFloat ? -1 : 1,
        offset: isFloat ? 1 : 0,
        min_value: 0,
        max_value: 1,
        pwm_freq_hz: null,
        poll_interval_ms: 1000,
        pulse_ms: null,
        invert: isFloat,
      },
      inlineComponents: [
        {
          id: idGen('mon_sw_cap'),
          catalog_id: 'passive_cap_100nf',
          name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
          part_type: 'capacitor',
          value: '100 nF',
          placement: 'decoupling',
          gpio: monitorGpio,
          pin_role: monRole,
          quantity: 1,
          notes: 'Optional hardware debounce & EMI noise filter across GPIO & GND for long sensor wire runs.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: `[Monitor] ${isFloat ? 'Float Switch Wire 1' : 'Reed Switch Wire 1'}`,
          target: `${fmtGp(monitorGpio)} (+ 100 nF to GND)`,
          category: 'gpio',
          pin_role: monRole,
          notes: isFloat
            ? 'Internal pull-up enabled (calibrated scale=-1, offset=1 so 1 = HIGH WATER ALARM, 0 = Normal).'
            : 'Internal pull-up enabled (0 = Door Closed / magnet near, 1 = Door Open).',
        },
        {
          pin: `[Monitor] ${isFloat ? 'Float Switch Wire 2' : 'Reed Switch Wire 2'}`,
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Passive dry-contact return — zero external voltage needed.',
        },
        {
          pin: `[Monitor] ${isFloat ? 'Mounting Position' : 'Magnet Alignment'}`,
          target: isFloat ? 'Above Normal Sump Pump Cut-In Height' : 'Door Track / Header (<15 mm gap when closed)',
          category: 'external',
          notes: isFloat
            ? 'Clamp vertically onto discharge pipe above the pump’s normal trigger height so you get an immediate Critical alert if the pump fails!'
            : 'Mount magnet on moving door panel and reed switch on stationary frame.',
        },
      ],
      parts: [
        {
          name: isFloat
            ? 'Waterproof Polypropylene / Stainless Float Switch (Liquid Level Sensor)'
            : 'Wired Magnetic Garage Door Reed Switch (MC-38 / Overhead Heavy-Duty)',
          role: isFloat ? 'Monitoring (High-Water Switch)' : 'Monitoring (Door Position)',
          required: true,
          connection: `Wire two switch leads directly between Pico GP${monitorGpio} and GND (+ 100 nF filter cap for long cable runs).`,
          purchase_url: isFloat
            ? 'https://www.amazon.com/s?k=waterproof+float+switch+liquid+level+sensor'
            : 'https://www.amazon.com/s?k=garage+door+magnetic+reed+switch+wired',
          vendor: 'Amazon',
        },
      ],
      wiringNote: isFloat
        ? `Monitoring (Float Switch): Wire float switch between Pico GP${monitorGpio} & GND (+ 100 nF filter cap); reads 1 = HIGH WATER ALARM, 0 = Normal.`
        : `Monitoring (Magnetic Reed): Wire door reed switch between Pico GP${monitorGpio} & GND (+ 100 nF filter cap); reads 0 = Closed, 1 = Open.`,
      formulaHint: isFloat
        ? 'Monitoring: 1 = HIGH WATER ALARM (set Sensor High > 0.5 Critical Alert!).'
        : 'Monitoring: 0 = Closed, 1 = Open (set Sensor High > 0.5 Alert for door left open!).',
    };
  } else if (monitor === 'ultrasonic_level') {
    const trigGpio = monitorGpio;
    const echoGpio = monitorEchoGpio ?? (trigGpio === 16 ? 17 : 16);
    const trigRole = control !== 'none' ? 'monitor_trig' : 'trig';
    const echoRole = control !== 'none' ? 'monitor_echo' : 'echo';
    monitorChannel = {
      name: `${baseName} — Ultrasonic Distance`.slice(0, 64),
      hardwareLabel: `${baseName} Ultrasonic Level Sensor (HC-SR04 / JSN-SR04T)`,
      kind: 'analog_sensor',
      pins: [
        { role: trigRole, gpio: trigGpio, mode: 'digital_out' },
        { role: echoRole, gpio: echoGpio, mode: 'ultrasonic_echo' },
      ],
      config: {
        unit: 'cm',
        scale: 1,
        offset: 0,
        min_value: 2,
        max_value: 400,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('mon_us_top'),
          catalog_id: 'passive_res_2_2k',
          name: '2.2 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '2.2 kΩ',
          placement: 'voltage_divider',
          gpio: echoGpio,
          pin_role: echoRole,
          quantity: 1,
          notes: 'Mandatory upper 5V→3.0V divider resistor between 5V Ultrasonic ECHO and Pico GPIO.',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_us_bot'),
          catalog_id: 'passive_res_3_3k',
          name: '3.3 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '3.3 kΩ',
          placement: 'voltage_divider',
          gpio: echoGpio,
          pin_role: echoRole,
          quantity: 1,
          notes: 'Lower divider resistor from Pico ECHO GPIO to GND (clamps 5V ECHO safely to 3.0V).',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '[Monitor] VCC (+5V)',
          target: 'Pico VBUS 5V (Pin 40)',
          category: 'power',
          notes: 'HC-SR04 / waterproof JSN-SR04T runs on 5V.',
        },
        {
          pin: '[Monitor] GND',
          target: 'Pico GND (Pin 38)',
          category: 'ground',
          notes: 'Common Pico ground.',
        },
        {
          pin: '[Monitor] TRIG',
          target: fmtGp(trigGpio),
          category: 'gpio',
          pin_role: trigRole,
          notes: '10 µs ultrasonic trigger output from Pico.',
        },
        {
          pin: '[Monitor] ECHO',
          target: `${fmtGp(echoGpio)} via 2.2 kΩ / 3.3 kΩ Divider`,
          category: 'gpio',
          pin_role: echoRole,
          notes: 'MANDATORY 5V→3.0V resistor divider protecting RP2040 3.3V input; native ultrasonic_echo driver measures distance in cm.',
        },
      ],
      parts: [
        {
          name: domain === 'sump_water'
            ? 'JSN-SR04T Waterproof Ultrasonic Distance Sensor (or HC-SR04)'
            : 'HC-SR04 Ultrasonic Distance Sensor Module',
          role: 'Monitoring (Continuous Distance / Level)',
          required: true,
          connection: `Power from VBUS 5V, wire TRIG → GP${trigGpio}, and ECHO through 2.2 kΩ / 3.3 kΩ divider → GP${echoGpio}.`,
          purchase_url: 'https://www.amazon.com/s?k=JSN-SR04T+waterproof+ultrasonic+sensor',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Monitoring (Ultrasonic Level): Power VCC from 5V VBUS, TRIG → GP${trigGpio}, ECHO via 2.2 kΩ + 3.3 kΩ 5V→3.0V divider → GP${echoGpio} (reads live distance in cm).`,
      formulaHint: 'Monitoring: Distance_cm = Echo_µs / 58 (set Sensor Low Alert when pit water rises close to sensor!).',
    };
  }

  // Preserve any real iFixit teardown guide row from the catalog item
  const teardownRows = (item.pin_guide ?? []).filter(
    (r) =>
      r.pin.toLowerCase().includes('ifixit') ||
      r.pin.includes('📖'),
  );

  const combinedPinGuide: ModulePinGuide[] = [
    ...(controlChannel?.pinGuide ?? []),
    ...(monitorChannel?.pinGuide ?? []),
    ...teardownRows.filter(
      (tr) => !(controlChannel?.pinGuide ?? []).some((r) => r.pin === tr.pin),
    ),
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
    domain,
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
