import {
  buildApplianceRetrofitPlan,
  getDefaultRetrofitSelection,
  getDomainOptionConfig,
  isMonitorAdcOption,
  supportsDualPathRetrofit,
  type ControlOption,
  type MonitorOption,
} from './applianceRetrofit';
import {
  buildBundledBusPlan,
  buildDefaultChannelsForInterface,
  getBundledBusProfile,
  getDefaultBundledBusSelection,
  type BundledBusSelection,
  type BusInterfaceId,
} from './bundledBus';
import {
  convertHandshakeCode,
  type CodeFramework,
  type ExtractedPinInfo,
  type HandshakeImportResult,
  type ParserHints,
} from './handshakeCodeImporter';
import {
  formatBoardGpioLabel,
  getBoardProfile,
  isBoardPin5vTolerant,
  remapPinsForBoard,
} from './mcuBoards';
import type {
  CatalogHardware,
  ComponentConfig,
  ComponentKind,
  DeviceBlueprint,
  HandshakeSerialConfig,
  HandshakeStep,
  InlineComponent,
  McuBoardProfile,
  ModulePinGuide,
  PinBinding,
  ProjectAnnotation,
  ProjectConnection,
  ProjectWireSignal,
  SpiSlaveConfig,
} from './types';

export interface DetectedProjectPart {
  id: string;
  name: string;
  hardwareLabel: string;
  kind: ComponentKind;
  /** Suggested catalog search query or known catalog ID for 1-click linking */
  catalogIdHint?: string | null;
  catalogQuery: string;
  bus?: 'i2c' | 'spi' | 'spi_slave' | 'uart' | 'onewire' | 'pwm' | 'adc' | 'gpio' | 'neopixel';
  i2cAddress?: string | null;
  pins: PinBinding[];
  config: ComponentConfig;
  inlineComponents: InlineComponent[];
  confidence: 'high' | 'medium' | 'inferred';
  evidence: string;
  linkedCatalogItem?: CatalogHardware | null;
  customPart?: CatalogHardware | null;
  pinNotes?: string;
  /** Which MCU board this part originally belonged to (for multi-MCU builds & consolidation) */
  originBoardId?: string;
  originBoardLabel?: string;
  consolidatedFromBoardId?: string;
  /** True when added from Catalog/manually as an external target device that MCUs connect into */
  isCatalogDevice?: boolean;
  /** Active target-device pin guide (derived from selected catalog interfacing option + user pin renames/additions) */
  activePinGuide?: ModulePinGuide[];
  /** Active Bundled Multi-Channel Bus interface & channel calibration selection (e.g. Davis VP2, Modbus RTU, CAN BMS) */
  bundledBusSelection?: BundledBusSelection | null;
  /** Active Dual-Path / Domain Retrofit option selection (e.g. Industrial MFC, Detectors, Smart PCBs, Appliances) */
  retrofitSelection?: { control: ControlOption; monitor: MonitorOption } | null;
  /** Human-readable label of the currently selected catalog interfacing option */
  interfaceLabel?: string;
  /** Expected data format, protocol framing, or calibration formula for the active interfacing option */
  formulaHint?: string;
  /** Wiring summary for the active interfacing option */
  wiringHint?: string;
}

export type CompanionLinkBus = 'gpio' | 'spi' | 'i2c' | 'uart' | 'independent';

export interface CompanionBoardDraft {
  id: string;
  label: string;
  boardId: string;
  linkBus: CompanionLinkBus;
  code: string;
  filename: string;
  analysis: ProjectCodeAnalysis | null;
  parts: DetectedProjectPart[];
  parserHints?: ParserHints;
}

export type ConsolidationVerdict =
  | 'needs_code'
  | 'can_consolidate'
  | 'conditional'
  | 'keep_companion';

export interface CompanionConsolidationReport {
  companionId: string;
  companionBoard: McuBoardProfile;
  targetBoard: McuBoardProfile;
  verdict: ConsolidationVerdict;
  headline: string;
  summary: string;
  reasons: string[];
  cautions: string[];
  blockers: string[];
  suggestedBetterMainBoards: string[];
  absorbedPartsCount: number;
  absorbedHandshakeSteps: number;
  hasSpiSlave: boolean;
  neededGpios: number;
  freeGpios: number;
  neededAdcs: number;
  freeAdcs: number;
  sharedI2cBus: boolean;
  needsVoltageShift: boolean;
}

export interface ProjectCodeAnalysis {
  framework: CodeFramework;
  frameworkLabel: string;
  detectedBoardId: string;
  suggestedTitle: string;
  suggestedSummary: string;
  suggestedCategory: string;
  suggestedTags: string[];
  parts: DetectedProjectPart[];
  annotations: ProjectAnnotation[];
  handshake: HandshakeImportResult;
  detectedI2cAddresses: string[];
  detectedLibraries: string[];
  /** Extracted pins & symbols so the UI can let users teach/correct pin roles */
  detectedPins: ExtractedPinInfo[];
  /** Plain-English summary of what the parser understood vs any ambiguities */
  parserDiagnostics: string[];
}

function makePartId(prefix = 'pp'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function defaultConfig(partial?: Partial<ComponentConfig>): ComponentConfig {
  return {
    unit: '',
    scale: 1,
    offset: 0,
    min_value: 0,
    max_value: 100,
    pwm_freq_hz: null,
    poll_interval_ms: 2000,
    pulse_ms: null,
    invert: false,
    calibration: null,
    bus_protocol: null,
    bus_channels: [],
    handshake_steps: [],
    handshake_serial: null,
    spi_slave: null,
    ...partial,
  };
}

interface LibrarySignature {
  id: string;
  name: string;
  pattern: RegExp;
  catalogIdHint?: string;
  catalogQuery: string;
  kind: ComponentKind;
  bus: DetectedProjectPart['bus'];
  defaultI2cAddr?: string;
  unit: string;
  fiveVoltOnly?: boolean;
  category: string;
}

const LIBRARY_SIGNATURES: LibrarySignature[] = [
  // Climate / Env
  { id: 'bme280', name: 'BME280 / BMP280 Climate Sensor', pattern: /\b(?:Adafruit_BME280|BME280|BMP280|bme280)\b/i, catalogIdHint: 'bme280_climate', catalogQuery: 'BME280', kind: 'temperature_sensor', bus: 'i2c', defaultI2cAddr: '0x76', unit: '°C', category: 'Temperature & Climate' },
  { id: 'sht40', name: 'SHT40 / SHT4x / SHT31 Temp & Humidity', pattern: /\b(?:Adafruit_SHT4x|SHT40|SHT41|SHT31|sht4x|sht3x)\b/i, catalogIdHint: 'sht40_climate', catalogQuery: 'SHT40', kind: 'temperature_sensor', bus: 'i2c', defaultI2cAddr: '0x44', unit: '°C', category: 'Temperature & Climate' },
  { id: 'aht20', name: 'AHT20 / AHT10 Temp & Humidity', pattern: /\b(?:Adafruit_AHTX0|AHT20|AHT10|ahtx0)\b/i, catalogIdHint: 'aht20_climate', catalogQuery: 'AHT20', kind: 'temperature_sensor', bus: 'i2c', defaultI2cAddr: '0x38', unit: '°C', category: 'Temperature & Climate' },
  { id: 'mcp9808', name: 'MCP9808 Precision Temp Sensor', pattern: /\b(?:Adafruit_MCP9808|MCP9808|mcp9808)\b/i, catalogIdHint: 'mcp9808_temp', catalogQuery: 'MCP9808', kind: 'temperature_sensor', bus: 'i2c', defaultI2cAddr: '0x18', unit: '°C', category: 'Temperature & Climate' },
  { id: 'scd40', name: 'SCD40 / SCD41 CO2 Sensor', pattern: /\b(?:SensirionI2CScd4x|SCD40|SCD41|scd4x)\b/i, catalogIdHint: 'scd40_co2', catalogQuery: 'SCD40', kind: 'analog_sensor', bus: 'i2c', defaultI2cAddr: '0x62', unit: 'ppm', category: 'Temperature & Climate' },
  { id: 'emc2101', name: 'EMC2101 I2C PWM Fan Controller', pattern: /\b(?:Adafruit_EMC2101|EMC2101|emc2101)\b/i, catalogIdHint: 'emc2101_fan', catalogQuery: 'EMC2101', kind: 'fan_controller', bus: 'i2c', defaultI2cAddr: '0x4C', unit: '%', category: 'Cooling & Fans' },
  { id: 'dht', name: 'DHT22 / DHT11 Temp & Humidity', pattern: /\b(?:DHT\.h|DHT_Unified|dht\.DHT22|dht\.DHT11|Adafruit_DHT)\b/i, catalogIdHint: 'dht22_temp_humidity', catalogQuery: 'DHT22', kind: 'temperature_sensor', bus: 'gpio', unit: '°C', category: 'Temperature & Climate' },
  { id: 'ds18b20', name: 'DS18B20 1-Wire Temperature Probe', pattern: /\b(?:DallasTemperature|DS18X20|ds18x20|OneWire|onewire)\b/i, catalogIdHint: 'ds18b20_temp', catalogQuery: 'DS18B20', kind: 'temperature_sensor', bus: 'onewire', unit: '°C', category: 'Temperature & Climate' },
  { id: 'mlx90614', name: 'MLX90614 IR Non-Contact Thermometer', pattern: /\b(?:Adafruit_MLX90614|MLX90614|mlx90614)\b/i, catalogQuery: 'MLX90614', kind: 'temperature_sensor', bus: 'i2c', defaultI2cAddr: '0x5A', unit: '°C', category: 'Temperature & Climate' },
  // Power / ADC / DAC / Load Cell / Thermocouple
  { id: 'ina219', name: 'INA219 / INA226 / INA260 Power Monitor', pattern: /\b(?:Adafruit_INA219|INA219|INA226|INA260|ina219)\b/i, catalogIdHint: 'ina219_power', catalogQuery: 'INA219', kind: 'analog_sensor', bus: 'i2c', defaultI2cAddr: '0x40', unit: 'W', category: 'Power & Energy' },
  { id: 'ads1115', name: 'ADS1115 16-Bit I2C ADC', pattern: /\b(?:Adafruit_ADS1X15|ADS1115|ADS1015|ads1x15)\b/i, catalogQuery: 'ADS1115', kind: 'analog_sensor', bus: 'i2c', defaultI2cAddr: '0x48', unit: 'V', category: 'Analog & Converters' },
  { id: 'mcp4725', name: 'MCP4725 12-Bit I2C DAC', pattern: /\b(?:Adafruit_MCP4725|MCP4725|mcp4725)\b/i, catalogQuery: 'MCP4725', kind: 'pwm_output', bus: 'i2c', defaultI2cAddr: '0x60', unit: 'V', category: 'Analog & Converters' },
  { id: 'pca9685', name: 'PCA9685 16-Ch I2C PWM / Servo Driver', pattern: /\b(?:Adafruit_PWMServoDriver|PCA9685|pca9685)\b/i, catalogQuery: 'PCA9685', kind: 'pwm_output', bus: 'i2c', defaultI2cAddr: '0x40', unit: '%', category: 'Motors, Servos & Actuators' },
  { id: 'hx711', name: 'HX711 Load Cell Amplifier', pattern: /\b(?:HX711|hx711)\b/i, catalogIdHint: 'hx711_loadcell', catalogQuery: 'HX711', kind: 'analog_sensor', bus: 'gpio', unit: 'g', category: 'Force & Weight' },
  { id: 'max6675', name: 'MAX6675 K-Type Thermocouple', pattern: /\b(?:max6675|MAX6675)\b/i, catalogIdHint: 'max6675_thermocouple', catalogQuery: 'MAX6675', kind: 'temperature_sensor', bus: 'spi', unit: '°C', category: 'Industrial Process & Plant Controls' },
  { id: 'max31855', name: 'MAX31855 / MAX31856 Thermocouple', pattern: /\b(?:Adafruit_MAX31855|MAX31855|MAX31856|max31856)\b/i, catalogIdHint: 'thermocouple_max31856_universal', catalogQuery: 'MAX31856', kind: 'temperature_sensor', bus: 'spi', unit: '°C', category: 'Industrial Process & Plant Controls' },
  { id: 'max31865', name: 'MAX31865 PT100 / PT1000 RTD', pattern: /\b(?:Adafruit_MAX31865|MAX31865|max31865)\b/i, catalogIdHint: 'rtd_max31865_pt100_pt1000', catalogQuery: 'MAX31865', kind: 'temperature_sensor', bus: 'spi', unit: '°C', category: 'Industrial Process & Plant Controls' },
  // Displays
  { id: 'ssd1306', name: 'SSD1306 / SH1106 I2C OLED Display', pattern: /\b(?:Adafruit_SSD1306|SSD1306|SH1106|ssd1306|U8g2)\b/i, catalogQuery: 'SSD1306 OLED', kind: 'status_led', bus: 'i2c', defaultI2cAddr: '0x3C', unit: '', category: 'Displays & LEDs' },
  { id: 'st7789', name: 'ST7789 / ILI9341 SPI TFT Display', pattern: /\b(?:Adafruit_ST7789|Adafruit_ILI9341|ST7789|ST7735|ILI9341|TFT_eSPI)\b/i, catalogQuery: 'ST7789', kind: 'status_led', bus: 'spi', unit: '', category: 'Displays & LEDs' },
  { id: 'lcd_i2c', name: 'PCF8574 I2C Character LCD (16x2/20x4)', pattern: /\b(?:LiquidCrystal_I2C|PCF8574)\b/i, catalogQuery: 'PCF8574 LCD', kind: 'status_led', bus: 'i2c', defaultI2cAddr: '0x27', unit: '', fiveVoltOnly: true, category: 'Displays & LEDs' },
  // Motion / Distance / Light / RF / CAN / Modbus
  { id: 'mpu6050', name: 'MPU6050 / ICM20948 / BNO055 IMU', pattern: /\b(?:Adafruit_MPU6050|MPU6050|ICM20948|BNO055|L3G4200D)\b/i, catalogQuery: 'MPU6050', kind: 'analog_sensor', bus: 'i2c', defaultI2cAddr: '0x68', unit: 'deg/s', category: 'Motion & IMU' },
  { id: 'vl53l0x', name: 'VL53L0X / VL53L1X Time-of-Flight Laser', pattern: /\b(?:Adafruit_VL53L0X|VL53L0X|VL53L1X|vl53l0x)\b/i, catalogQuery: 'VL53L0X', kind: 'analog_sensor', bus: 'i2c', defaultI2cAddr: '0x29', unit: 'mm', category: 'Distance & Proximity' },
  { id: 'hcsr04', name: 'HC-SR04 Ultrasonic Distance Sensor', pattern: /\b(?:NewPing|HCSR04|HC_SR04|TRIG_PIN[\s\S]{0,80}ECHO_PIN|pulseIn\s*\([^)]*ECHO)\b/i, catalogIdHint: 'hc_sr04_ultrasonic', catalogQuery: 'HC-SR04', kind: 'analog_sensor', bus: 'gpio', unit: 'cm', fiveVoltOnly: true, category: 'Distance & Proximity' },
  { id: 'bh1750', name: 'BH1750 / VEML7700 / TSL2591 Light Sensor', pattern: /\b(?:BH1750|VEML7700|TSL2591|veml7700|tsl2591)\b/i, catalogQuery: 'BH1750', kind: 'analog_sensor', bus: 'i2c', defaultI2cAddr: '0x23', unit: 'lux', category: 'Light & Optics' },
  { id: 'mfrc522', name: 'MFRC522 / PN532 RFID / NFC Reader', pattern: /\b(?:MFRC522|PN532|mfrc522)\b/i, catalogIdHint: 'mfrc522_rfid', catalogQuery: 'MFRC522', kind: 'digital_input', bus: 'spi', unit: '', category: 'RF, GPS & Communications' },
  { id: 'rf_spi', name: 'RFM69 / SX1262 LoRa / CC1101 / nRF24L01 Radio', pattern: /\b(?:RH_RF69|RH_RF95|RadioLib|SX1262|CC1101|RF24|nrf24)\b/i, catalogQuery: 'RFM69', kind: 'analog_sensor', bus: 'spi', unit: 'dBm', category: 'RF, GPS & Communications' },
  { id: 'mcp2515', name: 'MCP2515 SPI CAN Bus Transceiver', pattern: /\b(?:MCP2515|mcp_can|ACAN2515)\b/i, catalogQuery: 'MCP2515', kind: 'analog_sensor', bus: 'spi', unit: '', fiveVoltOnly: true, category: 'RF, GPS & Communications' },
  { id: 'rs485', name: 'SP3485 / MAX485 RS-485 Modbus RTU', pattern: /\b(?:ModbusMaster|ModbusRTU|modbus|RS485|MAX485|SP3485)\b/i, catalogIdHint: 'rj45_rs485_modbus_generic', catalogQuery: 'MAX485 RS-485', kind: 'analog_sensor', bus: 'uart', unit: '', category: 'Industrial Process & Plant Controls' },
  // LEDs / Servos / Motors
  { id: 'neopixel', name: 'WS2812B / NeoPixel Addressable LED Strip', pattern: /\b(?:Adafruit_NeoPixel|FastLED|neopixel\.NeoPixel|WS2812|NEO_GRB)\b/i, catalogIdHint: 'neopixel_ws2812b', catalogQuery: 'WS2812B NeoPixel', kind: 'status_led', bus: 'neopixel', unit: '%', fiveVoltOnly: true, category: 'Displays & LEDs' },
  { id: 'servo', name: 'PWM Hobby Servo (50 Hz)', pattern: /\b(?:<Servo\.h>|ESP32Servo|Servo\s+\w+|\.attach\s*\(\s*\w+\s*\))\b/, catalogIdHint: 'appliance_servo_button_pusher', catalogQuery: 'SG90 Servo', kind: 'pwm_output', bus: 'pwm', unit: '°', fiveVoltOnly: true, category: 'Motors, Servos & Actuators' },
  { id: 'stepper', name: 'Stepper / H-Bridge Motor Driver (DRV8833 / A4988 / L298N)', pattern: /\b(?:AccelStepper|Stepper\.h|DRV8833|A4988|TMC2209|L298N)\b/i, catalogQuery: 'DRV8833', kind: 'pwm_output', bus: 'gpio', unit: 'steps', category: 'Motors, Servos & Actuators' },
  { id: 'ds3231', name: 'DS3231 Precision I2C RTC', pattern: /\b(?:RTClib|RTC_DS3231|DS3231)\b/i, catalogQuery: 'DS3231', kind: 'analog_sensor', bus: 'i2c', defaultI2cAddr: '0x68', unit: '', category: 'Clocks & Timing' },
];

const I2C_ADDRESS_HINTS: Record<string, { name: string; query: string; catalogId?: string; kind: ComponentKind; unit: string }> = {
  '0x18': { name: 'MCP9808 Temperature Sensor', query: 'MCP9808', catalogId: 'mcp9808_temp', kind: 'temperature_sensor', unit: '°C' },
  '0x23': { name: 'BH1750 Ambient Light Sensor', query: 'BH1750', kind: 'analog_sensor', unit: 'lux' },
  '0x27': { name: 'PCF8574 I2C LCD / GPIO Expander', query: 'PCF8574', kind: 'status_led', unit: '' },
  '0x29': { name: 'VL53L0X Time-of-Flight Sensor', query: 'VL53L0X', kind: 'analog_sensor', unit: 'mm' },
  '0x38': { name: 'AHT20 Temp & Humidity Sensor', query: 'AHT20', catalogId: 'aht20_climate', kind: 'temperature_sensor', unit: '°C' },
  '0x3C': { name: 'SSD1306 OLED Display', query: 'SSD1306', kind: 'status_led', unit: '' },
  '0x40': { name: 'INA219 Power Monitor / PCA9685 PWM', query: 'INA219', catalogId: 'ina219_power', kind: 'analog_sensor', unit: 'W' },
  '0x44': { name: 'SHT40 / SHT31 Climate Sensor', query: 'SHT40', catalogId: 'sht40_climate', kind: 'temperature_sensor', unit: '°C' },
  '0x48': { name: 'ADS1115 16-Bit ADC / TMP102', query: 'ADS1115', kind: 'analog_sensor', unit: 'V' },
  '0x4C': { name: 'EMC2101 I2C Fan Controller', query: 'EMC2101', catalogId: 'emc2101_fan', kind: 'fan_controller', unit: '%' },
  '0x60': { name: 'MCP4725 12-Bit I2C DAC', query: 'MCP4725', kind: 'pwm_output', unit: 'V' },
  '0x62': { name: 'SCD40 CO2 Sensor', query: 'SCD40', catalogId: 'scd40_co2', kind: 'analog_sensor', unit: 'ppm' },
  '0x68': { name: 'MPU6050 IMU / DS3231 RTC', query: 'MPU6050', kind: 'analog_sensor', unit: '' },
  '0x76': { name: 'BME280 / BMP280 Climate Sensor', query: 'BME280', catalogId: 'bme280_climate', kind: 'temperature_sensor', unit: '°C' },
  '0x77': { name: 'BME280 / BMP280 Climate Sensor', query: 'BME280', catalogId: 'bme280_climate', kind: 'temperature_sensor', unit: '°C' },
};

function makeNote(
  kind: ProjectAnnotation['kind'],
  title: string,
  body: string,
  target_ref?: string,
): ProjectAnnotation {
  return {
    id: makePartId('note'),
    kind,
    title,
    body,
    target_ref: target_ref ?? null,
  };
}

/**
 * Full Base-Code Project Analyzer:
 * Parses arbitrary microcontroller firmware/sketches (across all 17 supported frameworks) into
 * catalog-linkable parts, pins, handshake/SPI-slave configs, and electrical safety warnings.
 */
export function analyzeBaseCodeProject(
  code: string,
  opts?: { filename?: string; sourceBoardId?: string; parserHints?: ParserHints },
): ProjectCodeAnalysis {
  const handshake = convertHandshakeCode(code, opts);
  const board = getBoardProfile(opts?.sourceBoardId || handshake.detectedBoardId);
  const parts: DetectedProjectPart[] = [];
  const annotations: ProjectAnnotation[] = [];
  const detectedLibraries: string[] = [];
  const detectedI2cAddrs = new Set<string>();
  const parserDiagnostics: string[] = [...handshake.highlights];

  // 1. Collect explicit #include / Python import headers for UI visibility
  const incRe = /^\s*(?:#include\s*[<"]([^>"]+)[>"]|(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+)))/gm;
  let m: RegExpExecArray | null;
  while ((m = incRe.exec(code)) !== null) {
    const lib = (m[1] || m[2] || m[3] || '').trim();
    if (lib && !detectedLibraries.includes(lib)) detectedLibraries.push(lib);
  }

  // 2. Scan I2C hex addresses in Wire.beginTransmission / .begin(0x..) / HAL_I2C / writeto
  const i2cAddrRe =
    /(?:beginTransmission|requestFrom|writeto(?:_mem)?|readfrom(?:_mem)?|HAL_I2C_Master_Transmit\s*\([^,]+,\s*|\.begin\s*)\(\s*(0x[0-9a-fA-F]{2})(?:\s*<<\s*1)?/gi;
  while ((m = i2cAddrRe.exec(code)) !== null) {
    const raw = parseInt(m[1], 16);
    const addr7 = raw > 0x7f ? (raw >> 1) & 0x7f : raw & 0x7f;
    if (addr7 >= 0x08 && addr7 <= 0x77) {
      detectedI2cAddrs.add(`0x${addr7.toString(16).toUpperCase().padStart(2, '0')}`);
    }
  }

  // 3. Hardware SPI Slave Responder (highest priority specialized block!)
  const claimedRoles = new Set<string>();
  if (handshake.spiSlave?.enabled) {
    const spiPins = handshake.extractedPins
      .filter((ep) => ep.mode.startsWith('spi_'))
      .map((ep) => {
        claimedRoles.add(ep.role);
        return { role: ep.role, gpio: ep.sourceGpio, mode: ep.mode, ...(ep.pull ? { pull: ep.pull } : {}) };
      });
    parts.push({
      id: makePartId('spis'),
      name: handshake.spiSlave.miso_high_z
        ? 'SPI Slave Handshake Responder (High-Z MISO)'
        : 'SPI Slave Handshake Responder',
      hardwareLabel: `SPI Slave Mode ${handshake.spiSlave.spi_mode} (${handshake.spiSlave.rules.length} rules${handshake.spiSlave.miso_high_z ? ' · High-Z MISO' : ''})`,
      kind: 'analog_sensor',
      catalogQuery: 'SPI Slave Handshake',
      bus: 'spi_slave',
      pins: spiPins.length > 0
        ? spiPins
        : [
            { role: 'spi_mosi', gpio: board.default_spi_mosi ?? 16, mode: 'spi_mosi' },
            { role: 'spi_cs', gpio: board.default_spi_cs ?? 17, mode: 'spi_cs' },
            { role: 'spi_sck', gpio: board.default_spi_sck ?? 18, mode: 'spi_sck' },
            { role: 'spi_miso', gpio: board.default_spi_miso ?? 19, mode: 'spi_miso' },
          ],
      config: defaultConfig({
        unit: 'txns',
        spi_slave: handshake.spiSlave,
        handshake_steps: handshake.steps,
        handshake_serial: handshake.serial,
      }),
      inlineComponents: [],
      confidence: 'high',
      evidence: `Hardware SPI Slave${handshake.spiSlave.miso_high_z ? ' w/ High-Z MISO' : ''} (${handshake.spiSlave.rules.map((r) => `${r.name} ${r.command_hex}`).join(', ') || 'custom command table'})`,
    });
  }

  // 4. Match known sensor/driver/actuator libraries
  const matchedLibIds = new Set<string>();
  const matchedI2cAddrs = new Set<string>();

  for (const sig of LIBRARY_SIGNATURES) {
    const hit = code.match(sig.pattern);
    if (!hit) continue;
    matchedLibIds.add(sig.id);
    if (sig.defaultI2cAddr) matchedI2cAddrs.add(sig.defaultI2cAddr.toLowerCase());

    let partPins: PinBinding[] = [];
    if (sig.bus === 'i2c') {
      partPins = [
        { role: 'sda', gpio: board.default_i2c_sda, mode: 'i2c_sda' },
        { role: 'scl', gpio: board.default_i2c_scl, mode: 'i2c_scl' },
      ];
      claimedRoles.add('sda');
      claimedRoles.add('scl');
    } else if (sig.bus === 'spi') {
      const csPin = handshake.extractedPins.find((p) => p.role === 'spi_cs' || p.role.includes('cs'));
      partPins = [
        { role: 'spi_sck', gpio: board.default_spi_sck ?? 18, mode: 'spi_sck' },
        { role: 'spi_mosi', gpio: board.default_spi_mosi ?? 19, mode: 'spi_mosi' },
        { role: 'spi_miso', gpio: board.default_spi_miso ?? 16, mode: 'spi_miso' },
        { role: 'spi_cs', gpio: csPin?.sourceGpio ?? (board.default_spi_cs ?? 17), mode: 'spi_cs' },
      ];
      ['spi_sck', 'spi_mosi', 'spi_miso', 'spi_cs'].forEach((r) => claimedRoles.add(r));
    } else if (sig.bus === 'uart') {
      partPins = [
        { role: 'uart_tx', gpio: board.default_uart_tx, mode: 'uart_tx' },
        { role: 'uart_rx', gpio: board.default_uart_rx, mode: 'uart_rx' },
      ];
      const dePin = handshake.extractedPins.find((p) => p.role === 'de_re');
      if (dePin) {
        partPins.push({ role: 'de_re', gpio: dePin.sourceGpio, mode: 'digital_out' });
        claimedRoles.add('de_re');
      }
      claimedRoles.add('uart_tx');
      claimedRoles.add('uart_rx');
    } else if (sig.bus === 'neopixel') {
      const npPin =
        code.match(/Adafruit_NeoPixel\s*\([^,]+,\s*(\w+)/)?.[1] ||
        code.match(/FastLED\.addLeds<[^>]+,\s*(\w+)/)?.[1] ||
        code.match(/NeoPixel\s*\(\s*(?:Pin\s*\()?\s*(\d+)/)?.[1];
      const gpio = npPin ? (parseInt(npPin, 10) || board.valid_gpios[0]) : (board.valid_gpios[2] ?? 6);
      partPins = [{ role: 'data', gpio, mode: 'neopixel' }];
    } else if (sig.bus === 'onewire') {
      const owPin =
        code.match(/OneWire\s+\w+\s*\(\s*(\d+)/)?.[1] ||
        code.match(/OneWire\s*\(\s*Pin\s*\(\s*(\d+)/)?.[1];
      const gpio = owPin ? parseInt(owPin, 10) : (board.valid_gpios[3] ?? 4);
      partPins = [{ role: 'data', gpio, mode: 'onewire' }];
    } else if (sig.bus === 'pwm') {
      const svPin = code.match(/\.attach\s*\(\s*(\d+)/)?.[1];
      const gpio = svPin ? parseInt(svPin, 10) : (board.valid_gpios[1] ?? 2);
      partPins = [{ role: 'pwm', gpio, mode: 'pwm' }];
    } else {
      // GPIO-based specialized parts (DHT, HX711, HC-SR04, Stepper)
      const matchingExtracted = handshake.extractedPins.filter(
        (ep) => !claimedRoles.has(ep.role) && /trig|echo|dht|hx|dout|sck|step|dir/i.test(ep.role),
      );
      if (matchingExtracted.length > 0) {
        partPins = matchingExtracted.map((ep) => {
          claimedRoles.add(ep.role);
          return { role: ep.role, gpio: ep.sourceGpio, mode: ep.mode };
        });
      } else {
        partPins = [{ role: 'signal', gpio: board.valid_gpios[0] ?? 2, mode: 'digital_in' }];
      }
    }

    parts.push({
      id: makePartId(sig.id),
      name: sig.name,
      hardwareLabel: sig.name,
      kind: sig.kind,
      catalogIdHint: sig.catalogIdHint ?? null,
      catalogQuery: sig.catalogQuery,
      bus: sig.bus,
      i2cAddress: sig.defaultI2cAddr ?? null,
      pins: partPins,
      config: defaultConfig({
        unit: sig.unit,
        pwm_freq_hz: sig.id === 'servo' ? 50 : null,
      }),
      inlineComponents: [],
      confidence: 'high',
      evidence: `Matched driver/symbol "${hit[0]}"`,
    });

    if (sig.fiveVoltOnly && board.logic_voltage_v < 4.5 && !board.five_volt_tolerant) {
      annotations.push(
        makeNote(
          'warning',
          `5V Module on ${board.logic_voltage_v.toFixed(1)}V ${board.short_name}: ${sig.name}`,
          `${sig.name} commonly operates at 5V logic. Add a BSS138 / 74AHCT125 level shifter or 2.2 kΩ / 3.3 kΩ resistor divider on signals returning to ${board.short_name}.`,
          sig.name,
        ),
      );
    }
  }

  // 5. Unmatched I2C addresses found directly in Wire / HAL_I2C / writeto calls
  for (const addr of detectedI2cAddrs) {
    if (matchedI2cAddrs.has(addr.toLowerCase())) continue;
    const hint = I2C_ADDRESS_HINTS[addr];
    parts.push({
      id: makePartId('i2c'),
      name: hint ? `${hint.name} (${addr})` : `I2C Device @ ${addr}`,
      hardwareLabel: hint ? hint.name : `I2C Device ${addr}`,
      kind: hint?.kind ?? 'analog_sensor',
      catalogIdHint: hint?.catalogId ?? null,
      catalogQuery: hint?.query ?? addr,
      bus: 'i2c',
      i2cAddress: addr,
      pins: [
        { role: 'sda', gpio: board.default_i2c_sda, mode: 'i2c_sda' },
        { role: 'scl', gpio: board.default_i2c_scl, mode: 'i2c_scl' },
      ],
      config: defaultConfig({ unit: hint?.unit ?? '' }),
      inlineComponents: [],
      confidence: hint ? 'medium' : 'inferred',
      evidence: `Detected I2C bus transaction targeting ${addr}`,
    });
    claimedRoles.add('sda');
    claimedRoles.add('scl');
  }

  // 6. Detect generic ADC (`analogRead` / `ADC(...)`) & PWM (`analogWrite` / `PWM(...)` / `ledcWrite`)
  const adcRe = /(?:analogRead|ADC)\s*\(\s*(?:Pin\s*\()?\s*([A-Za-z0-9_]+)/g;
  const seenAdcPins = new Set<string>();
  while ((m = adcRe.exec(code)) !== null) {
    const sym = m[1];
    if (seenAdcPins.has(sym)) continue;
    seenAdcPins.add(sym);
    const matchedEp = handshake.extractedPins.find(
      (ep) => ep.sourceSymbol === sym || ep.role === sym.toLowerCase() || ep.role === sym.replace(/^PIN_/i, '').toLowerCase(),
    );
    if (matchedEp) claimedRoles.add(matchedEp.role);
    const pinNum = matchedEp
      ? matchedEp.sourceGpio
      : /^A(\d+)$/i.test(sym)
        ? 14 + parseInt(sym.slice(1), 10)
        : /^\d+$/.test(sym)
          ? parseInt(sym, 10)
          : board.adc_gpios[0] ?? 26;
    parts.push({
      id: makePartId('adc'),
      name: `Analog Sensor (${sym})`,
      hardwareLabel: `Analog Input (${formatBoardGpioLabel(board, pinNum)})`,
      kind: 'analog_sensor',
      catalogQuery: 'analog sensor',
      bus: 'adc',
      pins: [{ role: 'adc', gpio: pinNum, mode: 'adc' }],
      config: defaultConfig({ unit: 'V' }),
      inlineComponents: [],
      confidence: 'medium',
      evidence: `Found analogRead/ADC on ${sym}`,
    });
    // ESP32 Wi-Fi + ADC2 conflict check!
    if (board.id === 'esp32_devkit' && /WiFi|network\.WLAN/i.test(code) && !board.adc_gpios.includes(pinNum)) {
      annotations.push(
        makeNote(
          'caution',
          `ESP32 Wi-Fi + ADC2 Conflict on GPIO${pinNum}`,
          `GPIO${pinNum} is on ESP32 ADC2, which cannot read while Wi-Fi is active. Move this analog input to an ADC1 pin (GPIO32–GPIO39).`,
          `Analog Sensor (${sym})`,
        ),
      );
    }
  }

  const pwmRe = /(?:analogWrite|PWM\s*\(\s*Pin|ledcWrite)\s*\(\s*([A-Za-z0-9_]+)/g;
  const seenPwmPins = new Set<string>();
  while ((m = pwmRe.exec(code)) !== null) {
    const sym = m[1];
    if (seenPwmPins.has(sym) || matchedLibIds.has('servo')) continue;
    seenPwmPins.add(sym);
    const pinNum = /^\d+$/.test(sym) ? parseInt(sym, 10) : (board.valid_gpios[0] ?? 2);
    const isFan = /25000|fan|tach/i.test(code);
    parts.push({
      id: makePartId('pwm'),
      name: isFan ? `PWM Fan (${sym})` : `PWM Output (${sym})`,
      hardwareLabel: isFan ? '4-Pin PWM Fan' : `PWM Driver (${formatBoardGpioLabel(board, pinNum)})`,
      kind: isFan ? 'fan_controller' : 'pwm_output',
      catalogIdHint: isFan ? 'noctua_nfp12_12v' : null,
      catalogQuery: isFan ? 'PWM Fan' : 'MOSFET PWM',
      bus: 'pwm',
      pins: [{ role: 'pwm', gpio: pinNum, mode: 'pwm' }],
      config: defaultConfig({ unit: '%', pwm_freq_hz: isFan ? 25000 : 1000 }),
      inlineComponents: [],
      confidence: 'medium',
      evidence: `Found PWM output on ${sym}`,
    });
  }

  // 7. Handshake / Serial device if sequential steps or UART framing were extracted without SPI Slave
  if (!handshake.spiSlave?.enabled && (handshake.steps.length > 0 || handshake.serial)) {
    const hsPins = handshake.extractedPins
      .filter((ep) => !claimedRoles.has(ep.role))
      .map((ep) => {
        claimedRoles.add(ep.role);
        return { role: ep.role, gpio: ep.sourceGpio, mode: ep.mode, ...(ep.pull ? { pull: ep.pull } : {}) };
      });
    // Guarantee 2-pin UART TX/RX bindings when serial framing was detected (e.g. RPi /dev/serial0!)
    if (handshake.serial) {
      if (!hsPins.some((p) => p.mode === 'uart_tx')) {
        hsPins.push({ role: 'uart_tx', gpio: board.default_uart_tx, mode: 'uart_tx' });
        claimedRoles.add('uart_tx');
      }
      if (!hsPins.some((p) => p.mode === 'uart_rx')) {
        hsPins.push({ role: 'uart_rx', gpio: board.default_uart_rx, mode: 'uart_rx' });
        claimedRoles.add('uart_rx');
      }
    }
    if (hsPins.length > 0 || handshake.steps.length > 0) {
      parts.push({
        id: makePartId('hs'),
        name: handshake.serial
          ? `UART Serial Interface (${handshake.serial.baud_rate} bps)`
          : 'GPIO Handshake / Init Peripheral',
        hardwareLabel: handshake.serial
          ? `UART ${handshake.serial.baud_rate} bps (${handshake.serial.data_bits ?? 8}${(handshake.serial.parity ?? 'none')[0].toUpperCase()}${handshake.serial.stop_bits ?? 1})`
          : handshake.suggestedName,
        kind: 'analog_sensor',
        catalogQuery: handshake.serial ? 'UART Serial' : 'Relay',
        bus: handshake.serial ? 'uart' : 'gpio',
        pins: hsPins,
        config: defaultConfig({
          handshake_steps: handshake.steps,
          handshake_serial: handshake.serial,
        }),
        inlineComponents: [],
        confidence: 'high',
        evidence: `${handshake.serial ? `2-pin UART ${handshake.serial.baud_rate} bps` : ''}${handshake.serial && handshake.steps.length > 0 ? ' + ' : ''}${handshake.steps.length > 0 ? `${handshake.steps.length} handshake step(s)` : ''}`,
      });
    }
  }

  // 8. Remaining unclaimed discrete GPIO pins (Relays, LEDs, Switches, Buttons)
  for (const ep of handshake.extractedPins) {
    if (claimedRoles.has(ep.role)) continue;
    const isRelay = /relay|solenoid|valve|pump|heater|fan|motor/i.test(ep.role);
    const isBtn = /btn|button|switch|sw|reed|pir|door|limit|sense|rdy|ready|int/i.test(ep.role);
    const kind: ComponentKind = isRelay
      ? 'relay_switch'
      : ep.mode === 'digital_in' || isBtn
        ? 'digital_input'
        : 'status_led';
    parts.push({
      id: makePartId('gpio'),
      name: ep.sourceSymbol || ep.role.toUpperCase(),
      hardwareLabel: isRelay ? `Relay / Switch (${ep.role})` : `${ep.role} (${ep.mode})`,
      kind,
      catalogQuery: isRelay ? 'Relay' : isBtn ? 'Switch' : 'LED',
      bus: 'gpio',
      pins: [{ role: ep.role, gpio: ep.sourceGpio, mode: ep.mode, ...(ep.pull ? { pull: ep.pull } : {}) }],
      config: defaultConfig({ unit: kind === 'digital_input' ? 'state' : '' }),
      inlineComponents: [],
      confidence: 'inferred',
      evidence: `Pin ${ep.sourceSymbol || ep.role} on ${formatBoardGpioLabel(board, ep.sourceGpio)} (${ep.mode})`,
    });
  }

  // 9. Board-specific electrical notes
  if (board.id === 'teensy_40') {
    annotations.push(
      makeNote(
        'warning',
        'Teensy 4.x Pins Are Strictly 3.3V',
        'Applying 5V directly to any Teensy 4.0 / 4.1 pin can permanently damage the i.MX RT1062. Always use 3.3V logic or a level shifter.',
      ),
    );
  }
  if (board.gpio_max_ma <= 8) {
    annotations.push(
      makeNote(
        'caution',
        `Low GPIO Current Limit on ${board.short_name} (${board.gpio_max_ma} mA max)`,
        `Use higher series resistors (≥470–680 Ω) for LEDs/optocouplers and always drive relays or motors via an external MOSFET or transistor.`,
      ),
    );
  }
  if ((board.five_volt_tolerant_pins?.length ?? 0) > 0) {
    annotations.push(
      makeNote(
        'tip',
        `${board.short_name} 5V-Tolerant (FT) Digital Pins Available`,
        `Digital pins marked FT on ${board.short_name} can safely receive 5V logic inputs without a divider (keep ADC inputs ≤3.3V!).`,
      ),
    );
  }
  for (const w of handshake.warnings) {
    annotations.push(makeNote('caution', 'Code Importer Note', w));
  }

  // Suggested project title / category / tags
  const baseFile = opts?.filename
    ? opts.filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
    : '';
  const suggestedTitle =
    baseFile ||
    (parts.length > 0
      ? `${board.short_name} · ${parts.slice(0, 2).map((p) => p.name.split('(')[0].trim()).join(' + ')}`
      : `${board.short_name} Custom Hardware Project`);

  const suggestedCategory =
    parts.some((p) => p.bus === 'spi_slave')
      ? 'Consumer Appliances & Retrofits'
      : parts.some((p) => p.kind === 'temperature_sensor')
        ? 'Temperature & Climate'
        : parts.some((p) => p.kind === 'fan_controller')
          ? 'Cooling & Fans'
          : 'Custom';

  const tags = Array.from(
    new Set([
      board.family,
      board.short_name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      ...parts.map((p) => p.bus || p.kind).filter(Boolean),
    ]),
  ).slice(0, 8);

  const suggestedSummary =
    parts.length > 0
      ? `Imported from ${handshake.frameworkLabel} for ${board.name}. Includes ${parts.length} hardware module(s): ${parts.map((p) => p.name).join(', ')}.`
      : `Portable ${board.name} hardware project created with MCUHive Project Builder.`;

  if (parts.length === 0) {
    parserDiagnostics.push(
      'No known libraries, SPI slave registers, UART ports, or GPIO handshake calls were recognized automatically — open "Guide Parser" below to specify the board role, High-Z MISO, or pin mappings.',
    );
  }

  return {
    framework: handshake.framework,
    frameworkLabel: handshake.frameworkLabel,
    detectedBoardId: board.id,
    suggestedTitle,
    suggestedSummary,
    suggestedCategory,
    suggestedTags: tags,
    parts,
    annotations,
    handshake,
    detectedI2cAddresses: Array.from(detectedI2cAddrs),
    detectedLibraries,
    detectedPins: handshake.extractedPins,
    parserDiagnostics,
  };
}

/**
 * Remaps every part in a Project Builder draft onto any target MCU board, checking pin conflicts
 * and 5V-tolerance automatically.
 */
export function remapProjectPartsForBoard(
  parts: DetectedProjectPart[],
  targetBoardId: string,
): {
  board: McuBoardProfile;
  remappedParts: DetectedProjectPart[];
  voltageNotes: string[];
} {
  const board = getBoardProfile(targetBoardId);
  const occupied = new Set<number>();
  const voltageNotes: string[] = [];

  const remappedParts = parts.map((part) => {
    const mappedPins = remapPinsForBoard(part.pins, board.id, {
      spiSlave: Boolean(part.config.spi_slave?.enabled || part.bus === 'spi_slave'),
      occupiedGpios: occupied,
    });
    for (const p of mappedPins) {
      if (p.mode !== 'i2c_sda' && p.mode !== 'i2c_scl') occupied.add(p.gpio);
    }
    return { ...part, pins: mappedPins };
  });

  if (board.logic_voltage_v < 4.5 && (board.five_volt_tolerant_pins?.length ?? 0) > 0) {
    const ftUsed = remappedParts.flatMap((pt) => pt.pins).filter((p) => isBoardPin5vTolerant(board, p.gpio));
    if (ftUsed.length > 0) {
      voltageNotes.push(
        `${ftUsed.length} slotted pin(s) on ${board.short_name} are 5V-tolerant (FT): ${ftUsed.map((p) => formatBoardGpioLabel(board, p.gpio)).join(', ')}.`,
      );
    }
  }

  return { board, remappedParts, voltageNotes };
}

/**
 * Builds a clean, secret-free DeviceBlueprint from Project Builder state for saving, cloning,
 * flashing, or submitting to the MCUHive Community Hub.
 */
export function buildProjectDeviceBlueprint(opts: {
  title: string;
  summary: string;
  boardType: string;
  parts: DetectedProjectPart[];
  annotations: ProjectAnnotation[];
  connections?: ProjectConnection[];
}): DeviceBlueprint {
  const notesLines: string[] = [];
  if (opts.summary.trim()) notesLines.push(opts.summary.trim());
  if (opts.annotations.length > 0) {
    notesLines.push('');
    for (const a of opts.annotations) {
      notesLines.push(`[${a.kind.toUpperCase()}] ${a.title}${a.target_ref ? ` (${a.target_ref})` : ''}: ${a.body}`);
    }
  }

  // When a project has explicit catalog/custom target device(s) (e.g. Davis Vantage Pro2 Console UART)
  // AND also an abstract unlinked `UART Serial Interface` code stub extracted from user code, fold the
  // UART stub's actual pins & serial framing directly onto the matching target catalog device instead of
  // emitting a duplicate colliding component!
  const targetCatalogDevices = opts.parts.filter(
    (pt) => pt.isCatalogDevice || Boolean(pt.linkedCatalogItem) || Boolean(pt.customPart),
  );
  const uartTargetDevice = targetCatalogDevices.find(
    (pt) =>
      pt.bus === 'uart' ||
      pt.pins.some((p) => p.mode.startsWith('uart_')) ||
      Boolean(pt.config.bus_protocol && /uart|loop|iss|modbus|rs232|rs485/i.test(pt.config.bus_protocol)),
  );
  const absorbedStubIds = new Set<string>();
  let absorbedUartPins: PinBinding[] | null = null;
  let absorbedSerial = uartTargetDevice?.config.handshake_serial ?? null;
  const absorbedSteps: HandshakeStep[] = [];

  if (uartTargetDevice) {
    for (const pt of opts.parts) {
      if (pt.id === uartTargetDevice.id) continue;
      const isPureUartStub =
        !pt.isCatalogDevice &&
        !pt.linkedCatalogItem &&
        !pt.customPart &&
        !pt.config.spi_slave?.enabled &&
        (pt.bus === 'uart' || pt.pins.every((p) => p.mode.startsWith('uart_')));
      if (isPureUartStub && pt.pins.length > 0) {
        absorbedStubIds.add(pt.id);
        if (!absorbedUartPins) absorbedUartPins = pt.pins;
        if (pt.config.handshake_serial && !absorbedSerial) {
          absorbedSerial = pt.config.handshake_serial;
        }
        if (pt.config.handshake_steps && pt.config.handshake_steps.length > 0) {
          absorbedSteps.push(...pt.config.handshake_steps);
        }
      }
    }
  }

  const blueprintParts = opts.parts
    .filter((pt) => !absorbedStubIds.has(pt.id))
    .map((pt) => {
      const mergedConfig: ComponentConfig = {
        ...pt.config,
        ...(pt.activePinGuide && pt.activePinGuide.length > 0 ? { pin_guide: pt.activePinGuide } : {}),
      };
      let finalPins = pt.pins;
      if (uartTargetDevice && pt.id === uartTargetDevice.id && absorbedStubIds.size > 0) {
        // Keep the UART stub's primary TX/RX pins cleanly (plus any extra non-UART pins like RS-485 DE/RE)
        if (absorbedUartPins && absorbedUartPins.length > 0) {
          const extraNonUart = pt.pins.filter((p) => !p.mode.startsWith('uart_'));
          finalPins = [...absorbedUartPins, ...extraNonUart];
        }
        if (absorbedSerial) mergedConfig.handshake_serial = absorbedSerial;
        if (absorbedSteps.length > 0) {
          mergedConfig.handshake_steps = [
            ...(mergedConfig.handshake_steps ?? []),
            ...absorbedSteps,
          ];
        }
      }
      return {
        catalog_id: pt.customPart?.id ?? pt.linkedCatalogItem?.id ?? pt.catalogIdHint ?? null,
        name: pt.name,
        hardware_label: pt.interfaceLabel
          ? pt.hardwareLabel
          : (pt.customPart?.name ?? pt.linkedCatalogItem?.name ?? pt.hardwareLabel),
        kind: pt.interfaceLabel ? pt.kind : (pt.customPart?.kind ?? pt.linkedCatalogItem?.kind ?? pt.kind),
        pins: finalPins,
        config: mergedConfig,
        inline_components: pt.inlineComponents,
        default_setpoint: null,
      };
    });

  return {
    schema_version: 1,
    blueprint_kind: 'device',
    exported_at: new Date().toISOString(),
    name: opts.title.trim() || 'MCUHive Project',
    board_type: opts.boardType,
    room: 'Project Builder',
    notes: notesLines.join('\n').trim(),
    map_x: 240,
    map_y: 220,
    components: blueprintParts,
  };
}

/**
 * Evaluates whether a Companion / Secondary MCU board (e.g. an ATtiny85, CH32V003, or Pro Mini
 * paired with a Raspberry Pi, Pico W, or ESP32) can be eliminated by absorbing its generalized
 * handshake steps, SPI slave rules, and attached parts directly onto free pins of the Main Controller.
 */
export function analyzeCompanionConsolidation(opts: {
  targetBoardId: string;
  primaryParts: DetectedProjectPart[];
  companion: CompanionBoardDraft;
}): CompanionConsolidationReport {
  const targetBoard = getBoardProfile(opts.targetBoardId);
  const compBoard = getBoardProfile(opts.companion.boardId);
  const comp = opts.companion;

  const compParts = comp.parts ?? [];
  const compHandshakeSteps = Array.from(
    new Map(
      [
        ...(comp.analysis?.handshake.steps ?? []),
        ...compParts.flatMap((pt) => pt.config.handshake_steps ?? []),
      ].map((s) => [s.id, s]),
    ).values(),
  );
  const hasSpiSlave = Boolean(
    comp.analysis?.handshake.spiSlave?.enabled ||
      compParts.some((pt) => pt.config.spi_slave?.enabled),
  );
  const spiSlaveCfg =
    comp.analysis?.handshake.spiSlave ??
    compParts.find((pt) => pt.config.spi_slave?.enabled)?.config.spi_slave ??
    null;
  const spiRuleCount = spiSlaveCfg?.rules.length ?? 0;
  const spiMisoHighZ = Boolean(spiSlaveCfg?.miso_high_z);

  // Empty companion (no code & no parts yet)
  if (!comp.code.trim() && compParts.length === 0) {
    return {
      companionId: comp.id,
      companionBoard: compBoard,
      targetBoard,
      verdict: 'needs_code',
      headline: `Import ${compBoard.short_name} code to check consolidation`,
      summary: `Paste or upload the ${compBoard.short_name} sketch/C code so MCUHive can extract its handshake steps and check whether ${targetBoard.short_name} can replace it directly.`,
      reasons: [],
      cautions: [],
      blockers: [],
      suggestedBetterMainBoards: [],
      absorbedPartsCount: 0,
      absorbedHandshakeSteps: 0,
      hasSpiSlave: false,
      neededGpios: 0,
      freeGpios: targetBoard.valid_gpios.length,
      neededAdcs: 0,
      freeAdcs: targetBoard.adc_gpios.length,
      sharedI2cBus: false,
      needsVoltageShift: false,
    };
  }

  // Count pins occupied by primary vs needed by companion
  const primHasI2c = opts.primaryParts.some((pt) =>
    pt.pins.some((p) => p.mode === 'i2c_sda' || p.mode === 'i2c_scl'),
  );
  const compHasI2c = compParts.some((pt) =>
    pt.pins.some((p) => p.mode === 'i2c_sda' || p.mode === 'i2c_scl'),
  );
  const sharedI2cBus = primHasI2c && compHasI2c;

  const primOccupiedNonI2c = new Set<number>();
  const primOccupiedAdc = new Set<number>();
  for (const pt of opts.primaryParts) {
    for (const p of pt.pins) {
      if (p.mode !== 'i2c_sda' && p.mode !== 'i2c_scl') primOccupiedNonI2c.add(p.gpio);
      if (p.mode.startsWith('adc')) primOccupiedAdc.add(p.gpio);
    }
  }
  const primTotalOccupied = primOccupiedNonI2c.size + (primHasI2c ? 2 : 0);
  const freeGpios = Math.max(0, targetBoard.valid_gpios.length - primTotalOccupied);
  const freeAdcs = Math.max(0, targetBoard.adc_gpios.length - primOccupiedAdc.size);

  const compNonI2cPins = new Set<string>();
  const compAdcPins = new Set<string>();
  for (const pt of compParts) {
    for (const p of pt.pins) {
      if (p.mode === 'i2c_sda' || p.mode === 'i2c_scl') continue;
      compNonI2cPins.add(`${p.role}:${p.gpio}`);
      if (p.mode.startsWith('adc')) compAdcPins.add(`${p.role}:${p.gpio}`);
    }
  }
  const neededGpios = compNonI2cPins.size + (compHasI2c && !primHasI2c ? 2 : 0);
  const neededAdcs = compAdcPins.size;

  const reasons: string[] = [];
  const cautions: string[] = [];
  const blockers: string[] = [];
  const suggestedBetterMainBoards: string[] = [];

  if (compHandshakeSteps.length > 0) {
    reasons.push(
      `Extracted ${compHandshakeSteps.length} portable MCUHive handshake step(s) from ${compBoard.short_name} that can run natively on ${targetBoard.short_name}.`,
    );
  }
  if (compParts.length > 0) {
    reasons.push(
      `${compParts.length} peripheral(s) on ${compBoard.short_name} need ${neededGpios} extra GPIO pin(s) (${freeGpios} free on ${targetBoard.short_name}${sharedI2cBus ? '; I2C bus shared at 0 extra pins' : ''}).`,
    );
  }

  // 1. Hardware SPI Slave (+ High-Z MISO) compatibility check
  if (hasSpiSlave) {
    if (!targetBoard.supports_hw_spi_slave) {
      blockers.push(
        `${compBoard.short_name} runs a ${spiRuleCount}-rule SPI Slave responder${spiMisoHighZ ? ' with High-Z (tri-state) MISO' : ''}, but ${targetBoard.short_name} does not support MCUHive hardware SPI Slave mode.`,
      );
      suggestedBetterMainBoards.push('pico_w', 'pico_2_w', 'esp32_devkit');
    } else {
      reasons.push(
        `${targetBoard.short_name} natively supports Hardware SPI Slave (${targetBoard.family === 'pico' ? (spiMisoHighZ ? 'PL022 + Viper IRQ + hardware SSPCR1.SOD High-Z MISO' : 'PL022 + Viper IRQ') : 'hardware SPI peripheral'}) — the ${compBoard.short_name}'s ${spiRuleCount}-rule SPI responder${spiMisoHighZ ? ' + High-Z MISO' : ''} can run directly on ${targetBoard.short_name}.`,
      );
    }
  }

  // 2. GPIO & ADC pin budget checks
  if (neededGpios > freeGpios) {
    blockers.push(
      `Not enough free GPIOs on ${targetBoard.short_name}: companion requires ${neededGpios} pin(s), only ${freeGpios} free.`,
    );
    if (targetBoard.valid_gpios.length < 24) {
      suggestedBetterMainBoards.push('pico_w', 'arduino_mega_2560', 'esp32_s3');
    }
  }
  if (neededAdcs > freeAdcs) {
    if (targetBoard.adc_gpios.length === 0) {
      blockers.push(
        `${compBoard.short_name} reads ${neededAdcs} analog ADC channel(s), but ${targetBoard.short_name} has no built-in ADC pins (keep ${compBoard.short_name}, add an I2C ADS1115, or use Pico W / ESP32).`,
      );
      suggestedBetterMainBoards.push('pico_w', 'esp32_devkit');
    } else {
      blockers.push(
        `Not enough free ADC channels on ${targetBoard.short_name}: companion needs ${neededAdcs}, only ${freeAdcs} free.`,
      );
    }
  }

  // 3. Unconvertible low-level / USB-HID / inline-assembly firmware checks
  const code = comp.code;
  if (/\b(?:usbPoll|usbInit|V-USB|TinyUSB|Keyboard\.h|Mouse\.h|HID\.h)\b/i.test(code)) {
    blockers.push(
      `${compBoard.short_name} firmware implements USB HID / V-USB emulation, which cannot be replaced by standard GPIO handshake steps.`,
    );
  }
  if (/\b(?:__asm__|asm\s+volatile)\b/i.test(code)) {
    cautions.push(
      `Inline assembly detected in ${compBoard.short_name} code — verify cycle-exact timing before removing the companion board.`,
    );
  }
  if (code.trim() && compParts.length === 0 && compHandshakeSteps.length === 0 && !hasSpiSlave) {
    cautions.push(
      `No standard library, SPI slave, or sequential handshake steps were auto-extracted from ${compBoard.short_name}. Review the custom logic manually before eliminating it.`,
    );
  }

  // 4. Logic voltage mismatch (e.g. 5V ATtiny85 -> 3.3V Raspberry Pi / Pico W)
  const needsVoltageShift =
    compBoard.logic_voltage_v >= 4.5 &&
    targetBoard.logic_voltage_v < 4.5 &&
    !targetBoard.five_volt_tolerant;
  if (needsVoltageShift) {
    const hasFt = (targetBoard.five_volt_tolerant_pins?.length ?? 0) > 0;
    cautions.push(
      hasFt
        ? `${compBoard.short_name} is ${compBoard.logic_voltage_v}V while ${targetBoard.short_name} is ${targetBoard.logic_voltage_v}V (use ${targetBoard.short_name}'s 5V-tolerant FT pins for inputs or a BSS138 level shifter).`
        : `${compBoard.short_name} runs at ${compBoard.logic_voltage_v}V logic while ${targetBoard.short_name} is ${targetBoard.logic_voltage_v}V — if the target hardware expects 5V signals, add a BSS138 / 74AHCT125 level shifter or 2.2 kΩ / 3.3 kΩ input divider when removing ${compBoard.short_name}.`,
    );
  }

  // 5. Linux OS microsecond jitter caution
  const hasFastUsTiming =
    compHandshakeSteps.some(
      (s) =>
        s.action === 'delay_us' ||
        s.action === 'pin_clock_pulses' ||
        (typeof s.duration_us === 'number' && s.duration_us > 0) ||
        (typeof s.duration_ms === 'number' && s.duration_ms > 0 && s.duration_ms < 2),
    ) || /_delay_us|delayMicroseconds|sleep_us/i.test(code);
  if (targetBoard.id === 'linux_rpi' && hasFastUsTiming) {
    cautions.push(
      `${compBoard.short_name} uses sub-millisecond (µs) GPIO timing; Linux Raspberry Pi user-space scheduling can jitter below ~2 ms. Test live or consider a Pico W / Pico 2 W for deterministic real-time pulses.`,
    );
  }

  // 6. Isolation barrier hint
  if (/\b(?:galvanic|isolated|hot.?chassis|mains|240v|120vac)\b/i.test(code)) {
    cautions.push(
      `Companion code references an isolated/high-voltage domain — ensure optocoupler isolation (e.g. PC817) is kept if removing ${compBoard.short_name}.`,
    );
  }

  const dedupBetter = Array.from(new Set(suggestedBetterMainBoards)).filter(
    (id) => id !== targetBoard.id,
  );

  let verdict: ConsolidationVerdict;
  let headline: string;
  let summary: string;

  if (blockers.length > 0) {
    verdict = 'keep_companion';
    headline = `Keep ${compBoard.short_name} Companion MCU (or switch main board)`;
    summary = `${targetBoard.short_name} hit ${blockers.length} hardware blocker(s) absorbing ${compBoard.short_name}. Keep both boards wired over ${comp.linkBus.toUpperCase()} — or switch Target Board${dedupBetter.length > 0 ? ` (e.g. ${dedupBetter.map((id) => getBoardProfile(id).short_name).join(' / ')})` : ''} to eliminate the extra chip.`;
  } else if (cautions.length > 0) {
    verdict = 'conditional';
    headline = `Can Consolidate onto ${targetBoard.short_name} (with ${cautions.length} wiring/timing note${cautions.length === 1 ? '' : 's'})`;
    summary = `${targetBoard.short_name} has the pins and peripherals to replace ${compBoard.short_name} using generalized MCUHive handshake logic — review the ${cautions.length} note(s) below (they will be auto-added to your project notes on consolidation).`;
  } else {
    verdict = 'can_consolidate';
    headline = `✅ Can Eliminate ${compBoard.short_name} — Consolidate Directly onto ${targetBoard.short_name}!`;
    summary = `All ${compParts.length} part(s)${compHandshakeSteps.length > 0 ? ` and ${compHandshakeSteps.length} generalized handshake step(s)` : ''}${hasSpiSlave ? ' + hardware SPI Slave rules' : ''} fit cleanly onto free ${targetBoard.short_name} pins with zero extra companion MCU needed.`;
  }

  return {
    companionId: comp.id,
    companionBoard: compBoard,
    targetBoard,
    verdict,
    headline,
    summary,
    reasons,
    cautions,
    blockers,
    suggestedBetterMainBoards: dedupBetter,
    absorbedPartsCount: compParts.length,
    absorbedHandshakeSteps: compHandshakeSteps.length,
    hasSpiSlave,
    neededGpios,
    freeGpios,
    neededAdcs,
    freeAdcs,
    sharedI2cBus,
    needsVoltageShift,
  };
}

/**
 * Merges a Companion MCU's parts, generalized handshake steps, and SPI Slave rules directly
 * onto free pins of the Main Controller, returning the unified single-MCU part list and
 * auto-generated engineering notes (e.g. 5V->3.3V level shifting).
 */
export function consolidateCompanionIntoPrimary(opts: {
  targetBoardId: string;
  primaryParts: DetectedProjectPart[];
  companion: CompanionBoardDraft;
  report: CompanionConsolidationReport;
}): {
  mergedParts: DetectedProjectPart[];
  addedAnnotations: ProjectAnnotation[];
  removedBridgePartCount: number;
} {
  const targetBoard = getBoardProfile(opts.targetBoardId);
  const compBoard = getBoardProfile(opts.companion.boardId);
  const compShort = compBoard.short_name.toLowerCase();

  // Filter out pure inter-MCU trigger/bridge stub pins on primary that only existed to signal this companion
  const keptPrimary: DetectedProjectPart[] = [];
  let removedBridgePartCount = 0;
  for (const pt of opts.primaryParts) {
    const labelL = `${pt.name} ${pt.hardwareLabel} ${pt.evidence}`.toLowerCase();
    const isCompanionStub =
      pt.confidence === 'inferred' &&
      pt.pins.length === 1 &&
      !pt.linkedCatalogItem &&
      !pt.customPart &&
      (labelL.includes('attiny') ||
        labelL.includes('companion') ||
        labelL.includes(compShort) ||
        /\b(?:mcu_trig|tiny_trig|helper_trig|slave_trig|bridge_en)\b/i.test(labelL));
    if (isCompanionStub) {
      removedBridgePartCount++;
    } else {
      keptPrimary.push(pt);
    }
  }

  // Clone companion parts and tag provenance
  const absorbedParts: DetectedProjectPart[] = opts.companion.parts.map((pt, idx) => ({
    ...pt,
    id: `${pt.id}-abs-${idx}`,
    originBoardId: opts.targetBoardId,
    originBoardLabel: `${targetBoard.short_name} (from ${compBoard.short_name})`,
    consolidatedFromBoardId: compBoard.id,
    evidence: `Consolidated from ${compBoard.short_name} → ${targetBoard.short_name} · ${pt.evidence}`,
  }));

  // If companion had generalized handshake steps / SPI slave not attached to any part, attach a unified handshake part
  const alreadyHasSteps = absorbedParts.some((p) => (p.config.handshake_steps?.length ?? 0) > 0);
  const alreadyHasSpi = absorbedParts.some((p) => p.config.spi_slave?.enabled);
  const compHs = opts.companion.analysis?.handshake;
  if (compHs && ((!alreadyHasSteps && compHs.steps.length > 0) || (!alreadyHasSpi && compHs.spiSlave?.enabled))) {
    absorbedParts.push({
      id: makePartId('cons-hs'),
      name: compHs.spiSlave?.enabled
        ? `${compBoard.short_name} SPI Slave Handshake (Consolidated)`
        : `${compBoard.short_name} Generalized Handshake`,
      hardwareLabel: compHs.suggestedName,
      kind: 'analog_sensor',
      catalogQuery: compHs.spiSlave?.enabled ? 'SPI Slave Handshake' : 'Handshake',
      bus: compHs.spiSlave?.enabled ? 'spi_slave' : compHs.serial ? 'uart' : 'gpio',
      pins: compHs.extractedPins.map((ep) => ({
        role: ep.role,
        gpio: ep.sourceGpio,
        mode: ep.mode,
        ...(ep.pull ? { pull: ep.pull } : {}),
      })),
      config: defaultConfig({
        handshake_steps: compHs.steps,
        handshake_serial: compHs.serial,
        spi_slave: compHs.spiSlave,
      }),
      inlineComponents: [],
      confidence: 'high',
      originBoardId: opts.targetBoardId,
      originBoardLabel: `${targetBoard.short_name} (from ${compBoard.short_name})`,
      consolidatedFromBoardId: compBoard.id,
      evidence: `Consolidated generalized handshake from ${compBoard.short_name} (${compHs.steps.length} step(s))`,
    });
  }

  // Re-slot the combined list onto the target main board with zero pin collisions
  const combined = [...keptPrimary, ...absorbedParts];
  const { remappedParts } = remapProjectPartsForBoard(combined, opts.targetBoardId);

  const addedAnnotations: ProjectAnnotation[] = [
    makeNote(
      'tip',
      `Eliminated Companion ${compBoard.short_name} → Consolidated onto ${targetBoard.short_name}`,
      `Absorbed ${absorbedParts.length} part(s) and ${opts.report.absorbedHandshakeSteps} generalized handshake step(s)${opts.report.hasSpiSlave ? ' + Hardware SPI Slave rules' : ''} from ${compBoard.name} directly onto free ${targetBoard.short_name} pins${removedBridgePartCount > 0 ? ` (removed ${removedBridgePartCount} redundant inter-MCU trigger wire(s))` : ''}.`,
      targetBoard.short_name,
    ),
  ];

  for (const c of opts.report.cautions) {
    addedAnnotations.push(
      makeNote(
        opts.report.needsVoltageShift ? 'warning' : 'caution',
        `Post-Consolidation Note (${compBoard.short_name} → ${targetBoard.short_name})`,
        c,
        targetBoard.short_name,
      ),
    );
  }

  return {
    mergedParts: remappedParts,
    addedAnnotations,
    removedBridgePartCount,
  };
}

export function inferBusFromPins(
  pins: PinBinding[],
  config?: ComponentConfig | null,
): DetectedProjectPart['bus'] {
  if (config?.spi_slave?.enabled) return 'spi_slave';
  if (pins.some((p) => p.mode.startsWith('i2c_'))) return 'i2c';
  if (pins.some((p) => p.mode.startsWith('spi_'))) return 'spi';
  if (pins.some((p) => p.mode.startsWith('uart_'))) return 'uart';
  if (pins.some((p) => p.mode === 'onewire')) return 'onewire';
  if (pins.some((p) => p.mode === 'neopixel')) return 'neopixel';
  if (pins.some((p) => p.mode === 'pwm')) return 'pwm';
  if (pins.some((p) => p.mode.startsWith('adc'))) return 'adc';
  return 'gpio';
}

/**
 * Reconstructs saved Bundled Bus or Dual-Path Retrofit selections from a persisted ComponentConfig
 * (`interface_id`, `bus_protocol`, `bus_channels`, `hardwareLabel`) so reloading a saved project or
 * hydrating a catalog device NEVER resets the user's chosen interfacing port back to the default!
 */
export function inferSavedCatalogSelections(
  part: Pick<DetectedProjectPart, 'config' | 'hardwareLabel' | 'bundledBusSelection' | 'retrofitSelection'>,
  item: CatalogHardware,
): {
  bundledBusSelection: BundledBusSelection | null;
  retrofitSelection: { control: ControlOption; monitor: MonitorOption } | null;
} {
  if (part.bundledBusSelection) {
    return { bundledBusSelection: part.bundledBusSelection, retrofitSelection: null };
  }
  if (part.retrofitSelection) {
    return { bundledBusSelection: null, retrofitSelection: part.retrofitSelection };
  }

  const busProfile = getBundledBusProfile(item);
  if (busProfile) {
    const savedIfaceId = part.config?.interface_id ?? null;
    const matchedById = savedIfaceId
      ? busProfile.interfaces.find((o) => o.id === savedIfaceId)?.id
      : undefined;
    const matchedByProto = part.config?.bus_protocol
      ? busProfile.interfaces.find((o) => o.protocol === part.config.bus_protocol)?.id
      : undefined;
    const hwLow = (part.hardwareLabel || '').toLowerCase();
    const matchedByLabel = busProfile.interfaces.find(
      (o) =>
        hwLow.includes(o.id.toLowerCase()) ||
        (o.id === 'wx_console_uart' && hwLow.includes('console 20-pin')) ||
        (o.id === 'wx_cabled_iss_rj11' && hwLow.includes('direct cabled iss')) ||
        (o.id === 'wx_rfm69' && hwLow.includes('rfm69')) ||
        (o.id === 'wx_rs485' && hwLow.includes('rs-485')) ||
        (o.id === 'wx_rj11_wind' && hwLow.includes('bare anemometer')),
    )?.id;

    const chosenId: BusInterfaceId =
      matchedById ?? matchedByProto ?? matchedByLabel ?? busProfile.defaultInterface;
    const savedCh = part.config?.bus_channels;
    return {
      bundledBusSelection: {
        interfaceId: chosenId,
        channels:
          savedCh && savedCh.length > 0
            ? savedCh
            : buildDefaultChannelsForInterface(busProfile, chosenId),
      },
      retrofitSelection: null,
    };
  }

  if (supportsDualPathRetrofit(item)) {
    const savedIfaceId = part.config?.interface_id ?? '';
    if (savedIfaceId.includes('+')) {
      const [ctrl, mon] = savedIfaceId.split('+') as [ControlOption, MonitorOption];
      const domainCfg = getDomainOptionConfig(item);
      if (
        domainCfg.controlOptions.some((o) => o.id === ctrl) &&
        domainCfg.monitorOptions.some((o) => o.id === mon)
      ) {
        return { bundledBusSelection: null, retrofitSelection: { control: ctrl, monitor: mon } };
      }
    }
    return { bundledBusSelection: null, retrofitSelection: getDefaultRetrofitSelection(item) };
  }

  return { bundledBusSelection: null, retrofitSelection: null };
}

/**
 * Returns whether a catalog item exposes configurable interfacing options
 * (Bundled Multi-Channel Bus OR Dual-Path / Domain Retrofit options).
 */
export function getCatalogInterfaceKind(
  item: CatalogHardware | null | undefined,
): 'bundled_bus' | 'dual_path' | 'none' {
  if (!item) return 'none';
  if (getBundledBusProfile(item)) return 'bundled_bus';
  if (supportsDualPathRetrofit(item)) return 'dual_path';
  return 'none';
}

/**
 * Applies a catalog interfacing option (Bundled Bus OR Dual-Path / Domain Retrofit) to a project part,
 * updating its activePinGuide (targetable pins), expected data format / calibrations (config, bus_protocol,
 * bus_channels, unit/scale/offset/calibration), inline passives, and recommended MCU pin bindings.
 */
export function applyCatalogInterfaceOptionToPart(
  part: DetectedProjectPart,
  boardId: string,
  opts: {
    bundledBusSelection?: BundledBusSelection | null;
    retrofitSelection?: { control: ControlOption; monitor: MonitorOption } | null;
    existingParts?: DetectedProjectPart[];
  } = {},
): DetectedProjectPart {
  const item = part.customPart ?? part.linkedCatalogItem;
  if (!item) return part;

  const board = getBoardProfile(boardId);
  const occupied = new Set<number>();
  for (const ep of opts.existingParts ?? []) {
    if (ep.id === part.id) continue;
    for (const p of ep.pins) {
      if (p.mode !== 'i2c_sda' && p.mode !== 'i2c_scl') occupied.add(p.gpio);
    }
  }

  const preservedHandshake = {
    handshake_steps: part.config.handshake_steps ?? item.default_config?.handshake_steps ?? [],
    handshake_serial: part.config.handshake_serial ?? item.default_config?.handshake_serial ?? null,
    spi_slave: part.config.spi_slave ?? item.default_config?.spi_slave ?? null,
  };

  // 1. Bundled Multi-Channel Bus (e.g. Davis Vantage Pro2 Console UART / Direct ISS RJ11 / RFM69 / RS-485 / 6410 Bare, Modbus RTU, CAN BMS, 1-Wire)
  const busProfile = getBundledBusProfile(item);
  const effectiveBusSel =
    opts.bundledBusSelection !== undefined
      ? opts.bundledBusSelection
      : part.bundledBusSelection ?? (busProfile ? getDefaultBundledBusSelection(item) : null);

  if (busProfile && effectiveBusSel) {
    const plan = buildBundledBusPlan(item, effectiveBusSel);
    if (plan) {
      const mappedPins =
        plan.pins.length > 0
          ? remapPinsForBoard(plan.pins, board.id, {
              spiSlave: Boolean(preservedHandshake.spi_slave?.enabled),
              occupiedGpios: occupied,
            })
          : [];
      const guideCopy = plan.pinGuide.map((pg) => ({ ...pg }));
      return {
        ...part,
        hardwareLabel: plan.hardwareLabel,
        kind: plan.kind,
        bus: inferBusFromPins(mappedPins, preservedHandshake.spi_slave?.enabled ? { ...plan.config, ...preservedHandshake } : plan.config),
        pins: mappedPins,
        config: defaultConfig({
          ...plan.config,
          ...preservedHandshake,
          interface_id: plan.interfaceId,
          pin_guide: guideCopy,
        }),
        inlineComponents: plan.inlineComponents,
        activePinGuide: guideCopy,
        bundledBusSelection: effectiveBusSel,
        retrofitSelection: null,
        interfaceLabel: plan.interfaceOption.shortLabel,
        formulaHint: plan.formulaHint,
        wiringHint: plan.wiringNote,
        evidence: `Interface: ${plan.interfaceOption.shortLabel} (${plan.protocol} · ${plan.enabledChannels.length} ch)`,
      };
    }
  }

  // 2. Dual-Path / Domain Retrofit (e.g. Industrial MFC DAC/RS-232/RS-485 + 0-5V/4-20mA, Scientific Detector, Laser Cavity, Smart PCB, Consumer Appliances)
  if (!busProfile && supportsDualPathRetrofit(item)) {
    const effectiveRetro =
      opts.retrofitSelection !== undefined
        ? opts.retrofitSelection
        : part.retrofitSelection ?? getDefaultRetrofitSelection(item);
    if (effectiveRetro) {
      const ctrlGpio =
        board.valid_gpios.find((g) => !occupied.has(g)) ?? board.valid_gpios[0] ?? 14;
      const monIsAdc = isMonitorAdcOption(effectiveRetro.monitor);
      const monGpio = monIsAdc
        ? (board.adc_gpios.find((g) => !occupied.has(g) && g !== ctrlGpio) ?? board.adc_gpios[0] ?? 26)
        : (board.valid_gpios.find((g) => !occupied.has(g) && g !== ctrlGpio) ?? board.valid_gpios[1] ?? 16);

      const plan = buildApplianceRetrofitPlan(item, effectiveRetro.control, effectiveRetro.monitor, ctrlGpio, monGpio);
      const mappedPins =
        plan.combinedActivePins.length > 0
          ? remapPinsForBoard(plan.combinedActivePins, board.id, {
              spiSlave: Boolean(preservedHandshake.spi_slave?.enabled),
              occupiedGpios: occupied,
            })
          : [];
      const primaryCh = plan.controlChannel ?? plan.monitorChannel;
      const domainCfg = getDomainOptionConfig(item);
      const ctrlMeta = domainCfg.controlOptions.find((o) => o.id === effectiveRetro.control);
      const monMeta = domainCfg.monitorOptions.find((o) => o.id === effectiveRetro.monitor);
      const labelParts: string[] = [];
      if (effectiveRetro.control !== 'none' && ctrlMeta) labelParts.push(ctrlMeta.shortLabel);
      if (effectiveRetro.monitor !== 'none' && monMeta) labelParts.push(monMeta.shortLabel);
      const ifaceLabel = labelParts.join(' + ') || item.name;
      const guideCopy = plan.combinedPinGuide.map((pg) => ({ ...pg }));
      const mergedCfg: ComponentConfig = defaultConfig({
        ...(item.default_config ?? {}),
        ...(primaryCh?.config ?? {}),
        ...preservedHandshake,
        interface_id: `${effectiveRetro.control}+${effectiveRetro.monitor}`,
        pin_guide: guideCopy,
      });

      return {
        ...part,
        hardwareLabel: primaryCh?.hardwareLabel ?? item.name,
        kind: primaryCh?.kind ?? item.kind,
        bus: inferBusFromPins(mappedPins, mergedCfg),
        pins: mappedPins,
        config: mergedCfg,
        inlineComponents: plan.combinedInline,
        activePinGuide: guideCopy,
        bundledBusSelection: null,
        retrofitSelection: effectiveRetro,
        interfaceLabel: ifaceLabel,
        formulaHint: plan.formulaSummary || item.formula_description,
        wiringHint: plan.wiringSummary || item.wiring_notes,
        evidence: `Interface: ${ifaceLabel}${item.supply_voltage ? ` · ${item.supply_voltage}` : ''}`,
      };
    }
  }

  // 3. Standard catalog item (no multi-option switcher): preserve catalog pin_guide & calibration metadata
  return {
    ...part,
    activePinGuide:
      part.activePinGuide && part.activePinGuide.length > 0
        ? part.activePinGuide
        : (item.pin_guide ?? []).map((pg) => ({ ...pg })),
    formulaHint: part.formulaHint || item.formula_description || undefined,
    wiringHint: part.wiringHint || item.wiring_notes || undefined,
  };
}

/**
 * Renames a pin on a target device part AND propagates the clearer label to all existing
 * project connections touching that `(part.id, oldPinName)` so the diagram updates immediately.
 */
export function renameTargetPinOnPartAndConnections(opts: {
  part: DetectedProjectPart;
  oldPinName: string;
  newPinName: string;
  connections: ProjectConnection[];
}): {
  updatedPart: DetectedProjectPart;
  updatedConnections: ProjectConnection[];
} {
  const fromKey = opts.oldPinName.trim().toLowerCase();
  const nextName = opts.newPinName.trim();
  if (!fromKey || !nextName || opts.oldPinName.trim() === nextName) {
    return { updatedPart: opts.part, updatedConnections: opts.connections };
  }

  const cat = opts.part.customPart ?? opts.part.linkedCatalogItem;
  const baseGuide: ModulePinGuide[] = (
    opts.part.activePinGuide && opts.part.activePinGuide.length > 0
      ? opts.part.activePinGuide
      : (cat?.pin_guide ?? [])
  ).map((pg) => ({ ...pg }));

  let matchedGuide = false;
  const nextGuide = baseGuide.map((pg) => {
    if (pg.pin.trim().toLowerCase() === fromKey) {
      matchedGuide = true;
      return { ...pg, pin: nextName };
    }
    return pg;
  });
  if (!matchedGuide) {
    nextGuide.push({
      pin: nextName,
      target: 'Custom target pin',
      category: signalFromModeOrPin(nextName) === 'ground'
        ? 'ground'
        : signalFromModeOrPin(nextName) === 'power'
          ? 'power'
          : 'gpio',
      notes: `Renamed from ${opts.oldPinName}`,
    });
  }

  const updatedConnections = opts.connections.map((c) => {
    let changed = false;
    let from_pin = c.from_pin;
    let to_pin = c.to_pin;
    if (c.from_node === opts.part.id && c.from_pin.trim().toLowerCase() === fromKey) {
      from_pin = nextName;
      changed = true;
    }
    if (c.to_node === opts.part.id && c.to_pin.trim().toLowerCase() === fromKey) {
      to_pin = nextName;
      changed = true;
    }
    return changed ? { ...c, from_pin, to_pin, auto: false } : c;
  });

  return {
    updatedPart: {
      ...opts.part,
      activePinGuide: nextGuide,
      config: { ...opts.part.config, pin_guide: nextGuide },
    },
    updatedConnections,
  };
}

/**
 * Adds a user-defined terminal/pin to a target device part so it appears in Connection Editor
 * dropdowns and can be wired cleanly in the Project Wiring Diagram.
 */
export function addCustomPinToTargetPart(
  part: DetectedProjectPart,
  newPin: { pin: string; category?: ModulePinGuide['category']; target?: string; notes?: string },
): DetectedProjectPart {
  const cleanName = newPin.pin.trim();
  if (!cleanName) return part;
  const cat = part.customPart ?? part.linkedCatalogItem;
  const baseGuide: ModulePinGuide[] = (
    part.activePinGuide && part.activePinGuide.length > 0
      ? part.activePinGuide
      : (cat?.pin_guide ?? [])
  ).map((pg) => ({ ...pg }));

  if (baseGuide.some((pg) => pg.pin.trim().toLowerCase() === cleanName.toLowerCase())) {
    return {
      ...part,
      activePinGuide: baseGuide,
      config: { ...part.config, pin_guide: baseGuide },
    };
  }

  const inferredSig = signalFromModeOrPin(cleanName);
  const category =
    newPin.category ??
    (inferredSig === 'ground' ? 'ground' : inferredSig === 'power' ? 'power' : 'gpio');
  baseGuide.push({
    pin: cleanName,
    target: newPin.target?.trim() || 'MCU / Companion Pin',
    category,
    notes: newPin.notes?.trim() || 'Added in Project Builder',
  });
  return {
    ...part,
    activePinGuide: baseGuide,
    config: { ...part.config, pin_guide: baseGuide },
  };
}

/**
 * Creates a first-class DetectedProjectPart directly from a Hardware Catalog entry, preserving its
 * real pin requirements, default interfacing option (Bundled Bus or Dual-Path Retrofit), full
 * activePinGuide, expected data format/calibrations, supply voltage, and inline components.
 */
export function createPartFromCatalogItem(
  item: CatalogHardware,
  boardId: string,
  existingParts: DetectedProjectPart[],
): DetectedProjectPart {
  const board = getBoardProfile(boardId);
  const occupied = new Set<number>();
  for (const ep of existingParts) {
    for (const p of ep.pins) {
      if (p.mode !== 'i2c_sda' && p.mode !== 'i2c_scl') occupied.add(p.gpio);
    }
  }

  const rawReqPins: PinBinding[] = (item.pin_requirements ?? []).map((r) => ({
    role: r.role,
    gpio: r.recommended_gpio,
    mode: r.mode,
  }));
  const mappedPins =
    rawReqPins.length > 0
      ? remapPinsForBoard(rawReqPins, board.id, {
          spiSlave: Boolean(item.default_config?.spi_slave?.enabled),
          occupiedGpios: occupied,
        })
      : [];

  const basePart: DetectedProjectPart = {
    id: makePartId('cat'),
    name: item.name,
    hardwareLabel: item.name,
    kind: item.kind,
    catalogIdHint: item.id,
    catalogQuery: item.name,
    bus: inferBusFromPins(mappedPins, item.default_config),
    pins: mappedPins,
    config: defaultConfig(item.default_config ?? {}),
    inlineComponents: item.default_inline_components ?? [],
    confidence: 'high',
    evidence: `Added from Hardware Catalog (${item.source || item.category})${item.supply_voltage ? ` · ${item.supply_voltage}` : ''}`,
    linkedCatalogItem: item,
    originBoardId: board.id,
    originBoardLabel: board.short_name,
    isCatalogDevice: true,
    activePinGuide: (item.pin_guide ?? []).map((pg) => ({ ...pg })),
    formulaHint: item.formula_description || undefined,
    wiringHint: item.wiring_notes || undefined,
  };

  return applyCatalogInterfaceOptionToPart(basePart, board.id, { existingParts });
}

export interface SelectableNodePin {
  label: string;
  signal: ProjectWireSignal;
  hint?: string;
}

export function signalFromModeOrPin(modeOrName: string): ProjectWireSignal {
  const s = modeOrName.toLowerCase();
  if (s.includes('spi') || /\b(mosi|miso|sck|sclk|usck|cs|csn|ss|do|di)\b/.test(s)) return 'spi';
  if (s.includes('uart') || /\b(tx|rx|txd|rxd|serial)\b/.test(s)) return 'uart';
  if (s.includes('i2c') || /\b(sda|scl)\b/.test(s)) return 'i2c';
  if (s.includes('onewire') || /\b1-?wire|dq\b/.test(s)) return 'onewire';
  if (s.includes('adc') || /\b(analog|ain|vout|sense)\b/.test(s)) return 'analog';
  if (s.includes('pwm') || /\b(servo|fan|tach)\b/.test(s)) return 'pwm';
  if (/\b(gnd|agnd|ground|vss|com|0v)\b/.test(s)) return 'ground';
  if (/\b(vcc|vdd|3v3|3\.3v|5v|vbus|vsys|vin|vmot|12v|24v|pwr|power)\b/.test(s)) return 'power';
  return 'gpio';
}

/**
 * Returns every selectable pin/terminal on a node (Main Controller, Companion MCU, or Catalog/Custom Part)
 * so the Connection Editor dropdown always exposes real board GPIOs & real catalog pin_guide terminals.
 */
export function getNodeSelectablePins(opts: {
  nodeId: string;
  boardId: string;
  parts: DetectedProjectPart[];
  companions: CompanionBoardDraft[];
  connections?: ProjectConnection[];
}): SelectableNodePin[] {
  const out: SelectableNodePin[] = [];
  const seen = new Set<string>();
  const add = (label: string, signal: ProjectWireSignal, hint?: string) => {
    const key = label.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ label: label.trim(), signal, hint });
  };

  if (opts.nodeId === 'primary') {
    const board = getBoardProfile(opts.boardId);
    for (const pt of opts.parts) {
      if (pt.isCatalogDevice) continue;
      for (const p of pt.pins) {
        const gLbl = formatBoardGpioLabel(board, p.gpio);
        const hiz = p.mode === 'spi_miso' && pt.config.spi_slave?.miso_high_z ? ' (High-Z)' : '';
        add(`${gLbl} · ${p.role.toUpperCase()}${hiz}`, signalFromModeOrPin(p.mode), pt.name);
      }
    }
    // Always offer board default UART/SPI/I2C & power rails
    add(`${formatBoardGpioLabel(board, board.default_uart_tx)} · UART TX`, 'uart');
    add(`${formatBoardGpioLabel(board, board.default_uart_rx)} · UART RX`, 'uart');
    if (board.default_spi_mosi !== undefined) {
      add(`${formatBoardGpioLabel(board, board.default_spi_mosi)} · SPI MOSI`, 'spi');
      add(`${formatBoardGpioLabel(board, board.default_spi_miso ?? 19)} · SPI MISO`, 'spi');
      add(`${formatBoardGpioLabel(board, board.default_spi_sck ?? 18)} · SPI SCK`, 'spi');
      add(`${formatBoardGpioLabel(board, board.default_spi_cs ?? 17)} · SPI CS`, 'spi');
    }
    add(`${formatBoardGpioLabel(board, board.default_i2c_sda)} · I2C SDA`, 'i2c');
    add(`${formatBoardGpioLabel(board, board.default_i2c_scl)} · I2C SCL`, 'i2c');
    for (const rail of board.power_rails) {
      add(rail, signalFromModeOrPin(rail));
    }
    add('GND', 'ground');
    for (const g of board.valid_gpios.slice(0, 12)) {
      add(formatBoardGpioLabel(board, g), 'gpio');
    }
    return out;
  }

  const comp = opts.companions.find((c) => c.id === opts.nodeId);
  if (comp) {
    const cb = getBoardProfile(comp.boardId);
    for (const pt of comp.parts) {
      for (const p of pt.pins) {
        const gLbl = formatBoardGpioLabel(cb, p.gpio);
        const hiz = p.mode === 'spi_miso' && pt.config.spi_slave?.miso_high_z ? ' (High-Z)' : '';
        add(`${gLbl} · ${p.role.toUpperCase()}${hiz}`, signalFromModeOrPin(p.mode), pt.name);
      }
    }
    if (cb.id === 'attiny85') {
      add('PB0 · SPI MOSI (DI)', 'spi');
      add('PB1 · SPI MISO (DO · High-Z)', 'spi');
      add('PB2 · SPI SCK (USCK)', 'spi');
      add('PB3 · SPI CS', 'spi');
      add('PB4 · GPIO / CS', 'gpio');
    } else if (cb.default_spi_mosi !== undefined) {
      add(`${formatBoardGpioLabel(cb, cb.default_spi_mosi)} · SPI MOSI`, 'spi');
      add(`${formatBoardGpioLabel(cb, cb.default_spi_miso ?? 1)} · SPI MISO`, 'spi');
      add(`${formatBoardGpioLabel(cb, cb.default_spi_sck ?? 2)} · SPI SCK`, 'spi');
      add(`${formatBoardGpioLabel(cb, cb.default_spi_cs ?? 3)} · SPI CS`, 'spi');
    }
    add(`VCC (${cb.logic_voltage_v}V)`, 'power');
    add('GND', 'ground');
    for (const g of cb.valid_gpios.slice(0, 10)) {
      add(formatBoardGpioLabel(cb, g), 'gpio');
    }
    return out;
  }

  // External Catalog / Custom Device part
  const allParts = [...opts.parts, ...opts.companions.flatMap((c) => c.parts)];
  const part = allParts.find((p) => p.id === opts.nodeId);
  if (part) {
    const cat = part.customPart ?? part.linkedCatalogItem;
    const effectiveGuide =
      part.activePinGuide && part.activePinGuide.length > 0
        ? part.activePinGuide
        : (cat?.pin_guide ?? []);
    if (effectiveGuide.length > 0) {
      for (const pg of effectiveGuide) {
        const sig: ProjectWireSignal =
          pg.category === 'power'
            ? 'power'
            : pg.category === 'ground'
              ? 'ground'
              : signalFromModeOrPin(`${pg.pin} ${pg.pin_role ?? ''} ${pg.target}`);
        add(pg.pin, sig, pg.notes);
      }
    }
    for (const p of part.pins) {
      add(p.role.toUpperCase(), signalFromModeOrPin(p.mode));
    }
    // Include any custom pin labels already wired to this target device
    for (const c of opts.connections ?? []) {
      if (c.from_node === opts.nodeId) add(c.from_pin, c.signal);
      if (c.to_node === opts.nodeId) add(c.to_pin, c.signal);
    }
    // Standard target bus terminals so any catalog appliance/controller can receive UART/SPI/I2C/GPIO wires
    add('UART RX', 'uart');
    add('UART TX', 'uart');
    add('SPI MOSI', 'spi');
    add('SPI MISO', 'spi');
    add('SPI SCK', 'spi');
    add('SPI CS', 'spi');
    add('I2C SDA', 'i2c');
    add('I2C SCL', 'i2c');
    add('SIGNAL / CTRL', 'gpio');
    add(cat?.supply_voltage ? `VCC (${cat.supply_voltage})` : 'VCC', 'power');
    add('GND', 'ground');
  }
  return out;
}

/**
 * Auto-generates clean wires connecting Main Controller + Companion MCU(s) to a Target Catalog Device
 * (e.g. RPi 2-pin UART TX/RX + ATtiny85 SPI Slave High-Z MISO -> Target Appliance/Module + Common GND),
 * respecting the target device's active interfacing option (`activePinGuide`) and MCU `pin_role` mappings.
 */
export function buildAutoConnectionsToTarget(opts: {
  targetPart: DetectedProjectPart;
  primaryBoardId: string;
  primaryParts: DetectedProjectPart[];
  companions: CompanionBoardDraft[];
  existingConnections: ProjectConnection[];
}): ProjectConnection[] {
  const newConns: ProjectConnection[] = [];
  const pBoard = getBoardProfile(opts.primaryBoardId);
  const existingKeys = new Set(
    opts.existingConnections.map(
      (c) => `${c.from_node}|${c.from_pin.toLowerCase()}|${c.to_node}|${c.to_pin.toLowerCase()}`,
    ),
  );
  const addWire = (
    from_node: string,
    from_pin: string,
    to_node: string,
    to_pin: string,
    signal: ProjectWireSignal,
    inline_note?: string | null,
  ) => {
    const key = `${from_node}|${from_pin.toLowerCase()}|${to_node}|${to_pin.toLowerCase()}`;
    if (existingKeys.has(key)) return;
    existingKeys.add(key);
    newConns.push({
      id: makePartId('wire'),
      from_node,
      from_pin,
      to_node,
      to_pin,
      signal,
      inline_note: inline_note ?? null,
      auto: true,
    });
  };

  const cat = opts.targetPart.customPart ?? opts.targetPart.linkedCatalogItem;
  const targetPinGuide =
    opts.targetPart.activePinGuide && opts.targetPart.activePinGuide.length > 0
      ? opts.targetPart.activePinGuide
      : (cat?.pin_guide ?? []);

  // Match MCU-side `pin_role` FIRST (e.g. `[Console] Pin 5 (RXD0)` has `pin_role: 'tx'` for MCU TX),
  // then fall back to matching the pin label text cleanly (including RXD0/TXD0/MOSI0 etc.)!
  const findTargetPinByRoleOrName = (
    mcuRoles: string[],
    pinLabelRe: RegExp,
    fallback: string,
  ): string => {
    const roleSet = new Set(mcuRoles.map((r) => r.toLowerCase()));
    const byRole = targetPinGuide.find(
      (pg) => pg.pin_role && roleSet.has(pg.pin_role.toLowerCase()),
    );
    if (byRole) return byRole.pin;
    const byLabel = targetPinGuide.find((pg) =>
      pinLabelRe.test(pg.pin.replace(/[_-]+/g, ' ')),
    );
    return byLabel?.pin ?? fallback;
  };
  const findTargetGroundPin = (): string =>
    targetPinGuide.find(
      (pg) => pg.category === 'ground' || /\bgnd\b|\bagnd\b|ground/i.test(pg.pin),
    )?.pin ?? 'GND';

  const targetNeeds5v = Boolean(cat?.supply_voltage && /\b5v\b/i.test(cat.supply_voltage));
  const shiftNoteFor = (srcVoltageV: number) =>
    targetNeeds5v && srcVoltageV < 4.5 ? 'BSS138 3.3V↔5V' : null;

  // Check if the active catalog interface explicitly specifies non-UART pins (e.g. bare anemometer pulse+ADC or I2C DAC)
  const targetHasActiveOption = Boolean(
    opts.targetPart.bundledBusSelection || opts.targetPart.retrofitSelection,
  );
  const targetExpectsUart =
    opts.targetPart.bus === 'uart' ||
    opts.targetPart.pins.some((p) => p.mode.startsWith('uart_')) ||
    targetPinGuide.some(
      (pg) =>
        pg.pin_role === 'tx' ||
        pg.pin_role === 'rx' ||
        /\brxd?\d*\b|\btxd?\d*\b|uart/i.test(pg.pin),
    );
  const targetExpectsSpi =
    opts.targetPart.bus === 'spi' ||
    opts.targetPart.bus === 'spi_slave' ||
    opts.targetPart.pins.some((p) => p.mode.startsWith('spi_')) ||
    targetPinGuide.some((pg) => /\b(mosi|miso|sck|sclk|cs)\b/i.test(pg.pin));

  // 1. Wire primary code interfaces (UART, SPI Slave, I2C) into the target device
  let wiredAnyFromPrimary = false;
  const wiredTargetRoles = new Set<string>();
  for (const pt of opts.primaryParts) {
    if (pt.id === opts.targetPart.id || pt.isCatalogDevice) continue;
    const isUart = pt.bus === 'uart' || pt.pins.some((p) => p.mode.startsWith('uart_'));
    const isSpi = pt.bus === 'spi_slave' || pt.bus === 'spi' || pt.pins.some((p) => p.mode.startsWith('spi_'));
    const isI2c = pt.bus === 'i2c' || pt.pins.some((p) => p.mode.startsWith('i2c_'));

    if (isUart && (!targetHasActiveOption || targetExpectsUart)) {
      const tx = pt.pins.find((p) => p.mode === 'uart_tx');
      const rx = pt.pins.find((p) => p.mode === 'uart_rx');
      if (tx) {
        addWire(
          'primary',
          `${formatBoardGpioLabel(pBoard, tx.gpio)} · UART TX`,
          opts.targetPart.id,
          findTargetPinByRoleOrName(['tx', 'uart_tx'], /\brxd?\d*\b|uart\s*rx|\bdi\b/i, 'UART RX'),
          'uart',
          shiftNoteFor(pBoard.logic_voltage_v),
        );
        wiredAnyFromPrimary = true;
        wiredTargetRoles.add('tx');
      }
      if (rx) {
        addWire(
          'primary',
          `${formatBoardGpioLabel(pBoard, rx.gpio)} · UART RX`,
          opts.targetPart.id,
          findTargetPinByRoleOrName(['rx', 'uart_rx'], /\btxd?\d*\b|uart\s*tx|\bro\b/i, 'UART TX'),
          'uart',
          shiftNoteFor(pBoard.logic_voltage_v),
        );
        wiredAnyFromPrimary = true;
        wiredTargetRoles.add('rx');
      }
    } else if (isSpi && (!targetHasActiveOption || targetExpectsSpi || Boolean(pt.config.spi_slave?.enabled))) {
      const hiz = Boolean(pt.config.spi_slave?.miso_high_z);
      for (const p of pt.pins) {
        if (!p.mode.startsWith('spi_')) continue;
        const roleUp = p.role.replace(/^spi_/i, '').toUpperCase();
        const note =
          p.mode === 'spi_miso' && hiz
            ? 'High-Z MISO'
            : shiftNoteFor(pBoard.logic_voltage_v);
        addWire(
          'primary',
          `${formatBoardGpioLabel(pBoard, p.gpio)} · SPI ${roleUp}${p.mode === 'spi_miso' && hiz ? ' (High-Z)' : ''}`,
          opts.targetPart.id,
          findTargetPinByRoleOrName(
            [roleUp.toLowerCase(), `spi_${roleUp.toLowerCase()}`],
            new RegExp(`\\b${roleUp}\\d*\\b`, 'i'),
            `SPI ${roleUp}`,
          ),
          'spi',
          note,
        );
        wiredAnyFromPrimary = true;
        wiredTargetRoles.add(roleUp.toLowerCase());
      }
    } else if (isI2c && opts.targetPart.bus === 'i2c') {
      addWire(
        'primary',
        `${formatBoardGpioLabel(pBoard, pBoard.default_i2c_sda)} · I2C SDA`,
        opts.targetPart.id,
        findTargetPinByRoleOrName(['sda', 'i2c_sda'], /\bsda\b/i, 'I2C SDA'),
        'i2c',
      );
      addWire(
        'primary',
        `${formatBoardGpioLabel(pBoard, pBoard.default_i2c_scl)} · I2C SCL`,
        opts.targetPart.id,
        findTargetPinByRoleOrName(['scl', 'i2c_scl'], /\bscl\b/i, 'I2C SCL'),
        'i2c',
      );
      wiredAnyFromPrimary = true;
      wiredTargetRoles.add('sda');
      wiredTargetRoles.add('scl');
    }
  }

  // Wire the target device's own required interface pins (e.g. RS-485 DE/RE, Bare Anemometer speed+vane, MFC DAC/ADC)
  // when primary code had no matching bus interface OR when the active interface requires extra pins beyond TX/RX!
  if (opts.targetPart.pins.length > 0 && (!wiredAnyFromPrimary || targetHasActiveOption)) {
    for (const p of opts.targetPart.pins) {
      const roleLow = p.role.toLowerCase();
      if (wiredTargetRoles.has(roleLow)) continue;
      if (p.mode === 'uart_tx' && wiredTargetRoles.has('tx')) continue;
      if (p.mode === 'uart_rx' && wiredTargetRoles.has('rx')) continue;
      const targetPin =
        p.mode === 'uart_tx'
          ? findTargetPinByRoleOrName(['tx', 'uart_tx'], /\brxd?\d*\b|uart\s*rx|\bdi\b/i, 'UART RX')
          : p.mode === 'uart_rx'
            ? findTargetPinByRoleOrName(['rx', 'uart_rx'], /\btxd?\d*\b|uart\s*tx|\bro\b/i, 'UART TX')
            : findTargetPinByRoleOrName(
                [roleLow],
                new RegExp(`\\b${roleLow.replace(/[_-]+/g, '\\s*')}\\b`, 'i'),
                p.role.toUpperCase(),
              );
      addWire(
        'primary',
        `${formatBoardGpioLabel(pBoard, p.gpio)} · ${p.role.toUpperCase()}`,
        opts.targetPart.id,
        targetPin,
        signalFromModeOrPin(p.mode),
        shiftNoteFor(pBoard.logic_voltage_v),
      );
    }
  }

  // 2. Wire every Companion MCU's extracted interfaces (e.g. ATtiny85 SPI Slave w/ High-Z MISO!) to the target device
  for (const comp of opts.companions) {
    const cb = getBoardProfile(comp.boardId);
    let compWired = false;
    for (const pt of comp.parts) {
      const hiz = Boolean(pt.config.spi_slave?.miso_high_z);
      for (const p of pt.pins) {
        const gLbl = formatBoardGpioLabel(cb, p.gpio);
        const roleUp = p.role.replace(/^spi_|^uart_/i, '').toUpperCase();
        const sig = signalFromModeOrPin(p.mode);
        const targetPin =
          p.mode === 'uart_tx'
            ? findTargetPinByRoleOrName(['tx', 'uart_tx'], /\brxd?\d*\b|uart\s*rx|\bdi\b/i, 'UART RX')
            : p.mode === 'uart_rx'
              ? findTargetPinByRoleOrName(['rx', 'uart_rx'], /\btxd?\d*\b|uart\s*tx|\bro\b/i, 'UART TX')
              : p.mode.startsWith('spi_')
                ? findTargetPinByRoleOrName(
                    [roleUp.toLowerCase(), `spi_${roleUp.toLowerCase()}`],
                    new RegExp(`\\b${roleUp}\\d*\\b`, 'i'),
                    `SPI ${roleUp}`,
                  )
                : findTargetPinByRoleOrName([roleUp.toLowerCase()], new RegExp(`\\b${roleUp}\\b`, 'i'), roleUp);
        const inlineNote = p.mode === 'spi_miso' && hiz ? 'High-Z MISO' : null;
        addWire(
          comp.id,
          `${gLbl} · ${p.mode.startsWith('spi_') ? `SPI ${roleUp}` : roleUp}${inlineNote ? ' (High-Z)' : ''}`,
          opts.targetPart.id,
          targetPin,
          sig,
          inlineNote,
        );
        compWired = true;
      }
    }
    if (compWired) {
      addWire('primary', 'GND', comp.id, 'GND', 'ground');
      addWire(comp.id, 'GND', opts.targetPart.id, findTargetGroundPin(), 'ground');
    }
  }

  // Common Ground between Main Controller and Target Device
  addWire('primary', 'GND', opts.targetPart.id, findTargetGroundPin(), 'ground');

  return newConns;
}

/**
 * Refreshes auto-generated wires for a target part (e.g. after switching its catalog interfacing option),
 * while strictly preserving all manual / user-edited (`auto !== true`) wires untouched!
 */
export function refreshAutoConnectionsForTargetPart(opts: {
  targetPart: DetectedProjectPart;
  primaryBoardId: string;
  primaryParts: DetectedProjectPart[];
  companions: CompanionBoardDraft[];
  existingConnections: ProjectConnection[];
}): ProjectConnection[] {
  const kept = opts.existingConnections.filter((c) => {
    const touchesTarget = c.from_node === opts.targetPart.id || c.to_node === opts.targetPart.id;
    if (!touchesTarget) return true;
    return c.auto !== true;
  });
  const freshAuto = buildAutoConnectionsToTarget({
    targetPart: opts.targetPart,
    primaryBoardId: opts.primaryBoardId,
    primaryParts: opts.primaryParts,
    companions: opts.companions,
    existingConnections: kept,
  });
  return [...kept, ...freshAuto];
}

/**
 * Re-routes connections cleanly when a Companion MCU is consolidated onto the Main Controller:
 * wires from `companion -> target` become `primary (new slotted pin!) -> target`, and redundant
 * `primary <-> companion` wires are removed.
 */
export function rewireConnectionsAfterConsolidation(opts: {
  connections: ProjectConnection[];
  companionId: string;
  targetBoardId: string;
  mergedParts: DetectedProjectPart[];
}): ProjectConnection[] {
  const board = getBoardProfile(opts.targetBoardId);
  // Build lookup of role -> newly slotted primary GPIO label for ALL remapped parts on the target board
  const roleToPinLabel = new Map<string, string>();
  for (const pt of opts.mergedParts) {
    const hiz = Boolean(pt.config.spi_slave?.miso_high_z);
    for (const p of pt.pins) {
      const gLbl = formatBoardGpioLabel(board, p.gpio);
      const roleShort = p.role.replace(/^spi_|^uart_/i, '').toUpperCase();
      const label = `${gLbl} · ${p.mode.startsWith('spi_') ? `SPI ${roleShort}` : p.mode.startsWith('uart_') ? `UART ${roleShort}` : roleShort}${p.mode === 'spi_miso' && hiz ? ' (High-Z)' : ''}`;
      roleToPinLabel.set(p.role.toLowerCase(), label);
      roleToPinLabel.set(p.mode.toLowerCase(), label);
      if (p.mode.startsWith('spi_')) roleToPinLabel.set(`spi ${roleShort.toLowerCase()}`, label);
      if (p.mode.startsWith('uart_')) roleToPinLabel.set(`uart ${roleShort.toLowerCase()}`, label);
    }
  }

  const remapPinName = (oldPin: string): string => {
    const low = oldPin.toLowerCase();
    for (const [k, v] of roleToPinLabel.entries()) {
      if (low.includes(k)) return v;
    }
    return oldPin;
  };

  const out: ProjectConnection[] = [];
  const seen = new Set<string>();
  for (const c of opts.connections) {
    // Drop pure inter-MCU bridge wires between primary and removed companion
    if (
      (c.from_node === 'primary' && c.to_node === opts.companionId) ||
      (c.from_node === opts.companionId && c.to_node === 'primary')
    ) {
      continue;
    }
    const nextFrom = c.from_node === opts.companionId ? 'primary' : c.from_node;
    const nextTo = c.to_node === opts.companionId ? 'primary' : c.to_node;
    const next: ProjectConnection = {
      ...c,
      from_node: nextFrom,
      from_pin: nextFrom === 'primary' ? remapPinName(c.from_pin) : c.from_pin,
      to_node: nextTo,
      to_pin: nextTo === 'primary' ? remapPinName(c.to_pin) : c.to_pin,
    };
    const key = `${next.from_node}|${next.from_pin.toLowerCase()}|${next.to_node}|${next.to_pin.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(next);
  }
  return out;
}

/**
 * Reconciles project connections against the currently active parts & companions so stale or
 * placeholder node IDs (such as `sample-target-ctrl` after replacing with a real catalog device,
 * re-analyzing code, consolidating a companion, or reloading a saved project) never leave
 * orphaned wires or empty "Pick target pin (0)" dropdowns.
 */
export function reconcileProjectConnections(opts: {
  connections: ProjectConnection[];
  parts: DetectedProjectPart[];
  companions: CompanionBoardDraft[];
  redirectNodeIds?: Record<string, string>;
  pruneUnresolved?: boolean;
}): ProjectConnection[] {
  const validNodeIds = new Set<string>(['primary']);
  for (const c of opts.companions) {
    validNodeIds.add(c.id);
    for (const pt of c.parts) validNodeIds.add(pt.id);
  }
  for (const pt of opts.parts) validNodeIds.add(pt.id);

  // Best fallback target device (prefer an explicit real catalog/custom device over raw bus stubs)
  const fallbackTarget =
    opts.parts.find(
      (p) => (p.isCatalogDevice || p.linkedCatalogItem || p.customPart) && p.id !== 'sample-target-ctrl',
    ) ??
    opts.parts.find((p) => p.isCatalogDevice || p.linkedCatalogItem || p.customPart) ??
    null;

  const resolveEndpoint = (nodeId: string): string | null => {
    if (opts.redirectNodeIds && opts.redirectNodeIds[nodeId]) {
      const mapped = opts.redirectNodeIds[nodeId];
      if (validNodeIds.has(mapped)) return mapped;
    }
    if (validNodeIds.has(nodeId)) return nodeId;
    if (nodeId.startsWith('comp-') && opts.companions.length === 1) {
      return opts.companions[0].id;
    }
    if (
      fallbackTarget &&
      (nodeId === 'sample-target-ctrl' ||
        nodeId.startsWith('cat-') ||
        nodeId.startsWith('cust-') ||
        nodeId.startsWith('subp-') ||
        nodeId.startsWith('manual-'))
    ) {
      return fallbackTarget.id;
    }
    return opts.pruneUnresolved ? null : nodeId;
  };

  const out: ProjectConnection[] = [];
  const seen = new Set<string>();
  for (const c of opts.connections) {
    const nextFrom = resolveEndpoint(c.from_node);
    const nextTo = resolveEndpoint(c.to_node);
    if (!nextFrom || !nextTo || nextFrom === nextTo) continue;
    const key = `${nextFrom}|${c.from_pin.toLowerCase()}|${nextTo}|${c.to_pin.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...c,
      from_node: nextFrom,
      to_node: nextTo,
    });
  }
  return out;
}
