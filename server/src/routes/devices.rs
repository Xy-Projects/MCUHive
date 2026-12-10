use crate::auth::AuthUser;
use crate::boards::get_board_profile;
use crate::models::{
    ComponentState, CreateDeviceRequest, Device, DeviceComponent,
    DeviceDiagnostics, DeviceSafetyConfig, EffectivePermissions, SetpointCommandRequest,
    UpdateDeviceRequest, UpsertComponentRequest,
};
use crate::protocol::{ServerToDeviceMsg, ServerToUiMsg};
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct DeviceListQuery {
    pub site_id: Option<String>,
}

fn require_device_perm(
    state: &Arc<AppState>,
    user: &crate::models::User,
    device_id: &str,
) -> Result<(Device, EffectivePermissions), (StatusCode, Json<Value>)> {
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
    Ok((dev, perm))
}

pub async fn list_devices(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Query(query): Query<DeviceListQuery>,
) -> Result<Json<Vec<Device>>, (StatusCode, Json<Value>)> {
    state
        .list_devices_for_user(&user, query.site_id.as_deref())
        .await
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))
}

pub async fn get_device(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Device>, (StatusCode, Json<Value>)> {
    let (dev, perm) = require_device_perm(&state, &user, &id)?;
    if !perm.can_view {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Access denied to this device" }))));
    }
    let mut enriched = state.enrich_device(dev).await;
    enriched.permissions = perm;
    Ok(Json(enriched))
}

pub async fn create_device(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Json(req): Json<CreateDeviceRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let site_id = req.site_id.unwrap_or_else(|| "site-home".to_string());
    let perm = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if db
            .get_site(&site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            .is_none()
        {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Site not found" }))));
        }
        db.effective_site_permissions(&user, &site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    };

    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "You do not have permission to add devices to this site" })),
        ));
    }

    let id = slugify_id(&req.name);
    let token = Uuid::new_v4().simple().to_string();
    let now = Utc::now().to_rfc3339();
    let mut device = Device {
        id: id.clone(),
        site_id,
        name: req.name,
        board_type: req.board_type,
        token: token.clone(),
        online: false,
        last_seen: None,
        ip_address: None,
        rssi: None,
        firmware_version: None,
        map_x: req.map_x.unwrap_or(50.0).clamp(5.0, 95.0),
        map_y: req.map_y.unwrap_or(50.0).clamp(5.0, 95.0),
        room: req.room,
        notes: req.notes,
        created_at: now,
        components: Vec::new(),
        pin_states: HashMap::new(),
        permissions: perm,
        safety: DeviceSafetyConfig::default(),
        diagnostics: DeviceDiagnostics::default(),
        telemetry_interval_ms: None,
    };

    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.insert_device(&device)
            .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))))?;
    }

    state.broadcast_ui(ServerToUiMsg::DeviceUpdated {
        device: device.clone(),
    });

    device.permissions = perm;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "device": device, "token": token })),
    ))
}

pub async fn update_device(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(req): Json<UpdateDeviceRequest>,
) -> Result<Json<Device>, (StatusCode, Json<Value>)> {
    let (_existing, perm) = require_device_perm(&state, &user, &id)?;
    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Configure permission required to modify this device" })),
        ));
    }

    // Moving a device between sites requires owner privileges
    if req.site_id.is_some() && !user.is_owner {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Only the server owner can move devices between sites" })),
        ));
    }

    let updated = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.update_device_meta(
            &id,
            req.site_id.as_deref(),
            req.name.as_deref(),
            req.board_type.as_deref(),
            req.room.as_deref(),
            req.map_x.map(|v| v.clamp(4.0, 96.0)),
            req.map_y.map(|v| v.clamp(4.0, 96.0)),
            req.notes.as_deref(),
            req.telemetry_interval_ms,
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    };

    if !updated {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))));
    }

    if req.telemetry_interval_ms.is_some() {
        state.push_config_to_device(&id).await;
    }

    let mut device = state
        .get_enriched_device(&id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))))?;

    state.broadcast_ui(ServerToUiMsg::DeviceUpdated {
        device: device.clone(),
    });
    device.permissions = perm;
    Ok(Json(device))
}

pub async fn delete_device(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (existing, perm) = require_device_perm(&state, &user, &id)?;
    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Configure permission required to remove this device" })),
        ));
    }

    let deleted = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.delete_device(&id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    };
    if !deleted {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))));
    }
    state.sessions.write().await.remove(&id);
    state.broadcast_ui(ServerToUiMsg::DeviceDeleted {
        device_id: id,
        site_id: existing.site_id,
    });
    Ok(Json(json!({ "ok": true })))
}

pub async fn add_component(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
    Json(req): Json<UpsertComponentRequest>,
) -> Result<(StatusCode, Json<Device>), (StatusCode, Json<Value>)> {
    let (dev, perm) = require_device_perm(&state, &user, &device_id)?;
    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Configure permission required to add hardware to this device" })),
        ));
    }

    validate_pins(&req.pins, &dev.board_type)?;
    let comp_id = format!("cmp-{}", &Uuid::new_v4().simple().to_string()[..8]);

    let component = DeviceComponent {
        id: comp_id,
        device_id: device_id.clone(),
        catalog_id: req.catalog_id,
        name: req.name,
        hardware_label: req.hardware_label,
        kind: req.kind,
        pins: req.pins,
        config: req.config,
        state: ComponentState {
            secondary_unit: req.secondary_unit,
            ..Default::default()
        },
        inline_components: req.inline_components,
    };

    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if let Some(conflict) = db
            .check_pin_conflicts(&device_id, &component.pins, None)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        {
            return Err((StatusCode::CONFLICT, Json(json!({ "error": conflict }))));
        }
        db.upsert_component(&component)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    }

    state.push_config_to_device(&device_id).await;
    let mut device = state
        .get_enriched_device(&device_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))))?;
    device.permissions = perm;

    state.record_audit(
        Some(&device.site_id),
        Some(&device.id),
        Some(&user.id),
        &user.username,
        "hardware",
        "add_component",
        &format!("Added '{}' ({}) to {}", component.name, component.hardware_label, device.name),
        json!({ "component_id": component.id, "pins": component.pins }),
    );

    Ok((StatusCode::CREATED, Json(device)))
}

pub async fn update_component(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path((device_id, component_id)): Path<(String, String)>,
    Json(req): Json<UpsertComponentRequest>,
) -> Result<Json<Device>, (StatusCode, Json<Value>)> {
    let (dev, perm) = require_device_perm(&state, &user, &device_id)?;
    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Configure permission required to modify hardware on this device" })),
        ));
    }

    validate_pins(&req.pins, &dev.board_type)?;

    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let existing_list = db
            .list_components(&device_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let existing = existing_list
            .into_iter()
            .find(|c| c.id == component_id)
            .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Component not found" }))))?;

        if let Some(conflict) = db
            .check_pin_conflicts(&device_id, &req.pins, Some(&component_id))
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        {
            return Err((StatusCode::CONFLICT, Json(json!({ "error": conflict }))));
        }

        let mut next_state = existing.state;
        if req.secondary_unit.is_some() {
            next_state.secondary_unit = req.secondary_unit;
        }
        if let Some(raw) = next_state.raw_value {
            next_state.value = Some(crate::calibration::apply_calibration(raw, &req.config));
        }

        let updated = DeviceComponent {
            id: component_id,
            device_id: device_id.clone(),
            catalog_id: req.catalog_id,
            name: req.name,
            hardware_label: req.hardware_label,
            kind: req.kind,
            pins: req.pins,
            config: req.config,
            state: next_state,
            inline_components: req.inline_components,
        };
        db.upsert_component(&updated)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    }

    state.push_config_to_device(&device_id).await;
    let mut device = state
        .get_enriched_device(&device_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))))?;
    device.permissions = perm;

    Ok(Json(device))
}

pub async fn delete_component(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path((device_id, component_id)): Path<(String, String)>,
) -> Result<Json<Device>, (StatusCode, Json<Value>)> {
    let (_dev, perm) = require_device_perm(&state, &user, &device_id)?;
    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Configure permission required to remove hardware from this device" })),
        ));
    }

    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let deleted = db
            .delete_component(&device_id, &component_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !deleted {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Component not found" }))));
        }
    }

    state.push_config_to_device(&device_id).await;
    let mut device = state
        .get_enriched_device(&device_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))))?;
    device.permissions = perm;

    Ok(Json(device))
}

pub async fn send_component_command(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path((device_id, component_id)): Path<(String, String)>,
    Json(req): Json<SetpointCommandRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (dev_meta, perm) = require_device_perm(&state, &user, &device_id)?;
    if !perm.can_control {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Control permission required to change setpoints on this device" })),
        ));
    }

    let now_iso = Utc::now().to_rfc3339();
    let (clamped, telemetry_pt, updated_state, comp_name, comp_unit) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let comps = db
            .list_components(&device_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let comp = comps
            .into_iter()
            .find(|c| c.id == component_id)
            .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Component not found" }))))?;

        let is_momentary = comp.config.pulse_ms.unwrap_or(0) > 0;
        let clamped = req
            .value
            .clamp(comp.config.min_value, comp.config.max_value);
        let cname = comp.name.clone();
        let cunit = comp.config.unit.clone();
        let mut st = comp.state;
        // For momentary pulse outputs (button tappers / servo pushers), keep stored resting state
        // at min_value so a Pico reboot or config sync can NEVER replay an old button press!
        let stored_val = if is_momentary {
            comp.config.min_value
        } else {
            clamped
        };
        st.setpoint = Some(stored_val);
        st.value = Some(stored_val);
        st.updated_at = Some(now_iso.clone());

        db.update_component_state(&component_id, &st)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let pt = db
            .insert_telemetry(
                &device_id,
                &component_id,
                "setpoint",
                clamped,
                &comp.config.unit,
                &now_iso,
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        (clamped, pt, st, cname, cunit)
    };

    let cmd_id = Uuid::new_v4().simple().to_string();
    let delivered = state
        .send_to_device(
            &device_id,
            ServerToDeviceMsg::Command {
                command_id: cmd_id.clone(),
                component_id: component_id.clone(),
                action: "set_setpoint".to_string(),
                value: clamped,
            },
        )
        .await;

    state.record_audit(
        Some(&dev_meta.site_id),
        Some(&device_id),
        Some(&user.id),
        &user.username,
        "setpoint",
        "set_setpoint",
        &format!(
            "Set {} on {} to {}{} (live={})",
            comp_name, dev_meta.name, clamped, comp_unit, delivered
        ),
        json!({ "component_id": component_id, "value": clamped, "delivered_live": delivered }),
    );

    if let Ok(Some(device)) = state.get_enriched_device(&device_id).await {
        let mut comp_states = HashMap::new();
        comp_states.insert(component_id.clone(), updated_state);
        state.broadcast_ui(ServerToUiMsg::Telemetry {
            device_id: device_id.clone(),
            site_id: dev_meta.site_id,
            rssi: device.rssi,
            last_seen: now_iso,
            pin_states: device.pin_states.clone(),
            component_states: comp_states,
            points: vec![telemetry_pt],
        });
        state.broadcast_ui(ServerToUiMsg::DeviceUpdated { device });
    }

    Ok(Json(json!({
        "ok": true,
        "command_id": cmd_id,
        "value": clamped,
        "delivered_live": delivered
    })))
}

/// Updates hardware watchdog & disconnected edge failsafe settings for a device and pushes live `sync_config`.
pub async fn update_device_safety(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
    Json(mut safety): Json<DeviceSafetyConfig>,
) -> Result<Json<Device>, (StatusCode, Json<Value>)> {
    let (dev_meta, perm) = require_device_perm(&state, &user, &device_id)?;
    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Configure permission required to edit device watchdog & failsafes" })),
        ));
    }

    // Clamp to RP2040 hardware watchdog limit (max 8388 ms)
    safety.watchdog_timeout_ms = safety.watchdog_timeout_ms.clamp(1000, 8300);
    safety.offline_timeout_s = safety.offline_timeout_s.clamp(5, 3600);
    safety.offline_alert_delay_s = safety.offline_alert_delay_s.clamp(5, 3600);

    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.update_device_safety(&device_id, &safety)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    }

    state.push_config_to_device(&device_id).await;
    state.record_audit(
        Some(&dev_meta.site_id),
        Some(&device_id),
        Some(&user.id),
        &user.username,
        "safety",
        "update_safety",
        &format!(
            "Updated watchdog (enabled={}, {}ms) & {} edge failsafes on {}",
            safety.watchdog_enabled,
            safety.watchdog_timeout_ms,
            safety.fallbacks.len(),
            dev_meta.name
        ),
        json!({
            "watchdog_enabled": safety.watchdog_enabled,
            "watchdog_timeout_ms": safety.watchdog_timeout_ms,
            "offline_timeout_s": safety.offline_timeout_s,
            "fallbacks": safety.fallbacks.len(),
        }),
    );

    let mut device = state
        .get_enriched_device(&device_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))))?;
    device.permissions = perm;
    Ok(Json(device))
}

fn validate_pins(
    pins: &[crate::models::PinBinding],
    board_type: &str,
) -> Result<(), (StatusCode, Json<Value>)> {
    let board = get_board_profile(board_type);
    for p in pins {
        if !board.valid_gpios.contains(&p.gpio) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({
                    "error": format!(
                        "GPIO {} is reserved or unavailable on {}",
                        p.gpio, board.name
                    )
                })),
            ));
        }
        if matches!(p.mode.as_str(), "adc" | "adc_ac_rms" | "adc_4_20ma")
            && !board.adc_gpios.contains(&p.gpio)
        {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({
                    "error": if board.adc_gpios.is_empty() {
                        format!("{} has no onboard ADC — attach an ADS1115 I2C ADC for analog inputs", board.name)
                    } else {
                        format!(
                            "GPIO {} does not support ADC on {} (valid ADC pins: {:?})",
                            p.gpio, board.name, board.adc_gpios
                        )
                    }
                })),
            ));
        }
    }
    Ok(())
}

pub fn slugify_id(name: &str) -> String {
    let base: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(20)
        .collect();
    let prefix = if base.is_empty() {
        "pico".to_string()
    } else {
        base
    };
    let suffix = &Uuid::new_v4().simple().to_string()[..6];
    format!("{}-{}", prefix, suffix)
}
