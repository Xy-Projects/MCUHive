import type {
  BusChannelMapping,
  CatalogHardware,
  CompanionHardware,
  ComponentConfig,
  ComponentKind,
  InlineComponent,
  ModulePinGuide,
  PinBinding,
} from './types';

export type BundledBusFamily =
  | 'davis_vp2'
  | 'modbus_energy'
  | 'modbus_soil_env'
  | 'can_solar_bms'
  | 'onewire_bus'
  | 'modbus_generic';

export type BusInterfaceId =
  | 'wx_console_uart'
  | 'wx_cabled_iss_rj11'
  | 'wx_rfm69'
  | 'wx_rs485'
  | 'wx_rj11_wind'
  | 'rs485_rj45'
  | 'can_rj45'
  | 'onewire_rj45';

export interface BusInterfaceOption {
  id: BusInterfaceId;
  protocol: string;
  shortLabel: string;
  badge: string;
  summary: string;
  cableNote: string;
  powerNote: string;
}

export interface BusChannelTemplate {
  id: string;
  label: string;
  unit: string;
  scale: number;
  offset: number;
  defaultEnabled: boolean;
  sourceGroup: 'outdoor_iss' | 'indoor_console' | 'bus_sensor';
  groupLabel: string;
  /** Protocol-specific address map by BusInterfaceId */
  addresses: Partial<Record<BusInterfaceId, string>>;
  /** If set, this channel is only physically available on these interfaces */
  onlyInterfaces?: BusInterfaceId[];
  unavailableReason?: string;
}

export interface BundledBusProfile {
  family: BundledBusFamily;
  title: string;
  subtitle: string;
  defaultInterface: BusInterfaceId;
  interfaces: BusInterfaceOption[];
  channelTemplates: BusChannelTemplate[];
}

export interface BundledBusSelection {
  interfaceId: BusInterfaceId;
  channels: BusChannelMapping[];
}

export interface BundledBusPlan {
  family: BundledBusFamily;
  interfaceId: BusInterfaceId;
  interfaceOption: BusInterfaceOption;
  protocol: string;
  enabledChannels: BusChannelMapping[];
  allChannels: BusChannelMapping[];
  pins: PinBinding[];
  kind: ComponentKind;
  name: string;
  hardwareLabel: string;
  config: ComponentConfig;
  inlineComponents: InlineComponent[];
  pinGuide: ModulePinGuide[];
  parts: CompanionHardware[];
  wiringNote: string;
  formulaHint: string;
}

/**
 * Detects whether a catalog item represents a multi-sensor bundled cable / addressed bus device
 * (Davis Vantage Pro2 / Weather Stations, RS-485 Modbus meters/inverters/probes, CAN Solar BMS, 1-Wire chains).
 */
export function getBundledBusProfile(item: CatalogHardware | null | undefined): BundledBusProfile | null {
  if (!item) return null;
  const blob = `${item.id} ${item.name} ${item.category} ${item.source} ${item.description}`.toLowerCase();

  // 1. Davis Vantage Pro2 / Vantage Vue / Weather Stations (Bundled RJ11 COMM / Console 20-Pin / RF / RS-485)
  if (
    item.id.includes('davis_vantage') ||
    item.category === 'Weather Stations & Meteorology' ||
    item.source === 'WeeWX' ||
    /\b(vantage\s*pro|vantage\s*vue|weather\s*station|iss\b.*anemometer)\b/.test(blob)
  ) {
    const isDavis = /davis|vantage/i.test(blob);
    return {
      family: 'davis_vp2',
      title: isDavis
        ? 'Davis Vantage Pro2 / ISS Bundled Multi-Sensor Bus'
        : 'Multi-Sensor Weather Station Bundled Bus',
      subtitle: 'Pick how the cable connects, then check ALL installed sensors carried on that single line',
      defaultInterface: isDavis ? 'wx_console_uart' : 'wx_cabled_iss_rj11',
      interfaces: [
        {
          id: 'wx_console_uart',
          protocol: 'davis_loop',
          shortLabel: 'Console 20-Pin WeatherLink Header',
          badge: 'Includes Indoor Sensors · 19200 TTL',
          summary:
            'Keep the outdoor ISS plugged into your Vantage Pro2 Console (Console powers the ISS over its single RJ11 line) and tap the rear 20-pin 2.0mm WeatherLink header (3.3V TTL UART) for ALL outdoor + indoor Barometer/Temp/RH channels via LOOP/LOOP2 packets.',
          cableNote: '1× 20-Pin 2.0mm Console UART tap (3 wires: TXD, RXD, GND) + existing ISS RJ11 cable',
          powerNote: 'Console AC adapter powers both Console and outdoor ISS — no extra ISS PSU needed.',
        },
        {
          id: 'wx_cabled_iss_rj11',
          protocol: 'davis_cabled_iss',
          shortLabel: 'Direct Cabled ISS RJ11 Line (Skip Console)',
          badge: 'Single 4-Wire RJ11 + Ext 9–12V PSU',
          summary:
            'Plug the single 4-wire straight-through RJ11 (6P4C) COMM cable from the outdoor ISS SIM board directly into an RS-485 transceiver (SP3485 or discrete 5V MAX485) on MCU UART, powering the outdoor ISS via an external 9–12VDC supply.',
          cableNote: '1× single 4-wire straight-through RJ11 COMM cable carries power + all outdoor ISS sensors',
          powerNote: 'Requires External 9–12VDC PSU (0V tied to MCU GND) to power the outdoor ISS SIM board.',
        },
        {
          id: 'wx_rfm69',
          protocol: 'davis_rfm69',
          shortLabel: 'Wireless 915/868 MHz RFM69 / CC1101',
          badge: 'Wireless ISS · SPI Radio',
          summary:
            'Receive wireless Davis ISS / outdoor weather station broadcasts directly over 3.3V SPI (RFM69HCW / CC1101) without touching outdoor cables.',
          cableNote: 'Zero outdoor wiring — quarter-wave wire antenna on 3.3V SPI radio',
          powerNote: 'Powered by outdoor ISS solar panel / supercapacitor + lithium cell.',
        },
        {
          id: 'wx_rs485',
          protocol: 'modbus_rtu',
          shortLabel: 'RS-485 Modbus Weather Station (RJ45)',
          badge: 'Single Cat5e · Register-Addressed',
          summary:
            'Read all sensors from an industrial RS-485 Modbus RTU weather station over a single Cat5e/RJ45 differential pair via SP3485 (or discrete MAX485).',
          cableNote: '1× Cat5e/RJ45 differential A+/B- pair (+ 120 Ω termination)',
          powerNote: 'External 12–24VDC supply powers outdoor station (keep off MCU pins!).',
        },
        {
          id: 'wx_rj11_wind',
          protocol: 'direct_anemometer',
          shortLabel: 'Standalone Bare Anemometer (6410 Direct)',
          badge: 'No ISS SIM · Wind Only',
          summary:
            'ONLY use this if you wired a standalone Davis 6410 bare anemometer directly to the MCU without an ISS SIM board (reed pulse + 20 kΩ vane potentiometer).',
          cableNote: 'Direct 4-wire anemometer RJ11 lead (no multiplexed SIM sensors)',
          powerNote: 'Vane pot excited from MCU 3.3V rail.',
        },
      ],
      channelTemplates: [
        {
          id: 'out_temp',
          label: 'Outdoor Temp',
          unit: '°F',
          scale: 0.1,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'outdoor_iss',
          groupLabel: 'Outdoor ISS (Single RJ11 COMM / RF)',
          addresses: {
            wx_console_uart: 'LOOP:12:i16',
            wx_cabled_iss_rj11: 'ISS:0x80',
            wx_rfm69: 'ISS:0x80',
            wx_rs485: 'MB:1:FC04:0x0000:i16',
          },
          onlyInterfaces: ['wx_console_uart', 'wx_cabled_iss_rj11', 'wx_rfm69', 'wx_rs485'],
          unavailableReason: 'Not present on a bare standalone anemometer cable',
        },
        {
          id: 'out_hum',
          label: 'Outdoor Humidity',
          unit: '%RH',
          scale: 1,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'outdoor_iss',
          groupLabel: 'Outdoor ISS (Single RJ11 COMM / RF)',
          addresses: {
            wx_console_uart: 'LOOP:33:u8',
            wx_cabled_iss_rj11: 'ISS:0xA0',
            wx_rfm69: 'ISS:0xA0',
            wx_rs485: 'MB:1:FC04:0x0001:u16',
          },
          onlyInterfaces: ['wx_console_uart', 'wx_cabled_iss_rj11', 'wx_rfm69', 'wx_rs485'],
          unavailableReason: 'Not present on a bare standalone anemometer cable',
        },
        {
          id: 'wind_speed',
          label: 'Wind Speed',
          unit: 'mph',
          scale: 1,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'outdoor_iss',
          groupLabel: 'Outdoor ISS (Single RJ11 COMM / RF)',
          addresses: {
            wx_console_uart: 'LOOP:14:u8',
            wx_cabled_iss_rj11: 'ISS:wind_spd',
            wx_rfm69: 'ISS:wind_spd',
            wx_rs485: 'MB:1:FC04:0x0002:u16',
            wx_rj11_wind: 'GPIO:pulse',
          },
        },
        {
          id: 'wind_dir',
          label: 'Wind Direction',
          unit: '°',
          scale: 1,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'outdoor_iss',
          groupLabel: 'Outdoor ISS (Single RJ11 COMM / RF)',
          addresses: {
            wx_console_uart: 'LOOP:16:u16',
            wx_cabled_iss_rj11: 'ISS:wind_dir',
            wx_rfm69: 'ISS:wind_dir',
            wx_rs485: 'MB:1:FC04:0x0003:u16',
            wx_rj11_wind: 'ADC:vane',
          },
        },
        {
          id: 'rain_day',
          label: 'Rainfall',
          unit: 'in',
          scale: 0.01,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'outdoor_iss',
          groupLabel: 'Outdoor ISS (Single RJ11 COMM / RF)',
          addresses: {
            wx_console_uart: 'LOOP:50:u16',
            wx_cabled_iss_rj11: 'ISS:0xE0',
            wx_rfm69: 'ISS:0xE0',
            wx_rs485: 'MB:1:FC04:0x0004:u16',
          },
          onlyInterfaces: ['wx_console_uart', 'wx_cabled_iss_rj11', 'wx_rfm69', 'wx_rs485'],
          unavailableReason: 'Plugs into the ISS SIM RAIN port (not bare anemometer)',
        },
        {
          id: 'uv_index',
          label: 'UV Index',
          unit: 'UVI',
          scale: 0.1,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'outdoor_iss',
          groupLabel: 'Outdoor ISS (Single RJ11 COMM / RF)',
          addresses: {
            wx_console_uart: 'LOOP:43:u8',
            wx_cabled_iss_rj11: 'ISS:0x40',
            wx_rfm69: 'ISS:0x40',
            wx_rs485: 'MB:1:FC04:0x0005:u16',
          },
          onlyInterfaces: ['wx_console_uart', 'wx_cabled_iss_rj11', 'wx_rfm69', 'wx_rs485'],
          unavailableReason: 'Optional Davis 6490 UV sensor plugs into ISS SIM UV port',
        },
        {
          id: 'solar_rad',
          label: 'Solar Radiation',
          unit: 'W/m²',
          scale: 1,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'outdoor_iss',
          groupLabel: 'Outdoor ISS (Single RJ11 COMM / RF)',
          addresses: {
            wx_console_uart: 'LOOP:44:u16',
            wx_cabled_iss_rj11: 'ISS:0x60',
            wx_rfm69: 'ISS:0x60',
            wx_rs485: 'MB:1:FC04:0x0006:u16',
          },
          onlyInterfaces: ['wx_console_uart', 'wx_cabled_iss_rj11', 'wx_rfm69', 'wx_rs485'],
          unavailableReason: 'Optional Davis 6450 Pyranometer plugs into ISS SIM SUN port',
        },
        {
          id: 'barometer',
          label: 'Barometric Pressure',
          unit: 'inHg',
          scale: 0.001,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'indoor_console',
          groupLabel: 'Indoor Console Sensors (20-Pin WeatherLink Header)',
          addresses: {
            wx_console_uart: 'LOOP:7:u16',
            wx_rs485: 'MB:1:FC04:0x0007:u16',
          },
          onlyInterfaces: ['wx_console_uart', 'wx_rs485'],
          unavailableReason: 'Barometer lives inside the Console — use 20-Pin Console Header (or add a local BME280)',
        },
        {
          id: 'in_temp',
          label: 'Indoor Temp',
          unit: '°F',
          scale: 0.1,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'indoor_console',
          groupLabel: 'Indoor Console Sensors (20-Pin WeatherLink Header)',
          addresses: {
            wx_console_uart: 'LOOP:9:i16',
          },
          onlyInterfaces: ['wx_console_uart'],
          unavailableReason: 'Indoor Temp lives inside the Console — use 20-Pin Console Header',
        },
        {
          id: 'in_hum',
          label: 'Indoor Humidity',
          unit: '%RH',
          scale: 1,
          offset: 0,
          defaultEnabled: true,
          sourceGroup: 'indoor_console',
          groupLabel: 'Indoor Console Sensors (20-Pin WeatherLink Header)',
          addresses: {
            wx_console_uart: 'LOOP:11:u8',
          },
          onlyInterfaces: ['wx_console_uart'],
          unavailableReason: 'Indoor Humidity lives inside the Console — use 20-Pin Console Header',
        },
      ],
    };
  }

  // 2. CANopen / Solar BMS over RJ45
  if (
    item.id === 'rj45_can_bus_cia303' ||
    /\b(canopen|cia\s*303|pylontech|solar\s*bms.*can|can\s*bus\s*over\s*rj45)\b/.test(blob)
  ) {
    return {
      family: 'can_solar_bms',
      title: 'CANopen / Solar BMS Bundled Bus (Single RJ45)',
      subtitle: 'Pick all battery/inverter telemetry frames carried on the single CAN_H / CAN_L pair',
      defaultInterface: 'can_rj45',
      interfaces: [
        {
          id: 'can_rj45',
          protocol: 'can_bus',
          shortLabel: 'MCP2515 SPI CAN + RJ45 (CiA 303-1)',
          badge: '500 kbps · 120 Ω Term',
          summary: 'Single twisted-pair CAN_H / CAN_L over Cat5e RJ45 carrying all BMS battery & inverter telemetry frames.',
          cableNote: '1× Cat5e RJ45 cable (check Victron/Pylontech P4/P5 vs CiA 303-1 P1/P2)',
          powerNote: 'BMS self-powered from battery bank — tie CAN GND only.',
        },
      ],
      channelTemplates: [
        { id: 'pack_v', label: 'Pack Voltage', unit: 'V', scale: 0.01, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'CAN Bus Frames (Single RJ45)', addresses: { can_rj45: 'CAN:0x356:0:i16' } },
        { id: 'pack_i', label: 'Pack Current', unit: 'A', scale: 0.1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'CAN Bus Frames (Single RJ45)', addresses: { can_rj45: 'CAN:0x356:2:i16' } },
        { id: 'soc', label: 'State of Charge', unit: '%', scale: 1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'CAN Bus Frames (Single RJ45)', addresses: { can_rj45: 'CAN:0x355:0:u16' } },
        { id: 'pack_t', label: 'Pack Temp', unit: '°C', scale: 0.1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'CAN Bus Frames (Single RJ45)', addresses: { can_rj45: 'CAN:0x356:4:i16' } },
        { id: 'cell_max', label: 'Max Cell Voltage', unit: 'V', scale: 0.001, offset: 0, defaultEnabled: false, sourceGroup: 'bus_sensor', groupLabel: 'CAN Bus Frames (Single RJ45)', addresses: { can_rj45: 'CAN:0x373:2:u16' } },
        { id: 'cell_min', label: 'Min Cell Voltage', unit: 'V', scale: 0.001, offset: 0, defaultEnabled: false, sourceGroup: 'bus_sensor', groupLabel: 'CAN Bus Frames (Single RJ45)', addresses: { can_rj45: 'CAN:0x373:0:u16' } },
      ],
    };
  }

  // 3. 1-Wire RJ45 Multi-Probe Chain
  if (item.id === 'rj45_onewire_bus' || /\b1-wire.*rj45|maxim.*rj45\b/.test(blob)) {
    return {
      family: 'onewire_bus',
      title: '1-Wire Multi-Sensor Daisy-Chain (Single RJ45)',
      subtitle: 'All ROM-addressed DS18B20 / 1-Wire probes share a single DQ data wire + 4.7 kΩ pull-up',
      defaultInterface: 'onewire_rj45',
      interfaces: [
        {
          id: 'onewire_rj45',
          protocol: 'onewire_bus',
          shortLabel: 'Single 1-Wire Bus over RJ45 (+4.7 kΩ Pull-Up)',
          badge: '64-Bit ROM Addressed',
          summary: 'Daisy-chain multiple DS18B20 sensors on a single GPIO data wire over Cat5e RJ45.',
          cableNote: '1× Cat5e RJ45 cable carrying 3.3V, DQ data, and GND',
          powerNote: 'Powered directly from MCU 3.3V rail (strong pull-up 4.7 kΩ).',
        },
      ],
      channelTemplates: [
        { id: 'ow_0', label: 'Probe 1 Temp', unit: '°F', scale: 1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: '1-Wire ROM Probes (Single Bus)', addresses: { onewire_rj45: '1W:0' } },
        { id: 'ow_1', label: 'Probe 2 Temp', unit: '°F', scale: 1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: '1-Wire ROM Probes (Single Bus)', addresses: { onewire_rj45: '1W:1' } },
        { id: 'ow_2', label: 'Probe 3 Temp', unit: '°F', scale: 1, offset: 0, defaultEnabled: false, sourceGroup: 'bus_sensor', groupLabel: '1-Wire ROM Probes (Single Bus)', addresses: { onewire_rj45: '1W:2' } },
        { id: 'ow_3', label: 'Probe 4 Temp', unit: '°F', scale: 1, offset: 0, defaultEnabled: false, sourceGroup: 'bus_sensor', groupLabel: '1-Wire ROM Probes (Single Bus)', addresses: { onewire_rj45: '1W:3' } },
      ],
    };
  }

  // 4. RS-485 Soil 7-in-1 / NPK Environmental Probes
  if (/\b(7-in-1|7in1|npk|soil.*rs-?485|soil.*modbus)\b/.test(blob)) {
    return {
      family: 'modbus_soil_env',
      title: 'RS-485 Multi-Parameter Soil / Env Probe (Single Bus)',
      subtitle: 'Pick all Modbus RTU registers carried over the single RS-485 A+/B- cable',
      defaultInterface: 'rs485_rj45',
      interfaces: [
        {
          id: 'rs485_rj45',
          protocol: 'modbus_rtu',
          shortLabel: 'RS-485 Modbus RTU (SP3485 / MAX485)',
          badge: '4800/9600 8N1 · FC03',
          summary: 'Single differential RS-485 A+/B- bus reading all selected sensor registers by address.',
          cableNote: '1× twisted-pair RS-485 cable (+ 120 Ω termination)',
          powerNote: 'External 5–24VDC probe power supply (keep off 3.3V MCU pins).',
        },
      ],
      channelTemplates: [
        { id: 'soil_moist', label: 'Soil Moisture', unit: '%', scale: 0.1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus RTU Registers (Single RS-485 Bus)', addresses: { rs485_rj45: 'MB:1:FC03:0x0000:u16' } },
        { id: 'soil_temp', label: 'Soil Temp', unit: '°C', scale: 0.1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus RTU Registers (Single RS-485 Bus)', addresses: { rs485_rj45: 'MB:1:FC03:0x0001:i16' } },
        { id: 'soil_ec', label: 'Conductivity (EC)', unit: 'µS/cm', scale: 1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus RTU Registers (Single RS-485 Bus)', addresses: { rs485_rj45: 'MB:1:FC03:0x0002:u16' } },
        { id: 'soil_ph', label: 'Soil pH', unit: 'pH', scale: 0.1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus RTU Registers (Single RS-485 Bus)', addresses: { rs485_rj45: 'MB:1:FC03:0x0003:u16' } },
        { id: 'soil_n', label: 'Nitrogen (N)', unit: 'mg/kg', scale: 1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus RTU Registers (Single RS-485 Bus)', addresses: { rs485_rj45: 'MB:1:FC03:0x0004:u16' } },
        { id: 'soil_p', label: 'Phosphorus (P)', unit: 'mg/kg', scale: 1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus RTU Registers (Single RS-485 Bus)', addresses: { rs485_rj45: 'MB:1:FC03:0x0005:u16' } },
        { id: 'soil_k', label: 'Potassium (K)', unit: 'mg/kg', scale: 1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus RTU Registers (Single RS-485 Bus)', addresses: { rs485_rj45: 'MB:1:FC03:0x0006:u16' } },
      ],
    };
  }

  // 5. RS-485 Modbus Energy Meters / Solar Inverters / Charge Controllers
  if (
    item.id.startsWith('mbmap_') ||
    item.id.startsWith('mbdb_') ||
    item.id === 'eastron_sdm630_sdm120_rj45' ||
    item.id === 'rj45_rs485_modbus_generic' ||
    /\b(eastron|sdm120|sdm630|sunspec|fronius|renogy|epever|modbus\s*rtu.*rj45|smart\s*energy\s*meter.*rs-?485)\b/.test(blob)
  ) {
    const isFloat = /sdm120|sdm630|eastron/i.test(blob);
    const fmt = isFloat ? 'f32' : 'u16';
    const scaleV = isFloat ? 1 : 0.1;
    const scaleI = isFloat ? 1 : 0.01;
    return {
      family: 'modbus_energy',
      title: 'RS-485 Modbus Multi-Register Bus (Single Cable)',
      subtitle: 'Pick all Modbus registers to poll over the single RS-485 differential cable',
      defaultInterface: 'rs485_rj45',
      interfaces: [
        {
          id: 'rs485_rj45',
          protocol: 'modbus_rtu',
          shortLabel: 'RS-485 Modbus RTU over RJ45 (SP3485 / MAX485)',
          badge: '9600 8N1 · Address-Mapped',
          summary: 'Poll multiple input/holding registers sequentially on one RS-485 A+/B- twisted pair.',
          cableNote: '1× Cat5e RJ45 differential A+/B- pair (+ 120 Ω termination)',
          powerNote: 'Equipment AC/DC power stays completely isolated from MCU!',
        },
      ],
      channelTemplates: [
        { id: 'mb_volts', label: 'Line Voltage', unit: 'V', scale: scaleV, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus Registers (Single RS-485 Bus)', addresses: { rs485_rj45: `MB:1:FC04:0x0000:${fmt}` } },
        { id: 'mb_amps', label: 'Current', unit: 'A', scale: scaleI, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus Registers (Single RS-485 Bus)', addresses: { rs485_rj45: `MB:1:FC04:0x0006:${fmt}` } },
        { id: 'mb_watts', label: 'Active Power', unit: 'W', scale: 1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus Registers (Single RS-485 Bus)', addresses: { rs485_rj45: `MB:1:FC04:0x000C:${fmt}` } },
        { id: 'mb_pf', label: 'Power Factor', unit: 'PF', scale: isFloat ? 1 : 0.001, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus Registers (Single RS-485 Bus)', addresses: { rs485_rj45: `MB:1:FC04:0x001E:${fmt}` } },
        { id: 'mb_freq', label: 'Frequency', unit: 'Hz', scale: isFloat ? 1 : 0.01, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus Registers (Single RS-485 Bus)', addresses: { rs485_rj45: `MB:1:FC04:0x0046:${fmt}` } },
        { id: 'mb_kwh', label: 'Total Energy', unit: 'kWh', scale: isFloat ? 1 : 0.1, offset: 0, defaultEnabled: true, sourceGroup: 'bus_sensor', groupLabel: 'Modbus Registers (Single RS-485 Bus)', addresses: { rs485_rj45: `MB:1:FC04:0x0156:${fmt}` } },
      ],
    };
  }

  return null;
}

export function buildDefaultChannelsForInterface(
  profile: BundledBusProfile,
  interfaceId: BusInterfaceId,
  prevChannels?: BusChannelMapping[],
): BusChannelMapping[] {
  const prevById = new Map((prevChannels ?? []).map((c) => [c.id, c]));
  const result: BusChannelMapping[] = [];
  for (const tpl of profile.channelTemplates) {
    const allowed = !tpl.onlyInterfaces || tpl.onlyInterfaces.includes(interfaceId);
    const addr = tpl.addresses[interfaceId] ?? Object.values(tpl.addresses)[0] ?? tpl.id;
    const prev = prevById.get(tpl.id);
    result.push({
      id: tpl.id,
      label: prev?.label ?? tpl.label,
      address: addr,
      unit: prev?.unit ?? tpl.unit,
      scale: prev?.scale ?? tpl.scale,
      offset: prev?.offset ?? tpl.offset,
      enabled: allowed ? (prev ? prev.enabled : tpl.defaultEnabled) : false,
      source_group: tpl.sourceGroup,
    });
  }
  // Preserve any user-added custom bus address channels
  for (const prev of prevChannels ?? []) {
    if (!profile.channelTemplates.some((t) => t.id === prev.id)) {
      result.push(prev);
    }
  }
  return result;
}

export function getDefaultBundledBusSelection(item: CatalogHardware): BundledBusSelection | null {
  const profile = getBundledBusProfile(item);
  if (!profile) return null;
  return {
    interfaceId: profile.defaultInterface,
    channels: buildDefaultChannelsForInterface(profile, profile.defaultInterface),
  };
}

let pendingBusSelection: { catalogId: string; selection: BundledBusSelection } | null = null;

export function setPendingBundledBusSelection(catalogId: string, selection: BundledBusSelection) {
  pendingBusSelection = { catalogId, selection };
}

export function consumePendingBundledBusSelection(catalogId: string): BundledBusSelection | null {
  if (pendingBusSelection && pendingBusSelection.catalogId === catalogId) {
    const s = pendingBusSelection.selection;
    pendingBusSelection = null;
    return s;
  }
  return null;
}

/**
 * Builds the complete unified wiring plan, pin bindings, inline components, parts list,
 * and ComponentConfig (with bus_protocol + bus_channels) for a single bundled-bus connection!
 */
export function buildBundledBusPlan(
  item: CatalogHardware,
  selection: BundledBusSelection,
): BundledBusPlan | null {
  const profile = getBundledBusProfile(item);
  if (!profile) return null;

  const iface =
    profile.interfaces.find((o) => o.id === selection.interfaceId) ?? profile.interfaces[0];
  const enabledChannels = selection.channels.filter((c) => c.enabled);
  const primaryCh = enabledChannels[0];
  const baseName = item.name.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const chSummary = enabledChannels.map((c) => `${c.label} (${c.unit})`).join(', ');

  const baseConfig: ComponentConfig = {
    unit: primaryCh?.unit ?? '°F',
    scale: primaryCh?.scale ?? 1,
    offset: primaryCh?.offset ?? 0,
    min_value: 0,
    max_value: 100,
    pwm_freq_hz: null,
    poll_interval_ms: 2500,
    pulse_ms: null,
    invert: false,
    calibration: null,
    bus_protocol: iface.protocol,
    bus_channels: selection.channels,
  };

  if (iface.id === 'wx_console_uart') {
    return {
      family: profile.family,
      interfaceId: iface.id,
      interfaceOption: iface,
      protocol: iface.protocol,
      enabledChannels,
      allChannels: selection.channels,
      kind: 'analog_sensor',
      name: `${baseName} (Console 20-Pin)`.slice(0, 64),
      hardwareLabel: `${baseName} · Console 20-Pin LOOP/LOOP2`,
      pins: [
        { role: 'tx', gpio: 0, mode: 'uart_tx' },
        { role: 'rx', gpio: 1, mode: 'uart_rx' },
      ],
      config: baseConfig,
      inlineComponents: [],
      pinGuide: [
        {
          pin: '[Console] Pin 5 (RXD0)',
          target: 'MCU UART TX (GP0 · Pin 1)',
          category: 'gpio',
          pin_role: 'tx',
          notes: 'As seen from back of Console (Pin 1 bottom-right, Pin 2 top-right): Console Pin 5 (RXD0) receives wakeup (\\n) and LOOP 1 commands from MCU TX (GP0).',
        },
        {
          pin: '[Console] Pin 6 (TXD0)',
          target: 'MCU UART RX (GP1 · Pin 2)',
          category: 'gpio',
          pin_role: 'rx',
          notes: 'Console Pin 6 (TXD0) transmits 3.3V CMOS 19200 8N1 LOOP/LOOP2 packets to MCU RX (GP1). (v3.00+ consoles may require a logger/ATtiny85 auth mod.)',
        },
        {
          pin: '[Console] Pin 15 or 16 (GND)',
          target: 'MCU GND (Pin 38)',
          category: 'ground',
          notes: 'Common 3.3V logic ground! (Do NOT connect Pin 7 RST, Pin 8 PC4, Pin 13/14 VCC, or Pin 18 DC IN.)',
        },
        {
          pin: '[Console] RJ11 ISS Jack',
          target: 'Existing Outdoor ISS Single RJ11 Cable',
          category: 'external',
          notes: 'Leave your outdoor ISS plugged into the Console — the Console supplies 9–12VDC power to the outdoor ISS automatically!',
        },
      ],
      parts: [
        {
          name: '2×10-Pin 2.0mm Pitch Header / Jumper Leads (Console Rear Expansion Bay)',
          role: 'Console 20-Pin WeatherLink Tap',
          required: true,
          connection: 'Looking into the back of the Console (Pin 1 bottom-right): Pin 5 (RXD0) ← MCU TX (GP0), Pin 6 (TXD0) → MCU RX (GP1), Pin 15 or 16 (GND) ↔ MCU GND.',
          purchase_url: 'https://www.weewx.com/docs/hardware.htm#vantage_notes',
          vendor: 'WeeWX Docs',
        },
      ],
      wiringNote: `Single Console 20-Pin UART Tap (19200 8N1 3.3V TTL — viewed from back of Console, Pin 1 bottom-right): Console Pin 5 (RXD0) ← GP0 TX, Pin 6 (TXD0) → GP1 RX, Pin 15/16 (GND) ↔ GND. Streams ${enabledChannels.length} channels (${chSummary}).`,
      formulaHint: `Davis LOOP/LOOP2 Binary Packets (${enabledChannels.length} address-mapped channels)`,
    };
  }

  if (iface.id === 'wx_cabled_iss_rj11') {
    return {
      family: profile.family,
      interfaceId: iface.id,
      interfaceOption: iface,
      protocol: iface.protocol,
      enabledChannels,
      allChannels: selection.channels,
      kind: 'analog_sensor',
      name: `${baseName} (Direct ISS RJ11)`.slice(0, 64),
      hardwareLabel: `${baseName} · Direct Cabled ISS RJ11 COMM`,
      pins: [
        { role: 'tx', gpio: 0, mode: 'uart_tx' },
        { role: 'rx', gpio: 1, mode: 'uart_rx' },
        { role: 'de_re', gpio: 2, mode: 'digital_out' },
      ],
      config: baseConfig,
      inlineComponents: [
        {
          id: 'bus_iss_sp3485',
          catalog_id: 'passive_basic_sp3485',
          name: 'SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout',
          part_type: 'transceiver',
          value: 'SP3485 (3.3V)',
          placement: 'level_shift',
          gpio: 0,
          pin_role: 'tx',
          quantity: 1,
          notes: 'Receives differential data from the single outdoor ISS RJ11 COMM line (or toggle Simple/Discrete for a $0.50 5V MAX485 + 2.2k/3.3k divider).',
          purchase_url: 'https://www.sparkfun.com/products/10124',
          vendor: 'SparkFun',
        },
        {
          id: 'bus_iss_rj11',
          catalog_id: 'passive_basic_rj11_breakout',
          name: 'RJ11 / RJ12 6P6C Modular Jack Breakout Board (Single ISS COMM Line)',
          part_type: 'connector',
          value: 'RJ11 6P4C',
          placement: 'custom',
          gpio: 1,
          pin_role: 'rx',
          quantity: 1,
          notes: 'ONE single straight-through 4-wire RJ11 COMM cable: Black=GND, Red=RS-485 A, Green=RS-485 B, Yellow=+9–12VDC Ext PSU.',
          purchase_url: 'https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board',
          vendor: 'Amazon',
        },
        {
          id: 'bus_iss_r120',
          catalog_id: 'passive_res_120_ohm',
          name: '120 Ω 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '120 Ω',
          placement: 'inline_series',
          gpio: 1,
          pin_role: 'rx',
          quantity: 1,
          notes: 'Differential termination across RJ11 Red (A) & Green (B) for long outdoor cable runs.',
          purchase_url: 'https://www.adafruit.com/product/4293',
          vendor: 'Adafruit',
        },
      ],
      pinGuide: [
        {
          pin: '⚡ External 9–12VDC ISS Power',
          target: 'Feed +9–12VDC to RJ11 Yellow ONLY — NEVER to MCU 3.3V/5V!',
          category: 'external',
          notes: 'Since the indoor console is skipped, supply 9–12VDC (0V tied to MCU GND) to power the outdoor ISS SIM board.',
        },
        { pin: '[ISS] SP3485 RO (RX)', target: 'MCU UART RX (GP1)', category: 'gpio', pin_role: 'rx', notes: 'Receives multiplexed ISS frames every ~2.5 s.' },
        { pin: '[ISS] SP3485 DI (TX)', target: 'MCU UART TX (GP0)', category: 'gpio', pin_role: 'tx', notes: 'Optional TX line.' },
        { pin: '[ISS] SP3485 DE + /RE', target: 'MCU GP2 (Held LOW for RX)', category: 'gpio', pin_role: 'de_re', notes: 'Hold LOW in listen-only mode.' },
        { pin: '[ISS] RJ11 COMM Red / Grn', target: 'SP3485 A (D+) / B (D-) + 120 Ω', category: 'external', notes: 'Single 4-wire straight-through RJ11 carries ALL checked outdoor ISS sensors!' },
        { pin: '[ISS] RJ11 COMM Blk / Yel', target: 'Shared GND / External +9–12VDC', category: 'power', notes: 'Verify straight-through continuity (not reversed phone handset cord!).' },
      ],
      parts: [
        {
          name: 'SP3485 3.3V (or 5V MAX485 + 2.2k/3.3k Divider) + Single RJ11 6P4C Breakout + 9–12VDC Wall PSU',
          role: 'Direct Cabled ISS RJ11 COMM Interface',
          required: true,
          connection: 'Wire ALL outdoor ISS sensors via their existing single 4-wire RJ11 COMM cable; inject 9–12VDC on Yellow/Black and read Red/Green through RS-485 transceiver.',
          purchase_url: 'https://www.sparkfun.com/products/10124',
          vendor: 'SparkFun',
        },
      ],
      wiringNote: `Direct Cabled ISS Single RJ11 COMM Line (Skipping Console): Power outdoor ISS SIM with External 9–12VDC PSU (Yellow/Black, 0V tied to GND) and read all ${enabledChannels.length} outdoor channels (${chSummary}) via SP3485/MAX485 on Red/Green.`,
      formulaHint: `Davis Cabled ISS Multiplexed Stream (${enabledChannels.length} outdoor channels · 2.5 s cycle)`,
    };
  }

  if (iface.id === 'wx_rfm69') {
    return {
      family: profile.family,
      interfaceId: iface.id,
      interfaceOption: iface,
      protocol: iface.protocol,
      enabledChannels,
      allChannels: selection.channels,
      kind: 'analog_sensor',
      name: `${baseName} (Wireless RFM69)`.slice(0, 64),
      hardwareLabel: `${baseName} · RFM69HCW 915/868 MHz SPI`,
      pins: [
        { role: 'sck', gpio: 18, mode: 'digital_out' },
        { role: 'mosi', gpio: 19, mode: 'digital_out' },
        { role: 'miso', gpio: 16, mode: 'digital_in' },
        { role: 'cs', gpio: 17, mode: 'digital_out' },
      ],
      config: baseConfig,
      inlineComponents: [
        {
          id: 'bus_rf_rfm69',
          catalog_id: 'passive_basic_rfm69hcw',
          name: 'RFM69HCW 915/868 MHz SPI Packet Radio Transceiver',
          part_type: 'transceiver',
          value: 'RFM69HCW',
          placement: 'level_shift',
          gpio: 17,
          pin_role: 'cs',
          quantity: 1,
          notes: 'Receives wireless Davis ISS frequency-hopping broadcasts for all outdoor sensors.',
          purchase_url: 'https://www.adafruit.com/product/3070',
          vendor: 'Adafruit',
        },
      ],
      pinGuide: [
        { pin: '[RF] RFM69 VCC / GND', target: 'MCU 3V3 / GND (+100 nF)', category: 'power', notes: 'Strictly 3.3V!' },
        { pin: '[RF] SPI SCK / MOSI / MISO / CS', target: 'GP18 / GP19 / GP16 / GP17', category: 'gpio', pin_role: 'sck', notes: 'SPI0 radio link carrying all wireless ISS sensor IDs.' },
      ],
      parts: [
        {
          name: 'Adafruit RFM69HCW 915/868 MHz SPI Radio Breakout',
          role: 'Wireless ISS Receiver',
          required: true,
          connection: 'Wire SPI0 + 3.3V + quarter-wave wire antenna (82 mm for 915 MHz US).',
          purchase_url: 'https://www.adafruit.com/product/3070',
          vendor: 'Adafruit',
        },
      ],
      wiringNote: `Wireless RFM69HCW SPI Receiver: receives all ${enabledChannels.length} outdoor ISS channels (${chSummary}) with zero outdoor wiring.`,
      formulaHint: `Wireless Davis ISS 915/868 MHz FHSS (${enabledChannels.length} channels)`,
    };
  }

  if (iface.id === 'wx_rj11_wind') {
    return {
      family: profile.family,
      interfaceId: iface.id,
      interfaceOption: iface,
      protocol: iface.protocol,
      enabledChannels,
      allChannels: selection.channels,
      kind: 'analog_sensor',
      name: `${baseName} — Bare Anemometer`.slice(0, 64),
      hardwareLabel: 'Standalone Bare Anemometer (6410 Direct RJ11)',
      pins: [
        { role: 'speed', gpio: 14, mode: 'pulse_counter' },
        { role: 'vane', gpio: 26, mode: 'adc' },
      ],
      config: {
        ...baseConfig,
        unit: 'mph',
        scale: 2.25,
      },
      inlineComponents: [
        {
          id: 'bus_wnd_rj11',
          catalog_id: 'passive_basic_rj11_breakout',
          name: 'RJ11 / RJ12 6P6C Breakout Board',
          part_type: 'connector',
          value: 'RJ11 6P6C',
          placement: 'custom',
          gpio: 14,
          pin_role: 'speed',
          quantity: 1,
          notes: 'Direct bare Davis 6410 anemometer lead (Yellow=3V3, Black=GP14 speed, Red=AGND, Green=GP26 vane).',
          purchase_url: 'https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board',
          vendor: 'Amazon',
        },
      ],
      pinGuide: [
        { pin: '[6410] Yellow', target: 'MCU 3V3', category: 'power', notes: '20 kΩ wind vane excitation.' },
        { pin: '[6410] Black', target: 'MCU GP14 (+10 kΩ PU + 100 nF)', category: 'gpio', pin_role: 'speed', notes: 'Reed switch: 1 Hz = 2.25 mph.' },
        { pin: '[6410] Red', target: 'MCU AGND', category: 'ground', notes: 'Common return.' },
        { pin: '[6410] Green', target: 'MCU GP26 ADC', category: 'gpio', pin_role: 'vane', notes: '0–3.3V → 0–360° wind direction.' },
      ],
      parts: [],
      wiringNote: 'Standalone Bare Anemometer (NO ISS SIM): Yellow→3V3, Black→GP14 (pulse_counter + 10 kΩ PU + 100 nF), Red→AGND, Green→GP26 ADC.',
      formulaHint: 'Wind Speed = Hz × 2.25 mph | Direction = (V / 3.3) × 360°',
    };
  }

  if (iface.id === 'can_rj45') {
    return {
      family: profile.family,
      interfaceId: iface.id,
      interfaceOption: iface,
      protocol: iface.protocol,
      enabledChannels,
      allChannels: selection.channels,
      kind: 'analog_sensor',
      name: `${baseName} (CAN Bus)`.slice(0, 64),
      hardwareLabel: `${baseName} · MCP2515 CAN RJ45`,
      pins: [
        { role: 'sck', gpio: 18, mode: 'digital_out' },
        { role: 'mosi', gpio: 19, mode: 'digital_out' },
        { role: 'miso', gpio: 16, mode: 'digital_in' },
        { role: 'cs', gpio: 17, mode: 'digital_out' },
      ],
      config: baseConfig,
      inlineComponents: [
        {
          id: 'bus_can_mcp',
          catalog_id: 'passive_basic_mcp2515_can',
          name: 'MCP2515 SPI CAN Bus Controller + Transceiver',
          part_type: 'transceiver',
          value: 'MCP2515',
          placement: 'level_shift',
          gpio: 17,
          pin_role: 'cs',
          quantity: 1,
          notes: 'Single SPI CAN bus receiving all selected BMS frames.',
          purchase_url: 'https://www.adafruit.com/product/5728',
          vendor: 'Adafruit',
        },
        {
          id: 'bus_can_rj45',
          catalog_id: 'passive_basic_rj45_breakout',
          name: 'RJ45 8P8C Modular Jack Breakout',
          part_type: 'connector',
          value: 'RJ45 8P8C',
          placement: 'custom',
          gpio: 16,
          pin_role: 'miso',
          quantity: 1,
          notes: 'Single Cat5e CAN cable (verify CiA 303-1 vs Victron/Pylontech P4/P5!).',
          purchase_url: 'https://www.sparkfun.com/products/716',
          vendor: 'SparkFun',
        },
      ],
      pinGuide: [
        { pin: '[CAN] MCP2515 SPI', target: 'GP18/GP19/GP16/GP17', category: 'gpio', pin_role: 'cs', notes: 'SPI0 CAN controller.' },
        { pin: '[CAN] CAN_H / CAN_L', target: 'Single RJ45 Twisted Pair + 120 Ω', category: 'external', notes: `Multiplexes ${enabledChannels.length} CAN telemetry frames.` },
      ],
      parts: [],
      wiringNote: `Single CANopen RJ45 Bus: reads ${enabledChannels.length} CAN frame channels (${chSummary}) via MCP2515 on SPI0.`,
      formulaHint: `CANopen / BMS Frames (${enabledChannels.length} address-mapped channels)`,
    };
  }

  if (iface.id === 'onewire_rj45') {
    return {
      family: profile.family,
      interfaceId: iface.id,
      interfaceOption: iface,
      protocol: iface.protocol,
      enabledChannels,
      allChannels: selection.channels,
      kind: 'temperature_sensor',
      name: `${baseName} (1-Wire Chain)`.slice(0, 64),
      hardwareLabel: `${baseName} · Single 1-Wire RJ45 Bus`,
      pins: [{ role: 'data', gpio: 15, mode: 'onewire' }],
      config: baseConfig,
      inlineComponents: [
        {
          id: 'bus_ow_pu',
          catalog_id: 'passive_res_4_7k',
          name: '4.7 kΩ 1/4W 1% Metal Film Resistor',
          part_type: 'resistor',
          value: '4.7 kΩ',
          placement: 'pull_up',
          gpio: 15,
          pin_role: 'data',
          quantity: 1,
          notes: 'Mandatory 1-Wire pull-up from DQ data wire to 3.3V.',
          purchase_url: 'https://www.adafruit.com/product/4293',
          vendor: 'Adafruit',
        },
      ],
      pinGuide: [
        { pin: '[1-Wire] DQ Data', target: 'MCU GP15 (+4.7 kΩ to 3V3)', category: 'gpio', pin_role: 'data', notes: `All ${enabledChannels.length} ROM-addressed probes share one wire.` },
        { pin: '[1-Wire] VCC / GND', target: 'MCU 3V3 / GND', category: 'power', notes: 'Non-parasitic 3-wire power recommended.' },
      ],
      parts: [],
      wiringNote: `Single 1-Wire RJ45 Chain: all ${enabledChannels.length} probes share GP15 + one 4.7 kΩ pull-up to 3.3V.`,
      formulaHint: `1-Wire ROM Enumeration (${enabledChannels.length} probes)`,
    };
  }

  // Default: RS-485 Modbus RTU over single RJ45 cable (wx_rs485 or rs485_rj45)
  return {
    family: profile.family,
    interfaceId: iface.id,
    interfaceOption: iface,
    protocol: iface.protocol,
    enabledChannels,
    allChannels: selection.channels,
    kind: 'analog_sensor',
    name: `${baseName} (RS-485 Modbus)`.slice(0, 64),
    hardwareLabel: `${baseName} · Single RS-485 Modbus Bus`,
    pins: [
      { role: 'tx', gpio: 0, mode: 'uart_tx' },
      { role: 'rx', gpio: 1, mode: 'uart_rx' },
      { role: 'de_re', gpio: 2, mode: 'digital_out' },
    ],
    config: baseConfig,
    inlineComponents: [
      {
        id: 'bus_mb_sp3485',
        catalog_id: 'passive_basic_sp3485',
        name: 'SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout',
        part_type: 'transceiver',
        value: 'SP3485 (3.3V)',
        placement: 'level_shift',
        gpio: 0,
        pin_role: 'tx',
        quantity: 1,
        notes: 'Single RS-485 differential transceiver (toggle Simple/Discrete in diagram for 5V MAX485 + 2.2k/3.3k divider).',
        purchase_url: 'https://www.sparkfun.com/products/10124',
        vendor: 'SparkFun',
      },
      {
        id: 'bus_mb_rj45',
        catalog_id: 'passive_basic_rj45_breakout',
        name: 'RJ45 8P8C Modular Jack Breakout Board',
        part_type: 'connector',
        value: 'RJ45 8P8C',
        placement: 'custom',
        gpio: 1,
        pin_role: 'rx',
        quantity: 1,
        notes: 'Single Cat5e cable carrying all Modbus register channels on A+/B-.',
        purchase_url: 'https://www.sparkfun.com/products/716',
        vendor: 'SparkFun',
      },
      {
        id: 'bus_mb_r120',
        catalog_id: 'passive_res_120_ohm',
        name: '120 Ω 1/4W 1% Metal Film Resistor',
        part_type: 'resistor',
        value: '120 Ω',
        placement: 'inline_series',
        gpio: 0,
        pin_role: 'tx',
        quantity: 1,
        notes: 'Differential termination across RS-485 A+ and B-.',
        purchase_url: 'https://www.adafruit.com/product/4293',
        vendor: 'Adafruit',
      },
    ],
    pinGuide: [
      { pin: '[RS-485] SP3485 DI / RO / DE', target: 'MCU GP0 / GP1 / GP2', category: 'gpio', pin_role: 'tx', notes: 'Single UART + DE/RE polls all checked Modbus register addresses.' },
      { pin: '[RS-485] RJ45 A+ / B-', target: 'Single Twisted Pair + 120 Ω', category: 'external', notes: `Carries ${enabledChannels.length} register-addressed channels over one cable.` },
      { pin: '[RS-485] Reference GND', target: 'MCU GND (Keep 12–24V Ext PSU off MCU!)', category: 'ground', notes: 'Shared signal reference only.' },
    ],
    parts: [
      {
        name: 'SP3485 3.3V (or 5V MAX485 + Divider) + RJ45 Breakout (or Cut Cat5e) + 120 Ω',
        role: 'Single-Cable RS-485 Modbus Interface',
        required: true,
        connection: 'Wire SP3485/MAX485 to MCU GP0/GP1/GP2 and bridge 120 Ω across differential A+/B-.',
        purchase_url: 'https://www.sparkfun.com/products/10124',
        vendor: 'SparkFun',
      },
    ],
    wiringNote: `Single RS-485 Modbus Bus: polls ${enabledChannels.length} register-addressed channels (${chSummary}) sequentially over one A+/B- twisted pair.`,
    formulaHint: `Address-Mapped Modbus RTU (${enabledChannels.length} channels)`,
  };
}
