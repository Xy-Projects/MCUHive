import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Coffee,
  Download,
  GitBranch,
  Globe,
  LogOut,
  Map as MapIcon,
  Menu,
  Plus,
  Settings,
  Sparkles,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { api, connectUiWebSocket } from './api';
import { AdminUsersModal } from './components/AdminUsersModal';
import { AlertsAuditView } from './components/AlertsAuditView';
import { ApplyProjectModal } from './components/ApplyProjectModal';
import { AuthScreen } from './components/AuthScreen';
import { AutomationView } from './components/AutomationView';
import { CatalogView } from './components/CatalogView';
import { CommunityHubModal } from './components/CommunityHubModal';
import { ComponentWizard } from './components/ComponentWizard';
import { CustomCatalogModal } from './components/CustomCatalogModal';
import { DeviceGroupsModal } from './components/DeviceGroupsModal';
import { DeviceMap } from './components/DeviceMap';
import { DevicePanel } from './components/DevicePanel';
import { FloorplanEditorModal } from './components/FloorplanEditorModal';
import { MultiDeviceTrendChart } from './components/MultiDeviceTrendChart';
import { ProjectBuilderView } from './components/ProjectBuilderView';
import { ProvisionModal } from './components/ProvisionModal';
import { SiteSettingsModal } from './components/SiteSettingsModal';
import { ThemeMenu } from './components/ThemeMenu';
import { TrendChart } from './components/TrendChart';
import type {
  AlertEvent,
  AlertRule,
  AuditLogEntry,
  AutomationRule,
  CatalogHardware,
  CommunitySubmission,
  ComponentKind,
  Device,
  DeviceBlueprint,
  DeviceComponent,
  DeviceGroup,
  NotificationChannel,
  Site,
  TelemetryPoint,
  ThemeAccent,
  ThemeMode,
  UiWsMessage,
  User,
} from './types';

type TopTab = 'map' | 'automation' | 'alerts' | 'catalog' | 'builder' | 'trends';

const LS_MODE_KEY = 'mcuhive_theme_mode';
const LS_ACCENT_KEY = 'mcuhive_theme_accent';

function readStoredMode(): ThemeMode {
  const v = localStorage.getItem(LS_MODE_KEY);
  if (v === 'dark' || v === 'light' || v === 'hc-dark' || v === 'hc-light') return v;
  return 'dark';
}

function readStoredAccent(): ThemeAccent {
  const v = localStorage.getItem(LS_ACCENT_KEY);
  if (v === 'red' || v === 'orange' || v === 'yellow' || v === 'green' || v === 'blue' || v === 'purple') {
    return v;
  }
  return 'blue';
}

export default function App() {
  const [authLoaded, setAuthLoaded] = useState(false);
  const [initialized, setInitialized] = useState(true);
  const [user, setUser] = useState<User | null>(null);

  const [themeMode, setThemeMode] = useState<ThemeMode>(readStoredMode);
  const [themeAccent, setThemeAccent] = useState<ThemeAccent>(readStoredAccent);

  const [sites, setSites] = useState<Site[]>([]);
  const [activeSiteId, setActiveSiteId] = useState<string | null>(null);

  const [tab, setTab] = useState<TopTab>('map');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 900 : false,
  );
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [devices, setDevices] = useState<Device[]>([]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const [catalog, setCatalog] = useState<CatalogHardware[]>([]);
  const [catalogTotalCount, setCatalogTotalCount] = useState(0);
  const [catalogRefreshSeq, setCatalogRefreshSeq] = useState(0);
  const [catalogFocus, setCatalogFocus] = useState<{ id: string; query: string; seq: number } | null>(null);
  const [builderSeed, setBuilderSeed] = useState<CommunitySubmission | null>(null);
  const [applyProjectModal, setApplyProjectModal] = useState<{
    deviceId?: string | null;
    blueprint?: DeviceBlueprint | null;
    submission?: CommunitySubmission | null;
    customParts?: CatalogHardware[];
  } | null>(null);
  const [validGpios, setValidGpios] = useState<number[]>([]);

  const handleInspectCatalogPart = useCallback((catalogId: string, label?: string) => {
    setWizardTarget(null);
    setCatalogFocus({ id: catalogId, query: label || catalogId, seq: Date.now() });
    setTab('catalog');
  }, []);

  const [telemetryByDevice, setTelemetryByDevice] = useState<Record<string, TelemetryPoint[]>>({});
  const [siteTelemetry, setSiteTelemetry] = useState<TelemetryPoint[]>([]);
  const [trendWindow, setTrendWindow] = useState('1h');
  const [trendBucket, setTrendBucket] = useState('raw');
  const activeSiteIdRef = useRef<string | null>(null);
  const trendBucketRef = useRef<string>('raw');
  trendBucketRef.current = trendBucket;
  const [retentionDays, setRetentionDays] = useState(30);
  const [retentionMsg, setRetentionMsg] = useState<string | null>(null);

  const [siteGroups, setSiteGroups] = useState<DeviceGroup[]>([]);
  const [siteRules, setSiteRules] = useState<AutomationRule[]>([]);
  const [siteAlerts, setSiteAlerts] = useState<AlertEvent[]>([]);
  const [siteAlertRules, setSiteAlertRules] = useState<AlertRule[]>([]);
  const [siteChannels, setSiteChannels] = useState<NotificationChannel[]>([]);
  const [siteAudit, setSiteAudit] = useState<AuditLogEntry[]>([]);
  const [auditCategory, setAuditCategory] = useState('all');

  const [showProvision, setShowProvision] = useState(false);
  const [replaceTarget, setReplaceTarget] = useState<Device | null>(null);
  const [provisionBlueprint, setProvisionBlueprint] = useState<DeviceBlueprint | null>(null);
  const [communityModal, setCommunityModal] = useState<{
    tab: 'browse' | 'submit' | 'moderate';
    deviceId?: string | null;
    partId?: string | null;
  } | null>(null);
  const [flashedDeviceIds, setFlashedDeviceIds] = useState<Set<string>>(new Set());
  const [showSiteSettings, setShowSiteSettings] = useState(false);
  const [showAdminUsers, setShowAdminUsers] = useState(false);
  const [showFloorplan, setShowFloorplan] = useState(false);
  const [showGroups, setShowGroups] = useState(false);
  const [showCustomCatalog, setShowCustomCatalog] = useState(false);
  const [customCatalogSeed, setCustomCatalogSeed] = useState<CatalogHardware | null>(null);
  const [wizardTarget, setWizardTarget] = useState<{
    device: Device;
    editing?: DeviceComponent | null;
    preselectCatalogItem?: CatalogHardware | null;
  } | null>(null);
  const [seedingDemo, setSeedingDemo] = useState(false);

  // Apply theme CSS attributes to <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme-mode', themeMode);
    document.documentElement.setAttribute('data-theme-accent', themeAccent);
    localStorage.setItem(LS_MODE_KEY, themeMode);
    localStorage.setItem(LS_ACCENT_KEY, themeAccent);
  }, [themeMode, themeAccent]);

  const handleThemeModeChange = (mode: ThemeMode) => {
    setThemeMode(mode);
    if (user) {
      api.updatePreferences({ theme_mode: mode }).then(setUser).catch(console.error);
    }
  };

  const handleThemeAccentChange = (accent: ThemeAccent) => {
    setThemeAccent(accent);
    if (user) {
      api.updatePreferences({ theme_accent: accent }).then(setUser).catch(console.error);
    }
  };

  const refreshCatalog = useCallback(() => {
    api
      .listCatalog({ limit: 60 })
      .then((res) => {
        setCatalog(res.items);
        setCatalogTotalCount(res.total_catalog_count);
        setValidGpios(res.valid_gpios);
        setCatalogRefreshSeq((n) => n + 1);
      })
      .catch(console.error);
  }, []);

  // Bootstrap auth status & public hardware catalog
  useEffect(() => {
    api
      .authStatus()
      .then((res) => {
        setInitialized(res.initialized);
        setUser(res.user);
        setSites(res.sites);
        if (res.user) {
          setThemeMode(res.user.theme_mode);
          setThemeAccent(res.user.theme_accent);
          setActiveSiteId((prev) => prev ?? res.sites[0]?.id ?? null);
        }
      })
      .catch(console.error)
      .finally(() => setAuthLoaded(true));

    refreshCatalog();
  }, [refreshCatalog]);

  // Load devices & subscribe to live WebSocket when signed in
  useEffect(() => {
    if (!user) {
      setDevices([]);
      setWsConnected(false);
      return;
    }

    api
      .listDevices()
      .then((list) => {
        setDevices(list);
      })
      .catch(console.error);

    return connectUiWebSocket((msg: UiWsMessage) => {
      if (msg.type === 'snapshot') {
        setDevices(msg.devices);
      } else if (msg.type === 'device_updated') {
        setDevices((prev) => {
          const idx = prev.findIndex((d) => d.id === msg.device.id);
          if (idx === -1) return [...prev, msg.device];
          const next = [...prev];
          next[idx] = msg.device;
          return next;
        });
      } else if (msg.type === 'device_deleted') {
        setDevices((prev) => prev.filter((d) => d.id !== msg.device_id));
      } else if (msg.type === 'telemetry') {
        setDevices((prev) =>
          prev.map((d) => {
            if (d.id !== msg.device_id) return d;
            return {
              ...d,
              online: true,
              rssi: msg.rssi ?? d.rssi,
              last_seen: msg.last_seen,
              pin_states: msg.pin_states,
              components: d.components.map((c) =>
                msg.component_states[c.id] ? { ...c, state: msg.component_states[c.id] } : c,
              ),
            };
          }),
        );
        if (msg.points.length > 0) {
          setTelemetryByDevice((prev) => {
            const existing = prev[msg.device_id] ?? [];
            const merged = [...existing, ...msg.points].slice(-1600);
            return { ...prev, [msg.device_id]: merged };
          });
          if (
            (!activeSiteIdRef.current || msg.site_id === activeSiteIdRef.current) &&
            trendBucketRef.current === 'raw'
          ) {
            setSiteTelemetry((prev) => [...prev, ...msg.points].slice(-2400));
          }
        }
      } else if (msg.type === 'sites_changed') {
        api
          .listSites()
          .then((list) => {
            setSites(list);
            setActiveSiteId((prev) =>
              prev && list.some((s) => s.id === prev) ? prev : list[0]?.id ?? null,
            );
          })
          .catch(console.error);
      } else if (msg.type === 'alert_created') {
        setSiteAlerts((prev) => [msg.alert, ...prev].slice(0, 150));
      } else if (msg.type === 'audit_added') {
        setSiteAudit((prev) => [msg.entry, ...prev].slice(0, 150));
      }
    }, setWsConnected);
  }, [user?.id]);

  const activeSite = useMemo(
    () => sites.find((s) => s.id === activeSiteId) ?? sites[0] ?? null,
    [sites, activeSiteId],
  );
  activeSiteIdRef.current = activeSite?.id ?? null;

  const siteDevices = useMemo(
    () => (activeSite ? devices.filter((d) => d.site_id === activeSite.id) : devices),
    [devices, activeSite?.id],
  );
  const siteDeviceIdsKey = useMemo(() => siteDevices.map((d) => d.id).join(','), [siteDevices]);

  const selectedDevice = useMemo(
    () => siteDevices.find((d) => d.id === selectedId) ?? siteDevices[0] ?? null,
    [siteDevices, selectedId],
  );

  // Keep selectedId valid when switching sites
  useEffect(() => {
    if (selectedDevice && selectedDevice.id !== selectedId) {
      setSelectedId(selectedDevice.id);
    } else if (!selectedDevice) {
      setSelectedId(null);
    }
  }, [activeSite?.id, selectedDevice?.id]);

  const refreshSiteGroups = useCallback(() => {
    if (!user || !activeSite) {
      setSiteGroups([]);
      return;
    }
    api.listSiteGroups(activeSite.id).then(setSiteGroups).catch(console.error);
  }, [user?.id, activeSite?.id]);

  const refreshPhase5Data = useCallback(() => {
    if (!user || !activeSite) {
      setSiteRules([]);
      setSiteAlerts([]);
      setSiteAlertRules([]);
      setSiteChannels([]);
      setSiteAudit([]);
      return;
    }
    api.listSiteRules(activeSite.id).then(setSiteRules).catch(console.error);
    api.listSiteAlerts(activeSite.id, 100).then(setSiteAlerts).catch(console.error);
    api.listAlertRules(activeSite.id).then(setSiteAlertRules).catch(console.error);
    api.listChannels(activeSite.id).then(setSiteChannels).catch(console.error);
    api.listSiteAudit(activeSite.id, auditCategory, 120).then(setSiteAudit).catch(console.error);
  }, [user?.id, activeSite?.id, auditCategory]);

  useEffect(() => {
    refreshSiteGroups();
  }, [refreshSiteGroups]);

  useEffect(() => {
    refreshPhase5Data();
  }, [refreshPhase5Data]);

  const loadTelemetryFor = useCallback(async (deviceId: string, win: string, bucket = 'raw') => {
    try {
      const pts = await api.getTelemetry(deviceId, win, bucket);
      setTelemetryByDevice((prev) => ({ ...prev, [deviceId]: pts }));
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    if (user && selectedDevice) {
      loadTelemetryFor(selectedDevice.id, trendWindow, trendBucket);
    }
  }, [user?.id, selectedDevice?.id, trendWindow, trendBucket, loadTelemetryFor]);

  useEffect(() => {
    if (user && tab === 'trends' && activeSite) {
      api.getSiteTelemetry(activeSite.id, trendWindow, trendBucket).then(setSiteTelemetry).catch(console.error);
      for (const dev of siteDevices) {
        loadTelemetryFor(dev.id, trendWindow, trendBucket);
      }
      if (user.is_owner) {
        api.getRetentionPolicy().then((r) => setRetentionDays(r.retention_days)).catch(() => {});
      }
    }
  }, [user?.id, tab, siteDeviceIdsKey, activeSite?.id, trendWindow, trendBucket, loadTelemetryFor]);

  const handleAuthenticated = (authedUser: User, userSites: Site[]) => {
    setInitialized(true);
    setUser(authedUser);
    setSites(userSites);
    setActiveSiteId(userSites[0]?.id ?? null);
    setThemeMode(authedUser.theme_mode);
    setThemeAccent(authedUser.theme_accent);
  };

  const handleLogout = async () => {
    await api.logout().catch(console.error);
    setUser(null);
    setSites([]);
    setDevices([]);
    setSelectedId(null);
  };

  const handleMoveDevice = async (id: string, map_x: number, map_y: number) => {
    setDevices((prev) => prev.map((d) => (d.id === id ? { ...d, map_x, map_y } : d)));
    try {
      await api.updateDevice(id, { map_x, map_y });
    } catch (e) {
      console.error(e);
    }
  };

  const handleUpdateDeviceMeta = async (id: string, name: string, room: string) => {
    try {
      const updated = await api.updateDevice(id, { name, room });
      setDevices((prev) => prev.map((d) => (d.id === id ? updated : d)));
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteDevice = async (id: string) => {
    try {
      await api.deleteDevice(id);
      setDevices((prev) => prev.filter((d) => d.id !== id));
      if (selectedId === id) setSelectedId(null);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteComponent = async (deviceId: string, componentId: string) => {
    try {
      const updated = await api.deleteComponent(deviceId, componentId);
      setDevices((prev) => prev.map((d) => (d.id === deviceId ? updated : d)));
    } catch (e) {
      console.error(e);
    }
  };

  const handleSendCommand = async (deviceId: string, componentId: string, value: number) => {
    setDevices((prev) =>
      prev.map((d) =>
        d.id !== deviceId
          ? d
          : {
              ...d,
              components: d.components.map((c) =>
                c.id !== componentId
                  ? c
                  : { ...c, state: { ...c.state, setpoint: value, value } },
              ),
            },
      ),
    );
    try {
      await api.sendCommand(deviceId, componentId, value);
    } catch (e) {
      console.error(e);
    }
  };

  const handleQuickGroupAction = async (groupId: string, kind: ComponentKind, value: number) => {
    try {
      await api.runGroupAction(groupId, { kind, value });
    } catch (e) {
      console.error(e);
    }
  };

  const handleExportCustomCatalog = async () => {
    try {
      const pack = await api.exportCustomCatalogPack();
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mcuhive-custom-catalog-pack.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteCustomCatalog = async (id: string) => {
    if (!window.confirm('Delete this custom catalog entry?')) return;
    try {
      await api.deleteCustomCatalogItem(id);
      refreshCatalog();
    } catch (e) {
      console.error(e);
    }
  };

  const handlePruneRetention = async () => {
    setRetentionMsg(null);
    try {
      const res = await api.pruneTelemetry(retentionDays);
      setRetentionMsg(`Saved ${res.retention_days}-day retention policy · pruned ${res.deleted_points} older point(s).`);
    } catch (e) {
      setRetentionMsg(e instanceof Error ? e.message : 'Prune failed');
    }
  };

  const handleSeedDemo = async () => {
    setSeedingDemo(true);
    try {
      await api.bootstrapDemo();
      const [newSites, newDevices] = await Promise.all([api.listSites(), api.listDevices()]);
      setSites(newSites);
      setDevices(newDevices);
      if (!activeSiteId && newSites.length > 0) setActiveSiteId(newSites[0].id);
    } catch (e) {
      console.error(e);
    } finally {
      setSeedingDemo(false);
    }
  };

  if (!authLoaded) {
    return (
      <div className="auth-page">
        <div style={{ color: 'var(--text-secondary)', fontSize: 14 }}>Connecting to MCUHive…</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        initialized={initialized}
        themeMode={themeMode}
        themeAccent={themeAccent}
        onChangeThemeMode={handleThemeModeChange}
        onChangeThemeAccent={handleThemeAccentChange}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const onlineInSite = siteDevices.filter((d) => d.online).length;
  const canProvisionInActiveSite = Boolean(activeSite?.permissions.can_configure);
  const unreadAlertCount = siteAlerts.filter(
    (a) => !a.acknowledged && (!activeSite || a.site_id === activeSite.id),
  ).length;
  const switchTab = (next: TopTab) => {
    setTab(next);
    setMobileInspectorOpen(false);
    setMobileMenuOpen(false);
  };

  return (
    <div className="app-shell">
      {/* Top Navigation Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <div className="brand-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
                <polygon points="12 2.5 20 7 20 17 12 21.5 4 17 4 7 12 2.5" />
                <polygon points="12 7.5 16 9.8 16 14.2 12 16.5 8 14.2 8 9.8 12 7.5" fill="currentColor" fillOpacity="0.22" />
                <circle cx="12" cy="12" r="1.6" fill="currentColor" />
              </svg>
            </div>
            <span className="brand-title">MCUHive</span>
          </div>

          {/* Site Switcher */}
          <div className="site-switcher" title="Switch active site">
            <Globe size={14} color="var(--accent)" />
            <select
              className="site-select"
              value={activeSite?.id ?? ''}
              onChange={(e) => setActiveSiteId(e.target.value)}
            >
              {sites.length === 0 ? (
                <option value="">No sites assigned</option>
              ) : (
                sites.map((s) => {
                  const cnt = devices.filter((d) => d.site_id === s.id).length;
                  return (
                    <option key={s.id} value={s.id}>
                      {s.name} ({cnt})
                    </option>
                  );
                })
              )}
            </select>
            {user.is_owner && (
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                style={{ width: 26, height: 26 }}
                title="Site Settings (Wi-Fi, Server URL, Add Site)"
                onClick={() => setShowSiteSettings(true)}
              >
                <Settings size={13} />
              </button>
            )}
          </div>

          <nav className="nav-tabs">
            <button
              className={`nav-tab ${tab === 'map' ? 'active' : ''}`}
              onClick={() => setTab('map')}
            >
              <MapIcon size={14} />
              Device Map
            </button>
            <button
              className={`nav-tab ${tab === 'trends' ? 'active' : ''}`}
              onClick={() => setTab('trends')}
            >
              <Activity size={14} />
              Trends
            </button>
            <button
              className={`nav-tab ${tab === 'automation' ? 'active' : ''}`}
              onClick={() => setTab('automation')}
            >
              <GitBranch size={14} />
              Automation
            </button>
            <button
              className={`nav-tab ${tab === 'alerts' ? 'active' : ''}`}
              onClick={() => setTab('alerts')}
              title="Alerts & Audit Log"
            >
              <Bell size={14} />
              <span>
                Alerts<span className="hide-xl-label"> &amp; Audit</span>
              </span>
              {siteAlerts.filter((a) => !a.acknowledged && (!activeSite || a.site_id === activeSite.id)).length > 0 && (
                <span
                  className="mono"
                  style={{
                    background: 'var(--rose)',
                    color: '#fff',
                    borderRadius: 999,
                    padding: '1px 6px',
                    fontSize: 10.5,
                    fontWeight: 700,
                    marginLeft: 2,
                  }}
                >
                  {siteAlerts.filter((a) => !a.acknowledged && (!activeSite || a.site_id === activeSite.id)).length}
                </span>
              )}
            </button>
            <button
              className={`nav-tab ${tab === 'catalog' ? 'active' : ''}`}
              onClick={() => setTab('catalog')}
            >
              <BookOpen size={14} />
              Catalog
              {catalogTotalCount > 0 && (
                <span className="tag mono hide-xl-label" style={{ fontSize: 10, padding: '0px 5px', marginLeft: 3 }}>
                  {catalogTotalCount >= 1000
                    ? `${(catalogTotalCount / 1000).toFixed(1)}k`
                    : catalogTotalCount}
                </span>
              )}
            </button>
            <button
              className={`nav-tab ${tab === 'builder' ? 'active' : ''}`}
              onClick={() => setTab('builder')}
              title="Code-to-Project Builder & Standalone MCU Flasher"
            >
              <Wrench size={14} />
              Builder
            </button>
          </nav>
        </div>

        <div className="topbar-right">
          <a
            href="https://ko-fi.com/xyprojects"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm kofi-btn desktop-only"
            title="Support MCUHive on Ko-fi"
          >
            <Coffee size={13} />
            <span className="hide-lg-label">Donate</span>
          </a>

          <div className="hub-pill mono" title={`${onlineInSite}/${siteDevices.length} MCUs Online — Live WebSocket link to MCUHive hub`}>
            <span className={`status-dot ${wsConnected ? 'online' : 'offline'}`} />
            <span>
              {onlineInSite}/{siteDevices.length}
              <span className="desktop-only-inline hide-xl-label"> Online</span>
            </span>
          </div>

          <ThemeMenu
            mode={themeMode}
            accent={themeAccent}
            onChangeMode={handleThemeModeChange}
            onChangeAccent={handleThemeAccentChange}
          />

          {user.is_owner && (
            <button
              className="btn btn-sm desktop-only"
              onClick={() => setShowAdminUsers(true)}
              title="Manage users and per-site / per-device permissions"
            >
              <Users size={14} />
              <span className="hide-lg-label">Users</span>
            </button>
          )}

          {canProvisionInActiveSite && (
            <button className="btn btn-sm btn-primary desktop-only" onClick={() => setShowProvision(true)}>
              <Plus size={14} />
              Adopt MCU
            </button>
          )}

          <button
            className="btn btn-sm btn-ghost desktop-only"
            onClick={handleLogout}
            title={`Signed in as ${user.display_name} (@${user.username}) — click to sign out`}
          >
            <span className="hide-lg-label" style={{ maxWidth: 78, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {user.display_name}
            </span>
            <LogOut size={13} />
          </button>

          {/* Compact Mobile Overflow Menu */}
          <div className="mobile-menu-wrap mobile-only">
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Open menu"
              onClick={() => setMobileMenuOpen((o) => !o)}
            >
              {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
            {mobileMenuOpen && (
              <div className="mobile-menu-popover">
                <div className="mobile-menu-user">
                  <strong>{user.display_name}</strong>
                  <span className="mono">@{user.username}</span>
                </div>
                {canProvisionInActiveSite && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: '100%', justifyContent: 'flex-start' }}
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setShowProvision(true);
                    }}
                  >
                    <Plus size={14} /> Adopt MCU
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  style={{ width: '100%', justifyContent: 'flex-start' }}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    switchTab('builder');
                  }}
                >
                  <Wrench size={14} /> Project Builder &amp; Flasher
                </button>
                {user.is_owner && (
                  <>
                    <button
                      type="button"
                      className="btn"
                      style={{ width: '100%', justifyContent: 'flex-start' }}
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setShowSiteSettings(true);
                      }}
                    >
                      <Settings size={14} /> Site Settings
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ width: '100%', justifyContent: 'flex-start' }}
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setShowAdminUsers(true);
                      }}
                    >
                      <Users size={14} /> Manage Users
                    </button>
                  </>
                )}
                <a
                  href="https://ko-fi.com/xyprojects"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn kofi-btn"
                  style={{ width: '100%', justifyContent: 'flex-start' }}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <Coffee size={14} /> Support on Ko-fi
                </a>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ width: '100%', justifyContent: 'flex-start', color: 'var(--rose)' }}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleLogout();
                  }}
                >
                  <LogOut size={14} /> Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="workspace" style={{ position: 'relative' }}>
        {tab === 'map' && (
          <>
            {(!isMobile || !mobileInspectorOpen) && (
              <DeviceMap
                site={activeSite}
                devices={siteDevices}
                groups={siteGroups}
                selectedId={selectedDevice?.id ?? null}
                canSeedDemo={user.is_owner}
                onSelect={(id) => {
                  setSelectedId(id);
                  setSidebarCollapsed(false);
                  if (isMobile) setMobileInspectorOpen(true);
                }}
                onMoveDevice={handleMoveDevice}
                onOpenProvision={() => setShowProvision(true)}
                onOpenFloorplan={() => setShowFloorplan(true)}
                onOpenGroups={() => setShowGroups(true)}
                onQuickGroupAction={handleQuickGroupAction}
                onSeedDemo={handleSeedDemo}
                seedingDemo={seedingDemo}
                sidebarCollapsed={!isMobile && sidebarCollapsed}
                selectedDeviceName={selectedDevice?.name ?? null}
                onExpandSidebar={() => setSidebarCollapsed(false)}
              />
            )}
            {isMobile ? (
              mobileInspectorOpen && (
                <DevicePanel
                  device={selectedDevice}
                  siteTelemetryMs={activeSite?.telemetry_interval_ms}
                  catalog={catalog}
                  validGpios={validGpios}
                  telemetry={selectedDevice ? telemetryByDevice[selectedDevice.id] ?? [] : []}
                  trendWindow={trendWindow}
                  onTrendWindowChange={setTrendWindow}
                  onRefreshTelemetry={() =>
                    selectedDevice && loadTelemetryFor(selectedDevice.id, trendWindow, trendBucket)
                  }
                  onSendCommand={handleSendCommand}
                  onAddComponent={(dev) => setWizardTarget({ device: dev, editing: null })}
                  onEditComponent={(dev, comp) => setWizardTarget({ device: dev, editing: comp })}
                  onDeleteComponent={handleDeleteComponent}
                  onUpdateDeviceMeta={handleUpdateDeviceMeta}
                  onDeleteDevice={(id) => {
                    handleDeleteDevice(id);
                    setMobileInspectorOpen(false);
                  }}
                  onReplaceDevice={(dev) => {
                    setReplaceTarget(dev);
                    setShowProvision(true);
                  }}
                  onApplyProject={(dev) => setApplyProjectModal({ deviceId: dev.id })}
                  onShareDeviceBuild={(dev) =>
                    setCommunityModal({ tab: 'submit', deviceId: dev.id })
                  }
                  onDeviceUpdated={(updated) => {
                    setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
                  }}
                  onInspectCatalogPart={handleInspectCatalogPart}
                  onMobileBack={() => setMobileInspectorOpen(false)}
                />
              )
            ) : !sidebarCollapsed ? (
              <DevicePanel
                device={selectedDevice}
                siteTelemetryMs={activeSite?.telemetry_interval_ms}
                catalog={catalog}
                validGpios={validGpios}
                telemetry={selectedDevice ? telemetryByDevice[selectedDevice.id] ?? [] : []}
                trendWindow={trendWindow}
                onTrendWindowChange={setTrendWindow}
                onRefreshTelemetry={() =>
                  selectedDevice && loadTelemetryFor(selectedDevice.id, trendWindow, trendBucket)
                }
                onSendCommand={handleSendCommand}
                onAddComponent={(dev) => setWizardTarget({ device: dev, editing: null })}
                onEditComponent={(dev, comp) => setWizardTarget({ device: dev, editing: comp })}
                onDeleteComponent={handleDeleteComponent}
                onUpdateDeviceMeta={handleUpdateDeviceMeta}
                onDeleteDevice={handleDeleteDevice}
                onReplaceDevice={(dev) => {
                  setReplaceTarget(dev);
                  setShowProvision(true);
                }}
                onApplyProject={(dev) => setApplyProjectModal({ deviceId: dev.id })}
                onShareDeviceBuild={(dev) =>
                  setCommunityModal({ tab: 'submit', deviceId: dev.id })
                }
                onDeviceUpdated={(updated) => {
                  setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
                }}
                onInspectCatalogPart={handleInspectCatalogPart}
                onCollapse={() => setSidebarCollapsed(true)}
              />
            ) : null}
          </>
        )}

        {tab === 'automation' && activeSite && (
          <AutomationView
            siteId={activeSite.id}
            siteName={activeSite.name}
            devices={siteDevices}
            rules={siteRules}
            canConfigure={Boolean(activeSite.permissions.can_configure)}
            onRefresh={refreshPhase5Data}
          />
        )}

        {tab === 'alerts' && activeSite && (
          <AlertsAuditView
            siteId={activeSite.id}
            siteName={activeSite.name}
            devices={siteDevices}
            alerts={siteAlerts.filter((a) => a.site_id === activeSite.id)}
            alertRules={siteAlertRules}
            channels={siteChannels}
            auditLogs={siteAudit.filter((e) => !e.site_id || e.site_id === activeSite.id)}
            auditCategory={auditCategory}
            onChangeAuditCategory={setAuditCategory}
            canControl={Boolean(activeSite.permissions.can_control)}
            canConfigure={Boolean(activeSite.permissions.can_configure)}
            onRefresh={refreshPhase5Data}
          />
        )}

        {tab === 'trends' && (
          <div className="trends-page">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 19 }}>
                  {activeSite?.name ?? 'Site'} — Telemetry, Multi-Device Overlays & Export
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                  Compare readbacks and setpoints across all MCUs at once, switch rollup buckets, or export CSV/JSON.
                </p>
              </div>
              {user.is_owner && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Retention (days):</span>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    className="input mono"
                    style={{ width: 78, padding: '5px 8px', fontSize: 12 }}
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Number(e.target.value))}
                  />
                  <button className="btn btn-sm" onClick={handlePruneRetention}>
                    Apply & Prune
                  </button>
                </div>
              )}
            </div>

            {retentionMsg && <div className="callout success">{retentionMsg}</div>}

            {siteDevices.length === 0 ? (
              <div className="callout">No MCU devices available in this site yet.</div>
            ) : (
              <>
                <MultiDeviceTrendChart
                  siteName={activeSite?.name ?? 'Site'}
                  devices={siteDevices}
                  points={siteTelemetry}
                  window={trendWindow}
                  bucket={trendBucket}
                  onWindowChange={setTrendWindow}
                  onBucketChange={setTrendBucket}
                />

                {siteDevices.map((dev) => (
                  <TrendChart
                    key={dev.id}
                    device={dev}
                    points={telemetryByDevice[dev.id] ?? []}
                    window={trendWindow}
                    onWindowChange={setTrendWindow}
                    height={230}
                  />
                ))}
              </>
            )}
          </div>
        )}

        {tab === 'catalog' && (
          <CatalogView
            isOwner={user.is_owner}
            selectedDevice={selectedDevice}
            refreshTrigger={catalogRefreshSeq}
            focusPart={catalogFocus}
            onOpenCustomModal={() => {
              setCustomCatalogSeed(null);
              setShowCustomCatalog(true);
            }}
            onOpenCommunityHub={(opts) =>
              setCommunityModal({
                tab: opts?.tab ?? 'browse',
                partId: opts?.partId ?? null,
              })
            }
            onOverridePart={(item) => {
              setCustomCatalogSeed(item);
              setShowCustomCatalog(true);
            }}
            onRefreshCatalog={refreshCatalog}
            onExportCustom={handleExportCustomCatalog}
            onDeleteCustom={handleDeleteCustomCatalog}
            onAttachToDevice={(dev, item) => {
              setTab('map');
              setWizardTarget({ device: dev, editing: null, preselectCatalogItem: item });
            }}
            onCatalogStats={(total) => setCatalogTotalCount(total)}
          />
        )}
        {tab === 'builder' && (
          <ProjectBuilderView
            key={builderSeed?.id ?? 'default-builder'}
            validGpios={validGpios}
            devices={devices}
            initialSubmission={builderSeed}
            onRefreshCatalog={refreshCatalog}
            onInspectCatalogPart={handleInspectCatalogPart}
            onLoadSubmission={(sub) => setBuilderSeed(sub)}
            onApplyToAdoptedMcu={(opts) =>
              setApplyProjectModal({
                deviceId: selectedDevice?.id ?? devices[0]?.id ?? null,
                blueprint: opts.blueprint,
                customParts: opts.customParts,
                submission: opts.submission ?? null,
              })
            }
            onCloneToProvision={(bp) => {
              setReplaceTarget(null);
              setProvisionBlueprint(bp);
              setShowProvision(true);
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (Native PWA Navigation) */}
      <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'map' ? 'active' : ''}`}
          onClick={() => switchTab('map')}
        >
          <MapIcon size={18} />
          <span>Devices</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'trends' ? 'active' : ''}`}
          onClick={() => switchTab('trends')}
        >
          <Activity size={18} />
          <span>Trends</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'automation' ? 'active' : ''}`}
          onClick={() => switchTab('automation')}
        >
          <GitBranch size={18} />
          <span>Rules</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'alerts' ? 'active' : ''}`}
          onClick={() => switchTab('alerts')}
        >
          <span className="mobile-nav-icon-wrap">
            <Bell size={18} />
            {unreadAlertCount > 0 && (
              <span className="mobile-nav-badge mono">
                {unreadAlertCount > 9 ? '9+' : unreadAlertCount}
              </span>
            )}
          </span>
          <span>Alerts</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${tab === 'catalog' ? 'active' : ''}`}
          onClick={() => switchTab('catalog')}
        >
          <BookOpen size={18} />
          <span>Catalog</span>
        </button>
      </nav>

      {/* Modals */}
      {showSiteSettings && user.is_owner && (
        <SiteSettingsModal
          sites={sites}
          devices={devices}
          initialSiteId={activeSite?.id ?? null}
          flashedDeviceIds={flashedDeviceIds}
          onClose={() => setShowSiteSettings(false)}
          onSitesUpdated={(updatedSites, nextSelectId) => {
            setSites(updatedSites);
            if (nextSelectId) setActiveSiteId(nextSelectId);
          }}
          onDevicesAdded={(newDevices) => {
            setDevices((prev) => {
              const map = new Map(prev.map((d) => [d.id, d]));
              for (const d of newDevices) map.set(d.id, d);
              return Array.from(map.values());
            });
          }}
          onFlashDevice={(dev) => {
            setReplaceTarget(dev);
            setShowProvision(true);
          }}
        />
      )}

      {showProvision && (
        <ProvisionModal
          sites={sites}
          activeSiteId={activeSite?.id ?? null}
          replaceDevice={replaceTarget}
          initialBlueprint={provisionBlueprint}
          onClose={() => {
            setShowProvision(false);
            setReplaceTarget(null);
            setProvisionBlueprint(null);
          }}
          onDeviceCreated={(dev) => {
            setDevices((prev) => {
              const idx = prev.findIndex((d) => d.id === dev.id);
              if (idx === -1) return [...prev, dev];
              const next = [...prev];
              next[idx] = dev;
              return next;
            });
            setActiveSiteId(dev.site_id);
            setSelectedId(dev.id);
          }}
          onDeviceFlashed={(devId) => {
            setFlashedDeviceIds((prev) => new Set(prev).add(devId));
          }}
        />
      )}

      {showAdminUsers && user.is_owner && (
        <AdminUsersModal
          currentUser={user}
          sites={sites}
          devices={devices}
          onClose={() => setShowAdminUsers(false)}
        />
      )}

      {showFloorplan && activeSite && (
        <FloorplanEditorModal
          site={activeSite}
          onClose={() => setShowFloorplan(false)}
          onSaved={(updatedSite) => {
            setSites((prev) => prev.map((s) => (s.id === updatedSite.id ? updatedSite : s)));
          }}
        />
      )}

      {showGroups && activeSite && (
        <DeviceGroupsModal
          site={activeSite}
          devices={siteDevices}
          groups={siteGroups}
          onClose={() => setShowGroups(false)}
          onGroupsChanged={refreshSiteGroups}
        />
      )}

      {communityModal && (
        <CommunityHubModal
          isOwner={user.is_owner}
          devices={devices}
          customParts={catalog.filter((c) => c.custom)}
          initialTab={communityModal.tab}
          initialDeviceId={communityModal.deviceId ?? null}
          initialPartId={communityModal.partId ?? null}
          onClose={() => setCommunityModal(null)}
          onCatalogSynced={refreshCatalog}
          onUseProjectBlueprint={(bp) => {
            setReplaceTarget(null);
            setProvisionBlueprint(bp);
            setShowProvision(true);
          }}
          onApplyProjectToAdoptedMcu={(sub, bp) => {
            setApplyProjectModal({
              deviceId: selectedDevice?.id ?? devices[0]?.id ?? null,
              blueprint: bp,
              submission: sub,
              customParts: Array.isArray(sub.payload?.custom_parts)
                ? (sub.payload.custom_parts as CatalogHardware[])
                : [],
            });
          }}
          onOpenInProjectBuilder={(sub) => {
            setBuilderSeed(sub);
            setTab('builder');
          }}
        />
      )}

      {applyProjectModal && (
        <ApplyProjectModal
          devices={devices}
          initialDeviceId={applyProjectModal.deviceId ?? null}
          initialBlueprint={applyProjectModal.blueprint ?? null}
          initialSubmission={applyProjectModal.submission ?? null}
          initialCustomParts={applyProjectModal.customParts ?? []}
          onClose={() => setApplyProjectModal(null)}
          onDeviceUpdated={(updated) => {
            setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
            refreshCatalog();
          }}
          onOpenInProjectBuilder={(sub) => {
            setBuilderSeed(sub);
            setTab('builder');
          }}
          onAdoptNewMcu={(bp) => {
            setReplaceTarget(null);
            setProvisionBlueprint(bp);
            setShowProvision(true);
          }}
          onViewDeviceOnMap={(dev) => {
            setActiveSiteId(dev.site_id);
            setSelectedId(dev.id);
            setTab('map');
            setSidebarCollapsed(false);
          }}
        />
      )}

      {showCustomCatalog && user.is_owner && (
        <CustomCatalogModal
          validGpios={validGpios}
          initialItem={customCatalogSeed}
          onClose={() => {
            setShowCustomCatalog(false);
            setCustomCatalogSeed(null);
          }}
          onSaved={refreshCatalog}
        />
      )}

      {wizardTarget && (
        <ComponentWizard
          device={wizardTarget.device}
          catalog={catalog}
          validGpios={validGpios}
          editingComponent={wizardTarget.editing}
          preselectCatalogItem={wizardTarget.preselectCatalogItem}
          onInspectCatalogPart={handleInspectCatalogPart}
          onClose={() => setWizardTarget(null)}
          onSaved={(updatedDevice) => {
            setDevices((prev) => prev.map((d) => (d.id === updatedDevice.id ? updatedDevice : d)));
            setWizardTarget(null);
          }}
        />
      )}
    </div>
  );
}
