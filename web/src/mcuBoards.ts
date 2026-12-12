import type { McuBoardProfile, PinBinding } from './types';

const PICO_GPIOS = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 26, 27, 28,
];
const UNO_GPIOS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
const UNO_ADCS = [14, 15, 16, 17, 18, 19];
const STM32_PILL_GPIOS = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15,
  16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
  45, 46, 47,
];
const STM32_FT_PINS = [8, 9, 10, 15, 19, 20, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31];

export const MCU_BOARDS: McuBoardProfile[] = [
  // ==================== EXISTING 11 ADOPTABLE BOARDS ====================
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
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: false,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['uf2', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GP',
    transport: 'wifi_ws',
    firmware_kind: 'pico_mpy',
    valid_gpios: PICO_GPIOS,
    adc_gpios: [26, 27, 28],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 0,
    default_uart_rx: 1,
    default_spi_mosi: 16,
    default_spi_miso: 19,
    default_spi_sck: 18,
    default_spi_cs: 17,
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
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: false,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['uf2', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GP',
    transport: 'wifi_ws',
    firmware_kind: 'pico_mpy',
    valid_gpios: PICO_GPIOS,
    adc_gpios: [26, 27, 28],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 0,
    default_uart_rx: 1,
    default_spi_mosi: 16,
    default_spi_miso: 19,
    default_spi_sck: 18,
    default_spi_cs: 17,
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
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'adoptable_bridge',
    flash_methods: ['uf2', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GP',
    transport: 'serial_bridge',
    firmware_kind: 'pico_serial',
    valid_gpios: PICO_GPIOS,
    adc_gpios: [26, 27, 28],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 0,
    default_uart_rx: 1,
    default_spi_mosi: 16,
    default_spi_miso: 19,
    default_spi_sck: 18,
    default_spi_cs: 17,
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
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: true,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['webserial_esptool', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GPIO',
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39],
    adc_gpios: [32, 33, 34, 35, 36, 39],
    default_i2c_sda: 21,
    default_i2c_scl: 22,
    default_uart_tx: 17,
    default_uart_rx: 16,
    default_spi_mosi: 23,
    default_spi_miso: 19,
    default_spi_sck: 18,
    default_spi_cs: 5,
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
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: false,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['uf2', 'webserial_esptool', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GPIO',
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 47, 48],
    adc_gpios: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    default_i2c_sda: 8,
    default_i2c_scl: 9,
    default_uart_tx: 17,
    default_uart_rx: 18,
    default_spi_mosi: 11,
    default_spi_miso: 13,
    default_spi_sck: 12,
    default_spi_cs: 10,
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
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: false,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['webserial_esptool', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GPIO',
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 21],
    adc_gpios: [0, 1, 2, 3, 4],
    default_i2c_sda: 8,
    default_i2c_scl: 9,
    default_uart_tx: 21,
    default_uart_rx: 20,
    default_spi_mosi: 6,
    default_spi_miso: 5,
    default_spi_sck: 4,
    default_spi_cs: 7,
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
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: false,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['webserial_esptool', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GPIO',
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [0, 2, 4, 5, 12, 13, 14, 15, 16, 17],
    adc_gpios: [17],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 1,
    default_uart_rx: 3,
    default_spi_mosi: 13,
    default_spi_miso: 12,
    default_spi_sck: 14,
    default_spi_cs: 15,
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
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: true,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['cli_avrdude'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'wifi_ws',
    firmware_kind: 'arduino_wifi',
    valid_gpios: UNO_GPIOS,
    adc_gpios: UNO_ADCS,
    default_i2c_sda: 18,
    default_i2c_scl: 19,
    default_uart_tx: 1,
    default_uart_rx: 0,
    default_spi_mosi: 11,
    default_spi_miso: 12,
    default_spi_sck: 13,
    default_spi_cs: 10,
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
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'adoptable_bridge',
    flash_methods: ['webserial_stk500', 'cli_avrdude'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'serial_bridge',
    firmware_kind: 'arduino_serial',
    valid_gpios: UNO_GPIOS,
    adc_gpios: UNO_ADCS,
    default_i2c_sda: 18,
    default_i2c_scl: 19,
    default_uart_tx: 1,
    default_uart_rx: 0,
    default_spi_mosi: 11,
    default_spi_miso: 12,
    default_spi_sck: 13,
    default_spi_cs: 10,
    power_rails: ['5V (Logic)', '3V3', 'GND'],
    notes: 'Native 5.0V logic (20 mA/pin, A0–A5 = 14–19). Flashable via browser WebSerial STK500v1 or avrdude.',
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
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'adoptable_bridge',
    flash_methods: ['cli_avrdude'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'serial_bridge',
    firmware_kind: 'arduino_serial',
    valid_gpios: Array.from({ length: 68 }, (_, i) => i + 2),
    adc_gpios: Array.from({ length: 16 }, (_, i) => i + 54),
    default_i2c_sda: 20,
    default_i2c_scl: 21,
    default_uart_tx: 1,
    default_uart_rx: 0,
    default_spi_mosi: 51,
    default_spi_miso: 50,
    default_spi_sck: 52,
    default_spi_cs: 53,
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
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: false,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['linux_script'],
    supports_hw_spi_slave: false,
    pin_naming: 'BCM',
    transport: 'linux_daemon',
    firmware_kind: 'linux_py',
    valid_gpios: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27],
    adc_gpios: [],
    default_i2c_sda: 2,
    default_i2c_scl: 3,
    default_uart_tx: 14,
    default_uart_rx: 15,
    default_spi_mosi: 10,
    default_spi_miso: 9,
    default_spi_sck: 11,
    default_spi_cs: 8,
    power_rails: ['3V3 (Pin 1/17)', '5V (Pin 2/4)', 'GND (Pin 6)'],
    notes: 'Full Linux Raspberry Pi systemd agent (gpiod + smbus2 + CPU/RAM/disk telemetry). Add ADS1115 for ADC.',
  },

  // ==================== PHASE 10 WAVE 1 — MAKER & STANDALONE IMPLANTS ====================
  {
    id: 'rp2040_zero',
    name: 'Waveshare RP2040-Zero (Compact Standalone / UF2)',
    short_name: 'RP2040-Zero',
    family: 'pico',
    chip: 'RP2040 (133 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 12,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['uf2', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GP',
    transport: 'standalone',
    firmware_kind: 'standalone_mpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 26, 27, 28, 29],
    adc_gpios: [26, 27, 28, 29],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 0,
    default_uart_rx: 1,
    default_spi_mosi: 4,
    default_spi_miso: 3,
    default_spi_sck: 2,
    default_spi_cs: 5,
    power_rails: ['3V3', '5V (USB-C)', 'GND'],
    notes: 'Stamp-sized ($3) RP2040 implant with USB-C UF2 flashing & identical PL022 hardware SPI Slave + PIO engine as Pico W.',
  },
  {
    id: 'xiao_rp2040',
    name: 'Seeed XIAO RP2040 / QT Py RP2040 (Standalone UF2)',
    short_name: 'XIAO RP2040',
    family: 'pico',
    chip: 'RP2040 (133 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 12,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['uf2', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GP',
    transport: 'standalone',
    firmware_kind: 'standalone_mpy',
    valid_gpios: [0, 1, 2, 3, 4, 6, 7, 26, 27, 28, 29],
    adc_gpios: [26, 27, 28, 29],
    default_i2c_sda: 6,
    default_i2c_scl: 7,
    default_uart_tx: 0,
    default_uart_rx: 1,
    default_spi_mosi: 4,
    default_spi_miso: 3,
    default_spi_sck: 2,
    default_spi_cs: 1,
    power_rails: ['3V3', '5V (USB-C)', 'GND'],
    notes: 'Thumb-sized 14-pin RP2040 implant (GP26–29 ADC, GP6/7 I2C, GP0/1 UART, GP2/3/4 SPI0). Browser UF2 flashable.',
  },
  {
    id: 'attiny85',
    name: 'ATtiny85 / Digispark (8-Pin Standalone AVR)',
    short_name: 'ATtiny85',
    family: 'attiny',
    chip: 'ATtiny85 (8KB / 512B)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 10,
    gpio_max_ma: 20,
    five_volt_tolerant: true,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['cli_avrdude'],
    supports_hw_spi_slave: false,
    pin_naming: 'PB',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [0, 1, 2, 3, 4],
    adc_gpios: [2, 3, 4],
    default_i2c_sda: 0,
    default_i2c_scl: 2,
    default_uart_tx: 3,
    default_uart_rx: 4,
    default_spi_mosi: 0,
    default_spi_miso: 1,
    default_spi_sck: 2,
    default_spi_cs: 3,
    power_rails: ['VCC (2.7–5.5V)', 'GND'],
    notes: 'Classic 8-pin DIP/SOIC AVR (PB0–PB4 usable; PB5=RESET). Uses USI 3-wire shift register + PCINT CS reset. Flash via ISP avrdude.',
  },
  {
    id: 'attiny1616',
    name: 'ATtiny1616 / 817 / 3226 (Modern UPDI Standalone AVR)',
    short_name: 'ATtiny1616',
    family: 'attiny',
    chip: 'ATtiny1616 (20 MHz, 16KB)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 10,
    gpio_max_ma: 20,
    five_volt_tolerant: true,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: true,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['webserial_updi', 'cli_pymcuprog', 'cli_avrdude'],
    supports_hw_spi_slave: true,
    pin_naming: 'PA_PB_PC',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 32, 33, 34, 35],
    adc_gpios: [1, 2, 3, 4, 5, 6, 7, 16, 17, 20, 21],
    default_i2c_sda: 17,
    default_i2c_scl: 16,
    default_uart_tx: 18,
    default_uart_rx: 19,
    default_spi_mosi: 1,
    default_spi_miso: 2,
    default_spi_sck: 3,
    default_spi_cs: 4,
    power_rails: ['VDD (1.8–5.5V)', 'GND', 'UPDI (PA0)'],
    notes: 'Modern 1-wire UPDI tinyAVR (flashable via WebSerial SerialUPDI + 4.7 kΩ resistor!). True HW SPI0 slave (PA1–PA4), I2C (PB1/PB0), UART (PB2/PB3).',
  },
  {
    id: 'arduino_pro_micro',
    name: 'Arduino Pro Micro / Leonardo (ATmega32U4 5V · Native USB)',
    short_name: 'Pro Micro',
    family: 'arduino',
    chip: 'ATmega32U4 (5V USB)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 10,
    gpio_max_ma: 20,
    five_volt_tolerant: true,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'adoptable_bridge',
    flash_methods: ['webserial_avr109', 'cli_avrdude'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'serial_bridge',
    firmware_kind: 'arduino_serial',
    valid_gpios: [2, 3, 4, 5, 6, 7, 8, 9, 10, 14, 15, 16, 17, 18, 19, 20, 21],
    adc_gpios: [4, 6, 8, 9, 10, 18, 19, 20, 21],
    default_i2c_sda: 2,
    default_i2c_scl: 3,
    default_uart_tx: 1,
    default_uart_rx: 0,
    default_spi_mosi: 16,
    default_spi_miso: 14,
    default_spi_sck: 15,
    default_spi_cs: 17,
    power_rails: ['VCC 5V', 'RAW (6–12V)', 'GND'],
    notes: 'ATmega32U4 SPI is on D16(MOSI)/D14(MISO)/D15(SCK)/D17(SS) — NOT Uno D10–D13! I2C on D2/D3.',
  },
  {
    id: 'arduino_pro_mini_3v3',
    name: 'Arduino Pro Mini 3.3V / 8 MHz (Standalone AVR)',
    short_name: 'Pro Mini 3.3V',
    family: 'arduino',
    chip: 'ATmega328P (3.3V 8 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 10,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['webserial_stk500', 'cli_avrdude'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: UNO_GPIOS,
    adc_gpios: UNO_ADCS,
    default_i2c_sda: 18,
    default_i2c_scl: 19,
    default_uart_tx: 1,
    default_uart_rx: 0,
    default_spi_mosi: 11,
    default_spi_miso: 12,
    default_spi_sck: 13,
    default_spi_cs: 10,
    power_rails: ['VCC 3.3V', 'RAW (3.5–12V)', 'GND'],
    notes: 'Compact 3.3V ATmega328P implant (zero level shifter for 3.3V targets). Flashable via FTDI WebSerial STK500v1.',
  },
  {
    id: 'stm32f103_bluepill',
    name: 'STM32F103C8T6 "Blue Pill" (Cortex-M3 · 5V-Tol FT Pins)',
    short_name: 'STM32 Blue Pill',
    family: 'stm32',
    chip: 'STM32F103C8T6 (72 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: STM32_FT_PINS,
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['webserial_stm32_uart', 'cli_probe_rs'],
    supports_hw_spi_slave: true,
    pin_naming: 'PA_PB_PC',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: STM32_PILL_GPIOS,
    adc_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 16, 17],
    default_i2c_sda: 23,
    default_i2c_scl: 22,
    default_uart_tx: 9,
    default_uart_rx: 10,
    default_spi_mosi: 7,
    default_spi_miso: 6,
    default_spi_sck: 5,
    default_spi_cs: 4,
    power_rails: ['3V3', '5V (USB)', 'GND'],
    notes: '3.3V MCU with 5V-tolerant (FT) pins on PA8–10, PA15, PB3–4, PB6–15 (SPI2 PB12–15 is 5V-tolerant!). Flash via BOOT0=1 WebSerial AN3155 UART.',
  },
  {
    id: 'stm32f411_blackpill',
    name: 'STM32F411CEU6 "Black Pill" (Cortex-M4F · USB-C WebDFU)',
    short_name: 'STM32 Black Pill',
    family: 'stm32',
    chip: 'STM32F411CEU6 (100 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: STM32_FT_PINS,
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['webusb_dfu', 'webserial_stm32_uart', 'webserial_mpy', 'cli_probe_rs'],
    supports_hw_spi_slave: true,
    pin_naming: 'PA_PB_PC',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: STM32_PILL_GPIOS,
    adc_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 16, 17],
    default_i2c_sda: 23,
    default_i2c_scl: 22,
    default_uart_tx: 9,
    default_uart_rx: 10,
    default_spi_mosi: 7,
    default_spi_miso: 6,
    default_spi_sck: 5,
    default_spi_cs: 4,
    power_rails: ['3V3', '5V (USB-C)', 'GND'],
    notes: 'Built-in USB-C DFU bootloader (0483:df11 — browser WebUSB DFU!), 5V-tolerant FT pins, 5× HW SPI, runs MicroPython or C HAL.',
  },
  {
    id: 'ch32v003',
    name: 'WCH CH32V003 ($0.10 3.3V/5V Standalone RISC-V)',
    short_name: 'CH32V003',
    family: 'ch32v',
    chip: 'CH32V003F4P6 (48 MHz RV32EC)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 10,
    gpio_max_ma: 15,
    five_volt_tolerant: true,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['cli_minichlink'],
    supports_hw_spi_slave: true,
    pin_naming: 'PA_PB_PC',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [1, 2, 32, 33, 34, 35, 36, 37, 38, 39, 48, 50, 51, 52, 53, 54, 55],
    adc_gpios: [2, 1, 36, 50, 51, 52, 53, 54],
    default_i2c_sda: 33,
    default_i2c_scl: 34,
    default_uart_tx: 53,
    default_uart_rx: 54,
    default_spi_mosi: 38,
    default_spi_miso: 39,
    default_spi_sck: 37,
    default_spi_cs: 33,
    power_rails: ['VDD (2.7–5.5V)', 'GND', 'SWIO (PD1)'],
    notes: '$0.10 standalone RISC-V handshake chip! Runs natively at 3.3V OR 5V. Fixed SPI1: PC5(SCK)/PC6(MOSI)/PC7(MISO)/PC1(NSS). Flash via WCH-LinkE + minichlink.',
  },
  {
    id: 'ch32v203',
    name: 'WCH CH32V203 (144 MHz USB RISC-V Standalone)',
    short_name: 'CH32V203',
    family: 'ch32v',
    chip: 'CH32V203C8T6 (144 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 15,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: STM32_FT_PINS,
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['cli_wchisp', 'cli_minichlink'],
    supports_hw_spi_slave: true,
    pin_naming: 'PA_PB_PC',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31],
    adc_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 16, 17],
    default_i2c_sda: 23,
    default_i2c_scl: 22,
    default_uart_tx: 9,
    default_uart_rx: 10,
    default_spi_mosi: 7,
    default_spi_miso: 6,
    default_spi_sck: 5,
    default_spi_cs: 4,
    power_rails: ['3V3', '5V (USB)', 'GND'],
    notes: 'Pin-compatible RISC-V cousin to STM32 Blue Pill with native USB ISP bootloader (wchisp) and 5V-tolerant digital pins.',
  },

  // ==================== PHASE 10 WAVE 2 — MODERN ARM, WIRELESS & CROSSOVER ====================
  {
    id: 'esp32_c6',
    name: 'ESP32-C6 DevKit / Feather (Wi-Fi 6 + Zigbee/Thread)',
    short_name: 'ESP32-C6',
    family: 'esp32',
    chip: 'ESP32-C6 (160 MHz RISC-V)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: false,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['webserial_esptool', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GPIO',
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 15, 16, 17, 18, 19, 20, 21, 22, 23],
    adc_gpios: [0, 1, 2, 3, 4, 5, 6],
    default_i2c_sda: 6,
    default_i2c_scl: 7,
    default_uart_tx: 16,
    default_uart_rx: 17,
    default_spi_mosi: 19,
    default_spi_miso: 20,
    default_spi_sck: 21,
    default_spi_cs: 18,
    power_rails: ['3V3', '5V (USB-C)', 'GND'],
    notes: 'Wi-Fi 6 + BLE 5 + Thread/Zigbee RISC-V MCU with flexible GPIO matrix SPI2 slave & 7× ADC (GPIO0–6).',
  },
  {
    id: 'esp32_h2',
    name: 'ESP32-H2 DevKit (BLE 5 + Thread/Zigbee · Standalone)',
    short_name: 'ESP32-H2',
    family: 'esp32',
    chip: 'ESP32-H2 (96 MHz · No Wi-Fi)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['webserial_esptool', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GPIO',
    transport: 'standalone',
    firmware_kind: 'standalone_mpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 22, 23, 24, 25],
    adc_gpios: [1, 2, 3, 4, 5],
    default_i2c_sda: 12,
    default_i2c_scl: 22,
    default_uart_tx: 24,
    default_uart_rx: 23,
    default_spi_mosi: 5,
    default_spi_miso: 0,
    default_spi_sck: 4,
    default_spi_cs: 1,
    power_rails: ['3V3', '5V (USB-C)', 'GND'],
    notes: 'Standalone BLE 5 + Zigbee/Thread RISC-V SoC (no Wi-Fi). Full GPIO matrix FSPI slave up to 32 MHz.',
  },
  {
    id: 'esp32_s2',
    name: 'ESP32-S2 Feather / Metro (Wi-Fi + Native USB TinyUF2)',
    short_name: 'ESP32-S2',
    family: 'esp32',
    chip: 'ESP32-S2 (240 MHz + DAC)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 13,
    gpio_max_ma: 20,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: true,
    has_native_dac: true,
    adoption_mode: 'adoptable_wifi',
    flash_methods: ['uf2', 'webserial_esptool', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'GPIO',
    transport: 'wifi_ws',
    firmware_kind: 'esp_mpy',
    valid_gpios: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42],
    adc_gpios: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    default_i2c_sda: 8,
    default_i2c_scl: 9,
    default_uart_tx: 43,
    default_uart_rx: 44,
    default_spi_mosi: 35,
    default_spi_miso: 37,
    default_spi_sck: 36,
    default_spi_cs: 34,
    power_rails: ['3V3', '5V (USB-C)', 'GND'],
    notes: 'Native USB-OTG (TinyUF2 drag-and-drop), 13-bit ADC, dual 8-bit DAC (GPIO17/18). Never use GPIO26–32.',
  },
  {
    id: 'xiao_samd21',
    name: 'Seeed XIAO SAMD21 / Feather M0 / QT Py (UF2 Standalone)',
    short_name: 'SAMD21 / M0',
    family: 'samd',
    chip: 'ATSAMD21G18 (48 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 7,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: true,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['uf2'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'standalone',
    firmware_kind: 'standalone_cpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    adc_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 6,
    default_uart_rx: 7,
    default_spi_mosi: 10,
    default_spi_miso: 9,
    default_spi_sck: 8,
    default_spi_cs: 3,
    power_rails: ['3V3', '5V (USB-C)', 'GND'],
    notes: 'Browser UF2 flashable (CircuitPython / Arduino), configurable SERCOM SPI/I2C/UART, 10-bit DAC on A0. 7 mA max GPIO.',
  },
  {
    id: 'feather_m4_samd51',
    name: 'Adafruit Feather M4 / SAMD51 (120 MHz UF2 Standalone)',
    short_name: 'Feather M4',
    family: 'samd',
    chip: 'ATSAMD51J19 (120 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 8,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: true,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['uf2'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'standalone',
    firmware_kind: 'standalone_cpy',
    valid_gpios: [0, 1, 4, 5, 6, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24, 25],
    adc_gpios: [14, 15, 16, 17, 18, 19],
    default_i2c_sda: 21,
    default_i2c_scl: 22,
    default_uart_tx: 1,
    default_uart_rx: 0,
    default_spi_mosi: 24,
    default_spi_miso: 23,
    default_spi_sck: 25,
    default_spi_cs: 10,
    power_rails: ['3V3', 'USB 5V', 'VBAT', 'GND'],
    notes: '120 MHz Cortex-M4F with dual 12-bit DACs (A0/A1), hardware SERCOM SPI slave, browser UF2 drag-and-drop.',
  },
  {
    id: 'teensy_40',
    name: 'Teensy 4.0 / 4.1 (NXP i.MX RT1062 600 MHz · High-Speed)',
    short_name: 'Teensy 4.x',
    family: 'teensy',
    chip: 'i.MX RT1062 (600 MHz)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 10,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'adoptable_bridge',
    flash_methods: ['webhid_halfkay', 'cli_teensy'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'serial_bridge',
    firmware_kind: 'arduino_serial',
    valid_gpios: Array.from({ length: 24 }, (_, i) => i),
    adc_gpios: [14, 15, 16, 17, 18, 19, 20, 21, 22, 23],
    default_i2c_sda: 18,
    default_i2c_scl: 19,
    default_uart_tx: 1,
    default_uart_rx: 0,
    default_spi_mosi: 11,
    default_spi_miso: 12,
    default_spi_sck: 13,
    default_spi_cs: 10,
    power_rails: ['3V3 (250mA)', 'VIN 5V', 'GND'],
    notes: '600 MHz Cortex-M7 for >20 MHz SPI/parallel bus sniffing & timing-critical handshakes (LPSPI4 D10–13 via SPISlave_T4). STRICTLY 3.3V!',
  },
  {
    id: 'xiao_nrf52840',
    name: 'Seeed XIAO nRF52840 / Feather / Nice!Nano (BLE 5 · UF2)',
    short_name: 'nRF52840',
    family: 'nrf52',
    chip: 'nRF52840 (64 MHz BLE 5)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 12,
    gpio_max_ma: 10,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['uf2', 'cli_probe_rs'],
    supports_hw_spi_slave: true,
    pin_naming: 'D',
    transport: 'standalone',
    firmware_kind: 'standalone_cpy',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    adc_gpios: [0, 1, 2, 3, 4, 5],
    default_i2c_sda: 4,
    default_i2c_scl: 5,
    default_uart_tx: 6,
    default_uart_rx: 7,
    default_spi_mosi: 10,
    default_spi_miso: 9,
    default_spi_sck: 8,
    default_spi_cs: 3,
    power_rails: ['3V3', '5V (USB-C)', 'VBAT', 'GND'],
    notes: 'Ultra-low-power BLE 5 / Thread board with UF2 bootloader and dedicated EasyDMA SPIS0–2 hardware slave peripherals.',
  },
  {
    id: 'microbit_v2',
    name: 'BBC micro:bit v2 (nRF52833 · DAPLink Drag-and-Drop)',
    short_name: 'micro:bit v2',
    family: 'nrf52',
    chip: 'nRF52833 (64 MHz BLE 5)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 10,
    gpio_max_ma: 5,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['daplink_hex', 'webserial_mpy'],
    supports_hw_spi_slave: true,
    pin_naming: 'P',
    transport: 'standalone',
    firmware_kind: 'standalone_mpy',
    valid_gpios: [0, 1, 2, 8, 9, 12, 13, 14, 15, 16, 19, 20],
    adc_gpios: [0, 1, 2],
    default_i2c_sda: 20,
    default_i2c_scl: 19,
    default_uart_tx: 0,
    default_uart_rx: 1,
    default_spi_mosi: 15,
    default_spi_miso: 14,
    default_spi_sck: 13,
    default_spi_cs: 16,
    power_rails: ['3V (Edge)', 'GND'],
    notes: 'DAPLink USB MSC drag-and-drop .hex & WebSerial MicroPython. 5 mA max edge GPIO drive → 470 Ω+ resistors.',
  },
  {
    id: 'avr128db28',
    name: 'AVR128DB28 / AVR128DA28 (UPDI · Dual-Voltage MVIO)',
    short_name: 'AVR128DB28',
    family: 'avr_dx',
    chip: 'AVR128DB28 (24 MHz + MVIO)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 12,
    gpio_max_ma: 20,
    five_volt_tolerant: true,
    five_volt_tolerant_pins: [32, 33, 34, 35],
    has_wifi: false,
    has_native_dac: true,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['webserial_updi', 'cli_pymcuprog', 'cli_avrdude'],
    supports_hw_spi_slave: true,
    pin_naming: 'PA_PB_PC',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [0, 1, 2, 3, 4, 5, 6, 7, 32, 33, 34, 35, 49, 50, 51, 52, 53, 54, 55],
    adc_gpios: [49, 50, 51, 52, 53, 54, 55],
    default_i2c_sda: 2,
    default_i2c_scl: 3,
    default_uart_tx: 0,
    default_uart_rx: 1,
    default_spi_mosi: 4,
    default_spi_miso: 5,
    default_spi_sck: 6,
    default_spi_cs: 7,
    power_rails: ['VDD (1.8–5.5V)', 'VDDIO2 (MVIO PC0–PC3!)', 'GND', 'UPDI'],
    notes: 'Built-in MVIO dual-voltage port (PC0–PC3 run on separate VDDIO2 rail with zero external level shifter!). Flash via WebSerial SerialUPDI.',
  },

  // ==================== PHASE 10 TIER 3 — LEGACY / INDUSTRIAL / APPLIANCE ====================
  {
    id: 'pic16f18446',
    name: 'Microchip PIC16F / PIC18F (XC8 · Legacy / Appliance)',
    short_name: 'PIC16F / 18F',
    family: 'pic',
    chip: 'PIC16F18446 / PIC18F26K22',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 12,
    gpio_max_ma: 25,
    five_volt_tolerant: true,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: true,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['cli_ipecmd', 'cli_pymcuprog'],
    supports_hw_spi_slave: true,
    pin_naming: 'RA_RB_RC',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [0, 1, 2, 4, 5, 20, 21, 22, 23, 32, 33, 34, 35, 36, 37, 38, 39],
    adc_gpios: [0, 1, 2, 4, 32, 33, 34, 35],
    default_i2c_sda: 20,
    default_i2c_scl: 22,
    default_uart_tx: 23,
    default_uart_rx: 21,
    default_spi_mosi: 36,
    default_spi_miso: 37,
    default_spi_sck: 35,
    default_spi_cs: 5,
    power_rails: ['VDD (2.0–5.5V)', 'VSS (GND)', 'MCLR/ICSP'],
    notes: 'Legacy/appliance Microchip PIC family (XC8 MSSP SSPBUF / TRISx / LATx). Import legacy PIC code and port to modern boards.',
  },
  {
    id: 'msp430g2553',
    name: 'TI MSP430G2553 / FR2433 LaunchPad (Ultra-Low-Power)',
    short_name: 'MSP430',
    family: 'msp430',
    chip: 'MSP430G2553 (16-bit USCI)',
    logic_voltage_v: 3.3,
    adc_max_v: 3.3,
    adc_bits: 10,
    gpio_max_ma: 6,
    five_volt_tolerant: false,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['cli_mspdebug'],
    supports_hw_spi_slave: true,
    pin_naming: 'P1_P2',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [16, 17, 18, 19, 20, 21, 22, 23, 32, 33, 34, 35, 36, 37],
    adc_gpios: [16, 17, 18, 19, 20, 21, 22, 23],
    default_i2c_sda: 23,
    default_i2c_scl: 22,
    default_uart_tx: 18,
    default_uart_rx: 17,
    default_spi_mosi: 23,
    default_spi_miso: 22,
    default_spi_sck: 21,
    default_spi_cs: 20,
    power_rails: ['VCC (1.8–3.6V)', 'GND', 'SBW'],
    notes: '16-bit ultra-low-power TI MSP430 (USCI_B0 UCB0TXBUF/RXBUF). Flash via Spy-Bi-Wire + mspdebug.',
  },
  {
    id: 'stm8s103f3',
    name: 'ST STM8S103F3 / STM8S003F3 ($0.20 Appliance Chip)',
    short_name: 'STM8S103',
    family: 'stm8',
    chip: 'STM8S103F3P6 (16 MHz 8-bit)',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 10,
    gpio_max_ma: 20,
    five_volt_tolerant: true,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['cli_stm8flash'],
    supports_hw_spi_slave: true,
    pin_naming: 'PA_PB_PC',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [1, 2, 3, 20, 21, 35, 36, 37, 38, 39, 50, 51, 52, 53, 54],
    adc_gpios: [36, 50, 51, 53, 54],
    default_i2c_sda: 21,
    default_i2c_scl: 20,
    default_uart_tx: 53,
    default_uart_rx: 54,
    default_spi_mosi: 38,
    default_spi_miso: 39,
    default_spi_sck: 37,
    default_spi_cs: 3,
    power_rails: ['VDD (2.95–5.5V)', 'GND', 'SWIM (PD1)'],
    notes: '$0.20 5V chip common in relay/PSU/appliance boards (SDCC SPI_DR + __interrupt). Flash via ST-Link V2 SWIM + stm8flash.',
  },
  {
    id: 'stc89c52',
    name: 'STC89C52 / STC8G / Nuvoton MS51 (8051 · UART Bootloader)',
    short_name: '8051 / STC',
    family: 'mcs51',
    chip: 'STC8G / STC89C52 / MS51',
    logic_voltage_v: 5.0,
    adc_max_v: 5.0,
    adc_bits: 10,
    gpio_max_ma: 20,
    five_volt_tolerant: true,
    five_volt_tolerant_pins: [],
    has_wifi: false,
    has_native_dac: false,
    adoption_mode: 'standalone_flashable',
    flash_methods: ['webserial_stcgal'],
    supports_hw_spi_slave: true,
    pin_naming: 'P1_P2',
    transport: 'standalone',
    firmware_kind: 'standalone_c',
    valid_gpios: [16, 17, 18, 19, 20, 21, 22, 23, 32, 33, 34, 35, 36, 37, 38, 39],
    adc_gpios: [16, 17, 18, 19],
    default_i2c_sda: 20,
    default_i2c_scl: 21,
    default_uart_tx: 49,
    default_uart_rx: 48,
    default_spi_mosi: 21,
    default_spi_miso: 22,
    default_spi_sck: 23,
    default_spi_cs: 20,
    power_rails: ['VCC (2.4–5.5V)', 'GND'],
    notes: '5V 8051 derivatives (SDCC mcs51). STC chips flash directly over USB-UART via stcgal power-cycle handshake.',
  },
];

export const ADOPTABLE_BOARDS = MCU_BOARDS.filter(
  (b) => (b.adoption_mode ?? 'adoptable_wifi') !== 'standalone_flashable',
);

export const STANDALONE_BOARDS = MCU_BOARDS.filter(
  (b) => b.adoption_mode === 'standalone_flashable',
);

export function isStandaloneBoard(board?: McuBoardProfile | string | null): boolean {
  const b = typeof board === 'string' ? getBoardProfile(board) : board ?? MCU_BOARDS[0];
  return b.adoption_mode === 'standalone_flashable';
}

export function isBoardPin5vTolerant(board: McuBoardProfile, gpio: number): boolean {
  if (board.five_volt_tolerant) return true;
  return Boolean(board.five_volt_tolerant_pins?.includes(gpio));
}

export function hasBrowserFlashMethod(board: McuBoardProfile): boolean {
  const browserSet = new Set([
    'uf2',
    'webserial_mpy',
    'webserial_stk500',
    'webserial_avr109',
    'webserial_updi',
    'webserial_stm32_uart',
    'webserial_esptool',
    'webserial_stcgal',
    'webusb_dfu',
    'webhid_halfkay',
    'daplink_hex',
  ]);
  return (board.flash_methods ?? []).some((m) => browserSet.has(m));
}

export function getBoardProfile(boardType?: string | null): McuBoardProfile {
  if (!boardType) return MCU_BOARDS[0];
  return MCU_BOARDS.find((b) => b.id === boardType) ?? MCU_BOARDS[0];
}

/** Encodes a port-letter + bit-index (e.g. 'PA7' -> 7, 'PB6' -> 22, 'PC5' -> 37, 'RC4' -> 36, 'P1.7' -> 23) to MCUHive's canonical u8 GPIO ID. */
export function encodePortPinToGpio(label: string): number | null {
  const s = label.trim().toUpperCase();
  // STM32 / CH32V / tinyAVR / STM8: PA0..PF15
  const px = s.match(/^P([A-F])(\d{1,2})$/);
  if (px) {
    const portIdx = px[1].charCodeAt(0) - 65;
    const bit = parseInt(px[2], 10);
    if (bit >= 0 && bit <= 15) return portIdx * 16 + bit;
  }
  // PIC: RA0..RF7
  const rx = s.match(/^R([A-F])(\d)$/);
  if (rx) {
    const portIdx = rx[1].charCodeAt(0) - 65;
    const bit = parseInt(rx[2], 10);
    if (bit >= 0 && bit <= 7) return portIdx * 16 + bit;
  }
  // MSP430 / 8051: P1.7 or P1_7
  const pnum = s.match(/^P([0-6])[._](\d)$/);
  if (pnum) {
    const portNum = parseInt(pnum[1], 10);
    const bit = parseInt(pnum[2], 10);
    if (bit >= 0 && bit <= 7) return portNum * 16 + bit;
  }
  return null;
}

export function formatBoardGpioLabel(board: McuBoardProfile, gpio: number): string {
  const naming = board.pin_naming;
  if (naming === 'PA_PB_PC') {
    const port = ['A', 'B', 'C', 'D', 'E', 'F'][Math.floor(gpio / 16)] ?? 'A';
    return `P${port}${gpio % 16}`;
  }
  if (naming === 'RA_RB_RC') {
    const port = ['A', 'B', 'C', 'D', 'E', 'F'][Math.floor(gpio / 16)] ?? 'A';
    return `R${port}${gpio % 16}`;
  }
  if (naming === 'P1_P2') {
    const portNum = Math.floor(gpio / 16);
    return `P${portNum}.${gpio % 16}`;
  }
  if (naming === 'PB') {
    return `PB${gpio}`;
  }
  if (naming === 'P') {
    return `P${gpio}`;
  }
  if (board.id === 'arduino_uno_r4_wifi' || board.id === 'arduino_uno_r3' || board.id === 'arduino_pro_mini_3v3') {
    if (gpio >= 14 && gpio <= 19) return `A${gpio - 14}`;
    return `D${gpio}`;
  }
  if (board.id === 'arduino_mega_2560') {
    if (gpio >= 54 && gpio <= 69) return `A${gpio - 54}`;
    return `D${gpio}`;
  }
  if (board.id === 'arduino_pro_micro') {
    if (gpio >= 18 && gpio <= 21) return `A${gpio - 18}`;
    return `D${gpio}`;
  }
  if (board.id === 'feather_m4_samd51' && gpio >= 14 && gpio <= 19) {
    return `A${gpio - 14}`;
  }
  if (naming === 'D') {
    return `D${gpio}`;
  }
  if (board.family === 'esp32' || board.family === 'esp8266' || naming === 'GPIO') {
    if (board.id === 'esp8266_d1mini' && gpio === 17) return 'A0';
    return `GPIO${gpio}`;
  }
  if (board.family === 'linux_rpi' || naming === 'BCM') return `BCM${gpio}`;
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
  const iTargetMa = Math.min(10.0, board.gpio_max_ma * 0.72);
  const rOpto = snapE24((vLogic - 1.2) / (iTargetMa / 1000));
  const actualMa = Number((((vLogic - 1.2) / rOpto) * 1000).toFixed(1));

  const is5v = vLogic >= 4.5;
  const hasFtPins = (board.five_volt_tolerant_pins?.length ?? 0) > 0;
  const shunt420Resistor = board.adc_max_v >= 4.5 ? '220 Ω 0.1%' : '150 Ω 0.1%';
  const shunt420MaxV = board.adc_max_v >= 4.5 ? '4.40V @ 20mA' : '3.00V @ 20mA';

  const adaptations: string[] = [];
  if (is5v) {
    adaptations.push(
      `Logic rail ${vLogic.toFixed(1)}V (max ${board.gpio_max_ma} mA/pin): PC817/LED series R = ${rOpto} Ω (${actualMa} mA)`,
    );
    adaptations.push(
      `5V-native ADC: 5V→3.3V dividers bypassed (1 kΩ ESD guard only); 4–20 mA shunt = ${shunt420Resistor} (${shunt420MaxV})`,
    );
    if (board.id === 'avr128db28') {
      adaptations.push('AVR128DB MVIO: PC0–PC3 run directly on VDDIO2 (e.g. 3.3V) with zero external level shifter!');
    } else if (board.id === 'ch32v003') {
      adaptations.push('CH32V003 supports 2.7–5.5V supply natively — power directly from 3.3V if interfacing 3.3V sensors!');
    } else {
      adaptations.push('3.3V-only I2C/SPI sensors require a BSS138 level shifter (5V↔3.3V)');
    }
  } else if (board.family !== 'pico' || board.id !== 'pico_w') {
    adaptations.push(
      `${board.short_name} (3.3V logic · ${board.gpio_max_ma} mA max): I2C=${formatBoardGpioLabel(board, board.default_i2c_sda)}/${formatBoardGpioLabel(board, board.default_i2c_scl)}, SPI=${formatBoardGpioLabel(board, board.default_spi_mosi ?? 0)}/${formatBoardGpioLabel(board, board.default_spi_miso ?? 0)}/${formatBoardGpioLabel(board, board.default_spi_sck ?? 0)}`,
    );
    if (hasFtPins) {
      const sample = (board.five_volt_tolerant_pins ?? [])
        .slice(0, 6)
        .map((g) => formatBoardGpioLabel(board, g))
        .join(', ');
      adaptations.push(
        `5V-tolerant FT digital pins (${sample}…) safely accept 5V logic inputs directly without a resistor divider (ADCs still strictly ≤3.3V!).`,
      );
    }
    if (board.gpio_max_ma <= 8) {
      adaptations.push(`Low ${board.gpio_max_ma} mA GPIO limit → optocoupler/LED series R scaled up to ${rOpto} Ω (${actualMa} mA)`);
    }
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
    needs5vShiftForModules: !is5v && !hasFtPins,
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
  const trimmed = rawLabel.trim();
  if (/^220\s*[Ωω]?$/i.test(trimmed) && (scaling.board.logic_voltage_v >= 4.5 || scaling.board.gpio_max_ma <= 8)) {
    return scaling.optoSeriesResistor;
  }
  if (scaling.board.logic_voltage_v < 4.5) return rawLabel;
  if (/^150\s*[Ωω]/i.test(trimmed)) return scaling.shunt420Resistor;
  if (/^2\.2\s*k[Ωω]?$/i.test(trimmed)) return '1 kΩ (5V direct)';
  if (/^3\.3\s*k[Ωω]?$/i.test(trimmed)) return 'N/A (5V ADC)';
  return rawLabel;
}

/**
 * Slots a portable list of role-based PinBindings onto valid, conflict-free hardware pins
 * for any target MCU board (SPI, I2C, UART, ADC, and general digital GPIOs).
 */
export function remapPinsForBoard(
  pins: PinBinding[],
  targetBoardId?: string | null,
  opts?: { spiSlave?: boolean; occupiedGpios?: Set<number> },
): PinBinding[] {
  const board = getBoardProfile(targetBoardId);
  const used = new Set<number>(opts?.occupiedGpios ?? []);
  const spiSlave = Boolean(opts?.spiSlave);
  const isFullPico = board.id === 'pico_w' || board.id === 'pico_2_w' || board.id === 'pico_usb';

  const pickFree = (pool: number[], preferred?: number): number => {
    if (preferred != null && pool.includes(preferred) && !used.has(preferred)) {
      return preferred;
    }
    const found = pool.find((g) => !used.has(g));
    if (found != null) return found;
    return preferred ?? pool[0] ?? 2;
  };

  return pins.map((pin) => {
    let chosen: number;
    if (pin.mode === 'i2c_sda') {
      chosen = board.default_i2c_sda;
    } else if (pin.mode === 'i2c_scl') {
      chosen = board.default_i2c_scl;
    } else if (pin.mode === 'uart_tx') {
      chosen = pickFree(board.valid_gpios, board.default_uart_tx);
    } else if (pin.mode === 'uart_rx') {
      chosen = pickFree(board.valid_gpios, board.default_uart_rx);
    } else if (pin.mode === 'spi_mosi') {
      const def = isFullPico && !spiSlave ? 19 : (board.default_spi_mosi ?? 16);
      chosen = pickFree(board.valid_gpios, def);
    } else if (pin.mode === 'spi_miso') {
      const def = isFullPico && !spiSlave ? 16 : (board.default_spi_miso ?? 19);
      chosen = pickFree(board.valid_gpios, def);
    } else if (pin.mode === 'spi_sck') {
      chosen = pickFree(board.valid_gpios, board.default_spi_sck ?? 18);
    } else if (pin.mode === 'spi_cs') {
      chosen = pickFree(board.valid_gpios, board.default_spi_cs ?? 17);
    } else if (pin.mode === 'adc' || pin.mode === 'adc_ac_rms' || pin.mode === 'adc_4_20ma') {
      chosen =
        board.adc_gpios.length > 0
          ? pickFree(board.adc_gpios, board.adc_gpios.includes(pin.gpio) ? pin.gpio : board.adc_gpios[0])
          : pickFree(board.valid_gpios, board.default_i2c_sda);
    } else {
      const pref = board.valid_gpios.includes(pin.gpio) ? pin.gpio : undefined;
      chosen = pickFree(board.valid_gpios, pref);
    }
    if (pin.mode !== 'i2c_sda' && pin.mode !== 'i2c_scl') {
      used.add(chosen);
    }
    return { ...pin, gpio: chosen };
  });
}
