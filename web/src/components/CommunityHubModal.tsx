import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type {
  CatalogHardware,
  CatalogValidationIssue,
  CommunityHubConfig,
  CommunitySubmission,
  Device,
  DeviceBlueprint,
} from '../types';

interface CommunityHubModalProps {
  isOwner: boolean;
  devices: Device[];
  customParts: CatalogHardware[];
  initialTab?: 'browse' | 'submit' | 'moderate';
  initialDeviceId?: string | null;
  initialPartId?: string | null;
  onClose: () => void;
  onCatalogSynced: () => void;
  onUseProjectBlueprint?: (bp: DeviceBlueprint) => void;
  onApplyProjectToAdoptedMcu?: (sub: CommunitySubmission, bp: DeviceBlueprint) => void;
  onOpenInProjectBuilder?: (sub: CommunitySubmission) => void;
}

export const CommunityHubModal: React.FC<CommunityHubModalProps> = ({
  isOwner,
  devices,
  customParts,
  initialTab = 'browse',
  initialDeviceId = null,
  initialPartId = null,
  onClose,
  onCatalogSynced,
  onUseProjectBlueprint,
  onApplyProjectToAdoptedMcu,
  onOpenInProjectBuilder,
}) => {
  const [tab, setTab] = useState<'browse' | 'submit' | 'moderate'>(initialTab);
  const [hubConfig, setHubConfig] = useState<CommunityHubConfig | null>(null);
  const [hubUrlDraft, setHubUrlDraft] = useState('');
  const [acceptIntakeDraft, setAcceptIntakeDraft] = useState(true);
  const [savingCfg, setSavingCfg] = useState(false);

  // Browse state
  const [feedItems, setFeedItems] = useState<CommunitySubmission[]>([]);
  const [feedKind, setFeedKind] = useState<'all' | 'project' | 'catalog_part' | 'board_profile'>('all');
  const [feedSearch, setFeedSearch] = useState('');
  const [feedRemoteOk, setFeedRemoteOk] = useState<boolean | null>(null);
  const [feedRemoteErr, setFeedRemoteErr] = useState<string | null>(null);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Submit state
  const [subKind, setSubKind] = useState<'project' | 'catalog_part' | 'board_profile'>(
    initialPartId ? 'catalog_part' : 'project',
  );
  const [deviceId, setDeviceId] = useState<string>(initialDeviceId ?? devices[0]?.id ?? '');
  const [partId, setPartId] = useState<string>(initialPartId ?? customParts[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [contributor, setContributor] = useState('');
  const [contributorUrl, setContributorUrl] = useState('');
  const [category, setCategory] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [hardwareNotes, setHardwareNotes] = useState('');
  const [testedHw, setTestedHw] = useState(true);
  const [boardJsonDraft, setBoardJsonDraft] = useState(
    JSON.stringify(
      {
        id: 'custom_esp32_board',
        name: 'Custom ESP32 Dev Board',
        short_name: 'Custom ESP32',
        family: 'esp32',
        chip: 'ESP32-S3',
        logic_voltage_v: 3.3,
        adc_max_v: 3.3,
        adc_bits: 12,
        gpio_max_ma: 20,
        five_volt_tolerant: false,
        has_wifi: true,
        valid_gpios: [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
        adc_gpios: [1, 2, 4, 5, 6, 7, 8, 9, 10],
        default_i2c_sda: 8,
        default_i2c_scl: 9,
      },
      null,
      2,
    ),
  );
  const [previewData, setPreviewData] = useState<{
    valid: boolean;
    issues: CatalogValidationIssue[];
    submission: CommunitySubmission;
    github_issue_url: string;
  } | null>(null);
  const [submitResult, setSubmitResult] = useState<{
    submission: CommunitySubmission;
    hub_relay?: { attempted: boolean; ok: boolean; message: string; hub_url: string };
    github_issue_url: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Moderation state
  const [queue, setQueue] = useState<CommunitySubmission[]>([]);
  const [queueFilter, setQueueFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await api.getCommunityConfig();
      setHubConfig(cfg);
      setHubUrlDraft(cfg.hub_url);
      setAcceptIntakeDraft(cfg.accept_public_intake);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const loadFeed = useCallback(async () => {
    setLoadingFeed(true);
    try {
      const res = await api.browseCommunityFeed({ kind: feedKind, q: feedSearch });
      setFeedItems(res.items);
      setFeedRemoteOk(res.remote_ok);
      setFeedRemoteErr(res.remote_error ?? null);
    } catch (e) {
      setFeedRemoteErr(e instanceof Error ? e.message : 'Failed to load feed');
    } finally {
      setLoadingFeed(false);
    }
  }, [feedKind, feedSearch]);

  const loadQueue = useCallback(async () => {
    if (!isOwner) return;
    setLoadingQueue(true);
    try {
      const rows = await api.listCommunitySubmissions({ status: queueFilter });
      setQueue(rows);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingQueue(false);
    }
  }, [isOwner, queueFilter]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (tab === 'browse') loadFeed();
    if (tab === 'moderate') loadQueue();
  }, [tab, loadFeed, loadQueue]);

  // Pre-fill title/summary when selecting a device or part
  useEffect(() => {
    if (subKind === 'project' && deviceId) {
      const dev = devices.find((d) => d.id === deviceId);
      if (dev && !title) {
        setTitle(`${dev.name} (${dev.board_type})`);
      }
    } else if (subKind === 'catalog_part' && partId) {
      const p = customParts.find((c) => c.id === partId);
      if (p && !title) {
        setTitle(p.name);
        setCategory(p.category);
      }
    }
  }, [subKind, deviceId, partId, devices, customParts]);

  const buildRequestPayload = (mode: 'preview' | 'local_and_hub' | 'local_only') => {
    const tags = tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    let boardProfile: Record<string, unknown> | undefined;
    if (subKind === 'board_profile') {
      boardProfile = JSON.parse(boardJsonDraft) as Record<string, unknown>;
    }
    return {
      submission_kind: subKind,
      title: title.trim(),
      summary: summary.trim(),
      contributor: contributor.trim(),
      contributor_url: contributorUrl.trim() || undefined,
      category: category.trim(),
      tags,
      tested_on_hardware: testedHw,
      device_id: subKind === 'project' ? deviceId : undefined,
      catalog_item_id: subKind === 'catalog_part' ? partId : undefined,
      board_profile: boardProfile,
      hardware_notes: hardwareNotes.trim(),
      mode,
    };
  };

  const handlePreview = async () => {
    setActionMsg(null);
    setSubmitResult(null);
    setSubmitting(true);
    try {
      const res = await api.submitCommunity(buildRequestPayload('preview'));
      setPreviewData({
        valid: Boolean(res.valid),
        issues: res.issues ?? [],
        submission: res.submission,
        github_issue_url: res.github_issue_url,
      });
    } catch (e) {
      setActionMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Preview failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (mode: 'local_and_hub' | 'local_only') => {
    setActionMsg(null);
    setSubmitting(true);
    try {
      const res = await api.submitCommunity(buildRequestPayload(mode));
      setSubmitResult({
        submission: res.submission,
        hub_relay: res.hub_relay,
        github_issue_url: res.github_issue_url,
      });
      setPreviewData(null);
      loadConfig();
      if (isOwner) loadQueue();
    } catch (e) {
      setActionMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Submission failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadPack = (sub: CommunitySubmission) => {
    const blob = new Blob([JSON.stringify(sub, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mcuhive-community-${sub.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSyncHub = async () => {
    setActionMsg(null);
    setSyncing(true);
    try {
      const res = await api.syncCommunityFromHub();
      setActionMsg({
        kind: 'ok',
        text: `Synced ${res.synced_parts} validated community part(s) and ${res.synced_submissions} build(s) from ${res.hub_url}.`,
      });
      onCatalogSynced();
      loadFeed();
      loadConfig();
    } catch (e) {
      setActionMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Sync failed' });
    } finally {
      setSyncing(false);
    }
  };

  const handleImportPart = async (sub: CommunitySubmission) => {
    const item = sub.payload?.item as CatalogHardware | undefined;
    if (!item) return;
    setActionMsg(null);
    try {
      await api.importCommunityPart(item);
      setActionMsg({ kind: 'ok', text: `Imported '${item.name}' into your local MCUHive catalog!` });
      onCatalogSynced();
    } catch (e) {
      setActionMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Import failed' });
    }
  };

  const handleReview = async (id: string, status: 'approved' | 'rejected') => {
    setActionMsg(null);
    try {
      const res = await api.reviewCommunitySubmission(id, status, reviewNotes[id] ?? '');
      setActionMsg({
        kind: 'ok',
        text:
          status === 'approved'
            ? `Approved '${res.submission.title}'${res.promoted_parts > 0 ? ` and promoted ${res.promoted_parts} part(s) to live catalog` : ''}!`
            : `Marked '${res.submission.title}' as rejected.`,
      });
      if (res.promoted_parts > 0) onCatalogSynced();
      loadQueue();
      loadConfig();
    } catch (e) {
      setActionMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Review failed' });
    }
  };

  const handleSaveHubCfg = async () => {
    setSavingCfg(true);
    setActionMsg(null);
    try {
      const updated = await api.updateCommunityConfig({
        hub_url: hubUrlDraft,
        accept_public_intake: acceptIntakeDraft,
      });
      setHubConfig(updated);
      setActionMsg({ kind: 'ok', text: 'Updated Community Hub settings.' });
    } catch (e) {
      setActionMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Save failed' });
    } finally {
      setSavingCfg(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 960 }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Globe size={18} color="var(--accent)" />
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>MCUHive Community Crowdsourcing Hub</h3>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Crowd source your automation — share secret-free working builds, parts &amp; boards or sync approved community hardware
              </div>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="panel-tabs" style={{ padding: '6px 18px 0', borderBottom: 'var(--border-width) solid var(--border)' }}>
          <button className={`panel-tab ${tab === 'browse' ? 'active' : ''}`} onClick={() => setTab('browse')}>
            <Sparkles size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            Browse &amp; Sync Hub ({feedItems.length})
          </button>
          <button className={`panel-tab ${tab === 'submit' ? 'active' : ''}`} onClick={() => setTab('submit')}>
            <Share2 size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            Share Build / Part
          </button>
          {isOwner && (
            <button className={`panel-tab ${tab === 'moderate' ? 'active' : ''}`} onClick={() => setTab('moderate')}>
              <ShieldCheck size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              Moderation &amp; Hub Settings
              {(hubConfig?.pending_count ?? 0) > 0 && (
                <span className="tag mono" style={{ marginLeft: 6, background: 'var(--amber-soft)', color: 'var(--amber)' }}>
                  {hubConfig?.pending_count} pending
                </span>
              )}
            </button>
          )}
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {actionMsg && (
            <div className={`callout ${actionMsg.kind === 'err' ? 'error' : 'success'}`}>
              {actionMsg.text}
            </div>
          )}

          {tab === 'browse' && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 220, alignItems: 'center' }}>
                  <div style={{ position: 'relative', flex: 1 }}>
                    <Search size={13} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input
                      className="input"
                      style={{ paddingLeft: 28, width: '100%' }}
                      placeholder="Search crowdsourced builds, parts, appliances, boards..."
                      value={feedSearch}
                      onChange={(e) => setFeedSearch(e.target.value)}
                    />
                  </div>
                  <select
                    className="select"
                    style={{ width: 145 }}
                    value={feedKind}
                    onChange={(e) => setFeedKind(e.target.value as typeof feedKind)}
                  >
                    <option value="all">All Types</option>
                    <option value="project">Working Builds</option>
                    <option value="catalog_part">Hardware Parts</option>
                    <option value="board_profile">MCU Boards</option>
                  </select>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className="btn btn-sm" onClick={loadFeed} disabled={loadingFeed}>
                    <RefreshCw size={12} /> Refresh
                  </button>
                  {isOwner && (
                    <button className="btn btn-sm btn-primary" onClick={handleSyncHub} disabled={syncing}>
                      <UploadCloud size={12} /> {syncing ? 'Syncing…' : 'Sync Approved Parts'}
                    </button>
                  )}
                </div>
              </div>

              <div className="callout" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span>
                  Central Registry: <code className="mono">{hubConfig?.hub_url || 'https://mcuhive.net'}</code>
                  {feedRemoteOk === true && <span style={{ color: 'var(--emerald)', marginLeft: 8 }}>● Connected</span>}
                  {feedRemoteOk === false && feedRemoteErr && (
                    <span style={{ color: 'var(--amber)', marginLeft: 8 }}>
                      · Showing local approved items ({feedRemoteErr})
                    </span>
                  )}
                </span>
                <button className="btn btn-sm" onClick={() => setTab('submit')}>
                  <Share2 size={12} /> Contribute Your Working Build
                </button>
              </div>

              {loadingFeed ? (
                <div style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                  Fetching community registry…
                </div>
              ) : feedItems.length === 0 ? (
                <div className="comp-card" style={{ textAlign: 'center', padding: 28, alignItems: 'center' }}>
                  <Sparkles size={26} color="var(--accent)" />
                  <strong>Be the first to share a working build!</strong>
                  <p style={{ margin: '4px 0 8px', fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 460 }}>
                    Once you wire up a coffee maker, sensor rig, or industrial controller on your self-hosted server,
                    click <strong>Share Build / Part</strong> to scrub all private credentials and publish your verified setup.
                  </p>
                  <button className="btn btn-primary btn-sm" onClick={() => setTab('submit')}>
                    <Share2 size={13} /> Share a Working Build or Part
                  </button>
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 10 }}>
                  {feedItems.map((sub) => {
                    const bp = sub.payload?.device_blueprint as DeviceBlueprint | undefined;
                    const part = sub.payload?.item as CatalogHardware | undefined;
                    const bundledCustom = Array.isArray(sub.payload?.custom_parts)
                      ? (sub.payload.custom_parts as CatalogHardware[])
                      : [];
                    const anns = Array.isArray(sub.payload?.annotations)
                      ? (sub.payload.annotations as Array<{ kind?: string; title?: string; body?: string }>)
                      : [];
                    const warnCount = anns.filter((a) => a.kind === 'warning' || a.kind === 'caution').length;
                    return (
                      <div key={sub.id} className="comp-card" style={{ gap: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 13.5 }}>{sub.title}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              by {sub.contributor} · <span className="mono">{sub.board_type}</span> · {sub.category}
                            </div>
                          </div>
                          <span className="tag" style={{ fontSize: 10 }}>
                            {sub.submission_kind === 'project' ? 'Project' : sub.submission_kind === 'board_profile' ? 'Board' : 'Part'}
                          </span>
                        </div>
                        {sub.summary && (
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                            {sub.summary}
                          </div>
                        )}
                        {warnCount > 0 && (
                          <div className="callout warn" style={{ fontSize: 11, padding: '5px 8px' }}>
                            <strong>{warnCount} Safety Warning{warnCount === 1 ? '' : 's'}:</strong>{' '}
                            {anns
                              .filter((a) => a.kind === 'warning' || a.kind === 'caution')
                              .slice(0, 2)
                              .map((a) => a.title || a.body)
                              .join(' · ')}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {sub.tested_on_hardware && (
                            <span className="tag" style={{ fontSize: 10, color: 'var(--emerald)', borderColor: 'var(--emerald)' }}>
                              ✓ Tested on Hardware
                            </span>
                          )}
                          {bp && (
                            <span className="tag mono" style={{ fontSize: 10 }}>
                              {bp.components?.length ?? 0} part(s)
                            </span>
                          )}
                          {bundledCustom.length > 0 && (
                            <span className="tag mono" style={{ fontSize: 10, color: 'var(--accent)', borderColor: 'var(--accent)' }}>
                              +{bundledCustom.length} custom catalog part{bundledCustom.length === 1 ? '' : 's'}
                            </span>
                          )}
                          {sub.tags.map((t) => (
                            <span key={t} className="tag" style={{ fontSize: 10 }}>#{t}</span>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 4 }}>
                          {part && isOwner && (
                            <button className="btn btn-sm btn-primary" onClick={() => handleImportPart(sub)}>
                              <UploadCloud size={12} /> Import Part
                            </button>
                          )}
                          {bp && onOpenInProjectBuilder && (
                            <button
                              className="btn btn-sm"
                              onClick={() => {
                                onOpenInProjectBuilder(sub);
                                onClose();
                              }}
                              title="Open in Project Builder to auto-slot onto any board, inspect notes, or export code"
                            >
                              <Sparkles size={12} /> Open &amp; Remap
                            </button>
                          )}
                          {bp && onApplyProjectToAdoptedMcu && devices.length > 0 && (
                            <button
                              className="btn btn-sm btn-emerald"
                              onClick={() => {
                                onApplyProjectToAdoptedMcu(sub, bp);
                                onClose();
                              }}
                              title="Apply this project directly onto an already-adopted MCU on your server"
                            >
                              <Zap size={12} /> Apply to Adopted MCU
                            </button>
                          )}
                          {bp && onUseProjectBlueprint && (
                            <button
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                onUseProjectBlueprint(bp);
                                onClose();
                              }}
                            >
                              <Cpu size={12} /> Adopt New MCU
                            </button>
                          )}
                          <button className="btn btn-sm" onClick={() => handleDownloadPack(sub)}>
                            <Download size={12} /> JSON
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {tab === 'submit' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="callout success" style={{ fontSize: 12 }}>
                <ShieldCheck size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                <strong>Privacy-First Secret Scrubbing:</strong> MCUHive automatically strips all Wi-Fi SSIDs, passwords,
                device auth tokens, server URLs, IP addresses, and account info before previewing or sending anything to the central hub.
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>What are you sharing?</label>
                  <select
                    className="select"
                    value={subKind}
                    onChange={(e) => {
                      setSubKind(e.target.value as typeof subKind);
                      setPreviewData(null);
                      setSubmitResult(null);
                    }}
                  >
                    <option value="project">Working Device Build (pins, inline parts &amp; curves)</option>
                    <option value="catalog_part">Custom Hardware Part (CatalogHardware)</option>
                    <option value="board_profile">New Microcontroller Board Profile</option>
                  </select>
                </div>

                {subKind === 'project' && (
                  <div className="field">
                    <label>Select Working Device</label>
                    <select className="select" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
                      {devices.length === 0 ? (
                        <option value="">No devices found on this server</option>
                      ) : (
                        devices.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.board_type} · {d.components.length} parts{d.online ? ' · Online' : ''})
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}

                {subKind === 'catalog_part' && (
                  <div className="field">
                    <label>Select Custom Catalog Part</label>
                    <select className="select" value={partId} onChange={(e) => setPartId(e.target.value)}>
                      {customParts.length === 0 ? (
                        <option value="">Create a custom part in Catalog first</option>
                      ) : (
                        customParts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.category})
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}

                <div className="field">
                  <label>Submission Title</label>
                  <input
                    className="input"
                    placeholder="e.g., Ninja CP307 Coffee Maker Automated Brew + Done Alert"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label>Your Name / Handle (optional)</label>
                  <input
                    className="input"
                    placeholder="e.g., @maker_handle"
                    value={contributor}
                    onChange={(e) => setContributor(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label>Category</label>
                  <input
                    className="input"
                    placeholder="e.g., Home Appliances & Retrofits"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  />
                </div>

                <div className="field">
                  <label>Tags (comma-separated)</label>
                  <input
                    className="input"
                    placeholder="coffee, pc817, timer, pico_w"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                  />
                </div>
              </div>

              <div className="field">
                <label>Summary &amp; Wiring Notes for Other Makers</label>
                <textarea
                  className="input"
                  rows={2}
                  placeholder="Describe what works, any resistor tweaks, safety notes, or teardown tips..."
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                />
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Reference / Repo / Blog Link (optional)</label>
                  <input
                    className="input"
                    placeholder="https://github.com/..."
                    value={contributorUrl}
                    onChange={(e) => setContributorUrl(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Extra Build Notes (optional)</label>
                  <input
                    className="input"
                    placeholder="e.g., Used 150 Ohm 0.1% resistor on GP26"
                    value={hardwareNotes}
                    onChange={(e) => setHardwareNotes(e.target.value)}
                  />
                </div>
              </div>

              {subKind === 'board_profile' && (
                <div className="field">
                  <label>MCU Board Profile JSON</label>
                  <textarea
                    className="input mono"
                    rows={8}
                    style={{ fontSize: 11.5 }}
                    value={boardJsonDraft}
                    onChange={(e) => setBoardJsonDraft(e.target.value)}
                  />
                </div>
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={testedHw} onChange={(e) => setTestedHw(e.target.checked)} />
                <span>I tested this wiring / part on real physical hardware</span>
              </label>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-sm" onClick={handlePreview} disabled={submitting}>
                  <ShieldCheck size={13} /> 1. Validate &amp; Preview Scrubbed JSON
                </button>
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => handleSubmit('local_and_hub')}
                  disabled={submitting}
                >
                  <Send size={13} /> {submitting ? 'Submitting…' : '2. Submit to Central MCUHive Hub'}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => handleSubmit('local_only')}
                  disabled={submitting}
                  title="Save privately on this server only — does NOT upload to the Community Hub"
                >
                  Save Locally Only (Private)
                </button>
              </div>

              {previewData && (
                <div className="comp-card" style={{ gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <strong style={{ fontSize: 13 }}>
                      {previewData.valid ? '✓ Validated & Secret-Scrubbed Preview' : '⚠ Validation Errors Found'}
                    </strong>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="btn btn-sm" onClick={() => handleDownloadPack(previewData.submission)}>
                        <Download size={12} /> Download JSON
                      </button>
                      <a
                        href={previewData.github_issue_url}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-sm"
                        style={{ textDecoration: 'none' }}
                      >
                        Submit via GitHub <ExternalLink size={11} />
                      </a>
                    </div>
                  </div>
                  {previewData.issues.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {previewData.issues.map((iss, idx) => (
                        <div key={idx} className={`callout ${iss.severity === 'error' ? 'error' : ''}`} style={{ fontSize: 11.5, padding: '6px 9px' }}>
                          <strong>[{iss.severity.toUpperCase()}]</strong> {iss.field}: {iss.message}
                        </div>
                      ))}
                    </div>
                  )}
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      padding: 10,
                      borderRadius: 8,
                      background: 'var(--bg-code)',
                      fontSize: 11,
                      maxHeight: 220,
                      overflow: 'auto',
                    }}
                  >
                    {JSON.stringify(previewData.submission.payload, null, 2)}
                  </pre>
                </div>
              )}

              {submitResult && (
                <div className={`callout ${submitResult.hub_relay?.ok || submitResult.submission.status === 'local' ? 'success' : ''}`} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    <strong>
                      {submitResult.submission.status === 'local'
                        ? `Saved Locally (${submitResult.submission.id}) — Not Uploaded to Community Hub`
                        : `Submission Recorded (${submitResult.submission.id})`}
                    </strong>
                    <div style={{ fontSize: 12, marginTop: 3 }}>
                      {submitResult.hub_relay?.message}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <a
                      href={submitResult.github_issue_url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm btn-primary"
                      style={{ textDecoration: 'none' }}
                    >
                      Open Pre-Filled GitHub Submission <ExternalLink size={12} />
                    </a>
                    <button className="btn btn-sm" onClick={() => handleDownloadPack(submitResult.submission)}>
                      <Download size={12} /> Download .json Pack
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'moderate' && isOwner && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="comp-card" style={{ gap: 10 }}>
                <strong style={{ fontSize: 13 }}>Central Hub &amp; Registry Configuration</strong>
                <div className="form-grid">
                  <div className="field">
                    <label>Central MCUHive Hub URL</label>
                    <input
                      className="input mono"
                      value={hubUrlDraft}
                      onChange={(e) => setHubUrlDraft(e.target.value)}
                      placeholder="https://mcuhive.net"
                    />
                  </div>
                  <div className="field" style={{ justifyContent: 'flex-end' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={acceptIntakeDraft}
                        onChange={(e) => setAcceptIntakeDraft(e.target.checked)}
                      />
                      <span>Accept public `/api/community/intake` submissions on this server</span>
                    </label>
                  </div>
                </div>
                <div>
                  <button className="btn btn-sm btn-primary" onClick={handleSaveHubCfg} disabled={savingCfg}>
                    {savingCfg ? 'Saving…' : 'Save Hub Settings'}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div className="window-pills">
                  {(['pending', 'approved', 'rejected', 'all'] as const).map((st) => (
                    <button
                      key={st}
                      className={`window-pill ${queueFilter === st ? 'active' : ''}`}
                      onClick={() => setQueueFilter(st)}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <button className="btn btn-sm" onClick={loadQueue} disabled={loadingQueue}>
                  <RefreshCw size={12} /> Refresh Queue
                </button>
              </div>

              {queue.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)', fontSize: 13 }}>
                  No {queueFilter === 'all' ? '' : queueFilter} submissions in this server&apos;s moderation queue.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {queue.map((sub) => (
                    <div key={sub.id} className="comp-card" style={{ gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                            {sub.title}{' '}
                            <span className="tag mono" style={{ fontSize: 10, marginLeft: 4 }}>
                              {sub.status}
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {sub.submission_kind} · by {sub.contributor} · board <span className="mono">{sub.board_type}</span> · {sub.validation_warnings} warning(s)
                          </div>
                        </div>
                        <button
                          className="btn btn-icon btn-ghost"
                          title="Delete submission"
                          style={{ color: 'var(--rose)' }}
                          onClick={async () => {
                            await api.deleteCommunitySubmission(sub.id);
                            loadQueue();
                            loadConfig();
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      {sub.summary && (
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{sub.summary}</div>
                      )}
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <input
                          className="input"
                          style={{ flex: 1, minWidth: 180, fontSize: 12 }}
                          placeholder="Optional reviewer note..."
                          value={reviewNotes[sub.id] ?? sub.reviewer_notes ?? ''}
                          onChange={(e) => setReviewNotes((p) => ({ ...p, [sub.id]: e.target.value }))}
                        />
                        <button className="btn btn-sm btn-primary" onClick={() => handleReview(sub.id, 'approved')}>
                          <CheckCircle2 size={13} /> Approve &amp; Publish
                        </button>
                        <button className="btn btn-sm btn-danger" onClick={() => handleReview(sub.id, 'rejected')}>
                          <XCircle size={13} /> Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
