use crate::auth::{AuthUser, OwnerUser};
use crate::calibration::apply_calibration;
use crate::catalog::{builtin_catalog, find_catalog_item, recommend_pins};
use crate::models::{
    adc_pico_w_gpios, valid_pico_w_gpios, CatalogHardware, ComponentConfig,
    ImportCatalogPackRequest,
};
use crate::routes::devices::slugify_id;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;

pub async fn list_catalog(State(state): State<Arc<AppState>>) -> Json<Value> {
    let mut items = builtin_catalog();
    if let Ok(db) = state.db.lock() {
        if let Ok(custom) = db.list_custom_catalog() {
            items.extend(custom);
        }
    }
    Json(json!({
        "items": items,
        "valid_gpios": valid_pico_w_gpios(),
        "adc_gpios": adc_pico_w_gpios(),
    }))
}

pub async fn recommend_for_device(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path((catalog_id, device_id)): Path<(String, String)>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (item, used_gpios) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let custom = db.list_custom_catalog().unwrap_or_default();
        let Some(item) = find_catalog_item(&catalog_id, &custom) else {
            return Err((
                StatusCode::NOT_FOUND,
                Json(json!({ "error": "Catalog hardware not found" })),
            ));
        };

        let Some(dev) = db
            .get_device(&device_id)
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

        let comps = db
            .list_components(&device_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let used: HashSet<u8> = comps
            .into_iter()
            .flat_map(|c| c.pins.into_iter().map(|p| p.gpio))
            .collect();
        (item, used)
    };

    let recommended_pins = recommend_pins(&item, &used_gpios);
    let mut used_vec: Vec<u8> = used_gpios.into_iter().collect();
    used_vec.sort_unstable();

    Ok(Json(json!({
        "catalog_item": item,
        "recommended_pins": recommended_pins,
        "used_gpios": used_vec,
    })))
}

pub async fn upsert_custom_item(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Json(mut item): Json<CatalogHardware>,
) -> Result<(StatusCode, Json<CatalogHardware>), (StatusCode, Json<Value>)> {
    if item.name.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Hardware name cannot be empty" })),
        ));
    }
    if item.id.trim().is_empty() {
        item.id = format!("custom-{}", slugify_id(&item.name));
    }
    item.custom = true;

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    db.upsert_custom_catalog_item(&item)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    Ok((StatusCode::CREATED, Json(item)))
}

pub async fn delete_custom_item(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let deleted = db
        .delete_custom_catalog_item(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !deleted {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Custom catalog item not found (built-in items cannot be deleted)" })),
        ));
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn export_custom_pack(
    State(state): State<Arc<AppState>>,
    AuthUser(_user): AuthUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let items = db
        .list_custom_catalog()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(json!({
        "schema_version": 1,
        "pack_kind": "mcuhive_catalog_pack",
        "exported_at": chrono::Utc::now().to_rfc3339(),
        "items": items,
    })))
}

pub async fn import_custom_pack(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Json(req): Json<ImportCatalogPackRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let mut imported = 0usize;
    for mut item in req.items {
        if item.name.trim().is_empty() {
            continue;
        }
        if item.id.trim().is_empty() {
            item.id = format!("custom-{}", slugify_id(&item.name));
        }
        item.custom = true;
        db.upsert_custom_catalog_item(&item)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        imported += 1;
    }
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "imported_count": imported }))))
}

#[derive(Debug, Deserialize)]
pub struct CalibrationPreviewRequest {
    pub raw_value: f64,
    pub config: ComponentConfig,
}

pub async fn preview_calibration(
    AuthUser(_user): AuthUser,
    Json(req): Json<CalibrationPreviewRequest>,
) -> Json<Value> {
    let output = apply_calibration(req.raw_value, &req.config);
    Json(json!({
        "raw_value": req.raw_value,
        "calibrated_value": output,
        "unit": req.config.unit,
    }))
}
