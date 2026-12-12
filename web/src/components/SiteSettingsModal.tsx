import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileUp,
  Globe,
  Plus,
  Save,
  Trash2,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api';
import { getBoardProfile } from '../mcuBoards';
import type { Device, Site, SiteBlueprint } from '../types';

interface SiteSettingsModalProps {
  sites: Site[];
  devices: Device[];
  initialSiteId: string | null;
  flashedDeviceIds: Set<string>;
  onClose: () => void;
  onSitesUpdated: (sites: Site[], selectSiteId?: string) => void;
  onDevicesAdded: (newDevices: Device[]) => void;
  onFlashDevice: (device: Device) => void;
}

type Mode = 'edit' | 'create' | 'import' | 'reflash_queue';

function defaultHubWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:8080/ws/device';
  if (window.location.protocol === 'https:') {
    return `wss://${window.location.host}/ws/device`;
  }
  if (window.location.port === '5173') {
    return `ws://${window.location.hostname}:8080/ws/device`;
  }
  return `ws://${window.location.host}/ws/device`;
}

export const SiteSettingsModal: React.FC<SiteSettingsModalProps> = ({
  sites,
  devices,
  initialSiteId,
  flashedDeviceIds,
  onClose,
  onSitesUpdated,
  onDevicesAdded,
  onFlashDevice,
}) => {
  const [mode, setMode] = useState<Mode>('edit');
  const [selectedId, setSelectedId] = useState<string>(initialSiteId ?? sites[0]?.id ?? '');

  // Edit / Create Site fields
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [serverWsUrl, setServerWsUrl] = useState<string>(() => defaultHubWsUrl());
  const [timezone, setTimezone] = useState('America/New_York');
  const [telemetryMs, setTelemetryMs] = useState(2000);

  // Site Import & Migration Re-Flash Queue state
  const [importBlueprint, setImportBlueprint] = useState<SiteBlueprint | null>(null);
  const [importName, setImportName] = useState('');
  const [importSsid, setImportSsid] = useState('');
  const [importPassword, setImportPassword] = useState('');
  const [importWsUrl, setImportWsUrl] = useState('');
  const [migratedSite, setMigratedSite] = useState<Site | null>(null);
  const [migratedDeviceIds, setMigratedDeviceIds] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedSite = mode === 'edit' ? sites.find((s) => s.id === selectedId) ?? sites[0] ?? null : null;

  useEffect(() => {
    if (mode === 'create') {
      setName('');
      setDescription('');
      setWifiSsid('');
      setWifiPassword('');
      setClearPassword(false);
      setServerWsUrl(defaultHubWsUrl());
      setTimezone('America/New_York');
      setTelemetryMs(2000);
      return;
    }
    if (mode === 'edit' && selectedSite) {
      setName(selectedSite.name);
      setDescription(selectedSite.description);
      setWifiSsid(selectedSite.default_wifi_ssid);
      setWifiPassword('');
      setClearPassword(false);
      setServerWsUrl(selectedSite.server_ws_url);
      setTimezone(selectedSite.timezone);
      setTelemetryMs(selectedSite.telemetry_interval_ms);
    }
  }, [mode, selectedSite?.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    if (!name.trim()) {
      setError('Site name is required.');
      return;
    }
    setSaving(true);
    try {
      if (mode === 'create') {
        const created = await api.createSite({
          name: name.trim(),
          description: description.trim(),
          default_wifi_ssid: wifiSsid.trim(),
          default_wifi_password: wifiPassword,
          server_ws_url: serverWsUrl.trim(),
          timezone: timezone.trim() || 'America/New_York',
          telemetry_interval_ms: telemetryMs,
        });
        const refreshed = await api.listSites();
        onSitesUpdated(refreshed, created.id);
        setMode('edit');
        setSelectedId(created.id);
        setStatusMsg(`Created site '${created.name}'.`);
      } else if (selectedSite) {
        await api.updateSite(selectedSite.id, {
          name: name.trim(),
          description: description.trim(),
          default_wifi_ssid: wifiSsid.trim(),
          default_wifi_password: clearPassword
            ? ''
            : wifiPassword.length > 0
              ? wifiPassword
              : undefined,
          server_ws_url: serverWsUrl.trim(),
          timezone: timezone.trim() || 'America/New_York',
          telemetry_interval_ms: telemetryMs,
        });
        const refreshed = await api.listSites();
        onSitesUpdated(refreshed);
        setWifiPassword('');
        setClearPassword(false);
        setStatusMsg(`Saved settings for '${name.trim()}'.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save site');
    } finally {
      setSaving(false);
    }
  };

  const handleExportSite = async () => {
    if (!selectedSite) return;
    setError(null);
    try {
      const bp = await api.exportSite(selectedSite.id);
      const slug = selectedSite.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const blob = new Blob([JSON.stringify(bp, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mcuhive-site-${slug || selectedSite.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(
        `Exported '${selectedSite.name}' with ${bp.devices.length} child device blueprint(s) (secrets stripped).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Site export failed');
    }
  };

  const handleChooseImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as SiteBlueprint;
      if (parsed.blueprint_kind !== 'mcuhive_site_blueprint') {
        throw new Error("File is not a valid MCUHive Site Blueprint ('mcuhive_site_blueprint').");
      }
      setImportBlueprint(parsed);
      setImportName(parsed.site.name);
      setImportSsid(parsed.site.default_wifi_ssid);
      setImportPassword('');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const defaultHost = `${window.location.hostname}:8080`;
      setImportWsUrl(`${proto}//${defaultHost}/ws/device`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse site backup JSON');
    } finally {
      e.target.value = '';
    }
  };

  const handleRunSiteImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importBlueprint) return;
    setError(null);
    setSaving(true);
    try {
      const res = await api.importSite({
        blueprint: importBlueprint,
        override_name: importName.trim() || undefined,
        wifi_ssid: importSsid.trim() || undefined,
        wifi_password: importPassword || undefined,
        server_ws_url: importWsUrl.trim() || undefined,
      });
      const refreshedSites = await api.listSites();
      onSitesUpdated(refreshedSites, res.site.id);
      onDevicesAdded(res.devices);
      setMigratedSite(res.site);
      setMigratedDeviceIds(res.devices.map((d) => d.id));
      setSelectedId(res.site.id);
      setMode('reflash_queue');
      setStatusMsg(
        `Imported site '${res.site.name}' with ${res.imported_device_count} device(s). Flash or configure each MCU below with the new server settings!`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Site import failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedSite) return;
    if (
      !window.confirm(
        `Delete site '${selectedSite.name}' and all MCU devices registered inside it?`,
      )
    ) {
      return;
    }
    setError(null);
    try {
      await api.deleteSite(selectedSite.id);
      const refreshed = await api.listSites();
      const nextId = refreshed[0]?.id ?? '';
      setSelectedId(nextId);
      onSitesUpdated(refreshed, nextId);
      setStatusMsg(`Deleted site '${selectedSite.name}'.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete site');
    }
  };

  // Devices shown in the Re-Flash Queue (either right after import, or for any selected site)
  const queueDevices =
    migratedDeviceIds.length > 0
      ? devices.filter((d) => migratedDeviceIds.includes(d.id))
      : selectedSite
        ? devices.filter((d) => d.site_id === selectedSite.id)
        : [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Globe size={17} color="var(--accent)" />
            Site Settings, Backup Export & Server Migration
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-split">
          {/* Left site list */}
          <div className="modal-sidebar">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setMode('create');
                setError(null);
                setStatusMsg(null);
              }}
            >
              <Plus size={14} /> Add New Site
            </button>

            <button
              type="button"
              className={`btn btn-sm ${mode === 'import' ? 'btn-emerald' : ''}`}
              onClick={() => {
                setMode('import');
                setError(null);
                setStatusMsg(null);
              }}
            >
              <FileUp size={14} /> Import Site Backup
            </button>

            {sites.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`sidebar-item ${mode === 'edit' && selectedSite?.id === s.id ? 'active' : ''}`}
                onClick={() => {
                  setMode('edit');
                  setSelectedId(s.id);
                  setError(null);
                  setStatusMsg(null);
                }}
              >
                <strong style={{ fontSize: 13 }}>{s.name}</strong>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  {devices.filter((d) => d.site_id === s.id).length} Pi(s) ·{' '}
                  {s.default_wifi_ssid || 'No Wi-Fi'}
                </span>
              </button>
            ))}
          </div>

          {/* Right Panel */}
          <div className="modal-main">
            {error && <div className="callout error">{error}</div>}
            {statusMsg && <div className="callout success">{statusMsg}</div>}

            {mode === 'import' ? (
              <form onSubmit={handleRunSiteImport} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <h3 style={{ margin: 0, fontSize: 16 }}>Import Site Backup (Server Migration)</h3>
                <div className="callout" style={{ fontSize: 12 }}>
                  Upload an exported <code>mcuhive-site-*.json</code> file. MCUHive will recreate
                  the site and every child device's pins, hardware modules, and calibration formulas,
                  then walk you through re-flashing each MCU for this server's URL &amp; Wi-Fi.
                </div>

                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={handleChooseImportFile}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <FileUp size={14} />
                    {importBlueprint ? 'Choose Different Site JSON' : 'Select Exported Site JSON'}
                  </button>
                  {importBlueprint && (
                    <span className="tag mono" style={{ color: 'var(--emerald)' }}>
                      {importBlueprint.site.name} · {importBlueprint.devices.length} MCU(s)
                    </span>
                  )}
                </div>

                {importBlueprint && (
                  <>
                    <div className="comp-card" style={{ gap: 6 }}>
                      <strong style={{ fontSize: 12.5 }}>
                        Devices included in backup ({importBlueprint.devices.length}):
                      </strong>
                      {importBlueprint.devices.map((d, i) => (
                        <div key={i} style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          • <strong>{d.name}</strong> ({d.room}) — {d.components.length} hardware
                          module(s):{' '}
                          <span className="mono" style={{ fontSize: 11 }}>
                            {d.components.map((c) => c.name).join(', ') || 'none'}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="form-grid">
                      <div className="field">
                        <label>Imported Site Name</label>
                        <input
                          className="input"
                          value={importName}
                          onChange={(e) => setImportName(e.target.value)}
                          required
                        />
                      </div>
                      <div className="field">
                        <label>New Server WebSocket URL</label>
                        <input
                          className="input mono"
                          value={importWsUrl}
                          onChange={(e) => setImportWsUrl(e.target.value)}
                          placeholder="ws://192.168.1.50:8080/ws/device"
                          required
                        />
                      </div>
                    </div>

                    <div className="form-grid">
                      <div className="field">
                        <label>Site 2.4 GHz Wi-Fi SSID</label>
                        <input
                          className="input"
                          value={importSsid}
                          onChange={(e) => setImportSsid(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>Site Wi-Fi Password (encrypted at rest)</label>
                        <input
                          type="password"
                          className="input"
                          value={importPassword}
                          onChange={(e) => setImportPassword(e.target.value)}
                          placeholder="Enter Wi-Fi password for new server"
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button type="submit" className="btn btn-primary" disabled={saving}>
                        <FileUp size={14} />
                        {saving
                          ? 'Importing Site…'
                          : `Import Site & ${importBlueprint.devices.length} Device(s) →`}
                      </button>
                    </div>
                  </>
                )}
              </form>
            ) : mode === 'reflash_queue' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    Re-Flash Devices — {migratedSite?.name ?? selectedSite?.name}
                  </h3>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setMigratedDeviceIds([]);
                      setMode('edit');
                    }}
                  >
                    ← Back to Site Settings
                  </button>
                </div>

                <div className="callout" style={{ fontSize: 12 }}>
                  Connect each MCU one by one and click <strong>Flash / Setup</strong> to
                  deploy this server's updated WebSocket URL, Wi-Fi settings, and fresh token. All
                  original pin assignments and hardware configs are preserved automatically!
                </div>

                {queueDevices.map((dev) => {
                  const isFlashed = flashedDeviceIds.has(dev.id);
                  return (
                    <div className="comp-card" key={dev.id}>
                      <div className="perm-row">
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                            <span className={`status-dot ${dev.online ? 'online' : 'offline'}`} />
                            <strong style={{ fontSize: 13.5 }}>{dev.name}</strong>
                            <span className="board-badge">
                              {getBoardProfile(dev.board_type).short_name}
                            </span>
                            {dev.online ? (
                              <span className="tag" style={{ color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                                <CheckCircle2 size={11} style={{ marginRight: 4 }} /> Online
                              </span>
                            ) : isFlashed ? (
                              <span className="tag" style={{ color: 'var(--accent)', borderColor: 'var(--accent)' }}>
                                Flashed — Waiting for Wi-Fi
                              </span>
                            ) : (
                              <span className="tag">Pending Flash</span>
                            )}
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                            {dev.room} · {dev.components.length} hardware module(s):{' '}
                            <span className="mono">
                              {dev.components.map((c) => c.name).join(', ') || 'none'}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => onFlashDevice(dev)}
                        >
                          <Usb size={13} /> Flash / Setup
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    {mode === 'create' ? 'Create New Site' : `Settings — ${selectedSite?.name ?? ''}`}
                  </h3>
                  {mode === 'edit' && selectedSite && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setMigratedSite(selectedSite);
                          setMigratedDeviceIds([]);
                          setMode('reflash_queue');
                        }}
                      >
                        <Usb size={12} /> Re-Flash Queue
                      </button>
                      <button type="button" className="btn btn-sm" onClick={handleExportSite}>
                        <Download size={12} /> Export Site JSON
                      </button>
                    </div>
                  )}
                </div>

                <div className="callout" style={{ fontSize: 12 }}>
                  Each site stores its own <strong>Wi-Fi credentials</strong> (encrypted at rest)
                  and <strong>MCUHive Server WebSocket URL</strong>. Export a site anytime to back
                  up or migrate all devices to a new MCUHive server.
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label>Site Name</label>
                    <input
                      className="input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g., Home, John's House, Work"
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Timezone</label>
                    <input
                      className="input mono"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      placeholder="America/New_York"
                    />
                  </div>
                </div>

                <div className="field">
                  <label>Description</label>
                  <input
                    className="input"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Notes about this location or network"
                  />
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label>
                      <Wifi size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                      Default 2.4 GHz Wi-Fi SSID
                    </label>
                    <input
                      className="input"
                      value={wifiSsid}
                      onChange={(e) => setWifiSsid(e.target.value)}
                      placeholder="e.g., JohnsHouse-IoT"
                    />
                  </div>
                  <div className="field">
                    <label>
                      Wi-Fi Password{' '}
                      {mode === 'edit' && selectedSite?.has_wifi_password && !clearPassword && (
                        <span style={{ color: 'var(--emerald)', fontWeight: 600 }}> (Saved ✓)</span>
                      )}
                    </label>
                    <input
                      type="password"
                      className="input"
                      value={wifiPassword}
                      onChange={(e) => {
                        setWifiPassword(e.target.value);
                        setClearPassword(false);
                      }}
                      placeholder={
                        mode === 'edit' && selectedSite?.has_wifi_password
                          ? 'Leave blank to keep saved password'
                          : 'Enter site Wi-Fi password'
                      }
                    />
                  </div>
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label>MCUHive Server WebSocket URL (reachable from this site)</label>
                    <input
                      className="input mono"
                      value={serverWsUrl}
                      onChange={(e) => setServerWsUrl(e.target.value)}
                      placeholder="ws://192.168.1.50:8080/ws/device"
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Default Telemetry Interval (ms)</label>
                    <input
                      type="number"
                      min={200}
                      max={60000}
                      step={100}
                      className="input mono"
                      value={telemetryMs}
                      onChange={(e) => setTelemetryMs(Number(e.target.value))}
                    />
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: 'auto',
                    paddingTop: 10,
                  }}
                >
                  <div>
                    {mode === 'edit' && selectedSite && sites.length > 1 && (
                      <button type="button" className="btn btn-sm btn-danger" onClick={handleDelete}>
                        <Trash2 size={13} /> Delete Site
                      </button>
                    )}
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    <Save size={14} />
                    {saving ? 'Saving…' : mode === 'create' ? 'Create Site' : 'Save Site Settings'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
