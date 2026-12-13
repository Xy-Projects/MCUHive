use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ======================== MULTI-SITE & AUTH MODELS ========================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MapZone {
    pub id: String,
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Site {
    pub id: String,
    pub name: String,
    pub description: String,
    pub default_wifi_ssid: String,
    /// Never serialized directly to clients; stored encrypted at rest.
    #[serde(skip_serializing)]
    pub default_wifi_password_enc: String,
    /// Indicates whether a Wi-Fi password is saved for this site.
    pub has_wifi_password: bool,
    pub server_ws_url: String,
    pub timezone: String,
    pub telemetry_interval_ms: u32,
    /// Optional uploaded PNG/JPG/WebP/SVG floorplan data URL rendered behind the device map.
    #[serde(default)]
    pub floorplan_data_url: String,
    /// Editable spatial room zones drawn on the site's map.
    #[serde(default)]
    pub zones: Vec<MapZone>,
    pub created_at: String,
    #[serde(default)]
    pub permissions: EffectivePermissions,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceGroup {
    pub id: String,
    pub site_id: String,
    pub name: String,
    pub description: String,
    pub device_ids: Vec<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct EffectivePermissions {
    pub can_view: bool,
    pub can_control: bool,
    pub can_configure: bool,
}

impl EffectivePermissions {
    pub fn full() -> Self {
        Self {
            can_view: true,
            can_control: true,
            can_configure: true,
        }
    }

    pub fn normalized(can_view: bool, can_control: bool, can_configure: bool) -> Self {
        let ctrl = can_control || can_configure;
        let view = can_view || ctrl;
        Self {
            can_view: view,
            can_control: ctrl,
            can_configure,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub display_name: String,
    #[serde(skip_serializing)]
    pub password_hash: String,
    pub is_owner: bool,
    pub disabled: bool,
    pub theme_mode: String,
    pub theme_accent: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteAccessGrant {
    pub site_id: String,
    pub can_view: bool,
    pub can_control: bool,
    pub can_configure: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevicePermissionOverride {
    pub device_id: String,
    pub can_view: bool,
    pub can_control: bool,
    pub can_configure: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct UserWithPermissions {
    #[serde(flatten)]
    pub user: User,
    pub site_access: Vec<SiteAccessGrant>,
    pub device_overrides: Vec<DevicePermissionOverride>,
}

// ======================== DEVICE & COMPONENT MODELS ========================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ComponentKind {
    FanController,
    TemperatureSensor,
    HumiditySensor,
    RelaySwitch,
    PwmOutput,
    AnalogSensor,
    DigitalInput,
    StatusLed,
    PassiveComponent,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InlineComponent {
    pub id: String,
    #[serde(default)]
    pub catalog_id: Option<String>,
    pub name: String,
    /// "resistor" | "capacitor" | "diode" | "transistor" | "mosfet" | "level_shifter" | "regulator" | "optocoupler" | "fuse" | "relay" | "other"
    #[serde(default = "default_inline_part_type")]
    pub part_type: String,
    #[serde(default)]
    pub value: String,
    /// "inline_series" | "pull_up" | "pull_down" | "decoupling" | "voltage_divider" | "flyback" | "level_shift" | "power_rail" | "custom"
    #[serde(default = "default_inline_placement")]
    pub placement: String,
    #[serde(default)]
    pub gpio: Option<u8>,
    #[serde(default)]
    pub pin_role: Option<String>,
    #[serde(default = "default_inline_qty")]
    pub quantity: u32,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub purchase_url: Option<String>,
    #[serde(default)]
    pub vendor: Option<String>,
}

fn default_inline_part_type() -> String {
    "resistor".to_string()
}

fn default_inline_placement() -> String {
    "inline_series".to_string()
}

fn default_inline_qty() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PinBinding {
    pub role: String,
    pub gpio: u8,
    pub mode: String,
    /// Optional electrical pull / drive configuration: "pull_up" | "pull_down" | "none" | "open_drain"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pull: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CalibrationCurve {
    Linear,
    Polynomial {
        coeffs: Vec<f64>,
    },
    LookupTable {
        points: Vec<[f64; 2]>,
    },
    SteinhartHart {
        a: f64,
        b: f64,
        c: f64,
        r_series_ohms: f64,
        v_ref: f64,
        output_fahrenheit: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BusChannelMapping {
    pub id: String,
    pub label: String,
    /// Protocol-specific bus address (e.g. "LOOP:12:i16", "ISS:0x80", "MB:1:FC04:0x0000:f32", "CAN:0x356:0:i16", "1W:0")
    pub address: String,
    pub unit: String,
    #[serde(default = "default_scale")]
    pub scale: f64,
    #[serde(default)]
    pub offset: f64,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub source_group: String,
}

fn default_handshake_trigger() -> String {
    "on_init".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct HandshakeSerialConfig {
    /// Optional explicit UART baud rate override (e.g. 9600, 19200, 38400, 115200)
    #[serde(default)]
    pub baud_rate: Option<u32>,
    /// Data bits: 7 or 8 (default 8)
    #[serde(default)]
    pub data_bits: Option<u8>,
    /// Parity: "none" | "even" | "odd" (default "none")
    #[serde(default)]
    pub parity: Option<String>,
    /// Stop bits: 1 or 2 (default 1)
    #[serde(default)]
    pub stop_bits: Option<u8>,
    /// Optional RS-485 DE/RE direction control pin role (auto-toggled around TX)
    #[serde(default)]
    pub de_re_pin_role: Option<String>,
    /// Guard delay in microseconds around RS-485 DE/RE switching (default 120 us)
    #[serde(default)]
    pub de_re_turnaround_us: Option<u32>,
    /// Optional CTS input pin role checked before UART TX
    #[serde(default)]
    pub cts_pin_role: Option<String>,
    /// Whether CTS is active-low (standard UART CTS = true)
    #[serde(default = "default_true")]
    pub cts_active_low: bool,
    /// Optional RTS output pin role asserted during UART TX
    #[serde(default)]
    pub rts_pin_role: Option<String>,
    /// Whether RTS is active-low (standard UART RTS = true)
    #[serde(default = "default_true")]
    pub rts_active_low: bool,
    /// Invert UART TX logic level (if supported by board)
    #[serde(default)]
    pub invert_tx: bool,
    /// Invert UART RX logic level (if supported by board)
    #[serde(default)]
    pub invert_rx: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HandshakeStep {
    pub id: String,
    /// Allow temporarily disabling a step while debugging long chains
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Optional sequence/chain group label (e.g. "Wake & Ready", "Boot Init", "Sleep")
    #[serde(default)]
    pub group: Option<String>,
    /// "on_init" | "before_poll" | "after_poll" | "before_command" | "after_command" | "periodic" | "on_pin_trigger" | "on_uart_rx" | "manual"
    #[serde(default = "default_handshake_trigger")]
    pub trigger: String,
    /// Optional input pin role that fires an "on_pin_trigger" step (defaults to any bound digital_in pin)
    #[serde(default)]
    pub trigger_pin_role: Option<String>,
    /// Edge/level filter for "on_pin_trigger": "rising" | "falling" | "any" | "high" | "low"
    #[serde(default)]
    pub trigger_edge: Option<String>,
    /// Optional match pattern for "on_uart_rx" trigger (ASCII escapes or hex:...)
    #[serde(default)]
    pub trigger_payload: Option<String>,
    /// Optional debounce/cooldown (ms) for "on_pin_trigger" / "on_uart_rx"
    #[serde(default)]
    pub debounce_ms: Option<u32>,
    /// Optional repeat interval (ms) for "periodic" trigger
    #[serde(default)]
    pub interval_ms: Option<u32>,
    /// Optional execution guard: "always" | "if_prev_ok" | "if_prev_failed" | "if_pin_high" | "if_pin_low" | "if_adc_above" | "if_adc_below"
    #[serde(default)]
    pub condition: Option<String>,
    /// Optional pin role inspected by condition ("if_pin_*" / "if_adc_*")
    #[serde(default)]
    pub condition_pin_role: Option<String>,
    /// Optional voltage threshold (V) for "if_adc_*" or "wait_adc_*"
    #[serde(default)]
    pub condition_threshold: Option<f64>,
    /// Action: "pin_high" | "pin_low" | "pin_toggle" | "pin_high_z" | "pin_open_drain_low" | "pin_pulse_high" | "pin_pulse_low" | "pin_clock_pulses" |
    /// "wait_pin_high" | "wait_pin_low" | "wait_adc_above" | "wait_adc_below" | "delay_ms" | "delay_us" |
    /// "uart_flush" | "uart_send" | "uart_expect" | "uart_break" | "i2c_write" | "i2c_read_expect" | "spi_transfer"
    pub action: String,
    #[serde(default)]
    pub pin_role: Option<String>,
    /// Optional pull resistor applied by "pin_high_z": "none" | "pull_up" | "pull_down"
    #[serde(default)]
    pub pin_pull: Option<String>,
    #[serde(default)]
    pub payload: Option<String>,
    /// Optional expected RX payload for "spi_transfer" (ASCII escapes or hex:...)
    #[serde(default)]
    pub expect_payload: Option<String>,
    /// Optional checksum appended by "uart_send": "none" | "modbus_crc16" | "ccitt_crc16" | "xor8" | "sum8"
    #[serde(default)]
    pub append_crc: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u32>,
    /// Optional microsecond timing (1..=50000 us) for "delay_us", sub-ms pulses, or clock half-period
    #[serde(default)]
    pub duration_us: Option<u32>,
    /// Optional pulse count (1..=256) for "pin_clock_pulses"
    #[serde(default)]
    pub repeat_count: Option<u16>,
    /// Optional I2C hex address (e.g. "0x4C") or SPI mode ("0".."3")
    #[serde(default)]
    pub bus_addr: Option<String>,
    /// Optional I2C register address (e.g. "0x02")
    #[serde(default)]
    pub bus_reg: Option<String>,
    /// Optional hex bitmask (e.g. "0x80") applied when comparing read bytes
    #[serde(default)]
    pub bus_mask: Option<String>,
    /// Number of bytes to read for "i2c_read_expect" / "spi_transfer"
    #[serde(default)]
    pub read_len: Option<u16>,
    /// Retry attempts (0..=10) on step failure/timeout (or group restarts when on_fail="retry_group")
    #[serde(default)]
    pub retry_count: Option<u8>,
    /// Delay in ms between retries (default 50 ms)
    #[serde(default)]
    pub retry_delay_ms: Option<u32>,
    /// Failure/timeout policy: "continue" | "abort" | "skip_poll" | "retry_group"
    #[serde(default)]
    pub on_fail: Option<String>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpiSlaveRule {
    pub id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Friendly rule name (e.g. "Status Query", "Security Auth")
    #[serde(default)]
    pub name: String,
    /// Incoming command opcode byte(s) from the SPI master (e.g. "0xD7" or "0x77")
    pub command_hex: String,
    /// Number of dummy fill bytes shifted out after receiving the command before response starts
    #[serde(default)]
    pub dummy_bytes: u16,
    /// Optional fill byte for dummy lead-in cycles (defaults to SpiSlaveConfig.idle_byte_hex, usually 0x00)
    #[serde(default)]
    pub dummy_fill_hex: Option<String>,
    /// "static" (default fixed response_hex) | "lut_random" (xorshift32 PRNG + LUT computed buffer + header overlay)
    #[serde(default)]
    pub response_mode: Option<String>,
    /// Response payload bytes shifted out on MISO when response_mode="static"
    #[serde(default)]
    pub response_hex: String,
    /// Total generated response buffer size in bytes when response_mode="lut_random" (e.g. 128)
    #[serde(default)]
    pub total_length: Option<u16>,
    /// Fixed header bytes overlaid onto the generated buffer (e.g. "9A 2F 21")
    #[serde(default)]
    pub header_hex: Option<String>,
    /// Byte offset where header_hex is placed (default 0)
    #[serde(default)]
    pub header_offset: Option<u16>,
    /// Start index (inclusive) of xorshift32 PRNG bytes (e.g. 64)
    #[serde(default)]
    pub random_start: Option<u16>,
    /// End index (exclusive) of xorshift32 PRNG bytes (e.g. 128)
    #[serde(default)]
    pub random_end: Option<u16>,
    /// 32-bit xorshift32 initial seed in hex (e.g. "0xA53C91E7")
    #[serde(default)]
    pub rng_seed_hex: Option<String>,
    /// XOR rng_seed with hardware microsecond timer (time_us_32 / ticks_us) on init
    #[serde(default = "default_true")]
    pub rng_mix_time: bool,
    /// When to generate/re-seed dynamic buffer: "on_init" (default) | "per_transaction"
    #[serde(default)]
    pub rng_regen_policy: Option<String>,
    /// Start index (inclusive) of LUT-computed bytes (e.g. 3)
    #[serde(default)]
    pub calc_start: Option<u16>,
    /// End index (exclusive) of LUT-computed bytes (e.g. 64)
    #[serde(default)]
    pub calc_end: Option<u16>,
    /// Offset added to i when reading source byte from Response[i + offset] (e.g. 64)
    #[serde(default)]
    pub calc_source_offset: Option<i16>,
    /// Formula mapping (Response[i + offset], i) -> LUT index: "add_i" | "xor_i" | "sub_i" | "direct"
    #[serde(default)]
    pub calc_index_op: Option<String>,
    /// Lookup table / S-box bytes (e.g. 256-byte C array MY_DATA)
    #[serde(default)]
    pub lut_hex: Option<String>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpiSlaveConfig {
    #[serde(default)]
    pub enabled: bool,
    /// SPI mode 0..=3 (CPOL/CPHA, default 0)
    #[serde(default)]
    pub spi_mode: u8,
    /// SPI peripheral clock hint in Hz (default 1_000_000)
    #[serde(default)]
    pub spi_baud_hz: Option<u32>,
    /// Bit order: "msb" (default SPI_MSB_FIRST) | "lsb" (SPI_LSB_FIRST)
    #[serde(default)]
    pub bit_order: Option<String>,
    /// Chip-select polarity: true = active LOW (standard), false = active HIGH
    #[serde(default = "default_true")]
    pub cs_active_low: bool,
    /// Reset PL022 hardware TX/RX FIFOs when CS deasserts so next transaction starts byte-aligned (default true)
    #[serde(default = "default_true")]
    pub reset_fifo_on_cs_high: bool,
    /// Tri-state (High-Z) MISO when CS is inactive (PL022 SSPCR1.SOD on RP2040/RP2350, DDRB input on AVR/ATtiny)
    #[serde(default)]
    pub miso_high_z: bool,
    /// Default fill/idle byte shifted out during dummy cycles (e.g. "0x00" or "0xFF")
    #[serde(default)]
    pub idle_byte_hex: Option<String>,
    /// Hard safety ceiling per CS-low transaction in ms (prevents stuck-CS lockups, default 50 ms)
    #[serde(default)]
    pub max_transaction_ms: Option<u32>,
    /// Ordered command -> response rules dispatched on byte 0 of each CS transaction
    #[serde(default)]
    pub rules: Vec<SpiSlaveRule>,
}

impl Default for SpiSlaveConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            spi_mode: 0,
            spi_baud_hz: Some(1_000_000),
            bit_order: Some("msb".to_string()),
            cs_active_low: true,
            reset_fifo_on_cs_high: true,
            miso_high_z: false,
            idle_byte_hex: Some("0x00".to_string()),
            max_transaction_ms: Some(50),
            rules: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HandshakeStepResult {
    pub step_id: String,
    pub index: usize,
    pub action: String,
    /// "ok" | "failed" | "timeout" | "skipped" | "error"
    pub status: String,
    #[serde(default)]
    pub duration_ms: u32,
    #[serde(default)]
    pub attempts: u8,
    #[serde(default)]
    pub detail: Option<String>,
    #[serde(default)]
    pub rx_hex: Option<String>,
    #[serde(default)]
    pub rx_ascii: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HandshakeTestRequest {
    #[serde(default)]
    pub component_id: Option<String>,
    /// Trigger filter to test ("all" | "on_init" | "before_poll" | "after_poll" | "before_command" | "after_command" | "periodic" | "on_pin_trigger" | "on_uart_rx" | "manual")
    #[serde(default)]
    pub trigger: Option<String>,
    /// Optional sequence group filter
    #[serde(default)]
    pub group: Option<String>,
    /// Optional draft pin bindings (for testing unsaved edits inside the wizard)
    #[serde(default)]
    pub pins: Vec<PinBinding>,
    /// Optional draft handshake steps (falls back to saved component when empty)
    #[serde(default)]
    pub steps: Vec<HandshakeStep>,
    /// Optional draft serial config
    #[serde(default)]
    pub serial: Option<HandshakeSerialConfig>,
    /// Optional draft SPI slave responder config
    #[serde(default)]
    pub spi_slave: Option<SpiSlaveConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HandshakeTestResult {
    pub ok: bool,
    #[serde(default)]
    pub aborted: bool,
    #[serde(default)]
    pub skip_poll: bool,
    #[serde(default)]
    pub total_ms: u32,
    #[serde(default)]
    pub steps: Vec<HandshakeStepResult>,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentConfig {
    pub unit: String,
    #[serde(default = "default_scale")]
    pub scale: f64,
    #[serde(default)]
    pub offset: f64,
    #[serde(default)]
    pub min_value: f64,
    #[serde(default = "default_max")]
    pub max_value: f64,
    #[serde(default)]
    pub pwm_freq_hz: Option<u32>,
    #[serde(default)]
    pub poll_interval_ms: Option<u32>,
    #[serde(default)]
    pub pulse_ms: Option<u32>,
    #[serde(default)]
    pub invert: bool,
    #[serde(default)]
    pub calibration: Option<CalibrationCurve>,
    /// Multi-channel bundled-bus protocol (e.g. "davis_loop", "davis_cabled_iss", "modbus_rtu", "can_bus", "onewire_bus", "scpi_uart")
    #[serde(default)]
    pub bus_protocol: Option<String>,
    /// Address-mapped readback channels carried over a single shared bundled cable/bus
    #[serde(default)]
    pub bus_channels: Vec<BusChannelMapping>,
    /// Optional user-defined GPIO/serial hardware initialization & handshake steps
    #[serde(default)]
    pub handshake_steps: Vec<HandshakeStep>,
    /// Optional UART framing, RS-485 DE/RE, and hardware CTS/RTS flow-control settings
    #[serde(default)]
    pub handshake_serial: Option<HandshakeSerialConfig>,
    /// Optional always-on hardware SPI Slave / Peripheral Responder table (for consumer boards acting as SPI Master)
    #[serde(default)]
    pub spi_slave: Option<SpiSlaveConfig>,
    /// Selected catalog interfacing option ID (e.g. "wx_console_uart", "mfc_rs232_db9+none")
    #[serde(default)]
    pub interface_id: Option<String>,
    /// Active / user-customized target device pin guide (preserves chosen port & renamed/added target pins)
    #[serde(default)]
    pub pin_guide: Vec<ModulePinGuide>,
}

fn default_scale() -> f64 {
    1.0
}

fn default_max() -> f64 {
    100.0
}

impl Default for ComponentConfig {
    fn default() -> Self {
        Self {
            unit: "%".to_string(),
            scale: 1.0,
            offset: 0.0,
            min_value: 0.0,
            max_value: 100.0,
            pwm_freq_hz: None,
            poll_interval_ms: Some(2000),
            pulse_ms: None,
            invert: false,
            calibration: None,
            bus_protocol: None,
            bus_channels: Vec::new(),
            handshake_steps: Vec::new(),
            handshake_serial: None,
            spi_slave: None,
            interface_id: None,
            pin_guide: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelReading {
    pub label: String,
    pub value: f64,
    #[serde(default)]
    pub unit: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ComponentState {
    pub value: Option<f64>,
    pub raw_value: Option<f64>,
    pub setpoint: Option<f64>,
    pub secondary_value: Option<f64>,
    pub secondary_unit: Option<String>,
    #[serde(default)]
    pub channels: Vec<ChannelReading>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceComponent {
    pub id: String,
    pub device_id: String,
    pub catalog_id: Option<String>,
    pub name: String,
    pub hardware_label: String,
    pub kind: ComponentKind,
    pub pins: Vec<PinBinding>,
    pub config: ComponentConfig,
    pub state: ComponentState,
    #[serde(default)]
    pub inline_components: Vec<InlineComponent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PinLiveState {
    pub mode: String,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentFallback {
    pub component_id: String,
    /// "hold_last" | "fixed_setpoint" | "local_thermostat"
    pub mode: String,
    #[serde(default)]
    pub fixed_value: Option<f64>,
    #[serde(default)]
    pub sensor_component_id: Option<String>,
    #[serde(default)]
    pub curve_points: Vec<[f64; 2]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceSafetyConfig {
    #[serde(default = "default_true")]
    pub watchdog_enabled: bool,
    /// RP2040 hardware watchdog max is 8388 ms; default 8000 ms.
    #[serde(default = "default_wdt_ms")]
    pub watchdog_timeout_ms: u32,
    /// Seconds without server comms before Pico activates local failsafe outputs.
    #[serde(default = "default_offline_timeout_s")]
    pub offline_timeout_s: u32,
    #[serde(default = "default_true")]
    pub offline_alert_enabled: bool,
    #[serde(default = "default_offline_alert_delay_s")]
    pub offline_alert_delay_s: u32,
    #[serde(default)]
    pub fallbacks: Vec<ComponentFallback>,
}

fn default_true() -> bool {
    true
}
fn default_wdt_ms() -> u32 {
    8000
}
fn default_offline_timeout_s() -> u32 {
    30
}
fn default_offline_alert_delay_s() -> u32 {
    45
}

impl Default for DeviceSafetyConfig {
    fn default() -> Self {
        Self {
            watchdog_enabled: true,
            watchdog_timeout_ms: 8000,
            offline_timeout_s: 30,
            offline_alert_enabled: true,
            offline_alert_delay_s: 45,
            fallbacks: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DeviceDiagnostics {
    pub uptime_s: Option<u64>,
    pub boot_count: u32,
    /// "power_on" | "watchdog" | "soft_reset" | "brownout" | "unknown"
    pub reset_reason: Option<String>,
    pub last_reboot_at: Option<String>,
    pub free_mem_bytes: Option<u64>,
    pub failsafe_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub site_id: String,
    pub name: String,
    pub board_type: String,
    #[serde(skip_serializing)]
    pub token: String,
    pub online: bool,
    pub last_seen: Option<String>,
    pub ip_address: Option<String>,
    pub rssi: Option<i32>,
    pub firmware_version: Option<String>,
    pub map_x: f64,
    pub map_y: f64,
    pub room: String,
    pub notes: String,
    pub created_at: String,
    pub components: Vec<DeviceComponent>,
    pub pin_states: HashMap<String, PinLiveState>,
    #[serde(default)]
    pub permissions: EffectivePermissions,
    #[serde(default)]
    pub safety: DeviceSafetyConfig,
    #[serde(default)]
    pub diagnostics: DeviceDiagnostics,
    #[serde(default)]
    pub telemetry_interval_ms: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetryPoint {
    pub id: i64,
    pub device_id: String,
    pub component_id: String,
    pub metric: String,
    pub value: f64,
    pub unit: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PinRequirement {
    pub role: String,
    pub label: String,
    pub mode: String,
    pub recommended_gpio: u8,
    pub allowed_gpios: Vec<u8>,
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompanionHardware {
    pub name: String,
    pub role: String,
    pub required: bool,
    pub connection: String,
    pub purchase_url: Option<String>,
    pub vendor: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModulePinGuide {
    pub pin: String,
    pub target: String,
    /// "gpio" | "power" | "ground" | "tie" | "external" | "optional" | "nc"
    pub category: String,
    #[serde(default)]
    pub pin_role: Option<String>,
    #[serde(default)]
    pub notes: String,
}

fn default_catalog_source() -> String {
    "Curated".to_string()
}

fn default_verification() -> String {
    "inferred".to_string()
}

fn default_form_factor() -> String {
    "breakout".to_string()
}

fn default_driver_support() -> String {
    "generic_io".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogValidationIssue {
    pub item_index: usize,
    pub item_id: String,
    pub item_name: String,
    /// "error" | "warning"
    pub severity: String,
    pub field: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogHardware {
    pub id: String,
    pub name: String,
    pub manufacturer: String,
    pub part_number: String,
    pub category: String,
    pub kind: ComponentKind,
    pub description: String,
    pub supply_voltage: String,
    pub wiring_notes: String,
    pub formula_description: String,
    pub driver_hint: String,
    pub purchase_url: Option<String>,
    pub vendor: Option<String>,
    #[serde(default)]
    pub datasheet_url: Option<String>,
    #[serde(default)]
    pub image_url: Option<String>,
    #[serde(default)]
    pub i2c_addresses: Vec<String>,
    #[serde(default = "default_catalog_source")]
    pub source: String,
    #[serde(default = "default_verification")]
    pub verification: String,
    #[serde(default = "default_form_factor")]
    pub form_factor: String,
    #[serde(default = "default_driver_support")]
    pub driver_support: String,
    #[serde(default)]
    pub electrical_value: Option<String>,
    #[serde(default)]
    pub is_inline_part: bool,
    pub pin_requirements: Vec<PinRequirement>,
    #[serde(default)]
    pub pin_guide: Vec<ModulePinGuide>,
    #[serde(default)]
    pub companion_hardware: Vec<CompanionHardware>,
    #[serde(default)]
    pub default_inline_components: Vec<InlineComponent>,
    pub default_config: ComponentConfig,
    pub secondary_unit: Option<String>,
    #[serde(default)]
    pub custom: bool,
}

// ======================== REQUEST / RESPONSE DTOs ========================

#[derive(Debug, Deserialize)]
pub struct SetupOwnerRequest {
    pub username: String,
    pub display_name: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePreferencesRequest {
    pub theme_mode: Option<String>,
    pub theme_accent: Option<String>,
    pub display_name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserRequest {
    pub username: String,
    pub display_name: String,
    pub password: String,
    #[serde(default)]
    pub is_owner: bool,
}

#[derive(Debug, Deserialize)]
pub struct UpdateUserRequest {
    pub display_name: Option<String>,
    pub password: Option<String>,
    pub is_owner: Option<bool>,
    pub disabled: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateUserPermissionsRequest {
    pub site_access: Vec<SiteAccessGrant>,
    pub device_overrides: Vec<DevicePermissionOverride>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSiteRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub default_wifi_ssid: String,
    #[serde(default)]
    pub default_wifi_password: String,
    #[serde(default = "default_server_ws_url")]
    pub server_ws_url: String,
    #[serde(default = "default_timezone")]
    pub timezone: String,
    #[serde(default = "default_telemetry_interval")]
    pub telemetry_interval_ms: u32,
}

#[derive(Debug, Deserialize)]
pub struct UpdateSiteRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    pub default_wifi_ssid: Option<String>,
    /// If Some(""), clears password; if None, preserves existing saved password.
    pub default_wifi_password: Option<String>,
    pub server_ws_url: Option<String>,
    pub timezone: Option<String>,
    pub telemetry_interval_ms: Option<u32>,
    pub floorplan_data_url: Option<String>,
    pub zones: Option<Vec<MapZone>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateSiteFloorplanRequest {
    pub floorplan_data_url: Option<String>,
    pub zones: Option<Vec<MapZone>>,
}

#[derive(Debug, Deserialize)]
pub struct CreateGroupRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub device_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct BulkGroupActionRequest {
    /// ComponentKind string to target, e.g. "fan_controller", "relay_switch", "pwm_output"
    pub kind: ComponentKind,
    pub value: f64,
}

#[derive(Debug, Deserialize)]
pub struct ImportCatalogPackRequest {
    pub items: Vec<CatalogHardware>,
}

#[derive(Debug, Deserialize)]
pub struct PruneTelemetryRequest {
    pub retention_days: i64,
}

fn default_server_ws_url() -> String {
    "ws://192.168.1.100:8080/ws/device".to_string()
}

fn default_timezone() -> String {
    "America/New_York".to_string()
}

fn default_telemetry_interval() -> u32 {
    2000
}

#[derive(Debug, Deserialize)]
pub struct CreateDeviceRequest {
    pub site_id: Option<String>,
    pub name: String,
    #[serde(default = "default_board_type")]
    pub board_type: String,
    #[serde(default = "default_room")]
    pub room: String,
    pub map_x: Option<f64>,
    pub map_y: Option<f64>,
    #[serde(default)]
    pub notes: String,
}

fn default_board_type() -> String {
    "pico_w".to_string()
}

fn default_room() -> String {
    "Unassigned".to_string()
}

#[derive(Debug, Deserialize)]
pub struct UpdateDeviceRequest {
    pub site_id: Option<String>,
    pub name: Option<String>,
    pub board_type: Option<String>,
    pub room: Option<String>,
    pub map_x: Option<f64>,
    pub map_y: Option<f64>,
    pub notes: Option<String>,
    pub telemetry_interval_ms: Option<u32>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertComponentRequest {
    pub catalog_id: Option<String>,
    pub name: String,
    pub hardware_label: String,
    pub kind: ComponentKind,
    pub pins: Vec<PinBinding>,
    pub config: ComponentConfig,
    pub secondary_unit: Option<String>,
    #[serde(default)]
    pub inline_components: Vec<InlineComponent>,
}

#[derive(Debug, Deserialize)]
pub struct SetpointCommandRequest {
    pub value: f64,
}

#[derive(Debug, Deserialize)]
pub struct ProvisionPrepareRequest {
    pub site_id: String,
    pub name: String,
    #[serde(default = "default_board_type")]
    pub board_type: String,
    #[serde(default = "default_room")]
    pub room: String,
    /// Optional overrides; when omitted/empty, pulls from the site's stored settings.
    pub wifi_ssid: Option<String>,
    pub wifi_password: Option<String>,
    pub server_ws_url: Option<String>,
    /// Optional: rotate token & re-flash an existing device (replacement / post-migration).
    pub replace_device_id: Option<String>,
    /// Optional: import hardware/pin/calibration blueprint while provisioning a brand-new Pico.
    pub imported_blueprint: Option<DeviceBlueprint>,
}

#[derive(Debug, Serialize)]
pub struct ProvisionPrepareResponse {
    pub device: Device,
    pub site_id: String,
    pub site_name: String,
    pub token: String,
    pub config_json: String,
    pub files: HashMap<String, String>,
    pub uf2_download_url: String,
    pub uf2_board_label: String,
    pub replaced_existing: bool,
    pub restored_components: usize,
}

// ======================== PORTABLE BLUEPRINTS (EXPORT / IMPORT) ========================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentBlueprint {
    pub catalog_id: Option<String>,
    pub name: String,
    pub hardware_label: String,
    pub kind: ComponentKind,
    pub pins: Vec<PinBinding>,
    pub config: ComponentConfig,
    pub secondary_unit: Option<String>,
    pub default_setpoint: Option<f64>,
    #[serde(default)]
    pub inline_components: Vec<InlineComponent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceBlueprint {
    pub schema_version: u32,
    pub blueprint_kind: String,
    pub exported_at: String,
    pub source_device_id: Option<String>,
    pub name: String,
    pub board_type: String,
    pub room: String,
    pub map_x: f64,
    pub map_y: f64,
    pub notes: String,
    pub components: Vec<ComponentBlueprint>,
    #[serde(default)]
    pub safety: Option<DeviceSafetyConfig>,
    #[serde(default)]
    pub telemetry_interval_ms: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteBlueprintMeta {
    pub name: String,
    pub description: String,
    pub default_wifi_ssid: String,
    pub server_ws_url: String,
    pub timezone: String,
    pub telemetry_interval_ms: u32,
    #[serde(default)]
    pub floorplan_data_url: String,
    #[serde(default)]
    pub zones: Vec<MapZone>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteBlueprint {
    pub schema_version: u32,
    pub blueprint_kind: String,
    pub exported_at: String,
    pub source_site_id: Option<String>,
    pub site: SiteBlueprintMeta,
    pub devices: Vec<DeviceBlueprint>,
}

#[derive(Debug, Deserialize)]
pub struct ImportSiteRequest {
    pub blueprint: SiteBlueprint,
    pub override_name: Option<String>,
    pub wifi_ssid: Option<String>,
    pub wifi_password: Option<String>,
    pub server_ws_url: Option<String>,
}

fn default_apply_mode() -> String {
    "replace".to_string()
}

fn default_true_bool() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct ApplyBlueprintRequest {
    pub blueprint: DeviceBlueprint,
    /// "replace" replaces existing components on the target adopted MCU; "append" adds alongside them
    #[serde(default = "default_apply_mode")]
    pub mode: String,
    #[serde(default)]
    pub custom_parts: Vec<CatalogHardware>,
    #[serde(default = "default_true_bool")]
    pub auto_remap_pins: bool,
    #[serde(default = "default_true_bool")]
    pub apply_notes: bool,
    #[serde(default)]
    pub apply_safety: bool,
}

// ======================== PHASE 3 HARDWARE TOOLS DTOs ========================

#[derive(Debug, Deserialize)]
pub struct ScanI2cRequest {
    #[serde(default = "default_sda")]
    pub sda_gpio: u8,
    #[serde(default = "default_scl")]
    pub scl_gpio: u8,
}

fn default_sda() -> u8 {
    0
}

fn default_scl() -> u8 {
    1
}

#[derive(Debug, Clone, Serialize)]
pub struct DetectedI2cDevice {
    pub address: u8,
    pub hex: String,
    pub possible_hardware: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct PinTestRequest {
    pub gpio: u8,
    /// "high" | "low" | "pulse" | "pwm" | "read"
    pub mode: String,
    pub value: Option<f64>,
    pub duration_ms: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalUsbDrive {
    pub path: String,
    pub label: String,
    pub board_hint: String,
}

/// Valid user-accessible GPIO pins on Raspberry Pi Pico W / Pico 2 W (excludes CYW43 Wi-Fi pins 23, 24, 25, 29).
pub fn valid_pico_w_gpios() -> Vec<u8> {
    vec![
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 26, 27,
        28,
    ]
}

pub fn adc_pico_w_gpios() -> Vec<u8> {
    vec![26, 27, 28]
}

// ======================== PHASE 5: AUTOMATION, ALERTS & AUDIT MODELS ========================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutomationRule {
    pub id: String,
    pub site_id: String,
    pub name: String,
    pub description: String,
    pub enabled: bool,
    /// "curve" | "threshold" | "schedule"
    pub rule_type: String,
    #[serde(default)]
    pub source_device_id: String,
    #[serde(default)]
    pub source_component_id: String,
    pub target_device_id: String,
    pub target_component_id: String,
    #[serde(default)]
    pub curve_points: Vec<[f64; 2]>,
    /// "gt" | "gte" | "lt" | "lte"
    #[serde(default = "default_op_gt")]
    pub operator: String,
    #[serde(default)]
    pub threshold: f64,
    #[serde(default = "default_hysteresis")]
    pub hysteresis: f64,
    #[serde(default = "default_action_val")]
    pub action_value: f64,
    #[serde(default)]
    pub reset_value: Option<f64>,
    #[serde(default = "default_min_delta")]
    pub min_delta: f64,
    #[serde(default = "default_cooldown_s")]
    pub cooldown_s: u32,
    /// Optional daily timer start ("HH:MM", 24h) when rule_type == "schedule"
    #[serde(default)]
    pub schedule_start: Option<String>,
    /// Optional daily timer stop ("HH:MM", 24h) when rule_type == "schedule"
    #[serde(default)]
    pub schedule_end: Option<String>,
    /// Optional weekdays ("mon".."sun"); empty means every day
    #[serde(default)]
    pub schedule_days: Vec<String>,
    pub last_triggered_at: Option<String>,
    pub last_output_value: Option<f64>,
    #[serde(default)]
    pub trigger_count: u64,
    pub created_at: String,
}

fn default_op_gt() -> String {
    "gt".to_string()
}
fn default_hysteresis() -> f64 {
    1.5
}
fn default_action_val() -> f64 {
    100.0
}
fn default_min_delta() -> f64 {
    1.0
}
fn default_cooldown_s() -> u32 {
    5
}

#[derive(Debug, Deserialize)]
pub struct UpsertAutomationRuleRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub rule_type: String,
    #[serde(default)]
    pub source_device_id: String,
    #[serde(default)]
    pub source_component_id: String,
    pub target_device_id: String,
    pub target_component_id: String,
    #[serde(default)]
    pub curve_points: Vec<[f64; 2]>,
    #[serde(default = "default_op_gt")]
    pub operator: String,
    #[serde(default)]
    pub threshold: f64,
    #[serde(default = "default_hysteresis")]
    pub hysteresis: f64,
    #[serde(default = "default_action_val")]
    pub action_value: f64,
    #[serde(default)]
    pub reset_value: Option<f64>,
    #[serde(default = "default_min_delta")]
    pub min_delta: f64,
    #[serde(default = "default_cooldown_s")]
    pub cooldown_s: u32,
    #[serde(default)]
    pub schedule_start: Option<String>,
    #[serde(default)]
    pub schedule_end: Option<String>,
    #[serde(default)]
    pub schedule_days: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct CurvePreviewRequest {
    pub input_value: f64,
    pub curve_points: Vec<[f64; 2]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationChannel {
    pub id: String,
    pub site_id: String,
    pub name: String,
    /// "webhook" | "discord" | "ntfy" | "email_smtp"
    pub channel_type: String,
    pub enabled: bool,
    pub target_url: String,
    #[serde(skip_serializing)]
    pub auth_secret_enc: String,
    pub has_auth_secret: bool,
    pub email_to: Option<String>,
    pub email_from: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateNotificationChannelRequest {
    pub name: String,
    pub channel_type: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub target_url: String,
    pub auth_secret: Option<String>,
    pub email_to: Option<String>,
    pub email_from: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertRule {
    pub id: String,
    pub site_id: String,
    pub name: String,
    pub enabled: bool,
    /// "sensor_high" | "sensor_low" | "cycle_complete" | "device_offline" | "watchdog_reboot"
    pub condition_type: String,
    pub device_id: Option<String>,
    pub component_id: Option<String>,
    pub threshold: Option<f64>,
    /// For "cycle_complete": value above which the appliance is considered actively running (e.g., 5.0 A)
    #[serde(default)]
    pub active_threshold: Option<f64>,
    /// For "cycle_complete": minimum active duration in seconds before dropping below `threshold` fires the alert
    #[serde(default = "default_min_active_s")]
    pub min_active_s: u32,
    /// "info" | "warning" | "critical"
    pub severity: String,
    pub cooldown_s: u32,
    pub last_fired_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateAlertRuleRequest {
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub condition_type: String,
    pub device_id: Option<String>,
    pub component_id: Option<String>,
    pub threshold: Option<f64>,
    #[serde(default)]
    pub active_threshold: Option<f64>,
    #[serde(default = "default_min_active_s")]
    pub min_active_s: u32,
    #[serde(default = "default_severity")]
    pub severity: String,
    #[serde(default = "default_alert_cooldown")]
    pub cooldown_s: u32,
}

fn default_min_active_s() -> u32 {
    30
}

fn default_severity() -> String {
    "warning".to_string()
}
fn default_alert_cooldown() -> u32 {
    300
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertEvent {
    pub id: i64,
    pub site_id: String,
    pub rule_id: Option<String>,
    pub device_id: Option<String>,
    pub severity: String,
    pub title: String,
    pub message: String,
    pub acknowledged: bool,
    pub acknowledged_by: Option<String>,
    pub acknowledged_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditLogEntry {
    pub id: i64,
    pub site_id: Option<String>,
    pub device_id: Option<String>,
    pub actor_user_id: Option<String>,
    pub actor_name: String,
    pub category: String,
    pub action: String,
    pub summary: String,
    pub details_json: String,
    pub created_at: String,
}

// ======================== PHASE 9: COMMUNITY CROWDSOURCING HUB & PERSONAL API KEYS ========================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommunitySubmission {
    pub id: String,
    /// "project" | "catalog_part" | "board_profile"
    pub submission_kind: String,
    pub title: String,
    pub summary: String,
    pub contributor: String,
    #[serde(default)]
    pub contributor_url: Option<String>,
    pub board_type: String,
    pub category: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub tested_on_hardware: bool,
    /// "pending" | "approved" | "rejected"
    pub status: String,
    #[serde(default)]
    pub reviewer_notes: String,
    #[serde(default)]
    pub validation_errors: usize,
    #[serde(default)]
    pub validation_warnings: usize,
    pub fingerprint: String,
    /// Strictly secret-free payload:
    /// - "project": { device_blueprint, custom_parts, automation_rules, hardware_notes }
    /// - "catalog_part": { item: CatalogHardware }
    /// - "board_profile": { board: McuBoardProfile }
    pub payload: serde_json::Value,
    #[serde(default)]
    pub source_instance_version: String,
    pub created_at: String,
    #[serde(default)]
    pub reviewed_at: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CommunitySubmitRequest {
    /// "project" | "catalog_part" | "board_profile"
    pub submission_kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub contributor: String,
    #[serde(default)]
    pub contributor_url: Option<String>,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub tested_on_hardware: bool,
    /// For "project": ID of an existing device on this server to export & scrub.
    #[serde(default)]
    pub device_id: Option<String>,
    /// For "project" (Project Builder): direct DeviceBlueprint payload without needing a live adopted device.
    #[serde(default)]
    pub project_blueprint: Option<DeviceBlueprint>,
    /// For "project" (Project Builder): inline custom CatalogHardware parts to bundle & promote into global catalog.
    #[serde(default)]
    pub custom_parts: Vec<CatalogHardware>,
    /// For "project" (Project Builder): author comments, pin notes, tips, and safety warnings.
    #[serde(default)]
    pub annotations: Vec<serde_json::Value>,
    /// Optional base firmware/sketch source attached to a Project Builder submission (scrubbed before storing).
    #[serde(default)]
    pub source_code: Option<String>,
    #[serde(default)]
    pub source_framework: Option<String>,
    #[serde(default)]
    pub source_filename: Option<String>,
    /// Optional standalone companion MCU ID (e.g. "ch32v003", "attiny85", "rp2040_zero").
    #[serde(default)]
    pub companion_mcu_id: Option<String>,
    /// Optional multi-MCU companion board definitions & source code (secrets scrubbed on server).
    #[serde(default)]
    pub companion_boards: Vec<serde_json::Value>,
    /// Optional explicit inter-board / inter-part wiring connections from Project Builder.
    #[serde(default)]
    pub connections: Vec<serde_json::Value>,
    /// Optional lossless Project Builder part metadata (part IDs, interface selections, activePinGuide) for exact reload.
    #[serde(default)]
    pub builder_parts_meta: Vec<serde_json::Value>,
    /// For "catalog_part": ID of an existing catalog/custom part, or an inline CatalogHardware item.
    #[serde(default)]
    pub catalog_item_id: Option<String>,
    #[serde(default)]
    pub catalog_item: Option<CatalogHardware>,
    /// For "board_profile": custom MCU board profile payload.
    #[serde(default)]
    pub board_profile: Option<serde_json::Value>,
    #[serde(default)]
    pub hardware_notes: String,
    /// "preview" | "local_and_hub" | "local_only"
    #[serde(default)]
    pub mode: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CommunityIntakeRequest {
    pub submission_kind: String,
    pub title: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub contributor: String,
    #[serde(default)]
    pub contributor_url: Option<String>,
    #[serde(default)]
    pub board_type: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub tested_on_hardware: bool,
    pub payload: serde_json::Value,
    #[serde(default)]
    pub source_instance_version: String,
}

#[derive(Debug, Deserialize)]
pub struct CommunityReviewRequest {
    /// "approved" | "rejected" | "pending"
    pub status: String,
    #[serde(default)]
    pub reviewer_notes: String,
}

#[derive(Debug, Deserialize)]
pub struct CommunityConfigUpdateRequest {
    #[serde(default)]
    pub hub_url: Option<String>,
    #[serde(default)]
    pub accept_public_intake: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonalApiKey {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub key_prefix: String,
    #[serde(default)]
    pub last_used_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateApiKeyRequest {
    pub name: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handshake_schema_is_backwards_compatible_and_roundtrips() {
        let legacy_json = r#"{
            "unit": "°F",
            "handshake_steps": [
                {
                    "id": "hs-1",
                    "trigger": "on_init",
                    "action": "pin_pulse_low",
                    "pin_role": "reset",
                    "duration_ms": 50
                }
            ]
        }"#;
        let cfg: ComponentConfig = serde_json::from_str(legacy_json).expect("legacy config");
        assert_eq!(cfg.handshake_steps.len(), 1);
        assert!(cfg.handshake_steps[0].enabled);
        assert!(cfg.handshake_serial.is_none());

        let legacy_pin: PinBinding =
            serde_json::from_str(r#"{"role":"ready","gpio":4,"mode":"digital_in"}"#)
                .expect("legacy pin");
        assert!(legacy_pin.pull.is_none());

        let modern_json = r#"{
            "unit": "V",
            "handshake_serial": {
                "baud_rate": 19200,
                "data_bits": 8,
                "parity": "even",
                "stop_bits": 1,
                "de_re_pin_role": "de_re"
            },
            "handshake_steps": [
                {
                    "id": "hs-2",
                    "enabled": true,
                    "group": "Wake",
                    "trigger": "before_poll",
                    "condition": "if_pin_low",
                    "condition_pin_role": "busy",
                    "action": "uart_send",
                    "payload": "hex:01 03 00 00 00 02",
                    "append_crc": "modbus_crc16",
                    "retry_count": 3,
                    "retry_delay_ms": 100,
                    "on_fail": "retry_group"
                }
            ]
        }"#;
        let modern: ComponentConfig = serde_json::from_str(modern_json).expect("modern config");
        assert_eq!(modern.handshake_serial.as_ref().unwrap().baud_rate, Some(19200));
        assert_eq!(modern.handshake_steps[0].on_fail.as_deref(), Some("retry_group"));
        assert_eq!(modern.handshake_steps[0].append_crc.as_deref(), Some("modbus_crc16"));
        assert!(modern.spi_slave.is_none());

        let slave_json = r#"{
            "unit": "txns",
            "spi_slave": {
                "enabled": true,
                "spi_mode": 0,
                "spi_baud_hz": 1000000,
                "bit_order": "msb",
                "cs_active_low": true,
                "reset_fifo_on_cs_high": true,
                "idle_byte_hex": "0x00",
                "rules": [
                    {
                        "id": "r1",
                        "name": "STATUS",
                        "command_hex": "0xD7",
                        "dummy_bytes": 0,
                        "response_hex": "0x8C"
                    },
                    {
                        "id": "r2",
                        "name": "SECURITY",
                        "command_hex": "0x77",
                        "dummy_bytes": 3,
                        "response_mode": "lut_random",
                        "response_hex": "",
                        "total_length": 128,
                        "header_offset": 0,
                        "header_hex": "9A 2F 21",
                        "random_start": 64,
                        "random_end": 128,
                        "rng_seed_hex": "0xA53C91E7",
                        "rng_mix_time": true,
                        "rng_regen_policy": "on_init",
                        "calc_start": 3,
                        "calc_end": 64,
                        "calc_source_offset": 64,
                        "calc_index_op": "add_i",
                        "lut_hex": "00 04 08 0C"
                    }
                ]
            }
        }"#;
        let slv_cfg: ComponentConfig = serde_json::from_str(slave_json).expect("spi slave config");
        let slv = slv_cfg.spi_slave.expect("spi_slave present");
        assert!(slv.enabled);
        assert_eq!(slv.spi_baud_hz, Some(1_000_000));
        assert_eq!(slv.rules.len(), 2);
        assert_eq!(slv.rules[1].dummy_bytes, 3);
        assert_eq!(slv.rules[1].response_mode.as_deref(), Some("lut_random"));
        assert_eq!(slv.rules[1].calc_source_offset, Some(64));
    }
}
