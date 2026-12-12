import {
  encodePortPinToGpio,
  formatBoardGpioLabel,
  getBoardProfile,
  isBoardPin5vTolerant,
  remapPinsForBoard,
} from './mcuBoards';
import {
  generatePicoSdkSpiSlaveC,
  parseHexOrCArray,
} from './spiSlaveUtils';
import type {
  CatalogHardware,
  ComponentKind,
  HandshakeSerialConfig,
  HandshakeStep,
  McuBoardProfile,
  ModulePinGuide,
  PinBinding,
  PinPullMode,
  SpiSlaveConfig,
  SpiSlaveIndexOp,
  SpiSlaveRule,
} from './types';

export type CodeFramework =
  | 'pico_sdk_c'
  | 'arduino_cpp'
  | 'esp_idf_c'
  | 'micropython'
  | 'circuitpython'
  | 'linux_rpi_py'
  | 'avr_bare_c'
  | 'avr_modern_c'
  | 'stm32_hal_c'
  | 'ch32fun_c'
  | 'pic_xc8_c'
  | 'msp430_c'
  | 'stm8_sdcc_c'
  | 'mcs51_sdcc_c'
  | 'nrf_zephyr_c'
  | 'samd_sercom_c'
  | 'generic';

export type ParserRoleHint =
  | 'auto'
  | 'spi_slave'
  | 'uart_serial'
  | 'i2c_device'
  | 'gpio_handshake';

export interface ParserHints {
  /** Force or guide the primary hardware role when custom/bit-banged code is ambiguous */
  roleHint?: ParserRoleHint;
  /** Explicitly override whether SPI Slave MISO floats High-Z (tri-state) when CS is idle */
  misoHighZ?: boolean | null;
  /** Override SPI Mode (0..3) */
  spiMode?: 0 | 1 | 2 | 3 | null;
  /** Override UART baud rate */
  uartBaud?: number | null;
  /** Override CS active-low polarity */
  csActiveLow?: boolean | null;
  /** Explicit user pin role teaching map: symbol or GPIO string -> MCUHive role (e.g. "PB1" -> "spi_miso") */
  pinRoleOverrides?: Record<string, string>;
  /** Freeform plain-English note telling the parser what this code does (e.g. "ATtiny SPI slave with high-z miso") */
  userDescription?: string;
}

export function parseNaturalLanguageHints(text?: string): Partial<ParserHints> {
  const s = (text || '').trim();
  if (!s) return {};
  const out: Partial<ParserHints> = {};
  if (/\bspi[\s_-]*slave\b|\bslave\s+spi\b|\bspi\s+peripheral\b|\bspi\s+responder\b|\busi\s+spi\b/i.test(s)) {
    out.roleHint = 'spi_slave';
  } else if (/\buart\b|\bserial\b|\brs[-_ ]?485\b|\brs[-_ ]?232\b|\bmodbus\b|\btty(?:AMA|S|USB)\b/i.test(s)) {
    out.roleHint = 'uart_serial';
  } else if (/\bi2c\b|\btwi\b|\bsmbus\b/i.test(s)) {
    out.roleHint = 'i2c_device';
  } else if (/\bhandshake\b|\bpulse\b|\btiming\b|\bbit[-_ ]?bang\b/i.test(s)) {
    out.roleHint = 'gpio_handshake';
  }
  if (/\b(?:high[-_ ]?z|hi[-_ ]?z|tri[-_ ]?state|tristate|float(?:ing)?|open[-_ ]?drain)\b/i.test(s)) {
    out.misoHighZ = true;
    if (!out.roleHint && /\bmiso\b|\bspi\b|\bcs\b|\bsck\b|\bdo\b/i.test(s)) {
      out.roleHint = 'spi_slave';
    }
  }
  const mm = s.match(/\bmode\s*([0-3])\b/i);
  if (mm) out.spiMode = Number(mm[1]) as 0 | 1 | 2 | 3;
  const bm = s.match(/\b(300|1200|2400|4800|9600|14400|19200|38400|57600|115200|230400|250000|460800|921600)\s*(?:bps|baud)?\b/i);
  if (bm) out.uartBaud = parseInt(bm[1], 10);
  if (/\bcs\s*(?:active\s*)?high\b/i.test(s)) out.csActiveLow = false;
  else if (/\bcs\s*(?:active\s*)?low\b/i.test(s)) out.csActiveLow = true;
  return out;
}

export interface ExtractedPinInfo {
  role: string;
  mode: string;
  sourceGpio: number;
  sourceSymbol?: string;
  pull?: PinPullMode | null;
}

export interface HandshakeImportResult {
  framework: CodeFramework;
  frameworkLabel: string;
  detectedBoardId: string;
  suggestedName: string;
  suggestedCategory: string;
  suggestedKind: ComponentKind;
  suggestedSupplyVoltage: string;
  suggestedDescription: string;
  pins: PinBinding[];
  extractedPins: ExtractedPinInfo[];
  pinGuide: ModulePinGuide[];
  steps: HandshakeStep[];
  serial: HandshakeSerialConfig | null;
  spiSlave: SpiSlaveConfig | null;
  highlights: string[];
  warnings: string[];
}

export interface BoardPortabilityReport {
  sourceBoard: McuBoardProfile;
  targetBoard: McuBoardProfile;
  remappedPins: Array<{
    role: string;
    mode: string;
    pull?: PinPullMode | null;
    sourceGpio: number;
    sourceLabel: string;
    targetGpio: number;
    targetLabel: string;
  }>;
  targetPinBindings: PinBinding[];
  notes: string[];
  warnings: string[];
  runtimeMode: 'native_mcuhive' | 'native_pico_slave' | 'export_code_recommended';
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function parseNumLiteral(raw: string): number | null {
  const s = raw.trim().replace(/[uUlL]+$/, '');
  if (!s) return null;
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16);
  if (/^0b[01]+$/i.test(s)) return parseInt(s.slice(2), 2);
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  // Arduino analog / digital shorthand (A0..A15, D0..D13)
  const am = s.match(/^A(\d+)$/i);
  if (am) return 14 + parseInt(am[1], 10);
  const dm = s.match(/^(?:D|GP|GPIO)(\d+)$/i);
  if (dm) return parseInt(dm[1], 10);
  // Port-based pin literals: PA7, PB6, PC5, PD1, RC4, P1.7, P1_5
  const portEnc = encodePortPinToGpio(s);
  if (portEnc !== null) return portEnc;
  // STM32 GPIO_PIN_0..15
  const stmPin = s.match(/^GPIO_PIN_(\d{1,2})$/i);
  if (stmPin) return parseInt(stmPin[1], 10);
  // AVR/MSP BIT0..7 / PIN0_bm..PIN7_bm
  const bitm = s.match(/^(?:BIT|PIN)(\d)(?:_bm)?$/i);
  if (bitm) return parseInt(bitm[1], 10);
  return null;
}

function toHexByte(v: number): string {
  return `0x${(v & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
}

function normalizeRoleName(sym: string): string {
  let r = sym
    .trim()
    .replace(/^(?:PIN_|GPIO_|IO_|PORT_|P_)/i, '')
    .replace(/(?:_PIN|_GPIO|_NUM|_LINE)$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!r) r = 'sig';
  if (/^(mosi|sdi|spi_mosi|spi0_mosi|spi_rx|data_in|din|di|usi_di)$/.test(r)) return 'spi_mosi';
  if (/^(miso|sdo|spi_miso|spi0_miso|spi_tx|data_out|dout|do|usi_do)$/.test(r)) return 'spi_miso';
  if (/^(sck|sclk|spi_sck|spi_clk|spi0_sck|usck|usi_sck|usi_clk)$/.test(r)) return 'spi_sck';
  if (/^(cs|csn|ncs|ss|nss|spi_cs|spi_ss|chip_select|slave_select)$/.test(r)) return 'spi_cs';
  if (/^(tx|txd|uart_tx|uart0_tx|uart1_tx|serial_tx|ser_tx|tty_tx)$/.test(r)) return 'uart_tx';
  if (/^(rx|rxd|uart_rx|uart0_rx|uart1_rx|serial_rx|ser_rx|tty_rx)$/.test(r)) return 'uart_rx';
  if (/^(sda|i2c_sda)$/.test(r)) return 'sda';
  if (/^(scl|i2c_scl)$/.test(r)) return 'scl';
  if (/^(rst|reset|nrst|xrst)$/.test(r)) return 'reset';
  if (/^(en|enable|ce|wake|wakeup|pwr_en)$/.test(r)) return 'enable';
  if (/^(rdy|ready|drdy|busy|int|irq)$/.test(r)) return 'ready';
  if (/^(de|re|de_re|rs485_de|dir)$/.test(r)) return 'de_re';
  return r;
}

function inferModeFromRole(role: string, fallback = 'digital_out'): string {
  if (role === 'spi_mosi') return 'spi_mosi';
  if (role === 'spi_miso') return 'spi_miso';
  if (role === 'spi_sck') return 'spi_sck';
  if (role === 'spi_cs') return 'spi_cs';
  if (role === 'uart_tx') return 'uart_tx';
  if (role === 'uart_rx') return 'uart_rx';
  if (role === 'sda') return 'i2c_sda';
  if (role === 'scl') return 'i2c_scl';
  if (role === 'ready' || role === 'cts' || role === 'ack' || role === 'trigger_in') return 'digital_in';
  if (role.includes('adc') || role.includes('analog')) return 'adc';
  return fallback;
}

export function detectCodeFramework(code: string, filename?: string): {
  framework: CodeFramework;
  label: string;
  boardId: string;
} {
  const fn = (filename ?? '').toLowerCase();
  const hasPico =
    /pico\/stdlib\.h|hardware\/spi\.h|hardware\/uart\.h|hardware\/i2c\.h|spi_get_hw|gpio_put\s*\(|tight_loop_contents|time_us_32\s*\(/i.test(
      code,
    );
  const hasCh32Fun =
    /ch32fun\.h|ch32v00x\.h|ch32v20x\.h|\bfunPinMode\b|\bfunDigitalWrite\b|RCC->APB2PCENR|SPI1->DATAR|WCH-Interrupt-fast/i.test(
      code,
    );
  const hasStm32Hal =
    /stm32[fglch]\d+xx_hal\.h|HAL_GPIO_WritePin|HAL_GPIO_ReadPin|HAL_SPI_|HAL_I2C_|HAL_UART_|LL_GPIO_/i.test(
      code,
    );
  const hasPicXc8 =
    /<xc\.h>|<pic1[268]f|\bTRIS[A-E](?:bits|\d)|\bLAT[A-E](?:bits|\d)|\bSSPBUF\b|\bSSPCON1\b|__delay_ms\s*\(/i.test(
      code,
    );
  const hasMsp430 =
    /<msp430\.h>|\bWDTCTL\b|\bUCB0(?:TXBUF|RXBUF|CTL0|CTLW0)\b|\bUCA0(?:TXBUF|RXBUF)\b|#pragma\s+vector\s*=/i.test(
      code,
    );
  const hasStm8 =
    /<stm8s\.h>|\bSPI_IRQ_VECTOR\b|\bP[A-G]_(?:DDR|ODR|IDR)\b|__interrupt\s*\(\s*\w+\s*\)/i.test(
      code,
    );
  const hasMcs51 =
    /<8051\.h>|<mcs51\/|<stc8[9g]\w*\.h>|\bsbit\b|\bSBUF\b|\bSPDAT\b/i.test(code);
  const hasZephyrNrf =
    /zephyr\/drivers\/|nrfx_spis|nrf_gpio_|gpio_pin_set_dt|i2c_write_dt|\bk_msleep\s*\(/i.test(
      code,
    );
  const hasAvrModern =
    /\bPORT[A-F]\.(?:DIRSET|DIRCLR|OUTSET|OUTCLR|IN)\b|\bSPI0\.(?:CTRLA|DATA|INTFLAGS)\b|\bUSART0\.TXDATAL\b/i.test(
      code,
    );
  const hasSamdSercom =
    /\bSERCOM\d\b|PORT->Group\[|PIO_SERCOM/i.test(code);
  const hasEspIdf =
    /driver\/gpio\.h|driver\/spi_slave\.h|driver\/uart\.h|gpio_set_level\s*\(|vTaskDelay\s*\(|spi_slave_initialize/i.test(
      code,
    );
  const hasArduino =
    /\bvoid\s+setup\s*\(|\bvoid\s+loop\s*\(|\bpinMode\s*\(|\bdigitalWrite\s*\(|\bSerial\d?\.begin\s*\(|\bWire\.beginTransmission/i.test(
      code,
    );
  const hasAvrBare =
    /<avr\/io\.h>|<avr\/interrupt\.h>|<util\/delay\.h>|\bDDR[A-D]\b|\bPORT[A-D]\b|\bPIN[A-D]\b|\bUSICR\b|\bUSIDR\b|\bUSISR\b|\bUSIBR\b|\bGIMSK\b|\bPCMSK\b|\bSPCR\b|ISR\s*\(\s*(?:SPI_STC_vect|USI_OVF_vect|PCINT0_vect|INT0_vect)/i.test(
      code,
    );
  const hasCircuitPy =
    /\bimport\s+board\b|\bdigitalio\b|\bbusio\b|\bboard\.(?:GP|D)\d+/i.test(code);
  const hasRpiPy =
    /\bimport\s+RPi\.GPIO\b|\bgpiozero\b|\bsmbus2?\b|\bpigpio\b|\bgpiod\b|\bspidev\b|\/dev\/(?:ttyAMA\d|ttyS\d|serial\d|spidev\d|i2c-\d)|\bimport\s+serial\b/i.test(code);
  const hasMicroPy =
    /\bfrom\s+machine\s+import\b|\bmachine\.Pin\b|\bmachine\.UART\b|\bmachine\.SPI\b|\bmachine\.I2C\b|\btime\.sleep_ms\b|\bfrom\s+microbit\s+import\b/i.test(
      code,
    );

  if (hasPico) {
    const isZero = /rp2040[-_ ]?zero/i.test(code + fn);
    const isXiao = /xiao[-_ ]?rp2040/i.test(code + fn);
    return {
      framework: 'pico_sdk_c',
      label: 'Raspberry Pi Pico SDK (C/C++)',
      boardId: isXiao ? 'xiao_rp2040' : isZero ? 'rp2040_zero' : 'pico_w',
    };
  }
  if (hasCh32Fun) {
    const isV203 = /ch32v20|144\s*MHz|PA7/i.test(code + fn);
    return {
      framework: 'ch32fun_c',
      label: isV203 ? 'WCH CH32V203 (ch32fun C)' : 'WCH CH32V003 (ch32fun C)',
      boardId: isV203 ? 'ch32v203' : 'ch32v003',
    };
  }
  if (hasStm32Hal) {
    const isF4 = /stm32f4|black\s*pill|f411/i.test(code + fn);
    return {
      framework: 'stm32_hal_c',
      label: isF4 ? 'STM32F4 Cube HAL / LL (C)' : 'STM32F1 Cube HAL / LL (C)',
      boardId: isF4 ? 'stm32f411_blackpill' : 'stm32f103_bluepill',
    };
  }
  if (hasPicXc8) {
    return { framework: 'pic_xc8_c', label: 'Microchip PIC XC8 (C)', boardId: 'pic16f18446' };
  }
  if (hasMsp430) {
    return { framework: 'msp430_c', label: 'TI MSP430 (USCI / C)', boardId: 'msp430g2553' };
  }
  if (hasStm8) {
    return { framework: 'stm8_sdcc_c', label: 'ST STM8S (SDCC / SPL C)', boardId: 'stm8s103f3' };
  }
  if (hasMcs51) {
    return { framework: 'mcs51_sdcc_c', label: '8051 / STC / MS51 (SDCC C)', boardId: 'stc89c52' };
  }
  if (hasZephyrNrf) {
    return { framework: 'nrf_zephyr_c', label: 'Nordic nRF52 / Zephyr RTOS (C)', boardId: 'xiao_nrf52840' };
  }
  if (hasAvrModern) {
    const isDb = /avr128d|mvio|VDDIO2/i.test(code + fn);
    return {
      framework: 'avr_modern_c',
      label: isDb ? 'Modern AVR-Dx UPDI (C)' : 'Modern tinyAVR 1/2-Series UPDI (C)',
      boardId: isDb ? 'avr128db28' : 'attiny1616',
    };
  }
  if (hasSamdSercom) {
    const isM4 = /samd51|feather.*m4/i.test(code + fn);
    return {
      framework: 'samd_sercom_c',
      label: isM4 ? 'Microchip SAMD51 SERCOM (C/C++)' : 'Microchip SAMD21 SERCOM (C/C++)',
      boardId: isM4 ? 'feather_m4_samd51' : 'xiao_samd21',
    };
  }
  if (hasEspIdf) {
    const isS3 = /esp32s3|esp32-s3|GPIO_NUM_3[89]|GPIO_NUM_4\d/i.test(code + fn);
    const isC6 = /esp32c6|esp32-c6/i.test(code + fn);
    const isH2 = /esp32h2|esp32-h2/i.test(code + fn);
    const isS2 = /esp32s2|esp32-s2/i.test(code + fn);
    const isC3 = /esp32c3|esp32-c3/i.test(code + fn);
    return {
      framework: 'esp_idf_c',
      label: 'ESP-IDF (C/C++)',
      boardId: isS3
        ? 'esp32_s3'
        : isC6
          ? 'esp32_c6'
          : isH2
            ? 'esp32_h2'
            : isS2
              ? 'esp32_s2'
              : isC3
                ? 'esp32_c3'
                : 'esp32_devkit',
    };
  }
  if (hasAvrBare && !hasArduino) {
    const isTiny85 = /attiny(?:85|45|25|84|13)|USICR|USIDR|USISR|USIBR|USI_OVF_vect|GIMSK|PCMSK|digispark/i.test(code + fn);
    return {
      framework: 'avr_bare_c',
      label: isTiny85 ? 'ATtiny85 Bare-Metal AVR / USI (C)' : 'Classic AVR Bare-Metal (avr-gcc C)',
      boardId: isTiny85 ? 'attiny85' : 'arduino_uno_r3',
    };
  }
  if (hasArduino || fn.endsWith('.ino')) {
    const isTeensy = /SPISlave_T4|IMXRT1062|teensy/i.test(code + fn);
    const isProMicro = /pro\s*micro|atmega32u4|leonardo|Keyboard\.h/i.test(code + fn);
    const isTiny85 = /attiny(?:85|45|25|84|13)|TinyWire|USICR|USIDR|USI_OVF_vect|digispark/i.test(code + fn);
    const isEsp32S3 = /esp32[-_ ]?s3/i.test(code + fn);
    const isEsp32C6 = /esp32[-_ ]?c6/i.test(code + fn);
    const isEsp32 = /esp32|WiFi\.h|Serial2\.begin|HSPI|VSPI|spi_slave/i.test(code);
    const isEsp8266 = /ESP8266|D1_MINI|NODEMCU/i.test(code);
    const isMega = /MEGA|Serial3|PIN_\w+\s+5[0-3]/i.test(code);
    return {
      framework: 'arduino_cpp',
      label: isTeensy
        ? 'Teensyduino (C++)'
        : isTiny85
          ? 'Arduino ATtiny85 (C++)'
          : isEsp32
            ? 'Arduino-ESP32 (C++)'
            : isEsp8266
              ? 'Arduino-ESP8266 (C++)'
              : 'Arduino (C++)',
      boardId: isTeensy
        ? 'teensy_40'
        : isTiny85
          ? 'attiny85'
          : isProMicro
            ? 'arduino_pro_micro'
            : isEsp32S3
              ? 'esp32_s3'
              : isEsp32C6
                ? 'esp32_c6'
                : isEsp32
                  ? 'esp32_devkit'
                  : isEsp8266
                    ? 'esp8266_d1mini'
                    : isMega
                      ? 'arduino_mega_2560'
                      : 'arduino_uno_r3',
    };
  }
  if (hasCircuitPy) {
    const isSamd = /samd21|xiao.*samd|qt_?py/i.test(code + fn);
    const isNrf = /nrf52840/i.test(code + fn);
    return {
      framework: 'circuitpython',
      label: 'CircuitPython',
      boardId: isNrf ? 'xiao_nrf52840' : isSamd ? 'xiao_samd21' : 'pico_w',
    };
  }
  if (hasRpiPy) {
    return { framework: 'linux_rpi_py', label: 'Raspberry Pi Linux Python', boardId: 'linux_rpi' };
  }
  if (hasMicroPy || fn.endsWith('.py')) {
    const isMicrobit = /from\s+microbit\s+import|microbit\./i.test(code);
    const isEsp = /esp32|GPIO\s*2[123]|Pin\(\s*2[13]/i.test(code);
    return {
      framework: 'micropython',
      label: isMicrobit ? 'BBC micro:bit MicroPython' : 'MicroPython',
      boardId: isMicrobit ? 'microbit_v2' : isEsp ? 'esp32_devkit' : 'pico_w',
    };
  }
  return { framework: 'generic', label: 'C / Python Microcontroller Code', boardId: 'pico_w' };
}

function stripCCommentsKeepNewlines(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function extractByteArrays(code: string): Map<string, number[]> {
  const arrays = new Map<string, number[]>();
  // Support PROGMEM, __code (SDCC), __flash (AVR), static/const/volatile qualifiers
  const cArrRe =
    /(?:static\s+|const\s+|volatile\s+|PROGMEM\s+|__code\s+|__flash\s+)*(?:uint8_t|unsigned\s+char|byte|char)\s+([A-Za-z_]\w*)\s*\[\s*\d*\s*\]\s*(?:PROGMEM\s*|__code\s*|__flash\s*|__attribute__\s*\(\([^)]*\)\)\s*)*=\s*\{([\s\S]*?)\}\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = cArrRe.exec(code)) !== null) {
    const bytes = parseHexOrCArray(m[2]);
    if (bytes.length > 0) arrays.set(m[1], bytes);
  }
  const pyArrRe =
    /\b([A-Za-z_]\w*)\s*=\s*(?:bytes|bytearray)\s*\(\s*\[([\s\S]*?)\]\s*\)/g;
  while ((m = pyArrRe.exec(code)) !== null) {
    const bytes = parseHexOrCArray(m[2]);
    if (bytes.length > 0) arrays.set(m[1], bytes);
  }
  return arrays;
}

function extractConstants(code: string): Map<string, number> {
  const consts = new Map<string, number>();
  // C #define NAME VALUE
  const defRe = /^\s*#define\s+([A-Za-z_]\w*)\s+([^\s/*;]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = defRe.exec(code)) !== null) {
    const v = parseNumLiteral(m[2]);
    if (v !== null) consts.set(m[1], v);
  }
  // C/C++ const int/uint8_t/uint32_t NAME = VALUE;
  const cConstRe =
    /\b(?:static\s+)?(?:const(?:expr)?\s+)?(?:int|uint8_t|uint16_t|uint32_t|unsigned\s+int|byte)\s+([A-Za-z_]\w*)\s*=\s*([^;,\n]+);/g;
  while ((m = cConstRe.exec(code)) !== null) {
    const v = parseNumLiteral(m[2]);
    if (v !== null) consts.set(m[1], v);
  }
  // Python UPPER_CASE = VALUE
  const pyConstRe = /^\s*([A-Z][A-Z0-9_]{1,32})\s*=\s*(0x[0-9a-fA-F]+|\d+)\b/gm;
  while ((m = pyConstRe.exec(code)) !== null) {
    const v = parseNumLiteral(m[2]);
    if (v !== null) consts.set(m[1], v);
  }
  return consts;
}

function detectMisoHighZ(rawCode: string, cleanCode: string, hints?: ParserHints): boolean {
  if (typeof hints?.misoHighZ === 'boolean') return hints.misoHighZ;
  // Explicit comments or symbol names mentioning High-Z / tri-state MISO
  if (
    /high[-_ ]?z\s*(?:miso|do\b|out|mode|when|idle)|hi[-_ ]?z\s*(?:miso|do\b|out)|tri[-_ ]?state\s*(?:miso|do\b|spi|out)|(?:miso|usido|pin_do)\b[^;\n]{0,36}(?:high[-_ ]?z|hi[-_ ]?z|tri[-_ ]?state|tristate|float|release|input)|(?:float|release|disable)\s*(?:the\s*)?(?:miso|do\b)/i.test(
      rawCode,
    )
  ) {
    return true;
  }
  // AVR / ATtiny DDR direction toggling on MISO / DO / PB1 (the classic ATtiny USI High-Z MISO idiom!)
  const hasDdrSet = /\bDDR[A-F]\s*\|=\s*[^;\n]*(?:MISO|SDO|\bDO\b|PB1|1\s*<<\s*1|_BV\s*\(\s*(?:PB1|1|PIN_MISO|MISO|DO)\s*\))/i.test(cleanCode);
  const hasDdrClr = /\bDDR[A-F]\s*&=\s*~\s*[^;\n]*(?:MISO|SDO|\bDO\b|PB1|1\s*<<\s*1|_BV\s*\(\s*(?:PB1|1|PIN_MISO|MISO|DO)\s*\))/i.test(cleanCode);
  if (hasDdrSet && hasDdrClr) return true;
  // Also catch general DDRB &= ~(...) inside CS-high / PCINT handler while DDRB |= (...) exists elsewhere
  if (/\bDDR[A-F]\s*\|=/i.test(cleanCode) && /\bDDR[A-F]\s*&=\s*~/i.test(cleanCode) && /\b(?:USICR|USIDR|USISR|PCINT0_vect|INT0_vect|MISO|DO\b)\b/i.test(cleanCode)) {
    return true;
  }
  // Arduino pinMode(MISO, INPUT) + pinMode(MISO, OUTPUT) toggling
  if (
    /pinMode\s*\([^,)]*(?:MISO|SDO|\bDO\b)[^,)]*,\s*INPUT\s*\)/i.test(cleanCode) &&
    /pinMode\s*\([^,)]*(?:MISO|SDO|\bDO\b)[^,)]*,\s*OUTPUT\s*\)/i.test(cleanCode)
  ) {
    return true;
  }
  // Modern tinyAVR / AVR-Dx DIRSET + DIRCLR toggling
  if (/\bPORT[A-F]\.DIRSET\b/i.test(cleanCode) && /\bPORT[A-F]\.DIRCLR\b/i.test(cleanCode)) {
    return true;
  }
  // RP2040 / PL022 hardware SOD bit or Pico SDK gpio_set_dir toggling on MISO
  if (
    /SPI_SSPCR1_SOD_BITS|SSPCR1\b[^;\n]*(?:SOD|0x0E|0x08)/i.test(cleanCode) ||
    (/gpio_set_dir\s*\([^,)]*MISO[^,)]*,\s*(?:GPIO_IN|false|0)\s*\)/i.test(cleanCode) &&
      /gpio_set_dir\s*\([^,)]*MISO[^,)]*,\s*(?:GPIO_OUT|true|1)\s*\)/i.test(cleanCode))
  ) {
    return true;
  }
  return false;
}

function extractSpiSlaveFromCode(
  rawCode: string,
  cleanCode: string,
  consts: Map<string, number>,
  arrays: Map<string, number[]>,
  highlights: string[],
  warnings: string[],
  hints?: ParserHints,
): SpiSlaveConfig | null {
  const hasExplicitSpiSlaveHw =
    /spi_set_slave(?:_mode)?\s*\(\s*[^,]+,\s*(?:true|1)\s*\)|spi_slave_initialize|SPCR\s*(?:\|)?=\s*[^;\n]*\bSPE\b|ISR\s*\(\s*(?:SPI_STC_vect|USI_OVF_vect|SPI0_INT_vect)\s*\)|\bUSICR\b|\bUSIDR\b|\bUSISR\b|\bUSIBR\b|\bUSIWM0\b|\bUSICS1\b|SPI0\.CTRLA\s*(?:\|)?=[\s\S]{0,80}SPI_ENABLE_bm|SPI_MODE_SLAVE|SPI1->DATAR|SPI1_IRQHandler|SSPCON1\s*=\s*0x2[45]|SSPBUF|UCB0CTL0\s*=\s*[^;\n]*UCSYNC|UCB0TXBUF|SPI_IRQ_VECTOR|SPI_DR\s*=|nrfx_spis|nordic,nrf-spis|SPISlave_T4|SERCOM\d.*MODE.*0x2|SSPCR1.*MS|STATE_COMMAND/i.test(
      cleanCode,
    );
  const hasSpiPinSignals =
    /(?:\bMISO\b|\bSDO\b|\bPIN_DO\b|\bUSI_DO\b)/i.test(rawCode) &&
    /(?:\bSCK\b|\bSCLK\b|\bUSCK\b|\bCLK\b)/i.test(rawCode) &&
    /(?:\bCS\b|\bSS\b|\bCSN\b|\bNCS\b|\bCHIP_SELECT\b)/i.test(rawCode);
  const hasBitBangSlavePattern =
    hasSpiPinSignals &&
    (/\b(?:PCINT0_vect|INT0_vect|GIMSK|PCMSK|attachInterrupt)\b/i.test(cleanCode) ||
      (/\bPIN[A-F]\b/i.test(cleanCode) && /\bDDR[A-F]\s*&=\s*~/i.test(cleanCode)) ||
      /<<=\s*1|>>=\s*1|0x80/i.test(cleanCode));
  const hasCommentSlaveCue =
    /\bspi[\s_-]*slave\b|\bslave[\s_-]*spi\b|\bhigh[-_ ]?z\s*miso\b|\btri[-_ ]?state\s*miso\b/i.test(rawCode);

  const forcedByUser = hints?.roleHint === 'spi_slave';
  const suppressedByUser =
    hints?.roleHint && hints.roleHint !== 'auto' && hints.roleHint !== 'spi_slave';
  const isSpiSlave =
    !suppressedByUser &&
    (forcedByUser || hasExplicitSpiSlaveHw || hasBitBangSlavePattern || hasCommentSlaveCue);
  if (!isSpiSlave) return null;

  const misoHighZ = detectMisoHighZ(rawCode, cleanCode, hints);
  if (misoHighZ) {
    highlights.push(
      'Detected High-Z (Tri-State) MISO when CS is idle (maps to PL022 SSPCR1.SOD on Pico / DDRB tri-state on ATtiny & AVR)',
    );
  }
  if (forcedByUser && !hasExplicitSpiSlaveHw) {
    highlights.push('Applied user Parser Assist hint: treating this firmware as an SPI Slave Responder');
  }

  // SPI Mode (CPOL/CPHA or SPI_MODE0..3 or AVR USI USICS0)
  let spiMode: 0 | 1 | 2 | 3 = 0;
  if (hints?.spiMode !== undefined && hints?.spiMode !== null) {
    spiMode = hints.spiMode;
  } else {
    const cpol1 = /SPI_CPOL_1|polarity\s*=\s*1|\bCPOL\b\s*=\s*1/i.test(cleanCode);
    const cpha1 = /SPI_CPHA_1|phase\s*=\s*1|\bCPHA\b\s*=\s*1|\bUSICS0\b/i.test(cleanCode);
    if (cpol1 || cpha1) {
      spiMode = (((cpol1 ? 2 : 0) | (cpha1 ? 1 : 0)) & 3) as 0 | 1 | 2 | 3;
    } else {
      const mm = cleanCode.match(/SPI_MODE([0-3])/i);
      if (mm) spiMode = Number(mm[1]) as 0 | 1 | 2 | 3;
    }
  }

  // Baud rate hint
  let baudHz = 1000000;
  const bm = cleanCode.match(/spi_init\s*\([^,]+,\s*([0-9_]+(?:\s*\*\s*[0-9_]+)?)\s*\)/i);
  if (bm) {
    const expr = bm[1].replace(/_/g, '').trim();
    const parts = expr.split('*').map((p) => Number(p.trim()));
    if (parts.every((n) => Number.isFinite(n) && n > 0)) {
      baudHz = parts.reduce((a, b) => a * b, 1);
    }
  }

  // Bit order
  const bitOrder: 'msb' | 'lsb' = /SPI_LSB_FIRST|LSBFIRST|SPI\.LSB/i.test(cleanCode) ? 'lsb' : 'msb';

  // CS polarity
  let csActiveLow = true;
  if (typeof hints?.csActiveLow === 'boolean') {
    csActiveLow = hints.csActiveLow;
  } else if (/while\s*\(\s*!\s*gpio_get\s*\(\s*PIN_CS|while\s*\(\s*digitalRead\s*\([^)]*CS[^)]*\)\s*==\s*LOW/i.test(cleanCode)) {
    csActiveLow = true;
  } else if (/while\s*\(\s*gpio_get\s*\(\s*PIN_CS\s*\)\s*\)\s*\{[\s\S]*spi_is_readable/i.test(cleanCode)) {
    csActiveLow = false;
  }

  // Detect dynamic LUT + xorshift32 PRNG response builder (e.g. Response[128] + MY_DATA[256] + random_byte + Calculate)
  const bufDecl = cleanCode.match(/(?:static\s+)?uint8_t\s+([A-Za-z_]\w*)\s*\[\s*(\d+)\s*\]\s*;/);
  const dynBufName = bufDecl ? bufDecl[1] : null;
  const dynBufLen = bufDecl ? parseInt(bufDecl[2], 10) : 128;

  const hasXorshift =
    /\^=\s*\w+\s*<<\s*13[\s\S]{0,120}\^=\s*\w+\s*>>\s*17[\s\S]{0,120}\^=\s*\w+\s*<<\s*5/.test(cleanCode) ||
    /random_byte\s*\(/.test(cleanCode);

  let rngSeedHex = '0xA53C91E7';
  const seedMatch = cleanCode.match(/\b(?:rng_state|seed)\s*=\s*(0x[0-9a-fA-F]+|\d+)/i);
  if (seedMatch) {
    const sv = parseNumLiteral(seedMatch[1]);
    if (sv !== null) rngSeedHex = `0x${(sv >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
  }
  const rngMixTime = /time_us_32\s*\(|micros\s*\(|ticks_us\s*\(/i.test(cleanCode);

  // Random fill range: for (int i = 64; i < 128; i++) Response[i] = random_byte();
  let randomStart = 64;
  let randomEnd = dynBufLen;
  const randLoop = cleanCode.match(
    /for\s*\(\s*(?:int|size_t|uint\d+_t)?\s*\w+\s*=\s*(\d+)\s*;\s*\w+\s*<\s*(\d+)\s*;[^)]*\)\s*\{?\s*\w+\s*\[\s*\w+\s*\]\s*=\s*random_byte\s*\(/i,
  );
  if (randLoop) {
    randomStart = parseInt(randLoop[1], 10);
    randomEnd = parseInt(randLoop[2], 10);
  }

  // LUT calculation range: for (int i = 3; i < 64; i++) Response[i] = Calculate(i);
  let calcStart = 3;
  let calcEnd = randomStart;
  let calcSourceOffset = 64;
  let calcIndexOp: SpiSlaveIndexOp = 'add_i';
  let lutName: string | null = null;
  let lutBytes: number[] = [];

  const calcLoopRe =
    /for\s*\(\s*(?:int|size_t|uint\d+_t)?\s*\w+\s*=\s*(\d+)\s*;\s*\w+\s*<\s*(\d+)\s*;[^)]*\)\s*\{?\s*\w+\s*\[\s*\w+\s*\]\s*=\s*([A-Za-z_]\w*)\s*\(\s*([^)]*)\)/gi;
  let clm: RegExpExecArray | null;
  while ((clm = calcLoopRe.exec(cleanCode)) !== null) {
    const fnName = clm[3];
    if (/^(?:random_byte|rand|random|prng|next_rand)$/i.test(fnName)) continue;
    calcStart = parseInt(clm[1], 10);
    calcEnd = parseInt(clm[2], 10);
    break;
  }

  // Inspect Calculate() body for source offset, index op, and LUT array name
  const calcBodyMatch = cleanCode.match(/Calculate\s*\([^)]*\)\s*\{([\s\S]*?)\}/);
  const searchScope = calcBodyMatch ? calcBodyMatch[1] : cleanCode;
  const offMatch = searchScope.match(/(?:\w+\s*\+\s*(\d+))|(?:\[\s*\w+\s*\+\s*(\d+)\s*\])/);
  if (offMatch) {
    calcSourceOffset = parseInt(offMatch[1] ?? offMatch[2], 10);
  }
  if (/\^\s*(?:byte_no|i)\b/.test(searchScope)) calcIndexOp = 'xor_i';
  else if (/-\s*(?:byte_no|i)\b/.test(searchScope)) calcIndexOp = 'sub_i';
  else if (/\+\s*(?:byte_no|i)\b/.test(searchScope)) calcIndexOp = 'add_i';

  const lutRet =
    searchScope.match(/return\s+(?:pgm_read_byte\s*\(\s*&?\s*)?([A-Za-z_]\w*)\s*\[/) ||
    searchScope.match(/pgm_read_byte\s*\(\s*&?\s*([A-Za-z_]\w*)\s*\[/);
  if (lutRet && arrays.has(lutRet[1])) {
    lutName = lutRet[1];
    lutBytes = arrays.get(lutRet[1]) ?? [];
  } else {
    for (const [name, bytes] of arrays.entries()) {
      if (bytes.length >= 64) {
        lutName = name;
        lutBytes = bytes;
        break;
      }
    }
  }

  // Fixed header assignments: Response[0] = 0x9A; Response[1] = 0x2F; Response[2] = 0x21;
  const headerMap = new Map<number, number>();
  if (dynBufName) {
    const hdrRe = new RegExp(`\\b${dynBufName}\\s*\\[\\s*(\\d+)\\s*\\]\\s*=\\s*(0x[0-9a-fA-F]+|\\d+)`, 'g');
    let hm: RegExpExecArray | null;
    while ((hm = hdrRe.exec(cleanCode)) !== null) {
      const idx = parseInt(hm[1], 10);
      const val = parseNumLiteral(hm[2]);
      if (val !== null) headerMap.set(idx, val & 0xff);
    }
  }
  let headerOffset = 0;
  const headerBytes: number[] = [];
  if (headerMap.size > 0) {
    const sortedIdx = Array.from(headerMap.keys()).sort((a, b) => a - b);
    headerOffset = sortedIdx[0];
    const maxIdx = sortedIdx[sortedIdx.length - 1];
    for (let k = headerOffset; k <= maxIdx; k++) {
      headerBytes.push(headerMap.get(k) ?? 0);
    }
  }

  // Collect all CMD_* and *_CMD constants
  const cmdEntries: Array<{ sym: string; name: string; opcode: number }> = [];
  for (const [sym, val] of consts.entries()) {
    if ((/^CMD_/i.test(sym) || /_CMD$/i.test(sym)) && val >= 0 && val <= 255) {
      cmdEntries.push({ sym, name: sym.replace(/^CMD_|_CMD$/gi, ''), opcode: val });
    }
  }

  // Count dummy lead-in bytes for STATE_SECURITY / dynamic streaming branch
  let dynDummyBytes = 0;
  const secCmdBranch = cleanCode.match(
    /(?:command\s*==\s*CMD_SECURITY|case\s+CMD_SECURITY)[\s\S]{0,280}/i,
  );
  if (secCmdBranch && /spi_write_blocking[\s\S]{0,120}0x00|->dr\s*=\s*0/i.test(secCmdBranch[0])) {
    dynDummyBytes += 1;
  }
  const dumLt = cleanCode.match(/dummy_count\s*<\s*(\d+)/);
  if (dumLt) {
    dynDummyBytes += parseInt(dumLt[1], 10);
  }

  const rules: SpiSlaveRule[] = [];
  const handledCmds = new Set<string>();

  for (const ce of cmdEntries) {
    const branchRe = new RegExp(
      `(?:command\\s*==\\s*${ce.sym}|case\\s+${ce.sym}\\s*:)([\\s\\S]{0,420}?)(?:\\belse\\s+if\\b|\\belse\\b|\\bcase\\b|\\bbreak\\s*;)`,
      'i',
    );
    const bm2 = cleanCode.match(branchRe);
    if (!bm2) {
      // Defined command (e.g. CMD_DEVICEID 0x9F) not yet dispatched in switch — add as optional disabled rule!
      rules.push({
        id: makeId('spis'),
        enabled: false,
        name: ce.name,
        command_hex: toHexByte(ce.opcode),
        dummy_bytes: 0,
        dummy_fill_hex: null,
        response_mode: 'static',
        response_hex: '0x00',
        notes: `Imported from #define ${ce.sym} (${toHexByte(ce.opcode)}) — disabled because no handler branch was found in source`,
      });
      continue;
    }

    handledCmds.add(ce.sym);
    const body = bm2[1];

    // Check if this branch points to a direct single-byte RESPONSE_* constant
    let respConstVal: number | null = null;
    for (const [rsym, rval] of consts.entries()) {
      if (/^RESPONSE_/i.test(rsym) && new RegExp(`\\b${rsym}\\b`).test(body)) {
        respConstVal = rval & 0xff;
        break;
      }
    }

    const stateCaseMatch = cleanCode.match(
      new RegExp(`case\\s+STATE_${ce.name}\\s*:([\\s\\S]{0,800}?)(?:\\bbreak\\s*;|\\bcase\\s+STATE_)`, 'i'),
    );
    const stateBodyUsesDyn = Boolean(
      dynBufName &&
        stateCaseMatch &&
        new RegExp(`\\b${dynBufName}\\b`).test(stateCaseMatch[1]),
    );
    const usesDynamic =
      respConstVal === null &&
      hasXorshift &&
      lutBytes.length > 0 &&
      (/SECURITY|AUTH|CHALLENGE|KEY/i.test(ce.name) || stateBodyUsesDyn);

    if (usesDynamic) {
      rules.push({
        id: makeId('spis'),
        enabled: true,
        name: ce.name,
        command_hex: toHexByte(ce.opcode),
        dummy_bytes: dynDummyBytes,
        dummy_fill_hex: '0x00',
        response_mode: 'lut_random',
        response_hex: '',
        total_length: dynBufLen,
        header_offset: headerOffset,
        header_hex: headerBytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' '),
        random_start: randomStart,
        random_end: randomEnd,
        rng_seed_hex: rngSeedHex,
        rng_mix_time: rngMixTime,
        rng_regen_policy: 'on_init',
        calc_start: calcStart,
        calc_end: calcEnd,
        calc_source_offset: calcSourceOffset,
        calc_index_op: calcIndexOp,
        lut_hex: lutBytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' '),
        notes: `Auto-converted from ${ce.sym} (${dynDummyBytes} dummy bytes + ${dynBufLen}B ${lutName ?? 'LUT'} + xorshift32)`,
      });
      highlights.push(
        `Converted ${ce.sym} (${toHexByte(ce.opcode)}) → ${dynDummyBytes} dummy bytes + ${dynBufLen}B Dynamic LUT (${lutName ?? 'LUT'} ${lutBytes.length}B) + xorshift32 PRNG`,
      );
    } else if (respConstVal !== null) {
      rules.push({
        id: makeId('spis'),
        enabled: true,
        name: ce.name,
        command_hex: toHexByte(ce.opcode),
        dummy_bytes: 0,
        dummy_fill_hex: null,
        response_mode: 'static',
        response_hex: toHexByte(respConstVal),
        notes: `Auto-converted from ${ce.sym} -> ${toHexByte(respConstVal)}`,
      });
      highlights.push(`Converted ${ce.sym} (${toHexByte(ce.opcode)}) → static response ${toHexByte(respConstVal)}`);
    } else {
      // Try to find a referenced static byte array or inline hex literal
      let matchedArr: number[] | null = null;
      for (const [aname, abytes] of arrays.entries()) {
        if (new RegExp(`\\b${aname}\\b`).test(body)) {
          matchedArr = abytes;
          break;
        }
      }
      const litHex = body.match(/\{\s*((?:0x[0-9a-fA-F]+|\d+)(?:\s*,\s*(?:0x[0-9a-fA-F]+|\d+))*)\s*\}/);
      const inlineBytes = litHex ? parseHexOrCArray(litHex[1]) : [];
      const finalBytes = matchedArr ?? inlineBytes;
      rules.push({
        id: makeId('spis'),
        enabled: true,
        name: ce.name,
        command_hex: toHexByte(ce.opcode),
        dummy_bytes: 0,
        dummy_fill_hex: null,
        response_mode: 'static',
        response_hex:
          finalBytes.length > 0
            ? finalBytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
            : '0x00',
        notes: `Auto-converted from ${ce.sym}`,
      });
      highlights.push(`Converted ${ce.sym} (${toHexByte(ce.opcode)}) → ${finalBytes.length || 1}B static response`);
    }
  }

  // Also check literal `case 0x..:` and `if (rx/cmd/USIDR/SPDR == 0x..)` when commands weren't #defined
  const litCaseRe = /(?:case\s+(0x[0-9a-fA-F]+)\s*:|if\s*\(\s*(?:cmd|command|rx|rx_byte|received|data|byte|b|USIDR|USIBR|SPDR)\s*==\s*(0x[0-9a-fA-F]+)\s*\)\s*\{?)([\s\S]{0,280}?)(?:break\s*;|case\s+|\belse\b|\n\s*\})/gi;
  let lcm: RegExpExecArray | null;
  while ((lcm = litCaseRe.exec(cleanCode)) !== null) {
    const rawOp = lcm[1] ?? lcm[2];
    const body = lcm[3] ?? '';
    const op = parseNumLiteral(rawOp);
    if (op === null || op < 0 || op > 255) continue;
    const hex = toHexByte(op);
    if (rules.some((r) => r.command_hex.toUpperCase() === hex.toUpperCase())) continue;
    // Check if branch references a known byte array or direct register/tx assignment
    let matchedArr: number[] | null = null;
    for (const [aname, abytes] of arrays.entries()) {
      if (new RegExp(`\\b${aname}\\b`).test(body)) {
        matchedArr = abytes;
        break;
      }
    }
    const litWrite =
      body.match(/(?:SPDR|USIDR|SPI0\.DATA|SPI1->DATAR|SPI1->DR|->dr|SSPBUF|UCB0TXBUF|SPI_DR|SPDAT|tx|tx_byte|out|resp|reply)\s*=\s*(0x[0-9a-fA-F]+|\d+)/i) ||
      body.match(/(?:send_byte|spi_send|spi_write|shift_out)\s*\(\s*(0x[0-9a-fA-F]+|\d+)/i);
    const rv = litWrite ? parseNumLiteral(litWrite[1]) : null;
    const respHex =
      matchedArr && matchedArr.length > 0
        ? matchedArr.map((b) => toHexByte(b)).join(' ')
        : toHexByte(rv ?? 0);
    rules.push({
      id: makeId('spis'),
      enabled: true,
      name: `CMD_${hex.slice(2)}`,
      command_hex: hex,
      dummy_bytes: 0,
      dummy_fill_hex: null,
      response_mode: 'static',
      response_hex: respHex,
      notes: `Auto-converted from ${lcm[1] ? 'case' : 'if'} ${hex}`,
    });
    highlights.push(`Converted SPI command ${hex} → ${matchedArr ? `${matchedArr.length}B array` : respHex}`);
  }

  // Fallback for fixed-response ATtiny/AVR SPI slaves that stream a single byte array on CS assert without command dispatch
  if (rules.length === 0 && arrays.size > 0) {
    const firstEntry = Array.from(arrays.entries()).find(([, b]) => b.length >= 1 && b.length <= 256);
    if (firstEntry) {
      const [aname, abytes] = firstEntry;
      rules.push({
        id: makeId('spis'),
        enabled: true,
        name: aname.toUpperCase().slice(0, 18),
        command_hex: '0x00',
        dummy_bytes: 0,
        dummy_fill_hex: null,
        response_mode: 'static',
        response_hex: abytes.map((b) => toHexByte(b)).join(' '),
        notes: `Imported static response table "${aname}" (${abytes.length}B) — verify command opcode if master sends a non-0x00 command byte`,
      });
      highlights.push(`Imported static SPI slave response array ${aname}[${abytes.length}]`);
    }
  }

  if (rules.length === 0) {
    warnings.push('Detected SPI Slave responder, but could not identify specific command opcodes automatically — add or edit command rules below.');
  } else if (rawCode.includes('spi_set_slave_mode')) {
    highlights.push('Normalized Pico SDK call spi_set_slave_mode() → standard hardware/spi.h spi_set_slave()');
  }

  return {
    enabled: true,
    spi_mode: spiMode,
    spi_baud_hz: baudHz,
    bit_order: bitOrder,
    cs_active_low: csActiveLow,
    reset_fifo_on_cs_high: true,
    miso_high_z: misoHighZ,
    idle_byte_hex: '0x00',
    max_transaction_ms: 50,
    rules,
  };
}

function collapseConsecutivePulses(steps: HandshakeStep[]): HandshakeStep[] {
  const out: HandshakeStep[] = [];
  for (let i = 0; i < steps.length; i++) {
    const a = steps[i];
    const b = steps[i + 1];
    const c = steps[i + 2];
    if (
      b &&
      c &&
      a.trigger === b.trigger &&
      b.trigger === c.trigger &&
      a.pin_role &&
      a.pin_role === c.pin_role &&
      (b.action === 'delay_ms' || b.action === 'delay_us') &&
      ((a.action === 'pin_high' && c.action === 'pin_low') ||
        (a.action === 'pin_low' && c.action === 'pin_high'))
    ) {
      out.push({
        id: makeId('hs'),
        enabled: true,
        group: a.group ?? 'Init',
        trigger: a.trigger,
        action: a.action === 'pin_high' ? 'pin_pulse_high' : 'pin_pulse_low',
        pin_role: a.pin_role,
        duration_ms: b.action === 'delay_ms' ? b.duration_ms ?? 50 : null,
        duration_us: b.action === 'delay_us' ? b.duration_us ?? 500 : null,
        on_fail: 'continue',
        notes: `Collapsed ${a.pin_role} ${a.action === 'pin_high' ? 'HIGH' : 'LOW'} pulse`,
      });
      i += 2;
      continue;
    }
    out.push(a);
  }
  return out;
}

export function convertHandshakeCode(
  code: string,
  opts?: { filename?: string; sourceBoardId?: string; parserHints?: ParserHints },
): HandshakeImportResult {
  const nlHints = parseNaturalLanguageHints(opts?.parserHints?.userDescription);
  const mergedHints: ParserHints = {
    ...nlHints,
    ...opts?.parserHints,
    roleHint:
      opts?.parserHints?.roleHint && opts.parserHints.roleHint !== 'auto'
        ? opts.parserHints.roleHint
        : nlHints.roleHint ?? 'auto',
    misoHighZ:
      typeof opts?.parserHints?.misoHighZ === 'boolean'
        ? opts.parserHints.misoHighZ
        : nlHints.misoHighZ ?? null,
    spiMode:
      opts?.parserHints?.spiMode !== undefined && opts.parserHints.spiMode !== null
        ? opts.parserHints.spiMode
        : nlHints.spiMode ?? null,
    uartBaud:
      opts?.parserHints?.uartBaud !== undefined && opts.parserHints.uartBaud !== null
        ? opts.parserHints.uartBaud
        : nlHints.uartBaud ?? null,
    csActiveLow:
      typeof opts?.parserHints?.csActiveLow === 'boolean'
        ? opts.parserHints.csActiveLow
        : nlHints.csActiveLow ?? null,
    pinRoleOverrides: opts?.parserHints?.pinRoleOverrides,
  };
  const det = detectCodeFramework(code, opts?.filename);
  const sourceBoardId = opts?.sourceBoardId || det.boardId;
  const sourceBoard = getBoardProfile(sourceBoardId);
  const cleanCode = stripCCommentsKeepNewlines(code);
  const consts = extractConstants(cleanCode);
  const arrays = extractByteArrays(cleanCode);
  const highlights: string[] = [];
  const warnings: string[] = [];

  // 1. Extract pins from constants, pinMode, Pin(), gpio_init, DDRB/PBx, etc.
  const pinByRole = new Map<string, ExtractedPinInfo>();
  const symbolToRole = new Map<string, string>();

  const registerPin = (
    symOrNum: string,
    modeHint?: string,
    pull?: PinPullMode | null,
  ): string | null => {
    const trimmed = symOrNum.trim();
    let gpio = parseNumLiteral(trimmed);
    let role: string;
    let srcSym: string | undefined;
    if (gpio !== null) {
      role = modeHint && (modeHint.startsWith('spi_') || modeHint.startsWith('uart_')) ? modeHint : `pin_${gpio}`;
      if (/^P[A-F]\d$|^PB\d$/i.test(trimmed)) srcSym = trimmed.toUpperCase();
    } else if (consts.has(trimmed)) {
      gpio = consts.get(trimmed)!;
      role = normalizeRoleName(trimmed);
      srcSym = trimmed;
      symbolToRole.set(trimmed, role);
    } else if (/^[A-Za-z_]\w*$/.test(trimmed)) {
      // Check if we already mapped a Python variable like `rst = Pin(4, Pin.OUT)`
      if (symbolToRole.has(trimmed)) return symbolToRole.get(trimmed)!;
      return null;
    } else {
      return null;
    }
    const existing = pinByRole.get(role);
    const resolvedMode = modeHint ?? existing?.mode ?? inferModeFromRole(role);
    pinByRole.set(role, {
      role,
      mode: resolvedMode,
      sourceGpio: gpio,
      sourceSymbol: srcSym ?? existing?.sourceSymbol,
      pull: pull ?? existing?.pull ?? null,
    });
    return role;
  };

  // Pre-scan PIN_* / *_PIN / SPI / UART / ATtiny USI constants
  for (const [sym, val] of consts.entries()) {
    if (
      /^(?:PIN_|GPIO_|.*_PIN$|.*_GPIO$|CS_PIN|SCK_PIN|MOSI_PIN|MISO_PIN|TX_PIN|RX_PIN|SDA_PIN|SCL_PIN|RST_PIN|RESET_PIN|EN_PIN|WAKE_PIN|RDY_PIN|DE_PIN|MOSI|MISO|SCK|SCLK|USCK|CS|SS|CSN|NCS|DI|DO|TXD|RXD|UART_TX|UART_RX)$/i.test(
        sym,
      )
    ) {
      if (val >= 0 && val <= 69) {
        const role = normalizeRoleName(sym);
        symbolToRole.set(sym, role);
        pinByRole.set(role, {
          role,
          mode: inferModeFromRole(role),
          sourceGpio: val,
          sourceSymbol: sym,
        });
      }
    }
  }

  // Also scan ALL bare AVR (1 << PBx) / _BV(PBx) pin references when AVR port registers appear
  if (/\b(?:DDR|PORT|PIN)[A-F]\b/i.test(cleanCode)) {
    const avrBitPinRe = /(?:1\s*<<\s*(P[A-F]\d)|_BV\s*\(\s*(P[A-F]\d)\s*\))/gi;
    let am: RegExpExecArray | null;
    while ((am = avrBitPinRe.exec(cleanCode)) !== null) {
      const portPin = (am[1] || am[2] || '').toUpperCase();
      const g = parseNumLiteral(portPin);
      if (g !== null) {
        const bitNum =
          sourceBoard.pin_naming === 'PB' && portPin.startsWith('PB') ? Number(portPin.slice(2)) : g;
        const key = `pin_${bitNum}`;
        if (!Array.from(pinByRole.values()).some((p) => p.sourceGpio === bitNum)) {
          pinByRole.set(key, {
            role: key,
            mode: 'digital_out',
            sourceGpio: bitNum,
            sourceSymbol: portPin,
          });
        }
      }
    }
  }

  // Python `var = Pin(gpio, Pin.OUT/IN, Pin.PULL_UP/PULL_DOWN)`
  const pyPinRe = /\b([A-Za-z_]\w*)\s*=\s*(?:machine\.)?Pin\s*\(\s*([^,)]+)(?:,\s*([^,)]+))?(?:,\s*([^)]+))?\)/g;
  let pm: RegExpExecArray | null;
  while ((pm = pyPinRe.exec(cleanCode)) !== null) {
    const varName = pm[1];
    const gRaw = pm[2].trim();
    const g = consts.get(gRaw) ?? parseNumLiteral(gRaw);
    if (g === null) continue;
    const mStr = `${pm[3] ?? ''} ${pm[4] ?? ''}`;
    const role = normalizeRoleName(varName);
    const mode = /Pin\.IN\b/i.test(mStr)
      ? 'digital_in'
      : /Pin\.OUT|OPEN_DRAIN/i.test(mStr)
        ? 'digital_out'
        : inferModeFromRole(role);
    const pull: PinPullMode | null = /OPEN_DRAIN/i.test(mStr)
      ? 'open_drain'
      : /PULL_UP/i.test(mStr)
        ? 'pull_up'
        : /PULL_DOWN/i.test(mStr)
          ? 'pull_down'
          : null;
    symbolToRole.set(varName, role);
    pinByRole.set(role, { role, mode, sourceGpio: g, sourceSymbol: varName, pull });
  }

  // Arduino pinMode(pin, OUTPUT/INPUT/INPUT_PULLUP/INPUT_PULLDOWN)
  const pinModeRe = /pinMode\s*\(\s*([^,]+),\s*([A-Z0-9_]+)\s*\)/g;
  while ((pm = pinModeRe.exec(cleanCode)) !== null) {
    const modeRaw = pm[2];
    const mode = /OUTPUT/i.test(modeRaw) ? 'digital_out' : 'digital_in';
    const pull: PinPullMode | null = /INPUT_PULLUP/i.test(modeRaw)
      ? 'pull_up'
      : /INPUT_PULLDOWN/i.test(modeRaw)
        ? 'pull_down'
        : null;
    registerPin(pm[1], mode, pull);
  }

  // RPi.GPIO GPIO.setup(pin, GPIO.OUT/IN, pull_up_down=...)
  const rpiSetupRe = /GPIO\.setup\s*\(\s*([^,]+),\s*GPIO\.(OUT|IN)([^)]*)\)/g;
  while ((pm = rpiSetupRe.exec(cleanCode)) !== null) {
    const pull: PinPullMode | null = /PUD_UP/i.test(pm[3])
      ? 'pull_up'
      : /PUD_DOWN/i.test(pm[3])
        ? 'pull_down'
        : null;
    registerPin(pm[1], pm[2] === 'OUT' ? 'digital_out' : 'digital_in', pull);
  }

  // 2. Detect Serial / UART config (including RPi positional serial.Serial('/dev/serial0', 115200) & Linux termios)
  let serial: HandshakeSerialConfig | null = null;
  const baudMatch =
    cleanCode.match(/Serial\d?\.begin\s*\(\s*(\d+)(?:\s*,\s*SERIAL_([78])([NEO])([12]))?/i) ||
    cleanCode.match(/uart_init\s*\([^,]+,\s*(\d+)\s*\)/i) ||
    cleanCode.match(/huart\d*\.Init\.BaudRate\s*=\s*(\d+)/i) ||
    cleanCode.match(/UART\s*\([^)]*baudrate\s*=\s*(\d+)/i) ||
    cleanCode.match(/UART\s*\(\s*\d+\s*,\s*(\d{3,7})/i) ||
    cleanCode.match(/serial\.Serial\s*\([^)]*baudrate\s*=\s*(\d+)/i) ||
    cleanCode.match(/serial\.Serial\s*\(\s*['"][^'"]+['"]\s*,\s*(\d{3,7})/i) ||
    cleanCode.match(/serialOpen\s*\(\s*['"][^'"]+['"]\s*,\s*(\d{3,7})/i) ||
    cleanCode.match(/\.baud_rate\s*=\s*(\d+)/i);
  const hasLinuxTty = /\/dev\/(?:serial\d|ttyAMA\d|ttyS\d|ttyUSB\d)|bb_serial_read_open|\bimport\s+serial\b/i.test(cleanCode);
  const termiosBaud = cleanCode.match(/\bB(4800|9600|19200|38400|57600|115200|230400|460800|921600)\b/);

  if (baudMatch || mergedHints.uartBaud || mergedHints.roleHint === 'uart_serial' || hasLinuxTty || termiosBaud) {
    const resolvedBaud =
      mergedHints.uartBaud ??
      (baudMatch ? parseInt(baudMatch[1], 10) : termiosBaud ? parseInt(termiosBaud[1], 10) : 115200);
    serial = {
      baud_rate: resolvedBaud,
      data_bits: baudMatch?.[2] === '7' ? 7 : 8,
      parity: baudMatch?.[3] === 'E' ? 'even' : baudMatch?.[3] === 'O' ? 'odd' : 'none',
      stop_bits: baudMatch?.[4] === '2' ? 2 : 1,
    };
    highlights.push(
      `Detected UART framing: ${serial.baud_rate} bps ${serial.data_bits}${(serial.parity ?? 'none')[0].toUpperCase()}${serial.stop_bits}${hasLinuxTty ? ' (2-pin Hardware UART TX/RX)' : ''}`,
    );
    if (!pinByRole.has('uart_tx')) {
      pinByRole.set('uart_tx', { role: 'uart_tx', mode: 'uart_tx', sourceGpio: sourceBoard.default_uart_tx });
    }
    if (!pinByRole.has('uart_rx')) {
      pinByRole.set('uart_rx', { role: 'uart_rx', mode: 'uart_rx', sourceGpio: sourceBoard.default_uart_rx });
    }
  } else if (/\b(?:TXREG|TX1REG|UCA0TXBUF|USART0\.TXDATAL|USART1->DATAR|UART1_DR|SBUF)\s*=/i.test(cleanCode)) {
    serial = { baud_rate: 9600, data_bits: 8, parity: 'none', stop_bits: 1 };
    highlights.push('Detected bare-metal UART TX register writes (defaulted to 9600 8N1 — adjust if needed)');
    if (!pinByRole.has('uart_tx')) {
      pinByRole.set('uart_tx', { role: 'uart_tx', mode: 'uart_tx', sourceGpio: sourceBoard.default_uart_tx });
    }
    if (!pinByRole.has('uart_rx')) {
      pinByRole.set('uart_rx', { role: 'uart_rx', mode: 'uart_rx', sourceGpio: sourceBoard.default_uart_rx });
    }
  }

  // 3. Detect I2C usage (add sda/scl if used without explicit PIN_SDA/PIN_SCL)
  const usesI2c =
    mergedHints.roleHint === 'i2c_device' ||
    /Wire\.beginTransmission|i2c_write_blocking|i2c_read_blocking|writeto_mem|readfrom_mem|write_byte_data|read_i2c_block_data|HAL_I2C_Master_Transmit|HAL_I2C_Mem_Write|i2c_write_dt|TWI0\.MADDR|UCB0I2CSA/i.test(
      cleanCode,
    );
  if (usesI2c) {
    if (!pinByRole.has('sda')) {
      pinByRole.set('sda', { role: 'sda', mode: 'i2c_sda', sourceGpio: sourceBoard.default_i2c_sda });
    }
    if (!pinByRole.has('scl')) {
      pinByRole.set('scl', { role: 'scl', mode: 'i2c_scl', sourceGpio: sourceBoard.default_i2c_scl });
    }
  }

  // Apply explicit user pin-role teaching overrides BEFORE SPI Slave / step mapping
  if (mergedHints.pinRoleOverrides) {
    for (const [key, newRoleRaw] of Object.entries(mergedHints.pinRoleOverrides)) {
      const newRole = newRoleRaw.trim();
      if (!newRole) continue;
      for (const [oldRole, info] of Array.from(pinByRole.entries())) {
        const matchesKey =
          oldRole === key ||
          info.sourceSymbol === key ||
          String(info.sourceGpio) === key;
        if (!matchesKey) continue;
        pinByRole.delete(oldRole);
        if (newRole === 'ignore') break;
        const mode = inferModeFromRole(newRole);
        pinByRole.set(newRole, {
          ...info,
          role: newRole,
          mode,
        });
        if (info.sourceSymbol) symbolToRole.set(info.sourceSymbol, newRole);
        highlights.push(`Applied user pin mapping: ${info.sourceSymbol ?? `GPIO${info.sourceGpio}`} → ${newRole}`);
        break;
      }
    }
  }

  // 4. Detect Hardware / USI / Bit-Banged SPI Slave Responder
  const spiSlave = extractSpiSlaveFromCode(code, cleanCode, consts, arrays, highlights, warnings, mergedHints);
  if (spiSlave) {
    const isTiny85Usi = sourceBoard.id === 'attiny85' || /\b(?:USICR|USIDR|USISR)\b/.test(cleanCode);
    const defMosi = isTiny85Usi ? 0 : (sourceBoard.default_spi_mosi ?? 16);
    const defMiso = isTiny85Usi ? 1 : (sourceBoard.default_spi_miso ?? 19);
    const defSck = isTiny85Usi ? 2 : (sourceBoard.default_spi_sck ?? 18);
    const defCs = isTiny85Usi ? 3 : (sourceBoard.default_spi_cs ?? 17);
    if (!pinByRole.has('spi_mosi')) {
      pinByRole.set('spi_mosi', { role: 'spi_mosi', mode: 'spi_mosi', sourceGpio: defMosi, sourceSymbol: isTiny85Usi ? 'PB0 (DI)' : undefined });
    }
    if (!pinByRole.has('spi_miso')) {
      pinByRole.set('spi_miso', { role: 'spi_miso', mode: 'spi_miso', sourceGpio: defMiso, sourceSymbol: isTiny85Usi ? 'PB1 (DO)' : undefined });
    }
    if (!pinByRole.has('spi_sck')) {
      pinByRole.set('spi_sck', { role: 'spi_sck', mode: 'spi_sck', sourceGpio: defSck, sourceSymbol: isTiny85Usi ? 'PB2 (USCK)' : undefined });
    }
    if (!pinByRole.has('spi_cs')) {
      pinByRole.set('spi_cs', { role: 'spi_cs', mode: 'spi_cs', sourceGpio: defCs, sourceSymbol: isTiny85Usi ? 'PB3 (CS)' : undefined });
    }
    // Remove generic `pin_0..3` duplicates if SPI slave defaults just claimed those exact GPIOs
    const spiGpios = new Set(
      ['spi_mosi', 'spi_miso', 'spi_sck', 'spi_cs']
        .map((r) => pinByRole.get(r)?.sourceGpio)
        .filter((g): g is number => typeof g === 'number'),
    );
    for (const [r, info] of Array.from(pinByRole.entries())) {
      if (!r.startsWith('spi_') && /^pin_\d+$/.test(r) && spiGpios.has(info.sourceGpio)) {
        pinByRole.delete(r);
      }
    }
  }

  // 5. Parse line-by-line sequential init/poll handshake steps (skipped inside SPI slave state machine body)
  const rawSteps: HandshakeStep[] = [];
  if (!spiSlave) {
    const lines = cleanCode.split(/\r?\n/);
    let currentTrigger: HandshakeStep['trigger'] = 'on_init';
    let currentGroup = 'Init';
    let activeWireAddr: string | null = null;
    let activeWireBytes: number[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      if (/\bvoid\s+loop\s*\(|\bdef\s+(?:poll|read|loop)\w*\s*\(/i.test(line)) {
        currentTrigger = 'before_poll';
        currentGroup = 'Pre-Poll';
        continue;
      }
      if (/\bvoid\s+setup\s*\(|\bdef\s+(?:init|setup|begin|handshake)\w*\s*\(/i.test(line)) {
        currentTrigger = 'on_init';
        currentGroup = 'Init';
        continue;
      }

      // Ignore common bare-metal boilerplate lines (MSP430 WDT, PIC analog disable, STM32/CH32 init)
      if (/^(?:WDTCTL\s*=|ANSEL[A-C]?\s*=|ADCON1\s*=|CLK_CKDIVR\s*=|SystemInit\s*\(|HAL_Init\s*\()/i.test(line)) {
        continue;
      }

      // STM32 HAL_GPIO_WritePin(GPIOA, GPIO_PIN_4, GPIO_PIN_SET/RESET)
      const stmDw = line.match(/HAL_GPIO_WritePin\s*\(\s*GPIO([A-F])\s*,\s*GPIO_PIN_(\d{1,2})\s*,\s*(GPIO_PIN_SET|GPIO_PIN_RESET|1|0)\s*\)/i);
      if (stmDw) {
        const portPin = `P${stmDw[1].toUpperCase()}${stmDw[2]}`;
        const role = registerPin(portPin, 'digital_out');
        if (role) {
          const isHi = /SET|^1$/i.test(stmDw[3]);
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: isHi ? 'pin_high' : 'pin_low',
            pin_role: role,
            on_fail: 'continue',
            notes: `STM32 HAL: ${portPin} -> ${isHi ? 'HIGH' : 'LOW'}`,
          });
        }
        continue;
      }

      // CH32V funDigitalWrite(PC1, FUN_HIGH/FUN_LOW)
      const ch32Dw = line.match(/funDigitalWrite\s*\(\s*([^,]+),\s*([^)]+)\)/i);
      if (ch32Dw) {
        const role = registerPin(ch32Dw[1], 'digital_out');
        if (role) {
          const isHi = /HIGH|^1$|true/i.test(ch32Dw[2].trim());
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: isHi ? 'pin_high' : 'pin_low',
            pin_role: role,
            on_fail: 'continue',
            notes: `ch32fun: ${ch32Dw[1].trim()} -> ${isHi ? 'HIGH' : 'LOW'}`,
          });
        }
        continue;
      }

      // Bare AVR / ATtiny / STM8 / MSP430 bit-set, bit-clear, & toggle: PORTB |= (1<<PB1), PORTB ^= (1<<PB2), P1OUT &= ~BIT0
      const bitOut =
        line.match(/\bPORT([A-F])\s*(\|=|&=|\^=)\s*~?\s*\(?\s*(?:1\s*<<\s*(?:P[A-F])?(\d)|_BV\s*\(\s*(?:P[A-F])?(\d)\s*\))\s*\)?/i) ||
        line.match(/\bP([A-F])_ODR\s*(\|=|&=|\^=)\s*~?\s*\(?\s*1\s*<<\s*(\d)\s*\)?/i) ||
        line.match(/\bP([1-6])OUT\s*(\|=|&=|\^=)\s*~?\s*BIT(\d)\b/i);
      if (bitOut) {
        const portTok = bitOut[1].toUpperCase();
        const op = bitOut[2];
        const bitNum = bitOut[3] ?? bitOut[4];
        const isNumPort = /^[1-6]$/.test(portTok);
        const pinCode = isNumPort ? `P${portTok}.${bitNum}` : sourceBoard.pin_naming === 'PB' && portTok === 'B' ? bitNum : `P${portTok}${bitNum}`;
        const role = registerPin(pinCode, 'digital_out');
        if (role) {
          const action: HandshakeStep['action'] =
            op === '^=' ? 'pin_toggle' : op === '|=' ? 'pin_high' : 'pin_low';
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action,
            pin_role: role,
            on_fail: 'continue',
            notes: `Register bit-op: ${line.slice(0, 56)}`,
          });
        }
        continue;
      }

      // Bare AVR / ATtiny wait loops: while (!(PINB & (1<<PB1))) / while (PINB & (1<<PB1))
      const avrWait = line.match(
        /\bwhile\s*\(\s*(!)?\s*\(?\s*PIN([A-F])\s*&\s*\(?\s*(?:1\s*<<\s*(?:P[A-F])?(\d)|_BV\s*\(\s*(?:P[A-F])?(\d)\s*\))\s*\)?/,
      );
      if (avrWait) {
        const isNegated = Boolean(avrWait[1]);
        const portTok = avrWait[2].toUpperCase();
        const bitNum = avrWait[3] ?? avrWait[4];
        const pinCode = sourceBoard.pin_naming === 'PB' && portTok === 'B' ? bitNum : `P${portTok}${bitNum}`;
        const role = registerPin(pinCode, 'digital_in');
        if (role) {
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: isNegated ? 'wait_pin_high' : 'wait_pin_low',
            pin_role: role,
            duration_ms: 1000,
            on_fail: 'abort',
            notes: `AVR PIN${portTok} wait: ${line.slice(0, 56)}`,
          });
        }
        continue;
      }

      // Modern tinyAVR / AVR-Dx: PORTA.OUTSET = PIN1_bm / PORTA.OUTCLR = PIN1_bm
      const avrModOut = line.match(/\bPORT([A-F])\.(OUTSET|OUTCLR)\s*=\s*PIN(\d)_bm\b/i);
      if (avrModOut) {
        const pinCode = `P${avrModOut[1].toUpperCase()}${avrModOut[3]}`;
        const role = registerPin(pinCode, 'digital_out');
        if (role) {
          const isHi = avrModOut[2].toUpperCase() === 'OUTSET';
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: isHi ? 'pin_high' : 'pin_low',
            pin_role: role,
            on_fail: 'continue',
            notes: `tinyAVR/AVR-Dx: ${pinCode} -> ${isHi ? 'HIGH' : 'LOW'}`,
          });
        }
        continue;
      }

      // PIC XC8: LATBbits.LATB0 = 1; / LATB0 = 0; / RB0 = 1;
      const picOut = line.match(/\b(?:LAT[A-E]bits\.LAT|LAT|R)([A-E])(\d)\s*=\s*([01])\s*;/i);
      if (picOut) {
        const pinCode = `R${picOut[1].toUpperCase()}${picOut[2]}`;
        const role = registerPin(pinCode, 'digital_out');
        if (role) {
          const isHi = picOut[3] === '1';
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: isHi ? 'pin_high' : 'pin_low',
            pin_role: role,
            on_fail: 'continue',
            notes: `PIC XC8: ${pinCode} -> ${isHi ? 'HIGH' : 'LOW'}`,
          });
        }
        continue;
      }

      // 8051 SDCC: P1_0 = 1;
      const mcsOut = line.match(/\bP([0-3])_(\d)\s*=\s*([01])\s*;/);
      if (mcsOut) {
        const pinCode = `P${mcsOut[1]}.${mcsOut[2]}`;
        const role = registerPin(pinCode, 'digital_out');
        if (role) {
          const isHi = mcsOut[3] === '1';
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: isHi ? 'pin_high' : 'pin_low',
            pin_role: role,
            on_fail: 'continue',
            notes: `8051: ${pinCode} -> ${isHi ? 'HIGH' : 'LOW'}`,
          });
        }
        continue;
      }

      // Nordic nRF52 / Zephyr GPIO: nrf_gpio_pin_set(pin) / nrf_gpio_pin_clear(pin) / gpio_pin_set_dt(&pin, 1)
      const nrfDw =
        line.match(/nrf_gpio_pin_(set|clear)\s*\(\s*([^)]+)\)/i) ||
        line.match(/gpio_pin_set(?:_dt)?\s*\(\s*&?([^,]+),\s*([01])\s*\)/i);
      if (nrfDw) {
        const isNrfMacro = /^(?:set|clear)$/i.test(nrfDw[1]);
        const sym = isNrfMacro ? nrfDw[2] : nrfDw[1];
        const isHi = isNrfMacro ? nrfDw[1].toLowerCase() === 'set' : nrfDw[2] === '1';
        const role = registerPin(sym, 'digital_out');
        if (role) {
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: isHi ? 'pin_high' : 'pin_low',
            pin_role: role,
            on_fail: 'continue',
            notes: `nRF/Zephyr: ${sym.trim()} -> ${isHi ? 'HIGH' : 'LOW'}`,
          });
        }
        continue;
      }

      // digitalWrite / gpio_put / gpio_set_level / GPIO.output
      const dw =
        line.match(/(?:digitalWrite|gpio_put|gpio_set_level|GPIO\.output)\s*\(\s*([^,]+),\s*([^)]+)\)/i);
      if (dw) {
        const role = registerPin(dw[1], 'digital_out');
        if (role) {
          const isHi = /^(?:1|HIGH|true|GPIO\.HIGH)$/i.test(dw[2].trim());
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: isHi ? 'pin_high' : 'pin_low',
            pin_role: role,
            on_fail: 'continue',
            notes: `Imported: ${line.slice(0, 64)}`,
          });
        }
        continue;
      }

      // MicroPython pin.value(1/0) / pin.on() / pin.off() / pin.high() / pin.low()
      const pyPinAct = line.match(/\b([A-Za-z_]\w*)\.(value\s*\(\s*([01]|True|False)\s*\)|on\s*\(\s*\)|off\s*\(\s*\)|high\s*\(\s*\)|low\s*\(\s*\))/);
      if (pyPinAct && symbolToRole.has(pyPinAct[1])) {
        const role = symbolToRole.get(pyPinAct[1])!;
        const isHi = /^(?:on|high)/i.test(pyPinAct[2]) || pyPinAct[3] === '1' || pyPinAct[3] === 'True';
        rawSteps.push({
          id: makeId('hs'),
          enabled: true,
          group: currentGroup,
          trigger: currentTrigger,
          action: isHi ? 'pin_high' : 'pin_low',
          pin_role: role,
          on_fail: 'continue',
          notes: `Imported: ${line.slice(0, 64)}`,
        });
        continue;
      }

      // Wait loops: while (digitalRead(PIN) == LOW) / while (!gpio_get(PIN)) / while pin.value() == 0:
      const waitLo =
        line.match(/while\s*\(\s*(?:!\s*(?:gpio_get|digitalRead|gpio_get_level)\s*\(\s*([^)]+)\)|(?:digitalRead|gpio_get|gpio_get_level|GPIO\.input)\s*\(\s*([^)]+)\)\s*==\s*(?:0|LOW|false))/i) ||
        line.match(/while\s+([A-Za-z_]\w*)\.value\s*\(\s*\)\s*==\s*0/i);
      if (waitLo) {
        const sym = waitLo[1] || waitLo[2];
        const role = registerPin(sym, 'digital_in');
        if (role) {
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: 'wait_pin_high',
            pin_role: role,
            duration_ms: 500,
            on_fail: 'abort',
            notes: `Wait until ${role} goes HIGH`,
          });
        }
        continue;
      }
      const waitHi =
        line.match(/while\s*\(\s*(?:digitalRead|gpio_get|gpio_get_level|GPIO\.input)\s*\(\s*([^)]+)\)\s*(?:==\s*(?:1|HIGH|true)|\))/i) ||
        line.match(/while\s+([A-Za-z_]\w*)\.value\s*\(\s*\)\s*==\s*1/i);
      if (waitHi) {
        const role = registerPin(waitHi[1], 'digital_in');
        if (role) {
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: 'wait_pin_low',
            pin_role: role,
            duration_ms: 500,
            on_fail: 'abort',
            notes: `Wait until ${role} goes LOW`,
          });
        }
        continue;
      }

      // Delays (ms / us / seconds across Arduino, Pico, MicroPython, AVR, PIC, STM32, CH32V, Zephyr, nRF52)
      const dMs =
        line.match(/(?:delay|_delay_ms|__delay_ms|HAL_Delay|Delay_Ms|delay_ms|sleep_ms|time\.sleep_ms|k_msleep|nrf_delay_ms)\s*\(\s*(\d+)\s*\)/i) ||
        line.match(/vTaskDelay\s*\(\s*pdMS_TO_TICKS\s*\(\s*(\d+)\s*\)\s*\)/i);
      if (dMs) {
        rawSteps.push({
          id: makeId('hs'),
          enabled: true,
          group: currentGroup,
          trigger: currentTrigger,
          action: 'delay_ms',
          duration_ms: Math.min(10000, Math.max(1, parseInt(dMs[1], 10))),
          on_fail: 'continue',
        });
        continue;
      }
      const dUs = line.match(/(?:delayMicroseconds|_delay_us|__delay_us|Delay_Us|sleep_us|time\.sleep_us|k_usleep|nrf_delay_us)\s*\(\s*(\d+)\s*\)/i);
      if (dUs) {
        rawSteps.push({
          id: makeId('hs'),
          enabled: true,
          group: currentGroup,
          trigger: currentTrigger,
          action: 'delay_us',
          duration_us: Math.min(50000, Math.max(1, parseInt(dUs[1], 10))),
          on_fail: 'continue',
        });
        continue;
      }
      const dSec = line.match(/time\.sleep\s*\(\s*([0-9.]+)\s*\)/);
      if (dSec) {
        const ms = Math.round(parseFloat(dSec[1]) * 1000);
        if (ms > 0) {
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: 'delay_ms',
            duration_ms: Math.min(10000, ms),
            on_fail: 'continue',
          });
        }
        continue;
      }

      // UART Send
      const uStr =
        line.match(/(?:Serial\d?\.println|uart_puts)\s*\(\s*"([^"]*)"\s*\)/i) ||
        line.match(/(?:Serial\d?\.print|uart\d*\.write|ser(?:ial)?\.write)\s*\(\s*b?["']([^"']*)["']\s*\)/i);
      if (uStr) {
        const isPrintln = /println/i.test(line);
        rawSteps.push({
          id: makeId('hs'),
          enabled: true,
          group: currentGroup,
          trigger: currentTrigger,
          action: 'uart_send',
          payload: isPrintln ? `${uStr[1]}\\r\\n` : uStr[1],
          append_crc: 'none',
          on_fail: 'continue',
        });
        continue;
      }
      const uPyBytes = line.match(/(?:uart\d*|ser(?:ial)?)\.write\s*\(\s*(?:bytes|bytearray)\s*\(\s*\[([^\]]+)\]\s*\)\s*\)/i);
      if (uPyBytes) {
        const bvals = parseHexOrCArray(uPyBytes[1]);
        if (bvals.length > 0) {
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: 'uart_send',
            payload: `hex:${bvals.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}`,
            append_crc: 'none',
            on_fail: 'continue',
          });
          continue;
        }
      }
      const uFind = line.match(/Serial\d?\.find\s*\(\s*"([^"]*)"\s*\)/i);
      if (uFind) {
        rawSteps.push({
          id: makeId('hs'),
          enabled: true,
          group: currentGroup,
          trigger: currentTrigger,
          action: 'uart_expect',
          payload: uFind[1],
          duration_ms: 300,
          on_fail: 'abort',
        });
        continue;
      }

      // STM32 HAL_I2C_Master_Transmit(&hi2c1, 0x48 << 1, buf, len, timeout) — normalizes 8-bit shifted addr -> 7-bit!
      const stmI2c = line.match(/HAL_I2C_Master_Transmit\s*\(\s*[^,]+,\s*(0x[0-9a-fA-F]+|\d+)(?:\s*<<\s*1)?\s*,\s*([^,]+),\s*(\d+)/i);
      if (stmI2c) {
        const rawAddr = parseNumLiteral(stmI2c[1]);
        if (rawAddr !== null) {
          const isShifted = /<<\s*1/.test(line);
          const addr7 = !isShifted && rawAddr > 0x7f ? (rawAddr >> 1) & 0x7f : rawAddr & 0x7f;
          const arrName = stmI2c[2].replace(/^&/, '').trim();
          const bytes = arrays.get(arrName) ?? [];
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: 'i2c_write',
            bus_addr: toHexByte(addr7),
            payload: bytes.length > 0 ? `hex:${bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}` : '',
            on_fail: 'continue',
            notes: `STM32 HAL I2C write to 7-bit ${toHexByte(addr7)}`,
          });
        }
        continue;
      }

      // Arduino Wire I2C sequences
      const wBegin = line.match(/Wire\.beginTransmission\s*\(\s*([^)]+)\)/i);
      if (wBegin) {
        const a = consts.get(wBegin[1].trim()) ?? parseNumLiteral(wBegin[1]);
        if (a !== null) {
          activeWireAddr = toHexByte(a);
          activeWireBytes = [];
        }
        continue;
      }
      const wWrite = line.match(/Wire\.write\s*\(\s*([^)]+)\)/i);
      if (wWrite && activeWireAddr) {
        const b = consts.get(wWrite[1].trim()) ?? parseNumLiteral(wWrite[1]);
        if (b !== null) activeWireBytes.push(b & 0xff);
        continue;
      }
      if (/Wire\.endTransmission\s*\(/i.test(line) && activeWireAddr) {
        const reg = activeWireBytes.length >= 2 ? toHexByte(activeWireBytes[0]) : null;
        const pay = (reg ? activeWireBytes.slice(1) : activeWireBytes)
          .map((x) => x.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ');
        rawSteps.push({
          id: makeId('hs'),
          enabled: true,
          group: currentGroup,
          trigger: currentTrigger,
          action: 'i2c_write',
          bus_addr: activeWireAddr,
          bus_reg: reg,
          payload: pay ? `hex:${pay}` : '',
          on_fail: 'continue',
        });
        activeWireAddr = null;
        activeWireBytes = [];
        continue;
      }
      const wReq = line.match(/Wire\.requestFrom\s*\(\s*([^,]+),\s*(\d+)/i);
      if (wReq) {
        const a = consts.get(wReq[1].trim()) ?? parseNumLiteral(wReq[1]);
        if (a !== null) {
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: 'i2c_read_expect',
            bus_addr: toHexByte(a),
            read_len: Math.min(64, Math.max(1, parseInt(wReq[2], 10))),
            payload: '',
            on_fail: 'continue',
          });
        }
        continue;
      }

      // MicroPython i2c.writeto_mem(addr, reg, bytes)
      const pyI2cW = line.match(/\.writeto_mem\s*\(\s*([^,]+),\s*([^,]+),\s*b?["']([^"']+)["']\s*\)/);
      if (pyI2cW) {
        const a = consts.get(pyI2cW[1].trim()) ?? parseNumLiteral(pyI2cW[1]);
        const r = consts.get(pyI2cW[2].trim()) ?? parseNumLiteral(pyI2cW[2]);
        if (a !== null && r !== null) {
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: 'i2c_write',
            bus_addr: toHexByte(a),
            bus_reg: toHexByte(r),
            payload: pyI2cW[3],
            on_fail: 'continue',
          });
        }
        continue;
      }

      // SPI.transfer(0x..)
      const spiX = line.match(/SPI\.transfer\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/i);
      if (spiX) {
        const b = parseNumLiteral(spiX[1]);
        if (b !== null) {
          if (!pinByRole.has('spi_sck')) {
            pinByRole.set('spi_sck', { role: 'spi_sck', mode: 'spi_sck', sourceGpio: sourceBoard.default_spi_sck ?? 18 });
            pinByRole.set('spi_mosi', { role: 'spi_mosi', mode: 'spi_mosi', sourceGpio: sourceBoard.default_spi_mosi ?? 16 });
            pinByRole.set('spi_miso', { role: 'spi_miso', mode: 'spi_miso', sourceGpio: sourceBoard.default_spi_miso ?? 19 });
            pinByRole.set('spi_cs', { role: 'spi_cs', mode: 'spi_cs', sourceGpio: sourceBoard.default_spi_cs ?? 17 });
          }
          rawSteps.push({
            id: makeId('hs'),
            enabled: true,
            group: currentGroup,
            trigger: currentTrigger,
            action: 'spi_transfer',
            bus_addr: '0',
            payload: `hex:${(b & 0xff).toString(16).toUpperCase().padStart(2, '0')}`,
            read_len: 1,
            on_fail: 'continue',
          });
        }
      }
    }
  }

  const steps = collapseConsecutivePulses(rawSteps);
  if (steps.length > 0) {
    highlights.push(`Extracted ${steps.length} portable handshake step(s)`);
  }

  // Canonical Pico-oriented pins stored in Catalog (automatically remapped for any other board via recommend_pins_for_board / remapPinsForBoard!)
  const extractedPins = Array.from(pinByRole.values());
  const rawBindings: PinBinding[] = extractedPins.map((ep) => ({
    role: ep.role,
    gpio: ep.sourceGpio,
    mode: ep.mode,
    ...(ep.pull ? { pull: ep.pull } : {}),
  }));
  const canonicalPicoPins = remapPinsForBoard(rawBindings, 'pico_w', {
    spiSlave: Boolean(spiSlave?.enabled),
  });

  const pinGuide: ModulePinGuide[] = [
    {
      pin: 'GND',
      target: 'Pico GND (Pin 38)',
      category: 'ground',
      notes: 'Always tie logic ground between the MCU and target board.',
    },
    ...canonicalPicoPins.map((p): ModulePinGuide => {
      const ep = extractedPins.find((x) => x.role === p.role);
      return {
        pin: (ep?.sourceSymbol || p.role).toUpperCase(),
        target: `Pico GP${p.gpio}`,
        category: 'gpio',
        pin_role: p.role,
        notes: ep
          ? `Converted from ${sourceBoard.short_name} ${formatBoardGpioLabel(sourceBoard, ep.sourceGpio)} (${p.mode}) — auto-slots onto any target MCU board`
          : `${p.mode} — auto-slotted per target board`,
      };
    }),
  ];

  // Friendly suggested name & description
  const baseFile = opts?.filename
    ? opts.filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
    : '';
  const suggestedName =
    baseFile ||
    (spiSlave
      ? `SPI Slave Handshake (${spiSlave.rules.filter((r) => r.enabled !== false).map((r) => r.name).join(' + ') || 'Responder'})`
      : serial
        ? `Serial Handshake Device (${serial.baud_rate} bps)`
        : usesI2c
          ? 'I2C Handshake Module'
          : 'Imported Hardware Handshake');

  const suggestedCategory = spiSlave
    ? 'Consumer Appliances & Retrofits'
    : serial || usesI2c
      ? 'RF, GPS & Communications'
      : 'Custom';

  const suggestedKind: ComponentKind = spiSlave || serial || usesI2c ? 'analog_sensor' : 'digital_input';
  const suggestedSupplyVoltage = sourceBoard.logic_voltage_v >= 4.5 ? '5V (check 3.3V level shifting)' : '3.3V';
  const suggestedDescription = spiSlave
    ? `Imported from ${det.label} (${sourceBoard.short_name}): Always-on SPI Slave Mode ${spiSlave.spi_mode} with ${spiSlave.rules.length} command rule(s), portable across MCUHive boards.`
    : `Imported from ${det.label} (${sourceBoard.short_name}): ${steps.length} portable handshake step(s) across ${extractedPins.length} role-mapped pin(s).`;

  if (!spiSlave && steps.length === 0) {
    warnings.push(
      'No standard GPIO/delay/UART/I2C/SPI statements were automatically recognized. Check that the pasted code includes pin operations, delays, serial/I2C calls, or SPI slave handlers.',
    );
  }

  return {
    framework: det.framework,
    frameworkLabel: det.label,
    detectedBoardId: sourceBoardId,
    suggestedName,
    suggestedCategory,
    suggestedKind,
    suggestedSupplyVoltage,
    suggestedDescription,
    pins: canonicalPicoPins,
    extractedPins,
    pinGuide,
    steps,
    serial,
    spiSlave,
    highlights,
    warnings,
  };
}

export function analyzeCrossBoardPortability(
  imported: HandshakeImportResult,
  targetBoardId: string,
  occupiedGpios?: Set<number>,
): BoardPortabilityReport {
  const sourceBoard = getBoardProfile(imported.detectedBoardId);
  const targetBoard = getBoardProfile(targetBoardId);
  const rawBindings: PinBinding[] = imported.extractedPins.map((ep) => ({
    role: ep.role,
    gpio: ep.sourceGpio,
    mode: ep.mode,
    ...(ep.pull ? { pull: ep.pull } : {}),
  }));
  const targetPinBindings = remapPinsForBoard(rawBindings, targetBoard.id, {
    spiSlave: Boolean(imported.spiSlave?.enabled),
    occupiedGpios,
  });

  const remappedPins = imported.extractedPins.map((ep, idx) => {
    const tgt = targetPinBindings[idx] ?? { role: ep.role, gpio: ep.sourceGpio, mode: ep.mode };
    return {
      role: ep.role,
      mode: ep.mode,
      pull: ep.pull,
      sourceGpio: ep.sourceGpio,
      sourceLabel: formatBoardGpioLabel(sourceBoard, ep.sourceGpio),
      targetGpio: tgt.gpio,
      targetLabel: formatBoardGpioLabel(targetBoard, tgt.gpio),
    };
  });

  const notes: string[] = [];
  const warnings: string[] = [];

  if (sourceBoard.logic_voltage_v !== targetBoard.logic_voltage_v) {
    const allTargetFt =
      sourceBoard.logic_voltage_v >= 4.5 &&
      targetBoard.logic_voltage_v < 4.5 &&
      targetPinBindings.length > 0 &&
      targetPinBindings.every((p) => isBoardPin5vTolerant(targetBoard, p.gpio));
    if (allTargetFt) {
      notes.push(
        `Source was 5.0V (${sourceBoard.short_name}); all slotted target pins on ${targetBoard.short_name} are 5V-tolerant (FT) — safe for 5V inputs without a divider!`,
      );
    } else {
      warnings.push(
        `Logic voltage shift: source code targeted ${sourceBoard.logic_voltage_v.toFixed(1)}V (${sourceBoard.short_name}), while ${targetBoard.short_name} uses ${targetBoard.logic_voltage_v.toFixed(1)}V logic. Use a BSS138 / 74LVC245 level shifter or resistor divider on any 5V signals!`,
      );
    }
  } else {
    notes.push(`Logic rail matches (${targetBoard.logic_voltage_v.toFixed(1)}V) between ${sourceBoard.short_name} and ${targetBoard.short_name}.`);
  }

  let runtimeMode: BoardPortabilityReport['runtimeMode'] = 'native_mcuhive';
  if (imported.spiSlave?.enabled) {
    if (targetBoard.family === 'pico') {
      runtimeMode = 'native_pico_slave';
      notes.push(
        `Runs natively inside MCUHive on ${targetBoard.short_name} via hardware PL022 SPI0/SPI1 slave + @micropython.viper CS hard-IRQ (0.9.5-mpy), or export standalone Pico SDK C.`,
      );
    } else {
      runtimeMode = 'export_code_recommended';
      warnings.push(
        `Always-on hardware SPI Slave runs natively in MCUHive on Pico W / Pico 2 W; on ${targetBoard.short_name}, use the generated ${targetBoard.short_name} C/Arduino slave sketch below with these auto-remapped pins.`,
      );
    }
  } else if (targetBoard.family === 'pico' || targetBoard.family === 'esp32' || targetBoard.family === 'esp8266') {
    notes.push(
      `All ${imported.steps.length} handshake step(s) execute natively on ${targetBoard.short_name} via MCUHive MicroPython firmware!`,
    );
  } else {
    notes.push(
      `Pins auto-slotted for ${targetBoard.short_name}. Standard GPIO/wiring schematic is ready; export adapted code if running standalone.`,
    );
  }

  return {
    sourceBoard,
    targetBoard,
    remappedPins,
    targetPinBindings,
    notes,
    warnings,
    runtimeMode,
  };
}

/** Generates standalone SPI Slave code adapted specifically to Pico SDK C, Arduino AVR ISR, or ESP32 SPI Slave. */
export function generateTargetBoardSpiSlaveCode(
  cfg: SpiSlaveConfig,
  pins: PinBinding[],
  targetBoardId: string,
): { filename: string; languageLabel: string; code: string } {
  const board = getBoardProfile(targetBoardId);
  const mappedPins = remapPinsForBoard(pins, board.id, { spiSlave: true });

  if (board.family === 'pico') {
    return {
      filename: 'spi_slave_handshake_pico.c',
      languageLabel: `${board.short_name} · Pico SDK C`,
      code: generatePicoSdkSpiSlaveC(cfg, mappedPins),
    };
  }

  const byMode = new Map(mappedPins.map((p) => [p.mode, p.gpio]));
  const pinMosi = byMode.get('spi_mosi') ?? board.default_spi_mosi ?? 11;
  const pinMiso = byMode.get('spi_miso') ?? board.default_spi_miso ?? 12;
  const pinSck = byMode.get('spi_sck') ?? board.default_spi_sck ?? 13;
  const pinCs = byMode.get('spi_cs') ?? board.default_spi_cs ?? 10;
  const idleByte = parseHexOrCArray(cfg.idle_byte_hex ?? '0x00')[0] ?? 0x00;
  const activeRules = (cfg.rules ?? []).filter(
    (r) => r.enabled !== false && parseHexOrCArray(r.command_hex).length > 0,
  );
  const anyDyn = activeRules.some((r) => r.response_mode === 'lut_random');

  const buildRuleDecls = (): { decls: string[]; cases: string[]; inits: string[]; perTxnInits: string[] } => {
    const decls: string[] = [];
    const cases: string[] = [];
    const inits: string[] = [];
    const perTxnInits: string[] = [];
    if (anyDyn) {
      const firstDyn = activeRules.find((r) => r.response_mode === 'lut_random');
      const seed = parseInt((firstDyn?.rng_seed_hex || '0xA53C91E7').replace(/^0x/i, ''), 16) >>> 0;
      decls.push(
        `static uint32_t rng_state = 0x${(seed || 0xa53c91e7).toString(16).toUpperCase().padStart(8, '0')}UL;`,
        'static uint8_t random_byte(void) { rng_state ^= rng_state << 13; rng_state ^= rng_state >> 17; rng_state ^= rng_state << 5; return (uint8_t)rng_state; }',
        '',
      );
    }
    activeRules.forEach((r, idx) => {
      const id = (r.name || `RULE_${idx + 1}`).toUpperCase().replace(/[^A-Z0-9]+/g, '_');
      const cmd = parseHexOrCArray(r.command_hex)[0] ?? 0;
      const dum = Math.max(0, Math.floor(r.dummy_bytes || 0));
      const fill = parseHexOrCArray(r.dummy_fill_hex)[0] ?? idleByte;
      const isDyn = r.response_mode === 'lut_random';
      const tlen = isDyn ? Math.min(1024, Math.max(1, Math.floor(r.total_length ?? 128))) : parseHexOrCArray(r.response_hex).length;
      decls.push(`#define CMD_${id} 0x${cmd.toString(16).toUpperCase().padStart(2, '0')}`);
      decls.push(`#define DUMMY_${id} ${dum}`);
      decls.push(`#define FILL_${id} 0x${fill.toString(16).toUpperCase().padStart(2, '0')}`);
      if (isDyn) {
        const lut = parseHexOrCArray(r.lut_hex);
        const hdr = parseHexOrCArray(r.header_hex);
        const hoff = Math.max(0, Math.floor(r.header_offset ?? 0));
        const rs = Math.max(0, Math.floor(r.random_start ?? 64));
        const re = Math.max(rs, Math.min(tlen, Math.floor(r.random_end ?? tlen)));
        const cs = Math.max(0, Math.floor(r.calc_start ?? 3));
        const ce = Math.max(cs, Math.min(tlen, Math.floor(r.calc_end ?? rs)));
        const soff = Math.trunc(r.calc_source_offset ?? 64);
        const op = r.calc_index_op ?? 'add_i';
        const expr = op === 'xor_i' ? '(uint8_t)(src ^ i)' : op === 'sub_i' ? '(uint8_t)(src - i)' : op === 'direct' ? 'src' : '(uint8_t)(src + i)';
        decls.push(`static uint8_t RESP_${id}[${tlen}];`);
        if (lut.length > 0) {
          decls.push(`static const uint8_t LUT_${id}[${lut.length}] = { ${lut.map((b) => toHexByte(b)).join(', ')} };`);
        }
        decls.push(`static void init_resp_${id.toLowerCase()}(void) {`);
        decls.push(`  for (int i = ${rs}; i < ${re}; i++) RESP_${id}[i] = random_byte();`);
        if (lut.length > 0) {
          decls.push(`  for (int i = ${cs}; i < ${ce}; i++) { int si = i + (${soff}); uint8_t src = (si >= 0 && si < ${tlen}) ? RESP_${id}[si] : 0; RESP_${id}[i] = LUT_${id}[${expr} % ${lut.length}]; }`);
        }
        hdr.forEach((hb, k) => {
          if (hoff + k < tlen) decls.push(`  RESP_${id}[${hoff + k}] = ${toHexByte(hb)};`);
        });
        decls.push('}', '');
        inits.push(`init_resp_${id.toLowerCase()}();`);
        if (r.rng_regen_policy === 'per_transaction') perTxnInits.push(`init_resp_${id.toLowerCase()}();`);
      } else {
        const resp = parseHexOrCArray(r.response_hex);
        decls.push(`static const uint8_t RESP_${id}[${Math.max(1, resp.length)}] = { ${(resp.length ? resp : [idleByte]).map((b) => toHexByte(b)).join(', ')} };`, '');
      }
      cases.push(
        `    case CMD_${id}: active_resp = RESP_${id}; active_len = ${tlen}; dummy_target = DUMMY_${id}; dummy_fill = FILL_${id}; tx_pos = 0; state = 1; break;`,
      );
    });
    return { decls, cases, inits, perTxnInits };
  };

  const built = buildRuleDecls();

  if (board.family === 'ch32v') {
    const mosiLbl = formatBoardGpioLabel(board, pinMosi);
    const misoLbl = formatBoardGpioLabel(board, pinMiso);
    const sckLbl = formatBoardGpioLabel(board, pinSck);
    const csLbl = formatBoardGpioLabel(board, pinCs);
    const code = [
      `// Auto-generated by MCUHive — ${board.name} Standalone SPI Slave (ch32fun)`,
      `// Wiring: Master MOSI -> ${mosiLbl}, Master MISO <- ${misoLbl}, Master SCK -> ${sckLbl}, Master CS -> ${csLbl}`,
      '// Flash: minichlink -w spi_slave_ch32fun.bin flash -b  (or `make flash` in ch32fun)',
      '#include "ch32fun.h"',
      '#include <stdint.h>',
      '#include <stddef.h>',
      '',
      `#define PIN_CS        ${csLbl}`,
      `#define SPI_IDLE_BYTE ${toHexByte(idleByte)}`,
      '',
      ...built.decls,
      'static volatile uint8_t state = 0;',
      'static volatile const uint8_t *active_resp = NULL;',
      'static volatile size_t active_len = 0, dummy_target = 0, tx_pos = 0;',
      'static volatile uint8_t dummy_fill = SPI_IDLE_BYTE;',
      '',
      'void SPI1_IRQHandler(void) __attribute__((interrupt("WCH-Interrupt-fast")));',
      'void SPI1_IRQHandler(void) {',
      '  if (SPI1->STATR & SPI_STATR_RXNE) {',
      '    uint8_t received = (uint8_t)SPI1->DATAR;',
      '    if (state == 0) {',
      '      switch (received) {',
      ...built.cases,
      '        default: state = 2; break;',
      '      }',
      '    }',
      '    if (state == 1) {',
      '      if (tx_pos < dummy_target) { SPI1->DATAR = dummy_fill; tx_pos++; }',
      '      else if (tx_pos < dummy_target + active_len) { SPI1->DATAR = active_resp[tx_pos - dummy_target]; tx_pos++; }',
      '      else { state = 2; SPI1->DATAR = SPI_IDLE_BYTE; }',
      '    }',
      '  }',
      '}',
      '',
      'int main(void) {',
      '  SystemInit();',
      '  funGpioInitAll();',
      `  funPinMode(${misoLbl}, GPIO_Speed_50MHz | GPIO_CNF_OUT_PP_AF);`,
      `  funPinMode(${sckLbl},  GPIO_CNF_IN_FLOATING);`,
      `  funPinMode(${mosiLbl}, GPIO_CNF_IN_FLOATING);`,
      `  funPinMode(PIN_CS, ${cfg.cs_active_low ? 'GPIO_CNF_IN_PUPD' : 'GPIO_CNF_IN_FLOATING'});`,
      ...(anyDyn ? ['  rng_state ^= SysTick->CNT; if (rng_state == 0) rng_state = 0xA53C91E7UL;', ...built.inits.map((s) => `  ${s}`)] : []),
      '  RCC->APB2PCENR |= RCC_APB2Periph_SPI1;',
      `  SPI1->CTLR1 = ${((cfg.spi_mode ?? 0) & 2) ? 'SPI_CPOL_High | ' : ''}${((cfg.spi_mode ?? 0) & 1) ? 'SPI_CPHA_2Edge | ' : ''}${cfg.bit_order === 'lsb' ? 'SPI_FirstBit_LSB | ' : ''}SPI_NSS_Soft;`,
      '  SPI1->CTLR2 = SPI_I2S_IT_RXNE;',
      '  SPI1->DATAR = SPI_IDLE_BYTE;',
      '  SPI1->CTLR1 |= SPI_SPE;',
      '  NVIC_EnableIRQ(SPI1_IRQn);',
      '  while (1) {',
      `    if (${cfg.cs_active_low ? 'funDigitalRead(PIN_CS)' : '!funDigitalRead(PIN_CS)'}) {`,
      '      state = 0; tx_pos = 0; SPI1->DATAR = SPI_IDLE_BYTE;',
      ...built.perTxnInits.map((s) => `      ${s}`),
      '    }',
      '  }',
      '}',
    ].join('\n');
    return {
      filename: `spi_slave_${board.id}_ch32fun.c`,
      languageLabel: `${board.short_name} · WCH ch32fun C`,
      code,
    };
  }

  if (board.family === 'stm32') {
    const mosiLbl = formatBoardGpioLabel(board, pinMosi);
    const misoLbl = formatBoardGpioLabel(board, pinMiso);
    const sckLbl = formatBoardGpioLabel(board, pinSck);
    const csLbl = formatBoardGpioLabel(board, pinCs);
    const halHdr = board.id.includes('f411') ? 'stm32f4xx_hal.h' : 'stm32f1xx_hal.h';
    const csPort = `GPIO${csLbl[1]}`;
    const csPin = `GPIO_PIN_${csLbl.slice(2)}`;
    const code = [
      `// Auto-generated by MCUHive — ${board.name} Hardware SPI1 Slave (STM32 HAL / Direct DR)`,
      `// Wiring: Master MOSI -> ${mosiLbl}, Master MISO <- ${misoLbl}, Master SCK -> ${sckLbl}, Master CS -> ${csLbl}`,
      `// Flash: ${board.id.includes('f411') ? 'dfu-util -a 0 -d 0483:df11 -s 0x08000000:leave -D firmware.bin' : 'stm32flash -w firmware.bin -v /dev/ttyUSB0'}`,
      `#include "${halHdr}"`,
      '#include <stdint.h>',
      '#include <stddef.h>',
      '',
      `#define SPI_IDLE_BYTE ${toHexByte(idleByte)}`,
      '',
      ...built.decls,
      'static volatile uint8_t state = 0;',
      'static volatile const uint8_t *active_resp = NULL;',
      'static volatile size_t active_len = 0, dummy_target = 0, tx_pos = 0;',
      'static volatile uint8_t dummy_fill = SPI_IDLE_BYTE;',
      '',
      'void SPI1_IRQHandler(void) {',
      '  if (SPI1->SR & SPI_SR_RXNE) {',
      '    uint8_t received = (uint8_t)SPI1->DR;',
      '    if (state == 0) {',
      '      switch (received) {',
      ...built.cases,
      '        default: state = 2; break;',
      '      }',
      '    }',
      '    if (state == 1) {',
      '      if (tx_pos < dummy_target) { SPI1->DR = dummy_fill; tx_pos++; }',
      '      else if (tx_pos < dummy_target + active_len) { SPI1->DR = active_resp[tx_pos - dummy_target]; tx_pos++; }',
      '      else { state = 2; SPI1->DR = SPI_IDLE_BYTE; }',
      '    }',
      '  }',
      '}',
      '',
      'void mcuhive_spi_slave_start(void) {',
      ...(anyDyn ? ['  rng_state ^= HAL_GetTick(); if (rng_state == 0) rng_state = 0xA53C91E7UL;', ...built.inits.map((s) => `  ${s}`)] : []),
      '  SPI1->DR = SPI_IDLE_BYTE;',
      '  SPI1->CR2 |= SPI_CR2_RXNEIE;',
      '  SPI1->CR1 |= SPI_CR1_SPE;',
      '  NVIC_EnableIRQ(SPI1_IRQn);',
      '  while (1) {',
      `    if (HAL_GPIO_ReadPin(${csPort}, ${csPin}) == ${cfg.cs_active_low ? 'GPIO_PIN_SET' : 'GPIO_PIN_RESET'}) {`,
      '      state = 0; tx_pos = 0; SPI1->DR = SPI_IDLE_BYTE;',
      ...built.perTxnInits.map((s) => `      ${s}`),
      '    }',
      '  }',
      '}',
    ].join('\n');
    return {
      filename: `spi_slave_${board.id}_hal.c`,
      languageLabel: `${board.short_name} · STM32 HAL / Direct SPI1 C`,
      code,
    };
  }

  if (board.id === 'attiny85') {
    const csPin = pinCs <= 4 ? pinCs : 3;
    const code = [
      `// Auto-generated by MCUHive — ATtiny85 USI SPI Slave${cfg.miso_high_z ? ' with High-Z (Tri-State) MISO' : ''}`,
      `// Wiring: Master MOSI -> PB0 (DI), Master MISO <- PB1 (DO${cfg.miso_high_z ? ', High-Z when CS idle' : ''}), Master SCK -> PB2 (USCK), Master CS -> PB${csPin}`,
      '// Flash: avrdude -c usbasp -p t85 -U flash:w:firmware.hex:i',
      '#include <avr/io.h>',
      '#include <avr/interrupt.h>',
      '#include <stdint.h>',
      '#include <stddef.h>',
      '',
      `#define PIN_DI   PB0`,
      `#define PIN_DO   PB1`,
      `#define PIN_USCK PB2`,
      `#define PIN_CS   PB${csPin}`,
      `#define SPI_IDLE_BYTE ${toHexByte(idleByte)}`,
      '',
      ...built.decls,
      'static volatile uint8_t state = 0;',
      'static volatile const uint8_t *active_resp = NULL;',
      'static volatile size_t active_len = 0, dummy_target = 0, tx_pos = 0;',
      'static volatile uint8_t dummy_fill = SPI_IDLE_BYTE;',
      '',
      'ISR(USI_OVF_vect) {',
      '  uint8_t received = USIDR;',
      '  USISR = (1 << USIOIF);',
      '  if (state == 0) {',
      '    switch (received) {',
      ...built.cases,
      '      default: state = 2; break;',
      '    }',
      '  }',
      '  if (state == 1) {',
      '    if (tx_pos < dummy_target) { USIDR = dummy_fill; tx_pos++; }',
      '    else if (tx_pos < dummy_target + active_len) { USIDR = active_resp[tx_pos - dummy_target]; tx_pos++; }',
      '    else { state = 2; USIDR = SPI_IDLE_BYTE; }',
      '  } else { USIDR = SPI_IDLE_BYTE; }',
      '}',
      '',
      'int main(void) {',
      `  DDRB &= ~((1 << PIN_DI) | (1 << PIN_USCK) | (1 << PIN_CS)${cfg.miso_high_z ? ' | (1 << PIN_DO)' : ''});`,
      ...(cfg.miso_high_z ? ['  // Keep DO (MISO) as INPUT (High-Z) until CS asserts'] : ['  DDRB |= (1 << PIN_DO);']),
      `  PORTB |= (1 << PIN_CS);`,
      ...(anyDyn ? built.inits.map((s) => `  ${s}`) : []),
      `  USICR = (1 << USIOIE) | (1 << USIWM0) | (1 << USICS1)${((cfg.spi_mode ?? 0) & 1) ? ' | (1 << USICS0)' : ''};`,
      '  USIDR = SPI_IDLE_BYTE;',
      '  sei();',
      '  while (1) {',
      `    if (${cfg.cs_active_low ? '!(PINB & (1 << PIN_CS))' : '(PINB & (1 << PIN_CS))'}) {`,
      ...(cfg.miso_high_z ? ['      DDRB |= (1 << PIN_DO); // Drive MISO while selected'] : []),
      '    } else {',
      ...(cfg.miso_high_z ? ['      DDRB &= ~(1 << PIN_DO); // Float MISO High-Z when CS idle'] : []),
      '      state = 0; tx_pos = 0; USIDR = SPI_IDLE_BYTE;',
      '      USISR = (1 << USIOIF);',
      ...built.perTxnInits.map((s) => `      ${s}`),
      '    }',
      '  }',
      '}',
    ].join('\n');
    return {
      filename: 'spi_slave_attiny85_usi.c',
      languageLabel: `ATtiny85 · USI SPI Slave C${cfg.miso_high_z ? ' (High-Z MISO)' : ''}`,
      code,
    };
  }

  if (board.family === 'avr_dx' || (board.family === 'attiny' && board.supports_hw_spi_slave)) {
    const mosiLbl = formatBoardGpioLabel(board, pinMosi);
    const misoLbl = formatBoardGpioLabel(board, pinMiso);
    const sckLbl = formatBoardGpioLabel(board, pinSck);
    const csLbl = formatBoardGpioLabel(board, pinCs);
    const code = [
      `// Auto-generated by MCUHive — ${board.name} Modern UPDI AVR SPI0 Slave (avr-gcc)`,
      `// Wiring: Master MOSI -> ${mosiLbl}, Master MISO <- ${misoLbl}, Master SCK -> ${sckLbl}, Master CS -> ${csLbl}`,
      `// Flash via 1-Wire UPDI: pymcuprog write -t uart -u /dev/ttyUSB0 -d ${board.id} -f firmware.hex`,
      '#include <avr/io.h>',
      '#include <avr/interrupt.h>',
      '#include <stdint.h>',
      '#include <stddef.h>',
      '',
      `#define SPI_IDLE_BYTE ${toHexByte(idleByte)}`,
      '',
      ...built.decls,
      'static volatile uint8_t state = 0;',
      'static volatile const uint8_t *active_resp = NULL;',
      'static volatile size_t active_len = 0, dummy_target = 0, tx_pos = 0;',
      'static volatile uint8_t dummy_fill = SPI_IDLE_BYTE;',
      '',
      'ISR(SPI0_INT_vect) {',
      '  uint8_t received = SPI0.DATA;',
      '  if (state == 0) {',
      '    switch (received) {',
      ...built.cases,
      '      default: state = 2; break;',
      '    }',
      '  }',
      '  if (state == 1) {',
      '    if (tx_pos < dummy_target) { SPI0.DATA = dummy_fill; tx_pos++; }',
      '    else if (tx_pos < dummy_target + active_len) { SPI0.DATA = active_resp[tx_pos - dummy_target]; tx_pos++; }',
      '    else { state = 2; SPI0.DATA = SPI_IDLE_BYTE; }',
      '  }',
      '  SPI0.INTFLAGS = SPI_IF_bm;',
      '}',
      '',
      'int main(void) {',
      `  PORT${misoLbl[1]}.DIRSET = PIN${misoLbl.slice(2)}_bm; // MISO out`,
      ...(anyDyn ? built.inits.map((s) => `  ${s}`) : []),
      `  SPI0.CTRLB = SPI_MODE_${(cfg.spi_mode ?? 0) & 3}_gc;`,
      `  SPI0.CTRLA = SPI_ENABLE_bm${cfg.bit_order === 'lsb' ? ' | SPI_DORD_bm' : ''}; // MASTER=0 (Slave)`,
      '  SPI0.INTCTRL = SPI_IE_bm;',
      '  SPI0.DATA = SPI_IDLE_BYTE;',
      '  sei();',
      '  while (1) {',
      `    if (${cfg.cs_active_low ? '' : '!'} (PORT${csLbl[1]}.IN & PIN${csLbl.slice(2)}_bm)) {`,
      '      state = 0; tx_pos = 0; SPI0.DATA = SPI_IDLE_BYTE;',
      ...built.perTxnInits.map((s) => `      ${s}`),
      '    }',
      '  }',
      '}',
    ].join('\n');
    return {
      filename: `spi_slave_${board.id}_updi.c`,
      languageLabel: `${board.short_name} · Modern AVR UPDI SPI0 C`,
      code,
    };
  }

  if (board.family === 'arduino') {
    const code = [
      `// Auto-generated by MCUHive — ${board.name} Hardware SPI Slave Sketch`,
      `// Wiring: Master MOSI -> ${formatBoardGpioLabel(board, pinMosi)}, Master MISO <- ${formatBoardGpioLabel(board, pinMiso)}, Master SCK -> ${formatBoardGpioLabel(board, pinSck)}, Master CS -> ${formatBoardGpioLabel(board, pinCs)}`,
      '#include <Arduino.h>',
      '#include <SPI.h>',
      '',
      `#define PIN_CS ${pinCs}`,
      `#define PIN_MISO ${pinMiso}`,
      `#define SPI_IDLE_BYTE ${toHexByte(idleByte)}`,
      '',
      ...built.decls,
      'volatile uint8_t state = 0;',
      'volatile const uint8_t *active_resp = nullptr;',
      'volatile size_t active_len = 0, dummy_target = 0, tx_pos = 0;',
      'volatile uint8_t dummy_fill = SPI_IDLE_BYTE;',
      '',
      '#if defined(__AVR__)',
      'ISR(SPI_STC_vect) {',
      '  uint8_t received = SPDR;',
      '  if (state == 0) {',
      '    switch (received) {',
      ...built.cases,
      '      default: state = 2; break;',
      '    }',
      '  }',
      '  if (state == 1) {',
      '    if (tx_pos < dummy_target) { SPDR = dummy_fill; tx_pos++; }',
      '    else if (tx_pos < dummy_target + active_len) { SPDR = active_resp[tx_pos - dummy_target]; tx_pos++; }',
      '    else { state = 2; SPDR = SPI_IDLE_BYTE; }',
      '  }',
      '}',
      '#endif',
      '',
      'void setup() {',
      '  pinMode(PIN_MISO, OUTPUT);',
      `  pinMode(PIN_CS, ${cfg.cs_active_low ? 'INPUT_PULLUP' : 'INPUT'});`,
      ...(anyDyn ? ['  rng_state ^= micros(); if (rng_state == 0) rng_state = 0xA53C91E7UL;', ...built.inits.map((s) => `  ${s}`)] : []),
      '#if defined(__AVR__)',
      `  SPCR = _BV(SPE) | _BV(SPIE)${((cfg.spi_mode ?? 0) & 2) ? ' | _BV(CPOL)' : ''}${((cfg.spi_mode ?? 0) & 1) ? ' | _BV(CPHA)' : ''}${cfg.bit_order === 'lsb' ? ' | _BV(DORD)' : ''};`,
      '  SPDR = SPI_IDLE_BYTE;',
      '#endif',
      '}',
      '',
      'void loop() {',
      `  if (${cfg.cs_active_low ? 'digitalRead(PIN_CS) == HIGH' : 'digitalRead(PIN_CS) == LOW'}) {`,
      '    state = 0; tx_pos = 0;',
      '#if defined(__AVR__)',
      '    SPDR = SPI_IDLE_BYTE;',
      '#endif',
      ...built.perTxnInits.map((s) => `    ${s}`),
      '  }',
      '}',
    ].join('\n');
    return {
      filename: `spi_slave_${board.id}.ino`,
      languageLabel: `${board.short_name} · Arduino AVR SPI Slave (.ino)`,
      code,
    };
  }

  // ESP32 / ESP32-S3 / ESP32-C3 (ESP-IDF / Arduino-ESP32 driver/spi_slave.h)
  const hostName = board.id === 'esp32_devkit' ? 'VSPI_HOST' : 'SPI2_HOST';
  const code = [
    `// Auto-generated by MCUHive — ${board.name} Hardware SPI Slave (Arduino-ESP32 / ESP-IDF)`,
    `// Wiring: Master MOSI -> GPIO${pinMosi}, Master MISO <- GPIO${pinMiso}, Master SCK -> GPIO${pinSck}, Master CS -> GPIO${pinCs}`,
    '#include <Arduino.h>',
    '#include "driver/spi_slave.h"',
    '',
    `#define PIN_MOSI ${pinMosi}`,
    `#define PIN_MISO ${pinMiso}`,
    `#define PIN_SCK  ${pinSck}`,
    `#define PIN_CS   ${pinCs}`,
    `#define SPI_IDLE_BYTE ${toHexByte(idleByte)}`,
    '',
    ...built.decls,
    'static uint8_t dma_rx[256] __attribute__((aligned(4)));',
    'static uint8_t dma_tx[256] __attribute__((aligned(4)));',
    '',
    'void setup() {',
    '  Serial.begin(115200);',
    ...(anyDyn ? ['  rng_state ^= (uint32_t)esp_timer_get_time(); if (rng_state == 0) rng_state = 0xA53C91E7UL;', ...built.inits.map((s) => `  ${s}`)] : []),
    '  spi_bus_config_t buscfg = {};',
    '  buscfg.mosi_io_num = PIN_MOSI; buscfg.miso_io_num = PIN_MISO; buscfg.sclk_io_num = PIN_SCK;',
    '  spi_slave_interface_config_t slvcfg = {};',
    `  slvcfg.mode = ${(cfg.spi_mode ?? 0) & 3}; slvcfg.spics_io_num = PIN_CS; slvcfg.queue_size = 2;`,
    `  spi_slave_initialize(${hostName}, &buscfg, &slvcfg, SPI_DMA_CH_AUTO);`,
    '}',
    '',
    'void loop() {',
    '  // Note: ESP32 SPI slave DMA pre-queues TX buffers per CS transaction.',
    '  // For 1-byte command -> immediate same-CS reply, pair with single-byte polling or preload expected reply:',
    '  spi_slave_transaction_t t = {};',
    '  t.length = sizeof(dma_rx) * 8; t.rx_buffer = dma_rx; t.tx_buffer = dma_tx;',
    `  if (spi_slave_transmit(${hostName}, &t, portMAX_DELAY) == ESP_OK) {`,
    '    uint8_t cmd = dma_rx[0];',
    '    const uint8_t *active_resp = nullptr; size_t active_len = 0, dummy_target = 0, tx_pos = 0; uint8_t dummy_fill = SPI_IDLE_BYTE; int state = 0;',
    '    switch (cmd) {',
    ...built.cases,
    '      default: break;',
    '    }',
    '    memset(dma_tx, SPI_IDLE_BYTE, sizeof(dma_tx));',
    '    if (state == 1 && active_resp) {',
    '      for (size_t i = 0; i < dummy_target && i < sizeof(dma_tx); i++) dma_tx[i] = dummy_fill;',
    '      for (size_t i = 0; i < active_len && (dummy_target + i) < sizeof(dma_tx); i++) dma_tx[dummy_target + i] = active_resp[i];',
    '    }',
    ...built.perTxnInits.map((s) => `    ${s}`),
    '  }',
    '}',
  ].join('\n');

  return {
    filename: `spi_slave_${board.id}.ino`,
    languageLabel: `${board.short_name} · ESP-IDF / Arduino-ESP32 (.ino)`,
    code,
  };
}

export function buildCatalogHardwareFromImport(
  imported: HandshakeImportResult,
  meta: {
    name: string;
    category: string;
    manufacturer: string;
    partNumber: string;
    supplyVoltage: string;
    description: string;
    kind: ComponentKind;
  },
): CatalogHardware {
  const slug = meta.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const id = `custom_hs_${slug || 'part'}_${Date.now().toString(36).slice(-4)}`;
  const pico = getBoardProfile('pico_w');

  return {
    id,
    name: meta.name.trim() || imported.suggestedName,
    category: meta.category || imported.suggestedCategory,
    kind: meta.kind,
    description: meta.description.trim() || imported.suggestedDescription,
    wiring_notes: `Portable handshake imported from ${imported.frameworkLabel} (${getBoardProfile(imported.detectedBoardId).short_name}). Pins automatically remap to any target MCU board.`,
    supply_voltage: meta.supplyVoltage.trim() || imported.suggestedSupplyVoltage,
    formula_description: imported.spiSlave?.enabled
      ? `SPI Slave Mode ${imported.spiSlave.spi_mode} (${imported.spiSlave.rules.length} cmd rules)`
      : `${imported.steps.length} handshake steps`,
    driver_hint: imported.spiSlave?.enabled ? 'spi_slave_responder' : 'handshake_custom',
    manufacturer: meta.manufacturer.trim() || 'Community / Imported',
    part_number: meta.partNumber.trim() || '',
    source: 'Imported Code',
    verification: 'verified',
    form_factor: 'module',
    driver_support: 'generic_io',
    is_inline_part: false,
    pin_requirements: imported.pins.map((p) => ({
      role: p.role,
      label: p.role.toUpperCase(),
      mode: p.mode,
      recommended_gpio: p.gpio,
      allowed_gpios:
        p.mode === 'adc' || p.mode === 'adc_ac_rms' || p.mode === 'adc_4_20ma'
          ? pico.adc_gpios
          : pico.valid_gpios,
      required: true,
    })),
    pin_guide: imported.pinGuide,
    companion_hardware: [],
    default_inline_components: [],
    default_config: {
      unit: imported.spiSlave?.enabled ? 'txns' : 'state',
      scale: 1.0,
      offset: 0.0,
      min_value: 0,
      max_value: 100,
      pwm_freq_hz: null,
      poll_interval_ms: 2000,
      pulse_ms: null,
      invert: false,
      calibration: null,
      bus_protocol: null,
      bus_channels: [],
      handshake_steps: imported.steps,
      handshake_serial: imported.serial,
      spi_slave: imported.spiSlave,
    },
    secondary_unit: null,
    custom: true,
  };
}
