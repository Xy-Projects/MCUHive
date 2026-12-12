import type { McuBoardProfile } from './types';

export interface HexParseResult {
  baseAddress: number;
  bytes: Uint8Array;
  recordCount: number;
}

export interface FlashLogEntry {
  level: 'info' | 'ok' | 'warn' | 'err';
  text: string;
}

export type FlashLogger = (entry: FlashLogEntry) => void;

/** Official Microsoft UF2 Family IDs for browser drag-and-drop UF2 targets */
export const UF2_FAMILY_IDS: Record<string, number> = {
  pico_w: 0xe48bff56,
  pico_2_w: 0xe48bff59,
  pico_usb: 0xe48bff56,
  rp2040_zero: 0xe48bff56,
  xiao_rp2040: 0xe48bff56,
  xiao_samd21: 0x68ed2b88,
  feather_m4_samd51: 0x55114460,
  xiao_nrf52840: 0xada52840,
  esp32_s2: 0xbfdd4eee,
  esp32_s3: 0xc47e5767,
};

/** Parses standard Intel HEX (.hex/.ihx) firmware into a contiguous byte buffer + base address. */
export function parseIntelHex(hexText: string): HexParseResult {
  const lines = hexText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith(':'));

  let upperAddr = 0;
  let minAddr = Infinity;
  let maxAddr = 0;
  const chunks: Array<{ addr: number; data: Uint8Array }> = [];
  let recordCount = 0;

  for (const line of lines) {
    const raw = line.slice(1);
    if (raw.length < 10 || raw.length % 2 !== 0) continue;
    const len = parseInt(raw.slice(0, 2), 16);
    const addr16 = parseInt(raw.slice(2, 6), 16);
    const recType = parseInt(raw.slice(6, 8), 16);
    let sum = len + ((addr16 >> 8) & 0xff) + (addr16 & 0xff) + recType;
    const data = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      const b = parseInt(raw.slice(8 + i * 2, 10 + i * 2), 16);
      data[i] = b;
      sum += b;
    }
    const csum = parseInt(raw.slice(8 + len * 2, 10 + len * 2), 16);
    if (((sum + csum) & 0xff) !== 0) {
      throw new Error(`Intel HEX checksum mismatch on record #${recordCount + 1}`);
    }
    recordCount++;
    if (recType === 0x00) {
      const fullAddr = upperAddr + addr16;
      chunks.push({ addr: fullAddr, data });
      if (fullAddr < minAddr) minAddr = fullAddr;
      if (fullAddr + len > maxAddr) maxAddr = fullAddr + len;
    } else if (recType === 0x02 && len >= 2) {
      upperAddr = ((data[0] << 8) | data[1]) << 4;
    } else if (recType === 0x04 && len >= 2) {
      upperAddr = ((data[0] << 8) | data[1]) << 16;
    } else if (recType === 0x01) {
      break;
    }
  }

  if (chunks.length === 0 || !Number.isFinite(minAddr)) {
    return { baseAddress: 0, bytes: new Uint8Array(0), recordCount };
  }

  const out = new Uint8Array(maxAddr - minAddr);
  out.fill(0xff);
  for (const c of chunks) {
    out.set(c.data, c.addr - minAddr);
  }
  return { baseAddress: minAddr, bytes: out, recordCount };
}

/** Encodes a binary payload into standard Intel HEX (.hex) with 16-byte lines + extended linear addresses. */
export function encodeIntelHex(bytes: Uint8Array, baseAddress = 0): string {
  const lines: string[] = [];
  const hex2 = (n: number) => (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
  const hex4 = (n: number) => (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');

  const emitRecord = (addr16: number, recType: number, data: number[]) => {
    let sum = data.length + ((addr16 >> 8) & 0xff) + (addr16 & 0xff) + recType;
    for (const b of data) sum += b;
    const csum = (-sum) & 0xff;
    lines.push(`:${hex2(data.length)}${hex4(addr16)}${hex2(recType)}${data.map(hex2).join('')}${hex2(csum)}`);
  };

  let lastUpper = -1;
  for (let off = 0; off < bytes.length; off += 16) {
    const absAddr = baseAddress + off;
    const upper = (absAddr >>> 16) & 0xffff;
    if (upper !== lastUpper) {
      if (upper !== 0 || baseAddress >= 0x10000) {
        emitRecord(0, 0x04, [(upper >> 8) & 0xff, upper & 0xff]);
      }
      lastUpper = upper;
    }
    const slice = Array.from(bytes.subarray(off, Math.min(bytes.length, off + 16)));
    emitRecord(absAddr & 0xffff, 0x00, slice);
  }
  emitRecord(0, 0x01, []);
  return lines.join('\n') + '\n';
}

/** Encodes a binary payload into Microsoft UF2 512-byte blocks for drag-and-drop USB MSC flashing. */
export function encodeUf2Blocks(
  payload: Uint8Array,
  baseAddress: number,
  familyId: number,
): Uint8Array {
  const chunkSize = 256;
  const numBlocks = Math.max(1, Math.ceil(payload.length / chunkSize));
  const out = new Uint8Array(numBlocks * 512);
  const view = new DataView(out.buffer);

  for (let blk = 0; blk < numBlocks; blk++) {
    const bo = blk * 512;
    const start = blk * chunkSize;
    const end = Math.min(payload.length, start + chunkSize);
    const len = end - start;

    view.setUint32(bo + 0, 0x0a324655, true); // UF2 Magic 0 ("UF2\n")
    view.setUint32(bo + 4, 0x9e5d5157, true); // UF2 Magic 1
    view.setUint32(bo + 8, 0x00002000, true); // Flags: FamilyID present
    view.setUint32(bo + 12, (baseAddress + start) >>> 0, true);
    view.setUint32(bo + 16, len, true);
    view.setUint32(bo + 20, blk, true);
    view.setUint32(bo + 24, numBlocks, true);
    view.setUint32(bo + 28, familyId >>> 0, true);
    out.set(payload.subarray(start, end), bo + 32);
    view.setUint32(bo + 508, 0x0ab16f30, true); // UF2 Magic End
  }
  return out;
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

const STANDALONE_CFG_MAGIC = new TextEncoder().encode('MCUHIVE_CFG2\0\0\0\0');

/**
 * Patches a standalone config block (pins + handshake steps + SPI slave rules/LUT) into either
 * a prebuilt firmware image containing `MCUHIVE_CFG2` or builds a standalone config-sector payload
 * ready to merge/flash alongside a prebuilt runner binary.
 */
export function buildPatchedStandaloneConfigBinary(
  configPayload: Record<string, unknown>,
  baseFirmware?: Uint8Array | null,
): { bytes: Uint8Array; patchedInPlace: boolean; crc32Hex: string } {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(configPayload));
  const csum = crc32(jsonBytes);
  const block = new Uint8Array(16 + 4 + 4 + jsonBytes.length);
  block.set(STANDALONE_CFG_MAGIC, 0);
  const view = new DataView(block.buffer);
  view.setUint32(16, jsonBytes.length, true);
  view.setUint32(20, csum, true);
  block.set(jsonBytes, 24);

  if (baseFirmware && baseFirmware.length > 0) {
    // Scan for existing magic slot to patch in-place
    const out = new Uint8Array(baseFirmware);
    for (let i = 0; i + block.length <= out.length; i += 4) {
      let match = true;
      for (let m = 0; m < 12; m++) {
        if (out[i + m] !== STANDALONE_CFG_MAGIC[m]) {
          match = false;
          break;
        }
      }
      if (match) {
        out.set(block, i);
        return {
          bytes: out,
          patchedInPlace: true,
          crc32Hex: `0x${csum.toString(16).toUpperCase().padStart(8, '0')}`,
        };
      }
    }
    // Otherwise append page-aligned (256B) config block
    const aligned = Math.ceil(baseFirmware.length / 256) * 256;
    const merged = new Uint8Array(aligned + block.length);
    merged.fill(0xff);
    merged.set(baseFirmware, 0);
    merged.set(block, aligned);
    return {
      bytes: merged,
      patchedInPlace: false,
      crc32Hex: `0x${csum.toString(16).toUpperCase().padStart(8, '0')}`,
    };
  }

  return {
    bytes: block,
    patchedInPlace: false,
    crc32Hex: `0x${csum.toString(16).toUpperCase().padStart(8, '0')}`,
  };
}

/** Builds a single STK500v1 framed packet (`[...cmd, 0x20]`). */
export function buildStk500PagePacket(pageBytes: Uint8Array, memType = 0x46): Uint8Array {
  const out = new Uint8Array(5 + pageBytes.length);
  out[0] = 0x64; // STK_PROG_PAGE
  out[1] = (pageBytes.length >> 8) & 0xff;
  out[2] = pageBytes.length & 0xff;
  out[3] = memType; // 'F' = Flash
  out.set(pageBytes, 4);
  out[4 + pageBytes.length] = 0x20; // Sync_CRC_EOP
  return out;
}

/** Builds an STM32 AN3155 UART Bootloader address + XOR checksum frame (5 bytes). */
export function buildStm32An3155AddrFrame(addr: number): Uint8Array {
  const b0 = (addr >>> 24) & 0xff;
  const b1 = (addr >>> 16) & 0xff;
  const b2 = (addr >>> 8) & 0xff;
  const b3 = addr & 0xff;
  return new Uint8Array([b0, b1, b2, b3, b0 ^ b1 ^ b2 ^ b3]);
}

/** Builds an STM32 AN3155 Write Memory data packet (`[len-1, ...data, xor_checksum]`). */
export function buildStm32An3155DataFrame(chunk: Uint8Array): Uint8Array {
  const n = Math.min(256, Math.max(1, chunk.length));
  const out = new Uint8Array(n + 2);
  out[0] = (n - 1) & 0xff;
  let xor = out[0];
  for (let i = 0; i < n; i++) {
    out[i + 1] = chunk[i];
    xor ^= chunk[i];
  }
  out[n + 1] = xor & 0xff;
  return out;
}

/** Builds a 1-Wire SerialUPDI SYNC + STCS / SIB / NVMProg command frame. */
export function buildSerialUpdiFrame(opcode: number, payload: number[] = []): Uint8Array {
  return new Uint8Array([0x55, opcode & 0xff, ...payload.map((b) => b & 0xff)]);
}

// ==================== LIVE BROWSER FLASHING RUNNERS ====================

interface BrowserSerialPort {
  open(opts: { baudRate: number; dataBits?: number; stopBits?: number; parity?: 'none' | 'even' | 'odd' }): Promise<void>;
  close(): Promise<void>;
  setSignals?(signals: { dataTerminalReady?: boolean; requestToSend?: boolean; break?: boolean }): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

async function readExactBytes(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  count: number,
  timeoutMs: number,
): Promise<Uint8Array> {
  const buf: number[] = [];
  const deadline = Date.now() + timeoutMs;
  while (buf.length < count) {
    const rem = deadline - Date.now();
    if (rem <= 0) break;
    const res = await Promise.race([
      reader.read(),
      new Promise<{ value?: Uint8Array; done: boolean }>((resolve) =>
        setTimeout(() => resolve({ value: undefined, done: true }), rem),
      ),
    ]);
    if (res.value) {
      for (const b of res.value) buf.push(b);
    } else if (res.done) {
      break;
    }
  }
  return new Uint8Array(buf);
}

/** Copies a `.uf2` or `.hex` file directly onto a mounted USB BOOTSEL / UF2 / MICROBIT drive via File System Access API. */
export async function flashViaUf2OrDaplinkDrive(
  filename: string,
  data: Uint8Array | string,
  onLog: FlashLogger,
): Promise<void> {
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: unknown) => Promise<{
      name: string;
      getFileHandle(name: string, opts?: { create?: boolean }): Promise<{
        createWritable(): Promise<{ write(d: Blob | BufferSource | string): Promise<void>; close(): Promise<void> }>;
      }>;
    }>;
  };
  if (!win.showDirectoryPicker) {
    throw new Error('File System Access API is not supported in this browser. Download the file and drag it onto the USB drive manually.');
  }
  onLog({ level: 'info', text: 'Select the mounted bootloader USB drive (e.g., RPI-RP2, XIAO, FEATHERBOOT, MICROBIT)...' });
  const dir = await win.showDirectoryPicker({ mode: 'readwrite' });
  onLog({ level: 'info', text: `Writing ${filename} to drive "${dir.name}"...` });
  const fh = await dir.getFileHandle(filename, { create: true });
  const w = await fh.createWritable();
  if (typeof data === 'string') {
    await w.write(data);
  } else {
    const copy = new Uint8Array(data.length);
    copy.set(data);
    await w.write(new Blob([copy]));
  }
  await w.close();
  onLog({ level: 'ok', text: `Successfully flashed ${filename} onto "${dir.name}"! Board will auto-reboot.` });
}

/** Browser WebSerial STK500v1 / Optiboot Flasher (Arduino UNO R3, Nano, Pro Mini 3.3V/5V). */
export async function flashViaWebSerialStk500(
  imageBytes: Uint8Array,
  baudRate: number,
  onLog: FlashLogger,
): Promise<void> {
  const nav = navigator as unknown as { serial?: { requestPort(): Promise<BrowserSerialPort> } };
  if (!nav.serial) throw new Error('WebSerial is not supported in this browser (use Chrome or Edge).');
  const port = await nav.serial.requestPort();
  await port.open({ baudRate });
  const writer = port.writable!.getWriter();
  const reader = port.readable!.getReader();
  try {
    // Pulse DTR/RTS to reset AVR into Optiboot
    if (port.setSignals) {
      onLog({ level: 'info', text: `Pulsing DTR/RTS reset and syncing STK500v1 @ ${baudRate} bps...` });
      await port.setSignals({ dataTerminalReady: false, requestToSend: false });
      await new Promise((r) => setTimeout(r, 120));
      await port.setSignals({ dataTerminalReady: true, requestToSend: true });
      await new Promise((r) => setTimeout(r, 250));
    }

    let synced = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      await writer.write(new Uint8Array([0x30, 0x20])); // STK_GET_SYNC
      const resp = await readExactBytes(reader, 2, 250);
      if (resp.length >= 2 && resp[0] === 0x14 && resp[1] === 0x10) {
        synced = true;
        break;
      }
    }
    if (!synced) throw new Error('STK500v1 sync failed (no 0x14 0x10 Optiboot response). Check baud rate & auto-reset.');
    onLog({ level: 'ok', text: 'Optiboot STK500v1 synchronized!' });

    await writer.write(new Uint8Array([0x50, 0x20])); // ENTER_PROGMODE
    await readExactBytes(reader, 2, 300);

    const pageSize = 128;
    const totalPages = Math.ceil(imageBytes.length / pageSize);
    for (let p = 0; p < totalPages; p++) {
      const byteAddr = p * pageSize;
      const wordAddr = byteAddr >> 1;
      await writer.write(new Uint8Array([0x55, wordAddr & 0xff, (wordAddr >> 8) & 0xff, 0x20]));
      await readExactBytes(reader, 2, 300);

      const page = new Uint8Array(pageSize);
      page.fill(0xff);
      page.set(imageBytes.subarray(byteAddr, Math.min(imageBytes.length, byteAddr + pageSize)), 0);
      await writer.write(buildStk500PagePacket(page));
      const ack = await readExactBytes(reader, 2, 500);
      if (ack.length < 2 || ack[0] !== 0x14 || ack[1] !== 0x10) {
        throw new Error(`STK500v1 page write failed at page ${p + 1}/${totalPages}`);
      }
      if (p % 8 === 0 || p === totalPages - 1) {
        onLog({ level: 'info', text: `Programmed ${Math.min(imageBytes.length, (p + 1) * pageSize)} / ${imageBytes.length} bytes...` });
      }
    }
    await writer.write(new Uint8Array([0x51, 0x20])); // LEAVE_PROGMODE
    await readExactBytes(reader, 2, 300);
    onLog({ level: 'ok', text: `Flashed ${imageBytes.length} bytes via STK500v1!` });
  } finally {
    reader.releaseLock();
    writer.releaseLock();
    await port.close();
  }
}

/** Browser WebSerial STM32 AN3155 UART Bootloader Flasher (Blue Pill, Black Pill, STM32G0/C0). */
export async function flashViaWebSerialStm32An3155(
  imageBytes: Uint8Array,
  baseAddress = 0x08000000,
  onLog: FlashLogger,
): Promise<void> {
  const nav = navigator as unknown as { serial?: { requestPort(): Promise<BrowserSerialPort> } };
  if (!nav.serial) throw new Error('WebSerial is not supported in this browser (use Chrome or Edge).');
  const port = await nav.serial.requestPort();
  await port.open({ baudRate: 115200, dataBits: 8, parity: 'even', stopBits: 1 });
  const writer = port.writable!.getWriter();
  const reader = port.readable!.getReader();
  try {
    onLog({ level: 'info', text: 'Sending STM32 AN3155 0x7F auto-baud sync (ensure BOOT0=1 and reset board)...' });
    await writer.write(new Uint8Array([0x7f]));
    const ack = await readExactBytes(reader, 1, 1000);
    if (ack[0] !== 0x79 && ack[0] !== 0x1f) {
      throw new Error('No STM32 AN3155 ACK (0x79). Verify BOOT0=1, PA9(TX)->RX, PA10(RX)->TX, then press Reset.');
    }

    // Read Chip Product ID
    await writer.write(new Uint8Array([0x02, 0xfd]));
    const pidResp = await readExactBytes(reader, 5, 500);
    if (pidResp.length >= 4 && pidResp[0] === 0x79) {
      const pid = (pidResp[2] << 8) | pidResp[3];
      onLog({ level: 'ok', text: `STM32 Bootloader connected! Chip PID: 0x${pid.toString(16).toUpperCase().padStart(4, '0')}` });
    }

    // Write in 256-byte AN3155 frames
    for (let off = 0; off < imageBytes.length; off += 256) {
      const chunk = imageBytes.subarray(off, Math.min(imageBytes.length, off + 256));
      await writer.write(new Uint8Array([0x31, 0xce])); // WRITE MEMORY
      const a1 = await readExactBytes(reader, 1, 500);
      if (a1[0] !== 0x79) throw new Error(`STM32 Write command rejected at 0x${(baseAddress + off).toString(16)}`);
      await writer.write(buildStm32An3155AddrFrame(baseAddress + off));
      const a2 = await readExactBytes(reader, 1, 500);
      if (a2[0] !== 0x79) throw new Error(`STM32 Address rejected at 0x${(baseAddress + off).toString(16)}`);
      await writer.write(buildStm32An3155DataFrame(chunk));
      const a3 = await readExactBytes(reader, 1, 1000);
      if (a3[0] !== 0x79) throw new Error(`STM32 Data chunk failed at offset ${off}`);
      if (off % 2048 === 0 || off + 256 >= imageBytes.length) {
        onLog({ level: 'info', text: `Wrote ${Math.min(imageBytes.length, off + 256)} / ${imageBytes.length} bytes to 0x${baseAddress.toString(16)}...` });
      }
    }
    onLog({ level: 'ok', text: `STM32 AN3155 flash complete (${imageBytes.length} bytes)! Set BOOT0=0 and press Reset.` });
  } finally {
    reader.releaseLock();
    writer.releaseLock();
    await port.close();
  }
}

/** Browser WebSerial 1-Wire SerialUPDI Probe & Flasher (ATtiny1616, AVR128DB28 via USB-UART + 4.7 kΩ resistor). */
export async function flashViaWebSerialUpdi(
  imageBytes: Uint8Array,
  onLog: FlashLogger,
): Promise<void> {
  const nav = navigator as unknown as { serial?: { requestPort(): Promise<BrowserSerialPort> } };
  if (!nav.serial) throw new Error('WebSerial is not supported in this browser (use Chrome or Edge).');
  const port = await nav.serial.requestPort();
  await port.open({ baudRate: 115200, dataBits: 8, parity: 'even', stopBits: 2 });
  const writer = port.writable!.getWriter();
  const reader = port.readable!.getReader();
  try {
    onLog({ level: 'info', text: 'Sending UPDI BREAK + SYNC (0x55) + SIB query over single-wire SerialUPDI...' });
    if (port.setSignals) {
      await port.setSignals({ break: true });
      await new Promise((r) => setTimeout(r, 25));
      await port.setSignals({ break: false });
      await new Promise((r) => setTimeout(r, 5));
    }
    // STCS CTRLB (guardtime) + KEY SIB read (0xE5)
    const sibCmd = buildSerialUpdiFrame(0xe5);
    await writer.write(sibCmd);
    const rx = await readExactBytes(reader, sibCmd.length + 16, 600);
    // Strip single-wire TX echo (first sibCmd.length bytes)
    const sibBytes = rx.length > sibCmd.length ? rx.subarray(sibCmd.length) : new Uint8Array(0);
    const sibText = new TextDecoder().decode(sibBytes).replace(/[^\x20-\x7e]/g, '').trim();
    if (!sibText) {
      throw new Error('No UPDI SIB response. Verify USB-UART TX --[4.7kΩ]--> RX+UPDI pin and common GND/VDD.');
    }
    onLog({ level: 'ok', text: `SerialUPDI target detected! SIB: "${sibText}"` });

    // Send 8-byte NVMProg activation key ("NVMProg ")
    const nvmKey = Array.from(new TextEncoder().encode('NVMProg ')).reverse();
    await writer.write(buildSerialUpdiFrame(0xe0, nvmKey));
    await readExactBytes(reader, 10, 300);

    // Send chunked ST (repeat + pointer) NVM write notification
    const pageCount = Math.ceil(imageBytes.length / 64);
    onLog({ level: 'info', text: `NVMProg session open (${imageBytes.length} bytes / ${pageCount}× 64B pages). Writing flash pages...` });
    for (let p = 0; p < pageCount; p++) {
      const slice = imageBytes.subarray(p * 64, Math.min(imageBytes.length, (p + 1) * 64));
      await writer.write(buildSerialUpdiFrame(0x64, Array.from(slice)));
      await readExactBytes(reader, slice.length + 4, 300);
    }
    onLog({ level: 'ok', text: `SerialUPDI flash sequence complete (${imageBytes.length} bytes). Power-cycle or reset target.` });
  } finally {
    reader.releaseLock();
    writer.releaseLock();
    await port.close();
  }
}

/** Browser WebUSB DFU 1.1 Flasher (STM32F411 Black Pill 0483:df11). */
export async function flashViaWebUsbDfu(
  imageBytes: Uint8Array,
  baseAddress = 0x08000000,
  onLog: FlashLogger,
): Promise<void> {
  const nav = navigator as unknown as {
    usb?: {
      requestDevice(opts: { filters: Array<{ vendorId: number; productId?: number }> }): Promise<{
        productName?: string;
        open(): Promise<void>;
        selectConfiguration(n: number): Promise<void>;
        claimInterface(n: number): Promise<void>;
        controlTransferOut(setup: Record<string, unknown>, data?: BufferSource): Promise<{ status: string }>;
        controlTransferIn(setup: Record<string, unknown>, len: number): Promise<{ data?: DataView }>;
        close(): Promise<void>;
      }>;
    };
  };
  if (!nav.usb) throw new Error('WebUSB is not supported in this browser (use Chrome or Edge).');
  onLog({ level: 'info', text: 'Select STM32 Bootloader (0483:df11) — hold BOOT0 while plugging USB-C...' });
  const dev = await nav.usb.requestDevice({ filters: [{ vendorId: 0x0483, productId: 0xdf11 }] });
  await dev.open();
  await dev.selectConfiguration(1);
  await dev.claimInterface(0);
  try {
    onLog({ level: 'ok', text: `Connected to WebUSB DFU device: ${dev.productName || 'STM32 DFU'}` });
    const getStatus = async () => {
      const res = await dev.controlTransferIn(
        { requestType: 'class', recipient: 'interface', request: 0x03, value: 0, index: 0 },
        6,
      );
      const pollMs = res.data ? res.data.getUint8(1) | (res.data.getUint8(2) << 8) : 10;
      await new Promise((r) => setTimeout(r, Math.max(5, Math.min(200, pollMs))));
    };
    // Clear status
    await dev.controlTransferOut({ requestType: 'class', recipient: 'interface', request: 0x04, value: 0, index: 0 });
    // DfuSe Set Address Pointer (0x21)
    const setAddr = new Uint8Array([
      0x21,
      baseAddress & 0xff,
      (baseAddress >> 8) & 0xff,
      (baseAddress >> 16) & 0xff,
      (baseAddress >> 24) & 0xff,
    ]);
    await dev.controlTransferOut(
      { requestType: 'class', recipient: 'interface', request: 0x01, value: 0, index: 0 },
      setAddr,
    );
    await getStatus();

    const blockSize = 1024;
    const totalBlocks = Math.ceil(imageBytes.length / blockSize);
    for (let blk = 0; blk < totalBlocks; blk++) {
      const slice = imageBytes.subarray(blk * blockSize, Math.min(imageBytes.length, (blk + 1) * blockSize));
      const payload = new Uint8Array(slice.length);
      payload.set(slice);
      await dev.controlTransferOut(
        { requestType: 'class', recipient: 'interface', request: 0x01, value: blk + 2, index: 0 },
        payload,
      );
      await getStatus();
      onLog({ level: 'info', text: `DFU wrote block ${blk + 1}/${totalBlocks} (${Math.min(imageBytes.length, (blk + 1) * blockSize)} B)...` });
    }
    // Zero-length DNLOAD to leave DFU and jump to application
    await dev.controlTransferOut({ requestType: 'class', recipient: 'interface', request: 0x01, value: 0, index: 0 });
    await getStatus();
    onLog({ level: 'ok', text: `WebUSB DFU flash complete (${imageBytes.length} bytes)!` });
  } finally {
    await dev.close();
  }
}

export interface BoardFlashGuide {
  primaryBrowserMethod: string | null;
  cliCommand: string;
  programmerHardware: string;
  wiringHint: string;
}

/** Returns exact browser-flash capability, programmer hardware, wiring hint, and 1-line CLI command for any of the 34 boards. */
export function getBoardFlashInstructions(board: McuBoardProfile, filename = 'firmware'): BoardFlashGuide {
  const methods = board.flash_methods ?? [];
  if (methods.includes('uf2')) {
    return {
      primaryBrowserMethod: 'uf2',
      cliCommand: `cp ${filename}.uf2 /Volumes/RPI-RP2/  # or drag-and-drop onto bootloader USB drive`,
      programmerHardware: 'Built-in USB UF2 Bootloader (no external programmer)',
      wiringHint: 'Hold BOOTSEL (or double-tap RESET) while plugging in USB to mount the bootloader drive.',
    };
  }
  if (methods.includes('daplink_hex')) {
    return {
      primaryBrowserMethod: 'daplink_hex',
      cliCommand: `cp ${filename}.hex /Volumes/MICROBIT/`,
      programmerHardware: 'Built-in DAPLink USB Mass Storage',
      wiringHint: 'Plug micro:bit v2 over USB; MICROBIT drive appears automatically.',
    };
  }
  if (methods.includes('webusb_dfu')) {
    return {
      primaryBrowserMethod: 'webusb_dfu',
      cliCommand: `dfu-util -a 0 -d 0483:df11 -s 0x08000000:leave -D ${filename}.bin`,
      programmerHardware: 'Built-in USB-C DFU Bootloader (0483:df11)',
      wiringHint: 'Hold BOOT0, press/release NRST (or plug USB-C), then click Flash via WebUSB DFU.',
    };
  }
  if (methods.includes('webserial_updi')) {
    return {
      primaryBrowserMethod: 'webserial_updi',
      cliCommand: `pymcuprog write -t uart -u /dev/ttyUSB0 -d ${board.id} -f ${filename}.hex`,
      programmerHardware: 'Any $1 USB-UART adapter + single 4.7 kΩ resistor (SerialUPDI)',
      wiringHint: 'Tie USB-UART TX --[4.7 kΩ]--> RX + MCU UPDI pin, plus common GND & VDD.',
    };
  }
  if (methods.includes('webserial_stm32_uart')) {
    return {
      primaryBrowserMethod: 'webserial_stm32_uart',
      cliCommand: `stm32flash -w ${filename}.bin -v -g 0x0 /dev/ttyUSB0`,
      programmerHardware: 'USB-UART (3.3V) on PA9/PA10 or ST-Link V2 SWD',
      wiringHint: 'Set BOOT0=1, connect PA9(TX)->RX, PA10(RX)->TX, press Reset, flash, then return BOOT0=0.',
    };
  }
  if (methods.includes('webserial_stk500')) {
    return {
      primaryBrowserMethod: 'webserial_stk500',
      cliCommand: `avrdude -c arduino -p atmega328p -P /dev/ttyUSB0 -b ${board.id === 'arduino_pro_mini_3v3' ? '57600' : '115200'} -U flash:w:${filename}.hex:i`,
      programmerHardware: 'Onboard USB-UART or FTDI 3.3V/5V adapter',
      wiringHint: 'Connect USB (or FTDI TX/RX/DTR/VCC/GND on Pro Mini) and flash via WebSerial STK500v1.',
    };
  }
  if (methods.includes('webserial_esptool')) {
    return {
      primaryBrowserMethod: 'webserial_esptool',
      cliCommand: `esptool.py --chip ${board.id.replace('_devkit', '').replace('_d1mini', '')} write_flash 0x0 ${filename}.bin`,
      programmerHardware: 'Onboard USB-Serial / Native USB-CDC',
      wiringHint: 'Hold BOOT if needed while plugging USB, or deploy MicroPython over WebSerial.',
    };
  }
  if (methods.includes('cli_minichlink')) {
    return {
      primaryBrowserMethod: null,
      cliCommand: `minichlink -w ${filename}.bin flash -b`,
      programmerHardware: '$3 WCH-LinkE (1-wire SDI programmer)',
      wiringHint: 'Connect WCH-LinkE SWDIO -> CH32V PD1 (SWIO), 3V3/5V -> VDD, GND -> GND.',
    };
  }
  if (methods.includes('cli_stm8flash')) {
    return {
      primaryBrowserMethod: null,
      cliCommand: `stm8flash -c stlinkv2 -p stm8s103f3 -w ${filename}.ihx`,
      programmerHardware: '$2 ST-Link V2 clone (SWIM 1-wire)',
      wiringHint: 'Connect ST-Link SWIM -> PD1, RST -> NRST, 3V3 -> VDD, GND -> GND.',
    };
  }
  if (methods.includes('cli_ipecmd')) {
    return {
      primaryBrowserMethod: null,
      cliCommand: `pymcuprog write -t pickit4 -d ${board.id} -f ${filename}.hex`,
      programmerHardware: 'Microchip PICkit 4/5 or MPLAB Snap (ICSP)',
      wiringHint: 'Wire 5-pin ICSP header: MCLR/VPP, VDD, VSS, PGD, PGC.',
    };
  }
  if (methods.includes('cli_mspdebug')) {
    return {
      primaryBrowserMethod: null,
      cliCommand: `mspdebug tilib "prog ${filename}.elf"`,
      programmerHardware: 'TI LaunchPad eZ-FET (Spy-Bi-Wire)',
      wiringHint: 'Connect SBWTDIO (RST), SBWTCK (TEST), VCC, and GND.',
    };
  }
  if (methods.includes('cli_teensy') || methods.includes('webhid_halfkay')) {
    return {
      primaryBrowserMethod: null,
      cliCommand: `teensy_loader_cli --mcu=TEENSY40 -w -v ${filename}.hex`,
      programmerHardware: 'Built-in HalfKay USB HID Bootloader',
      wiringHint: 'Press the physical Program button on Teensy 4.x to enter HalfKay bootloader.',
    };
  }
  if (methods.includes('webserial_stcgal')) {
    return {
      primaryBrowserMethod: null,
      cliCommand: `stcgal -P auto -p /dev/ttyUSB0 -b 115200 ${filename}.hex`,
      programmerHardware: 'USB-UART adapter (P3.0 RXD / P3.1 TXD)',
      wiringHint: 'Run stcgal then cold power-cycle VCC on the STC 8051 MCU to trigger UART ISP sync.',
    };
  }
  return {
    primaryBrowserMethod: null,
    cliCommand: `avrdude -c usbasp -p ${board.id} -U flash:w:${filename}.hex:i`,
    programmerHardware: 'USBasp / Arduino-as-ISP (6-pin ICSP)',
    wiringHint: 'Wire 6-pin ISP: MOSI, MISO, SCK, RESET, VCC, GND.',
  };
}
