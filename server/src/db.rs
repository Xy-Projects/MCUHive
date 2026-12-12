use crate::models::{
    AlertEvent, AlertRule, AuditLogEntry, AutomationRule, CatalogHardware, CommunitySubmission,
    ComponentConfig, ComponentFallback, ComponentKind, ComponentState, Device, DeviceComponent,
    DeviceDiagnostics, DeviceGroup, DevicePermissionOverride, DeviceSafetyConfig,
    EffectivePermissions, InlineComponent, MapZone, NotificationChannel, PersonalApiKey,
    PinBinding, Site, SiteAccessGrant, TelemetryPoint, User,
};
use crate::security::{decode_key_b64, encode_key_b64, generate_secret_key};
use chrono::{Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::path::Path;

pub struct Database {
    conn: Connection,
    secret_key: [u8; 32],
}

impl Database {
    pub fn open<P: AsRef<Path>>(path: P) -> Result<Self, rusqlite::Error> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS server_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sites (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                default_wifi_ssid TEXT NOT NULL DEFAULT '',
                default_wifi_password_enc TEXT NOT NULL DEFAULT '',
                server_ws_url TEXT NOT NULL DEFAULT 'ws://192.168.1.100:8080/ws/device',
                timezone TEXT NOT NULL DEFAULT 'America/New_York',
                telemetry_interval_ms INTEGER NOT NULL DEFAULT 2000,
                floorplan_data_url TEXT NOT NULL DEFAULT '',
                zones_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS custom_catalog (
                id TEXT PRIMARY KEY,
                item_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS device_groups (
                id TEXT PRIMARY KEY,
                site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                device_ids_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                is_owner INTEGER NOT NULL DEFAULT 0,
                disabled INTEGER NOT NULL DEFAULT 0,
                theme_mode TEXT NOT NULL DEFAULT 'dark',
                theme_accent TEXT NOT NULL DEFAULT 'blue',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS site_access (
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
                can_view INTEGER NOT NULL DEFAULT 1,
                can_control INTEGER NOT NULL DEFAULT 0,
                can_configure INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, site_id)
            );

            CREATE TABLE IF NOT EXISTS devices (
                id TEXT PRIMARY KEY,
                site_id TEXT NOT NULL DEFAULT 'site-home' REFERENCES sites(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                board_type TEXT NOT NULL DEFAULT 'pico_w',
                token TEXT NOT NULL,
                last_seen TEXT,
                ip_address TEXT,
                rssi INTEGER,
                firmware_version TEXT,
                map_x REAL NOT NULL DEFAULT 50.0,
                map_y REAL NOT NULL DEFAULT 50.0,
                room TEXT NOT NULL DEFAULT 'Unassigned',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS device_permissions (
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                can_view INTEGER NOT NULL DEFAULT 1,
                can_control INTEGER NOT NULL DEFAULT 0,
                can_configure INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, device_id)
            );

            CREATE TABLE IF NOT EXISTS components (
                id TEXT PRIMARY KEY,
                device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                catalog_id TEXT,
                name TEXT NOT NULL,
                hardware_label TEXT NOT NULL,
                kind TEXT NOT NULL,
                pins_json TEXT NOT NULL,
                config_json TEXT NOT NULL,
                state_json TEXT NOT NULL,
                inline_components_json TEXT NOT NULL DEFAULT '[]',
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS telemetry (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                component_id TEXT NOT NULL REFERENCES components(id) ON DELETE CASCADE,
                metric TEXT NOT NULL,
                value REAL NOT NULL,
                unit TEXT NOT NULL,
                timestamp TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_telemetry_lookup
                ON telemetry (device_id, component_id, timestamp);
            ",
        )?;

        // Ensure default Home site exists before running legacy migration
        let site_count: i64 = conn.query_row("SELECT COUNT(*) FROM sites", [], |r| r.get(0))?;
        if site_count == 0 {
            let now = Utc::now().to_rfc3339();
            conn.execute(
                "INSERT INTO sites (id, name, description, default_wifi_ssid, default_wifi_password_enc, server_ws_url, timezone, telemetry_interval_ms, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    "site-home",
                    "Home",
                    "Primary residence Raspberry Pi Pico fleet",
                    "",
                    "",
                    "ws://192.168.1.100:8080/ws/device",
                    "America/New_York",
                    2000u32,
                    now,
                ],
            )?;
        }

        // Migrate legacy Phase 1 `devices` table if `site_id` column is missing
        let has_site_col: bool = {
            let mut stmt = conn.prepare("PRAGMA table_info(devices)")?;
            let cols: Vec<String> = stmt
                .query_map([], |row| row.get::<_, String>(1))?
                .filter_map(Result::ok)
                .collect();
            cols.iter().any(|c| c == "site_id")
        };
        if !has_site_col {
            conn.execute(
                "ALTER TABLE devices ADD COLUMN site_id TEXT NOT NULL DEFAULT 'site-home'",
                [],
            )?;
        }

        // Migrate Phase 2/3 `sites` table if `floorplan_data_url` or `zones_json` is missing
        let site_cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(sites)")?;
            stmt.query_map([], |row| row.get::<_, String>(1))?
                .filter_map(Result::ok)
                .collect()
        };
        if !site_cols.iter().any(|c| c == "floorplan_data_url") {
            conn.execute(
                "ALTER TABLE sites ADD COLUMN floorplan_data_url TEXT NOT NULL DEFAULT ''",
                [],
            )?;
        }
        if !site_cols.iter().any(|c| c == "zones_json") {
            conn.execute(
                "ALTER TABLE sites ADD COLUMN zones_json TEXT NOT NULL DEFAULT '[]'",
                [],
            )?;
        }

        // Migrate Phase 5 `devices` safety & watchdog diagnostic columns
        let dev_cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(devices)")?;
            stmt.query_map([], |row| row.get::<_, String>(1))?
                .filter_map(Result::ok)
                .collect()
        };
        let dev_migrations = [
            ("safety_json", "TEXT NOT NULL DEFAULT '{}'"),
            ("uptime_s", "INTEGER"),
            ("boot_count", "INTEGER NOT NULL DEFAULT 0"),
            ("reset_reason", "TEXT"),
            ("last_reboot_at", "TEXT"),
            ("free_mem_bytes", "INTEGER"),
            ("failsafe_active", "INTEGER NOT NULL DEFAULT 0"),
            ("telemetry_interval_ms", "INTEGER"),
        ];
        for (col, col_def) in dev_migrations {
            if !dev_cols.iter().any(|c| c == col) {
                conn.execute(
                    &format!("ALTER TABLE devices ADD COLUMN {} {}", col, col_def),
                    [],
                )?;
            }
        }

        // Migrate `components` table to add `inline_components_json`
        let comp_cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(components)")?;
            stmt.query_map([], |row| row.get::<_, String>(1))?
                .filter_map(Result::ok)
                .collect()
        };
        if !comp_cols.iter().any(|c| c == "inline_components_json") {
            conn.execute(
                "ALTER TABLE components ADD COLUMN inline_components_json TEXT NOT NULL DEFAULT '[]'",
                [],
            )?;
        }

        // Phase 5 tables: Automation Rules, Notification Channels, Alert Rules, Alert Events, Audit Logs
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS automation_rules (
                id TEXT PRIMARY KEY,
                site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 1,
                rule_type TEXT NOT NULL DEFAULT 'curve',
                source_device_id TEXT NOT NULL,
                source_component_id TEXT NOT NULL,
                target_device_id TEXT NOT NULL,
                target_component_id TEXT NOT NULL,
                curve_points_json TEXT NOT NULL DEFAULT '[]',
                operator TEXT NOT NULL DEFAULT 'gt',
                threshold REAL NOT NULL DEFAULT 0.0,
                hysteresis REAL NOT NULL DEFAULT 1.5,
                action_value REAL NOT NULL DEFAULT 100.0,
                reset_value REAL,
                min_delta REAL NOT NULL DEFAULT 1.0,
                cooldown_s INTEGER NOT NULL DEFAULT 5,
                last_triggered_at TEXT,
                last_output_value REAL,
                trigger_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS notification_channels (
                id TEXT PRIMARY KEY,
                site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                channel_type TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                target_url TEXT NOT NULL,
                auth_secret_enc TEXT NOT NULL DEFAULT '',
                email_to TEXT,
                email_from TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS alert_rules (
                id TEXT PRIMARY KEY,
                site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                condition_type TEXT NOT NULL,
                device_id TEXT,
                component_id TEXT,
                threshold REAL,
                severity TEXT NOT NULL DEFAULT 'warning',
                cooldown_s INTEGER NOT NULL DEFAULT 300,
                last_fired_at TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS alert_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
                rule_id TEXT,
                device_id TEXT,
                severity TEXT NOT NULL DEFAULT 'warning',
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                acknowledged INTEGER NOT NULL DEFAULT 0,
                acknowledged_by TEXT,
                acknowledged_at TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_alert_events_site_time
                ON alert_events(site_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                site_id TEXT,
                device_id TEXT,
                actor_user_id TEXT,
                actor_name TEXT NOT NULL,
                category TEXT NOT NULL,
                action TEXT NOT NULL,
                summary TEXT NOT NULL,
                details_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_audit_logs_site_time
                ON audit_logs(site_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS community_submissions (
                id TEXT PRIMARY KEY,
                submission_kind TEXT NOT NULL,
                title TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                contributor TEXT NOT NULL DEFAULT 'Anonymous Maker',
                contributor_url TEXT,
                board_type TEXT NOT NULL DEFAULT 'pico_w',
                category TEXT NOT NULL DEFAULT 'Community',
                tags_json TEXT NOT NULL DEFAULT '[]',
                tested_on_hardware INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'pending',
                reviewer_notes TEXT NOT NULL DEFAULT '',
                validation_errors INTEGER NOT NULL DEFAULT 0,
                validation_warnings INTEGER NOT NULL DEFAULT 0,
                fingerprint TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                source_instance_version TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                reviewed_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_community_status_time
                ON community_submissions(status, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_community_fp
                ON community_submissions(fingerprint);

            CREATE TABLE IF NOT EXISTS api_keys (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                key_prefix TEXT NOT NULL,
                key_hash TEXT NOT NULL UNIQUE,
                last_used_at TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_api_keys_user
                ON api_keys(user_id);
            ",
        )?;

        // Phase 7 migrations: Scheduled Daily Timers & Cycle-Complete Alerts
        let auto_cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(automation_rules)")?;
            stmt.query_map([], |row| row.get::<_, String>(1))?
                .filter_map(Result::ok)
                .collect()
        };
        for (col, def) in [
            ("schedule_start", "TEXT"),
            ("schedule_end", "TEXT"),
            ("schedule_days_json", "TEXT NOT NULL DEFAULT '[]'"),
        ] {
            if !auto_cols.iter().any(|c| c == col) {
                conn.execute(
                    &format!("ALTER TABLE automation_rules ADD COLUMN {} {}", col, def),
                    [],
                )?;
            }
        }

        let alert_cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(alert_rules)")?;
            stmt.query_map([], |row| row.get::<_, String>(1))?
                .filter_map(Result::ok)
                .collect()
        };
        for (col, def) in [
            ("active_threshold", "REAL"),
            ("min_active_s", "INTEGER NOT NULL DEFAULT 30"),
        ] {
            if !alert_cols.iter().any(|c| c == col) {
                conn.execute(
                    &format!("ALTER TABLE alert_rules ADD COLUMN {} {}", col, def),
                    [],
                )?;
            }
        }

        // Load or create 32-byte encryption key for site Wi-Fi passwords at rest
        let secret_key = if let Ok(env_k) = std::env::var("MCUHIVE_SECRET_KEY") {
            decode_key_b64(&env_k).unwrap_or_else(generate_secret_key)
        } else {
            let existing: Option<String> = conn
                .query_row(
                    "SELECT value FROM server_meta WHERE key = 'secret_key'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(k) = existing.and_then(|s| decode_key_b64(&s)) {
                k
            } else {
                let k = generate_secret_key();
                conn.execute(
                    "INSERT OR REPLACE INTO server_meta (key, value) VALUES ('secret_key', ?1)",
                    params![encode_key_b64(&k)],
                )?;
                k
            }
        };

        Ok(Self { conn, secret_key })
    }

    pub fn secret_key(&self) -> &[u8; 32] {
        &self.secret_key
    }

    // ======================== SITES ========================

    pub fn list_sites(&self) -> Result<Vec<Site>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, description, default_wifi_ssid, default_wifi_password_enc,
                    server_ws_url, timezone, telemetry_interval_ms, floorplan_data_url, zones_json, created_at
             FROM sites ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let pw_enc: String = row.get(4)?;
            let zones_s: String = row.get(9)?;
            let zones: Vec<MapZone> = serde_json::from_str(&zones_s).unwrap_or_default();
            Ok(Site {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                default_wifi_ssid: row.get(3)?,
                has_wifi_password: !pw_enc.is_empty(),
                default_wifi_password_enc: pw_enc,
                server_ws_url: row.get(5)?,
                timezone: row.get(6)?,
                telemetry_interval_ms: row.get::<_, i64>(7)? as u32,
                floorplan_data_url: row.get(8)?,
                zones,
                created_at: row.get(10)?,
                permissions: EffectivePermissions::default(),
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_site(&self, id: &str) -> Result<Option<Site>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, description, default_wifi_ssid, default_wifi_password_enc,
                    server_ws_url, timezone, telemetry_interval_ms, floorplan_data_url, zones_json, created_at
             FROM sites WHERE id = ?1",
        )?;
        stmt.query_row(params![id], |row| {
            let pw_enc: String = row.get(4)?;
            let zones_s: String = row.get(9)?;
            let zones: Vec<MapZone> = serde_json::from_str(&zones_s).unwrap_or_default();
            Ok(Site {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                default_wifi_ssid: row.get(3)?,
                has_wifi_password: !pw_enc.is_empty(),
                default_wifi_password_enc: pw_enc,
                server_ws_url: row.get(5)?,
                timezone: row.get(6)?,
                telemetry_interval_ms: row.get::<_, i64>(7)? as u32,
                floorplan_data_url: row.get(8)?,
                zones,
                created_at: row.get(10)?,
                permissions: EffectivePermissions::default(),
            })
        })
        .optional()
    }

    pub fn insert_site(&self, site: &Site) -> Result<(), rusqlite::Error> {
        let zones_s = serde_json::to_string(&site.zones).unwrap_or_else(|_| "[]".to_string());
        self.conn.execute(
            "INSERT INTO sites (
                id, name, description, default_wifi_ssid, default_wifi_password_enc,
                server_ws_url, timezone, telemetry_interval_ms, floorplan_data_url, zones_json, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                site.id,
                site.name,
                site.description,
                site.default_wifi_ssid,
                site.default_wifi_password_enc,
                site.server_ws_url,
                site.timezone,
                site.telemetry_interval_ms as i64,
                site.floorplan_data_url,
                zones_s,
                site.created_at,
            ],
        )?;
        Ok(())
    }

    pub fn update_site(
        &self,
        id: &str,
        name: &str,
        description: &str,
        default_wifi_ssid: &str,
        default_wifi_password_enc: &str,
        server_ws_url: &str,
        timezone: &str,
        telemetry_interval_ms: u32,
    ) -> Result<bool, rusqlite::Error> {
        let rows = self.conn.execute(
            "UPDATE sites
             SET name = ?2, description = ?3, default_wifi_ssid = ?4,
                 default_wifi_password_enc = ?5, server_ws_url = ?6,
                 timezone = ?7, telemetry_interval_ms = ?8
             WHERE id = ?1",
            params![
                id,
                name,
                description,
                default_wifi_ssid,
                default_wifi_password_enc,
                server_ws_url,
                timezone,
                telemetry_interval_ms as i64,
            ],
        )?;
        Ok(rows > 0)
    }

    pub fn update_site_floorplan(
        &self,
        id: &str,
        floorplan_data_url: Option<&str>,
        zones: Option<&[MapZone]>,
    ) -> Result<bool, rusqlite::Error> {
        let Some(existing) = self.get_site(id)? else {
            return Ok(false);
        };
        let next_fp = floorplan_data_url.unwrap_or(&existing.floorplan_data_url);
        let next_zones_s = match zones {
            Some(z) => serde_json::to_string(z).unwrap_or_else(|_| "[]".to_string()),
            None => serde_json::to_string(&existing.zones).unwrap_or_else(|_| "[]".to_string()),
        };
        let rows = self.conn.execute(
            "UPDATE sites SET floorplan_data_url = ?2, zones_json = ?3 WHERE id = ?1",
            params![id, next_fp, next_zones_s],
        )?;
        Ok(rows > 0)
    }

    // ======================== CUSTOM CATALOG & DEVICE GROUPS ========================

    pub fn list_custom_catalog(&self) -> Result<Vec<CatalogHardware>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT item_json FROM custom_catalog ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut out = Vec::new();
        for r in rows {
            if let Ok(mut item) = serde_json::from_str::<CatalogHardware>(&r?) {
                item.custom = true;
                out.push(item);
            }
        }
        Ok(out)
    }

    pub fn upsert_custom_catalog_item(&self, item: &CatalogHardware) -> Result<(), rusqlite::Error> {
        let mut copy = item.clone();
        copy.custom = true;
        let json_s = serde_json::to_string(&copy).unwrap_or_else(|_| "{}".to_string());
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO custom_catalog (id, item_json, created_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET item_json = excluded.item_json",
            params![copy.id, json_s, now],
        )?;
        Ok(())
    }

    pub fn delete_custom_catalog_item(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM custom_catalog WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn list_device_groups(&self, site_id: &str) -> Result<Vec<DeviceGroup>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, description, device_ids_json, created_at
             FROM device_groups WHERE site_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![site_id], |row| {
            let ids_s: String = row.get(4)?;
            let device_ids: Vec<String> = serde_json::from_str(&ids_s).unwrap_or_default();
            Ok(DeviceGroup {
                id: row.get(0)?,
                site_id: row.get(1)?,
                name: row.get(2)?,
                description: row.get(3)?,
                device_ids,
                created_at: row.get(5)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_device_group(&self, id: &str) -> Result<Option<DeviceGroup>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, description, device_ids_json, created_at
             FROM device_groups WHERE id = ?1",
        )?;
        stmt.query_row(params![id], |row| {
            let ids_s: String = row.get(4)?;
            let device_ids: Vec<String> = serde_json::from_str(&ids_s).unwrap_or_default();
            Ok(DeviceGroup {
                id: row.get(0)?,
                site_id: row.get(1)?,
                name: row.get(2)?,
                description: row.get(3)?,
                device_ids,
                created_at: row.get(5)?,
            })
        })
        .optional()
    }

    pub fn upsert_device_group(&self, group: &DeviceGroup) -> Result<(), rusqlite::Error> {
        let ids_s = serde_json::to_string(&group.device_ids).unwrap_or_else(|_| "[]".to_string());
        self.conn.execute(
            "INSERT INTO device_groups (id, site_id, name, description, device_ids_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                device_ids_json = excluded.device_ids_json",
            params![
                group.id,
                group.site_id,
                group.name,
                group.description,
                ids_s,
                group.created_at,
            ],
        )?;
        Ok(())
    }

    pub fn delete_device_group(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM device_groups WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn get_retention_days(&self) -> i64 {
        self.conn
            .query_row(
                "SELECT value FROM server_meta WHERE key = 'telemetry_retention_days'",
                [],
                |r| r.get::<_, String>(0),
            )
            .ok()
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(30)
    }

    pub fn set_retention_days(&self, days: i64) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "INSERT OR REPLACE INTO server_meta (key, value) VALUES ('telemetry_retention_days', ?1)",
            params![days.clamp(1, 3650).to_string()],
        )?;
        Ok(())
    }

    pub fn prune_telemetry_older_than(&self, cutoff_iso: &str) -> Result<usize, rusqlite::Error> {
        self.conn.execute(
            "DELETE FROM telemetry WHERE timestamp < ?1",
            params![cutoff_iso],
        )
    }

    pub fn delete_site(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM sites WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    // ======================== USERS & SESSIONS ========================

    pub fn count_users(&self) -> Result<i64, rusqlite::Error> {
        self.conn.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
    }

    pub fn list_users(&self) -> Result<Vec<User>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, username, display_name, password_hash, is_owner, disabled,
                    theme_mode, theme_accent, created_at
             FROM users ORDER BY is_owner DESC, created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(User {
                id: row.get(0)?,
                username: row.get(1)?,
                display_name: row.get(2)?,
                password_hash: row.get(3)?,
                is_owner: row.get::<_, i64>(4)? != 0,
                disabled: row.get::<_, i64>(5)? != 0,
                theme_mode: row.get(6)?,
                theme_accent: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_user(&self, id: &str) -> Result<Option<User>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, username, display_name, password_hash, is_owner, disabled,
                    theme_mode, theme_accent, created_at
             FROM users WHERE id = ?1",
        )?;
        stmt.query_row(params![id], |row| {
            Ok(User {
                id: row.get(0)?,
                username: row.get(1)?,
                display_name: row.get(2)?,
                password_hash: row.get(3)?,
                is_owner: row.get::<_, i64>(4)? != 0,
                disabled: row.get::<_, i64>(5)? != 0,
                theme_mode: row.get(6)?,
                theme_accent: row.get(7)?,
                created_at: row.get(8)?,
            })
        })
        .optional()
    }

    pub fn get_user_by_username(&self, username: &str) -> Result<Option<User>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, username, display_name, password_hash, is_owner, disabled,
                    theme_mode, theme_accent, created_at
             FROM users WHERE username = ?1 COLLATE NOCASE",
        )?;
        stmt.query_row(params![username], |row| {
            Ok(User {
                id: row.get(0)?,
                username: row.get(1)?,
                display_name: row.get(2)?,
                password_hash: row.get(3)?,
                is_owner: row.get::<_, i64>(4)? != 0,
                disabled: row.get::<_, i64>(5)? != 0,
                theme_mode: row.get(6)?,
                theme_accent: row.get(7)?,
                created_at: row.get(8)?,
            })
        })
        .optional()
    }

    pub fn insert_user(&self, user: &User) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "INSERT INTO users (
                id, username, display_name, password_hash, is_owner, disabled,
                theme_mode, theme_accent, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                user.id,
                user.username,
                user.display_name,
                user.password_hash,
                if user.is_owner { 1 } else { 0 },
                if user.disabled { 1 } else { 0 },
                user.theme_mode,
                user.theme_accent,
                user.created_at,
            ],
        )?;
        Ok(())
    }

    pub fn update_user(
        &self,
        id: &str,
        display_name: Option<&str>,
        password_hash: Option<&str>,
        is_owner: Option<bool>,
        disabled: Option<bool>,
    ) -> Result<bool, rusqlite::Error> {
        let Some(existing) = self.get_user(id)? else {
            return Ok(false);
        };
        let rows = self.conn.execute(
            "UPDATE users
             SET display_name = ?2, password_hash = ?3, is_owner = ?4, disabled = ?5
             WHERE id = ?1",
            params![
                id,
                display_name.unwrap_or(&existing.display_name),
                password_hash.unwrap_or(&existing.password_hash),
                if is_owner.unwrap_or(existing.is_owner) { 1 } else { 0 },
                if disabled.unwrap_or(existing.disabled) { 1 } else { 0 },
            ],
        )?;
        Ok(rows > 0)
    }

    pub fn update_user_preferences(
        &self,
        id: &str,
        theme_mode: Option<&str>,
        theme_accent: Option<&str>,
        display_name: Option<&str>,
    ) -> Result<Option<User>, rusqlite::Error> {
        let Some(existing) = self.get_user(id)? else {
            return Ok(None);
        };
        self.conn.execute(
            "UPDATE users SET theme_mode = ?2, theme_accent = ?3, display_name = ?4 WHERE id = ?1",
            params![
                id,
                theme_mode.unwrap_or(&existing.theme_mode),
                theme_accent.unwrap_or(&existing.theme_accent),
                display_name.unwrap_or(&existing.display_name),
            ],
        )?;
        self.get_user(id)
    }

    pub fn delete_user(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM users WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn create_session(&self, token: &str, user_id: &str, days: i64) -> Result<(), rusqlite::Error> {
        let now = Utc::now();
        let expires = (now + Duration::days(days)).to_rfc3339();
        self.conn.execute(
            "INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![token, user_id, expires, now.to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn get_user_by_session(&self, token: &str) -> Result<Option<User>, rusqlite::Error> {
        let now_iso = Utc::now().to_rfc3339();
        let user_id: Option<String> = self
            .conn
            .query_row(
                "SELECT user_id FROM sessions WHERE token = ?1 AND expires_at > ?2",
                params![token, now_iso],
                |r| r.get(0),
            )
            .optional()?;
        match user_id {
            Some(uid) => match self.get_user(&uid)? {
                Some(u) if !u.disabled => Ok(Some(u)),
                _ => Ok(None),
            },
            None => Ok(None),
        }
    }

    pub fn delete_session(&self, token: &str) -> Result<(), rusqlite::Error> {
        self.conn
            .execute("DELETE FROM sessions WHERE token = ?1", params![token])?;
        Ok(())
    }

    pub fn delete_sessions_for_user(&self, user_id: &str) -> Result<(), rusqlite::Error> {
        self.conn
            .execute("DELETE FROM sessions WHERE user_id = ?1", params![user_id])?;
        Ok(())
    }

    // ======================== RBAC PERMISSIONS ========================

    pub fn get_site_access_for_user(
        &self,
        user_id: &str,
    ) -> Result<Vec<SiteAccessGrant>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT site_id, can_view, can_control, can_configure
             FROM site_access WHERE user_id = ?1",
        )?;
        let rows = stmt.query_map(params![user_id], |row| {
            Ok(SiteAccessGrant {
                site_id: row.get(0)?,
                can_view: row.get::<_, i64>(1)? != 0,
                can_control: row.get::<_, i64>(2)? != 0,
                can_configure: row.get::<_, i64>(3)? != 0,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_device_overrides_for_user(
        &self,
        user_id: &str,
    ) -> Result<Vec<DevicePermissionOverride>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT device_id, can_view, can_control, can_configure
             FROM device_permissions WHERE user_id = ?1",
        )?;
        let rows = stmt.query_map(params![user_id], |row| {
            Ok(DevicePermissionOverride {
                device_id: row.get(0)?,
                can_view: row.get::<_, i64>(1)? != 0,
                can_control: row.get::<_, i64>(2)? != 0,
                can_configure: row.get::<_, i64>(3)? != 0,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn set_user_permissions(
        &self,
        user_id: &str,
        site_access: &[SiteAccessGrant],
        device_overrides: &[DevicePermissionOverride],
    ) -> Result<(), rusqlite::Error> {
        self.conn.execute("DELETE FROM site_access WHERE user_id = ?1", params![user_id])?;
        for grant in site_access {
            let norm = EffectivePermissions::normalized(
                grant.can_view,
                grant.can_control,
                grant.can_configure,
            );
            self.conn.execute(
                "INSERT INTO site_access (user_id, site_id, can_view, can_control, can_configure)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    user_id,
                    grant.site_id,
                    if norm.can_view { 1 } else { 0 },
                    if norm.can_control { 1 } else { 0 },
                    if norm.can_configure { 1 } else { 0 },
                ],
            )?;
        }

        self.conn.execute(
            "DELETE FROM device_permissions WHERE user_id = ?1",
            params![user_id],
        )?;
        for ov in device_overrides {
            let norm =
                EffectivePermissions::normalized(ov.can_view, ov.can_control, ov.can_configure);
            self.conn.execute(
                "INSERT INTO device_permissions (user_id, device_id, can_view, can_control, can_configure)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    user_id,
                    ov.device_id,
                    if norm.can_view { 1 } else { 0 },
                    if norm.can_control { 1 } else { 0 },
                    if norm.can_configure { 1 } else { 0 },
                ],
            )?;
        }
        Ok(())
    }

    pub fn effective_site_permissions(
        &self,
        user: &User,
        site_id: &str,
    ) -> Result<EffectivePermissions, rusqlite::Error> {
        if user.is_owner {
            return Ok(EffectivePermissions::full());
        }
        let grant: Option<(i64, i64, i64)> = self
            .conn
            .query_row(
                "SELECT can_view, can_control, can_configure FROM site_access
                 WHERE user_id = ?1 AND site_id = ?2",
                params![user.id, site_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        Ok(match grant {
            Some((v, c, f)) => EffectivePermissions::normalized(v != 0, c != 0, f != 0),
            None => EffectivePermissions::default(),
        })
    }

    pub fn effective_device_permissions(
        &self,
        user: &User,
        device_id: &str,
        site_id: &str,
    ) -> Result<EffectivePermissions, rusqlite::Error> {
        if user.is_owner {
            return Ok(EffectivePermissions::full());
        }
        let site_perm = self.effective_site_permissions(user, site_id)?;
        // User must have access to the site first (unless explicitly granted a device override inside an assigned site)
        let has_site_row: bool = self
            .conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM site_access WHERE user_id = ?1 AND site_id = ?2)",
                params![user.id, site_id],
                |r| r.get::<_, i64>(0),
            )?
            != 0;
        if !has_site_row {
            return Ok(EffectivePermissions::default());
        }

        let ov: Option<(i64, i64, i64)> = self
            .conn
            .query_row(
                "SELECT can_view, can_control, can_configure FROM device_permissions
                 WHERE user_id = ?1 AND device_id = ?2",
                params![user.id, device_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;

        Ok(match ov {
            Some((v, c, f)) => EffectivePermissions::normalized(v != 0, c != 0, f != 0),
            None => site_perm,
        })
    }

    // ======================== DEVICES ========================

    pub fn list_devices(&self, site_id: Option<&str>) -> Result<Vec<Device>, rusqlite::Error> {
        let mut devices = Vec::new();
        if let Some(sid) = site_id {
            let mut stmt = self.conn.prepare(
                "SELECT id, site_id, name, board_type, token, last_seen, ip_address, rssi,
                        firmware_version, map_x, map_y, room, notes, created_at,
                        safety_json, uptime_s, boot_count, reset_reason, last_reboot_at, free_mem_bytes, failsafe_active,
                        telemetry_interval_ms
                 FROM devices WHERE site_id = ?1 ORDER BY created_at ASC",
            )?;
            let rows = stmt.query_map(params![sid], Self::map_device_row)?;
            for d in rows {
                let mut dev = d?;
                dev.components = self.list_components(&dev.id)?;
                devices.push(dev);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, site_id, name, board_type, token, last_seen, ip_address, rssi,
                        firmware_version, map_x, map_y, room, notes, created_at,
                        safety_json, uptime_s, boot_count, reset_reason, last_reboot_at, free_mem_bytes, failsafe_active,
                        telemetry_interval_ms
                 FROM devices ORDER BY created_at ASC",
            )?;
            let rows = stmt.query_map([], Self::map_device_row)?;
            for d in rows {
                let mut dev = d?;
                dev.components = self.list_components(&dev.id)?;
                devices.push(dev);
            }
        }
        Ok(devices)
    }

    fn map_device_row(row: &rusqlite::Row<'_>) -> Result<Device, rusqlite::Error> {
        let safety_s: String = row.get::<_, Option<String>>(14)?.unwrap_or_default();
        let safety: DeviceSafetyConfig = serde_json::from_str(&safety_s).unwrap_or_default();
        let diagnostics = DeviceDiagnostics {
            uptime_s: row.get::<_, Option<i64>>(15)?.map(|v| v.max(0) as u64),
            boot_count: row.get::<_, Option<i64>>(16)?.unwrap_or(0).max(0) as u32,
            reset_reason: row.get(17)?,
            last_reboot_at: row.get(18)?,
            free_mem_bytes: row.get::<_, Option<i64>>(19)?.map(|v| v.max(0) as u64),
            failsafe_active: row.get::<_, Option<i64>>(20)?.unwrap_or(0) != 0,
        };
        Ok(Device {
            id: row.get(0)?,
            site_id: row.get(1)?,
            name: row.get(2)?,
            board_type: row.get(3)?,
            token: row.get(4)?,
            online: false,
            last_seen: row.get(5)?,
            ip_address: row.get(6)?,
            rssi: row.get(7)?,
            firmware_version: row.get(8)?,
            map_x: row.get(9)?,
            map_y: row.get(10)?,
            room: row.get(11)?,
            notes: row.get(12)?,
            created_at: row.get(13)?,
            components: Vec::new(),
            pin_states: HashMap::new(),
            permissions: EffectivePermissions::default(),
            safety,
            diagnostics,
            telemetry_interval_ms: row.get::<_, Option<i64>>(21)?.map(|v| v.clamp(200, 60000) as u32),
        })
    }

    pub fn get_device(&self, id: &str) -> Result<Option<Device>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, board_type, token, last_seen, ip_address, rssi,
                    firmware_version, map_x, map_y, room, notes, created_at,
                    safety_json, uptime_s, boot_count, reset_reason, last_reboot_at, free_mem_bytes, failsafe_active,
                    telemetry_interval_ms
             FROM devices WHERE id = ?1",
        )?;
        let dev = stmt
            .query_row(params![id], Self::map_device_row)
            .optional()?;

        match dev {
            Some(mut d) => {
                d.components = self.list_components(&d.id)?;
                Ok(Some(d))
            }
            None => Ok(None),
        }
    }

    pub fn insert_device(&self, device: &Device) -> Result<(), rusqlite::Error> {
        let safety_s = serde_json::to_string(&device.safety).unwrap_or_else(|_| "{}".to_string());
        self.conn.execute(
            "INSERT INTO devices (
                id, site_id, name, board_type, token, last_seen, ip_address, rssi, firmware_version,
                map_x, map_y, room, notes, created_at, safety_json, uptime_s, boot_count, reset_reason,
                last_reboot_at, free_mem_bytes, failsafe_active, telemetry_interval_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
            params![
                device.id,
                device.site_id,
                device.name,
                device.board_type,
                device.token,
                device.last_seen,
                device.ip_address,
                device.rssi,
                device.firmware_version,
                device.map_x,
                device.map_y,
                device.room,
                device.notes,
                device.created_at,
                safety_s,
                device.diagnostics.uptime_s.map(|v| v as i64),
                device.diagnostics.boot_count as i64,
                device.diagnostics.reset_reason,
                device.diagnostics.last_reboot_at,
                device.diagnostics.free_mem_bytes.map(|v| v as i64),
                if device.diagnostics.failsafe_active { 1 } else { 0 },
                device.telemetry_interval_ms.map(|v| v.clamp(200, 60000) as i64),
            ],
        )?;
        Ok(())
    }

    pub fn update_device_safety(
        &self,
        id: &str,
        safety: &DeviceSafetyConfig,
    ) -> Result<bool, rusqlite::Error> {
        let safety_s = serde_json::to_string(safety).unwrap_or_else(|_| "{}".to_string());
        let rows = self.conn.execute(
            "UPDATE devices SET safety_json = ?2 WHERE id = ?1",
            params![id, safety_s],
        )?;
        Ok(rows > 0)
    }

    pub fn update_device_diagnostics(
        &self,
        id: &str,
        uptime_s: Option<u64>,
        boot_count: Option<u32>,
        reset_reason: Option<&str>,
        last_reboot_at: Option<&str>,
        free_mem_bytes: Option<u64>,
        failsafe_active: Option<bool>,
    ) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "UPDATE devices
             SET uptime_s = COALESCE(?2, uptime_s),
                 boot_count = COALESCE(?3, boot_count),
                 reset_reason = COALESCE(?4, reset_reason),
                 last_reboot_at = COALESCE(?5, last_reboot_at),
                 free_mem_bytes = COALESCE(?6, free_mem_bytes),
                 failsafe_active = COALESCE(?7, failsafe_active)
             WHERE id = ?1",
            params![
                id,
                uptime_s.map(|v| v as i64),
                boot_count.map(|v| v as i64),
                reset_reason,
                last_reboot_at,
                free_mem_bytes.map(|v| v as i64),
                failsafe_active.map(|b| if b { 1i64 } else { 0i64 }),
            ],
        )?;
        Ok(())
    }

    pub fn update_device_meta(
        &self,
        id: &str,
        site_id: Option<&str>,
        name: Option<&str>,
        board_type: Option<&str>,
        room: Option<&str>,
        map_x: Option<f64>,
        map_y: Option<f64>,
        notes: Option<&str>,
        telemetry_interval_ms: Option<u32>,
    ) -> Result<bool, rusqlite::Error> {
        let Some(existing) = self.get_device(id)? else {
            return Ok(false);
        };
        let next_interval: Option<i64> = match telemetry_interval_ms {
            Some(0) => None, // 0 resets to site/component default
            Some(v) => Some(v.clamp(200, 60000) as i64),
            None => existing.telemetry_interval_ms.map(|v| v as i64),
        };
        let rows = self.conn.execute(
            "UPDATE devices
             SET site_id = ?2, name = ?3, board_type = ?4, room = ?5, map_x = ?6, map_y = ?7, notes = ?8, telemetry_interval_ms = ?9
             WHERE id = ?1",
            params![
                id,
                site_id.unwrap_or(&existing.site_id),
                name.unwrap_or(&existing.name),
                board_type.unwrap_or(&existing.board_type),
                room.unwrap_or(&existing.room),
                map_x.unwrap_or(existing.map_x),
                map_y.unwrap_or(existing.map_y),
                notes.unwrap_or(&existing.notes),
                next_interval,
            ],
        )?;
        Ok(rows > 0)
    }

    pub fn update_device_connection(
        &self,
        id: &str,
        last_seen: &str,
        ip_address: Option<&str>,
        rssi: Option<i32>,
        firmware_version: Option<&str>,
        board_type: Option<&str>,
    ) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "UPDATE devices
             SET last_seen = ?2,
                 ip_address = COALESCE(?3, ip_address),
                 rssi = COALESCE(?4, rssi),
                 firmware_version = COALESCE(?5, firmware_version),
                 board_type = COALESCE(?6, board_type)
             WHERE id = ?1",
            params![id, last_seen, ip_address, rssi, firmware_version, board_type],
        )?;
        Ok(())
    }

    pub fn delete_device(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM devices WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn rotate_device_token(
        &self,
        id: &str,
        new_token: &str,
        board_type: Option<&str>,
    ) -> Result<bool, rusqlite::Error> {
        let rows = self.conn.execute(
            "UPDATE devices SET token = ?2, board_type = COALESCE(?3, board_type) WHERE id = ?1",
            params![id, new_token, board_type],
        )?;
        Ok(rows > 0)
    }

    // ======================== COMPONENTS & TELEMETRY ========================

    pub fn list_components(&self, device_id: &str) -> Result<Vec<DeviceComponent>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, device_id, catalog_id, name, hardware_label, kind, pins_json, config_json, state_json, inline_components_json
             FROM components WHERE device_id = ?1 ORDER BY sort_order ASC, rowid ASC",
        )?;

        let rows = stmt.query_map(params![device_id], |row| {
            let kind_s: String = row.get(5)?;
            let pins_s: String = row.get(6)?;
            let cfg_s: String = row.get(7)?;
            let state_s: String = row.get(8)?;
            let inline_s: String = row.get::<_, Option<String>>(9)?.unwrap_or_default();

            let kind: ComponentKind =
                serde_json::from_str(&kind_s).unwrap_or(ComponentKind::DigitalInput);
            let pins: Vec<PinBinding> = serde_json::from_str(&pins_s).unwrap_or_default();
            let config: ComponentConfig = serde_json::from_str(&cfg_s).unwrap_or_default();
            let state: ComponentState = serde_json::from_str(&state_s).unwrap_or_default();
            let inline_components: Vec<InlineComponent> =
                serde_json::from_str(&inline_s).unwrap_or_default();

            Ok(DeviceComponent {
                id: row.get(0)?,
                device_id: row.get(1)?,
                catalog_id: row.get(2)?,
                name: row.get(3)?,
                hardware_label: row.get(4)?,
                kind,
                pins,
                config,
                state,
                inline_components,
            })
        })?;

        let mut comps = Vec::new();
        for c in rows {
            comps.push(c?);
        }
        Ok(comps)
    }

    pub fn check_pin_conflicts(
        &self,
        device_id: &str,
        candidate_pins: &[PinBinding],
        exclude_component_id: Option<&str>,
    ) -> Result<Option<String>, rusqlite::Error> {
        let mut seen = HashSet::new();
        for p in candidate_pins {
            if !seen.insert(p.gpio) {
                return Ok(Some(format!(
                    "Duplicate pin assignment on GP{} within this component",
                    p.gpio
                )));
            }
        }
        let existing = self.list_components(device_id)?;
        for comp in existing {
            if exclude_component_id == Some(comp.id.as_str()) {
                continue;
            }
            for used in &comp.pins {
                if seen.contains(&used.gpio) {
                    return Ok(Some(format!(
                        "GP{} is already assigned to '{}' ({})",
                        used.gpio, comp.name, comp.hardware_label
                    )));
                }
            }
        }
        Ok(None)
    }

    pub fn upsert_component(&self, comp: &DeviceComponent) -> Result<(), rusqlite::Error> {
        let kind_s =
            serde_json::to_string(&comp.kind).unwrap_or_else(|_| "\"digital_input\"".to_string());
        let pins_s = serde_json::to_string(&comp.pins).unwrap_or_else(|_| "[]".to_string());
        let cfg_s = serde_json::to_string(&comp.config).unwrap_or_else(|_| "{}".to_string());
        let state_s = serde_json::to_string(&comp.state).unwrap_or_else(|_| "{}".to_string());
        let inline_s =
            serde_json::to_string(&comp.inline_components).unwrap_or_else(|_| "[]".to_string());

        self.conn.execute(
            "INSERT INTO components (
                id, device_id, catalog_id, name, hardware_label, kind, pins_json, config_json, state_json, inline_components_json
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
                catalog_id = excluded.catalog_id,
                name = excluded.name,
                hardware_label = excluded.hardware_label,
                kind = excluded.kind,
                pins_json = excluded.pins_json,
                config_json = excluded.config_json,
                state_json = excluded.state_json,
                inline_components_json = excluded.inline_components_json",
            params![
                comp.id,
                comp.device_id,
                comp.catalog_id,
                comp.name,
                comp.hardware_label,
                kind_s,
                pins_s,
                cfg_s,
                state_s,
                inline_s,
            ],
        )?;
        Ok(())
    }

    pub fn update_component_state(
        &self,
        component_id: &str,
        state: &ComponentState,
    ) -> Result<(), rusqlite::Error> {
        let state_s = serde_json::to_string(state).unwrap_or_else(|_| "{}".to_string());
        self.conn.execute(
            "UPDATE components SET state_json = ?2 WHERE id = ?1",
            params![component_id, state_s],
        )?;
        Ok(())
    }

    pub fn delete_component(
        &self,
        device_id: &str,
        component_id: &str,
    ) -> Result<bool, rusqlite::Error> {
        let rows = self.conn.execute(
            "DELETE FROM components WHERE id = ?1 AND device_id = ?2",
            params![component_id, device_id],
        )?;
        Ok(rows > 0)
    }

    pub fn delete_all_device_components(&self, device_id: &str) -> Result<usize, rusqlite::Error> {
        let rows = self.conn.execute(
            "DELETE FROM components WHERE device_id = ?1",
            params![device_id],
        )?;
        Ok(rows)
    }

    pub fn insert_telemetry(
        &self,
        device_id: &str,
        component_id: &str,
        metric: &str,
        value: f64,
        unit: &str,
        timestamp: &str,
    ) -> Result<TelemetryPoint, rusqlite::Error> {
        self.conn.execute(
            "INSERT INTO telemetry (device_id, component_id, metric, value, unit, timestamp)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![device_id, component_id, metric, value, unit, timestamp],
        )?;
        let id = self.conn.last_insert_rowid();
        Ok(TelemetryPoint {
            id,
            device_id: device_id.to_string(),
            component_id: component_id.to_string(),
            metric: metric.to_string(),
            value,
            unit: unit.to_string(),
            timestamp: timestamp.to_string(),
        })
    }

    pub fn query_telemetry(
        &self,
        device_id: &str,
        component_id: Option<&str>,
        since_iso: &str,
        max_points: usize,
    ) -> Result<Vec<TelemetryPoint>, rusqlite::Error> {
        let mut points = Vec::new();
        if let Some(cid) = component_id {
            let mut stmt = self.conn.prepare(
                "SELECT id, device_id, component_id, metric, value, unit, timestamp
                 FROM telemetry
                 WHERE device_id = ?1 AND component_id = ?2 AND timestamp >= ?3
                 ORDER BY timestamp ASC",
            )?;
            let rows = stmt.query_map(params![device_id, cid, since_iso], |row| {
                Ok(TelemetryPoint {
                    id: row.get(0)?,
                    device_id: row.get(1)?,
                    component_id: row.get(2)?,
                    metric: row.get(3)?,
                    value: row.get(4)?,
                    unit: row.get(5)?,
                    timestamp: row.get(6)?,
                })
            })?;
            for r in rows {
                points.push(r?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, device_id, component_id, metric, value, unit, timestamp
                 FROM telemetry
                 WHERE device_id = ?1 AND timestamp >= ?2
                 ORDER BY timestamp ASC",
            )?;
            let rows = stmt.query_map(params![device_id, since_iso], |row| {
                Ok(TelemetryPoint {
                    id: row.get(0)?,
                    device_id: row.get(1)?,
                    component_id: row.get(2)?,
                    metric: row.get(3)?,
                    value: row.get(4)?,
                    unit: row.get(5)?,
                    timestamp: row.get(6)?,
                })
            })?;
            for r in rows {
                points.push(r?);
            }
        }

        let cap = max_points.max(20);
        let mut grouped: HashMap<(String, String), Vec<TelemetryPoint>> = HashMap::new();
        for pt in points {
            grouped
                .entry((pt.component_id.clone(), pt.metric.clone()))
                .or_default()
                .push(pt);
        }

        let mut sampled = Vec::new();
        for (_key, series) in grouped {
            if series.len() <= cap {
                sampled.extend(series);
            } else {
                let step = (series.len() - 1) as f64 / (cap - 1) as f64;
                for i in 0..cap {
                    let idx = ((i as f64) * step).round() as usize;
                    sampled.push(series[idx.min(series.len() - 1)].clone());
                }
            }
        }
        sampled.sort_by(|a, b| a.timestamp.cmp(&b.timestamp));
        Ok(sampled)
    }

    pub fn query_telemetry_rolled_up(
        &self,
        device_id: &str,
        component_id: Option<&str>,
        since_iso: &str,
        bucket_secs: Option<i64>,
        max_points: usize,
    ) -> Result<Vec<TelemetryPoint>, rusqlite::Error> {
        let Some(bsecs) = bucket_secs.filter(|&b| b > 0) else {
            return self.query_telemetry(device_id, component_id, since_iso, max_points);
        };
        let raw = self.query_telemetry(device_id, component_id, since_iso, max_points * 8)?;

        // Group into (component_id, metric, bucket_epoch) and average values cleanly
        let mut buckets: HashMap<(String, String, i64), (f64, usize, String)> = HashMap::new();
        for pt in raw {
            let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&pt.timestamp) else {
                continue;
            };
            let b_epoch = (dt.timestamp() / bsecs) * bsecs;
            let entry = buckets
                .entry((pt.component_id.clone(), pt.metric.clone(), b_epoch))
                .or_insert_with(|| (0.0, 0, pt.unit.clone()));
            entry.0 += pt.value;
            entry.1 += 1;
        }

        let mut rolled: Vec<TelemetryPoint> = buckets
            .into_iter()
            .enumerate()
            .map(|(idx, ((cid, metric, b_epoch), (sum, cnt, unit)))| {
                let ts = chrono::DateTime::from_timestamp(b_epoch, 0)
                    .map(|d| d.to_rfc3339())
                    .unwrap_or_else(|| since_iso.to_string());
                let avg = ((sum / cnt.max(1) as f64) * 100.0).round() / 100.0;
                TelemetryPoint {
                    id: idx as i64,
                    device_id: device_id.to_string(),
                    component_id: cid,
                    metric,
                    value: avg,
                    unit,
                    timestamp: ts,
                }
            })
            .collect();
        rolled.sort_by(|a, b| a.timestamp.cmp(&b.timestamp));
        Ok(rolled)
    }

    pub fn count_telemetry(&self, device_id: &str) -> Result<i64, rusqlite::Error> {
        self.conn.query_row(
            "SELECT COUNT(*) FROM telemetry WHERE device_id = ?1",
            params![device_id],
            |row| row.get(0),
        )
    }

    /// Idempotently creates a multi-site demo fleet ("Home", "John's House", "Work")
    /// with 4 realistic Pico nodes and 45 minutes of historical trend data.
    pub fn bootstrap_demo_fleet(&self) -> Result<Vec<(String, String, String)>, rusqlite::Error> {
        let now = Utc::now();
        let now_iso = now.to_rfc3339();
        let mut credentials = Vec::new();

        // Ensure 3 realistic sites exist
        let demo_sites = vec![
            (
                "site-home",
                "Home",
                "Primary home automation & cooling nodes",
                "Home-IoT-2.4G",
                "ws://192.168.1.50:8080/ws/device",
            ),
            (
                "site-johns-house",
                "John's House",
                "Greenhouse & remote climate monitoring",
                "JohnsHouse-2.4G",
                "ws://10.0.20.15:8080/ws/device",
            ),
            (
                "site-work",
                "Work",
                "Lab bench & server closet monitoring",
                "WorkLab-Sensors",
                "ws://172.16.4.20:8080/ws/device",
            ),
        ];

        for (sid, sname, sdesc, ssid, ws_url) in demo_sites {
            if self.get_site(sid)?.is_none() {
                self.insert_site(&Site {
                    id: sid.to_string(),
                    name: sname.to_string(),
                    description: sdesc.to_string(),
                    default_wifi_ssid: ssid.to_string(),
                    default_wifi_password_enc: String::new(),
                    has_wifi_password: false,
                    server_ws_url: ws_url.to_string(),
                    timezone: "America/New_York".to_string(),
                    telemetry_interval_ms: 2000,
                    floorplan_data_url: String::new(),
                    zones: match sid {
                        "site-home" => vec![
                            MapZone { id: "z-office".into(), name: "Office".into(), x: 8.0, y: 14.0, width: 38.0, height: 42.0, color: "#38bdf8".into() },
                            MapZone { id: "z-garage".into(), name: "Garage".into(), x: 52.0, y: 50.0, width: 40.0, height: 38.0, color: "#10b981".into() },
                        ],
                        "site-johns-house" => vec![
                            MapZone { id: "z-gh".into(), name: "Greenhouse".into(), x: 14.0, y: 20.0, width: 46.0, height: 52.0, color: "#10b981".into() },
                        ],
                        "site-work" => vec![
                            MapZone { id: "z-srv".into(), name: "Server Closet".into(), x: 44.0, y: 16.0, width: 42.0, height: 48.0, color: "#a78bfa".into() },
                        ],
                        _ => vec![],
                    },
                    created_at: now_iso.clone(),
                    permissions: EffectivePermissions::default(),
                })?;
            } else if sid == "site-home" {
                // Ensure default Home site gets starter room zones & demo SSID if empty
                if let Some(existing_home) = self.get_site(sid)? {
                    if existing_home.zones.is_empty() {
                        let _ = self.update_site_floorplan(
                            sid,
                            None,
                            Some(&[
                                MapZone { id: "z-office".into(), name: "Office".into(), x: 8.0, y: 14.0, width: 38.0, height: 42.0, color: "#38bdf8".into() },
                                MapZone { id: "z-garage".into(), name: "Garage".into(), x: 52.0, y: 50.0, width: 40.0, height: 38.0, color: "#10b981".into() },
                            ]),
                        );
                    }
                }
            }
        }

        // 1. Home -> rpi2-office
        let d1_id = "rpi2-office".to_string();
        let d1_site = "site-home".to_string();
        let d1_token = if let Some(existing) = self.get_device(&d1_id)? {
            existing.token
        } else {
            let tok = "demo-token-rpi2-office".to_string();
            self.insert_device(&Device {
                id: d1_id.clone(),
                site_id: d1_site.clone(),
                name: "Office Climate (rpi2)".to_string(),
                board_type: "pico_w".to_string(),
                token: tok.clone(),
                online: false,
                last_seen: Some(now_iso.clone()),
                ip_address: Some("192.168.1.42".to_string()),
                rssi: Some(-52),
                firmware_version: Some("0.2.0-mpy".to_string()),
                map_x: 27.0,
                map_y: 35.0,
                room: "Office".to_string(),
                notes: "Desk rack 12V Noctua exhaust fan (with STEMMA relay cutoff) + MCP9808 probe"
                    .to_string(),
                created_at: now_iso.clone(),
                components: Vec::new(),
                pin_states: HashMap::new(),
                permissions: EffectivePermissions::default(),
                safety: DeviceSafetyConfig {
                    watchdog_enabled: true,
                    watchdog_timeout_ms: 8000,
                    offline_timeout_s: 30,
                    offline_alert_enabled: true,
                    offline_alert_delay_s: 45,
                    fallbacks: vec![ComponentFallback {
                        component_id: "rpi2-fan".to_string(),
                        mode: "fixed_setpoint".to_string(),
                        fixed_value: Some(50.0),
                        sensor_component_id: None,
                        curve_points: Vec::new(),
                    }],
                },
                diagnostics: DeviceDiagnostics {
                    uptime_s: Some(14820),
                    boot_count: 2,
                    reset_reason: Some("power_on".to_string()),
                    last_reboot_at: Some(now_iso.clone()),
                    free_mem_bytes: Some(118400),
                    failsafe_active: false,
                },
                telemetry_interval_ms: None,
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi2-fan".to_string(),
                device_id: d1_id.clone(),
                catalog_id: Some("noctua_nfp12_12v".to_string()),
                name: "Rack Cooling Fan".to_string(),
                hardware_label: "Noctua NF-P12 redux-1700 PWM (12V 4-Pin Fan)".to_string(),
                kind: ComponentKind::FanController,
                pins: vec![
                    PinBinding { role: "pwm".into(), gpio: 2, mode: "pwm".into(), pull: None },
                    PinBinding { role: "relay_enable".into(), gpio: 4, mode: "digital_out".into(), pull: None },
                    PinBinding { role: "tach".into(), gpio: 5, mode: "pulse_in".into(), pull: None },
                ],
                config: ComponentConfig {
                    unit: "%".into(),
                    scale: 1.0,
                    offset: 0.0,
                    min_value: 0.0,
                    max_value: 100.0,
                    pwm_freq_hz: Some(25000),
                    poll_interval_ms: Some(2000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(45.0),
                    raw_value: None,
                    setpoint: Some(45.0),
                    secondary_value: Some(1320.0),
                    secondary_unit: Some("RPM".into()),
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi2-temp".to_string(),
                device_id: d1_id.clone(),
                catalog_id: Some("mcp9808_temp".to_string()),
                name: "Ambient Temperature".to_string(),
                hardware_label: "Adafruit MCP9808 High-Accuracy I2C Temperature Sensor".to_string(),
                kind: ComponentKind::TemperatureSensor,
                pins: vec![
                    PinBinding { role: "sda".into(), gpio: 6, mode: "i2c_sda".into(), pull: None },
                    PinBinding { role: "scl".into(), gpio: 7, mode: "i2c_scl".into(), pull: None },
                ],
                config: ComponentConfig {
                    unit: "°F".into(),
                    scale: 1.8,
                    offset: 32.0,
                    min_value: -40.0,
                    max_value: 257.0,
                    pwm_freq_hz: None,
                    poll_interval_ms: Some(2000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(73.4),
                    raw_value: Some(23.0),
                    setpoint: None,
                    secondary_value: None,
                    secondary_unit: None,
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;
            tok
        };
        if self.count_telemetry(&d1_id)? == 0 {
            for step in (0..45).rev() {
                let ts = (now - Duration::minutes(step)).to_rfc3339();
                let phase = (45 - step) as f64 * 0.22;
                let fan = if step > 28 { 30.0 } else if step > 14 { 60.0 } else { 45.0 };
                let temp = 75.2 - (fan - 30.0) * 0.08 + phase.sin() * 0.6;
                let rpm = 520.0 + fan * 18.0;
                self.insert_telemetry(&d1_id, "rpi2-temp", "value", (temp * 10.0).round() / 10.0, "°F", &ts)?;
                self.insert_telemetry(&d1_id, "rpi2-fan", "setpoint", fan, "%", &ts)?;
                self.insert_telemetry(&d1_id, "rpi2-fan", "secondary", rpm.round(), "RPM", &ts)?;
            }
        }
        credentials.push((d1_id, d1_site, d1_token));

        // 2. Home -> rpi4-garage
        let d3_id = "rpi4-garage".to_string();
        let d3_site = "site-home".to_string();
        let d3_token = if let Some(existing) = self.get_device(&d3_id)? {
            existing.token
        } else {
            let tok = "demo-token-rpi4-garage".to_string();
            self.insert_device(&Device {
                id: d3_id.clone(),
                site_id: d3_site.clone(),
                name: "Garage Workshop (rpi4)".to_string(),
                board_type: "pico_w".to_string(),
                token: tok.clone(),
                online: false,
                last_seen: Some(now_iso.clone()),
                ip_address: Some("192.168.1.54".to_string()),
                rssi: Some(-68),
                firmware_version: Some("0.2.0-mpy".to_string()),
                map_x: 70.0,
                map_y: 68.0,
                room: "Garage".to_string(),
                notes: "Solder bench 5V Noctua fume extraction, BME280 climate, & bay door reed switch"
                    .to_string(),
                created_at: now_iso.clone(),
                components: Vec::new(),
                pin_states: HashMap::new(),
                permissions: EffectivePermissions::default(),
                safety: DeviceSafetyConfig::default(),
                diagnostics: DeviceDiagnostics::default(),
                telemetry_interval_ms: None,
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi4-fan".to_string(),
                device_id: d3_id.clone(),
                catalog_id: Some("noctua_nfa12_5v".to_string()),
                name: "Fume Extractor Fan".to_string(),
                hardware_label: "Noctua NF-A12x25 5V PWM Fan".to_string(),
                kind: ComponentKind::FanController,
                pins: vec![
                    PinBinding { role: "pwm".into(), gpio: 10, mode: "pwm".into(), pull: None },
                    PinBinding { role: "tach".into(), gpio: 11, mode: "pulse_in".into(), pull: None },
                ],
                config: ComponentConfig {
                    unit: "%".into(),
                    scale: 1.0,
                    offset: 0.0,
                    min_value: 0.0,
                    max_value: 100.0,
                    pwm_freq_hz: Some(25000),
                    poll_interval_ms: Some(2000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(30.0),
                    raw_value: None,
                    setpoint: Some(30.0),
                    secondary_value: Some(980.0),
                    secondary_unit: Some("RPM".into()),
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi4-bme280".to_string(),
                device_id: d3_id.clone(),
                catalog_id: Some("bme280_climate".to_string()),
                name: "Garage Climate".to_string(),
                hardware_label: "Adafruit BME280 Temp, Humidity & Pressure Breakout (I2C)"
                    .to_string(),
                kind: ComponentKind::TemperatureSensor,
                pins: vec![
                    PinBinding { role: "sda".into(), gpio: 0, mode: "i2c_sda".into(), pull: None },
                    PinBinding { role: "scl".into(), gpio: 1, mode: "i2c_scl".into(), pull: None },
                ],
                config: ComponentConfig {
                    unit: "°F".into(),
                    scale: 1.8,
                    offset: 32.0,
                    min_value: -40.0,
                    max_value: 185.0,
                    pwm_freq_hz: None,
                    poll_interval_ms: Some(3000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(64.8),
                    raw_value: Some(18.2),
                    setpoint: None,
                    secondary_value: Some(46.0),
                    secondary_unit: Some("%RH".into()),
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi4-door".to_string(),
                device_id: d3_id.clone(),
                catalog_id: Some("magnetic_door_reed".to_string()),
                name: "Bay Door Contact".to_string(),
                hardware_label: "Magnetic Contact Switch (Door / Window Reed Sensor)".to_string(),
                kind: ComponentKind::DigitalInput,
                pins: vec![PinBinding { role: "in".into(), gpio: 18, mode: "digital_in".into(), pull: None }],
                config: ComponentConfig {
                    unit: "state".into(),
                    scale: 1.0,
                    offset: 0.0,
                    min_value: 0.0,
                    max_value: 1.0,
                    pwm_freq_hz: None,
                    poll_interval_ms: Some(1000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(0.0),
                    raw_value: Some(0.0),
                    setpoint: None,
                    secondary_value: None,
                    secondary_unit: None,
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;
            tok
        };
        if self.count_telemetry(&d3_id)? == 0 {
            for step in (0..45).rev() {
                let ts = (now - Duration::minutes(step)).to_rfc3339();
                let phase = (45 - step) as f64 * 0.14;
                let temp = 64.5 + phase.sin() * 1.1;
                let hum = 46.5 + phase.cos() * 1.8;
                self.insert_telemetry(&d3_id, "rpi4-bme280", "value", (temp * 10.0).round() / 10.0, "°F", &ts)?;
                self.insert_telemetry(&d3_id, "rpi4-bme280", "secondary", (hum * 10.0).round() / 10.0, "%RH", &ts)?;
                self.insert_telemetry(&d3_id, "rpi4-fan", "setpoint", 30.0, "%", &ts)?;
            }
        }
        credentials.push((d3_id, d3_site, d3_token));

        // 3. John's House -> rpi3-greenhouse
        let d2_id = "rpi3-greenhouse".to_string();
        let d2_site = "site-johns-house".to_string();
        let d2_token = if let Some(existing) = self.get_device(&d2_id)? {
            existing.token
        } else {
            let tok = "demo-token-rpi3-greenhouse".to_string();
            self.insert_device(&Device {
                id: d2_id.clone(),
                site_id: d2_site.clone(),
                name: "Greenhouse Node (rpi3)".to_string(),
                board_type: "pico_2_w".to_string(),
                token: tok.clone(),
                online: false,
                last_seen: Some(now_iso.clone()),
                ip_address: Some("10.0.20.48".to_string()),
                rssi: Some(-61),
                firmware_version: Some("0.2.0-mpy".to_string()),
                map_x: 36.0,
                map_y: 44.0,
                room: "Greenhouse".to_string(),
                notes: "TMP36 calibrated ADC probe, STEMMA soil moisture, and enclosed AC grow light relay"
                    .to_string(),
                created_at: now_iso.clone(),
                components: Vec::new(),
                pin_states: HashMap::new(),
                permissions: EffectivePermissions::default(),
                safety: DeviceSafetyConfig::default(),
                diagnostics: DeviceDiagnostics::default(),
                telemetry_interval_ms: None,
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi3-tmp36".to_string(),
                device_id: d2_id.clone(),
                catalog_id: Some("tmp36_temp".to_string()),
                name: "Canopy Temperature".to_string(),
                hardware_label: "TMP36 Low-Voltage Analog Temperature Sensor (TO-92)".to_string(),
                kind: ComponentKind::TemperatureSensor,
                pins: vec![PinBinding { role: "adc".into(), gpio: 26, mode: "adc".into(), pull: None }],
                config: ComponentConfig {
                    unit: "°F".into(),
                    scale: 180.0,
                    offset: -58.0,
                    min_value: -40.0,
                    max_value: 257.0,
                    pwm_freq_hz: None,
                    poll_interval_ms: Some(2000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(78.6),
                    raw_value: Some(0.759),
                    setpoint: None,
                    secondary_value: None,
                    secondary_unit: None,
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi3-light".to_string(),
                device_id: d2_id.clone(),
                catalog_id: Some("iot_power_relay".to_string()),
                name: "Grow Light Outlet".to_string(),
                hardware_label: "Digital Loggers IoT Power Relay (Enclosed 4-Outlet AC Strip)"
                    .to_string(),
                kind: ComponentKind::RelaySwitch,
                pins: vec![PinBinding { role: "out".into(), gpio: 15, mode: "digital_out".into(), pull: None }],
                config: ComponentConfig {
                    unit: "state".into(),
                    scale: 1.0,
                    offset: 0.0,
                    min_value: 0.0,
                    max_value: 1.0,
                    pwm_freq_hz: None,
                    poll_interval_ms: Some(2000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(1.0),
                    raw_value: None,
                    setpoint: Some(1.0),
                    secondary_value: None,
                    secondary_unit: None,
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi3-soil".to_string(),
                device_id: d2_id.clone(),
                catalog_id: Some("stemma_soil_moisture".to_string()),
                name: "Planter Soil Moisture".to_string(),
                hardware_label: "Adafruit STEMMA Capacitive Soil Moisture Sensor (I2C)".to_string(),
                kind: ComponentKind::AnalogSensor,
                pins: vec![
                    PinBinding { role: "sda".into(), gpio: 0, mode: "i2c_sda".into(), pull: None },
                    PinBinding { role: "scl".into(), gpio: 1, mode: "i2c_scl".into(), pull: None },
                ],
                config: ComponentConfig {
                    unit: "%".into(),
                    scale: 0.055,
                    offset: -11.0,
                    min_value: 0.0,
                    max_value: 100.0,
                    pwm_freq_hz: None,
                    poll_interval_ms: Some(5000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(56.4),
                    raw_value: Some(1225.0),
                    setpoint: None,
                    secondary_value: None,
                    secondary_unit: None,
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;
            tok
        };
        if self.count_telemetry(&d2_id)? == 0 {
            for step in (0..45).rev() {
                let ts = (now - Duration::minutes(step)).to_rfc3339();
                let phase = (45 - step) as f64 * 0.16;
                let light = if step > 35 { 0.0 } else { 1.0 };
                let temp = 76.0 + light * 2.4 + phase.cos() * 0.9;
                let moisture = 58.0 - (45 - step) as f64 * 0.04 + phase.sin() * 0.5;
                self.insert_telemetry(&d2_id, "rpi3-tmp36", "value", (temp * 10.0).round() / 10.0, "°F", &ts)?;
                self.insert_telemetry(&d2_id, "rpi3-light", "setpoint", light, "state", &ts)?;
                self.insert_telemetry(&d2_id, "rpi3-soil", "value", (moisture * 10.0).round() / 10.0, "%", &ts)?;
            }
        }
        credentials.push((d2_id, d2_site, d2_token));

        // 4. Work -> rpi5-serverroom
        let d4_id = "rpi5-serverroom".to_string();
        let d4_site = "site-work".to_string();
        let d4_token = if let Some(existing) = self.get_device(&d4_id)? {
            existing.token
        } else {
            let tok = "demo-token-rpi5-serverroom".to_string();
            self.insert_device(&Device {
                id: d4_id.clone(),
                site_id: d4_site.clone(),
                name: "Server Closet (rpi5)".to_string(),
                board_type: "pico_2_w".to_string(),
                token: tok.clone(),
                online: false,
                last_seen: Some(now_iso.clone()),
                ip_address: Some("172.16.4.88".to_string()),
                rssi: Some(-47),
                firmware_version: Some("0.2.0-mpy".to_string()),
                map_x: 62.0,
                map_y: 38.0,
                room: "Server Closet".to_string(),
                notes: "EMC2101 I2C rack exhaust controller + SHT40 climate + SCD-40 CO2 sensor"
                    .to_string(),
                created_at: now_iso.clone(),
                components: Vec::new(),
                pin_states: HashMap::new(),
                permissions: EffectivePermissions::default(),
                safety: DeviceSafetyConfig::default(),
                diagnostics: DeviceDiagnostics::default(),
                telemetry_interval_ms: None,
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi5-emc2101".to_string(),
                device_id: d4_id.clone(),
                catalog_id: Some("emc2101_fan".to_string()),
                name: "Rack Exhaust Fan".to_string(),
                hardware_label: "Adafruit EMC2101 I2C PC Fan Controller & Temp Sensor".to_string(),
                kind: ComponentKind::FanController,
                pins: vec![
                    PinBinding { role: "sda".into(), gpio: 4, mode: "i2c_sda".into(), pull: None },
                    PinBinding { role: "scl".into(), gpio: 5, mode: "i2c_scl".into(), pull: None },
                ],
                config: ComponentConfig {
                    unit: "%".into(),
                    scale: 1.0,
                    offset: 0.0,
                    min_value: 0.0,
                    max_value: 100.0,
                    pwm_freq_hz: Some(25000),
                    poll_interval_ms: Some(2000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(60.0),
                    raw_value: None,
                    setpoint: Some(60.0),
                    secondary_value: Some(1650.0),
                    secondary_unit: Some("RPM".into()),
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi5-sht40".to_string(),
                device_id: d4_id.clone(),
                catalog_id: Some("sht40_climate".to_string()),
                name: "Rack Intake Temp".to_string(),
                hardware_label: "Adafruit Sensirion SHT40 Temp & Humidity Sensor (I2C)".to_string(),
                kind: ComponentKind::TemperatureSensor,
                pins: vec![
                    PinBinding { role: "sda".into(), gpio: 6, mode: "i2c_sda".into(), pull: None },
                    PinBinding { role: "scl".into(), gpio: 7, mode: "i2c_scl".into(), pull: None },
                ],
                config: ComponentConfig {
                    unit: "°F".into(),
                    scale: 1.8,
                    offset: 32.0,
                    min_value: -40.0,
                    max_value: 257.0,
                    pwm_freq_hz: None,
                    poll_interval_ms: Some(2500),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(71.2),
                    raw_value: Some(21.8),
                    setpoint: None,
                    secondary_value: Some(41.5),
                    secondary_unit: Some("%RH".into()),
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;

            self.upsert_component(&DeviceComponent {
                id: "rpi5-scd40".to_string(),
                device_id: d4_id.clone(),
                catalog_id: Some("scd40_co2".to_string()),
                name: "Lab Air CO2".to_string(),
                hardware_label: "Adafruit SCD-40 True CO2, Temp & Humidity Sensor (I2C)"
                    .to_string(),
                kind: ComponentKind::AnalogSensor,
                pins: vec![
                    PinBinding { role: "sda".into(), gpio: 0, mode: "i2c_sda".into(), pull: None },
                    PinBinding { role: "scl".into(), gpio: 1, mode: "i2c_scl".into(), pull: None },
                ],
                config: ComponentConfig {
                    unit: "ppm".into(),
                    scale: 1.0,
                    offset: 0.0,
                    min_value: 400.0,
                    max_value: 5000.0,
                    pwm_freq_hz: None,
                    poll_interval_ms: Some(5000),
                    pulse_ms: None,
                    invert: false,
                    calibration: None,
                    ..Default::default()
                },
                state: ComponentState {
                    value: Some(645.0),
                    raw_value: Some(645.0),
                    setpoint: None,
                    secondary_value: Some(71.0),
                    secondary_unit: Some("°F".into()),
                    updated_at: Some(now_iso.clone()),
                    channels: vec![],
                },
                inline_components: vec![],
            })?;
            tok
        };
        if self.count_telemetry(&d4_id)? == 0 {
            for step in (0..45).rev() {
                let ts = (now - Duration::minutes(step)).to_rfc3339();
                let phase = (45 - step) as f64 * 0.18;
                let temp = 71.0 + phase.sin() * 0.8;
                let co2 = 640.0 + phase.cos() * 35.0;
                self.insert_telemetry(&d4_id, "rpi5-sht40", "value", (temp * 10.0).round() / 10.0, "°F", &ts)?;
                self.insert_telemetry(&d4_id, "rpi5-scd40", "value", co2.round(), "ppm", &ts)?;
                self.insert_telemetry(&d4_id, "rpi5-emc2101", "setpoint", 60.0, "%", &ts)?;
            }
        }
        credentials.push((d4_id, d4_site, d4_token));

        // Seed a sample Device Group for Home so bulk fan actions work out of the box
        if self.list_device_groups("site-home")?.is_empty() {
            let _ = self.upsert_device_group(&DeviceGroup {
                id: "grp-home-cooling".to_string(),
                site_id: "site-home".to_string(),
                name: "All Home Fans".to_string(),
                description: "Office rack exhaust + Garage workshop fume extractor".to_string(),
                device_ids: vec!["rpi2-office".to_string(), "rpi4-garage".to_string()],
                created_at: now_iso.clone(),
            });
        }

        // Seed starter Phase 5 Automation Rule (Closed-loop Office Temp -> Fan Curve) & Alert Rules
        if self.list_automation_rules("site-home")?.is_empty() {
            let _ = self.upsert_automation_rule(&AutomationRule {
                id: "rule-office-fan-curve".to_string(),
                site_id: "site-home".to_string(),
                name: "Office Rack Thermal Fan Curve".to_string(),
                description: "Automatically ramps Noctua exhaust fan from 20% @ 70°F to 100% @ 85°F".to_string(),
                enabled: true,
                rule_type: "curve".to_string(),
                source_device_id: "rpi2-office".to_string(),
                source_component_id: "rpi2-temp".to_string(),
                target_device_id: "rpi2-office".to_string(),
                target_component_id: "rpi2-fan".to_string(),
                curve_points: vec![[70.0, 20.0], [78.0, 60.0], [85.0, 100.0]],
                operator: "gt".to_string(),
                threshold: 80.0,
                hysteresis: 1.5,
                action_value: 100.0,
                reset_value: Some(25.0),
                min_delta: 2.0,
                cooldown_s: 5,
                schedule_start: None,
                schedule_end: None,
                schedule_days: Vec::new(),
                last_triggered_at: None,
                last_output_value: None,
                trigger_count: 0,
                created_at: now_iso.clone(),
            });
        }

        if self.list_alert_rules("site-home")?.is_empty() {
            let _ = self.upsert_alert_rule(&AlertRule {
                id: "alert-office-high-temp".to_string(),
                site_id: "site-home".to_string(),
                name: "Office High Temperature Warning".to_string(),
                enabled: true,
                condition_type: "sensor_high".to_string(),
                device_id: Some("rpi2-office".to_string()),
                component_id: Some("rpi2-temp".to_string()),
                threshold: Some(85.0),
                active_threshold: None,
                min_active_s: 30,
                severity: "warning".to_string(),
                cooldown_s: 300,
                last_fired_at: None,
                created_at: now_iso.clone(),
            });
            let _ = self.upsert_alert_rule(&AlertRule {
                id: "alert-home-offline".to_string(),
                site_id: "site-home".to_string(),
                name: "Device Offline Alert (Home)".to_string(),
                enabled: true,
                condition_type: "device_offline".to_string(),
                device_id: None,
                component_id: None,
                threshold: None,
                active_threshold: None,
                min_active_s: 30,
                severity: "critical".to_string(),
                cooldown_s: 300,
                last_fired_at: None,
                created_at: now_iso.clone(),
            });
            let _ = self.upsert_alert_rule(&AlertRule {
                id: "alert-home-watchdog".to_string(),
                site_id: "site-home".to_string(),
                name: "Hardware Watchdog Reboot Alert".to_string(),
                enabled: true,
                condition_type: "watchdog_reboot".to_string(),
                device_id: None,
                component_id: None,
                threshold: None,
                active_threshold: None,
                min_active_s: 30,
                severity: "critical".to_string(),
                cooldown_s: 60,
                last_fired_at: None,
                created_at: now_iso,
            });
        }

        Ok(credentials)
    }

    // ======================== PHASE 5: AUTOMATION RULES ========================

    fn map_rule_row(row: &rusqlite::Row<'_>) -> Result<AutomationRule, rusqlite::Error> {
        let curve_s: String = row.get(10)?;
        let curve_points: Vec<[f64; 2]> = serde_json::from_str(&curve_s).unwrap_or_default();
        let days_s: Option<String> = row.get(24)?;
        let schedule_days: Vec<String> = days_s
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();
        Ok(AutomationRule {
            id: row.get(0)?,
            site_id: row.get(1)?,
            name: row.get(2)?,
            description: row.get(3)?,
            enabled: row.get::<_, i64>(4)? != 0,
            rule_type: row.get(5)?,
            source_device_id: row.get(6)?,
            source_component_id: row.get(7)?,
            target_device_id: row.get(8)?,
            target_component_id: row.get(9)?,
            curve_points,
            operator: row.get(11)?,
            threshold: row.get(12)?,
            hysteresis: row.get(13)?,
            action_value: row.get(14)?,
            reset_value: row.get(15)?,
            min_delta: row.get(16)?,
            cooldown_s: row.get::<_, i64>(17)?.max(0) as u32,
            last_triggered_at: row.get(18)?,
            last_output_value: row.get(19)?,
            trigger_count: row.get::<_, i64>(20)?.max(0) as u64,
            created_at: row.get(21)?,
            schedule_start: row.get(22)?,
            schedule_end: row.get(23)?,
            schedule_days,
        })
    }

    pub fn list_automation_rules(&self, site_id: &str) -> Result<Vec<AutomationRule>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, description, enabled, rule_type, source_device_id, source_component_id,
                    target_device_id, target_component_id, curve_points_json, operator, threshold, hysteresis,
                    action_value, reset_value, min_delta, cooldown_s, last_triggered_at, last_output_value,
                    trigger_count, created_at, schedule_start, schedule_end, schedule_days_json
             FROM automation_rules WHERE site_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![site_id], Self::map_rule_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn list_enabled_schedule_rules(&self) -> Result<Vec<AutomationRule>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, description, enabled, rule_type, source_device_id, source_component_id,
                    target_device_id, target_component_id, curve_points_json, operator, threshold, hysteresis,
                    action_value, reset_value, min_delta, cooldown_s, last_triggered_at, last_output_value,
                    trigger_count, created_at, schedule_start, schedule_end, schedule_days_json
             FROM automation_rules WHERE enabled = 1 AND rule_type = 'schedule' ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], Self::map_rule_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_automation_rule(&self, id: &str) -> Result<Option<AutomationRule>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, description, enabled, rule_type, source_device_id, source_component_id,
                    target_device_id, target_component_id, curve_points_json, operator, threshold, hysteresis,
                    action_value, reset_value, min_delta, cooldown_s, last_triggered_at, last_output_value,
                    trigger_count, created_at, schedule_start, schedule_end, schedule_days_json
             FROM automation_rules WHERE id = ?1",
        )?;
        stmt.query_row(params![id], Self::map_rule_row).optional()
    }

    pub fn upsert_automation_rule(&self, rule: &AutomationRule) -> Result<(), rusqlite::Error> {
        let curve_s = serde_json::to_string(&rule.curve_points).unwrap_or_else(|_| "[]".to_string());
        let days_s = serde_json::to_string(&rule.schedule_days).unwrap_or_else(|_| "[]".to_string());
        self.conn.execute(
            "INSERT INTO automation_rules (
                id, site_id, name, description, enabled, rule_type, source_device_id, source_component_id,
                target_device_id, target_component_id, curve_points_json, operator, threshold, hysteresis,
                action_value, reset_value, min_delta, cooldown_s, last_triggered_at, last_output_value,
                trigger_count, created_at, schedule_start, schedule_end, schedule_days_json
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                enabled = excluded.enabled,
                rule_type = excluded.rule_type,
                source_device_id = excluded.source_device_id,
                source_component_id = excluded.source_component_id,
                target_device_id = excluded.target_device_id,
                target_component_id = excluded.target_component_id,
                curve_points_json = excluded.curve_points_json,
                operator = excluded.operator,
                threshold = excluded.threshold,
                hysteresis = excluded.hysteresis,
                action_value = excluded.action_value,
                reset_value = excluded.reset_value,
                min_delta = excluded.min_delta,
                cooldown_s = excluded.cooldown_s,
                schedule_start = excluded.schedule_start,
                schedule_end = excluded.schedule_end,
                schedule_days_json = excluded.schedule_days_json",
            params![
                rule.id,
                rule.site_id,
                rule.name,
                rule.description,
                if rule.enabled { 1 } else { 0 },
                rule.rule_type,
                rule.source_device_id,
                rule.source_component_id,
                rule.target_device_id,
                rule.target_component_id,
                curve_s,
                rule.operator,
                rule.threshold,
                rule.hysteresis,
                rule.action_value,
                rule.reset_value,
                rule.min_delta,
                rule.cooldown_s as i64,
                rule.last_triggered_at,
                rule.last_output_value,
                rule.trigger_count as i64,
                rule.created_at,
                rule.schedule_start,
                rule.schedule_end,
                days_s,
            ],
        )?;
        Ok(())
    }

    pub fn record_rule_trigger(
        &self,
        id: &str,
        now_iso: &str,
        output_value: f64,
    ) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "UPDATE automation_rules
             SET last_triggered_at = ?2, last_output_value = ?3, trigger_count = trigger_count + 1
             WHERE id = ?1",
            params![id, now_iso, output_value],
        )?;
        Ok(())
    }

    pub fn delete_automation_rule(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM automation_rules WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    // ======================== PHASE 5: NOTIFICATION CHANNELS & ALERTS ========================

    fn map_channel_row(row: &rusqlite::Row<'_>) -> Result<NotificationChannel, rusqlite::Error> {
        let secret_enc: String = row.get(6)?;
        Ok(NotificationChannel {
            id: row.get(0)?,
            site_id: row.get(1)?,
            name: row.get(2)?,
            channel_type: row.get(3)?,
            enabled: row.get::<_, i64>(4)? != 0,
            target_url: row.get(5)?,
            has_auth_secret: !secret_enc.is_empty(),
            auth_secret_enc: secret_enc,
            email_to: row.get(7)?,
            email_from: row.get(8)?,
            created_at: row.get(9)?,
        })
    }

    pub fn list_notification_channels(
        &self,
        site_id: &str,
    ) -> Result<Vec<NotificationChannel>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, channel_type, enabled, target_url, auth_secret_enc, email_to, email_from, created_at
             FROM notification_channels WHERE site_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![site_id], Self::map_channel_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_notification_channel(
        &self,
        id: &str,
    ) -> Result<Option<NotificationChannel>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, channel_type, enabled, target_url, auth_secret_enc, email_to, email_from, created_at
             FROM notification_channels WHERE id = ?1",
        )?;
        stmt.query_row(params![id], Self::map_channel_row).optional()
    }

    pub fn upsert_notification_channel(
        &self,
        ch: &NotificationChannel,
    ) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "INSERT INTO notification_channels (
                id, site_id, name, channel_type, enabled, target_url, auth_secret_enc, email_to, email_from, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                channel_type = excluded.channel_type,
                enabled = excluded.enabled,
                target_url = excluded.target_url,
                auth_secret_enc = excluded.auth_secret_enc,
                email_to = excluded.email_to,
                email_from = excluded.email_from",
            params![
                ch.id,
                ch.site_id,
                ch.name,
                ch.channel_type,
                if ch.enabled { 1 } else { 0 },
                ch.target_url,
                ch.auth_secret_enc,
                ch.email_to,
                ch.email_from,
                ch.created_at,
            ],
        )?;
        Ok(())
    }

    pub fn delete_notification_channel(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM notification_channels WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    fn map_alert_rule_row(row: &rusqlite::Row<'_>) -> Result<AlertRule, rusqlite::Error> {
        Ok(AlertRule {
            id: row.get(0)?,
            site_id: row.get(1)?,
            name: row.get(2)?,
            enabled: row.get::<_, i64>(3)? != 0,
            condition_type: row.get(4)?,
            device_id: row.get(5)?,
            component_id: row.get(6)?,
            threshold: row.get(7)?,
            severity: row.get(8)?,
            cooldown_s: row.get::<_, i64>(9)?.max(0) as u32,
            last_fired_at: row.get(10)?,
            created_at: row.get(11)?,
            active_threshold: row.get(12)?,
            min_active_s: row.get::<_, Option<i64>>(13)?.unwrap_or(30).max(0) as u32,
        })
    }

    pub fn list_alert_rules(&self, site_id: &str) -> Result<Vec<AlertRule>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, enabled, condition_type, device_id, component_id, threshold,
                    severity, cooldown_s, last_fired_at, created_at, active_threshold, min_active_s
             FROM alert_rules WHERE site_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![site_id], Self::map_alert_rule_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_alert_rule(&self, id: &str) -> Result<Option<AlertRule>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, name, enabled, condition_type, device_id, component_id, threshold,
                    severity, cooldown_s, last_fired_at, created_at, active_threshold, min_active_s
             FROM alert_rules WHERE id = ?1",
        )?;
        stmt.query_row(params![id], Self::map_alert_rule_row).optional()
    }

    pub fn upsert_alert_rule(&self, rule: &AlertRule) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "INSERT INTO alert_rules (
                id, site_id, name, enabled, condition_type, device_id, component_id, threshold,
                severity, cooldown_s, last_fired_at, created_at, active_threshold, min_active_s
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                enabled = excluded.enabled,
                condition_type = excluded.condition_type,
                device_id = excluded.device_id,
                component_id = excluded.component_id,
                threshold = excluded.threshold,
                severity = excluded.severity,
                cooldown_s = excluded.cooldown_s,
                active_threshold = excluded.active_threshold,
                min_active_s = excluded.min_active_s",
            params![
                rule.id,
                rule.site_id,
                rule.name,
                if rule.enabled { 1 } else { 0 },
                rule.condition_type,
                rule.device_id,
                rule.component_id,
                rule.threshold,
                rule.severity,
                rule.cooldown_s as i64,
                rule.last_fired_at,
                rule.created_at,
                rule.active_threshold,
                rule.min_active_s as i64,
            ],
        )?;
        Ok(())
    }

    pub fn mark_alert_rule_fired(&self, id: &str, now_iso: &str) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "UPDATE alert_rules SET last_fired_at = ?2 WHERE id = ?1",
            params![id, now_iso],
        )?;
        Ok(())
    }

    pub fn delete_alert_rule(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM alert_rules WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn insert_alert_event(
        &self,
        site_id: &str,
        rule_id: Option<&str>,
        device_id: Option<&str>,
        severity: &str,
        title: &str,
        message: &str,
        created_at: &str,
    ) -> Result<AlertEvent, rusqlite::Error> {
        self.conn.execute(
            "INSERT INTO alert_events (site_id, rule_id, device_id, severity, title, message, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![site_id, rule_id, device_id, severity, title, message, created_at],
        )?;
        let id = self.conn.last_insert_rowid();
        Ok(AlertEvent {
            id,
            site_id: site_id.to_string(),
            rule_id: rule_id.map(str::to_string),
            device_id: device_id.map(str::to_string),
            severity: severity.to_string(),
            title: title.to_string(),
            message: message.to_string(),
            acknowledged: false,
            acknowledged_by: None,
            acknowledged_at: None,
            created_at: created_at.to_string(),
        })
    }

    pub fn list_alert_events(
        &self,
        site_id: &str,
        limit: usize,
    ) -> Result<Vec<AlertEvent>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, rule_id, device_id, severity, title, message,
                    acknowledged, acknowledged_by, acknowledged_at, created_at
             FROM alert_events WHERE site_id = ?1 ORDER BY id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![site_id, limit as i64], |row| {
            Ok(AlertEvent {
                id: row.get(0)?,
                site_id: row.get(1)?,
                rule_id: row.get(2)?,
                device_id: row.get(3)?,
                severity: row.get(4)?,
                title: row.get(5)?,
                message: row.get(6)?,
                acknowledged: row.get::<_, i64>(7)? != 0,
                acknowledged_by: row.get(8)?,
                acknowledged_at: row.get(9)?,
                created_at: row.get(10)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_alert_event(&self, id: i64) -> Result<Option<AlertEvent>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, rule_id, device_id, severity, title, message,
                    acknowledged, acknowledged_by, acknowledged_at, created_at
             FROM alert_events WHERE id = ?1",
        )?;
        stmt.query_row(params![id], |row| {
            Ok(AlertEvent {
                id: row.get(0)?,
                site_id: row.get(1)?,
                rule_id: row.get(2)?,
                device_id: row.get(3)?,
                severity: row.get(4)?,
                title: row.get(5)?,
                message: row.get(6)?,
                acknowledged: row.get::<_, i64>(7)? != 0,
                acknowledged_by: row.get(8)?,
                acknowledged_at: row.get(9)?,
                created_at: row.get(10)?,
            })
        })
        .optional()
    }

    pub fn acknowledge_alert(
        &self,
        id: i64,
        actor: &str,
        now_iso: &str,
    ) -> Result<bool, rusqlite::Error> {
        let rows = self.conn.execute(
            "UPDATE alert_events SET acknowledged = 1, acknowledged_by = ?2, acknowledged_at = ?3 WHERE id = ?1",
            params![id, actor, now_iso],
        )?;
        Ok(rows > 0)
    }

    pub fn acknowledge_all_site_alerts(
        &self,
        site_id: &str,
        actor: &str,
        now_iso: &str,
    ) -> Result<usize, rusqlite::Error> {
        let rows = self.conn.execute(
            "UPDATE alert_events SET acknowledged = 1, acknowledged_by = ?2, acknowledged_at = ?3
             WHERE site_id = ?1 AND acknowledged = 0",
            params![site_id, actor, now_iso],
        )?;
        Ok(rows)
    }

    // ======================== PHASE 5: EVENT & AUDIT LOG ========================

    pub fn insert_audit_log(
        &self,
        site_id: Option<&str>,
        device_id: Option<&str>,
        actor_user_id: Option<&str>,
        actor_name: &str,
        category: &str,
        action: &str,
        summary: &str,
        details_json: &str,
        created_at: &str,
    ) -> Result<AuditLogEntry, rusqlite::Error> {
        self.conn.execute(
            "INSERT INTO audit_logs (
                site_id, device_id, actor_user_id, actor_name, category, action, summary, details_json, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                site_id,
                device_id,
                actor_user_id,
                actor_name,
                category,
                action,
                summary,
                details_json,
                created_at,
            ],
        )?;
        let id = self.conn.last_insert_rowid();
        Ok(AuditLogEntry {
            id,
            site_id: site_id.map(str::to_string),
            device_id: device_id.map(str::to_string),
            actor_user_id: actor_user_id.map(str::to_string),
            actor_name: actor_name.to_string(),
            category: category.to_string(),
            action: action.to_string(),
            summary: summary.to_string(),
            details_json: details_json.to_string(),
            created_at: created_at.to_string(),
        })
    }

    pub fn list_audit_logs(
        &self,
        site_id: Option<&str>,
        category: Option<&str>,
        limit: usize,
    ) -> Result<Vec<AuditLogEntry>, rusqlite::Error> {
        let mut out = Vec::new();
        let sql = match (site_id.is_some(), category.is_some()) {
            (true, true) => {
                "SELECT id, site_id, device_id, actor_user_id, actor_name, category, action, summary, details_json, created_at
                 FROM audit_logs WHERE site_id = ?1 AND category = ?2 ORDER BY id DESC LIMIT ?3"
            }
            (true, false) => {
                "SELECT id, site_id, device_id, actor_user_id, actor_name, category, action, summary, details_json, created_at
                 FROM audit_logs WHERE site_id = ?1 ORDER BY id DESC LIMIT ?2"
            }
            (false, true) => {
                "SELECT id, site_id, device_id, actor_user_id, actor_name, category, action, summary, details_json, created_at
                 FROM audit_logs WHERE category = ?1 ORDER BY id DESC LIMIT ?2"
            }
            (false, false) => {
                "SELECT id, site_id, device_id, actor_user_id, actor_name, category, action, summary, details_json, created_at
                 FROM audit_logs ORDER BY id DESC LIMIT ?1"
            }
        };
        let mut stmt = self.conn.prepare(sql)?;
        let map_fn = |row: &rusqlite::Row<'_>| -> Result<AuditLogEntry, rusqlite::Error> {
            Ok(AuditLogEntry {
                id: row.get(0)?,
                site_id: row.get(1)?,
                device_id: row.get(2)?,
                actor_user_id: row.get(3)?,
                actor_name: row.get(4)?,
                category: row.get(5)?,
                action: row.get(6)?,
                summary: row.get(7)?,
                details_json: row.get(8)?,
                created_at: row.get(9)?,
            })
        };
        match (site_id, category) {
            (Some(s), Some(c)) => {
                for r in stmt.query_map(params![s, c, limit as i64], map_fn)? {
                    out.push(r?);
                }
            }
            (Some(s), None) => {
                for r in stmt.query_map(params![s, limit as i64], map_fn)? {
                    out.push(r?);
                }
            }
            (None, Some(c)) => {
                for r in stmt.query_map(params![c, limit as i64], map_fn)? {
                    out.push(r?);
                }
            }
            (None, None) => {
                for r in stmt.query_map(params![limit as i64], map_fn)? {
                    out.push(r?);
                }
            }
        }
        Ok(out)
    }

    // ======================== SERVER META, COMMUNITY HUB & PERSONAL API KEYS ========================

    pub fn get_meta(&self, key: &str) -> Option<String> {
        self.conn
            .query_row("SELECT value FROM server_meta WHERE key = ?1", params![key], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn set_meta(&self, key: &str, value: &str) -> Result<(), rusqlite::Error> {
        self.conn.execute(
            "INSERT OR REPLACE INTO server_meta (key, value) VALUES (?1, ?2)",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn insert_community_submission(&self, sub: &CommunitySubmission) -> Result<(), rusqlite::Error> {
        let tags_s = serde_json::to_string(&sub.tags).unwrap_or_else(|_| "[]".to_string());
        let payload_s = serde_json::to_string(&sub.payload).unwrap_or_else(|_| "{}".to_string());
        self.conn.execute(
            "INSERT INTO community_submissions (
                id, submission_kind, title, summary, contributor, contributor_url, board_type,
                category, tags_json, tested_on_hardware, status, reviewer_notes,
                validation_errors, validation_warnings, fingerprint, payload_json,
                source_instance_version, created_at, reviewed_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
            params![
                sub.id,
                sub.submission_kind,
                sub.title,
                sub.summary,
                sub.contributor,
                sub.contributor_url,
                sub.board_type,
                sub.category,
                tags_s,
                if sub.tested_on_hardware { 1i64 } else { 0i64 },
                sub.status,
                sub.reviewer_notes,
                sub.validation_errors as i64,
                sub.validation_warnings as i64,
                sub.fingerprint,
                payload_s,
                sub.source_instance_version,
                sub.created_at,
                sub.reviewed_at,
            ],
        )?;
        Ok(())
    }

    fn map_community_row(row: &rusqlite::Row<'_>) -> Result<CommunitySubmission, rusqlite::Error> {
        let tags_s: String = row.get(8)?;
        let payload_s: String = row.get(15)?;
        Ok(CommunitySubmission {
            id: row.get(0)?,
            submission_kind: row.get(1)?,
            title: row.get(2)?,
            summary: row.get(3)?,
            contributor: row.get(4)?,
            contributor_url: row.get(5)?,
            board_type: row.get(6)?,
            category: row.get(7)?,
            tags: serde_json::from_str(&tags_s).unwrap_or_default(),
            tested_on_hardware: row.get::<_, i64>(9)? != 0,
            status: row.get(10)?,
            reviewer_notes: row.get(11)?,
            validation_errors: row.get::<_, i64>(12)?.max(0) as usize,
            validation_warnings: row.get::<_, i64>(13)?.max(0) as usize,
            fingerprint: row.get(14)?,
            payload: serde_json::from_str(&payload_s).unwrap_or(serde_json::Value::Null),
            source_instance_version: row.get(16)?,
            created_at: row.get(17)?,
            reviewed_at: row.get(18)?,
        })
    }

    pub fn get_community_submission(&self, id: &str) -> Result<Option<CommunitySubmission>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, submission_kind, title, summary, contributor, contributor_url, board_type,
                    category, tags_json, tested_on_hardware, status, reviewer_notes,
                    validation_errors, validation_warnings, fingerprint, payload_json,
                    source_instance_version, created_at, reviewed_at
             FROM community_submissions WHERE id = ?1",
        )?;
        stmt.query_row(params![id], Self::map_community_row).optional()
    }

    pub fn find_community_submission_by_fingerprint(
        &self,
        fingerprint: &str,
    ) -> Result<Option<CommunitySubmission>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, submission_kind, title, summary, contributor, contributor_url, board_type,
                    category, tags_json, tested_on_hardware, status, reviewer_notes,
                    validation_errors, validation_warnings, fingerprint, payload_json,
                    source_instance_version, created_at, reviewed_at
             FROM community_submissions WHERE fingerprint = ?1 ORDER BY created_at DESC LIMIT 1",
        )?;
        stmt.query_row(params![fingerprint], Self::map_community_row).optional()
    }

    pub fn list_community_submissions(
        &self,
        status: Option<&str>,
        kind: Option<&str>,
        limit: usize,
    ) -> Result<Vec<CommunitySubmission>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, submission_kind, title, summary, contributor, contributor_url, board_type,
                    category, tags_json, tested_on_hardware, status, reviewer_notes,
                    validation_errors, validation_warnings, fingerprint, payload_json,
                    source_instance_version, created_at, reviewed_at
             FROM community_submissions
             WHERE (?1 IS NULL OR status = ?1)
               AND (?2 IS NULL OR submission_kind = ?2)
             ORDER BY created_at DESC LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![status, kind, limit as i64], Self::map_community_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn count_community_submissions_by_status(&self, status: &str) -> i64 {
        self.conn
            .query_row(
                "SELECT COUNT(*) FROM community_submissions WHERE status = ?1",
                params![status],
                |r| r.get(0),
            )
            .unwrap_or(0)
    }

    pub fn review_community_submission(
        &self,
        id: &str,
        status: &str,
        reviewer_notes: &str,
        reviewed_at: &str,
    ) -> Result<bool, rusqlite::Error> {
        let rows = self.conn.execute(
            "UPDATE community_submissions
             SET status = ?2, reviewer_notes = ?3, reviewed_at = ?4
             WHERE id = ?1",
            params![id, status, reviewer_notes, reviewed_at],
        )?;
        Ok(rows > 0)
    }

    pub fn list_local_projects(
        &self,
        limit: usize,
    ) -> Result<Vec<CommunitySubmission>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, submission_kind, title, summary, contributor, contributor_url, board_type,
                    category, tags_json, tested_on_hardware, status, reviewer_notes,
                    validation_errors, validation_warnings, fingerprint, payload_json,
                    source_instance_version, created_at, reviewed_at
             FROM community_submissions
             WHERE submission_kind = 'project'
               AND (
                 status IN ('local', 'approved')
                 OR (status = 'pending' AND payload_json LIKE '%\"builder_origin\":true%')
               )
             ORDER BY created_at DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], Self::map_community_row)?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn update_community_submission_status(
        &self,
        id: &str,
        status: &str,
    ) -> Result<bool, rusqlite::Error> {
        let rows = self.conn.execute(
            "UPDATE community_submissions SET status = ?2 WHERE id = ?1",
            params![id, status],
        )?;
        Ok(rows > 0)
    }

    pub fn delete_community_submission(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self
            .conn
            .execute("DELETE FROM community_submissions WHERE id = ?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn insert_api_key(
        &self,
        id: &str,
        user_id: &str,
        name: &str,
        key_prefix: &str,
        key_hash: &str,
        created_at: &str,
    ) -> Result<PersonalApiKey, rusqlite::Error> {
        self.conn.execute(
            "INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![id, user_id, name, key_prefix, key_hash, created_at],
        )?;
        Ok(PersonalApiKey {
            id: id.to_string(),
            user_id: user_id.to_string(),
            name: name.to_string(),
            key_prefix: key_prefix.to_string(),
            last_used_at: None,
            created_at: created_at.to_string(),
        })
    }

    pub fn list_api_keys_for_user(&self, user_id: &str) -> Result<Vec<PersonalApiKey>, rusqlite::Error> {
        let mut stmt = self.conn.prepare(
            "SELECT id, user_id, name, key_prefix, last_used_at, created_at
             FROM api_keys WHERE user_id = ?1 ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map(params![user_id], |row| {
            Ok(PersonalApiKey {
                id: row.get(0)?,
                user_id: row.get(1)?,
                name: row.get(2)?,
                key_prefix: row.get(3)?,
                last_used_at: row.get(4)?,
                created_at: row.get(5)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn delete_api_key(&self, id: &str, user_id: &str) -> Result<bool, rusqlite::Error> {
        let rows = self.conn.execute(
            "DELETE FROM api_keys WHERE id = ?1 AND user_id = ?2",
            params![id, user_id],
        )?;
        Ok(rows > 0)
    }

    pub fn get_user_by_api_key_hash(&self, key_hash: &str) -> Result<Option<User>, rusqlite::Error> {
        let row_res: Option<(String, String)> = self
            .conn
            .query_row(
                "SELECT id, user_id FROM api_keys WHERE key_hash = ?1",
                params![key_hash],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((key_id, user_id)) = row_res else {
            return Ok(None);
        };
        let now = Utc::now().to_rfc3339();
        let _ = self.conn.execute(
            "UPDATE api_keys SET last_used_at = ?2 WHERE id = ?1",
            params![key_id, now],
        );
        self.get_user(&user_id)
    }
}
