import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Cpu,
  ExternalLink,
  Eye,
  FileText,
  Info,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { formatBoardGpioLabel, getBoardProfile } from '../mcuBoards';
import {
  buildApplianceRetrofitPlan,
  consumePendingRetrofitSelection,
  getDefaultRetrofitSelection,
  isMonitorAdcOption,
  isMonitorDualPinOption,
  supportsDualPathRetrofit,
  type ControlOption,
  type MonitorOption,
} from '../applianceRetrofit';
import {
  buildBundledBusPlan,
  buildDefaultChannelsForInterface,
  consumePendingBundledBusSelection,
  getBundledBusProfile,
  getDefaultBundledBusSelection,
  type BundledBusSelection,
} from '../bundledBus';
import { ApplianceOptionGroups } from './ApplianceOptionGroups';
import { BundledBusConfigurator } from './BundledBusConfigurator';
import { HandshakeSequenceEditor } from './HandshakeSequenceEditor';
import { PinWiringGuide } from './PinWiringGuide';
import { VisualWiringDiagram } from './VisualWiringDiagram';
import type {
  CalibrationCurve,
  CatalogFacet,
  CatalogHardware,
  ComponentConfig,
  ComponentKind,
  Device,
  DeviceComponent,
  HandshakeSerialConfig,
  HandshakeStep,
  InlineComponent,
  InterfacingRecipe,
  PinBinding,
  PinPullMode,
  SpiSlaveConfig,
} from '../types';

interface ComponentWizardProps {
  device: Device;
  catalog: CatalogHardware[];
  validGpios: number[];
  editingComponent?: DeviceComponent | null;
  preselectCatalogItem?: CatalogHardware | null;
  onInspectCatalogPart?: (catalogId: string, label?: string) => void;
  onClose: () => void;
  onSaved: (updatedDevice: Device) => void;
}

const INLINE_QUICK_PRESETS: Array<{
  label: string;
  item: Omit<InlineComponent, 'id' | 'gpio'>;
}> = [
  {
    label: '+ 4.7 kΩ Pull-Up',
    item: {
      catalog_id: 'passive_res_4_7k',
      name: '4.7 kΩ 1/4W 1% Metal Film Resistor',
      part_type: 'resistor',
      value: '4.7 kΩ',
      placement: 'pull_up',
      pin_role: null,
      quantity: 1,
      notes: 'Connected between GPIO signal pin and 3V3 (Pin 36) for 1-Wire / I2C pull-up.',
      purchase_url: 'https://www.adafruit.com/product/4293',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ 10 kΩ Pull-Down / Divider',
    item: {
      catalog_id: 'passive_res_10k',
      name: '10 kΩ 1/4W 1% Metal Film Resistor',
      part_type: 'resistor',
      value: '10 kΩ',
      placement: 'pull_down',
      pin_role: null,
      quantity: 1,
      notes: 'Pull-down to GND (MOSFET gate / input) or voltage divider leg.',
      purchase_url: 'https://www.adafruit.com/product/4293',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ 220 Ω Series',
    item: {
      catalog_id: 'passive_res_220_ohm',
      name: '220 Ω 1/4W 1% Metal Film Resistor',
      part_type: 'resistor',
      value: '220 Ω',
      placement: 'inline_series',
      pin_role: null,
      quantity: 1,
      notes: 'Inline current-limiting resistor in series with MCU GPIO pin.',
      purchase_url: 'https://www.adafruit.com/product/4293',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ 330 Ω Data Series',
    item: {
      catalog_id: 'passive_res_330_ohm',
      name: '330 Ω 1/4W 1% Metal Film Resistor',
      part_type: 'resistor',
      value: '330 Ω',
      placement: 'inline_series',
      pin_role: null,
      quantity: 1,
      notes: 'Data-line protection resistor (e.g., NeoPixel DIN / LED).',
      purchase_url: 'https://www.adafruit.com/product/4293',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ 0.1 µF Decoupling Cap',
    item: {
      catalog_id: 'passive_cap_100nf',
      name: '100 nF (0.1 µF) 50V X7R Ceramic Capacitor',
      part_type: 'capacitor',
      value: '100 nF (0.1 µF)',
      placement: 'decoupling',
      pin_role: 'power',
      quantity: 1,
      notes: 'Placed across VCC and GND right next to sensor/IC power pins.',
      purchase_url: 'https://www.adafruit.com/product/753',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ 100 µF Bulk Cap',
    item: {
      catalog_id: 'passive_cap_100uf_elec',
      name: '100 µF 25V Electrolytic Capacitor',
      part_type: 'capacitor',
      value: '100 µF 25V',
      placement: 'decoupling',
      pin_role: 'power',
      quantity: 1,
      notes: 'Bulk reservoir across supply rail (+ to V+, striped - to GND).',
      purchase_url: 'https://www.adafruit.com/product/1589',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ 1N4007 Flyback Diode',
    item: {
      catalog_id: 'passive_diode_1n4007',
      name: '1N4007 Rectifier / Flyback Diode (1000V 1A)',
      part_type: 'diode',
      value: '1N4007',
      placement: 'flyback',
      pin_role: 'power',
      quantity: 1,
      notes: 'Anti-parallel across relay/fan/solenoid coil (cathode band to +V).',
      purchase_url: 'https://www.adafruit.com/product/755',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ 3.3V↔5V Level Shifter',
    item: {
      catalog_id: 'passive_basic_74ahct125',
      name: '74AHCT125 Quad 3.3V-to-5V High-Speed Level Shifter',
      part_type: 'level_shifter',
      value: '3.3V → 5V',
      placement: 'level_shift',
      pin_role: null,
      quantity: 1,
      notes: 'Inline voltage level translation between 3.3V MCU GPIO and 5V peripheral.',
      purchase_url: 'https://www.adafruit.com/product/1787',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ SP3485 3.3V RS-485',
    item: {
      catalog_id: 'passive_basic_sp3485',
      name: 'SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout',
      part_type: 'transceiver',
      value: 'SP3485 (3.3V)',
      placement: 'level_shift',
      pin_role: 'tx',
      quantity: 1,
      notes: 'Native 3.3V RS-485 transceiver for Modbus RTU / DMX512 / RJ45 industrial sensors.',
      purchase_url: 'https://www.sparkfun.com/products/10124',
      vendor: 'SparkFun',
    },
  },
  {
    label: '+ 120 Ω RS-485/CAN Term',
    item: {
      catalog_id: 'passive_res_120_ohm',
      name: '120 Ω 1/4W 1% Metal Film Resistor',
      part_type: 'resistor',
      value: '120 Ω',
      placement: 'inline_series',
      pin_role: 'tx',
      quantity: 1,
      notes: 'Differential bus termination across RS-485 A+/B- or CAN_H/CAN_L.',
      purchase_url: 'https://www.adafruit.com/product/4293',
      vendor: 'Adafruit',
    },
  },
  {
    label: '+ RJ45 8P8C Breakout',
    item: {
      catalog_id: 'passive_basic_rj45_breakout',
      name: 'RJ45 8P8C Modular Jack Breakout Board (8-Pin Screw/Header)',
      part_type: 'connector',
      value: 'RJ45 8P8C',
      placement: 'custom',
      pin_role: 'rx',
      quantity: 1,
      notes: 'Breaks out Cat5/Cat6 RJ45 pins cleanly for RS-485, DMX512, CAN, or 1-Wire.',
      purchase_url: 'https://www.sparkfun.com/products/716',
      vendor: 'SparkFun',
    },
  },
  {
    label: '+ RJ11/RJ12 Weather Jack',
    item: {
      catalog_id: 'passive_basic_rj11_breakout',
      name: 'RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)',
      part_type: 'connector',
      value: 'RJ11/RJ12',
      placement: 'custom',
      pin_role: 'speed',
      quantity: 1,
      notes: 'Modular breakout for Davis Vantage Pro2, SparkFun, Fine Offset & Misol weather sensors.',
      purchase_url: 'https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board',
      vendor: 'Amazon',
    },
  },
  {
    label: '+ 150 Ω 0.1% (4–20 mA)',
    item: {
      catalog_id: 'passive_res_150_01pct',
      name: '150 Ω 0.1% Precision Metal Film Resistor (4–20 mA Loop Shunt)',
      part_type: 'resistor',
      value: '150 Ω 0.1%',
      placement: 'voltage_divider',
      pin_role: 'loop',
      quantity: 1,
      notes: 'Precision 4–20 mA shunt across MCU ADC & GND (0.600V–3.000V on 3.3V ADCs, headroom to 22 mA).',
      purchase_url: null,
      vendor: null,
    },
  },
  {
    label: '+ MAX3232 (3.3V RS-232)',
    item: {
      catalog_id: 'passive_basic_max3232',
      name: 'MAX3232 3.3V RS-232 to TTL Serial Transceiver Module',
      part_type: 'transceiver',
      value: 'MAX3232 (3.3V)',
      placement: 'level_shift',
      pin_role: 'tx',
      quantity: 1,
      notes: 'Translates ±12V DB9 RS-232 lab/plant serial safely to 3.3V MCU UART.',
      purchase_url: 'https://www.sparkfun.com/products/11189',
      vendor: 'SparkFun',
    },
  },
  {
    label: '+ M12 4-Pin Cable',
    item: {
      catalog_id: 'passive_basic_m12_4pin_breakout',
      name: 'M12 4-Pin A-Coded Field Sensor Breakout / Pigtail',
      part_type: 'connector',
      value: 'M12 4-Pin',
      placement: 'custom',
      pin_role: 'signal',
      quantity: 1,
      notes: 'IEC industrial wire colors: 1=Brown (+24V), 2=White (Aux), 3=Blue (0V), 4=Black (Signal Q/C).',
      purchase_url: null,
      vendor: null,
    },
  },
  {
    label: '+ DB15 / DB9 Breakout',
    item: {
      catalog_id: 'passive_basic_db15_breakout',
      name: 'DB15 Male/Female Screw-Terminal Breakout Board',
      part_type: 'connector',
      value: 'DB15 15-Pin',
      placement: 'custom',
      pin_role: null,
      quantity: 1,
      notes: 'Solderless breakout for MKS MFC / Baratron DB15 or industrial D-Sub cables.',
      purchase_url: null,
      vendor: null,
    },
  },
  {
    label: '+ BNC Coax Breakout',
    item: {
      catalog_id: 'passive_basic_bnc_breakout',
      name: 'BNC Female Coaxial Terminal Breakout Adapter',
      part_type: 'connector',
      value: 'BNC Coax',
      placement: 'custom',
      pin_role: null,
      quantity: 1,
      notes: 'Shielded coaxial BNC adapter for photodiodes, pH electrodes, piezo mods, and NIM TTL counters.',
      purchase_url: null,
      vendor: null,
    },
  },
];

function inferInlinePartType(item: CatalogHardware): string {
  const s = `${item.name} ${item.description}`.toLowerCase();
  if (s.includes('resistor') || s.includes('potentiometer') || s.includes('shunt')) return 'resistor';
  if (s.includes('capacitor') || s.includes('cap ')) return 'capacitor';
  if (s.includes('diode') || s.includes('zener') || s.includes('schottky') || s.includes('tvs')) return 'diode';
  if (s.includes('mosfet') || s.includes('nmos') || s.includes('pmos') || s.includes('fet')) return 'mosfet';
  if (s.includes('transistor') || s.includes('bjt') || s.includes('darlington')) return 'transistor';
  if (s.includes('level shifter') || s.includes('level converter')) return 'level_shifter';
  if (s.includes('optocoupler') || s.includes('isolator')) return 'optocoupler';
  if (s.includes('regulator') || s.includes('buck') || s.includes('boost') || s.includes('ldo')) return 'regulator';
  if (s.includes('fuse') || s.includes('polyfuse')) return 'fuse';
  if (s.includes('relay')) return 'relay';
  return 'other';
}

function makeInlineId(): string {
  return `inl-${Math.random().toString(36).slice(2, 10)}`;
}

function suggestRecipeId(item: CatalogHardware | null): string | null {
  if (!item) return null;
  const hay = `${item.id} ${item.name} ${item.part_number} ${item.category} ${item.source}`.toLowerCase();
  if (hay.includes('4–20 ma') || hay.includes('4-20 ma') || hay.includes('4-20ma') || hay.includes('4_20ma') || hay.includes('pyrometer')) return 'industrial_4_20ma_receiver';
  if (hay.includes('quadrature') || hay.includes('interferometer') || hay.includes('zygo') || hay.includes('rs-422') || hay.includes('rs422')) return 'scientific_quadrature_rs422_pio';
  if (hay.includes('baratron') || (hay.includes('0–10v') && !hay.includes('dac') && !hay.includes('piezo'))) return 'industrial_0_10v_input_divider';
  if (hay.includes('piezo') || (hay.includes('0–10v') && hay.includes('dac'))) return 'industrial_0_10v_dac_output';
  if (hay.includes('photodiode') || hay.includes('thorlabs_si_ge')) return 'scientific_photodiode_tia_bnc';
  if (hay.includes('rs-232') || hay.includes('rs232') || hay.includes('bronkhorst') || hay.includes('alicat') || hay.includes('fisher') || hay.includes('orion') || hay.includes('pymeasure') || hay.includes('qcodes') || hay.includes('pylablib') || hay.includes('epics')) return 'industrial_rs232_max3232_db9';
  if (hay.includes('din43650') || hay.includes('din 43650') || (hay.includes('24vdc') && hay.includes('solenoid'))) return 'industrial_solenoid_24v_din43650';
  if (hay.includes('ioddfinder') || hay.includes('io-link') || hay.includes('m12') || hay.includes('allen-bradley') || hay.includes('rockwell') || hay.includes('24vdc plc')) return 'industrial_24vdc_pnp_opto_in';
  if (hay.includes('davis') || hay.includes('anemometer') || hay.includes('rain collector') || hay.includes('weather meter')) return 'rj11_weather_anemometer_rain';
  if (hay.includes('modbus') || hay.includes('rs485') || hay.includes('rs-485') || hay.includes('renogy') || hay.includes('epever') || hay.includes('eastron') || hay.includes('dmx512') || hay.includes('e5cc') || hay.includes('e5cn')) return 'rs485_modbus_rj45';
  if (hay.includes('qwiicbus') || hay.includes('pca9615')) return 'rj45_diff_i2c_qwiicbus';
  if (hay.includes('rfm69') || hay.includes('cc1101') || item.source === 'rtl_433') return 'subghz_davis_iss_radio';
  if (hay.includes('sct-013-000') || hay.includes('sct013_000')) return 'ac_ct_current';
  if (hay.includes('sct-013') || hay.includes('sct013') || hay.includes('current transformer')) return 'ac_ct_voltage';
  if (hay.includes('bare_jqc3f') || hay.includes('bare relay') || hay.includes('solenoid')) return 'bare_relay_coil';
  if (hay.includes('hw-803') || hay.includes('hw803') || hay.includes('jqc-3f') || hay.includes('srd-05') || hay.includes('relay')) {
    return '5v_relay_safe_bjt';
  }
  if (hay.includes('276-0342') || hay.includes('2760342') || hay.includes('02a14') || hay.includes('ping)))') || hay.includes('grove ultrasonic')) {
    return '5v_bidir_singlewire';
  }
  if (hay.includes('hc-sr04') || hay.includes('acs712') || hay.includes('mq-')) return '5v_to_3v3_divider';
  if (hay.includes('ds18b20') || hay.includes('dht22') || hay.includes('dht11')) return 'onewire_pullup';
  if (hay.includes('ntc') || hay.includes('thermistor')) return 'ntc_divider';
  if (hay.includes('neopixel') || hay.includes('ws2812')) return 'neopixel_5v';
  if (hay.includes('mosfet') || hay.includes('fan') || hay.includes('motor')) return 'mosfet_12v_load';
  if (item.i2c_addresses && item.i2c_addresses.length > 0) return 'i2c_pullups';
  return null;
}

export const ComponentWizard: React.FC<ComponentWizardProps> = ({
  device,
  catalog,
  validGpios,
  editingComponent,
  preselectCatalogItem,
  onInspectCatalogPart,
  onClose,
  onSaved,
}) => {
  const boardProfile = getBoardProfile(device.board_type);
  const boardValidGpios = boardProfile.valid_gpios.length > 0 ? boardProfile.valid_gpios : validGpios;
  const boardAdcGpios = boardProfile.adc_gpios.length > 0 ? boardProfile.adc_gpios : [26, 27, 28];
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [pickCategory, setPickCategory] = useState('All');
  const [pickInlineOnly, setPickInlineOnly] = useState(false);
  const [pickReadyOnly, setPickReadyOnly] = useState(false);
  const [pickHideBareIc, setPickHideBareIc] = useState(true);

  // Server-backed search results for Step 1 (all 9,200+ catalog parts)
  const [pickItems, setPickItems] = useState<CatalogHardware[]>(catalog);
  const [pickTotal, setPickTotal] = useState(catalog.length);
  const [pickCatalogTotal, setPickCatalogTotal] = useState(catalog.length);
  const [pickCategories, setPickCategories] = useState<CatalogFacet[]>([]);
  const [pickLoading, setPickLoading] = useState(false);
  const pickReqRef = useRef(0);

  const [selectedCatalog, setSelectedCatalog] = useState<CatalogHardware | null>(
    preselectCatalogItem ??
      (editingComponent?.catalog_id
        ? catalog.find((c) => c.id === editingComponent.catalog_id) ?? null
        : null),
  );
  const [step, setStep] = useState<'pick' | 'configure'>(editingComponent ? 'configure' : 'pick');

  const [name, setName] = useState(editingComponent?.name ?? '');
  const [hardwareLabel, setHardwareLabel] = useState(editingComponent?.hardware_label ?? '');
  const [kind, setKind] = useState<ComponentKind>(editingComponent?.kind ?? 'temperature_sensor');
  const [pins, setPins] = useState<PinBinding[]>(editingComponent?.pins ?? []);
  const [inlineComponents, setInlineComponents] = useState<InlineComponent[]>(
    editingComponent?.inline_components ?? [],
  );
  const [config, setConfig] = useState<ComponentConfig>(
    editingComponent?.config ?? {
      unit: '°F',
      scale: 1.0,
      offset: 0.0,
      min_value: 0,
      max_value: 100,
      pwm_freq_hz: null,
      poll_interval_ms: 2000,
      invert: false,
    },
  );
  const [secondaryUnit, setSecondaryUnit] = useState<string>(
    editingComponent?.state.secondary_unit ?? '',
  );
  const [wiringHint, setWiringHint] = useState('');
  const [formulaHint, setFormulaHint] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Inline basic component catalog picker state (Step 2)
  const [inlinePickerOpen, setInlinePickerOpen] = useState(false);
  const [inlineSearch, setInlineSearch] = useState('');
  const [inlineMatches, setInlineMatches] = useState<CatalogHardware[]>([]);
  const [inlineLoading, setInlineLoading] = useState(false);

  // Interfacing circuit recipe engine state (Step 2)
  const [recipes, setRecipes] = useState<InterfacingRecipe[]>([]);
  const [recipePanelOpen, setRecipePanelOpen] = useState(false);
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>('');
  const [recipeAppliedNote, setRecipeAppliedNote] = useState<string | null>(null);
  const [retrofitControl, setRetrofitControl] = useState<ControlOption>('opto');
  const [retrofitMonitor, setRetrofitMonitor] = useState<MonitorOption>('none');
  const [monitorGpio, setMonitorGpio] = useState<number>(26);
  const [monitorEchoGpio, setMonitorEchoGpio] = useState<number>(17);
  const [monitorName, setMonitorName] = useState<string>('');
  const [busSelection, setBusSelection] = useState<BundledBusSelection | null>(null);

  // Non-linear calibration helper state
  const [polyText, setPolyText] = useState(
    editingComponent?.config.calibration?.type === 'polynomial'
      ? editingComponent.config.calibration.coeffs.join(', ')
      : '0, 1, 0',
  );
  const [testRaw, setTestRaw] = useState('1.65');
  const [testResult, setTestResult] = useState<string | null>(null);

  // Used GPIOs by OTHER components on this device
  const occupiedGpios = useMemo(() => {
    const map = new Map<number, string>();
    for (const c of device.components) {
      if (editingComponent && c.id === editingComponent.id) continue;
      for (const p of c.pins) {
        map.set(p.gpio, `${c.name} (${c.hardware_label})`);
      }
    }
    return map;
  }, [device.components, editingComponent]);

  const bundledBusProfile = useMemo(
    () => getBundledBusProfile(selectedCatalog),
    [selectedCatalog],
  );
  const isBundledBus = Boolean(bundledBusProfile);
  const isDualPathAppliance = !editingComponent && !isBundledBus && supportsDualPathRetrofit(selectedCatalog);

  const liveBundledBusPlan = useMemo(() => {
    if (!isBundledBus || !selectedCatalog || !busSelection) return null;
    return buildBundledBusPlan(selectedCatalog, busSelection);
  }, [isBundledBus, selectedCatalog, busSelection]);

  const applyBundledBusSelection = useCallback(
    (item: CatalogHardware, nextSel: BundledBusSelection, preserveName = false) => {
      const plan = buildBundledBusPlan(item, nextSel);
      if (!plan) return;
      setBusSelection(nextSel);
      setRecipeAppliedNote(null);

      // Remap default UART/ADC pins to this board's actual pins if non-Pico
      const mappedPins = plan.pins.map((p) => {
        if (boardProfile.family !== 'pico') {
          if (p.mode === 'uart_tx') return { ...p, gpio: boardProfile.default_uart_tx };
          if (p.mode === 'uart_rx') return { ...p, gpio: boardProfile.default_uart_rx };
          if (p.mode === 'adc' && boardProfile.adc_gpios.length > 0) {
            return { ...p, gpio: boardProfile.adc_gpios[0] };
          }
          if (!boardProfile.valid_gpios.includes(p.gpio) && boardProfile.valid_gpios.length > 0) {
            return { ...p, gpio: boardProfile.valid_gpios[0] };
          }
        }
        return p;
      });

      if (!preserveName) {
        setName(plan.name);
        setHardwareLabel(plan.hardwareLabel);
      }
      setKind(plan.kind);
      setPins((prev) => {
        if (!preserveName) return mappedPins;
        const planRoles = new Set(mappedPins.map((p) => p.role));
        const usedGpios = new Set(mappedPins.map((p) => p.gpio));
        const extraPins = prev.filter((p) => !planRoles.has(p.role) && !usedGpios.has(p.gpio));
        return [...mappedPins, ...extraPins];
      });
      setConfig((prev) => ({
        ...plan.config,
        poll_interval_ms: prev.poll_interval_ms ?? plan.config.poll_interval_ms,
        handshake_steps: prev.handshake_steps ?? plan.config.handshake_steps,
        handshake_serial: prev.handshake_serial ?? plan.config.handshake_serial,
        spi_slave: prev.spi_slave ?? plan.config.spi_slave,
      }));
      setInlineComponents(
        plan.inlineComponents.map((inl) => ({
          ...inl,
          id: `${inl.id}_${makeInlineId()}`,
        })),
      );
      setWiringHint(plan.wiringNote);
      setFormulaHint(plan.formulaHint);
    },
    [boardProfile],
  );

  const liveRetrofitPlan = useMemo(() => {
    if (!isDualPathAppliance || !selectedCatalog) return null;
    const ctrlGpio =
      retrofitControl !== 'none'
        ? (pins[0]?.gpio ?? 14)
        : 14;
    const monGpio =
      retrofitControl === 'none' && retrofitMonitor !== 'none'
        ? (pins[0]?.gpio ?? monitorGpio)
        : monitorGpio;
    return buildApplianceRetrofitPlan(
      selectedCatalog,
      retrofitControl,
      retrofitMonitor,
      ctrlGpio,
      monGpio,
      (p) => p,
      monitorEchoGpio,
    );
  }, [isDualPathAppliance, selectedCatalog, retrofitControl, retrofitMonitor, pins, monitorGpio, monitorEchoGpio]);

  const applyRetrofitSelection = useCallback(
    (
      item: CatalogHardware,
      nextCtrl: ControlOption,
      nextMon: MonitorOption,
      preferredCtrlGpio?: number,
      preferredMonGpio?: number,
    ) => {
      if (nextCtrl === 'none' && nextMon === 'none') return;
      const freeDigital =
        preferredCtrlGpio != null && !occupiedGpios.has(preferredCtrlGpio)
          ? preferredCtrlGpio
          : [14, 15, 16, 17, 12, 13, 18, 19, 20, 21, 22, 2, 3, 6, 7].find(
              (g) => !occupiedGpios.has(g),
            ) ?? 14;
      const needsAdcMonitor = isMonitorAdcOption(nextMon);
      const freeMonitorPin = needsAdcMonitor
        ? preferredMonGpio != null &&
          [26, 27, 28].includes(preferredMonGpio) &&
          !occupiedGpios.has(preferredMonGpio) &&
          preferredMonGpio !== freeDigital
          ? preferredMonGpio
          : [26, 27, 28].find(
              (g) => !occupiedGpios.has(g) && g !== freeDigital,
            ) ?? 26
        : preferredMonGpio != null &&
          validGpios.includes(preferredMonGpio) &&
          !occupiedGpios.has(preferredMonGpio) &&
          preferredMonGpio !== freeDigital
          ? preferredMonGpio
          : [16, 17, 18, 19, 15, 13, 12, 20, 21, 22, 6, 7, 8, 9].find(
              (g) => !occupiedGpios.has(g) && g !== freeDigital,
            ) ?? 16;

      const freeEchoPin =
        [17, 18, 19, 16, 15, 13, 12, 20, 21, 22, 6, 7, 8, 9].find(
          (g) => !occupiedGpios.has(g) && g !== freeDigital && g !== freeMonitorPin,
        ) ?? 17;

      const plan = buildApplianceRetrofitPlan(
        item,
        nextCtrl,
        nextMon,
        freeDigital,
        freeMonitorPin,
        (prefix) => `${prefix}_${makeInlineId()}`,
        freeEchoPin,
      );

      setRetrofitControl(nextCtrl);
      setRetrofitMonitor(nextMon);
      setRecipeAppliedNote(null);

      const primary = plan.controlChannel ?? plan.monitorChannel;
      if (primary) {
        setName(primary.name);
        setHardwareLabel(primary.hardwareLabel);
        setKind(primary.kind);
        setPins(primary.pins);
        setConfig((prev) => ({
          ...primary.config,
          handshake_steps: prev.handshake_steps ?? primary.config.handshake_steps,
          handshake_serial: prev.handshake_serial ?? primary.config.handshake_serial,
          spi_slave: prev.spi_slave ?? primary.config.spi_slave,
        }));
        setInlineComponents(primary.inlineComponents);
      }
      if (plan.monitorChannel) {
        setMonitorGpio(plan.monitorChannel.pins[0]?.gpio ?? freeMonitorPin);
        if (plan.monitorChannel.pins[1]) {
          setMonitorEchoGpio(plan.monitorChannel.pins[1].gpio);
        }
        setMonitorName(plan.monitorChannel.name);
      }
      setWiringHint(plan.wiringSummary);
      setFormulaHint(plan.formulaSummary);
    },
    [occupiedGpios, validGpios],
  );

  // Debounce Step 1 catalog search
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 180);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadPickCatalog = useCallback(
    async (offset: number, append: boolean) => {
      const id = ++pickReqRef.current;
      setPickLoading(true);
      try {
        const res = await api.listCatalog({
          q: debouncedSearch || undefined,
          category: pickCategory,
          inline_only: pickInlineOnly,
          ready_only: pickReadyOnly,
          hide_bare_ic: pickHideBareIc,
          limit: 36,
          offset,
        });
        if (id !== pickReqRef.current) return;
        setPickItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setPickTotal(res.total);
        setPickCatalogTotal(res.total_catalog_count);
        setPickCategories(res.categories);
      } catch {
        // fallback silently to existing items
      } finally {
        if (id === pickReqRef.current) setPickLoading(false);
      }
    },
    [debouncedSearch, pickCategory, pickInlineOnly, pickReadyOnly, pickHideBareIc],
  );

  useEffect(() => {
    if (step === 'pick') {
      loadPickCatalog(0, false);
    }
  }, [step, loadPickCatalog]);

  // Fetch catalog item details on demand if editing a part not on page 1
  useEffect(() => {
    if (editingComponent?.catalog_id && !selectedCatalog) {
      api
        .getCatalogItem(editingComponent.catalog_id)
        .then((item) => setSelectedCatalog(item))
        .catch(() => {});
    }
  }, [editingComponent?.catalog_id, selectedCatalog]);

  useEffect(() => {
    if (selectedCatalog && editingComponent) {
      setWiringHint(selectedCatalog.wiring_notes);
      setFormulaHint(selectedCatalog.formula_description);
      const bp = getBundledBusProfile(selectedCatalog);
      if (bp && !busSelection) {
        const matchedIface =
          bp.interfaces.find((o) => o.protocol === editingComponent.config.bus_protocol)?.id ??
          bp.defaultInterface;
        const channels =
          editingComponent.config.bus_channels && editingComponent.config.bus_channels.length > 0
            ? editingComponent.config.bus_channels
            : buildDefaultChannelsForInterface(bp, matchedIface);
        setBusSelection({ interfaceId: matchedIface, channels });
      }
    }
  }, [selectedCatalog, editingComponent, busSelection]);

  // Load curated Pico 3.3V interfacing circuit recipes when configuring a component
  useEffect(() => {
    if (step !== 'configure' || recipes.length > 0) return;
    let active = true;
    api
      .listInterfacingRecipes()
      .then((res) => {
        if (!active) return;
        setRecipes(res.recipes);
        if (res.recipes.length > 0) {
          const suggested = suggestRecipeId(selectedCatalog);
          setSelectedRecipeId((prev) =>
            prev || (suggested && res.recipes.some((r) => r.id === suggested) ? suggested : res.recipes[0].id),
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [step, recipes.length, selectedCatalog]);

  // Inline basic parts search (Step 2)
  useEffect(() => {
    if (!inlinePickerOpen) return;
    let active = true;
    const t = window.setTimeout(async () => {
      setInlineLoading(true);
      try {
        const res = await api.listCatalog({
          q: inlineSearch.trim() || undefined,
          inline_only: true,
          limit: 16,
          offset: 0,
        });
        if (active) setInlineMatches(res.items);
      } catch {
        // ignore
      } finally {
        if (active) setInlineLoading(false);
      }
    }, 160);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [inlinePickerOpen, inlineSearch]);

  const chooseCatalogItem = useCallback(
    async (item: CatalogHardware) => {
      setError(null);
      setSelectedCatalog(item);
      try {
        const rec = await api.recommendHardware(item.id, device.id);
        if (!editingComponent && getBundledBusProfile(item)) {
          const defBus =
            consumePendingBundledBusSelection(item.id) ?? getDefaultBundledBusSelection(item);
          if (defBus) {
            applyBundledBusSelection(item, defBus);
            const suggested = suggestRecipeId(item);
            if (suggested) setSelectedRecipeId(suggested);
            setTestResult(null);
            setSecondaryUnit('');
            setStep('configure');
            return;
          }
        }
        if (!editingComponent && supportsDualPathRetrofit(item)) {
          const defSel =
            consumePendingRetrofitSelection(item.id) ?? getDefaultRetrofitSelection(item);
          const recDigital = rec.recommended_pins.find(
            (p) => p.mode !== 'adc' && p.mode !== 'adc_ac_rms',
          )?.gpio;
          const recAdc = rec.recommended_pins.find(
            (p) => p.mode === 'adc' || p.mode === 'adc_ac_rms',
          )?.gpio;
          applyRetrofitSelection(item, defSel.control, defSel.monitor, recDigital, recAdc);
          const suggested = suggestRecipeId(item);
          if (suggested) setSelectedRecipeId(suggested);
          setTestResult(null);
          setSecondaryUnit('');
          setStep('configure');
          return;
        }
        setName(item.name.split('—')[0].split('(')[0].trim());
        setHardwareLabel(item.name);
        setKind(item.kind);
        setPins(rec.recommended_pins);
        setConfig({ ...item.default_config });
        if (item.default_config.calibration?.type === 'polynomial') {
          setPolyText(item.default_config.calibration.coeffs.join(', '));
        }
        // Auto-populate recommended inline resistors/caps/diodes and resolve their target GPIO
        const defaults = (item.default_inline_components ?? []).map((inl) => {
          const matchedPin = inl.pin_role
            ? rec.recommended_pins.find((p) => p.role === inl.pin_role)
            : undefined;
          return {
            ...inl,
            id: makeInlineId(),
            gpio: matchedPin ? matchedPin.gpio : inl.gpio ?? null,
          };
        });
        setInlineComponents(defaults);
        setRecipeAppliedNote(null);
        const suggested = suggestRecipeId(item);
        if (suggested) setSelectedRecipeId(suggested);
        setTestResult(null);
        setSecondaryUnit(item.secondary_unit ?? '');
        setWiringHint(item.wiring_notes);
        setFormulaHint(item.formula_description);
        setStep('configure');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to fetch pin recommendations');
      }
    },
    [device.id, editingComponent, applyRetrofitSelection, applyBundledBusSelection],
  );

  // Auto-select item if wizard was launched directly from a Catalog card
  const preselectRanRef = useRef(false);
  useEffect(() => {
    if (preselectCatalogItem && !editingComponent && !preselectRanRef.current) {
      preselectRanRef.current = true;
      void chooseCatalogItem(preselectCatalogItem);
    }
  }, [preselectCatalogItem, editingComponent, chooseCatalogItem]);

  const chooseCustom = () => {
    setSelectedCatalog(null);
    setName('Custom Module');
    setHardwareLabel('Custom Hardware');
    setKind('digital_input');
    const freeGpio = validGpios.find((g) => !occupiedGpios.has(g)) ?? 2;
    setPins([{ role: 'signal', gpio: freeGpio, mode: 'digital_in' }]);
    setInlineComponents([]);
    setConfig({
      unit: 'state',
      scale: 1.0,
      offset: 0.0,
      min_value: 0,
      max_value: 1,
      pwm_freq_hz: null,
      poll_interval_ms: 2000,
      invert: false,
    });
    setSecondaryUnit('');
    setWiringHint('Manually bind any available GPIO pins, scale factors, and inline passive parts.');
    setFormulaHint('scaled = (raw × scale) + offset');
    setStep('configure');
  };

  const updatePin = (idx: number, patch: Partial<PinBinding>) => {
    setPins((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  const addPinRow = () => {
    const usedHere = new Set(pins.map((p) => p.gpio));
    const nextGpio = boardValidGpios.find((g) => !occupiedGpios.has(g) && !usedHere.has(g)) ?? boardValidGpios[0] ?? 2;
    setPins((prev) => [...prev, { role: `pin_${prev.length + 1}`, gpio: nextGpio, mode: 'digital_out' }]);
  };

  const ensureHandshakePins = (
    reqs: Array<{ role: string; mode: string; pull?: PinBinding['pull']; preferredGpio?: number }>,
  ) => {
    setPins((prev) => {
      const next = [...prev];
      const usedHere = new Set(next.map((p) => p.gpio));
      for (const req of reqs) {
        const existingIdx = next.findIndex((p) => p.role === req.role || (req.mode.startsWith('spi_') && p.mode === req.mode));
        if (existingIdx >= 0) {
          if (
            req.preferredGpio != null &&
            boardValidGpios.includes(req.preferredGpio) &&
            !occupiedGpios.has(req.preferredGpio)
          ) {
            usedHere.delete(next[existingIdx].gpio);
            next[existingIdx] = { ...next[existingIdx], gpio: req.preferredGpio };
            usedHere.add(req.preferredGpio);
          }
          continue;
        }
        const isAdc = req.mode === 'adc' || req.mode === 'adc_ac_rms' || req.mode === 'adc_4_20ma';
        const pool = isAdc && boardAdcGpios.length > 0 ? boardAdcGpios : boardValidGpios;
        const prefOk =
          req.preferredGpio != null &&
          pool.includes(req.preferredGpio) &&
          !occupiedGpios.has(req.preferredGpio) &&
          !usedHere.has(req.preferredGpio);
        const freeGpio = prefOk
          ? (req.preferredGpio as number)
          : pool.find((g) => !occupiedGpios.has(g) && !usedHere.has(g)) ??
            pool.find((g) => !usedHere.has(g)) ??
            pool[0] ??
            2;
        usedHere.add(freeGpio);
        next.push({
          role: req.role,
          gpio: freeGpio,
          mode: req.mode,
          ...(req.pull ? { pull: req.pull } : {}),
        });
      }
      return next;
    });
  };

  const removePinRow = (idx: number) => {
    setPins((prev) => prev.filter((_, i) => i !== idx));
  };

  const addInlineFromPreset = (preset: Omit<InlineComponent, 'id' | 'gpio'>) => {
    const defaultGpio =
      preset.pin_role === 'power' ? null : pins[0]?.gpio ?? null;
    setInlineComponents((prev) => [
      ...prev,
      {
        ...preset,
        id: makeInlineId(),
        gpio: defaultGpio,
        pin_role: defaultGpio != null ? pins[0]?.role ?? preset.pin_role : preset.pin_role,
      },
    ]);
  };

  const addInlineFromCatalog = (part: CatalogHardware) => {
    const ptype = inferInlinePartType(part);
    const placement =
      ptype === 'capacitor'
        ? 'decoupling'
        : ptype === 'diode'
          ? 'flyback'
          : ptype === 'level_shifter'
            ? 'level_shift'
            : ptype === 'regulator' || ptype === 'fuse'
              ? 'power_rail'
              : 'inline_series';
    const attachGpio =
      placement === 'decoupling' || placement === 'power_rail' || placement === 'flyback'
        ? null
        : pins[0]?.gpio ?? null;
    setInlineComponents((prev) => [
      ...prev,
      {
        id: makeInlineId(),
        catalog_id: part.id,
        name: part.name,
        part_type: ptype,
        value: part.electrical_value || part.part_number,
        placement,
        gpio: attachGpio,
        pin_role: attachGpio != null ? pins[0]?.role ?? null : 'power',
        quantity: 1,
        notes: part.wiring_notes,
        purchase_url: part.purchase_url ?? null,
        vendor: part.vendor ?? null,
      },
    ]);
    setInlinePickerOpen(false);
    setInlineSearch('');
  };

  const addBlankInline = () => {
    setInlineComponents((prev) => [
      ...prev,
      {
        id: makeInlineId(),
        catalog_id: null,
        name: 'Inline Resistor',
        part_type: 'resistor',
        value: '1 kΩ',
        placement: 'inline_series',
        gpio: pins[0]?.gpio ?? null,
        pin_role: pins[0]?.role ?? null,
        quantity: 1,
        notes: '',
        purchase_url: null,
        vendor: null,
      },
    ]);
  };

  const updateInline = (id: string, patch: Partial<InlineComponent>) => {
    setInlineComponents((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const removeInline = (id: string) => {
    setInlineComponents((prev) => prev.filter((it) => it.id !== id));
  };

  const applyInterfacingRecipe = (recipe: InterfacingRecipe, mode: 'replace' | 'append') => {
    let effectivePins = pins;
    let switchedAdcRms = false;

    if (recipe.pin_mode_hint === 'adc_ac_rms' && pins.length > 0) {
      const targetIdx = (() => {
        const adcIdx = pins.findIndex((p) => p.mode === 'adc' || p.mode === 'adc_ac_rms');
        return adcIdx >= 0 ? adcIdx : 0;
      })();
      const freeAdc = [26, 27, 28].find((g) => !occupiedGpios.has(g)) ?? 26;
      effectivePins = pins.map((p, i) => {
        if (i !== targetIdx) return p;
        const nextGpio = [26, 27, 28].includes(p.gpio) ? p.gpio : freeAdc;
        if (p.mode !== 'adc_ac_rms' || p.gpio !== nextGpio) switchedAdcRms = true;
        return { ...p, mode: 'adc_ac_rms', gpio: nextGpio };
      });
      setPins(effectivePins);
    } else if (recipe.pin_mode_hint === 'ultrasonic_1pin' && pins.length > 0) {
      effectivePins = pins.map((p, i) => (i === 0 ? { ...p, mode: 'ultrasonic_1pin' } : p));
      setPins(effectivePins);
    }

    const mapped: InlineComponent[] = recipe.components.map((rc) => {
      if (rc.pin_role === 'power') {
        return { ...rc, id: makeInlineId(), gpio: null, pin_role: 'power' };
      }
      const matchedPin =
        (rc.pin_role ? effectivePins.find((p) => p.role === rc.pin_role) : undefined) ??
        (rc.pin_role === 'adc'
          ? effectivePins.find((p) => p.mode === 'adc' || p.mode === 'adc_ac_rms')
          : undefined) ??
        effectivePins[0];
      return {
        ...rc,
        id: makeInlineId(),
        gpio: matchedPin ? matchedPin.gpio : null,
        pin_role: matchedPin ? matchedPin.role : rc.pin_role ?? null,
      };
    });

    setInlineComponents((prev) => (mode === 'replace' ? mapped : [...prev, ...mapped]));
    setRecipeAppliedNote(
      `${mode === 'replace' ? 'Applied' : 'Appended'} "${recipe.name}" (${mapped.length} part${mapped.length === 1 ? '' : 's'}${switchedAdcRms ? ', switched pin to adc_ac_rms' : ''}).`,
    );
  };

  const selectedRecipe = recipes.find((r) => r.id === selectedRecipeId) ?? recipes[0] ?? null;
  const recipeCategories = Array.from(new Set(recipes.map((r) => r.category)));

  const applyUnitPreset = (target: 'F' | 'C') => {
    if (selectedCatalog?.id === 'tmp36_temp') {
      if (target === 'F') {
        setConfig((c) => ({ ...c, unit: '°F', scale: 180.0, offset: -58.0 }));
      } else {
        setConfig((c) => ({ ...c, unit: '°C', scale: 100.0, offset: -50.0 }));
      }
    } else if (target === 'F') {
      setConfig((c) => ({ ...c, unit: '°F', scale: 1.8, offset: 32.0 }));
    } else {
      setConfig((c) => ({ ...c, unit: '°C', scale: 1.0, offset: 0.0 }));
    }
  };

  const calMode = config.calibration?.type ?? 'linear';

  const setCalibrationMode = (mode: 'linear' | 'polynomial' | 'lookup_table' | 'steinhart_hart') => {
    setTestResult(null);
    if (mode === 'linear') {
      setConfig((c) => ({ ...c, calibration: null }));
    } else if (mode === 'polynomial') {
      const coeffs = polyText
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => !Number.isNaN(n));
      setConfig((c) => ({
        ...c,
        calibration: { type: 'polynomial', coeffs: coeffs.length ? coeffs : [0, 1, 0] },
      }));
    } else if (mode === 'lookup_table') {
      setConfig((c) => ({
        ...c,
        calibration: {
          type: 'lookup_table',
          points: [
            [0.0, 0.0],
            [1.65, 50.0],
            [3.3, 100.0],
          ],
        },
      }));
    } else {
      setConfig((c) => ({
        ...c,
        unit: '°F',
        calibration: {
          type: 'steinhart_hart',
          a: 0.001129148,
          b: 0.000234125,
          c: 0.0000000876741,
          r_series_ohms: 10000,
          v_ref: 3.3,
          output_fahrenheit: true,
        },
      }));
    }
  };

  const handleTestCalibration = async () => {
    const rawNum = Number(testRaw);
    if (Number.isNaN(rawNum)) return;
    try {
      const res = await api.previewCalibration(rawNum, config);
      setTestResult(`raw ${res.raw_value} → ${res.calibrated_value} ${res.unit}`);
    } catch (e) {
      setTestResult(e instanceof Error ? e.message : 'Preview error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !hardwareLabel.trim()) {
      setError('Please enter a purpose name and hardware label.');
      return;
    }
    if (pins.length === 0 && kind !== 'passive_component') {
      setError('Assign at least one GPIO pin (or choose Passive / Supporting Component for power-rail parts).');
      return;
    }
    setSaving(true);
    try {
      const cleanedInline = inlineComponents
        .filter((it) => it.name.trim().length > 0)
        .map((it) => ({
          ...it,
          name: it.name.trim(),
          value: it.value.trim(),
          notes: it.notes.trim(),
          quantity: Math.max(1, Number(it.quantity) || 1),
        }));

      const hasCompanionMonitor = Boolean(
        isDualPathAppliance &&
          liveRetrofitPlan?.controlChannel &&
          liveRetrofitPlan?.monitorChannel,
      );
      if (hasCompanionMonitor) {
        if (pins.some((p) => p.gpio === monitorGpio)) {
          setError(`Monitoring pin GP${monitorGpio} conflicts with your Start Control pin — choose a different free GPIO.`);
          setSaving(false);
          return;
        }
        if (occupiedGpios.has(monitorGpio)) {
          setError(`Monitoring pin GP${monitorGpio} is already used by ${occupiedGpios.get(monitorGpio)} — choose a free GPIO.`);
          setSaving(false);
          return;
        }
      }

      const payload = {
        catalog_id: selectedCatalog?.id ?? editingComponent?.catalog_id ?? null,
        name: name.trim(),
        hardware_label: hardwareLabel.trim(),
        kind,
        pins,
        config,
        secondary_unit: secondaryUnit.trim() ? secondaryUnit.trim() : null,
        inline_components: cleanedInline,
      };
      let updated = editingComponent
        ? await api.updateComponent(device.id, editingComponent.id, payload)
        : await api.addComponent(device.id, payload);

      if (hasCompanionMonitor && liveRetrofitPlan?.monitorChannel) {
        const mon = liveRetrofitPlan.monitorChannel;
        const isDual = isMonitorDualPinOption(retrofitMonitor);
        const monPins: PinBinding[] = isDual
          ? [
              { role: 'trig', gpio: monitorGpio, mode: 'digital_out' },
              { role: 'echo', gpio: monitorEchoGpio, mode: 'ultrasonic_echo' },
            ]
          : [
              {
                role: mon.pins[0]?.mode === 'digital_in' ? 'signal' : 'adc',
                gpio: monitorGpio,
                mode: mon.pins[0]?.mode ?? 'adc',
              },
            ];
        const monCatalogId =
          retrofitMonitor === 'optical_led'
            ? 'appliance_optical_led_sensor'
            : retrofitMonitor === 'pcb_led_opto'
              ? 'appliance_optocoupler_button_tapper'
              : retrofitMonitor === 'acs712'
                ? 'acs712_20a_current'
                : retrofitMonitor === 'ultrasonic_level'
                  ? 'hcsr04_ultrasonic'
                  : retrofitMonitor === 'float_switch'
                    ? 'appliance_sump_pump_monitor'
                    : retrofitMonitor === 'reed_switch'
                      ? 'reed_switch_door'
                      : 'appliance_washer_dryer_monitor';
        const monPayload = {
          catalog_id: monCatalogId,
          name: (monitorName.trim() || mon.name).slice(0, 64),
          hardware_label: mon.hardwareLabel,
          kind: mon.kind,
          pins: monPins,
          config: mon.config,
          secondary_unit: null,
          inline_components: mon.inlineComponents.map((inl) => {
            const isEcho = inl.pin_role?.includes('echo');
            return {
              ...inl,
              id: makeInlineId(),
              gpio: inl.pin_role === 'power' ? null : isEcho ? monitorEchoGpio : monitorGpio,
              pin_role: inl.pin_role === 'power' ? 'power' : isEcho ? 'echo' : monPins[0].role,
            };
          }),
        };
        updated = await api.addComponent(device.id, monPayload);
      }
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Cpu size={17} color="#38bdf8" />
            {editingComponent
              ? `Edit Hardware on ${device.name}`
              : step === 'pick'
                ? `Add Hardware to ${device.name} (${pickCatalogTotal.toLocaleString()} Catalog Parts)`
                : `Configure ${hardwareLabel}`}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {step === 'pick' ? (
          <div className="modal-body">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: '1 1 260px', display: 'flex', alignItems: 'center' }}>
                <Search
                  size={14}
                  style={{ position: 'absolute', left: 10, color: 'var(--text-muted)', pointerEvents: 'none' }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 30, width: '100%' }}
                  placeholder="Search 13,900+ parts (Ninja, Coffee Maker, Keurig, Sonoff, L3G4200D, SCT-013, BME680)…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  autoFocus
                />
              </div>
              <select
                className="select"
                style={{ width: 220 }}
                value={pickCategory}
                onChange={(e) => setPickCategory(e.target.value)}
              >
                <option value="All">All Categories</option>
                {pickCategories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.count.toLocaleString()})
                  </option>
                ))}
              </select>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  cursor: 'pointer',
                  padding: '6px 9px',
                  borderRadius: 6,
                  border: `1px solid ${pickReadyOnly ? 'var(--emerald)' : 'var(--border)'}`,
                  background: pickReadyOnly ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-subtle)',
                  color: pickReadyOnly ? 'var(--emerald)' : undefined,
                }}
                title="Only show parts ready to run natively or via direct MCU GPIO/ADC/PWM"
              >
                <input
                  type="checkbox"
                  checked={pickReadyOnly}
                  onChange={(e) => setPickReadyOnly(e.target.checked)}
                  style={{ margin: 0 }}
                />
                Ready to Run
              </label>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  cursor: 'pointer',
                  padding: '6px 9px',
                  borderRadius: 6,
                  border: `1px solid ${pickHideBareIc ? 'var(--accent)' : 'var(--border)'}`,
                  background: pickHideBareIc ? 'rgba(56, 189, 248, 0.12)' : 'var(--bg-subtle)',
                }}
                title="Hide raw SMD/DIP KiCad ICs (uncheck to browse bare semiconductor chips)"
              >
                <input
                  type="checkbox"
                  checked={pickHideBareIc}
                  onChange={(e) => setPickHideBareIc(e.target.checked)}
                  style={{ margin: 0 }}
                />
                Hide Bare ICs
              </label>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  cursor: 'pointer',
                  padding: '6px 9px',
                  borderRadius: 6,
                  border: `1px solid ${pickInlineOnly ? 'var(--accent)' : 'var(--border)'}`,
                  background: pickInlineOnly ? 'rgba(56, 189, 248, 0.12)' : 'var(--bg-subtle)',
                }}
              >
                <input
                  type="checkbox"
                  checked={pickInlineOnly}
                  onChange={(e) => setPickInlineOnly(e.target.checked)}
                  style={{ margin: 0 }}
                />
                Basic Passives
              </label>
              <button className="btn" style={{ flexShrink: 0 }} onClick={chooseCustom}>
                Custom Pins
              </button>
            </div>

            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {pickLoading
                ? 'Searching catalog…'
                : `Showing ${pickItems.length.toLocaleString()} of ${pickTotal.toLocaleString()} matching parts`}
            </div>

            {error && <div className="callout error">{error}</div>}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))',
                gap: 10,
              }}
            >
              {pickItems.map((item) => {
                const reqCompanions = item.companion_hardware.filter((c) => c.required).length;
                const defInline = item.default_inline_components?.length ?? 0;
                return (
                  <div
                    key={item.id}
                    className="catalog-card selectable"
                    onClick={() => chooseCatalogItem(item)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ fontSize: 13.5 }}>{item.name}</strong>
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          {item.part_number} · {item.source ?? 'Curated'} · {item.supply_voltage}
                        </div>
                      </div>
                      <span className="tag" style={{ fontSize: 10 }}>{item.category}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                      {item.description}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' }}>
                      <span className="mono" style={{ fontSize: 11, color: '#7dd3fc' }}>
                        {item.pin_requirements.length > 0
                          ? `Pins: ${item.pin_requirements.map((r) => `GP${r.recommended_gpio} (${r.role})`).join(', ')}`
                          : 'Inline / Power-Rail Part'}
                      </span>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {item.verification === 'verified' && (
                          <span className="tag" style={{ fontSize: 9.5, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                            ✓ Verified
                          </span>
                        )}
                        {item.verification === 'inferred' && (
                          <span className="tag" style={{ fontSize: 9.5, color: 'var(--amber-text)', borderColor: 'var(--amber)' }}>
                            Verify Silkscreen
                          </span>
                        )}
                        {item.driver_support === 'native' && (
                          <span className="tag" style={{ fontSize: 9.5, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                            Native Driver
                          </span>
                        )}
                        {item.driver_support === 'wiring_only' && (
                          <span className="tag" style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                            Wiring Only
                          </span>
                        )}
                        {item.form_factor === 'bare_ic' && (
                          <span className="tag" style={{ fontSize: 9.5, color: 'var(--amber-text)', borderColor: 'var(--amber)' }}>
                            Bare IC
                          </span>
                        )}
                        {item.form_factor === 'appliance' && (
                          <span className="tag" style={{ fontSize: 9.5, color: '#38bdf8', borderColor: '#38bdf8' }}>
                            Appliance / PCB
                          </span>
                        )}
                        {defInline > 0 && (
                          <span className="badge-optional">+{defInline} inline</span>
                        )}
                        {reqCompanions > 0 && (
                          <span className="badge-required">
                            +{reqCompanions} req. board{reqCompanions > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {pickItems.length < pickTotal && (
              <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={pickLoading}
                  onClick={() => loadPickCatalog(pickItems.length, true)}
                >
                  {pickLoading
                    ? 'Loading…'
                    : `Load More (${(pickTotal - pickItems.length).toLocaleString()} more)`}
                </button>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <div className="modal-body">
              {selectedCatalog && (
                <>
                  <div className="callout">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                        <Sparkles size={14} color="#38bdf8" />
                        {selectedCatalog.name} ({selectedCatalog.part_number})
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {selectedCatalog.datasheet_url && (
                          <a
                            href={selectedCatalog.datasheet_url}
                            target="_blank"
                            rel="noreferrer"
                            className="buy-link"
                          >
                            <FileText size={11} /> Datasheet
                          </a>
                        )}
                        {selectedCatalog.purchase_url && (
                          <a
                            href={selectedCatalog.purchase_url}
                            target="_blank"
                            rel="noreferrer"
                            className="buy-link"
                          >
                            Buy on {selectedCatalog.vendor ?? 'Store'} <ExternalLink size={11} />
                          </a>
                        )}
                      </div>
                    </div>
                    <div style={{ fontSize: 11.5, color: '#bae6fd', marginBottom: 4 }}>
                      <strong>Power:</strong> {selectedCatalog.supply_voltage}
                      {selectedCatalog.i2c_addresses?.length
                        ? ` · I2C: ${selectedCatalog.i2c_addresses.join(', ')}`
                        : ''}
                    </div>
                    <div>
                      {liveBundledBusPlan
                        ? liveBundledBusPlan.wiringNote
                        : liveRetrofitPlan
                          ? liveRetrofitPlan.wiringSummary
                          : wiringHint}
                    </div>
                    {(liveBundledBusPlan
                      ? liveBundledBusPlan.formulaHint
                      : liveRetrofitPlan
                        ? liveRetrofitPlan.formulaSummary
                        : formulaHint) && (
                      <div className="mono" style={{ marginTop: 6, fontSize: 11.5, color: '#7dd3fc' }}>
                        {liveBundledBusPlan
                          ? liveBundledBusPlan.formulaHint
                          : liveRetrofitPlan
                            ? liveRetrofitPlan.formulaSummary
                            : `Calibration: ${formulaHint}`}
                      </div>
                    )}
                  </div>

                  {isBundledBus && busSelection && (
                    <BundledBusConfigurator
                      item={selectedCatalog}
                      selection={busSelection}
                      allowAddressEdit={true}
                      onChange={(nextSel) => {
                        const ifaceChanged = nextSel.interfaceId !== busSelection.interfaceId;
                        if (ifaceChanged) {
                          applyBundledBusSelection(selectedCatalog, nextSel, Boolean(editingComponent));
                        } else {
                          setBusSelection(nextSel);
                          const plan = buildBundledBusPlan(selectedCatalog, nextSel);
                          if (plan) {
                            setConfig((c) => ({
                              ...c,
                              unit: plan.config.unit,
                              bus_protocol: plan.protocol,
                              bus_channels: nextSel.channels,
                            }));
                            setWiringHint(plan.wiringNote);
                            setFormulaHint(plan.formulaHint);
                          }
                        }
                      }}
                    />
                  )}

                  {isDualPathAppliance && (
                    <ApplianceOptionGroups
                      item={selectedCatalog}
                      control={retrofitControl}
                      monitor={retrofitMonitor}
                      controlGpio={retrofitControl !== 'none' ? (pins[0]?.gpio ?? 14) : 14}
                      monitorGpio={
                        retrofitControl === 'none' && retrofitMonitor !== 'none'
                          ? (pins[0]?.gpio ?? monitorGpio)
                          : monitorGpio
                      }
                      onChangeControl={(nextCtrl) =>
                        applyRetrofitSelection(
                          selectedCatalog,
                          nextCtrl,
                          retrofitMonitor,
                          retrofitControl !== 'none' ? pins[0]?.gpio : undefined,
                          monitorGpio,
                        )
                      }
                      onChangeMonitor={(nextMon) =>
                        applyRetrofitSelection(
                          selectedCatalog,
                          retrofitControl,
                          nextMon,
                          retrofitControl !== 'none' ? pins[0]?.gpio : undefined,
                          monitorGpio,
                        )
                      }
                    />
                  )}

                  {(selectedCatalog.verification === 'inferred' ||
                    selectedCatalog.form_factor === 'bare_ic' ||
                    selectedCatalog.driver_support === 'wiring_only') && (
                    <div className="callout warning" style={{ fontSize: 11.5, padding: '8px 10px' }}>
                      {selectedCatalog.verification === 'inferred' && (
                        selectedCatalog.form_factor === 'appliance' ? (
                          <div>
                            <strong>Multimeter Verification Recommended (Option A):</strong> Appliance manufacturers
                            do not publish internal PCB schematics. If opening the front panel for Option A (PC817),
                            unplug first and verify Start/Brew button polarity with a multimeter — or pick{' '}
                            <strong>Option B (SG90 Servo Pusher)</strong> above for zero-opening control!
                          </div>
                        ) : (
                          <div>
                            <strong>Silkscreen Check Recommended:</strong> This entry was indexed from a vendor listing
                            without a machine-readable schematic pinout — confirm pin labels against your physical board
                            or datasheet before powering on.
                          </div>
                        )
                      )}
                      {selectedCatalog.form_factor === 'bare_ic' && (
                        <div>
                          <strong>Bare Semiconductor IC:</strong> This KiCad entry is a raw IC package rather than a
                          wired breakout board — verify you have a breakout PCB, pull-ups, and 100 nF decoupling.
                        </div>
                      )}
                      {selectedCatalog.driver_support === 'wiring_only' && (
                        <div>
                          <strong>Wiring Guide Mode:</strong> A dedicated firmware driver isn't bundled for this bus
                          chip yet — MCUHive will still probe I2C ACK live on your {boardProfile.short_name} so you can verify your wiring!
                        </div>
                      )}
                    </div>
                  )}

                  {(() => {
                    const effectiveGuide = liveBundledBusPlan
                      ? liveBundledBusPlan.pinGuide
                      : liveRetrofitPlan
                        ? liveRetrofitPlan.combinedPinGuide
                        : selectedCatalog.pin_guide;
                    const effectiveActivePins: PinBinding[] =
                      liveRetrofitPlan &&
                      liveRetrofitPlan.controlChannel &&
                      liveRetrofitPlan.monitorChannel
                        ? [
                            ...pins,
                            ...liveRetrofitPlan.monitorChannel.pins.map((mp, idx) => ({
                              ...mp,
                              gpio: idx === 0 ? monitorGpio : monitorEchoGpio,
                            })),
                          ]
                        : pins;
                    const effectiveInline = liveBundledBusPlan
                      ? liveBundledBusPlan.inlineComponents
                      : liveRetrofitPlan
                        ? liveRetrofitPlan.combinedInline
                        : inlineComponents;
                    if (!effectiveGuide || effectiveGuide.length === 0) return null;
                    return (
                      <>
                        <VisualWiringDiagram
                          title={selectedCatalog.name}
                          pinGuide={effectiveGuide}
                          activePins={effectiveActivePins}
                          inlineComponents={effectiveInline}
                          retrofitPlan={liveRetrofitPlan}
                          bundledBusPlan={liveBundledBusPlan}
                          handshakeSteps={config.handshake_steps}
                          spiSlave={config.spi_slave}
                          supplyVoltage={selectedCatalog.supply_voltage}
                          imageUrl={selectedCatalog.image_url}
                          datasheetUrl={selectedCatalog.datasheet_url}
                          boardType={device.board_type}
                          onInspectCatalogPart={onInspectCatalogPart}
                        />
                        <PinWiringGuide
                          guide={effectiveGuide}
                          activePins={effectiveActivePins}
                          boardType={device.board_type}
                          defaultOpen={true}
                          title={
                            liveBundledBusPlan
                              ? `Live Single-Bus Pin Guide (${liveBundledBusPlan.enabledChannels.length} Channels on 1 Shared Line)`
                              : liveRetrofitPlan
                                ? 'Live Pin-by-Pin Wiring Guide (Updates with Your Selected Options Above)'
                                : `Pin-by-Pin Wiring Guide (Live ${boardProfile.short_name} Pins, Straps & External Connections)`
                          }
                        />
                      </>
                    );
                  })()}

                  {(() => {
                    const effectiveParts = liveBundledBusPlan
                      ? liveBundledBusPlan.parts
                      : liveRetrofitPlan
                        ? liveRetrofitPlan.combinedParts
                        : selectedCatalog.companion_hardware;
                    if (!effectiveParts || effectiveParts.length === 0) return null;
                    return (
                      <div className="companion-box">
                        <div className="companion-header">
                          <Layers size={12} />
                          {liveRetrofitPlan
                            ? `Parts & Modules Needed for Your Selected Options (${effectiveParts.length})`
                            : 'Required & Recommended Secondary Boards / Power'}
                        </div>
                        {effectiveParts.map((sub, i) => (
                          <div className="companion-item" key={`${sub.name}-${i}`}>
                            <div className="companion-item-top">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span className={sub.required ? 'badge-required' : 'badge-optional'}>
                                  {sub.required ? 'Required' : 'Optional'}
                                </span>
                                <strong style={{ fontSize: 12 }}>{sub.name}</strong>
                                <span className="tag" style={{ fontSize: 10 }}>{sub.role}</span>
                              </div>
                              {sub.purchase_url && (
                                <a
                                  href={sub.purchase_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="buy-link"
                                >
                                  Buy ({sub.vendor ?? 'Store'}) <ExternalLink size={11} />
                                </a>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                              {sub.connection}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </>
              )}

              {error && <div className="callout error">{error}</div>}

              {liveRetrofitPlan?.controlChannel && liveRetrofitPlan?.monitorChannel && (
                <div
                  style={{
                    border: '1px solid rgba(16, 185, 129, 0.45)',
                    background: 'rgba(16, 185, 129, 0.06)',
                    borderRadius: 'var(--radius-md)',
                    padding: 11,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.2, fontWeight: 700, color: 'var(--emerald)' }}>
                      <Eye size={13} />
                      Channel 2 — Cycle Monitoring Sensor (Added Automatically Alongside Control)
                    </span>
                    <span className="tag mono" style={{ fontSize: 10, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                      {liveRetrofitPlan.monitorChannel.pins[0]?.mode} · {liveRetrofitPlan.monitorChannel.config.unit}
                    </span>
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label>Monitoring Channel Label</label>
                      <input
                        className="input"
                        value={monitorName}
                        onChange={(e) => setMonitorName(e.target.value)}
                        placeholder={liveRetrofitPlan.monitorChannel.name}
                      />
                    </div>
                    <div className="field">
                      <label>
                        {isMonitorAdcOption(retrofitMonitor)
                          ? 'Monitoring ADC Pin (GP26–GP28)'
                          : isMonitorDualPinOption(retrofitMonitor)
                            ? 'Ultrasonic TRIG Pin'
                            : 'Monitoring Digital GPIO Pin'}
                      </label>
                      <select
                        className="select mono"
                        value={monitorGpio}
                        onChange={(e) => setMonitorGpio(Number(e.target.value))}
                      >
                        {(isMonitorAdcOption(retrofitMonitor) ? boardAdcGpios : boardValidGpios).map((g) => {
                          const busy =
                            occupiedGpios.get(g) ?? (pins.some((p) => p.gpio === g) ? 'Channel 1' : undefined);
                          return (
                            <option key={g} value={g}>
                              GP{g}
                              {g >= 26 && g <= 28 ? ` (ADC${g - 26})` : ''}
                              {busy ? ` — busy (${busy})` : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    {isMonitorDualPinOption(retrofitMonitor) && (
                      <div className="field">
                        <label>Ultrasonic ECHO Pin (via 2.2 kΩ / 3.3 kΩ Divider)</label>
                        <select
                          className="select mono"
                          value={monitorEchoGpio}
                          onChange={(e) => setMonitorEchoGpio(Number(e.target.value))}
                        >
                          {boardValidGpios.map((g) => {
                            const busy =
                              occupiedGpios.get(g) ??
                              (pins.some((p) => p.gpio === g)
                                ? 'Channel 1'
                                : g === monitorGpio
                                  ? 'TRIG'
                                  : undefined);
                            return (
                              <option key={g} value={g}>
                                GP{g}
                                {busy ? ` — busy (${busy})` : ''}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Auto-included inline parts:</span>
                    {liveRetrofitPlan.monitorChannel.inlineComponents.map((inl) => (
                      <span
                        key={inl.id}
                        className="tag mono"
                        style={{ fontSize: 10.5, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}
                        title={inl.notes}
                      >
                        {inl.quantity > 1 ? `${inl.quantity}× ` : ''}
                        {inl.value || inl.name}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="form-grid">
                <div className="field">
                  <label>Purpose Label (shown on UI card)</label>
                  <input
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., Rack Exhaust Fan"
                    required
                  />
                </div>
                <div className="field">
                  <label>Hardware Model (shown in pin dropdown)</label>
                  <input
                    className="input"
                    value={hardwareLabel}
                    onChange={(e) => setHardwareLabel(e.target.value)}
                    placeholder="e.g., Noctua NF-P12 redux-1700 PWM"
                    required
                  />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Control / Readback Type</label>
                  <select
                    className="select"
                    value={kind}
                    onChange={(e) => setKind(e.target.value as ComponentKind)}
                  >
                    <option value="fan_controller">Fan Controller (Slider + RPM)</option>
                    <option value="temperature_sensor">Temperature Sensor (Readback)</option>
                    <option value="relay_switch">Relay / Power Switch (On/Off)</option>
                    <option value="pwm_output">PWM Output / Dimmer (Slider)</option>
                    <option value="analog_sensor">Analog Sensor (ADC Readback)</option>
                    <option value="digital_input">Digital Input (Open/Closed)</option>
                    <option value="status_led">Status LED (On/Off)</option>
                    <option value="passive_component">Passive / Supporting Electronic Component</option>
                  </select>
                </div>
                <div className="field">
                  <label>Display Unit</label>
                  {isBundledBus && liveBundledBusPlan ? (
                    <div
                      className="mono"
                      style={{
                        padding: '7px 10px',
                        borderRadius: 6,
                        border: '1px solid rgba(16, 185, 129, 0.45)',
                        background: 'rgba(16, 185, 129, 0.08)',
                        fontSize: 11.2,
                        color: '#a7f3d0',
                      }}
                    >
                      Address-mapped per channel ({liveBundledBusPlan.enabledChannels.length} units above)
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="input mono"
                        value={config.unit}
                        onChange={(e) => setConfig((c) => ({ ...c, unit: e.target.value }))}
                        placeholder="°F, °C, %, V"
                      />
                      {kind === 'temperature_sensor' && (
                        <>
                          <button
                            type="button"
                            className={`btn btn-sm ${config.unit === '°F' ? 'btn-primary' : ''}`}
                            onClick={() => applyUnitPreset('F')}
                          >
                            °F
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${config.unit === '°C' ? 'btn-primary' : ''}`}
                            onClick={() => applyUnitPreset('C')}
                          >
                            °C
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {kind !== 'passive_component' && (
                <div className="field">
                  <label>Telemetry Poll Interval (ms) — synced live to {boardProfile.short_name}</label>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      type="number"
                      min={200}
                      max={60000}
                      step={100}
                      className="input mono"
                      style={{ width: 110 }}
                      value={config.poll_interval_ms ?? 2000}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          poll_interval_ms: Math.max(200, Math.min(60000, Number(e.target.value) || 2000)),
                        }))
                      }
                    />
                    {[250, 500, 1000, 2000, 5000].map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        className={`btn btn-sm ${config.poll_interval_ms === ms ? 'btn-primary' : ''}`}
                        onClick={() => setConfig((c) => ({ ...c, poll_interval_ms: ms }))}
                      >
                        {ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(kind === 'relay_switch' || kind === 'status_led' || kind === 'pwm_output') && (
                <div className="form-grid">
                  <div className="field">
                    <label>
                      Momentary Button-Tap Pulse (ms) — 0 = latched ON/OFF; &gt;0 auto-releases on {boardProfile.short_name}
                    </label>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        step={50}
                        className="input mono"
                        style={{ width: 96 }}
                        value={config.pulse_ms ?? 0}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(10000, Number(e.target.value) || 0));
                          setConfig((c) => ({ ...c, pulse_ms: v > 0 ? v : null }));
                        }}
                      />
                      {[
                        { label: 'Latched', ms: 0 },
                        { label: 'Tap 350ms', ms: 350 },
                        { label: 'Servo 600ms', ms: 600 },
                        { label: 'Hold 1.5s', ms: 1500 },
                      ].map((p) => (
                        <button
                          key={p.ms}
                          type="button"
                          className={`btn btn-sm ${(config.pulse_ms ?? 0) === p.ms ? 'btn-primary' : ''}`}
                          onClick={() => setConfig((c) => ({ ...c, pulse_ms: p.ms > 0 ? p.ms : null }))}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {kind === 'pwm_output' && (
                    <div className="field">
                      <label>PWM Frequency (Hz) — 50 Hz activates native SG90/MG90S servo mode</label>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <input
                          type="number"
                          min={50}
                          max={50000}
                          step={50}
                          className="input mono"
                          style={{ width: 104 }}
                          value={config.pwm_freq_hz ?? 1000}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, pwm_freq_hz: Number(e.target.value) || 1000 }))
                          }
                        />
                        {[
                          { label: '50 Hz (Servo)', hz: 50 },
                          { label: '1 kHz (LED)', hz: 1000 },
                          { label: '25 kHz (Fan)', hz: 25000 },
                        ].map((f) => (
                          <button
                            key={f.hz}
                            type="button"
                            className={`btn btn-sm ${config.pwm_freq_hz === f.hz ? 'btn-primary' : ''}`}
                            onClick={() => setConfig((c) => ({ ...c, pwm_freq_hz: f.hz }))}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Pin Mapping Section */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                    GPIO Pin Assignments
                  </label>
                  <button type="button" className="btn btn-sm" onClick={addPinRow}>
                    <Plus size={12} /> Add Pin
                  </button>
                </div>

                {pins.length === 0 && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    No direct GPIO pins assigned (appropriate for standalone power-rail passives/regulators; click <strong>Add Pin</strong> if connected to a GPIO).
                  </div>
                )}

                {pins.map((p, idx) => {
                  const conflictOwner = occupiedGpios.get(p.gpio);
                  const adcOnly = p.mode === 'adc' || p.mode === 'adc_ac_rms' || p.mode === 'adc_4_20ma';
                  const allowed = adcOnly ? boardAdcGpios : boardValidGpios;

                  return (
                    <div
                      key={idx}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(80px, 1fr) 120px 145px 104px 30px',
                        gap: 6,
                        alignItems: 'center',
                      }}
                    >
                      <input
                        className="input mono"
                        value={p.role}
                        onChange={(e) => updatePin(idx, { role: e.target.value })}
                        placeholder="role (pwm, enable, adc)"
                      />
                      <select
                        className="select mono"
                        value={p.gpio}
                        style={conflictOwner ? { borderColor: 'var(--rose)' } : undefined}
                        onChange={(e) => updatePin(idx, { gpio: Number(e.target.value) })}
                      >
                        {allowed.map((g) => {
                          const occ = occupiedGpios.get(g);
                          return (
                            <option key={g} value={g}>
                              {formatBoardGpioLabel(boardProfile, g)}
                              {boardProfile.adc_gpios.includes(g) ? ' (ADC)' : ''}
                              {occ ? ` [in use]` : ''}
                            </option>
                          );
                        })}
                      </select>
                      <select
                        className="select mono"
                        value={p.mode}
                        onChange={(e) => {
                          const nextMode = e.target.value;
                          const isAdcMode = nextMode === 'adc' || nextMode === 'adc_ac_rms' || nextMode === 'adc_4_20ma';
                          const nextGpio =
                            isAdcMode && !boardAdcGpios.includes(p.gpio)
                              ? (boardAdcGpios[0] ?? p.gpio)
                              : p.gpio;
                          updatePin(idx, { mode: nextMode, gpio: nextGpio });
                        }}
                      >
                        <option value="pwm">pwm</option>
                        <option value="digital_out">digital_out</option>
                        <option value="digital_in">digital_in</option>
                        <option value="pulse_in">pulse_in (tach)</option>
                        <option value="pulse_counter">pulse_counter (wind / rain / CPS)</option>
                        <option value="adc">adc (ADC pin)</option>
                        <option value="adc_ac_rms">adc_ac_rms (AC CT)</option>
                        <option value="adc_4_20ma">adc_4_20ma (4-20 mA shunt)</option>
                        <option value="quadrature_a">quadrature_a (PIO/Encoder Ch A)</option>
                        <option value="quadrature_b">quadrature_b (PIO/Encoder Ch B)</option>
                        <option value="uart_tx">uart_tx (RS-485 / RS-232 TX)</option>
                        <option value="uart_rx">uart_rx (RS-485 / RS-232 RX)</option>
                        <option value="i2c_sda">i2c_sda</option>
                        <option value="i2c_scl">i2c_scl</option>
                        <option value="spi_sck">spi_sck (SPI Clock)</option>
                        <option value="spi_mosi">spi_mosi (SPI MOSI)</option>
                        <option value="spi_miso">spi_miso (SPI MISO)</option>
                        <option value="spi_cs">spi_cs (SPI Chip Select)</option>
                        <option value="onewire">onewire</option>
                        <option value="ultrasonic_1pin">ultrasonic_1pin (3-pin SIG)</option>
                        <option value="ultrasonic_echo">ultrasonic_echo (4-pin ECHO)</option>
                      </select>
                      <select
                        className="select"
                        style={{ fontSize: 11 }}
                        title="Electrical pull resistor or open-drain drive mode"
                        value={p.pull ?? ''}
                        disabled={
                          !(
                            p.mode === 'digital_in' ||
                            p.mode === 'digital_out' ||
                            p.mode === 'spi_miso'
                          )
                        }
                        onChange={(e) =>
                          updatePin(idx, {
                            pull: (e.target.value || null) as PinPullMode | null,
                          })
                        }
                      >
                        <option value="">Default</option>
                        <option value="pull_up">Pull-Up</option>
                        <option value="pull_down">Pull-Down</option>
                        <option value="none">Floating</option>
                        <option value="open_drain">Open-Drain</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => removePinRow(idx)}
                        style={{ color: 'var(--rose)' }}
                      >
                        <Trash2 size={13} />
                      </button>
                      {conflictOwner && (
                        <div style={{ gridColumn: '1 / -1', fontSize: 11, color: 'var(--rose)' }}>
                          Conflict: GP{p.gpio} is already assigned to {conflictOwner}. Pick another pin.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Hardware Handshake & Init Sequence (GPIO / Serial / I2C / SPI / SPI Slave) */}
              <HandshakeSequenceEditor
                steps={config.handshake_steps ?? []}
                pins={pins}
                serial={config.handshake_serial ?? null}
                spiSlave={config.spi_slave ?? null}
                boardType={device.board_type}
                occupiedGpios={new Set(occupiedGpios.keys())}
                onChangeSteps={(nextSteps: HandshakeStep[]) =>
                  setConfig((c) => ({ ...c, handshake_steps: nextSteps }))
                }
                onChangeSerial={(nextSerial: HandshakeSerialConfig | null) =>
                  setConfig((c) => ({ ...c, handshake_serial: nextSerial }))
                }
                onChangeSpiSlave={(nextSlave: SpiSlaveConfig | null) =>
                  setConfig((c) => ({ ...c, spi_slave: nextSlave }))
                }
                onEnsurePins={ensureHandshakePins}
                onApplyImportedCode={({ pins: nextPins, steps: nextSteps, serial: nextSer, spiSlave: nextSlv }) => {
                  setPins((prev) => {
                    const roles = new Set(nextPins.map((p) => p.role));
                    const gpios = new Set(nextPins.map((p) => p.gpio));
                    const keep = prev.filter((p) => !roles.has(p.role) && !gpios.has(p.gpio));
                    return [...nextPins, ...keep];
                  });
                  setConfig((c) => ({
                    ...c,
                    handshake_steps: nextSteps,
                    handshake_serial: nextSer ?? c.handshake_serial,
                    spi_slave: nextSlv ?? c.spi_slave,
                  }));
                }}
                canRunTest={true}
                deviceOnline={device.online}
                onRunTest={({ trigger, group }) =>
                  api.testHandshake(device.id, {
                    component_id: editingComponent?.id ?? null,
                    trigger,
                    group: group ?? null,
                    pins,
                    steps: config.handshake_steps ?? [],
                    serial: config.handshake_serial ?? null,
                    spi_slave: config.spi_slave ?? null,
                  })
                }
              />

              {/* NEW: Inline & Supporting Electronic Components (Resistors, Capacitors, Diodes, Level Shifters) */}
              <div
                style={{
                  background: 'var(--bg-panel)',
                  border: 'var(--border-width) solid var(--border)',
                  borderRadius: 'var(--radius-md)',
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                    <Zap size={13} color="var(--emerald)" />
                    <span>
                      Inline &amp; Supporting Electronic Components ({inlineComponents.length})
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${recipePanelOpen ? 'btn-primary' : ''}`}
                      onClick={() => setRecipePanelOpen((o) => !o)}
                    >
                      <BookOpen size={12} /> {recipePanelOpen ? 'Hide Circuit Recipes' : `Circuit Recipes (${recipes.length || 13})`}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setInlinePickerOpen((o) => !o)}
                    >
                      <Search size={12} /> {inlinePickerOpen ? 'Hide Catalog Picker' : 'Pick from Catalog (1,240+)'}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={addBlankInline}>
                      <Plus size={12} /> Custom Inline Part
                    </button>
                  </div>
                </div>

                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                  Track resistors, capacitors, flyback diodes, transistors, MOSFETs, or level shifters wired inline between this board and your {boardProfile.short_name}'s pins or power rails — or apply a ready-made interfacing circuit recipe.
                </div>

                {/* Interfacing Circuit Recipe Selector */}
                {recipePanelOpen && (
                  <div
                    style={{
                      border: '1px solid var(--accent)',
                      borderRadius: 'var(--radius-sm)',
                      padding: 10,
                      background: 'var(--bg-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 12, color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Sparkles size={12} />
                        MCU Interfacing Circuit Recipe Engine ({boardProfile.short_name} · {boardProfile.logic_voltage_v}V)
                      </strong>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        Auto-fills verified intermediate passives from the catalog
                      </span>
                    </div>

                    <select
                      className="select"
                      value={selectedRecipe?.id ?? ''}
                      onChange={(e) => {
                        setSelectedRecipeId(e.target.value);
                        setRecipeAppliedNote(null);
                      }}
                    >
                      {recipeCategories.map((cat) => (
                        <optgroup key={cat} label={cat}>
                          {recipes
                            .filter((r) => r.category === cat)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                        </optgroup>
                      ))}
                    </select>

                    {selectedRecipe && (
                      <>
                        <div style={{ fontSize: 11.5, color: 'var(--text-primary)', lineHeight: 1.45 }}>
                          {selectedRecipe.summary}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                          <strong>When to use:</strong> {selectedRecipe.when_to_use}
                        </div>
                        <pre
                          className="mono"
                          style={{
                            margin: 0,
                            padding: '8px 10px',
                            borderRadius: 6,
                            background: 'var(--bg-panel)',
                            border: '1px solid var(--border)',
                            fontSize: 11,
                            lineHeight: 1.5,
                            overflowX: 'auto',
                            color: '#7dd3fc',
                          }}
                        >
                          {selectedRecipe.wiring_diagram}
                        </pre>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                            Intermediate Parts Included ({selectedRecipe.components.length}):
                          </div>
                          {selectedRecipe.components.map((rc) => (
                            <div
                              key={rc.id}
                              style={{
                                fontSize: 11,
                                color: 'var(--text-secondary)',
                                display: 'flex',
                                alignItems: 'baseline',
                                gap: 6,
                                flexWrap: 'wrap',
                              }}
                            >
                              <strong style={{ color: 'var(--text-primary)' }}>
                                {rc.quantity > 1 ? `${rc.quantity}× ` : ''}
                                {rc.value || rc.name}
                              </strong>
                              <span className="mono" style={{ fontSize: 10, color: 'var(--accent)' }}>
                                [{rc.placement.replace(/_/g, ' ')}]
                              </span>
                              <span>— {rc.notes}</span>
                            </div>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', paddingTop: 2 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => applyInterfacingRecipe(selectedRecipe, 'replace')}
                          >
                            Apply Recipe (Replace Inline Parts)
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => applyInterfacingRecipe(selectedRecipe, 'append')}
                          >
                            Append to Inline Parts
                          </button>
                          {selectedRecipe.pin_mode_hint === 'adc_ac_rms' && (
                            <span className="mono" style={{ fontSize: 10.5, color: 'var(--amber-text)' }}>
                              Auto-sets ADC pin to adc_ac_rms
                            </span>
                          )}
                        </div>
                      </>
                    )}

                    {recipeAppliedNote && (
                      <div style={{ fontSize: 11.5, color: 'var(--emerald)', fontWeight: 600 }}>
                        ✓ {recipeAppliedNote}
                      </div>
                    )}
                  </div>
                )}

                {/* One-click common inline passives */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {INLINE_QUICK_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="btn btn-sm"
                      style={{ fontSize: 11, padding: '3px 8px' }}
                      onClick={() => addInlineFromPreset(preset.item)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Searchable Basic/Passive Catalog Picker */}
                {inlinePickerOpen && (
                  <div
                    style={{
                      border: '1px solid var(--accent)',
                      borderRadius: 'var(--radius-sm)',
                      padding: 10,
                      background: 'var(--bg-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <input
                      className="input"
                      placeholder="Search resistors (4.7k, 220, 10k), caps (100nF, 1000uF), diodes (1N4007, Zener), MOSFETs (IRLZ44N), optocouplers…"
                      value={inlineSearch}
                      onChange={(e) => setInlineSearch(e.target.value)}
                      autoFocus
                    />
                    <div style={{ maxHeight: 190, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5 }}>
                      {inlineLoading ? (
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Searching passive parts…</div>
                      ) : inlineMatches.length === 0 ? (
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>No matching inline/passive parts found.</div>
                      ) : (
                        inlineMatches.map((part) => (
                          <button
                            key={part.id}
                            type="button"
                            className="btn btn-sm"
                            style={{
                              justifyContent: 'space-between',
                              textAlign: 'left',
                              width: '100%',
                              padding: '6px 10px',
                            }}
                            onClick={() => addInlineFromCatalog(part)}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              <strong>{part.name}</strong>{' '}
                              <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                                ({part.electrical_value || part.part_number})
                              </span>
                            </span>
                            <span className="tag" style={{ fontSize: 10, flexShrink: 0 }}>+ Attach</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Configured Inline Components List */}
                {inlineComponents.map((inl) => (
                  <div
                    key={inl.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 'var(--radius-sm)',
                      padding: 9,
                      background: 'var(--bg-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div className="inline-part-row-top">
                      <input
                        className="input"
                        value={inl.name}
                        onChange={(e) => updateInline(inl.id, { name: e.target.value })}
                        placeholder="Part name (e.g. 4.7 kΩ Resistor)"
                      />
                      <input
                        className="input mono"
                        value={inl.value}
                        onChange={(e) => updateInline(inl.id, { value: e.target.value })}
                        placeholder="Value (4.7 kΩ)"
                      />
                      <input
                        type="number"
                        min={1}
                        max={99}
                        className="input mono"
                        value={inl.quantity}
                        onChange={(e) => updateInline(inl.id, { quantity: Number(e.target.value) })}
                        title="Quantity"
                      />
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ color: 'var(--rose)' }}
                        onClick={() => removeInline(inl.id)}
                        title="Remove inline part"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <div className="inline-part-row-bot">
                      <select
                        className="select"
                        style={{ fontSize: 11.5 }}
                        value={inl.part_type}
                        onChange={(e) => updateInline(inl.id, { part_type: e.target.value })}
                      >
                        <option value="resistor">Resistor</option>
                        <option value="capacitor">Capacitor</option>
                        <option value="diode">Diode</option>
                        <option value="mosfet">MOSFET</option>
                        <option value="transistor">Transistor (BJT)</option>
                        <option value="level_shifter">Level Shifter</option>
                        <option value="regulator">Regulator</option>
                        <option value="optocoupler">Optocoupler</option>
                        <option value="fuse">Fuse / Polyfuse</option>
                        <option value="relay">Relay</option>
                        <option value="other">Other</option>
                      </select>
                      <select
                        className="select"
                        style={{ fontSize: 11.5 }}
                        value={inl.placement}
                        onChange={(e) => updateInline(inl.id, { placement: e.target.value })}
                      >
                        <option value="inline_series">Inline / Series</option>
                        <option value="pull_up">Pull-Up to 3V3</option>
                        <option value="pull_down">Pull-Down to GND</option>
                        <option value="decoupling">Decoupling (VCC–GND)</option>
                        <option value="voltage_divider">Voltage Divider</option>
                        <option value="flyback">Flyback (Anti-Parallel)</option>
                        <option value="level_shift">Level Shift (3.3V↔5V)</option>
                        <option value="power_rail">Power Rail</option>
                        <option value="custom">Custom</option>
                      </select>
                      <select
                        className="select mono"
                        style={{ fontSize: 11.5 }}
                        value={inl.gpio != null ? String(inl.gpio) : 'power'}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === 'power') {
                            updateInline(inl.id, { gpio: null, pin_role: 'power' });
                          } else {
                            const g = Number(v);
                            const matched = pins.find((p) => p.gpio === g);
                            updateInline(inl.id, { gpio: g, pin_role: matched?.role ?? null });
                          }
                        }}
                      >
                        <option value="power">Power / GND Rail</option>
                        {pins.map((p) => (
                          <option key={`${p.role}-${p.gpio}`} value={String(p.gpio)}>
                            On GP{p.gpio} ({p.role})
                          </option>
                        ))}
                      </select>
                      <input
                        className="input"
                        style={{ fontSize: 11.5 }}
                        value={inl.notes}
                        onChange={(e) => updateInline(inl.id, { notes: e.target.value })}
                        placeholder="Wiring note (e.g. between GP6 & 3V3)"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Calibration / Scale Factor & Non-Linear Curves */}
              {kind !== 'passive_component' && (
                <div
                  style={{
                    background: 'var(--bg-panel)',
                    border: 'var(--border-width) solid var(--border)',
                    borderRadius: 'var(--radius-md)',
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                      <Info size={13} color="var(--accent)" />
                      <span>Calibration &amp; Scaling Curve</span>
                    </div>
                    <select
                      className="select"
                      style={{ width: 220, padding: '4px 8px', fontSize: 12 }}
                      value={calMode}
                      onChange={(e) =>
                        setCalibrationMode(
                          e.target.value as 'linear' | 'polynomial' | 'lookup_table' | 'steinhart_hart',
                        )
                      }
                    >
                      <option value="linear">Linear (raw × scale + offset)</option>
                      <option value="polynomial">Polynomial (c₀ + c₁x + c₂x²…)</option>
                      <option value="lookup_table">Lookup Table (piecewise points)</option>
                      <option value="steinhart_hart">Steinhart-Hart (NTC Thermistor)</option>
                    </select>
                  </div>

                  {calMode === 'linear' && (
                    <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
                      <div className="field">
                        <label>Scale Factor</label>
                        <input
                          type="number"
                          step="any"
                          className="input mono"
                          value={config.scale}
                          onChange={(e) => setConfig((c) => ({ ...c, scale: Number(e.target.value) }))}
                        />
                      </div>
                      <div className="field">
                        <label>Offset</label>
                        <input
                          type="number"
                          step="any"
                          className="input mono"
                          value={config.offset}
                          onChange={(e) => setConfig((c) => ({ ...c, offset: Number(e.target.value) }))}
                        />
                      </div>
                      <div className="field">
                        <label>Min</label>
                        <input
                          type="number"
                          step="any"
                          className="input mono"
                          value={config.min_value}
                          onChange={(e) => setConfig((c) => ({ ...c, min_value: Number(e.target.value) }))}
                        />
                      </div>
                      <div className="field">
                        <label>Max</label>
                        <input
                          type="number"
                          step="any"
                          className="input mono"
                          value={config.max_value}
                          onChange={(e) => setConfig((c) => ({ ...c, max_value: Number(e.target.value) }))}
                        />
                      </div>
                    </div>
                  )}

                  {calMode === 'polynomial' && (
                    <div className="field">
                      <label>Coefficients [c₀, c₁, c₂, c₃…] (comma-separated, ascending powers of x)</label>
                      <input
                        className="input mono"
                        value={polyText}
                        onChange={(e) => {
                          setPolyText(e.target.value);
                          const coeffs = e.target.value
                            .split(',')
                            .map((s) => Number(s.trim()))
                            .filter((n) => !Number.isNaN(n));
                          if (coeffs.length) {
                            setConfig((c) => ({ ...c, calibration: { type: 'polynomial', coeffs } }));
                          }
                        }}
                        placeholder="-58, 180, 0"
                      />
                    </div>
                  )}

                  {calMode === 'lookup_table' && config.calibration?.type === 'lookup_table' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                          Piecewise linear interpolation points (Raw → Scaled)
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const pts = config.calibration?.type === 'lookup_table' ? config.calibration.points : [];
                            setConfig((c) => ({
                              ...c,
                              calibration: { type: 'lookup_table', points: [...pts, [0, 0]] },
                            }));
                          }}
                        >
                          <Plus size={11} /> Add Point
                        </button>
                      </div>
                      {config.calibration.points.map((pt, idx) => (
                        <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 30px', gap: 6 }}>
                          <input
                            type="number"
                            step="any"
                            className="input mono"
                            value={pt[0]}
                            onChange={(e) => {
                              const nextPts: [number, number][] = (
                                config.calibration?.type === 'lookup_table' ? config.calibration.points : []
                              ).map((p, i) => (i === idx ? [Number(e.target.value), p[1]] : p));
                              setConfig((c) => ({ ...c, calibration: { type: 'lookup_table', points: nextPts } }));
                            }}
                            placeholder="Raw"
                          />
                          <input
                            type="number"
                            step="any"
                            className="input mono"
                            value={pt[1]}
                            onChange={(e) => {
                              const nextPts: [number, number][] = (
                                config.calibration?.type === 'lookup_table' ? config.calibration.points : []
                              ).map((p, i) => (i === idx ? [p[0], Number(e.target.value)] : p));
                              setConfig((c) => ({ ...c, calibration: { type: 'lookup_table', points: nextPts } }));
                            }}
                            placeholder="Scaled"
                          />
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            style={{ color: 'var(--rose)' }}
                            onClick={() => {
                              const nextPts = (
                                config.calibration?.type === 'lookup_table' ? config.calibration.points : []
                              ).filter((_, i) => i !== idx);
                              setConfig((c) => ({ ...c, calibration: { type: 'lookup_table', points: nextPts } }));
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {calMode === 'steinhart_hart' && config.calibration?.type === 'steinhart_hart' && (
                    <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                      {(['a', 'b', 'c', 'r_series_ohms', 'v_ref'] as const).map((field) => {
                        const sh = config.calibration as Extract<CalibrationCurve, { type: 'steinhart_hart' }>;
                        return (
                          <div className="field" key={field}>
                            <label>{field}</label>
                            <input
                              type="number"
                              step="any"
                              className="input mono"
                              value={sh[field]}
                              onChange={(e) =>
                                setConfig((c) => ({
                                  ...c,
                                  calibration: { ...sh, [field]: Number(e.target.value) },
                                }))
                              }
                            />
                          </div>
                        );
                      })}
                      <label className="perm-check" style={{ fontSize: 12, alignSelf: 'end', paddingBottom: 8 }}>
                        <input
                          type="checkbox"
                          checked={config.calibration.output_fahrenheit}
                          onChange={(e) => {
                            const sh = config.calibration as Extract<CalibrationCurve, { type: 'steinhart_hart' }>;
                            setConfig((c) => ({
                              ...c,
                              unit: e.target.checked ? '°F' : '°C',
                              calibration: { ...sh, output_fahrenheit: e.target.checked },
                            }));
                          }}
                        />
                        <span>Output °F</span>
                      </label>
                    </div>
                  )}

                  {/* Live Calibration Tester */}
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: 6, borderTop: '1px dashed var(--border)' }}>
                    <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Test Raw Input:</span>
                    <input
                      className="input mono"
                      style={{ width: 92, padding: '4px 8px', fontSize: 12 }}
                      value={testRaw}
                      onChange={(e) => setTestRaw(e.target.value)}
                    />
                    <button type="button" className="btn btn-sm" onClick={handleTestCalibration}>
                      Preview Output
                    </button>
                    {testResult && (
                      <span className="mono" style={{ fontSize: 12, color: 'var(--emerald)', fontWeight: 600 }}>
                        {testResult}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="modal-footer">
              {!editingComponent && (
                <button
                  type="button"
                  className="btn"
                  style={{ marginRight: 'auto' }}
                  onClick={() => setStep('pick')}
                >
                  ← Back to Catalog
                </button>
              )}
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving
                  ? `Syncing to ${boardProfile.short_name}…`
                  : editingComponent
                    ? `Save & Push to ${boardProfile.short_name}`
                    : liveBundledBusPlan
                      ? `Attach Bus (${liveBundledBusPlan.enabledChannels.length} Readback Channels)`
                      : liveRetrofitPlan?.controlChannel && liveRetrofitPlan?.monitorChannel
                        ? 'Attach Both Channels (Control + Monitoring)'
                        : 'Attach Hardware'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
