import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  FolderOutput,
  HardDrive,
  RefreshCw,
  RotateCw,
  Square,
  Terminal,
  Trash2,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api';
import { ADOPTABLE_BOARDS, getBoardProfile, isStandaloneBoard, STANDALONE_BOARDS } from '../mcuBoards';
import type {
  Device,
  DeviceBlueprint,
  LocalUsbDrive,
  ProvisionPrepareResponse,
  Site,
} from '../types';

interface WebSerialPort {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort(options?: { filters?: { usbVendorId?: number }[] }): Promise<WebSerialPort>;
  };
}

interface WindowWithFsApi extends Window {
  showOpenFilePicker?: (opts?: unknown) => Promise<Array<{ getFile(): Promise<File> }>>;
  showDirectoryPicker?: (opts?: unknown) => Promise<{
    name: string;
    getFileHandle(name: string, opts?: { create?: boolean }): Promise<{
      createWritable(): Promise<{ write(data: Blob | BufferSource): Promise<void>; close(): Promise<void> }>;
    }>;
  }>;
}

interface ProvisionModalProps {
  sites: Site[];
  activeSiteId: string | null;
  /** Optional: open directly in Replace / Re-Flash mode for an existing or migrated device. */
  replaceDevice?: Device | null;
  /** Optional: pre-loaded community project blueprint to clone & flash. */
  initialBlueprint?: DeviceBlueprint | null;
  onClose: () => void;
  onDeviceCreated: (device: Device) => void;
  onDeviceFlashed?: (deviceId: string) => void;
}

export const ProvisionModal: React.FC<ProvisionModalProps> = ({
  sites,
  activeSiteId,
  replaceDevice,
  initialBlueprint,
  onClose,
  onDeviceCreated,
  onDeviceFlashed,
}) => {
  const configurableSites = sites.filter((s) => s.permissions.can_configure);
  const initialSite =
    (replaceDevice ? sites.find((s) => s.id === replaceDevice.site_id) : null) ??
    configurableSites.find((s) => s.id === activeSiteId) ??
    configurableSites[0] ??
    sites[0] ??
    null;

  const [siteId, setSiteId] = useState(initialSite?.id ?? '');
  const selectedSite = sites.find((s) => s.id === siteId) ?? initialSite;

  const [name, setName] = useState(replaceDevice?.name ?? initialBlueprint?.name ?? '');
  const [boardType, setBoardType] = useState<string>(
    replaceDevice?.board_type ?? initialBlueprint?.board_type ?? 'pico_w',
  );
  const [room, setRoom] = useState(replaceDevice?.room ?? initialBlueprint?.room ?? 'Living Room');
  const [wifiSsid, setWifiSsid] = useState(initialSite?.default_wifi_ssid ?? '');
  const [wifiPassword, setWifiPassword] = useState('');
  const defaultServerWsUrl =
    window.location.protocol === 'https:'
      ? `wss://${window.location.host}/ws/device`
      : window.location.port === '5173'
        ? `ws://${window.location.hostname}:8080/ws/device`
        : `ws://${window.location.host}/ws/device`;
  const [serverWsUrl, setServerWsUrl] = useState(
    initialSite?.server_ws_url || defaultServerWsUrl,
  );

  // Optional imported DeviceBlueprint when replacing a faulty device or cloning a community build
  const [importedBlueprint, setImportedBlueprint] = useState<DeviceBlueprint | null>(
    initialBlueprint ?? null,
  );
  const bpInputRef = useRef<HTMLInputElement | null>(null);

  const [prepared, setPrepared] = useState<ProvisionPrepareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deployLogs, setDeployLogs] = useState<string[]>([]);
  const [deploying, setDeploying] = useState(false);
  const [deployedOk, setDeployedOk] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [localDrives, setLocalDrives] = useState<LocalUsbDrive[]>([]);
  const [scanningUsb, setScanningUsb] = useState(false);
  const [patchingUf2, setPatchingUf2] = useState(false);

  // Live USB Serial Monitor state (for viewing Pico boot, Wi-Fi, and WebSocket logs)
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [monitorConnected, setMonitorConnected] = useState(false);
  const [monitorText, setMonitorText] = useState('');
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const monitorPortRef = useRef<WebSerialPort | null>(null);
  const monitorReaderRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const monitorWriterRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const monitorLoopRef = useRef<Promise<void> | null>(null);
  const serialLogRef = useRef<HTMLDivElement | null>(null);
  const deployLogRef = useRef<HTMLDivElement | null>(null);

  const hasWebSerial =
    typeof navigator !== 'undefined' && Boolean((navigator as NavigatorWithSerial).serial);
  const hasFsApi =
    typeof window !== 'undefined' &&
    Boolean((window as WindowWithFsApi).showOpenFilePicker && (window as WindowWithFsApi).showDirectoryPicker);

  const appendLog = (line: string) => {
    setDeployLogs((prev) => [...prev, line]);
  };

  const replaceLastLog = (line: string) => {
    setDeployLogs((prev) => (prev.length === 0 ? [line] : [...prev.slice(0, -1), line]));
  };

  const appendMonitorText = (raw: string) => {
    const cleaned = raw
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
    if (!cleaned) return;
    setMonitorText((prev) => {
      const next = prev + cleaned;
      return next.length > 24000 ? next.slice(-20000) : next;
    });
  };

  const stopSerialMonitor = async () => {
    const reader = monitorReaderRef.current;
    const writer = monitorWriterRef.current;
    const port = monitorPortRef.current;
    const loop = monitorLoopRef.current;
    monitorReaderRef.current = null;
    monitorWriterRef.current = null;
    monitorPortRef.current = null;
    monitorLoopRef.current = null;

    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      if (loop) {
        await loop.catch(() => {});
      }
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }
    if (writer) {
      try {
        writer.releaseLock();
      } catch {
        // ignore
      }
    }
    if (port) {
      try {
        await port.close();
      } catch {
        // ignore
      }
    }
    setMonitorConnected(false);
  };

  useEffect(() => {
    if (serialLogRef.current) {
      serialLogRef.current.scrollTop = serialLogRef.current.scrollHeight;
    }
  }, [monitorText]);

  useEffect(() => {
    if (deployLogRef.current) {
      deployLogRef.current.scrollTop = deployLogRef.current.scrollHeight;
    }
  }, [deployLogs]);

  useEffect(() => {
    return () => {
      void stopSerialMonitor();
    };
  }, []);

  const handleConnectSerialMonitor = async () => {
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      setMonitorError('WebSerial requires Chrome or Edge.');
      return;
    }
    setMonitorError(null);
    setMonitorOpen(true);
    await stopSerialMonitor();

    let port: WebSerialPort | null = null;
    try {
      port = await nav.serial.requestPort();
      await port.open({ baudRate: 115200 });

      const reader = port.readable!.getReader();
      const writer = port.writable!.getWriter();
      const decoder = new TextDecoder('utf-8', { fatal: false });

      monitorPortRef.current = port;
      monitorReaderRef.current = reader;
      monitorWriterRef.current = writer;
      setMonitorConnected(true);
      appendMonitorText('\n--- Connected to MCU USB Serial @ 115200 baud ---\n');

      monitorLoopRef.current = (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value && value.length > 0) {
              appendMonitorText(decoder.decode(value, { stream: true }));
            }
          }
        } catch {
          // Disconnect or manual cancel
        } finally {
          if (monitorPortRef.current === port) {
            setMonitorConnected(false);
            appendMonitorText('\n--- Serial monitor disconnected ---\n');
            monitorReaderRef.current = null;
            monitorWriterRef.current = null;
            monitorPortRef.current = null;
            monitorLoopRef.current = null;
            try {
              reader.releaseLock();
            } catch {
              // ignore
            }
            try {
              writer.releaseLock();
            } catch {
              // ignore
            }
            try {
              await port?.close();
            } catch {
              // ignore
            }
          }
        }
      })();
    } catch (err) {
      if ((err as Error)?.name !== 'NotFoundError') {
        setMonitorError(err instanceof Error ? err.message : 'Failed to open USB serial monitor');
      }
      if (port && monitorPortRef.current !== port) {
        try {
          await port.close();
        } catch {
          // ignore
        }
      }
    }
  };

  const handleMonitorSoftReboot = async () => {
    const writer = monitorWriterRef.current;
    if (!writer) return;
    setMonitorError(null);
    try {
      appendMonitorText('\n--- Sending Soft Reboot (Ctrl-C, Ctrl-B, Ctrl-D) ---\n');
      await writer.write(new Uint8Array([0x03, 0x03]));
      await new Promise((r) => setTimeout(r, 120));
      await writer.write(new Uint8Array([0x02]));
      await new Promise((r) => setTimeout(r, 120));
      await writer.write(new Uint8Array([0x04]));
    } catch (err) {
      setMonitorError(err instanceof Error ? err.message : 'Failed to send reboot command');
    }
  };

  const refreshLocalUsb = async () => {
    setScanningUsb(true);
    try {
      const res = await api.listLocalUsb();
      setLocalDrives(res.drives);
    } catch {
      // ignore
    } finally {
      setScanningUsb(false);
    }
  };

  useEffect(() => {
    if (prepared) {
      refreshLocalUsb();
    }
  }, [prepared?.device.id]);

  const handleSiteChange = (nextSiteId: string) => {
    setSiteId(nextSiteId);
    const s = sites.find((item) => item.id === nextSiteId);
    if (s) {
      setWifiSsid(s.default_wifi_ssid);
      setWifiPassword('');
      setServerWsUrl(s.server_ws_url);
    }
  };

  const handleImportBlueprintFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as DeviceBlueprint;
      if (parsed.blueprint_kind !== 'mcuhive_device_blueprint') {
        throw new Error("File is not a valid MCUHive Device Blueprint ('mcuhive_device_blueprint').");
      }
      setImportedBlueprint(parsed);
      setName(parsed.name);
      setBoardType(parsed.board_type || 'pico_w');
      setRoom(parsed.room || 'Unassigned');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read device blueprint JSON');
    } finally {
      e.target.value = '';
    }
  };

  const handlePrepare = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!siteId) {
      setError('Please select a target site.');
      return;
    }
    if (!name.trim() || (!wifiSsid.trim() && !selectedSite?.default_wifi_ssid) || !serverWsUrl.trim()) {
      setError('Please enter device name, Wi-Fi SSID, and MCUHive server URL.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.prepareProvision({
        site_id: siteId,
        name: name.trim(),
        board_type: boardType,
        room: room.trim() || 'Unassigned',
        wifi_ssid: wifiSsid.trim() || undefined,
        wifi_password: wifiPassword || undefined,
        server_ws_url: serverWsUrl.trim() || undefined,
        replace_device_id: replaceDevice?.id,
        imported_blueprint: !replaceDevice && importedBlueprint ? importedBlueprint : undefined,
      });
      setPrepared(res);
      onDeviceCreated(res.device);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prepare provisioning bundle');
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const downloadBlob = (filename: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadFile = (filename: string, content: string) => {
    downloadBlob(filename, new Blob([content], { type: 'text/plain;charset=utf-8' }));
  };

  const handleDownloadConfigUf2Overlay = async () => {
    if (!prepared) return;
    setError(null);
    setPatchingUf2(true);
    try {
      const fname = `mcuhive-${prepared.device.id}-config.uf2`;
      const blob = await api.buildUf2Blob({
        board_type: prepared.device.board_type,
        config_json: prepared.config_json,
        filename: fname,
      });
      downloadBlob(fname, blob);
      appendLog(`Generated config-sector UF2 overlay: ${fname} (${blob.size} bytes)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'UF2 generation failed');
    } finally {
      setPatchingUf2(false);
    }
  };

  const handlePatchAndFlashUf2 = async (copyDirectToDrive: boolean) => {
    if (!prepared) return;
    const w = window as WindowWithFsApi;
    if (!w.showOpenFilePicker) {
      setError('File System Access API is required in Chrome/Edge to patch a local .uf2 file.');
      return;
    }
    setError(null);
    setPatchingUf2(true);
    try {
      appendLog('Select your downloaded MicroPython base .uf2 file…');
      const [fileHandle] = await w.showOpenFilePicker({
        types: [{ description: 'RP2040/RP2350 UF2 Firmware', accept: { 'application/octet-stream': ['.uf2'] } }],
      });
      const uf2File = await fileHandle.getFile();
      const ab = await uf2File.arrayBuffer();
      const bytes = new Uint8Array(ab);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      const b64 = btoa(bin);
      const outName = `mcuhive-${prepared.device.id}.uf2`;
      appendLog(`Patching ${uf2File.name} with site '${prepared.site_name}' config sector…`);
      const patchedBlob = await api.buildUf2Blob({
        board_type: prepared.device.board_type,
        config_json: prepared.config_json,
        base_uf2_b64: b64,
        filename: outName,
      });

      if (copyDirectToDrive && w.showDirectoryPicker) {
        appendLog(`Select the mounted RPI-RP2 / RP2350 drive to flash ${outName}…`);
        const dirHandle = await w.showDirectoryPicker({ mode: 'readwrite' });
        const outHandle = await dirHandle.getFileHandle(outName, { create: true });
        const writable = await outHandle.createWritable();
        await writable.write(patchedBlob);
        await writable.close();
        appendLog(`✓ Flashed patched ${outName} directly to ${dirHandle.name}!`);
        onDeviceFlashed?.(prepared.device.id);
      } else {
        downloadBlob(outName, patchedBlob);
        appendLog(`✓ Downloaded patched single-file UF2: ${outName} (${Math.round(patchedBlob.size / 1024)} KB)`);
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'UF2 patching failed');
      }
    } finally {
      setPatchingUf2(false);
    }
  };

  /**
   * Connects directly to the Raspberry Pi Pico W / Pico 2 W over browser WebSerial,
   * enters MicroPython Raw REPL (Ctrl-C, Ctrl-B, Ctrl-A) with full bidirectional flow
   * control, streams `config.json`, `ws_client.py`, `drivers.py`, and `main.py` in
   * small ~1.5 KB verified chunks, and soft-reboots the board.
   */
  const handleWebSerialDeploy = async () => {
    if (!prepared) return;
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      setError('WebSerial is not supported in this browser. Use Chrome or Edge, or download the files below.');
      return;
    }

    const targetBoard = getBoardProfile(prepared.device.board_type);
    const boardName = targetBoard.short_name;

    setError(null);
    setMonitorError(null);
    await stopSerialMonitor();
    setDeploying(true);
    setDeployedOk(false);
    setDeployLogs([`Requesting USB Serial port (select your ${boardName} / MicroPython USB port)…`]);

    let port: WebSerialPort | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
    let readLoopDone: Promise<void> | null = null;
    let handedOffToMonitor = false;
    const streamState: { mode: 'deploy' | 'monitor' } = { mode: 'deploy' };
    let rxBuf = '';
    let readClosed = false;
    const waiters: Array<() => void> = [];

    const notifyWaiters = () => {
      for (const fn of waiters.slice()) {
        fn();
      }
    };

    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

    const withTimeout = <T,>(promise: Promise<T>, ms: number, msg: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(msg)), ms);
        promise.then(
          (val) => {
            window.clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            window.clearTimeout(timer);
            reject(err);
          },
        );
      });

    const waitFor = (predicate: () => boolean, timeoutMs: number, label: string): Promise<void> => {
      if (predicate()) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        let settled = false;
        const onData = () => {
          if (settled) return;
          if (predicate()) {
            settled = true;
            window.clearTimeout(timer);
            const idx = waiters.indexOf(onData);
            if (idx >= 0) waiters.splice(idx, 1);
            resolve();
          } else if (readClosed) {
            settled = true;
            window.clearTimeout(timer);
            const idx = waiters.indexOf(onData);
            if (idx >= 0) waiters.splice(idx, 1);
            reject(new Error(`Serial connection closed while waiting for ${label}`));
          }
        };
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          const idx = waiters.indexOf(onData);
          if (idx >= 0) waiters.splice(idx, 1);
          const snippet = rxBuf.slice(-160).replace(/[\x00-\x1f]/g, ' ').trim();
          reject(
            new Error(
              `Timed out waiting for ${label}${snippet ? ` (last ${boardName} output: "${snippet}")` : ''}. Unplug & replug the ${boardName}, make sure Thonny/PuTTY is closed, and retry.`,
            ),
          );
        }, timeoutMs);
        waiters.push(onData);
      });
    };

    const bytesToBase64 = (bytes: Uint8Array): string => {
      let bin = '';
      for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
      }
      return btoa(bin);
    };

    try {
      port =
        targetBoard.family === 'pico'
          ? await nav.serial
              .requestPort({ filters: [{ usbVendorId: 0x2e8a }] })
              .catch(() => nav.serial!.requestPort())
          : await nav.serial.requestPort();
      await port.open({ baudRate: 115200 });
      appendLog('Serial port opened @ 115200 baud.');

      const encoder = new TextEncoder();
      const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
      writer = port.writable!.getWriter();
      reader = port.readable!.getReader();

      // Continuously drain USB CDC IN so the Pico's TinyUSB TX buffer never stalls;
      // seamlessly transitions into Live Serial Monitor mode after soft reboot.
      readLoopDone = (async () => {
        try {
          while (true) {
            const { value, done } = await reader!.read();
            if (done) break;
            if (value && value.length > 0) {
              if (streamState.mode === 'deploy') {
                let s = '';
                for (let i = 0; i < value.length; i++) {
                  s += String.fromCharCode(value[i]);
                }
                rxBuf += s;
                if (rxBuf.length > 16384) {
                  rxBuf = rxBuf.slice(-8192);
                }
                notifyWaiters();
              } else {
                appendMonitorText(utf8Decoder.decode(value, { stream: true }));
              }
            }
          }
        } catch {
          // Expected when reader.cancel() is called or USB disconnects
        } finally {
          readClosed = true;
          notifyWaiters();
          if (streamState.mode === 'monitor' && monitorPortRef.current === port) {
            setMonitorConnected(false);
            appendMonitorText('\n--- Serial monitor disconnected ---\n');
            monitorReaderRef.current = null;
            monitorWriterRef.current = null;
            monitorPortRef.current = null;
            monitorLoopRef.current = null;
            try {
              reader?.releaseLock();
            } catch {
              // ignore
            }
            try {
              writer?.releaseLock();
            } catch {
              // ignore
            }
            try {
              await port?.close();
            } catch {
              // ignore
            }
          }
        }
      })();

      const writeRaw = async (bytes: Uint8Array) => {
        await withTimeout(
          writer!.write(bytes),
          5000,
          `USB serial write timed out — check the cable or replug your ${boardName}.`,
        );
      };

      const writePaced = async (s: string) => {
        const data = encoder.encode(s);
        // 64 bytes matches the RP2040/RP2350 Full-Speed USB bulk packet size
        const packetSize = 64;
        for (let i = 0; i < data.length; i += packetSize) {
          await writeRaw(data.subarray(i, Math.min(i + packetSize, data.length)));
          if (i + packetSize < data.length) {
            await sleep(3);
          }
        }
      };

      const execRaw = async (code: string, timeoutMs = 10000): Promise<string> => {
        rxBuf = '';
        await writePaced(code);
        await writeRaw(new Uint8Array([0x04])); // Ctrl-D executes raw REPL snippet

        let okIdx = -1;
        let eof1 = -1;
        let eof2 = -1;
        let promptIdx = -1;
        await waitFor(
          () => {
            okIdx = rxBuf.indexOf('OK');
            if (okIdx < 0) return false;
            eof1 = rxBuf.indexOf('\x04', okIdx + 2);
            if (eof1 < 0) return false;
            eof2 = rxBuf.indexOf('\x04', eof1 + 1);
            if (eof2 < 0) return false;
            promptIdx = rxBuf.indexOf('>', eof2 + 1);
            return promptIdx >= 0;
          },
          timeoutMs,
          'MicroPython Raw REPL response',
        );

        const stdout = rxBuf.slice(okIdx + 2, eof1);
        const stderr = rxBuf.slice(eof1 + 1, eof2);
        rxBuf = rxBuf.slice(promptIdx + 1);
        if (stderr.trim().length > 0) {
          throw new Error(`MicroPython error: ${stderr.trim()}`);
        }
        return stdout;
      };

      appendLog('Interrupting running code and entering MicroPython Raw REPL…');
      // Recover cleanly whether Pico is running main.py, at normal REPL, or stuck in Raw REPL
      await writeRaw(new Uint8Array([0x03, 0x03]));
      await sleep(150);
      await writeRaw(new Uint8Array([0x02])); // Exit Raw REPL if previously interrupted mid-flash
      await sleep(150);
      await writeRaw(new Uint8Array([0x03, 0x03]));
      await sleep(150);

      let enteredRaw = false;
      for (let attempt = 1; attempt <= 3; attempt++) {
        rxBuf = '';
        await writeRaw(new Uint8Array([0x01])); // Ctrl-A: enter Raw REPL
        try {
          await waitFor(
            () => rxBuf.includes('raw REPL') && rxBuf.includes('>'),
            2500,
            'Raw REPL banner',
          );
          enteredRaw = true;
          break;
        } catch {
          await writeRaw(new Uint8Array([0x03, 0x03]));
          await sleep(250);
        }
      }
      if (!enteredRaw) {
        throw new Error(
          `Could not enter MicroPython Raw REPL. Confirm MicroPython firmware is installed on your ${boardName}, close Thonny/PuTTY if open, replug the board, and try again.`,
        );
      }
      rxBuf = '';
      appendLog('✓ MicroPython Raw REPL ready.');

      // Prepare helpers once on the Pico (and acquire/feed RP2040/RP2350 hardware WDT if armed!)
      await execRaw(
        'import gc, os, machine\ntry:\n import binascii as _b\nexcept ImportError:\n import ubinascii as _b\n_w = None\ntry:\n _w = machine.WDT(timeout=8300)\nexcept Exception:\n pass\nif _w: _w.feed()\n',
      );

      const fileOrder = ['config.json', 'ws_client.py', 'drivers.py', 'main.py'];
      // 1,536 raw bytes = 2,048 base64 chars per Raw REPL chunk (~2.1 KB RAM, zero CDC overrun)
      const RAW_CHUNK_BYTES = 1536;

      for (const fname of fileOrder) {
        const content = prepared.files[fname];
        if (!content) continue;
        const utf8Bytes = encoder.encode(content);
        const total = utf8Bytes.length;
        appendLog(`Writing ${fname} (0 / ${total} bytes)…`);

        await execRaw(`if _w: _w.feed()\n_f = open(${JSON.stringify(fname)}, "wb")\n`);
        for (let offset = 0; offset < total; offset += RAW_CHUNK_BYTES) {
          const end = Math.min(offset + RAW_CHUNK_BYTES, total);
          const b64 = bytesToBase64(utf8Bytes.subarray(offset, end));
          await execRaw(`if _w: _w.feed()\n_f.write(_b.a2b_base64("${b64}"))\n`, 12000);
          const pct = Math.round((end / total) * 100);
          replaceLastLog(`Writing ${fname} (${end} / ${total} bytes · ${pct}%)…`);
        }

        const sizeOut = await execRaw(
          `if _w: _w.feed()\n_f.close()\ndel _f\ngc.collect()\nprint(os.stat(${JSON.stringify(fname)})[6])\n`,
        );
        const writtenBytes = Number(sizeOut.trim());
        if (Number.isFinite(writtenBytes) && writtenBytes !== total) {
          throw new Error(
            `Size mismatch writing ${fname}: expected ${total} bytes, ${boardName} reported ${writtenBytes} bytes.`,
          );
        }
        replaceLastLog(`✓ Deployed ${fname} (${total} bytes verified)`);
      }

      // Feed WDT one last time so main.py gets a full 8.3 s window during soft-reset boot
      await execRaw('if _w: _w.feed()\n').catch(() => {});

      appendLog(`Rebooting ${boardName} into MCUHive Agent & streaming live boot logs…`);
      rxBuf = '';
      await writeRaw(new Uint8Array([0x02])); // Ctrl-B: exit Raw REPL -> Friendly REPL
      await waitFor(() => rxBuf.includes('>>>'), 800, 'REPL prompt').catch(() => {});

      // Switch the active serial reader straight into Live Serial Monitor mode before reboot
      // so every boot, Wi-Fi, and WebSocket log line appears with zero extra USB prompts.
      setMonitorText(`--- ${boardName} rebooting (Live USB Serial Monitor @ 115200 baud) ---\n`);
      setMonitorOpen(true);
      setMonitorConnected(true);
      streamState.mode = 'monitor';
      monitorPortRef.current = port;
      monitorReaderRef.current = reader;
      monitorWriterRef.current = writer;
      monitorLoopRef.current = readLoopDone;
      handedOffToMonitor = true;

      await writeRaw(new Uint8Array([0x04])); // Ctrl-D: soft reset -> boots main.py
      await sleep(100);

      appendLog(
        `Done! '${prepared.device.name}' is rebooting — watch the Live Serial Monitor below to verify Wi-Fi and hub connection.`,
      );
      setDeployedOk(true);
      onDeviceFlashed?.(prepared.device.id);
    } catch (err) {
      if ((err as Error)?.name !== 'NotFoundError') {
        const msg = err instanceof Error ? err.message : 'WebSerial deployment failed';
        setError(msg);
        appendLog(`ERROR: ${msg}`);
      }
    } finally {
      if (!handedOffToMonitor) {
        if (reader) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          if (readLoopDone) {
            await readLoopDone.catch(() => {});
          }
          try {
            reader.releaseLock();
          } catch {
            // ignore
          }
        }
        if (writer) {
          try {
            writer.releaseLock();
          } catch {
            // ignore
          }
        }
        if (port) {
          try {
            await port.close();
          } catch {
            // ignore
          }
        }
      }
      setDeploying(false);
    }
  };

  const renderSerialMonitorCard = () => (
    <div className="comp-card">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Terminal size={14} color="var(--accent)" />
          <strong style={{ fontSize: 13 }}>Live MCU USB Serial Logs</strong>
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: '2px 7px',
              borderRadius: 999,
              background: monitorConnected ? 'rgba(16, 185, 129, 0.16)' : 'var(--bg-subtle)',
              color: monitorConnected ? 'var(--emerald)' : 'var(--text-secondary)',
            }}
          >
            {monitorConnected ? '● Connected @ 115200' : 'Disconnected'}
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {monitorConnected ? (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleMonitorSoftReboot}
                title="Interrupt and soft-reboot the MCU to watch boot logs from the start"
              >
                <RotateCw size={12} /> Soft Reboot
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void stopSerialMonitor()}
              >
                <Square size={11} /> Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              disabled={!hasWebSerial || deploying}
              onClick={handleConnectSerialMonitor}
            >
              <Terminal size={12} /> Connect Serial Monitor
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={!monitorText}
            onClick={() => copyText('serial', monitorText)}
          >
            <Copy size={11} /> {copiedKey === 'serial' ? 'Copied!' : 'Copy'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={!monitorText}
            onClick={() => setMonitorText('')}
            title="Clear serial console"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {monitorError && <div className="callout error" style={{ padding: '7px 10px', fontSize: 12 }}>{monitorError}</div>}

      <div
        ref={serialLogRef}
        className="terminal-log"
        style={{ maxHeight: 220, minHeight: 96 }}
      >
        {monitorText ||
          (monitorConnected
            ? 'Listening for MicroPython output… Click "Soft Reboot" to watch Wi-Fi & Hub startup from the beginning.'
            : 'Click "Connect Serial Monitor" and pick your MCU USB port to inspect live Wi-Fi, IP, and WebSocket logs.')}
      </div>

      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
        Troubleshooting tips: Most Wi-Fi MCUs (Pico W, ESP32, UNO R4 WiFi) use <strong>2.4 GHz</strong> Wi-Fi (SSIDs are{' '}
        <strong>case-sensitive</strong>) and HTTPS hubs require <code className="mono">wss://…/ws/device</code>.
      </div>
    </div>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Usb size={17} color="var(--accent)" />
            {replaceDevice
              ? `Replace / Re-Flash: ${replaceDevice.name}`
              : prepared
                ? `Deploy to ${getBoardProfile(prepared.device.board_type).short_name}`
                : 'Adopt & Provision MCU'}
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {hasWebSerial && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  if (monitorOpen) {
                    setMonitorOpen(false);
                  } else {
                    setMonitorOpen(true);
                  }
                }}
                title="View live USB serial logs from a connected MCU"
              >
                <Terminal size={13} />
                {monitorConnected ? 'Serial Logs ●' : 'Serial Logs'}
              </button>
            )}
            <button className="btn btn-icon btn-ghost" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        {!prepared ? (
          <form onSubmit={handlePrepare} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <div className="modal-body">
              {replaceDevice ? (
                <div className="callout">
                  <strong>Replacement / Re-Flash Mode:</strong> Minting a fresh auth token for{' '}
                  <strong>{replaceDevice.name}</strong> (<span className="mono">{replaceDevice.id}</span>)
                  using site <strong>{selectedSite?.name}</strong>'s current Wi-Fi & server URL. All{' '}
                  <strong>{replaceDevice.components.length}</strong> configured hardware modules,
                  pin bindings, and historical trends stay intact!
                </div>
              ) : (
                <div className="callout">
                  Choose the <strong>Site</strong> and <strong>Board Model</strong> for this MCU, or import an exported{' '}
                  <strong>Device Blueprint JSON</strong> to replace a faulty board or clone a community build with all
                  pin &amp; hardware settings automatically restored.
                </div>
              )}

              {/* Import Device Blueprint bar (when not already replacing an in-DB device) */}
              {!replaceDevice && (
                <div
                  className="comp-card"
                  style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
                >
                  <div style={{ fontSize: 12.5 }}>
                    {importedBlueprint ? (
                      <>
                        <strong style={{ color: 'var(--emerald)' }}>
                          ✓ Imported Blueprint: {importedBlueprint.name}
                        </strong>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                          Will restore {importedBlueprint.components.length} hardware module(s):{' '}
                          {importedBlueprint.components
                            .map((c) => `${c.name} (GP${c.pins.map((p) => p.gpio).join(',')})`)
                            .join(' · ') || 'none'}
                        </div>
                      </>
                    ) : (
                      <>
                        <strong>Replacing a faulty MCU or cloning a build?</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                          Optional: import an exported <code>mcuhive-device-*.json</code> blueprint before flashing.
                        </div>
                      </>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      ref={bpInputRef}
                      type="file"
                      accept=".json,application/json"
                      style={{ display: 'none' }}
                      onChange={handleImportBlueprintFile}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => bpInputRef.current?.click()}
                    >
                      <FileUp size={13} />
                      {importedBlueprint ? 'Change Blueprint' : 'Import Device Blueprint'}
                    </button>
                    {importedBlueprint && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setImportedBlueprint(null)}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              )}

              {error && <div className="callout error">{error}</div>}

              {monitorOpen && renderSerialMonitorCard()}

              <div className="form-grid">
                <div className="field">
                  <label>Target Site</label>
                  <select
                    className="select"
                    value={siteId}
                    disabled={Boolean(replaceDevice)}
                    onChange={(e) => handleSiteChange(e.target.value)}
                    required
                  >
                    {(replaceDevice ? sites : configurableSites).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.id})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Board Model (Adoptable Hub Boards — Pico, ESP32, Arduino, Teensy, Linux RPi)</label>
                  <select
                    className="select"
                    value={boardType}
                    onChange={(e) => setBoardType(e.target.value)}
                  >
                    <optgroup label="Raspberry Pi Pico Family (3.3V MicroPython)">
                      {ADOPTABLE_BOARDS.filter((b) => b.family === 'pico').map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </optgroup>
                    <optgroup label="ESP32 & ESP8266 Family (3.3V MicroPython)">
                      {ADOPTABLE_BOARDS.filter((b) => b.family === 'esp32' || b.family === 'esp8266').map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </optgroup>
                    <optgroup label="Arduino & Teensy Family (Wi-Fi / USB Bridge)">
                      {ADOPTABLE_BOARDS.filter((b) => b.family === 'arduino' || b.family === 'teensy').map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </optgroup>
                    <optgroup label="Linux Single-Board Computers">
                      {ADOPTABLE_BOARDS.filter((b) => b.family === 'linux_rpi').map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </optgroup>
                    {isStandaloneBoard(boardType) && (
                      <optgroup label='Standalone ("Flash-and-Forget") MCU'>
                        {STANDALONE_BOARDS.filter((b) => b.id === boardType).map((b) => (
                          <option key={b.id} value={b.id}>{b.name}</option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                    {getBoardProfile(boardType).notes} Looking for a non-adopted &ldquo;flash-and-forget&rdquo; MCU (ATtiny, CH32V003, STM32 Blue/Black Pill, RP2040-Zero, nRF52840, SAMD21, PIC)? Use the <strong>Builder</strong> tab!
                  </div>
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Device Name</label>
                  <input
                    className="input"
                    value={name}
                    disabled={Boolean(replaceDevice)}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., Attic Exhaust Node (mcu-1)"
                    required
                    autoFocus={!replaceDevice}
                  />
                </div>
                <div className="field">
                  <label>Room / Location</label>
                  <input
                    className="input"
                    value={room}
                    disabled={Boolean(replaceDevice)}
                    onChange={(e) => setRoom(e.target.value)}
                    placeholder="Office, Garage, Attic, Greenhouse…"
                  />
                </div>
              </div>

              <div className="field">
                <label>MCUHive Server WebSocket URL (for {selectedSite?.name ?? 'site'})</label>
                <input
                  className="input mono"
                  value={serverWsUrl}
                  onChange={(e) => setServerWsUrl(e.target.value)}
                  placeholder="ws://192.168.1.100:8080/ws/device"
                  required
                />
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>
                    <Wifi size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    2.4 GHz Wi-Fi Network (SSID)
                  </label>
                  <input
                    className="input"
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    placeholder={
                      getBoardProfile(boardType).transport === 'wifi_ws'
                        ? 'MyHomeWiFi'
                        : 'Optional (wired / host network)'
                    }
                    required={getBoardProfile(boardType).transport === 'wifi_ws'}
                  />
                </div>
                <div className="field">
                  <label>
                    Wi-Fi Password
                    {selectedSite?.has_wifi_password && (
                      <span style={{ color: 'var(--emerald)', marginLeft: 5 }}>
                        (Site password saved ✓)
                      </span>
                    )}
                  </label>
                  <input
                    type="password"
                    className="input"
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    placeholder={
                      selectedSite?.has_wifi_password
                        ? 'Leave blank to use saved site password'
                        : '••••••••'
                    }
                  />
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading
                  ? 'Preparing Bundle…'
                  : replaceDevice
                    ? 'Next: Rotate Token & Flash Replacement →'
                    : `Next: Configure & Deploy to ${getBoardProfile(boardType).short_name} →`}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="modal-body">
              <div className="callout success">
                <strong>
                  {prepared.replaced_existing ? 'Ready to Re-Flash' : 'Registered'}{' '}
                  {prepared.device.name}
                </strong>{' '}
                on site <strong>{prepared.site_name}</strong> (<span className="mono">{prepared.site_id}</span>)
                {prepared.restored_components > 0
                  ? ` · ${prepared.restored_components} hardware module(s) ready to sync on first connect!`
                  : '.'}
              </div>

              {error && <div className="callout error">{error}</div>}

              {/* Server-local USB BOOTSEL detection (Pico family only) */}
              {getBoardProfile(prepared.device.board_type).family === 'pico' && (
              <div className="comp-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>
                    <HardDrive size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                    Step 1 — Base MicroPython UF2 & Custom Config Patcher
                  </strong>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={refreshLocalUsb}
                    disabled={scanningUsb}
                  >
                    <RefreshCw size={12} /> {scanningUsb ? 'Scanning…' : 'Detect BOOTSEL USB'}
                  </button>
                </div>

                {localDrives.length > 0 && (
                  <div className="callout success" style={{ padding: '7px 10px', fontSize: 12 }}>
                    Detected Pico BOOTSEL drive on host:{' '}
                    {localDrives.map((d) => `${d.path} (${d.label})`).join(', ')}
                  </div>
                )}

                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Hold <strong>BOOTSEL</strong> while plugging in your{' '}
                  <strong>{prepared.uf2_board_label}</strong>. You can patch a base MicroPython{' '}
                  <code>.uf2</code> with this site's config sector or skip to Step 2 if MicroPython is already installed.
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                  <a
                    href={prepared.uf2_download_url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    <ExternalLink size={13} />
                    Official MicroPython UF2
                  </a>
                  {hasFsApi && (
                    <>
                      <button
                        className="btn btn-sm"
                        disabled={patchingUf2}
                        onClick={() => handlePatchAndFlashUf2(true)}
                      >
                        <FolderOutput size={13} />
                        Patch & Flash UF2 to RPI-RP2
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={patchingUf2}
                        onClick={() => handlePatchAndFlashUf2(false)}
                      >
                        <Download size={13} />
                        Build Patched .uf2
                      </button>
                    </>
                  )}
                  <button
                    className="btn btn-sm"
                    disabled={patchingUf2}
                    onClick={handleDownloadConfigUf2Overlay}
                  >
                    <Download size={12} /> Config UF2 Overlay
                  </button>
                </div>
              </div>
              )}

              {/* Step 2: Live WebSerial Deploy (Pico & ESP MicroPython boards) */}
              {(getBoardProfile(prepared.device.board_type).firmware_kind === 'pico_mpy' ||
                getBoardProfile(prepared.device.board_type).firmware_kind === 'esp_mpy') && (
              <div className="comp-card">
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                  {getBoardProfile(prepared.device.board_type).family === 'pico'
                    ? 'Step 2 — Deploy MCUHive Agent, Drivers & Config over WebSerial'
                    : `Step 1 — Deploy MicroPython Agent to ${getBoardProfile(prepared.device.board_type).short_name} over WebSerial`}
                </div>
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  With your <strong>{getBoardProfile(prepared.device.board_type).short_name}</strong> booted into MicroPython over USB, click below to push{' '}
                  <code className="mono">config.json</code>, <code className="mono">ws_client.py</code>,{' '}
                  <code className="mono">drivers.py</code>, and <code className="mono">main.py</code>{' '}
                  directly from Chrome/Edge and reboot.
                  {getBoardProfile(prepared.device.board_type).family !== 'pico' && (
                    <>
                      {' '}Need base MicroPython first?{' '}
                      <a href={prepared.uf2_download_url} target="_blank" rel="noreferrer">
                        Download official {getBoardProfile(prepared.device.board_type).short_name} MicroPython →
                      </a>
                    </>
                  )}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <button
                    className="btn btn-emerald"
                    onClick={handleWebSerialDeploy}
                    disabled={deploying || !hasWebSerial}
                  >
                    <Usb size={14} />
                    {deploying
                      ? 'Flashing over WebSerial…'
                      : deployedOk
                        ? 'Deployed! Flash Again'
                        : `Connect ${getBoardProfile(prepared.device.board_type).short_name} via WebSerial & Deploy`}
                  </button>
                  {hasWebSerial && !monitorConnected && (
                    <button
                      type="button"
                      className="btn"
                      onClick={handleConnectSerialMonitor}
                      disabled={deploying}
                    >
                      <Terminal size={14} />
                      Read MCU Serial Logs
                    </button>
                  )}
                  {!hasWebSerial && (
                    <span style={{ fontSize: 11.5, color: 'var(--amber-text)' }}>
                      WebSerial requires Chrome or Edge — use manual downloads below.
                    </span>
                  )}
                  {deployedOk && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 12,
                        color: 'var(--emerald)',
                      }}
                    >
                      <CheckCircle2 size={15} /> Flashed & streaming logs!
                    </span>
                  )}
                </div>

                {deployLogs.length > 0 && (
                  <div ref={deployLogRef} className="terminal-log">{deployLogs.join('\n')}</div>
                )}
              </div>
              )}

              {(monitorOpen || deployedOk || monitorText) && renderSerialMonitorCard()}

              {/* Manual fallback downloads */}
              <div className="comp-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <strong style={{ fontSize: 12.5 }}>Manual / CLI Fallback Files</strong>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {Object.keys(prepared.files).map((fn) => (
                      <button
                        key={fn}
                        className="btn btn-sm"
                        onClick={() => downloadFile(fn, prepared.files[fn] ?? '')}
                      >
                        <Download size={11} /> {fn}
                      </button>
                    ))}
                    <button
                      className="btn btn-sm"
                      onClick={() => copyText('cfg', prepared.config_json)}
                    >
                      <Copy size={11} /> {copiedKey === 'cfg' ? 'Copied!' : 'Copy JSON'}
                    </button>
                  </div>
                </div>
                {getBoardProfile(prepared.device.board_type).transport === 'serial_bridge' && (
                  <div className="callout" style={{ fontSize: 11.5 }}>
                    <strong>USB-Serial Bridge Quickstart ({getBoardProfile(prepared.device.board_type).short_name}):</strong>{' '}
                    Flash <code className="mono">mcuhive_serial_slave.ino</code> in Arduino IDE (if Arduino), download{' '}
                    <code className="mono">config.json</code> &amp; <code className="mono">mcuhive_serial_bridge.py</code>, then run:{' '}
                    <code className="mono">pip install pyserial &amp;&amp; python mcuhive_serial_bridge.py --config config.json</code>
                  </div>
                )}
                {getBoardProfile(prepared.device.board_type).firmware_kind === 'arduino_wifi' && (
                  <div className="callout" style={{ fontSize: 11.5 }}>
                    <strong>Arduino UNO R4 WiFi Quickstart:</strong> Download the pre-configured{' '}
                    <code className="mono">mcuhive_uno_r4_wifi.ino</code> above (Wi-Fi, site, and device token are already baked in!),
                    install <code className="mono">ArduinoJson</code> in Arduino IDE, and click Upload.
                  </div>
                )}
                {getBoardProfile(prepared.device.board_type).firmware_kind === 'linux_py' && (
                  <div className="callout" style={{ fontSize: 11.5 }}>
                    <strong>Linux Raspberry Pi Quickstart:</strong> Download <code className="mono">config.json</code>,{' '}
                    <code className="mono">mcuhive_linux_agent.py</code>, and <code className="mono">install-linux-agent.sh</code>{' '}
                    onto your Pi and run: <code className="mono">bash install-linux-agent.sh</code>
                  </div>
                )}
                <pre className="code-preview">{prepared.config_json}</pre>
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
