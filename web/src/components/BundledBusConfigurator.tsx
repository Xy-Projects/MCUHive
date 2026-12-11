import React, { useState } from 'react';
import { Cable, Check, ChevronDown, ChevronRight, Cpu, Plus, Trash2, Zap } from 'lucide-react';
import {
  buildDefaultChannelsForInterface,
  getBundledBusProfile,
  type BundledBusSelection,
  type BusInterfaceId,
} from '../bundledBus';
import type { BusChannelMapping, CatalogHardware } from '../types';

interface BundledBusConfiguratorProps {
  item: CatalogHardware;
  selection: BundledBusSelection;
  onChange: (next: BundledBusSelection) => void;
  /** When true (in ComponentWizard), renders the full editable address/unit/scale table */
  allowAddressEdit?: boolean;
  compact?: boolean;
}

export const BundledBusConfigurator: React.FC<BundledBusConfiguratorProps> = ({
  item,
  selection,
  onChange,
  allowAddressEdit = false,
  compact = false,
}) => {
  const profile = getBundledBusProfile(item);
  const [tableOpen, setTableOpen] = useState(allowAddressEdit);
  if (!profile) return null;

  const activeIface =
    profile.interfaces.find((o) => o.id === selection.interfaceId) ?? profile.interfaces[0];
  const enabledCount = selection.channels.filter((c) => c.enabled).length;

  const handleInterfaceChange = (nextIface: BusInterfaceId) => {
    const nextChannels = buildDefaultChannelsForInterface(profile, nextIface, selection.channels);
    // When switching to Console 20-Pin, automatically enable indoor console channels too!
    const updated = nextChannels.map((ch) => {
      const tpl = profile.channelTemplates.find((t) => t.id === ch.id);
      if (tpl && tpl.onlyInterfaces?.includes(nextIface) && tpl.sourceGroup === 'indoor_console') {
        return { ...ch, enabled: true };
      }
      return ch;
    });
    onChange({ interfaceId: nextIface, channels: updated });
  };

  const toggleChannel = (id: string) => {
    const next = selection.channels.map((c) =>
      c.id === id ? { ...c, enabled: !c.enabled } : c,
    );
    // Keep at least 1 channel enabled
    if (next.filter((c) => c.enabled).length === 0) return;
    onChange({ ...selection, channels: next });
  };

  const selectAllAvailable = () => {
    const next = selection.channels.map((c) => {
      const tpl = profile.channelTemplates.find((t) => t.id === c.id);
      const allowed = !tpl?.onlyInterfaces || tpl.onlyInterfaces.includes(selection.interfaceId);
      return { ...c, enabled: allowed };
    });
    onChange({ ...selection, channels: next });
  };

  const updateChannelField = (
    id: string,
    patch: Partial<BusChannelMapping>,
  ) => {
    onChange({
      ...selection,
      channels: selection.channels.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const addCustomChannel = () => {
    const idx = selection.channels.length + 1;
    const defaultAddr =
      activeIface.protocol === 'davis_loop'
        ? `LOOP:0:u16`
        : activeIface.protocol === 'davis_cabled_iss'
          ? `ISS:0x${(0x20 + idx * 16).toString(16).toUpperCase()}`
          : activeIface.protocol === 'can_bus'
            ? `CAN:0x356:0:u16`
            : activeIface.protocol === 'onewire_bus'
              ? `1W:${idx - 1}`
              : `MB:1:FC04:0x0000:u16`;
    onChange({
      ...selection,
      channels: [
        ...selection.channels,
        {
          id: `custom_${Date.now()}`,
          label: `Custom Sensor ${idx}`,
          address: defaultAddr,
          unit: 'raw',
          scale: 1,
          offset: 0,
          enabled: true,
          source_group: 'bus_sensor',
        },
      ],
    });
    setTableOpen(true);
  };

  const removeCustomChannel = (id: string) => {
    onChange({
      ...selection,
      channels: selection.channels.filter((c) => c.id !== id),
    });
  };

  // Group channels by sourceGroup for clear presentation (e.g. Outdoor ISS vs Indoor Console)
  const groupKeys: string[] = [];
  const groupTitleMap = new Map<string, string>();
  for (const ch of selection.channels) {
    const g = ch.source_group || 'bus_sensor';
    if (!groupKeys.includes(g)) groupKeys.push(g);
    const tpl = profile.channelTemplates.find((t) => t.id === ch.id);
    if (tpl && !groupTitleMap.has(g)) groupTitleMap.set(g, tpl.groupLabel);
  }

  return (
    <div
      style={{
        border: '1px solid rgba(56, 189, 248, 0.48)',
        background: 'rgba(56, 189, 248, 0.06)',
        borderRadius: 'var(--radius-md)',
        padding: compact ? 10 : 12,
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? 8 : 10,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Cable size={14} color="#38bdf8" />
          <strong style={{ fontSize: compact ? 11.8 : 12.8, color: '#38bdf8' }}>
            {profile.title}
          </strong>
        </div>
        <span
          className="tag mono"
          style={{
            fontSize: 10,
            color: 'var(--emerald)',
            borderColor: 'var(--emerald)',
          }}
        >
          1 Shared Cable · {enabledCount} Readback Channel{enabledCount === 1 ? '' : 's'}
        </span>
      </div>

      {/* 1. Connection Interface Selector (Single Choice) */}
      {profile.interfaces.length > 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ fontSize: compact ? 10.8 : 11.5, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <Zap size={11} color="var(--amber-text)" />
            <span>1. Connection Interface</span>
            <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
              — choose whether to tap the Console 20-pin header (includes indoor sensors) or wire the ISS RJ11 directly
            </span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {profile.interfaces.map((opt) => {
              const selected = opt.id === selection.interfaceId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`btn btn-sm ${selected ? 'btn-primary' : ''}`}
                  style={{
                    fontSize: compact ? 10.5 : 11.2,
                    padding: compact ? '4px 8px' : '5px 10px',
                  }}
                  title={opt.summary}
                  onClick={() => handleInterfaceChange(opt.id)}
                >
                  {selected && <Check size={11} />}
                  <span>{opt.shortLabel}</span>
                  {!compact && (
                    <span style={{ fontSize: 9.6, opacity: selected ? 0.9 : 0.72, marginLeft: 2 }}>
                      ({opt.badge})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div
            style={{
              fontSize: 11,
              color: 'var(--text-secondary)',
              lineHeight: 1.45,
              background: 'rgba(15, 23, 42, 0.35)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              padding: '6px 9px',
            }}
          >
            <div>
              <strong style={{ color: 'var(--text-primary)' }}>{activeIface.shortLabel}:</strong>{' '}
              {activeIface.summary}
            </div>
            <div style={{ marginTop: 3, fontSize: 10.5, color: 'var(--amber-text)' }}>
              <strong>Power:</strong> {activeIface.powerNote}
            </div>
          </div>
        </div>
      )}

      {/* 2. Multi-Select Sensors Carried on This Single Cable */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
          paddingTop: profile.interfaces.length > 1 ? 6 : 0,
          borderTop: profile.interfaces.length > 1 ? '1px dashed var(--border)' : undefined,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          <div style={{ fontSize: compact ? 10.8 : 11.5, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 5 }}>
            <Cpu size={11} color="var(--emerald)" />
            <span>
              {profile.interfaces.length > 1 ? '2. ' : ''}Installed Sensors on This Shared Line (Multi-Select)
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={selectAllAvailable}
          >
            Select All Available
          </button>
        </div>

        {groupKeys.map((gk) => {
          const groupChannels = selection.channels.filter((c) => (c.source_group || 'bus_sensor') === gk);
          const groupLabel = groupTitleMap.get(gk) ?? 'Bus Channels';
          return (
            <div key={gk} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ fontSize: 10.4, fontWeight: 600, color: 'var(--text-muted)' }}>
                {groupLabel}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {groupChannels.map((ch) => {
                  const tpl = profile.channelTemplates.find((t) => t.id === ch.id);
                  const allowed =
                    !tpl?.onlyInterfaces || tpl.onlyInterfaces.includes(selection.interfaceId);
                  return (
                    <label
                      key={ch.id}
                      title={
                        allowed
                          ? `${ch.label} (${ch.unit}) · Bus Address: ${ch.address}`
                          : tpl?.unavailableReason || 'Not available on this connection interface'
                      }
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: compact ? '3px 8px' : '4px 9px',
                        borderRadius: 999,
                        fontSize: compact ? 10.4 : 11,
                        cursor: allowed ? 'pointer' : 'not-allowed',
                        opacity: allowed ? 1 : 0.45,
                        border: `1px solid ${
                          ch.enabled && allowed ? 'var(--emerald)' : 'var(--border)'
                        }`,
                        background:
                          ch.enabled && allowed
                            ? 'rgba(16, 185, 129, 0.14)'
                            : 'var(--bg-subtle)',
                        color:
                          ch.enabled && allowed ? '#a7f3d0' : 'var(--text-secondary)',
                        fontWeight: ch.enabled && allowed ? 600 : 400,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={ch.enabled && allowed}
                        disabled={!allowed}
                        onChange={() => allowed && toggleChannel(ch.id)}
                        style={{ margin: 0 }}
                      />
                      <span>{ch.label}</span>
                      <span className="mono" style={{ fontSize: 9.8, opacity: 0.85 }}>
                        ({ch.unit})
                      </span>
                      {!compact && allowed && (
                        <span
                          className="mono"
                          style={{
                            fontSize: 9.2,
                            color: '#7dd3fc',
                            background: 'rgba(15, 23, 42, 0.55)',
                            padding: '0 4px',
                            borderRadius: 4,
                          }}
                        >
                          {ch.address}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
              {gk === 'indoor_console' &&
                selection.interfaceId !== 'wx_console_uart' &&
                selection.interfaceId !== 'wx_rs485' && (
                  <div style={{ fontSize: 10.4, color: 'var(--amber-text)' }}>
                    Barometric Pressure &amp; Indoor Temp/Humidity live inside the Vantage Pro2 Console — switch to{' '}
                    <strong>Console 20-Pin WeatherLink Header</strong> above to include them, or attach an I2C BME280 locally.
                  </div>
                )}
            </div>
          );
        })}
      </div>

      {/* 3. Address-Based Unit & Scale Mapping Table (Editable in ComponentWizard, previewable in Catalog) */}
      {allowAddressEdit && (
        <div
          style={{
            borderTop: '1px dashed var(--border)',
            paddingTop: 7,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ padding: '2px 5px', fontSize: 11, fontWeight: 700, color: 'var(--accent)' }}
              onClick={() => setTableOpen((o) => !o)}
            >
              {tableOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              Address-Based Channel &amp; Unit Mapping ({enabledCount} active · protocol: {activeIface.protocol})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 10.2, padding: '2px 7px' }}
              onClick={addCustomChannel}
            >
              <Plus size={11} /> Add Address Channel
            </button>
          </div>

          {tableOpen && (
            <div style={{ overflowX: 'auto' }}>
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: 11,
                }}
              >
                <thead>
                  <tr style={{ color: 'var(--text-muted)', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                    <th style={{ padding: '4px 5px' }}>Label</th>
                    <th style={{ padding: '4px 5px' }}>Bus Address</th>
                    <th style={{ padding: '4px 5px' }}>Unit</th>
                    <th style={{ padding: '4px 5px' }}>Scale</th>
                    <th style={{ padding: '4px 5px' }}>Offset</th>
                    <th style={{ padding: '4px 5px', width: 26 }} />
                  </tr>
                </thead>
                <tbody>
                  {selection.channels
                    .filter((c) => c.enabled)
                    .map((ch) => {
                      const isCustom = !profile.channelTemplates.some((t) => t.id === ch.id);
                      return (
                        <tr key={ch.id} style={{ borderBottom: '1px solid rgba(148,163,184,0.12)' }}>
                          <td style={{ padding: '4px 4px' }}>
                            <input
                              className="input"
                              style={{ padding: '3px 6px', fontSize: 11, minWidth: 115 }}
                              value={ch.label}
                              onChange={(e) => updateChannelField(ch.id, { label: e.target.value })}
                            />
                          </td>
                          <td style={{ padding: '4px 4px' }}>
                            <input
                              className="input mono"
                              style={{ padding: '3px 6px', fontSize: 10.5, minWidth: 130 }}
                              value={ch.address}
                              onChange={(e) => updateChannelField(ch.id, { address: e.target.value })}
                            />
                          </td>
                          <td style={{ padding: '4px 4px' }}>
                            <input
                              className="input mono"
                              style={{ padding: '3px 6px', fontSize: 11, width: 64 }}
                              value={ch.unit}
                              onChange={(e) => updateChannelField(ch.id, { unit: e.target.value })}
                            />
                          </td>
                          <td style={{ padding: '4px 4px' }}>
                            <input
                              type="number"
                              step="any"
                              className="input mono"
                              style={{ padding: '3px 6px', fontSize: 11, width: 68 }}
                              value={ch.scale}
                              onChange={(e) =>
                                updateChannelField(ch.id, { scale: Number(e.target.value) || 0 })
                              }
                            />
                          </td>
                          <td style={{ padding: '4px 4px' }}>
                            <input
                              type="number"
                              step="any"
                              className="input mono"
                              style={{ padding: '3px 6px', fontSize: 11, width: 62 }}
                              value={ch.offset}
                              onChange={(e) =>
                                updateChannelField(ch.id, { offset: Number(e.target.value) || 0 })
                              }
                            />
                          </td>
                          <td style={{ padding: '4px 2px', textAlign: 'center' }}>
                            {isCustom && (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                style={{ padding: 2, color: 'var(--rose)' }}
                                onClick={() => removeCustomChannel(ch.id)}
                                title="Remove custom channel"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
