use crate::auth::{AuthUser, OwnerUser};
use crate::models::{
    ComponentState, Device, DeviceComponent, DeviceDiagnostics, DeviceSafetyConfig,
    ProvisionPrepareRequest, ProvisionPrepareResponse,
};
use crate::protocol::ServerToUiMsg;
use crate::routes::devices::slugify_id;
use crate::security::decrypt_secret;
use crate::state::AppState;
use crate::uf2::{build_config_uf2_overlay, detect_local_bootsel_drives, patch_base_uf2};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::IntoResponse,
    Json,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

const PICO_MAIN_PY: &str = include_str!("../../../firmware/pico-micropython/main.py");
const PICO_WS_CLIENT_PY: &str = include_str!("../../../firmware/pico-micropython/ws_client.py");
const PICO_DRIVERS_PY: &str = include_str!("../../../firmware/pico-micropython/drivers.py");

pub async fn prepare_provision(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Json(req): Json<ProvisionPrepareRequest>,
) -> Result<(StatusCode, Json<ProvisionPrepareResponse>), (StatusCode, Json<Value>)> {
    let (site, site_perm, effective_wifi_ssid, effective_wifi_pw, effective_ws_url) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(site) = db
            .get_site(&req.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Target site not found" }))));
        };
        let perm = db
            .effective_site_permissions(&user, &site.id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission on this site is required to flash or adopt Picos" })),
            ));
        }

        let ssid = req
            .wifi_ssid
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&site.default_wifi_ssid)
            .to_string();
        if ssid.is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Wi-Fi SSID is required (enter one here or save it in Site Settings)" })),
            ));
        }

        let pw = match req.wifi_password.as_deref().filter(|s| !s.is_empty()) {
            Some(override_pw) => override_pw.to_string(),
            None => decrypt_secret(db.secret_key(), &site.default_wifi_password_enc),
        };

        let ws_url = req
            .server_ws_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&site.server_ws_url)
            .to_string();

        (site, perm, ssid, pw, ws_url)
    };

    let token = Uuid::new_v4().simple().to_string();
    let now = Utc::now().to_rfc3339();
    let mut replaced_existing = false;
    let mut restored_components = 0usize;

    let mut device = if let Some(ref existing_id) = req.replace_device_id {
        // Replacement / post-migration re-flash mode: rotate token, keep device_id, history, and all hardware!
        replaced_existing = true;
        {
            let db = state
                .db
                .lock()
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            let Some(existing) = db
                .get_device(existing_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            else {
                return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Target device to replace not found" }))));
            };
            if existing.site_id != site.id {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Target device belongs to a different site" })),
                ));
            }
            let dev_perm = db
                .effective_device_permissions(&user, &existing.id, &existing.site_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            if !dev_perm.can_configure {
                return Err((
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": "Configure permission required to replace/re-flash this device" })),
                ));
            }
            db.rotate_device_token(existing_id, &token, Some(&req.board_type))
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            if let Some(ref bp) = req.imported_blueprint {
                if let Some(ms) = bp.telemetry_interval_ms {
                    let _ = db.update_device_meta(existing_id, None, None, None, None, None, None, None, Some(ms));
                }
            }
        }

        // Disconnect any stale connection from the old board
        state.sessions.write().await.remove(existing_id);

        let mut d = state
            .get_enriched_device(existing_id)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?
            .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))))?;
        restored_components = d.components.len();
        d.permissions = site_perm;
        d
    } else {
        // Fresh adoption (optionally restoring all hardware from an imported DeviceBlueprint!)
        let bp = req.imported_blueprint.as_ref();
        let device_id = slugify_id(&req.name);
        let existing_count = state
            .list_enriched_devices(Some(&site.id))
            .await
            .map(|v| v.len())
            .unwrap_or(0);
        let map_x = bp
            .map(|b| b.map_x)
            .unwrap_or(22.0 + ((existing_count % 4) as f64) * 18.0);
        let map_y = bp
            .map(|b| b.map_y)
            .unwrap_or(28.0 + ((existing_count / 4) as f64) * 20.0);

        let mut dev = Device {
            id: device_id.clone(),
            site_id: site.id.clone(),
            name: req.name.clone(),
            board_type: req.board_type.clone(),
            token: token.clone(),
            online: false,
            last_seen: None,
            ip_address: None,
            rssi: None,
            firmware_version: None,
            map_x: map_x.clamp(10.0, 90.0),
            map_y: map_y.clamp(12.0, 88.0),
            room: req.room.clone(),
            notes: bp
                .map(|b| b.notes.clone())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("Provisioned for site '{}' via MCUHive Wizard", site.name)),
            created_at: now,
            components: Vec::new(),
            pin_states: HashMap::new(),
            permissions: site_perm,
            safety: bp
                .and_then(|b| b.safety.clone())
                .unwrap_or_else(DeviceSafetyConfig::default),
            diagnostics: DeviceDiagnostics::default(),
            telemetry_interval_ms: bp.and_then(|b| b.telemetry_interval_ms),
        };

        {
            let db = state
                .db
                .lock()
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            db.insert_device(&dev)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

            if let Some(blueprint) = bp {
                for c_bp in &blueprint.components {
                    let comp = DeviceComponent {
                        id: format!("cmp-{}", &Uuid::new_v4().simple().to_string()[..8]),
                        device_id: device_id.clone(),
                        catalog_id: c_bp.catalog_id.clone(),
                        name: c_bp.name.clone(),
                        hardware_label: c_bp.hardware_label.clone(),
                        kind: c_bp.kind.clone(),
                        pins: c_bp.pins.clone(),
                        config: c_bp.config.clone(),
                        state: ComponentState {
                            value: c_bp.default_setpoint,
                            setpoint: c_bp.default_setpoint,
                            secondary_unit: c_bp.secondary_unit.clone(),
                            ..Default::default()
                        },
                        inline_components: c_bp.inline_components.clone(),
                    };
                    db.upsert_component(&comp)
                        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
                    dev.components.push(comp);
                    restored_components += 1;
                }
            }
        }
        dev
    };

    state.broadcast_ui(ServerToUiMsg::DeviceUpdated {
        device: device.clone(),
    });
    device.permissions = site_perm;

    let effective_interval_ms = state.resolve_device_telemetry_ms(&device);

    let config_json = serde_json::to_string_pretty(&json!({
        "site_id": site.id,
        "site_name": site.name,
        "device_id": device.id,
        "token": token,
        "board_type": device.board_type,
        "wifi_ssid": effective_wifi_ssid,
        "wifi_password": effective_wifi_pw,
        "server_url": effective_ws_url,
        "telemetry_interval_ms": effective_interval_ms,
    }))
    .unwrap_or_default();

    let mut files = HashMap::new();
    files.insert("config.json".to_string(), config_json.clone());
    files.insert("ws_client.py".to_string(), PICO_WS_CLIENT_PY.to_string());
    files.insert("drivers.py".to_string(), PICO_DRIVERS_PY.to_string());
    files.insert("main.py".to_string(), PICO_MAIN_PY.to_string());

    let (uf2_download_url, uf2_board_label) = if device.board_type == "pico_2_w" {
        (
            "https://micropython.org/download/RPI_PICO2_W/".to_string(),
            "Raspberry Pi Pico 2 W (RP2350)".to_string(),
        )
    } else {
        (
            "https://micropython.org/download/RPI_PICO_W/".to_string(),
            "Raspberry Pi Pico W (RP2040)".to_string(),
        )
    };

    Ok((
        if replaced_existing {
            StatusCode::OK
        } else {
            StatusCode::CREATED
        },
        Json(ProvisionPrepareResponse {
            device,
            site_id: site.id,
            site_name: site.name,
            token,
            config_json,
            files,
            uf2_download_url,
            uf2_board_label,
            replaced_existing,
            restored_components,
        }),
    ))
}

/// Scans the MCUHive server host for locally attached Raspberry Pi Pico drives in BOOTSEL mode (`INFO_UF2.TXT`).
pub async fn list_local_usb(
    AuthUser(_user): AuthUser,
) -> Json<Value> {
    let drives = tokio::task::spawn_blocking(detect_local_bootsel_drives)
        .await
        .unwrap_or_default();
    Json(json!({ "drives": drives }))
}

#[derive(Debug, Deserialize)]
pub struct Uf2BuildRequest {
    pub board_type: String,
    pub config_json: String,
    /// Optional base64-encoded MicroPython `.uf2` to patch in one combined single-step UF2!
    pub base_uf2_b64: Option<String>,
    /// Optional filename hint
    pub filename: Option<String>,
}

/// Generates either a standalone MCUHive config-sector `.uf2` overlay OR patches a provided base MicroPython `.uf2`
/// into a single zero-touch `.uf2` embedding Wi-Fi, server URL, site_id, and device token.
pub async fn build_uf2_download(
    AuthUser(_user): AuthUser,
    Json(req): Json<Uf2BuildRequest>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let bytes = if let Some(ref b64) = req.base_uf2_b64 {
        let base = B64
            .decode(b64)
            .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": format!("Invalid base64 UF2: {}", e) }))))?;
        patch_base_uf2(&base, &req.board_type, &req.config_json)
            .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))))?
    } else {
        build_config_uf2_overlay(&req.board_type, &req.config_json)
            .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))))?
    };

    let fname = req
        .filename
        .as_deref()
        .unwrap_or("mcuhive-config.uf2")
        .replace('"', "");
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    if let Ok(val) = HeaderValue::from_str(&format!("attachment; filename=\"{}\"", fname)) {
        headers.insert(header::CONTENT_DISPOSITION, val);
    }

    Ok((StatusCode::OK, headers, bytes))
}

pub async fn bootstrap_demo(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let creds = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.bootstrap_demo_fleet()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    };

    let devices = state
        .list_enriched_devices(None)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?;
    state.broadcast_ui(ServerToUiMsg::SitesChanged);
    state.broadcast_ui(ServerToUiMsg::Snapshot {
        devices: devices.clone(),
    });

    let cred_list: Vec<Value> = creds
        .into_iter()
        .map(|(id, site_id, token)| json!({ "device_id": id, "site_id": site_id, "token": token }))
        .collect();

    Ok(Json(json!({
        "ok": true,
        "credentials": cred_list,
        "device_count": devices.len(),
    })))
}
