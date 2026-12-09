import React, { useState } from 'react';
import { Fan, Layers, Plus, Power, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { ComponentKind, Device, DeviceGroup, Site } from '../types';

interface DeviceGroupsModalProps {
  site: Site;
  devices: Device[];
  groups: DeviceGroup[];
  onClose: () => void;
  onGroupsChanged: () => void;
}

export const DeviceGroupsModal: React.FC<DeviceGroupsModalProps> = ({
  site,
  devices,
  groups,
  onClose,
  onGroupsChanged,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedDevIds, setSelectedDevIds] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [busyGroupId, setBusyGroupId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canConfigure = site.permissions.can_configure;

  const toggleDev = (id: string) => {
    setSelectedDevIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!name.trim() || selectedDevIds.size === 0) {
      setError('Enter a group name and select at least one Raspberry Pi.');
      return;
    }
    setCreating(true);
    try {
      await api.createSiteGroup(site.id, {
        name: name.trim(),
        description: description.trim(),
        device_ids: Array.from(selectedDevIds),
      });
      setName('');
      setDescription('');
      setSelectedDevIds(new Set());
      onGroupsChanged();
      setNotice(`Created device group '${name.trim()}'.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setCreating(false);
    }
  };

  const handleBulkAction = async (group: DeviceGroup, kind: ComponentKind, value: number, label: string) => {
    setError(null);
    setNotice(null);
    setBusyGroupId(group.id);
    try {
      const res = await api.runGroupAction(group.id, { kind, value });
      setNotice(
        `${group.name} → ${label}: updated ${res.updated_components} component(s) (${res.delivered_live} delivered live).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk action failed');
    } finally {
      setBusyGroupId(null);
    }
  };

  const handleDelete = async (group: DeviceGroup) => {
    setError(null);
    try {
      await api.deleteGroup(group.id);
      onGroupsChanged();
      setNotice(`Removed group '${group.name}'.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Layers size={17} color="var(--accent)" />
            Device Groups & Bulk Actions — {site.name}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {error && <div className="callout error">{error}</div>}
          {notice && <div className="callout success">{notice}</div>}

          {groups.length === 0 ? (
            <div className="callout">
              No device groups created for <strong>{site.name}</strong> yet. Group multiple Picos
              (e.g., "All Upstairs Fans" or "Greenhouse Lights") to trigger bulk commands in one click.
            </div>
          ) : (
            groups.map((grp) => {
              const members = devices.filter((d) => grp.device_ids.includes(d.id));
              const isBusy = busyGroupId === grp.id;
              return (
                <div className="comp-card" key={grp.id}>
                  <div className="perm-row">
                    <div>
                      <strong style={{ fontSize: 14 }}>{grp.name}</strong>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        {grp.description || `${members.length} device(s)`} ·{' '}
                        <span className="mono">{members.map((m) => m.name).join(', ')}</span>
                      </div>
                    </div>
                    {canConfigure && (
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ color: 'var(--rose)' }}
                        onClick={() => handleDelete(grp)}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={isBusy}
                      onClick={() => handleBulkAction(grp, 'fan_controller', 0, 'Fans OFF')}
                    >
                      <Fan size={12} /> Fans OFF
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={isBusy}
                      onClick={() => handleBulkAction(grp, 'fan_controller', 25, 'Fans Quiet (25%)')}
                    >
                      <Fan size={12} /> Quiet (25%)
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={isBusy}
                      onClick={() => handleBulkAction(grp, 'fan_controller', 60, 'Fans Med (60%)')}
                    >
                      <Fan size={12} /> Medium (60%)
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={isBusy}
                      onClick={() => handleBulkAction(grp, 'fan_controller', 100, 'Fans Max (100%)')}
                    >
                      <Fan size={12} /> Max (100%)
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-emerald"
                      disabled={isBusy}
                      onClick={() => handleBulkAction(grp, 'relay_switch', 1, 'Relays ON')}
                    >
                      <Power size={12} /> Relays ON
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={isBusy}
                      onClick={() => handleBulkAction(grp, 'relay_switch', 0, 'Relays OFF')}
                    >
                      <Power size={12} /> Relays OFF
                    </button>
                  </div>
                </div>
              );
            })
          )}

          {canConfigure && (
            <form className="comp-card" onSubmit={handleCreate}>
              <strong style={{ fontSize: 13 }}>Create New Device Group</strong>
              <div className="form-grid">
                <div className="field">
                  <label>Group Name</label>
                  <input
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., Upstairs Fans"
                    required
                  />
                </div>
                <div className="field">
                  <label>Description</label>
                  <input
                    className="input"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Optional notes"
                  />
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {devices.map((dev) => (
                  <label className="perm-check" key={dev.id} style={{ fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={selectedDevIds.has(dev.id)}
                      onChange={() => toggleDev(dev.id)}
                    />
                    <span>
                      {dev.name} <span style={{ color: 'var(--text-muted)' }}>({dev.room})</span>
                    </span>
                  </label>
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-sm btn-primary" disabled={creating}>
                  <Plus size={13} /> {creating ? 'Creating…' : 'Create Group'}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
