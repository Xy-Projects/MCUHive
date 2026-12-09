use crate::models::AutomationRule;
use crate::protocol::{ServerToDeviceMsg, ServerToUiMsg};
use crate::state::AppState;
use chrono::{DateTime, Utc};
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
            if !rule.enabled || rule.source_device_id != source_device_id {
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
}
