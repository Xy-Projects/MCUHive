mod alerts;
mod auth;
mod automation;
mod boards;
mod calibration;
mod catalog;
mod db;
mod models;
mod protocol;
mod routes;
mod security;
mod state;
mod uf2;

use axum::{
    routing::{get, patch, post, put},
    Json, Router,
};
use serde_json::json;
use std::net::SocketAddr;
use std::path::PathBuf;
use tower_http::{
    cors::{Any, CorsLayer},
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};
use tracing::info;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "mcuhive_server=info,tower_http=info".into()),
        )
        .init();

    let db_path = std::env::var("MCUHIVE_DB").unwrap_or_else(|_| "mcuhive.db".to_string());
    let addr_str = std::env::var("MCUHIVE_ADDR").unwrap_or_else(|_| "0.0.0.0:8080".to_string());
    let web_dist = std::env::var("MCUHIVE_WEB_DIST").unwrap_or_else(|_| "../web/dist".to_string());

    let database = db::Database::open(&db_path).expect("Failed to open SQLite database");
    let app_state = state::AppState::new(database);
    alerts::spawn_offline_monitor(app_state.clone());
    automation::spawn_schedule_runner(app_state.clone());

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let api_router = Router::new()
        .route("/api/health", get(health))
        .route("/api/boards", get(boards::list_boards))
        // Authentication & user preferences
        .route("/api/auth/status", get(routes::auth::auth_status))
        .route("/api/auth/setup", post(routes::auth::setup_owner))
        .route("/api/auth/login", post(routes::auth::login))
        .route("/api/auth/logout", post(routes::auth::logout))
        .route("/api/auth/preferences", patch(routes::auth::update_preferences))
        .route(
            "/api/auth/api-keys",
            get(routes::auth::list_api_keys).post(routes::auth::create_api_key),
        )
        .route(
            "/api/auth/api-keys/{id}",
            axum::routing::delete(routes::auth::delete_api_key),
        )
        // Sites, Site Settings & Site Export/Import
        .route(
            "/api/sites",
            get(routes::sites::list_sites).post(routes::sites::create_site),
        )
        .route("/api/sites/import", post(routes::transfer::import_site))
        .route(
            "/api/sites/{id}",
            patch(routes::sites::update_site).delete(routes::sites::delete_site),
        )
        .route(
            "/api/sites/{id}/floorplan",
            patch(routes::sites::update_site_floorplan),
        )
        .route("/api/sites/{id}/export", get(routes::transfer::export_site))
        .route(
            "/api/sites/{id}/telemetry",
            get(routes::telemetry::get_site_telemetry),
        )
        .route(
            "/api/sites/{id}/groups",
            get(routes::groups::list_site_groups).post(routes::groups::create_site_group),
        )
        .route(
            "/api/groups/{id}",
            axum::routing::delete(routes::groups::delete_group),
        )
        .route(
            "/api/groups/{id}/action",
            post(routes::groups::run_bulk_group_action),
        )
        // Phase 5: Automation Rules, Alerts, Notification Channels & Audit Log
        .route(
            "/api/sites/{id}/rules",
            get(routes::automation::list_site_rules).post(routes::automation::create_site_rule),
        )
        .route(
            "/api/rules/{id}",
            put(routes::automation::update_rule).delete(routes::automation::delete_rule),
        )
        .route(
            "/api/automation/preview-curve",
            post(routes::automation::preview_curve),
        )
        .route(
            "/api/sites/{id}/alerts",
            get(routes::alerts::list_site_alerts),
        )
        .route(
            "/api/sites/{id}/alerts/ack-all",
            post(routes::alerts::ack_all_site_alerts),
        )
        .route(
            "/api/alerts/{id}/ack",
            post(routes::alerts::ack_alert),
        )
        .route(
            "/api/sites/{id}/alerts/rules",
            get(routes::alerts::list_alert_rules).post(routes::alerts::create_alert_rule),
        )
        .route(
            "/api/alerts/rules/{id}",
            axum::routing::delete(routes::alerts::delete_alert_rule),
        )
        .route(
            "/api/sites/{id}/alerts/channels",
            get(routes::alerts::list_channels).post(routes::alerts::create_channel),
        )
        .route(
            "/api/alerts/channels/{id}",
            axum::routing::delete(routes::alerts::delete_channel),
        )
        .route(
            "/api/alerts/channels/{id}/test",
            post(routes::alerts::test_channel),
        )
        .route(
            "/api/sites/{id}/audit",
            get(routes::audit::list_site_audit_logs),
        )
        // Owner User & Permission Administration
        .route(
            "/api/admin/users",
            get(routes::admin::list_users).post(routes::admin::create_user),
        )
        .route(
            "/api/admin/users/{id}",
            patch(routes::admin::update_user).delete(routes::admin::delete_user),
        )
        .route(
            "/api/admin/users/{id}/permissions",
            put(routes::admin::set_user_permissions),
        )
        // Devices & Hardware Components
        .route(
            "/api/devices",
            get(routes::devices::list_devices).post(routes::devices::create_device),
        )
        .route(
            "/api/devices/{id}",
            get(routes::devices::get_device)
                .patch(routes::devices::update_device)
                .delete(routes::devices::delete_device),
        )
        .route(
            "/api/devices/{id}/components",
            post(routes::devices::add_component),
        )
        .route(
            "/api/devices/{id}/components/{component_id}",
            put(routes::devices::update_component).delete(routes::devices::delete_component),
        )
        .route(
            "/api/devices/{id}/components/{component_id}/command",
            post(routes::devices::send_component_command),
        )
        // Device Export, Apply Blueprint, Edge Safety, Hardware Diagnostics (I2C Scan, Pin Test) & OTA Push
        .route("/api/devices/{id}/export", get(routes::transfer::export_device))
        .route(
            "/api/devices/{id}/apply-blueprint",
            post(routes::transfer::apply_blueprint_to_device),
        )
        .route("/api/devices/{id}/safety", patch(routes::devices::update_device_safety))
        .route("/api/devices/{id}/scan-i2c", post(routes::hw_tools::scan_i2c))
        .route("/api/devices/{id}/pin-test", post(routes::hw_tools::pin_test))
        .route("/api/devices/{id}/handshake-test", post(routes::hw_tools::test_handshake))
        .route("/api/devices/{id}/ota", post(routes::hw_tools::push_ota_update))
        .route("/api/firmware/info", get(routes::hw_tools::get_firmware_info))
        // Hardware Catalog (Built-in + 5,000+ Indexed Parts + Interfacing Recipes + Custom Packs), Calibration & Telemetry
        .route("/api/catalog", get(routes::catalog::list_catalog))
        .route("/api/catalog/recipes", get(routes::catalog::list_interfacing_recipes))
        .route("/api/catalog/template", get(routes::catalog::get_catalog_template))
        .route("/api/catalog/validate", post(routes::catalog::validate_catalog_pack))
        .route("/api/catalog/lookup", get(routes::catalog::lookup_catalog_batch))
        .route("/api/catalog/item/{id}", get(routes::catalog::get_catalog_item))
        .route(
            "/api/catalog/custom",
            post(routes::catalog::upsert_custom_item),
        )
        .route(
            "/api/catalog/custom/{id}",
            axum::routing::delete(routes::catalog::delete_custom_item),
        )
        .route(
            "/api/catalog/custom/export",
            get(routes::catalog::export_custom_pack),
        )
        .route(
            "/api/catalog/custom/import",
            post(routes::catalog::import_custom_pack),
        )
        .route(
            "/api/calibration/preview",
            post(routes::catalog::preview_calibration),
        )
        .route(
            "/api/catalog/{catalog_id}/recommend/{device_id}",
            get(routes::catalog::recommend_for_device),
        )
        // Local Saved Projects Library (private per-server projects & approved local builds)
        .route("/api/projects", get(routes::community::list_local_projects))
        .route(
            "/api/projects/{id}",
            axum::routing::delete(routes::community::delete_local_project),
        )
        // Phase 9: Community Crowdsourcing Hub (Self-Hosted Submission, Central Intake, Moderation & Sync)
        .route(
            "/api/community/config",
            get(routes::community::get_community_config)
                .patch(routes::community::update_community_config),
        )
        .route("/api/community/feed", get(routes::community::public_community_feed))
        .route("/api/community/intake", post(routes::community::public_community_intake))
        .route("/api/community/submit", post(routes::community::submit_community))
        .route("/api/community/remote-feed", get(routes::community::browse_remote_feed))
        .route("/api/community/sync", post(routes::community::sync_from_hub))
        .route("/api/community/import-part", post(routes::community::import_community_part))
        .route(
            "/api/community/submissions",
            get(routes::community::list_community_submissions),
        )
        .route(
            "/api/community/submissions/{id}/review",
            post(routes::community::review_community_submission),
        )
        .route(
            "/api/community/submissions/{id}",
            axum::routing::delete(routes::community::delete_community_submission),
        )
        .route(
            "/api/telemetry/{device_id}",
            get(routes::telemetry::get_device_telemetry),
        )
        .route(
            "/api/telemetry/{device_id}/export",
            get(routes::telemetry::export_device_telemetry),
        )
        .route(
            "/api/admin/telemetry/retention",
            get(routes::telemetry::get_retention_policy).post(routes::telemetry::prune_telemetry),
        )
        .route(
            "/api/provision/prepare",
            post(routes::provision::prepare_provision),
        )
        .route("/api/provision/local-usb", get(routes::provision::list_local_usb))
        .route("/api/provision/uf2", post(routes::provision::build_uf2_download))
        .route("/api/demo/bootstrap", post(routes::provision::bootstrap_demo))
        // WebSockets
        .route("/ws/device", get(routes::ws::device_ws_handler))
        .route("/ws/ui", get(routes::ws::ui_ws_handler))
        .with_state(app_state);

    let dist_path = PathBuf::from(&web_dist);
    let app = if dist_path.exists() {
        info!("Serving built web frontend from {}", dist_path.display());
        let index_file = dist_path.join("index.html");
        api_router.fallback_service(
            ServeDir::new(dist_path).not_found_service(ServeFile::new(index_file)),
        )
    } else {
        api_router
    }
    .layer(cors)
    .layer(TraceLayer::new_for_http());

    let addr: SocketAddr = addr_str.parse().expect("Invalid MCUHIVE_ADDR");
    info!("MCUHive hub listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app).await.expect("Server error");
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({
        "status": "ok",
        "service": "mcuhive-server",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}
