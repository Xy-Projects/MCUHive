use crate::auth::AuthUser;
use crate::automation::evaluate_curve;
use crate::models::{AutomationRule, CurvePreviewRequest, UpsertAutomationRuleRequest};
use crate::routes::devices::slugify_id;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde_json::{json, Value};
use std::sync::Arc;

pub async fn list_site_rules(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
) -> Result<Json<Vec<AutomationRule>>, (StatusCode, Json<Value>)> {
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
    let rules = db
        .list_automation_rules(&site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(rules))
}

pub async fn create_site_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
    Json(req): Json<UpsertAutomationRuleRequest>,
) -> Result<(StatusCode, Json<AutomationRule>), (StatusCode, Json<Value>)> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "Rule name is required" }))));
    }
    let mut curve_points = req.curve_points;
    curve_points.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal));

    let rule = {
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
                Json(json!({ "error": "Configure permission required to create automation rules" })),
            ));
        }

        let r = AutomationRule {
            id: format!("rule-{}", slugify_id(&name)),
            site_id: site_id.clone(),
            name,
            description: req.description.trim().to_string(),
            enabled: req.enabled,
            rule_type: match req.rule_type.as_str() {
                "threshold" => "threshold".to_string(),
                "schedule" => "schedule".to_string(),
                _ => "curve".to_string(),
            },
            source_device_id: req.source_device_id,
            source_component_id: req.source_component_id,
            target_device_id: req.target_device_id,
            target_component_id: req.target_component_id,
            curve_points,
            operator: req.operator,
            threshold: req.threshold,
            hysteresis: req.hysteresis,
            action_value: req.action_value,
            reset_value: req.reset_value,
            min_delta: req.min_delta,
            cooldown_s: req.cooldown_s,
            schedule_start: req.schedule_start.filter(|s| !s.trim().is_empty()),
            schedule_end: req.schedule_end.filter(|s| !s.trim().is_empty()),
            schedule_days: req.schedule_days,
            last_triggered_at: None,
            last_output_value: None,
            trigger_count: 0,
            created_at: Utc::now().to_rfc3339(),
        };
        db.upsert_automation_rule(&r)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        r
    };

    state.record_audit(
        Some(&site_id),
        Some(&rule.target_device_id),
        Some(&user.id),
        &user.username,
        "automation",
        "create_rule",
        &format!("Created {} rule '{}'", rule.rule_type, rule.name),
        json!({ "rule_id": rule.id, "source": rule.source_device_id, "target": rule.target_device_id }),
    );

    Ok((StatusCode::CREATED, Json(rule)))
}

pub async fn update_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(rule_id): Path<String>,
    Json(req): Json<UpsertAutomationRuleRequest>,
) -> Result<Json<AutomationRule>, (StatusCode, Json<Value>)> {
    let mut curve_points = req.curve_points;
    curve_points.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal));

    let updated = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(mut existing) = db
            .get_automation_rule(&rule_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Automation rule not found" }))));
        };
        let perm = db
            .effective_site_permissions(&user, &existing.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission required to edit automation rules" })),
            ));
        }

        existing.name = req.name.trim().to_string();
        existing.description = req.description.trim().to_string();
        existing.enabled = req.enabled;
        existing.rule_type = match req.rule_type.as_str() {
            "threshold" => "threshold".to_string(),
            "schedule" => "schedule".to_string(),
            _ => "curve".to_string(),
        };
        existing.source_device_id = req.source_device_id;
        existing.source_component_id = req.source_component_id;
        existing.target_device_id = req.target_device_id;
        existing.target_component_id = req.target_component_id;
        existing.curve_points = curve_points;
        existing.operator = req.operator;
        existing.threshold = req.threshold;
        existing.hysteresis = req.hysteresis;
        existing.action_value = req.action_value;
        existing.reset_value = req.reset_value;
        existing.min_delta = req.min_delta;
        existing.cooldown_s = req.cooldown_s;
        existing.schedule_start = req.schedule_start.filter(|s| !s.trim().is_empty());
        existing.schedule_end = req.schedule_end.filter(|s| !s.trim().is_empty());
        existing.schedule_days = req.schedule_days;

        db.upsert_automation_rule(&existing)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        existing
    };

    state.record_audit(
        Some(&updated.site_id),
        Some(&updated.target_device_id),
        Some(&user.id),
        &user.username,
        "automation",
        "update_rule",
        &format!(
            "Updated rule '{}' (enabled={})",
            updated.name, updated.enabled
        ),
        json!({ "rule_id": updated.id, "enabled": updated.enabled }),
    );

    Ok(Json(updated))
}

pub async fn delete_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(rule_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let existing = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(rule) = db
            .get_automation_rule(&rule_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Automation rule not found" }))));
        };
        let perm = db
            .effective_site_permissions(&user, &rule.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission required to delete automation rules" })),
            ));
        }
        db.delete_automation_rule(&rule_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        rule
    };

    state.record_audit(
        Some(&existing.site_id),
        Some(&existing.target_device_id),
        Some(&user.id),
        &user.username,
        "automation",
        "delete_rule",
        &format!("Deleted automation rule '{}'", existing.name),
        json!({ "rule_id": existing.id }),
    );

    Ok(Json(json!({ "ok": true })))
}

pub async fn preview_curve(
    AuthUser(_user): AuthUser,
    Json(req): Json<CurvePreviewRequest>,
) -> Json<Value> {
    let output_value = evaluate_curve(req.input_value, &req.curve_points);
    Json(json!({
        "input_value": req.input_value,
        "output_value": output_value,
    }))
}
