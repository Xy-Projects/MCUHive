use crate::auth::{AuthUser, OwnerUser};
use crate::catalog::{ensure_pin_guide, find_catalog_item, validate_catalog_item};
use crate::models::{
    CatalogHardware, CatalogValidationIssue, CommunityConfigUpdateRequest, CommunityIntakeRequest,
    CommunityReviewRequest, CommunitySubmission, CommunitySubmitRequest,
};
use crate::routes::devices::slugify_id;
use crate::routes::transfer::device_to_blueprint;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use uuid::Uuid;

const DEFAULT_COMMUNITY_HUB_URL: &str = "https://mcuhive.net";
const MAX_SUBMISSION_BYTES: usize = 256 * 1024;
const SERVER_VERSION: &str = env!("CARGO_PKG_VERSION");

const FORBIDDEN_SECRET_KEYS: &[&str] = &[
    "token",
    "password",
    "wifi_password",
    "default_wifi_password",
    "default_wifi_password_enc",
    "wifi_ssid",
    "default_wifi_ssid",
    "auth_secret",
    "auth_secret_enc",
    "server_ws_url",
    "ip_address",
    "password_hash",
    "secret_key",
    "key_hash",
    "session_token",
    "api_key",
];

/// Recursively strips secret/credential/PII keys from any JSON value before storing or transmitting.
pub fn scrub_secrets_json(val: &mut Value) {
    match val {
        Value::Object(map) => {
            let to_remove: Vec<String> = map
                .keys()
                .filter(|k| {
                    let lk = k.to_lowercase();
                    FORBIDDEN_SECRET_KEYS.iter().any(|bad| lk == *bad || lk.ends_with("_secret") || lk.ends_with("_token") || lk.ends_with("_password"))
                })
                .cloned()
                .collect();
            for k in to_remove {
                map.remove(&k);
            }
            for (_, v) in map.iter_mut() {
                scrub_secrets_json(v);
            }
        }
        Value::Array(arr) => {
            for item in arr.iter_mut() {
                scrub_secrets_json(item);
            }
        }
        Value::String(s) => {
            if s.starts_with("wss://") || s.starts_with("ws://") {
                if let Some(q) = s.find('?') {
                    s.truncate(q);
                }
            }
        }
        _ => {}
    }
}

/// Scrubs common hardcoded Wi-Fi / API-key / password literals inside pasted C/C++/Python firmware snippets
/// so users cannot accidentally publish personal credentials when sharing a Project Builder sketch.
pub fn scrub_source_code_secrets(code: &str) -> String {
    let mut out_lines = Vec::new();
    for line in code.lines() {
        let lower = line.to_lowercase();
        let sensitive = (lower.contains("wifi_pass")
            || lower.contains("wifi_pwd")
            || lower.contains("wifi_ssid")
            || lower.contains("ssid")
            || lower.contains("password")
            || lower.contains("api_key")
            || lower.contains("auth_token")
            || lower.contains("secret_key")
            || lower.contains("mqtt_pass"))
            && (line.contains('"') || line.contains('\''));
        if sensitive {
            // Redact any quoted string literal on the sensitive assignment/#define line
            let mut redacted = String::with_capacity(line.len());
            let mut chars = line.chars().peekable();
            while let Some(ch) = chars.next() {
                if ch == '"' || ch == '\'' {
                    redacted.push(ch);
                    redacted.push_str("<REDACTED>");
                    while let Some(c2) = chars.next() {
                        if c2 == '\\' {
                            let _ = chars.next();
                            continue;
                        }
                        if c2 == ch {
                            redacted.push(ch);
                            break;
                        }
                    }
                } else {
                    redacted.push(ch);
                }
            }
            out_lines.push(redacted);
        } else {
            out_lines.push(line.to_string());
        }
    }
    out_lines.join("\n")
}

/// Deterministic 128-bit double FNV-1a fingerprint over `(kind, payload)` for deduplication.
fn compute_fingerprint(kind: &str, payload: &Value) -> String {
    let serialized = format!(
        "{}::{}",
        kind,
        serde_json::to_string(payload).unwrap_or_default()
    );
    let mut h1: u64 = 0xcbf29ce484222325;
    let mut h2: u64 = 0x84222325cbf29ce4;
    for (i, b) in serialized.as_bytes().iter().enumerate() {
        h1 ^= *b as u64;
        h1 = h1.wrapping_mul(0x100000001b3);
        h2 ^= (*b as u64).wrapping_add((i as u64) & 0xff);
        h2 = h2.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}{:016x}", h1, h2)
}

fn resolve_hub_url(state: &Arc<AppState>) -> String {
    if let Ok(env_url) = std::env::var("MCUHIVE_COMMUNITY_HUB_URL") {
        let trimmed = env_url.trim().trim_end_matches('/').to_string();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    if let Ok(db) = state.db.lock() {
        if let Some(saved) = db.get_meta("community_hub_url") {
            let trimmed = saved.trim().trim_end_matches('/').to_string();
            if !trimmed.is_empty() {
                return trimmed;
            }
        }
    }
    DEFAULT_COMMUNITY_HUB_URL.to_string()
}

fn accept_public_intake(state: &Arc<AppState>) -> bool {
    if let Ok(v) = std::env::var("MCUHIVE_COMMUNITY_ACCEPT_INTAKE") {
        let lv = v.trim().to_lowercase();
        if lv == "0" || lv == "false" || lv == "no" {
            return false;
        }
    }
    if let Ok(db) = state.db.lock() {
        if let Some(saved) = db.get_meta("community_accept_intake") {
            return saved != "false" && saved != "0";
        }
    }
    true
}

fn make_issue(item_index: usize, item_id: &str, item_name: &str, severity: &str, field: &str, message: String) -> CatalogValidationIssue {
    CatalogValidationIssue {
        item_index,
        item_id: item_id.to_string(),
        item_name: item_name.to_string(),
        severity: severity.to_string(),
        field: field.to_string(),
        message,
    }
}

/// Validates a community submission payload against electrical & schema invariants.
fn validate_submission_payload(kind: &str, payload: &Value) -> Vec<CatalogValidationIssue> {
    let mut issues = Vec::new();
    match kind {
        "catalog_part" => {
            if let Some(item_val) = payload.get("item") {
                match serde_json::from_value::<CatalogHardware>(item_val.clone()) {
                    Ok(mut item) => {
                        ensure_pin_guide(&mut item);
                        issues.extend(validate_catalog_item(&item, 0));
                    }
                    Err(e) => {
                        issues.push(make_issue(0, "payload.item", "Catalog Part", "error", "item", format!("Invalid CatalogHardware JSON: {}", e)));
                    }
                }
            } else {
                issues.push(make_issue(0, "payload", "Catalog Part", "error", "item", "Missing `item` field for catalog_part submission.".to_string()));
            }
        }
        "project" => {
            let Some(bp) = payload.get("device_blueprint") else {
                issues.push(make_issue(0, "project", "Working Project", "error", "device_blueprint", "Missing `device_blueprint` object in project submission.".to_string()));
                return issues;
            };
            let comp_len = bp
                .get("components")
                .and_then(|v| v.as_array())
                .map(|a| a.len())
                .unwrap_or(0);
            if comp_len == 0 {
                issues.push(make_issue(0, "project", "Working Project", "error", "device_blueprint.components", "A working project submission must include at least one attached component.".to_string()));
            }
            if let Some(custom_arr) = payload.get("custom_parts").and_then(|v| v.as_array()) {
                for (idx, cp) in custom_arr.iter().enumerate() {
                    match serde_json::from_value::<CatalogHardware>(cp.clone()) {
                        Ok(mut item) => {
                            ensure_pin_guide(&mut item);
                            issues.extend(validate_catalog_item(&item, idx));
                        }
                        Err(e) => {
                            issues.push(make_issue(idx, &format!("custom_parts[{}]", idx), "Custom Part", "error", "custom_parts", format!("Invalid custom CatalogHardware: {}", e)));
                        }
                    }
                }
            }
        }
        "board_profile" => {
            let Some(board) = payload.get("board") else {
                issues.push(make_issue(0, "board", "Board Profile", "error", "board", "Missing `board` object for board_profile submission.".to_string()));
                return issues;
            };
            let name_ok = board
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if !name_ok {
                issues.push(make_issue(0, "board", "Board Profile", "error", "board.name", "Board profile must include a non-empty `name`.".to_string()));
            }
            let lv = board.get("logic_voltage_v").and_then(|v| v.as_f64()).unwrap_or(0.0);
            if !(1.5..=5.5).contains(&lv) {
                issues.push(make_issue(0, "board", "Board Profile", "error", "board.logic_voltage_v", "Board `logic_voltage_v` must be between 1.5V and 5.5V.".to_string()));
            }
            let gpios_ok = board
                .get("valid_gpios")
                .and_then(|v| v.as_array())
                .map(|a| !a.is_empty())
                .unwrap_or(false);
            if !gpios_ok {
                issues.push(make_issue(0, "board", "Board Profile", "error", "board.valid_gpios", "Board profile must list at least one valid GPIO pin.".to_string()));
            }
        }
        other => {
            issues.push(make_issue(0, "submission", "Submission", "error", "submission_kind", format!("Unsupported submission_kind '{}'. Use project, catalog_part, or board_profile.", other)));
        }
    }
    issues
}

fn build_github_issue_url(sub: &CommunitySubmission) -> String {
    let kind_label = match sub.submission_kind.as_str() {
        "project" => "Working Build",
        "board_profile" => "MCU Board Profile",
        _ => "Hardware Part",
    };
    let title = format!("[Community {}] {}", kind_label, sub.title);
    let payload_preview = serde_json::to_string_pretty(&sub.payload).unwrap_or_default();
    let truncated = if payload_preview.len() > 2800 {
        format!(
            "{}\n... (truncated — attach downloaded .mcuhive-submission.json if larger)",
            &payload_preview[..2800]
        )
    } else {
        payload_preview
    };
    let body = format!(
        "### MCUHive Community Submission\n- **Kind**: `{}`\n- **Board**: `{}`\n- **Category**: {}\n- **Contributor**: {}\n- **Tested on real hardware**: {}\n- **Summary**: {}\n\n```json\n{}\n```",
        sub.submission_kind,
        sub.board_type,
        sub.category,
        sub.contributor,
        if sub.tested_on_hardware { "Yes" } else { "Unverified" },
        sub.summary,
        truncated
    );
    fn pct_encode(s: &str) -> String {
        let mut out = String::with_capacity(s.len() * 2);
        for b in s.bytes() {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{:02X}", b));
            }
        }
        out
    }
    format!(
        "https://github.com/Xy-Projects/MCUHive/issues/new?title={}&body={}",
        pct_encode(&title),
        pct_encode(&body)
    )
}

#[derive(Debug, Deserialize, Default)]
pub struct CommunityFeedQuery {
    pub kind: Option<String>,
    pub q: Option<String>,
    pub status: Option<String>,
    pub limit: Option<usize>,
}

/// Returns this server's Community Hub configuration and local queue counts.
pub async fn get_community_config(State(state): State<Arc<AppState>>) -> Json<Value> {
    let hub_url = resolve_hub_url(&state);
    let accept = accept_public_intake(&state);
    let (approved, pending) = state
        .db
        .lock()
        .map(|db| {
            (
                db.count_community_submissions_by_status("approved"),
                db.count_community_submissions_by_status("pending"),
            )
        })
        .unwrap_or((0, 0));
    Json(json!({
        "hub_url": hub_url,
        "accept_public_intake": accept,
        "approved_count": approved,
        "pending_count": pending,
        "server_version": SERVER_VERSION,
    }))
}

/// Owner-only endpoint to update the configured central MCUHive Community Hub URL or public intake flag.
pub async fn update_community_config(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Json(req): Json<CommunityConfigUpdateRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if let Some(url) = req.hub_url {
            let cleaned = url.trim().trim_end_matches('/').to_string();
            if !cleaned.is_empty() && !cleaned.starts_with("http://") && !cleaned.starts_with("https://") {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Hub URL must start with https:// or http://" })),
                ));
            }
            db.set_meta("community_hub_url", &cleaned)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        }
        if let Some(accept) = req.accept_public_intake {
            db.set_meta("community_accept_intake", if accept { "true" } else { "false" })
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        }
    }
    Ok(get_community_config(State(state)).await)
}

/// PUBLIC feed of approved crowdsourced working projects, hardware parts, and MCU boards.
/// Any self-hosted MCUHive server can query or sync from this endpoint.
pub async fn public_community_feed(
    State(state): State<Arc<AppState>>,
    Query(query): Query<CommunityFeedQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let limit = query.limit.unwrap_or(100).clamp(1, 500);
    let kind_filter = query
        .kind
        .as_deref()
        .filter(|k| !k.is_empty() && *k != "all");
    let q_lower = query
        .q
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());

    let items = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let mut rows = db
            .list_community_submissions(Some("approved"), kind_filter, limit)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if let Some(ref q) = q_lower {
            rows.retain(|s| {
                let hay = format!(
                    "{} {} {} {} {} {}",
                    s.title,
                    s.summary,
                    s.contributor,
                    s.board_type,
                    s.category,
                    s.tags.join(" ")
                )
                .to_lowercase();
                q.split_whitespace().all(|tok| hay.contains(tok))
            });
        }
        rows
    };

    Ok(Json(json!({
        "hub_version": SERVER_VERSION,
        "count": items.len(),
        "items": items,
    })))
}

/// PUBLIC intake endpoint allowing self-hosted MCUHive instances to submit secret-free,
/// electrically validated builds, parts, and boards to a central MCUHive Community Hub.
pub async fn public_community_intake(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CommunityIntakeRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    if !accept_public_intake(&state) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "This MCUHive instance does not accept public community intake submissions." })),
        ));
    }

    let raw_size = serde_json::to_string(&req.payload).map(|s| s.len()).unwrap_or(0);
    if raw_size > MAX_SUBMISSION_BYTES {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "error": "Submission payload exceeds 256 KB limit." })),
        ));
    }

    let title = req.title.trim().to_string();
    if title.len() < 3 || title.len() > 140 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Submission title must be between 3 and 140 characters." })),
        ));
    }

    let mut payload = req.payload;
    scrub_secrets_json(&mut payload);

    let issues = validate_submission_payload(&req.submission_kind, &payload);
    let err_count = issues.iter().filter(|i| i.severity == "error").count();
    let warn_count = issues.iter().filter(|i| i.severity == "warning").count();
    if err_count > 0 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": format!("Submission failed electrical/schema validation with {} error(s).", err_count),
                "issues": issues,
            })),
        ));
    }

    let fingerprint = compute_fingerprint(&req.submission_kind, &payload);
    let now = Utc::now().to_rfc3339();

    let (sub, duplicate) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if let Some(existing) = db
            .find_community_submission_by_fingerprint(&fingerprint)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        {
            (existing, true)
        } else {
            let sub = CommunitySubmission {
                id: format!("csub_{}", &Uuid::new_v4().simple().to_string()[..10]),
                submission_kind: req.submission_kind,
                title,
                summary: req.summary.trim().chars().take(1200).collect(),
                contributor: {
                    let c = req.contributor.trim();
                    if c.is_empty() {
                        "Community Maker".to_string()
                    } else {
                        c.chars().take(80).collect()
                    }
                },
                contributor_url: req
                    .contributor_url
                    .map(|u| u.trim().to_string())
                    .filter(|u| u.starts_with("https://") || u.starts_with("http://")),
                board_type: if req.board_type.trim().is_empty() {
                    "pico_w".to_string()
                } else {
                    req.board_type.trim().to_string()
                },
                category: if req.category.trim().is_empty() {
                    "Community".to_string()
                } else {
                    req.category.trim().to_string()
                },
                tags: req
                    .tags
                    .into_iter()
                    .map(|t| t.trim().to_string())
                    .filter(|t| !t.is_empty())
                    .take(12)
                    .collect(),
                tested_on_hardware: req.tested_on_hardware,
                status: "pending".to_string(),
                reviewer_notes: String::new(),
                validation_errors: err_count,
                validation_warnings: warn_count,
                fingerprint,
                payload,
                source_instance_version: req.source_instance_version,
                created_at: now,
                reviewed_at: None,
            };
            db.insert_community_submission(&sub)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            (sub, false)
        }
    };

    if !duplicate {
        state.record_audit(
            None,
            None,
            None,
            &format!("community:{}", sub.contributor),
            "community",
            "community_intake",
            &format!("Received community {} '{}'", sub.submission_kind, sub.title),
            json!({ "submission_id": sub.id, "kind": sub.submission_kind, "board_type": sub.board_type }),
        );
    }

    Ok((
        if duplicate { StatusCode::OK } else { StatusCode::CREATED },
        Json(json!({
            "ok": true,
            "duplicate": duplicate,
            "id": sub.id,
            "status": sub.status,
            "validation_warnings": sub.validation_warnings,
            "message": if duplicate {
                "An identical submission is already queued or published on this hub."
            } else {
                "Submission received, validated, and queued for community review!"
            }
        })),
    ))
}

/// Authenticated user submission from a self-hosted MCUHive server.
/// Automatically builds a secret-free package from a live working Device, Custom Part, or Board Profile,
/// runs electrical validation, supports `"preview"` mode, and forwards to the Central MCUHive Community Hub.
pub async fn submit_community(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Json(req): Json<CommunitySubmitRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let mode = req.mode.as_deref().unwrap_or("local_and_hub");
    let kind = req.submission_kind.trim().to_string();
    let contributor = if req.contributor.trim().is_empty() {
        user.display_name.clone()
    } else {
        req.contributor.trim().to_string()
    };

    let (title, summary, board_type, category, mut tested_hw, mut payload) = match kind.as_str() {
        "project" => {
            if let Some(mut bp) = req.project_blueprint {
                bp.source_device_id = None;
                let db = state
                    .db
                    .lock()
                    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
                let custom_all = db.list_custom_catalog().unwrap_or_default();
                let custom_map: HashMap<String, CatalogHardware> =
                    custom_all.into_iter().map(|c| (c.id.clone(), c)).collect();

                let mut bundled_custom: Vec<CatalogHardware> = Vec::new();
                let mut seen_ids = HashSet::new();
                for mut cp in req.custom_parts {
                    if cp.id.trim().is_empty() {
                        cp.id = format!("community_{}", slugify_id(&cp.name));
                    }
                    ensure_pin_guide(&mut cp);
                    if seen_ids.insert(cp.id.clone()) {
                        bundled_custom.push(cp);
                    }
                }
                for comp in &bp.components {
                    if let Some(ref cid) = comp.catalog_id {
                        if let Some(citem) = custom_map.get(cid) {
                            if seen_ids.insert(citem.id.clone()) {
                                bundled_custom.push(citem.clone());
                            }
                        }
                    }
                }

                let board = if bp.board_type.trim().is_empty() {
                    "pico_w".to_string()
                } else {
                    bp.board_type.clone()
                };
                let derived_title = if req.title.trim().is_empty() {
                    if !bp.name.trim().is_empty() {
                        bp.name.clone()
                    } else {
                        format!("{} Project ({} Parts)", board, bp.components.len())
                    }
                } else {
                    req.title.trim().to_string()
                };
                let derived_summary = if req.summary.trim().is_empty() {
                    format!(
                        "Portable {} project using: {}",
                        board,
                        bp.components
                            .iter()
                            .map(|c| c.hardware_label.as_str())
                            .collect::<Vec<_>>()
                            .join(", ")
                    )
                } else {
                    req.summary.trim().to_string()
                };
                let derived_cat = if req.category.trim().is_empty() {
                    "Community Builds".to_string()
                } else {
                    req.category.trim().to_string()
                };

                let scrubbed_code = req
                    .source_code
                    .as_deref()
                    .map(|c| {
                        let clipped = if c.len() > 64 * 1024 { &c[..64 * 1024] } else { c };
                        scrub_source_code_secrets(clipped)
                    })
                    .filter(|s| !s.trim().is_empty());

                let scrubbed_companions: Vec<Value> = req
                    .companion_boards
                    .iter()
                    .take(8)
                    .map(|cb| {
                        let mut v = cb.clone();
                        if let Some(obj) = v.as_object_mut() {
                            if let Some(raw_src) = obj.get("source_code").and_then(|s| s.as_str()) {
                                let clipped = if raw_src.len() > 64 * 1024 {
                                    &raw_src[..64 * 1024]
                                } else {
                                    raw_src
                                };
                                obj.insert(
                                    "source_code".to_string(),
                                    Value::String(scrub_source_code_secrets(clipped)),
                                );
                            }
                        }
                        scrub_secrets_json(&mut v);
                        v
                    })
                    .collect();

                let pl = json!({
                    "device_blueprint": bp,
                    "custom_parts": bundled_custom,
                    "annotations": req.annotations,
                    "source_code": scrubbed_code,
                    "source_framework": req.source_framework,
                    "source_filename": req.source_filename,
                    "companion_mcu_id": req.companion_mcu_id,
                    "companion_boards": scrubbed_companions,
                    "connections": req.connections,
                    "builder_parts_meta": req.builder_parts_meta,
                    "automation_rules": [],
                    "hardware_notes": req.hardware_notes.trim(),
                    "verified_telemetry_logged": false,
                    "builder_origin": true,
                });
                (
                    derived_title,
                    derived_summary,
                    board,
                    derived_cat,
                    req.tested_on_hardware,
                    pl,
                )
            } else {
            let Some(ref dev_id) = req.device_id else {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Select a device or provide a project_blueprint to share as a project." })),
                ));
            };
            let db = state
                .db
                .lock()
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            let Some(dev) = db
                .get_device(dev_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            else {
                return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Device not found" }))));
            };
            let perm = db
                .effective_device_permissions(&user, &dev.id, &dev.site_id)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            if !perm.can_view {
                return Err((StatusCode::FORBIDDEN, Json(json!({ "error": "Access denied to this device" }))));
            }

            let mut bp = device_to_blueprint(&dev);
            bp.source_device_id = None; // anonymize local device ID

            // Bundle any custom catalog parts referenced by this build so recipients get full wiring data!
            let custom_all = db.list_custom_catalog().unwrap_or_default();
            let custom_map: HashMap<String, CatalogHardware> =
                custom_all.into_iter().map(|c| (c.id.clone(), c)).collect();
            let mut bundled_custom: Vec<CatalogHardware> = Vec::new();
            let mut seen_ids = HashSet::new();
            for comp in &dev.components {
                if let Some(ref cid) = comp.catalog_id {
                    if let Some(citem) = custom_map.get(cid) {
                        if seen_ids.insert(citem.id.clone()) {
                            bundled_custom.push(citem.clone());
                        }
                    }
                }
            }

            // Include sanitized site automation rules touching this device (strip IDs/timestamps)
            let sanitized_rules: Vec<Value> = db
                .list_automation_rules(&dev.site_id)
                .unwrap_or_default()
                .into_iter()
                .filter(|r| r.source_device_id == dev.id || r.target_device_id == dev.id)
                .map(|r| {
                    json!({
                        "name": r.name,
                        "description": r.description,
                        "rule_type": r.rule_type,
                        "curve_points": r.curve_points,
                        "operator": r.operator,
                        "threshold": r.threshold,
                        "hysteresis": r.hysteresis,
                        "action_value": r.action_value,
                        "reset_value": r.reset_value,
                        "schedule_start": r.schedule_start,
                        "schedule_end": r.schedule_end,
                        "schedule_days": r.schedule_days,
                    })
                })
                .collect();

            let has_telemetry = db.count_telemetry(&dev.id).unwrap_or(0) > 0;
            let derived_title = if req.title.trim().is_empty() {
                format!("{} ({} Components)", dev.name, dev.components.len())
            } else {
                req.title.trim().to_string()
            };
            let derived_summary = if req.summary.trim().is_empty() {
                if !dev.notes.trim().is_empty() {
                    dev.notes.clone()
                } else {
                    format!(
                        "Working {} build using: {}",
                        dev.board_type,
                        dev.components
                            .iter()
                            .map(|c| c.hardware_label.as_str())
                            .collect::<Vec<_>>()
                            .join(", ")
                    )
                }
            } else {
                req.summary.trim().to_string()
            };
            let derived_cat = if req.category.trim().is_empty() {
                "Community Builds".to_string()
            } else {
                req.category.trim().to_string()
            };

            let pl = json!({
                "device_blueprint": bp,
                "custom_parts": bundled_custom,
                "annotations": req.annotations,
                "automation_rules": sanitized_rules,
                "hardware_notes": req.hardware_notes.trim(),
                "verified_telemetry_logged": has_telemetry,
            });
            (
                derived_title,
                derived_summary,
                dev.board_type.clone(),
                derived_cat,
                req.tested_on_hardware || has_telemetry,
                pl,
            )
            }
        }
        "catalog_part" => {
            let mut item = if let Some(inline) = req.catalog_item {
                inline
            } else if let Some(ref cid) = req.catalog_item_id {
                let custom = state
                    .db
                    .lock()
                    .ok()
                    .and_then(|db| db.list_custom_catalog().ok())
                    .unwrap_or_default();
                let Some(found) = find_catalog_item(cid, &custom) else {
                    return Err((
                        StatusCode::NOT_FOUND,
                        Json(json!({ "error": format!("Catalog item '{}' not found", cid) })),
                    ));
                };
                found
            } else {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Provide catalog_item_id or catalog_item for catalog_part submission." })),
                ));
            };
            ensure_pin_guide(&mut item);
            if item.id.trim().is_empty() {
                item.id = format!("community_{}", slugify_id(&item.name));
            }
            let derived_title = if req.title.trim().is_empty() {
                item.name.clone()
            } else {
                req.title.trim().to_string()
            };
            let derived_summary = if req.summary.trim().is_empty() {
                item.description.clone()
            } else {
                req.summary.trim().to_string()
            };
            let derived_cat = if req.category.trim().is_empty() {
                item.category.clone()
            } else {
                req.category.trim().to_string()
            };
            let pl = json!({
                "item": item,
                "hardware_notes": req.hardware_notes.trim(),
            });
            (
                derived_title,
                derived_summary,
                "multi_board".to_string(),
                derived_cat,
                req.tested_on_hardware,
                pl,
            )
        }
        "board_profile" => {
            let Some(board_val) = req.board_profile else {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Provide board_profile JSON for board_profile submission." })),
                ));
            };
            let b_id = board_val
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("custom_board")
                .to_string();
            let b_name = board_val
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("Custom MCU Board")
                .to_string();
            let derived_title = if req.title.trim().is_empty() {
                b_name
            } else {
                req.title.trim().to_string()
            };
            let pl = json!({
                "board": board_val,
                "hardware_notes": req.hardware_notes.trim(),
            });
            (
                derived_title,
                req.summary.trim().to_string(),
                b_id,
                "MCU Boards".to_string(),
                req.tested_on_hardware,
                pl,
            )
        }
        _ => {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "submission_kind must be project, catalog_part, or board_profile" })),
            ));
        }
    };

    scrub_secrets_json(&mut payload);
    if !tested_hw {
        tested_hw = req.tested_on_hardware;
    }

    let issues = validate_submission_payload(&kind, &payload);
    let err_count = issues.iter().filter(|i| i.severity == "error").count();
    let warn_count = issues.iter().filter(|i| i.severity == "warning").count();

    let is_local_only = mode == "local_only";
    let fingerprint = compute_fingerprint(&kind, &payload);
    let now = Utc::now().to_rfc3339();
    let sub = CommunitySubmission {
        id: format!("csub_{}", &Uuid::new_v4().simple().to_string()[..10]),
        submission_kind: kind.clone(),
        title,
        summary,
        contributor,
        contributor_url: req
            .contributor_url
            .map(|u| u.trim().to_string())
            .filter(|u| u.starts_with("https://") || u.starts_with("http://")),
        board_type,
        category,
        tags: req
            .tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .take(12)
            .collect(),
        tested_on_hardware: tested_hw,
        status: if is_local_only {
            "local".to_string()
        } else {
            "pending".to_string()
        },
        reviewer_notes: String::new(),
        validation_errors: err_count,
        validation_warnings: warn_count,
        fingerprint: fingerprint.clone(),
        payload,
        source_instance_version: SERVER_VERSION.to_string(),
        created_at: now,
        reviewed_at: None,
    };

    let github_issue_url = build_github_issue_url(&sub);

    if mode == "preview" {
        return Ok(Json(json!({
            "preview": true,
            "valid": err_count == 0,
            "error_count": err_count,
            "warning_count": warn_count,
            "issues": issues,
            "submission": sub,
            "github_issue_url": github_issue_url,
            "hub_url": resolve_hub_url(&state),
        })));
    }

    if err_count > 0 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": format!("Cannot submit: {} validation error(s) must be resolved first.", err_count),
                "issues": issues,
            })),
        ));
    }

    // Store locally so the server keeps a private saved project or hub submission record
    let stored_sub = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if let Some(mut existing) = db
            .find_community_submission_by_fingerprint(&fingerprint)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        {
            // If previously saved locally only and now explicitly shared to the Community Hub, promote status to pending
            if !is_local_only && existing.status == "local" {
                let _ = db.update_community_submission_status(&existing.id, "pending");
                existing.status = "pending".to_string();
            }
            existing
        } else {
            db.insert_community_submission(&sub)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
            // Also promote validated custom_parts from Project Builder submissions into this server's local catalog immediately
            if sub.submission_kind == "project" {
                if let Some(arr) = sub.payload.get("custom_parts").and_then(|v| v.as_array()) {
                    for iv in arr {
                        if let Ok(mut item) = serde_json::from_value::<CatalogHardware>(iv.clone()) {
                            ensure_pin_guide(&mut item);
                            let _ = db.upsert_custom_catalog_item(&item);
                        }
                    }
                }
            }
            sub.clone()
        }
    };

    // Relay to central MCUHive Community Hub ONLY when mode != "local_only"
    let hub_url = resolve_hub_url(&state);
    let mut hub_relay = json!({
        "attempted": false,
        "ok": false,
        "hub_url": if is_local_only { String::new() } else { hub_url.clone() },
        "message": "Saved locally on this server only — not uploaded to the Community Hub.",
    });

    if !is_local_only && !hub_url.is_empty() {
        let intake_endpoint = format!("{}/api/community/intake", hub_url);
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .build();
        if let Ok(client) = client {
            let body = json!({
                "submission_kind": stored_sub.submission_kind,
                "title": stored_sub.title,
                "summary": stored_sub.summary,
                "contributor": stored_sub.contributor,
                "contributor_url": stored_sub.contributor_url,
                "board_type": stored_sub.board_type,
                "category": stored_sub.category,
                "tags": stored_sub.tags,
                "tested_on_hardware": stored_sub.tested_on_hardware,
                "payload": stored_sub.payload,
                "source_instance_version": stored_sub.source_instance_version,
            });
            match client.post(&intake_endpoint).json(&body).send().await {
                Ok(resp) => {
                    let status_code = resp.status().as_u16();
                    let ok = resp.status().is_success();
                    let resp_json: Value = resp.json().await.unwrap_or_else(|_| json!({}));
                    hub_relay = json!({
                        "attempted": true,
                        "ok": ok,
                        "status": status_code,
                        "hub_url": hub_url,
                        "remote_id": resp_json.get("id").cloned().unwrap_or(Value::Null),
                        "message": resp_json
                            .get("message")
                            .or_else(|| resp_json.get("error"))
                            .and_then(|v| v.as_str())
                            .unwrap_or(if ok {
                                "Submitted to central MCUHive Community Hub!"
                            } else {
                                "Central hub returned an error — saved locally and ready for 1-click GitHub fallback."
                            }),
                    });
                }
                Err(err) => {
                    hub_relay = json!({
                        "attempted": true,
                        "ok": false,
                        "hub_url": hub_url,
                        "message": format!("Central hub unreachable ({}) — saved locally! Use the 1-click GitHub submission button or download the JSON pack.", err),
                    });
                }
            }
        }
    }

    if is_local_only {
        state.record_audit(
            None,
            None,
            Some(&user.id),
            &user.display_name,
            "project",
            "save_local_project",
            &format!(
                "Saved local {} '{}' on this server (not uploaded to Community Hub)",
                stored_sub.submission_kind, stored_sub.title
            ),
            json!({ "submission_id": stored_sub.id, "local_only": true }),
        );
    } else {
        state.record_audit(
            None,
            None,
            Some(&user.id),
            &user.display_name,
            "community",
            "community_submit",
            &format!("Shared {} '{}' with MCUHive Community Hub", stored_sub.submission_kind, stored_sub.title),
            json!({ "submission_id": stored_sub.id, "hub_relay": hub_relay }),
        );
    }

    Ok(Json(json!({
        "ok": true,
        "local_only": is_local_only,
        "submission": stored_sub,
        "issues": issues,
        "hub_relay": hub_relay,
        "github_issue_url": github_issue_url,
    })))
}

/// Lists all projects saved locally on this MCUHive server (private local projects + locally approved builds)
/// so users can reload them in Project Builder or apply them directly to any adopted MCU.
pub async fn list_local_projects(
    State(state): State<Arc<AppState>>,
    AuthUser(_user): AuthUser,
    Query(query): Query<CommunityFeedQuery>,
) -> Result<Json<Vec<CommunitySubmission>>, (StatusCode, Json<Value>)> {
    let limit = query.limit.unwrap_or(150).clamp(1, 500);
    let q_lower = query
        .q
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let mut rows = db
        .list_local_projects(limit)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if let Some(ref q) = q_lower {
        rows.retain(|s| {
            let hay = format!(
                "{} {} {} {} {} {}",
                s.title,
                s.summary,
                s.contributor,
                s.board_type,
                s.category,
                s.tags.join(" ")
            )
            .to_lowercase();
            q.split_whitespace().all(|tok| hay.contains(tok))
        });
    }
    Ok(Json(rows))
}

/// Deletes a locally saved project (owners can delete any saved project; non-owners can delete local-only drafts).
pub async fn delete_local_project(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let Some(existing) = db
        .get_community_submission(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Saved project not found" }))));
    };
    if !user.is_owner && existing.status != "local" {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Only the server owner can delete shared/approved community items" })),
        ));
    }
    db.delete_community_submission(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(json!({ "ok": true })))
}

/// Owner moderation queue: lists all pending/approved/rejected submissions on this instance.
pub async fn list_community_submissions(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Query(query): Query<CommunityFeedQuery>,
) -> Result<Json<Vec<CommunitySubmission>>, (StatusCode, Json<Value>)> {
    let status_f = query
        .status
        .as_deref()
        .filter(|s| !s.is_empty() && *s != "all");
    let kind_f = query
        .kind
        .as_deref()
        .filter(|k| !k.is_empty() && *k != "all");
    let limit = query.limit.unwrap_or(150).clamp(1, 500);

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let rows = db
        .list_community_submissions(status_f, kind_f, limit)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(rows))
}

/// Owner moderation action: Approve & Publish (auto-promoting valid parts into local catalog) or Reject.
pub async fn review_community_submission(
    State(state): State<Arc<AppState>>,
    OwnerUser(owner): OwnerUser,
    Path(id): Path<String>,
    Json(req): Json<CommunityReviewRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if !matches!(req.status.as_str(), "approved" | "rejected" | "pending") {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "status must be approved, rejected, or pending" })),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let (updated, promoted_parts) = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let Some(sub) = db
            .get_community_submission(&id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        else {
            return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Submission not found" }))));
        };
        db.review_community_submission(&id, &req.status, req.reviewer_notes.trim(), &now)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

        let mut promoted = 0usize;
        if req.status == "approved" {
            if sub.submission_kind == "catalog_part" {
                if let Some(item_v) = sub.payload.get("item") {
                    if let Ok(mut item) = serde_json::from_value::<CatalogHardware>(item_v.clone()) {
                        ensure_pin_guide(&mut item);
                        item.source = "Community".to_string();
                        item.verification = if sub.tested_on_hardware {
                            "verified".to_string()
                        } else {
                            "schematic".to_string()
                        };
                        if db.upsert_custom_catalog_item(&item).is_ok() {
                            promoted += 1;
                        }
                    }
                }
            } else if sub.submission_kind == "project" {
                if let Some(arr) = sub.payload.get("custom_parts").and_then(|v| v.as_array()) {
                    for item_v in arr {
                        if let Ok(mut item) = serde_json::from_value::<CatalogHardware>(item_v.clone()) {
                            ensure_pin_guide(&mut item);
                            item.source = "Community".to_string();
                            if db.upsert_custom_catalog_item(&item).is_ok() {
                                promoted += 1;
                            }
                        }
                    }
                }
            }
        }
        let updated = db
            .get_community_submission(&id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            .unwrap_or(sub);
        (updated, promoted)
    };

    state.record_audit(
        None,
        None,
        Some(&owner.id),
        &owner.display_name,
        "community",
        "community_review",
        &format!("Marked community submission '{}' as {}", updated.title, updated.status),
        json!({ "submission_id": updated.id, "status": updated.status, "promoted_parts": promoted_parts }),
    );

    Ok(Json(json!({
        "ok": true,
        "submission": updated,
        "promoted_parts": promoted_parts,
    })))
}

pub async fn delete_community_submission(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let deleted = db
        .delete_community_submission(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !deleted {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "Submission not found" }))));
    }
    Ok(Json(json!({ "ok": true })))
}

/// Fetches approved community projects/parts/boards from the configured central hub and merges
/// them with locally approved community items (deduped by fingerprint).
pub async fn browse_remote_feed(
    State(state): State<Arc<AppState>>,
    AuthUser(_user): AuthUser,
    Query(query): Query<CommunityFeedQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let hub_url = resolve_hub_url(&state);
    let kind_f = query.kind.as_deref().filter(|k| !k.is_empty() && *k != "all");
    let q_lower = query.q.as_deref().map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());

    let local_items = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.list_community_submissions(Some("approved"), kind_f, 150)
            .unwrap_or_default()
    };

    let mut remote_ok = false;
    let mut remote_error: Option<String> = None;
    let mut remote_items: Vec<CommunitySubmission> = Vec::new();

    if !hub_url.is_empty() {
        let feed_url = format!("{}/api/community/feed?limit=200", hub_url);
        if let Ok(client) = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(8))
            .build()
        {
            match client.get(&feed_url).send().await {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(body) = resp.json::<Value>().await {
                        if let Some(arr) = body.get("items") {
                            if let Ok(parsed) = serde_json::from_value::<Vec<CommunitySubmission>>(arr.clone()) {
                                remote_items = parsed;
                                remote_ok = true;
                            }
                        }
                    }
                }
                Ok(resp) => {
                    remote_error = Some(format!("Hub returned HTTP {}", resp.status().as_u16()));
                }
                Err(e) => {
                    remote_error = Some(format!("Central hub offline/unreachable: {}", e));
                }
            }
        }
    }

    let mut seen_fp = HashSet::new();
    let mut merged: Vec<CommunitySubmission> = Vec::new();
    for item in remote_items.into_iter().chain(local_items.into_iter()) {
        if let Some(kf) = kind_f {
            if item.submission_kind != kf {
                continue;
            }
        }
        if !seen_fp.insert(item.fingerprint.clone()) {
            continue;
        }
        if let Some(ref q) = q_lower {
            let hay = format!(
                "{} {} {} {} {} {}",
                item.title,
                item.summary,
                item.contributor,
                item.board_type,
                item.category,
                item.tags.join(" ")
            )
            .to_lowercase();
            if !q.split_whitespace().all(|tok| hay.contains(tok)) {
                continue;
            }
        }
        merged.push(item);
    }

    Ok(Json(json!({
        "hub_url": hub_url,
        "remote_ok": remote_ok,
        "remote_error": remote_error,
        "count": merged.len(),
        "items": merged,
    })))
}

/// Owner one-click sync: fetches approved community catalog parts from the central hub
/// and imports valid entries into this server's local catalog.
pub async fn sync_from_hub(
    State(state): State<Arc<AppState>>,
    OwnerUser(owner): OwnerUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let hub_url = resolve_hub_url(&state);
    if hub_url.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "No central community hub URL configured." })),
        ));
    }

    let feed_url = format!("{}/api/community/feed?limit=500", hub_url);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let resp = client.get(&feed_url).send().await.map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Failed to reach {}: {}", feed_url, e) })),
        )
    })?;

    if !resp.status().is_success() {
        return Err((
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Central hub returned HTTP {}", resp.status().as_u16()) })),
        ));
    }

    let body: Value = resp
        .json()
        .await
        .map_err(|e| (StatusCode::BAD_GATEWAY, Json(json!({ "error": format!("Invalid hub JSON: {}", e) }))))?;
    let subs: Vec<CommunitySubmission> = body
        .get("items")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();

    let mut synced_parts = 0usize;
    let mut synced_submissions = 0usize;
    let mut skipped_invalid = 0usize;

    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

        for sub in subs {
            if db
                .find_community_submission_by_fingerprint(&sub.fingerprint)
                .ok()
                .flatten()
                .is_none()
            {
                let mut local_copy = sub.clone();
                local_copy.status = "approved".to_string();
                if db.insert_community_submission(&local_copy).is_ok() {
                    synced_submissions += 1;
                }
            }

            let mut candidate_items: Vec<CatalogHardware> = Vec::new();
            if sub.submission_kind == "catalog_part" {
                if let Some(iv) = sub.payload.get("item") {
                    if let Ok(it) = serde_json::from_value::<CatalogHardware>(iv.clone()) {
                        candidate_items.push(it);
                    }
                }
            } else if sub.submission_kind == "project" {
                if let Some(arr) = sub.payload.get("custom_parts").and_then(|v| v.as_array()) {
                    for iv in arr {
                        if let Ok(it) = serde_json::from_value::<CatalogHardware>(iv.clone()) {
                            candidate_items.push(it);
                        }
                    }
                }
            }

            for mut item in candidate_items {
                ensure_pin_guide(&mut item);
                let errs = validate_catalog_item(&item, 0)
                    .into_iter()
                    .filter(|i| i.severity == "error")
                    .count();
                if errs > 0 {
                    skipped_invalid += 1;
                    continue;
                }
                item.source = "Community".to_string();
                if db.upsert_custom_catalog_item(&item).is_ok() {
                    synced_parts += 1;
                }
            }
        }
    }

    state.record_audit(
        None,
        None,
        Some(&owner.id),
        &owner.display_name,
        "community",
        "community_sync",
        &format!("Synced {} community part(s) & {} build(s) from {}", synced_parts, synced_submissions, hub_url),
        json!({ "hub_url": hub_url, "synced_parts": synced_parts, "synced_submissions": synced_submissions, "skipped_invalid": skipped_invalid }),
    );

    Ok(Json(json!({
        "ok": true,
        "hub_url": hub_url,
        "synced_parts": synced_parts,
        "synced_submissions": synced_submissions,
        "skipped_invalid": skipped_invalid,
    })))
}

#[derive(Debug, Deserialize)]
pub struct ImportCommunityPartRequest {
    pub item: CatalogHardware,
}

/// Imports a single community CatalogHardware part into this server's local custom catalog.
pub async fn import_community_part(
    State(state): State<Arc<AppState>>,
    OwnerUser(owner): OwnerUser,
    Json(req): Json<ImportCommunityPartRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let mut item = req.item;
    ensure_pin_guide(&mut item);
    let issues = validate_catalog_item(&item, 0);
    let errs = issues.iter().filter(|i| i.severity == "error").count();
    if errs > 0 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Part failed electrical validation", "issues": issues })),
        ));
    }
    item.source = "Community".to_string();
    item.custom = true;

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    db.upsert_custom_catalog_item(&item)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    drop(db);

    state.record_audit(
        None,
        None,
        Some(&owner.id),
        &owner.display_name,
        "community",
        "import_community_part",
        &format!("Imported community part '{}'", item.name),
        json!({ "catalog_id": item.id }),
    );

    Ok(Json(json!({ "ok": true, "item": item })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_scrubber_removes_credentials_recursively() {
        let mut val = json!({
            "name": "Coffee Pot Controller",
            "wifi_ssid": "MyPrivateWifi",
            "wifi_password": "super-secret-password",
            "token": "deadbeef1234",
            "nested": {
                "auth_secret": "shh",
                "ip_address": "192.168.1.50",
                "server_ws_url": "wss://private.example.com/ws/device?token=abc",
                "safe_field": "PC817 + 220 Ohm"
            },
            "arr": [
                { "custom_token": "leak", "gpio": 14 }
            ]
        });
        scrub_secrets_json(&mut val);
        assert!(val.get("wifi_ssid").is_none());
        assert!(val.get("wifi_password").is_none());
        assert!(val.get("token").is_none());
        assert!(val["nested"].get("auth_secret").is_none());
        assert!(val["nested"].get("ip_address").is_none());
        assert!(val["nested"].get("server_ws_url").is_none());
        assert_eq!(val["nested"]["safe_field"], "PC817 + 220 Ohm");
        assert!(val["arr"][0].get("custom_token").is_none());
        assert_eq!(val["arr"][0]["gpio"], 14);
    }

    #[test]
    fn board_profiles_cover_pico_esp_arduino_and_linux_rpi() {
        let boards = crate::boards::all_board_profiles();
        assert!(boards.len() >= 30, "Expected >= 30 boards including Phase 10 standalone MCUs, got {}", boards.len());
        for id in [
            "pico_w",
            "pico_2_w",
            "esp32_devkit",
            "esp32_s3",
            "esp32_c3",
            "esp8266_d1mini",
            "arduino_uno_r4_wifi",
            "arduino_uno_r3",
            "arduino_mega_2560",
            "linux_rpi",
            "rp2040_zero",
            "xiao_rp2040",
            "attiny85",
            "attiny1616",
            "arduino_pro_micro",
            "stm32f103_bluepill",
            "stm32f411_blackpill",
            "ch32v003",
            "teensy_40",
            "xiao_nrf52840",
            "avr128db28",
            "pic16f18446",
            "msp430g2553",
            "stm8s103f3",
        ] {
            let b = crate::boards::get_board_profile(id);
            assert_eq!(b.id, id);
            assert!(!b.valid_gpios.is_empty());
        }
        let r4 = crate::boards::get_board_profile("arduino_uno_r4_wifi");
        assert_eq!(r4.logic_voltage_v, 5.0);
        assert_eq!(r4.gpio_max_ma, 8);
        let ch32 = crate::boards::get_board_profile("ch32v003");
        assert_eq!(ch32.adoption_mode, "standalone_flashable");
        assert!(ch32.five_volt_tolerant);
        let f411 = crate::boards::get_board_profile("stm32f411_blackpill");
        assert!(f411.flash_methods.iter().any(|m| m == "webusb_dfu"));
        assert!(!f411.five_volt_tolerant_pins.is_empty());
    }

    #[test]
    fn source_code_secret_scrubber_redacts_wifi_and_tokens() {
        let raw = "#define WIFI_SSID \"MyHomeNet\"\nconst char* WIFI_PASSWORD = \"TopSecret123\";\nconst uint8_t CMD_STATUS = 0xD7;\n";
        let scrubbed = scrub_source_code_secrets(raw);
        assert!(!scrubbed.contains("MyHomeNet"));
        assert!(!scrubbed.contains("TopSecret123"));
        assert!(scrubbed.contains("<REDACTED>"));
        assert!(scrubbed.contains("CMD_STATUS = 0xD7"));
    }

    #[test]
    fn local_only_projects_stay_private_and_loadable_while_hub_defaults_to_mcuhive_net() {
        assert_eq!(DEFAULT_COMMUNITY_HUB_URL, "https://mcuhive.net");
        let db = crate::db::Database::open(":memory:").expect("in-memory db");
        let now = Utc::now().to_rfc3339();
        let mk = |id: &str, status: &str, builder_origin: bool| CommunitySubmission {
            id: id.to_string(),
            submission_kind: "project".to_string(),
            title: format!("Project {}", id),
            summary: "Test build".to_string(),
            contributor: "Xy".to_string(),
            contributor_url: None,
            board_type: "pico_w".to_string(),
            category: "Community Builds".to_string(),
            tags: vec![],
            tested_on_hardware: true,
            status: status.to_string(),
            reviewer_notes: String::new(),
            validation_errors: 0,
            validation_warnings: 0,
            fingerprint: format!("fp_{}", id),
            payload: json!({
                "builder_origin": builder_origin,
                "device_blueprint": { "name": id, "board_type": "pico_w", "components": [] }
            }),
            source_instance_version: "0.6.0".to_string(),
            created_at: now.clone(),
            reviewed_at: None,
        };
        db.insert_community_submission(&mk("local1", "local", true)).unwrap();
        db.insert_community_submission(&mk("legacy_pending", "pending", true)).unwrap();
        db.insert_community_submission(&mk("remote_pending", "pending", false)).unwrap();

        let locals = db.list_local_projects(50).unwrap();
        let local_ids: Vec<&str> = locals.iter().map(|s| s.id.as_str()).collect();
        assert!(local_ids.contains(&"local1"), "new local_only project must be loadable");
        assert!(local_ids.contains(&"legacy_pending"), "previously saved builder project must be loadable");
        assert!(!local_ids.contains(&"remote_pending"), "unrelated remote pending submission should not clutter local projects");

        let public_approved = db.list_community_submissions(Some("approved"), Some("project"), 50).unwrap();
        assert!(public_approved.is_empty(), "local projects must never leak into public approved feed");

        let mod_pending = db.list_community_submissions(Some("pending"), Some("project"), 50).unwrap();
        assert!(!mod_pending.iter().any(|s| s.id == "local1"), "local_only project must not enter moderation pending queue");
    }
}
