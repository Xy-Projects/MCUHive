import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Cpu,
  Download,
  Eye,
  Play,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  PinBinding,
  SpiSlaveConfig,
  SpiSlaveIndexOp,
  SpiSlaveRegenPolicy,
  SpiSlaveResponseMode,
  SpiSlaveRule,
} from '../types';

interface SpiSlaveResponderPanelProps {
  value: SpiSlaveConfig | null;
  pins: PinBinding[];
  onChange: (next: SpiSlaveConfig | null) => void;
  onEnsurePins: (
    reqs: Array<{ role: string; mode: string; pull?: PinBinding['pull']; preferredGpio?: number }>,
  ) => void;
  canRunTest?: boolean;
  deviceOnline?: boolean;
  onTestSpiSlave?: () => void;
}

const RP2_SPI0 = {
  mosi: [0, 4, 16, 20], // PL022 RX (Slave MOSI <- Master MOSI)
  cs: [1, 5, 17, 21],   // PL022 CSn
  sck: [2, 6, 18],      // PL022 SCK
  miso: [3, 7, 19],     // PL022 TX (Slave MISO -> Master MISO)
};

const RP2_SPI1 = {
  mosi: [8, 12],
  cs: [9, 13],
  sck: [10, 14],
  miso: [11, 15],
};

function makeRuleId(): string {
  return `spis-${Math.random().toString(36).slice(2, 9)}`;
}

/** Parses space/comma/newline hex or pasted C byte arrays like `{ 0x01, 0xA5, 0xFF }` into byte numbers. */
export function parseHexOrCArray(input?: string | null): number[] {
  if (!input) return [];
  let s = input.trim();
  if (s.toLowerCase().startsWith('hex:')) s = s.slice(4);
  s = s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  s = s.replace(/[{}\[\];,\r\n\t]+/g, ' ').trim();
  if (!s) return [];
  const out: number[] = [];
  for (const tok of s.split(/\s+/)) {
    if (!tok) continue;
    const clean = tok.toLowerCase().startsWith('0x') ? tok.slice(2) : tok;
    if (!/^[0-9a-f]+$/i.test(clean)) continue;
    if (clean.length <= 2) {
      out.push(parseInt(clean, 16) & 0xff);
    } else {
      for (let i = 0; i < clean.length; i += 2) {
        const pair = clean.slice(i, i + 2);
        if (pair) out.push(parseInt(pair, 16) & 0xff);
      }
    }
  }
  return out;
}

function formatHexBytes(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

function parseUint32Hex(input?: string | null, fallback = 0xa53c91e7): number {
  if (!input) return fallback >>> 0;
  const s = input.trim();
  const v = s.toLowerCase().startsWith('0x') ? parseInt(s.slice(2), 16) : parseInt(s, 0);
  if (!Number.isFinite(v) || Number.isNaN(v)) return fallback >>> 0;
  return v >>> 0;
}

/** Exact browser implementation of xorshift32 + LUT response builder (matches Pico C & MicroPython bit-for-bit). */
export function previewLutRandomResponse(rule: SpiSlaveRule, timeSeedXor?: number): number[] {
  const tlen = Math.min(1024, Math.max(1, Math.floor(rule.total_length ?? 128)));
  const buf = new Array<number>(tlen).fill(0);
  let rng = parseUint32Hex(rule.rng_seed_hex, 0xa53c91e7);
  if (rule.rng_mix_time !== false) {
    const mix = timeSeedXor !== undefined ? timeSeedXor : Math.floor(performance.now() * 1000);
    rng = (rng ^ (mix >>> 0)) >>> 0;
  }
  if (rng === 0) rng = 0xa53c91e7;

  const rs = Math.max(0, Math.min(tlen, Math.floor(rule.random_start ?? 64)));
  const re = Math.max(rs, Math.min(tlen, Math.floor(rule.random_end ?? tlen)));
  for (let i = rs; i < re; i++) {
    rng = (rng ^ ((rng << 13) >>> 0)) >>> 0;
    rng = (rng ^ (rng >>> 17)) >>> 0;
    rng = (rng ^ ((rng << 5) >>> 0)) >>> 0;
    buf[i] = rng & 0xff;
  }

  const lut = parseHexOrCArray(rule.lut_hex);
  if (lut.length > 0) {
    const cs = Math.max(0, Math.min(tlen, Math.floor(rule.calc_start ?? 3)));
    const ce = Math.max(cs, Math.min(tlen, Math.floor(rule.calc_end ?? rs)));
    const soff = Math.trunc(rule.calc_source_offset ?? 64);
    const op = rule.calc_index_op ?? 'add_i';
    for (let i = cs; i < ce; i++) {
      const si = i + soff;
      const sv = si >= 0 && si < tlen ? buf[si] : 0;
      let idx: number;
      if (op === 'xor_i') idx = (sv ^ i) & 0xff;
      else if (op === 'sub_i') idx = (sv - i) & 0xff;
      else if (op === 'direct') idx = sv & 0xff;
      else idx = (sv + i) & 0xff;
      buf[i] = lut[idx % lut.length];
    }
  }

  const hdr = parseHexOrCArray(rule.header_hex);
  const hoff = Math.max(0, Math.min(tlen, Math.floor(rule.header_offset ?? 0)));
  for (let k = 0; k < hdr.length; k++) {
    if (hoff + k < tlen) buf[hoff + k] = hdr[k];
  }
  return buf;
}

function sanitizeCIdent(name: string, fallback: string): string {
  const cleaned = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `R_${cleaned}` : cleaned;
}

function detectRp2SpiBus(pins: PinBinding[]): {
  spiId: 0 | 1 | null;
  sck?: number;
  mosi?: number;
  miso?: number;
  cs?: number;
  valid: boolean;
  message: string;
} {
  const byMode = new Map<string, number>();
  for (const p of pins) byMode.set(p.mode, p.gpio);
  const sck = byMode.get('spi_sck');
  const mosi = byMode.get('spi_mosi');
  const miso = byMode.get('spi_miso');
  const cs = byMode.get('spi_cs');
  if (sck == null || mosi == null || miso == null || cs == null) {
    return {
      spiId: null,
      sck,
      mosi,
      miso,
      cs,
      valid: false,
      message: 'Bind spi_mosi (SPIx RX), spi_cs (SPIx CSn), spi_sck (SPIx SCK), and spi_miso (SPIx TX).',
    };
  }
  if (
    RP2_SPI0.sck.includes(sck) &&
    RP2_SPI0.mosi.includes(mosi) &&
    RP2_SPI0.miso.includes(miso) &&
    RP2_SPI0.cs.includes(cs)
  ) {
    return {
      spiId: 0,
      sck,
      mosi,
      miso,
      cs,
      valid: true,
      message: `SPI0 hardware slave ready: MOSI(RX)←GP${mosi} · CS←GP${cs} · SCK←GP${sck} · MISO(TX)→GP${miso}`,
    };
  }
  if (
    RP2_SPI1.sck.includes(sck) &&
    RP2_SPI1.mosi.includes(mosi) &&
    RP2_SPI1.miso.includes(miso) &&
    RP2_SPI1.cs.includes(cs)
  ) {
    return {
      spiId: 1,
      sck,
      mosi,
      miso,
      cs,
      valid: true,
      message: `SPI1 hardware slave ready: MOSI(RX)←GP${mosi} · CS←GP${cs} · SCK←GP${sck} · MISO(TX)→GP${miso}`,
    };
  }
  return {
    spiId: null,
    sck,
    mosi,
    miso,
    cs,
    valid: false,
    message:
      'Chosen GPIOs are not a valid RP2040/RP2350 SPI0 or SPI1 hardware slave group. Valid SPI0: MOSI=0/4/16/20, CS=1/5/17/21, SCK=2/6/18, MISO=3/7/19.',
  };
}

export function generatePicoSdkSpiSlaveC(cfg: SpiSlaveConfig, pins: PinBinding[]): string {
  const det = detectRp2SpiBus(pins);
  const spiPort = det.spiId === 1 ? 'spi1' : 'spi0';
  const pinMosi = det.mosi ?? 16;
  const pinCs = det.cs ?? 17;
  const pinSck = det.sck ?? 18;
  const pinMiso = det.miso ?? 19;
  const mode = (cfg.spi_mode ?? 0) & 3;
  const baudHz = Math.min(10000000, Math.max(10000, Math.floor(cfg.spi_baud_hz ?? 1000000)));
  const bitOrder = (cfg.bit_order ?? 'msb') === 'lsb' ? 'SPI_LSB_FIRST' : 'SPI_MSB_FIRST';
  const cpol = (mode >> 1) & 1 ? 'SPI_CPOL_1' : 'SPI_CPOL_0';
  const cpha = mode & 1 ? 'SPI_CPHA_1' : 'SPI_CPHA_0';
  const resetFifo = cfg.reset_fifo_on_cs_high !== false;
  const idleByte = parseHexOrCArray(cfg.idle_byte_hex ?? '0x00')[0] ?? 0x00;
  const activeRules = (cfg.rules ?? []).filter(
    (r) => r.enabled !== false && parseHexOrCArray(r.command_hex).length > 0,
  );
  const anyDynamic = activeRules.some((r) => r.response_mode === 'lut_random');

  const lines: string[] = [
    '// Auto-generated by MCUHive — RP2040 / RP2350 Pico SDK Hardware SPI Slave Responder',
    '// Wiring (Pico as SPI Slave -> Consumer Board as SPI Master):',
    `//   Master MOSI -> Pico GP${pinMosi} (${spiPort.toUpperCase()} RX)`,
    `//   Master CS   -> Pico GP${pinCs} (${spiPort.toUpperCase()} CSn, ${cfg.cs_active_low ? 'active LOW' : 'active HIGH'})`,
    `//   Master SCK  -> Pico GP${pinSck} (${spiPort.toUpperCase()} SCK)`,
    `//   Master MISO <- Pico GP${pinMiso} (${spiPort.toUpperCase()} TX)`,
    '',
    '#include <stdint.h>',
    '#include <stdbool.h>',
    '#include <stddef.h>',
    '#include "pico/stdlib.h"',
    '#include "hardware/spi.h"',
  ];
  if (resetFifo) lines.push('#include "hardware/resets.h"');
  lines.push(
    '',
    `#define SPI_PORT      ${spiPort}`,
    `#define SPI_BAUD_HZ   ${baudHz}`,
    `#define PIN_MOSI_RX   ${pinMosi}`,
    `#define PIN_CS        ${pinCs}`,
    `#define PIN_SCK       ${pinSck}`,
    `#define PIN_MISO_TX   ${pinMiso}`,
    `#define SPI_IDLE_BYTE 0x${idleByte.toString(16).toUpperCase().padStart(2, '0')}`,
    '',
  );

  if (anyDynamic) {
    const firstDyn = activeRules.find((r) => r.response_mode === 'lut_random');
    const initSeed = parseUint32Hex(firstDyn?.rng_seed_hex, 0xa53c91e7);
    lines.push(
      '// xorshift32 pseudo-random generator',
      `static uint32_t rng_state = 0x${initSeed.toString(16).toUpperCase().padStart(8, '0')}u;`,
      '',
      'static uint8_t random_byte(void) {',
      '    rng_state ^= rng_state << 13;',
      '    rng_state ^= rng_state >> 17;',
      '    rng_state ^= rng_state << 5;',
      '    return (uint8_t)rng_state;',
      '}',
      '',
    );
  }

  const ruleDefs = activeRules.map((r, i) => {
    const ident = sanitizeCIdent(r.name || `RULE_${i + 1}`, `RULE_${i + 1}`);
    const cmd = parseHexOrCArray(r.command_hex)[0] ?? 0;
    const dummy = Math.max(0, Math.floor(r.dummy_bytes || 0));
    const fill = parseHexOrCArray(r.dummy_fill_hex)[0] ?? idleByte;
    const isDyn = r.response_mode === 'lut_random';
    const tlen = isDyn
      ? Math.min(1024, Math.max(1, Math.floor(r.total_length ?? 128)))
      : parseHexOrCArray(r.response_hex).length;
    return { r, ident, cmd, dummy, fill, isDyn, tlen };
  });

  for (const rd of ruleDefs) {
    lines.push(`#define CMD_${rd.ident}   0x${rd.cmd.toString(16).toUpperCase().padStart(2, '0')}`);
    lines.push(`#define DUMMY_${rd.ident} ${rd.dummy}`);
    lines.push(`#define FILL_${rd.ident}  0x${rd.fill.toString(16).toUpperCase().padStart(2, '0')}`);
    if (rd.isDyn) {
      const lut = parseHexOrCArray(rd.r.lut_hex);
      const hdr = parseHexOrCArray(rd.r.header_hex);
      const hoff = Math.max(0, Math.min(rd.tlen, Math.floor(rd.r.header_offset ?? 0)));
      const rs = Math.max(0, Math.min(rd.tlen, Math.floor(rd.r.random_start ?? 64)));
      const re = Math.max(rs, Math.min(rd.tlen, Math.floor(rd.r.random_end ?? rd.tlen)));
      const cs = Math.max(0, Math.min(rd.tlen, Math.floor(rd.r.calc_start ?? 3)));
      const ce = Math.max(cs, Math.min(rd.tlen, Math.floor(rd.r.calc_end ?? rs)));
      const soff = Math.trunc(rd.r.calc_source_offset ?? 64);
      const op = rd.r.calc_index_op ?? 'add_i';
      const expr =
        op === 'xor_i'
          ? '(uint8_t)(src ^ i)'
          : op === 'sub_i'
            ? '(uint8_t)(src - i)'
            : op === 'direct'
              ? 'src'
              : '(uint8_t)(src + i)';

      lines.push(`static uint8_t RESP_${rd.ident}[${rd.tlen}];`);
      if (lut.length > 0) {
        lines.push(`static const uint8_t LUT_${rd.ident}[${lut.length}] = {`);
        for (let off = 0; off < lut.length; off += 16) {
          const slice = lut
            .slice(off, off + 16)
            .map((b) => `0x${b.toString(16).toUpperCase().padStart(2, '0')}`)
            .join(', ');
          lines.push(`    ${slice}${off + 16 < lut.length ? ',' : ''}`);
        }
        lines.push('};');
      }
      lines.push(`static void init_resp_${rd.ident.toLowerCase()}(void) {`);
      lines.push(`    for (int i = ${rs}; i < ${re}; i++) RESP_${rd.ident}[i] = random_byte();`);
      if (lut.length > 0) {
        lines.push(`    for (int i = ${cs}; i < ${ce}; i++) {`);
        lines.push(`        int si = i + (${soff});`);
        lines.push(`        uint8_t src = (si >= 0 && si < ${rd.tlen}) ? RESP_${rd.ident}[si] : 0;`);
        lines.push(`        uint8_t idx = ${expr};`);
        lines.push(`        RESP_${rd.ident}[i] = LUT_${rd.ident}[idx % ${lut.length}];`);
        lines.push('    }');
      }
      for (let k = 0; k < hdr.length; k++) {
        if (hoff + k < rd.tlen) {
          lines.push(
            `    RESP_${rd.ident}[${hoff + k}] = 0x${hdr[k].toString(16).toUpperCase().padStart(2, '0')};`,
          );
        }
      }
      lines.push('}');
    } else {
      const resp = parseHexOrCArray(rd.r.response_hex);
      if (resp.length > 0) {
        lines.push(`static const uint8_t RESP_${rd.ident}[${resp.length}] = {`);
        for (let off = 0; off < resp.length; off += 16) {
          const slice = resp
            .slice(off, off + 16)
            .map((b) => `0x${b.toString(16).toUpperCase().padStart(2, '0')}`)
            .join(', ');
          lines.push(`    ${slice}${off + 16 < resp.length ? ',' : ''}`);
        }
        lines.push('};');
      } else {
        lines.push(`static const uint8_t RESP_${rd.ident}[1] = { SPI_IDLE_BYTE };`);
      }
    }
    lines.push('');
  }

  lines.push('typedef enum { STATE_COMMAND = 0, STATE_STREAM, STATE_DONE } spi_state_t;');
  lines.push('');
  lines.push('static void spi_slave_init_hw(void) {');
  lines.push('    spi_init(SPI_PORT, SPI_BAUD_HZ);');
  lines.push(`    spi_set_format(SPI_PORT, 8, ${cpol}, ${cpha}, ${bitOrder});`);
  lines.push('    spi_set_slave(SPI_PORT, true);');
  lines.push('    gpio_set_function(PIN_MOSI_RX, GPIO_FUNC_SPI);');
  lines.push('    gpio_set_function(PIN_CS,      GPIO_FUNC_SPI);');
  lines.push('    gpio_set_function(PIN_SCK,     GPIO_FUNC_SPI);');
  lines.push('    gpio_set_function(PIN_MISO_TX, GPIO_FUNC_SPI);');
  lines.push(`    gpio_set_pulls(PIN_CS, ${cfg.cs_active_low ? 'true, false' : 'false, true'});`);
  lines.push('}');
  lines.push('');
  lines.push('static inline bool cs_is_active(void) {');
  lines.push(`    return ${cfg.cs_active_low ? '!gpio_get(PIN_CS)' : 'gpio_get(PIN_CS)'};`);
  lines.push('}');
  lines.push('');
  lines.push('int main(void) {');
  lines.push('    stdio_init_all();');
  if (anyDynamic) {
    const anyMix = ruleDefs.some((rd) => rd.isDyn && rd.r.rng_mix_time !== false);
    if (anyMix) lines.push('    rng_state ^= time_us_32();');
    lines.push('    if (rng_state == 0) rng_state = 0xA53C91E7u;');
    for (const rd of ruleDefs) {
      if (rd.isDyn) lines.push(`    init_resp_${rd.ident.toLowerCase()}();`);
    }
  }
  lines.push('    spi_slave_init_hw();');
  lines.push('');
  lines.push('    while (true) {');
  lines.push('        while (!cs_is_active()) { tight_loop_contents(); }');
  lines.push('');
  lines.push('        spi_state_t state = STATE_COMMAND;');
  lines.push('        const uint8_t *active_resp = NULL;');
  lines.push('        size_t active_len = 0, dummy_target = 0, tx_pos = 0;');
  lines.push('        uint8_t dummy_fill = SPI_IDLE_BYTE;');
  lines.push('');
  lines.push('        while (cs_is_active()) {');
  lines.push('            if (spi_is_readable(SPI_PORT)) {');
  lines.push('                uint8_t received = (uint8_t)(spi_get_hw(SPI_PORT)->dr & 0xFF);');
  lines.push('                if (state == STATE_COMMAND) {');
  if (ruleDefs.length === 0) {
    lines.push('                    state = STATE_DONE;');
  } else {
    lines.push('                    switch (received) {');
    for (const rd of ruleDefs) {
      lines.push(`                        case CMD_${rd.ident}:`);
      lines.push(`                            active_resp = RESP_${rd.ident}; active_len = ${rd.tlen};`);
      lines.push(`                            dummy_target = DUMMY_${rd.ident}; dummy_fill = FILL_${rd.ident};`);
      lines.push('                            tx_pos = 0; state = STATE_STREAM; break;');
    }
    lines.push('                        default: state = STATE_DONE; break;');
    lines.push('                    }');
  }
  lines.push('                }');
  lines.push('                if (state == STATE_STREAM) {');
  lines.push('                    if (tx_pos < dummy_target) {');
  lines.push('                        if (spi_is_writable(SPI_PORT)) spi_get_hw(SPI_PORT)->dr = dummy_fill;');
  lines.push('                        tx_pos++;');
  lines.push('                    } else if (tx_pos < dummy_target + active_len) {');
  lines.push('                        if (spi_is_writable(SPI_PORT)) spi_get_hw(SPI_PORT)->dr = active_resp[tx_pos - dummy_target];');
  lines.push('                        tx_pos++;');
  lines.push('                    } else { state = STATE_DONE; }');
  lines.push('                }');
  lines.push('            }');
  lines.push('        }');
  for (const rd of ruleDefs) {
    if (rd.isDyn && rd.r.rng_regen_policy === 'per_transaction') {
      lines.push(`        init_resp_${rd.ident.toLowerCase()}();`);
    }
  }
  if (resetFifo) {
    lines.push('');
    lines.push('        // Flush TX/RX FIFOs so the next CS transaction starts byte-aligned');
    lines.push('        uint32_t cr0 = spi_get_hw(SPI_PORT)->cr0;');
    lines.push('        uint32_t cpsr = spi_get_hw(SPI_PORT)->cpsr;');
    lines.push(`        reset_block(${spiPort === 'spi1' ? 'RESETS_RESET_SPI1_BITS' : 'RESETS_RESET_SPI0_BITS'});`);
    lines.push(`        unreset_block_wait(${spiPort === 'spi1' ? 'RESETS_RESET_SPI1_BITS' : 'RESETS_RESET_SPI0_BITS'});`);
    lines.push('        spi_get_hw(SPI_PORT)->cr0 = cr0;');
    lines.push('        spi_get_hw(SPI_PORT)->cpsr = cpsr;');
    lines.push('        spi_get_hw(SPI_PORT)->cr1 = SPI_SSPCR1_MS_BITS | SPI_SSPCR1_SSE_BITS;');
  }
  lines.push('    }');
  lines.push('}');
  return lines.join('\n');
}

export const SpiSlaveResponderPanel: React.FC<SpiSlaveResponderPanelProps> = ({
  value,
  pins,
  onChange,
  onEnsurePins,
  canRunTest = false,
  deviceOnline = false,
  onTestSpiSlave,
}) => {
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [previews, setPreviews] = useState<Record<string, number[]>>({});

  const cfg: SpiSlaveConfig = value ?? {
    enabled: false,
    spi_mode: 0,
    spi_baud_hz: 1000000,
    bit_order: 'msb',
    cs_active_low: true,
    reset_fifo_on_cs_high: true,
    idle_byte_hex: '0x00',
    max_transaction_ms: 50,
    rules: [],
  };

  const pinStatus = useMemo(() => detectRp2SpiBus(pins), [pins]);
  const generatedC = useMemo(
    () => (showCode ? generatePicoSdkSpiSlaveC(cfg, pins) : ''),
    [showCode, cfg, pins],
  );

  const ensureSpi0Pins = () => {
    onEnsurePins([
      { role: 'spi_mosi', mode: 'spi_mosi', preferredGpio: 16 },
      { role: 'spi_cs', mode: 'spi_cs', preferredGpio: 17 },
      { role: 'spi_sck', mode: 'spi_sck', preferredGpio: 18 },
      { role: 'spi_miso', mode: 'spi_miso', preferredGpio: 19 },
    ]);
  };

  const patchCfg = (patch: Partial<SpiSlaveConfig>) => {
    onChange({ ...cfg, ...patch });
  };

  const updateRule = (idx: number, patch: Partial<SpiSlaveRule>) => {
    patchCfg({
      rules: cfg.rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)),
    });
  };

  const addRule = () => {
    patchCfg({
      enabled: true,
      rules: [
        ...cfg.rules,
        {
          id: makeRuleId(),
          enabled: true,
          name: `Command ${cfg.rules.length + 1}`,
          command_hex: '0x01',
          dummy_bytes: 0,
          dummy_fill_hex: null,
          response_mode: 'static',
          response_hex: '0x00',
          notes: '',
        },
      ],
    });
  };

  const loadDynamicLutTemplate = () => {
    ensureSpi0Pins();
    onChange({
      enabled: true,
      spi_mode: 0,
      spi_baud_hz: 1000000,
      bit_order: 'msb',
      cs_active_low: true,
      reset_fifo_on_cs_high: true,
      idle_byte_hex: '0x00',
      max_transaction_ms: 50,
      rules: [
        {
          id: makeRuleId(),
          enabled: true,
          name: 'STATUS',
          command_hex: '0xD7',
          dummy_bytes: 0,
          dummy_fill_hex: null,
          response_mode: 'static',
          response_hex: '0x8C',
          notes: 'Status register read -> returns single status byte',
        },
        {
          id: makeRuleId(),
          enabled: true,
          name: 'SECURITY',
          command_hex: '0x77',
          dummy_bytes: 3,
          dummy_fill_hex: '0x00',
          response_mode: 'lut_random',
          response_hex: '',
          total_length: 128,
          header_offset: 0,
          header_hex: '',
          random_start: 64,
          random_end: 128,
          rng_seed_hex: '0xA53C91E7',
          rng_mix_time: true,
          rng_regen_policy: 'on_init',
          calc_start: 3,
          calc_end: 64,
          calc_source_offset: 64,
          calc_index_op: 'add_i',
          lut_hex: '',
          notes: '3 dummy 0x00 bytes + 128B buffer: header[0..2], LUT(Response[i+64]+i)[3..63], xorshift32 PRNG[64..127]',
        },
        {
          id: makeRuleId(),
          enabled: false,
          name: 'DEVICEID',
          command_hex: '0x9F',
          dummy_bytes: 0,
          dummy_fill_hex: null,
          response_mode: 'static',
          response_hex: '0x1F 0x24 0x00',
          notes: 'Optional JEDEC Device ID command (enable if your host queries 0x9F)',
        },
      ],
    });
  };

  const handleCopyC = async () => {
    const code = generatePicoSdkSpiSlaveC(cfg, pins);
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleDownloadC = () => {
    const code = generatePicoSdkSpiSlaveC(cfg, pins);
    const blob = new Blob([code], { type: 'text/x-csrc' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'spi_slave_handshake.c';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      style={{
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-sm)',
        background: 'var(--bg-card)',
        padding: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--text-primary)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={cfg.enabled}
            onChange={(e) => {
              const nextEn = e.target.checked;
              if (nextEn && !pinStatus.valid) ensureSpi0Pins();
              patchCfg({ enabled: nextEn });
            }}
          />
          <Cpu size={13} color="var(--accent)" />
          <span>Always-On Hardware SPI Slave Responder (Pico acts as Peripheral)</span>
        </label>

        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{ fontSize: 10.5 }}
            onClick={loadDynamicLutTemplate}
          >
            <Sparkles size={11} /> Load Status + Dynamic LUT Security Template
          </button>
          {cfg.enabled && (
            <button
              type="button"
              className={`btn btn-sm ${showCode ? 'btn-primary' : ''}`}
              style={{ fontSize: 10.5 }}
              onClick={() => setShowCode((v) => !v)}
            >
              <Code2 size={11} /> {showCode ? 'Hide Pico SDK C Code' : 'Generate Pico SDK C Code'}
            </button>
          )}
        </div>
      </div>

      <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45 }}>
        Use this when the <strong>external consumer board is the SPI Master</strong> and the Pico must listen for{' '}
        <code>CS</code>, decode byte 0 (e.g. <code>CMD_STATUS</code> / <code>CMD_SECURITY</code> / <code>CMD_DEVICEID</code>), shift out optional dummy lead-in bytes, and stream either a <strong>static hex payload</strong> or a <strong>dynamically generated LUT + xorshift32 PRNG buffer</strong> on <code>MISO</code>.
      </div>

      {cfg.enabled && (
        <>
          {/* RP2040/RP2350 Hardware SPI Pin Mapping Status */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 6,
              padding: '6px 8px',
              borderRadius: 4,
              border: `1px solid ${pinStatus.valid ? 'var(--emerald)' : 'var(--amber-text)'}`,
              background: 'var(--bg-panel)',
              fontSize: 11,
            }}
          >
            <span style={{ color: pinStatus.valid ? 'var(--emerald)' : 'var(--amber-text)' }}>
              {pinStatus.message}
            </span>
            {!pinStatus.valid && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ fontSize: 10.5 }}
                onClick={ensureSpi0Pins}
              >
                Auto-Bind SPI0 (GP16–19)
              </button>
            )}
          </div>

          {/* SPI Slave Bus Settings */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(128px, 1fr))',
              gap: 7,
            }}
          >
            <div className="field" style={{ gap: 3 }}>
              <label style={{ fontSize: 10.5 }}>SPI Mode (CPOL/CPHA)</label>
              <select
                className="select mono"
                style={{ fontSize: 11.5 }}
                value={cfg.spi_mode ?? 0}
                onChange={(e) => patchCfg({ spi_mode: Number(e.target.value) as 0 | 1 | 2 | 3 })}
              >
                <option value={0}>Mode 0 (CPOL=0, CPHA=0)</option>
                <option value={1}>Mode 1 (CPOL=0, CPHA=1)</option>
                <option value={2}>Mode 2 (CPOL=1, CPHA=0)</option>
                <option value={3}>Mode 3 (CPOL=1, CPHA=1)</option>
              </select>
            </div>
            <div className="field" style={{ gap: 3 }}>
              <label style={{ fontSize: 10.5 }}>SPI Clock Hint (Hz)</label>
              <select
                className="select mono"
                style={{ fontSize: 11.5 }}
                value={cfg.spi_baud_hz ?? 1000000}
                onChange={(e) => patchCfg({ spi_baud_hz: Number(e.target.value) })}
              >
                <option value={250000}>250 kHz</option>
                <option value={500000}>500 kHz</option>
                <option value={1000000}>1 MHz (default)</option>
                <option value={2000000}>2 MHz</option>
                <option value={4000000}>4 MHz</option>
                <option value={8000000}>8 MHz</option>
                <option value={10000000}>10 MHz</option>
              </select>
            </div>
            <div className="field" style={{ gap: 3 }}>
              <label style={{ fontSize: 10.5 }}>Bit Order</label>
              <select
                className="select"
                style={{ fontSize: 11.5 }}
                value={cfg.bit_order ?? 'msb'}
                onChange={(e) => patchCfg({ bit_order: e.target.value as 'msb' | 'lsb' })}
              >
                <option value="msb">MSB First (standard)</option>
                <option value="lsb">LSB First</option>
              </select>
            </div>
            <div className="field" style={{ gap: 3 }}>
              <label style={{ fontSize: 10.5 }}>CS Polarity</label>
              <select
                className="select"
                style={{ fontSize: 11.5 }}
                value={cfg.cs_active_low ? 'low' : 'high'}
                onChange={(e) => patchCfg({ cs_active_low: e.target.value === 'low' })}
              >
                <option value="low">Active LOW (standard CSn)</option>
                <option value="high">Active HIGH</option>
              </select>
            </div>
            <div className="field" style={{ gap: 3 }}>
              <label style={{ fontSize: 10.5 }}>Default Idle / Fill Byte</label>
              <input
                className="input mono"
                style={{ fontSize: 11.5 }}
                value={cfg.idle_byte_hex ?? '0x00'}
                onChange={(e) => patchCfg({ idle_byte_hex: e.target.value })}
                placeholder="0x00"
              />
            </div>
            <div className="field" style={{ gap: 3 }}>
              <label style={{ fontSize: 10.5 }}>Max CS Guard (ms)</label>
              <input
                type="number"
                min={5}
                max={500}
                className="input mono"
                style={{ fontSize: 11.5 }}
                value={cfg.max_transaction_ms ?? 50}
                onChange={(e) =>
                  patchCfg({
                    max_transaction_ms: Math.min(500, Math.max(5, Number(e.target.value) || 50)),
                  })
                }
              />
            </div>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={cfg.reset_fifo_on_cs_high !== false}
              onChange={(e) => patchCfg({ reset_fifo_on_cs_high: e.target.checked })}
            />
            Flush/reset PL022 hardware TX &amp; RX FIFOs when CS returns idle (prevents 1-byte shift if master stops clocking early)
          </label>

          {/* Command -> Response Rules */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
              Command → Response Table ({cfg.rules.length} rule{cfg.rules.length === 1 ? '' : 's'})
            </span>
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              {canRunTest && onTestSpiSlave && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ fontSize: 10.5 }}
                  disabled={!deviceOnline}
                  onClick={onTestSpiSlave}
                  title="Check live SPI Slave counters & captured RX bytes on Pico (or simulate every rule on Virtual Pico)"
                >
                  <Play size={10} /> Inspect / Test SPI Slave
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                style={{ fontSize: 10.5 }}
                onClick={addRule}
              >
                <Plus size={11} /> Add Command Rule
              </button>
            </div>
          </div>

          {cfg.rules.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              No command rules yet. Click <strong>Load Status + Dynamic LUT Security Template</strong> or{' '}
              <strong>Add Command Rule</strong>.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {cfg.rules.map((rule, idx) => {
                const cmdBytes = parseHexOrCArray(rule.command_hex);
                const isDyn = rule.response_mode === 'lut_random';
                const staticBytes = parseHexOrCArray(rule.response_hex);
                const lutBytes = parseHexOrCArray(rule.lut_hex);
                const hdrBytes = parseHexOrCArray(rule.header_hex);
                const payloadLen = isDyn ? Math.max(1, Math.floor(rule.total_length ?? 128)) : staticBytes.length;
                const totalOut = (rule.dummy_bytes || 0) + payloadLen;
                const sample = previews[rule.id];

                return (
                  <div
                    key={rule.id}
                    style={{
                      border: `1px ${rule.enabled === false ? 'dashed' : 'solid'} var(--border)`,
                      opacity: rule.enabled === false ? 0.55 : 1,
                      borderRadius: 4,
                      background: 'var(--bg-panel)',
                      padding: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <input
                          type="checkbox"
                          checked={rule.enabled !== false}
                          onChange={(e) => updateRule(idx, { enabled: e.target.checked })}
                        />
                        <span className="tag mono" style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}>
                          CMD {cmdBytes.length > 0 ? `0x${cmdBytes[0].toString(16).toUpperCase().padStart(2, '0')}` : '??'}
                        </span>
                        <span className="tag mono" style={{ fontSize: 9.5 }}>
                          {isDyn ? 'DYNAMIC LUT+PRNG' : 'STATIC'}
                        </span>
                        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                          → {rule.dummy_bytes || 0} dummy + {payloadLen}B ({totalOut}B total on MISO)
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ color: 'var(--rose)' }}
                        title="Delete rule"
                        onClick={() =>
                          patchCfg({ rules: cfg.rules.filter((_, i) => i !== idx) })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                        gap: 6,
                      }}
                    >
                      <div className="field" style={{ gap: 2 }}>
                        <label style={{ fontSize: 10 }}>Rule Name</label>
                        <input
                          className="input"
                          style={{ fontSize: 11.5 }}
                          value={rule.name}
                          onChange={(e) => updateRule(idx, { name: e.target.value })}
                          placeholder="e.g. STATUS or SECURITY"
                        />
                      </div>
                      <div className="field" style={{ gap: 2 }}>
                        <label style={{ fontSize: 10 }}>Command Opcode (hex)</label>
                        <input
                          className="input mono"
                          style={{ fontSize: 11.5 }}
                          value={rule.command_hex}
                          onChange={(e) => updateRule(idx, { command_hex: e.target.value })}
                          placeholder="0xD7"
                        />
                      </div>
                      <div className="field" style={{ gap: 2 }}>
                        <label style={{ fontSize: 10 }}>Response Generator</label>
                        <select
                          className="select"
                          style={{ fontSize: 11.5 }}
                          value={rule.response_mode ?? 'static'}
                          onChange={(e) => {
                            const nextMode = e.target.value as SpiSlaveResponseMode;
                            updateRule(idx, {
                              response_mode: nextMode,
                              ...(nextMode === 'lut_random'
                                ? {
                                    total_length: rule.total_length ?? 128,
                                    header_offset: rule.header_offset ?? 0,
                                    random_start: rule.random_start ?? 64,
                                    random_end: rule.random_end ?? 128,
                                    rng_seed_hex: rule.rng_seed_hex ?? '0xA53C91E7',
                                    rng_mix_time: rule.rng_mix_time ?? true,
                                    rng_regen_policy: rule.rng_regen_policy ?? 'on_init',
                                    calc_start: rule.calc_start ?? 3,
                                    calc_end: rule.calc_end ?? 64,
                                    calc_source_offset: rule.calc_source_offset ?? 64,
                                    calc_index_op: rule.calc_index_op ?? 'add_i',
                                  }
                                : {}),
                            });
                          }}
                        >
                          <option value="static">Static Hex / C Array</option>
                          <option value="lut_random">Dynamic LUT + xorshift32 PRNG</option>
                        </select>
                      </div>
                      <div className="field" style={{ gap: 2 }}>
                        <label style={{ fontSize: 10 }} title="Total dummy bytes written before response[0] (e.g. 3 for 1 on STATE_COMMAND + 2 dummy_count cycles)">
                          Dummy Lead-In Bytes
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={255}
                          className="input mono"
                          style={{ fontSize: 11.5 }}
                          value={rule.dummy_bytes}
                          onChange={(e) =>
                            updateRule(idx, {
                              dummy_bytes: Math.min(255, Math.max(0, Number(e.target.value) || 0)),
                            })
                          }
                        />
                      </div>
                      <div className="field" style={{ gap: 2 }}>
                        <label style={{ fontSize: 10 }}>Dummy Fill Byte</label>
                        <input
                          className="input mono"
                          style={{ fontSize: 11.5 }}
                          value={rule.dummy_fill_hex ?? ''}
                          onChange={(e) =>
                            updateRule(idx, { dummy_fill_hex: e.target.value || null })
                          }
                          placeholder={cfg.idle_byte_hex || '0x00'}
                        />
                      </div>
                    </div>

                    {!isDyn ? (
                      <div className="field" style={{ gap: 2 }}>
                        <label
                          style={{
                            fontSize: 10,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <span>
                            Response Payload Bytes — paste hex (<code>8C</code>) or a C array (<code>{'{ 0x01, 0xA5, ... }'}</code>) ·{' '}
                            <strong>{staticBytes.length} byte{staticBytes.length === 1 ? '' : 's'}</strong>
                          </span>
                          {staticBytes.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ fontSize: 9.5, padding: '0 4px', height: 16 }}
                              onClick={() => updateRule(idx, { response_hex: formatHexBytes(staticBytes) })}
                            >
                              Normalize Hex
                            </button>
                          )}
                        </label>
                        <textarea
                          rows={staticBytes.length > 24 ? 4 : 2}
                          className="input mono"
                          style={{ fontSize: 11, resize: 'vertical', lineHeight: 1.4 }}
                          value={rule.response_hex}
                          onChange={(e) => updateRule(idx, { response_hex: e.target.value })}
                          placeholder="e.g. 0x8C  or paste C array { 0x12, 0x34, ... }"
                        />
                      </div>
                    ) : (
                      <div
                        style={{
                          border: '1px solid var(--border)',
                          borderRadius: 4,
                          background: 'var(--bg-card)',
                          padding: 8,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 7,
                        }}
                      >
                        <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                          Dynamic Buffer Layout (PRNG → LUT Calculate → Header Overlay)
                        </div>
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
                            gap: 6,
                          }}
                        >
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>Total Buffer Bytes</label>
                            <input
                              type="number"
                              min={1}
                              max={1024}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.total_length ?? 128}
                              onChange={(e) =>
                                updateRule(idx, {
                                  total_length: Math.min(1024, Math.max(1, Number(e.target.value) || 128)),
                                })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>Header Offset</label>
                            <input
                              type="number"
                              min={0}
                              max={1023}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.header_offset ?? 0}
                              onChange={(e) =>
                                updateRule(idx, {
                                  header_offset: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 2, gridColumn: 'span 2' }}>
                            <label style={{ fontSize: 10 }}>
                              Fixed Header Bytes ({hdrBytes.length}B — e.g. <code>9A 2F 21</code>)
                            </label>
                            <input
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.header_hex ?? ''}
                              onChange={(e) => updateRule(idx, { header_hex: e.target.value })}
                              placeholder="e.g. 0x9A, 0x2F, 0x21"
                            />
                          </div>
                        </div>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
                            gap: 6,
                          }}
                        >
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>PRNG Start Index</label>
                            <input
                              type="number"
                              min={0}
                              max={1024}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.random_start ?? 64}
                              onChange={(e) =>
                                updateRule(idx, { random_start: Math.max(0, Number(e.target.value) || 0) })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>PRNG End (excl.)</label>
                            <input
                              type="number"
                              min={0}
                              max={1024}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.random_end ?? 128}
                              onChange={(e) =>
                                updateRule(idx, { random_end: Math.max(0, Number(e.target.value) || 0) })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>xorshift32 Seed</label>
                            <input
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.rng_seed_hex ?? '0xA53C91E7'}
                              onChange={(e) => updateRule(idx, { rng_seed_hex: e.target.value })}
                              placeholder="0xA53C91E7"
                            />
                          </div>
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>Regenerate Timing</label>
                            <select
                              className="select"
                              style={{ fontSize: 11.5 }}
                              value={rule.rng_regen_policy ?? 'on_init'}
                              onChange={(e) =>
                                updateRule(idx, { rng_regen_policy: e.target.value as SpiSlaveRegenPolicy })
                              }
                            >
                              <option value="on_init">Once on Boot / Init</option>
                              <option value="per_transaction">After Each CS Transaction</option>
                            </select>
                          </div>
                        </div>

                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={rule.rng_mix_time !== false}
                            onChange={(e) => updateRule(idx, { rng_mix_time: e.target.checked })}
                          />
                          XOR initial seed with hardware microsecond timer (<code>rng_state ^= time_us_32()</code>)
                        </label>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
                            gap: 6,
                          }}
                        >
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>LUT Calc Start</label>
                            <input
                              type="number"
                              min={0}
                              max={1024}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.calc_start ?? 3}
                              onChange={(e) =>
                                updateRule(idx, { calc_start: Math.max(0, Number(e.target.value) || 0) })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>LUT Calc End (excl.)</label>
                            <input
                              type="number"
                              min={0}
                              max={1024}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.calc_end ?? 64}
                              onChange={(e) =>
                                updateRule(idx, { calc_end: Math.max(0, Number(e.target.value) || 0) })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>Source Offset (i + off)</label>
                            <input
                              type="number"
                              min={-512}
                              max={512}
                              className="input mono"
                              style={{ fontSize: 11.5 }}
                              value={rule.calc_source_offset ?? 64}
                              onChange={(e) =>
                                updateRule(idx, { calc_source_offset: Number(e.target.value) || 0 })
                              }
                            />
                          </div>
                          <div className="field" style={{ gap: 2 }}>
                            <label style={{ fontSize: 10 }}>LUT Index Formula</label>
                            <select
                              className="select mono"
                              style={{ fontSize: 11 }}
                              value={rule.calc_index_op ?? 'add_i'}
                              onChange={(e) =>
                                updateRule(idx, { calc_index_op: e.target.value as SpiSlaveIndexOp })
                              }
                            >
                              <option value="add_i">(Resp[i+off] + i) &amp; 0xFF</option>
                              <option value="xor_i">(Resp[i+off] ^ i) &amp; 0xFF</option>
                              <option value="sub_i">(Resp[i+off] - i) &amp; 0xFF</option>
                              <option value="direct">Resp[i+off] &amp; 0xFF</option>
                            </select>
                          </div>
                        </div>

                        <div className="field" style={{ gap: 2 }}>
                          <label
                            style={{
                              fontSize: 10,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 6,
                              flexWrap: 'wrap',
                            }}
                          >
                            <span>
                              Lookup Table / S-Box (<code>MY_DATA</code> — paste C array directly) ·{' '}
                              <strong>{lutBytes.length} byte{lutBytes.length === 1 ? '' : 's'}</strong>
                            </span>
                            <div style={{ display: 'flex', gap: 5 }}>
                              {lutBytes.length > 0 && (
                                <button
                                  type="button"
                                  className="btn btn-ghost"
                                  style={{ fontSize: 9.5, padding: '0 4px', height: 16 }}
                                  onClick={() => updateRule(idx, { lut_hex: formatHexBytes(lutBytes) })}
                                >
                                  Normalize Hex
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-ghost"
                                style={{ fontSize: 9.5, padding: '0 5px', height: 16, color: 'var(--accent)' }}
                                onClick={() =>
                                  setPreviews((prev) => ({
                                    ...prev,
                                    [rule.id]: previewLutRandomResponse(rule),
                                  }))
                                }
                              >
                                <Eye size={10} /> Preview Generated {payloadLen}B
                              </button>
                            </div>
                          </label>
                          <textarea
                            rows={4}
                            className="input mono"
                            style={{ fontSize: 10.5, resize: 'vertical', lineHeight: 1.4 }}
                            value={rule.lut_hex ?? ''}
                            onChange={(e) => updateRule(idx, { lut_hex: e.target.value })}
                            placeholder="Paste your 256-byte C array e.g. 0x00, 0x04, 0x08, ..."
                          />
                        </div>

                        {sample && (
                          <div
                            className="mono"
                            style={{
                              fontSize: 10,
                              background: 'var(--bg-panel)',
                              border: '1px solid var(--border)',
                              borderRadius: 4,
                              padding: 6,
                              color: 'var(--text-secondary)',
                              lineHeight: 1.45,
                              maxHeight: 110,
                              overflowY: 'auto',
                              wordBreak: 'break-all',
                            }}
                          >
                            <div style={{ fontWeight: 600, color: 'var(--emerald)', marginBottom: 2 }}>
                              Sample Generated Output ({sample.length} bytes):
                            </div>
                            {formatHexBytes(sample)}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* 1-Click Pico SDK C Code Export Preview */}
          {showCode && (
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 4,
                background: 'var(--bg-panel)',
                padding: 8,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)' }}>
                  Pico SDK C Firmware (<code>spi_slave_handshake.c</code>)
                </span>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button type="button" className="btn btn-sm" style={{ fontSize: 10.5 }} onClick={handleCopyC}>
                    {copied ? <Check size={11} /> : <Copy size={11} />}
                    {copied ? 'Copied!' : 'Copy C Code'}
                  </button>
                  <button type="button" className="btn btn-sm btn-primary" style={{ fontSize: 10.5 }} onClick={handleDownloadC}>
                    <Download size={11} /> Download .c
                  </button>
                </div>
              </div>
              <pre
                className="mono"
                style={{
                  margin: 0,
                  padding: 8,
                  borderRadius: 4,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border)',
                  fontSize: 10.5,
                  lineHeight: 1.4,
                  maxHeight: 300,
                  overflow: 'auto',
                  whiteSpace: 'pre',
                }}
              >
                {generatedC}
              </pre>
            </div>
          )}
        </>
      )}
    </div>
  );
};
