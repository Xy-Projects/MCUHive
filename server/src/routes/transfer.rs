use crate::auth::{AuthUser, OwnerUser};
use crate::boards::get_board_profile;
use crate::catalog::ensure_pin_guide;
use crate::models::{
    ApplyBlueprintRequest, ComponentBlueprint, ComponentState, Device, DeviceBlueprint,
    DeviceComponent, DeviceDiagnostics, DeviceSafetyConfig, EffectivePermissions,
    ImportSiteRequest, PinBinding, Site, SiteBlueprint, SiteBlueprintMeta,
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
use std::collections::{HashMap, HashSet};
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

/// Applies a saved local or community `DeviceBlueprint` directly onto an ALREADY-ADOPTED MCU
/// without losing its device ID, auth token, site, Wi-Fi/WebSocket connection, or map position,
/// auto-slotting pins onto the target MCU's real board profile and pushing config live over WebSocket!
pub async fn apply_blueprint_to_device(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
    Json(req): Json<ApplyBlueprintRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if req.blueprint.components.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Project blueprint has no hardware components to apply." })),
        ));
    }
    let apply_mode = if req.mode.eq_ignore_ascii_case("append") {
        "append"
    } else {
        "replace"
    };

    let (perm, board_type, dev_name, site_id, existing_components) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(dev) = db
            .get_device(&device_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Adopted device not found" }))));
        };
        let perm = db
            .effective_device_permissions(&user, &dev.id, &dev.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission required to apply a project to this MCU" })),
            ));
        }
        (perm, dev.board_type, dev.name, dev.site_id, dev.components)
    };

    let board = get_board_profile(&board_type);
    let board_changed = !req.blueprint.board_type.trim().is_empty()
        && req.blueprint.board_type.trim() != board.id;

    let mut occupied: HashSet<u8> = HashSet::new();
    if apply_mode == "append" {
        for ec in &existing_components {
            for p in &ec.pins {
                if !matches!(p.mode.as_str(), "i2c_sda" | "i2c_scl") {
                    occupied.insert(p.gpio);
                }
            }
        }
    }

    let mut new_components: Vec<DeviceComponent> = Vec::with_capacity(req.blueprint.components.len());
    let mut remapped_notes: Vec<String> = Vec::new();

    for c_bp in &req.blueprint.components {
        let mut mapped_pins: Vec<PinBinding> = Vec::with_capacity(c_bp.pins.len());
        let mut pin_remap_map: HashMap<u8, u8> = HashMap::new();

        for p in &c_bp.pins {
            let is_i2c = matches!(p.mode.as_str(), "i2c_sda" | "i2c_scl");
            let is_adc = matches!(p.mode.as_str(), "adc" | "adc_ac_rms" | "adc_4_20ma");
            let orig_gpio = p.gpio;

            let valid_on_board = board.valid_gpios.contains(&orig_gpio)
                && (!is_adc || board.adc_gpios.contains(&orig_gpio));
            let needs_remap = if req.auto_remap_pins {
                !valid_on_board
                    || (!is_i2c && occupied.contains(&orig_gpio))
                    || (board_changed
                        && matches!(
                            p.mode.as_str(),
                            "i2c_sda"
                                | "i2c_scl"
                                | "uart_tx"
                                | "uart_rx"
                                | "spi_mosi"
                                | "spi_miso"
                                | "spi_sck"
                                | "spi_cs"
                        ))
            } else {
                false
            };

            let chosen_gpio = if !needs_remap {
                if !valid_on_board {
                    return Err((
                        StatusCode::BAD_REQUEST,
                        Json(json!({
                            "error": format!(
                                "Pin GPIO {} ({}) on '{}' is not valid for {}",
                                orig_gpio, p.mode, c_bp.name, board.name
                            )
                        })),
                    ));
                }
                if !is_i2c && occupied.contains(&orig_gpio) {
                    return Err((
                        StatusCode::CONFLICT,
                        Json(json!({
                            "error": format!(
                                "Pin conflict on GPIO {} while applying '{}'",
                                orig_gpio, c_bp.name
                            )
                        })),
                    ));
                }
                orig_gpio
            } else if is_i2c {
                if p.mode == "i2c_sda" {
                    board.default_i2c_sda
                } else {
                    board.default_i2c_scl
                }
            } else if is_adc {
                board
                    .adc_gpios
                    .iter()
                    .copied()
                    .find(|g| !occupied.contains(g))
                    .ok_or_else(|| {
                        (
                            StatusCode::BAD_REQUEST,
                            Json(json!({
                                "error": format!(
                                    "{} does not have enough free ADC pins for '{}' (available ADC pins: {:?})",
                                    board.name, c_bp.name, board.adc_gpios
                                )
                            })),
                        )
                    })?
            } else {
                let preferred = match p.mode.as_str() {
                    "uart_tx" => Some(board.default_uart_tx),
                    "uart_rx" => Some(board.default_uart_rx),
                    "spi_mosi" => Some(board.default_spi_mosi),
                    "spi_miso" => Some(board.default_spi_miso),
                    "spi_sck" => Some(board.default_spi_sck),
                    "spi_cs" => Some(board.default_spi_cs),
                    _ => None,
                };
                if let Some(pref) = preferred.filter(|g| board.valid_gpios.contains(g) && !occupied.contains(g)) {
                    pref
                } else if valid_on_board && !occupied.contains(&orig_gpio) {
                    orig_gpio
                } else {
                    board
                        .valid_gpios
                        .iter()
                        .copied()
                        .find(|g| !occupied.contains(g))
                        .ok_or_else(|| {
                            (
                                StatusCode::BAD_REQUEST,
                                Json(json!({
                                    "error": format!(
                                        "{} does not have enough free GPIO pins for '{}'",
                                        board.name, c_bp.name
                                    )
                                })),
                            )
                        })?
                }
            };

            if chosen_gpio != orig_gpio {
                pin_remap_map.insert(orig_gpio, chosen_gpio);
                remapped_notes.push(format!(
                    "{} ({}): GPIO {} -> GPIO {}",
                    c_bp.name, p.role, orig_gpio, chosen_gpio
                ));
            }
            if !is_i2c {
                occupied.insert(chosen_gpio);
            }
            let mut next_pin = p.clone();
            next_pin.gpio = chosen_gpio;
            mapped_pins.push(next_pin);
        }

        let mapped_inline = c_bp
            .inline_components
            .iter()
            .cloned()
            .map(|mut inl| {
                if let Some(old_g) = inl.gpio {
                    if let Some(&new_g) = pin_remap_map.get(&old_g) {
                        inl.gpio = Some(new_g);
                    }
                }
                inl
            })
            .collect();

        new_components.push(DeviceComponent {
            id: format!("cmp-{}", &Uuid::new_v4().simple().to_string()[..8]),
            device_id: device_id.clone(),
            catalog_id: c_bp.catalog_id.clone(),
            name: c_bp.name.clone(),
            hardware_label: c_bp.hardware_label.clone(),
            kind: c_bp.kind.clone(),
            pins: mapped_pins,
            config: c_bp.config.clone(),
            state: ComponentState {
                value: c_bp.default_setpoint,
                setpoint: c_bp.default_setpoint,
                secondary_unit: c_bp.secondary_unit.clone(),
                ..Default::default()
            },
            inline_components: mapped_inline,
        });
    }

    let (replaced_count, imported_custom_count) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

        let mut custom_count = 0usize;
        for mut cp in req.custom_parts {
            ensure_pin_guide(&mut cp);
            if db.upsert_custom_catalog_item(&cp).is_ok() {
                custom_count += 1;
            }
        }

        let replaced = if apply_mode == "replace" {
            db.delete_all_device_components(&device_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        } else {
            0
        };

        for comp in &new_components {
            db.upsert_component(comp)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        }

        if req.apply_notes && !req.blueprint.notes.trim().is_empty() {
            let _ = db.update_device_meta(
                &device_id,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(req.blueprint.notes.trim()),
                req.blueprint.telemetry_interval_ms,
            );
        }
        if req.apply_safety {
            if let Some(ref safety) = req.blueprint.safety {
                let _ = db.update_device_safety(&device_id, safety);
            }
        }

        (replaced, custom_count)
    };

    // Immediately push updated hardware, pin bindings, handshakes & SPI Slave rules to online MCU
    state.push_config_to_device(&device_id).await;

    let mut device = state
        .get_enriched_device(&device_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))))?;
    device.permissions = perm;

    state.broadcast_ui(ServerToUiMsg::DeviceUpdated {
        device: device.clone(),
    });

    state.record_audit(
        Some(&site_id),
        Some(&device.id),
        Some(&user.id),
        &user.display_name,
        "hardware",
        "apply_blueprint",
        &format!(
            "Applied project '{}' ({} component(s), mode={}) to adopted MCU {}",
            req.blueprint.name,
            new_components.len(),
            apply_mode,
            dev_name
        ),
        json!({
            "blueprint_name": req.blueprint.name,
            "mode": apply_mode,
            "applied_count": new_components.len(),
            "replaced_count": replaced_count,
            "remapped_notes": remapped_notes,
            "pushed_live": device.online,
        }),
    );

    let pushed_live = device.online;
    Ok(Json(json!({
        "ok": true,
        "device": device,
        "applied_count": new_components.len(),
        "replaced_count": replaced_count,
        "imported_custom_count": imported_custom_count,
        "remapped_notes": remapped_notes,
        "pushed_live": pushed_live,
    })))
}
