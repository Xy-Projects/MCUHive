use crate::auth::{
    clear_session_cookie, extract_session_token, lookup_user_from_headers, make_session_cookie,
    AuthUser,
};
use crate::models::{
    CreateApiKeyRequest, LoginRequest, PersonalApiKey, SetupOwnerRequest, UpdatePreferencesRequest,
    User,
};
use crate::security::{generate_token_hex, hash_api_key, hash_password, verify_password};
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::Utc;
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

const VALID_THEME_MODES: &[&str] = &["dark", "light", "hc-dark", "hc-light"];
const VALID_THEME_ACCENTS: &[&str] = &["red", "orange", "yellow", "green", "blue", "purple"];

pub async fn auth_status(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let initialized = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.count_users()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
            > 0
    };

    let user = lookup_user_from_headers(&state, &headers);
    let sites = match &user {
        Some(u) => state.list_sites_for_user(u).unwrap_or_default(),
        None => Vec::new(),
    };

    Ok(Json(json!({
        "initialized": initialized,
        "user": user,
        "sites": sites,
    })))
}

pub async fn setup_owner(
    State(state): State<Arc<AppState>>,
    Json(req): Json<SetupOwnerRequest>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let username = req.username.trim().to_string();
    let display_name = if req.display_name.trim().is_empty() {
        username.clone()
    } else {
        req.display_name.trim().to_string()
    };

    if username.len() < 2 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Username must be at least 2 characters" })),
        ));
    }
    if req.password.len() < 6 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Password must be at least 6 characters" })),
        ));
    }

    let password_hash = hash_password(&req.password)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?;
    let session_token = generate_token_hex(32);

    let user = User {
        id: format!("usr-{}", &Uuid::new_v4().simple().to_string()[..10]),
        username,
        display_name,
        password_hash,
        is_owner: true,
        disabled: false,
        theme_mode: "dark".to_string(),
        theme_accent: "blue".to_string(),
        created_at: Utc::now().to_rfc3339(),
    };

    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let existing = db
            .count_users()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        if existing > 0 {
            return Err((
                StatusCode::CONFLICT,
                Json(json!({ "error": "Owner account is already initialized. Please sign in." })),
            ));
        }
        db.insert_user(&user)
            .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))))?;
        db.create_session(&session_token, &user.id, 30)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    }

    let sites = state.list_sites_for_user(&user).unwrap_or_default();
    let mut headers = HeaderMap::new();
    headers.insert(
        header::SET_COOKIE,
        make_session_cookie(&session_token, 60 * 60 * 24 * 30),
    );

    Ok((
        StatusCode::CREATED,
        headers,
        Json(json!({
            "user": user,
            "sites": sites,
            "token": session_token,
        })),
    ))
}

pub async fn login(
    State(state): State<Arc<AppState>>,
    Json(req): Json<LoginRequest>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let user = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.get_user_by_username(req.username.trim())
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    };

    let Some(user) = user else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid username or password" })),
        ));
    };

    if user.disabled {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "This user account has been disabled by the server owner" })),
        ));
    }

    if !verify_password(&req.password, &user.password_hash) {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid username or password" })),
        ));
    }

    let session_token = generate_token_hex(32);
    {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        db.create_session(&session_token, &user.id, 30)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    }

    let sites = state.list_sites_for_user(&user).unwrap_or_default();
    let mut headers = HeaderMap::new();
    headers.insert(
        header::SET_COOKIE,
        make_session_cookie(&session_token, 60 * 60 * 24 * 30),
    );

    Ok((
        StatusCode::OK,
        headers,
        Json(json!({
            "user": user,
            "sites": sites,
            "token": session_token,
        })),
    ))
}

pub async fn logout(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if let Some(tok) = extract_session_token(&headers) {
        if let Ok(db) = state.db.lock() {
            let _ = db.delete_session(&tok);
        }
    }
    let mut out_headers = HeaderMap::new();
    out_headers.insert(header::SET_COOKIE, clear_session_cookie());
    (StatusCode::OK, out_headers, Json(json!({ "ok": true })))
}

pub async fn update_preferences(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Json(req): Json<UpdatePreferencesRequest>,
) -> Result<Json<User>, (StatusCode, Json<Value>)> {
    if let Some(ref mode) = req.theme_mode {
        if !VALID_THEME_MODES.contains(&mode.as_str()) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Invalid theme_mode (expected dark, light, hc-dark, or hc-light)" })),
            ));
        }
    }
    if let Some(ref accent) = req.theme_accent {
        if !VALID_THEME_ACCENTS.contains(&accent.as_str()) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Invalid theme_accent (expected red, orange, yellow, green, blue, or purple)" })),
            ));
        }
    }

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let updated = db
        .update_user_preferences(
            &user.id,
            req.theme_mode.as_deref(),
            req.theme_accent.as_deref(),
            req.display_name.as_deref(),
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "User not found" }))))?;

    Ok(Json(updated))
}

pub async fn list_api_keys(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
) -> Result<Json<Vec<PersonalApiKey>>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let keys = db
        .list_api_keys_for_user(&user.id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    Ok(Json(keys))
}

pub async fn create_api_key(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Json(req): Json<CreateApiKeyRequest>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let name = req.name.trim().to_string();
    if name.len() < 2 || name.len() > 80 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "API key name must be between 2 and 80 characters" })),
        ));
    }
    let raw_key = format!("mcuhive_ak_{}", generate_token_hex(24));
    let prefix = raw_key.chars().take(18).collect::<String>();
    let id = format!("key-{}", &Uuid::new_v4().simple().to_string()[..10]);
    let now = Utc::now().to_rfc3339();

    let key = {
        let db = state
            .db
            .lock()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let key_hash = hash_api_key(db.secret_key(), &raw_key);
        db.insert_api_key(&id, &user.id, &name, &prefix, &key_hash, &now)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    };

    state.record_audit(
        None,
        None,
        Some(&user.id),
        &user.display_name,
        "auth",
        "api_key_created",
        &format!("Created personal API key '{}'", name),
        json!({ "key_id": key.id, "prefix": key.key_prefix }),
    );

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "key": key,
            "plaintext_key": raw_key,
        })),
    ))
}

pub async fn delete_api_key(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let deleted = db
        .delete_api_key(&id, &user.id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !deleted {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "API key not found" }))));
    }
    Ok(Json(json!({ "ok": true })))
}
