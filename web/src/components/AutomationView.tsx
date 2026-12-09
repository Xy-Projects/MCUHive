import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  GitBranch,
  Plus,
  Power,
  Sliders,
  Trash2,
  Zap,
} from 'lucide-react';
import type { AutomationRule, Device } from '../types';
import { api } from '../api';

interface AutomationViewProps {
  siteId: string;
  siteName: string;
  devices: Device[];
  rules: AutomationRule[];
  canConfigure: boolean;
  onRefresh: () => void;
}

function evalCurveLocal(x: number, points: [number, number][]): number {
  if (!points.length) return 0;
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  if (x <= sorted[0][0]) return sorted[0][1];
  const last = sorted[sorted.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i < sorted.length - 1; i++) {
    const [x0, y0] = sorted[i];
    const [x1, y1] = sorted[i + 1];
    if (x >= x0 && x <= x1) {
      if (Math.abs(x1 - x0) < 1e-6) return y1;
      return Math.round((y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)) * 10) / 10;
    }
  }
  return last[1];
}

export const AutomationView: React.FC<AutomationViewProps> = ({
  siteId,
  siteName,
  devices,
  rules,
  canConfigure,
  onRefresh,
}) => {
  const sensorChoices = useMemo(
    () =>
      devices.flatMap((d) =>
        d.components
          .filter(
            (c) =>
              c.kind === 'temperature_sensor' ||
              c.kind === 'analog_sensor' ||
              c.kind === 'digital_input',
          )
          .map((c) => ({ device: d, comp: c })),
      ),
    [devices],
  );

  const actuatorChoices = useMemo(
    () =>
      devices.flatMap((d) =>
        d.components
          .filter(
            (c) =>
              c.kind === 'fan_controller' ||
              c.kind === 'pwm_output' ||
              c.kind === 'relay_switch' ||
              c.kind === 'status_led',
          )
          .map((c) => ({ device: d, comp: c })),
      ),
    [devices],
  );

  const [showBuilder, setShowBuilder] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [ruleType, setRuleType] = useState<'curve' | 'threshold'>('curve');
  const [sourceKey, setSourceKey] = useState<string>('');
  const [targetKey, setTargetKey] = useState<string>('');
  const [curvePoints, setCurvePoints] = useState<[number, number][]>([
    [70, 20],
    [78, 60],
    [85, 100],
  ]);
  const [testInput, setTestInput] = useState(76);
  const [operator, setOperator] = useState<'gt' | 'gte' | 'lt' | 'lte'>('gt');
  const [threshold, setThreshold] = useState(82);
  const [hysteresis, setHysteresis] = useState(2);
  const [actionValue, setActionValue] = useState(100);
  const [resetValue, setResetValue] = useState<string>('20');
  const [minDelta, setMinDelta] = useState(2);
  const [cooldownS, setCooldownS] = useState(5);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const effectiveSource =
    sourceKey ||
    (sensorChoices[0] ? `${sensorChoices[0].device.id}::${sensorChoices[0].comp.id}` : '');
  const effectiveTarget =
    targetKey ||
    (actuatorChoices[0] ? `${actuatorChoices[0].device.id}::${actuatorChoices[0].comp.id}` : '');

  const srcMeta = sensorChoices.find(
    (s) => `${s.device.id}::${s.comp.id}` === effectiveSource,
  );
  const tgtMeta = actuatorChoices.find(
    (t) => `${t.device.id}::${t.comp.id}` === effectiveTarget,
  );

  const sortedCurve = useMemo(
    () => [...curvePoints].sort((a, b) => a[0] - b[0]),
    [curvePoints],
  );

  const curveBounds = useMemo(() => {
    const xs = sortedCurve.map((p) => p[0]);
    const ys = sortedCurve.map((p) => p[1]);
    const minX = Math.min(...(xs.length ? xs : [60])) - 5;
    const maxX = Math.max(...(xs.length ? xs : [95])) + 5;
    const minY = Math.min(0, ...(ys.length ? ys : [0]));
    const maxY = Math.max(100, ...(ys.length ? ys : [100]));
    return { minX, maxX, minY, maxY };
  }, [sortedCurve]);

  const previewOut = evalCurveLocal(testInput, sortedCurve);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!name.trim()) {
      setErr('Rule name is required.');
      return;
    }
    if (!effectiveSource || !effectiveTarget) {
      setErr('Select both a source sensor and target actuator.');
      return;
    }
    const [srcDevId, srcCompId] = effectiveSource.split('::');
    const [tgtDevId, tgtCompId] = effectiveTarget.split('::');
    setSaving(true);
    try {
      await api.createSiteRule(siteId, {
        name: name.trim(),
        description: description.trim(),
        enabled: true,
        rule_type: ruleType,
        source_device_id: srcDevId,
        source_component_id: srcCompId,
        target_device_id: tgtDevId,
        target_component_id: tgtCompId,
        curve_points: sortedCurve,
        operator,
        threshold,
        hysteresis,
        action_value: actionValue,
        reset_value: resetValue.trim() === '' ? null : Number(resetValue),
        min_delta: minDelta,
        cooldown_s: cooldownS,
      });
      setName('');
      setDescription('');
      setShowBuilder(false);
      onRefresh();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Failed to create rule');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (rule: AutomationRule) => {
    try {
      await api.updateRule(rule.id, {
        name: rule.name,
        description: rule.description,
        enabled: !rule.enabled,
        rule_type: rule.rule_type,
        source_device_id: rule.source_device_id,
        source_component_id: rule.source_component_id,
        target_device_id: rule.target_device_id,
        target_component_id: rule.target_component_id,
        curve_points: rule.curve_points,
        operator: rule.operator,
        threshold: rule.threshold,
        hysteresis: rule.hysteresis,
        action_value: rule.action_value,
        reset_value: rule.reset_value ?? null,
        min_delta: rule.min_delta,
        cooldown_s: rule.cooldown_s,
      });
      onRefresh();
    } catch {
      // ignore
    }
  };

  const handleDelete = async (ruleId: string) => {
    try {
      await api.deleteRule(ruleId);
      onRefresh();
    } catch {
      // ignore
    }
  };

  const deviceLabel = (devId: string, compId: string) => {
    const dev = devices.find((d) => d.id === devId);
    const comp = dev?.components.find((c) => c.id === compId);
    return {
      devName: dev?.name ?? devId,
      compName: comp?.name ?? compId,
      unit: comp?.config.unit ?? '',
    };
  };

  // SVG coordinates helper for visual fan curve preview
  const svgW = 420;
  const svgH = 160;
  const padL = 36;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const toSvgX = (x: number) =>
    padL +
    ((x - curveBounds.minX) / Math.max(1, curveBounds.maxX - curveBounds.minX)) *
      (svgW - padL - padR);
  const toSvgY = (y: number) =>
    svgH -
    padB -
    ((y - curveBounds.minY) / Math.max(1, curveBounds.maxY - curveBounds.minY)) *
      (svgH - padT - padB);

  const curvePath = useMemo(() => {
    if (!sortedCurve.length) return '';
    const extended: [number, number][] = [
      [curveBounds.minX, sortedCurve[0][1]],
      ...sortedCurve,
      [curveBounds.maxX, sortedCurve[sortedCurve.length - 1][1]],
    ];
    return extended
      .map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${toSvgX(x).toFixed(1)} ${toSvgY(y).toFixed(1)}`)
      .join(' ');
  }, [sortedCurve, curveBounds]);

  return (
    <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 16,
        }}
      >
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitBranch size={20} style={{ color: 'var(--accent-text)' }} />
            Closed-Loop Automation & Rules — {siteName}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            Map sensor readbacks to PWM fan curves or threshold triggers — even across different
            Raspberry Pi nodes at this site.
          </p>
        </div>
        {canConfigure && (
          <button
            className="btn btn-primary"
            onClick={() => setShowBuilder((s) => !s)}
          >
            <Plus size={14} />
            {showBuilder ? 'Close Builder' : 'New Automation Rule'}
          </button>
        )}
      </div>

      {/* Visual Rule Builder */}
      {showBuilder && canConfigure && (
        <form className="card" style={{ marginBottom: 18, padding: 16 }} onSubmit={handleCreate}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sliders size={15} /> Visual Rule Builder
            </h3>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${ruleType === 'curve' ? 'btn-primary' : ''}`}
                onClick={() => setRuleType('curve')}
              >
                <Activity size={13} /> Closed-Loop Curve
              </button>
              <button
                type="button"
                className={`btn btn-sm ${ruleType === 'threshold' ? 'btn-primary' : ''}`}
                onClick={() => setRuleType('threshold')}
              >
                <Zap size={13} /> Threshold Trigger
              </button>
            </div>
          </div>

          {err && <div className="alert-banner error" style={{ marginBottom: 10 }}>{err}</div>}

          <div className="form-grid-2" style={{ marginBottom: 12 }}>
            <div className="field">
              <label>Rule Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Garage Temp -> Office Rack Exhaust"
              />
            </div>
            <div className="field">
              <label>Description</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional note explaining this rule"
              />
            </div>
          </div>

          <div className="form-grid-2" style={{ marginBottom: 14 }}>
            <div className="field">
              <label>Source Sensor (Trigger Input)</label>
              <select
                value={effectiveSource}
                onChange={(e) => setSourceKey(e.target.value)}
              >
                {sensorChoices.map(({ device, comp }) => (
                  <option key={`${device.id}::${comp.id}`} value={`${device.id}::${comp.id}`}>
                    {device.name} — {comp.name} ({comp.config.unit})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Target Actuator (Same or Different Pi)</label>
              <select
                value={effectiveTarget}
                onChange={(e) => setTargetKey(e.target.value)}
              >
                {actuatorChoices.map(({ device, comp }) => (
                  <option key={`${device.id}::${comp.id}`} value={`${device.id}::${comp.id}`}>
                    {device.name} — {comp.name} ({comp.config.unit || comp.kind})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {ruleType === 'curve' ? (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(260px, 1.1fr) minmax(240px, 1fr)',
                gap: 16,
                background: 'var(--bg-elevated)',
                padding: 14,
                borderRadius: 10,
                border: '1px solid var(--border)',
                marginBottom: 14,
              }}
            >
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
                  Response Curve Preview ({srcMeta?.comp.config.unit ?? 'input'} →{' '}
                  {tgtMeta?.comp.config.unit ?? '%'})
                </div>
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  style={{ width: '100%', height: 165, background: 'var(--bg-canvas)', borderRadius: 8, border: '1px solid var(--border)' }}
                >
                  {[0, 25, 50, 75, 100].map((y) => (
                    <g key={y}>
                      <line
                        x1={padL}
                        x2={svgW - padR}
                        y1={toSvgY(y)}
                        y2={toSvgY(y)}
                        stroke="var(--border)"
                        strokeDasharray="3 3"
                      />
                      <text x={padL - 5} y={toSvgY(y) + 3} fontSize="9" fill="var(--text-muted)" textAnchor="end">
                        {y}
                      </text>
                    </g>
                  ))}
                  <path d={curvePath} fill="none" stroke="var(--accent)" strokeWidth={2.4} />
                  {sortedCurve.map(([x, y], idx) => (
                    <g key={idx}>
                      <circle cx={toSvgX(x)} cy={toSvgY(y)} r={4.5} fill="var(--accent)" stroke="var(--bg-card)" strokeWidth={1.5} />
                      <text x={toSvgX(x)} y={svgH - 8} fontSize="9" fill="var(--text-secondary)" textAnchor="middle">
                        {x}
                      </text>
                    </g>
                  ))}
                  {/* Live test cursor */}
                  <circle
                    cx={toSvgX(testInput)}
                    cy={toSvgY(previewOut)}
                    r={5.5}
                    fill="var(--emerald)"
                    stroke="#fff"
                    strokeWidth={1.5}
                  />
                </svg>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Test Input:</span>
                  <input
                    type="range"
                    min={Math.floor(curveBounds.minX)}
                    max={Math.ceil(curveBounds.maxX)}
                    step={0.5}
                    value={testInput}
                    onChange={(e) => setTestInput(Number(e.target.value))}
                    style={{ flex: 1 }}
                  />
                  <span className="mono tag" style={{ fontSize: 11.5 }}>
                    {testInput}{srcMeta?.comp.config.unit ?? ''} → <strong>{previewOut}{tgtMeta?.comp.config.unit ?? '%'}</strong>
                  </span>
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>Curve Points (Input → Output)</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const last = sortedCurve[sortedCurve.length - 1] ?? [75, 50];
                      setCurvePoints((prev) => [...prev, [last[0] + 5, Math.min(100, last[1] + 20)]]);
                    }}
                  >
                    <Plus size={12} /> Point
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {curvePoints.map(([x, y], idx) => (
                    <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="number"
                        step="0.5"
                        value={x}
                        onChange={(e) =>
                          setCurvePoints((prev) =>
                            prev.map((p, i) => (i === idx ? [Number(e.target.value), p[1]] : p)),
                          )
                        }
                        style={{ width: 82 }}
                      />
                      <ArrowRight size={13} style={{ color: 'var(--text-muted)' }} />
                      <input
                        type="number"
                        step="1"
                        value={y}
                        onChange={(e) =>
                          setCurvePoints((prev) =>
                            prev.map((p, i) => (i === idx ? [p[0], Number(e.target.value)] : p)),
                          )
                        }
                        style={{ width: 82 }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={curvePoints.length <= 2}
                        onClick={() => setCurvePoints((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="form-grid-2" style={{ marginTop: 10 }}>
                  <div className="field">
                    <label>Min Output Delta</label>
                    <input type="number" step="0.5" value={minDelta} onChange={(e) => setMinDelta(Number(e.target.value))} />
                  </div>
                  <div className="field">
                    <label>Cooldown (sec)</label>
                    <input type="number" min={0} value={cooldownS} onChange={(e) => setCooldownS(Number(e.target.value))} />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              className="form-grid-2"
              style={{
                background: 'var(--bg-elevated)',
                padding: 14,
                borderRadius: 10,
                border: '1px solid var(--border)',
                marginBottom: 14,
              }}
            >
              <div className="field">
                <label>Condition</label>
                <select value={operator} onChange={(e) => setOperator(e.target.value as 'gt' | 'gte' | 'lt' | 'lte')}>
                  <option value="gt">Greater than (&gt;)</option>
                  <option value="gte">Greater or equal (&gt;=)</option>
                  <option value="lt">Less than (&lt;)</option>
                  <option value="lte">Less or equal (&lt;=)</option>
                </select>
              </div>
              <div className="field">
                <label>Threshold ({srcMeta?.comp.config.unit ?? ''})</label>
                <input type="number" step="0.5" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
              </div>
              <div className="field">
                <label>Hysteresis Deadband</label>
                <input type="number" step="0.5" value={hysteresis} onChange={(e) => setHysteresis(Number(e.target.value))} />
              </div>
              <div className="field">
                <label>Triggered Output ({tgtMeta?.comp.config.unit ?? ''})</label>
                <input type="number" step="1" value={actionValue} onChange={(e) => setActionValue(Number(e.target.value))} />
              </div>
              <div className="field">
                <label>Reset Output When Cleared (blank = keep)</label>
                <input value={resetValue} onChange={(e) => setResetValue(e.target.value)} placeholder="e.g. 0 or 20" />
              </div>
              <div className="field">
                <label>Cooldown (sec)</label>
                <input type="number" min={0} value={cooldownS} onChange={(e) => setCooldownS(Number(e.target.value))} />
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setShowBuilder(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Automation Rule'}
            </button>
          </div>
        </form>
      )}

      {/* Existing Rules Grid */}
      {rules.length === 0 ? (
        <div className="card" style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
          No automation rules configured for <strong>{siteName}</strong> yet.
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 14 }}>
          {rules.map((r) => {
            const src = deviceLabel(r.source_device_id, r.source_component_id);
            const tgt = deviceLabel(r.target_device_id, r.target_component_id);
            const isCrossDevice = r.source_device_id !== r.target_device_id;
            return (
              <div
                key={r.id}
                className="card"
                style={{
                  padding: 15,
                  opacity: r.enabled ? 1 : 0.65,
                  borderLeft: `3px solid ${r.enabled ? 'var(--accent)' : 'var(--border)'}`,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                      {r.name}
                      <span className="tag" style={{ fontSize: 10.5 }}>
                        {r.rule_type === 'curve' ? 'CURVE' : 'THRESHOLD'}
                      </span>
                      {isCrossDevice && (
                        <span className="tag" style={{ fontSize: 10.5, color: 'var(--accent-text)' }}>
                          CROSS-PI
                        </span>
                      )}
                    </div>
                    {r.description && (
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                        {r.description}
                      </div>
                    )}
                  </div>
                  {canConfigure && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className={`btn btn-sm ${r.enabled ? 'btn-emerald' : ''}`}
                        onClick={() => handleToggle(r)}
                        title={r.enabled ? 'Disable rule' : 'Enable rule'}
                      >
                        <Power size={12} /> {r.enabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() => handleDelete(r.id)}
                        title="Delete rule"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                </div>

                <div
                  style={{
                    marginTop: 12,
                    padding: '9px 11px',
                    borderRadius: 8,
                    background: 'var(--bg-elevated)',
                    fontSize: 12.5,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span>
                    <strong>{src.devName}</strong> · {src.compName}
                  </span>
                  <ArrowRight size={13} style={{ color: 'var(--accent-text)' }} />
                  <span>
                    <strong>{tgt.devName}</strong> · {tgt.compName}
                  </span>
                </div>

                <div className="mono" style={{ marginTop: 10, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  {r.rule_type === 'curve' ? (
                    <span>
                      Curve:{' '}
                      {r.curve_points
                        .map(([x, y]) => `${x}${src.unit}→${y}${tgt.unit}`)
                        .join('  •  ')}
                    </span>
                  ) : (
                    <span>
                      If {r.operator} {r.threshold}
                      {src.unit} (±{r.hysteresis}) → {r.action_value}
                      {tgt.unit}
                      {r.reset_value != null ? ` (reset: ${r.reset_value}${tgt.unit})` : ''}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    marginTop: 10,
                    paddingTop: 8,
                    borderTop: '1px solid var(--border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 11.5,
                    color: 'var(--text-muted)',
                  }}
                >
                  <span>Triggers: <strong className="mono">{r.trigger_count}</strong></span>
                  <span>
                    Last output:{' '}
                    <strong className="mono">
                      {r.last_output_value != null ? `${r.last_output_value}${tgt.unit}` : '—'}
                    </strong>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
