use crate::models::User;
use crate::state::AppState;
use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, HeaderMap, HeaderValue, StatusCode},
    Json,
};
use serde_json::{json, Value};
use std::sync::Arc;

pub const SESSION_COOKIE: &str = "mcuhive_session";

pub fn extract_session_token(headers: &HeaderMap) -> Option<String> {
    if let Some(auth) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(tok) = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")) {
            let trimmed = tok.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(cookie_hdr) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
        for part in cookie_hdr.split(';') {
            let trimmed = part.trim();
            if let Some(val) = trimmed.strip_prefix(&format!("{}=", SESSION_COOKIE)) {
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

pub fn make_session_cookie(token: &str, max_age_secs: i64) -> HeaderValue {
    let val = format!(
        "{}={}; HttpOnly; SameSite=Lax; Path=/; Max-Age={}",
        SESSION_COOKIE, token, max_age_secs
    );
    HeaderValue::from_str(&val).unwrap_or_else(|_| HeaderValue::from_static(""))
}

pub fn clear_session_cookie() -> HeaderValue {
    HeaderValue::from_str(&format!(
        "{}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
        SESSION_COOKIE
    ))
    .unwrap_or_else(|_| HeaderValue::from_static(""))
}

pub fn lookup_user_from_headers(state: &Arc<AppState>, headers: &HeaderMap) -> Option<User> {
    let token = extract_session_token(headers)?;
    let db = state.db.lock().ok()?;
    if token.starts_with("mcuhive_ak_") {
        let kh = crate::security::hash_api_key(db.secret_key(), &token);
        let user = db.get_user_by_api_key_hash(&kh).ok().flatten()?;
        if user.disabled {
            return None;
        }
        return Some(user);
    }
    db.get_user_by_session(&token).ok().flatten()
}

pub struct AuthUser(pub User);

impl FromRequestParts<Arc<AppState>> for AuthUser {
    type Rejection = (StatusCode, Json<Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let Some(user) = lookup_user_from_headers(state, &parts.headers) else {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "Authentication required" })),
            ));
        };
        Ok(AuthUser(user))
    }
}

pub struct OwnerUser(pub User);

impl FromRequestParts<Arc<AppState>> for OwnerUser {
    type Rejection = (StatusCode, Json<Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let AuthUser(user) = AuthUser::from_request_parts(parts, state).await?;
        if !user.is_owner {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "Server owner privileges required" })),
            ));
        }
        Ok(OwnerUser(user))
    }
}
