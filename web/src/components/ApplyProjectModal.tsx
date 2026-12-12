import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FolderOpen,
  Globe,
  HardDrive,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { formatBoardGpioLabel, getBoardProfile } from '../mcuBoards';
import type {
  CatalogHardware,
  CommunitySubmission,
  Device,
  DeviceBlueprint,
} from '../types';

interface ApplyProjectModalProps {
  devices: Device[];
  initialDeviceId?: string | null;
  initialBlueprint?: DeviceBlueprint | null;
  initialSubmission?: CommunitySubmission | null;
  initialCustomParts?: CatalogHardware[];
  onClose: () => void;
  onDeviceUpdated: (device: Device) => void;
  onOpenInProjectBuilder?: (sub: CommunitySubmission) => void;
  onAdoptNewMcu?: (bp: DeviceBlueprint) => void;
  onViewDeviceOnMap?: (device: Device) => void;
}

export const ApplyProjectModal: React.FC<ApplyProjectModalProps> = ({
  devices,
  initialDeviceId = null,
  initialBlueprint = null,
  initialSubmission = null,
  initialCustomParts = [],
  onClose,
  onDeviceUpdated,
  onOpenInProjectBuilder,
  onAdoptNewMcu,
  onViewDeviceOnMap,
}) => {
  const configurableDevices = useMemo(
    () => devices.filter((d) => d.permissions.can_configure),
    [devices],
  );

  const [sourceTab, setSourceTab] = useState<'local' | 'community'>('local');
  const [searchQ, setSearchQ] = useState('');
  const [localProjects, setLocalProjects] = useState<CommunitySubmission[]>([]);
  const [communityProjects, setCommunityProjects] = useState<CommunitySubmission[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [communityRemoteErr, setCommunityRemoteErr] = useState<string | null>(null);
  const [communityHubUrl, setCommunityHubUrl] = useState<string>('https://mcuhive.net');

  const [selectedSub, setSelectedSub] = useState<CommunitySubmission | null>(initialSubmission);
  const [directBlueprint, setDirectBlueprint] = useState<DeviceBlueprint | null>(
    initialBlueprint ??
      ((initialSubmission?.payload?.device_blueprint as DeviceBlueprint | undefined) ?? null),
  );
  const [directCustomParts, setDirectCustomParts] = useState<CatalogHardware[]>(
    initialCustomParts.length > 0
      ? initialCustomParts
      : Array.isArray(initialSubmission?.payload?.custom_parts)
        ? (initialSubmission!.payload.custom_parts as CatalogHardware[])
        : [],
  );

  const [targetDeviceId, setTargetDeviceId] = useState<string>(
    initialDeviceId ?? configurableDevices[0]?.id ?? '',
  );
  const [applyMode, setApplyMode] = useState<'replace' | 'append'>('replace');
  const [autoRemapPins, setAutoRemapPins] = useState<boolean>(true);
  const [applyNotes, setApplyNotes] = useState<boolean>(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    device: Device;
    applied_count: number;
    replaced_count: number;
    remapped_notes: string[];
    pushed_live: boolean;
  } | null>(null);

  const hasPreselectedProject = Boolean(initialBlueprint || initialSubmission);
  const [pickingDifferent, setPickingDifferent] = useState<boolean>(!hasPreselectedProject);

  const fetchProjects = useCallback(async () => {
    setLoadingProjects(true);
    setCommunityRemoteErr(null);
    try {
      const [locals, comm] = await Promise.all([
        api.listLocalProjects(searchQ || undefined).catch(() => [] as CommunitySubmission[]),
        api
          .browseCommunityFeed({ kind: 'project', q: searchQ || undefined })
          .catch((e) => ({
            hub_url: 'https://mcuhive.net',
            remote_ok: false,
            remote_error: e instanceof Error ? e.message : 'Unable to reach community hub',
            count: 0,
            items: [] as CommunitySubmission[],
          })),
      ]);
      setLocalProjects(locals);
      setCommunityProjects(comm.items.filter((i) => i.submission_kind === 'project'));
      setCommunityHubUrl(comm.hub_url || 'https://mcuhive.net');
      if (!comm.remote_ok && comm.remote_error) {
        setCommunityRemoteErr(comm.remote_error);
      }
    } finally {
      setLoadingProjects(false);
    }
  }, [searchQ]);

  useEffect(() => {
    if (pickingDifferent) {
      fetchProjects();
    }
  }, [pickingDifferent, fetchProjects]);

  const activeBlueprint = useMemo<DeviceBlueprint | null>(() => {
    if (selectedSub) {
      return (selectedSub.payload?.device_blueprint as DeviceBlueprint | undefined) ?? null;
    }
    return directBlueprint;
  }, [selectedSub, directBlueprint]);

  const activeCustomParts = useMemo<CatalogHardware[]>(() => {
    if (selectedSub && Array.isArray(selectedSub.payload?.custom_parts)) {
      return selectedSub.payload.custom_parts as CatalogHardware[];
    }
    return directCustomParts;
  }, [selectedSub, directCustomParts]);

  const selectedDevice = useMemo(
    () => configurableDevices.find((d) => d.id === targetDeviceId) ?? configurableDevices[0] ?? null,
    [configurableDevices, targetDeviceId],
  );

  const targetBoard = useMemo(
    () => (selectedDevice ? getBoardProfile(selectedDevice.board_type) : null),
    [selectedDevice],
  );

  const handleSelectSubmission = (sub: CommunitySubmission) => {
    setSelectedSub(sub);
    const bp = (sub.payload?.device_blueprint as DeviceBlueprint | undefined) ?? null;
    setDirectBlueprint(bp);
    setDirectCustomParts(
      Array.isArray(sub.payload?.custom_parts) ? (sub.payload.custom_parts as CatalogHardware[]) : [],
    );
    setPickingDifferent(false);
    setError(null);
    setResult(null);
  };

  const handleDeleteLocal = async (id: string) => {
    if (!window.confirm('Delete this locally saved project from this server?')) return;
    try {
      await api.deleteLocalProject(id);
      setLocalProjects((prev) => prev.filter((p) => p.id !== id));
      if (selectedSub?.id === id) {
        setSelectedSub(null);
        setDirectBlueprint(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  const handleApply = async () => {
    if (!selectedDevice || !activeBlueprint) return;
    setApplying(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.applyBlueprintToDevice(selectedDevice.id, {
        blueprint: activeBlueprint,
        mode: applyMode,
        custom_parts: activeCustomParts,
        auto_remap_pins: autoRemapPins,
        apply_notes: applyNotes,
        apply_safety: false,
      });
      onDeviceUpdated(res.device);
      setResult({
        device: res.device,
        applied_count: res.applied_count,
        replaced_count: res.replaced_count,
        remapped_notes: res.remapped_notes ?? [],
        pushed_live: res.pushed_live,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to apply project to MCU');
    } finally {
      setApplying(false);
    }
  };

  const visibleList = sourceTab === 'local' ? localProjects : communityProjects;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820 }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FolderOpen size={18} color="var(--accent)" />
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>
                Load &amp; Apply Project to an Adopted MCU
              </h3>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Push a locally saved or Community Hub project onto an already-adopted MCU without losing its Wi-Fi, token, or site
              </div>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {error && (
            <div className="callout error" style={{ fontSize: 12 }}>
              <AlertTriangle size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              {error}
            </div>
          )}

          {result && (
            <div className="callout success" style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <strong>
                  <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                  Applied {result.applied_count} component(s) to {result.device.name}
                  {result.pushed_live
                    ? ' — synced live over WebSocket!'
                    : ' — saved & queued to sync automatically when MCU reconnects.'}
                </strong>
                {onViewDeviceOnMap && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      onViewDeviceOnMap(result.device);
                      onClose();
                    }}
                  >
                    Open {result.device.name} Inspector
                  </button>
                )}
              </div>
              {result.remapped_notes.length > 0 && (
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  Auto-slotted pins for {getBoardProfile(result.device.board_type).short_name}:{' '}
                  {result.remapped_notes.join(' · ')}
                </div>
              )}
            </div>
          )}

          {/* Step A: Pick a Saved Local or Community Project */}
          {pickingDifferent ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div className="window-pills">
                  <button
                    type="button"
                    className={`window-pill ${sourceTab === 'local' ? 'active' : ''}`}
                    onClick={() => setSourceTab('local')}
                  >
                    <HardDrive size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                    Saved Local Projects ({localProjects.length})
                  </button>
                  <button
                    type="button"
                    className={`window-pill ${sourceTab === 'community' ? 'active' : ''}`}
                    onClick={() => setSourceTab('community')}
                  >
                    <Globe size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                    Community Hub ({communityProjects.length})
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 200, maxWidth: 320 }}>
                  <div style={{ position: 'relative', flex: 1 }}>
                    <Search
                      size={12}
                      style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
                    />
                    <input
                      className="input"
                      style={{ paddingLeft: 26, fontSize: 11.5, width: '100%' }}
                      placeholder="Filter projects..."
                      value={searchQ}
                      onChange={(e) => setSearchQ(e.target.value)}
                    />
                  </div>
                  <button type="button" className="btn btn-sm" onClick={fetchProjects} disabled={loadingProjects}>
                    <RefreshCw size={12} />
                  </button>
                </div>
              </div>

              {sourceTab === 'community' && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Community Registry: <code className="mono">{communityHubUrl}</code>
                  {communityRemoteErr && (
                    <span style={{ color: 'var(--amber-text)', marginLeft: 8 }}>
                      ({communityRemoteErr})
                    </span>
                  )}
                </div>
              )}

              {loadingProjects ? (
                <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
                  Loading saved projects…
                </div>
              ) : visibleList.length === 0 ? (
                <div className="callout" style={{ fontSize: 12 }}>
                  {sourceTab === 'local'
                    ? 'No locally saved projects found yet. Build a project in the Builder tab and click "Save Locally (This Server Only)" to store it here.'
                    : 'No community projects matched your filter yet.'}
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
                  {visibleList.map((sub) => {
                    const bp = sub.payload?.device_blueprint as DeviceBlueprint | undefined;
                    const compCount = bp?.components?.length ?? 0;
                    const hasSpi = Boolean(bp?.components?.some((c) => c.config?.spi_slave?.enabled));
                    const hsCount =
                      bp?.components?.reduce((acc, c) => acc + (c.config?.handshake_steps?.length ?? 0), 0) ?? 0;
                    return (
                      <div
                        key={sub.id}
                        className="comp-card"
                        style={{ padding: 10, gap: 6, background: 'var(--bg-panel)' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 12.8 }}>{sub.title}</div>
                            <div style={{ fontSize: 10.8, color: 'var(--text-muted)' }}>
                              <span className="mono">{getBoardProfile(sub.board_type).short_name}</span> · {compCount} part(s) · {sub.category}
                            </div>
                          </div>
                          <span
                            className="tag mono"
                            style={{
                              fontSize: 9.5,
                              color: sub.status === 'local' ? 'var(--accent)' : 'var(--emerald)',
                              borderColor: sub.status === 'local' ? 'var(--accent-border)' : 'var(--emerald)',
                            }}
                          >
                            {sub.status === 'local' ? 'LOCAL ONLY' : sub.status.toUpperCase()}
                          </span>
                        </div>

                        {sub.summary && (
                          <div style={{ fontSize: 11.2, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                            {sub.summary.slice(0, 140)}{sub.summary.length > 140 ? '…' : ''}
                          </div>
                        )}

                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {hasSpi && (
                            <span className="tag mono" style={{ fontSize: 9.5, color: 'var(--violet)', borderColor: 'var(--violet)' }}>
                              SPI Slave
                            </span>
                          )}
                          {hsCount > 0 && (
                            <span className="tag mono" style={{ fontSize: 9.5, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                              {hsCount} handshake step(s)
                            </span>
                          )}
                        </div>

                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 2 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={!bp}
                            onClick={() => handleSelectSubmission(sub)}
                          >
                            <Zap size={11} /> Select to Apply
                          </button>
                          {onOpenInProjectBuilder && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                onOpenInProjectBuilder(sub);
                                onClose();
                              }}
                            >
                              <Wrench size={11} /> Edit in Builder
                            </button>
                          )}
                          {sourceTab === 'local' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              title="Delete locally saved project"
                              onClick={() => handleDeleteLocal(sub.id)}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* Step B: Configure & Apply Selected Project to Target Adopted MCU */
            activeBlueprint && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                <div
                  style={{
                    border: '1px solid var(--accent-border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '9px 11px',
                    background: 'rgba(56, 189, 248, 0.06)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{activeBlueprint.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      Source board: <strong className="mono">{getBoardProfile(activeBlueprint.board_type).name}</strong> ·{' '}
                      <strong>{activeBlueprint.components.length}</strong> component(s)
                      {activeCustomParts.length > 0 ? ` · +${activeCustomParts.length} custom part(s)` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {selectedSub && onOpenInProjectBuilder && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          onOpenInProjectBuilder(selectedSub);
                          onClose();
                        }}
                      >
                        <Wrench size={11} /> Open in Builder
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setPickingDifferent(true);
                        setResult(null);
                      }}
                    >
                      <FolderOpen size={11} /> Pick Another Project
                    </button>
                  </div>
                </div>

                {/* Target Adopted MCU Selector */}
                {configurableDevices.length === 0 ? (
                  <div className="callout warn" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>No adopted MCUs with Configure permission found on this server yet.</span>
                    {onAdoptNewMcu && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          onAdoptNewMcu(activeBlueprint);
                          onClose();
                        }}
                      >
                        <Cpu size={12} /> Adopt &amp; Provision New MCU
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="form-grid">
                    <div className="field">
                      <label>Target Already-Adopted MCU</label>
                      <select
                        className="select"
                        value={selectedDevice?.id ?? ''}
                        onChange={(e) => {
                          setTargetDeviceId(e.target.value);
                          setResult(null);
                        }}
                      >
                        {configurableDevices.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({getBoardProfile(d.board_type).short_name} · {d.components.length} existing part(s) ·{' '}
                            {d.online ? '● Online' : '○ Offline'})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label>How to Apply Components</label>
                      <select
                        className="select"
                        value={applyMode}
                        onChange={(e) => setApplyMode(e.target.value as 'replace' | 'append')}
                      >
                        <option value="replace">Replace existing hardware on this MCU (Recommended)</option>
                        <option value="append">Append alongside existing hardware</option>
                      </select>
                    </div>
                  </div>
                )}

                {selectedDevice && targetBoard && activeBlueprint.board_type !== selectedDevice.board_type && (
                  <div className="callout" style={{ fontSize: 11.5 }}>
                    <Sparkles size={13} style={{ verticalAlign: 'middle', marginRight: 5, color: 'var(--accent)' }} />
                    <strong>Cross-Board Auto-Slotting:</strong> This project was built for{' '}
                    <code className="mono">{getBoardProfile(activeBlueprint.board_type).short_name}</code> and will be applied to{' '}
                    <code className="mono">{targetBoard.name}</code>. With auto-slotting enabled, pins automatically map to valid free pins on{' '}
                    <strong>{targetBoard.short_name}</strong>.
                  </div>
                )}

                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={autoRemapPins}
                      onChange={(e) => setAutoRemapPins(e.target.checked)}
                    />
                    Auto-slot invalid or colliding pins for target MCU board
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={applyNotes}
                      onChange={(e) => setApplyNotes(e.target.checked)}
                    />
                    Copy project notes &amp; warnings to device
                  </label>
                </div>

                {/* Component Preview List */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)' }}>
                    Components to Apply ({activeBlueprint.components.length}):
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 200, overflowY: 'auto' }}>
                    {activeBlueprint.components.map((c, idx) => (
                      <div
                        key={`${c.name}-${idx}`}
                        style={{
                          padding: '6px 9px',
                          borderRadius: 5,
                          border: '1px solid var(--border)',
                          background: 'var(--bg-panel)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 6,
                          fontSize: 11.5,
                        }}
                      >
                        <div>
                          <strong>{c.name}</strong>{' '}
                          <span style={{ color: 'var(--text-muted)', fontSize: 10.8 }}>({c.hardware_label})</span>
                        </div>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {c.config?.bus_protocol && (
                            <span className="tag mono" style={{ fontSize: 9.5, color: '#38bdf8', borderColor: '#38bdf8' }}>
                              {c.config.bus_protocol}
                            </span>
                          )}
                          {c.config?.spi_slave?.enabled && (
                            <span className="tag mono" style={{ fontSize: 9.5, color: 'var(--violet)', borderColor: 'var(--violet)' }}>
                              SPI Slave{c.config.spi_slave.miso_high_z ? ' (High-Z)' : ''}
                            </span>
                          )}
                          {(c.config?.handshake_steps?.length ?? 0) > 0 && (
                            <span className="tag mono" style={{ fontSize: 9.5, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                              {c.config.handshake_steps!.length} handshake
                            </span>
                          )}
                          {c.pins.map((p, pidx) => (
                            <span key={`${p.role}-${pidx}`} className="pin-pill mono" style={{ fontSize: 9.8 }}>
                              {formatBoardGpioLabel(getBoardProfile(activeBlueprint.board_type), p.gpio)} · {p.role}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
                  {onAdoptNewMcu ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        onAdoptNewMcu(activeBlueprint);
                        onClose();
                      }}
                    >
                      <Cpu size={12} /> Or Adopt &amp; Flash as New MCU
                    </button>
                  ) : (
                    <span />
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn btn-sm" onClick={onClose}>
                      Close
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={applying || !selectedDevice}
                      onClick={handleApply}
                    >
                      <Zap size={13} />
                      {applying
                        ? 'Applying…'
                        : `Apply to ${selectedDevice?.name ?? 'Adopted MCU'}`}
                    </button>
                  </div>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
