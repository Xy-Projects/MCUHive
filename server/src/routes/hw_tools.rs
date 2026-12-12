use crate::auth::AuthUser;
use crate::boards::get_board_profile;
use crate::models::{
    valid_pico_w_gpios, DetectedI2cDevice, HandshakeTestRequest, PinTestRequest, ScanI2cRequest,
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
const PICO_OTA_STAGE1_PY: &str = include_str!("../../../firmware/pico-micropython/ota_stage1.py");
pub const AGENT_VERSION: &str = "0.9.7-mpy";
const OTA_CHUNK_BYTES: usize = 2048;

/// Returns the server's currently bundled MicroPython agent version and file sizes.
pub async fn get_firmware_info() -> Json<Value> {
    Json(json!({
        "agent_version": AGENT_VERSION,
        "chunk_bytes": OTA_CHUNK_BYTES,
        "files": {
            "main.py": PICO_MAIN_PY.len(),
            "ws_client.py": PICO_WS_CLIENT_PY.len(),
            "drivers.py": PICO_DRIVERS_PY.len(),
        }
    }))
}

fn split_utf8_chunks(s: &str, max_bytes: usize) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    while start < s.len() {
        let mut end = (start + max_bytes).min(s.len());
        while end > start && !s.is_char_boundary(end) {
            end -= 1;
        }
        out.push(&s[start..end]);
        start = end;
    }
    out
}

fn supports_chunked_ota(fw: Option<&str>) -> bool {
    let Some(v) = fw else {
        return false;
    };
    if v.ends_with("-ota-stage1") || v.ends_with("-sim") {
        return true;
    }
    let clean = v.split('-').next().unwrap_or(v);
    let mut parts = clean.split('.').filter_map(|p| p.parse::<u32>().ok());
    let major = parts.next().unwrap_or(0);
    let minor = parts.next().unwrap_or(0);
    let patch = parts.next().unwrap_or(0);
    (major, minor, patch) >= (0, 6, 3)
}

async fn send_and_wait_ack(
    state: &Arc<AppState>,
    device_id: &str,
    cmd_id: String,
    msg: ServerToDeviceMsg,
    timeout_secs: u64,
) -> Result<(), String> {
    let (tx, rx) = oneshot::channel();
    {
        let mut waiters = state
            .ack_waiters
            .lock()
            .map_err(|e| format!("lock error: {e}"))?;
        waiters.insert(cmd_id.clone(), tx);
    }

    let sent = state.send_to_device(device_id, msg).await;
    if !sent {
        if let Ok(mut w) = state.ack_waiters.lock() {
            w.remove(&cmd_id);
        }
        return Err("Device disconnected mid-OTA".into());
    }

    let reply = tokio::time::timeout(Duration::from_secs(timeout_secs), rx).await;
    if let Ok(mut w) = state.ack_waiters.lock() {
        w.remove(&cmd_id);
    }

    match reply {
        Ok(Ok(ack)) if ack.ok => Ok(()),
        Ok(Ok(ack)) => Err(ack
            .error
            .unwrap_or_else(|| "Device rejected OTA chunk".into())),
        _ => Err("Timed out waiting for OTA confirmation from Pico".into()),
    }
}

/// Streams `drivers.py`, `ws_client.py`, and `main.py` in safe 2 KB chunks, then commits & reboots.
pub async fn stream_chunked_ota(
    state: &Arc<AppState>,
    device_id: &str,
) -> Result<usize, String> {
    let bundle: [(&str, &str); 3] = [
        ("drivers.py", PICO_DRIVERS_PY),
        ("ws_client.py", PICO_WS_CLIENT_PY),
        ("main.py", PICO_MAIN_PY),
    ];

    let mut total_chunks = 0usize;
    for (fname, content) in bundle {
        let chunks = split_utf8_chunks(content, OTA_CHUNK_BYTES);
        for (idx, chunk) in chunks.into_iter().enumerate() {
            let cmd_id = Uuid::new_v4().simple().to_string();
            send_and_wait_ack(
                state,
                device_id,
                cmd_id.clone(),
                ServerToDeviceMsg::OtaChunk {
                    command_id: cmd_id,
                    filename: fname.to_string(),
                    data: chunk.to_string(),
                    append: idx > 0,
                },
                10,
            )
            .await?;
            total_chunks += 1;
        }
    }

    let commit_id = Uuid::new_v4().simple().to_string();
    send_and_wait_ack(
        state,
        device_id,
        commit_id.clone(),
        ServerToDeviceMsg::OtaCommit {
            command_id: commit_id,
            version: AGENT_VERSION.to_string(),
            files: vec![
                "drivers.py".to_string(),
                "ws_client.py".to_string(),
                "main.py".to_string(),
            ],
        },
        15,
    )
    .await?;

    Ok(total_chunks)
}

fn match_i2c_address(addr: u8) -> Vec<String> {
    let matches = crate::catalog::match_i2c_address_in_catalog(addr);
    if !matches.is_empty() {
        return matches;
    }
    vec!["Unrecognized I2C Device".into()]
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

/// Interactive live handshake test runner: runs saved or draft handshake steps directly on the connected MCU
/// and returns step-by-step pass/fail/timeout results plus raw UART/I2C/SPI RX hex & ASCII dumps.
pub async fn test_handshake(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
    Json(req): Json<HandshakeTestRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (site_id, dev_name) = require_configure(&state, &user, &device_id)?;

    let dev = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.get_device(&device_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))))?
    };

    let saved_comp = req
        .component_id
        .as_deref()
        .and_then(|cid| dev.components.iter().find(|c| c.id == cid));

    let pins = if !req.pins.is_empty() {
        req.pins.clone()
    } else {
        saved_comp.map(|c| c.pins.clone()).unwrap_or_default()
    };
    let steps = if !req.steps.is_empty() {
        req.steps.clone()
    } else {
        saved_comp
            .map(|c| c.config.handshake_steps.clone())
            .unwrap_or_default()
    };
    let serial = req.serial.clone().or_else(|| {
        saved_comp.and_then(|c| c.config.handshake_serial.clone())
    });
    let spi_slave = req.spi_slave.clone().or_else(|| {
        saved_comp.and_then(|c| c.config.spi_slave.clone())
    });

    let has_spi_slave = spi_slave.as_ref().map(|s| s.enabled).unwrap_or(false);
    if steps.is_empty() && !has_spi_slave {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Add at least one handshake step or enable SPI Slave Responder before running a live test" })),
        ));
    }

    let board = get_board_profile(&dev.board_type);
    for p in &pins {
        if !board.valid_gpios.contains(&p.gpio) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({
                    "error": format!("GPIO {} is not a valid user GPIO on {}", p.gpio, board.name)
                })),
            ));
        }
    }

    let req_id = Uuid::new_v4().simple().to_string();
    let (tx, rx) = oneshot::channel();
    {
        let mut waiters = state
            .handshake_waiters
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        waiters.insert(req_id.clone(), tx);
    }

    let sent = state
        .send_to_device(
            &device_id,
            ServerToDeviceMsg::RunHandshake {
                request_id: req_id.clone(),
                component_id: req.component_id.clone(),
                trigger: req.trigger.clone(),
                group: req.group.clone(),
                pins,
                steps: steps.clone(),
                serial,
                spi_slave,
            },
        )
        .await;
    if !sent {
        if let Ok(mut w) = state.handshake_waiters.lock() {
            w.remove(&req_id);
        }
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": "Device is offline — connect the board to test handshake steps" })),
        ));
    }

    let reply = tokio::time::timeout(Duration::from_secs(18), rx).await;
    if let Ok(mut w) = state.handshake_waiters.lock() {
        w.remove(&req_id);
    }

    match reply {
        Ok(Ok(res)) => {
            state.record_audit(
                Some(&site_id),
                Some(&device_id),
                Some(&user.id),
                &user.username,
                "handshake",
                "test_handshake",
                &format!(
                    "Ran handshake test on {} ({} step(s), ok={}, {}ms)",
                    dev_name,
                    res.steps.len(),
                    res.ok,
                    res.total_ms
                ),
                json!({
                    "ok": res.ok,
                    "aborted": res.aborted,
                    "skip_poll": res.skip_poll,
                    "total_ms": res.total_ms,
                    "step_count": res.steps.len(),
                    "trigger": req.trigger,
                    "group": req.group,
                }),
            );
            Ok(Json(json!(res)))
        }
        _ => Err((
            StatusCode::GATEWAY_TIMEOUT,
            Json(json!({
                "error": "Timed out waiting for handshake test response (ensure the board is running 0.9.3-mpy+ / 0.9.3-esp-mpy+ / 0.9.3-sim)"
            })),
        )),
    }
}

/// Pushes the latest embedded MicroPython agent (`main.py`, `ws_client.py`, `drivers.py`) over WebSocket (OTA).
/// - Devices on `0.6.3-mpy`+ receive safe 2 KB `ota_chunk` frames followed by `ota_commit`.
/// - Legacy devices (`<= 0.6.2-mpy`) receive a tiny ~2.2 KB Stage-1 updater first so RP2040 never hits MemoryError,
///   which reboots and automatically pulls the full `0.6.3-mpy` bundle in 2 KB chunks upon reconnect.
pub async fn push_ota_update(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (site_id, dev_name) = require_configure(&state, &user, &device_id)?;

    let current_fw = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.get_device(&device_id)
            .ok()
            .flatten()
            .and_then(|d| d.firmware_version)
    };

    if supports_chunked_ota(current_fw.as_deref()) {
        match stream_chunked_ota(&state, &device_id).await {
            Ok(chunks) => {
                state.record_audit(
                    Some(&site_id),
                    Some(&device_id),
                    Some(&user.id),
                    &user.username,
                    "ota",
                    "push_ota",
                    &format!("Streamed chunked OTA {} ({} chunks) to {}", AGENT_VERSION, chunks, dev_name),
                    json!({ "version": AGENT_VERSION, "chunks": chunks }),
                );
                Ok(Json(json!({
                    "ok": true,
                    "version": AGENT_VERSION,
                    "staged": false,
                    "message": format!(
                        "Streamed {} verified 2 KB chunks to Pico flash; board is rebooting into {}.",
                        chunks, AGENT_VERSION
                    ),
                })))
            }
            Err(err) => {
                let status = if err.contains("disconnected") {
                    StatusCode::CONFLICT
                } else if err.contains("Timed out") {
                    StatusCode::GATEWAY_TIMEOUT
                } else {
                    StatusCode::BAD_GATEWAY
                };
                Err((status, Json(json!({ "error": err }))))
            }
        }
    } else {
        // Legacy <0.6.3 device: push tiny ~2.2 KB Stage-1 bootstrap via legacy ota_update (RP2040 RAM-safe!)
        let cmd_id = Uuid::new_v4().simple().to_string();
        let mut files = HashMap::new();
        files.insert("main.py".to_string(), PICO_OTA_STAGE1_PY.to_string());

        match send_and_wait_ack(
            &state,
            &device_id,
            cmd_id.clone(),
            ServerToDeviceMsg::OtaUpdate {
                command_id: cmd_id,
                version: format!("{}-stage1", AGENT_VERSION),
                files,
            },
            12,
        )
        .await
        {
            Ok(()) => {
                state.record_audit(
                    Some(&site_id),
                    Some(&device_id),
                    Some(&user.id),
                    &user.username,
                    "ota",
                    "push_ota_stage1",
                    &format!(
                        "Pushed Stage-1 OTA bridge to {} ({} -> {}); full chunked stream will start on reconnect",
                        dev_name,
                        current_fw.as_deref().unwrap_or("legacy"),
                        AGENT_VERSION
                    ),
                    json!({ "version": AGENT_VERSION, "staged": true }),
                );
                Ok(Json(json!({
                    "ok": true,
                    "version": AGENT_VERSION,
                    "staged": true,
                    "message": format!(
                        "Stage-1 low-RAM OTA updater written to Pico flash! Board is rebooting and will automatically pull full {} in safe 2 KB chunks (~15–20 seconds).",
                        AGENT_VERSION
                    ),
                })))
            }
            Err(err) => {
                let status = if err.contains("disconnected") {
                    StatusCode::CONFLICT
                } else if err.contains("Timed out") {
                    StatusCode::GATEWAY_TIMEOUT
                } else {
                    StatusCode::BAD_GATEWAY
                };
                Err((status, Json(json!({ "error": err }))))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RP2040 MicroPython v1.20.0 parses the entire `main.py` into an AST in RAM before line 1
    /// executes (~2.5-3.5x source size against ~175 KB GC heap), and compiles each lazy
    /// `# ===DRV:<name>===` section via `exec()` while Wi-Fi + TLS are active. Enforce hard
    /// compile-RAM ceilings so a future feature can never re-introduce boot `MemoryError` (BUG-016).
    #[test]
    fn pico_firmware_fits_rp2040_compile_ram_budget() {
        assert!(
            PICO_MAIN_PY.len() < 20_000,
            "firmware/pico-micropython/main.py is {} bytes (limit < 20,000 B for RP2040 boot AST heap); offload code into <=4.8 KB sections in drivers.py",
            PICO_MAIN_PY.len()
        );
        assert!(
            PICO_WS_CLIENT_PY.len() < 12_000,
            "firmware/pico-micropython/ws_client.py is {} bytes (limit < 12,000 B)",
            PICO_WS_CLIENT_PY.len()
        );
        assert!(
            PICO_MAIN_PY.contains(&format!("FIRMWARE_VERSION = \"{}\"", AGENT_VERSION)),
            "main.py FIRMWARE_VERSION must match AGENT_VERSION ({})",
            AGENT_VERSION
        );

        let mut section_count = 0usize;
        let mut cur_name: Option<String> = None;
        let mut cur_bytes = 0usize;

        for line in PICO_DRIVERS_PY.lines() {
            if let Some(rest) = line.strip_prefix("# ===DRV:") {
                if let Some(name) = cur_name.take() {
                    assert!(
                        cur_bytes < 5_200,
                        "drivers.py section '{}' is {} bytes (limit < 5,200 B for RP2040 exec() RAM safety)",
                        name,
                        cur_bytes
                    );
                }
                let sec = rest.trim_end_matches("===").trim().to_string();
                cur_name = Some(sec);
                cur_bytes = line.len() + 1;
                section_count += 1;
            } else if cur_name.is_some() {
                cur_bytes += line.len() + 1;
            }
        }
        if let Some(name) = cur_name {
            assert!(
                cur_bytes < 5_200,
                "drivers.py section '{}' is {} bytes (limit < 5,200 B for RP2040 exec() RAM safety)",
                name,
                cur_bytes
            );
        }
        assert!(
            section_count >= 30,
            "Expected >= 30 lazy # ===DRV:...=== sections in drivers.py, found {}",
            section_count
        );
    }
}
