import type { McuBoardProfile } from './types';

export const MCU_BOARDS: McuBoardProfile[] = [
  {
    id: 'pico_w',
    name: 'Raspberry Pi Pico W (RP2040)',
    short_name: 'Pico W',
    family: 'pico',
    chip: 'RP2040 + CYW43439',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 12,
    five_volt_tolerant: false,
    has_wifi: true,
    has_native_dac: false,
    transport: 'wifi_ws',
    firmware_kind: 'pico_mpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 26, 27, 28],
    adc_gpios: [26, 27, 28],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 0,
    default_uart_rx: 1,
    power_rails: ['3V3 (Pin 36)', 'VBUS 5V (Pin 40)', 'GND (Pin 38)', 'AGND (Pin 33)'],
    notes: '3.3V logic ONLY (not 5V tolerant). 3× 12-bit ADC (GP26–28), WebSerial & Wi-Fi OTA MicroPython.',
  },
  {
    id: 'pico_2_w',
    name: 'Raspberry Pi Pico 2 W (RP2350)',
    short_name: 'Pico 2 W',
    family: 'pico',
    chip: 'RP2350 + CYW43439',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 12,
    five_volt_tolerant: false,
    has_wifi: true,
    has_native_dac: false,
    transport: 'wifi_ws',
    firmware_kind: 'pico_mpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 26, 27, 28],
    adc_gpios: [26, 27, 28],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 0,
    default_uart_rx: 1,
    power_rails: ['3V3 (Pin 36)', 'VBUS 5V (Pin 40)', 'GND (Pin 38)', 'AGND (Pin 33)'],
    notes: '520 KB SRAM (2× Pico W), Cortex-M33, identical 40-pin 3.3V pinout, native MicroPython & OTA.',
  },
  {
    id: 'pico_usb',
    name: 'Raspberry Pi Pico / Pico 2 (Non-Wi-Fi USB Bridge)',
    short_name: 'Pico USB',
    family: 'pico',
    chip: 'RP2040 / RP2350',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 12,
    five_volt_tolerant: false,
    has_wifi: false,
    has_native_dac: false,
    transport: 'serial_bridge',
    firmware_kind: 'pico_serial',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 26, 27, 28],
    adc_gpios: [26, 27, 28],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 0,
    default_uart_rx: 1,
    power_rails: ['3V3 (Pin 36)', 'VBUS 5V (Pin 40)', 'GND (Pin 38)'],
    notes: 'Non-Wi-Fi Pico / Pico 2 bridged to MCUHive over USB-Serial via mcuhive_serial_bridge.py.',
  },
  {
    id: 'esp32_devkit',
    name: 'ESP32 DevKitC / WROOM-32 (38-Pin)',
    short_name: 'ESP32',
    family: 'esp32',
    chip: 'ESP32-D0WDQ6',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    has_wifi: true,
    has_native_dac: true,
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39],
    adc_gpios: [32, 33, 34, 35, 36, 39],
    default_i2c_sda: 21,
    default_i2c_scl: 22,
    default_uart_tx: 17,
    default_uart_rx: 16,
    power_rails: ['3V3', 'VIN 5V', 'GND'],
    notes: 'Use ADC1 (GPIO32–39) alongside Wi-Fi. Native 8-bit DAC on GPIO25/26, 20 mA GPIO drive.',
  },
  {
    id: 'esp32_s3',
    name: 'ESP32-S3 DevKitC / Feather (USB-OTG)',
    short_name: 'ESP32-S3',
    family: 'esp32',
    chip: 'ESP32-S3',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    has_wifi: true,
    has_native_dac: false,
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 47, 48],
    adc_gpios: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    default_i2c_sda: 8,
    default_i2c_scl: 9,
    default_uart_tx: 17,
    default_uart_rx: 18,
    power_rails: ['3V3', '5V VBUS', 'GND'],
    notes: 'Native USB-CDC + 10× ADC1 pins (GPIO1–10) usable with Wi-Fi.',
  },
  {
    id: 'esp32_c3',
    name: 'ESP32-C3 SuperMini / DevKitM (RISC-V)',
    short_name: 'ESP32-C3',
    family: 'esp32',
    chip: 'ESP32-C3',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    has_wifi: true,
    has_native_dac: false,
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 21],
    adc_gpios: [0, 1, 2, 3, 4],
    default_i2c_sda: 8,
    default_i2c_scl: 9,
    default_uart_tx: 21,
    default_uart_rx: 20,
    power_rails: ['3V3', '5V', 'GND'],
    notes: 'Ultra-compact RISC-V Wi-Fi MCU. GPIO0–4 support 12-bit ADC1.',
  },
  {
    id: 'esp8266_d1mini',
    name: 'ESP8266 Wemos D1 Mini / NodeMCU',
    short_name: 'ESP8266',
    family: 'esp8266',
    chip: 'ESP8266EX',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 10,
    gpio_max_ma: 12,
    five_volt_tolerant: false,
    has_wifi: true,
    has_native_dac: false,
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [0, 2, 4, 5, 12, 13, 14, 15, 16, 17],
    adc_gpios: [17],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 1,
    default_uart_rx: 3,
    power_rails: ['3V3', '5V', 'GND'],
    notes: 'Single ADC A0 (GPIO17, 0–3.3V on D1 Mini / 0–1.0V on bare ESP-12).',
  },
  {
    id: 'arduino_uno_r4_wifi',
    name: 'Arduino UNO R4 WiFi (RA4M1 5V + ESP32-S3)',
    short_name: 'UNO R4 WiFi',
    family: 'arduino',
    chip: 'Renesas RA4M1 (5V)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 14,
    gpio_max_ma: 8,
    five_volt_tolerant: true,
    has_wifi: true,
    has_native_dac: true,
    transport: 'wifi_ws',
    firmware_kind: 'arduino_wifi',
    valid_gpios: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
    adc_gpios: [14, 15, 16, 17, 18, 19],
    default_i2c_sda: 18,
    default_i2c_scl: 19,
    default_uart_tx: 1,
    default_uart_rx: 0,
    power_rails: ['5V (Logic)', '3V3', 'GND'],
    notes: 'Native 5.0V logic & 14-bit ADC (A0–A5 = 14–19), 8 mA GPIO max → LED/PC817 resistors auto-scaled to 680 Ω!',
  },
  {
    id: 'arduino_uno_r3',
    name: 'Arduino UNO R3 / Nano (AVR 5V · USB Bridge)',
    short_name: 'UNO R3 / Nano',
    family: 'arduino',
    chip: 'ATmega328P (5V)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 10,
    gpio_max_ma: 20,
    five_volt_tolerant: true,
    has_wifi: false,
    has_native_dac: false,
    transport: 'serial_bridge',
    firmware_kind: 'arduino_serial',
    valid_gpios: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
    adc_gpios: [14, 15, 16, 17, 18, 19],
    default_i2c_sda: 18,
    default_i2c_scl: 19,
    default_uart_tx: 1,
    default_uart_rx: 0,
    power_rails: ['5V (Logic)', '3V3', 'GND'],
    notes: 'Native 5.0V logic (20 mA/pin, A0–A5 = 14–19). USB-Serial bridge agent.',
  },
  {
    id: 'arduino_mega_2560',
    name: 'Arduino Mega 2560 (AVR 5V · 54 I/O · USB Bridge)',
    short_name: 'Mega 2560',
    family: 'arduino',
    chip: 'ATmega2560 (5V)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 10,
    gpio_max_ma: 20,
    five_volt_tolerant: true,
    has_wifi: false,
    has_native_dac: false,
    transport: 'serial_bridge',
    firmware_kind: 'arduino_serial',
    valid_gpios: Array.from({ length: 68 }, (_, i) => i + 2),
    adc_gpios: Array.from({ length: 16 }, (_, i) => i + 54),
    default_i2c_sda: 20,
    default_i2c_scl: 21,
    default_uart_tx: 1,
    default_uart_rx: 0,
    power_rails: ['5V (Logic)', '3V3', 'GND'],
    notes: '54 digital + 16× 5V ADC channels (A0–A15 = 54–69) via USB-Serial bridge.',
  },
  {
    id: 'linux_rpi',
    name: 'Raspberry Pi (Zero 2 W / 3 / 4 / 5 — Linux Agent)',
    short_name: 'Linux RPi',
    family: 'linux_rpi',
    chip: 'Broadcom BCM271x',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 16,
    five_volt_tolerant: false,
    has_wifi: true,
    has_native_dac: false,
    transport: 'linux_daemon',
    firmware_kind: 'linux_py',
    valid_gpios: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27],
    adc_gpios: [],
    default_i2c_sda: 2,
    default_i2c_scl: 3,
    default_uart_tx: 14,
    default_uart_rx: 15,
    power_rails: ['3V3 (Pin 1/17)', '5V (Pin 2/4)', 'GND (Pin 6)'],
    notes: 'Full Linux Raspberry Pi systemd agent (gpiod + smbus2 + CPU/RAM/disk telemetry). Add ADS1115 for ADC.',
  },
];

export function getBoardProfile(boardType?: string | null): McuBoardProfile {
  if (!boardType) return MCU_BOARDS[0];
  return MCU_BOARDS.find((b) => b.id === boardType) ?? MCU_BOARDS[0];
}

export function formatBoardGpioLabel(board: McuBoardProfile, gpio: number): string {
  if (board.id === 'arduino_uno_r4_wifi' || board.id === 'arduino_uno_r3') {
    if (gpio >= 14 && gpio <= 19) return `A${gpio - 14}`;
    return `D${gpio}`;
  }
  if (board.id === 'arduino_mega_2560') {
    if (gpio >= 54 && gpio <= 69) return `A${gpio - 54}`;
    return `D${gpio}`;
  }
  if (board.family === 'esp32' || board.family === 'esp8266') {
    if (board.id === 'esp8266_d1mini' && gpio === 17) return 'A0';
    return `GPIO${gpio}`;
  }
  if (board.family === 'linux_rpi') return `BCM${gpio}`;
  return `GP${gpio}`;
}

export interface BoardElectricalScaling {
  board: McuBoardProfile;
  /** Standard E24 optocoupler / IR LED current-limiting resistor for board logic rail & max GPIO mA */
  optoSeriesResistor: string;
  optoCurrentMa: number;
  /** Standard 4–20 mA industrial loop receiver shunt resistor */
  shunt420Resistor: string;
  shunt420MaxV: string;
  /** 5V signal -> board ADC divider */
  needs5vDivider: boolean;
  divider5vTop: string;
  divider5vBottom: string | null;
  /** 0-10V signal -> board ADC divider */
  divider10vTop: string;
  divider10vBottom: string;
  /** Whether 3.3V-only I2C/SPI sensors need a BSS138 level shifter on this board */
  needs3v3ShiftForSensors: boolean;
  /** Whether 5V sensors/relays need a 3.3V->5V level shifter on this board */
  needs5vShiftForModules: boolean;
  /** Human-readable list of active adaptations when board != 3.3V Pico W */
  adaptations: string[];
}

const E24_OHMS = [100, 120, 150, 180, 220, 270, 330, 390, 470, 560, 680, 820, 1000];

function snapE24(targetOhms: number): number {
  for (const r of E24_OHMS) {
    if (r >= targetOhms) return r;
  }
  return 1000;
}

export function computeBoardScaling(boardType?: string | null): BoardElectricalScaling {
  const board = getBoardProfile(boardType);
  const vLogic = board.logic_voltage_v;
  const iTargetMa = Math.min(10.0, board.gpio_max_ma * 0.72); // safe margin below GPIO max mA
  const rOpto = snapE24(((vLogic - 1.2) / (iTargetMa / 1000)) );
  const actualMa = Number((((vLogic - 1.2) / rOpto) * 1000).toFixed(1));

  const is5v = vLogic >= 4.5;
  const shunt420Resistor = board.adc_max_v >= 4.5 ? '220 Ω 0.1%' : '150 Ω 0.1%';
  const shunt420MaxV = board.adc_max_v >= 4.5 ? '4.40V @ 20mA' : '3.00V @ 20mA';

  const adaptations: string[] = [];
  if (is5v) {
    adaptations.push(`Logic rail ${vLogic.toFixed(1)}V (max ${board.gpio_max_ma} mA/pin): PC817/LED series R = ${rOpto} Ω (${actualMa} mA)`);
    adaptations.push(`5V-native ADC: 5V→3.3V dividers bypassed (1 kΩ ESD guard only); 4–20 mA shunt = ${shunt420Resistor} (${shunt420MaxV})`);
    adaptations.push(`3.3V-only I2C/SPI sensors require a BSS138 level shifter (5V↔3.3V)`);
  } else if (board.family !== 'pico') {
    adaptations.push(
      `${board.short_name} (3.3V logic · ${board.gpio_max_ma} mA max): I2C=${formatBoardGpioLabel(board, board.default_i2c_sda)}/${formatBoardGpioLabel(board, board.default_i2c_scl)}, UART=${formatBoardGpioLabel(board, board.default_uart_tx)}/${formatBoardGpioLabel(board, board.default_uart_rx)}`,
    );
    if (board.id === 'linux_rpi') {
      adaptations.push('No onboard ADC on Linux Pi — route analog / 4–20 mA channels through an ADS1115 I2C ADC');
    }
  }

  return {
    board,
    optoSeriesResistor: `${rOpto} Ω`,
    optoCurrentMa: actualMa,
    shunt420Resistor,
    shunt420MaxV,
    needs5vDivider: !is5v,
    divider5vTop: is5v ? '1 kΩ' : '2.2 kΩ',
    divider5vBottom: is5v ? null : '3.3 kΩ',
    divider10vTop: '10 kΩ',
    divider10vBottom: is5v ? '10 kΩ' : '4.7 kΩ',
    needs3v3ShiftForSensors: is5v,
    needs5vShiftForModules: !is5v,
    adaptations,
  };
}

/**
 * Adapts a resistor / shunt value label originally specified for 3.3V Pico W to the selected target MCU board.
 */
export function adaptSchematicResistorLabel(
  rawLabel: string,
  boardType?: string | null,
): string {
  const scaling = computeBoardScaling(boardType);
  if (scaling.board.logic_voltage_v < 4.5) return rawLabel;
  const trimmed = rawLabel.trim();
  if (/^220\s*[Ωω]?$/i.test(trimmed)) return scaling.optoSeriesResistor;
  if (/^150\s*[Ωω]/i.test(trimmed)) return scaling.shunt420Resistor;
  if (/^2\.2\s*k[Ωω]?$/i.test(trimmed)) return '1 kΩ (5V direct)';
  if (/^3\.3\s*k[Ωω]?$/i.test(trimmed)) return 'N/A (5V ADC)';
  return rawLabel;
}
