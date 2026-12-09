use crate::auth::AuthUser;
use crate::models::{BulkGroupActionRequest, CreateGroupRequest, DeviceGroup};
use crate::protocol::{ServerToDeviceMsg, ServerToUiMsg};
use crate::routes::devices::slugify_id;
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

pub async fn list_site_groups(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
) -> Result<Json<Vec<DeviceGroup>>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let perm = db
        .effective_site_permissions(&user, &site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !user.is_owner && !perm.can_view {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Access denied to site" }))));
    }
    let groups = db
        .list_device_groups(&site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(groups))
}

pub async fn create_site_group(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
    Json(req): Json<CreateGroupRequest>,
) -> Result<(StatusCode, Json<DeviceGroup>), (StatusCode, Json<Value>)> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Group name is required" })),
        ));
    }
    let group = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let perm = db
            .effective_site_permissions(&user, &site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission required to create device groups" })),
            ));
        }
        let g = DeviceGroup {
            id: format!("grp-{}", slugify_id(&name)),
            site_id,
            name,
            description: req.description.trim().to_string(),
            device_ids: req.device_ids,
            created_at: Utc::now().to_rfc3339(),
        };
        db.upsert_device_group(&g)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        g
    };

    Ok((StatusCode::CREATED, Json(group)))
}

pub async fn delete_group(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(group_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let Some(group) = db
        .get_device_group(&group_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Device group not found" }))));
    };
    let perm = db
        .effective_site_permissions(&user, &group.site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !perm.can_configure {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Configure permission required to delete device groups" })),
        ));
    }
    db.delete_device_group(&group_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(json!({ "ok": true })))
}

/// Applies a bulk setpoint command to all matching components (e.g., all `fan_controller` or `relay_switch`)
/// across every device in the group where the caller has `can_control` permission.
pub async fn run_bulk_group_action(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(group_id): Path<String>,
    Json(req): Json<BulkGroupActionRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let now_iso = Utc::now().to_rfc3339();

    struct PendingCmd {
        device_id: String,
        site_id: String,
        component_id: String,
        clamped: f64,
        pt: crate::models::TelemetryPoint,
        st: crate::models::ComponentState,
    }

    let (group_name, pending, skipped_unauthorized) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(group) = db
            .get_device_group(&group_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Device group not found" }))));
        };

        let mut list = Vec::new();
        let mut skipped = 0usize;

        for dev_id in &group.device_ids {
            let Some(dev) = db
                .get_device(dev_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            else {
                continue;
            };
            let perm = db
                .effective_device_permissions(&user, &dev.id, &dev.site_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            if !perm.can_control {
                skipped += 1;
                continue;
            }
            for comp in dev.components {
                if comp.kind != req.kind {
                    continue;
                }
                let clamped = req.value.clamp(comp.config.min_value, comp.config.max_value);
                let mut st = comp.state;
                st.setpoint = Some(clamped);
                st.value = Some(clamped);
                st.updated_at = Some(now_iso.clone());
                let _ = db.update_component_state(&comp.id, &st);
                if let Ok(pt) = db.insert_telemetry(
                    &dev.id,
                    &comp.id,
                    "setpoint",
                    clamped,
                    &comp.config.unit,
                    &now_iso,
                ) {
                    list.push(PendingCmd {
                        device_id: dev.id.clone(),
                        site_id: dev.site_id.clone(),
                        component_id: comp.id,
                        clamped,
                        pt,
                        st,
                    });
                }
            }
        }
        (group.name, list, skipped)
    };

    let mut delivered_live = 0usize;
    for item in &pending {
        let ok = state
            .send_to_device(
                &item.device_id,
                ServerToDeviceMsg::Command {
                    command_id: Uuid::new_v4().simple().to_string(),
                    component_id: item.component_id.clone(),
                    action: "set_setpoint".to_string(),
                    value: item.clamped,
                },
            )
            .await;
        if ok {
            delivered_live += 1;
        }
        if let Ok(Some(dev)) = state.get_enriched_device(&item.device_id).await {
            let mut cs = HashMap::new();
            cs.insert(item.component_id.clone(), item.st.clone());
            state.broadcast_ui(ServerToUiMsg::Telemetry {
                device_id: item.device_id.clone(),
                site_id: item.site_id.clone(),
                rssi: dev.rssi,
                last_seen: now_iso.clone(),
                pin_states: dev.pin_states.clone(),
                component_states: cs,
                points: vec![item.pt.clone()],
            });
            state.broadcast_ui(ServerToUiMsg::DeviceUpdated { device: dev });
        }
    }

    if !pending.is_empty() {
        let sid = pending[0].site_id.clone();
        state.record_audit(
            Some(&sid),
            None,
            Some(&user.id),
            &user.username,
            "setpoint",
            "bulk_group_action",
            &format!(
                "Bulk action on group '{}' set {} {:?} components to {} (live={})",
                group_name,
                pending.len(),
                req.kind,
                req.value,
                delivered_live
            ),
            json!({
                "group_id": group_id,
                "group_name": group_name,
                "updated_components": pending.len(),
                "delivered_live": delivered_live,
                "value": req.value,
            }),
        );
    }

    Ok(Json(json!({
        "ok": true,
        "group_name": group_name,
        "updated_components": pending.len(),
        "delivered_live": delivered_live,
        "skipped_unauthorized": skipped_unauthorized,
    })))
}
