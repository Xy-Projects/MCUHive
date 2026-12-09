use crate::auth::{AuthUser, OwnerUser};
use crate::models::{
    CreateSiteRequest, EffectivePermissions, Site, UpdateSiteFloorplanRequest, UpdateSiteRequest,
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
use std::sync::Arc;

pub async fn list_sites(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
) -> Result<Json<Vec<Site>>, (StatusCode, Json<Value>)> {
    state
        .list_sites_for_user(&user)
        .map(Json)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))
}

pub async fn create_site(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Json(req): Json<CreateSiteRequest>,
) -> Result<(StatusCode, Json<Site>), (StatusCode, Json<Value>)> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Site name cannot be empty" })),
        ));
    }

    let id = format!("site-{}", slugify_id(&name));
    let now = Utc::now().to_rfc3339();

    let site = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let pw_enc = encrypt_secret(db.secret_key(), &req.default_wifi_password)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?;
        let s = Site {
            id: id.clone(),
            name,
            description: req.description.trim().to_string(),
            default_wifi_ssid: req.default_wifi_ssid.trim().to_string(),
            has_wifi_password: !pw_enc.is_empty(),
            default_wifi_password_enc: pw_enc,
            server_ws_url: req.server_ws_url.trim().to_string(),
            timezone: req.timezone.trim().to_string(),
            telemetry_interval_ms: req.telemetry_interval_ms.clamp(200, 60000),
            floorplan_data_url: String::new(),
            zones: Vec::new(),
            created_at: now,
            permissions: EffectivePermissions::full(),
        };
        db.insert_site(&s)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        s
    };

    state.broadcast_ui(ServerToUiMsg::SitesChanged);
    Ok((StatusCode::CREATED, Json(site)))
}

pub async fn update_site(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Path(id): Path<String>,
    Json(req): Json<UpdateSiteRequest>,
) -> Result<Json<Site>, (StatusCode, Json<Value>)> {
    let updated = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(existing) = db
            .get_site(&id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Site not found" }))));
        };

        let next_name = req
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&existing.name)
            .to_string();
        let next_desc = req
            .description
            .as_deref()
            .map(str::trim)
            .unwrap_or(&existing.description)
            .to_string();
        let next_ssid = req
            .default_wifi_ssid
            .as_deref()
            .map(str::trim)
            .unwrap_or(&existing.default_wifi_ssid)
            .to_string();
        let next_pw_enc = match req.default_wifi_password {
            Some(pw) => encrypt_secret(db.secret_key(), &pw)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?,
            None => existing.default_wifi_password_enc.clone(),
        };
        let next_ws = req
            .server_ws_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&existing.server_ws_url)
            .to_string();
        let next_tz = req
            .timezone
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&existing.timezone)
            .to_string();
        let next_interval = req
            .telemetry_interval_ms
            .unwrap_or(existing.telemetry_interval_ms)
            .clamp(200, 60000);

        db.update_site(
            &id,
            &next_name,
            &next_desc,
            &next_ssid,
            &next_pw_enc,
            &next_ws,
            &next_tz,
            next_interval,
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

        if req.floorplan_data_url.is_some() || req.zones.is_some() {
            db.update_site_floorplan(&id, req.floorplan_data_url.as_deref(), req.zones.as_deref())
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        }

        let mut s = db
            .get_site(&id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Site not found" }))))?;
        s.permissions = EffectivePermissions::full();
        s
    };

    if req.telemetry_interval_ms.is_some() {
        let dev_ids: Vec<String> = state
            .db
            .lock()
            .ok()
            .and_then(|db| db.list_devices(Some(&id)).ok())
            .unwrap_or_default()
            .into_iter()
            .map(|d| d.id)
            .collect();
        for dev_id in dev_ids {
            state.push_config_to_device(&dev_id).await;
        }
    }

    state.broadcast_ui(ServerToUiMsg::SitesChanged);
    Ok(Json(updated))
}

pub async fn delete_site(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let sites = db
            .list_sites()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if sites.len() <= 1 {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Cannot delete the last remaining site" })),
            ));
        }
        let deleted = db
            .delete_site(&id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !deleted {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Site not found" }))));
        }
    }

    state.broadcast_ui(ServerToUiMsg::SitesChanged);
    Ok(Json(json!({ "ok": true })))
}

/// Updates a site's custom floorplan image/SVG and editable room zones (accessible to users with `can_configure` on that site).
pub async fn update_site_floorplan(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    Json(req): Json<UpdateSiteFloorplanRequest>,
) -> Result<Json<Site>, (StatusCode, Json<Value>)> {
    if let Some(ref fp) = req.floorplan_data_url {
        if fp.len() > 4_000_000 {
            return Err((
                StatusCode::PAYLOAD_TOO_LARGE,
                Json(json!({ "error": "Floorplan image exceeds 3 MB limit" })),
            ));
        }
    }

    let updated = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let perm = db
            .effective_site_permissions(&user, &id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission required to edit site floorplans & zones" })),
            ));
        }
        let ok = db
            .update_site_floorplan(&id, req.floorplan_data_url.as_deref(), req.zones.as_deref())
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !ok {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Site not found" }))));
        }
        let mut s = db
            .get_site(&id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "Site not found" }))))?;
        s.permissions = perm;
        s
    };

    state.broadcast_ui(ServerToUiMsg::SitesChanged);
    Ok(Json(updated))
}
