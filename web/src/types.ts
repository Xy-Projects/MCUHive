export type ThemeMode = 'dark' | 'light' | 'hc-dark' | 'hc-light';
export type ThemeAccent = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple';

export interface EffectivePermissions {
  can_view: boolean;
  can_control: boolean;
  can_configure: boolean;
}

export interface MapZone {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

export interface Site {
  id: string;
  name: string;
  description: string;
  default_wifi_ssid: string;
  has_wifi_password: boolean;
  server_ws_url: string;
  timezone: string;
  telemetry_interval_ms: number;
  floorplan_data_url: string;
  zones: MapZone[];
  created_at: string;
  permissions: EffectivePermissions;
}

export interface DeviceGroup {
  id: string;
  site_id: string;
  name: string;
  description: string;
  device_ids: string[];
  created_at: string;
}

export interface User {
  id: string;
  username: string;
  display_name: string;
  is_owner: boolean;
  disabled: boolean;
  theme_mode: ThemeMode;
  theme_accent: ThemeAccent;
  created_at: string;
}

export interface SiteAccessGrant {
  site_id: string;
  can_view: boolean;
  can_control: boolean;
  can_configure: boolean;
}

export interface DevicePermissionOverride {
  device_id: string;
  can_view: boolean;
  can_control: boolean;
  can_configure: boolean;
}

export interface UserWithPermissions extends User {
  site_access: SiteAccessGrant[];
  device_overrides: DevicePermissionOverride[];
}

export interface AuthStatusResponse {
  initialized: boolean;
  user: User | null;
  sites: Site[];
}

export type ComponentKind =
  | 'fan_controller'
  | 'temperature_sensor'
  | 'humidity_sensor'
  | 'relay_switch'
  | 'pwm_output'
  | 'analog_sensor'
  | 'digital_input'
  | 'status_led'
  | 'passive_component';

export interface InlineComponent {
  id: string;
  catalog_id?: string | null;
  name: string;
  part_type: string;
  value: string;
  placement: string;
  gpio?: number | null;
  pin_role?: string | null;
  quantity: number;
  notes: string;
  purchase_url?: string | null;
  vendor?: string | null;
}

export type PinPullMode = 'pull_up' | 'pull_down' | 'none' | 'open_drain';

export interface PinBinding {
  role: string;
  gpio: number;
  mode: string;
  pull?: PinPullMode | null;
}

export type CalibrationCurve =
  | { type: 'linear' }
  | { type: 'polynomial'; coeffs: number[] }
  | { type: 'lookup_table'; points: [number, number][] }
  | {
      type: 'steinhart_hart';
      a: number;
      b: number;
      c: number;
      r_series_ohms: number;
      v_ref: number;
      output_fahrenheit: boolean;
    };

export interface BusChannelMapping {
  id: string;
  label: string;
  address: string;
  unit: string;
  scale: number;
  offset: number;
  enabled: boolean;
  source_group?: string;
}

export type HandshakeTrigger =
  | 'on_init'
  | 'before_poll'
  | 'after_poll'
  | 'before_command'
  | 'after_command'
  | 'periodic'
  | 'on_pin_trigger'
  | 'on_uart_rx'
  | 'manual';

export type HandshakeEdge = 'rising' | 'falling' | 'any' | 'high' | 'low';

export type HandshakeCondition =
  | 'always'
  | 'if_prev_ok'
  | 'if_prev_failed'
  | 'if_pin_high'
  | 'if_pin_low'
  | 'if_adc_above'
  | 'if_adc_below';

export type HandshakeOnFail = 'continue' | 'abort' | 'skip_poll' | 'retry_group';

export type HandshakeCrcMode = 'none' | 'modbus_crc16' | 'ccitt_crc16' | 'xor8' | 'sum8';

export type HandshakeAction =
  | 'pin_high'
  | 'pin_low'
  | 'pin_toggle'
  | 'pin_high_z'
  | 'pin_open_drain_low'
  | 'pin_pulse_high'
  | 'pin_pulse_low'
  | 'pin_clock_pulses'
  | 'wait_pin_high'
  | 'wait_pin_low'
  | 'wait_adc_above'
  | 'wait_adc_below'
  | 'delay_ms'
  | 'delay_us'
  | 'uart_flush'
  | 'uart_send'
  | 'uart_expect'
  | 'uart_break'
  | 'i2c_write'
  | 'i2c_read_expect'
  | 'spi_transfer';

export interface HandshakeSerialConfig {
  baud_rate?: number | null;
  data_bits?: 7 | 8 | null;
  parity?: 'none' | 'even' | 'odd' | null;
  stop_bits?: 1 | 2 | null;
  de_re_pin_role?: string | null;
  de_re_turnaround_us?: number | null;
  cts_pin_role?: string | null;
  cts_active_low?: boolean;
  rts_pin_role?: string | null;
  rts_active_low?: boolean;
  invert_tx?: boolean;
  invert_rx?: boolean;
}

export interface HandshakeStep {
  id: string;
  enabled?: boolean;
  group?: string | null;
  trigger: HandshakeTrigger;
  trigger_pin_role?: string | null;
  trigger_edge?: HandshakeEdge | null;
  trigger_payload?: string | null;
  debounce_ms?: number | null;
  interval_ms?: number | null;
  condition?: HandshakeCondition | null;
  condition_pin_role?: string | null;
  condition_threshold?: number | null;
  action: HandshakeAction;
  pin_role?: string | null;
  pin_pull?: 'none' | 'pull_up' | 'pull_down' | null;
  payload?: string | null;
  expect_payload?: string | null;
  append_crc?: HandshakeCrcMode | null;
  duration_ms?: number | null;
  duration_us?: number | null;
  repeat_count?: number | null;
  bus_addr?: string | null;
  bus_reg?: string | null;
  bus_mask?: string | null;
  read_len?: number | null;
  retry_count?: number | null;
  retry_delay_ms?: number | null;
  on_fail?: HandshakeOnFail | null;
  notes?: string;
}

export type SpiSlaveResponseMode = 'static' | 'lut_random';
export type SpiSlaveIndexOp = 'add_i' | 'xor_i' | 'sub_i' | 'direct';
export type SpiSlaveRegenPolicy = 'on_init' | 'per_transaction';

export interface SpiSlaveRule {
  id: string;
  enabled?: boolean;
  name: string;
  command_hex: string;
  dummy_bytes: number;
  dummy_fill_hex?: string | null;
  response_mode?: SpiSlaveResponseMode | null;
  response_hex: string;
  total_length?: number | null;
  header_hex?: string | null;
  header_offset?: number | null;
  random_start?: number | null;
  random_end?: number | null;
  rng_seed_hex?: string | null;
  rng_mix_time?: boolean;
  rng_regen_policy?: SpiSlaveRegenPolicy | null;
  calc_start?: number | null;
  calc_end?: number | null;
  calc_source_offset?: number | null;
  calc_index_op?: SpiSlaveIndexOp | null;
  lut_hex?: string | null;
  notes?: string;
}

export interface SpiSlaveConfig {
  enabled: boolean;
  spi_mode: 0 | 1 | 2 | 3;
  spi_baud_hz?: number | null;
  bit_order?: 'msb' | 'lsb' | null;
  cs_active_low: boolean;
  reset_fifo_on_cs_high?: boolean;
  miso_high_z?: boolean;
  idle_byte_hex?: string | null;
  max_transaction_ms?: number | null;
  rules: SpiSlaveRule[];
}

export interface HandshakeStepResult {
  step_id: string;
  index: number;
  action: string;
  status: 'ok' | 'failed' | 'timeout' | 'skipped' | 'error' | string;
  duration_ms: number;
  attempts: number;
  detail?: string | null;
  rx_hex?: string | null;
  rx_ascii?: string | null;
}

export interface HandshakeTestResult {
  ok: boolean;
  aborted: boolean;
  skip_poll: boolean;
  total_ms: number;
  steps: HandshakeStepResult[];
  error?: string | null;
}

export interface ComponentConfig {
  unit: string;
  scale: number;
  offset: number;
  min_value: number;
  max_value: number;
  pwm_freq_hz?: number | null;
  poll_interval_ms?: number | null;
  pulse_ms?: number | null;
  invert: boolean;
  calibration?: CalibrationCurve | null;
  bus_protocol?: string | null;
  bus_channels?: BusChannelMapping[];
  handshake_steps?: HandshakeStep[];
  handshake_serial?: HandshakeSerialConfig | null;
  spi_slave?: SpiSlaveConfig | null;
  interface_id?: string | null;
  pin_guide?: ModulePinGuide[];
}

export interface ChannelReading {
  label: string;
  value: number;
  unit: string;
}

export interface ComponentState {
  value?: number | null;
  raw_value?: number | null;
  setpoint?: number | null;
  secondary_value?: number | null;
  secondary_unit?: string | null;
  channels?: ChannelReading[];
  updated_at?: string | null;
}

export interface DeviceComponent {
  id: string;
  device_id: string;
  catalog_id?: string | null;
  name: string;
  hardware_label: string;
  kind: ComponentKind;
  pins: PinBinding[];
  config: ComponentConfig;
  state: ComponentState;
  inline_components?: InlineComponent[];
}

export interface PinLiveState {
  mode: string;
  value: number;
}

export interface ComponentFallback {
  component_id: string;
  mode: 'hold_last' | 'fixed_setpoint' | 'local_thermostat' | string;
  fixed_value?: number | null;
  sensor_component_id?: string | null;
  curve_points: [number, number][];
}

export interface DeviceSafetyConfig {
  watchdog_enabled: boolean;
  watchdog_timeout_ms: number;
  offline_timeout_s: number;
  offline_alert_enabled: boolean;
  offline_alert_delay_s: number;
  fallbacks: ComponentFallback[];
}

export interface DeviceDiagnostics {
  uptime_s?: number | null;
  boot_count: number;
  reset_reason?: string | null;
  last_reboot_at?: string | null;
  free_mem_bytes?: number | null;
  failsafe_active: boolean;
}

export interface Device {
  id: string;
  site_id: string;
  name: string;
  board_type: string;
  online: boolean;
  last_seen?: string | null;
  ip_address?: string | null;
  rssi?: number | null;
  firmware_version?: string | null;
  map_x: number;
  map_y: number;
  room: string;
  notes: string;
  created_at: string;
  components: DeviceComponent[];
  pin_states: Record<string, PinLiveState>;
  permissions: EffectivePermissions;
  safety?: DeviceSafetyConfig;
  diagnostics?: DeviceDiagnostics;
  telemetry_interval_ms?: number | null;
}

export interface TelemetryPoint {
  id: number;
  device_id: string;
  component_id: string;
  metric: string;
  value: number;
  unit: string;
  timestamp: string;
}

export interface PinRequirement {
  role: string;
  label: string;
  mode: string;
  recommended_gpio: number;
  allowed_gpios: number[];
  required: boolean;
}

export interface CompanionHardware {
  name: string;
  role: string;
  required: boolean;
  connection: string;
  purchase_url?: string | null;
  vendor?: string | null;
}

export interface ModulePinGuide {
  pin: string;
  target: string;
  category: 'gpio' | 'power' | 'ground' | 'tie' | 'external' | 'optional' | 'nc' | string;
  pin_role?: string | null;
  notes: string;
}

export interface CatalogFacet {
  name: string;
  count: number;
}

export type CatalogVerification = 'verified' | 'schematic' | 'inferred' | string;
export type CatalogFormFactor = 'breakout' | 'module' | 'bare_ic' | 'passive' | 'appliance' | string;
export type CatalogDriverSupport = 'native' | 'generic_io' | 'wiring_only' | string;

export interface CatalogValidationIssue {
  item_index: number;
  item_id: string;
  item_name: string;
  severity: 'error' | 'warning' | string;
  field: string;
  message: string;
}

export interface CatalogValidationReport {
  valid: boolean;
  total_items: number;
  error_count: number;
  warning_count: number;
  issues: CatalogValidationIssue[];
}

export interface CatalogHardware {
  id: string;
  name: string;
  manufacturer: string;
  part_number: string;
  category: string;
  kind: ComponentKind;
  description: string;
  supply_voltage: string;
  wiring_notes: string;
  formula_description: string;
  driver_hint: string;
  purchase_url?: string | null;
  vendor?: string | null;
  datasheet_url?: string | null;
  image_url?: string | null;
  i2c_addresses?: string[];
  source?: string;
  verification?: CatalogVerification;
  form_factor?: CatalogFormFactor;
  driver_support?: CatalogDriverSupport;
  electrical_value?: string | null;
  is_inline_part?: boolean;
  pin_requirements: PinRequirement[];
  pin_guide?: ModulePinGuide[];
  companion_hardware: CompanionHardware[];
  default_inline_components?: InlineComponent[];
  default_config: ComponentConfig;
  secondary_unit?: string | null;
  custom?: boolean;
}

export interface CatalogResponse {
  items: CatalogHardware[];
  total: number;
  total_catalog_count: number;
  inline_part_count: number;
  categories: CatalogFacet[];
  sources: CatalogFacet[];
  limit: number;
  offset: number;
  valid_gpios: number[];
  adc_gpios: number[];
}

export interface CatalogRecommendation {
  catalog_item: CatalogHardware;
  recommended_pins: PinBinding[];
  used_gpios: number[];
}

export interface InterfacingRecipe {
  id: string;
  name: string;
  category: string;
  summary: string;
  when_to_use: string;
  wiring_diagram: string;
  pin_mode_hint?: string | null;
  components: InlineComponent[];
}

export interface ProvisionPrepareResponse {
  device: Device;
  site_id: string;
  site_name: string;
  token: string;
  config_json: string;
  files: Record<string, string>;
  uf2_download_url: string;
  uf2_board_label: string;
  replaced_existing: boolean;
  restored_components: number;
}

export interface ComponentBlueprint {
  catalog_id?: string | null;
  name: string;
  hardware_label: string;
  kind: ComponentKind;
  pins: PinBinding[];
  config: ComponentConfig;
  secondary_unit?: string | null;
  default_setpoint?: number | null;
  inline_components?: InlineComponent[];
}

export interface DeviceBlueprint {
  schema_version: number;
  blueprint_kind: string;
  exported_at: string;
  source_device_id?: string | null;
  name: string;
  board_type: string;
  room: string;
  map_x: number;
  map_y: number;
  notes: string;
  components: ComponentBlueprint[];
  telemetry_interval_ms?: number | null;
}

export interface SiteBlueprintMeta {
  name: string;
  description: string;
  default_wifi_ssid: string;
  server_ws_url: string;
  timezone: string;
  telemetry_interval_ms: number;
}

export interface SiteBlueprint {
  schema_version: number;
  blueprint_kind: string;
  exported_at: string;
  source_site_id?: string | null;
  site: SiteBlueprintMeta;
  devices: DeviceBlueprint[];
}

export interface DetectedI2cDevice {
  address: number;
  hex: string;
  possible_hardware: string[];
}

export interface LocalUsbDrive {
  path: string;
  label: string;
  board_hint: string;
}

export interface AutomationRule {
  id: string;
  site_id: string;
  name: string;
  description: string;
  enabled: boolean;
  rule_type: 'curve' | 'threshold' | 'schedule' | string;
  source_device_id: string;
  source_component_id: string;
  target_device_id: string;
  target_component_id: string;
  curve_points: [number, number][];
  operator: 'gt' | 'gte' | 'lt' | 'lte' | string;
  threshold: number;
  hysteresis: number;
  action_value: number;
  reset_value?: number | null;
  min_delta: number;
  cooldown_s: number;
  schedule_start?: string | null;
  schedule_end?: string | null;
  schedule_days?: string[];
  last_triggered_at?: string | null;
  last_output_value?: number | null;
  trigger_count: number;
  created_at: string;
}

export interface NotificationChannel {
  id: string;
  site_id: string;
  name: string;
  channel_type: 'webhook' | 'discord' | 'ntfy' | 'email_smtp' | string;
  enabled: boolean;
  target_url: string;
  has_auth_secret: boolean;
  email_to?: string | null;
  email_from?: string | null;
  created_at: string;
}

export interface AlertRule {
  id: string;
  site_id: string;
  name: string;
  enabled: boolean;
  condition_type: 'sensor_high' | 'sensor_low' | 'cycle_complete' | 'device_offline' | 'watchdog_reboot' | string;
  device_id?: string | null;
  component_id?: string | null;
  threshold?: number | null;
  active_threshold?: number | null;
  min_active_s?: number;
  severity: 'info' | 'warning' | 'critical' | string;
  cooldown_s: number;
  last_fired_at?: string | null;
  created_at: string;
}

export interface AlertEvent {
  id: number;
  site_id: string;
  rule_id?: string | null;
  device_id?: string | null;
  severity: 'info' | 'warning' | 'critical' | string;
  title: string;
  message: string;
  acknowledged: boolean;
  acknowledged_by?: string | null;
  acknowledged_at?: string | null;
  created_at: string;
}

export interface AuditLogEntry {
  id: number;
  site_id?: string | null;
  device_id?: string | null;
  actor_user_id?: string | null;
  actor_name: string;
  category: string;
  action: string;
  summary: string;
  details_json: string;
  created_at: string;
}

export interface CommunitySubmission {
  id: string;
  submission_kind: 'project' | 'catalog_part' | 'board_profile' | string;
  title: string;
  summary: string;
  contributor: string;
  contributor_url?: string | null;
  board_type: string;
  category: string;
  tags: string[];
  tested_on_hardware: boolean;
  status: 'pending' | 'approved' | 'rejected' | string;
  reviewer_notes: string;
  validation_errors: number;
  validation_warnings: number;
  fingerprint: string;
  payload: Record<string, unknown>;
  source_instance_version: string;
  created_at: string;
  reviewed_at?: string | null;
}

export interface CommunityHubConfig {
  hub_url: string;
  accept_public_intake: boolean;
  approved_count: number;
  pending_count: number;
  server_version: string;
}

export interface PersonalApiKey {
  id: string;
  user_id: string;
  name: string;
  key_prefix: string;
  last_used_at?: string | null;
  created_at: string;
}

export type BoardAdoptionMode = 'adoptable_wifi' | 'adoptable_bridge' | 'standalone_flashable';

export type BoardFlashMethod =
  | 'uf2'
  | 'webserial_mpy'
  | 'webserial_stk500'
  | 'webserial_avr109'
  | 'webserial_updi'
  | 'webserial_stm32_uart'
  | 'webserial_esptool'
  | 'webserial_stcgal'
  | 'webusb_dfu'
  | 'webhid_halfkay'
  | 'daplink_hex'
  | 'cli_avrdude'
  | 'cli_pymcuprog'
  | 'cli_minichlink'
  | 'cli_wchisp'
  | 'cli_probe_rs'
  | 'cli_stm8flash'
  | 'cli_ipecmd'
  | 'cli_mspdebug'
  | 'cli_teensy'
  | 'linux_script'
  | string;

export type BoardPinNaming =
  | 'GP'
  | 'GPIO'
  | 'D'
  | 'PB'
  | 'PA_PB_PC'
  | 'RA_RB_RC'
  | 'P1_P2'
  | 'P'
  | 'BCM'
  | string;

export interface McuBoardProfile {
  id: string;
  name: string;
  short_name: string;
  family:
    | 'pico'
    | 'esp32'
    | 'esp8266'
    | 'arduino'
    | 'linux_rpi'
    | 'attiny'
    | 'stm32'
    | 'ch32v'
    | 'samd'
    | 'teensy'
    | 'nrf52'
    | 'avr_dx'
    | 'pic'
    | 'msp430'
    | 'stm8'
    | 'mcs51'
    | string;
  chip: string;
  logic_voltage_v: number;
  adc_max_v: number;
  adc_bits: number;
  gpio_max_ma: number;
  five_volt_tolerant: boolean;
  five_volt_tolerant_pins?: number[];
  has_wifi: boolean;
  has_native_dac: boolean;
  adoption_mode?: BoardAdoptionMode;
  flash_methods?: BoardFlashMethod[];
  supports_hw_spi_slave?: boolean;
  pin_naming?: BoardPinNaming;
  transport: 'wifi_ws' | 'serial_bridge' | 'linux_daemon' | 'standalone' | string;
  firmware_kind:
    | 'pico_mpy'
    | 'esp_mpy'
    | 'arduino_wifi'
    | 'arduino_serial'
    | 'pico_serial'
    | 'linux_py'
    | 'standalone_c'
    | 'standalone_mpy'
    | 'standalone_cpy'
    | string;
  valid_gpios: number[];
  adc_gpios: number[];
  default_i2c_sda: number;
  default_i2c_scl: number;
  default_uart_tx: number;
  default_uart_rx: number;
  default_spi_mosi?: number;
  default_spi_miso?: number;
  default_spi_sck?: number;
  default_spi_cs?: number;
  power_rails: string[];
  notes: string;
}

export type ProjectAnnotationKind = 'warning' | 'caution' | 'tip' | 'wiring_note' | 'comment';

export interface ProjectAnnotation {
  id: string;
  kind: ProjectAnnotationKind;
  title: string;
  body: string;
  /** Optional component/part name or pin label this annotation applies to */
  target_ref?: string | null;
}

export type ProjectWireSignal =
  | 'spi'
  | 'uart'
  | 'i2c'
  | 'gpio'
  | 'power'
  | 'ground'
  | 'analog'
  | 'pwm'
  | 'onewire'
  | 'custom';

export interface ProjectConnection {
  id: string;
  /** Node ID: 'primary', companion ID (e.g. 'comp-xxx'), or part ID */
  from_node: string;
  from_pin: string;
  to_node: string;
  to_pin: string;
  signal: ProjectWireSignal;
  /** Optional inline component or signal caveat shown right on the wire (e.g. 'High-Z MISO', 'BSS138 3.3V↔5V') */
  inline_note?: string | null;
  auto?: boolean;
}

export interface ProjectBuilderBundle {
  schema_version: string;
  title: string;
  summary: string;
  category: string;
  tags: string[];
  board_type: string;
  source_framework?: string | null;
  source_filename?: string | null;
  source_code?: string | null;
  annotations: ProjectAnnotation[];
  companion_mcu_id?: string | null;
  connections?: ProjectConnection[];
  device_blueprint: DeviceBlueprint;
  custom_parts: CatalogHardware[];
}

export type UiWsMessage =
  | { type: 'snapshot'; devices: Device[] }
  | { type: 'device_updated'; device: Device }
  | { type: 'device_deleted'; device_id: string; site_id: string }
  | {
      type: 'telemetry';
      device_id: string;
      site_id: string;
      rssi?: number | null;
      last_seen: string;
      pin_states: Record<string, PinLiveState>;
      component_states: Record<string, ComponentState>;
      points: TelemetryPoint[];
    }
  | { type: 'sites_changed' }
  | { type: 'alert_created'; alert: AlertEvent }
  | { type: 'audit_added'; entry: AuditLogEntry };
