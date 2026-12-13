import type {
  AlertEvent,
  AlertRule,
  AuditLogEntry,
  AuthStatusResponse,
  AutomationRule,
  CatalogHardware,
  CatalogRecommendation,
  CatalogResponse,
  CatalogValidationIssue,
  CatalogValidationReport,
  CommunityHubConfig,
  CommunitySubmission,
  ComponentConfig,
  ComponentKind,
  DetectedI2cDevice,
  Device,
  DeviceBlueprint,
  DeviceGroup,
  DevicePermissionOverride,
  DeviceSafetyConfig,
  HandshakeSerialConfig,
  HandshakeStep,
  HandshakeTestResult,
  InlineComponent,
  InterfacingRecipe,
  LocalUsbDrive,
  MapZone,
  McuBoardProfile,
  NotificationChannel,
  PersonalApiKey,
  PinBinding,
  ProvisionPrepareResponse,
  Site,
  SiteAccessGrant,
  SiteBlueprint,
  SpiSlaveConfig,
  TelemetryPoint,
  ThemeAccent,
  ThemeMode,
  UiWsMessage,
  User,
  UserWithPermissions,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  // Auth & User Preferences
  authStatus: () => request<AuthStatusResponse>('/api/auth/status'),
  setupOwner: (payload: { username: string; display_name: string; password: string }) =>
    request<{ user: User; sites: Site[]; token: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { username: string; password: string }) =>
    request<{ user: User; sites: Site[]; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: '{}' }),
  updatePreferences: (patch: {
    theme_mode?: ThemeMode;
    theme_accent?: ThemeAccent;
    display_name?: string;
  }) =>
    request<User>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // Sites & Site Settings
  listSites: () => request<Site[]>('/api/sites'),
  createSite: (payload: {
    name: string;
    description: string;
    default_wifi_ssid: string;
    default_wifi_password: string;
    server_ws_url: string;
    timezone: string;
    telemetry_interval_ms: number;
  }) =>
    request<Site>('/api/sites', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSite: (
    id: string,
    patch: {
      name?: string;
      description?: string;
      default_wifi_ssid?: string;
      default_wifi_password?: string;
      server_ws_url?: string;
      timezone?: string;
      telemetry_interval_ms?: number;
    },
  ) =>
    request<Site>(`/api/sites/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteSite: (id: string) =>
    request<{ ok: boolean }>(`/api/sites/${id}`, { method: 'DELETE' }),
  updateSiteFloorplan: (
    id: string,
    payload: { floorplan_data_url?: string; zones?: MapZone[] },
  ) =>
    request<Site>(`/api/sites/${id}/floorplan`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Device Groups & Bulk Actions
  listSiteGroups: (siteId: string) => request<DeviceGroup[]>(`/api/sites/${siteId}/groups`),
  createSiteGroup: (
    siteId: string,
    payload: { name: string; description: string; device_ids: string[] },
  ) =>
    request<DeviceGroup>(`/api/sites/${siteId}/groups`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteGroup: (groupId: string) =>
    request<{ ok: boolean }>(`/api/groups/${groupId}`, { method: 'DELETE' }),
  runGroupAction: (groupId: string, payload: { kind: ComponentKind; value: number }) =>
    request<{
      ok: boolean;
      group_name: string;
      updated_components: number;
      delivered_live: number;
      skipped_unauthorized: number;
    }>(`/api/groups/${groupId}/action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Owner Admin: Users & Granular RBAC
  listUsers: () => request<UserWithPermissions[]>('/api/admin/users'),
  createUser: (payload: {
    username: string;
    display_name: string;
    password: string;
    is_owner: boolean;
  }) =>
    request<UserWithPermissions>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (
    id: string,
    patch: {
      display_name?: string;
      password?: string;
      is_owner?: boolean;
      disabled?: boolean;
    },
  ) =>
    request<UserWithPermissions>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteUser: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/users/${id}`, { method: 'DELETE' }),
  setUserPermissions: (
    id: string,
    payload: {
      site_access: SiteAccessGrant[];
      device_overrides: DevicePermissionOverride[];
    },
  ) =>
    request<UserWithPermissions>(`/api/admin/users/${id}/permissions`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Devices & Components
  listDevices: (siteId?: string) => {
    const q = siteId ? `?site_id=${encodeURIComponent(siteId)}` : '';
    return request<Device[]>(`/api/devices${q}`);
  },
  getDevice: (id: string) => request<Device>(`/api/devices/${id}`),
  updateDevice: (
    id: string,
    patch: Partial<
      Pick<
        Device,
        | 'site_id'
        | 'name'
        | 'board_type'
        | 'room'
        | 'map_x'
        | 'map_y'
        | 'notes'
        | 'telemetry_interval_ms'
      >
    >,
  ) =>
    request<Device>(`/api/devices/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteDevice: (id: string) =>
    request<{ ok: boolean }>(`/api/devices/${id}`, { method: 'DELETE' }),

  addComponent: (
    deviceId: string,
    payload: {
      catalog_id?: string | null;
      name: string;
      hardware_label: string;
      kind: ComponentKind;
      pins: PinBinding[];
      config: ComponentConfig;
      secondary_unit?: string | null;
      inline_components?: InlineComponent[];
    },
  ) =>
    request<Device>(`/api/devices/${deviceId}/components`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateComponent: (
    deviceId: string,
    componentId: string,
    payload: {
      catalog_id?: string | null;
      name: string;
      hardware_label: string;
      kind: ComponentKind;
      pins: PinBinding[];
      config: ComponentConfig;
      secondary_unit?: string | null;
      inline_components?: InlineComponent[];
    },
  ) =>
    request<Device>(`/api/devices/${deviceId}/components/${componentId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteComponent: (deviceId: string, componentId: string) =>
    request<Device>(`/api/devices/${deviceId}/components/${componentId}`, {
      method: 'DELETE',
    }),

  sendCommand: (deviceId: string, componentId: string, value: number) =>
    request<{ ok: boolean; value: number; delivered_live: boolean }>(
      `/api/devices/${deviceId}/components/${componentId}/command`,
      {
        method: 'POST',
        body: JSON.stringify({ value }),
      },
    ),

  applyBlueprintToDevice: (
    deviceId: string,
    payload: {
      blueprint: DeviceBlueprint;
      mode?: 'replace' | 'append';
      custom_parts?: CatalogHardware[];
      auto_remap_pins?: boolean;
      apply_notes?: boolean;
      apply_safety?: boolean;
    },
  ) =>
    request<{
      ok: boolean;
      device: Device;
      applied_count: number;
      replaced_count: number;
      imported_custom_count: number;
      remapped_notes: string[];
      pushed_live: boolean;
    }>(`/api/devices/${deviceId}/apply-blueprint`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listCatalog: (params?: {
    q?: string;
    category?: string;
    source?: string;
    kind?: string;
    verification?: string;
    form_factor?: string;
    driver_support?: string;
    inline_only?: boolean;
    ready_only?: boolean;
    hide_bare_ic?: boolean;
    limit?: number;
    offset?: number;
  }) => {
    const sp = new URLSearchParams();
    if (params?.q?.trim()) sp.set('q', params.q.trim());
    if (params?.category && params.category !== 'All') sp.set('category', params.category);
    if (params?.source && params.source !== 'All') sp.set('source', params.source);
    if (params?.kind && params.kind !== 'All') sp.set('kind', params.kind);
    if (params?.verification && params.verification !== 'All') sp.set('verification', params.verification);
    if (params?.form_factor && params.form_factor !== 'All') sp.set('form_factor', params.form_factor);
    if (params?.driver_support && params.driver_support !== 'All') sp.set('driver_support', params.driver_support);
    if (params?.inline_only) sp.set('inline_only', 'true');
    if (params?.ready_only) sp.set('ready_only', 'true');
    if (params?.hide_bare_ic) sp.set('hide_bare_ic', 'true');
    if (params?.limit != null) sp.set('limit', String(params.limit));
    if (params?.offset != null) sp.set('offset', String(params.offset));
    const qs = sp.toString();
    return request<CatalogResponse>(`/api/catalog${qs ? `?${qs}` : ''}`);
  },
  getCatalogItem: (id: string) =>
    request<CatalogHardware>(`/api/catalog/item/${encodeURIComponent(id)}`),
  lookupCatalogBatch: (ids: string[]) =>
    request<{ items: CatalogHardware[] }>(
      `/api/catalog/lookup?ids=${encodeURIComponent(ids.join(','))}`,
    ),
  listInterfacingRecipes: () =>
    request<{ recipes: InterfacingRecipe[] }>('/api/catalog/recipes'),
  getCatalogTemplate: () => request<Record<string, unknown>>('/api/catalog/template'),
  validateCatalogPack: (items: CatalogHardware[]) =>
    request<CatalogValidationReport>('/api/catalog/validate', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  upsertCustomCatalogItem: (item: CatalogHardware) =>
    request<CatalogHardware>('/api/catalog/custom', {
      method: 'POST',
      body: JSON.stringify(item),
    }),
  deleteCustomCatalogItem: (id: string) =>
    request<{ ok: boolean }>(`/api/catalog/custom/${id}`, { method: 'DELETE' }),
  exportCustomCatalogPack: () =>
    request<{ schema_version: number; pack_kind: string; items: CatalogHardware[] }>(
      '/api/catalog/custom/export',
    ),
  importCustomCatalogPack: (items: CatalogHardware[]) =>
    request<{
      ok: boolean;
      imported_count: number;
      warning_count?: number;
      issues?: CatalogValidationIssue[];
    }>('/api/catalog/custom/import', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  previewCalibration: (raw_value: number, config: ComponentConfig) =>
    request<{ raw_value: number; calibrated_value: number; unit: string }>(
      '/api/calibration/preview',
      {
        method: 'POST',
        body: JSON.stringify({ raw_value, config }),
      },
    ),
  recommendHardware: (catalogId: string, deviceId: string) =>
    request<CatalogRecommendation>(`/api/catalog/${catalogId}/recommend/${deviceId}`),

  getTelemetry: (deviceId: string, window = '1h', bucket = 'raw', componentId?: string) => {
    const params = new URLSearchParams({ window, bucket, max_points: '240' });
    if (componentId) params.set('component_id', componentId);
    return request<TelemetryPoint[]>(`/api/telemetry/${deviceId}?${params.toString()}`);
  },
  getSiteTelemetry: (siteId: string, window = '1h', bucket = 'auto') => {
    const params = new URLSearchParams({ window, bucket, max_points: '220' });
    return request<TelemetryPoint[]>(`/api/sites/${siteId}/telemetry?${params.toString()}`);
  },
  getTelemetryExportUrl: (deviceId: string, window = '1h', bucket = 'raw', format: 'csv' | 'json' = 'csv') =>
    `/api/telemetry/${deviceId}/export?window=${encodeURIComponent(window)}&bucket=${encodeURIComponent(bucket)}&format=${format}`,
  getRetentionPolicy: () => request<{ retention_days: number }>('/api/admin/telemetry/retention'),
  pruneTelemetry: (retention_days: number) =>
    request<{ ok: boolean; retention_days: number; deleted_points: number }>(
      '/api/admin/telemetry/retention',
      {
        method: 'POST',
        body: JSON.stringify({ retention_days }),
      },
    ),

  prepareProvision: (payload: {
    site_id: string;
    name: string;
    board_type: string;
    room: string;
    wifi_ssid?: string;
    wifi_password?: string;
    server_ws_url?: string;
    replace_device_id?: string;
    imported_blueprint?: DeviceBlueprint;
  }) =>
    request<ProvisionPrepareResponse>('/api/provision/prepare', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listLocalUsb: () => request<{ drives: LocalUsbDrive[] }>('/api/provision/local-usb'),

  buildUf2Blob: async (payload: {
    board_type: string;
    config_json: string;
    base_uf2_b64?: string;
    filename?: string;
  }): Promise<Blob> => {
    const res = await fetch('/api/provision/uf2', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const body = await res.json();
        if (body?.error) msg = body.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    return res.blob();
  },

  // Device & Site Export / Import
  exportDevice: (deviceId: string) =>
    request<DeviceBlueprint>(`/api/devices/${deviceId}/export`),
  exportSite: (siteId: string) =>
    request<SiteBlueprint>(`/api/sites/${siteId}/export`),
  importSite: (payload: {
    blueprint: SiteBlueprint;
    override_name?: string;
    wifi_ssid?: string;
    wifi_password?: string;
    server_ws_url?: string;
  }) =>
    request<{ site: Site; devices: Device[]; imported_device_count: number }>('/api/sites/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Hardware Diagnostics & OTA
  scanI2c: (deviceId: string, sda_gpio: number, scl_gpio: number) =>
    request<{ sda_gpio: number; scl_gpio: number; devices: DetectedI2cDevice[] }>(
      `/api/devices/${deviceId}/scan-i2c`,
      {
        method: 'POST',
        body: JSON.stringify({ sda_gpio, scl_gpio }),
      },
    ),
  pinTest: (
    deviceId: string,
    payload: { gpio: number; mode: string; value?: number; duration_ms?: number },
  ) =>
    request<{ gpio: number; mode: string; ok: boolean; value?: number | null; error?: string | null }>(
      `/api/devices/${deviceId}/pin-test`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  testHandshake: (
    deviceId: string,
    payload: {
      component_id?: string | null;
      trigger?: string | null;
      group?: string | null;
      pins?: PinBinding[];
      steps?: HandshakeStep[];
      serial?: HandshakeSerialConfig | null;
      spi_slave?: SpiSlaveConfig | null;
    },
  ) =>
    request<HandshakeTestResult>(`/api/devices/${deviceId}/handshake-test`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  pushOta: (deviceId: string) =>
    request<{ ok: boolean; version: string; staged?: boolean; message: string }>(
      `/api/devices/${deviceId}/ota`,
      {
        method: 'POST',
        body: '{}',
      },
    ),
  getFirmwareInfo: () =>
    request<{ agent_version: string; chunk_bytes: number; files: Record<string, number> }>(
      '/api/firmware/info',
    ),

  // Phase 5: Device Edge Safety & Watchdog
  updateDeviceSafety: (deviceId: string, safety: DeviceSafetyConfig) =>
    request<Device>(`/api/devices/${deviceId}/safety`, {
      method: 'PATCH',
      body: JSON.stringify(safety),
    }),

  // Phase 5: Automation Rules & Closed-Loop Curves
  listSiteRules: (siteId: string) => request<AutomationRule[]>(`/api/sites/${siteId}/rules`),
  createSiteRule: (
    siteId: string,
    payload: Omit<
      AutomationRule,
      'id' | 'site_id' | 'last_triggered_at' | 'last_output_value' | 'trigger_count' | 'created_at'
    >,
  ) =>
    request<AutomationRule>(`/api/sites/${siteId}/rules`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateRule: (
    ruleId: string,
    payload: Omit<
      AutomationRule,
      'id' | 'site_id' | 'last_triggered_at' | 'last_output_value' | 'trigger_count' | 'created_at'
    >,
  ) =>
    request<AutomationRule>(`/api/rules/${ruleId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteRule: (ruleId: string) =>
    request<{ ok: boolean }>(`/api/rules/${ruleId}`, { method: 'DELETE' }),
  previewCurve: (input_value: number, curve_points: [number, number][]) =>
    request<{ input_value: number; output_value: number }>('/api/automation/preview-curve', {
      method: 'POST',
      body: JSON.stringify({ input_value, curve_points }),
    }),

  // Phase 5: Alerts & Notification Channels
  listSiteAlerts: (siteId: string, limit = 100) =>
    request<AlertEvent[]>(`/api/sites/${siteId}/alerts?limit=${limit}`),
  ackAlert: (alertId: number) =>
    request<{ ok: boolean }>(`/api/alerts/${alertId}/ack`, { method: 'POST', body: '{}' }),
  ackAllSiteAlerts: (siteId: string) =>
    request<{ ok: boolean; acknowledged: number }>(`/api/sites/${siteId}/alerts/ack-all`, {
      method: 'POST',
      body: '{}',
    }),
  listAlertRules: (siteId: string) => request<AlertRule[]>(`/api/sites/${siteId}/alerts/rules`),
  createAlertRule: (
    siteId: string,
    payload: {
      name: string;
      enabled: boolean;
      condition_type: string;
      device_id?: string | null;
      component_id?: string | null;
      threshold?: number | null;
      active_threshold?: number | null;
      min_active_s?: number;
      severity: string;
      cooldown_s: number;
    },
  ) =>
    request<AlertRule>(`/api/sites/${siteId}/alerts/rules`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteAlertRule: (ruleId: string) =>
    request<{ ok: boolean }>(`/api/alerts/rules/${ruleId}`, { method: 'DELETE' }),

  listChannels: (siteId: string) =>
    request<NotificationChannel[]>(`/api/sites/${siteId}/alerts/channels`),
  createChannel: (
    siteId: string,
    payload: {
      name: string;
      channel_type: string;
      enabled: boolean;
      target_url: string;
      auth_secret?: string;
      email_to?: string;
      email_from?: string;
    },
  ) =>
    request<NotificationChannel>(`/api/sites/${siteId}/alerts/channels`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteChannel: (channelId: string) =>
    request<{ ok: boolean }>(`/api/alerts/channels/${channelId}`, { method: 'DELETE' }),
  testChannel: (channelId: string) =>
    request<{ ok: boolean; detail: string }>(`/api/alerts/channels/${channelId}/test`, {
      method: 'POST',
      body: '{}',
    }),

  // Phase 5: Event & Audit Log
  listSiteAudit: (siteId: string, category = 'all', limit = 120) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (category && category !== 'all') params.set('category', category);
    return request<AuditLogEntry[]>(`/api/sites/${siteId}/audit?${params.toString()}`);
  },

  bootstrapDemo: () =>
    request<{ ok: boolean; device_count: number }>('/api/demo/bootstrap', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  // Phase 9: Multi-MCU Board Profiles
  listBoards: () => request<{ boards: McuBoardProfile[] }>('/api/boards'),

  // Phase 9: Personal API Keys
  listApiKeys: () => request<PersonalApiKey[]>('/api/auth/api-keys'),
  createApiKey: (name: string) =>
    request<{ key: PersonalApiKey; plaintext_key: string }>('/api/auth/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteApiKey: (id: string) =>
    request<{ ok: boolean }>(`/api/auth/api-keys/${id}`, { method: 'DELETE' }),

  // Phase 9: Community Crowdsourcing Hub
  getCommunityConfig: () => request<CommunityHubConfig>('/api/community/config'),
  updateCommunityConfig: (patch: { hub_url?: string; accept_public_intake?: boolean }) =>
    request<CommunityHubConfig>('/api/community/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  browseCommunityFeed: (params?: { kind?: string; q?: string }) => {
    const sp = new URLSearchParams();
    if (params?.kind && params.kind !== 'all') sp.set('kind', params.kind);
    if (params?.q?.trim()) sp.set('q', params.q.trim());
    const qs = sp.toString();
    return request<{
      hub_url: string;
      remote_ok: boolean;
      remote_error?: string | null;
      count: number;
      items: CommunitySubmission[];
    }>(`/api/community/remote-feed${qs ? `?${qs}` : ''}`);
  },
  listLocalProjects: (q?: string) => {
    const sp = new URLSearchParams();
    if (q?.trim()) sp.set('q', q.trim());
    const qs = sp.toString();
    return request<CommunitySubmission[]>(`/api/projects${qs ? `?${qs}` : ''}`);
  },
  deleteLocalProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),
  submitCommunity: (payload: {
    submission_kind: 'project' | 'catalog_part' | 'board_profile';
    title?: string;
    summary?: string;
    contributor?: string;
    contributor_url?: string;
    category?: string;
    tags?: string[];
    tested_on_hardware?: boolean;
    device_id?: string;
    project_blueprint?: DeviceBlueprint;
    custom_parts?: CatalogHardware[];
    annotations?: Array<Record<string, unknown>>;
    source_code?: string;
    source_framework?: string;
    source_filename?: string;
    companion_mcu_id?: string;
    companion_boards?: Array<Record<string, unknown>>;
    connections?: Array<Record<string, unknown>>;
    builder_parts_meta?: Array<Record<string, unknown>>;
    catalog_item_id?: string;
    catalog_item?: CatalogHardware;
    board_profile?: Record<string, unknown>;
    hardware_notes?: string;
    mode?: 'preview' | 'local_and_hub' | 'local_only';
  }) =>
    request<{
      ok?: boolean;
      local_only?: boolean;
      preview?: boolean;
      valid?: boolean;
      error_count?: number;
      warning_count?: number;
      issues: CatalogValidationIssue[];
      submission: CommunitySubmission;
      hub_relay?: {
        attempted: boolean;
        ok: boolean;
        status?: number;
        hub_url: string;
        remote_id?: string | null;
        message: string;
      };
      github_issue_url: string;
      hub_url?: string;
    }>('/api/community/submit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listCommunitySubmissions: (params?: { status?: string; kind?: string }) => {
    const sp = new URLSearchParams();
    if (params?.status && params.status !== 'all') sp.set('status', params.status);
    if (params?.kind && params.kind !== 'all') sp.set('kind', params.kind);
    const qs = sp.toString();
    return request<CommunitySubmission[]>(`/api/community/submissions${qs ? `?${qs}` : ''}`);
  },
  reviewCommunitySubmission: (id: string, status: 'approved' | 'rejected' | 'pending', reviewer_notes = '') =>
    request<{ ok: boolean; submission: CommunitySubmission; promoted_parts: number }>(
      `/api/community/submissions/${id}/review`,
      {
        method: 'POST',
        body: JSON.stringify({ status, reviewer_notes }),
      },
    ),
  deleteCommunitySubmission: (id: string) =>
    request<{ ok: boolean }>(`/api/community/submissions/${id}`, { method: 'DELETE' }),
  syncCommunityFromHub: () =>
    request<{
      ok: boolean;
      hub_url: string;
      synced_parts: number;
      synced_submissions: number;
      skipped_invalid: number;
    }>('/api/community/sync', { method: 'POST', body: '{}' }),
  importCommunityPart: (item: CatalogHardware) =>
    request<{ ok: boolean; item: CatalogHardware }>('/api/community/import-part', {
      method: 'POST',
      body: JSON.stringify({ item }),
    }),
};

export function connectUiWebSocket(
  onMessage: (msg: UiWsMessage) => void,
  onStatusChange: (connected: boolean) => void,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let timer: number | null = null;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/ui`;
    ws = new WebSocket(url);

    ws.onopen = () => onStatusChange(true);
    ws.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(evt.data) as UiWsMessage;
        onMessage(parsed);
      } catch {
        // ignore malformed frame
      }
    };
    ws.onclose = () => {
      onStatusChange(false);
      if (!closed) {
        timer = window.setTimeout(connect, 2200);
      }
    };
    ws.onerror = () => {
      ws?.close();
    };
  };

  connect();

  return () => {
    closed = true;
    if (timer !== null) window.clearTimeout(timer);
    ws?.close();
  };
}
