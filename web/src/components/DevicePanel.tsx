import React, { useEffect, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  Edit3,
  ExternalLink,
  Fan,
  FileText,
  FolderOpen,
  Gauge,
  Layers,
  Lock,
  PanelRightClose,
  Pencil,
  Play,
  Plus,
  Power,
  Radar,
  RefreshCw,
  Repeat,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Thermometer,
  Trash2,
  UploadCloud,
  Usb,
  Wifi,
  Wrench,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  buildApplianceRetrofitPlan,
  getDomainOptionConfig,
  supportsDualPathRetrofit,
  type ControlOption,
  type MonitorOption,
} from '../applianceRetrofit';
import {
  buildBundledBusPlan,
  buildDefaultChannelsForInterface,
  getBundledBusProfile,
} from '../bundledBus';
import { getBoardProfile } from '../mcuBoards';
import type {
  CatalogHardware,
  ComponentFallback,
  DetectedI2cDevice,
  Device,
  DeviceComponent,
  DeviceSafetyConfig,
  HandshakeTestResult,
  TelemetryPoint,
} from '../types';
import { formatHandshakeStepSummary } from './HandshakeSequenceEditor';
import { PicoPinout } from './PicoPinout';
import { PinWiringGuide } from './PinWiringGuide';
import { TrendChart } from './TrendChart';
import { VisualWiringDiagram } from './VisualWiringDiagram';

interface DevicePanelProps {
  device: Device | null;
  siteTelemetryMs?: number;
  catalog: CatalogHardware[];
  validGpios: number[];
  telemetry: TelemetryPoint[];
  trendWindow: string;
  onTrendWindowChange: (w: string) => void;
  onRefreshTelemetry?: () => void;
  onSendCommand: (deviceId: string, componentId: string, value: number) => void;
  onAddComponent: (device: Device) => void;
  onEditComponent: (device: Device, comp: DeviceComponent) => void;
  onDeleteComponent: (deviceId: string, componentId: string) => void;
  onUpdateDeviceMeta: (deviceId: string, name: string, room: string) => void;
  onDeleteDevice: (deviceId: string) => void;
  onReplaceDevice: (device: Device) => void;
  onApplyProject?: (device: Device) => void;
  onShareDeviceBuild?: (device: Device) => void;
  onDeviceUpdated?: (device: Device) => void;
  onInspectCatalogPart?: (catalogId: string, label?: string) => void;
  onCollapse?: () => void;
  onMobileBack?: () => void;
}

export const DevicePanel: React.FC<DevicePanelProps> = ({
  device,
  siteTelemetryMs,
  catalog,
  validGpios,
  telemetry,
  trendWindow,
  onTrendWindowChange,
  onRefreshTelemetry,
  onSendCommand,
  onAddComponent,
  onEditComponent,
  onDeleteComponent,
  onUpdateDeviceMeta,
  onDeleteDevice,
  onReplaceDevice,
  onApplyProject,
  onShareDeviceBuild,
  onDeviceUpdated,
  onInspectCatalogPart,
  onCollapse,
  onMobileBack,
}) => {
  const [tab, setTab] = useState<'controls' | 'trends' | 'tools'>('controls');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [editingMeta, setEditingMeta] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftRoom, setDraftRoom] = useState('');
  const [sliderDrafts, setSliderDrafts] = useState<Record<string, number>>({});
  const [resolvedCatalog, setResolvedCatalog] = useState<Record<string, CatalogHardware>>({});

  // Diagnostics / Hardware tools state
  const [i2cSda, setI2cSda] = useState(0);
  const [i2cScl, setI2cScl] = useState(1);
  const [scanningI2c, setScanningI2c] = useState(false);
  const [i2cResults, setI2cResults] = useState<DetectedI2cDevice[] | null>(null);
  const [testGpio, setTestGpio] = useState(2);
  const [testMode, setTestMode] = useState<'read' | 'pulse' | 'high' | 'low' | 'pwm'>('read');
  const [testPwmPct, setTestPwmPct] = useState(50);
  const [testingPin, setTestingPin] = useState(false);
  const [pinTestLog, setPinTestLog] = useState<string | null>(null);
  const [runningHsCompId, setRunningHsCompId] = useState<string | null>(null);
  const [hsTestResults, setHsTestResults] = useState<Record<string, HandshakeTestResult | { error: string }>>({});
  const [pushingOta, setPushingOta] = useState(false);
  const [otaMsg, setOtaMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [serverAgentVersion, setServerAgentVersion] = useState<string | null>(null);
  const [toolMsg, setToolMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Phase 5: Edge Safety & Watchdog editor state
  const [safetyDraft, setSafetyDraft] = useState<DeviceSafetyConfig>({
    watchdog_enabled: true,
    watchdog_timeout_ms: 8000,
    offline_timeout_s: 30,
    offline_alert_enabled: true,
    offline_alert_delay_s: 45,
    fallbacks: [],
  });
  const [savingSafety, setSavingSafety] = useState(false);

  // Live per-device polling rate state (must stay above early return!)
  const [pollDraft, setPollDraft] = useState('');
  const [savingPoll, setSavingPoll] = useState(false);
  const [pollMsg, setPollMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setEditingMeta(false);
    setSliderDrafts({});
    setI2cResults(null);
    setPinTestLog(null);
    setHsTestResults({});
    setToolMsg(null);
    setOtaMsg(null);
    if (device?.safety) {
      setSafetyDraft(device.safety);
    } else {
      setSafetyDraft({
        watchdog_enabled: true,
        watchdog_timeout_ms: 8000,
        offline_timeout_s: 30,
        offline_alert_enabled: true,
        offline_alert_delay_s: 45,
        fallbacks: [],
      });
    }
  }, [device?.id, device?.safety]);

  // Batch-lookup any attached component catalog_ids not present on page 1 of the catalog
  useEffect(() => {
    if (!device) return;
    const known = new Set(catalog.map((c) => c.id));
    Object.keys(resolvedCatalog).forEach((k) => known.add(k));
    const missing = Array.from(
      new Set(
        device.components
          .map((c) => c.catalog_id)
          .filter((id): id is string => Boolean(id) && !known.has(id as string)),
      ),
    );
    if (missing.length === 0) return;
    api
      .lookupCatalogBatch(missing)
      .then((res) => {
        if (res.items.length === 0) return;
        setResolvedCatalog((prev) => {
          const next = { ...prev };
          for (const it of res.items) next[it.id] = it;
          return next;
        });
      })
      .catch(() => {});
  }, [device, catalog, resolvedCatalog]);

  useEffect(() => {
    setPollMsg(null);
    if (!device) {
      setPollDraft('');
      return;
    }
    const compIntervals = device.components
      .map((c) => c.config?.poll_interval_ms)
      .filter((v): v is number => typeof v === 'number' && v >= 200);
    const eff =
      device.telemetry_interval_ms ??
      (compIntervals.length > 0 ? Math.min(...compIntervals) : siteTelemetryMs ?? 2000);
    setPollDraft(String(eff));
  }, [device?.id, device?.telemetry_interval_ms, device?.components, siteTelemetryMs]);

  useEffect(() => {
    let active = true;
    api
      .getFirmwareInfo()
      .then((info) => {
        if (active) setServerAgentVersion(info.agent_version);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!device) {
    return (
      <aside className="side-panel" style={{ position: 'relative', justifyContent: 'center', alignItems: 'center', padding: 28 }}>
        {onCollapse && (
          <button
            className="btn btn-icon btn-ghost"
            style={{ position: 'absolute', top: 10, right: 10 }}
            title="Collapse sidebar"
            onClick={onCollapse}
          >
            <PanelRightClose size={15} />
          </button>
        )}
        <Cpu size={32} color="#64748b" />
        <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, textAlign: 'center', marginTop: 12 }}>
          Select an MCU node on the map to inspect its controls, attached hardware, GPIO pinout, and trends.
        </p>
      </aside>
    );
  }

  const canControl = device.permissions.can_control;
  const canConfigure = device.permissions.can_configure;
  const boardProfile = getBoardProfile(device.board_type);
  const boardLabel = boardProfile.short_name;

  const startEditMeta = () => {
    setDraftName(device.name);
    setDraftRoom(device.room);
    setEditingMeta(true);
  };

  const saveEditMeta = (e: React.FormEvent) => {
    e.preventDefault();
    if (draftName.trim()) {
      onUpdateDeviceMeta(device.id, draftName.trim(), draftRoom.trim() || 'Unassigned');
    }
    setEditingMeta(false);
  };

  const formatPinList = (comp: DeviceComponent) =>
    comp.pins.map((p) => `GP${p.gpio}`).join(', ');

  const handleExportDevice = async () => {
    try {
      const bp = await api.exportDevice(device.id);
      const slug = device.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const blob = new Blob([JSON.stringify(bp, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mcuhive-device-${slug || device.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setToolMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Export failed' });
    }
  };

  const handleRunI2cScan = async () => {
    setToolMsg(null);
    setScanningI2c(true);
    try {
      const res = await api.scanI2c(device.id, i2cSda, i2cScl);
      setI2cResults(res.devices);
      setToolMsg({
        kind: 'ok',
        text: `Scanned I2C on GP${res.sda_gpio}/GP${res.scl_gpio}: found ${res.devices.length} device(s).`,
      });
    } catch (e) {
      setToolMsg({ kind: 'err', text: e instanceof Error ? e.message : 'I2C scan failed' });
    } finally {
      setScanningI2c(false);
    }
  };

  const handleRunPinTest = async () => {
    setToolMsg(null);
    setTestingPin(true);
    try {
      const res = await api.pinTest(device.id, {
        gpio: testGpio,
        mode: testMode,
        value: testMode === 'pwm' ? testPwmPct : undefined,
        duration_ms: testMode === 'pulse' ? 500 : undefined,
      });
      if (!res.ok) {
        setToolMsg({ kind: 'err', text: res.error ?? 'Pin test failed' });
      } else {
        const valText = res.value != null ? ` → value: ${res.value}` : '';
        setPinTestLog(`GP${res.gpio} (${res.mode})${valText}`);
        setToolMsg({ kind: 'ok', text: `Pin test executed on GP${res.gpio} (${res.mode})${valText}` });
      }
    } catch (e) {
      setToolMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Pin test failed' });
    } finally {
      setTestingPin(false);
    }
  };

  const handlePushOta = async () => {
    setToolMsg(null);
    setOtaMsg(null);
    setPushingOta(true);
    try {
      const res = await api.pushOta(device.id);
      const msg = { kind: 'ok' as const, text: `OTA ${res.version}: ${res.message}` };
      setOtaMsg(msg);
      setToolMsg(msg);
    } catch (e) {
      const msg = { kind: 'err' as const, text: e instanceof Error ? e.message : 'OTA update failed' };
      setOtaMsg(msg);
      setToolMsg(msg);
    } finally {
      setPushingOta(false);
    }
  };

  const compPollIntervals = device.components
    .map((c) => c.config?.poll_interval_ms)
    .filter((v): v is number => typeof v === 'number' && v >= 200);
  const effectivePollMs =
    device.telemetry_interval_ms ??
    (compPollIntervals.length > 0 ? Math.min(...compPollIntervals) : siteTelemetryMs ?? 2000);

  const handleSetPollRate = async (ms: number) => {
    setPollMsg(null);
    const clamped = ms === 0 ? 0 : Math.max(200, Math.min(60000, Math.round(ms)));
    setSavingPoll(true);
    try {
      const updated = await api.updateDevice(device.id, { telemetry_interval_ms: clamped });
      onDeviceUpdated?.(updated);
      setPollMsg({
        kind: 'ok',
        text:
          clamped === 0
            ? 'Reset to Auto (component / site default) & synced live.'
            : `Synced ${clamped} ms (${(1000 / clamped).toFixed(clamped < 1000 ? 1 : 2)} Hz) live to ${boardLabel}.`,
      });
    } catch (e) {
      setPollMsg({
        kind: 'err',
        text: e instanceof Error ? e.message : 'Failed to update polling rate',
      });
    } finally {
      setSavingPoll(false);
    }
  };

  return (
    <aside className="side-panel">
      {onMobileBack && (
        <div className="mobile-panel-backbar">
          <button type="button" className="btn btn-sm btn-ghost" onClick={onMobileBack}>
            <ChevronLeft size={16} />
            <span>Back to Devices</span>
          </button>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {device.online ? '● Online' : '○ Offline'}
          </span>
        </div>
      )}
      <div className="panel-header">
        {editingMeta ? (
          <form onSubmit={saveEditMeta} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="form-grid">
              <input
                className="input"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Device name"
                autoFocus
              />
              <input
                className="input"
                value={draftRoom}
                onChange={(e) => setDraftRoom(e.target.value)}
                placeholder="Room"
              />
            </div>
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-sm" onClick={() => setEditingMeta(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-sm btn-primary">
                Save
              </button>
            </div>
          </form>
        ) : (
          <div className="panel-header-row">
            <div style={{ minWidth: 0 }}>
              <h2 className="panel-title">
                <span className={`status-dot ${device.online ? 'online' : 'offline'}`} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {device.name}
                </span>
              </h2>
              <div className="panel-submeta" style={{ marginTop: 6 }}>
                <span className="board-badge">
                  {boardLabel}
                </span>
                <span>{device.room}</span>
                {device.ip_address && <span className="mono">{device.ip_address}</span>}
                {device.online && device.rssi != null && (
                  <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Wifi size={12} color="var(--emerald)" />
                    {device.rssi} dBm
                  </span>
                )}
                {!canControl && (
                  <span className="tag" style={{ fontSize: 10 }}>
                    <Lock size={10} style={{ marginRight: 3 }} /> View Only
                  </span>
                )}
                {canControl && !canConfigure && (
                  <span className="tag" style={{ fontSize: 10 }}>
                    Setpoints Only
                  </span>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 4, flexShrink: 0, alignItems: 'center' }}>
              {canConfigure && (
                <>
                  <button className="btn btn-icon btn-ghost" title="Rename / Room" onClick={startEditMeta}>
                    <Edit3 size={14} />
                  </button>
                  {onApplyProject && (
                    <button
                      className="btn btn-sm"
                      onClick={() => onApplyProject(device)}
                      title="Load a locally saved or Community Hub project and apply it to this adopted MCU"
                    >
                      <FolderOpen size={13} />
                      Apply Project
                    </button>
                  )}
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => onAddComponent(device)}
                    title="Assign new hardware or purpose to pins"
                  >
                    <Plus size={14} />
                    Add Hardware
                  </button>
                </>
              )}
              {onCollapse && (
                <button
                  className="btn btn-icon btn-ghost"
                  title="Collapse device sidebar"
                  onClick={onCollapse}
                >
                  <PanelRightClose size={15} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="panel-tabs">
        <button
          className={`panel-tab ${tab === 'controls' ? 'active' : ''}`}
          onClick={() => setTab('controls')}
        >
          Controls & Pins ({device.components.length})
        </button>
        <button
          className={`panel-tab ${tab === 'trends' ? 'active' : ''}`}
          onClick={() => {
            setTab('trends');
            onRefreshTelemetry?.();
          }}
        >
          Trends
        </button>
        {canConfigure && (
          <button
            className={`panel-tab ${tab === 'tools' ? 'active' : ''}`}
            onClick={() => setTab('tools')}
          >
            <Wrench size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            Tools & Backup
          </button>
        )}
      </div>

      <div className="panel-body">
        {tab === 'controls' ? (
          <>
            {canConfigure && (
              <div
                className="comp-card"
                style={{ padding: '9px 11px', gap: 7 }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <Activity size={13} color="var(--accent)" />
                    Live Polling Rate
                  </span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>
                    {effectivePollMs >= 1000 && effectivePollMs % 1000 === 0
                      ? `${effectivePollMs / 1000}s`
                      : `${effectivePollMs}ms`}{' '}
                    ({(1000 / effectivePollMs).toFixed(effectivePollMs < 1000 ? 1 : 2)} Hz)
                    {device.telemetry_interval_ms == null ? ' · Auto' : ''}
                  </span>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                  {[250, 500, 1000, 2000, 5000, 10000].map((preset) => {
                    const active = effectivePollMs === preset && device.telemetry_interval_ms != null;
                    return (
                      <button
                        key={preset}
                        type="button"
                        className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                        style={{ padding: '2px 7px', fontSize: 11 }}
                        disabled={savingPoll}
                        onClick={() => handleSetPollRate(preset)}
                      >
                        {preset >= 1000 ? `${preset / 1000}s` : `${preset}ms`}
                      </button>
                    );
                  })}
                  {device.telemetry_interval_ms != null && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '2px 7px', fontSize: 11 }}
                      disabled={savingPoll}
                      title="Use fastest component poll_interval_ms or site default"
                      onClick={() => handleSetPollRate(0)}
                    >
                      Auto
                    </button>
                  )}
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      marginLeft: 'auto',
                    }}
                  >
                    <input
                      type="number"
                      min={200}
                      max={60000}
                      step={50}
                      className="input mono"
                      style={{ width: 68, padding: '2px 6px', fontSize: 11 }}
                      value={pollDraft}
                      onChange={(e) => setPollDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const n = Number(pollDraft);
                          if (!Number.isNaN(n) && n >= 200) handleSetPollRate(n);
                        }
                      }}
                      title="Custom interval in milliseconds (200–60000)"
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '2px 7px', fontSize: 11 }}
                      disabled={savingPoll}
                      onClick={() => {
                        const n = Number(pollDraft);
                        if (!Number.isNaN(n) && n >= 200) handleSetPollRate(n);
                      }}
                    >
                      Set ms
                    </button>
                  </div>
                </div>

                {pollMsg && (
                  <div
                    style={{
                      fontSize: 11,
                      color: pollMsg.kind === 'ok' ? 'var(--emerald)' : 'var(--rose)',
                    }}
                  >
                    {pollMsg.text}
                  </div>
                )}
              </div>
            )}

            {device.components.length === 0 ? (
              <div className="callout" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div>
                  <strong>No purposes configured yet.</strong> Click <strong>Add Hardware</strong> to
                  assign pins on this {boardLabel}, or load a locally saved / community project directly onto this adopted MCU.
                </div>
                {canConfigure && onApplyProject && (
                  <div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => onApplyProject(device)}
                    >
                      <FolderOpen size={13} /> Load Saved / Community Project
                    </button>
                  </div>
                )}
              </div>
            ) : (
              device.components.map((comp) => {
                const isFan = comp.kind === 'fan_controller';
                const isPwm = comp.kind === 'pwm_output';
                const isTemp = comp.kind === 'temperature_sensor' || comp.kind === 'analog_sensor' || comp.kind === 'humidity_sensor';
                const isRelay = comp.kind === 'relay_switch' || comp.kind === 'status_led';
                const isPassive = comp.kind === 'passive_component';
                const inlineParts = comp.inline_components ?? [];

                const currentSlider =
                  sliderDrafts[comp.id] ?? comp.state.setpoint ?? comp.state.value ?? comp.config.min_value;

                return (
                  <div className="comp-card" key={comp.id}>
                    <div className="comp-card-head">
                      <div className="comp-card-name">
                        <span
                          className={`comp-icon ${
                            isFan ? 'fan' : isTemp ? 'temp' : isRelay ? 'relay' : 'generic'
                          }`}
                        >
                          {isFan ? (
                            <Fan size={15} />
                          ) : isTemp ? (
                            <Thermometer size={15} />
                          ) : isRelay ? (
                            <Power size={15} />
                          ) : isPwm ? (
                            <Sliders size={15} />
                          ) : (
                            <Gauge size={15} />
                          )}
                        </span>
                        <div>
                          <div>{comp.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}>
                            {comp.hardware_label}
                            {comp.pins.length > 0 ? (
                              <> · <span className="mono">{formatPinList(comp)}</span></>
                            ) : (
                              <> · <span className="mono">Power / Inline Rail</span></>
                            )}
                          </div>
                          {(inlineParts.length > 0 || (comp.config.handshake_steps ?? []).length > 0 || Boolean(comp.config.spi_slave?.enabled)) && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                              {comp.config.spi_slave?.enabled && (
                                <span
                                  className="tag mono"
                                  style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}
                                >
                                  <Cpu size={9} style={{ marginRight: 3 }} />
                                  SPI Slave M{comp.config.spi_slave.spi_mode} · {comp.config.spi_slave.rules.length} cmd
                                </span>
                              )}
                              {(comp.config.handshake_steps ?? []).length > 0 && (
                                <span
                                  className="tag mono"
                                  style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}
                                  title={(comp.config.handshake_steps ?? [])
                                    .map((s, i) => `${i + 1}. ${formatHandshakeStepSummary(s)}`)
                                    .join('\n')}
                                >
                                  <Repeat size={9} style={{ marginRight: 3 }} />
                                  {(comp.config.handshake_steps ?? []).length} handshake step
                                  {(comp.config.handshake_steps ?? []).length === 1 ? '' : 's'}
                                </span>
                              )}
                              {inlineParts.map((inl) => (
                                <span
                                  key={inl.id}
                                  className="tag mono"
                                  style={{ fontSize: 10, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}
                                  title={`${inl.name} (${inl.placement.replace(/_/g, ' ')}) — ${inl.notes}`}
                                >
                                  <Zap size={9} style={{ marginRight: 3 }} />
                                  {inl.gpio != null ? `GP${inl.gpio}: ` : ''}
                                  {inl.quantity > 1 ? `${inl.quantity}× ` : ''}
                                  {inl.value || inl.name}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {canConfigure && (
                        <button
                          className="btn btn-icon btn-ghost"
                          title="Edit pins & calibration"
                          onClick={() => onEditComponent(device, comp)}
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                    </div>

                    {/* Fan Controller or PWM / Servo Slider */}
                    {(isFan || isPwm) && (
                      <>
                        {(comp.config.pulse_ms ?? 0) > 0 && (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              padding: '8px 10px',
                              borderRadius: 8,
                              background: 'rgba(56, 189, 248, 0.08)',
                              border: '1px solid rgba(56, 189, 248, 0.35)',
                              marginBottom: 8,
                            }}
                          >
                            <div>
                              <div className="mono" style={{ fontSize: 12, fontWeight: 700, color: '#38bdf8' }}>
                                MOMENTARY SERVO TAP ({comp.config.pulse_ms} ms)
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                Swings to press angle, holds {comp.config.pulse_ms} ms, returns &amp; relaxes
                              </div>
                            </div>
                            <button
                              disabled={!canControl}
                              className="btn btn-primary btn-sm"
                              onClick={() =>
                                onSendCommand(
                                  device.id,
                                  comp.id,
                                  currentSlider > comp.config.min_value ? currentSlider : 75,
                                )
                              }
                            >
                              <Zap size={13} />
                              Press ({Math.round(currentSlider > comp.config.min_value ? currentSlider : 75)}
                              {comp.config.unit})
                            </button>
                          </div>
                        )}
                        <div className="big-readout">
                          <div className="mono">
                            <span className="big-value">{Math.round(currentSlider)}</span>
                            <span className="big-unit">{comp.config.unit}</span>
                          </div>
                          {comp.state.secondary_value != null && (
                            <span className="secondary-pill mono">
                              {Math.round(comp.state.secondary_value)}{' '}
                              {comp.state.secondary_unit ?? 'RPM'}
                            </span>
                          )}
                        </div>
                        <div className="slider-row">
                          <input
                            type="range"
                            className="range-slider"
                            min={comp.config.min_value}
                            max={comp.config.max_value}
                            step={1}
                            disabled={!canControl}
                            value={currentSlider}
                            onChange={(e) =>
                              setSliderDrafts((prev) => ({
                                ...prev,
                                [comp.id]: Number(e.target.value),
                              }))
                            }
                            onMouseUp={(e) => {
                              if (!canControl) return;
                              const v = Number((e.target as HTMLInputElement).value);
                              onSendCommand(device.id, comp.id, v);
                              setSliderDrafts((prev) => {
                                const next = { ...prev };
                                delete next[comp.id];
                                return next;
                              });
                            }}
                            onTouchEnd={(e) => {
                              if (!canControl) return;
                              const v = Number((e.target as HTMLInputElement).value);
                              onSendCommand(device.id, comp.id, v);
                              setSliderDrafts((prev) => {
                                const next = { ...prev };
                                delete next[comp.id];
                                return next;
                              });
                            }}
                          />
                          <div className="preset-row">
                            {[0, 25, 50, 75, 100].map((pct) => (
                              <button
                                key={pct}
                                disabled={!canControl}
                                className={`preset-btn mono ${
                                  Math.round(currentSlider) === pct ? 'active' : ''
                                }`}
                                onClick={() => onSendCommand(device.id, comp.id, pct)}
                              >
                                {pct === 0 ? 'OFF' : `${pct}%`}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    {/* Temperature / Analog / Multi-Axis IMU / Multi-Channel Bundled Bus Readback */}
                    {isTemp && (() => {
                      const configuredBus = (comp.config.bus_channels ?? []).filter((c) => c.enabled);
                      const liveMap = new Map(
                        (comp.state.channels ?? []).map((ch) => [ch.label.toLowerCase(), ch]),
                      );
                      const showMultiGrid =
                        configuredBus.length > 0 || (comp.state.channels && comp.state.channels.length > 0);

                      if (showMultiGrid) {
                        const tiles: Array<{
                          key: string;
                          label: string;
                          value: number | null;
                          unit: string;
                          address?: string;
                        }> = [];

                        if (configuredBus.length > 0) {
                          for (const bc of configuredBus) {
                            const live = liveMap.get(bc.label.toLowerCase());
                            tiles.push({
                              key: bc.id,
                              label: bc.label,
                              value: live ? live.value : null,
                              unit: live?.unit || bc.unit,
                              address: bc.address,
                            });
                          }
                          for (const ch of comp.state.channels ?? []) {
                            if (!configuredBus.some((b) => b.label.toLowerCase() === ch.label.toLowerCase())) {
                              tiles.push({
                                key: `live_${ch.label}`,
                                label: ch.label,
                                value: ch.value,
                                unit: ch.unit,
                              });
                            }
                          }
                        } else {
                          for (const ch of comp.state.channels ?? []) {
                            tiles.push({
                              key: ch.label,
                              label: ch.label,
                              value: ch.value,
                              unit: ch.unit,
                            });
                          }
                        }

                        return (
                          <>
                            <div className="channel-grid">
                              {tiles.map((t) => (
                                <div className="channel-cell" key={t.key} title={t.address ? `Bus Address: ${t.address}` : undefined}>
                                  <span className="channel-label">{t.label}</span>
                                  <span className="channel-val mono">
                                    {t.value != null
                                      ? t.value.toFixed(t.unit === 'g' || t.unit === 'inHg' || t.unit === 'in' ? 2 : 1)
                                      : '—'}
                                    <span className="channel-unit">{t.unit}</span>
                                  </span>
                                  {t.address && (
                                    <span
                                      className="mono"
                                      style={{ fontSize: 9, color: 'var(--text-muted)', opacity: 0.78 }}
                                    >
                                      {t.address}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                            <div className="formula-note mono">
                              <span>
                                {configuredBus.length > 0
                                  ? `${configuredBus.length} bus channels · ${comp.config.bus_protocol || 'bundled bus'}`
                                  : comp.state.value != null
                                    ? `mag: ${comp.state.value.toFixed(1)} ${comp.config.unit}`
                                    : 'live multi-channel'}
                              </span>
                              {canControl &&
                                (comp.state.channels ?? []).some((ch) =>
                                  ch.label.toLowerCase().includes('angle'),
                                ) && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    style={{ padding: '2px 8px', fontSize: 10.5 }}
                                    onClick={() => onSendCommand(device.id, comp.id, 0)}
                                    title="Reset integrated X/Y/Z gyro angles back to 0.0°"
                                  >
                                    Zero Angles
                                  </button>
                                )}
                            </div>
                          </>
                        );
                      }

                      return (
                        <>
                          <div className="big-readout">
                            <div className="mono" style={{ color: 'var(--amber-text)' }}>
                              <span className="big-value">
                                {comp.state.value != null ? comp.state.value.toFixed(1) : '—'}
                              </span>
                              <span className="big-unit">{comp.config.unit}</span>
                            </div>
                            {comp.state.secondary_value != null && (
                              <span className="secondary-pill mono">
                                {comp.state.secondary_value.toFixed(1)}{' '}
                                {comp.state.secondary_unit ?? ''}
                              </span>
                            )}
                          </div>
                          <div className="formula-note mono">
                            <span>
                              {comp.state.raw_value != null
                                ? `raw: ${comp.state.raw_value}`
                                : 'awaiting sample'}
                            </span>
                            <span>
                              ×{comp.config.scale}{' '}
                              {comp.config.offset >= 0
                                ? `+ ${comp.config.offset}`
                                : `- ${Math.abs(comp.config.offset)}`}
                            </span>
                          </div>
                        </>
                      );
                    })()}

                    {/* Relay Switch or Momentary Pushbutton Tapper */}
                    {isRelay && (
                      (comp.config.pulse_ms ?? 0) > 0 ? (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                          <div>
                            <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: '#38bdf8' }}>
                              MOMENTARY ({comp.config.pulse_ms} ms)
                            </span>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              Auto-releases locally on {boardLabel} after each tap
                            </div>
                          </div>
                          <button
                            disabled={!canControl}
                            className="btn btn-primary"
                            onClick={() => onSendCommand(device.id, comp.id, 1)}
                          >
                            <Zap size={14} />
                            Tap Button
                          </button>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span
                            className="mono"
                            style={{
                              fontSize: 18,
                              fontWeight: 700,
                              color:
                                (comp.state.setpoint ?? comp.state.value ?? 0) > 0.5
                                  ? 'var(--emerald)'
                                  : 'var(--text-muted)',
                            }}
                          >
                            {(comp.state.setpoint ?? comp.state.value ?? 0) > 0.5 ? 'ACTIVE (ON)' : 'OFF'}
                          </span>
                          <button
                            disabled={!canControl}
                            className={`btn ${
                              (comp.state.setpoint ?? comp.state.value ?? 0) > 0.5
                                ? 'btn-danger'
                                : 'btn-emerald'
                            }`}
                            onClick={() => {
                              const currentlyOn = (comp.state.setpoint ?? comp.state.value ?? 0) > 0.5;
                              onSendCommand(device.id, comp.id, currentlyOn ? 0 : 1);
                            }}
                          >
                            <Power size={14} />
                            {(comp.state.setpoint ?? comp.state.value ?? 0) > 0.5 ? 'Turn Off' : 'Turn On'}
                          </button>
                        </div>
                      )
                    )}

                    {/* Digital Input */}
                    {comp.kind === 'digital_input' && (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span className="tag mono">
                          {(comp.state.value ?? 0) > 0.5 ? 'HIGH / OPEN' : 'LOW / CLOSED'}
                        </span>
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          Live GPIO Input
                        </span>
                      </div>
                    )}

                    {/* Standalone Passive / Supporting Electronic Component */}
                    {isPassive && (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span className="tag mono" style={{ color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                          Passive / Supporting Circuit Part
                        </span>
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          Documented on board
                        </span>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Dropdown Info Panel: Pins in Use & Connected Hardware */}
            <div className="drawer-box">
              <button className="drawer-toggle" onClick={() => setDrawerOpen((o) => !o)}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  {drawerOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  Hardware & Pins in Use
                </span>
                <span className="tag mono">
                  {device.components.reduce((acc, c) => acc + c.pins.length, 0)} pins mapped
                </span>
              </button>

              {drawerOpen && (
                <div className="drawer-content">
                  {device.components.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', paddingTop: 10 }}>
                      All 26 GPIO pins are currently unassigned.
                    </div>
                  ) : (
                    device.components.map((comp) => {
                      const catItem = comp.catalog_id
                        ? catalog.find((c) => c.id === comp.catalog_id) ?? resolvedCatalog[comp.catalog_id]
                        : undefined;
                      const inlineParts = comp.inline_components ?? [];

                      // Reconstruct the exact saved catalog interfacing plan (Bundled Bus OR Dual-Path Retrofit)
                      // so DevicePanel shows ONLY the selected port's wiring diagram, pin guide & required companion parts!
                      const savedBusProfile = catItem ? getBundledBusProfile(catItem) : null;
                      const savedBusPlan = (() => {
                        if (!catItem || !savedBusProfile) return null;
                        const hasSavedBusSignal = Boolean(
                          comp.config.interface_id ||
                            comp.config.bus_protocol ||
                            (comp.config.bus_channels && comp.config.bus_channels.length > 0),
                        );
                        if (!hasSavedBusSignal) return null;
                        const matchedById = comp.config.interface_id
                          ? savedBusProfile.interfaces.find((o) => o.id === comp.config.interface_id)?.id
                          : undefined;
                        const matchedByProto = comp.config.bus_protocol
                          ? savedBusProfile.interfaces.find((o) => o.protocol === comp.config.bus_protocol)?.id
                          : undefined;
                        const ifaceId = matchedById ?? matchedByProto ?? savedBusProfile.defaultInterface;
                        const channels =
                          comp.config.bus_channels && comp.config.bus_channels.length > 0
                            ? comp.config.bus_channels
                            : buildDefaultChannelsForInterface(savedBusProfile, ifaceId);
                        return buildBundledBusPlan(catItem, { interfaceId: ifaceId, channels });
                      })();

                      const savedRetrofitPlan = (() => {
                        if (!catItem || savedBusProfile || !supportsDualPathRetrofit(catItem)) return null;
                        const rawIface = comp.config.interface_id ?? '';
                        if (!rawIface.includes('+')) return null;
                        const [ctrl, mon] = rawIface.split('+') as [ControlOption, MonitorOption];
                        const domainCfg = getDomainOptionConfig(catItem);
                        if (
                          !domainCfg.controlOptions.some((o) => o.id === ctrl) ||
                          !domainCfg.monitorOptions.some((o) => o.id === mon)
                        ) {
                          return null;
                        }
                        const ctrlGpio = comp.pins[0]?.gpio ?? 14;
                        const monGpio = comp.pins[1]?.gpio ?? 26;
                        return buildApplianceRetrofitPlan(catItem, ctrl, mon, ctrlGpio, monGpio);
                      })();

                      const companions = savedBusPlan
                        ? savedBusPlan.parts
                        : savedRetrofitPlan
                          ? savedRetrofitPlan.combinedParts
                          : (catItem?.companion_hardware ?? []);

                      const guideToShow =
                        comp.config.pin_guide && comp.config.pin_guide.length > 0
                          ? comp.config.pin_guide
                          : savedBusPlan
                            ? savedBusPlan.pinGuide
                            : savedRetrofitPlan
                              ? savedRetrofitPlan.combinedPinGuide
                              : (catItem?.pin_guide ?? []);

                      return (
                        <div className="hw-row" key={comp.id}>
                          <div className="hw-row-top">
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                                <span className="mono" style={{ color: 'var(--accent)' }}>
                                  {comp.pins.length > 0
                                    ? `Pins ${comp.pins.map((p) => p.gpio).join(', ')}`
                                    : 'Power / Rail'}
                                </span>
                                <span>— {comp.hardware_label}</span>
                                {catItem?.datasheet_url && (
                                  <a
                                    href={catItem.datasheet_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="buy-link"
                                    style={{ fontSize: 10, padding: '1px 6px' }}
                                  >
                                    <FileText size={10} /> Datasheet
                                  </a>
                                )}
                                {catItem?.purchase_url && (
                                  <a
                                    href={catItem.purchase_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="buy-link"
                                    style={{ fontSize: 10, padding: '1px 6px' }}
                                  >
                                    {catItem.vendor ?? 'Buy'} <ExternalLink size={10} />
                                  </a>
                                )}
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                                Purpose: {comp.name}
                                {catItem ? ` · ${catItem.supply_voltage}` : ''}
                              </div>
                            </div>
                            {canConfigure && (
                              <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                                <button
                                  className="btn btn-icon btn-ghost"
                                  title="Edit hardware"
                                  onClick={() => onEditComponent(device, comp)}
                                >
                                  <Pencil size={12} />
                                </button>
                                <button
                                  className="btn btn-icon btn-ghost"
                                  title="Remove hardware"
                                  onClick={() => onDeleteComponent(device.id, comp.id)}
                                  style={{ color: 'var(--rose)' }}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="pin-badges">
                            {comp.pins.map((p) => {
                              const live = device.pin_states[String(p.gpio)];
                              return (
                                <span key={`${p.role}-${p.gpio}`} className="pin-pill mono">
                                  GP{p.gpio} ({p.role} · {p.mode})
                                  {live ? ` = ${live.value}` : ''}
                                </span>
                              );
                            })}
                          </div>
                          {guideToShow.length > 0 && (
                            <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                              <VisualWiringDiagram
                                title={comp.hardware_label}
                                pinGuide={guideToShow}
                                activePins={comp.pins}
                                inlineComponents={inlineParts}
                                retrofitPlan={savedRetrofitPlan}
                                bundledBusPlan={savedBusPlan}
                                handshakeSteps={comp.config.handshake_steps}
                                spiSlave={comp.config.spi_slave}
                                supplyVoltage={catItem?.supply_voltage}
                                imageUrl={catItem?.image_url}
                                datasheetUrl={catItem?.datasheet_url}
                                boardType={device.board_type}
                                compact={true}
                                onInspectCatalogPart={onInspectCatalogPart}
                              />
                              <PinWiringGuide
                                guide={guideToShow}
                                activePins={comp.pins}
                                boardType={device.board_type}
                                defaultOpen={false}
                                compact={true}
                                title="Module Pinout, Straps & External Connections"
                              />
                            </div>
                          )}
                          {((comp.config.handshake_steps ?? []).length > 0 || Boolean(comp.config.spi_slave?.enabled)) && (
                            <div className="companion-box" style={{ marginTop: 4 }}>
                              <div
                                className="companion-header"
                                style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                  <Repeat size={11} />
                                  Hardware Handshake
                                  {(comp.config.handshake_steps ?? []).length > 0
                                    ? ` (${(comp.config.handshake_steps ?? []).length})`
                                    : ''}
                                  {comp.config.spi_slave?.enabled && (
                                    <span className="tag mono" style={{ fontSize: 9.5 }}>
                                      SPI Slave M{comp.config.spi_slave.spi_mode} · {comp.config.spi_slave.rules.length} rules
                                    </span>
                                  )}
                                  {comp.config.handshake_serial?.baud_rate && (
                                    <span className="tag mono" style={{ fontSize: 9.5 }}>
                                      {comp.config.handshake_serial.baud_rate}{' '}
                                      {comp.config.handshake_serial.data_bits ?? 8}
                                      {(comp.config.handshake_serial.parity ?? 'none')[0].toUpperCase()}
                                      {comp.config.handshake_serial.stop_bits ?? 1}
                                    </span>
                                  )}
                                </span>
                                {canConfigure && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    style={{ fontSize: 10, padding: '2px 7px', height: 22 }}
                                    disabled={!device.online || runningHsCompId === comp.id}
                                    onClick={async () => {
                                      setRunningHsCompId(comp.id);
                                      try {
                                        const trig =
                                          comp.config.spi_slave?.enabled &&
                                          (comp.config.handshake_steps ?? []).length === 0
                                            ? 'spi_slave'
                                            : 'all';
                                        const res = await api.testHandshake(device.id, {
                                          component_id: comp.id,
                                          trigger: trig,
                                        });
                                        setHsTestResults((prev) => ({ ...prev, [comp.id]: res }));
                                      } catch (err) {
                                        setHsTestResults((prev) => ({
                                          ...prev,
                                          [comp.id]: {
                                            error: err instanceof Error ? err.message : 'Handshake run failed',
                                          },
                                        }));
                                      } finally {
                                        setRunningHsCompId(null);
                                      }
                                    }}
                                  >
                                    <Play size={10} />
                                    {runningHsCompId === comp.id
                                      ? 'Running…'
                                      : comp.config.spi_slave?.enabled &&
                                          (comp.config.handshake_steps ?? []).length === 0
                                        ? 'Inspect SPI Slave'
                                        : 'Run Test'}
                                  </button>
                                )}
                              </div>
                              {comp.config.spi_slave?.enabled && (
                                <div className="companion-item">
                                  <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-primary)' }}>
                                    SPI Slave Mode {comp.config.spi_slave.spi_mode} (CS {comp.config.spi_slave.cs_active_low ? 'Active-LOW' : 'Active-HIGH'}):{' '}
                                    {comp.config.spi_slave.rules
                                      .filter((r) => r.enabled !== false)
                                      .map((r) => `${r.name || r.command_hex}(${r.command_hex} → ${r.dummy_bytes}d)`)
                                      .join(', ') || 'no active rules'}
                                  </div>
                                </div>
                              )}
                              {(comp.config.handshake_steps ?? []).map((hs, hsIdx) => (
                                <div
                                  className="companion-item"
                                  key={hs.id || hsIdx}
                                  style={{ opacity: hs.enabled === false ? 0.5 : 1 }}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                    <span className="tag mono" style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}>
                                      #{hsIdx + 1}
                                    </span>
                                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-primary)' }}>
                                      {formatHandshakeStepSummary(hs)}
                                    </span>
                                  </div>
                                  {hs.notes && (
                                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                                      {hs.notes}
                                    </div>
                                  )}
                                </div>
                              ))}
                              {hsTestResults[comp.id] && (() => {
                                const tr = hsTestResults[comp.id];
                                if ('error' in tr && !('steps' in tr)) {
                                  return (
                                    <div style={{ fontSize: 11, color: 'var(--rose)', paddingTop: 4 }}>
                                      {tr.error}
                                    </div>
                                  );
                                }
                                const hr = tr as HandshakeTestResult;
                                return (
                                  <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                                    <div style={{ fontSize: 10.5, fontWeight: 600, color: hr.ok ? 'var(--emerald)' : 'var(--rose)' }}>
                                      Last Test: {hr.ok ? 'PASSED' : hr.aborted ? 'ABORTED' : 'FAILED'} ({hr.total_ms} ms)
                                      {hr.skip_poll ? ' · SKIP POLL' : ''}
                                    </div>
                                    {hr.steps.map((sr, i) => (
                                      <div key={`${sr.step_id}-${i}`} className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                                        #{sr.index + 1} [{sr.status.toUpperCase()}] {sr.action} ({sr.duration_ms}ms)
                                        {sr.detail ? ` — ${sr.detail}` : ''}
                                        {sr.rx_hex ? ` · RX[${sr.rx_hex}]` : ''}
                                      </div>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                          )}
                          {inlineParts.length > 0 && (
                            <div className="companion-box" style={{ marginTop: 4 }}>
                              <div className="companion-header">
                                <Zap size={11} />
                                Inline Electronic Components ({inlineParts.length})
                              </div>
                              {inlineParts.map((inl) => (
                                <div className="companion-item" key={inl.id}>
                                  <div className="companion-item-top">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                      <span className="tag mono" style={{ fontSize: 10, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                                        {inl.gpio != null ? `GP${inl.gpio}` : 'Power / GND'} ──[ {inl.placement.replace(/_/g, ' ')} ]──
                                      </span>
                                      <strong style={{ fontSize: 11.5 }}>
                                        {inl.quantity > 1 ? `${inl.quantity}× ` : ''}
                                        {inl.value ? `${inl.value} · ` : ''}
                                        {inl.name}
                                      </strong>
                                    </div>
                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                                      {inl.catalog_id && onInspectCatalogPart && (
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          style={{ fontSize: 10, padding: '1px 6px' }}
                                          onClick={() => onInspectCatalogPart(inl.catalog_id!, inl.name)}
                                        >
                                          Catalog ↗
                                        </button>
                                      )}
                                      {inl.purchase_url && (
                                        <a
                                          href={inl.purchase_url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="buy-link"
                                          style={{ fontSize: 10, padding: '1px 6px' }}
                                        >
                                          {inl.vendor ?? 'Buy'} <ExternalLink size={10} />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                  {inl.notes && (
                                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                                      {inl.notes}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          {companions.length > 0 && (
                            <div className="companion-box" style={{ marginTop: 4 }}>
                              <div className="companion-header">
                                <Layers size={11} />
                                Secondary / Companion Boards ({companions.length})
                              </div>
                              {companions.map((sub, i) => (
                                <div className="companion-item" key={i}>
                                  <div className="companion-item-top">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                      <span className={sub.required ? 'badge-required' : 'badge-optional'}>
                                        {sub.required ? 'Required' : 'Optional'}
                                      </span>
                                      <strong style={{ fontSize: 11.5 }}>{sub.name}</strong>
                                    </div>
                                    {sub.purchase_url && (
                                      <a
                                        href={sub.purchase_url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="buy-link"
                                        style={{ fontSize: 10, padding: '1px 6px' }}
                                      >
                                        Buy ({sub.vendor ?? 'Store'}) <ExternalLink size={10} />
                                      </a>
                                    )}
                                  </div>
                                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                                    {sub.connection}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}

                  <PicoPinout
                    boardType={device.board_type}
                    components={device.components}
                    pinStates={device.pin_states}
                  />
                </div>
              )}
            </div>

            {/* Footer Device Actions */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingTop: 8,
                borderTop: 'var(--border-width) solid var(--border)',
                fontSize: 11.5,
                color: 'var(--text-muted)',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <span className="mono">
                ID: {device.id}
                {device.firmware_version ? ` · fw ${device.firmware_version}` : ''}
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-sm"
                  onClick={handleExportDevice}
                  title="Export this device's pin & hardware config to JSON for backup or replacement"
                >
                  <Download size={12} />
                  Export JSON
                </button>
                {onShareDeviceBuild && device.components.length > 0 && (
                  <button
                    className="btn btn-sm"
                    style={{ borderColor: 'var(--emerald)', color: 'var(--emerald)' }}
                    onClick={() => onShareDeviceBuild(device)}
                    title="Share this working hardware build (secret-free) with the MCUHive Community Hub"
                  >
                    <Share2 size={12} />
                    Share Build
                  </button>
                )}
                {canConfigure && (
                  <>
                    <button
                      className="btn btn-sm"
                      onClick={() => onReplaceDevice(device)}
                      title={`Flash a replacement ${boardLabel} with a fresh token while keeping all pins, hardware, and history`}
                    >
                      <Usb size={12} />
                      Replace / Re-Flash
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => {
                        if (window.confirm(`Remove '${device.name}' and its telemetry history?`)) {
                          onDeleteDevice(device.id);
                        }
                      }}
                    >
                      <Trash2 size={12} />
                      Remove Device
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        ) : tab === 'trends' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <TrendChart
              device={device}
              points={telemetry}
              window={trendWindow}
              onWindowChange={onTrendWindowChange}
              height={260}
            />
            <div className="callout" style={{ fontSize: 12 }}>
              <Activity size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Click any series pill in the legend to isolate a single temperature probe, fan speed
              setpoint, or tachometer RPM curve. Hover over the graph to inspect exact values.
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {toolMsg && (
              <div className={`callout ${toolMsg.kind === 'err' ? 'error' : 'success'}`}>
                {toolMsg.text}
              </div>
            )}

            {/* Backup & Hardware Replacement */}
            <div className="comp-card">
              <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <RefreshCw size={14} color="var(--accent)" />
                Backup & Faulty Hardware Replacement
              </div>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Export this {boardLabel}&apos;s portable hardware &amp; pin blueprint (no secrets included), or
                re-flash a replacement board with a rotated token while keeping every attached
                sensor, fan controller, and trend chart.
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-sm" onClick={handleExportDevice}>
                  <Download size={13} /> Export Device Blueprint JSON
                </button>
                <button className="btn btn-sm btn-primary" onClick={() => onReplaceDevice(device)}>
                  <Usb size={13} /> Replace / Re-Flash This {boardLabel}
                </button>
              </div>
            </div>

            {/* Live I2C Bus Scanner */}
            <div className="comp-card">
              <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Radar size={14} color="var(--accent)" />
                Live I2C Bus Scanner & Auto-Detection
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[
                  { label: 'GP0 / GP1', sda: 0, scl: 1 },
                  { label: 'GP4 / GP5', sda: 4, scl: 5 },
                  { label: 'GP6 / GP7', sda: 6, scl: 7 },
                ].map((pair) => (
                  <button
                    key={pair.label}
                    type="button"
                    className={`preset-btn mono ${i2cSda === pair.sda && i2cScl === pair.scl ? 'active' : ''}`}
                    style={{ flex: 'none', padding: '4px 9px' }}
                    onClick={() => {
                      setI2cSda(pair.sda);
                      setI2cScl(pair.scl);
                    }}
                  >
                    {pair.label}
                  </button>
                ))}
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>SDA GPIO</label>
                  <select className="select mono" value={i2cSda} onChange={(e) => setI2cSda(Number(e.target.value))}>
                    {validGpios.map((g) => (
                      <option key={g} value={g}>GP{g}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>SCL GPIO</label>
                  <select className="select mono" value={i2cScl} onChange={(e) => setI2cScl(Number(e.target.value))}>
                    {validGpios.map((g) => (
                      <option key={g} value={g}>GP{g}</option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                className="btn btn-sm btn-primary"
                disabled={!device.online || scanningI2c}
                onClick={handleRunI2cScan}
              >
                <Radar size={13} />
                {scanningI2c ? 'Scanning I2C Bus…' : device.online ? 'Scan I2C Bus' : 'Device Offline'}
              </button>
              {i2cResults && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {i2cResults.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      No I2C devices responded on GP{i2cSda} / GP{i2cScl}.
                    </div>
                  ) : (
                    i2cResults.map((hit) => (
                      <div className="companion-item" key={hit.address}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className="pin-pill mono">{hit.hex}</span>
                          <span style={{ fontSize: 12, fontWeight: 600 }}>
                            {hit.possible_hardware.join(' / ')}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Interactive Raw Pin Tester */}
            <div className="comp-card">
              <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Zap size={14} color="var(--amber)" />
                Interactive Wiring / Pin-Test Mode
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>GPIO Pin</label>
                  <select className="select mono" value={testGpio} onChange={(e) => setTestGpio(Number(e.target.value))}>
                    {validGpios.map((g) => (
                      <option key={g} value={g}>
                        GP{g}{g >= 26 ? ` (ADC${g - 26})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Test Action</label>
                  <select
                    className="select"
                    value={testMode}
                    onChange={(e) => setTestMode(e.target.value as 'read' | 'pulse' | 'high' | 'low' | 'pwm')}
                  >
                    <option value="read">Read (Digital / ADC Voltage)</option>
                    <option value="pulse">Pulse HIGH (500 ms)</option>
                    <option value="high">Drive HIGH (3.3V)</option>
                    <option value="low">Drive LOW (0V)</option>
                    <option value="pwm">Test PWM Output (%)</option>
                  </select>
                </div>
              </div>
              {testMode === 'pwm' && (
                <div className="field">
                  <label>PWM Duty Cycle ({testPwmPct}%)</label>
                  <input
                    type="range"
                    className="range-slider"
                    min={0}
                    max={100}
                    value={testPwmPct}
                    onChange={(e) => setTestPwmPct(Number(e.target.value))}
                  />
                </div>
              )}
              <button
                className="btn btn-sm"
                disabled={!device.online || testingPin}
                onClick={handleRunPinTest}
              >
                <Zap size={13} />
                {testingPin ? 'Running Pin Test…' : device.online ? 'Run Live Pin Test' : 'Device Offline'}
              </button>
              {pinTestLog && (
                <div className="mono" style={{ fontSize: 12, color: 'var(--emerald)' }}>
                  Result: {pinTestLog}
                </div>
              )}
            </div>

            {/* Phase 5: Hardware Watchdog, Crash Diagnostics & Disconnected Edge Failsafes */}
            <div className="comp-card">
              <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                {device.diagnostics?.reset_reason === 'watchdog' ? (
                  <ShieldAlert size={14} color="var(--rose)" />
                ) : (
                  <ShieldCheck size={14} color="var(--emerald)" />
                )}
                Watchdog, Diagnostics &amp; Edge Failsafes
              </div>
              <div
                className="mono"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 6,
                  fontSize: 11.5,
                  background: 'var(--bg-elevated)',
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                }}
              >
                <div>
                  Reset:{' '}
                  <strong
                    style={{
                      color:
                        device.diagnostics?.reset_reason === 'watchdog'
                          ? 'var(--rose)'
                          : 'var(--text-primary)',
                    }}
                  >
                    {device.diagnostics?.reset_reason ?? 'unknown'}
                  </strong>
                </div>
                <div>
                  Boots: <strong>{device.diagnostics?.boot_count ?? 0}</strong>
                </div>
                <div>
                  Uptime:{' '}
                  <strong>
                    {device.diagnostics?.uptime_s != null
                      ? `${Math.floor(device.diagnostics.uptime_s / 60)}m ${device.diagnostics.uptime_s % 60}s`
                      : '—'}
                  </strong>
                </div>
                <div>
                  Free RAM:{' '}
                  <strong>
                    {device.diagnostics?.free_mem_bytes != null
                      ? `${Math.round(device.diagnostics.free_mem_bytes / 1024)} KB`
                      : '—'}
                  </strong>
                </div>
              </div>

              <div className="form-grid" style={{ marginTop: 4 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={safetyDraft.watchdog_enabled}
                    onChange={(e) =>
                      setSafetyDraft((prev) => ({ ...prev, watchdog_enabled: e.target.checked }))
                    }
                  />
                  Hardware WDT
                </label>
                <div className="field">
                  <label>WDT Timeout (ms, max 8300)</label>
                  <input
                    type="number"
                    min={1000}
                    max={8300}
                    step={500}
                    value={safetyDraft.watchdog_timeout_ms}
                    onChange={(e) =>
                      setSafetyDraft((prev) => ({
                        ...prev,
                        watchdog_timeout_ms: Number(e.target.value),
                      }))
                    }
                  />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Local Failsafe After (sec)</label>
                  <input
                    type="number"
                    min={5}
                    max={3600}
                    value={safetyDraft.offline_timeout_s}
                    onChange={(e) =>
                      setSafetyDraft((prev) => ({
                        ...prev,
                        offline_timeout_s: Number(e.target.value),
                      }))
                    }
                  />
                </div>
                <div className="field">
                  <label>Offline Alert Delay (sec)</label>
                  <input
                    type="number"
                    min={5}
                    max={3600}
                    value={safetyDraft.offline_alert_delay_s}
                    onChange={(e) =>
                      setSafetyDraft((prev) => ({
                        ...prev,
                        offline_alert_delay_s: Number(e.target.value),
                      }))
                    }
                  />
                </div>
              </div>

              {/* Per-actuator disconnected fallback editor */}
              {device.components
                .filter(
                  (c) =>
                    c.kind === 'fan_controller' ||
                    c.kind === 'pwm_output' ||
                    c.kind === 'relay_switch',
                )
                .map((act) => {
                  const fb: ComponentFallback =
                    safetyDraft.fallbacks.find((f) => f.component_id === act.id) ?? {
                      component_id: act.id,
                      mode: 'hold_last',
                      fixed_value: act.kind === 'relay_switch' ? 0 : 50,
                      sensor_component_id: null,
                      curve_points: [
                        [70, 25],
                        [85, 100],
                      ],
                    };
                  const localSensors = device.components.filter(
                    (c) => c.kind === 'temperature_sensor' || c.kind === 'analog_sensor',
                  );
                  const upsertFallback = (patch: Partial<ComponentFallback>) => {
                    const nextFb: ComponentFallback = { ...fb, ...patch };
                    setSafetyDraft((prev) => ({
                      ...prev,
                      fallbacks: [
                        ...prev.fallbacks.filter((f) => f.component_id !== act.id),
                        nextFb,
                      ],
                    }));
                  };
                  return (
                    <div
                      key={act.id}
                      style={{
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border)',
                        borderRadius: 8,
                        padding: 8,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 600 }}>
                        Offline Fallback: {act.name}
                      </div>
                      <select
                        className="select"
                        value={fb.mode}
                        onChange={(e) => upsertFallback({ mode: e.target.value })}
                      >
                        <option value="hold_last">Hold Last Commanded Setpoint</option>
                        <option value="fixed_setpoint">Fixed Safe Setpoint</option>
                        {localSensors.length > 0 && (
                          <option value="local_thermostat">Local Failsafe Thermostat Curve</option>
                        )}
                      </select>
                      {fb.mode === 'fixed_setpoint' && (
                        <div className="field">
                          <label>Safe Setpoint ({act.config.unit || '0/1'})</label>
                          <input
                            type="number"
                            value={fb.fixed_value ?? 50}
                            onChange={(e) =>
                              upsertFallback({ fixed_value: Number(e.target.value) })
                            }
                          />
                        </div>
                      )}
                      {fb.mode === 'local_thermostat' && localSensors.length > 0 && (
                        <div className="field">
                          <label>Local Sensor on this {boardLabel} (70°→25%, 85°→100%)</label>
                          <select
                            className="select"
                            value={fb.sensor_component_id ?? localSensors[0].id}
                            onChange={(e) =>
                              upsertFallback({
                                sensor_component_id: e.target.value,
                                curve_points: fb.curve_points.length
                                  ? fb.curve_points
                                  : [
                                      [70, 25],
                                      [85, 100],
                                    ],
                              })
                            }
                          >
                            {localSensors.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.config.unit})
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}

              <button
                className="btn btn-sm btn-primary"
                disabled={savingSafety}
                onClick={async () => {
                  setSavingSafety(true);
                  setToolMsg(null);
                  try {
                    const updated = await api.updateDeviceSafety(device.id, safetyDraft);
                    onDeviceUpdated?.(updated);
                    setToolMsg({
                      kind: 'ok',
                      text: device.online
                        ? `Watchdog & edge failsafes saved and synced to ${boardLabel} flash!`
                        : `Watchdog & edge failsafes saved (will sync on next ${boardLabel} connect).`,
                    });
                  } catch (ex) {
                    setToolMsg({
                      kind: 'err',
                      text: ex instanceof Error ? ex.message : 'Failed to save safety config',
                    });
                  } finally {
                    setSavingSafety(false);
                  }
                }}
              >
                <ShieldCheck size={13} />
                {savingSafety ? 'Saving Safety Config…' : `Save & Sync Safety to ${boardLabel}`}
              </button>
            </div>

            {/* OTA MicroPython Agent & Driver Update */}
            <div className="comp-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <UploadCloud size={14} color="var(--emerald)" />
                  OTA MicroPython Agent &amp; Drivers Update
                </div>
                {device.firmware_version?.endsWith('-ota-stage1') ? (
                  <span className="tag mono" style={{ fontSize: 10, color: 'var(--amber-text)', borderColor: 'var(--amber)' }}>
                    Stage-1 Streaming…
                  </span>
                ) : serverAgentVersion && device.firmware_version && device.firmware_version !== serverAgentVersion ? (
                  <span className="tag mono" style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}>
                    Update Available → {serverAgentVersion}
                  </span>
                ) : serverAgentVersion && device.firmware_version === serverAgentVersion ? (
                  <span className="tag mono" style={{ fontSize: 10, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                    Up to Date
                  </span>
                ) : null}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                Current reported firmware:{' '}
                <code className="mono">{device.firmware_version ?? 'unknown'}</code> · Server
                bundled agent:{' '}
                <code className="mono">{serverAgentVersion ?? 'loading…'}</code> (includes{' '}
                <code className="mono">drivers.py</code>, <code className="mono">adc_ac_rms</code>,{' '}
                <code className="mono">ultrasonic_1pin</code>/<code className="mono">echo</code>,
                watchdog &amp; low-RAM 2 KB chunked OTA).
              </div>
              {otaMsg && (
                <div className={`callout ${otaMsg.kind === 'err' ? 'error' : 'success'}`} style={{ fontSize: 11.5 }}>
                  {otaMsg.text}
                </div>
              )}
              <button
                className="btn btn-sm btn-emerald"
                disabled={!device.online || pushingOta}
                onClick={handlePushOta}
              >
                <UploadCloud size={13} />
                {pushingOta
                  ? 'Streaming OTA Over Wi-Fi…'
                  : device.online
                    ? `Push OTA Update (${serverAgentVersion ?? 'latest'}) & Reboot ${boardLabel}`
                    : 'Device Offline'}
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
