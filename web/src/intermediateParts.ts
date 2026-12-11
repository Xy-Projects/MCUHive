import type {
  BoxToBoxWire,
  IntermediateBox,
  PicoToBoxWire,
  RailBridgePart,
  SchematicGraph,
} from './schematicModel';
import type { McuBoardProfile } from './types';

export interface CatalogPartRef {
  catalogId: string;
  label: string;
  role: 'breakout' | 'ic' | 'discrete' | 'connector' | 'passive' | 'sensor';
  approxCost?: string;
  /** Box ID in the schematic if this entry corresponds to a rendered intermediate box */
  boxId?: string;
}

export interface DiscreteSubstitutionNote {
  from: string;
  to: string;
  savings: string;
  summary: string;
  caveat?: string;
}

export interface DiscreteTransformResult {
  graph: SchematicGraph;
  hasDiscreteOption: boolean;
  substitutions: DiscreteSubstitutionNote[];
}

/**
 * Resolves any IntermediateBox in a schematic to its canonical Catalog entry ID
 * (in server/data/catalog_index.json.gz + enrich_intermediate_catalog).
 */
export function resolveBoxCatalogRef(box: IntermediateBox): CatalogPartRef | null {
  const blob = `${box.id} ${box.title} ${box.subtitle ?? ''}`.toLowerCase();

  // Explicit override from discrete substitution or custom box
  if (box.catalogId) {
    return {
      catalogId: box.catalogId,
      label: box.title,
      role: box.isDiscreteSubstitute ? 'discrete' : 'breakout',
      boxId: box.id,
    };
  }

  // Optocouplers & Isolators
  if (/\bpc817\b|ltv-?817|opto/.test(blob)) {
    return { catalogId: 'passive_basic_pc817', label: 'PC817 Optocoupler (DIP-4)', role: 'ic', approxCost: '~$0.15', boxId: box.id };
  }
  if (/\b4n35\b/.test(blob)) {
    return { catalogId: 'passive_basic_4n35', label: '4N35 Optocoupler (DIP-6)', role: 'ic', approxCost: '~$0.30', boxId: box.id };
  }

  // Transistors & MOSFETs
  if (/\b2n2222/.test(blob)) {
    return { catalogId: 'passive_trans_2n2222a', label: '2N2222A NPN Transistor', role: 'discrete', approxCost: '~$0.10', boxId: box.id };
  }
  if (/\b2n3904/.test(blob)) {
    return { catalogId: 'passive_trans_2n3904', label: '2N3904 NPN Transistor', role: 'discrete', approxCost: '~$0.10', boxId: box.id };
  }
  if (/\bbc547/.test(blob)) {
    return { catalogId: 'passive_trans_bc547', label: 'BC547B NPN Transistor', role: 'discrete', approxCost: '~$0.10', boxId: box.id };
  }
  if (/\birlz44/.test(blob)) {
    return { catalogId: 'passive_trans_irlz44n', label: 'IRLZ44N Logic MOSFET', role: 'discrete', approxCost: '~$0.80', boxId: box.id };
  }
  if (/\b2n7000/.test(blob)) {
    return { catalogId: 'passive_trans_2n7000', label: '2N7000 Small-Signal MOSFET', role: 'discrete', approxCost: '~$0.15', boxId: box.id };
  }
  if (/\btip120/.test(blob)) {
    return { catalogId: 'passive_trans_tip120', label: 'TIP120 Darlington Transistor', role: 'discrete', approxCost: '~$0.60', boxId: box.id };
  }

  // Level Shifters
  if (/\bbss138/.test(blob)) {
    return { catalogId: 'passive_basic_bss138_4ch', label: 'BSS138 4-Ch Logic Level Shifter', role: 'breakout', approxCost: '~$2–4', boxId: box.id };
  }
  if (/\btxs0108/.test(blob)) {
    return { catalogId: 'passive_basic_txs0108e', label: 'TXS0108E 8-Ch Level Shifter', role: 'breakout', approxCost: '~$3–6', boxId: box.id };
  }
  if (/\b74ahct125/.test(blob)) {
    return { catalogId: 'passive_basic_74ahct125', label: '74AHCT125 Quad Level Shifter', role: 'ic', approxCost: '~$1.50', boxId: box.id };
  }

  // Relays & Servos
  if (/\biot power relay\b/.test(blob)) {
    return { catalogId: 'passive_basic_iot_power_relay', label: 'IoT Power Relay (UL 120VAC)', role: 'breakout', approxCost: '~$30', boxId: box.id };
  }
  if (/\bsrd-?05|bare 5v spdt relay/.test(blob)) {
    return { catalogId: 'passive_basic_srd05_relay', label: 'SRD-05VDC-SL-C Bare 5V Relay', role: 'discrete', approxCost: '~$0.50', boxId: box.id };
  }
  if (/\bhw-?803|jqc-?3f|5v relay module/.test(blob)) {
    return { catalogId: 'hw803_jqc3f_relay', label: 'HW-803 / JQC-3F 5V Relay Module', role: 'breakout', approxCost: '~$2–4', boxId: box.id };
  }
  if (/\bsg90\b|micro servo/.test(blob)) {
    return { catalogId: 'appliance_servo_button_pusher', label: 'SG90 Micro Servo', role: 'sensor', approxCost: '~$2–4', boxId: box.id };
  }

  // Industrial / Comms Transceivers & DACs / Op-Amps / ADCs
  if (/\bsp3485\b|\bmax3485\b/.test(blob)) {
    return { catalogId: 'passive_basic_sp3485', label: 'SP3485 3.3V RS-485 Breakout', role: 'breakout', approxCost: '~$6–10', boxId: box.id };
  }
  if (/\bmax485\b/.test(blob)) {
    return { catalogId: 'passive_basic_max485', label: 'MAX485 5V RS-485 Transceiver', role: 'ic', approxCost: '~$0.50', boxId: box.id };
  }
  if (/\bmax3232\b/.test(blob)) {
    return { catalogId: 'passive_basic_max3232', label: 'MAX3232 3.3V RS-232 Module', role: 'breakout', approxCost: '~$3–6', boxId: box.id };
  }
  if (/\bmcp4725\b/.test(blob)) {
    return { catalogId: 'ada_935', label: 'MCP4725 12-Bit I2C DAC Breakout', role: 'breakout', approxCost: '~$5–8', boxId: box.id };
  }
  if (/\bgp8403\b/.test(blob)) {
    return { catalogId: 'passive_basic_gp8403_dac', label: 'GP8403 0–10V I2C DAC Module', role: 'breakout', approxCost: '~$10–15', boxId: box.id };
  }
  if (/\blm358\b|photovoltaic tia/.test(blob)) {
    return { catalogId: 'passive_basic_lm358_opamp', label: 'LM358 Dual Op-Amp (DIP-8)', role: 'ic', approxCost: '~$0.30', boxId: box.id };
  }
  if (/\blm393\b/.test(blob)) {
    return { catalogId: 'passive_basic_lm393_comp', label: 'LM393 Dual Comparator (DIP-8)', role: 'ic', approxCost: '~$0.25', boxId: box.id };
  }
  if (/\bam26ls32\b/.test(blob)) {
    return { catalogId: 'passive_basic_am26ls32', label: 'AM26LS32 Quad RS-422 Receiver', role: 'ic', approxCost: '~$1.50', boxId: box.id };
  }
  if (/\bmcp2515\b|sn65hvd230/.test(blob)) {
    return { catalogId: 'passive_basic_mcp2515_can', label: 'MCP2515 SPI CAN Controller', role: 'breakout', approxCost: '~$4–8', boxId: box.id };
  }
  if (/\bpca9615\b|qwiicbus/.test(blob)) {
    return { catalogId: 'passive_basic_pca9615_qwiicbus', label: 'QwiicBus PCA9615 Diff-I2C', role: 'breakout', approxCost: '~$12–16', boxId: box.id };
  }
  if (/\brfm69\b|\bcc1101\b/.test(blob)) {
    return { catalogId: 'passive_basic_rfm69hcw', label: 'RFM69HCW 915/868 MHz SPI Radio', role: 'breakout', approxCost: '~$8–14', boxId: box.id };
  }
  if (/\bmax31865\b/.test(blob)) {
    return { catalogId: 'passive_basic_max31865', label: 'MAX31865 PT100/PT1000 RTD Amp', role: 'breakout', approxCost: '~$10–15', boxId: box.id };
  }
  if (/\bmax31856\b|\bmax31855\b/.test(blob)) {
    return { catalogId: 'passive_basic_max31856', label: 'MAX31856 Thermocouple Amp', role: 'breakout', approxCost: '~$12–18', boxId: box.id };
  }
  if (/\bads1115\b/.test(blob)) {
    return { catalogId: 'ada_1085', label: 'ADS1115 16-Bit I2C ADC', role: 'breakout', approxCost: '~$6–15', boxId: box.id };
  }
  if (/\buln2803\b/.test(blob)) {
    return { catalogId: 'ada_970', label: 'ULN2803 8-Ch Darlington Driver', role: 'ic', approxCost: '~$1.50', boxId: box.id };
  }
  if (/\bams1117\b/.test(blob)) {
    return { catalogId: 'passive_basic_ams1117_3v3', label: 'AMS1117-3.3 LDO Regulator', role: 'ic', approxCost: '~$0.30', boxId: box.id };
  }
  if (/\blm7805\b/.test(blob)) {
    return { catalogId: 'passive_basic_lm7805', label: 'LM7805 5V Linear Regulator', role: 'ic', approxCost: '~$0.50', boxId: box.id };
  }
  if (/\blm2596\b/.test(blob)) {
    return { catalogId: 'passive_basic_lm2596_buck', label: 'LM2596 DC-DC Buck Converter', role: 'breakout', approxCost: '~$2–4', boxId: box.id };
  }

  // Sensors / Monitors used as intermediate stages in retrofits
  if (/\bgl5528\b|photoresistor|ldr/.test(blob)) {
    return { catalogId: 'passive_basic_gl5528_ldr', label: 'GL5528 Photoresistor (LDR)', role: 'sensor', approxCost: '~$0.20', boxId: box.id };
  }
  if (/\bsct-?013\b/.test(blob)) {
    return { catalogId: 'yhdc_sct013_030', label: 'YHDC SCT-013-030 CT Clamp', role: 'sensor', approxCost: '~$8–12', boxId: box.id };
  }
  if (/\bacs712\b/.test(blob)) {
    return { catalogId: 'acs712_20a', label: 'ACS712-20A Hall Current Sensor', role: 'sensor', approxCost: '~$3–5', boxId: box.id };
  }
  if (/\bhc-?sr04\b|jsn-?sr04/.test(blob)) {
    return { catalogId: 'hc_sr04_ultrasonic', label: 'HC-SR04 Ultrasonic Distance Sensor', role: 'sensor', approxCost: '~$2–4', boxId: box.id };
  }
  if (/\bsht31\b/.test(blob)) {
    return { catalogId: 'davis_7345_sht31_temp_hum', label: 'SHT31 Temp & Humidity Probe', role: 'sensor', approxCost: '~$8–14', boxId: box.id };
  }
  if (/float\s*switch/.test(blob)) {
    return { catalogId: 'passive_basic_float_switch', label: 'Liquid Level Float Switch', role: 'sensor', approxCost: '~$3–6', boxId: box.id };
  }
  if (/reed\s*switch|lid\s*switch/.test(blob)) {
    return { catalogId: 'passive_basic_reed_switch', label: 'Magnetic Reed Switch Contact', role: 'sensor', approxCost: '~$2–4', boxId: box.id };
  }

  // Connector Breakout Boards & Cut-Cable Harnesses
  if (/cut cat5|cat5e slow-i2c/.test(blob)) {
    return { catalogId: 'passive_basic_cat5_patch_cable', label: 'Cut Cat5e Cable + Terminals', role: 'discrete', approxCost: '~$1', boxId: box.id };
  }
  if (/cut phone cord/.test(blob)) {
    return { catalogId: 'passive_basic_rj11_cord_cut', label: 'Cut Phone Cord + Terminals', role: 'discrete', approxCost: '~$1', boxId: box.id };
  }
  if (/\brj45\b/.test(blob)) {
    return { catalogId: 'passive_basic_rj45_breakout', label: 'RJ45 8P8C Modular Breakout', role: 'connector', approxCost: '~$4–8', boxId: box.id };
  }
  if (/\brj11\b|\brj12\b/.test(blob)) {
    return { catalogId: 'passive_basic_rj11_breakout', label: 'RJ11/RJ12 6P6C Modular Breakout', role: 'connector', approxCost: '~$4–8', boxId: box.id };
  }
  if (/\bdb15\b/.test(blob)) {
    return { catalogId: 'passive_basic_db15_breakout', label: 'DB15 15-Pin Screw-Terminal Breakout', role: 'connector', approxCost: '~$6–12', boxId: box.id };
  }
  if (/\bdb9\b/.test(blob)) {
    return { catalogId: 'passive_basic_db9_breakout', label: 'DB9 9-Pin Screw-Terminal Breakout', role: 'connector', approxCost: '~$4–8', boxId: box.id };
  }
  if (/\bbnc\b/.test(blob)) {
    return { catalogId: 'passive_basic_bnc_breakout', label: 'BNC Female Coaxial Breakout', role: 'connector', approxCost: '~$4–8', boxId: box.id };
  }
  if (/\bm12\b/.test(blob)) {
    return { catalogId: 'passive_basic_m12_4pin_breakout', label: 'M12 4-Pin A-Coded Breakout / Pigtail', role: 'connector', approxCost: '~$6–12', boxId: box.id };
  }
  if (/din\s*43650/.test(blob)) {
    return { catalogId: 'passive_basic_din43650_conn', label: 'DIN 43650 Form A Solenoid Plug', role: 'connector', approxCost: '~$5–10', boxId: box.id };
  }
  if (/4–20\s*ma|4-20\s*ma/.test(blob)) {
    return { catalogId: 'passive_res_150_01pct', label: '150 Ω 0.1% Precision Loop Shunt', role: 'passive', approxCost: '~$0.80', boxId: box.id };
  }
  if (/3\.5\s*mm|trs/.test(blob)) {
    return { catalogId: 'passive_basic_trs_jack_3_5mm', label: '3.5mm TRS Stereo Jack Breakout', role: 'connector', approxCost: '~$3–5', boxId: box.id };
  }
  if (/screw terminal|cut db|cut rg-58|flying lead/.test(blob)) {
    return { catalogId: 'passive_basic_terminal_2pin', label: '5.08mm Screw Terminal Blocks', role: 'discrete', approxCost: '~$0.30', boxId: box.id };
  }

  return null;
}

/**
 * Resolves a 2-pin resistor / capacitor / diode label from schematic wires & bridges
 * to its verified catalog ID.
 */
export function resolvePassiveLabelCatalogRef(rawLabel: string): CatalogPartRef | null {
  const s = rawLabel.trim().toLowerCase();
  if (!s || s.includes('n/a')) return null;

  if (/zener.*3\.3|3\.3\s*v\s*zener/.test(s)) {
    return { catalogId: 'passive_diode_zener_3v3', label: '3.3V Zener Clamp Diode', role: 'passive', approxCost: '~$0.10' };
  }
  if (/zener.*5\.1|5\.1\s*v\s*zener/.test(s)) {
    return { catalogId: 'passive_diode_zener_5v1', label: '5.1V Zener Diode', role: 'passive', approxCost: '~$0.10' };
  }
  if (/1n4007/.test(s)) {
    return { catalogId: 'passive_diode_1n4007', label: '1N4007 Flyback Diode', role: 'passive', approxCost: '~$0.05' };
  }
  if (/1n4148/.test(s)) {
    return { catalogId: 'passive_diode_1n4148', label: '1N4148 Signal Diode', role: 'passive', approxCost: '~$0.05' };
  }

  // Capacitors
  if (/100\s*pf/.test(s)) return { catalogId: 'passive_cap_100pf', label: '100 pF Ceramic Cap', role: 'passive', approxCost: '~$0.05' };
  if (/100\s*nf|0\.1\s*[µu]f/.test(s)) return { catalogId: 'passive_cap_100nf', label: '100 nF (0.1 µF) Cap', role: 'passive', approxCost: '~$0.05' };
  if (/10\s*nf/.test(s)) return { catalogId: 'passive_cap_10nf', label: '10 nF Ceramic Cap', role: 'passive', approxCost: '~$0.05' };
  if (/100\s*[µu]f/.test(s)) return { catalogId: 'passive_cap_100uf_elec', label: '100 µF Electrolytic Cap', role: 'passive', approxCost: '~$0.10' };
  if (/10\s*[µu]f/.test(s)) return { catalogId: 'passive_cap_10uf_elec', label: '10 µF Electrolytic Cap', role: 'passive', approxCost: '~$0.08' };
  if (/4\.7\s*[µu]f/.test(s)) return { catalogId: 'passive_cap_4_7uf', label: '4.7 µF Ceramic Cap', role: 'passive', approxCost: '~$0.08' };
  if (/(?:^|\b)1\s*[µu]f/.test(s)) return { catalogId: 'passive_cap_1uf', label: '1 µF Ceramic Cap', role: 'passive', approxCost: '~$0.08' };

  // Resistors (check kΩ / MΩ before bare Ω!)
  if (/100\s*k/.test(s)) return { catalogId: 'passive_res_100k', label: '100 kΩ Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/47\s*k/.test(s)) return { catalogId: 'passive_res_47k', label: '47 kΩ Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/22\s*k/.test(s)) return { catalogId: 'passive_res_22k', label: '22 kΩ Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/10\s*k/.test(s)) return { catalogId: 'passive_res_10k', label: '10 kΩ Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/4\.7\s*k/.test(s)) return { catalogId: 'passive_res_4_7k', label: '4.7 kΩ Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/3\.3\s*k/.test(s)) return { catalogId: 'passive_res_3_3k', label: '3.3 kΩ Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/2\.2\s*k/.test(s)) return { catalogId: 'passive_res_2_2k', label: '2.2 kΩ Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/(?:^|\b)1\s*k/.test(s)) return { catalogId: 'passive_res_1k', label: '1 kΩ Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/680\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_680_ohm', label: '680 Ω Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/470\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_470_ohm', label: '470 Ω Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/330\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_330_ohm', label: '330 Ω Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/220\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_220_ohm', label: '220 Ω Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/150\s*[Ωω]?\s*0\.1/.test(s)) return { catalogId: 'passive_res_150_01pct', label: '150 Ω 0.1% Shunt Resistor', role: 'passive', approxCost: '~$0.80' };
  if (/150\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_150_ohm', label: '150 Ω 1% Resistor', role: 'passive', approxCost: '~$0.03' };
  if (/120\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_120_ohm', label: '120 Ω Termination Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/100\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_100_ohm', label: '100 Ω Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/47\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_47_ohm', label: '47 Ω Resistor', role: 'passive', approxCost: '~$0.02' };
  if (/33\s*[Ωω]?/.test(s)) return { catalogId: 'passive_res_33_ohm', label: '33 Ω Resistor', role: 'passive', approxCost: '~$0.02' };

  return null;
}

/**
 * Extracts a clean, deduplicated Bill of Materials (intermediate boards, ICs, connectors,
 * and key passives) directly from the currently rendered SchematicGraph.
 */
export function extractSchematicParts(graph: SchematicGraph): CatalogPartRef[] {
  const seen = new Set<string>();
  const primary: CatalogPartRef[] = [];
  const passives: CatalogPartRef[] = [];

  const pushUnique = (list: CatalogPartRef[], ref: CatalogPartRef | null) => {
    if (!ref || seen.has(ref.catalogId)) return;
    seen.add(ref.catalogId);
    list.push(ref);
  };

  for (const box of graph.boxes) {
    pushUnique(primary, resolveBoxCatalogRef(box));
  }

  const allSeries = [
    ...graph.picoToBox.flatMap((w) => w.seriesParts ?? []),
    ...graph.picoToTarget.flatMap((w) => w.seriesParts ?? []),
    ...graph.boxToBox.flatMap((w) => w.seriesParts ?? []),
    ...graph.boxToTarget.flatMap((w) => w.seriesParts ?? []),
  ];
  for (const sp of allSeries) {
    pushUnique(passives, resolvePassiveLabelCatalogRef(sp.label));
  }

  for (const br of graph.railBridges) {
    pushUnique(passives, resolvePassiveLabelCatalogRef(br.label));
  }
  for (const bb of graph.busBridges ?? []) {
    pushUnique(passives, resolvePassiveLabelCatalogRef(bb.label));
  }

  return [...primary, ...passives];
}

/**
 * Builds a Discrete / Simple-Electronics alternative for any SchematicGraph containing
 * specialized breakout boards, jumper PCBs, or harder-to-source modules — while strictly
 * preserving galvanic isolation on mains / hot-chassis circuits.
 */
export function applyDiscreteSubstitutions(
  raw: SchematicGraph,
  boardProfile: McuBoardProfile,
): DiscreteTransformResult {
  const is5v = boardProfile.logic_voltage_v >= 4.5;
  const substitutions: DiscreteSubstitutionNote[] = [];

  let boxes: IntermediateBox[] = raw.boxes.map((b) => ({
    ...b,
    leftPins: b.leftPins.map((p) => ({ ...p })),
    rightPins: b.rightPins.map((p) => ({ ...p })),
    bottomPins: b.bottomPins?.map((p) => ({ ...p })),
    rowGaps: b.rowGaps ? { ...b.rowGaps } : undefined,
  }));
  let picoToBox: PicoToBoxWire[] = raw.picoToBox.map((w) => ({
    ...w,
    seriesParts: w.seriesParts ? w.seriesParts.map((s) => ({ ...s })) : undefined,
  }));
  const boxToBox: BoxToBoxWire[] = raw.boxToBox.map((w) => ({
    ...w,
    seriesParts: w.seriesParts ? w.seriesParts.map((s) => ({ ...s })) : undefined,
  }));
  const boxToTarget = raw.boxToTarget.map((w) => ({
    ...w,
    seriesParts: w.seriesParts ? w.seriesParts.map((s) => ({ ...s })) : undefined,
  }));
  const picoToTarget = raw.picoToTarget.map((w) => ({
    ...w,
    seriesParts: w.seriesParts ? w.seriesParts.map((s) => ({ ...s })) : undefined,
  }));
  const railBridges: RailBridgePart[] = raw.railBridges.map((r) => ({ ...r }));
  const busBridges = raw.busBridges ? raw.busBridges.map((b) => ({ ...b })) : [];

  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    const blob = `${box.id} ${box.title} ${box.subtitle ?? ''}`.toLowerCase();

    // 1. MCP4725 / GP8403 I2C DAC Breakout -> MCU PWM + 2-Stage RC Low-Pass Filter (2x 10k + 2x 1uF)
    if (/\bmcp4725\b|\bgp8403\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = '2-Stage PWM RC Filter';
      box.subtitle = '2× 10 kΩ + 2× 1 µF · No DAC IC';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_cap_1uf';
      box.isDiscreteSubstitute = true;
      box.leftPins = [
        { id: 'pwm_in', label: 'PWM (20 kHz)', side: 'left', color: '#38bdf8' },
        { id: 'gnd', label: 'GND (2× 1 µF)', side: 'left', color: '#94a3b8' },
      ];
      box.rowGaps = { 0: 52 };

      // Replace I2C SDA/SCL/VCC/GND wires to this box with PWM + 10k series + 1uF shunt + GND
      picoToBox = picoToBox.filter((w) => w.toBoxId !== box.id);
      const pwmWireId = `w_disc_pwm_${box.id}`;
      const gndWireId = `w_disc_pwmg_${box.id}`;
      picoToBox.push(
        {
          id: pwmWireId,
          picoPhys: 19, // GP14 (remapped cleanly per board)
          picoTag: 'GP14',
          toBoxId: box.id,
          toPinId: 'pwm_in',
          color: '#38bdf8',
          seriesParts: [{ label: '10 kΩ', partType: 'resistor' }],
        },
        {
          id: gndWireId,
          picoPhys: 38,
          picoTag: 'GND',
          toBoxId: box.id,
          toPinId: 'gnd',
          color: '#94a3b8',
          dashed: true,
        },
      );
      railBridges.push({
        id: `br_disc_rc_${box.id}`,
        label: '1 µF',
        partType: 'capacitor',
        fromWireId: pwmWireId,
        toRailPhys: 38,
        toRailTag: 'GND',
        toWireId: gndWireId,
        sideOfSeries: 'box',
      });
      substitutions.push({
        from: oldTitle,
        to: 'PWM + 2-Stage RC Filter (2× 10 kΩ + 2× 1 µF)',
        savings: '~$5–8 → ~$0.25',
        summary: 'Drives the LM358 gain stage directly from a 20 kHz MCU PWM pin filtered by two 10 kΩ + 1 µF stages — no I2C DAC breakout needed.',
        caveat: '~5 mV ripple & ~50 ms settling vs. a 12-bit MCP4725 DAC.',
      });
      continue;
    }

    // 2. SP3485 3.3V RS-485 Breakout -> Ubiquitous $0.50 5V MAX485 + 2.2k/3.3k Divider on RO (on 3.3V MCUs)
    if (/\bsp3485\b|\bmax3485\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'MAX485 (5V DIP-8)';
      box.subtitle = is5v ? 'Ubiquitous 5V RS-485' : '5V Rail + 2.2k/3.3k RX Div';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_max485';
      box.isDiscreteSubstitute = true;

      for (const lp of box.leftPins) {
        if (/vcc/i.test(lp.label)) lp.label = 'VCC (5V)';
      }

      const rxWire = picoToBox.find((w) => w.toBoxId === box.id && (w.toPinId === 'ro' || /rx|ro/i.test(w.toPinId)));
      const vccWire = picoToBox.find((w) => w.toBoxId === box.id && /vcc/i.test(w.toPinId));

      if (vccWire) {
        vccWire.picoPhys = 40;
        vccWire.picoTag = '5V';
        vccWire.color = '#f43f5e';
      }
      if (rxWire && !is5v) {
        rxWire.seriesParts = [...(rxWire.seriesParts ?? []), { label: '2.2 kΩ', partType: 'resistor' }];
        box.rowGaps = { ...(box.rowGaps ?? {}), 1: 54 };
        railBridges.push({
          id: `br_disc_m485_${box.id}`,
          label: '3.3 kΩ',
          partType: 'resistor',
          fromWireId: rxWire.id,
          toRailPhys: 38,
          toRailTag: 'GND',
          sideOfSeries: 'pico',
        });
      }
      substitutions.push({
        from: oldTitle,
        to: is5v ? 'MAX485 5V DIP-8' : 'MAX485 (5V) + 2.2 kΩ / 3.3 kΩ RX Divider',
        savings: '~$8 → ~$0.50',
        summary: is5v
          ? 'Replaces 3.3V SP3485 breakout with an everywhere-available $0.50 5V MAX485 directly on 5V logic.'
          : 'Replaces harder-to-find 3.3V SP3485 with a $0.50 5V MAX485 (powered from 5V rail); 3.3V TX drives DI cleanly (>2.0V VIH) while 2.2 kΩ / 3.3 kΩ clamps 5V RO safely to 3.0V.',
      });
      continue;
    }

    // 3. MAX3232 RS-232 Breakout -> 2x 2N2222A + 1N4148 Clamp Discrete RS-232
    if (/\bmax3232\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = '2× 2N2222A RS-232';
      box.subtitle = 'Discrete BJT + 1N4148 Clamp';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_trans_2n2222a';
      box.isDiscreteSubstitute = true;

      const rxWire = picoToBox.find((w) => w.toBoxId === box.id && /rx/i.test(w.toPinId));
      const txWire = picoToBox.find((w) => w.toBoxId === box.id && /tx/i.test(w.toPinId));
      if (txWire) {
        txWire.seriesParts = [...(txWire.seriesParts ?? []), { label: '1 kΩ', partType: 'resistor' }];
      }
      if (rxWire) {
        rxWire.seriesParts = [...(rxWire.seriesParts ?? []), { label: '4.7 kΩ', partType: 'resistor' }];
      }
      const b2bRx = boxToBox.find((w) => w.fromBoxId === box.id && /r1i|rx/i.test(w.fromPinId));
      if (b2bRx) {
        b2bRx.seriesParts = [...(b2bRx.seriesParts ?? []), { label: '10 kΩ', partType: 'resistor' }];
      }
      substitutions.push({
        from: oldTitle,
        to: '2× 2N2222A NPN + 1N4148 + 10 kΩ / 4.7 kΩ / 1 kΩ',
        savings: '~$5 → ~$0.35',
        summary: 'Inverts & clamps ±12V RS-232 RX safely via 10 kΩ + 1N4148 + 2N2222A, and drives inverted 0–5V TX for short bench runs.',
        caveat: 'Best for short bench cables (≤2 m, ≤38400 baud); keep MAX3232 for long runs or instruments requiring strict −5V swing.',
      });
      continue;
    }

    // 4. QwiicBus PCA9615 Differential I2C Breakout -> Slow-Clock I2C over Cut Cat5e (2.2k pull-ups + 100Ω damping)
    if (/\bpca9615\b|qwiicbus/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'Cat5e Slow-I2C Tap';
      box.subtitle = '10–25 kHz · 2.2 kΩ + 100 Ω';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_cat5_patch_cable';
      box.isDiscreteSubstitute = true;
      box.rowGaps = { 0: 54, 1: 54 };
      for (const rp of box.rightPins) {
        if (/dsda/i.test(rp.id)) rp.label = 'Blue Pair (SDA+GND)';
        else if (/dscl/i.test(rp.id)) rp.label = 'Org Pair (SCL+3V3)';
        else if (/pwr/i.test(rp.id)) rp.label = 'Brn Pair (3V3+GND)';
      }

      const vccWire = picoToBox.find((w) => w.toBoxId === box.id && /vcc|3v3/i.test(w.toPinId));
      let i2cSlot = 0;
      for (const w of picoToBox) {
        if (w.toBoxId === box.id && (/sda|scl/i.test(w.toPinId))) {
          w.seriesParts = [...(w.seriesParts ?? []), { label: '100 Ω', partType: 'resistor' }];
          railBridges.push({
            id: `br_disc_i2c_${w.id}`,
            label: '2.2 kΩ',
            partType: 'resistor',
            fromWireId: w.id,
            toRailPhys: 36,
            toRailTag: is5v ? '5V' : '3V3',
            toWireId: vccWire?.id,
            sideOfSeries: 'box',
            slot: i2cSlot++,
          });
        }
      }
      substitutions.push({
        from: oldTitle,
        to: 'Cut Cat5e Cable + 2× 2.2 kΩ Pull-Ups + 2× 100 Ω Series R',
        savings: '~$25 (pair) → ~$1.10',
        summary: 'Pair SDA+GND and SCL+3V3 on separate Cat5e twisted pairs, add 2.2 kΩ pull-ups & 100 Ω damping resistors, and set I2C clock to 10–25 kHz.',
        caveat: 'Reliable up to ~15–30 ft; keep PCA9615 for 50–100 ft or electrically noisy rooms.',
      });
      continue;
    }

    // 5. AM26LS32 Quad RS-422 Receiver IC -> LM393 Dual Comparator / Divider Tap
    if (/\bam26ls32\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'LM393 Dual Comparator';
      box.subtitle = 'DIP-8 · Open-Coll → 3.3V Safe';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_lm393_comp';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'LM393 Dual Comparator (DIP-8) + 4.7 kΩ Pull-Ups',
        savings: '~$2–5 → ~$0.30',
        summary: 'Jellybean LM393 open-collector outputs pull up directly to your MCU logic rail (3.3V or 5V) while retaining differential A+/A- & B+/B- noise rejection with 120 Ω termination.',
        caveat: 'Good up to ~200 kHz quadrature; keep AM26LS32 for >1 MHz high-speed laser interferometers.',
      });
      continue;
    }

    // 6. HW-803 / JQC-3F 5V Relay Module -> Bare 5V SPDT Relay (SRD-05VDC-SL-C) + 1N4007 Flyback
    if (/\bhw-?803\b|\bjqc-?3f\b|5v relay module/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'Bare 5V SPDT Relay';
      box.subtitle = 'SRD-05VDC + 1N4007 Flyback';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_srd05_relay';
      box.isDiscreteSubstitute = true;
      for (const lp of box.leftPins) {
        if (/dc\+|vcc/i.test(lp.label)) lp.label = 'Coil + (+5V)';
        else if (/in\b/i.test(lp.label)) lp.label = 'Coil − (BJT C)';
      }
      // Note 1N4007 flyback across coil via bridge between +5V wire and collector wire
      const vccW = picoToBox.find((w) => w.toBoxId === box.id && /vcc/i.test(w.toPinId));
      if (vccW) {
        vccW.seriesParts = [...(vccW.seriesParts ?? []), { label: '1N4007', partType: 'diode' }];
      }
      substitutions.push({
        from: oldTitle,
        to: 'Bare 5V SPDT Relay (SRD-05VDC) + 1N4007 Flyback Diode',
        savings: '~$3–5 → ~$0.60',
        summary: 'Replaces the pre-assembled HW-803 PCB with a bare through-hole 5V relay + 1N4007 flyback diode across the coil (stripe to +5V), switched by the 2N2222A transistor.',
      });
      continue;
    }

    // 7. MAX31865 RTD Breakout -> LM358 RTD Bridge + 1 kΩ Ref -> MCU ADC
    if (/\bmax31865\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'LM358 RTD Bridge Amp';
      box.subtitle = '1 kΩ Ref + 100 nF → ADC';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_lm358_opamp';
      box.isDiscreteSubstitute = true;
      box.leftPins = [
        { id: 'vout', label: 'Bridge Out (ADC)', side: 'left', color: '#10b981' },
        { id: 'vcc', label: 'VCC (3V3)', side: 'left', color: '#f59e0b' },
        { id: 'gnd', label: 'AGND', side: 'left', color: '#94a3b8' },
      ];
      box.rowGaps = { 0: 50 };
      picoToBox = picoToBox.filter((w) => w.toBoxId !== box.id);
      const adcWId = `w_disc_rtd_adc_${box.id}`;
      const gndWId = `w_disc_rtd_gnd_${box.id}`;
      picoToBox.push(
        {
          id: adcWId,
          picoPhys: 31,
          picoTag: 'GP26',
          toBoxId: box.id,
          toPinId: 'vout',
          color: '#10b981',
          seriesParts: [{ label: '1 kΩ', partType: 'resistor' }],
        },
        {
          id: `w_disc_rtd_vcc_${box.id}`,
          picoPhys: 36,
          picoTag: '3V3',
          toBoxId: box.id,
          toPinId: 'vcc',
          color: '#f59e0b',
        },
        {
          id: gndWId,
          picoPhys: 33,
          picoTag: 'AGND',
          toBoxId: box.id,
          toPinId: 'gnd',
          color: '#94a3b8',
          dashed: true,
        },
      );
      railBridges.push({
        id: `br_disc_rtd_${box.id}`,
        label: '100 nF',
        partType: 'capacitor',
        fromWireId: adcWId,
        toRailPhys: 33,
        toRailTag: 'AGND',
        toWireId: gndWId,
        sideOfSeries: 'pico',
      });
      substitutions.push({
        from: oldTitle,
        to: 'LM358 Op-Amp + 1 kΩ Reference Bridge → MCU ADC',
        savings: '~$12–15 → ~$0.40',
        summary: 'Replaces the SPI MAX31865 board with a 1 kΩ divider + LM358 gain stage feeding your MCU ADC directly.',
        caveat: '~0.5–1°C resolution vs. 0.03°C on MAX31865 (not suitable for Linux Pi without an ADC).',
      });
      continue;
    }

    // 8. BSS138 / TXS0108E / 74AHCT125 Level Shifter Breakouts -> Discrete 2N7000 + 10 kΩ Pull-Ups
    if (/\bbss138\b|\btxs0108\b|\b74ahct125\b|level\s*shift/.test(blob)) {
      const oldTitle = box.title;
      box.title = '2N7000 + 2× 10 kΩ';
      box.subtitle = 'Discrete Level Shifter';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_trans_2n7000';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'TO-92 2N7000 MOSFET + 2× 10 kΩ Pull-Ups (per line)',
        savings: '~$3–6 → ~$0.20',
        summary: 'Classic NXP AN97055 single-MOSFET bidirectional shifter (Gate→3V3, Source→3.3V side, Drain→5V side). For one-way 5V→3.3V inputs, just use a 2.2 kΩ / 3.3 kΩ resistor divider!',
      });
      continue;
    }

    // 9. Photovoltaic TIA + BNC -> Breadboard LM358 DIP-8 TIA + Cut RG-58 Coax
    if (/photovoltaic tia/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'LM358 DIP-8 TIA';
      box.subtitle = '100 kΩ || 100 pF + Cut Coax';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_lm358_opamp';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'LM358 DIP-8 + 100 kΩ + 100 pF + Cut RG-58 Coax',
        savings: '~$8–20 → ~$0.50',
        summary: 'Build the zero-bias photovoltaic TIA right on a breadboard using a $0.30 DIP-8 LM358 (100 kΩ || 100 pF feedback) and a stripped coax lead.',
      });
      continue;
    }

    // 10. 4–20 mA Receiver (0.1% shunt module) -> Standard 1% E12 Resistors (100 Ω + 47 Ω = 147 Ω) + 3.3V Zener
    if (/4–20\s*ma receiver|4-20\s*ma receiver/.test(blob)) {
      const oldTitle = box.title;
      box.title = is5v ? '220 Ω 1% + Terminals' : '100Ω+47Ω Shunt (147Ω)';
      box.subtitle = is5v ? 'Std 1% Resistor → 0.88–4.4V' : 'Std 1% E12 + 100 nF + Zener';
      box.accentColor = '#10b981';
      box.catalogId = is5v ? 'passive_res_220_ohm' : 'passive_res_100_ohm';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: is5v ? 'Standard 220 Ω 1% Resistor + Screw Terminal' : '100 Ω + 47 Ω 1% E12 Resistors in Series (147 Ω) + 3.3V Zener',
        savings: '~$5–10 → ~$0.15',
        summary: is5v
          ? 'Uses a standard 220 Ω 1% resistor directly across the screw terminals (0.88V–4.40V) with software calibration.'
          : 'Replaces a specialty 0.1% 150 Ω shunt board with two common 1% resistors in series (100 Ω + 47 Ω = 147 Ω → 0.59V–2.94V); calibrate exact resistance in MCUHive!',
      });
      continue;
    }

    // 11. Connector Breakout / Jumper Boards -> Cut Patch Cables / Solder-Cup / Screw Terminals / Spade Crimps
    if (/\brj45\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'Cut Cat5e + Terminals';
      box.subtitle = 'T568B Colors · No Breakout PCB';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_cat5_patch_cable';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'Stripped Cat5e Patch Cable + Screw Terminals',
        savings: '~$5–8 → ~$1',
        summary: 'Cut any spare Ethernet cord and land T568B pairs directly on screw terminals or breadboard headers (P4=Blue, P5=Blu/Wht, P7/8=Brown).',
      });
      continue;
    }

    if (/\brj11\b|\brj12\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'Cut Phone Cord + Term';
      box.subtitle = 'Yel/Grn/Red/Blk · No PCB';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_rj11_cord_cut';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'Stripped 4/6-Wire Phone Cord + Screw Terminals',
        savings: '~$5–8 → ~$1',
        summary: 'Strip one end of an ordinary RJ11/RJ12 phone cable and terminate directly on breadboard pins or screw terminals — verify continuity with a multimeter first.',
      });
      continue;
    }

    if (/\bdb15\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'Cut DB15/VGA + Term';
      box.subtitle = 'Direct Solder-Cup / Screw Term';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_terminal_2pin';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'Solder-Cup DB15 Plug or Cut Cable + Screw Terminals',
        savings: '~$8–12 → ~$1',
        summary: 'Use a $1 solder-cup DB15 plug (pin numbers molded beside each cup) or strip a donor cable into screw terminals instead of a DB15 breakout board.',
      });
      continue;
    }

    if (/\bdb9\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'Cut DB9 / Solder-Cup';
      box.subtitle = 'Direct Pins + Screw Terminals';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_terminal_2pin';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'Solder-Cup DB9 Plug or Cut Serial Cable + Terminals',
        savings: '~$5–8 → ~$1',
        summary: 'Solder jumper wires directly to a $1 DB9 solder-cup connector or strip an old serial cable into screw terminals.',
      });
      continue;
    }

    if (/\bbnc\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'Cut RG-58 Coax + Term';
      box.subtitle = 'Center + Braid · No BNC PCB';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_terminal_2pin';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'Cut BNC Coax Pigtail (Center + Braid) + Screw Terminal',
        savings: '~$5–8 → ~$0.50',
        summary: 'Strip one end of a standard RG-58 BNC patch cable (center wire = signal, braided shield = AGND) directly into screw terminals or a breadboard.',
      });
      continue;
    }

    if (/\bm12\b/.test(blob)) {
      const oldTitle = box.title;
      box.title = 'M12 Flying Leads';
      box.subtitle = '1=Brn 3=Blu 4=Blk · Screw Term';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_basic_terminal_2pin';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: 'Direct Cut M12 Pigtail Leads + Screw Terminals',
        savings: '~$8–12 → ~$0.30',
        summary: 'Land the standard IEC color-coded cable leads (Brown=+24V, Blue=0V, Black=Signal) directly on a 3-pin screw terminal strip.',
      });
      continue;
    }

    if (/din\s*43650/.test(blob)) {
      const oldTitle = box.title;
      box.title = '6.3mm Spades + 1N4007';
      box.subtitle = 'Direct on Solenoid Blades';
      box.accentColor = '#10b981';
      box.catalogId = 'passive_diode_1n4007';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: oldTitle,
        to: '6.3 mm Female Spade Crimps + 1N4007 Across Coil Blades',
        savings: '~$6–10 → ~$0.25',
        summary: 'Crimp standard 1/4" insulated female quick-disconnects directly onto the solenoid blades with a 1N4007 flyback diode right across Pin 1 & Pin 2.',
      });
      continue;
    }

    if (/\bsct-?013\b/.test(blob)) {
      const oldTitle = box.title;
      box.subtitle = 'Cut TRS Leads · 2×10k + 10µF';
      box.accentColor = '#10b981';
      box.isDiscreteSubstitute = true;
      substitutions.push({
        from: '3.5mm TRS Jack Breakout (for SCT-013)',
        to: 'Cut 3.5mm Plug Leads / Direct Tip+Sleeve + 2× 10 kΩ + 10 µF',
        savings: '~$4 → ~$0.20',
        summary: 'Keeps the safe non-invasive SCT-013 clamp, but replaces the 3.5mm TRS PCB breakout with direct stripped tip/sleeve leads into screw terminals + two 10 kΩ resistors + 10 µF cap.',
      });
      continue;
    }
  }

  return {
    graph: {
      ...raw,
      boxes,
      picoToBox,
      boxToBox,
      boxToTarget,
      picoToTarget,
      railBridges,
      busBridges,
    },
    hasDiscreteOption: substitutions.length > 0,
    substitutions,
  };
}
