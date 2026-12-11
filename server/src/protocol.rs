use crate::models::{
    AlertEvent, AuditLogEntry, ChannelReading, ComponentState, Device, DeviceComponent,
    DeviceSafetyConfig, HandshakeSerialConfig, HandshakeStep, HandshakeStepResult, PinBinding,
    PinLiveState, SpiSlaveConfig, TelemetryPoint,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Messages sent from a Pico/Pi agent to the MCUHive server over `/ws/device`.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DeviceToServerMsg {
    Hello {
        device_id: String,
        /// Linked site ID verified against the device's assigned site.
        site_id: Option<String>,
        token: String,
        board_type: Option<String>,
        firmware_version: Option<String>,
        ip_address: Option<String>,
        rssi: Option<i32>,
        #[serde(default)]
        uptime_s: Option<u64>,
        #[serde(default)]
        boot_count: Option<u32>,
        #[serde(default)]
        reset_reason: Option<String>,
        #[serde(default)]
        free_mem_bytes: Option<u64>,
    },
    Telemetry {
        rssi: Option<i32>,
        #[serde(default)]
        uptime_s: Option<u64>,
        #[serde(default)]
        free_mem_bytes: Option<u64>,
        #[serde(default)]
        failsafe_active: Option<bool>,
        #[serde(default)]
        pin_states: HashMap<String, PinLiveState>,
        #[serde(default)]
        components: Vec<ComponentTelemetryReading>,
    },
    Ack {
        command_id: String,
        ok: bool,
        error: Option<String>,
    },
    I2cScanResult {
        request_id: String,
        addresses: Vec<u8>,
        error: Option<String>,
    },
    PinTestResult {
        request_id: String,
        gpio: u8,
        ok: bool,
        value: Option<f64>,
        error: Option<String>,
    },
    HandshakeResult {
        request_id: String,
        ok: bool,
        #[serde(default)]
        aborted: bool,
        #[serde(default)]
        skip_poll: bool,
        #[serde(default)]
        total_ms: u32,
        #[serde(default)]
        steps: Vec<HandshakeStepResult>,
        #[serde(default)]
        error: Option<String>,
    },
    Pong,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ComponentTelemetryReading {
    pub component_id: String,
    pub raw_value: Option<f64>,
    pub value: Option<f64>,
    pub secondary_value: Option<f64>,
    #[serde(default)]
    pub channels: Vec<ChannelReading>,
}

/// Messages sent from the MCUHive server to a connected Pico/Pi over `/ws/device`.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerToDeviceMsg {
    Welcome {
        server_time: String,
        site_id: String,
        site_name: String,
        device_name: String,
    },
    SyncConfig {
        components: Vec<DeviceComponent>,
        safety: DeviceSafetyConfig,
        telemetry_interval_ms: u32,
    },
    Command {
        command_id: String,
        component_id: String,
        action: String,
        value: f64,
    },
    ScanI2c {
        request_id: String,
        sda_gpio: u8,
        scl_gpio: u8,
    },
    PinTest {
        request_id: String,
        gpio: u8,
        mode: String,
        value: Option<f64>,
        duration_ms: Option<u32>,
    },
    RunHandshake {
        request_id: String,
        component_id: Option<String>,
        trigger: Option<String>,
        group: Option<String>,
        pins: Vec<PinBinding>,
        steps: Vec<HandshakeStep>,
        serial: Option<HandshakeSerialConfig>,
        spi_slave: Option<SpiSlaveConfig>,
    },
    OtaUpdate {
        command_id: String,
        version: String,
        files: HashMap<String, String>,
    },
    OtaChunk {
        command_id: String,
        filename: String,
        data: String,
        append: bool,
    },
    OtaCommit {
        command_id: String,
        version: String,
        files: Vec<String>,
    },
    #[allow(dead_code)]
    Ping,
    Error {
        message: String,
    },
}

/// Real-time events broadcast from the MCUHive server to browsers connected on `/ws/ui`.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerToUiMsg {
    Snapshot {
        devices: Vec<Device>,
    },
    DeviceUpdated {
        device: Device,
    },
    DeviceDeleted {
        device_id: String,
        site_id: String,
    },
    Telemetry {
        device_id: String,
        site_id: String,
        rssi: Option<i32>,
        last_seen: String,
        pin_states: HashMap<String, PinLiveState>,
        component_states: HashMap<String, ComponentState>,
        points: Vec<TelemetryPoint>,
    },
    SitesChanged,
    AlertCreated {
        alert: AlertEvent,
    },
    AuditAdded {
        entry: AuditLogEntry,
    },
}
