import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  AlertEvent,
  AlertRule,
  AuditLogEntry,
  Device,
  NotificationChannel,
} from '../types';
import { api } from '../api';

interface AlertsAuditViewProps {
  siteId: string;
  siteName: string;
  devices: Device[];
  alerts: AlertEvent[];
  alertRules: AlertRule[];
  channels: NotificationChannel[];
  auditLogs: AuditLogEntry[];
  auditCategory: string;
  onChangeAuditCategory: (cat: string) => void;
  canControl: boolean;
  canConfigure: boolean;
  onRefresh: () => void;
}

const AUDIT_CATS = ['all', 'setpoint', 'hardware', 'automation', 'alert', 'safety', 'ota', 'device'];

export const AlertsAuditView: React.FC<AlertsAuditViewProps> = ({
  siteId,
  siteName,
  devices,
  alerts,
  alertRules,
  channels,
  auditLogs,
  auditCategory,
  onChangeAuditCategory,
  canControl,
  canConfigure,
  onRefresh,
}) => {
  const [subTab, setSubTab] = useState<'alerts' | 'rules' | 'audit'>('alerts');

  // New Alert Rule state
  const [ruleName, setRuleName] = useState('');
  const [condType, setCondType] = useState<'sensor_high' | 'sensor_low' | 'cycle_complete' | 'device_offline' | 'watchdog_reboot'>('sensor_high');
  const [ruleDevId, setRuleDevId] = useState('');
  const [ruleCompId, setRuleCompId] = useState('');
  const [ruleThreshold, setRuleThreshold] = useState('85');
  const [activeThreshold, setActiveThreshold] = useState('5');
  const [minActiveS, setMinActiveS] = useState(30);
  const [ruleSeverity, setRuleSeverity] = useState<'info' | 'warning' | 'critical'>('warning');
  const [ruleCooldown, setRuleCooldown] = useState(300);

  // New Channel state
  const [chanName, setChanName] = useState('');
  const [chanType, setChanType] = useState<'webhook' | 'discord' | 'ntfy' | 'email_smtp'>('discord');
  const [chanUrl, setChanUrl] = useState('');
  const [chanSecret, setChanSecret] = useState('');
  const [chanEmailTo, setChanEmailTo] = useState('');
  const [chanEmailFrom, setChanEmailFrom] = useState('mcuhive@localhost');

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testingChanId, setTestingChanId] = useState<string | null>(null);

  const openAlertsCount = alerts.filter((a) => !a.acknowledged).length;
  const selectedRuleDevice = devices.find((d) => d.id === ruleDevId);

  const handleAck = async (id: number) => {
    try {
      await api.ackAlert(id);
      onRefresh();
    } catch {
      // ignore
    }
  };

  const handleAckAll = async () => {
    try {
      await api.ackAllSiteAlerts(siteId);
      onRefresh();
    } catch {
      // ignore
    }
  };

  const handleAddAlertRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!ruleName.trim()) {
      setErrorMsg('Enter an alert rule name.');
      return;
    }
    try {
      const needsSensor = condType === 'sensor_high' || condType === 'sensor_low' || condType === 'cycle_complete';
      await api.createAlertRule(siteId, {
        name: ruleName.trim(),
        enabled: true,
        condition_type: condType,
        device_id: ruleDevId || null,
        component_id: needsSensor ? ruleCompId || null : null,
        threshold: needsSensor ? Number(ruleThreshold) : null,
        active_threshold: condType === 'cycle_complete' ? Number(activeThreshold) : null,
        min_active_s: condType === 'cycle_complete' ? minActiveS : 30,
        severity: ruleSeverity,
        cooldown_s: ruleCooldown,
      });
      setRuleName('');
      setStatusMsg('Alert rule created.');
      onRefresh();
    } catch (ex) {
      setErrorMsg(ex instanceof Error ? ex.message : 'Failed to add alert rule');
    }
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!chanName.trim() || !chanUrl.trim()) {
      setErrorMsg('Channel name and URL / SMTP host are required.');
      return;
    }
    try {
      await api.createChannel(siteId, {
        name: chanName.trim(),
        channel_type: chanType,
        enabled: true,
        target_url: chanUrl.trim(),
        auth_secret: chanSecret.trim() || undefined,
        email_to: chanType === 'email_smtp' ? chanEmailTo.trim() : undefined,
        email_from: chanType === 'email_smtp' ? chanEmailFrom.trim() : undefined,
      });
      setChanName('');
      setChanUrl('');
      setChanSecret('');
      setStatusMsg('Notification channel saved.');
      onRefresh();
    } catch (ex) {
      setErrorMsg(ex instanceof Error ? ex.message : 'Failed to create channel');
    }
  };

  const handleTestChannel = async (id: string) => {
    setTestingChanId(id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.testChannel(id);
      setStatusMsg(res.detail || 'Test notification delivered!');
    } catch (ex) {
      setErrorMsg(ex instanceof Error ? ex.message : 'Test delivery failed');
    } finally {
      setTestingChanId(null);
    }
  };

  const sevColor = (sev: string) =>
    sev === 'critical'
      ? 'var(--rose)'
      : sev === 'warning'
      ? 'var(--amber-text)'
      : 'var(--accent-text)';

  return (
    <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={20} style={{ color: 'var(--accent-text)' }} />
            Alerts, Notifications & Audit Log — {siteName}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            Monitor offline &amp; high-temperature alerts, configure Discord / ntfy / Webhook / SMTP
            channels, and review full fleet audit history.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className={`btn btn-sm ${subTab === 'alerts' ? 'btn-primary' : ''}`}
            onClick={() => setSubTab('alerts')}
          >
            <AlertTriangle size={13} /> Alerts ({openAlertsCount} open)
          </button>
          <button
            className={`btn btn-sm ${subTab === 'rules' ? 'btn-primary' : ''}`}
            onClick={() => setSubTab('rules')}
          >
            <Bell size={13} /> Rules &amp; Channels ({alertRules.length}/{channels.length})
          </button>
          <button
            className={`btn btn-sm ${subTab === 'audit' ? 'btn-primary' : ''}`}
            onClick={() => setSubTab('audit')}
          >
            <ClipboardList size={13} /> Audit Log ({auditLogs.length})
          </button>
        </div>
      </div>

      {statusMsg && <div className="alert-banner success" style={{ marginBottom: 12 }}>{statusMsg}</div>}
      {errorMsg && <div className="alert-banner error" style={{ marginBottom: 12 }}>{errorMsg}</div>}

      {/* SUBTAB 1: ACTIVE & RECENT ALERTS */}
      {subTab === 'alerts' && (
        <div className="card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>Recent Alert Events</h3>
            {canControl && openAlertsCount > 0 && (
              <button className="btn btn-sm btn-emerald" onClick={handleAckAll}>
                <CheckCheck size={13} /> Acknowledge All ({openAlertsCount})
              </button>
            )}
          </div>
          {alerts.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
              No alerts recorded for {siteName}. All systems nominal.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {alerts.map((a) => (
                <div
                  key={a.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 9,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border)',
                    borderLeft: `3px solid ${sevColor(a.severity)}`,
                    opacity: a.acknowledged ? 0.65 : 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13.5 }}>
                      <span style={{ color: sevColor(a.severity), textTransform: 'uppercase', fontSize: 11 }}>
                        [{a.severity}]
                      </span>
                      <span>{a.title}</span>
                      {a.acknowledged && (
                        <span className="tag" style={{ fontSize: 10.5 }}>
                          Acked by {a.acknowledged_by ?? 'user'}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                      {a.message}
                    </div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                      {new Date(a.created_at).toLocaleString()}
                      {a.device_id ? ` • Device: ${a.device_id}` : ''}
                    </div>
                  </div>
                  {canControl && !a.acknowledged && (
                    <button className="btn btn-sm" onClick={() => handleAck(a.id)}>
                      <CheckCircle2 size={13} /> Ack
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: ALERT RULES & NOTIFICATION CHANNELS */}
      {subTab === 'rules' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16 }}>
          {/* Alert Rules Column */}
          <div className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>Alert Trigger Rules</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {alertRules.map((r) => (
                <div
                  key={r.id}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 8,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>
                      {r.name}{' '}
                      <span className="tag" style={{ fontSize: 10, color: sevColor(r.severity) }}>
                        {r.severity}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                      {r.condition_type === 'cycle_complete'
                        ? `cycle_complete (active ≥ ${r.active_threshold ?? '?'} → done ≤ ${r.threshold ?? '?'}, ≥${r.min_active_s ?? 30}s)`
                        : `${r.condition_type}${r.threshold != null ? ` (${r.threshold})` : ''}`}{' '}
                      • {r.device_id ?? 'All devices'} • cooldown {r.cooldown_s}s
                    </div>
                  </div>
                  {canConfigure && (
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={async () => {
                        await api.deleteAlertRule(r.id);
                        onRefresh();
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {canConfigure && (
              <form
                onSubmit={handleAddAlertRule}
                style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>Add Alert Rule</div>
                <div className="field">
                  <label>Rule Name</label>
                  <input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="e.g. Garage Overheat Warning" />
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>Condition</label>
                    <select
                      value={condType}
                      onChange={(e) => {
                        const next = e.target.value as typeof condType;
                        setCondType(next);
                        if (next === 'cycle_complete') {
                          setRuleThreshold('2');
                          setActiveThreshold('5');
                          setMinActiveS(30);
                          setRuleSeverity('info');
                        }
                      }}
                    >
                      <option value="sensor_high">Sensor Above Threshold</option>
                      <option value="sensor_low">Sensor Below Threshold</option>
                      <option value="cycle_complete">Appliance Cycle Finished (Active → Idle)</option>
                      <option value="device_offline">Device Offline</option>
                      <option value="watchdog_reboot">Watchdog Reboot</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Severity</label>
                    <select value={ruleSeverity} onChange={(e) => setRuleSeverity(e.target.value as typeof ruleSeverity)}>
                      <option value="info">Info</option>
                      <option value="warning">Warning</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>Device Scope</label>
                    <select value={ruleDevId} onChange={(e) => { setRuleDevId(e.target.value); setRuleCompId(''); }}>
                      <option value="">Any device in site</option>
                      {devices.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  </div>
                  {(condType === 'sensor_high' || condType === 'sensor_low' || condType === 'cycle_complete') && (
                    <div className="field">
                      <label>Sensor Component</label>
                      <select value={ruleCompId} onChange={(e) => setRuleCompId(e.target.value)}>
                        <option value="">Any sensor</option>
                        {(selectedRuleDevice?.components ?? []).map((c) => (
                          <option key={c.id} value={c.id}>{c.name} ({c.config.unit})</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                {condType === 'cycle_complete' && (
                  <div className="callout" style={{ fontSize: 11.5, padding: '7px 10px' }}>
                    <strong>Coffee / Laundry Cycle Detection:</strong> Fires once after the sensor stays above{' '}
                    <strong>Active Threshold</strong> for at least <strong>Min Active</strong> seconds and then drops
                    back to or below <strong>Done Threshold</strong> (e.g., Coffee Maker 5 A brew → 2 A keep-warm).
                  </div>
                )}
                <div className="form-grid-2">
                  {condType === 'cycle_complete' && (
                    <>
                      <div className="field">
                        <label>Active Running Above (e.g. 5 A)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={activeThreshold}
                          onChange={(e) => setActiveThreshold(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>Idle / Done Below (e.g. 2 A)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={ruleThreshold}
                          onChange={(e) => setRuleThreshold(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label>Min Active Duration (sec)</label>
                        <input
                          type="number"
                          min={5}
                          value={minActiveS}
                          onChange={(e) => setMinActiveS(Number(e.target.value))}
                        />
                      </div>
                    </>
                  )}
                  {(condType === 'sensor_high' || condType === 'sensor_low') && (
                    <div className="field">
                      <label>Threshold</label>
                      <input type="number" step="0.5" value={ruleThreshold} onChange={(e) => setRuleThreshold(e.target.value)} />
                    </div>
                  )}
                  <div className="field">
                    <label>Cooldown (sec)</label>
                    <input type="number" min={0} value={ruleCooldown} onChange={(e) => setRuleCooldown(Number(e.target.value))} />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                  <Plus size={13} /> Create Alert Rule
                </button>
              </form>
            )}
          </div>

          {/* Notification Channels Column */}
          <div className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>Notification Channels</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {channels.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  No external channels configured yet (in-app alerts are always active).
                </div>
              ) : (
                channels.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      padding: '9px 11px',
                      borderRadius: 8,
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {c.name} <span className="tag" style={{ fontSize: 10 }}>{c.channel_type}</span>
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.target_url}
                        {c.email_to ? ` → ${c.email_to}` : ''}
                      </div>
                    </div>
                    {canConfigure && (
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        <button
                          className="btn btn-sm"
                          disabled={testingChanId === c.id}
                          onClick={() => handleTestChannel(c.id)}
                        >
                          <Send size={12} /> {testingChanId === c.id ? 'Sending…' : 'Test'}
                        </button>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={async () => {
                            await api.deleteChannel(c.id);
                            onRefresh();
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {canConfigure && (
              <form
                onSubmit={handleAddChannel}
                style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>Add Notification Channel</div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>Channel Name</label>
                    <input value={chanName} onChange={(e) => setChanName(e.target.value)} placeholder="e.g. Ops Discord" />
                  </div>
                  <div className="field">
                    <label>Provider Type</label>
                    <select value={chanType} onChange={(e) => setChanType(e.target.value as typeof chanType)}>
                      <option value="discord">Discord Webhook</option>
                      <option value="ntfy">ntfy Push</option>
                      <option value="webhook">Generic JSON Webhook</option>
                      <option value="email_smtp">Email (SMTP Relay)</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>{chanType === 'email_smtp' ? 'SMTP Host:Port' : 'Endpoint URL'}</label>
                  <input
                    value={chanUrl}
                    onChange={(e) => setChanUrl(e.target.value)}
                    placeholder={
                      chanType === 'discord'
                        ? 'https://discord.com/api/webhooks/...'
                        : chanType === 'ntfy'
                        ? 'https://ntfy.sh/my-mcuhive-alerts'
                        : chanType === 'email_smtp'
                        ? '192.168.1.10:25'
                        : 'https://example.com/webhook'
                    }
                  />
                </div>
                {chanType === 'email_smtp' ? (
                  <div className="form-grid-2">
                    <div className="field">
                      <label>Recipient Email (To)</label>
                      <input value={chanEmailTo} onChange={(e) => setChanEmailTo(e.target.value)} placeholder="admin@home.local" />
                    </div>
                    <div className="field">
                      <label>Sender Email (From)</label>
                      <input value={chanEmailFrom} onChange={(e) => setChanEmailFrom(e.target.value)} />
                    </div>
                  </div>
                ) : (
                  <div className="field">
                    <label>Optional Bearer Token / Auth Secret (encrypted at rest)</label>
                    <input type="password" value={chanSecret} onChange={(e) => setChanSecret(e.target.value)} placeholder="Optional" />
                  </div>
                )}
                <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                  <Plus size={13} /> Save Channel
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 3: EVENT & AUDIT LOG */}
      {subTab === 'audit' && (
        <div className="card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>Event &amp; Audit History</h3>
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              {AUDIT_CATS.map((cat) => (
                <button
                  key={cat}
                  className={`btn btn-sm ${auditCategory === cat ? 'btn-primary' : ''}`}
                  onClick={() => onChangeAuditCategory(cat)}
                  style={{ textTransform: 'capitalize' }}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {auditLogs.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
              No audit log entries match this filter yet.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                    <th style={{ padding: '7px 8px' }}>Time</th>
                    <th style={{ padding: '7px 8px' }}>Actor</th>
                    <th style={{ padding: '7px 8px' }}>Category</th>
                    <th style={{ padding: '7px 8px' }}>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((entry) => (
                    <tr key={entry.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="mono" style={{ padding: '7px 8px', whiteSpace: 'nowrap', fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {new Date(entry.created_at).toLocaleTimeString()}
                      </td>
                      <td className="mono" style={{ padding: '7px 8px', whiteSpace: 'nowrap', fontWeight: 600 }}>
                        {entry.actor_name}
                      </td>
                      <td style={{ padding: '7px 8px', whiteSpace: 'nowrap' }}>
                        <span className="tag" style={{ fontSize: 10.5, textTransform: 'uppercase' }}>
                          {entry.category}
                        </span>
                      </td>
                      <td style={{ padding: '7px 8px' }}>{entry.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
