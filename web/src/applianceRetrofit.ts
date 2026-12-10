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
  | 'weather_station'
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
  | 'dry_relay'
  | 'wx_rj11_wind'
  | 'wx_rfm69'
  | 'wx_console_uart'
  | 'wx_rs485';

export type MonitorOption =
  | 'none'
  | 'optical_led'
  | 'pcb_led_opto'
  | 'sct013'
  | 'acs712'
  | 'float_switch'
  | 'reed_switch'
  | 'ultrasonic_level'
  | 'wx_rain_bucket'
  | 'wx_sht31'
  | 'wx_solar_uv';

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
  return opt === 'optical_led' || opt === 'sct013' || opt === 'acs712' || opt === 'wx_solar_uv';
}

export function isMonitorDualPinOption(opt: MonitorOption): boolean {
  return opt === 'ultrasonic_level' || opt === 'wx_sht31';
}

/**
 * Returns true for ALL consumer appliances, retrofit blueprints, weather station hubs,
 * and decoded consumer control boards (Blakadder, OpenBeken, ESPHome Devices, iFixit, WeeWX, Curated).
 */
export function supportsDualPathRetrofit(item: CatalogHardware | null | undefined): boolean {
  if (!item) return false;
  return (
    item.form_factor === 'appliance' ||
    item.category === 'Home Appliances & Retrofits' ||
    item.source === 'iFixit' ||
    item.source === 'Blakadder' ||
    item.source === 'OpenBeken' ||
    item.source === 'ESPHome Devices' ||
    item.source === 'WeeWX' ||
    item.id === 'davis_vantage_pro2_iss'
  );
}

export function detectApplianceDomain(item: CatalogHardware): ApplianceDomain {
  const blob = `${item.id} ${item.name} ${item.description}`.toLowerCase();
  if (
    item.category === 'Weather Stations & Meteorology' ||
    item.source === 'WeeWX' ||
    item.id.includes('davis_vantage')
  ) {
    return 'weather_station';
  }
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

  if (domain === 'weather_station') {
    return {
      domain,
      controlGroupTitle: '1. Primary Weather Station / Wind Interface',
      controlGroupSubtitle: 'choose how your Pico connects to the outdoor station or console',
      monitorGroupTitle: '2. Companion Weather Sensors (Optional Add-On)',
      monitorGroupSubtitle: 'combines cleanly with any primary interface above on separate pins',
      controlOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Companion Only',
          summary: 'Only attach a companion rain, temperature, or solar sensor on this Pico.',
        },
        {
          id: 'wx_rj11_wind',
          shortLabel: 'Option A: Direct RJ11/RJ12 Anemometer',
          badge: 'Davis 6410 / SparkFun · Native',
          summary:
            'Plug the RJ11/RJ12 anemometer cable into a 6P6C breakout (Red=GND, Black=GP14 pulse_counter, Green=GP26 ADC vane, Yellow=3V3) with 10 kΩ pull-up & 100 nF debounce.',
        },
        {
          id: 'wx_rfm69',
          shortLabel: 'Option B: Wireless 915/868 MHz RFM69 / CC1101',
          badge: 'Zero Outdoor Wiring · SPI',
          summary:
            'Attach a 3.3V RFM69HCW or CC1101 SPI radio to receive wireless Davis ISS / outdoor weather broadcasts directly without touching outdoor cables.',
        },
        {
          id: 'wx_console_uart',
          shortLabel: 'Option C: Console WeatherLink UART',
          badge: '19200 8N1 TTL · LOOP',
          summary:
            'Tap the Davis Vantage Pro2 / Vue console rear 20-pin WeatherLink expansion header (GP0 TX / GP1 RX) to stream LOOP/LOOP2 packets.',
        },
        {
          id: 'wx_rs485',
          shortLabel: 'Option D: RS-485 Modbus over RJ45',
          badge: 'SP3485 3.3V + 120 Ω',
          summary:
            'Connect an industrial RS-485 Modbus weather station or gateway over Cat5/RJ45 using a native 3.3V SP3485 transceiver + 120 Ω termination.',
        },
      ],
      monitorOptions: [
        {
          id: 'none',
          shortLabel: 'None',
          badge: 'Primary Only',
          summary: 'No second weather sensor channel attached.',
        },
        {
          id: 'wx_rain_bucket',
          shortLabel: 'Option A: Tipping-Bucket Rain Collector (RJ11)',
          badge: 'Davis 6463 / 7852 · 0.01 in',
          summary:
            'Wire the RJ11 tipping-bucket rain gauge (Red→GP15 pulse_counter + 100 nF debounce, Green+Yellow→GND) for live cumulative rainfall.',
        },
        {
          id: 'wx_sht31',
          shortLabel: 'Option B: SHT31 Radiation-Shield Temp/Hum',
          badge: 'I2C 0x44 · Native Driver',
          summary:
            'Read the Sensirion SHT31 temperature & humidity assembly inside the radiation shield over Pico I2C (GP4/GP5 + 4.7 kΩ pull-ups).',
        },
        {
          id: 'wx_solar_uv',
          shortLabel: 'Option C: Davis 6450 Solar / 6490 UV Sensor',
          badge: '0–3.0V Direct ADC1',
          summary:
            'Read a Davis 6450 Solar Pyranometer (1.67 mV per W/m²) or 6490 UV radiometer (150 mV per UVI) directly on Pico ADC (GP27 + 100 nF filter).',
        },
      ],
    };
  }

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
  if (domain === 'weather_station') {
    return { control: 'wx_rj11_wind', monitor: 'wx_rain_bucket' };
  }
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
  } else if (control === 'wx_rj11_wind') {
    const isDavis = /davis/i.test(`${item.id} ${item.name}`);
    const speedScale = isDavis ? 2.25 : 1.492;
    controlChannel = {
      name: `${baseName} — Anemometer & Wind Vane`.slice(0, 64),
      hardwareLabel: isDavis
        ? 'Davis 6410 Anemometer (RJ11/RJ12 Breakout)'
        : `${baseName} RJ11 Anemometer & Vane`,
      kind: 'analog_sensor',
      pins: [
        { role: 'speed', gpio: controlGpio, mode: 'pulse_counter' },
        { role: 'vane', gpio: 26, mode: 'adc' },
      ],
      config: {
        unit: 'mph',
        scale: speedScale,
        offset: 0,
        min_value: 0,
        max_value: 160,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('wx_rj11'),
          catalog_id: 'passive_basic_rj11_breakout',
          name: 'RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)',
          part_type: 'connector',
          value: 'RJ11/RJ12',
          placement: 'custom',
          gpio: controlGpio,
          pin_role: 'speed',
          quantity: 1,
          notes: 'Breaks out modular 6P4C/6P6C weather plug cleanly — NEVER plug into an Ethernet port!',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('wx_pu10k'),
          catalog_id: 'passive_res_10k',
          name: '10 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '10 kΩ',
          placement: 'pull_up',
          gpio: controlGpio,
          pin_role: 'speed',
          quantity: 1,
          notes: 'Strong external 3.3V pull-up on wind-speed reed line for long 40 ft outdoor runs.',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('wx_deb100n'),
          catalog_id: 'passive_cap_100nf',
          name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
          part_type: 'capacitor',
          value: '100 nF',
          placement: 'decoupling',
          gpio: controlGpio,
          pin_role: 'speed',
          quantity: 1,
          notes: 'Hardware reed-switch debounce & EMI noise filter between GP14 and AGND.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        {
          pin: '[Wind] RJ11/RJ12 Pin 6 (Yellow)',
          target: 'Pico 3V3 (Pin 36)',
          category: 'power',
          notes: '3.3V excitation for the 20 kΩ wind-direction potentiometer (check actual wire colors entering plug!).',
        },
        {
          pin: '[Wind] RJ11/RJ12 Pin 3 (Red)',
          target: 'Pico AGND (Pin 33)',
          category: 'ground',
          notes: 'Shared ground for speed reed switch and wind-direction pot.',
        },
        {
          pin: '[Wind] RJ11/RJ12 Pin 4 (Black)',
          target: `${fmtGp(controlGpio)} (+ 10kΩ PU + 100nF)`,
          category: 'gpio',
          pin_role: 'speed',
          notes: `Native debounced pulse_counter (1 Hz = ${speedScale} mph).`,
        },
        {
          pin: '[Wind] RJ11/RJ12 Pin 5 (Green)',
          target: fmtGp(26),
          category: 'gpio',
          pin_role: 'vane',
          notes: '0–3.3V analog wind direction wiper → 0–360° compass heading.',
        },
      ],
      parts: [
        {
          name: 'RJ11 / RJ12 6P6C Modular Jack Breakout Board + 10 kΩ Pull-Up + 100 nF Cap',
          role: 'Weather Station Direct Modular Breakout',
          required: true,
          connection: `Plug RJ11/RJ12 anemometer into breakout: Yellow→3V3, Red→AGND, Black→GP${controlGpio} (+10kΩ PU & 100nF), Green→GP26.`,
          purchase_url: 'https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Direct RJ11/RJ12 Wind (Do NOT use Ethernet port): Yellow→3V3, Red→AGND, Black→GP${controlGpio} (pulse_counter + 10kΩ PU + 100nF), Green→GP26 (ADC0 wind direction).`,
      formulaHint: `Wind Speed = Hz × ${speedScale} mph | Direction = (V / 3.3) × 360°`,
    };
  } else if (control === 'wx_rfm69') {
    controlChannel = {
      name: `${baseName} — Sub-GHz ISS Receiver`.slice(0, 64),
      hardwareLabel: `${baseName} via RFM69HCW / CC1101 SPI Radio`,
      kind: 'analog_sensor',
      pins: [
        { role: 'sck', gpio: 18, mode: 'digital_out' },
        { role: 'mosi', gpio: 19, mode: 'digital_out' },
        { role: 'miso', gpio: 16, mode: 'digital_in' },
        { role: 'cs', gpio: 17, mode: 'digital_out' },
      ],
      config: {
        unit: '°F',
        scale: 1,
        offset: 0,
        min_value: -40,
        max_value: 140,
        pwm_freq_hz: null,
        poll_interval_ms: 5000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('wx_rfm'),
          catalog_id: 'passive_basic_rfm69hcw',
          name: 'RFM69HCW 915/868 MHz SPI Packet Radio Transceiver (Davis ISS Receiver)',
          part_type: 'transceiver',
          value: 'RFM69 / CC1101',
          placement: 'level_shift',
          gpio: 17,
          pin_role: 'cs',
          quantity: 1,
          notes: 'Strictly 3.3V SPI radio receiving wireless Davis ISS (915 MHz US / 868 MHz EU) or 433 MHz weather packets directly.',
          purchase_url: 'https://www.adafruit.com/product/3070',
          vendor: 'Adafruit',
        },
        {
          id: idGen('wx_rfc'),
          catalog_id: 'passive_cap_100nf',
          name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
          part_type: 'capacitor',
          value: '100 nF',
          placement: 'decoupling',
          gpio: null,
          pin_role: 'power',
          quantity: 1,
          notes: 'Local RF supply decoupling across 3V3 and GND.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        { pin: '[RF] RFM69/CC1101 VCC', target: 'Pico 3V3 (Pin 36)', category: 'power', notes: '3.3V ONLY — never power RFM69/CC1101 from 5V!' },
        { pin: '[RF] RFM69/CC1101 GND', target: 'Pico GND (Pin 38)', category: 'ground', notes: 'Common RF ground.' },
        { pin: '[RF] SPI SCK', target: fmtGp(18), category: 'gpio', pin_role: 'sck', notes: 'SPI0 Clock.' },
        { pin: '[RF] SPI MOSI', target: fmtGp(19), category: 'gpio', pin_role: 'mosi', notes: 'SPI0 MOSI.' },
        { pin: '[RF] SPI MISO', target: fmtGp(16), category: 'gpio', pin_role: 'miso', notes: 'SPI0 MISO.' },
        { pin: '[RF] SPI CS', target: fmtGp(17), category: 'gpio', pin_role: 'cs', notes: 'SPI0 Chip Select.' },
        { pin: '[RF] Wire Antenna', target: '82 mm (915 MHz) / 86 mm (868 MHz)', category: 'external', notes: 'Receives wireless ISS broadcasts with zero outdoor rewiring!' },
      ],
      parts: [
        {
          name: 'Adafruit RFM69HCW 915/868 MHz (or TI CC1101) SPI Radio Breakout',
          role: 'Wireless Weather Station Receiver',
          required: true,
          connection: 'Wire SPI0 to GP16–GP19, VCC to 3V3 (+100 nF), GND to Pin 38, and solder a quarter-wave wire antenna.',
          purchase_url: 'https://www.adafruit.com/product/3070',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: 'Wireless Sub-GHz ISS Receiver: Wire 3.3V RFM69HCW or CC1101 to Pico SPI0 (GP16–GP19) + quarter-wave antenna to intercept wireless outdoor ISS broadcasts.',
      formulaHint: 'Wireless RF ISS Telemetry (915/868/433 MHz FSK)',
    };
  } else if (control === 'wx_console_uart') {
    controlChannel = {
      name: `${baseName} — Console WeatherLink UART`.slice(0, 64),
      hardwareLabel: `${baseName} WeatherLink 3.3V TTL Serial`,
      kind: 'analog_sensor',
      pins: [
        { role: 'tx', gpio: 0, mode: 'uart_tx' },
        { role: 'rx', gpio: 1, mode: 'uart_rx' },
      ],
      config: {
        unit: '°F',
        scale: 1,
        offset: 0,
        min_value: -40,
        max_value: 140,
        pwm_freq_hz: null,
        poll_interval_ms: 5000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [],
      pinGuide: [
        { pin: '[Console] Pin 14 (RX)', target: fmtGp(0), category: 'gpio', pin_role: 'tx', notes: 'Pico UART0 TX sends wakeup/LOOP commands (19200 8N1).' },
        { pin: '[Console] Pin 16 (TX)', target: fmtGp(1), category: 'gpio', pin_role: 'rx', notes: 'Pico UART0 RX receives 99-byte Davis LOOP packets.' },
        { pin: '[Console] Pin 18 (GND)', target: 'Pico GND (Pin 38)', category: 'ground', notes: 'Common 3.3V logic ground.' },
      ],
      parts: [
        {
          name: '2×10-Pin 2.0mm Pitch Header Cable (Davis Console Back-Bay Expansion)',
          role: 'Console WeatherLink TTL Tap',
          required: true,
          connection: 'Connect Console Pin 14 (RX)→GP0, Pin 16 (TX)→GP1, Pin 18 (GND)→GND.',
          purchase_url: 'https://www.weewx.com/docs/hardware.htm#vantage_notes',
          vendor: 'WeeWX Docs',
        },
      ],
      wiringNote: 'Console WeatherLink TTL UART (19200 8N1): Console Pin 14 (RX)→GP0, Pin 16 (TX)→GP1, Pin 18 (GND)→Pin 38.',
      formulaHint: 'Davis Console Serial LOOP/LOOP2 Protocol (19200 8N1)',
    };
  } else if (control === 'wx_rs485') {
    controlChannel = {
      name: `${baseName} — RS-485 Modbus (RJ45)`.slice(0, 64),
      hardwareLabel: `${baseName} via SP3485 + RJ45 Breakout`,
      kind: 'analog_sensor',
      pins: [
        { role: 'tx', gpio: 0, mode: 'uart_tx' },
        { role: 'rx', gpio: 1, mode: 'uart_rx' },
        { role: 'de_re', gpio: 2, mode: 'digital_out' },
      ],
      config: {
        unit: 'raw',
        scale: 0.1,
        offset: 0,
        min_value: 0,
        max_value: 500,
        pwm_freq_hz: null,
        poll_interval_ms: 3000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('wx_sp3485'),
          catalog_id: 'passive_basic_sp3485',
          name: 'SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout',
          part_type: 'transceiver',
          value: 'SP3485 (3.3V)',
          placement: 'level_shift',
          gpio: 0,
          pin_role: 'tx',
          quantity: 1,
          notes: 'Native 3.3V RS-485 transceiver (DI→GP0, RO→GP1, DE+RE→GP2, VCC→3V3, GND→GND).',
          purchase_url: 'https://www.sparkfun.com/products/10124',
          vendor: 'SparkFun',
        },
        {
          id: idGen('wx_r120'),
          catalog_id: 'passive_res_120_ohm',
          name: '120 Ω 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '120 Ω',
          placement: 'inline_series',
          gpio: 0,
          pin_role: 'tx',
          quantity: 1,
          notes: 'Differential RS-485 termination resistor bridged across A (D+) and B (D-).',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('wx_rj45'),
          catalog_id: 'passive_basic_rj45_breakout',
          name: 'RJ45 8P8C Modular Jack Breakout Board (8-Pin Screw/Header)',
          part_type: 'connector',
          value: 'RJ45 8P8C',
          placement: 'custom',
          gpio: 1,
          pin_role: 'rx',
          quantity: 1,
          notes: 'Breaks out Cat5/Cat6 RJ45 pins cleanly (Pin 4=A+, Pin 5=B-, Pins 7/8=GND — verify vendor pinout!).',
          purchase_url: 'https://www.sparkfun.com/products/716',
          vendor: 'SparkFun',
        },
      ],
      pinGuide: [
        { pin: '[RS485] SP3485 VCC', target: 'Pico 3V3 (Pin 36)', category: 'power', notes: 'Native 3.3V SP3485 supply.' },
        { pin: '[RS485] SP3485 GND', target: 'Pico GND (Pin 38)', category: 'ground', notes: 'Shared ground to RJ45 Pins 7/8.' },
        { pin: '[RS485] SP3485 DI (TX)', target: fmtGp(0), category: 'gpio', pin_role: 'tx', notes: 'UART0 TX (9600 8N1 Modbus RTU).' },
        { pin: '[RS485] SP3485 RO (RX)', target: fmtGp(1), category: 'gpio', pin_role: 'rx', notes: 'UART0 RX.' },
        { pin: '[RS485] SP3485 DE/RE', target: fmtGp(2), category: 'gpio', pin_role: 'de_re', notes: 'Half-duplex TX/RX direction control.' },
        { pin: '[RS485] RJ45 Pin 4 / Pin 5', target: 'RS-485 A (D+) / B (D-) + 120 Ω', category: 'external', notes: 'Verify vendor RJ45 pinout; keep 12V/24V sensor power completely off Pico pins!' },
      ],
      parts: [
        {
          name: 'SP3485 3.3V RS-485 Breakout + RJ45 8P8C Breakout + 120 Ω Resistor',
          role: 'RS-485 / Modbus RTU over RJ45',
          required: true,
          connection: 'Wire SP3485 to GP0/GP1/GP2, bridge 120 Ω across A+/B-, and break out Cat5/RJ45 Pins 4/5/7-8.',
          purchase_url: 'https://www.sparkfun.com/products/10124',
          vendor: 'SparkFun',
        },
      ],
      wiringNote: 'RS-485 over RJ45: SP3485 (3.3V) on GP0/GP1/GP2 + 120 Ω termination across A+/B- into RJ45 Breakout (Pins 4/5/7-8).',
      formulaHint: 'Native MicroPython Modbus RTU Master (FC03/FC04, CRC-16)',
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
  } else if (monitor === 'wx_rain_bucket') {
    const rainGpio = monitorGpio === controlGpio ? 15 : monitorGpio;
    const rainRole = control !== 'none' ? 'monitor_rain' : 'rain_tip';
    monitorChannel = {
      name: `${baseName} — Rain Collector (RJ11)`.slice(0, 64),
      hardwareLabel: 'Davis 6463 / 7852 Tipping-Bucket Rain Collector',
      kind: 'analog_sensor',
      pins: [{ role: rainRole, gpio: rainGpio, mode: 'pulse_counter' }],
      config: {
        unit: 'in',
        scale: 0.01,
        offset: 0,
        min_value: 0,
        max_value: 50,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('mon_rain_rj11'),
          catalog_id: 'passive_basic_rj11_breakout',
          name: 'RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)',
          part_type: 'connector',
          value: 'RJ11/RJ12',
          placement: 'custom',
          gpio: rainGpio,
          pin_role: rainRole,
          quantity: 1,
          notes: 'Breaks out Davis 6463/7852 4-wire RJ11 plug (Red=Reed A, Green+Yellow=GND, Black=NC).',
          purchase_url: null,
          vendor: null,
        },
        {
          id: idGen('mon_rain_c'),
          catalog_id: 'passive_cap_100nf',
          name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
          part_type: 'capacitor',
          value: '100 nF',
          placement: 'decoupling',
          gpio: rainGpio,
          pin_role: rainRole,
          quantity: 1,
          notes: 'Hardware reed-switch debounce cap between Rain GPIO and Pico GND.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        { pin: '[Rain] RJ11 Pin 3 (Red)', target: `${fmtGp(rainGpio)} (+ 100nF to GND)`, category: 'gpio', pin_role: rainRole, notes: 'Debounced pulse_counter (0.01 in/tip; send 0 to reset).' },
        { pin: '[Rain] RJ11 Pins 2 & 4 (Grn+Yel)', target: 'Pico GND (Pin 38)', category: 'ground', notes: 'Dry-contact return.' },
      ],
      parts: [
        {
          name: 'RJ11 / RJ12 6P6C Breakout Board + 100 nF Debounce Cap (Rain Collector)',
          role: 'Companion Rain Gauge Channel',
          required: true,
          connection: `Wire Red→GP${rainGpio} (+100 nF to GND), Green+Yellow→Pico GND.`,
          purchase_url: 'https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board',
          vendor: 'Amazon',
        },
      ],
      wiringNote: `Rain Collector (RJ11): Red→GP${rainGpio} (pulse_counter + 100nF debounce), Green+Yellow→GND (0.01 in/tip).`,
      formulaHint: 'Rainfall (in) = Tips × 0.01 (change scale to 0.2 for mm)',
    };
  } else if (monitor === 'wx_sht31') {
    const sdaGpio = 4;
    const sclGpio = 5;
    monitorChannel = {
      name: `${baseName} — SHT31 Temp & Humidity`.slice(0, 64),
      hardwareLabel: 'Davis 7345 / Sensirion SHT31 (I2C 0x44)',
      kind: 'temperature_sensor',
      pins: [
        { role: 'sda', gpio: sdaGpio, mode: 'i2c_sda' },
        { role: 'scl', gpio: sclGpio, mode: 'i2c_scl' },
      ],
      config: {
        unit: '°F',
        scale: 1.8,
        offset: 32,
        min_value: -40,
        max_value: 140,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('mon_sht_pu'),
          catalog_id: 'passive_res_4_7k',
          name: '4.7 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '4.7 kΩ',
          placement: 'pull_up',
          gpio: sdaGpio,
          pin_role: 'sda',
          quantity: 2,
          notes: 'I2C SDA/SCL pull-ups to 3V3 for radiation-shield cable run.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        { pin: '[Temp/Hum] SHT31 VCC', target: 'Pico 3V3 (Pin 36)', category: 'power', notes: '3.3V supply.' },
        { pin: '[Temp/Hum] SHT31 GND', target: 'Pico GND (Pin 38)', category: 'ground', notes: 'Common ground.' },
        { pin: '[Temp/Hum] SHT31 SDA', target: `${fmtGp(sdaGpio)} (+ 4.7kΩ PU)`, category: 'gpio', pin_role: 'sda', notes: 'Native SHT31 I2C 0x44 data.' },
        { pin: '[Temp/Hum] SHT31 SCL', target: `${fmtGp(sclGpio)} (+ 4.7kΩ PU)`, category: 'gpio', pin_role: 'scl', notes: 'I2C clock.' },
      ],
      parts: [
        {
          name: 'Sensirion SHT31 / Davis 7345 Temp & Humidity Assembly + 2× 4.7 kΩ Pull-Ups',
          role: 'Radiation-Shield Temp & Humidity',
          required: true,
          connection: 'Wire VCC→3V3, GND→Pin 38, SDA→GP4, SCL→GP5 (native drivers.read_sht3x 0x44).',
          purchase_url: 'https://www.adafruit.com/product/2857',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: 'SHT31 Temp/Humidity (I2C 0x44): VCC→3V3, GND→Pin 38, SDA→GP4, SCL→GP5 (+ 4.7 kΩ pull-ups).',
      formulaHint: 'Native SHT31 I2C (0x44): °F + %RH secondary',
    };
  } else if (monitor === 'wx_solar_uv') {
    const solGpio = monitorGpio === 26 ? 27 : monitorGpio;
    const solRole = control !== 'none' ? 'monitor_adc' : 'adc';
    monitorChannel = {
      name: `${baseName} — Solar Radiation / UV`.slice(0, 64),
      hardwareLabel: 'Davis 6450 Solar Pyranometer / 6490 UV',
      kind: 'analog_sensor',
      pins: [{ role: solRole, gpio: solGpio, mode: 'adc' }],
      config: {
        unit: 'W/m²',
        scale: 600,
        offset: 0,
        min_value: 0,
        max_value: 1800,
        pwm_freq_hz: null,
        poll_interval_ms: 2000,
        pulse_ms: null,
        invert: false,
      },
      inlineComponents: [
        {
          id: idGen('mon_sol_c'),
          catalog_id: 'passive_cap_100nf',
          name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
          part_type: 'capacitor',
          value: '100 nF',
          placement: 'decoupling',
          gpio: solGpio,
          pin_role: solRole,
          quantity: 1,
          notes: 'Smooths analog solar/UV output on Pico ADC.',
          purchase_url: null,
          vendor: null,
        },
      ],
      pinGuide: [
        { pin: '[Solar/UV] VCC (+3V)', target: 'Pico 3V3 (Pin 36)', category: 'power', notes: '3.3V supply.' },
        { pin: '[Solar/UV] GND', target: 'Pico AGND (Pin 33)', category: 'ground', notes: 'Quiet analog ground.' },
        { pin: '[Solar/UV] Analog OUT', target: `${fmtGp(solGpio)} (+ 100nF to AGND)`, category: 'gpio', pin_role: solRole, notes: '0–3.0V direct Pico ADC (6450 Solar: ×600 W/m²; 6490 UV: ×6.667 UVI).' },
      ],
      parts: [
        {
          name: 'Davis 6450 Solar Radiation Sensor (or 6490 UV Sensor) + 100 nF Cap',
          role: 'Solar Irradiance / UV Channel',
          required: true,
          connection: `Wire VCC→3V3, GND→AGND, Signal→GP${solGpio} (+100 nF to AGND).`,
          purchase_url: 'https://www.davisinstruments.com/products/solar-radiation-sensor',
          vendor: 'Davis Instruments',
        },
      ],
      wiringNote: `Solar / UV Sensor: VCC→3V3, GND→AGND, OUT→GP${solGpio} (+100 nF). Scale=600 for 6450 Solar W/m² or 6.667 for 6490 UV Index.`,
      formulaHint: 'Davis 6450: W/m² = V × 600 | Davis 6490: UVI = V × 6.667',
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
