import React, { useRef, useState } from 'react';
import { Image, Layers, Plus, Save, Trash2, Upload, X } from 'lucide-react';
import { api } from '../api';
import type { MapZone, Site } from '../types';

const ZONE_COLORS = ['#38bdf8', '#10b981', '#a78bfa', '#f59e0b', '#fb7185', '#f97316'];

interface FloorplanEditorModalProps {
  site: Site;
  onClose: () => void;
  onSaved: (updatedSite: Site) => void;
}

export const FloorplanEditorModal: React.FC<FloorplanEditorModalProps> = ({
  site,
  onClose,
  onSaved,
}) => {
  const [floorplan, setFloorplan] = useState(site.floorplan_data_url || '');
  const [zones, setZones] = useState<MapZone[]>(site.zones ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleUploadImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2_500_000) {
      setError('Floorplan image must be smaller than 2.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFloorplan(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const addZone = () => {
    const idx = zones.length;
    setZones((prev) => [
      ...prev,
      {
        id: `z-${Date.now().toString(36)}`,
        name: `Room ${idx + 1}`,
        x: 10 + (idx % 3) * 28,
        y: 14 + Math.floor(idx / 3) * 38,
        width: 32,
        height: 34,
        color: ZONE_COLORS[idx % ZONE_COLORS.length],
      },
    ]);
  };

  const updateZone = (idx: number, patch: Partial<MapZone>) => {
    setZones((prev) => prev.map((z, i) => (i === idx ? { ...z, ...patch } : z)));
  };

  const removeZone = (idx: number) => {
    setZones((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    setError(null);
    setSaving(true);
    try {
      const updated = await api.updateSiteFloorplan(site.id, {
        floorplan_data_url: floorplan,
        zones,
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save floorplan & zones');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Image size={17} color="var(--accent)" />
            Floorplan & Room Zones — {site.name}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {error && <div className="callout error">{error}</div>}

          {/* Floorplan Image / SVG Upload */}
          <div className="comp-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <strong style={{ fontSize: 13.5 }}>Custom Site Floorplan (PNG / JPG / WebP / SVG)</strong>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  Rendered softly behind your Pico nodes and saved cleanly in site exports.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg"
                  style={{ display: 'none' }}
                  onChange={handleUploadImage}
                />
                <button type="button" className="btn btn-sm btn-primary" onClick={() => fileRef.current?.click()}>
                  <Upload size={13} /> {floorplan ? 'Replace Floorplan' : 'Upload Floorplan'}
                </button>
                {floorplan && (
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => setFloorplan('')}>
                    <Trash2 size={13} /> Clear
                  </button>
                )}
              </div>
            </div>

            {floorplan && (
              <div
                style={{
                  position: 'relative',
                  height: 180,
                  background: 'var(--bg-root)',
                  border: 'var(--border-width) solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  overflow: 'hidden',
                }}
              >
                <img
                  src={floorplan}
                  alt="Site floorplan preview"
                  style={{ width: '100%', height: '100%', objectFit: 'contain', opacity: 0.7 }}
                />
                {zones.map((z) => (
                  <div
                    key={z.id}
                    className="map-zone-box"
                    style={{
                      left: `${z.x}%`,
                      top: `${z.y}%`,
                      width: `${z.width}%`,
                      height: `${z.height}%`,
                      borderColor: z.color,
                      background: `${z.color}18`,
                    }}
                  >
                    <span className="map-zone-label" style={{ color: z.color, fontSize: 9 }}>
                      {z.name}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Room Zones Editor */}
          <div className="comp-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Layers size={14} color="var(--accent)" />
                Editable Room Zones ({zones.length})
              </strong>
              <button type="button" className="btn btn-sm" onClick={addZone}>
                <Plus size={13} /> Add Room Zone
              </button>
            </div>

            {zones.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                No room zones yet. Click <strong>Add Room Zone</strong> to draw labeled rooms on your map.
              </div>
            ) : (
              zones.map((z, idx) => (
                <div
                  key={z.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1.4fr 74px 74px 74px 74px 44px 32px',
                    gap: 8,
                    alignItems: 'end',
                  }}
                >
                  <div className="field">
                    <label>Room Name</label>
                    <input
                      className="input"
                      value={z.name}
                      onChange={(e) => updateZone(idx, { name: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>X %</label>
                    <input
                      type="number"
                      min={0}
                      max={90}
                      className="input mono"
                      value={z.x}
                      onChange={(e) => updateZone(idx, { x: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>Y %</label>
                    <input
                      type="number"
                      min={0}
                      max={90}
                      className="input mono"
                      value={z.y}
                      onChange={(e) => updateZone(idx, { y: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>W %</label>
                    <input
                      type="number"
                      min={8}
                      max={100}
                      className="input mono"
                      value={z.width}
                      onChange={(e) => updateZone(idx, { width: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>H %</label>
                    <input
                      type="number"
                      min={8}
                      max={100}
                      className="input mono"
                      value={z.height}
                      onChange={(e) => updateZone(idx, { height: Number(e.target.value) })}
                    />
                  </div>
                  <div className="field">
                    <label>Color</label>
                    <input
                      type="color"
                      value={z.color}
                      onChange={(e) => updateZone(idx, { color: e.target.value })}
                      style={{
                        width: 40,
                        height: 34,
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    style={{ color: 'var(--rose)' }}
                    onClick={() => removeZone(idx)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSave}>
            <Save size={14} /> {saving ? 'Saving…' : 'Save Floorplan & Zones'}
          </button>
        </div>
      </div>
    </div>
  );
};
