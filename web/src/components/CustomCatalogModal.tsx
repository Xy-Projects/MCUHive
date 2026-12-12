import React, { useState } from 'react';
import { BookOpen, Plus, Save, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type {
  CatalogHardware,
  CompanionHardware,
  ComponentKind,
  HandshakeSerialConfig,
  HandshakeStep,
  PinBinding,
  PinRequirement,
  SpiSlaveConfig,
} from '../types';
import { HandshakeSequenceEditor } from './HandshakeSequenceEditor';

interface CustomCatalogModalProps {
  validGpios: number[];
  initialItem?: CatalogHardware | null;
  onClose: () => void;
  onSaved: (saved?: CatalogHardware) => void;
}

export const CustomCatalogModal: React.FC<CustomCatalogModalProps> = ({
  validGpios,
  initialItem,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState(initialItem?.name ?? '');
  const [manufacturer, setManufacturer] = useState(initialItem?.manufacturer ?? '');
  const [partNumber, setPartNumber] = useState(initialItem?.part_number ?? '');
  const [category, setCategory] = useState(initialItem?.category ?? 'Temperature & Climate');
  const [kind, setKind] = useState<ComponentKind>(initialItem?.kind ?? 'temperature_sensor');
  const [supplyVoltage, setSupplyVoltage] = useState(
    initialItem?.supply_voltage ?? '3.3V (MCU 3V3 Rail)',
  );
  const [description, setDescription] = useState(initialItem?.description ?? '');
  const [wiringNotes, setWiringNotes] = useState(initialItem?.wiring_notes ?? '');
  const [formulaDescription, setFormulaDescription] = useState(
    initialItem?.formula_description ?? 'scaled = (raw × scale) + offset',
  );
  const [purchaseUrl, setPurchaseUrl] = useState(initialItem?.purchase_url ?? '');
  const [datasheetUrl, setDatasheetUrl] = useState(initialItem?.datasheet_url ?? '');
  const [vendor, setVendor] = useState(initialItem?.vendor ?? '');
  const [electricalValue, setElectricalValue] = useState(initialItem?.electrical_value ?? '');
  const [isInlinePart, setIsInlinePart] = useState(Boolean(initialItem?.is_inline_part));

  const [unit, setUnit] = useState(initialItem?.default_config?.unit ?? '°F');
  const [scale, setScale] = useState(initialItem?.default_config?.scale ?? 1.0);
  const [offset, setOffset] = useState(initialItem?.default_config?.offset ?? 0.0);

  const [pins, setPins] = useState<PinRequirement[]>(
    initialItem?.pin_requirements?.length
      ? initialItem.pin_requirements
      : [
          {
            role: 'signal',
            label: 'Signal Pin',
            mode: 'adc',
            recommended_gpio: 26,
            allowed_gpios: [26, 27, 28],
            required: true,
          },
        ],
  );

  const [companions, setCompanions] = useState<CompanionHardware[]>(
    initialItem?.companion_hardware ?? [],
  );
  const [handshakeSteps, setHandshakeSteps] = useState<HandshakeStep[]>(
    initialItem?.default_config?.handshake_steps ?? [],
  );
  const [handshakeSerial, setHandshakeSerial] = useState<HandshakeSerialConfig | null>(
    initialItem?.default_config?.handshake_serial ?? null,
  );
  const [spiSlave, setSpiSlave] = useState<SpiSlaveConfig | null>(
    initialItem?.default_config?.spi_slave ?? null,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ensureCatalogHandshakePins = (
    reqs: Array<{ role: string; mode: string; pull?: PinBinding['pull']; preferredGpio?: number }>,
  ) => {
    setPins((prev) => {
      const next = [...prev];
      const used = new Set(next.map((p) => p.recommended_gpio));
      for (const req of reqs) {
        const idx = next.findIndex((p) => p.role === req.role || (req.mode.startsWith('spi_') && p.mode === req.mode));
        if (idx >= 0) {
          if (req.preferredGpio != null && validGpios.includes(req.preferredGpio)) {
            used.delete(next[idx].recommended_gpio);
            next[idx] = { ...next[idx], recommended_gpio: req.preferredGpio };
            used.add(req.preferredGpio);
          }
          continue;
        }
        const isAdc = req.mode === 'adc' || req.mode === 'adc_ac_rms' || req.mode === 'adc_4_20ma';
        const pool = isAdc ? [26, 27, 28] : validGpios;
        const chosen =
          req.preferredGpio != null && pool.includes(req.preferredGpio) && !used.has(req.preferredGpio)
            ? req.preferredGpio
            : pool.find((g) => !used.has(g)) ?? pool[0] ?? 14;
        used.add(chosen);
        next.push({
          role: req.role,
          label: req.role.toUpperCase(),
          mode: req.mode,
          recommended_gpio: chosen,
          allowed_gpios: pool,
          required: true,
        });
      }
      return next;
    });
  };

  const addPin = () => {
    setPins((prev) => [
      ...prev,
      {
        role: `pin_${prev.length + 1}`,
        label: 'GPIO Pin',
        mode: 'digital_out',
        recommended_gpio: 14,
        allowed_gpios: validGpios,
        required: true,
      },
    ]);
  };

  const addCompanion = () => {
    setCompanions((prev) => [
      ...prev,
      {
        name: '',
        role: 'Secondary Relay Board',
        required: true,
        connection: '',
        purchase_url: '',
        vendor: '',
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Hardware name is required.');
      return;
    }
    setSaving(true);
    try {
      const item: CatalogHardware = {
        id: initialItem?.id ?? '',
        name: name.trim(),
        manufacturer: manufacturer.trim() || 'Custom',
        part_number: partNumber.trim() || 'CUSTOM',
        category,
        kind,
        description: description.trim() || 'Custom user-defined hardware entry.',
        supply_voltage: supplyVoltage.trim() || '3.3V',
        wiring_notes: wiringNotes.trim() || 'Wire according to manufacturer datasheet.',
        formula_description: formulaDescription.trim(),
        driver_hint: initialItem?.driver_hint || (isInlinePart ? 'passive_inline' : 'custom'),
        purchase_url: purchaseUrl.trim() || null,
        vendor: vendor.trim() || null,
        datasheet_url: datasheetUrl.trim() || null,
        image_url: initialItem?.image_url ?? null,
        i2c_addresses: initialItem?.i2c_addresses ?? [],
        electrical_value: electricalValue.trim() || null,
        is_inline_part: isInlinePart || kind === 'passive_component',
        source: 'Custom',
        verification: 'verified',
        form_factor: initialItem?.form_factor ?? (isInlinePart ? 'passive' : 'breakout'),
        driver_support: initialItem?.driver_support ?? 'generic_io',
        pin_guide:
          initialItem?.pin_guide && initialItem.pin_guide.length > 0
            ? initialItem.pin_guide
            : pins.length > 0
              ? [
                  {
                    pin: 'GND',
                    target: 'Pico GND (Pin 38)',
                    category: 'ground',
                    notes: 'Common logic ground between MCU and hardware.',
                  },
                  ...pins.map((p) => ({
                    pin: (p.label || p.role).toUpperCase(),
                    target: `Pico GP${p.recommended_gpio}`,
                    category: 'gpio',
                    pin_role: p.role,
                    notes: `${p.mode} — auto-slotted per target MCU board`,
                  })),
                ]
              : [],
        default_inline_components: initialItem?.default_inline_components ?? [],
        pin_requirements: pins.map((p) => ({
          ...p,
          allowed_gpios:
            p.mode === 'adc' || p.mode === 'adc_ac_rms' || p.mode === 'adc_4_20ma'
              ? [26, 27, 28]
              : validGpios,
        })),
        companion_hardware: companions
          .filter((c) => c.name.trim())
          .map((c) => ({
            ...c,
            purchase_url: c.purchase_url?.trim() || null,
            vendor: c.vendor?.trim() || null,
          })),
        default_config: {
          unit: unit.trim() || 'unit',
          scale,
          offset,
          min_value: initialItem?.default_config?.min_value ?? 0,
          max_value: initialItem?.default_config?.max_value ?? 100,
          pwm_freq_hz:
            initialItem?.default_config?.pwm_freq_hz ??
            (kind === 'fan_controller' ? 25000 : kind === 'pwm_output' ? 1000 : null),
          poll_interval_ms: initialItem?.default_config?.poll_interval_ms ?? 2000,
          pulse_ms: initialItem?.default_config?.pulse_ms ?? null,
          invert: initialItem?.default_config?.invert ?? false,
          calibration: initialItem?.default_config?.calibration ?? null,
          bus_protocol: initialItem?.default_config?.bus_protocol ?? null,
          bus_channels: initialItem?.default_config?.bus_channels ?? [],
          handshake_steps: handshakeSteps,
          handshake_serial: handshakeSerial,
          spi_slave: spiSlave,
        },
        secondary_unit: kind === 'fan_controller' ? 'RPM' : null,
        custom: true,
      };
      const saved = await api.upsertCustomCatalogItem(item);
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save custom hardware');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <BookOpen size={17} color="var(--accent)" />
            {initialItem
              ? initialItem.custom
                ? `Edit Custom Part: ${initialItem.name}`
                : `Override Pinout Locally: ${initialItem.name}`
              : 'Add Custom Hardware to Catalog'}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div className="modal-body">
            {initialItem && !initialItem.custom && (
              <div className="callout" style={{ fontSize: 12 }}>
                Saving creates a local <strong>Verified</strong> custom override for built-in ID{' '}
                <code className="mono">{initialItem.id}</code>. You can revert to the built-in entry anytime by
                deleting the custom override.
              </div>
            )}
            {error && <div className="callout error">{error}</div>}

            <div className="form-grid">
              <div className="field">
                <label>Hardware Name</label>
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Atlas Scientific pH Sensor (EZO)"
                  required
                  autoFocus
                />
              </div>
              <div className="field">
                <label>Category</label>
                <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option>Passive &amp; Basic Electronics</option>
                  <option>Temperature &amp; Climate</option>
                  <option>Cooling &amp; Fans</option>
                  <option>Switching &amp; Relays</option>
                  <option>Motors, Servos &amp; Actuators</option>
                  <option>Lighting &amp; PWM</option>
                  <option>Displays &amp; Indicators</option>
                  <option>Motion &amp; IMU</option>
                  <option>Distance &amp; Proximity</option>
                  <option>Optical &amp; Light</option>
                  <option>Gas &amp; Air Quality</option>
                  <option>Power &amp; Current Sensing</option>
                  <option>Power Supplies &amp; Regulators</option>
                  <option>ADC, DAC &amp; IO Expanders</option>
                  <option>Greenhouse &amp; Power</option>
                  <option>Security &amp; Inputs</option>
                  <option>Audio &amp; Sound</option>
                  <option>RF, GPS &amp; Communications</option>
                  <option>Custom</option>
                </select>
              </div>
            </div>

            <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
              <div className="field">
                <label>Manufacturer</label>
                <input className="input" value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} placeholder="e.g., SparkFun" />
              </div>
              <div className="field">
                <label>Part Number / SKU</label>
                <input className="input mono" value={partNumber} onChange={(e) => setPartNumber(e.target.value)} placeholder="e.g., SEN-16531" />
              </div>
              <div className="field">
                <label>Component Type</label>
                <select className="select" value={kind} onChange={(e) => setKind(e.target.value as ComponentKind)}>
                  <option value="temperature_sensor">Temperature Sensor</option>
                  <option value="fan_controller">Fan Controller</option>
                  <option value="relay_switch">Relay Switch</option>
                  <option value="pwm_output">PWM Output</option>
                  <option value="analog_sensor">Analog Sensor</option>
                  <option value="digital_input">Digital Input</option>
                  <option value="status_led">Status LED</option>
                  <option value="passive_component">Passive / Inline Component</option>
                </select>
              </div>
            </div>

            <div className="form-grid" style={{ gridTemplateColumns: '1fr 1.5fr 0.8fr' }}>
              <div className="field">
                <label>Supply Voltage</label>
                <input className="input" value={supplyVoltage} onChange={(e) => setSupplyVoltage(e.target.value)} />
              </div>
              <div className="field">
                <label>Purchase URL (optional)</label>
                <input className="input" value={purchaseUrl} onChange={(e) => setPurchaseUrl(e.target.value)} placeholder="https://..." />
              </div>
              <div className="field">
                <label>Vendor</label>
                <input className="input" value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Adafruit, DigiKey…" />
              </div>
            </div>

            <div className="form-grid" style={{ gridTemplateColumns: '1.4fr 1fr auto', alignItems: 'end' }}>
              <div className="field">
                <label>Datasheet PDF URL (optional)</label>
                <input className="input" value={datasheetUrl} onChange={(e) => setDatasheetUrl(e.target.value)} placeholder="https://.../datasheet.pdf" />
              </div>
              <div className="field">
                <label>Electrical Value (optional)</label>
                <input className="input mono" value={electricalValue} onChange={(e) => setElectricalValue(e.target.value)} placeholder="e.g., 4.7 kΩ, 100 nF, 1N4007" />
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, paddingBottom: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={isInlinePart || kind === 'passive_component'}
                  onChange={(e) => setIsInlinePart(e.target.checked)}
                />
                Inline / Passive Part
              </label>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>Description</label>
                <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Short summary of what this part does" />
              </div>
              <div className="field">
                <label>Wiring Instructions</label>
                <input className="input" value={wiringNotes} onChange={(e) => setWiringNotes(e.target.value)} placeholder="VCC → 3V3, GND → Pin 38, SIG → GP26" />
              </div>
            </div>

            <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr 2fr' }}>
              <div className="field">
                <label>Unit</label>
                <input className="input mono" value={unit} onChange={(e) => setUnit(e.target.value)} />
              </div>
              <div className="field">
                <label>Scale</label>
                <input type="number" step="any" className="input mono" value={scale} onChange={(e) => setScale(Number(e.target.value))} />
              </div>
              <div className="field">
                <label>Offset</label>
                <input type="number" step="any" className="input mono" value={offset} onChange={(e) => setOffset(Number(e.target.value))} />
              </div>
              <div className="field">
                <label>Formula Note</label>
                <input className="input mono" value={formulaDescription} onChange={(e) => setFormulaDescription(e.target.value)} />
              </div>
            </div>

            {/* Required Pins */}
            <div className="comp-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12.5 }}>Pin Requirements ({pins.length})</strong>
                <button type="button" className="btn btn-sm" onClick={addPin}>
                  <Plus size={12} /> Add Pin
                </button>
              </div>
              {pins.map((p, idx) => (
                <div key={idx} className="inline-part-row-top">
                  <input
                    className="input mono"
                    value={p.role}
                    onChange={(e) => setPins((prev) => prev.map((x, i) => (i === idx ? { ...x, role: e.target.value, label: e.target.value } : x)))}
                    placeholder="role"
                  />
                  <select
                    className="select mono"
                    value={p.recommended_gpio}
                    onChange={(e) => setPins((prev) => prev.map((x, i) => (i === idx ? { ...x, recommended_gpio: Number(e.target.value) } : x)))}
                  >
                    {(p.mode === 'adc' || p.mode === 'adc_ac_rms' ? [26, 27, 28] : validGpios).map((g) => (
                      <option key={g} value={g}>GP{g}</option>
                    ))}
                  </select>
                  <select
                    className="select mono"
                    value={p.mode}
                    onChange={(e) =>
                      setPins((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? {
                                ...x,
                                mode: e.target.value,
                                recommended_gpio:
                                  e.target.value === 'adc' || e.target.value === 'adc_ac_rms'
                                    ? 26
                                    : x.recommended_gpio,
                              }
                            : x,
                        ),
                      )
                    }
                  >
                    <option value="adc">adc</option>
                    <option value="adc_ac_rms">adc_ac_rms</option>
                    <option value="adc_4_20ma">adc_4_20ma</option>
                    <option value="pwm">pwm</option>
                    <option value="digital_out">digital_out</option>
                    <option value="digital_in">digital_in</option>
                    <option value="pulse_in">pulse_in</option>
                    <option value="pulse_counter">pulse_counter</option>
                    <option value="uart_tx">uart_tx</option>
                    <option value="uart_rx">uart_rx</option>
                    <option value="i2c_sda">i2c_sda</option>
                    <option value="i2c_scl">i2c_scl</option>
                    <option value="spi_sck">spi_sck</option>
                    <option value="spi_mosi">spi_mosi</option>
                    <option value="spi_miso">spi_miso</option>
                    <option value="spi_cs">spi_cs</option>
                    <option value="onewire">onewire</option>
                    <option value="ultrasonic_1pin">ultrasonic_1pin</option>
                    <option value="ultrasonic_echo">ultrasonic_echo</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    style={{ color: 'var(--rose)' }}
                    onClick={() => setPins((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>

            {/* Portable Hardware Handshake / SPI Slave / Code Import */}
            <HandshakeSequenceEditor
              steps={handshakeSteps}
              pins={pins.map((p) => ({ role: p.role, gpio: p.recommended_gpio, mode: p.mode }))}
              serial={handshakeSerial}
              spiSlave={spiSlave}
              boardType="pico_w"
              onChangeSteps={setHandshakeSteps}
              onChangeSerial={setHandshakeSerial}
              onChangeSpiSlave={setSpiSlave}
              onEnsurePins={ensureCatalogHandshakePins}
              onApplyImportedCode={({ pins: nextPins, steps: nextSteps, serial: nextSer, spiSlave: nextSlv }) => {
                setPins(
                  nextPins.map((p) => ({
                    role: p.role,
                    label: p.role.toUpperCase(),
                    mode: p.mode,
                    recommended_gpio: p.gpio,
                    allowed_gpios: p.mode.startsWith('adc') ? [26, 27, 28] : validGpios,
                    required: true,
                  })),
                );
                setHandshakeSteps(nextSteps);
                setHandshakeSerial(nextSer);
                setSpiSlave(nextSlv);
              }}
            />

            {/* Secondary / Companion Boards */}
            <div className="comp-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12.5 }}>Secondary / Companion Relay or Power Boards ({companions.length})</strong>
                <button type="button" className="btn btn-sm" onClick={addCompanion}>
                  <Plus size={12} /> Add Companion Board
                </button>
              </div>
              {companions.map((c, idx) => (
                <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 6, borderTop: '1px dashed var(--border)' }}>
                  <div className="inline-part-row-top">
                    <input
                      className="input"
                      value={c.name}
                      onChange={(e) => setCompanions((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                      placeholder="Board name (e.g., 12V 5A PSU or Relay Board)"
                    />
                    <input
                      className="input"
                      value={c.role}
                      onChange={(e) => setCompanions((prev) => prev.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)))}
                      placeholder="Role"
                    />
                    <input
                      className="input"
                      value={c.purchase_url ?? ''}
                      onChange={(e) => setCompanions((prev) => prev.map((x, i) => (i === idx ? { ...x, purchase_url: e.target.value } : x)))}
                      placeholder="Buy URL (https://...)"
                    />
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      style={{ color: 'var(--rose)' }}
                      onClick={() => setCompanions((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <input
                    className="input"
                    value={c.connection}
                    onChange={(e) => setCompanions((prev) => prev.map((x, i) => (i === idx ? { ...x, connection: e.target.value } : x)))}
                    placeholder="Wiring instructions to MCU pins / external power"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={14} /> {saving ? 'Saving…' : 'Save to Catalog'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
