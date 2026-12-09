import React, { useEffect, useState } from 'react';
import { Cpu, ExternalLink, Info, Layers, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type {
  CalibrationCurve,
  CatalogHardware,
  ComponentConfig,
  ComponentKind,
  Device,
  DeviceComponent,
  PinBinding,
} from '../types';

interface ComponentWizardProps {
  device: Device;
  catalog: CatalogHardware[];
  validGpios: number[];
  editingComponent?: DeviceComponent | null;
  onClose: () => void;
  onSaved: (updatedDevice: Device) => void;
}

export const ComponentWizard: React.FC<ComponentWizardProps> = ({
  device,
  catalog,
  validGpios,
  editingComponent,
  onClose,
  onSaved,
}) => {
  const [search, setSearch] = useState('');
  const [selectedCatalog, setSelectedCatalog] = useState<CatalogHardware | null>(
    editingComponent?.catalog_id
      ? catalog.find((c) => c.id === editingComponent.catalog_id) ?? null
      : null,
  );
  const [step, setStep] = useState<'pick' | 'configure'>(editingComponent ? 'configure' : 'pick');

  const [name, setName] = useState(editingComponent?.name ?? '');
  const [hardwareLabel, setHardwareLabel] = useState(editingComponent?.hardware_label ?? '');
  const [kind, setKind] = useState<ComponentKind>(editingComponent?.kind ?? 'temperature_sensor');
  const [pins, setPins] = useState<PinBinding[]>(editingComponent?.pins ?? []);
  const [config, setConfig] = useState<ComponentConfig>(
    editingComponent?.config ?? {
      unit: '°F',
      scale: 1.0,
      offset: 0.0,
      min_value: 0,
      max_value: 100,
      pwm_freq_hz: null,
      poll_interval_ms: 2000,
      invert: false,
    },
  );
  const [secondaryUnit, setSecondaryUnit] = useState<string>(
    editingComponent?.state.secondary_unit ?? '',
  );
  const [wiringHint, setWiringHint] = useState('');
  const [formulaHint, setFormulaHint] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Non-linear calibration helper state
  const [polyText, setPolyText] = useState(
    editingComponent?.config.calibration?.type === 'polynomial'
      ? editingComponent.config.calibration.coeffs.join(', ')
      : '0, 1, 0',
  );
  const [testRaw, setTestRaw] = useState('1.65');
  const [testResult, setTestResult] = useState<string | null>(null);

  // Used GPIOs by OTHER components on this device
  const occupiedGpios = new Map<number, string>();
  for (const c of device.components) {
    if (editingComponent && c.id === editingComponent.id) continue;
    for (const p of c.pins) {
      occupiedGpios.set(p.gpio, `${c.name} (${c.hardware_label})`);
    }
  }

  useEffect(() => {
    if (selectedCatalog && editingComponent) {
      setWiringHint(selectedCatalog.wiring_notes);
      setFormulaHint(selectedCatalog.formula_description);
    }
  }, [selectedCatalog, editingComponent]);

  const chooseCatalogItem = async (item: CatalogHardware) => {
    setError(null);
    setSelectedCatalog(item);
    try {
      const rec = await api.recommendHardware(item.id, device.id);
      setName(item.name.split('(')[0].trim());
      setHardwareLabel(item.name);
      setKind(item.kind);
      setPins(rec.recommended_pins);
      setConfig({ ...item.default_config });
      if (item.default_config.calibration?.type === 'polynomial') {
        setPolyText(item.default_config.calibration.coeffs.join(', '));
      }
      setTestResult(null);
      setSecondaryUnit(item.secondary_unit ?? '');
      setWiringHint(item.wiring_notes);
      setFormulaHint(item.formula_description);
      setStep('configure');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to fetch pin recommendations');
    }
  };

  const chooseCustom = () => {
    setSelectedCatalog(null);
    setName('Custom Module');
    setHardwareLabel('Custom Hardware');
    setKind('digital_input');
    const freeGpio = validGpios.find((g) => !occupiedGpios.has(g)) ?? 2;
    setPins([{ role: 'signal', gpio: freeGpio, mode: 'digital_in' }]);
    setConfig({
      unit: 'state',
      scale: 1.0,
      offset: 0.0,
      min_value: 0,
      max_value: 1,
      pwm_freq_hz: null,
      poll_interval_ms: 2000,
      invert: false,
    });
    setSecondaryUnit('');
    setWiringHint('Manually bind any available GPIO pins and scale factors.');
    setFormulaHint('scaled = (raw × scale) + offset');
    setStep('configure');
  };

  const updatePin = (idx: number, patch: Partial<PinBinding>) => {
    setPins((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  const addPinRow = () => {
    const usedHere = new Set(pins.map((p) => p.gpio));
    const nextGpio = validGpios.find((g) => !occupiedGpios.has(g) && !usedHere.has(g)) ?? 2;
    setPins((prev) => [...prev, { role: `pin_${prev.length + 1}`, gpio: nextGpio, mode: 'digital_out' }]);
  };

  const removePinRow = (idx: number) => {
    setPins((prev) => prev.filter((_, i) => i !== idx));
  };

  const applyUnitPreset = (target: 'F' | 'C') => {
    if (selectedCatalog?.id === 'tmp36_temp') {
      if (target === 'F') {
        setConfig((c) => ({ ...c, unit: '°F', scale: 180.0, offset: -58.0 }));
      } else {
        setConfig((c) => ({ ...c, unit: '°C', scale: 100.0, offset: -50.0 }));
      }
    } else if (target === 'F') {
      setConfig((c) => ({ ...c, unit: '°F', scale: 1.8, offset: 32.0 }));
    } else {
      setConfig((c) => ({ ...c, unit: '°C', scale: 1.0, offset: 0.0 }));
    }
  };

  const calMode = config.calibration?.type ?? 'linear';

  const setCalibrationMode = (mode: 'linear' | 'polynomial' | 'lookup_table' | 'steinhart_hart') => {
    setTestResult(null);
    if (mode === 'linear') {
      setConfig((c) => ({ ...c, calibration: null }));
    } else if (mode === 'polynomial') {
      const coeffs = polyText
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => !Number.isNaN(n));
      setConfig((c) => ({
        ...c,
        calibration: { type: 'polynomial', coeffs: coeffs.length ? coeffs : [0, 1, 0] },
      }));
    } else if (mode === 'lookup_table') {
      setConfig((c) => ({
        ...c,
        calibration: {
          type: 'lookup_table',
          points: [
            [0.0, 0.0],
            [1.65, 50.0],
            [3.3, 100.0],
          ],
        },
      }));
    } else {
      setConfig((c) => ({
        ...c,
        unit: '°F',
        calibration: {
          type: 'steinhart_hart',
          a: 0.001129148,
          b: 0.000234125,
          c: 0.0000000876741,
          r_series_ohms: 10000,
          v_ref: 3.3,
          output_fahrenheit: true,
        },
      }));
    }
  };

  const handleTestCalibration = async () => {
    const rawNum = Number(testRaw);
    if (Number.isNaN(rawNum)) return;
    try {
      const res = await api.previewCalibration(rawNum, config);
      setTestResult(`raw ${res.raw_value} → ${res.calibrated_value} ${res.unit}`);
    } catch (e) {
      setTestResult(e instanceof Error ? e.message : 'Preview error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !hardwareLabel.trim()) {
      setError('Please enter a purpose name and hardware label.');
      return;
    }
    if (pins.length === 0) {
      setError('Assign at least one GPIO pin.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        catalog_id: selectedCatalog?.id ?? editingComponent?.catalog_id ?? null,
        name: name.trim(),
        hardware_label: hardwareLabel.trim(),
        kind,
        pins,
        config,
        secondary_unit: secondaryUnit.trim() ? secondaryUnit.trim() : null,
      };
      const updated = editingComponent
        ? await api.updateComponent(device.id, editingComponent.id, payload)
        : await api.addComponent(device.id, payload);
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const filteredCatalog = catalog.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.part_number.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.companion_hardware.some((c) => c.name.toLowerCase().includes(q))
    );
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Cpu size={17} color="#38bdf8" />
            {editingComponent
              ? `Edit Hardware on ${device.name}`
              : step === 'pick'
                ? `Add Hardware to ${device.name}`
                : `Configure ${hardwareLabel}`}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {step === 'pick' ? (
          <div className="modal-body">
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <input
                className="input"
                placeholder="Search real parts (e.g., Noctua, EMC2101, BME280, MCP9808, TMP36, DS18B20, Relay, MOSFET)…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoFocus
              />
              <button className="btn" style={{ flexShrink: 0 }} onClick={chooseCustom}>
                Custom Pins
              </button>
            </div>

            {error && <div className="callout error">{error}</div>}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
                gap: 10,
              }}
            >
              {filteredCatalog.map((item) => {
                const reqCompanions = item.companion_hardware.filter((c) => c.required).length;
                return (
                  <div
                    key={item.id}
                    className="catalog-card selectable"
                    onClick={() => chooseCatalogItem(item)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div>
                        <strong style={{ fontSize: 13.5 }}>{item.name}</strong>
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          {item.part_number} · {item.supply_voltage}
                        </div>
                      </div>
                      <span className="tag">{item.category}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                      {item.description}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' }}>
                      <span className="mono" style={{ fontSize: 11, color: '#7dd3fc' }}>
                        Pins: {item.pin_requirements.map((r) => `GP${r.recommended_gpio} (${r.role})`).join(', ')}
                      </span>
                      {reqCompanions > 0 && (
                        <span className="badge-required">
                          +{reqCompanions} req. board{reqCompanions > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <div className="modal-body">
              {selectedCatalog && (
                <>
                  <div className="callout">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                        <Sparkles size={14} color="#38bdf8" />
                        {selectedCatalog.name} ({selectedCatalog.part_number})
                      </div>
                      {selectedCatalog.purchase_url && (
                        <a
                          href={selectedCatalog.purchase_url}
                          target="_blank"
                          rel="noreferrer"
                          className="buy-link"
                        >
                          Buy on {selectedCatalog.vendor ?? 'Store'} <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: '#bae6fd', marginBottom: 4 }}>
                      <strong>Power:</strong> {selectedCatalog.supply_voltage}
                    </div>
                    <div>{wiringHint}</div>
                    {formulaHint && (
                      <div className="mono" style={{ marginTop: 6, fontSize: 11.5, color: '#7dd3fc' }}>
                        Calibration: {formulaHint}
                      </div>
                    )}
                  </div>

                  {selectedCatalog.companion_hardware.length > 0 && (
                    <div className="companion-box">
                      <div className="companion-header">
                        <Layers size={12} />
                        Required & Recommended Secondary Boards / Power
                      </div>
                      {selectedCatalog.companion_hardware.map((sub, i) => (
                        <div className="companion-item" key={i}>
                          <div className="companion-item-top">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className={sub.required ? 'badge-required' : 'badge-optional'}>
                                {sub.required ? 'Required' : 'Optional'}
                              </span>
                              <strong style={{ fontSize: 12 }}>{sub.name}</strong>
                              <span className="tag" style={{ fontSize: 10 }}>{sub.role}</span>
                            </div>
                            {sub.purchase_url && (
                              <a
                                href={sub.purchase_url}
                                target="_blank"
                                rel="noreferrer"
                                className="buy-link"
                              >
                                Buy ({sub.vendor ?? 'Store'}) <ExternalLink size={11} />
                              </a>
                            )}
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                            {sub.connection}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {error && <div className="callout error">{error}</div>}

              <div className="form-grid">
                <div className="field">
                  <label>Purpose Label (shown on UI card)</label>
                  <input
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., Rack Exhaust Fan"
                    required
                  />
                </div>
                <div className="field">
                  <label>Hardware Model (shown in pin dropdown)</label>
                  <input
                    className="input"
                    value={hardwareLabel}
                    onChange={(e) => setHardwareLabel(e.target.value)}
                    placeholder="e.g., Noctua NF-P12 redux-1700 PWM"
                    required
                  />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Control / Readback Type</label>
                  <select
                    className="select"
                    value={kind}
                    onChange={(e) => setKind(e.target.value as ComponentKind)}
                  >
                    <option value="fan_controller">Fan Controller (Slider + RPM)</option>
                    <option value="temperature_sensor">Temperature Sensor (Readback)</option>
                    <option value="relay_switch">Relay / Power Switch (On/Off)</option>
                    <option value="pwm_output">PWM Output / Dimmer (Slider)</option>
                    <option value="analog_sensor">Analog Sensor (ADC Readback)</option>
                    <option value="digital_input">Digital Input (Open/Closed)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Display Unit</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="input mono"
                      value={config.unit}
                      onChange={(e) => setConfig((c) => ({ ...c, unit: e.target.value }))}
                      placeholder="°F, °C, %, V"
                    />
                    {kind === 'temperature_sensor' && (
                      <>
                        <button
                          type="button"
                          className={`btn btn-sm ${config.unit === '°F' ? 'btn-primary' : ''}`}
                          onClick={() => applyUnitPreset('F')}
                        >
                          °F
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${config.unit === '°C' ? 'btn-primary' : ''}`}
                          onClick={() => applyUnitPreset('C')}
                        >
                          °C
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Pin Mapping Section */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                    GPIO Pin Assignments
                  </label>
                  <button type="button" className="btn btn-sm" onClick={addPinRow}>
                    <Plus size={12} /> Add Pin
                  </button>
                </div>

                {pins.map((p, idx) => {
                  const conflictOwner = occupiedGpios.get(p.gpio);
                  const adcOnly = p.mode === 'adc';
                  const allowed = adcOnly ? [26, 27, 28] : validGpios;

                  return (
                    <div
                      key={idx}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 130px 140px 32px',
                        gap: 8,
                        alignItems: 'center',
                      }}
                    >
                      <input
                        className="input mono"
                        value={p.role}
                        onChange={(e) => updatePin(idx, { role: e.target.value })}
                        placeholder="role (pwm, enable, adc)"
                      />
                      <select
                        className="select mono"
                        value={p.gpio}
                        style={conflictOwner ? { borderColor: 'var(--rose)' } : undefined}
                        onChange={(e) => updatePin(idx, { gpio: Number(e.target.value) })}
                      >
                        {allowed.map((g) => {
                          const occ = occupiedGpios.get(g);
                          return (
                            <option key={g} value={g}>
                              GP{g}
                              {g >= 26 ? ` (ADC${g - 26})` : ''}
                              {occ ? ` [in use]` : ''}
                            </option>
                          );
                        })}
                      </select>
                      <select
                        className="select mono"
                        value={p.mode}
                        onChange={(e) => {
                          const nextMode = e.target.value;
                          const nextGpio =
                            nextMode === 'adc' && ![26, 27, 28].includes(p.gpio) ? 26 : p.gpio;
                          updatePin(idx, { mode: nextMode, gpio: nextGpio });
                        }}
                      >
                        <option value="pwm">pwm</option>
                        <option value="digital_out">digital_out</option>
                        <option value="digital_in">digital_in</option>
                        <option value="pulse_in">pulse_in (tach)</option>
                        <option value="adc">adc (GP26-28)</option>
                        <option value="i2c_sda">i2c_sda</option>
                        <option value="i2c_scl">i2c_scl</option>
                        <option value="onewire">onewire</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => removePinRow(idx)}
                        style={{ color: 'var(--rose)' }}
                      >
                        <Trash2 size={13} />
                      </button>
                      {conflictOwner && (
                        <div style={{ gridColumn: '1 / -1', fontSize: 11, color: 'var(--rose)' }}>
                          Conflict: GP{p.gpio} is already assigned to {conflictOwner}. Pick another pin.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Calibration / Scale Factor & Non-Linear Curves */}
              <div
                style={{
                  background: 'var(--bg-panel)',
                  border: 'var(--border-width) solid var(--border)',
                  borderRadius: 'var(--radius-md)',
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                    <Info size={13} color="var(--accent)" />
                    <span>Calibration & Scaling Curve</span>
                  </div>
                  <select
                    className="select"
                    style={{ width: 220, padding: '4px 8px', fontSize: 12 }}
                    value={calMode}
                    onChange={(e) =>
                      setCalibrationMode(
                        e.target.value as 'linear' | 'polynomial' | 'lookup_table' | 'steinhart_hart',
                      )
                    }
                  >
                    <option value="linear">Linear (raw × scale + offset)</option>
                    <option value="polynomial">Polynomial (c₀ + c₁x + c₂x²…)</option>
                    <option value="lookup_table">Lookup Table (piecewise points)</option>
                    <option value="steinhart_hart">Steinhart-Hart (NTC Thermistor)</option>
                  </select>
                </div>

                {calMode === 'linear' && (
                  <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
                    <div className="field">
                      <label>Scale Factor</label>
                      <input
                        type="number"
                        step="any"
                        className="input mono"
                        value={config.scale}
                        onChange={(e) => setConfig((c) => ({ ...c, scale: Number(e.target.value) }))}
                      />
                    </div>
                    <div className="field">
                      <label>Offset</label>
                      <input
                        type="number"
                        step="any"
                        className="input mono"
                        value={config.offset}
                        onChange={(e) => setConfig((c) => ({ ...c, offset: Number(e.target.value) }))}
                      />
                    </div>
                    <div className="field">
                      <label>Min</label>
                      <input
                        type="number"
                        step="any"
                        className="input mono"
                        value={config.min_value}
                        onChange={(e) => setConfig((c) => ({ ...c, min_value: Number(e.target.value) }))}
                      />
                    </div>
                    <div className="field">
                      <label>Max</label>
                      <input
                        type="number"
                        step="any"
                        className="input mono"
                        value={config.max_value}
                        onChange={(e) => setConfig((c) => ({ ...c, max_value: Number(e.target.value) }))}
                      />
                    </div>
                  </div>
                )}

                {calMode === 'polynomial' && (
                  <div className="field">
                    <label>Coefficients [c₀, c₁, c₂, c₃…] (comma-separated, ascending powers of x)</label>
                    <input
                      className="input mono"
                      value={polyText}
                      onChange={(e) => {
                        setPolyText(e.target.value);
                        const coeffs = e.target.value
                          .split(',')
                          .map((s) => Number(s.trim()))
                          .filter((n) => !Number.isNaN(n));
                        if (coeffs.length) {
                          setConfig((c) => ({ ...c, calibration: { type: 'polynomial', coeffs } }));
                        }
                      }}
                      placeholder="-58, 180, 0"
                    />
                  </div>
                )}

                {calMode === 'lookup_table' && config.calibration?.type === 'lookup_table' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        Piecewise linear interpolation points (Raw → Scaled)
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          const pts = config.calibration?.type === 'lookup_table' ? config.calibration.points : [];
                          setConfig((c) => ({
                            ...c,
                            calibration: { type: 'lookup_table', points: [...pts, [0, 0]] },
                          }));
                        }}
                      >
                        <Plus size={11} /> Add Point
                      </button>
                    </div>
                    {config.calibration.points.map((pt, idx) => (
                      <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 30px', gap: 6 }}>
                        <input
                          type="number"
                          step="any"
                          className="input mono"
                          value={pt[0]}
                          onChange={(e) => {
                            const nextPts: [number, number][] = (
                              config.calibration?.type === 'lookup_table' ? config.calibration.points : []
                            ).map((p, i) => (i === idx ? [Number(e.target.value), p[1]] : p));
                            setConfig((c) => ({ ...c, calibration: { type: 'lookup_table', points: nextPts } }));
                          }}
                          placeholder="Raw"
                        />
                        <input
                          type="number"
                          step="any"
                          className="input mono"
                          value={pt[1]}
                          onChange={(e) => {
                            const nextPts: [number, number][] = (
                              config.calibration?.type === 'lookup_table' ? config.calibration.points : []
                            ).map((p, i) => (i === idx ? [p[0], Number(e.target.value)] : p));
                            setConfig((c) => ({ ...c, calibration: { type: 'lookup_table', points: nextPts } }));
                          }}
                          placeholder="Scaled"
                        />
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          style={{ color: 'var(--rose)' }}
                          onClick={() => {
                            const nextPts = (
                              config.calibration?.type === 'lookup_table' ? config.calibration.points : []
                            ).filter((_, i) => i !== idx);
                            setConfig((c) => ({ ...c, calibration: { type: 'lookup_table', points: nextPts } }));
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {calMode === 'steinhart_hart' && config.calibration?.type === 'steinhart_hart' && (
                  <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                    {(['a', 'b', 'c', 'r_series_ohms', 'v_ref'] as const).map((field) => {
                      const sh = config.calibration as Extract<CalibrationCurve, { type: 'steinhart_hart' }>;
                      return (
                        <div className="field" key={field}>
                          <label>{field}</label>
                          <input
                            type="number"
                            step="any"
                            className="input mono"
                            value={sh[field]}
                            onChange={(e) =>
                              setConfig((c) => ({
                                ...c,
                                calibration: { ...sh, [field]: Number(e.target.value) },
                              }))
                            }
                          />
                        </div>
                      );
                    })}
                    <label className="perm-check" style={{ fontSize: 12, alignSelf: 'end', paddingBottom: 8 }}>
                      <input
                        type="checkbox"
                        checked={config.calibration.output_fahrenheit}
                        onChange={(e) => {
                          const sh = config.calibration as Extract<CalibrationCurve, { type: 'steinhart_hart' }>;
                          setConfig((c) => ({
                            ...c,
                            unit: e.target.checked ? '°F' : '°C',
                            calibration: { ...sh, output_fahrenheit: e.target.checked },
                          }));
                        }}
                      />
                      <span>Output °F</span>
                    </label>
                  </div>
                )}

                {/* Live Calibration Tester */}
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: 6, borderTop: '1px dashed var(--border)' }}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Test Raw Input:</span>
                  <input
                    className="input mono"
                    style={{ width: 92, padding: '4px 8px', fontSize: 12 }}
                    value={testRaw}
                    onChange={(e) => setTestRaw(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm" onClick={handleTestCalibration}>
                    Preview Output
                  </button>
                  {testResult && (
                    <span className="mono" style={{ fontSize: 12, color: 'var(--emerald)', fontWeight: 600 }}>
                      {testResult}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="modal-footer">
              {!editingComponent && (
                <button
                  type="button"
                  className="btn"
                  style={{ marginRight: 'auto' }}
                  onClick={() => setStep('pick')}
                >
                  ← Back to Catalog
                </button>
              )}
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Syncing to Pico…' : editingComponent ? 'Save & Push to Pico' : 'Attach Hardware'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
