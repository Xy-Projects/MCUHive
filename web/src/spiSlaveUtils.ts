import type { PinBinding, SpiSlaveConfig, SpiSlaveRule } from './types';

export const RP2_SPI0 = {
  mosi: [0, 4, 16, 20], // PL022 RX (Slave MOSI <- Master MOSI)
  cs: [1, 5, 17, 21],   // PL022 CSn
  sck: [2, 6, 18],      // PL022 SCK
  miso: [3, 7, 19],     // PL022 TX (Slave MISO -> Master MISO)
};

export const RP2_SPI1 = {
  mosi: [8, 12],
  cs: [9, 13],
  sck: [10, 14],
  miso: [11, 15],
};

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

export function formatHexBytes(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

export function parseUint32Hex(input?: string | null, fallback = 0xa53c91e7): number {
  if (!input) return fallback >>> 0;
  const s = input.trim();
  const v = s.toLowerCase().startsWith('0x') ? parseInt(s.slice(2), 16) : parseInt(s, 0);
  if (!Number.isFinite(v) || Number.isNaN(v)) return fallback >>> 0;
  return v >>> 0;
}

/** Exact browser/Node implementation of xorshift32 + LUT response builder (matches Pico C & MicroPython bit-for-bit). */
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

export function sanitizeCIdent(name: string, fallback: string): string {
  const cleaned = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `R_${cleaned}` : cleaned;
}

export function detectRp2SpiBus(pins: PinBinding[]): {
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
    `//   Master MISO <- Pico GP${pinMiso} (${spiPort.toUpperCase()} TX${cfg.miso_high_z ? ', High-Z via SSPCR1.SOD when CS idle' : ''})`,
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
  if (cfg.miso_high_z) {
    lines.push('    // Keep MISO tri-stated (High-Z) via PL022 SOD bit while CS is idle');
    lines.push('    spi_get_hw(SPI_PORT)->cr1 |= SPI_SSPCR1_SOD_BITS;');
  }
  lines.push('');
  lines.push('    while (true) {');
  lines.push('        while (!cs_is_active()) { tight_loop_contents(); }');
  if (cfg.miso_high_z) {
    lines.push('        spi_get_hw(SPI_PORT)->cr1 &= ~SPI_SSPCR1_SOD_BITS; // Drive MISO while CS active');
  }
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
    lines.push(
      cfg.miso_high_z
        ? '        spi_get_hw(SPI_PORT)->cr1 = SPI_SSPCR1_MS_BITS | SPI_SSPCR1_SSE_BITS | SPI_SSPCR1_SOD_BITS;'
        : '        spi_get_hw(SPI_PORT)->cr1 = SPI_SSPCR1_MS_BITS | SPI_SSPCR1_SSE_BITS;',
    );
  } else if (cfg.miso_high_z) {
    lines.push('        spi_get_hw(SPI_PORT)->cr1 |= SPI_SSPCR1_SOD_BITS; // Return MISO to High-Z');
  }
  lines.push('    }');
  lines.push('}');
  return lines.join('\n');
}
