use crate::auth::OwnerUser;
use crate::models::{
    CreateUserRequest, UpdateUserPermissionsRequest, UpdateUserRequest, User, UserWithPermissions,
};
use crate::security::hash_password;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

pub async fn list_users(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
) -> Result<Json<Vec<UserWithPermissions>>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let users = db
        .list_users()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let mut out = Vec::with_capacity(users.len());
    for u in users {
        let site_access = db
            .get_site_access_for_user(&u.id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        let device_overrides = db
            .get_device_overrides_for_user(&u.id)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
        out.push(UserWithPermissions {
            user: u,
            site_access,
            device_overrides,
        });
    }
    Ok(Json(out))
}

pub async fn create_user(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Json(req): Json<CreateUserRequest>,
) -> Result<(StatusCode, Json<UserWithPermissions>), (StatusCode, Json<Value>)> {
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

    let user = User {
        id: format!("usr-{}", &Uuid::new_v4().simple().to_string()[..10]),
        username,
        display_name,
        password_hash,
        is_owner: req.is_owner,
        disabled: false,
        theme_mode: "dark".to_string(),
        theme_accent: "blue".to_string(),
        created_at: Utc::now().to_rfc3339(),
    };

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if db
        .get_user_by_username(&user.username)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        .is_some()
    {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({ "error": "Username is already taken" })),
        ));
    }
    db.insert_user(&user)
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))))?;

    Ok((
        StatusCode::CREATED,
        Json(UserWithPermissions {
            user,
            site_access: Vec::new(),
            device_overrides: Vec::new(),
        }),
    ))
}

pub async fn update_user(
    State(state): State<Arc<AppState>>,
    OwnerUser(owner): OwnerUser,
    Path(id): Path<String>,
    Json(req): Json<UpdateUserRequest>,
) -> Result<Json<UserWithPermissions>, (StatusCode, Json<Value>)> {
    if id == owner.id {
        if req.disabled == Some(true) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "You cannot disable your own owner account" })),
            ));
        }
        if req.is_owner == Some(false) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "You cannot revoke your own owner status" })),
            ));
        }
    }

    let next_hash = match req.password {
        Some(ref pw) if !pw.is_empty() => {
            if pw.len() < 6 {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Password must be at least 6 characters" })),
                ));
            }
            Some(
                hash_password(pw)
                    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))))?,
            )
        }
        _ => None,
    };

    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let updated = db
        .update_user(
            &id,
            req.display_name.as_deref(),
            next_hash.as_deref(),
            req.is_owner,
            req.disabled,
        )
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !updated {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "User not found" }))));
    }

    if req.disabled == Some(true) {
        let _ = db.delete_sessions_for_user(&id);
    }

    let user = db
        .get_user(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({ "error": "User not found" }))))?;
    let site_access = db
        .get_site_access_for_user(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let device_overrides = db
        .get_device_overrides_for_user(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    Ok(Json(UserWithPermissions {
        user,
        site_access,
        device_overrides,
    }))
}

pub async fn delete_user(
    State(state): State<Arc<AppState>>,
    OwnerUser(owner): OwnerUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if id == owner.id {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "You cannot delete your own account" })),
        ));
    }
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let deleted = db
        .delete_user(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    if !deleted {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "User not found" }))));
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn set_user_permissions(
    State(state): State<Arc<AppState>>,
    OwnerUser(_owner): OwnerUser,
    Path(id): Path<String>,
    Json(req): Json<UpdateUserPermissionsRequest>,
) -> Result<Json<UserWithPermissions>, (StatusCode, Json<Value>)> {
    let db = state
        .db
        .lock()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let Some(user) = db
        .get_user(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?
    else {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "error": "User not found" }))));
    };

    db.set_user_permissions(&id, &req.site_access, &req.device_overrides)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    let site_access = db
        .get_site_access_for_user(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;
    let device_overrides = db
        .get_device_overrides_for_user(&id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    Ok(Json(UserWithPermissions {
        user,
        site_access,
        device_overrides,
    }))
}
