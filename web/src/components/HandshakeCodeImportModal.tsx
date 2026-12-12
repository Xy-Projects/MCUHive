import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FileUp,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  analyzeCrossBoardPortability,
  buildCatalogHardwareFromImport,
  convertHandshakeCode,
  detectCodeFramework,
  generateTargetBoardSpiSlaveCode,
  type HandshakeImportResult,
} from '../handshakeCodeImporter';
import { MCU_BOARDS } from '../mcuBoards';
import type {
  CatalogHardware,
  ComponentKind,
  HandshakeSerialConfig,
  HandshakeStep,
  PinBinding,
  SpiSlaveConfig,
} from '../types';
import { parseHexOrCArray } from '../spiSlaveUtils';
import { formatHandshakeStepSummary } from './HandshakeSequenceEditor';
import { VisualWiringDiagram } from './VisualWiringDiagram';

interface HandshakeCodeImportModalProps {
  /** 'catalog' saves a new portable entry into the Hardware Catalog; 'apply' applies directly to an open Wizard/Modal. */
  mode: 'catalog' | 'apply';
  defaultTargetBoardId?: string;
  occupiedGpios?: Set<number>;
  onClose: () => void;
  onSavedToCatalog?: (item: CatalogHardware) => void;
  onApplyToComponent?: (payload: {
    pins: PinBinding[];
    steps: HandshakeStep[];
    serial: HandshakeSerialConfig | null;
    spiSlave: SpiSlaveConfig | null;
    imported: HandshakeImportResult;
  }) => void;
}

export const HandshakeCodeImportModal: React.FC<HandshakeCodeImportModalProps> = ({
  mode,
  defaultTargetBoardId = 'pico_w',
  occupiedGpios,
  onClose,
  onSavedToCatalog,
  onApplyToComponent,
}) => {
  const [code, setCode] = useState('');
  const [filename, setFilename] = useState('');
  const [sourceBoardOverride, setSourceBoardOverride] = useState<string>('');
  const [previewTargetBoardId, setPreviewTargetBoardId] = useState<string>(defaultTargetBoardId);

  // Catalog metadata fields (used when mode === 'catalog')
  const [partName, setPartName] = useState('');
  const [category, setCategory] = useState('Consumer Appliances & Retrofits');
  const [manufacturer, setManufacturer] = useState('Community / Imported');
  const [partNumber, setPartNumber] = useState('');
  const [supplyVoltage, setSupplyVoltage] = useState('3.3V');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<ComponentKind>('analog_sensor');

  const [showExportCode, setShowExportCode] = useState(false);
  const [copiedExport, setCopiedExport] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const detected = useMemo(() => detectCodeFramework(code, filename), [code, filename]);
  const effectiveSourceBoard = sourceBoardOverride || detected.boardId;

  const converted = useMemo(() => {
    if (!code.trim()) return null;
    return convertHandshakeCode(code, {
      filename: filename || undefined,
      sourceBoardId: effectiveSourceBoard,
    });
  }, [code, filename, effectiveSourceBoard]);

  const portability = useMemo(() => {
    if (!converted) return null;
    return analyzeCrossBoardPortability(converted, previewTargetBoardId, occupiedGpios);
  }, [converted, previewTargetBoardId, occupiedGpios]);

  const exportedBoardCode = useMemo(() => {
    if (!showExportCode || !converted?.spiSlave?.enabled || !portability) return null;
    return generateTargetBoardSpiSlaveCode(
      converted.spiSlave,
      portability.targetPinBindings,
      previewTargetBoardId,
    );
  }, [showExportCode, converted, portability, previewTargetBoardId]);

  const hydrateCatalogFields = (res: HandshakeImportResult) => {
    if (!partName.trim()) setPartName(res.suggestedName);
    setCategory(res.suggestedCategory);
    setSupplyVoltage(res.suggestedSupplyVoltage);
    setDescription(res.suggestedDescription);
    setKind(res.suggestedKind);
  };

  const handleCodeChange = (nextCode: string, nextFile?: string) => {
    setCode(nextCode);
    if (nextFile !== undefined) setFilename(nextFile);
    setError(null);
    if (nextCode.trim() && !code.trim()) {
      const quick = convertHandshakeCode(nextCode, {
        filename: nextFile ?? (filename || undefined),
      });
      hydrateCatalogFields(quick);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setFilename(file.name);
      setCode(text);
      const res = convertHandshakeCode(text, { filename: file.name });
      setSourceBoardOverride('');
      hydrateCatalogFields(res);
      setError(null);
    } catch {
      setError('Failed to read selected code file.');
    }
  };

  const handleSaveToCatalog = async () => {
    if (!converted) return;
    setSaving(true);
    setError(null);
    try {
      const item = buildCatalogHardwareFromImport(converted, {
        name: partName.trim() || converted.suggestedName,
        category,
        manufacturer,
        partNumber,
        supplyVoltage,
        description: description.trim() || converted.suggestedDescription,
        kind,
      });
      const saved = await api.upsertCustomCatalogItem(item);
      onSavedToCatalog?.(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save converted handshake to Catalog');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyToComponent = () => {
    if (!converted || !portability || !onApplyToComponent) return;
    onApplyToComponent({
      pins: portability.targetPinBindings,
      steps: converted.steps,
      serial: converted.serial,
      spiSlave: converted.spiSlave,
      imported: converted,
    });
    onClose();
  };

  const handleCopyExport = async () => {
    if (!exportedBoardCode) return;
    try {
      await navigator.clipboard.writeText(exportedBoardCode.code);
      setCopiedExport(true);
      setTimeout(() => setCopiedExport(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownloadExport = () => {
    if (!exportedBoardCode) return;
    const blob = new Blob([exportedBoardCode.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportedBoardCode.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card wide"
        style={{ maxWidth: 920 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>
            <FileCode2 size={17} color="var(--accent)" />
            {mode === 'catalog'
              ? 'Import & Convert Handshake Code into Portable Catalog Part'
              : 'Import & Convert Microcontroller Handshake Code'}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            Upload or paste working init / handshake code from <strong>Pico SDK C</strong>,{' '}
            <strong>Arduino / ESP32 (<code>.ino</code>)</strong>, <strong>STM32 HAL</strong>,{' '}
            <strong>CH32V (<code>ch32fun</code>)</strong>, <strong>ATtiny / AVR (USI &amp; UPDI)</strong>,{' '}
            <strong>PIC (<code>XC8</code>)</strong>, <strong>MSP430</strong>, <strong>STM8 / 8051</strong>,{' '}
            <strong>Zephyr / nRF52</strong>, <strong>MicroPython</strong>, or <strong>CircuitPython</strong>.
            MCUHive strips board-specific pin numbers into portable role bindings so any user can slot the same handshake onto any of the 34 supported MCU boards!
          </div>

          {error && <div className="callout error">{error}</div>}

          {/* Code Upload & Source Board Selector */}
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--bg-card)',
              padding: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".c,.cpp,.cc,.h,.hpp,.ino,.py,.txt"
                  style={{ display: 'none' }}
                  onChange={handleFileUpload}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => fileRef.current?.click()}
                >
                  <FileUp size={12} /> Upload Code File (.c / .ino / .py)
                </button>
                {filename && (
                  <span className="tag mono" style={{ fontSize: 10.5 }}>
                    {filename}
                  </span>
                )}
                {code.trim() && (
                  <span className="tag" style={{ fontSize: 10.5, color: 'var(--accent)', borderColor: 'var(--accent)' }}>
                    <Sparkles size={10} style={{ marginRight: 3 }} />
                    Detected: {detected.label}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Original Board:</label>
                <select
                  className="select"
                  style={{ fontSize: 11.5, width: 'auto', padding: '3px 8px' }}
                  value={effectiveSourceBoard}
                  onChange={(e) => setSourceBoardOverride(e.target.value)}
                >
                  {MCU_BOARDS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.short_name} ({b.logic_voltage_v}V)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <textarea
              rows={8}
              className="input mono"
              style={{ fontSize: 11, lineHeight: 1.4, resize: 'vertical' }}
              value={code}
              onChange={(e) => handleCodeChange(e.target.value)}
              placeholder="Paste Pico SDK C (e.g. SPI slave responder / CMD_STATUS / MY_DATA[256]), Arduino .ino (digitalWrite / Serial.begin / Wire / SPI), ESP-IDF, or MicroPython init code here..."
            />
          </div>

          {/* Live Conversion Summary & Cross-Board Pin Slotting Preview */}
          {converted && portability && (
            <>
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-card)',
                  padding: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={14} color="var(--emerald)" />
                    <span>
                      Converted Blueprint: {converted.extractedPins.length} pin(s)
                      {converted.spiSlave?.enabled
                        ? ` · SPI Slave Mode ${converted.spiSlave.spi_mode} (${converted.spiSlave.rules.length} cmd rules)`
                        : ''}
                      {converted.steps.length > 0 ? ` · ${converted.steps.length} handshake step(s)` : ''}
                      {converted.serial?.baud_rate ? ` · UART ${converted.serial.baud_rate} bps` : ''}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {mode === 'catalog' ? 'Preview Slotting on Board:' : 'Target Board:'}
                    </label>
                    <select
                      className="select"
                      style={{ fontSize: 11.5, width: 'auto', padding: '3px 8px' }}
                      value={previewTargetBoardId}
                      onChange={(e) => setPreviewTargetBoardId(e.target.value)}
                    >
                      {MCU_BOARDS.map((b) => (
                        <option key={`tgt-${b.id}`} value={b.id}>
                          {b.short_name} ({b.logic_voltage_v}V)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Highlights & Warnings */}
                {converted.highlights.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    {converted.highlights.map((h, i) => (
                      <div key={i} style={{ fontSize: 11, color: 'var(--emerald)' }}>
                        ✓ {h}
                      </div>
                    ))}
                  </div>
                )}

                {[...converted.warnings, ...portability.warnings].map((w, i) => (
                  <div
                    key={`w-${i}`}
                    style={{
                      fontSize: 11,
                      color: 'var(--amber-text)',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 5,
                    }}
                  >
                    <AlertTriangle size={12} style={{ marginTop: 2, flexShrink: 0 }} />
                    <span>{w}</span>
                  </div>
                ))}

                {portability.notes.map((n, i) => (
                  <div key={`n-${i}`} style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    • {n}
                  </div>
                ))}

                {/* Cross-Board Pin Remapping Table */}
                {portability.remappedPins.length > 0 && (
                  <div
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 4,
                      background: 'var(--bg-panel)',
                      padding: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                      Automatic Pin Slotting ({portability.sourceBoard.short_name} → {portability.targetBoard.short_name}):
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 5 }}>
                      {portability.remappedPins.map((rp) => (
                        <div
                          key={rp.role}
                          className="mono"
                          style={{
                            fontSize: 10.5,
                            padding: '4px 7px',
                            borderRadius: 4,
                            background: 'var(--bg-card)',
                            border: '1px solid var(--border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <span>
                            <strong>{rp.role}</strong> ({rp.mode})
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--accent)' }}>
                            <span style={{ color: 'var(--text-muted)' }}>{rp.sourceLabel}</span>
                            <ArrowRight size={10} />
                            <strong>{rp.targetLabel}</strong>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Extracted SPI Slave Rules Preview */}
                {converted.spiSlave?.enabled && (
                  <div
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 4,
                      background: 'var(--bg-panel)',
                      padding: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                        SPI Slave Command Table (Mode {converted.spiSlave.spi_mode} · {converted.spiSlave.spi_baud_hz ?? 1000000} Hz · {(converted.spiSlave.bit_order ?? 'msb').toUpperCase()}):
                      </span>
                      <button
                        type="button"
                        className={`btn btn-sm ${showExportCode ? 'btn-primary' : ''}`}
                        style={{ fontSize: 10.5 }}
                        onClick={() => setShowExportCode((v) => !v)}
                      >
                        <Code2 size={11} />
                        {showExportCode
                          ? 'Hide Target Board Code'
                          : `Export Adapted Code for ${portability.targetBoard.short_name}`}
                      </button>
                    </div>
                    {converted.spiSlave.rules.map((r) => (
                      <div key={r.id} className="mono" style={{ fontSize: 10.5, opacity: r.enabled === false ? 0.55 : 1 }}>
                        <span className="tag" style={{ fontSize: 9.5, marginRight: 6 }}>
                          {r.enabled === false ? 'OPT' : 'ON'} · {r.command_hex}
                        </span>
                        <strong>{r.name}</strong>:{' '}
                        {r.response_mode === 'lut_random'
                          ? `${r.dummy_bytes} dummy + ${r.total_length ?? 128}B Dynamic LUT (${parseHexOrCArray(r.lut_hex).length}B table, hdr=${r.header_hex || 'none'}, seed=${r.rng_seed_hex})`
                          : `${r.dummy_bytes} dummy + static [${r.response_hex}]`}
                      </div>
                    ))}
                  </div>
                )}

                {/* Adapted Multi-Board Code Export */}
                {exportedBoardCode && (
                  <div
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 4,
                      background: 'var(--bg-panel)',
                      padding: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                      <span style={{ fontSize: 11, fontWeight: 600 }}>
                        {exportedBoardCode.languageLabel} (<code>{exportedBoardCode.filename}</code>)
                      </span>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <button type="button" className="btn btn-sm" style={{ fontSize: 10.5 }} onClick={handleCopyExport}>
                          {copiedExport ? <Check size={11} /> : <Copy size={11} />}
                          {copiedExport ? 'Copied!' : 'Copy'}
                        </button>
                        <button type="button" className="btn btn-sm btn-primary" style={{ fontSize: 10.5 }} onClick={handleDownloadExport}>
                          <Download size={11} /> Download
                        </button>
                      </div>
                    </div>
                    <pre
                      className="mono"
                      style={{
                        margin: 0,
                        padding: 8,
                        borderRadius: 4,
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border)',
                        fontSize: 10,
                        lineHeight: 1.4,
                        maxHeight: 220,
                        overflow: 'auto',
                      }}
                    >
                      {exportedBoardCode.code}
                    </pre>
                  </div>
                )}

                {/* Extracted Handshake Steps Preview */}
                {converted.steps.length > 0 && (
                  <div
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 4,
                      background: 'var(--bg-panel)',
                      padding: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                    }}
                  >
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                      Portable Handshake Steps ({converted.steps.length}):
                    </div>
                    {converted.steps.map((s, idx) => (
                      <div key={s.id} className="mono" style={{ fontSize: 10.5 }}>
                        #{idx + 1} · {formatHandshakeStepSummary(s)}
                      </div>
                    ))}
                  </div>
                )}

                {/* Live Board-Adapted Wiring Diagram Preview */}
                {converted.pinGuide.length > 1 && (
                  <VisualWiringDiagram
                    title={partName.trim() || converted.suggestedName}
                    pinGuide={converted.pinGuide}
                    activePins={converted.pins}
                    handshakeSteps={converted.steps}
                    spiSlave={converted.spiSlave}
                    supplyVoltage={supplyVoltage || converted.suggestedSupplyVoltage}
                    boardType={previewTargetBoardId}
                    compact={true}
                  />
                )}
              </div>

              {/* Catalog Metadata Form (Catalog Mode Only) */}
              {mode === 'catalog' && (
                <div
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-card)',
                    padding: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600 }}>Catalog Entry Metadata</div>
                  <div className="form-grid">
                    <div className="field">
                      <label>Hardware / Handshake Name</label>
                      <input
                        className="input"
                        value={partName}
                        onChange={(e) => setPartName(e.target.value)}
                        placeholder={converted.suggestedName}
                      />
                    </div>
                    <div className="field">
                      <label>Category</label>
                      <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                        <option>Consumer Appliances &amp; Retrofits</option>
                        <option>RF, GPS &amp; Communications</option>
                        <option>Industrial Process &amp; Plant Controls</option>
                        <option>Scientific Detectors &amp; Photonics</option>
                        <option>Temperature &amp; Climate</option>
                        <option>Motion &amp; IMU</option>
                        <option>Switching &amp; Relays</option>
                        <option>Custom</option>
                      </select>
                    </div>
                  </div>
                  <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                    <div className="field">
                      <label>Manufacturer / Target Device</label>
                      <input
                        className="input"
                        value={manufacturer}
                        onChange={(e) => setManufacturer(e.target.value)}
                        placeholder="e.g. Appliance / Board Brand"
                      />
                    </div>
                    <div className="field">
                      <label>Part Number / Model</label>
                      <input
                        className="input mono"
                        value={partNumber}
                        onChange={(e) => setPartNumber(e.target.value)}
                        placeholder="Optional model or chip ID"
                      />
                    </div>
                    <div className="field">
                      <label>Supply / Logic Voltage</label>
                      <input
                        className="input"
                        value={supplyVoltage}
                        onChange={(e) => setSupplyVoltage(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="field">
                    <label>Description</label>
                    <input
                      className="input"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={converted.suggestedDescription}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {mode === 'catalog' ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!converted || saving}
              onClick={() => void handleSaveToCatalog()}
            >
              <Save size={14} /> {saving ? 'Saving to Catalog…' : 'Save Portable Part to Catalog'}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!converted || !portability}
              onClick={handleApplyToComponent}
            >
              <Cpu size={14} /> Apply &amp; Slot Pins for {portability?.targetBoard.short_name ?? 'Board'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
