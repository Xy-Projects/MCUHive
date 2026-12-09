use crate::models::{CalibrationCurve, ComponentConfig};

/// Applies either standard linear scaling (`raw * scale + offset`) or a configured
/// non-linear calibration curve (polynomial, lookup table, or Steinhart-Hart NTC thermistor).
pub fn apply_calibration(raw: f64, cfg: &ComponentConfig) -> f64 {
    let val = match &cfg.calibration {
        None | Some(CalibrationCurve::Linear) => raw * cfg.scale + cfg.offset,
        Some(CalibrationCurve::Polynomial { coeffs }) => {
            // coeffs = [c0, c1, c2, c3, ...] -> sum(c_i * raw^i)
            let mut acc = 0.0;
            let mut pow = 1.0;
            for &c in coeffs {
                acc += c * pow;
                pow *= raw;
            }
            acc
        }
        Some(CalibrationCurve::LookupTable { points }) => {
            if points.is_empty() {
                raw * cfg.scale + cfg.offset
            } else if points.len() == 1 {
                points[0][1]
            } else {
                let mut sorted = points.clone();
                sorted.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal));
                if raw <= sorted[0][0] {
                    sorted[0][1]
                } else if raw >= sorted[sorted.len() - 1][0] {
                    sorted[sorted.len() - 1][1]
                } else {
                    let mut interpolated = sorted[0][1];
                    for pair in sorted.windows(2) {
                        let (x0, y0) = (pair[0][0], pair[0][1]);
                        let (x1, y1) = (pair[1][0], pair[1][1]);
                        if raw >= x0 && raw <= x1 {
                            let dx = x1 - x0;
                            if dx.abs() < f64::EPSILON {
                                interpolated = y0;
                            } else {
                                let t = (raw - x0) / dx;
                                interpolated = y0 + t * (y1 - y0);
                            }
                            break;
                        }
                    }
                    interpolated
                }
            }
        }
        Some(CalibrationCurve::SteinhartHart {
            a,
            b,
            c,
            r_series_ohms,
            v_ref,
            output_fahrenheit,
        }) => {
            // Standard voltage divider with NTC on low side (or treat raw directly as resistance if > v_ref):
            // V_out = V_ref * R_ntc / (R_series + R_ntc)  =>  R_ntc = R_series * V / (V_ref - V)
            let r_ntc = if raw > 0.0001 && raw < (*v_ref - 0.0001) {
                r_series_ohms * raw / (*v_ref - raw)
            } else if raw >= *v_ref {
                raw // Allow raw resistance in ohms directly
            } else {
                *r_series_ohms
            };
            let ln_r = r_ntc.max(1.0).ln();
            let inv_t = a + b * ln_r + c * ln_r * ln_r * ln_r;
            let temp_k = if inv_t.abs() > 1e-12 { 1.0 / inv_t } else { 298.15 };
            let temp_c = temp_k - 273.15;
            if *output_fahrenheit {
                temp_c * 1.8 + 32.0
            } else {
                temp_c
            }
        }
    };
    (val * 100.0).round() / 100.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_polynomial_and_lookup() {
        let mut cfg = ComponentConfig::default();
        cfg.calibration = Some(CalibrationCurve::Polynomial {
            coeffs: vec![10.0, 2.0, 3.0], // 10 + 2x + 3x^2
        });
        assert_eq!(apply_calibration(2.0, &cfg), 26.0);

        cfg.calibration = Some(CalibrationCurve::LookupTable {
            points: vec![[0.0, 0.0], [1.0, 50.0], [2.0, 100.0]],
        });
        assert_eq!(apply_calibration(0.5, &cfg), 25.0);
        assert_eq!(apply_calibration(1.5, &cfg), 75.0);
    }

    #[test]
    fn test_steinhart_hart_10k_ntc_25c() {
        // Typical 10k NTC @ 25C: R_ntc = 10k, V_out = 1.65V (with V_ref = 3.3V, R_series = 10k)
        let mut cfg = ComponentConfig::default();
        cfg.calibration = Some(CalibrationCurve::SteinhartHart {
            a: 0.001129148,
            b: 0.000234125,
            c: 0.0000000876741,
            r_series_ohms: 10000.0,
            v_ref: 3.3,
            output_fahrenheit: true,
        });
        let f = apply_calibration(1.65, &cfg);
        assert!((f - 77.0).abs() < 0.3, "Expected ~77.0 F, got {}", f);
    }
}
