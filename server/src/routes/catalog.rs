use crate::auth::{AuthUser, OwnerUser};
use crate::calibration::apply_calibration;
use crate::catalog::{
    catalog_pack_template, ensure_pin_guide, find_catalog_item, interfacing_recipes,
    lookup_catalog_items, recommend_pins_for_board, search_catalog, validate_catalog_item,
    CatalogSearchParams,
};
use crate::models::{
    adc_pico_w_gpios, valid_pico_w_gpios, CatalogHardware, CatalogValidationIssue,
    ComponentConfig, ImportCatalogPackRequest,
};
use crate::routes::devices::slugify_id;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;

#[derive(Debug, Deserialize, Default)]
pub struct CatalogQuery {
    pub q: Option<String>,
    pub category: Option<String>,
    pub source: Option<String>,
    pub kind: Option<String>,
    pub verification: Option<String>,
    pub form_factor: Option<String>,
    pub driver_support: Option<String>,
    pub inline_only: Option<bool>,
    pub ready_only: Option<bool>,
    pub hide_bare_ic: Option<bool>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct CatalogLookupQuery {
    pub ids: String,
}

pub async fn list_catalog(
    State(state): State<Arc<AppState>>,
    Query(query): Query<CatalogQuery>,
) -> Json<Value> {
    let custom = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.list_custom_catalog().ok())
        .unwrap_or_default();

    let params = CatalogSearchParams {
        q: query.q,
        category: query.category,
        source: query.source,
        kind: query.kind,
        verification: query.verification,
        form_factor: query.form_factor,
        driver_support: query.driver_support,
        inline_only: query.inline_only.unwrap_or(false),
        ready_only: query.ready_only.unwrap_or(false),
        hide_bare_ic: query.hide_bare_ic.unwrap_or(false),
        limit: query.limit.unwrap_or(60).clamp(1, 500),
        offset: query.offset.unwrap_or(0),
    };
    let res = search_catalog(&params, &custom);

    Json(json!({
        "items": res.items,
        "total": res.total,
        "total_catalog_count": res.total_catalog_count,
        "inline_part_count": res.inline_part_count,
        "categories": res.categories,
        "sources": res.sources,
        "limit": params.limit,
        "offset": params.offset,
        "valid_gpios": valid_pico_w_gpios(),
        "adc_gpios": adc_pico_w_gpios(),
    }))
}

pub async fn list_interfacing_recipes() -> Json<Value> {
    Json(json!({
        "recipes": interfacing_recipes(),
    }))
}

/// Returns the documented gold-standard MCUHive Catalog Pack JSON template for user authoring & imports.
pub async fn get_catalog_template() -> Json<Value> {
    Json(catalog_pack_template())
}

/// Validates a custom catalog pack against Pico electrical & schema invariants before importing.
pub async fn validate_catalog_pack(
    AuthUser(_user): AuthUser,
    Json(req): Json<ImportCatalogPackRequest>,
) -> Json<Value> {
    let mut issues: Vec<CatalogValidationIssue> = Vec::new();
    for (idx, item) in req.items.iter().enumerate() {
        issues.extend(validate_catalog_item(item, idx));
    }
    let error_count = issues.iter().filter(|i| i.severity == "error").count();
    let warning_count = issues.iter().filter(|i| i.severity == "warning").count();
    Json(json!({
        "valid": error_count == 0,
        "total_items": req.items.len(),
        "error_count": error_count,
        "warning_count": warning_count,
        "issues": issues,
    }))
}

pub async fn get_catalog_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<CatalogHardware>, (StatusCode, Json<Value>)> {
    let custom = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.list_custom_catalog().ok())
        .unwrap_or_default();
    let Some(item) = find_catalog_item(&id, &custom) else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Catalog hardware not found" })),
        ));
    };
    Ok(Json(item))
}

pub async fn lookup_catalog_batch(
    State(state): State<Arc<AppState>>,
    Query(query): Query<CatalogLookupQuery>,
) -> Json<Value> {
    let custom = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.list_custom_catalog().ok())
        .unwrap_or_default();
    let ids: Vec<String> = query
        .ids
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take(200)
        .map(String::from)
        .collect();
    let items = lookup_catalog_items(&ids, &custom);
    Json(json!({ "items": items }))
}

pub async fn recommend_for_device(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path((catalog_id, device_id)): Path<(String, String)>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (item, used_gpios, board_type) = {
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
        (item, used, dev.board_type)
    };

    let recommended_pins = recommend_pins_for_board(&item, &used_gpios, &board_type);
    let mut used_vec: Vec<u8> = used_gpios.into_iter().collect();
    used_vec.sort_unstable();

    Ok(Json(json!({
        "catalog_item": item,
        "recommended_pins": recommended_pins,
        "used_gpios": used_vec,
        "board_type": board_type,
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
    let issues = validate_catalog_item(&item, 0);
    let errors: Vec<_> = issues.iter().filter(|i| i.severity == "error").collect();
    if !errors.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": errors[0].message,
                "issues": issues,
            })),
        ));
    }
    ensure_pin_guide(&mut item);
    item.custom = true;
    item.source = "Custom".to_string();
    if item.verification.is_empty() || item.verification == "inferred" {
        item.verification = "verified".to_string();
    }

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
    let mut all_issues: Vec<CatalogValidationIssue> = Vec::new();
    for (idx, item) in req.items.iter().enumerate() {
        all_issues.extend(validate_catalog_item(item, idx));
    }
    let err_count = all_issues.iter().filter(|i| i.severity == "error").count();
    if err_count > 0 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": format!("Catalog pack failed electrical validation ({} error(s)). Fix highlighted issues before importing.", err_count),
                "issues": all_issues,
            })),
        ));
    }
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
        ensure_pin_guide(&mut item);
        item.custom = true;
        item.source = "Custom".to_string();
        if item.verification.is_empty() {
            item.verification = "verified".to_string();
        }
        db.upsert_custom_catalog_item(&item)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        imported += 1;
    }
    let warning_count = all_issues.iter().filter(|i| i.severity == "warning").count();
    Ok((
        StatusCode::CREATED,
        Json(json!({
            "ok": true,
            "imported_count": imported,
            "warning_count": warning_count,
            "issues": all_issues,
        })),
    ))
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
