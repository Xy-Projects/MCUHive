use crate::auth::{AuthUser, OwnerUser};
use crate::models::{
    ComponentBlueprint, ComponentState, Device, DeviceBlueprint, DeviceComponent,
    DeviceDiagnostics, DeviceSafetyConfig, EffectivePermissions, ImportSiteRequest, Site,
    SiteBlueprint, SiteBlueprintMeta,
};
use crate::protocol::ServerToUiMsg;
use crate::routes::devices::slugify_id;
use crate::security::encrypt_secret;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

pub fn device_to_blueprint(device: &Device) -> DeviceBlueprint {
    let components = device
        .components
        .iter()
        .map(|c| ComponentBlueprint {
            catalog_id: c.catalog_id.clone(),
            name: c.name.clone(),
            hardware_label: c.hardware_label.clone(),
            kind: c.kind.clone(),
            pins: c.pins.clone(),
            config: c.config.clone(),
            secondary_unit: c.state.secondary_unit.clone(),
            default_setpoint: c.state.setpoint,
            inline_components: c.inline_components.clone(),
        })
        .collect();

    DeviceBlueprint {
        schema_version: 1,
        blueprint_kind: "mcuhive_device_blueprint".to_string(),
        exported_at: Utc::now().to_rfc3339(),
        source_device_id: Some(device.id.clone()),
        name: device.name.clone(),
        board_type: device.board_type.clone(),
        room: device.room.clone(),
        map_x: device.map_x,
        map_y: device.map_y,
        notes: device.notes.clone(),
        components,
        safety: Some(device.safety.clone()),
        telemetry_interval_ms: device.telemetry_interval_ms,
    }
}

/// Export a single device's portable, secret-free hardware & pin blueprint JSON.
pub async fn export_device(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<DeviceBlueprint>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let Some(dev) = db
        .get_device(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))));
    };

    let perm = db
        .effective_device_permissions(&user, &dev.id, &dev.site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !perm.can_view {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Access denied" }))));
    }

    Ok(Json(device_to_blueprint(&dev)))
}

/// Export an entire site + all child device blueprints (omitting tokens and Wi-Fi passwords).
pub async fn export_site(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Path(site_id): Path<String>,
) -> Result<Json<SiteBlueprint>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let Some(site) = db
        .get_site(&site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Site not found" }))));
    };

    let devices = db
        .list_devices(Some(&site_id))
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let blueprint = SiteBlueprint {
        schema_version: 1,
        blueprint_kind: "mcuhive_site_blueprint".to_string(),
        exported_at: Utc::now().to_rfc3339(),
        source_site_id: Some(site.id.clone()),
        site: SiteBlueprintMeta {
            name: site.name,
            description: site.description,
            default_wifi_ssid: site.default_wifi_ssid,
            server_ws_url: site.server_ws_url,
            timezone: site.timezone,
            telemetry_interval_ms: site.telemetry_interval_ms,
            floorplan_data_url: site.floorplan_data_url,
            zones: site.zones,
        },
        devices: devices.iter().map(device_to_blueprint).collect(),
    };

    Ok(Json(blueprint))
}

/// Import a full SiteBlueprint onto this server with updated server WebSocket URL & Wi-Fi settings,
/// recreating every child device with fresh auth tokens ready for sequential re-flashing.
pub async fn import_site(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Json(req): Json<ImportSiteRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let bp = req.blueprint;
    if bp.blueprint_kind != "mcuhive_site_blueprint" {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid blueprint file: expected 'mcuhive_site_blueprint'" })),
        ));
    }

    let site_name = req
        .override_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&bp.site.name)
        .to_string();
    if site_name.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Imported site name cannot be empty" })),
        ));
    }

    let wifi_ssid = req
        .wifi_ssid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&bp.site.default_wifi_ssid)
        .to_string();
    let server_ws_url = req
        .server_ws_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&bp.site.server_ws_url)
        .to_string();
    let now = Utc::now().to_rfc3339();
    let new_site_id = format!("site-{}", slugify_id(&site_name));

    let (created_site, created_devices) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

        let pw_plain = req.wifi_password.as_deref().unwrap_or("");
        let pw_enc = encrypt_secret(db.secret_key(), pw_plain)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?;

        let site = Site {
            id: new_site_id.clone(),
            name: site_name.clone(),
            description: bp.site.description.clone(),
            default_wifi_ssid: wifi_ssid,
            has_wifi_password: !pw_enc.is_empty(),
            default_wifi_password_enc: pw_enc,
            server_ws_url,
            timezone: if bp.site.timezone.is_empty() {
                "America/New_York".to_string()
            } else {
                bp.site.timezone.clone()
            },
            telemetry_interval_ms: bp.site.telemetry_interval_ms.clamp(200, 60000),
            floorplan_data_url: bp.site.floorplan_data_url.clone(),
            zones: bp.site.zones.clone(),
            created_at: now.clone(),
            permissions: EffectivePermissions::full(),
        };
        db.insert_site(&site)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

        let mut imported_devs = Vec::with_capacity(bp.devices.len());
        for dev_bp in &bp.devices {
            let dev_id = slugify_id(&dev_bp.name);
            let token = Uuid::new_v4().simple().to_string();
            let mut dev = Device {
                id: dev_id.clone(),
                site_id: new_site_id.clone(),
                name: dev_bp.name.clone(),
                board_type: if dev_bp.board_type.is_empty() {
                    "pico_w".to_string()
                } else {
                    dev_bp.board_type.clone()
                },
                token,
                online: false,
                last_seen: None,
                ip_address: None,
                rssi: None,
                firmware_version: None,
                map_x: dev_bp.map_x.clamp(5.0, 95.0),
                map_y: dev_bp.map_y.clamp(5.0, 95.0),
                room: dev_bp.room.clone(),
                notes: dev_bp.notes.clone(),
                created_at: now.clone(),
                components: Vec::new(),
                pin_states: HashMap::new(),
                permissions: EffectivePermissions::full(),
                safety: dev_bp
                    .safety
                    .clone()
                    .unwrap_or_else(DeviceSafetyConfig::default),
                diagnostics: DeviceDiagnostics::default(),
                telemetry_interval_ms: dev_bp.telemetry_interval_ms,
            };
            db.insert_device(&dev)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

            for c_bp in &dev_bp.components {
                let comp = DeviceComponent {
                    id: format!("cmp-{}", &Uuid::new_v4().simple().to_string()[..8]),
                    device_id: dev_id.clone(),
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
            }
            imported_devs.push(dev);
        }

        (site, imported_devs)
    };

    state.broadcast_ui(ServerToUiMsg::SitesChanged);
    for dev in &created_devices {
        state.broadcast_ui(ServerToUiMsg::DeviceUpdated { device: dev.clone() });
    }

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "site": created_site,
            "devices": created_devices,
            "imported_device_count": created_devices.len(),
        })),
    ))
}
