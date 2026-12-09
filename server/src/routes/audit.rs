use crate::auth::AuthUser;
use crate::models::AuditLogEntry;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Debug, Deserialize)]
pub struct AuditQuery {
    pub category: Option<String>,
    pub limit: Option<usize>,
}

pub async fn list_site_audit_logs(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
    Query(q): Query<AuditQuery>,
) -> Result<Json<Vec<AuditLogEntry>>, (StatusCode, Json<Value>)> {
    let limit = q.limit.unwrap_or(120).clamp(1, 500);
    let cat = q.category.as_deref().filter(|s| !s.trim().is_empty() && *s != "all");

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let perm = db
        .effective_site_permissions(&user, &site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !user.is_owner && !perm.can_view {
        return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Access denied to site audit log" }))));
    }

    let entries = db
        .list_audit_logs(Some(&site_id), cat, limit)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(entries))
}
