use crate::auth::AuthUser;
use crate::models::{
    valid_pico_w_gpios, DetectedI2cDevice, PinTestRequest, ScanI2cRequest,
};
use crate::protocol::ServerToDeviceMsg;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::oneshot;
use uuid::Uuid;

const PICO_MAIN_PY: &str = include_str!("../../../firmware/pico-micropython/main.py");
const PICO_WS_CLIENT_PY: &str = include_str!("../../../firmware/pico-micropython/ws_client.py");
const PICO_DRIVERS_PY: &str = include_str!("../../../firmware/pico-micropython/drivers.py");
const AGENT_VERSION: &str = "0.6.0-mpy";

fn match_i2c_address(addr: u8) -> Vec<String> {
    match addr {
        0x18 => vec![
            "Adafruit MCP9808 High-Accuracy Temp Sensor".into(),
            "SparkFun Qwiic Single Relay (0x18)".into(),
        ],
        0x19 => vec!["SparkFun Qwiic Single Relay (Alt Addr 0x19)".into()],
        0x36 => vec!["Adafruit STEMMA Capacitive Soil Moisture Sensor".into()],
        0x38 => vec!["Adafruit AHT20 Temperature & Humidity Sensor".into()],
        0x40 => vec!["Adafruit INA219 High-Side Current & Voltage Sensor".into()],
        0x44 => vec!["Adafruit Sensirion SHT40 Temp & Humidity Sensor".into()],
        0x4C => vec!["Adafruit EMC2101 I2C PC Fan Controller & Temp Sensor".into()],
        0x62 => vec!["Adafruit SCD-40 True CO2, Temp & Humidity Sensor".into()],
        0x76 | 0x77 => vec!["Adafruit BME280 Temp, Humidity & Pressure Breakout".into()],
        _ => vec!["Unrecognized I2C Device".into()],
    }
}

fn require_configure(
    state: &Arc<AppState>,
    user: &crate::models::User,
    device_id: &str,
) -> Result<(String, String), (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let Some(dev) = db
        .get_device(device_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))));
    };
    let perm = db
        .effective_device_permissions(user, &dev.id, &dev.site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Configure permission required for hardware diagnostics & OTA" })),
        ));
    }
    Ok((dev.site_id, dev.name))
}

/// Live I2C bus scan on a connected Pico W / Pico 2 W (returns detected hex addresses + matching catalog parts).
pub async fn scan_i2c(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
    Json(req): Json<ScanI2cRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_configure(&state, &user, &device_id)?;
    let valid = valid_pico_w_gpios();
    if !valid.contains(&req.sda_gpio) || !valid.contains(&req.scl_gpio) || req.sda_gpio == req.scl_gpio {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Choose two distinct valid GPIO pins for SDA and SCL" })),
        ));
    }

    let req_id = Uuid::new_v4().simple().to_string();
    let (tx, rx) = oneshot::channel();
    {
        let mut waiters = state
            .i2c_waiters
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        waiters.insert(req_id.clone(), tx);
    }

    let sent = state
        .send_to_device(
            &device_id,
            ServerToDeviceMsg::ScanI2c {
                request_id: req_id.clone(),
                sda_gpio: req.sda_gpio,
                scl_gpio: req.scl_gpio,
            },
        )
        .await;
    if !sent {
        if let Ok(mut w) = state.i2c_waiters.lock() {
            w.remove(&req_id);
        }
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": "Device is offline — connect the Pico to scan its I2C bus" })),
        ));
    }

    let reply = tokio::time::timeout(Duration::from_secs(6), rx).await;
    if let Ok(mut w) = state.i2c_waiters.lock() {
        w.remove(&req_id);
    }

    match reply {
        Ok(Ok(res)) => {
            if let Some(err) = res.error {
                return Err((StatusCode::BAD_GATEWAY, Json(json!({ "error": err }))));
            }
            let detected: Vec<DetectedI2cDevice> = res
                .addresses
                .into_iter()
                .map(|a| DetectedI2cDevice {
                    address: a,
                    hex: format!("0x{:02X}", a),
                    possible_hardware: match_i2c_address(a),
                })
                .collect();
            Ok(Json(json!({
                "sda_gpio": req.sda_gpio,
                "scl_gpio": req.scl_gpio,
                "devices": detected,
            })))
        }
        _ => Err((
            StatusCode::GATEWAY_TIMEOUT,
            Json(json!({ "error": "Timed out waiting for I2C scan result from Pico" })),
        )),
    }
}

/// Interactive single-pin wiring test (drive HIGH, LOW, PULSE, PWM, or READ any GPIO).
pub async fn pin_test(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
    Json(req): Json<PinTestRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_configure(&state, &user, &device_id)?;
    if !valid_pico_w_gpios().contains(&req.gpio) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("GP{} is not a valid user GPIO on Pico W / Pico 2 W", req.gpio) })),
        ));
    }
    if !["high", "low", "pulse", "pwm", "read"].contains(&req.mode.as_str()) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid mode (use high, low, pulse, pwm, or read)" })),
        ));
    }

    let req_id = Uuid::new_v4().simple().to_string();
    let (tx, rx) = oneshot::channel();
    {
        let mut waiters = state
            .pin_test_waiters
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        waiters.insert(req_id.clone(), tx);
    }

    let sent = state
        .send_to_device(
            &device_id,
            ServerToDeviceMsg::PinTest {
                request_id: req_id.clone(),
                gpio: req.gpio,
                mode: req.mode.clone(),
                value: req.value,
                duration_ms: req.duration_ms,
            },
        )
        .await;
    if !sent {
        if let Ok(mut w) = state.pin_test_waiters.lock() {
            w.remove(&req_id);
        }
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": "Device is offline — connect the Pico to run pin tests" })),
        ));
    }

    let reply = tokio::time::timeout(Duration::from_secs(6), rx).await;
    if let Ok(mut w) = state.pin_test_waiters.lock() {
        w.remove(&req_id);
    }

    match reply {
        Ok(Ok(res)) => Ok(Json(json!({
            "gpio": res.gpio,
            "mode": req.mode,
            "ok": res.ok,
            "value": res.value,
            "error": res.error,
        }))),
        _ => Err((
            StatusCode::GATEWAY_TIMEOUT,
            Json(json!({ "error": "Timed out waiting for pin test response from Pico" })),
        )),
    }
}

/// Pushes the latest embedded MicroPython agent (`main.py`, `ws_client.py`, `drivers.py`) over WebSocket (OTA).
pub async fn push_ota_update(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (site_id, dev_name) = require_configure(&state, &user, &device_id)?;

    let cmd_id = Uuid::new_v4().simple().to_string();
    let (tx, rx) = oneshot::channel();
    {
        let mut waiters = state
            .ack_waiters
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        waiters.insert(cmd_id.clone(), tx);
    }

    let mut files = HashMap::new();
    files.insert("main.py".to_string(), PICO_MAIN_PY.to_string());
    files.insert("ws_client.py".to_string(), PICO_WS_CLIENT_PY.to_string());
    files.insert("drivers.py".to_string(), PICO_DRIVERS_PY.to_string());

    let sent = state
        .send_to_device(
            &device_id,
            ServerToDeviceMsg::OtaUpdate {
                command_id: cmd_id.clone(),
                version: AGENT_VERSION.to_string(),
                files,
            },
        )
        .await;
    if !sent {
        if let Ok(mut w) = state.ack_waiters.lock() {
            w.remove(&cmd_id);
        }
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": "Device is offline — OTA update requires an active connection" })),
        ));
    }

    let reply = tokio::time::timeout(Duration::from_secs(10), rx).await;
    if let Ok(mut w) = state.ack_waiters.lock() {
        w.remove(&cmd_id);
    }

    match reply {
        Ok(Ok(ack)) if ack.ok => {
            state.record_audit(
                Some(&site_id),
                Some(&device_id),
                Some(&user.id),
                &user.username,
                "ota",
                "push_ota",
                &format!("Pushed OTA firmware {} to {}", AGENT_VERSION, dev_name),
                json!({ "version": AGENT_VERSION }),
            );
            Ok(Json(json!({
                "ok": true,
                "version": AGENT_VERSION,
                "message": "OTA files written to Pico flash; board is rebooting into new agent.",
            })))
        }
        Ok(Ok(ack)) => Err((
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": ack.error.unwrap_or_else(|| "Device rejected OTA update".into()) })),
        )),
        _ => Err((
            StatusCode::GATEWAY_TIMEOUT,
            Json(json!({ "error": "Timed out waiting for OTA confirmation from Pico" })),
        )),
    }
}
