import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Layers,
  Plus,
  Search,
  Trash2,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { PinWiringGuide } from './PinWiringGuide';
import type { CatalogFacet, CatalogHardware, Device } from '../types';

interface CatalogViewProps {
  isOwner: boolean;
  selectedDevice: Device | null;
  refreshTrigger: number;
  onOpenCustomModal: () => void;
  onImportPack: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onExportCustom: () => void;
  onDeleteCustom: (id: string) => void;
  onAttachToDevice: (device: Device, item: CatalogHardware) => void;
  onCatalogStats?: (total: number, inlineCount: number) => void;
}

const PAGE_SIZE = 48;

export const CatalogView: React.FC<CatalogViewProps> = ({
  isOwner,
  selectedDevice,
  refreshTrigger,
  onOpenCustomModal,
  onImportPack,
  onExportCustom,
  onDeleteCustom,
  onAttachToDevice,
  onCatalogStats,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [source, setSource] = useState('All');
  const [inlineOnly, setInlineOnly] = useState(false);

  const [items, setItems] = useState<CatalogHardware[]>([]);
  const [totalMatching, setTotalMatching] = useState(0);
  const [totalCatalog, setTotalCatalog] = useState(0);
  const [inlineCount, setInlineCount] = useState(0);
  const [categories, setCategories] = useState<CatalogFacet[]>([]);
  const [sources, setSources] = useState<CatalogFacet[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const packInputRef = useRef<HTMLInputElement | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 200);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const fetchPage = useCallback(
    async (offset: number, append: boolean) => {
      const reqId = ++reqIdRef.current;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.listCatalog({
          q: debouncedQuery || undefined,
          category,
          source,
          inline_only: inlineOnly,
          limit: PAGE_SIZE,
          offset,
        });
        if (reqId !== reqIdRef.current) return;
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotalMatching(res.total);
        setTotalCatalog(res.total_catalog_count);
        setInlineCount(res.inline_part_count);
        setCategories(res.categories);
        setSources(res.sources);
        onCatalogStats?.(res.total_catalog_count, res.inline_part_count);
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to load catalog');
      } finally {
        if (reqId === reqIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [debouncedQuery, category, source, inlineOnly, onCatalogStats],
  );

  useEffect(() => {
    fetchPage(0, false);
  }, [fetchPage, refreshTrigger]);

  const hasMore = items.length < totalMatching;

  return (
    <div className="catalog-page">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 14,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 19 }}>
            Hardware & Electronics Catalog ({totalCatalog.toLocaleString()} Parts)
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            Sensors, controllers, relays, motor drivers, displays, and{' '}
            <strong>{inlineCount.toLocaleString()} basic/inline passives</strong> with Pin-by-Pin Pico wiring
            guides indexed from Curated, KiCad, Adafruit, Pimoroni, The Pi Hut, Fritzing, M5Stack, SparkFun,
            ESPHome, DFRobot, RadioShack &amp; Seeed Studio.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                color: 'var(--text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              className="input"
              style={{ width: 310, paddingLeft: 30 }}
              placeholder="Search L3G4200D, 02A14, SCT-013, HW-803, BME680, 4.7kΩ, 0x68…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          {isOwner && (
            <>
              <input
                ref={packInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={onImportPack}
              />
              <button className="btn btn-sm btn-primary" onClick={onOpenCustomModal}>
                <Plus size={13} /> Add Custom Part
              </button>
              <button className="btn btn-sm" onClick={() => packInputRef.current?.click()}>
                <FileUp size={13} /> Import Pack
              </button>
              <button className="btn btn-sm" onClick={onExportCustom}>
                <Download size={13} /> Export Custom
              </button>
            </>
          )}
        </div>
      </div>

      {/* Source filter + Inline Passive quick toggle */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 600 }}>Source:</span>
          <button
            className={`category-pill ${source === 'All' ? 'active' : ''}`}
            onClick={() => setSource('All')}
          >
            All ({totalCatalog.toLocaleString()})
          </button>
          {sources.map((src) => (
            <button
              key={src.name}
              className={`category-pill ${source === src.name ? 'active' : ''}`}
              onClick={() => setSource(src.name)}
            >
              {src.name} ({src.count.toLocaleString()})
            </button>
          ))}
        </div>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12,
            cursor: 'pointer',
            padding: '4px 10px',
            borderRadius: 999,
            border: `1px solid ${inlineOnly ? 'var(--accent)' : 'var(--border)'}`,
            background: inlineOnly ? 'rgba(56, 189, 248, 0.12)' : 'var(--bg-subtle)',
            color: inlineOnly ? 'var(--accent)' : 'var(--text-secondary)',
            fontWeight: 600,
          }}
        >
          <input
            type="checkbox"
            checked={inlineOnly}
            onChange={(e) => setInlineOnly(e.target.checked)}
            style={{ margin: 0 }}
          />
          Inline / Basic Passives Only ({inlineCount.toLocaleString()})
        </label>
      </div>

      {/* Category pills with counts */}
      <div className="category-pills">
        <button
          className={`category-pill ${category === 'All' ? 'active' : ''}`}
          onClick={() => setCategory('All')}
        >
          All Categories
        </button>
        {categories.map((cat) => (
          <button
            key={cat.name}
            className={`category-pill ${category === cat.name ? 'active' : ''}`}
            onClick={() => setCategory(cat.name)}
          >
            {cat.name} ({cat.count.toLocaleString()})
          </button>
        ))}
      </div>

      {/* Results status bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
        <span>
          {loading
            ? 'Searching catalog…'
            : `Showing ${items.length.toLocaleString()} of ${totalMatching.toLocaleString()} matching part${totalMatching === 1 ? '' : 's'}`}
          {debouncedQuery ? ` for "${debouncedQuery}"` : ''}
        </span>
        {(debouncedQuery || category !== 'All' || source !== 'All' || inlineOnly) && (
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => {
              setSearchInput('');
              setDebouncedQuery('');
              setCategory('All');
              setSource('All');
              setInlineOnly(false);
            }}
          >
            Reset Filters
          </button>
        )}
      </div>

      {error && <div className="callout error">{error}</div>}

      <div className="catalog-grid">
        {items.map((item) => {
          const i2c = item.i2c_addresses ?? [];
          const inlineDefaults = item.default_inline_components ?? [];
          return (
            <div className="catalog-card" key={item.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div style={{ display: 'flex', gap: 10, minWidth: 0, flex: 1 }}>
                  {item.image_url && (
                    <img
                      src={item.image_url}
                      alt={item.name}
                      loading="lazy"
                      style={{
                        width: 48,
                        height: 48,
                        objectFit: 'cover',
                        borderRadius: 6,
                        border: '1px solid var(--border)',
                        flexShrink: 0,
                        background: 'var(--bg-subtle)',
                      }}
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ fontSize: 14, lineHeight: 1.3, display: 'block' }}>
                      {item.name}
                    </strong>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                      {item.manufacturer} · {item.part_number}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 0 }}>
                  {item.source && (
                    <span
                      className="tag"
                      style={{
                        fontSize: 10,
                        color: item.custom || item.source === 'Curated' ? 'var(--accent)' : 'var(--text-secondary)',
                        borderColor: item.custom || item.source === 'Curated' ? 'var(--accent)' : undefined,
                      }}
                    >
                      {item.custom ? 'Custom' : item.source}
                    </span>
                  )}
                  <span className="tag" style={{ fontSize: 10 }}>{item.category}</span>
                  {item.custom && isOwner && (
                    <button
                      className="btn btn-icon btn-ghost"
                      style={{ width: 24, height: 24, color: 'var(--rose)' }}
                      title="Delete custom hardware"
                      onClick={() => onDeleteCustom(item.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="tag" style={{ color: 'var(--amber-text)', borderColor: 'var(--amber)' }}>
                    <Zap size={10} style={{ marginRight: 4 }} />
                    {item.supply_voltage}
                  </span>
                  {item.is_inline_part && (
                    <span className="tag" style={{ color: 'var(--emerald)', borderColor: 'var(--emerald)', fontSize: 10 }}>
                      Inline / Passive{item.electrical_value ? ` · ${item.electrical_value}` : ''}
                    </span>
                  )}
                  {i2c.length > 0 && (
                    <span className="tag mono" style={{ fontSize: 10 }}>
                      I2C {i2c.slice(0, 3).join(', ')}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {item.datasheet_url && (
                    <a
                      href={item.datasheet_url}
                      target="_blank"
                      rel="noreferrer"
                      className="buy-link"
                      style={{ fontSize: 10.5 }}
                    >
                      <FileText size={10} /> Datasheet
                    </a>
                  )}
                  {item.purchase_url && (
                    <a
                      href={item.purchase_url}
                      target="_blank"
                      rel="noreferrer"
                      className="buy-link"
                    >
                      {item.vendor ?? 'Buy'} <ExternalLink size={10} />
                    </a>
                  )}
                </div>
              </div>

              <p style={{ margin: 0, fontSize: 12.2, color: 'var(--text-secondary)', lineHeight: 1.48 }}>
                {item.description}
              </p>

              {item.pin_requirements.length > 0 ? (
                <div className="pin-badges">
                  {item.pin_requirements.map((req) => (
                    <span key={req.role} className="pin-pill mono">
                      GP{req.recommended_gpio} · {req.role} ({req.mode})
                    </span>
                  ))}
                </div>
              ) : (
                <div className="pin-badges">
                  <span className="pin-pill mono" style={{ opacity: 0.85 }}>
                    Inline / Power-Rail Part (attach onto any component pin)
                  </span>
                </div>
              )}

              <div className="callout" style={{ fontSize: 11.5, padding: '7px 10px' }}>
                <strong>Wiring:</strong> {item.wiring_notes}
                {item.formula_description && (
                  <div className="mono" style={{ marginTop: 3, color: 'var(--amber-text)', fontSize: 11 }}>
                    {item.formula_description}
                  </div>
                )}
              </div>

              {item.pin_guide && item.pin_guide.length > 0 && (
                <PinWiringGuide guide={item.pin_guide} defaultOpen={false} compact={true} />
              )}

              {inlineDefaults.length > 0 && (
                <div className="companion-box">
                  <div className="companion-header">
                    <Zap size={11} />
                    Recommended Inline Passives ({inlineDefaults.length})
                  </div>
                  {inlineDefaults.map((inl) => (
                    <div key={inl.id} style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                      <strong style={{ color: 'var(--text-primary)' }}>
                        {inl.quantity > 1 ? `${inl.quantity}× ` : ''}
                        {inl.value || inl.name}
                      </strong>{' '}
                      <span className="mono" style={{ fontSize: 10, color: 'var(--accent)' }}>
                        [{inl.placement.replace(/_/g, ' ')}]
                      </span>{' '}
                      — {inl.notes}
                    </div>
                  ))}
                </div>
              )}

              {item.companion_hardware.length > 0 && (
                <div className="companion-box">
                  <div className="companion-header">
                    <Layers size={11} />
                    Secondary / Companion Boards ({item.companion_hardware.length})
                  </div>
                  {item.companion_hardware.map((sub, idx) => (
                    <div className="companion-item" key={idx}>
                      <div className="companion-item-top">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                          <span className={sub.required ? 'badge-required' : 'badge-optional'}>
                            {sub.required ? 'Required' : 'Optional'}
                          </span>
                          <strong style={{ fontSize: 11.5 }}>{sub.name}</strong>
                        </div>
                        {sub.purchase_url && (
                          <a
                            href={sub.purchase_url}
                            target="_blank"
                            rel="noreferrer"
                            className="buy-link"
                            style={{ fontSize: 10, padding: '1px 6px' }}
                          >
                            {sub.vendor ?? 'Buy'} <ExternalLink size={10} />
                          </a>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                        {sub.connection}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {selectedDevice && selectedDevice.permissions.can_configure && (
                <button
                  className="btn btn-sm"
                  style={{ marginTop: 'auto', alignSelf: 'flex-start' }}
                  onClick={() => onAttachToDevice(selectedDevice, item)}
                >
                  <Cpu size={13} />
                  Attach to {selectedDevice.name}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {!loading && items.length === 0 && (
        <div className="callout" style={{ textAlign: 'center', padding: 24 }}>
          No catalog parts matched your current search and filters. Try broadening your search or clicking{' '}
          <strong>Reset Filters</strong>.
        </div>
      )}

      {hasMore && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '8px 0 24px' }}>
          <button
            className="btn btn-primary"
            disabled={loadingMore}
            onClick={() => fetchPage(items.length, true)}
          >
            {loadingMore
              ? 'Loading more parts…'
              : `Load More Parts (${(totalMatching - items.length).toLocaleString()} remaining)`}
          </button>
        </div>
      )}
    </div>
  );
};
