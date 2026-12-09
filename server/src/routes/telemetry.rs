use crate::auth::{AuthUser, OwnerUser};
use crate::models::{PruneTelemetryRequest, TelemetryPoint};
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::{Duration, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Debug, Deserialize)]
pub struct TelemetryQuery {
    pub component_id: Option<String>,
    pub window: Option<String>,
    pub bucket: Option<String>,
    pub max_points: Option<usize>,
    pub format: Option<String>,
}

fn parse_window(win: Option<&str>) -> Duration {
    match win.unwrap_or("1h") {
        "5m" => Duration::minutes(5),
        "15m" => Duration::minutes(15),
        "1h" => Duration::hours(1),
        "6h" => Duration::hours(6),
        "24h" => Duration::hours(24),
        "7d" => Duration::days(7),
        "30d" => Duration::days(30),
        _ => Duration::hours(1),
    }
}

fn parse_bucket_secs(bucket: Option<&str>, window: Option<&str>) -> Option<i64> {
    match bucket.unwrap_or("raw") {
        "raw" => None,
        "1m" => Some(60),
        "5m" => Some(300),
        "15m" => Some(900),
        "1h" => Some(3600),
        "auto" => match window.unwrap_or("1h") {
            "24h" => Some(300),
            "7d" | "30d" => Some(3600),
            _ => None,
        },
        _ => None,
    }
}

pub async fn get_device_telemetry(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
    Query(query): Query<TelemetryQuery>,
) -> Result<Json<Vec<TelemetryPoint>>, (StatusCode, Json<Value>)> {
    let dur = parse_window(query.window.as_deref());
    let since_iso = (Utc::now() - dur).to_rfc3339();
    let max_points = query.max_points.unwrap_or(240).clamp(20, 1000);
    let bucket_secs = parse_bucket_secs(query.bucket.as_deref(), query.window.as_deref());

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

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
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Access denied to telemetry for this device" })),
        ));
    }

    let points = db
        .query_telemetry_rolled_up(
            &device_id,
            query.component_id.as_deref(),
            &since_iso,
            bucket_secs,
            max_points,
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    Ok(Json(points))
}

/// Export telemetry points for a single device as CSV or JSON download.
pub async fn export_device_telemetry(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(device_id): Path<String>,
    Query(query): Query<TelemetryQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let dur = parse_window(query.window.as_deref());
    let since_iso = (Utc::now() - dur).to_rfc3339();
    let bucket_secs = parse_bucket_secs(query.bucket.as_deref(), query.window.as_deref());
    let fmt = query.format.as_deref().unwrap_or("csv");

    let (points, comp_names) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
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

        let name_map: std::collections::HashMap<String, String> = dev
            .components
            .into_iter()
            .map(|c| (c.id, c.name))
            .collect();

        let pts = db
            .query_telemetry_rolled_up(
                &device_id,
                query.component_id.as_deref(),
                &since_iso,
                bucket_secs,
                10000,
            )
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        (pts, name_map)
    };

    let mut headers = HeaderMap::new();
    if fmt == "json" {
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
        if let Ok(val) = HeaderValue::from_str(&format!(
            "attachment; filename=\"mcuhive-{}-telemetry.json\"",
            device_id
        )) {
            headers.insert(header::CONTENT_DISPOSITION, val);
        }
        let body = serde_json::to_string_pretty(&points).unwrap_or_else(|_| "[]".to_string());
        Ok((StatusCode::OK, headers, body))
    } else {
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/csv; charset=utf-8"));
        if let Ok(val) = HeaderValue::from_str(&format!(
            "attachment; filename=\"mcuhive-{}-telemetry.csv\"",
            device_id
        )) {
            headers.insert(header::CONTENT_DISPOSITION, val);
        }
        let mut csv = String::from("timestamp,device_id,component_id,component_name,metric,value,unit\n");
        for p in points {
            let cname = comp_names
                .get(&p.component_id)
                .map(|s| s.replace(',', " "))
                .unwrap_or_else(|| p.component_id.clone());
            csv.push_str(&format!(
                "{},{},{},{},{},{},{}\n",
                p.timestamp, p.device_id, p.component_id, cname, p.metric, p.value, p.unit
            ));
        }
        Ok((StatusCode::OK, headers, csv))
    }
}

/// Multi-device site telemetry query for overlay comparison charts (returns points across all permitted devices in the site).
pub async fn get_site_telemetry(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
    Query(query): Query<TelemetryQuery>,
) -> Result<Json<Vec<TelemetryPoint>>, (StatusCode, Json<Value>)> {
    let dur = parse_window(query.window.as_deref());
    let since_iso = (Utc::now() - dur).to_rfc3339();
    let max_points = query.max_points.unwrap_or(200).clamp(20, 600);
    let bucket_secs = parse_bucket_secs(query.bucket.as_deref(), query.window.as_deref());

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let devices = db
        .list_devices(Some(&site_id))
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let mut all_points = Vec::new();
    for dev in devices {
        let perm = db
            .effective_device_permissions(&user, &dev.id, &dev.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_view {
            continue;
        }
        if let Ok(pts) = db.query_telemetry_rolled_up(&dev.id, None, &since_iso, bucket_secs, max_points) {
            all_points.extend(pts);
        }
    }
    all_points.sort_by(|a, b| a.timestamp.cmp(&b.timestamp));
    Ok(Json(all_points))
}

pub async fn get_retention_policy(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let days = db.get_retention_days();
    Ok(Json(json!({ "retention_days": days })))
}

pub async fn prune_telemetry(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Json(req): Json<PruneTelemetryRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let days = req.retention_days.clamp(1, 3650);
    let cutoff = (Utc::now() - Duration::days(days)).to_rfc3339();
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    db.set_retention_days(days)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let deleted = db
        .prune_telemetry_older_than(&cutoff)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(json!({
        "ok": true,
        "retention_days": days,
        "deleted_points": deleted,
        "cutoff": cutoff,
    })))
}
