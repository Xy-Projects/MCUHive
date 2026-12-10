import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Plus,
  Save,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  Device,
  DevicePermissionOverride,
  PersonalApiKey,
  Site,
  SiteAccessGrant,
  User,
  UserWithPermissions,
} from '../types';

interface AdminUsersModalProps {
  currentUser: User;
  sites: Site[];
  devices: Device[];
  onClose: () => void;
}

export const AdminUsersModal: React.FC<AdminUsersModalProps> = ({
  currentUser,
  sites,
  devices,
  onClose,
}) => {
  const [users, setUsers] = useState<UserWithPermissions[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string>('');

  // New user form
  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newIsOwner, setNewIsOwner] = useState(false);

  // Selected user permission drafts
  const [siteGrants, setSiteGrants] = useState<Record<string, SiteAccessGrant>>({});
  const [deviceOverrides, setDeviceOverrides] = useState<Record<string, DevicePermissionOverride>>({});
  const [expandedSites, setExpandedSites] = useState<Set<string>>(new Set());
  const [resetPw, setResetPw] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Personal API Keys (Phase 9)
  const [apiKeys, setApiKeys] = useState<PersonalApiKey[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [createdKeySecret, setCreatedKeySecret] = useState<string | null>(null);

  useEffect(() => {
    api.listApiKeys().then(setApiKeys).catch(() => {});
  }, []);

  const handleCreateApiKey = async () => {
    if (newKeyName.trim().length < 2) return;
    setError(null);
    setCreatedKeySecret(null);
    try {
      const res = await api.createApiKey(newKeyName.trim());
      setApiKeys((prev) => [res.key, ...prev]);
      setCreatedKeySecret(res.plaintext_key);
      setNewKeyName('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create API key');
    }
  };

  const handleDeleteApiKey = async (id: string) => {
    try {
      await api.deleteApiKey(id);
      setApiKeys((prev) => prev.filter((k) => k.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to revoke API key');
    }
  };

  const loadUsers = async (selectId?: string) => {
    setLoading(true);
    try {
      const list = await api.listUsers();
      setUsers(list);
      const target = selectId ?? (selectedUserId || list.find((u) => !u.is_owner)?.id || list[0]?.id || '');
      setSelectedUserId(target);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const selectedUser = users.find((u) => u.id === selectedUserId) ?? null;

  useEffect(() => {
    if (!selectedUser) return;
    const sg: Record<string, SiteAccessGrant> = {};
    for (const g of selectedUser.site_access) {
      sg[g.site_id] = { ...g };
    }
    const dov: Record<string, DevicePermissionOverride> = {};
    for (const ov of selectedUser.device_overrides) {
      dov[ov.device_id] = { ...ov };
    }
    setSiteGrants(sg);
    setDeviceOverrides(dov);
    setResetPw('');
  }, [selectedUser?.id, users]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const created = await api.createUser({
        username: newUsername.trim(),
        display_name: newDisplay.trim() || newUsername.trim(),
        password: newPassword,
        is_owner: newIsOwner,
      });
      setNewUsername('');
      setNewDisplay('');
      setNewPassword('');
      setNewIsOwner(false);
      setCreating(false);
      await loadUsers(created.id);
      setNotice(`Created user '${created.username}'. Now grant site & device access below.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setSaving(false);
    }
  };

  const toggleSiteMembership = (siteId: string, enabled: boolean) => {
    setSiteGrants((prev) => {
      const next = { ...prev };
      if (!enabled) {
        delete next[siteId];
      } else {
        next[siteId] = { site_id: siteId, can_view: true, can_control: false, can_configure: false };
      }
      return next;
    });
  };

  const updateSiteGrant = (siteId: string, field: 'can_view' | 'can_control' | 'can_configure', val: boolean) => {
    setSiteGrants((prev) => {
      const cur = prev[siteId] ?? { site_id: siteId, can_view: true, can_control: false, can_configure: false };
      const next = { ...cur, [field]: val };
      if (field === 'can_configure' && val) {
        next.can_control = true;
        next.can_view = true;
      }
      if (field === 'can_control' && val) {
        next.can_view = true;
      }
      if (field === 'can_control' && !val) {
        next.can_configure = false;
      }
      if (field === 'can_view' && !val) {
        next.can_control = false;
        next.can_configure = false;
      }
      return { ...prev, [siteId]: next };
    });
  };

  const toggleDeviceOverride = (deviceId: string, siteId: string, custom: boolean) => {
    setDeviceOverrides((prev) => {
      const next = { ...prev };
      if (!custom) {
        delete next[deviceId];
      } else {
        const base = siteGrants[siteId] ?? { can_view: true, can_control: false, can_configure: false };
        next[deviceId] = {
          device_id: deviceId,
          can_view: base.can_view,
          can_control: base.can_control,
          can_configure: base.can_configure,
        };
      }
      return next;
    });
  };

  const updateDeviceOverride = (
    deviceId: string,
    field: 'can_view' | 'can_control' | 'can_configure',
    val: boolean,
  ) => {
    setDeviceOverrides((prev) => {
      const cur = prev[deviceId];
      if (!cur) return prev;
      const next = { ...cur, [field]: val };
      if (field === 'can_configure' && val) {
        next.can_control = true;
        next.can_view = true;
      }
      if (field === 'can_control' && val) {
        next.can_view = true;
      }
      if (field === 'can_control' && !val) {
        next.can_configure = false;
      }
      if (field === 'can_view' && !val) {
        next.can_control = false;
        next.can_configure = false;
      }
      return { ...prev, [deviceId]: next };
    });
  };

  const handleSavePermissions = async () => {
    if (!selectedUser) return;
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      // Only keep device overrides belonging to sites the user has access to
      const validSiteIds = new Set(Object.keys(siteGrants));
      const allowedDeviceIds = new Set(
        devices.filter((d) => validSiteIds.has(d.site_id)).map((d) => d.id),
      );
      const filteredOverrides = Object.values(deviceOverrides).filter((ov) =>
        allowedDeviceIds.has(ov.device_id),
      );

      await api.setUserPermissions(selectedUser.id, {
        site_access: Object.values(siteGrants),
        device_overrides: filteredOverrides,
      });
      await loadUsers(selectedUser.id);
      setNotice(`Saved site and device permissions for '${selectedUser.display_name}'.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save permissions');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAccountFlag = async (patch: { disabled?: boolean; is_owner?: boolean; password?: string }) => {
    if (!selectedUser) return;
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await api.updateUser(selectedUser.id, patch);
      setResetPw('');
      await loadUsers(selectedUser.id);
      setNotice(`Updated account '${selectedUser.username}'.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!selectedUser) return;
    if (!window.confirm(`Permanently delete user '${selectedUser.username}'?`)) return;
    setError(null);
    try {
      await api.deleteUser(selectedUser.id);
      await loadUsers();
      setNotice(`Deleted user '${selectedUser.username}'.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user');
    }
  };

  const toggleExpand = (siteId: string) => {
    setExpandedSites((prev) => {
      const next = new Set(prev);
      if (next.has(siteId)) next.delete(siteId);
      else next.add(siteId);
      return next;
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Users size={17} color="var(--accent)" />
            User Accounts & Granular Permissions
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-split">
          {/* Left Users List */}
          <div className="modal-sidebar">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setCreating(true);
                setError(null);
                setNotice(null);
              }}
            >
              <UserPlus size={14} /> Add User
            </button>

            {loading ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: 8 }}>Loading users…</div>
            ) : (
              users.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className={`sidebar-item ${!creating && selectedUser?.id === u.id ? 'active' : ''}`}
                  onClick={() => {
                    setCreating(false);
                    setSelectedUserId(u.id);
                    setError(null);
                    setNotice(null);
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <strong style={{ fontSize: 13 }}>{u.display_name}</strong>
                    {u.is_owner && <span className="tag" style={{ fontSize: 9.5, color: 'var(--accent)' }}>Owner</span>}
                    {u.disabled && <span className="badge-required">Disabled</span>}
                  </div>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    @{u.username}
                    {!u.is_owner ? ` · ${u.site_access.length} site${u.site_access.length === 1 ? '' : 's'}` : ' · All sites'}
                  </span>
                </button>
              ))
            )}
          </div>

          {/* Right Pane */}
          <div className="modal-main">
            {error && <div className="callout error">{error}</div>}
            {notice && <div className="callout success">{notice}</div>}

            {creating ? (
              <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <h3 style={{ margin: 0, fontSize: 16 }}>Create New User</h3>
                <div className="form-grid">
                  <div className="field">
                    <label>Username</label>
                    <input
                      className="input"
                      value={newUsername}
                      onChange={(e) => setNewUsername(e.target.value)}
                      placeholder="e.g., john"
                      required
                      autoFocus
                    />
                  </div>
                  <div className="field">
                    <label>Display Name</label>
                    <input
                      className="input"
                      value={newDisplay}
                      onChange={(e) => setNewDisplay(e.target.value)}
                      placeholder="e.g., John"
                    />
                  </div>
                </div>
                <div className="field">
                  <label>Initial Password (min 6 characters)</label>
                  <input
                    type="password"
                    className="input"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                </div>
                <label className="perm-check" style={{ fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={newIsOwner}
                    onChange={(e) => setNewIsOwner(e.target.checked)}
                  />
                  <span>
                    <strong>Grant Server Owner privileges</strong> (full access to all sites, devices, and user admin)
                  </span>
                </label>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="btn" onClick={() => setCreating(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    <UserPlus size={14} /> {saving ? 'Creating…' : 'Create User'}
                  </button>
                </div>
              </form>
            ) : selectedUser ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16 }}>
                      {selectedUser.display_name}{' '}
                      <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 400 }}>
                        (@{selectedUser.username})
                      </span>
                    </h3>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                      Theme: <span className="mono">{selectedUser.theme_mode} / {selectedUser.theme_accent}</span>
                    </div>
                  </div>

                  {selectedUser.id !== currentUser.id && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleToggleAccountFlag({ is_owner: !selectedUser.is_owner })}
                        disabled={saving}
                      >
                        <Shield size={12} />
                        {selectedUser.is_owner ? 'Remove Owner' : 'Make Owner'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleToggleAccountFlag({ disabled: !selectedUser.disabled })}
                        disabled={saving}
                      >
                        {selectedUser.disabled ? 'Enable Account' : 'Disable'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={handleDeleteUser}
                        disabled={saving}
                      >
                        <Trash2 size={12} /> Delete
                      </button>
                    </div>
                  )}
                </div>

                {/* Reset Password inline */}
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="password"
                    className="input"
                    style={{ maxWidth: 260 }}
                    value={resetPw}
                    onChange={(e) => setResetPw(e.target.value)}
                    placeholder="New password to reset…"
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={saving || resetPw.length < 6}
                    onClick={() => handleToggleAccountFlag({ password: resetPw })}
                  >
                    <KeyRound size={12} /> Reset Password
                  </button>
                </div>

                {selectedUser.id === currentUser.id && (
                  <div className="comp-card" style={{ gap: 8 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <KeyRound size={13} color="var(--accent)" />
                      Personal API Keys (<code className="mono" style={{ fontSize: 11 }}>Authorization: Bearer mcuhive_ak_...</code>)
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 180 }}
                        value={newKeyName}
                        onChange={(e) => setNewKeyName(e.target.value)}
                        placeholder="Key label (e.g., Home Assistant / CI Script)"
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={newKeyName.trim().length < 2}
                        onClick={handleCreateApiKey}
                      >
                        <Plus size={12} /> Create Key
                      </button>
                    </div>
                    {createdKeySecret && (
                      <div className="callout success" style={{ fontSize: 11.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div>
                          <strong>Copy now (shown once):</strong>{' '}
                          <code className="mono" style={{ wordBreak: 'break-all' }}>{createdKeySecret}</code>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => navigator.clipboard.writeText(createdKeySecret)}
                        >
                          <Copy size={11} /> Copy
                        </button>
                      </div>
                    )}
                    {apiKeys.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {apiKeys.map((k) => (
                          <div
                            key={k.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              fontSize: 12,
                              padding: '5px 8px',
                              borderRadius: 6,
                              background: 'var(--bg-panel)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            <div>
                              <strong>{k.name}</strong>{' '}
                              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                {k.key_prefix}…
                              </span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              style={{ color: 'var(--rose)' }}
                              onClick={() => handleDeleteApiKey(k.id)}
                            >
                              <Trash2 size={12} /> Revoke
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {selectedUser.is_owner ? (
                  <div className="callout">
                    <strong>Server Owner:</strong> Automatically has full View, Setpoint Control,
                    and Hardware Configure permissions across every site and device.
                  </div>
                ) : (
                  <>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      Select which <strong>sites</strong> this user can access, choose their default
                      capabilities per site, and optionally expand any site to set{' '}
                      <strong>per-device overrides</strong>.
                    </div>

                    {sites.map((site) => {
                      const grant = siteGrants[site.id];
                      const hasAccess = Boolean(grant);
                      const siteDevices = devices.filter((d) => d.site_id === site.id);
                      const expanded = expandedSites.has(site.id);

                      return (
                        <div className="perm-card" key={site.id}>
                          <div className="perm-row">
                            <label className="perm-check" style={{ fontWeight: 700, fontSize: 13.5 }}>
                              <input
                                type="checkbox"
                                checked={hasAccess}
                                onChange={(e) => toggleSiteMembership(site.id, e.target.checked)}
                              />
                              <span>{site.name}</span>
                              <span className="tag mono" style={{ fontSize: 10 }}>
                                {siteDevices.length} MCU{siteDevices.length === 1 ? '' : 's'}
                              </span>
                            </label>

                            {hasAccess && (
                              <div className="perm-checks">
                                <label className="perm-check">
                                  <input
                                    type="checkbox"
                                    checked={grant.can_view}
                                    onChange={(e) => updateSiteGrant(site.id, 'can_view', e.target.checked)}
                                  />
                                  <span>View</span>
                                </label>
                                <label className="perm-check">
                                  <input
                                    type="checkbox"
                                    checked={grant.can_control}
                                    onChange={(e) => updateSiteGrant(site.id, 'can_control', e.target.checked)}
                                  />
                                  <span>Change Setpoints</span>
                                </label>
                                <label className="perm-check">
                                  <input
                                    type="checkbox"
                                    checked={grant.can_configure}
                                    onChange={(e) => updateSiteGrant(site.id, 'can_configure', e.target.checked)}
                                  />
                                  <span>Modify / Add Hardware</span>
                                </label>
                              </div>
                            )}
                          </div>

                          {hasAccess && siteDevices.length > 0 && (
                            <div>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ padding: '2px 6px', fontSize: 11.5 }}
                                onClick={() => toggleExpand(site.id)}
                              >
                                {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                Per-device overrides ({siteDevices.filter((d) => Boolean(deviceOverrides[d.id])).length} custom)
                              </button>

                              {expanded && (
                                <div className="perm-device-list">
                                  {siteDevices.map((dev) => {
                                    const ov = deviceOverrides[dev.id];
                                    const isCustom = Boolean(ov);
                                    return (
                                      <div className="perm-row" key={dev.id} style={{ fontSize: 12 }}>
                                        <div>
                                          <strong>{dev.name}</strong>{' '}
                                          <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                                            ({dev.room})
                                          </span>
                                        </div>

                                        <div className="perm-checks">
                                          <label className="perm-check" style={{ color: 'var(--text-secondary)' }}>
                                            <input
                                              type="checkbox"
                                              checked={isCustom}
                                              onChange={(e) =>
                                                toggleDeviceOverride(dev.id, site.id, e.target.checked)
                                              }
                                            />
                                            <span>Custom</span>
                                          </label>

                                          {isCustom ? (
                                            <>
                                              <label className="perm-check">
                                                <input
                                                  type="checkbox"
                                                  checked={ov.can_view}
                                                  onChange={(e) =>
                                                    updateDeviceOverride(dev.id, 'can_view', e.target.checked)
                                                  }
                                                />
                                                <span>View</span>
                                              </label>
                                              <label className="perm-check">
                                                <input
                                                  type="checkbox"
                                                  checked={ov.can_control}
                                                  onChange={(e) =>
                                                    updateDeviceOverride(dev.id, 'can_control', e.target.checked)
                                                  }
                                                />
                                                <span>Setpoints</span>
                                              </label>
                                              <label className="perm-check">
                                                <input
                                                  type="checkbox"
                                                  checked={ov.can_configure}
                                                  onChange={(e) =>
                                                    updateDeviceOverride(dev.id, 'can_configure', e.target.checked)
                                                  }
                                                />
                                                <span>Hardware</span>
                                              </label>
                                            </>
                                          ) : (
                                            <span className="tag" style={{ fontSize: 10.5 }}>
                                              Inherits site defaults
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={handleSavePermissions}
                        disabled={saving}
                      >
                        <Save size={14} />
                        {saving ? 'Saving…' : 'Save User Permissions'}
                      </button>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div style={{ color: 'var(--text-muted)' }}>Select or create a user.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
