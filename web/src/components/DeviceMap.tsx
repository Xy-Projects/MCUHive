import React, { useRef, useState } from 'react';
import {
  ChevronRight,
  Cpu,
  Fan,
  Image,
  Layers,
  LayoutList,
  Map as MapIcon,
  Move,
  PanelRightOpen,
  Plus,
  Power,
  Radio,
  Sparkles,
  Thermometer,
  Wifi,
} from 'lucide-react';
import type { ComponentKind, Device, DeviceGroup, Site } from '../types';
import { getBoardProfile } from '../mcuBoards';

interface DeviceMapProps {
  site: Site | null;
  devices: Device[];
  groups: DeviceGroup[];
  selectedId: string | null;
  canSeedDemo: boolean;
  onSelect: (id: string) => void;
  onMoveDevice: (id: string, x: number, y: number) => void;
  onOpenProvision: () => void;
  onOpenFloorplan: () => void;
  onOpenGroups: () => void;
  onQuickGroupAction: (groupId: string, kind: ComponentKind, value: number) => void;
  onSeedDemo: () => void;
  seedingDemo: boolean;
  sidebarCollapsed?: boolean;
  selectedDeviceName?: string | null;
  onExpandSidebar?: () => void;
}

export const DeviceMap: React.FC<DeviceMapProps> = ({
  site,
  devices,
  groups,
  selectedId,
  canSeedDemo,
  onSelect,
  onMoveDevice,
  onOpenProvision,
  onOpenFloorplan,
  onOpenGroups,
  onQuickGroupAction,
  onSeedDemo,
  seedingDemo,
  sidebarCollapsed,
  selectedDeviceName,
  onExpandSidebar,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list');
  const [dragState, setDragState] = useState<{
    id: string;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);

  const handlePointerDown = (e: React.PointerEvent, dev: Device) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelect(dev.id);
    if (!dev.permissions.can_configure) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragState({ id: dev.id, x: dev.map_x, y: dev.map_y, moved: false });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragState || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const nx = Math.max(8, Math.min(92, ((e.clientX - rect.left) / rect.width) * 100));
    const ny = Math.max(12, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100));
    setDragState((prev) => (prev ? { ...prev, x: nx, y: ny, moved: true } : null));
  };

  const handlePointerUp = () => {
    if (!dragState) return;
    if (dragState.moved) {
      onMoveDevice(dragState.id, Number(dragState.x.toFixed(1)), Number(dragState.y.toFixed(1)));
    }
    setDragState(null);
  };

  const getCoords = (dev: Device) => {
    if (dragState && dragState.id === dev.id) {
      return { x: dragState.x, y: dragState.y };
    }
    return { x: dev.map_x, y: dev.map_y };
  };

  const renderDeviceChips = (dev: Device) =>
    dev.components.length === 0 ? (
      <span className="metric-chip" style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
        No hardware mapped yet
      </span>
    ) : (
      dev.components.map((comp) => {
        if (comp.kind === 'temperature_sensor') {
          return (
            <span key={comp.id} className="metric-chip temp mono">
              <Thermometer size={11} />
              {comp.state.value != null ? `${comp.state.value.toFixed(1)}${comp.config.unit}` : '—'}
            </span>
          );
        }
        if (comp.kind === 'fan_controller') {
          const pct = comp.state.setpoint ?? comp.state.value;
          return (
            <span key={comp.id} className="metric-chip fan mono">
              <Fan size={11} />
              {pct != null ? `${Math.round(pct)}%` : '—'}
              {comp.state.secondary_value != null
                ? ` · ${Math.round(comp.state.secondary_value)} RPM`
                : ''}
            </span>
          );
        }
        if (comp.kind === 'relay_switch') {
          const isOn = (comp.state.setpoint ?? comp.state.value ?? 0) > 0.5;
          return (
            <span key={comp.id} className={`metric-chip mono ${isOn ? 'relay-on' : ''}`}>
              <Power size={11} />
              {comp.name}: {isOn ? 'ON' : 'OFF'}
            </span>
          );
        }
        return (
          <span key={comp.id} className="metric-chip mono">
            {comp.name}:{' '}
            {comp.state.value != null ? `${comp.state.value}${comp.config.unit}` : '—'}
          </span>
        );
      })
    );

  return (
    <div className={`map-outer-wrap mobile-mode-${mobileView}`}>
      {/* Mobile-First Touch Device List View (shown on <=900px when List mode active) */}
      <div className="mobile-devices-view">
        <div className="mobile-devices-toolbar">
          <div className="window-pills" role="group" aria-label="View mode">
            <button
              type="button"
              className={`window-pill ${mobileView === 'list' ? 'active' : ''}`}
              onClick={() => setMobileView('list')}
            >
              <LayoutList size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
              List
            </button>
            <button
              type="button"
              className={`window-pill ${mobileView === 'map' ? 'active' : ''}`}
              onClick={() => setMobileView('map')}
            >
              <MapIcon size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
              Map
            </button>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {site && (
              <button className="btn btn-sm" onClick={onOpenGroups}>
                <Layers size={13} />
                Groups ({groups.length})
              </button>
            )}
            {site?.permissions.can_configure && (
              <button className="btn btn-sm btn-primary" onClick={onOpenProvision}>
                <Plus size={13} />
                Adopt MCU
              </button>
            )}
          </div>
        </div>

        {groups.length > 0 && (
          <div className="mobile-groups-strip">
            {groups.map((grp) => (
              <div className="group-pill-card" key={grp.id}>
                <Layers size={13} color="var(--accent)" />
                <strong>{grp.name}</strong>
                <button
                  className="btn btn-sm"
                  style={{ padding: '4px 8px', fontSize: 11 }}
                  onClick={() => onQuickGroupAction(grp.id, 'fan_controller', 25)}
                >
                  25%
                </button>
                <button
                  className="btn btn-sm"
                  style={{ padding: '4px 8px', fontSize: 11 }}
                  onClick={() => onQuickGroupAction(grp.id, 'fan_controller', 100)}
                >
                  Max
                </button>
                <button
                  className="btn btn-sm"
                  style={{ padding: '4px 8px', fontSize: 11 }}
                  onClick={() => onQuickGroupAction(grp.id, 'fan_controller', 0)}
                >
                  Off
                </button>
              </div>
            ))}
          </div>
        )}

        {devices.length === 0 ? (
          <div className="map-empty-card" style={{ margin: '12px auto', width: '100%' }}>
            <div
              style={{
                width: 44,
                height: 44,
                margin: '0 auto 10px',
                borderRadius: 12,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Cpu size={22} />
            </div>
            <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>
              No MCUs at &ldquo;{site?.name ?? 'This Site'}&rdquo; Yet
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              {site?.permissions.can_configure
                ? 'Adopt an MCU (Pico, ESP32, Arduino, or Linux Raspberry Pi) or load the demo fleet to explore live controls & wiring diagrams.'
                : 'No devices are currently assigned for you to view at this site.'}
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              {site?.permissions.can_configure && (
                <button className="btn btn-primary" onClick={onOpenProvision}>
                  <Plus size={15} /> Adopt MCU
                </button>
              )}
              {canSeedDemo && (
                <button className="btn" onClick={onSeedDemo} disabled={seedingDemo}>
                  <Sparkles size={15} /> {seedingDemo ? 'Loading…' : 'Load Demo Fleet'}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mobile-device-list">
            {devices.map((dev) => (
              <button
                type="button"
                key={dev.id}
                className={`mobile-device-card ${dev.id === selectedId ? 'selected' : ''}`}
                onClick={() => onSelect(dev.id)}
              >
                <div className="map-node-header">
                  <div className="map-node-title">
                    <span className={`status-dot ${dev.online ? 'online' : 'offline'}`} />
                    <span>{dev.name}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <span className="board-badge">
                      {getBoardProfile(dev.board_type).short_name}
                    </span>
                    <ChevronRight size={16} color="var(--text-muted)" />
                  </div>
                </div>
                <div className="map-node-meta">
                  <span>{dev.room}</span>
                  <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Wifi size={11} color={dev.online ? '#10b981' : '#64748b'} />
                    {dev.online
                      ? dev.rssi != null
                        ? `${dev.rssi} dBm`
                        : 'Online'
                      : 'Offline'}
                  </span>
                </div>
                <div className="map-node-chips">{renderDeviceChips(dev)}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Spatial Floorplan Canvas (always on Desktop, toggled via 'Map' on Mobile) */}
      <div
        className="map-stage"
        ref={stageRef}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        <div className="map-toolbar">
          <div className="map-hint">
            <Move size={13} />
            <span>
              <strong>{site?.name ?? 'Site'}</strong> · Click any Pi to inspect pins &amp; controls
              {site?.permissions.can_configure ? ' · Drag nodes to arrange map' : ''}
            </span>
          </div>
          <div className="map-toolbar-actions">
            <button
              type="button"
              className="btn btn-sm mobile-only"
              onClick={() => setMobileView('list')}
            >
              <LayoutList size={13} /> List View
            </button>
          {site && (
            <button className="btn btn-sm" onClick={onOpenGroups}>
              <Layers size={13} />
              Groups ({groups.length})
            </button>
          )}
          {site?.permissions.can_configure && (
            <button className="btn btn-sm" onClick={onOpenFloorplan}>
              <Image size={13} />
              Floorplan &amp; Zones
            </button>
          )}
          {canSeedDemo && devices.length === 0 && (
            <button className="btn btn-sm" onClick={onSeedDemo} disabled={seedingDemo}>
              <Sparkles size={13} />
              {seedingDemo ? 'Loading…' : 'Load Multi-Site Demo Fleet'}
            </button>
          )}
          {sidebarCollapsed && onExpandSidebar && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={onExpandSidebar}
              title="Expand Device Inspector Sidebar"
              style={{
                background: 'var(--bg-surface)',
                borderColor: 'var(--accent)',
              }}
            >
              <PanelRightOpen size={14} color="var(--accent)" />
              <span>{selectedDeviceName || 'Device Panel'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Optional Custom Floorplan Image / SVG */}
      {site?.floorplan_data_url && (
        <img src={site.floorplan_data_url} alt={`${site.name} floorplan`} className="map-floorplan-img" />
      )}

      {/* Editable Room Zones */}
      {(site?.zones ?? []).map((zone) => (
        <div
          key={zone.id}
          className="map-zone-box"
          style={{
            left: `${zone.x}%`,
            top: `${zone.y}%`,
            width: `${zone.width}%`,
            height: `${zone.height}%`,
            borderColor: zone.color,
            background: `${zone.color}12`,
          }}
        >
          <span className="map-zone-label" style={{ color: zone.color }}>
            {zone.name}
          </span>
        </div>
      ))}

      {/* Topology links from central MCUHive Hub to each Pico */}
      <svg className="map-svg-layer" viewBox="0 0 100 100" preserveAspectRatio="none">
        <line x1="50" y1="0" x2="50" y2="100" stroke="var(--map-divider)" strokeWidth="0.18" />
        <line x1="0" y1="50" x2="100" y2="50" stroke="var(--map-divider)" strokeWidth="0.18" />

        {devices.map((dev) => {
          const { x, y } = getCoords(dev);
          const isSelected = dev.id === selectedId;
          return (
            <line
              key={dev.id}
              x1="50"
              y1="50"
              x2={x}
              y2={y}
              stroke={
                dev.online
                  ? isSelected
                    ? 'var(--accent)'
                    : 'var(--emerald)'
                  : 'var(--text-muted)'
              }
              strokeOpacity={dev.online ? (isSelected ? 0.95 : 0.6) : 0.35}
              strokeWidth={isSelected ? '0.35' : '0.24'}
              strokeDasharray={dev.online ? '1.1 0.8' : '0.7 1.1'}
            />
          );
        })}
      </svg>

      {/* Central MCUHive Hub badge */}
      <div className="hub-center-node">
        <Radio size={20} color="var(--accent)" />
        <span className="hub-center-label" title={site?.name ?? 'MCUHive'}>
          {site?.name ?? 'MCUHive'}
        </span>
        <span style={{ fontSize: 9, color: 'var(--text-muted)' }}>SITE HUB</span>
      </div>

      {/* Empty state onboarding */}
      {devices.length === 0 && (
        <div className="map-empty">
          <div className="map-empty-card">
            <div
              style={{
                width: 48,
                height: 48,
                margin: '0 auto 12px',
                borderRadius: 12,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Cpu size={24} />
            </div>
            <h3 style={{ margin: '0 0 8px', fontSize: 18 }}>
              No MCUs at "{site?.name ?? 'This Site'}" Yet
            </h3>
            <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              {site?.permissions.can_configure
                ? "Adopt an MCU (Pico, ESP32, Arduino, or Linux Raspberry Pi) pre-configured with this site's Wi-Fi and server settings, or load the multi-site demo fleet (Home, John's House, Work)."
                : 'No devices are currently assigned for you to view at this site.'}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              {site?.permissions.can_configure && (
                <button className="btn btn-primary" onClick={onOpenProvision}>
                  <Plus size={15} />
                  Adopt MCU
                </button>
              )}
              {canSeedDemo && (
                <button className="btn" onClick={onSeedDemo} disabled={seedingDemo}>
                  <Sparkles size={15} />
                  {seedingDemo ? 'Loading…' : 'Load Multi-Site Demo Fleet'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Draggable Pico Nodes */}
      {devices.map((dev) => {
        const { x, y } = getCoords(dev);
        const isSelected = dev.id === selectedId;
        const isDragging = dragState?.id === dev.id;

        return (
          <div
            key={dev.id}
            className={`map-node ${dev.permissions.can_configure ? 'draggable' : ''} ${
              isSelected ? 'selected' : ''
            } ${isDragging ? 'dragging' : ''}`}
            style={{ left: `${x}%`, top: `${y}%` }}
            onPointerDown={(e) => handlePointerDown(e, dev)}
          >
            <div className="map-node-header">
              <div className="map-node-title">
                <span className={`status-dot ${dev.online ? 'online' : 'offline'}`} />
                <span title={dev.name}>{dev.name}</span>
              </div>
              <span className="board-badge">
                {getBoardProfile(dev.board_type).short_name}
              </span>
            </div>

            <div className="map-node-meta">
              <span>{dev.room}</span>
              <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Wifi size={11} color={dev.online ? '#10b981' : '#64748b'} />
                {dev.online
                  ? dev.rssi != null
                    ? `${dev.rssi} dBm`
                    : 'Online'
                  : 'Offline'}
              </span>
            </div>

            <div className="map-node-chips">{renderDeviceChips(dev)}</div>
          </div>
        );
      })}
      {/* Quick Bulk Actions Dock for Device Groups */}
      {groups.length > 0 && (
        <div className="groups-dock">
          {groups.map((grp) => (
            <div className="group-pill-card" key={grp.id}>
              <Layers size={13} color="var(--accent)" />
              <strong>{grp.name}</strong>
              <button
                className="btn btn-sm"
                style={{ padding: '2px 7px', fontSize: 11 }}
                onClick={() => onQuickGroupAction(grp.id, 'fan_controller', 25)}
                title="Set all fans in this group to Quiet (25%)"
              >
                Quiet 25%
              </button>
              <button
                className="btn btn-sm"
                style={{ padding: '2px 7px', fontSize: 11 }}
                onClick={() => onQuickGroupAction(grp.id, 'fan_controller', 100)}
                title="Set all fans in this group to 100%"
              >
                Max
              </button>
              <button
                className="btn btn-sm"
                style={{ padding: '2px 7px', fontSize: 11 }}
                onClick={() => onQuickGroupAction(grp.id, 'fan_controller', 0)}
                title="Turn off all fans in this group"
              >
                Off
              </button>
            </div>
          ))}
        </div>
      )}
      </div>
    </div>
  );
};
