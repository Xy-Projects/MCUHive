import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  FileUp,
  Globe,
  Layers,
  Pencil,
  Plus,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  buildApplianceRetrofitPlan,
  getDefaultRetrofitSelection,
  isMonitorAdcOption,
  setPendingRetrofitSelection,
  supportsDualPathRetrofit,
  type ControlOption,
  type MonitorOption,
} from '../applianceRetrofit';
import {
  buildBundledBusPlan,
  getBundledBusProfile,
  getDefaultBundledBusSelection,
  setPendingBundledBusSelection,
  type BundledBusSelection,
} from '../bundledBus';
import { ApplianceOptionGroups } from './ApplianceOptionGroups';
import { BundledBusConfigurator } from './BundledBusConfigurator';
import { HandshakeCodeImportModal } from './HandshakeCodeImportModal';
import { formatHandshakeStepSummary } from './HandshakeSequenceEditor';
import { PinWiringGuide } from './PinWiringGuide';
import { VisualWiringDiagram } from './VisualWiringDiagram';
import type {
  CatalogFacet,
  CatalogHardware,
  CatalogValidationReport,
  Device,
} from '../types';

interface CatalogViewProps {
  isOwner: boolean;
  selectedDevice: Device | null;
  refreshTrigger: number;
  focusPart?: { id: string; query: string; seq: number } | null;
  onOpenCustomModal: () => void;
  onOpenCommunityHub?: (opts?: { tab?: 'browse' | 'submit' | 'moderate'; partId?: string }) => void;
  onOverridePart?: (item: CatalogHardware) => void;
  onRefreshCatalog?: () => void;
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
  focusPart,
  onOpenCustomModal,
  onOpenCommunityHub,
  onOverridePart,
  onRefreshCatalog,
  onExportCustom,
  onDeleteCustom,
  onAttachToDevice,
  onCatalogStats,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [source, setSource] = useState('All');
  const [verification, setVerification] = useState('All');
  const [inlineOnly, setInlineOnly] = useState(false);
  const [readyOnly, setReadyOnly] = useState(false);
  const [hideBareIc, setHideBareIc] = useState(false);

  const [pendingPack, setPendingPack] = useState<{
    filename: string;
    items: CatalogHardware[];
    report: CatalogValidationReport;
  } | null>(null);
  const [packStatus, setPackStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [importingPack, setImportingPack] = useState(false);
  const [codeImportOpen, setCodeImportOpen] = useState(false);
  const [retrofitSelections, setRetrofitSelections] = useState<
    Record<string, { control: ControlOption; monitor: MonitorOption }>
  >({});
  const [busSelections, setBusSelections] = useState<Record<string, BundledBusSelection>>({});
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const [items, setItems] = useState<CatalogHardware[]>([]);
  const [pinnedItem, setPinnedItem] = useState<CatalogHardware | null>(null);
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
  const lastFocusSeqRef = useRef<number>(0);

  // Jump directly to a referenced intermediate board / passive from any schematic link
  const jumpToCatalogPart = useCallback((catalogId: string, fallbackQuery?: string) => {
    setCategory('All');
    setSource('All');
    setVerification('All');
    setInlineOnly(false);
    setReadyOnly(false);
    setHideBareIc(false);
    api
      .getCatalogItem(catalogId)
      .then((item) => {
        setPinnedItem(item);
        const q = item.part_number || item.name;
        setSearchInput(q);
        setDebouncedQuery(q);
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.add(item.id);
          return next;
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      })
      .catch(() => {
        const q = fallbackQuery || catalogId;
        setPinnedItem(null);
        setSearchInput(q);
        setDebouncedQuery(q);
      });
  }, []);

  useEffect(() => {
    if (!focusPart || focusPart.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusPart.seq;
    jumpToCatalogPart(focusPart.id, focusPart.query);
  }, [focusPart, jumpToCatalogPart]);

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
          verification,
          inline_only: inlineOnly,
          ready_only: readyOnly,
          hide_bare_ic: hideBareIc,
          limit: PAGE_SIZE,
          offset,
        });
        if (reqId !== reqIdRef.current) return;
        setItems((prev) => {
          const next = append ? [...prev, ...res.items] : res.items;
          if (!append && pinnedItem && debouncedQuery) {
            const exists = next.some((it) => it.id === pinnedItem.id);
            if (!exists) return [pinnedItem, ...next];
          }
          return next;
        });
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
    [debouncedQuery, category, source, verification, inlineOnly, readyOnly, hideBareIc, onCatalogStats, pinnedItem],
  );

  useEffect(() => {
    fetchPage(0, false);
  }, [fetchPage, refreshTrigger]);

  const handleDownloadTemplate = async () => {
    setPackStatus(null);
    try {
      const tpl = await api.getCatalogTemplate();
      const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mcuhive-catalog-pack-template.json';
      a.click();
      URL.revokeObjectURL(url);
      setPackStatus({
        kind: 'ok',
        text: 'Downloaded gold-standard template (mcuhive-catalog-pack-template.json) with annotated I2C & 5V examples.',
      });
    } catch (err) {
      setPackStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to download template',
      });
    }
  };

  const handleSelectPackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPackStatus(null);
    setPendingPack(null);
    try {
      const parsed = JSON.parse(await file.text());
      const packItems = (Array.isArray(parsed) ? parsed : parsed.items) as CatalogHardware[];
      if (!Array.isArray(packItems) || packItems.length === 0) {
        throw new Error('JSON file must contain an "items" array with at least one hardware entry.');
      }
      const report = await api.validateCatalogPack(packItems);
      if (report.valid && report.warning_count === 0) {
        setImportingPack(true);
        const res = await api.importCustomCatalogPack(packItems);
        setPackStatus({
          kind: 'ok',
          text: `Validated & imported ${res.imported_count} part(s) from ${file.name} with 0 warnings.`,
        });
        onRefreshCatalog?.();
      } else {
        setPendingPack({ filename: file.name, items: packItems, report });
      }
    } catch (err) {
      setPackStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to parse or validate catalog pack JSON',
      });
    } finally {
      setImportingPack(false);
      e.target.value = '';
    }
  };

  const handleConfirmPendingImport = async () => {
    if (!pendingPack || !pendingPack.report.valid) return;
    setImportingPack(true);
    setPackStatus(null);
    try {
      const res = await api.importCustomCatalogPack(pendingPack.items);
      setPackStatus({
        kind: 'ok',
        text: `Imported ${res.imported_count} part(s) from ${pendingPack.filename} (${res.warning_count ?? 0} warning(s)).`,
      });
      setPendingPack(null);
      onRefreshCatalog?.();
    } catch (err) {
      setPackStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Catalog pack import failed',
      });
    } finally {
      setImportingPack(false);
    }
  };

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
            Sensors, controllers, relays, motor drivers,{' '}
            <strong>consumer appliance control boards &amp; safe retrofits</strong>, and{' '}
            <strong>{inlineCount.toLocaleString()} basic/inline passives</strong> with adaptive multi-MCU wiring
            guides indexed from 16 sources including Curated, iFixit Appliances, Blakadder, OpenBeken,
            ESPHome Devices, KiCad, Adafruit, Pimoroni, The Pi Hut, Fritzing, M5Stack, SparkFun,
            ESPHome &amp; RadioShack.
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
              placeholder="Search Ninja, Coffee Maker, Keurig, L3G4200D, SCT-013, BME680, 4.7kΩ…"
              value={searchInput}
              onChange={(e) => {
                setPinnedItem(null);
                setSearchInput(e.target.value);
              }}
            />
          </div>
          {onOpenCommunityHub && (
            <button
              className="btn btn-sm"
              style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
              onClick={() => onOpenCommunityHub({ tab: 'browse' })}
              title="Browse, sync, or submit crowdsourced hardware parts, boards & working builds"
            >
              <Globe size={13} /> Community Hub
            </button>
          )}
          {isOwner && (
            <>
              <input
                ref={packInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={handleSelectPackFile}
              />
              <button className="btn btn-sm btn-primary" onClick={onOpenCustomModal}>
                <Plus size={13} /> Add Custom Part
              </button>
              <button
                className="btn btn-sm"
                style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
                onClick={() => setCodeImportOpen(true)}
                title="Upload or paste working Pico C, Arduino .ino, ESP-IDF, or MicroPython handshake code to create a portable cross-board catalog part"
              >
                <FileCode2 size={13} /> Import Code
              </button>
              <button className="btn btn-sm" onClick={() => packInputRef.current?.click()} disabled={importingPack}>
                <FileUp size={13} /> Import Pack
              </button>
              <button
                className="btn btn-sm"
                onClick={handleDownloadTemplate}
                title="Download gold-standard MCUHive Catalog Pack JSON template with examples"
              >
                <FileCode2 size={13} /> Template JSON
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
        <div className="source-pills-strip">
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontWeight: 600, flexShrink: 0 }}>Source:</span>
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

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 11.5,
              cursor: 'pointer',
              padding: '4px 10px',
              borderRadius: 999,
              border: `1px solid ${readyOnly ? 'var(--emerald)' : 'var(--border)'}`,
              background: readyOnly ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-subtle)',
              color: readyOnly ? 'var(--emerald)' : 'var(--text-secondary)',
              fontWeight: 600,
            }}
            title="Show breakouts & modules with native MCUHive drivers or direct GPIO/ADC/PWM I/O"
          >
            <input
              type="checkbox"
              checked={readyOnly}
              onChange={(e) => setReadyOnly(e.target.checked)}
              style={{ margin: 0 }}
            />
            Ready to Run
          </label>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 11.5,
              cursor: 'pointer',
              padding: '4px 10px',
              borderRadius: 999,
              border: `1px solid ${hideBareIc ? 'var(--accent)' : 'var(--border)'}`,
              background: hideBareIc ? 'rgba(56, 189, 248, 0.12)' : 'var(--bg-subtle)',
              color: hideBareIc ? 'var(--accent)' : 'var(--text-secondary)',
              fontWeight: 600,
            }}
            title="Hide raw SMD/DIP KiCad ICs that require a breakout PCB"
          >
            <input
              type="checkbox"
              checked={hideBareIc}
              onChange={(e) => setHideBareIc(e.target.checked)}
              style={{ margin: 0 }}
            />
            Hide Bare ICs
          </label>
          <select
            className="select"
            style={{ fontSize: 11.5, padding: '4px 8px', width: 'auto' }}
            value={verification}
            onChange={(e) => setVerification(e.target.value)}
            title="Filter by pinout verification tier"
          >
            <option value="All">All Trust Tiers</option>
            <option value="verified">✓ Verified Only</option>
            <option value="schematic">Schematic Pinout</option>
            <option value="inferred">Inferred (Silkscreen Check)</option>
          </select>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 11.5,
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
            Inline Passives ({inlineCount.toLocaleString()})
          </label>
        </div>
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
        {(debouncedQuery || category !== 'All' || source !== 'All' || verification !== 'All' || inlineOnly || readyOnly || hideBareIc) && (
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => {
              setSearchInput('');
              setDebouncedQuery('');
              setCategory('All');
              setSource('All');
              setVerification('All');
              setInlineOnly(false);
              setReadyOnly(false);
              setHideBareIc(false);
            }}
          >
            Reset Filters
          </button>
        )}
      </div>

      {packStatus && (
        <div className={`callout ${packStatus.kind === 'ok' ? 'success' : 'error'}`}>
          {packStatus.text}
        </div>
      )}

      {pendingPack && (
        <div
          className={`callout ${pendingPack.report.valid ? 'warning' : 'error'}`}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong>
              Electrical Validation Report — {pendingPack.filename} ({pendingPack.report.total_items} part(s):{' '}
              {pendingPack.report.error_count} error(s), {pendingPack.report.warning_count} warning(s))
            </strong>
            <div style={{ display: 'flex', gap: 6 }}>
              {pendingPack.report.valid && (
                <button
                  className="btn btn-sm btn-primary"
                  disabled={importingPack}
                  onClick={handleConfirmPendingImport}
                >
                  {importingPack ? 'Importing…' : `Import ${pendingPack.report.total_items} Part(s) Anyway`}
                </button>
              )}
              <button className="btn btn-sm" onClick={() => setPendingPack(null)}>
                Dismiss
              </button>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5 }}>
            {pendingPack.report.issues.slice(0, 12).map((iss, idx) => (
              <div key={idx} className="mono">
                <strong style={{ color: iss.severity === 'error' ? 'var(--rose)' : 'var(--amber-text)' }}>
                  [{iss.severity.toUpperCase()}]
                </strong>{' '}
                {iss.item_name || iss.item_id} ({iss.field}): {iss.message}
              </div>
            ))}
          </div>
        </div>
      )}

      {error && <div className="callout error">{error}</div>}

      <div className="catalog-grid">
        {items.map((item) => {
          const isExpanded = expandedIds.has(item.id);
          const i2c = item.i2c_addresses ?? [];
          const busProfile = getBundledBusProfile(item);
          const isBundledBus = Boolean(busProfile);
          const dualPath = !isBundledBus && supportsDualPathRetrofit(item);
          const busSel =
            isExpanded && isBundledBus
              ? (busSelections[item.id] ?? getDefaultBundledBusSelection(item))
              : null;
          const busPlan =
            isExpanded && isBundledBus && busSel
              ? buildBundledBusPlan(item, busSel)
              : null;
          const sel =
            isExpanded && dualPath
              ? (retrofitSelections[item.id] ?? getDefaultRetrofitSelection(item))
              : null;
          const previewMonGpio = sel && !isMonitorAdcOption(sel.monitor) ? 16 : 26;
          const plan =
            isExpanded && dualPath && sel
              ? buildApplianceRetrofitPlan(item, sel.control, sel.monitor, 14, previewMonGpio)
              : null;
          const inlineDefaults = busPlan
            ? busPlan.inlineComponents
            : plan
              ? plan.combinedInline
              : (item.default_inline_components ?? []);
          const effectiveGuide = busPlan
            ? busPlan.pinGuide
            : plan
              ? plan.combinedPinGuide
              : item.pin_guide;
          const effectiveCompanions = busPlan
            ? busPlan.parts
            : plan
              ? plan.combinedParts
              : item.companion_hardware;
          const effectiveWiring = busPlan
            ? busPlan.wiringNote
            : plan
              ? plan.wiringSummary
              : item.wiring_notes;
          const effectiveFormula = busPlan
            ? busPlan.formulaHint
            : plan
              ? plan.formulaSummary
              : item.formula_description;
          return (
            <div
              className="catalog-card"
              key={item.id}
              style={{
                gridColumn: isExpanded ? '1 / -1' : undefined,
                gap: isExpanded ? 11 : 7,
              }}
            >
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
                  {isOwner && onOverridePart && (
                    <button
                      className="btn btn-icon btn-ghost"
                      style={{ width: 24, height: 24 }}
                      title={item.custom ? 'Edit custom part' : 'Customize / override pinout locally'}
                      onClick={() => onOverridePart(item)}
                    >
                      <Pencil size={12} />
                    </button>
                  )}
                  {item.custom && isOwner && (
                    <button
                      className="btn btn-icon btn-ghost"
                      style={{ width: 24, height: 24, color: 'var(--rose)' }}
                      title="Delete custom hardware / revert override"
                      onClick={() => onDeleteCustom(item.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>

              {/* Phase 7: Verification Tier, Form Factor & Driver Support Badges */}
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                {item.verification === 'verified' ? (
                  <span
                    className="tag"
                    style={{ fontSize: 10, color: 'var(--emerald)', borderColor: 'var(--emerald)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                    title="Verified pinout, electrical specs & MCU wiring guide"
                  >
                    <ShieldCheck size={10} /> Verified
                  </span>
                ) : item.verification === 'schematic' ? (
                  <span
                    className="tag"
                    style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                    title="Pinout parsed directly from KiCad/Fritzing schematic or canonical chip table"
                  >
                    <CheckCircle2 size={10} /> Schematic Pinout
                  </span>
                ) : (
                  <span
                    className="tag"
                    style={{ fontSize: 10, color: 'var(--amber-text)', borderColor: 'var(--amber)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                    title="Scraped from vendor listing without a machine-readable pinout — confirm pins against board silkscreen"
                  >
                    <AlertTriangle size={10} /> Verify Silkscreen
                  </span>
                )}

                {item.driver_support === 'native' ? (
                  <span
                    className="tag"
                    style={{ fontSize: 10, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}
                    title="Native sensor/actuator driver bundled in MCUHive firmware agents"
                  >
                    Native Driver
                  </span>
                ) : item.driver_support === 'wiring_only' ? (
                  <span
                    className="tag"
                    style={{ fontSize: 10, color: 'var(--text-muted)' }}
                    title="Full wiring guide & live I2C ACK wiring probe included; specialized sensor driver not yet bundled"
                  >
                    Wiring Guide Only
                  </span>
                ) : (
                  <span className="tag" style={{ fontSize: 10 }}>
                    Direct GPIO / ADC
                  </span>
                )}

                {item.form_factor === 'appliance' && (
                  <span
                    className="tag"
                    style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}
                    title="Consumer appliance retrofit blueprint or decoded control-board PCB — check mains isolation guidance"
                  >
                    Appliance / PCB
                  </span>
                )}
                {item.form_factor === 'bare_ic' && (
                  <span
                    className="tag"
                    style={{ fontSize: 10, color: 'var(--amber-text)', borderColor: 'var(--amber)' }}
                    title="Bare SMD/DIP semiconductor IC — requires breakout PCB & decoupling capacitors"
                  >
                    Bare IC
                  </span>
                )}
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
                  {item.default_config?.spi_slave?.enabled && (
                    <span
                      className="tag mono"
                      style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}
                      title="Portable Hardware SPI Slave Responder — auto-slots SPI pins across boards"
                    >
                      SPI Slave · {item.default_config.spi_slave.rules.length} cmd
                    </span>
                  )}
                  {(item.default_config?.handshake_steps?.length ?? 0) > 0 && (
                    <span
                      className="tag mono"
                      style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}
                      title="Portable cross-board handshake sequence"
                    >
                      {item.default_config.handshake_steps!.length} Handshake Step
                      {item.default_config.handshake_steps!.length === 1 ? '' : 's'}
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

              <p
                style={{
                  margin: 0,
                  fontSize: 12.2,
                  color: 'var(--text-secondary)',
                  lineHeight: 1.45,
                  ...(isExpanded
                    ? {}
                    : {
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }),
                }}
              >
                {item.description}
              </p>

              {/* Compact Collapsed Action Bar (Default — Keeps Search Clean!) */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: isExpanded ? 0 : 'auto', paddingTop: 2 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${isExpanded ? 'btn-primary' : ''}`}
                  onClick={() => toggleExpanded(item.id)}
                >
                  {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  {isExpanded
                    ? 'Hide Wiring & Options'
                    : isBundledBus
                      ? 'Expand Bundled Sensors, Wiring & Bus Channels'
                      : dualPath
                        ? 'Expand Options, Visual Wiring & Parts'
                        : 'Expand Visual Wiring & Pin Guide'}
                </button>

                {item.custom && onOpenCommunityHub && (
                  <button
                    className="btn btn-sm"
                    onClick={() => onOpenCommunityHub({ tab: 'submit', partId: item.id })}
                    title="Submit this custom part to the central MCUHive Community Catalog"
                  >
                    <Share2 size={13} /> Share to Hub
                  </button>
                )}

                {selectedDevice && selectedDevice.permissions.can_configure && (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      if (isBundledBus) {
                        const chosen = busSelections[item.id] ?? getDefaultBundledBusSelection(item);
                        if (chosen) setPendingBundledBusSelection(item.id, chosen);
                      } else if (dualPath) {
                        const chosen = retrofitSelections[item.id] ?? getDefaultRetrofitSelection(item);
                        setPendingRetrofitSelection(item.id, chosen);
                      }
                      onAttachToDevice(selectedDevice, item);
                    }}
                  >
                    <Cpu size={13} />
                    {busPlan
                      ? `Attach (${busPlan.enabledChannels.length} Ch) to ${selectedDevice.name}`
                      : plan?.controlChannel && plan?.monitorChannel
                        ? `Attach Both to ${selectedDevice.name}`
                        : `Attach to ${selectedDevice.name}`}
                  </button>
                )}
              </div>

              {/* Expanded Details: Options, Visual Wiring Schematic, Pin Guide, Inline Passives & Parts */}
              {isExpanded && (
                <>
                  {isBundledBus && busSel && (
                    <BundledBusConfigurator
                      item={item}
                      selection={busSel}
                      compact={true}
                      onChange={(nextSel) =>
                        setBusSelections((prev) => ({
                          ...prev,
                          [item.id]: nextSel,
                        }))
                      }
                    />
                  )}

                  {dualPath && sel && (
                    <ApplianceOptionGroups
                      item={item}
                      compact={true}
                      control={sel.control}
                      monitor={sel.monitor}
                      controlGpio={14}
                      monitorGpio={previewMonGpio}
                      onChangeControl={(nextCtrl) =>
                        setRetrofitSelections((prev) => ({
                          ...prev,
                          [item.id]: { control: nextCtrl, monitor: sel.monitor },
                        }))
                      }
                      onChangeMonitor={(nextMon) =>
                        setRetrofitSelections((prev) => ({
                          ...prev,
                          [item.id]: { control: sel.control, monitor: nextMon },
                        }))
                      }
                    />
                  )}

                  {effectiveGuide && effectiveGuide.length > 0 && (
                    <VisualWiringDiagram
                      title={item.name}
                      pinGuide={effectiveGuide}
                      activePins={
                        busPlan
                          ? busPlan.pins
                          : plan
                            ? plan.combinedActivePins
                            : item.pin_requirements.map((r) => ({
                                role: r.role,
                                gpio: r.recommended_gpio,
                                mode: r.mode,
                              }))
                      }
                      handshakeSteps={item.default_config?.handshake_steps}
                      spiSlave={item.default_config?.spi_slave}
                      inlineComponents={inlineDefaults}
                      retrofitPlan={plan}
                      bundledBusPlan={busPlan}
                      supplyVoltage={item.supply_voltage}
                      imageUrl={item.image_url}
                      datasheetUrl={item.datasheet_url}
                      onInspectCatalogPart={jumpToCatalogPart}
                    />
                  )}

                  {busPlan ? (
                    <div className="pin-badges">
                      {busPlan.pins.map((p) => (
                        <span key={`${p.role}-${p.gpio}`} className="pin-pill mono">
                          GP{p.gpio} · {p.role} ({p.mode})
                        </span>
                      ))}
                      <span className="pin-pill mono" style={{ color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                        {busPlan.enabledChannels.length} channels on 1 shared bus ({busPlan.protocol})
                      </span>
                    </div>
                  ) : plan ? (
                    <div className="pin-badges">
                      {plan.combinedActivePins.map((p) => (
                        <span key={`${p.role}-${p.gpio}`} className="pin-pill mono">
                          GP{p.gpio} · {p.role} ({p.mode})
                        </span>
                      ))}
                    </div>
                  ) : item.pin_requirements.length > 0 ? (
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
                    <strong>Wiring:</strong> {effectiveWiring}
                    {effectiveFormula && (
                      <div className="mono" style={{ marginTop: 3, color: 'var(--amber-text)', fontSize: 11 }}>
                        {effectiveFormula}
                      </div>
                    )}
                  </div>

                  {effectiveGuide && effectiveGuide.length > 0 && (
                    <PinWiringGuide
                      guide={effectiveGuide}
                      activePins={plan ? plan.combinedActivePins : undefined}
                      defaultOpen={true}
                      compact={true}
                    />
                  )}

                  {((item.default_config?.handshake_steps?.length ?? 0) > 0 ||
                    item.default_config?.spi_slave?.enabled) && (
                    <div className="companion-box">
                      <div className="companion-header" style={{ justifyContent: 'space-between' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <FileCode2 size={11} />
                          Portable Handshake Blueprint (auto-slots to any board)
                        </span>
                        <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                          {item.default_config?.spi_slave?.enabled
                            ? `SPI Slave Mode ${item.default_config.spi_slave.spi_mode ?? 0} · ${item.default_config.spi_slave.rules.length} cmd rule${item.default_config.spi_slave.rules.length === 1 ? '' : 's'}`
                            : `${item.default_config?.handshake_steps?.length ?? 0} init step${(item.default_config?.handshake_steps?.length ?? 0) === 1 ? '' : 's'}`}
                        </span>
                      </div>

                      {item.default_config?.spi_slave?.enabled && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {item.default_config.spi_slave.rules.map((r, idx) => (
                            <div
                              key={r.id || idx}
                              className="mono"
                              style={{
                                fontSize: 10.5,
                                color: 'var(--text-secondary)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                flexWrap: 'wrap',
                                opacity: r.enabled === false ? 0.55 : 1,
                              }}
                            >
                              <span className="badge-required" style={{ fontSize: 9.5 }}>
                                CMD {r.command_hex}
                              </span>
                              <strong style={{ color: 'var(--text-primary)' }}>
                                {r.name || `Rule ${idx + 1}`}
                              </strong>
                              <span>
                                → {r.dummy_bytes > 0 ? `${r.dummy_bytes} dummy + ` : ''}
                                {r.response_mode === 'lut_random'
                                  ? `${r.total_length ?? 128}B Dynamic LUT + xorshift32`
                                  : r.response_hex
                                    ? `${r.response_hex.slice(0, 26)}${r.response_hex.length > 26 ? '…' : ''}`
                                    : '(ack only)'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {(item.default_config?.handshake_steps?.length ?? 0) > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          {(item.default_config?.handshake_steps ?? []).slice(0, 8).map((step, idx) => (
                            <div
                              key={idx}
                              className="mono"
                              style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}
                            >
                              {idx + 1}. {formatHandshakeStepSummary(step)}
                            </div>
                          ))}
                          {(item.default_config?.handshake_steps?.length ?? 0) > 8 && (
                            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              + {(item.default_config?.handshake_steps?.length ?? 0) - 8} more step(s)
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {inlineDefaults.length > 0 && (
                    <div className="companion-box">
                      <div className="companion-header">
                        <Zap size={11} />
                        {plan
                          ? `Inline Passives for Selected Options (${inlineDefaults.length})`
                          : `Recommended Inline Passives (${inlineDefaults.length})`}
                      </div>
                      {inlineDefaults.map((inl) => (
                        <div
                          key={inl.id}
                          style={{
                            fontSize: 11,
                            color: 'var(--text-secondary)',
                            lineHeight: 1.4,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div>
                            <strong style={{ color: 'var(--text-primary)' }}>
                              {inl.quantity > 1 ? `${inl.quantity}× ` : ''}
                              {inl.value || inl.name}
                            </strong>{' '}
                            <span className="mono" style={{ fontSize: 10, color: 'var(--accent)' }}>
                              [{inl.placement.replace(/_/g, ' ')}]
                            </span>{' '}
                            — {inl.notes}
                          </div>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                            {inl.catalog_id && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ fontSize: 10, padding: '1px 6px' }}
                                onClick={() => jumpToCatalogPart(inl.catalog_id!, inl.name)}
                                title="Open this intermediate part in the catalog"
                              >
                                Catalog ↗
                              </button>
                            )}
                            {inl.purchase_url && (
                              <a
                                href={inl.purchase_url}
                                target="_blank"
                                rel="noreferrer"
                                className="buy-link"
                                style={{ fontSize: 10, padding: '1px 6px' }}
                              >
                                {inl.vendor ?? 'Buy'} <ExternalLink size={10} />
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {effectiveCompanions.length > 0 && (
                    <div className="companion-box">
                      <div className="companion-header">
                        <Layers size={11} />
                        {plan
                          ? `Required Parts & Modules for Selected Options (${effectiveCompanions.length})`
                          : `Secondary / Companion Boards (${effectiveCompanions.length})`}
                      </div>
                      {effectiveCompanions.map((sub, idx) => (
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
                </>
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

      {codeImportOpen && (
        <HandshakeCodeImportModal
          mode="catalog"
          defaultTargetBoardId={selectedDevice?.board_type ?? 'pico_w'}
          onClose={() => setCodeImportOpen(false)}
          onSavedToCatalog={(saved) => {
            setCodeImportOpen(false);
            setPinnedItem(saved);
            setExpandedIds((prev) => {
              const next = new Set(prev);
              next.add(saved.id);
              return next;
            });
            setPackStatus({
              kind: 'ok',
              text: `Imported portable handshake "${saved.name}" into the Hardware Catalog — ready to slot onto any MCU board!`,
            });
            onRefreshCatalog?.();
          }}
        />
      )}
    </div>
  );
};
