use crate::db::Database;
use crate::models::{
    Device, EffectivePermissions, HandshakeTestResult, PinLiveState, Site, User,
};
use crate::protocol::{ServerToDeviceMsg, ServerToUiMsg};
use chrono::{DateTime, Utc};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use tokio::sync::{broadcast, mpsc, oneshot, RwLock};

pub struct ConnectedSession {
    pub tx: mpsc::UnboundedSender<ServerToDeviceMsg>,
    pub pin_states: HashMap<String, PinLiveState>,
}

#[derive(Debug, Clone)]
pub struct I2cScanReply {
    pub addresses: Vec<u8>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PinTestReply {
    pub gpio: u8,
    pub ok: bool,
    pub value: Option<f64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AckReply {
    pub ok: bool,
    pub error: Option<String>,
}

pub struct AppState {
    pub db: Mutex<Database>,
    pub sessions: RwLock<HashMap<String, ConnectedSession>>,
    pub ui_tx: broadcast::Sender<ServerToUiMsg>,
    pub i2c_waiters: Mutex<HashMap<String, oneshot::Sender<I2cScanReply>>>,
    pub pin_test_waiters: Mutex<HashMap<String, oneshot::Sender<PinTestReply>>>,
    pub handshake_waiters: Mutex<HashMap<String, oneshot::Sender<HandshakeTestResult>>>,
    pub ack_waiters: Mutex<HashMap<String, oneshot::Sender<AckReply>>>,
    /// Tracks when previously connected devices dropped offline for grace-period alert triggering.
    pub disconnected_since: Mutex<HashMap<String, DateTime<Utc>>>,
    /// Tracks device IDs that already fired an offline alert for their current outage.
    pub offline_alerted: Mutex<HashSet<String>>,
    /// Tracks active appliance cycles (`rule_id:device_id:comp_id -> started_at`) for `cycle_complete` alerts.
    pub cycle_tracker: Mutex<HashMap<String, DateTime<Utc>>>,
    pub http_client: reqwest::Client,
}

impl AppState {
    pub fn new(db: Database) -> Arc<Self> {
        let (ui_tx, _rx) = broadcast::channel(256);
        let http_client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(8))
            .user_agent("MCUHive/0.6.0")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Arc::new(Self {
            db: Mutex::new(db),
            sessions: RwLock::new(HashMap::new()),
            ui_tx,
            i2c_waiters: Mutex::new(HashMap::new()),
            pin_test_waiters: Mutex::new(HashMap::new()),
            handshake_waiters: Mutex::new(HashMap::new()),
            ack_waiters: Mutex::new(HashMap::new()),
            disconnected_since: Mutex::new(HashMap::new()),
            offline_alerted: Mutex::new(HashSet::new()),
            cycle_tracker: Mutex::new(HashMap::new()),
            http_client,
        })
    }

    pub fn record_audit(
        &self,
        site_id: Option<&str>,
        device_id: Option<&str>,
        actor_user_id: Option<&str>,
        actor_name: &str,
        category: &str,
        action: &str,
        summary: &str,
        details: serde_json::Value,
    ) {
        let now_iso = Utc::now().to_rfc3339();
        let details_s = details.to_string();
        if let Ok(db) = self.db.lock() {
            if let Ok(entry) = db.insert_audit_log(
                site_id,
                device_id,
                actor_user_id,
                actor_name,
                category,
                action,
                summary,
                &details_s,
                &now_iso,
            ) {
                let _ = self.ui_tx.send(ServerToUiMsg::AuditAdded { entry });
            }
        }
    }

    pub async fn enrich_device(&self, mut device: Device) -> Device {
        let sessions = self.sessions.read().await;
        if let Some(sess) = sessions.get(&device.id) {
            device.online = true;
            device.pin_states = sess.pin_states.clone();
        } else {
            device.online = false;
        }
        device
    }

    pub async fn list_enriched_devices(&self, site_id: Option<&str>) -> Result<Vec<Device>, String> {
        let devices = {
            let db = self.db.lock().map_err(|e| e.to_string())?;
            db.list_devices(site_id).map_err(|e| e.to_string())?
        };
        let sessions = self.sessions.read().await;
        Ok(devices
            .into_iter()
            .map(|mut d| {
                if let Some(sess) = sessions.get(&d.id) {
                    d.online = true;
                    d.pin_states = sess.pin_states.clone();
                }
                d
            })
            .collect())
    }

    pub async fn list_devices_for_user(
        &self,
        user: &User,
        site_id: Option<&str>,
    ) -> Result<Vec<Device>, String> {
        let raw = self.list_enriched_devices(site_id).await?;
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let mut allowed = Vec::new();
        for mut dev in raw {
            let perm = db
                .effective_device_permissions(user, &dev.id, &dev.site_id)
                .map_err(|e| e.to_string())?;
            if perm.can_view {
                dev.permissions = perm;
                allowed.push(dev);
            }
        }
        Ok(allowed)
    }

    pub fn list_sites_for_user(&self, user: &User) -> Result<Vec<Site>, String> {
        let db = self.db.lock().map_err(|e| e.to_string())?;
        let sites = db.list_sites().map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for mut s in sites {
            let perm = db
                .effective_site_permissions(user, &s.id)
                .map_err(|e| e.to_string())?;
            if user.is_owner || perm.can_view {
                s.permissions = if user.is_owner {
                    EffectivePermissions::full()
                } else {
                    perm
                };
                out.push(s);
            }
        }
        Ok(out)
    }

    pub async fn get_enriched_device(&self, id: &str) -> Result<Option<Device>, String> {
        let device = {
            let db = self.db.lock().map_err(|e| e.to_string())?;
            db.get_device(id).map_err(|e| e.to_string())?
        };
        match device {
            Some(d) => Ok(Some(self.enrich_device(d).await)),
            None => Ok(None),
        }
    }

    pub async fn send_to_device(&self, device_id: &str, msg: ServerToDeviceMsg) -> bool {
        let sessions = self.sessions.read().await;
        if let Some(sess) = sessions.get(device_id) {
            sess.tx.send(msg).is_ok()
        } else {
            false
        }
    }

    pub fn resolve_device_telemetry_ms(&self, device: &Device) -> u32 {
        if let Some(ms) = device.telemetry_interval_ms {
            return ms.clamp(200, 60000);
        }
        let min_comp = device
            .components
            .iter()
            .filter_map(|c| c.config.poll_interval_ms)
            .filter(|&ms| ms >= 150)
            .min();
        if let Some(ms) = min_comp {
            return ms.clamp(200, 60000);
        }
        let site_ms = self
            .db
            .lock()
            .ok()
            .and_then(|db| db.get_site(&device.site_id).ok().flatten())
            .map(|s| s.telemetry_interval_ms)
            .unwrap_or(2000);
        site_ms.clamp(200, 60000)
    }

    pub async fn push_config_to_device(&self, device_id: &str) {
        if let Ok(Some(device)) = self.get_enriched_device(device_id).await {
            let interval_ms = self.resolve_device_telemetry_ms(&device);
            let _ = self
                .send_to_device(
                    device_id,
                    ServerToDeviceMsg::SyncConfig {
                        components: device.components.clone(),
                        safety: device.safety.clone(),
                        telemetry_interval_ms: interval_ms,
                    },
                )
                .await;
            let _ = self.ui_tx.send(ServerToUiMsg::DeviceUpdated { device });
        }
    }

    pub fn broadcast_ui(&self, msg: ServerToUiMsg) {
        let _ = self.ui_tx.send(msg);
    }
}
