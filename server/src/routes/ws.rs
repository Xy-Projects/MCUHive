use crate::auth::lookup_user_from_headers;
use crate::models::{ComponentState, PinLiveState, TelemetryPoint, User};
use crate::protocol::{DeviceToServerMsg, ServerToDeviceMsg, ServerToUiMsg};
use crate::state::{AckReply, AppState, ConnectedSession, I2cScanReply, PinTestReply};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::mpsc;
use tracing::{info, warn};

/// WebSocket endpoint for Raspberry Pi Pico W / Pico 2 W (and simulator) agents.
pub async fn device_ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_device_socket(socket, state))
}

async fn handle_device_socket(socket: WebSocket, state: Arc<AppState>) {
    let (mut ws_tx, mut ws_rx) = socket.split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<ServerToDeviceMsg>();

    let send_task = tokio::spawn(async move {
        while let Some(msg) = out_rx.recv().await {
            if let Ok(text) = serde_json::to_string(&msg) {
                if ws_tx.send(Message::Text(text.into())).await.is_err() {
                    break;
                }
            }
        }
    });

    let mut authed_device: Option<(String, String)> = None; // (device_id, site_id)

    while let Some(Ok(frame)) = ws_rx.next().await {
        match frame {
            Message::Text(text) => {
                let parsed: Result<DeviceToServerMsg, _> = serde_json::from_str(text.as_str());
                let msg = match parsed {
                    Ok(m) => m,
                    Err(e) => {
                        warn!("Invalid JSON from device: {}", e);
                        let _ = out_tx.send(ServerToDeviceMsg::Error {
                            message: format!("Invalid message: {}", e),
                        });
                        continue;
                    }
                };

                match msg {
                    DeviceToServerMsg::Hello {
                        device_id,
                        site_id,
                        token,
                        board_type,
                        firmware_version,
                        ip_address,
                        rssi,
                        uptime_s,
                        boot_count,
                        reset_reason,
                        free_mem_bytes,
                    } => {
                        let now_iso = Utc::now().to_rfc3339();
                        let auth_result = {
                            let db = match state.db.lock() {
                                Ok(g) => g,
                                Err(_) => break,
                            };
                            match db.get_device(&device_id) {
                                Ok(Some(dev)) if dev.token == token => {
                                    // Verify linked site_id matches the device's assigned site
                                    match site_id.as_deref() {
                                        Some(claimed) if claimed == dev.site_id => {
                                            let _ = db.update_device_connection(
                                                &device_id,
                                                &now_iso,
                                                ip_address.as_deref(),
                                                rssi,
                                                firmware_version.as_deref(),
                                                board_type.as_deref(),
                                            );
                                            let next_boots = boot_count.unwrap_or_else(|| dev.diagnostics.boot_count + 1);
                                            let reboot_ts = reset_reason.as_ref().map(|_| now_iso.as_str());
                                            let _ = db.update_device_diagnostics(
                                                &device_id,
                                                uptime_s,
                                                Some(next_boots),
                                                reset_reason.as_deref(),
                                                reboot_ts,
                                                free_mem_bytes,
                                                Some(false),
                                            );
                                            let site_name = db
                                                .get_site(&dev.site_id)
                                                .ok()
                                                .flatten()
                                                .map(|s| s.name)
                                                .unwrap_or_else(|| dev.site_id.clone());
                                            db.get_device(&device_id)
                                                .ok()
                                                .flatten()
                                                .map(|d| Ok((d, site_name)))
                                                .unwrap_or(Err("Device lookup error"))
                                        }
                                        Some(_) => Err("Site mismatch: device is linked to a different site"),
                                        None => Err("Missing site_id in hello handshake"),
                                    }
                                }
                                _ => Err("Unauthorized device_id or token"),
                            }
                        };

                        let (device, site_name) = match auth_result {
                            Ok(pair) => pair,
                            Err(reason) => {
                                warn!("Device auth failed for '{}': {}", device_id, reason);
                                let _ = out_tx.send(ServerToDeviceMsg::Error {
                                    message: reason.to_string(),
                                });
                                break;
                            }
                        };

                        info!(
                            "Device connected: {} ({}) on site '{}' ({})",
                            device.name, device.id, site_name, device.site_id
                        );
                        authed_device = Some((device.id.clone(), device.site_id.clone()));

                        if let Ok(mut dmap) = state.disconnected_since.lock() {
                            dmap.remove(&device.id);
                        }
                        if let Ok(mut aset) = state.offline_alerted.lock() {
                            aset.remove(&device.id);
                        }

                        {
                            let mut sessions = state.sessions.write().await;
                            sessions.insert(
                                device.id.clone(),
                                ConnectedSession {
                                    tx: out_tx.clone(),
                                    pin_states: HashMap::new(),
                                },
                            );
                        }

                        let is_ota_stage1 = firmware_version
                            .as_deref()
                            .map(|v| v.ends_with("-ota-stage1"))
                            .unwrap_or(false);

                        let _ = out_tx.send(ServerToDeviceMsg::Welcome {
                            server_time: now_iso,
                            site_id: device.site_id.clone(),
                            site_name,
                            device_name: device.name.clone(),
                        });
                        if !is_ota_stage1 {
                            let interval_ms = state.resolve_device_telemetry_ms(&device);
                            let _ = out_tx.send(ServerToDeviceMsg::SyncConfig {
                                components: device.components.clone(),
                                safety: device.safety.clone(),
                                telemetry_interval_ms: interval_ms,
                            });
                        }

                        let dev_site_id = device.site_id.clone();
                        let dev_id_clone = device.id.clone();
                        let dev_name_clone = device.name.clone();
                        let dev_boots = device.diagnostics.boot_count;

                        if is_ota_stage1 {
                            let ota_state = state.clone();
                            let ota_dev_id = dev_id_clone.clone();
                            let ota_site_id = dev_site_id.clone();
                            let ota_dev_name = dev_name_clone.clone();
                            tokio::spawn(async move {
                                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                                info!("Stage-1 OTA device '{}' connected; streaming {} in 2 KB chunks...", ota_dev_name, crate::routes::hw_tools::AGENT_VERSION);
                                match crate::routes::hw_tools::stream_chunked_ota(&ota_state, &ota_dev_id).await {
                                    Ok(chunks) => {
                                        info!("Completed Stage-2 chunked OTA ({} chunks) for '{}'", chunks, ota_dev_name);
                                        ota_state.record_audit(
                                            Some(&ota_site_id),
                                            Some(&ota_dev_id),
                                            None,
                                            "system",
                                            "ota",
                                            "stage2_complete",
                                            &format!(
                                                "Completed Stage-2 chunked OTA ({} chunks) to {} on {}",
                                                chunks,
                                                crate::routes::hw_tools::AGENT_VERSION,
                                                ota_dev_name
                                            ),
                                            json!({ "version": crate::routes::hw_tools::AGENT_VERSION, "chunks": chunks }),
                                        );
                                    }
                                    Err(err) => {
                                        warn!("Stage-2 chunked OTA failed for '{}': {}", ota_dev_name, err);
                                    }
                                }
                            });
                        }

                        let mut live_device = device;
                        live_device.online = true;
                        state.broadcast_ui(ServerToUiMsg::DeviceUpdated {
                            device: live_device,
                        });

                        state.record_audit(
                            Some(&dev_site_id),
                            Some(&dev_id_clone),
                            None,
                            "system:device",
                            "device",
                            "device_connected",
                            &format!(
                                "{} connected (reset: {}, boot #{})",
                                dev_name_clone,
                                reset_reason.as_deref().unwrap_or("normal"),
                                dev_boots
                            ),
                            json!({
                                "ip_address": ip_address,
                                "firmware_version": firmware_version,
                                "reset_reason": reset_reason,
                                "boot_count": dev_boots,
                            }),
                        );

                        if reset_reason.as_deref() == Some("watchdog") {
                            crate::alerts::handle_watchdog_reboot(
                                &state,
                                &dev_site_id,
                                &dev_id_clone,
                                &dev_name_clone,
                                dev_boots,
                            )
                            .await;
                        }
                    }
                    DeviceToServerMsg::Telemetry {
                        rssi,
                        uptime_s,
                        free_mem_bytes,
                        failsafe_active,
                        pin_states,
                        components,
                    } => {
                        let Some((ref device_id, ref site_id)) = authed_device else {
                            let _ = out_tx.send(ServerToDeviceMsg::Error {
                                message: "Send hello before telemetry".to_string(),
                            });
                            continue;
                        };

                        let now_iso = Utc::now().to_rfc3339();
                        {
                            let mut sessions = state.sessions.write().await;
                            if let Some(sess) = sessions.get_mut(device_id) {
                                sess.pin_states = pin_states.clone();
                            }
                        }

                        let (comp_states, points, auto_vals, alert_vals, dev_name) = process_telemetry(
                            &state,
                            device_id,
                            rssi,
                            uptime_s,
                            free_mem_bytes,
                            failsafe_active,
                            &now_iso,
                            &pin_states,
                            components,
                        );

                        state.broadcast_ui(ServerToUiMsg::Telemetry {
                            device_id: device_id.clone(),
                            site_id: site_id.clone(),
                            rssi,
                            last_seen: now_iso,
                            pin_states,
                            component_states: comp_states,
                            points,
                        });

                        // Run closed-loop automation rules & sensor threshold alert checks asynchronously
                        if !auto_vals.is_empty() {
                            let st_clone = state.clone();
                            let sid = site_id.clone();
                            let did = device_id.clone();
                            let dname = dev_name;
                            tokio::spawn(async move {
                                crate::automation::evaluate_rules_for_telemetry(
                                    &st_clone, &sid, &did, &auto_vals,
                                )
                                .await;
                                crate::alerts::evaluate_telemetry_alerts(
                                    &st_clone, &sid, &did, &dname, &alert_vals,
                                )
                                .await;
                            });
                        }
                    }
                    DeviceToServerMsg::Ack {
                        command_id,
                        ok,
                        error,
                    } => {
                        if let Ok(mut waiters) = state.ack_waiters.lock() {
                            if let Some(tx) = waiters.remove(&command_id) {
                                let _ = tx.send(AckReply {
                                    ok,
                                    error: error.clone(),
                                });
                            }
                        }
                        if !ok {
                            warn!(
                                "Device {:?} NACK for command {}: {:?}",
                                authed_device, command_id, error
                            );
                        }
                    }
                    DeviceToServerMsg::I2cScanResult {
                        request_id,
                        addresses,
                        error,
                    } => {
                        if let Ok(mut waiters) = state.i2c_waiters.lock() {
                            if let Some(tx) = waiters.remove(&request_id) {
                                let _ = tx.send(I2cScanReply { addresses, error });
                            }
                        }
                    }
                    DeviceToServerMsg::PinTestResult {
                        request_id,
                        gpio,
                        ok,
                        value,
                        error,
                    } => {
                        if let Ok(mut waiters) = state.pin_test_waiters.lock() {
                            if let Some(tx) = waiters.remove(&request_id) {
                                let _ = tx.send(PinTestReply {
                                    gpio,
                                    ok,
                                    value,
                                    error,
                                });
                            }
                        }
                    }
                    DeviceToServerMsg::HandshakeResult {
                        request_id,
                        ok,
                        aborted,
                        skip_poll,
                        total_ms,
                        steps,
                        error,
                    } => {
                        if let Ok(mut waiters) = state.handshake_waiters.lock() {
                            if let Some(tx) = waiters.remove(&request_id) {
                                let _ = tx.send(crate::models::HandshakeTestResult {
                                    ok,
                                    aborted,
                                    skip_poll,
                                    total_ms,
                                    steps,
                                    error,
                                });
                            }
                        }
                    }
                    DeviceToServerMsg::Pong => {}
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    if let Some((device_id, site_id)) = authed_device {
        info!("Device disconnected: {}", device_id);
        state.sessions.write().await.remove(&device_id);
        if let Ok(mut dmap) = state.disconnected_since.lock() {
            dmap.insert(device_id.clone(), Utc::now());
        }
        if let Ok(Some(device)) = state.get_enriched_device(&device_id).await {
            state.record_audit(
                Some(&site_id),
                Some(&device_id),
                None,
                "system:device",
                "device",
                "device_disconnected",
                &format!("{} disconnected from hub", device.name),
                json!({ "room": device.room }),
            );
            state.broadcast_ui(ServerToUiMsg::DeviceUpdated { device });
        }
    }

    drop(out_tx);
    let _ = tokio::time::timeout(std::time::Duration::from_millis(500), send_task).await;
}

fn process_telemetry(
    state: &Arc<AppState>,
    device_id: &str,
    rssi: Option<i32>,
    uptime_s: Option<u64>,
    free_mem_bytes: Option<u64>,
    failsafe_active: Option<bool>,
    now_iso: &str,
    _pin_states: &HashMap<String, PinLiveState>,
    readings: Vec<crate::protocol::ComponentTelemetryReading>,
) -> (
    HashMap<String, ComponentState>,
    Vec<TelemetryPoint>,
    HashMap<String, f64>,
    HashMap<String, (f64, String, String)>,
    String,
) {
    let mut updated_states = HashMap::new();
    let mut recorded_points = Vec::new();
    let mut auto_values = HashMap::new();
    let mut alert_values = HashMap::new();

    let Ok(db) = state.db.lock() else {
        return (updated_states, recorded_points, auto_values, alert_values, device_id.to_string());
    };

    let _ = db.update_device_connection(device_id, now_iso, None, rssi, None, None);
    if uptime_s.is_some() || free_mem_bytes.is_some() || failsafe_active.is_some() {
        let _ = db.update_device_diagnostics(
            device_id,
            uptime_s,
            None,
            None,
            None,
            free_mem_bytes,
            failsafe_active,
        );
    }

    let device_name = db
        .get_device(device_id)
        .ok()
        .flatten()
        .map(|d| d.name)
        .unwrap_or_else(|| device_id.to_string());

    let Ok(existing_components) = db.list_components(device_id) else {
        return (updated_states, recorded_points, auto_values, alert_values, device_name);
    };
    let comp_map: HashMap<String, _> = existing_components
        .into_iter()
        .map(|c| (c.id.clone(), c))
        .collect();

    for reading in readings {
        let Some(comp) = comp_map.get(&reading.component_id) else {
            continue;
        };
        let mut next_state = comp.state.clone();
        next_state.updated_at = Some(now_iso.to_string());

        let primary_val = if let Some(raw) = reading.raw_value {
            next_state.raw_value = Some(raw);
            let calibrated = crate::calibration::apply_calibration(raw, &comp.config);
            next_state.value = Some(calibrated);
            Some(calibrated)
        } else if let Some(v) = reading.value {
            let rounded = (v * 100.0).round() / 100.0;
            next_state.value = Some(rounded);
            Some(rounded)
        } else {
            None
        };

        if let Some(sec) = reading.secondary_value {
            let rounded_sec = (sec * 10.0).round() / 10.0;
            next_state.secondary_value = Some(rounded_sec);
            let sec_unit = next_state
                .secondary_unit
                .clone()
                .unwrap_or_else(|| "unit".to_string());
            if let Ok(pt) = db.insert_telemetry(
                device_id,
                &comp.id,
                "secondary",
                rounded_sec,
                &sec_unit,
                now_iso,
            ) {
                recorded_points.push(pt);
            }
        }

        if !reading.channels.is_empty() {
            let cleaned: Vec<crate::models::ChannelReading> = reading
                .channels
                .iter()
                .map(|ch| crate::models::ChannelReading {
                    label: ch.label.clone(),
                    value: (ch.value * 100.0).round() / 100.0,
                    unit: ch.unit.clone(),
                })
                .collect();
            for ch in &cleaned {
                if let Ok(pt) = db.insert_telemetry(
                    device_id,
                    &comp.id,
                    &ch.label,
                    ch.value,
                    &ch.unit,
                    now_iso,
                ) {
                    recorded_points.push(pt);
                }
            }
            next_state.channels = cleaned;
        }

        if let Some(val) = primary_val {
            auto_values.insert(comp.id.clone(), val);
            alert_values.insert(comp.id.clone(), (val, comp.name.clone(), comp.config.unit.clone()));
            if let Ok(pt) = db.insert_telemetry(
                device_id,
                &comp.id,
                "value",
                val,
                &comp.config.unit,
                now_iso,
            ) {
                recorded_points.push(pt);
            }
        }

        let _ = db.update_component_state(&comp.id, &next_state);
        updated_states.insert(comp.id.clone(), next_state);
    }

    (updated_states, recorded_points, auto_values, alert_values, device_name)
}

#[derive(Debug, Deserialize)]
pub struct UiWsQuery {
    pub token: Option<String>,
}

/// Authenticated WebSocket endpoint for browser UI live updates, scoped by user permissions.
pub async fn ui_ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<UiWsQuery>,
) -> impl IntoResponse {
    let user = lookup_user_from_headers(&state, &headers).or_else(|| {
        let tok = query.token.as_deref()?;
        let db = state.db.lock().ok()?;
        db.get_user_by_session(tok).ok().flatten()
    });

    let Some(user) = user else {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Authentication required for live updates" })),
        )
            .into_response();
    };

    ws.on_upgrade(move |socket| handle_ui_socket(socket, state, user))
        .into_response()
}

async fn handle_ui_socket(socket: WebSocket, state: Arc<AppState>, user: User) {
    let (mut ws_tx, mut ws_rx) = socket.split();

    // Send initial permission-filtered snapshot of all devices visible to this user
    if let Ok(devices) = state.list_devices_for_user(&user, None).await {
        let snapshot = ServerToUiMsg::Snapshot { devices };
        if let Ok(text) = serde_json::to_string(&snapshot) {
            if ws_tx.send(Message::Text(text.into())).await.is_err() {
                return;
            }
        }
    }

    let mut rx = state.ui_tx.subscribe();
    let state_for_send = state.clone();
    let user_id = user.id.clone();

    let send_task = tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(msg) => {
                    // Refresh user & check permissions dynamically so admin permission changes take effect immediately!
                    let filtered = filter_msg_for_user(&state_for_send, &user_id, msg).await;
                    if let Some(allowed_msg) = filtered {
                        if let Ok(text) = serde_json::to_string(&allowed_msg) {
                            if ws_tx.send(Message::Text(text.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
    });

    while let Some(Ok(frame)) = ws_rx.next().await {
        if matches!(frame, Message::Close(_)) {
            break;
        }
    }

    send_task.abort();
}

async fn filter_msg_for_user(
    state: &Arc<AppState>,
    user_id: &str,
    msg: ServerToUiMsg,
) -> Option<ServerToUiMsg> {
    let current_user = {
        let db = state.db.lock().ok()?;
        let u = db.get_user(user_id).ok().flatten()?;
        if u.disabled {
            return None;
        }
        u
    };

    match msg {
        ServerToUiMsg::Snapshot { .. } => {
            let devices = state.list_devices_for_user(&current_user, None).await.ok()?;
            Some(ServerToUiMsg::Snapshot { devices })
        }
        ServerToUiMsg::DeviceUpdated { mut device } => {
            let perm = {
                let db = state.db.lock().ok()?;
                db.effective_device_permissions(&current_user, &device.id, &device.site_id)
                    .ok()?
            };
            if perm.can_view {
                device.permissions = perm;
                Some(ServerToUiMsg::DeviceUpdated { device })
            } else {
                None
            }
        }
        ServerToUiMsg::DeviceDeleted { device_id, site_id } => {
            let perm = {
                let db = state.db.lock().ok()?;
                db.effective_site_permissions(&current_user, &site_id).ok()?
            };
            if current_user.is_owner || perm.can_view {
                Some(ServerToUiMsg::DeviceDeleted { device_id, site_id })
            } else {
                None
            }
        }
        ServerToUiMsg::Telemetry {
            device_id,
            site_id,
            rssi,
            last_seen,
            pin_states,
            component_states,
            points,
        } => {
            let perm = {
                let db = state.db.lock().ok()?;
                db.effective_device_permissions(&current_user, &device_id, &site_id)
                    .ok()?
            };
            if perm.can_view {
                Some(ServerToUiMsg::Telemetry {
                    device_id,
                    site_id,
                    rssi,
                    last_seen,
                    pin_states,
                    component_states,
                    points,
                })
            } else {
                None
            }
        }
        ServerToUiMsg::SitesChanged => Some(ServerToUiMsg::SitesChanged),
        ServerToUiMsg::AlertCreated { alert } => {
            let perm = {
                let db = state.db.lock().ok()?;
                db.effective_site_permissions(&current_user, &alert.site_id).ok()?
            };
            if current_user.is_owner || perm.can_view {
                Some(ServerToUiMsg::AlertCreated { alert })
            } else {
                None
            }
        }
        ServerToUiMsg::AuditAdded { entry } => {
            if let Some(ref sid) = entry.site_id {
                let perm = {
                    let db = state.db.lock().ok()?;
                    db.effective_site_permissions(&current_user, sid).ok()?
                };
                if current_user.is_owner || perm.can_view {
                    Some(ServerToUiMsg::AuditAdded { entry })
                } else {
                    None
                }
            } else if current_user.is_owner {
                Some(ServerToUiMsg::AuditAdded { entry })
            } else {
                None
            }
        }
    }
}
