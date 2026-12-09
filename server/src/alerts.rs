use crate::models::{AlertEvent, AlertRule, NotificationChannel};
use crate::protocol::ServerToUiMsg;
use crate::security::decrypt_secret;
use crate::state::AppState;
use chrono::{DateTime, Utc};
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tracing::warn;

fn alert_cooldown_elapsed(rule: &AlertRule, now: DateTime<Utc>) -> bool {
    if rule.cooldown_s == 0 {
        return true;
    }
    let Some(ref last) = rule.last_fired_at else {
        return true;
    };
    let Ok(dt) = DateTime::parse_from_rfc3339(last) else {
        return true;
    };
    (now - dt.with_timezone(&Utc)).num_seconds() >= rule.cooldown_s as i64
}

/// Inserts an AlertEvent, records an Audit entry, broadcasts over `/ws/ui`,
/// and asynchronously dispatches to all enabled NotificationChannels for the site.
pub async fn fire_alert(
    state: &Arc<AppState>,
    site_id: &str,
    rule_id: Option<&str>,
    device_id: Option<&str>,
    severity: &str,
    title: &str,
    message: &str,
) -> Option<AlertEvent> {
    let now_iso = Utc::now().to_rfc3339();
    let (event, channels, secret_key) = {
        let Ok(db) = state.db.lock() else {
            return None;
        };
        if let Some(rid) = rule_id {
            let _ = db.mark_alert_rule_fired(rid, &now_iso);
        }
        let Ok(ev) = db.insert_alert_event(
            site_id, rule_id, device_id, severity, title, message, &now_iso,
        ) else {
            return None;
        };
        let chans = db
            .list_notification_channels(site_id)
            .unwrap_or_default()
            .into_iter()
            .filter(|c| c.enabled)
            .collect::<Vec<_>>();
        (ev, chans, *db.secret_key())
    };

    state.broadcast_ui(ServerToUiMsg::AlertCreated {
        alert: event.clone(),
    });
    state.record_audit(
        Some(site_id),
        device_id,
        None,
        "system:alerts",
        "alert",
        "alert_fired",
        &format!("[{}] {}: {}", severity.to_uppercase(), title, message),
        json!({
            "alert_id": event.id,
            "rule_id": rule_id,
            "severity": severity,
            "channels_notified": channels.len(),
        }),
    );

    for ch in channels {
        let client = state.http_client.clone();
        let ev_clone = event.clone();
        tokio::spawn(async move {
            if let Err(e) = dispatch_to_channel(&client, &ch, &secret_key, &ev_clone).await {
                warn!("Alert delivery failed for channel '{}' ({}): {}", ch.name, ch.channel_type, e);
            }
        });
    }

    Some(event)
}

/// Evaluates `sensor_high` and `sensor_low` alert rules against fresh telemetry values.
pub async fn evaluate_telemetry_alerts(
    state: &Arc<AppState>,
    site_id: &str,
    device_id: &str,
    device_name: &str,
    component_values: &HashMap<String, (f64, String, String)>, // comp_id -> (val, name, unit)
) {
    if component_values.is_empty() {
        return;
    }
    let now = Utc::now();

    let triggered: Vec<(String, String, String, String)> = {
        let Ok(db) = state.db.lock() else {
            return;
        };
        let Ok(rules) = db.list_alert_rules(site_id) else {
            return;
        };
        let mut hits = Vec::new();
        for rule in rules {
            if !rule.enabled {
                continue;
            }
            if rule.condition_type != "sensor_high"
                && rule.condition_type != "sensor_low"
                && rule.condition_type != "cycle_complete"
            {
                continue;
            }
            if let Some(ref target_dev) = rule.device_id {
                if target_dev != device_id {
                    continue;
                }
            }
            let Some(threshold) = rule.threshold else {
                continue;
            };
            if !alert_cooldown_elapsed(&rule, now) {
                continue;
            }

            for (cid, (val, cname, unit)) in component_values {
                if let Some(ref target_comp) = rule.component_id {
                    if target_comp != cid {
                        continue;
                    }
                }
                if rule.condition_type == "cycle_complete" {
                    let active_thresh = rule
                        .active_threshold
                        .unwrap_or_else(|| (threshold * 2.0).max(threshold + 1.0));
                    let key = format!("{}:{}:{}", rule.id, device_id, cid);
                    if let Ok(mut tracker) = state.cycle_tracker.lock() {
                        if *val >= active_thresh {
                            tracker.entry(key).or_insert(now);
                        } else if *val <= threshold {
                            if let Some(started_at) = tracker.remove(&key) {
                                let elapsed_s = (now - started_at).num_seconds().max(0);
                                if elapsed_s >= rule.min_active_s as i64 {
                                    let dur_txt = if elapsed_s >= 60 {
                                        format!("{}m {}s", elapsed_s / 60, elapsed_s % 60)
                                    } else {
                                        format!("{}s", elapsed_s)
                                    };
                                    hits.push((
                                        rule.id.clone(),
                                        rule.severity.clone(),
                                        rule.name.clone(),
                                        format!(
                                            "{} — {} cycle finished after {} (dropped from ≥{:.1}{} to {:.1}{})",
                                            device_name, cname, dur_txt, active_thresh, unit, val, unit
                                        ),
                                    ));
                                    break;
                                }
                            }
                        }
                    }
                    continue;
                }
                let matched = if rule.condition_type == "sensor_high" {
                    *val > threshold
                } else {
                    *val < threshold
                };
                if matched {
                    let cmp_word = if rule.condition_type == "sensor_high" {
                        "exceeded"
                    } else {
                        "dropped below"
                    };
                    hits.push((
                        rule.id.clone(),
                        rule.severity.clone(),
                        rule.name.clone(),
                        format!(
                            "{} — {} read {:.1}{} ({} threshold {:.1}{})",
                            device_name, cname, val, unit, cmp_word, threshold, unit
                        ),
                    ));
                    break;
                }
            }
        }
        hits
    };

    for (rule_id, severity, title, msg) in triggered {
        let _ = fire_alert(
            state,
            site_id,
            Some(&rule_id),
            Some(device_id),
            &severity,
            &title,
            &msg,
        )
        .await;
    }
}

/// Checks `watchdog_reboot` alert rules when a device reconnects reporting a watchdog reset.
pub async fn handle_watchdog_reboot(
    state: &Arc<AppState>,
    site_id: &str,
    device_id: &str,
    device_name: &str,
    boot_count: u32,
) {
    let now = Utc::now();
    let matched_rule: Option<(String, String, String)> = {
        let Ok(db) = state.db.lock() else {
            return;
        };
        let Ok(rules) = db.list_alert_rules(site_id) else {
            return;
        };
        rules
            .into_iter()
            .find(|r| {
                r.enabled
                    && r.condition_type == "watchdog_reboot"
                    && (r.device_id.is_none() || r.device_id.as_deref() == Some(device_id))
                    && alert_cooldown_elapsed(r, now)
            })
            .map(|r| (r.id, r.severity, r.name))
    };

    let (rid, severity, title) = matched_rule
        .map(|(id, sev, name)| (Some(id), sev, name))
        .unwrap_or_else(|| {
            (
                None,
                "critical".to_string(),
                "Hardware Watchdog Reboot".to_string(),
            )
        });

    let _ = fire_alert(
        state,
        site_id,
        rid.as_deref(),
        Some(device_id),
        &severity,
        &title,
        &format!(
            "Device '{}' ({}) rebooted due to hardware watchdog timeout (boot #{})",
            device_name, device_id, boot_count
        ),
    )
    .await;
}

/// Background monitor checking disconnected devices against their `offline_alert_delay_s` grace window.
pub fn spawn_offline_monitor(state: Arc<AppState>) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(5));
        loop {
            interval.tick().await;
            let now = Utc::now();

            let candidates: Vec<(String, chrono::DateTime<Utc>)> = {
                let Ok(map) = state.disconnected_since.lock() else {
                    continue;
                };
                map.iter().map(|(k, v)| (k.clone(), *v)).collect()
            };

            for (dev_id, dropped_at) in candidates {
                let already_alerted = state
                    .offline_alerted
                    .lock()
                    .map(|s| s.contains(&dev_id))
                    .unwrap_or(false);
                if already_alerted {
                    continue;
                }

                // Skip if device reconnected in the meantime
                if state.sessions.read().await.contains_key(&dev_id) {
                    continue;
                }

                let check = {
                    let Ok(db) = state.db.lock() else {
                        continue;
                    };
                    let Ok(Some(dev)) = db.get_device(&dev_id) else {
                        continue;
                    };
                    if !dev.safety.offline_alert_enabled {
                        continue;
                    }
                    let elapsed = (now - dropped_at).num_seconds();
                    if elapsed < dev.safety.offline_alert_delay_s as i64 {
                        continue;
                    }
                    let rules = db.list_alert_rules(&dev.site_id).unwrap_or_default();
                    let rule_hit = rules
                        .into_iter()
                        .find(|r| {
                            r.enabled
                                && r.condition_type == "device_offline"
                                && (r.device_id.is_none() || r.device_id.as_deref() == Some(&dev.id))
                                && alert_cooldown_elapsed(r, now)
                        });
                    Some((dev, rule_hit, elapsed))
                };

                if let Some((dev, rule_opt, elapsed)) = check {
                    if let Ok(mut alerted) = state.offline_alerted.lock() {
                        alerted.insert(dev.id.clone());
                    }
                    let (rid, severity, title) = match rule_opt {
                        Some(r) => (Some(r.id), r.severity, r.name),
                        None => (
                            None,
                            "critical".to_string(),
                            format!("Device Offline: {}", dev.name),
                        ),
                    };
                    let _ = fire_alert(
                        &state,
                        &dev.site_id,
                        rid.as_deref(),
                        Some(&dev.id),
                        &severity,
                        &title,
                        &format!(
                            "Device '{}' ({}) has been offline for {}s (room: {})",
                            dev.name, dev.id, elapsed, dev.room
                        ),
                    )
                    .await;
                }
            }
        }
    });
}

/// Dispatches an alert payload to a single NotificationChannel (Webhook, Discord, ntfy, or SMTP email relay).
pub async fn dispatch_to_channel(
    client: &reqwest::Client,
    channel: &NotificationChannel,
    secret_key: &[u8; 32],
    event: &AlertEvent,
) -> Result<String, String> {
    let auth_secret = if !channel.auth_secret_enc.is_empty() {
        Some(decrypt_secret(secret_key, &channel.auth_secret_enc))
    } else {
        None
    };

    match channel.channel_type.as_str() {
        "discord" => {
            let color: u32 = match event.severity.as_str() {
                "critical" => 0xEF4444,
                "warning" => 0xF59E0B,
                _ => 0x38BDF8,
            };
            let payload = json!({
                "username": "MCUHive Hub",
                "embeds": [{
                    "title": format!("[{}] {}", event.severity.to_uppercase(), event.title),
                    "description": event.message,
                    "color": color,
                    "fields": [
                        { "name": "Site", "value": event.site_id, "inline": true },
                        { "name": "Device", "value": event.device_id.clone().unwrap_or_else(|| "Site-wide".to_string()), "inline": true }
                    ],
                    "timestamp": event.created_at,
                }]
            });
            let resp = client
                .post(&channel.target_url)
                .json(&payload)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            let status = resp.status();
            if !status.is_success() {
                return Err(format!("Discord HTTP {}", status));
            }
            Ok(format!("Discord delivered (HTTP {})", status.as_u16()))
        }
        "ntfy" => {
            let priority = match event.severity.as_str() {
                "critical" => "urgent",
                "warning" => "high",
                _ => "default",
            };
            let mut req = client
                .post(&channel.target_url)
                .header("Title", format!("MCUHive: {}", event.title))
                .header("Priority", priority)
                .header("Tags", if event.severity == "critical" { "rotating_light" } else { "warning" })
                .body(event.message.clone());
            if let Some(ref secret) = auth_secret {
                if !secret.is_empty() {
                    req = req.header("Authorization", format!("Bearer {}", secret));
                }
            }
            let resp = req.send().await.map_err(|e| e.to_string())?;
            let status = resp.status();
            if !status.is_success() {
                return Err(format!("ntfy HTTP {}", status));
            }
            Ok(format!("ntfy delivered (HTTP {})", status.as_u16()))
        }
        "email_smtp" => {
            let to = channel
                .email_to
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "email_to is required for SMTP channel".to_string())?;
            let from = channel
                .email_from
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("mcuhive@localhost");
            let host_port = channel
                .target_url
                .trim()
                .trim_start_matches("smtp://")
                .trim_start_matches("smtps://");
            send_plain_smtp(host_port, from, to, &event.title, &event.message).await?;
            Ok(format!("SMTP email sent to {}", to))
        }
        _ => {
            // Generic JSON webhook
            let payload = json!({
                "source": "mcuhive",
                "alert_id": event.id,
                "site_id": event.site_id,
                "device_id": event.device_id,
                "severity": event.severity,
                "title": event.title,
                "message": event.message,
                "timestamp": event.created_at,
            });
            let mut req = client.post(&channel.target_url).json(&payload);
            if let Some(ref secret) = auth_secret {
                if !secret.is_empty() {
                    req = req.header("Authorization", format!("Bearer {}", secret));
                }
            }
            let resp = req.send().await.map_err(|e| e.to_string())?;
            let status = resp.status();
            if !status.is_success() {
                return Err(format!("Webhook HTTP {}", status));
            }
            Ok(format!("Webhook delivered (HTTP {})", status.as_u16()))
        }
    }
}

async fn send_plain_smtp(
    host_port: &str,
    from: &str,
    to: &str,
    subject: &str,
    body: &str,
) -> Result<(), String> {
    let stream = tokio::time::timeout(
        std::time::Duration::from_secs(6),
        TcpStream::connect(host_port),
    )
    .await
    .map_err(|_| format!("SMTP connect timeout to {}", host_port))?
    .map_err(|e| format!("SMTP connect error: {}", e))?;

    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let mut line = String::new();
    reader
        .read_line(&mut line)
        .await
        .map_err(|e| e.to_string())?;

    let cmds = [
        "EHLO mcuhive.local\r\n".to_string(),
        format!("MAIL FROM:<{}>\r\n", from),
        format!("RCPT TO:<{}>\r\n", to),
        "DATA\r\n".to_string(),
    ];
    for cmd in cmds {
        write_half
            .write_all(cmd.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        line.clear();
        let _ = reader.read_line(&mut line).await;
    }

    let email_msg = format!(
        "From: <{}>\r\nTo: <{}>\r\nSubject: [MCUHive] {}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n{}\r\n.\r\n",
        from, to, subject, body
    );
    write_half
        .write_all(email_msg.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    line.clear();
    let _ = reader.read_line(&mut line).await;
    let _ = write_half.write_all(b"QUIT\r\n").await;
    Ok(())
}
