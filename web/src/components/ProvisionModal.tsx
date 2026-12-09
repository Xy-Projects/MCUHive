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
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api';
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
  onClose: () => void;
  onDeviceCreated: (device: Device) => void;
  onDeviceFlashed?: (deviceId: string) => void;
}

export const ProvisionModal: React.FC<ProvisionModalProps> = ({
  sites,
  activeSiteId,
  replaceDevice,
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

  const [name, setName] = useState(replaceDevice?.name ?? '');
  const [boardType, setBoardType] = useState<'pico_w' | 'pico_2_w'>(
    replaceDevice?.board_type === 'pico_2_w' ? 'pico_2_w' : 'pico_w',
  );
  const [room, setRoom] = useState(replaceDevice?.room ?? 'Living Room');
  const [wifiSsid, setWifiSsid] = useState(initialSite?.default_wifi_ssid ?? '');
  const [wifiPassword, setWifiPassword] = useState('');
  const [serverWsUrl, setServerWsUrl] = useState(
    initialSite?.server_ws_url || `ws://${window.location.hostname}:8080/ws/device`,
  );

  // Optional imported DeviceBlueprint when replacing a faulty device from an exported JSON file
  const [importedBlueprint, setImportedBlueprint] = useState<DeviceBlueprint | null>(null);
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

  const hasWebSerial =
    typeof navigator !== 'undefined' && Boolean((navigator as NavigatorWithSerial).serial);
  const hasFsApi =
    typeof window !== 'undefined' &&
    Boolean((window as WindowWithFsApi).showOpenFilePicker && (window as WindowWithFsApi).showDirectoryPicker);

  const appendLog = (line: string) => {
    setDeployLogs((prev) => [...prev, line]);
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
      setBoardType(parsed.board_type === 'pico_2_w' ? 'pico_2_w' : 'pico_w');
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
   * enters MicroPython Raw REPL (Ctrl-C, Ctrl-A), base64-writes `config.json`, `ws_client.py`,
   * `drivers.py`, and `main.py` into internal flash, and soft-reboots the board!
   */
  const handleWebSerialDeploy = async () => {
    if (!prepared) return;
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      setError('WebSerial is not supported in this browser. Use Chrome or Edge, or download the files below.');
      return;
    }

    setError(null);
    setDeploying(true);
    setDeployedOk(false);
    setDeployLogs(['Requesting USB Serial port (select Raspberry Pi Pico / MicroPython CDC)…']);

    let port: WebSerialPort | null = null;
    try {
      port = await nav.serial
        .requestPort({ filters: [{ usbVendorId: 0x2e8a }] })
        .catch(() => nav.serial!.requestPort());
      await port.open({ baudRate: 115200 });
      appendLog('Serial port opened @ 115200 baud.');

      const encoder = new TextEncoder();
      const writer = port.writable!.getWriter();

      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const writeRaw = async (bytes: Uint8Array) => {
        await writer.write(bytes);
      };
      const writeStr = async (s: string) => {
        const data = encoder.encode(s);
        const chunkSize = 128;
        for (let i = 0; i < data.length; i += chunkSize) {
          await writer.write(data.slice(i, i + chunkSize));
          await sleep(8);
        }
      };

      appendLog('Interrupting running code and entering MicroPython Raw REPL…');
      await writeRaw(new Uint8Array([0x03, 0x03]));
      await sleep(250);
      await writeRaw(new Uint8Array([0x01]));
      await sleep(250);

      const fileOrder = ['config.json', 'ws_client.py', 'drivers.py', 'main.py'];
      for (const fname of fileOrder) {
        const content = prepared.files[fname];
        if (!content) continue;
        appendLog(`Writing ${fname} (${content.length} bytes) to Pico flash…`);
        const utf8Bytes = encoder.encode(content);
        let bin = '';
        for (let i = 0; i < utf8Bytes.length; i++) {
          bin += String.fromCharCode(utf8Bytes[i]);
        }
        const b64 = btoa(bin);

        await writeStr(`import ubinascii\nf = open("${fname}", "wb")\n`);
        const b64Chunk = 512;
        for (let i = 0; i < b64.length; i += b64Chunk) {
          const slice = b64.slice(i, i + b64Chunk);
          await writeStr(`f.write(ubinascii.a2b_base64("${slice}"))\n`);
        }
        await writeStr(`f.close()\nprint("WROTE:${fname}")\n`);
        await writeRaw(new Uint8Array([0x04]));
        await sleep(350);
        appendLog(`✓ Deployed ${fname}`);
      }

      appendLog('Rebooting Pico into MCUHive Agent v0.3.0…');
      await writeRaw(new Uint8Array([0x02]));
      await sleep(100);
      await writeRaw(new Uint8Array([0x04]));
      await sleep(200);

      writer.releaseLock();
      await port.close();
      port = null;

      appendLog(
        `Done! '${prepared.device.name}' is connecting to site '${prepared.site_name}' and will restore all ${prepared.restored_components} hardware module(s) automatically.`,
      );
      setDeployedOk(true);
      onDeviceFlashed?.(prepared.device.id);
    } catch (err) {
      if ((err as Error)?.name !== 'NotFoundError') {
        const msg = err instanceof Error ? err.message : 'WebSerial deployment failed';
        setError(msg);
        appendLog(`ERROR: ${msg}`);
      }
      if (port) {
        try {
          await port.close();
        } catch {
          // ignore
        }
      }
    } finally {
      setDeploying(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Usb size={17} color="var(--accent)" />
            {replaceDevice
              ? `Replace / Re-Flash: ${replaceDevice.name}`
              : 'Adopt & Provision Raspberry Pi Pico'}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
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
                  Choose the <strong>Site</strong> this Pico belongs to, or import an exported{' '}
                  <strong>Device Blueprint JSON</strong> to replace a faulty board with all of its
                  old pin & hardware settings automatically restored.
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
                        <strong>Replacing a faulty Pico from backup?</strong>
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
                  <label>Board Model</label>
                  <select
                    className="select"
                    value={boardType}
                    onChange={(e) => setBoardType(e.target.value as 'pico_w' | 'pico_2_w')}
                  >
                    <option value="pico_w">Raspberry Pi Pico W (RP2040)</option>
                    <option value="pico_2_w">Raspberry Pi Pico 2 W (RP2350)</option>
                  </select>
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
                    placeholder="e.g., Attic Exhaust Pico (rpi6)"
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
                    placeholder="MyHomeWiFi"
                    required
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
                    : 'Next: Flash & Deploy to Pico →'}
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

              {/* Server-local USB BOOTSEL detection */}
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

              {/* Step 2: Live WebSerial Deploy (4 files including drivers.py!) */}
              <div className="comp-card">
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                  Step 2 — Deploy MCUHive Agent, Drivers & Config over WebSerial
                </div>
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  With the Pico booted into MicroPython over USB, click below to push{' '}
                  <code className="mono">config.json</code>, <code className="mono">ws_client.py</code>,{' '}
                  <code className="mono">drivers.py</code>, and <code className="mono">main.py</code>{' '}
                  directly from Chrome/Edge and reboot.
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
                        : 'Connect Pico via WebSerial & Deploy'}
                  </button>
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
                      <CheckCircle2 size={15} /> Flashed & rebooting!
                    </span>
                  )}
                </div>

                {deployLogs.length > 0 && (
                  <div className="terminal-log">{deployLogs.join('\n')}</div>
                )}
              </div>

              {/* Manual fallback downloads */}
              <div className="comp-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <strong style={{ fontSize: 12.5 }}>Manual / CLI Fallback Files</strong>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {(['config.json', 'ws_client.py', 'drivers.py', 'main.py'] as const).map((fn) => (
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
