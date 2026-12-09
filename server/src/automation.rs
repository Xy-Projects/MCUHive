use crate::models::AutomationRule;
use crate::protocol::{ServerToDeviceMsg, ServerToUiMsg};
use crate::state::AppState;
use chrono::{DateTime, Datelike, Duration as ChronoDuration, Timelike, Utc, Weekday};
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

/// Evaluates a piecewise-linear response curve (e.g., [[70.0, 20.0], [85.0, 100.0]]),
/// clamping outside the endpoint input range.
pub fn evaluate_curve(input: f64, points: &[[f64; 2]]) -> f64 {
    if points.is_empty() {
        return 0.0;
    }
    let mut sorted = points.to_vec();
    sorted.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal));
    if input <= sorted[0][0] {
        return (sorted[0][1] * 10.0).round() / 10.0;
    }
    let last = sorted[sorted.len() - 1];
    if input >= last[0] {
        return (last[1] * 10.0).round() / 10.0;
    }
    for win in sorted.windows(2) {
        let (x0, y0) = (win[0][0], win[0][1]);
        let (x1, y1) = (win[1][0], win[1][1]);
        if input >= x0 && input <= x1 {
            if (x1 - x0).abs() < 1e-9 {
                return (y1 * 10.0).round() / 10.0;
            }
            let t = (input - x0) / (x1 - x0);
            let out = y0 + t * (y1 - y0);
            return (out * 10.0).round() / 10.0;
        }
    }
    (last[1] * 10.0).round() / 10.0
}

fn cooldown_elapsed(rule: &AutomationRule, now: DateTime<Utc>) -> bool {
    if rule.cooldown_s == 0 {
        return true;
    }
    let Some(ref last) = rule.last_triggered_at else {
        return true;
    };
    let Ok(dt) = DateTime::parse_from_rfc3339(last) else {
        return true;
    };
    (now - dt.with_timezone(&Utc)).num_seconds() >= rule.cooldown_s as i64
}

fn compute_rule_output(rule: &AutomationRule, input_val: f64) -> Option<f64> {
    if rule.rule_type == "curve" {
        if rule.curve_points.is_empty() {
            return None;
        }
        let target = evaluate_curve(input_val, &rule.curve_points);
        if let Some(prev) = rule.last_output_value {
            if (target - prev).abs() < rule.min_delta.max(0.0) {
                return None;
            }
        }
        Some(target)
    } else {
        // Threshold rule with hysteresis deadband
        let hyst = rule.hysteresis.abs();
        let triggered = match rule.operator.as_str() {
            "gt" => input_val > rule.threshold,
            "gte" => input_val >= rule.threshold,
            "lt" => input_val < rule.threshold,
            "lte" => input_val <= rule.threshold,
            _ => input_val > rule.threshold,
        };
        let cleared = match rule.operator.as_str() {
            "gt" | "gte" => input_val <= rule.threshold - hyst,
            "lt" | "lte" => input_val >= rule.threshold + hyst,
            _ => input_val <= rule.threshold - hyst,
        };

        let is_currently_active = rule
            .last_output_value
            .map(|v| (v - rule.action_value).abs() < 0.01)
            .unwrap_or(false);

        if triggered && !is_currently_active {
            Some(rule.action_value)
        } else if cleared && is_currently_active {
            rule.reset_value
        } else {
            None
        }
    }
}

/// Evaluates all enabled automation rules in `site_id` whose source component reported a fresh value.
/// Supports cross-device closed-loop control (e.g., sensor on `rpi2` driving a fan/relay on `rpi4`).
pub async fn evaluate_rules_for_telemetry(
    state: &Arc<AppState>,
    site_id: &str,
    source_device_id: &str,
    component_values: &HashMap<String, f64>,
) {
    if component_values.is_empty() {
        return;
    }

    let now = Utc::now();
    let now_iso = now.to_rfc3339();

    struct PendingDispatch {
        rule_id: String,
        rule_name: String,
        source_val: f64,
        target_device_id: String,
        target_component_id: String,
        target_component_name: String,
        target_unit: String,
        clamped_output: f64,
    }

    let dispatches: Vec<PendingDispatch> = {
        let Ok(db) = state.db.lock() else {
            return;
        };
        let Ok(rules) = db.list_automation_rules(site_id) else {
            return;
        };

        let mut list = Vec::new();
        for rule in rules {
            if !rule.enabled || rule.rule_type == "schedule" || rule.source_device_id != source_device_id {
                continue;
            }
            let Some(&input_val) = component_values.get(&rule.source_component_id) else {
                continue;
            };
            if !cooldown_elapsed(&rule, now) {
                continue;
            }
            let Some(raw_output) = compute_rule_output(&rule, input_val) else {
                continue;
            };
            // Look up target component to clamp to its min/max and persist setpoint
            let Ok(Some(target_dev)) = db.get_device(&rule.target_device_id) else {
                continue;
            };
            let Some(target_comp) = target_dev
                .components
                .into_iter()
                .find(|c| c.id == rule.target_component_id)
            else {
                continue;
            };

            let clamped = raw_output
                .clamp(target_comp.config.min_value, target_comp.config.max_value);
            let clamped = (clamped * 10.0).round() / 10.0;

            let mut next_state = target_comp.state.clone();
            next_state.setpoint = Some(clamped);
            next_state.value = Some(clamped);
            next_state.updated_at = Some(now_iso.clone());

            let _ = db.update_component_state(&target_comp.id, &next_state);
            let _ = db.insert_telemetry(
                &rule.target_device_id,
                &target_comp.id,
                "setpoint",
                clamped,
                &target_comp.config.unit,
                &now_iso,
            );
            let _ = db.record_rule_trigger(&rule.id, &now_iso, clamped);

            list.push(PendingDispatch {
                rule_id: rule.id,
                rule_name: rule.name,
                source_val: input_val,
                target_device_id: rule.target_device_id,
                target_component_id: target_comp.id,
                target_component_name: target_comp.name,
                target_unit: target_comp.config.unit,
                clamped_output: clamped,
            });
        }
        list
    };

    for item in dispatches {
        let cmd_id = Uuid::new_v4().to_string();
        let delivered = state
            .send_to_device(
                &item.target_device_id,
                ServerToDeviceMsg::Command {
                    command_id: cmd_id,
                    component_id: item.target_component_id.clone(),
                    action: "set_setpoint".to_string(),
                    value: item.clamped_output,
                },
            )
            .await;

        if let Ok(Some(dev)) = state.get_enriched_device(&item.target_device_id).await {
            state.broadcast_ui(ServerToUiMsg::DeviceUpdated { device: dev });
        }

        state.record_audit(
            Some(site_id),
            Some(&item.target_device_id),
            None,
            &format!("automation:{}", item.rule_name),
            "automation",
            "rule_triggered",
            &format!(
                "Rule '{}' set {} to {}{} (input {:.1}, live={})",
                item.rule_name,
                item.target_component_name,
                item.clamped_output,
                item.target_unit,
                item.source_val,
                delivered
            ),
            json!({
                "rule_id": item.rule_id,
                "source_device_id": source_device_id,
                "source_value": item.source_val,
                "target_device_id": item.target_device_id,
                "target_component_id": item.target_component_id,
                "output_value": item.clamped_output,
                "delivered_live": delivered,
            }),
        );
    }
}

fn parse_hhmm(s: &str) -> Option<u32> {
    let mut parts = s.trim().split(':');
    let h: u32 = parts.next()?.parse().ok()?;
    let m: u32 = parts.next()?.parse().ok()?;
    if h < 24 && m < 60 {
        Some(h * 60 + m)
    } else {
        None
    }
}

fn weekday_code(w: Weekday) -> &'static str {
    match w {
        Weekday::Mon => "mon",
        Weekday::Tue => "tue",
        Weekday::Wed => "wed",
        Weekday::Thu => "thu",
        Weekday::Fri => "fri",
        Weekday::Sat => "sat",
        Weekday::Sun => "sun",
    }
}

/// Converts UTC time to approximate site-local `(Weekday, minutes_since_midnight)` using
/// standard US/EU/APAC IANA timezone rules (including US/EU daylight saving windows).
pub fn site_local_clock(tz: &str, now_utc: DateTime<Utc>) -> (Weekday, u32) {
    let m = now_utc.month();
    let is_us_dst = (4..=10).contains(&m)
        || (m == 3 && now_utc.day() >= 8)
        || (m == 11 && now_utc.day() <= 7);
    let is_eu_dst = (4..=9).contains(&m)
        || (m == 3 && now_utc.day() >= 25)
        || (m == 10 && now_utc.day() <= 25);

    let offset_min: i64 = match tz.trim() {
        "America/New_York" | "US/Eastern" => if is_us_dst { -240 } else { -300 },
        "America/Chicago" | "US/Central" => if is_us_dst { -300 } else { -360 },
        "America/Denver" | "US/Mountain" => if is_us_dst { -360 } else { -420 },
        "America/Phoenix" => -420,
        "America/Los_Angeles" | "US/Pacific" => if is_us_dst { -420 } else { -480 },
        "America/Anchorage" => if is_us_dst { -480 } else { -540 },
        "Pacific/Honolulu" => -600,
        "Europe/London" => if is_eu_dst { 60 } else { 0 },
        "Europe/Berlin" | "Europe/Paris" | "Europe/Amsterdam" => if is_eu_dst { 120 } else { 60 },
        "Asia/Tokyo" => 540,
        "Australia/Sydney" => if is_eu_dst { 600 } else { 660 },
        "UTC" | "Etc/UTC" | "GMT" => 0,
        other => {
            if let Some(rest) = other.strip_prefix("UTC").or_else(|| other.strip_prefix("GMT")) {
                rest.parse::<i64>().unwrap_or(0) * 60
            } else {
                let loc = chrono::Local::now();
                return (loc.weekday(), loc.hour() * 60 + loc.minute());
            }
        }
    };
    let shifted = now_utc + ChronoDuration::minutes(offset_min);
    (shifted.weekday(), shifted.hour() * 60 + shifted.minute())
}

/// Evaluates whether a scheduled daily timer (`start`..`end` HH:MM on `days`) is currently active.
pub fn is_schedule_active(
    start_hhmm: &str,
    end_hhmm: Option<&str>,
    days: &[String],
    weekday: Weekday,
    now_min: u32,
) -> bool {
    let Some(start) = parse_hhmm(start_hhmm) else {
        return false;
    };
    if !days.is_empty() {
        let today = weekday_code(weekday);
        if !days.iter().any(|d| d.eq_ignore_ascii_case(today)) {
            return false;
        }
    }
    match end_hhmm.and_then(parse_hhmm) {
        Some(end) if end > start => now_min >= start && now_min < end,
        Some(end) if end < start => now_min >= start || now_min < end, // Overnight window (e.g. 22:00 -> 06:00)
        _ => now_min == start,
    }
}

/// Background 15-second scheduler evaluating `rule_type == "schedule"` daily appliance timers.
pub fn spawn_schedule_runner(state: Arc<AppState>) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
        loop {
            interval.tick().await;
            let now = Utc::now();
            let now_iso = now.to_rfc3339();

            struct SchedDispatch {
                site_id: String,
                rule_id: String,
                rule_name: String,
                target_device_id: String,
                target_component_id: String,
                target_component_name: String,
                target_unit: String,
                output: f64,
                phase: &'static str,
            }

            let dispatches: Vec<SchedDispatch> = {
                let Ok(db) = state.db.lock() else {
                    continue;
                };
                let Ok(rules) = db.list_enabled_schedule_rules() else {
                    continue;
                };
                let mut out = Vec::new();
                for rule in rules {
                    let Some(ref start_s) = rule.schedule_start else {
                        continue;
                    };
                    let tz = db
                        .get_site(&rule.site_id)
                        .ok()
                        .flatten()
                        .map(|s| s.timezone)
                        .unwrap_or_else(|| "America/New_York".to_string());
                    let (wday, mins) = site_local_clock(&tz, now);
                    let Ok(Some(target_dev)) = db.get_device(&rule.target_device_id) else {
                        continue;
                    };
                    let Some(target_comp) = target_dev
                        .components
                        .into_iter()
                        .find(|c| c.id == rule.target_component_id)
                    else {
                        continue;
                    };
                    let is_momentary = target_comp.config.pulse_ms.unwrap_or(0) > 0;
                    let is_one_shot = is_momentary
                        || rule
                            .schedule_end
                            .as_deref()
                            .map(|s| s.trim().is_empty())
                            .unwrap_or(true);

                    let active = is_schedule_active(
                        start_s,
                        if is_one_shot {
                            None
                        } else {
                            rule.schedule_end.as_deref()
                        },
                        &rule.schedule_days,
                        wday,
                        mins,
                    );

                    let (raw_val, phase) = if is_one_shot {
                        // One-shot daily button tap / servo press: fire ONCE per scheduled start minute!
                        if !active {
                            continue;
                        }
                        if let Some(ref last_ts) = rule.last_triggered_at {
                            if let Ok(dt) = DateTime::parse_from_rfc3339(last_ts) {
                                if (now - dt.with_timezone(&Utc)).num_seconds() < 120 {
                                    continue;
                                }
                            }
                        }
                        (rule.action_value, "timer_tap")
                    } else {
                        let desired = if active {
                            Some((rule.action_value, "timer_on"))
                        } else {
                            rule.reset_value.map(|rv| (rv, "timer_off"))
                        };
                        let Some((rv, ph)) = desired else {
                            continue;
                        };
                        // Only fire on state transitions so manual toggles aren't repeatedly overwritten
                        if let Some(prev) = rule.last_output_value {
                            if (prev - rv).abs() < 0.01 {
                                continue;
                            }
                        } else if !active {
                            // Don't fire an initial OFF transition before the timer ever started
                            continue;
                        }
                        (rv, ph)
                    };

                    let clamped = raw_val
                        .clamp(target_comp.config.min_value, target_comp.config.max_value);
                    let clamped = (clamped * 10.0).round() / 10.0;

                    let mut next_state = target_comp.state.clone();
                    let stored_val = if is_momentary {
                        target_comp.config.min_value
                    } else {
                        clamped
                    };
                    next_state.setpoint = Some(stored_val);
                    next_state.value = Some(stored_val);
                    next_state.updated_at = Some(now_iso.clone());
                    let _ = db.update_component_state(&target_comp.id, &next_state);
                    let _ = db.insert_telemetry(
                        &rule.target_device_id,
                        &target_comp.id,
                        "setpoint",
                        clamped,
                        &target_comp.config.unit,
                        &now_iso,
                    );
                    let _ = db.record_rule_trigger(&rule.id, &now_iso, clamped);

                    out.push(SchedDispatch {
                        site_id: rule.site_id,
                        rule_id: rule.id,
                        rule_name: rule.name,
                        target_device_id: rule.target_device_id,
                        target_component_id: target_comp.id,
                        target_component_name: target_comp.name,
                        target_unit: target_comp.config.unit,
                        output: clamped,
                        phase,
                    });
                }
                out
            };

            for item in dispatches {
                let cmd_id = Uuid::new_v4().to_string();
                let delivered = state
                    .send_to_device(
                        &item.target_device_id,
                        ServerToDeviceMsg::Command {
                            command_id: cmd_id,
                            component_id: item.target_component_id.clone(),
                            action: "set_setpoint".to_string(),
                            value: item.output,
                        },
                    )
                    .await;

                if let Ok(Some(dev)) = state.get_enriched_device(&item.target_device_id).await {
                    state.broadcast_ui(ServerToUiMsg::DeviceUpdated { device: dev });
                }

                state.record_audit(
                    Some(&item.site_id),
                    Some(&item.target_device_id),
                    None,
                    &format!("timer:{}", item.rule_name),
                    "automation",
                    item.phase,
                    &format!(
                        "Timer '{}' set {} to {}{} (live={})",
                        item.rule_name, item.target_component_name, item.output, item.target_unit, delivered
                    ),
                    json!({
                        "rule_id": item.rule_id,
                        "target_device_id": item.target_device_id,
                        "target_component_id": item.target_component_id,
                        "output_value": item.output,
                        "delivered_live": delivered,
                    }),
                );
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fan_curve_interpolation_and_clamping() {
        let curve = vec![[70.0, 20.0], [85.0, 100.0]];
        assert_eq!(evaluate_curve(65.0, &curve), 20.0);
        assert_eq!(evaluate_curve(70.0, &curve), 20.0);
        assert_eq!(evaluate_curve(77.5, &curve), 60.0);
        assert_eq!(evaluate_curve(85.0, &curve), 100.0);
        assert_eq!(evaluate_curve(95.0, &curve), 100.0);
    }

    #[test]
    fn test_daily_schedule_window_and_weekdays() {
        let weekdays = vec!["mon".into(), "wed".into(), "fri".into()];
        // 06:30 -> 08:00 coffee maker timer
        assert!(!is_schedule_active("06:30", Some("08:00"), &weekdays, Weekday::Mon, 6 * 60 + 29));
        assert!(is_schedule_active("06:30", Some("08:00"), &weekdays, Weekday::Mon, 6 * 60 + 30));
        assert!(is_schedule_active("06:30", Some("08:00"), &weekdays, Weekday::Mon, 7 * 60 + 59));
        assert!(!is_schedule_active("06:30", Some("08:00"), &weekdays, Weekday::Mon, 8 * 60));
        assert!(!is_schedule_active("06:30", Some("08:00"), &weekdays, Weekday::Tue, 7 * 60));
        // Overnight window 22:00 -> 06:00
        assert!(is_schedule_active("22:00", Some("06:00"), &[], Weekday::Sun, 23 * 60));
        assert!(is_schedule_active("22:00", Some("06:00"), &[], Weekday::Sun, 2 * 60));
        assert!(!is_schedule_active("22:00", Some("06:00"), &[], Weekday::Sun, 12 * 60));
        // One-shot momentary button tap (no end time -> triggers only during 06:30 minute)
        assert!(!is_schedule_active("06:30", None, &weekdays, Weekday::Mon, 6 * 60 + 29));
        assert!(is_schedule_active("06:30", None, &weekdays, Weekday::Mon, 6 * 60 + 30));
        assert!(!is_schedule_active("06:30", None, &weekdays, Weekday::Mon, 6 * 60 + 31));
    }
}
