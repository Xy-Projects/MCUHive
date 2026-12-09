use crate::alerts::dispatch_to_channel;
use crate::auth::AuthUser;
use crate::models::{
    AlertEvent, AlertRule, CreateAlertRuleRequest, CreateNotificationChannelRequest,
    NotificationChannel,
};
use crate::routes::devices::slugify_id;
use crate::security::encrypt_secret;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Debug, Deserialize)]
pub struct AlertQuery {
    pub limit: Option<usize>,
}

pub async fn list_site_alerts(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
    Query(q): Query<AlertQuery>,
) -> Result<Json<Vec<AlertEvent>>, (StatusCode, Json<Value>)> {
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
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
    let events = db
        .list_alert_events(&site_id, limit)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(events))
}

pub async fn ack_alert(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(alert_id): Path<i64>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let now_iso = Utc::now().to_rfc3339();
    let site_id = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(ev) = db
            .get_alert_event(alert_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Alert not found" }))));
        };
        let perm = db
            .effective_site_permissions(&user, &ev.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_control {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Control permission required to acknowledge alerts" })),
            ));
        }
        db.acknowledge_alert(alert_id, &user.username, &now_iso)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        ev.site_id
    };

    state.record_audit(
        Some(&site_id),
        None,
        Some(&user.id),
        &user.username,
        "alert",
        "ack_alert",
        &format!("Acknowledged alert #{}", alert_id),
        json!({ "alert_id": alert_id }),
    );
    Ok(Json(json!({ "ok": true })))
}

pub async fn ack_all_site_alerts(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let now_iso = Utc::now().to_rfc3339();
    let count = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let perm = db
            .effective_site_permissions(&user, &site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_control {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Control permission required to acknowledge alerts" })),
            ));
        }
        db.acknowledge_all_site_alerts(&site_id, &user.username, &now_iso)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    };

    if count > 0 {
        state.record_audit(
            Some(&site_id),
            None,
            Some(&user.id),
            &user.username,
            "alert",
            "ack_all_alerts",
            &format!("Acknowledged {} open alerts", count),
            json!({ "count": count }),
        );
    }
    Ok(Json(json!({ "ok": true, "acknowledged": count })))
}

pub async fn list_alert_rules(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
) -> Result<Json<Vec<AlertRule>>, (StatusCode, Json<Value>)> {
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
        .list_alert_rules(&site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(rules))
}

pub async fn create_alert_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
    Json(req): Json<CreateAlertRuleRequest>,
) -> Result<(StatusCode, Json<AlertRule>), (StatusCode, Json<Value>)> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": "Alert rule name is required" }))));
    }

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
                Json(json!({ "error": "Configure permission required to manage alert rules" })),
            ));
        }
        let r = AlertRule {
            id: format!("alert-{}", slugify_id(&name)),
            site_id: site_id.clone(),
            name,
            enabled: req.enabled,
            condition_type: req.condition_type,
            device_id: req.device_id.filter(|s| !s.trim().is_empty()),
            component_id: req.component_id.filter(|s| !s.trim().is_empty()),
            threshold: req.threshold,
            active_threshold: req.active_threshold,
            min_active_s: req.min_active_s,
            severity: req.severity,
            cooldown_s: req.cooldown_s,
            last_fired_at: None,
            created_at: Utc::now().to_rfc3339(),
        };
        db.upsert_alert_rule(&r)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        r
    };

    state.record_audit(
        Some(&site_id),
        rule.device_id.as_deref(),
        Some(&user.id),
        &user.username,
        "alert",
        "create_alert_rule",
        &format!("Created alert rule '{}' ({})", rule.name, rule.condition_type),
        json!({ "rule_id": rule.id, "condition_type": rule.condition_type }),
    );
    Ok((StatusCode::CREATED, Json(rule)))
}

pub async fn delete_alert_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(rule_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let existing = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(r) = db
            .get_alert_rule(&rule_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Alert rule not found" }))));
        };
        let perm = db
            .effective_site_permissions(&user, &r.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission required to delete alert rules" })),
            ));
        }
        db.delete_alert_rule(&rule_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        r
    };

    state.record_audit(
        Some(&existing.site_id),
        None,
        Some(&user.id),
        &user.username,
        "alert",
        "delete_alert_rule",
        &format!("Deleted alert rule '{}'", existing.name),
        json!({ "rule_id": existing.id }),
    );
    Ok(Json(json!({ "ok": true })))
}

pub async fn list_channels(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
) -> Result<Json<Vec<NotificationChannel>>, (StatusCode, Json<Value>)> {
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
    let chans = db
        .list_notification_channels(&site_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(chans))
}

pub async fn create_channel(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(site_id): Path<String>,
    Json(req): Json<CreateNotificationChannelRequest>,
) -> Result<(StatusCode, Json<NotificationChannel>), (StatusCode, Json<Value>)> {
    let name = req.name.trim().to_string();
    let target_url = req.target_url.trim().to_string();
    if name.is_empty() || target_url.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Channel name and target URL/host are required" })),
        ));
    }

    let channel = {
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
                Json(json!({ "error": "Configure permission required to manage notification channels" })),
            ));
        }

        let auth_secret_enc = match req.auth_secret.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(plain) => encrypt_secret(db.secret_key(), plain)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?,
            None => String::new(),
        };

        let ch = NotificationChannel {
            id: format!("chan-{}", slugify_id(&name)),
            site_id: site_id.clone(),
            name,
            channel_type: req.channel_type,
            enabled: req.enabled,
            target_url,
            has_auth_secret: !auth_secret_enc.is_empty(),
            auth_secret_enc,
            email_to: req.email_to.filter(|s| !s.trim().is_empty()),
            email_from: req.email_from.filter(|s| !s.trim().is_empty()),
            created_at: Utc::now().to_rfc3339(),
        };
        db.upsert_notification_channel(&ch)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        ch
    };

    state.record_audit(
        Some(&site_id),
        None,
        Some(&user.id),
        &user.username,
        "alert",
        "create_channel",
        &format!(
            "Added {} notification channel '{}'",
            channel.channel_type, channel.name
        ),
        json!({ "channel_id": channel.id, "channel_type": channel.channel_type }),
    );
    Ok((StatusCode::CREATED, Json(channel)))
}

pub async fn delete_channel(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(channel_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let existing = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(ch) = db
            .get_notification_channel(&channel_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Notification channel not found" }))));
        };
        let perm = db
            .effective_site_permissions(&user, &ch.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission required to delete notification channels" })),
            ));
        }
        db.delete_notification_channel(&channel_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        ch
    };

    state.record_audit(
        Some(&existing.site_id),
        None,
        Some(&user.id),
        &user.username,
        "alert",
        "delete_channel",
        &format!("Deleted notification channel '{}'", existing.name),
        json!({ "channel_id": existing.id }),
    );
    Ok(Json(json!({ "ok": true })))
}

pub async fn test_channel(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(channel_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (ch, secret_key) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(c) = db
            .get_notification_channel(&channel_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Notification channel not found" }))));
        };
        let perm = db
            .effective_site_permissions(&user, &c.site_id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if !perm.can_configure {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Configure permission required to test notification channels" })),
            ));
        }
        (c, *db.secret_key())
    };

    let sample = AlertEvent {
        id: 0,
        site_id: ch.site_id.clone(),
        rule_id: None,
        device_id: None,
        severity: "info".to_string(),
        title: "MCUHive Test Notification".to_string(),
        message: format!(
            "Test alert sent by {} to channel '{}' ({})",
            user.username, ch.name, ch.channel_type
        ),
        acknowledged: true,
        acknowledged_by: None,
        acknowledged_at: None,
        created_at: Utc::now().to_rfc3339(),
    };

    match dispatch_to_channel(&state.http_client, &ch, &secret_key, &sample).await {
        Ok(detail) => Ok(Json(json!({ "ok": true, "detail": detail }))),
        Err(err) => Err((StatusCode::BAD_GATEWAY, Json(json!({ "ok": false, "error": err })))),
    }
}
