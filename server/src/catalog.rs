use crate::models::{
    adc_pico_w_gpios, valid_pico_w_gpios, CalibrationCurve, CatalogHardware,
    CatalogValidationIssue, CompanionHardware, ComponentConfig, ComponentKind, InlineComponent,
    ModulePinGuide, PinBinding, PinRequirement,
};
use flate2::read::GzDecoder;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Read;
use std::sync::OnceLock;

static EMBEDDED_CATALOG_GZ: &[u8] = include_bytes!("../data/catalog_index.json.gz");

#[derive(Debug, Clone, Serialize)]
pub struct CatalogFacet {
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct InterfacingRecipe {
    pub id: String,
    pub name: String,
    pub category: String,
    pub summary: String,
    pub when_to_use: String,
    pub wiring_diagram: String,
    pub pin_mode_hint: Option<String>,
    pub components: Vec<InlineComponent>,
}

#[derive(Debug, Clone, Default)]
pub struct CatalogSearchParams {
    pub q: Option<String>,
    pub category: Option<String>,
    pub source: Option<String>,
    pub kind: Option<String>,
    pub verification: Option<String>,
    pub form_factor: Option<String>,
    pub driver_support: Option<String>,
    pub inline_only: bool,
    pub ready_only: bool,
    pub hide_bare_ic: bool,
    pub limit: usize,
    pub offset: usize,
}

#[derive(Debug, Clone)]
pub struct CatalogSearchResult {
    pub items: Vec<CatalogHardware>,
    pub total: usize,
    pub total_catalog_count: usize,
    pub inline_part_count: usize,
    pub categories: Vec<CatalogFacet>,
    pub sources: Vec<CatalogFacet>,
}

pub struct CatalogIndex {
    pub items: Vec<CatalogHardware>,
    pub by_id: HashMap<String, usize>,
    haystacks: Vec<String>,
}

fn build_haystack(item: &CatalogHardware) -> String {
    let mut s = String::with_capacity(256);
    s.push_str(&item.name);
    s.push(' ');
    s.push_str(&item.part_number);
    s.push(' ');
    s.push_str(&item.manufacturer);
    s.push(' ');
    s.push_str(&item.category);
    s.push(' ');
    s.push_str(&item.description);
    s.push(' ');
    s.push_str(&item.driver_hint);
    s.push(' ');
    s.push_str(&item.source);
    if let Some(ev) = &item.electrical_value {
        s.push(' ');
        s.push_str(ev);
    }
    for addr in &item.i2c_addresses {
        s.push(' ');
        s.push_str(addr);
    }
    s.to_lowercase()
}

fn make_inline_part(
    id: &str,
    catalog_id: Option<&str>,
    name: &str,
    part_type: &str,
    value: &str,
    placement: &str,
    pin_role: Option<&str>,
    quantity: u32,
    notes: &str,
    purchase_url: Option<&str>,
    vendor: Option<&str>,
) -> InlineComponent {
    InlineComponent {
        id: id.to_string(),
        catalog_id: catalog_id.map(String::from),
        name: name.to_string(),
        part_type: part_type.to_string(),
        value: value.to_string(),
        placement: placement.to_string(),
        gpio: None,
        pin_role: pin_role.map(String::from),
        quantity,
        notes: notes.to_string(),
        purchase_url: purchase_url.map(String::from),
        vendor: vendor.map(String::from),
    }
}

fn enrich_flagship_item(item: &mut CatalogHardware) {
    match item.id.as_str() {
        "emc2101_fan" => {
            item.i2c_addresses = vec!["0x4C".into()];
        }
        "bme280_climate" => {
            item.i2c_addresses = vec!["0x76".into(), "0x77".into()];
        }
        "mcp9808_temp" => {
            item.i2c_addresses = vec!["0x18".into(), "0x19".into(), "0x1A".into(), "0x1B".into()];
        }
        "sht40_climate" => {
            item.i2c_addresses = vec!["0x44".into(), "0x45".into()];
        }
        "aht20_climate" => {
            item.i2c_addresses = vec!["0x38".into()];
        }
        "scd40_co2" => {
            item.i2c_addresses = vec!["0x62".into()];
        }
        "sparkfun_qwiic_relay" => {
            item.i2c_addresses = vec!["0x18".into(), "0x19".into()];
        }
        "stemma_soil_moisture" => {
            item.i2c_addresses = vec!["0x36".into(), "0x37".into(), "0x38".into(), "0x39".into()];
        }
        "ina219_power" => {
            item.i2c_addresses = vec!["0x40".into(), "0x41".into(), "0x44".into(), "0x45".into()];
        }
        "ds18b20_temp" => {
            item.default_inline_components = vec![make_inline_part(
                "inl_ds18_pu",
                Some("passive_res_4_7k"),
                "4.7 kΩ 1/4W 1% Metal Film Resistor",
                "resistor",
                "4.7 kΩ",
                "pull_up",
                Some("data"),
                1,
                "Required 1-Wire pull-up connected between Yellow DQ data pin and 3V3 (Pin 36).",
                Some("https://www.adafruit.com/product/4293"),
                Some("Adafruit"),
            )];
        }
        "ntc_10k_3950" => {
            item.default_inline_components = vec![make_inline_part(
                "inl_ntc_div",
                Some("passive_res_10k"),
                "10 kΩ 1/4W 1% Metal Film Resistor",
                "resistor",
                "10 kΩ 1%",
                "voltage_divider",
                Some("adc"),
                1,
                "Precision upper divider resistor between 3V3(OUT) (Pin 36) and ADC pin (GP26) for Steinhart-Hart calculation.",
                Some("https://www.adafruit.com/product/4293"),
                Some("Adafruit"),
            )];
        }
        "tmp36_temp" => {
            item.default_inline_components = vec![make_inline_part(
                "inl_tmp36_cap",
                Some("passive_cap_100nf"),
                "100 nF (0.1 µF) 50V X7R Ceramic Capacitor",
                "capacitor",
                "100 nF",
                "decoupling",
                Some("power"),
                1,
                "Recommended decoupling cap across TMP36 +V and GND to reduce ADC noise.",
                Some("https://www.adafruit.com/product/753"),
                Some("Adafruit"),
            )];
        }
        "neopixel_ws2812b" => {
            item.default_inline_components = vec![
                make_inline_part(
                    "inl_np_res",
                    Some("passive_res_330_ohm"),
                    "330 Ω 1/4W 1% Metal Film Resistor",
                    "resistor",
                    "330 Ω",
                    "inline_series",
                    Some("data"),
                    1,
                    "Data-line protection resistor wired inline before the first NeoPixel DIN pin.",
                    Some("https://www.adafruit.com/product/4293"),
                    Some("Adafruit"),
                ),
                make_inline_part(
                    "inl_np_cap",
                    Some("passive_cap_1000uf_elec"),
                    "1000 µF 16V–25V Electrolytic Capacitor",
                    "capacitor",
                    "1000 µF",
                    "decoupling",
                    Some("power"),
                    1,
                    "Bulk reservoir cap across external +5V and GND at strip power feed to absorb turn-on spikes.",
                    Some("https://www.adafruit.com/product/1589"),
                    Some("Adafruit"),
                ),
                make_inline_part(
                    "inl_np_lvl",
                    Some("passive_basic_74ahct125"),
                    "74AHCT125 Quad 3.3V-to-5V High-Speed Level Shifter",
                    "level_shifter",
                    "3.3V → 5V",
                    "level_shift",
                    Some("data"),
                    1,
                    "Shifts Pico 3.3V data signal up to 5V logic for reliable long-strip NeoPixel timing.",
                    Some("https://www.adafruit.com/product/1787"),
                    Some("Adafruit"),
                ),
            ];
        }
        "noctua_nfp12_12v" => {
            item.default_inline_components = vec![make_inline_part(
                "inl_fan_lvl",
                Some("passive_basic_74ahct125"),
                "74AHCT125 Quad 3.3V-to-5V High-Speed Level Shifter",
                "level_shifter",
                "3.3V → 5V",
                "level_shift",
                Some("pwm"),
                1,
                "Optional: boosts 3.3V GP2 PWM signal to 5V for strict Intel 4-pin fan spec.",
                Some("https://www.adafruit.com/product/1787"),
                Some("Adafruit"),
            )];
        }
        "dc_fan_mosfet" | "mosfet_pwm_dimmer" => {
            item.default_inline_components = vec![make_inline_part(
                "inl_mosfet_flyback",
                Some("passive_diode_1n4007"),
                "1N4007 Rectifier / Flyback Diode (1000V 1A)",
                "diode",
                "1N4007",
                "flyback",
                Some("power"),
                1,
                "Place anti-parallel across inductive DC fan/motor/solenoid loads (cathode band to +V).",
                Some("https://www.adafruit.com/product/755"),
                Some("Adafruit"),
            )];
        }
        _ => {}
    }

    // All hand-curated Rust flagship entries are Verified + Native/Generic Pico-ready
    item.verification = "verified".to_string();
    item.form_factor = if item.is_inline_part || item.kind == ComponentKind::PassiveComponent {
        "passive".to_string()
    } else if matches!(
        item.kind,
        ComponentKind::FanController | ComponentKind::RelaySwitch
    ) || item.category == "Motors, Servos & Actuators"
    {
        "module".to_string()
    } else {
        "breakout".to_string()
    };
    item.driver_support = match item.id.as_str() {
        "emc2101_fan"
        | "bme280_climate"
        | "mcp9808_temp"
        | "sht40_climate"
        | "aht20_climate"
        | "ina219_power"
        | "sparkfun_qwiic_relay"
        | "neopixel_ws2812b"
        | "ds18b20_temp" => "native".to_string(),
        "scd40_co2" | "stemma_soil_moisture" => "wiring_only".to_string(),
        _ => "generic_io".to_string(),
    };

    // Auto-populate structured pin_guide for flagship catalog items so every card has a Pin-by-Pin Wiring Guide
    if item.pin_guide.is_empty() {
        ensure_pin_guide(item);
    }
}

pub fn ensure_pin_guide(item: &mut CatalogHardware) {
    if !item.pin_guide.is_empty() || item.pin_requirements.is_empty() {
        return;
    }
    let phys_pin = |g: u8| -> Option<u8> {
        match g {
            0 => Some(1), 1 => Some(2), 2 => Some(4), 3 => Some(5), 4 => Some(6),
            5 => Some(7), 6 => Some(9), 7 => Some(10), 8 => Some(11), 9 => Some(12),
            10 => Some(14), 11 => Some(15), 12 => Some(16), 13 => Some(17),
            14 => Some(19), 15 => Some(20), 16 => Some(21), 17 => Some(22),
            18 => Some(24), 19 => Some(25), 20 => Some(26), 21 => Some(27),
            22 => Some(29), 26 => Some(31), 27 => Some(32), 28 => Some(34),
            _ => None,
        }
    };
    let low_sv = item.supply_voltage.to_lowercase();
    let is_5v = (low_sv.contains("5v") || low_sv.contains("vbus")) && !low_sv.contains("3.3v");
    let is_ext = low_sv.contains("12v") || low_sv.contains("24v") || low_sv.contains("external");
    let is_adc = item
        .pin_requirements
        .iter()
        .all(|p| p.mode == "adc" || p.mode == "adc_ac_rms" || p.mode == "adc_4_20ma");

    if is_ext {
        item.pin_guide.push(ModulePinGuide {
            pin: "V+ / VMOT".into(),
            target: "External Power Supply (+)".into(),
            category: "external".into(),
            pin_role: None,
            notes: format!(
                "External power rail ({}) — do not feed directly from Pico 3V3.",
                item.supply_voltage
            ),
        });
    }
    item.pin_guide.push(ModulePinGuide {
        pin: if is_5v { "VCC / 5V".into() } else { "VCC / 3V3".into() },
        target: if is_5v {
            "Pico VBUS 5V (Pin 40) or Ext 5V".into()
        } else {
            "Pico 3V3 (Pin 36)".into()
        },
        category: "power".into(),
        pin_role: None,
        notes: format!("Logic/board supply ({}).", item.supply_voltage),
    });
    item.pin_guide.push(ModulePinGuide {
        pin: "GND".into(),
        target: if is_adc {
            "Pico AGND (Pin 33)".into()
        } else {
            "Pico GND (Pin 38)".into()
        },
        category: "ground".into(),
        pin_role: None,
        notes: if is_adc {
            "Analog ground reference for cleaner ADC readings.".into()
        } else {
            "Common ground shared with Pico and any external PSU.".into()
        },
    });
    for pr in &item.pin_requirements {
        let p_str = phys_pin(pr.recommended_gpio)
            .map(|p| format!("Pico GP{} (Pin {})", pr.recommended_gpio, p))
            .unwrap_or_else(|| format!("Pico GP{}", pr.recommended_gpio));
        item.pin_guide.push(ModulePinGuide {
            pin: pr.role.to_uppercase(),
            target: p_str,
            category: "gpio".into(),
            pin_role: Some(pr.role.clone()),
            notes: format!("{} ({}).", pr.label, pr.mode),
        });
    }
    if item.kind == ComponentKind::RelaySwitch {
        item.pin_guide.push(ModulePinGuide {
            pin: "COM / NO / NC".into(),
            target: "External Switched Load".into(),
            category: "external".into(),
            pin_role: None,
            notes: "Isolated relay output contacts — connect your external AC/DC load here, NOT to Pico.".into(),
        });
    }
}

/// Validates a catalog hardware definition against Pico W / Pico 2 W electrical & schema invariants.
pub fn validate_catalog_item(item: &CatalogHardware, item_index: usize) -> Vec<CatalogValidationIssue> {
    let mut issues = Vec::new();
    let valid_gpios = valid_pico_w_gpios();
    let adc_gpios = adc_pico_w_gpios();
    let valid_modes = [
        "pwm",
        "digital_out",
        "digital_in",
        "adc",
        "adc_ac_rms",
        "adc_4_20ma",
        "pulse_in",
        "pulse_counter",
        "i2c_sda",
        "i2c_scl",
        "onewire",
        "ultrasonic_1pin",
        "ultrasonic_echo",
        "uart_tx",
        "uart_rx",
        "quadrature_a",
        "quadrature_b",
    ];
    let push = |issues: &mut Vec<CatalogValidationIssue>, severity: &str, field: &str, msg: String| {
        issues.push(CatalogValidationIssue {
            item_index,
            item_id: item.id.clone(),
            item_name: item.name.clone(),
            severity: severity.to_string(),
            field: field.to_string(),
            message: msg,
        });
    };

    if item.name.trim().is_empty() {
        push(&mut issues, "error", "name", "Part name cannot be empty.".into());
    }
    if item.category.trim().is_empty() {
        push(&mut issues, "warning", "category", "Missing category; recommended to classify part.".into());
    }

    let mut seen_rec: HashSet<u8> = HashSet::new();
    for pr in &item.pin_requirements {
        if pr.role.trim().is_empty() {
            push(&mut issues, "error", "pin_requirements", "Pin requirement is missing a role name.".into());
        }
        if !valid_modes.contains(&pr.mode.as_str()) {
            push(
                &mut issues,
                "error",
                "pin_requirements",
                format!("Unsupported pin mode '{}' on role '{}'.", pr.mode, pr.role),
            );
        }
        if !valid_gpios.contains(&pr.recommended_gpio) {
            push(
                &mut issues,
                "error",
                "pin_requirements",
                format!("Invalid Raspberry Pi Pico GPIO GP{} on role '{}'.", pr.recommended_gpio, pr.role),
            );
        } else if !seen_rec.insert(pr.recommended_gpio) {
            push(
                &mut issues,
                "error",
                "pin_requirements",
                format!("Duplicate recommended_gpio GP{} within the same part.", pr.recommended_gpio),
            );
        }
        if pr.mode == "adc" || pr.mode == "adc_ac_rms" || pr.mode == "adc_4_20ma" {
            if !adc_gpios.contains(&pr.recommended_gpio) {
                push(
                    &mut issues,
                    "error",
                    "pin_requirements",
                    format!(
                        "ADC mode '{}' on role '{}' requires GP26, GP27, or GP28 (got GP{}).",
                        pr.mode, pr.role, pr.recommended_gpio
                    ),
                );
            }
            if pr.allowed_gpios.iter().any(|g| !adc_gpios.contains(g)) {
                push(
                    &mut issues,
                    "error",
                    "pin_requirements",
                    format!("ADC role '{}' lists non-ADC pins in allowed_gpios (only GP26–GP28 support ADC).", pr.role),
                );
            }
        } else if pr.allowed_gpios.iter().any(|g| !valid_gpios.contains(g)) {
            push(
                &mut issues,
                "error",
                "pin_requirements",
                format!("Role '{}' contains invalid Pico GPIOs in allowed_gpios.", pr.role),
            );
        }
    }

    // Unit sanity check
    let blob_l = format!("{} {} {}", item.name, item.description, item.part_number).to_lowercase();
    if item.default_config.unit == "°F"
        && item.kind != ComponentKind::TemperatureSensor
        && !["temp", "therm", "bme", "bmp", "sht", "dht", "aht", "ds18", "mcp98", "tmp", "ntc", "mlx906", "max6675", "ds3231"]
            .iter()
            .any(|k| blob_l.contains(k))
    {
        push(
            &mut issues,
            "warning",
            "default_config.unit",
            "Non-temperature part uses unit '°F' — verify unit/scale/offset.".into(),
        );
    }

    // 5V-only safety check
    let sv_l = item.supply_voltage.to_lowercase();
    let is_5v_only = (sv_l.contains("5v") || sv_l.contains("5.0v"))
        && !["3.3", "3v3", "1.8v", "2.5v", "passive", "diode", "regulator", "buck", "→", "↔"]
            .iter()
            .any(|k| sv_l.contains(k));
    if is_5v_only && !item.is_inline_part && !item.pin_requirements.is_empty() {
        let wn_l = item.wiring_notes.to_lowercase();
        let has_prot = !item.default_inline_components.is_empty()
            || !item.companion_hardware.is_empty()
            || ["3.3v", "level", "divider", "2n2222", "bss138", "74ahct"]
                .iter()
                .any(|k| wn_l.contains(k));
        if !has_prot {
            push(
                &mut issues,
                "warning",
                "wiring_notes",
                "5V-only module has no 3.3V Pico GPIO protection note or inline level-shifter/divider recipe.".into(),
            );
        }
    }

    if !item.pin_requirements.is_empty() && item.pin_guide.is_empty() {
        push(
            &mut issues,
            "warning",
            "pin_guide",
            "No pin_guide provided — MCUHive will auto-synthesize basic pin-by-pin wiring rows on import.".into(),
        );
    }

    issues
}

/// Gold-standard documented catalog pack template for users authoring or importing custom hardware packs.
pub fn catalog_pack_template() -> serde_json::Value {
    serde_json::json!({
        "schema_version": 1,
        "pack_kind": "mcuhive_catalog_pack",
        "notes": "MCUHive Gold-Standard Custom Hardware Pack Template. Edit or replace these 3 annotated examples and import via Catalog -> Import Pack. Built-in IDs can also be overridden locally by reusing their id.",
        "items": [
            {
                "id": "custom_example_i2c_bme280",
                "name": "Example: BME280 I2C Temp/Humidity/Pressure Breakout",
                "manufacturer": "Bosch / Generic",
                "part_number": "GY-BME280-3.3",
                "category": "Temperature & Climate",
                "kind": "temperature_sensor",
                "description": "3.3V I2C environmental sensor breakout with native MCUHive MicroPython driver support.",
                "supply_voltage": "3.3V DC (Pico 3V3 Pin 36)",
                "wiring_notes": "VCC -> Pico 3V3 (Pin 36), GND -> Pin 38, SDA -> GP4 (Pin 6), SCL -> GP5 (Pin 7), CSB -> 3V3 (I2C mode), SDO -> GND (0x76) or 3V3 (0x77).",
                "formula_description": "Raw °C × 1.8 + 32 -> °F",
                "driver_hint": "bme280_i2c",
                "purchase_url": "https://www.adafruit.com/product/2652",
                "vendor": "Adafruit",
                "datasheet_url": "https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/bst-bme280-ds002.pdf",
                "i2c_addresses": ["0x76", "0x77"],
                "source": "Custom",
                "verification": "verified",
                "form_factor": "breakout",
                "driver_support": "native",
                "is_inline_part": false,
                "pin_requirements": [
                    { "role": "sda", "label": "I2C SDA", "mode": "i2c_sda", "recommended_gpio": 4, "allowed_gpios": [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 26], "required": true },
                    { "role": "scl", "label": "I2C SCL", "mode": "i2c_scl", "recommended_gpio": 5, "allowed_gpios": [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 27], "required": true }
                ],
                "pin_guide": [
                    { "pin": "VCC", "target": "Pico 3V3 (Pin 36)", "category": "power", "notes": "3.3V regulated supply." },
                    { "pin": "GND", "target": "Pico GND (Pin 38)", "category": "ground", "notes": "Common ground." },
                    { "pin": "SDA", "target": "Pico GP4 (Pin 6)", "category": "gpio", "pin_role": "sda", "notes": "I2C data line." },
                    { "pin": "SCL", "target": "Pico GP5 (Pin 7)", "category": "gpio", "pin_role": "scl", "notes": "I2C clock line." },
                    { "pin": "CSB", "target": "Tie to Pico 3V3 (Pin 36)", "category": "tie", "notes": "Pull HIGH to enable I2C mode." },
                    { "pin": "SDO", "target": "Tie to GND (0x76) or 3V3 (0x77)", "category": "tie", "notes": "Selects I2C address." }
                ],
                "companion_hardware": [],
                "default_inline_components": [],
                "default_config": { "unit": "°F", "scale": 1.8, "offset": 32.0, "min_value": -40.0, "max_value": 185.0, "poll_interval_ms": 2000, "invert": false },
                "secondary_unit": "%RH"
            },
            {
                "id": "custom_example_5v_sensor_divider",
                "name": "Example: 5V Ultrasonic / Analog Module with 3.3V Divider",
                "manufacturer": "Generic",
                "part_number": "MY-5V-SENSOR",
                "category": "Distance & Proximity",
                "kind": "analog_sensor",
                "description": "Template showing how to declare a 5V-powered sensor with mandatory 3.3V Pico protection passives.",
                "supply_voltage": "5V DC (Pico VBUS Pin 40) — protect 5V output with divider",
                "wiring_notes": "Power VCC from Pico VBUS 5V (Pin 40) and GND to Pin 38. Scale 5V OUT down to 3.0V via 2.2 kΩ + 3.3 kΩ resistor divider before Pico GP26 (ADC0).",
                "formula_description": "V_adc × (5.5 / 3.3) = original 0–5V sensor voltage",
                "driver_hint": "adc_generic",
                "i2c_addresses": [],
                "source": "Custom",
                "verification": "verified",
                "form_factor": "module",
                "driver_support": "generic_io",
                "is_inline_part": false,
                "pin_requirements": [
                    { "role": "adc", "label": "Scaled Analog Out (ADC0)", "mode": "adc", "recommended_gpio": 26, "allowed_gpios": [26, 27, 28], "required": true }
                ],
                "pin_guide": [
                    { "pin": "VCC", "target": "Pico VBUS 5V (Pin 40)", "category": "power", "notes": "5V module supply." },
                    { "pin": "GND", "target": "Pico AGND (Pin 33)", "category": "ground", "notes": "Analog ground reference." },
                    { "pin": "OUT", "target": "Pico GP26 (Pin 31) via 2.2k/3.3k divider", "category": "gpio", "pin_role": "adc", "notes": "Never feed raw 5V directly into a Pico GPIO!" }
                ],
                "companion_hardware": [],
                "default_inline_components": [
                    { "id": "ex_r_top", "catalog_id": "passive_res_2_2k", "name": "2.2 kΩ 1/4W 1% Metal Film Resistor", "part_type": "resistor", "value": "2.2 kΩ", "placement": "voltage_divider", "pin_role": "adc", "quantity": 1, "notes": "Series from 5V sensor OUT to GP26." },
                    { "id": "ex_r_bot", "catalog_id": "passive_res_3_3k", "name": "3.3 kΩ 1/4W 1% Metal Film Resistor", "part_type": "resistor", "value": "3.3 kΩ", "placement": "voltage_divider", "pin_role": "adc", "quantity": 1, "notes": "From GP26 to AGND (scales 5V -> 3.0V)." }
                ],
                "default_config": { "unit": "V", "scale": 1.6667, "offset": 0.0, "min_value": 0.0, "max_value": 5.0, "poll_interval_ms": 1000, "invert": false }
            }
        ]
    })
}

pub fn catalog_index() -> &'static CatalogIndex {
    static INDEX: OnceLock<CatalogIndex> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut items = flagship_catalog();
        for item in &mut items {
            enrich_flagship_item(item);
        }

        let mut by_id: HashMap<String, usize> = HashMap::with_capacity(5200);
        for (idx, it) in items.iter().enumerate() {
            by_id.insert(it.id.clone(), idx);
        }

        let mut gz = GzDecoder::new(EMBEDDED_CATALOG_GZ);
        let mut raw = String::new();
        if gz.read_to_string(&mut raw).is_ok() {
            if let Ok(extra) = serde_json::from_str::<Vec<CatalogHardware>>(&raw) {
                items.reserve(extra.len());
                for it in extra {
                    if !by_id.contains_key(&it.id) {
                        let idx = items.len();
                        by_id.insert(it.id.clone(), idx);
                        items.push(it);
                    }
                }
            }
        }

        enrich_intermediate_catalog(&mut items, &mut by_id);

        let haystacks = items.iter().map(build_haystack).collect();
        CatalogIndex {
            items,
            by_id,
            haystacks,
        }
    })
}

fn make_discrete_catalog_part(
    id: &str,
    name: &str,
    manufacturer: &str,
    part_number: &str,
    category: &str,
    description: &str,
    supply_voltage: &str,
    wiring_notes: &str,
    electrical_value: &str,
    purchase_url: &str,
    vendor: &str,
    pin_guide: Vec<ModulePinGuide>,
) -> CatalogHardware {
    CatalogHardware {
        id: id.to_string(),
        name: name.to_string(),
        manufacturer: manufacturer.to_string(),
        part_number: part_number.to_string(),
        category: category.to_string(),
        kind: ComponentKind::PassiveComponent,
        description: description.to_string(),
        supply_voltage: supply_voltage.to_string(),
        wiring_notes: wiring_notes.to_string(),
        formula_description: String::new(),
        driver_hint: "passive_component".to_string(),
        purchase_url: Some(purchase_url.to_string()),
        vendor: Some(vendor.to_string()),
        datasheet_url: None,
        image_url: None,
        i2c_addresses: Vec::new(),
        source: "Curated".to_string(),
        verification: "verified".to_string(),
        form_factor: "passive".to_string(),
        driver_support: "generic_io".to_string(),
        electrical_value: Some(electrical_value.to_string()),
        is_inline_part: true,
        pin_requirements: Vec::new(),
        pin_guide,
        companion_hardware: Vec::new(),
        default_inline_components: Vec::new(),
        default_config: ComponentConfig {
            unit: "".to_string(),
            scale: 1.0,
            offset: 0.0,
            min_value: 0.0,
            max_value: 100.0,
            pwm_freq_hz: None,
            poll_interval_ms: None,
            pulse_ms: None,
            invert: false,
            calibration: None,
            ..Default::default()
        },
        secondary_unit: None,
        custom: false,
    }
}

/// Ensures every intermediate board, connector harness, and discrete jellybean substitute referenced
/// in interactive schematics has a complete catalog entry with buy links and pinout metadata.
fn enrich_intermediate_catalog(items: &mut Vec<CatalogHardware>, by_id: &mut HashMap<String, usize>) {
    let extra_parts = vec![
        make_discrete_catalog_part(
            "passive_basic_srd05_relay",
            "SRD-05VDC-SL-C Bare 5V SPDT Relay (10A, Through-Hole)",
            "Songle / Omron G5LE",
            "SRD-05VDC-SL-C",
            "Relays & Solid-State Switches",
            "Ubiquitous ~$0.50 bare 5V SPDT through-hole relay. Pair with a 2N2222A NPN transistor, 1 kΩ base resistor, and 1N4007 flyback diode across the coil to replace pre-built relay modules.",
            "5V Coil (~71 mA)",
            "Wire one coil pin to +5V, the other coil pin to 2N2222A Collector, and put a 1N4007 flyback diode across the coil (striped cathode to +5V). Contacts COM / NO / NC are galvanically isolated.",
            "5V SPDT 10A",
            "https://www.digikey.com/en/products/result?keywords=SRD-05VDC-SL-C",
            "DigiKey",
            vec![
                ModulePinGuide { pin: "COIL+".into(), target: "MCU 5V Rail (+ 1N4007 Cathode)".into(), category: "power".into(), pin_role: None, notes: "Supply 5V to coil; diode stripe faces +5V".into() },
                ModulePinGuide { pin: "COIL-".into(), target: "2N2222A Collector (+ 1N4007 Anode)".into(), category: "external".into(), pin_role: None, notes: "Never drive coil directly from a 3.3V GPIO!".into() },
                ModulePinGuide { pin: "COM".into(), target: "Isolated Load Common".into(), category: "external".into(), pin_role: None, notes: "Dry contact — isolated from MCU GND".into() },
                ModulePinGuide { pin: "NO".into(), target: "Isolated Load Normally-Open".into(), category: "external".into(), pin_role: None, notes: "Closes when coil is energized".into() },
            ],
        ),
        make_discrete_catalog_part(
            "passive_basic_gl5528_ldr",
            "GL5528 CdS Photoresistor (Light-Dependent Resistor / LDR)",
            "Generic / Adafruit",
            "GL5528",
            "Light & Optical Sensors",
            "Classic 5 mm CdS photocell (~10 kΩ lit, >1 MΩ dark). Wire with a 10 kΩ divider resistor to 3.3V/GND and tape over any appliance indicator LED for zero-opening brew/status monitoring.",
            "Passive (3.3V or 5V Divider)",
            "Connect one leg to MCU 3V3 (or 5V), the other leg to MCU ADC + a 10 kΩ pull-down resistor to AGND (add 100 nF cap across ADC–AGND to smooth 60 Hz LED flicker).",
            "10 kΩ–1 MΩ LDR",
            "https://www.adafruit.com/product/161",
            "Adafruit",
            vec![
                ModulePinGuide { pin: "Lead 1".into(), target: "MCU 3V3 Rail".into(), category: "power".into(), pin_role: None, notes: "Non-polarized photocell".into() },
                ModulePinGuide { pin: "Lead 2".into(), target: "MCU ADC Pin (with 10 kΩ to AGND)".into(), category: "gpio".into(), pin_role: Some("adc".into()), notes: "Voltage rises cleanly when LED turns ON".into() },
            ],
        ),
        make_discrete_catalog_part(
            "passive_basic_iot_power_relay",
            "Digital Loggers IoT Power Relay (UL-Listed Enclosed 120VAC Outlet)",
            "Digital Loggers",
            "IOT-RELAY-II",
            "Relays & Solid-State Switches",
            "Safe, UL-listed enclosed 120VAC power strip with 3–48VDC isolated trigger terminals (1 normally-ON, 2 normally-OFF, 1 always-ON outlet). Zero exposed mains wiring required.",
            "3.3V–48VDC Trigger (<1 mA) / 120VAC Load",
            "Connect CTRL (+) directly to any 3.3V or 5V MCU GPIO and CTRL (-) to MCU GND. Plug your appliance into a Normally-OFF outlet — no bare AC wiring!",
            "120VAC 12A UL Enclosed",
            "https://www.sparkfun.com/products/14236",
            "SparkFun",
            vec![
                ModulePinGuide { pin: "CTRL (+)".into(), target: "MCU GPIO Output (3.3V or 5V)".into(), category: "gpio".into(), pin_role: Some("relay".into()), notes: "Built-in current-limiting & isolation".into() },
                ModulePinGuide { pin: "CTRL (-)".into(), target: "MCU GND".into(), category: "ground".into(), pin_role: None, notes: "Control side is optically isolated from 120VAC".into() },
                ModulePinGuide { pin: "Switched AC".into(), target: "Appliance AC Plug (Normally-OFF Outlet)".into(), category: "external".into(), pin_role: None, notes: "UL-listed enclosed AC switching".into() },
            ],
        ),
        make_discrete_catalog_part(
            "passive_basic_lm393_comp",
            "LM393 Dual Differential Voltage Comparator (DIP-8, 2V–36V)",
            "Texas Instruments / ON Semi",
            "LM393P",
            "Basic Electronic Components",
            "Jellybean ~$0.25 dual open-collector comparator IC. Converts differential RS-422/encoder signals or analog thresholds cleanly into 3.3V or 5V MCU logic with a single pull-up resistor.",
            "2.0V–36V Single Supply (Open-Collector Out)",
            "Power Pin 8 from 3.3V or 5V, Pin 4 to GND, add a 4.7 kΩ–10 kΩ pull-up from Output (Pin 1 / Pin 7) to your MCU's logic rail (3.3V or 5V) so output voltage automatically matches the MCU!",
            "LM393 DIP-8",
            "https://www.digikey.com/en/products/result?keywords=LM393P",
            "DigiKey",
            vec![
                ModulePinGuide { pin: "Pin 8 (VCC)".into(), target: "MCU 3V3 or 5V Rail".into(), category: "power".into(), pin_role: None, notes: "Wide 2–36V supply range".into() },
                ModulePinGuide { pin: "Pin 4 (GND)".into(), target: "MCU GND".into(), category: "ground".into(), pin_role: None, notes: "Common ground".into() },
                ModulePinGuide { pin: "Pin 1 / 7 (OUT)".into(), target: "MCU GPIO (with 4.7 kΩ pull-up to logic V)".into(), category: "gpio".into(), pin_role: None, notes: "Open-collector output safely level-shifts to 3.3V".into() },
                ModulePinGuide { pin: "Pin 3/2 & 5/6".into(), target: "Differential (+ / -) Signal Inputs".into(), category: "external".into(), pin_role: None, notes: "Add 120 Ω across differential inputs for RS-422".into() },
            ],
        ),
        make_discrete_catalog_part(
            "passive_basic_reed_switch",
            "Magnetic Reed Switch Sensor (Normally-Open Door / Garage Contact)",
            "Adafruit / Generic",
            "MC-38",
            "Switches, Buttons & Encoders",
            "Passive dry-contact magnetic switch for garage doors, enclosures, laser dark-box safety lids, and anemometers. Zero external power required.",
            "Passive Dry Contact",
            "Connect one wire to MCU GPIO configured with internal PULL_UP and the other wire to MCU GND (add 100 nF across GPIO–GND for long cable debounce).",
            "Dry Contact NO/NC",
            "https://www.adafruit.com/product/375",
            "Adafruit",
            vec![
                ModulePinGuide { pin: "Lead A".into(), target: "MCU Digital Input (PULL_UP)".into(), category: "gpio".into(), pin_role: Some("input".into()), notes: "Reads LOW when magnet closes switch".into() },
                ModulePinGuide { pin: "Lead B".into(), target: "MCU GND".into(), category: "ground".into(), pin_role: None, notes: "Non-polarized dry contact".into() },
            ],
        ),
        make_discrete_catalog_part(
            "passive_basic_float_switch",
            "Polypropylene Liquid-Level Float Switch (Sump / Tank Dry Contact)",
            "Generic / Adafruit",
            "ZP4510",
            "Water, Liquid & Flow",
            "Simple waterproof magnetic float switch for sump pits, reservoirs, and flood alarms. Reversible NO/NC by flipping the float ring.",
            "Passive Dry Contact (Low-Voltage Sensing)",
            "Connect one lead to MCU GPIO (internal PULL_UP) and the other lead to MCU GND. Never connect AC pump mains through a mini polypropylene float switch.",
            "Float Dry Contact",
            "https://www.amazon.com/s?k=ZP4510+PP+liquid+float+switch",
            "Amazon",
            vec![
                ModulePinGuide { pin: "Lead A".into(), target: "MCU Digital Input (PULL_UP)".into(), category: "gpio".into(), pin_role: Some("input".into()), notes: "Add 100 nF to GND on long sump pit runs".into() },
                ModulePinGuide { pin: "Lead B".into(), target: "MCU GND".into(), category: "ground".into(), pin_role: None, notes: "Passive isolated dry contact".into() },
            ],
        ),
        make_discrete_catalog_part(
            "passive_basic_cat5_patch_cable",
            "Cut Cat5e / Ethernet Patch Cable + Screw Terminals (DIY RJ45 Alternative)",
            "Generic (TIA-568B)",
            "CAT5E-DIY-TAP",
            "Basic Electronic Components",
            "Replaces specialized RJ45 8P8C breakout PCBs using any spare $1 Ethernet patch cord! Strip one end and land the twisted pairs directly onto screw terminals or breadboard headers.",
            "Passive Harness (T568B Color Code)",
            "T568B Pinout: P1=Org/Wht, P2=Org, P3=Grn/Wht, P4=Blu, P5=Blu/Wht, P6=Grn, P7=Brn/Wht, P8=Brn. Always keep differential signals (RS-485 A/B, CAN H/L) on the same twisted pair!",
            "Cat5e T568B Cut-End",
            "https://www.amazon.com/s?k=cat5e+patch+cable+1ft",
            "Amazon",
            vec![
                ModulePinGuide { pin: "Pin 4 (Blue)".into(), target: "RS-485 A+ / CAN_H / I2C SDA".into(), category: "external".into(), pin_role: None, notes: "Twisted with Pin 5 (Blue/White)".into() },
                ModulePinGuide { pin: "Pin 5 (Blu/Wht)".into(), target: "RS-485 B- / CAN_L / GND".into(), category: "external".into(), pin_role: None, notes: "Twisted with Pin 4 (Blue)".into() },
                ModulePinGuide { pin: "Pin 7/8 (Brn)".into(), target: "Reference GND".into(), category: "ground".into(), pin_role: None, notes: "Always verify no PoE / 24V power on pins before connecting!".into() },
            ],
        ),
        make_discrete_catalog_part(
            "passive_basic_rj11_cord_cut",
            "Cut 4-Wire / 6-Wire Telephone Cord + Screw Terminals (DIY RJ11/RJ12 Alternative)",
            "Generic (RJ11 / 6P6C)",
            "RJ11-DIY-TAP",
            "Basic Electronic Components",
            "Replaces specialized RJ11/RJ12 breakout boards using any $1 telephone cord. Strip one end and land color-coded leads onto screw terminals or breadboard pins.",
            "Passive Harness (4P4C / 6P6C)",
            "Davis Vantage Pro2 Anemometer colors (6P4C): Yellow=+3.3V Ref, Black=Speed Reed, Red=Common GND, Green=Wind Vane Wiper. Always verify continuity with a multimeter before powering.",
            "RJ11/RJ12 Cut-End",
            "https://www.amazon.com/s?k=6P6C+RJ12+modular+cable",
            "Amazon",
            vec![
                ModulePinGuide { pin: "Yellow".into(), target: "MCU 3V3 Ref (Vane Pot Top)".into(), category: "power".into(), pin_role: None, notes: "Davis VP2 standard".into() },
                ModulePinGuide { pin: "Black".into(), target: "MCU GPIO Pulse Input (+ 10 kΩ to 3V3)".into(), category: "gpio".into(), pin_role: None, notes: "Anemometer reed switch".into() },
                ModulePinGuide { pin: "Red".into(), target: "MCU AGND".into(), category: "ground".into(), pin_role: None, notes: "Shared reed + vane return".into() },
                ModulePinGuide { pin: "Green".into(), target: "MCU ADC Input".into(), category: "gpio".into(), pin_role: None, notes: "360° compass vane wiper".into() },
            ],
        ),
    ];

    for part in extra_parts {
        if !by_id.contains_key(&part.id) {
            let idx = items.len();
            by_id.insert(part.id.clone(), idx);
            items.push(part);
        }
    }

    // Backfill verified retailer search/product links on key intermediate boards & jellybean parts
    let buy_backfills: &[(&str, &str, &str)] = &[
        ("passive_basic_pc817", "https://www.digikey.com/en/products/result?keywords=PC817+DIP-4", "DigiKey"),
        ("passive_basic_4n35", "https://www.digikey.com/en/products/result?keywords=4N35+DIP-6", "DigiKey"),
        ("passive_basic_am26ls32", "https://www.digikey.com/en/products/result?keywords=AM26LS32ACN", "DigiKey"),
        ("passive_trans_2n7000", "https://www.digikey.com/en/products/result?keywords=2N7000+TO-92", "DigiKey"),
        ("passive_trans_bc547", "https://www.digikey.com/en/products/result?keywords=BC547B+TO-92", "DigiKey"),
        ("passive_trans_2n3906", "https://www.digikey.com/en/products/result?keywords=2N3906+TO-92", "DigiKey"),
        ("passive_diode_zener_3v3", "https://www.digikey.com/en/products/result?keywords=BZX55C3V3", "DigiKey"),
        ("passive_diode_zener_5v1", "https://www.digikey.com/en/products/result?keywords=1N4733A", "DigiKey"),
        ("passive_res_150_01pct", "https://www.digikey.com/en/products/result?keywords=150+ohm+0.1%25+through+hole", "DigiKey"),
        ("passive_basic_ams1117_3v3", "https://www.digikey.com/en/products/result?keywords=AMS1117-3.3", "DigiKey"),
        ("passive_basic_lm2596_buck", "https://www.amazon.com/s?k=LM2596+buck+converter+module", "Amazon"),
        ("passive_basic_mp1584_buck", "https://www.amazon.com/s?k=MP1584EN+buck+converter+module", "Amazon"),
        ("hw803_jqc3f_relay", "https://www.amazon.com/s?k=HW-803+5V+1+channel+relay+module", "Amazon"),
        ("yhdc_sct013_030", "https://www.amazon.com/s?k=YHDC+SCT-013-030", "Amazon"),
        ("yhdc_sct013_000", "https://www.amazon.com/s?k=YHDC+SCT-013-000", "Amazon"),
        ("acs712_20a", "https://www.amazon.com/s?k=ACS712+20A+current+sensor+module", "Amazon"),
        ("hc_sr04_ultrasonic", "https://www.adafruit.com/product/3942", "Adafruit"),
    ];
    for &(cid, url, vendor) in buy_backfills {
        if let Some(&idx) = by_id.get(cid) {
            if items[idx].purchase_url.is_none() {
                items[idx].purchase_url = Some(url.to_string());
                items[idx].vendor = Some(vendor.to_string());
            }
        }
    }
}

fn companion_stemma_relay(required: bool, connection: &str) -> CompanionHardware {
    CompanionHardware {
        name: "Adafruit STEMMA Non-Latching Mini Relay (30VDC / 2A)".to_string(),
        role: "Secondary Relay Board".to_string(),
        required,
        connection: connection.to_string(),
        purchase_url: Some("https://www.adafruit.com/product/4409".to_string()),
        vendor: Some("Adafruit".to_string()),
    }
}

fn companion_psu_12v(required: bool, connection: &str) -> CompanionHardware {
    CompanionHardware {
        name: "12V 5A Switching Power Supply".to_string(),
        role: "External 12V Power".to_string(),
        required,
        connection: connection.to_string(),
        purchase_url: Some("https://www.adafruit.com/product/352".to_string()),
        vendor: Some("Adafruit".to_string()),
    }
}

fn companion_psu_5v(required: bool, connection: &str) -> CompanionHardware {
    CompanionHardware {
        name: "5V 4A Switching Power Supply".to_string(),
        role: "External 5V Power".to_string(),
        required,
        connection: connection.to_string(),
        purchase_url: Some("https://www.adafruit.com/product/1466".to_string()),
        vendor: Some("Adafruit".to_string()),
    }
}

fn companion_level_shifter(required: bool, connection: &str) -> CompanionHardware {
    CompanionHardware {
        name: "74AHCT125 Quad Logic Level Shifter (3.3V → 5V)".to_string(),
        role: "Level Shifter".to_string(),
        required,
        connection: connection.to_string(),
        purchase_url: Some("https://www.adafruit.com/product/1787".to_string()),
        vendor: Some("Adafruit".to_string()),
    }
}

fn companion_barrel_jack(connection: &str) -> CompanionHardware {
    CompanionHardware {
        name: "Breadboard-Friendly 2.1mm DC Barrel Jack".to_string(),
        role: "Power Breakout".to_string(),
        required: false,
        connection: connection.to_string(),
        purchase_url: Some("https://www.adafruit.com/product/373".to_string()),
        vendor: Some("Adafruit".to_string()),
    }
}

fn flagship_catalog() -> Vec<CatalogHardware> {
    let all_gpios = valid_pico_w_gpios();
    let adc_gpios = adc_pico_w_gpios();
    let i2c_sda_gpios = vec![0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 26];
    let i2c_scl_gpios = vec![1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 27];

    vec![
        // ======================== COOLING & FANS ========================
        CatalogHardware {
            id: "noctua_nfp12_12v".to_string(),
            name: "Noctua NF-P12 redux-1700 PWM (12V 4-Pin Fan)".to_string(),
            manufacturer: "Noctua".to_string(),
            part_number: "NF-P12 redux-1700 PWM".to_string(),
            category: "Cooling & Fans".to_string(),
            kind: ComponentKind::FanController,
            description:
                "120mm 12V 4-pin PWM PC fan with 25 kHz speed control, tachometer RPM readback, and relay-switched 12V power cutoff for true 0 RPM stop."
                    .to_string(),
            supply_voltage: "12V DC External + 3.3V Logic".to_string(),
            wiring_notes:
                "Power the fan from an external 12V PSU switched through a STEMMA Mini Relay driven by Pico GP4 (for true 0% shutoff). Wire Blue PWM → GP2 (via 74AHCT125 5V level shifter if needed), Green/Yellow Tach → GP5 (pull-up enabled), and tie 12V GND to Pico Pin 38."
                    .to_string(),
            formula_description: "Duty Cycle = Setpoint % @ 25 kHz; Tachometer = (Pulses / 2) × 60 / dt"
                .to_string(),
            driver_hint: "pwm_fan_3wire".to_string(),
            purchase_url: Some("https://noctua.at/en/nf-p12-redux-1700-pwm".to_string()),
            vendor: Some("Noctua".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "pwm".to_string(),
                    label: "PWM Speed Control (Blue)".to_string(),
                    mode: "pwm".to_string(),
                    recommended_gpio: 2,
                    allowed_gpios: all_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "relay_enable".to_string(),
                    label: "12V Power Relay Trigger".to_string(),
                    mode: "digital_out".to_string(),
                    recommended_gpio: 4,
                    allowed_gpios: all_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "tach".to_string(),
                    label: "Tachometer RPM (Yellow/Green)".to_string(),
                    mode: "pulse_in".to_string(),
                    recommended_gpio: 5,
                    allowed_gpios: all_gpios.clone(),
                    required: false,
                },
            ],
            companion_hardware: vec![
                companion_stemma_relay(
                    true,
                    "Wire Relay SIG → Pico GP4, VIN → Pico 3V3 (Pin 36), GND → Pico GND. Route the fan's +12V power wire through Relay COM & NO so 0% setpoint cuts 12V completely.",
                ),
                companion_psu_12v(
                    true,
                    "Feeds +12V to the Relay COM terminal; connect PSU GND to both the fan Black wire and Pico Pin 38 (shared ground reference for PWM & Tach).",
                ),
                companion_level_shifter(
                    false,
                    "Recommended for strict Intel 4-pin PWM fans: shifts Pico 3.3V GP2 PWM signal up to 5V.",
                ),
                companion_barrel_jack("Breaks out the 12V PSU barrel plug cleanly to screw/jumper wires."),
            ],
            default_config: ComponentConfig {
                unit: "%".to_string(),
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
            secondary_unit: Some("RPM".to_string()),
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "emc2101_fan".to_string(),
            name: "Adafruit EMC2101 I2C PC Fan Controller & Temp Sensor".to_string(),
            manufacturer: "Adafruit / Microchip".to_string(),
            part_number: "ADA-4808".to_string(),
            category: "Cooling & Fans".to_string(),
            kind: ComponentKind::FanController,
            description:
                "Dedicated I2C fan controller IC with hardware 25 kHz PWM / DAC speed output, built-in tachometer RPM counter, and onboard temperature sensing."
                    .to_string(),
            supply_voltage: "3.3V Logic (Pico) + External Fan Power".to_string(),
            wiring_notes:
                "Connect EMC2101 VIN → 3V3 (Pin 36), GND → Pin 38, SDA → GP4, SCL → GP5. Wire your 4-pin fan's PWM & TACH directly to the EMC2101 breakout headers, and power the fan from its 5V/12V supply with shared GND."
                    .to_string(),
            formula_description: "I2C Register (0x4C): Duty 0–100%, hardware TACH RPM counter"
                .to_string(),
            driver_hint: "emc2101_i2c".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/4808".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 4,
                    allowed_gpios: i2c_sda_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 5,
                    allowed_gpios: i2c_scl_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![
                CompanionHardware {
                    name: "Noctua NF-P12 redux-1700 PWM (12V Fan)".to_string(),
                    role: "Controlled Fan Load".to_string(),
                    required: true,
                    connection: "Connect fan Blue (PWM) to EMC2101 FAN pin, Yellow (TACH) to EMC2101 TACH pin, and +12V/GND to external 12V supply.".to_string(),
                    purchase_url: Some("https://noctua.at/en/nf-p12-redux-1700-pwm".to_string()),
                    vendor: Some("Noctua".to_string()),
                },
                companion_psu_12v(
                    true,
                    "Powers a 12V fan connected to the EMC2101 (never draw 12V through the EMC2101 or Pico 3V3 rail); tie PSU GND to EMC2101 GND.",
                ),
                companion_stemma_relay(
                    false,
                    "Optional: wire inline on the fan's +12V wire and trigger via a spare Pico GPIO if you want full 0 RPM power shutoff.",
                ),
            ],
            default_config: ComponentConfig {
                unit: "%".to_string(),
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
            secondary_unit: Some("RPM".to_string()),
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "noctua_nfa12_5v".to_string(),
            name: "Noctua NF-A12x25 5V PWM Fan".to_string(),
            manufacturer: "Noctua".to_string(),
            part_number: "NF-A12x25 5V PWM".to_string(),
            category: "Cooling & Fans".to_string(),
            kind: ComponentKind::FanController,
            description:
                "Ultra-quiet 5V 4-pin PWM fan ideal for Pico builds — runs directly off 5V USB / VBUS without needing a 12V supply."
                    .to_string(),
            supply_voltage: "5V DC (Pico VBUS Pin 40 or External 5V)".to_string(),
            wiring_notes:
                "Connect Yellow (+5V) to Pico VBUS (Pin 40) or external 5V PSU, Black to GND (Pin 38), Blue (PWM) to GP10, and Green (Tach) to GP11."
                    .to_string(),
            formula_description: "Duty Cycle = Setpoint % @ 25 kHz; Tach = 2 pulses/rev".to_string(),
            driver_hint: "pwm_fan_2wire".to_string(),
            purchase_url: Some("https://noctua.at/en/nf-a12x25-5v-pwm".to_string()),
            vendor: Some("Noctua".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "pwm".to_string(),
                    label: "PWM Control (Blue)".to_string(),
                    mode: "pwm".to_string(),
                    recommended_gpio: 10,
                    allowed_gpios: all_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "tach".to_string(),
                    label: "Tachometer RPM (Green)".to_string(),
                    mode: "pulse_in".to_string(),
                    recommended_gpio: 11,
                    allowed_gpios: all_gpios.clone(),
                    required: false,
                },
            ],
            companion_hardware: vec![
                companion_psu_5v(
                    false,
                    "Optional for 1 fan (can share Pico USB VBUS @ 0.14A); required when driving multiple 5V fans from one Pico.",
                ),
                companion_stemma_relay(
                    false,
                    "Optional: insert on the +5V line and control via a spare GPIO for hard power cutoff.",
                ),
            ],
            default_config: ComponentConfig {
                unit: "%".to_string(),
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
            secondary_unit: Some("RPM".to_string()),
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "dc_fan_mosfet".to_string(),
            name: "2-Pin / 3-Pin DC Fan (via Adafruit MOSFET PWM Driver)".to_string(),
            manufacturer: "Adafruit".to_string(),
            part_number: "ADA-5648".to_string(),
            category: "Cooling & Fans".to_string(),
            kind: ComponentKind::FanController,
            description:
                "Speed-controls any standard 2-pin or 3-pin 5V–24V DC fan or blower using low-side PWM switching through a 3.3V-compatible MOSFET driver board."
                    .to_string(),
            supply_voltage: "5V–24V External DC + 3.3V Logic".to_string(),
            wiring_notes:
                "Connect Pico GP12 → MOSFET Driver Signal, Pico GND → Driver GND. Wire external DC PSU +V/GND and the 2-pin fan leads into the MOSFET board's screw terminals (built-in flyback diode protects against inductive spikes)."
                    .to_string(),
            formula_description: "Low-Side MOSFET PWM Duty = Setpoint % (0–100%)".to_string(),
            driver_hint: "pwm_out".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/5648".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "pwm".to_string(),
                label: "MOSFET Gate Signal (PWM)".to_string(),
                mode: "pwm".to_string(),
                recommended_gpio: 12,
                allowed_gpios: all_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![
                CompanionHardware {
                    name: "Adafruit MOSFET Driver for Motors, Solenoids & Fans (ID 5648)".to_string(),
                    role: "MOSFET Power Board".to_string(),
                    required: true,
                    connection: "Wire SIG → Pico GP12, GND → Pico GND, and route your external DC power supply + fan through the screw terminals.".to_string(),
                    purchase_url: Some("https://www.adafruit.com/product/5648".to_string()),
                    vendor: Some("Adafruit".to_string()),
                },
                companion_psu_12v(
                    true,
                    "Supplies external 12V power directly to the MOSFET driver board's V+ / GND input terminals.",
                ),
                companion_barrel_jack("Adapts the 12V wall supply barrel connector to wire leads for the MOSFET board."),
            ],
            default_config: ComponentConfig {
                unit: "%".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },

        // ======================== TEMPERATURE & CLIMATE ========================
        CatalogHardware {
            id: "bme280_climate".to_string(),
            name: "Adafruit BME280 Temp, Humidity & Pressure Breakout (I2C)".to_string(),
            manufacturer: "Bosch / Adafruit".to_string(),
            part_number: "ADA-2652".to_string(),
            category: "Temperature & Climate".to_string(),
            kind: ComponentKind::TemperatureSensor,
            description:
                "High-accuracy I2C environmental sensor measuring temperature, relative humidity (%RH), and barometric pressure. Runs natively on Pico 3.3V."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Connect VIN → 3V3(OUT) (Pin 36), GND → Pin 38, SDI/SDA → GP0 (I2C0 SDA), SCK/SCL → GP1 (I2C0 SCL). No secondary boards required."
                    .to_string(),
            formula_description: "°F = (raw_C × 1.8) + 32.0; secondary readout in %RH".to_string(),
            driver_hint: "bme280_i2c".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/2652".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 0,
                    allowed_gpios: i2c_sda_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 1,
                    allowed_gpios: i2c_scl_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "°F".to_string(),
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
            secondary_unit: Some("%RH".to_string()),
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "mcp9808_temp".to_string(),
            name: "Adafruit MCP9808 High-Accuracy I2C Temperature Sensor".to_string(),
            manufacturer: "Microchip / Adafruit".to_string(),
            part_number: "ADA-1782".to_string(),
            category: "Temperature & Climate".to_string(),
            kind: ComponentKind::TemperatureSensor,
            description:
                "Precision digital I2C temperature sensor with ±0.25°C typical accuracy across -40°C to +125°C and 0.0625°C resolution."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Connect VDD → 3V3(OUT) (Pin 36), GND → Pin 38, SDA → GP6 (I2C1 SDA), SCL → GP7 (I2C1 SCL). Default I2C address 0x18."
                    .to_string(),
            formula_description: "°F = (raw_C × 1.8) + 32.0".to_string(),
            driver_hint: "mcp9808_i2c".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/1782".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 6,
                    allowed_gpios: i2c_sda_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 7,
                    allowed_gpios: i2c_scl_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "°F".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "sht40_climate".to_string(),
            name: "Adafruit Sensirion SHT40 Temp & Humidity Sensor (I2C)".to_string(),
            manufacturer: "Sensirion / Adafruit".to_string(),
            part_number: "ADA-4885".to_string(),
            category: "Temperature & Climate".to_string(),
            kind: ComponentKind::TemperatureSensor,
            description:
                "Fourth-generation Sensirion ±0.2°C / ±1.8%RH digital climate sensor with STEMMA QT connector and onboard heater for condensation."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Connect VIN → 3V3(OUT) (Pin 36), GND → Pin 38, SDA → GP6, SCL → GP7. I2C address 0x44."
                    .to_string(),
            formula_description: "°F = (raw_C × 1.8) + 32.0; secondary readout in %RH".to_string(),
            driver_hint: "sht40_i2c".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/4885".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 6,
                    allowed_gpios: i2c_sda_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 7,
                    allowed_gpios: i2c_scl_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "°F".to_string(),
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
            secondary_unit: Some("%RH".to_string()),
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "aht20_climate".to_string(),
            name: "Adafruit AHT20 Temperature & Humidity Sensor (I2C)".to_string(),
            manufacturer: "ASAIR / Adafruit".to_string(),
            part_number: "ADA-4566".to_string(),
            category: "Temperature & Climate".to_string(),
            kind: ComponentKind::TemperatureSensor,
            description:
                "Low-cost modern I2C replacement for DHT22/AM2302 sensors with ±0.3°C temperature and ±2% relative humidity accuracy."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Connect VIN → 3V3(OUT) (Pin 36), GND → Pin 38, SDA → GP0, SCL → GP1. Fixed I2C address 0x38."
                    .to_string(),
            formula_description: "°F = (raw_C × 1.8) + 32.0; secondary readout in %RH".to_string(),
            driver_hint: "aht20_i2c".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/4566".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 0,
                    allowed_gpios: i2c_sda_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 1,
                    allowed_gpios: i2c_scl_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "°F".to_string(),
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
            secondary_unit: Some("%RH".to_string()),
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "scd40_co2".to_string(),
            name: "Adafruit SCD-40 True CO2, Temp & Humidity Sensor (I2C)".to_string(),
            manufacturer: "Sensirion / Adafruit".to_string(),
            part_number: "ADA-5187".to_string(),
            category: "Temperature & Climate".to_string(),
            kind: ComponentKind::AnalogSensor,
            description:
                "Photoacoustic NDIR true CO2 sensor (400–2000 ppm) with integrated temperature and humidity — great for indoor air quality and exhaust fan triggers."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Connect VIN → 3V3(OUT) (Pin 36), GND → Pin 38, SDA → GP0, SCL → GP1. Samples every 5 seconds at I2C address 0x62."
                    .to_string(),
            formula_description: "Direct CO2 concentration in ppm (secondary readout in °F)".to_string(),
            driver_hint: "scd40_i2c".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/5187".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 0,
                    allowed_gpios: i2c_sda_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 1,
                    allowed_gpios: i2c_scl_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "ppm".to_string(),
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
            secondary_unit: Some("°F".to_string()),
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "tmp36_temp".to_string(),
            name: "TMP36 Low-Voltage Analog Temperature Sensor (TO-92)".to_string(),
            manufacturer: "Analog Devices".to_string(),
            part_number: "ADA-165".to_string(),
            category: "Temperature & Climate".to_string(),
            kind: ComponentKind::TemperatureSensor,
            description:
                "Simple 3-pin analog temperature sensor (10 mV/°C with 500 mV offset at 0°C). Requires an ADC pin (GP26–GP28); MCUHive applies °F scaling automatically."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Holding the flat face toward you: Left pin → 3V3(OUT) (Pin 36), Middle pin → GP26 (ADC0, Pin 31), Right pin → AGND (Pin 33)."
                    .to_string(),
            formula_description: "°F = (V_adc × 180.0) - 58.0  (or °C = V_adc × 100.0 - 50.0)"
                .to_string(),
            driver_hint: "analog_linear".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/165".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "adc".to_string(),
                label: "VOUT (ADC Pin)".to_string(),
                mode: "adc".to_string(),
                recommended_gpio: 26,
                allowed_gpios: adc_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "°F".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "ds18b20_temp".to_string(),
            name: "Waterproof DS18B20 1-Wire Temperature Probe".to_string(),
            manufacturer: "Analog Devices / Adafruit".to_string(),
            part_number: "ADA-381".to_string(),
            category: "Temperature & Climate".to_string(),
            kind: ComponentKind::TemperatureSensor,
            description:
                "Stainless-steel waterproof 1-Wire digital temperature probe (-55°C to +125°C) ideal for liquid, greenhouse soil, or outdoor duct monitoring."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Connect Red → 3V3(OUT) (Pin 36), Black → GND (Pin 38), Yellow (DQ) → GP16. Must include a 4.7 kΩ pull-up resistor between Yellow (GP16) and 3V3."
                    .to_string(),
            formula_description: "°F = (raw_C × 1.8) + 32.0".to_string(),
            driver_hint: "ds18b20_onewire".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/381".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "onewire".to_string(),
                label: "1-Wire Data (DQ)".to_string(),
                mode: "onewire".to_string(),
                recommended_gpio: 16,
                allowed_gpios: all_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![
                CompanionHardware {
                    name: "4.7 kΩ 1/4W Pull-Up Resistor (Pack of 25)".to_string(),
                    role: "Required Pull-Up".to_string(),
                    required: true,
                    connection: "Bridge one leg to GP16 (Yellow DQ wire) and the other leg to 3V3(OUT) (Pin 36) for stable 1-Wire bus reads.".to_string(),
                    purchase_url: Some("https://www.adafruit.com/product/2783".to_string()),
                    vendor: Some("Adafruit".to_string()),
                },
                CompanionHardware {
                    name: "Adafruit Chainable DS18B20 Extender Breakout (ID 5971)".to_string(),
                    role: "Optional Screw-Terminal Breakout".to_string(),
                    required: false,
                    connection: "Replaces loose pull-up wiring with solderless terminal blocks when chaining multiple DS18B20 probes.".to_string(),
                    purchase_url: Some("https://www.adafruit.com/product/5971".to_string()),
                    vendor: Some("Adafruit".to_string()),
                },
            ],
            default_config: ComponentConfig {
                unit: "°F".to_string(),
                scale: 1.8,
                offset: 32.0,
                min_value: -67.0,
                max_value: 257.0,
                pwm_freq_hz: None,
                poll_interval_ms: Some(3000),
                pulse_ms: None,
                invert: false,
                calibration: None,
                ..Default::default()
            },
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },

        // ======================== SWITCHING & RELAYS ========================
        CatalogHardware {
            id: "iot_power_relay".to_string(),
            name: "Digital Loggers IoT Power Relay (Enclosed 4-Outlet AC Strip)".to_string(),
            manufacturer: "Digital Loggers".to_string(),
            part_number: "ADA-2935".to_string(),
            category: "Switching & Relays".to_string(),
            kind: ComponentKind::RelaySwitch,
            description:
                "UL-style enclosed 120V AC controllable outlet strip (1 Always-On, 2 Normally-Off, 1 Normally-On) triggered directly by 3.3V Pico GPIO — zero exposed mains wiring."
                    .to_string(),
            supply_voltage: "3.3V Logic Trigger (AC Mains Isolated)".to_string(),
            wiring_notes:
                "Plug the green 2-pin terminal block into the IoT Power Relay: wire (+) → Pico GP15 and (−) → Pico GND (Pin 38). Plug grow lights, space heaters, or AC fans into the 'Normally OFF' outlets."
                    .to_string(),
            formula_description: "Digital Switch: 0 = OFF, 1 = ON (optically isolated)".to_string(),
            driver_hint: "digital_out".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/2935".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "out".to_string(),
                label: "Control Trigger (+)".to_string(),
                mode: "digital_out".to_string(),
                recommended_gpio: 15,
                allowed_gpios: all_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "state".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "stemma_mini_relay".to_string(),
            name: "Adafruit STEMMA Non-Latching Mini Relay (30VDC / 2A)".to_string(),
            manufacturer: "Adafruit".to_string(),
            part_number: "ADA-4409".to_string(),
            category: "Switching & Relays".to_string(),
            kind: ComponentKind::RelaySwitch,
            description:
                "Compact 3.3V-safe low-voltage relay breakout with spring terminals and built-in transistor/flyback diode for switching 12V/24V fans, water pumps, or solenoids."
                    .to_string(),
            supply_voltage: "3.3V Logic (Switches up to 30VDC / 2A)".to_string(),
            wiring_notes:
                "Connect Relay Signal → GP15, VIN → 3V3(OUT) (Pin 36) or VBUS, GND → Pin 38. Route your external DC load's positive wire through the COM and NO spring terminals."
                    .to_string(),
            formula_description: "Digital Switch: 0 = Relay Open, 1 = Relay Closed".to_string(),
            driver_hint: "digital_out".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/4409".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "out".to_string(),
                label: "Relay Signal (SIG)".to_string(),
                mode: "digital_out".to_string(),
                recommended_gpio: 15,
                allowed_gpios: all_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![companion_psu_12v(
                false,
                "Optional: supplies external 12V DC power to the pump, fan, or valve switched across the relay's COM/NO terminals.",
            )],
            default_config: ComponentConfig {
                unit: "state".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "waveshare_pico_relay_b".to_string(),
            name: "Waveshare Pico-Relay-B (8-Channel Industrial Relay HAT)".to_string(),
            manufacturer: "Waveshare".to_string(),
            part_number: "Pico-Relay-B".to_string(),
            category: "Switching & Relays".to_string(),
            kind: ComponentKind::RelaySwitch,
            description:
                "DIN-rail industrial 8-channel relay enclosure purpose-built for Raspberry Pi Pico with full power & photocoupler isolation (10A @ 250VAC / 30VDC per channel)."
                    .to_string(),
            supply_voltage: "5V External Screw Terminal (Powers Docked Pico)".to_string(),
            wiring_notes:
                "Plug your Pico W directly into the Pico-Relay-B header. Channels 1–8 are fixed to GP21, GP20, GP19, GP18, GP17, GP16, GP15, and GP14 — add one component per channel you wire up."
                    .to_string(),
            formula_description: "Digital Switch per channel: 0 = OFF, 1 = ON (GP21–GP14)".to_string(),
            driver_hint: "digital_out".to_string(),
            purchase_url: Some("https://www.waveshare.com/pico-relay-b.htm".to_string()),
            vendor: Some("Waveshare".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "relay_ch".to_string(),
                label: "Relay Channel GPIO (CH1=GP21 .. CH8=GP14)".to_string(),
                mode: "digital_out".to_string(),
                recommended_gpio: 21,
                allowed_gpios: vec![21, 20, 19, 18, 17, 16, 15, 14],
                required: true,
            }],
            companion_hardware: vec![companion_psu_5v(
                true,
                "Wire 5V external power into the Pico-Relay-B power screw terminal to energize all 8 isolated relay coils and power the docked Pico W.",
            )],
            default_config: ComponentConfig {
                unit: "state".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "sparkfun_qwiic_relay".to_string(),
            name: "SparkFun Qwiic Single Relay (I2C, 5.5A @ 240VAC)".to_string(),
            manufacturer: "SparkFun".to_string(),
            part_number: "COM-15093".to_string(),
            category: "Switching & Relays".to_string(),
            kind: ComponentKind::RelaySwitch,
            description:
                "I2C-addressable relay module allowing you to chain relays alongside sensors on the same 2-wire I2C bus without consuming extra GPIO pins."
                    .to_string(),
            supply_voltage: "3.3V Logic (I2C) · Switches up to 5.5A @ 240VAC".to_string(),
            wiring_notes:
                "Connect 3V3 → Pin 36, GND → Pin 38, SDA → GP0, SCL → GP1. Default I2C address 0x18 (cut ADR jumper for 0x19)."
                    .to_string(),
            formula_description: "I2C Command (0x18): 0x00 = OFF, 0x01 = ON".to_string(),
            driver_hint: "qwiic_relay_i2c".to_string(),
            purchase_url: Some("https://www.sparkfun.com/sparkfun-qwiic-single-relay.html".to_string()),
            vendor: Some("SparkFun".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 0,
                    allowed_gpios: i2c_sda_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 1,
                    allowed_gpios: i2c_scl_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "state".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },

        // ======================== LIGHTING, MOTORS & PWM ========================
        CatalogHardware {
            id: "mosfet_pwm_dimmer".to_string(),
            name: "Adafruit MOSFET Power Switch / PWM LED Dimmer".to_string(),
            manufacturer: "Adafruit".to_string(),
            part_number: "ADA-5648".to_string(),
            category: "Lighting & PWM".to_string(),
            kind: ComponentKind::PwmOutput,
            description:
                "High-current low-side MOSFET switch board for smoothly dimming 12V/24V single-color LED strips, heating pads, or DC lamps from a 3.3V Pico PWM pin."
                    .to_string(),
            supply_voltage: "12V/24V External DC + 3.3V Logic".to_string(),
            wiring_notes:
                "Wire Pico GP14 → Signal, Pico GND → GND. Connect your external 12V/24V supply and LED strip to the screw terminals."
                    .to_string(),
            formula_description: "PWM Duty Cycle = Brightness % (0–100%) @ 1 kHz".to_string(),
            driver_hint: "pwm_out".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/5648".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "pwm".to_string(),
                label: "PWM Signal".to_string(),
                mode: "pwm".to_string(),
                recommended_gpio: 14,
                allowed_gpios: all_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![
                companion_psu_12v(
                    true,
                    "Provides external 12V power to the MOSFET driver board for 12V LED strips.",
                ),
                companion_barrel_jack("Breaks out the 12V barrel plug into screw-terminal leads."),
            ],
            default_config: ComponentConfig {
                unit: "%".to_string(),
                scale: 1.0,
                offset: 0.0,
                min_value: 0.0,
                max_value: 100.0,
                pwm_freq_hz: Some(1000),
                poll_interval_ms: Some(2000),
                pulse_ms: None,
                invert: false,
                calibration: None,
                ..Default::default()
            },
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "neopixel_ws2812b".to_string(),
            name: "Adafruit NeoPixel WS2812B Addressable LED Strip".to_string(),
            manufacturer: "Adafruit".to_string(),
            part_number: "ADA-2535".to_string(),
            category: "Lighting & PWM".to_string(),
            kind: ComponentKind::PwmOutput,
            description:
                "Individually addressable 5V RGB LED strip (30 LED/m) driven from a single Pico GPIO via PIO."
                    .to_string(),
            supply_voltage: "5V External PSU + 5V Level-Shifted Data".to_string(),
            wiring_notes:
                "Route Pico GP13 through a 74AHCT125 3.3V→5V level shifter into the strip's DIN pad. Power the strip's +5V/GND directly from an external 5V PSU and tie GND to Pico Pin 38."
                    .to_string(),
            formula_description: "Brightness / Intensity % (0–100%) via WS2812B PIO".to_string(),
            driver_hint: "neopixel_pio".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/2535".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "data".to_string(),
                label: "NeoPixel Data (DIN)".to_string(),
                mode: "pwm".to_string(),
                recommended_gpio: 13,
                allowed_gpios: all_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![
                companion_level_shifter(
                    true,
                    "Shifts Pico 3.3V GP13 data output to 5V logic so WS2812B LEDs receive clean, flicker-free frames.",
                ),
                companion_psu_5v(
                    true,
                    "Powers the 5V NeoPixel strip directly (never power long LED strips from the Pico's USB port); tie PSU GND to Pico GND.",
                ),
            ],
            default_config: ComponentConfig {
                unit: "%".to_string(),
                scale: 1.0,
                offset: 0.0,
                min_value: 0.0,
                max_value: 100.0,
                pwm_freq_hz: Some(800000),
                poll_interval_ms: Some(2000),
                pulse_ms: None,
                invert: false,
                calibration: None,
                ..Default::default()
            },
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "drv8833_motor".to_string(),
            name: "Adafruit DRV8833 Dual H-Bridge DC Motor / Pump Driver".to_string(),
            manufacturer: "TI / Adafruit".to_string(),
            part_number: "ADA-3297".to_string(),
            category: "Lighting & PWM".to_string(),
            kind: ComponentKind::PwmOutput,
            description:
                "Dual 1.2A bidirectional motor driver (2.7V–10.8V) for peristaltic watering pumps, vent dampers, or DC motors with built-in current limiting."
                    .to_string(),
            supply_voltage: "5V–10.8V External VMOT + 3.3V Logic".to_string(),
            wiring_notes:
                "Connect Pico GP12 → AIN1, GP13 → AIN2, Pico 3V3 → SLP (enable), Pico GND → GND. Feed external 5V/9V motor supply to VMOT and wire motor to AOUT1/AOUT2."
                    .to_string(),
            formula_description: "Motor Speed PWM = Setpoint % (0–100%)".to_string(),
            driver_hint: "hbridge_pwm".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/3297".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "in1".to_string(),
                    label: "H-Bridge AIN1 (PWM)".to_string(),
                    mode: "pwm".to_string(),
                    recommended_gpio: 12,
                    allowed_gpios: all_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "in2".to_string(),
                    label: "H-Bridge AIN2 (Direction)".to_string(),
                    mode: "digital_out".to_string(),
                    recommended_gpio: 13,
                    allowed_gpios: all_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![companion_psu_5v(
                true,
                "Feeds external 5V power into DRV8833 VMOT/GND so motor current spikes never brown out the Pico W.",
            )],
            default_config: ComponentConfig {
                unit: "%".to_string(),
                scale: 1.0,
                offset: 0.0,
                min_value: 0.0,
                max_value: 100.0,
                pwm_freq_hz: Some(2000),
                poll_interval_ms: Some(2000),
                pulse_ms: None,
                invert: false,
                calibration: None,
                ..Default::default()
            },
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },

        // ======================== GREENHOUSE, POWER & SECURITY ========================
        CatalogHardware {
            id: "stemma_soil_moisture".to_string(),
            name: "Adafruit STEMMA Capacitive Soil Moisture Sensor (I2C)".to_string(),
            manufacturer: "Adafruit".to_string(),
            part_number: "ADA-4026".to_string(),
            category: "Greenhouse & Power".to_string(),
            kind: ComponentKind::AnalogSensor,
            description:
                "Corrosion-proof capacitive soil moisture & ambient temperature probe communicating over I2C — no exposed metal electrodes to rust."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Connect VIN → 3V3(OUT) (Pin 36), GND → Pin 38, SDA → GP0, SCL → GP1. Default I2C address 0x36 (moisture ~200 dry to ~2000 wet)."
                    .to_string(),
            formula_description: "Moisture % = (raw - 200) × 0.055  (clamped 0–100%)".to_string(),
            driver_hint: "seesaw_soil_i2c".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/4026".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 0,
                    allowed_gpios: i2c_sda_gpios.clone(),
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 1,
                    allowed_gpios: i2c_scl_gpios.clone(),
                    required: true,
                },
            ],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "%".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "ina219_power".to_string(),
            name: "Adafruit INA219 High-Side DC Current & Voltage Sensor (I2C)".to_string(),
            manufacturer: "TI / Adafruit".to_string(),
            part_number: "ADA-904".to_string(),
            category: "Greenhouse & Power".to_string(),
            kind: ComponentKind::AnalogSensor,
            description:
                "Monitors DC bus voltage (up to 26V) and current draw (up to ±3.2A) over I2C — ideal for tracking fan power consumption, solar panels, or battery packs."
                    .to_string(),
            supply_voltage: "3.3V Logic (Monitors up to 26V DC)".to_string(),
            wiring_notes:
                "Connect VCC → 3V3 (Pin 36), GND → Pin 38, SDA → GP0, SCL → GP1. Route your monitored load's positive supply wire in series through VIN+ → VIN−."
                    .to_string(),
            formula_description: "Primary: Current (mA); Secondary: Bus Voltage (V)".to_string(),
            driver_hint: "ina219_i2c".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/904".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![
                PinRequirement {
                    role: "sda".to_string(),
                    label: "I2C SDA".to_string(),
                    mode: "i2c_sda".to_string(),
                    recommended_gpio: 0,
                    allowed_gpios: i2c_sda_gpios,
                    required: true,
                },
                PinRequirement {
                    role: "scl".to_string(),
                    label: "I2C SCL".to_string(),
                    mode: "i2c_scl".to_string(),
                    recommended_gpio: 1,
                    allowed_gpios: i2c_scl_gpios,
                    required: true,
                },
            ],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "mA".to_string(),
                scale: 1.0,
                offset: 0.0,
                min_value: 0.0,
                max_value: 3200.0,
                pwm_freq_hz: None,
                poll_interval_ms: Some(2000),
                pulse_ms: None,
                invert: false,
                calibration: None,
                ..Default::default()
            },
            secondary_unit: Some("V".to_string()),
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "magnetic_door_reed".to_string(),
            name: "Magnetic Contact Switch (Door / Window Reed Sensor)".to_string(),
            manufacturer: "Adafruit".to_string(),
            part_number: "ADA-375".to_string(),
            category: "Security & Inputs".to_string(),
            kind: ComponentKind::DigitalInput,
            description:
                "Passive magnetic reed switch for detecting garage bay doors, cabinet doors, or windows opening/closing."
                    .to_string(),
            supply_voltage: "Passive (Uses Pico Internal Pull-Up)".to_string(),
            wiring_notes:
                "Connect one wire to GP18 and the other wire to GND (Pin 23). MCUHive enables the internal pull-up resistor automatically (0 = Closed, 1 = Open)."
                    .to_string(),
            formula_description: "Digital Read: 0 = Closed (Magnet Near), 1 = Open".to_string(),
            driver_hint: "digital_in".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/375".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "in".to_string(),
                label: "Reed Switch Signal".to_string(),
                mode: "digital_in".to_string(),
                recommended_gpio: 18,
                allowed_gpios: all_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "state".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "am312_pir".to_string(),
            name: "Mini PIR Motion Sensor (3.3V Breadboard-Friendly)".to_string(),
            manufacturer: "Adafruit".to_string(),
            part_number: "ADA-4871".to_string(),
            category: "Security & Inputs".to_string(),
            kind: ComponentKind::DigitalInput,
            description:
                "Compact 3.3V-native passive infrared motion detector (unlike standard 5V HC-SR501 sensors, powers straight off Pico 3V3)."
                    .to_string(),
            supply_voltage: "3.3V (Pico Pin 36)".to_string(),
            wiring_notes:
                "Connect VIN → 3V3(OUT) (Pin 36), GND → Pin 38, OUT → GP19. Outputs HIGH (1) for ~2 seconds when motion is detected."
                    .to_string(),
            formula_description: "Digital Read: 0 = Idle, 1 = Motion Detected".to_string(),
            driver_hint: "digital_in".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/4871".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "in".to_string(),
                label: "Motion Output (OUT)".to_string(),
                mode: "digital_in".to_string(),
                recommended_gpio: 19,
                allowed_gpios: all_gpios,
                required: true,
            }],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "state".to_string(),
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
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "analog_generic".to_string(),
            name: "Generic 0–3.3V Analog Sensor (ADC + Custom Scale)".to_string(),
            manufacturer: "Custom".to_string(),
            part_number: "CUSTOM-ADC".to_string(),
            category: "Security & Inputs".to_string(),
            kind: ComponentKind::AnalogSensor,
            description:
                "Connect any custom 0–3.3V analog sensor to a Pico ADC pin and enter your own linear scale factor, offset, and engineering unit."
                    .to_string(),
            supply_voltage: "3.3V Max Analog Input".to_string(),
            wiring_notes:
                "Connect analog signal (strictly ≤ 3.3V!) to GP26, GP27, or GP28 and tie sensor ground to AGND (Pin 33). Use a voltage divider if your sensor outputs 5V."
                    .to_string(),
            formula_description: "scaled = (V_adc × scale) + offset".to_string(),
            driver_hint: "analog_linear".to_string(),
            purchase_url: None,
            vendor: None,
            pin_requirements: vec![PinRequirement {
                role: "adc".to_string(),
                label: "Analog Pin (ADC)".to_string(),
                mode: "adc".to_string(),
                recommended_gpio: 27,
                allowed_gpios: adc_gpios.clone(),
                required: true,
            }],
            companion_hardware: vec![CompanionHardware {
                name: "UBEC DC/DC Step-Down Buck Converter (5V @ 3A)".to_string(),
                role: "Optional Power Regulator".to_string(),
                required: false,
                connection: "Useful when powering a Pico W + sensors directly from a shared 12V battery or fan power bus (connects 12V → 5V VSYS).".to_string(),
                purchase_url: Some("https://www.adafruit.com/product/1385".to_string()),
                vendor: Some("Adafruit".to_string()),
            }],
            default_config: ComponentConfig {
                unit: "V".to_string(),
                scale: 1.0,
                offset: 0.0,
                min_value: 0.0,
                max_value: 3.3,
                pwm_freq_hz: None,
                poll_interval_ms: Some(2000),
                pulse_ms: None,
                invert: false,
                calibration: None,
                ..Default::default()
            },
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
        CatalogHardware {
            id: "ntc_10k_3950".to_string(),
            name: "10K Precision Epoxy Thermistor (3950 NTC — Steinhart-Hart)".to_string(),
            manufacturer: "Adafruit".to_string(),
            part_number: "ADA-372".to_string(),
            category: "Temperature & Climate".to_string(),
            kind: ComponentKind::TemperatureSensor,
            description:
                "Water-resistant 1% 10kΩ NTC epoxy thermistor using non-linear Steinhart-Hart curve calibration on a Pico ADC pin."
                    .to_string(),
            supply_voltage: "3.3V Voltage Divider (with included 10kΩ resistor)".to_string(),
            wiring_notes:
                "Wire included 10kΩ resistor from 3V3(OUT) (Pin 36) to GP26 (ADC0), and connect the NTC thermistor between GP26 and AGND (Pin 33). MCUHive applies the Steinhart-Hart equation automatically."
                    .to_string(),
            formula_description:
                "Steinhart-Hart NTC: 1/T = A + B·ln(R) + C·ln(R)³ (10kΩ divider @ 3.3V → °F)"
                    .to_string(),
            driver_hint: "analog_ntc".to_string(),
            purchase_url: Some("https://www.adafruit.com/product/372".to_string()),
            vendor: Some("Adafruit".to_string()),
            pin_requirements: vec![PinRequirement {
                role: "adc".to_string(),
                label: "Thermistor Divider Midpoint (ADC)".to_string(),
                mode: "adc".to_string(),
                recommended_gpio: 26,
                allowed_gpios: adc_gpios,
                required: true,
            }],
            companion_hardware: vec![],
            default_config: ComponentConfig {
                unit: "°F".to_string(),
                scale: 1.0,
                offset: 0.0,
                min_value: -67.0,
                max_value: 221.0,
                pwm_freq_hz: None,
                poll_interval_ms: Some(2000),
                pulse_ms: None,
                invert: false,
                calibration: Some(CalibrationCurve::SteinhartHart {
                    a: 0.001129148,
                    b: 0.000234125,
                    c: 0.0000000876741,
                    r_series_ohms: 10000.0,
                    v_ref: 3.3,
                    output_fahrenheit: true,
                }),
                ..Default::default()
            },
            secondary_unit: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Curated".to_string(),
            verification: "verified".to_string(),
            form_factor: "breakout".to_string(),
            driver_support: "generic_io".to_string(),
            electrical_value: None,
            is_inline_part: false,
            default_inline_components: vec![],
            pin_guide: vec![],
            custom: false,
        },
    ]
}

pub fn find_catalog_item(id: &str, custom_items: &[CatalogHardware]) -> Option<CatalogHardware> {
    if let Some(found) = custom_items.iter().find(|i| i.id == id) {
        return Some(found.clone());
    }
    let idx = catalog_index();
    idx.by_id.get(id).and_then(|&i| idx.items.get(i)).cloned()
}

pub fn lookup_catalog_items(ids: &[String], custom_items: &[CatalogHardware]) -> Vec<CatalogHardware> {
    let idx = catalog_index();
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for id in ids {
        if !seen.insert(id.as_str()) {
            continue;
        }
        if let Some(c) = custom_items.iter().find(|i| i.id == *id) {
            out.push(c.clone());
        } else if let Some(&pos) = idx.by_id.get(id) {
            if let Some(item) = idx.items.get(pos) {
                out.push(item.clone());
            }
        }
    }
    out
}

pub fn match_i2c_address_in_catalog(addr: u8) -> Vec<String> {
    let hex = format!("0x{:02X}", addr);
    let idx = catalog_index();
    let mut matches: Vec<(i32, String)> = Vec::new();
    for item in &idx.items {
        if item.i2c_addresses.iter().any(|a| a.eq_ignore_ascii_case(&hex)) {
            let prio = match item.source.as_str() {
                "Curated" => 100,
                "Adafruit" => 80,
                "SparkFun" => 70,
                _ => 50,
            };
            matches.push((prio, item.name.clone()));
        }
    }
    matches.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let mut out = Vec::new();
    for (_, name) in matches {
        if !out.contains(&name) {
            out.push(name);
            if out.len() >= 8 {
                break;
            }
        }
    }
    out
}

fn kind_to_snake(kind: &ComponentKind) -> &'static str {
    match kind {
        ComponentKind::FanController => "fan_controller",
        ComponentKind::TemperatureSensor => "temperature_sensor",
        ComponentKind::HumiditySensor => "humidity_sensor",
        ComponentKind::RelaySwitch => "relay_switch",
        ComponentKind::PwmOutput => "pwm_output",
        ComponentKind::AnalogSensor => "analog_sensor",
        ComponentKind::DigitalInput => "digital_input",
        ComponentKind::StatusLed => "status_led",
        ComponentKind::PassiveComponent => "passive_component",
    }
}

pub fn search_catalog(
    params: &CatalogSearchParams,
    custom_items: &[CatalogHardware],
) -> CatalogSearchResult {
    let idx = catalog_index();

    let query_norm = params
        .q
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .unwrap_or_default();
    let tokens: Vec<&str> = query_norm.split_whitespace().collect();

    let cat_filter = params
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let src_filter = params
        .source
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let kind_filter = params
        .kind
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let ver_filter = params
        .verification
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let ff_filter = params
        .form_factor
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let drv_filter = params
        .driver_support
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));

    let custom_ids: HashSet<&str> = custom_items.iter().map(|c| c.id.as_str()).collect();

    let mut cat_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut src_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut inline_part_count = 0usize;

    // Collect facet totals across all parts (custom overrides deduplicate against built-in IDs)
    for item in custom_items {
        *cat_counts.entry(item.category.clone()).or_insert(0) += 1;
        *src_counts.entry("Custom".to_string()).or_insert(0) += 1;
        if item.is_inline_part || item.kind == ComponentKind::PassiveComponent {
            inline_part_count += 1;
        }
    }
    let mut builtin_non_overridden = 0usize;
    for item in &idx.items {
        if custom_ids.contains(item.id.as_str()) {
            continue;
        }
        builtin_non_overridden += 1;
        *cat_counts.entry(item.category.clone()).or_insert(0) += 1;
        *src_counts.entry(item.source.clone()).or_insert(0) += 1;
        if item.is_inline_part || item.kind == ComponentKind::PassiveComponent {
            inline_part_count += 1;
        }
    }

    let score_item = |item: &CatalogHardware, haystack: &str| -> Option<i32> {
        if params.inline_only && !item.is_inline_part && item.kind != ComponentKind::PassiveComponent
        {
            return None;
        }
        if params.hide_bare_ic && item.form_factor.eq_ignore_ascii_case("bare_ic") {
            return None;
        }
        if params.ready_only
            && (item.driver_support.eq_ignore_ascii_case("wiring_only")
                || item.form_factor.eq_ignore_ascii_case("bare_ic"))
        {
            return None;
        }
        if let Some(cf) = cat_filter {
            if !item.category.eq_ignore_ascii_case(cf) {
                return None;
            }
        }
        if let Some(sf) = src_filter {
            let item_src = if item.custom { "Custom" } else { item.source.as_str() };
            if !item_src.eq_ignore_ascii_case(sf) {
                return None;
            }
        }
        if let Some(kf) = kind_filter {
            if kind_to_snake(&item.kind) != kf {
                return None;
            }
        }
        if let Some(vf) = ver_filter {
            if !item.verification.eq_ignore_ascii_case(vf) {
                return None;
            }
        }
        if let Some(fff) = ff_filter {
            if !item.form_factor.eq_ignore_ascii_case(fff) {
                return None;
            }
        }
        if let Some(df) = drv_filter {
            if !item.driver_support.eq_ignore_ascii_case(df) {
                return None;
            }
        }

        // Phase 7: Trust-first ranking (Verified + Native Breakout ranks ahead of inferred listings & bare ICs)
        let mut score: i32 = match (item.custom, item.source.as_str()) {
            (true, _) => 95,
            (_, "Curated") => 80,
            (_, "Adafruit") => 42,
            (_, "SparkFun") => 38,
            (_, "Fritzing") => 36,
            _ => 22,
        };
        score += match item.verification.as_str() {
            "verified" => 48,
            "schematic" => 20,
            _ => 0,
        };
        score += match item.driver_support.as_str() {
            "native" => 28,
            "generic_io" => 10,
            _ => 0,
        };
        score += match item.form_factor.as_str() {
            "breakout" | "module" => 14,
            "bare_ic" => -14,
            _ => 0,
        };

        if !tokens.is_empty() {
            for tok in &tokens {
                if !haystack.contains(tok) {
                    return None;
                }
            }
            let name_l = item.name.to_lowercase();
            let pn_l = item.part_number.to_lowercase();
            if pn_l == query_norm || item.id.eq_ignore_ascii_case(&query_norm) {
                score += 1000;
            } else if pn_l.starts_with(&query_norm) || name_l.starts_with(&query_norm) {
                score += 450;
            } else if name_l.contains(&query_norm) || pn_l.contains(&query_norm) {
                score += 220;
            }
            if item.purchase_url.is_some() {
                score += 15;
            }
            if !item.i2c_addresses.is_empty() {
                score += 10;
            }
        }
        Some(score)
    };

    // Match custom items + non-overridden embedded items
    enum RefItem<'a> {
        Custom(&'a CatalogHardware),
        BuiltIn(usize),
    }

    let mut matched: Vec<(i32, usize, RefItem<'_>)> = Vec::new();
    let mut seq = 0usize;

    for item in custom_items {
        let h = build_haystack(item);
        if let Some(sc) = score_item(item, &h) {
            matched.push((sc, seq, RefItem::Custom(item)));
            seq += 1;
        }
    }
    for (i, item) in idx.items.iter().enumerate() {
        if custom_ids.contains(item.id.as_str()) {
            continue;
        }
        if let Some(sc) = score_item(item, &idx.haystacks[i]) {
            matched.push((sc, seq, RefItem::BuiltIn(i)));
            seq += 1;
        }
    }

    matched.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let total = matched.len();

    let items: Vec<CatalogHardware> = matched
        .into_iter()
        .skip(params.offset)
        .take(params.limit)
        .map(|(_, _, r)| match r {
            RefItem::Custom(c) => c.clone(),
            RefItem::BuiltIn(i) => idx.items[i].clone(),
        })
        .collect();

    let mut categories: Vec<CatalogFacet> = cat_counts
        .into_iter()
        .map(|(name, count)| CatalogFacet { name, count })
        .collect();
    categories.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));

    let mut sources: Vec<CatalogFacet> = src_counts
        .into_iter()
        .map(|(name, count)| CatalogFacet { name, count })
        .collect();
    sources.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));

    CatalogSearchResult {
        items,
        total,
        total_catalog_count: builtin_non_overridden + custom_items.len(),
        inline_part_count,
        categories,
        sources,
    }
}

/// Suggest conflict-free pins for a catalog item given the GPIOs already in use and target MCU board.
pub fn recommend_pins_for_board(
    item: &CatalogHardware,
    used_gpios: &HashSet<u8>,
    board_type: &str,
) -> Vec<PinBinding> {
    let board = crate::boards::get_board_profile(board_type);
    let is_spi_slave = item
        .default_config
        .spi_slave
        .as_ref()
        .map(|s| s.enabled)
        .unwrap_or(false);
    let mut allocated = used_gpios.clone();
    let mut result = Vec::new();
    for req in &item.pin_requirements {
        let chosen = if req.mode == "i2c_sda" && board.family != "pico" {
            board.default_i2c_sda
        } else if req.mode == "i2c_scl" && board.family != "pico" {
            board.default_i2c_scl
        } else if req.mode == "uart_tx" && board.family != "pico" && !allocated.contains(&board.default_uart_tx) {
            board.default_uart_tx
        } else if req.mode == "uart_rx" && board.family != "pico" && !allocated.contains(&board.default_uart_rx) {
            board.default_uart_rx
        } else if req.mode == "spi_mosi" {
            let is_full_pico = matches!(board.id.as_str(), "pico_w" | "pico_2_w" | "pico_usb");
            let def = if is_full_pico && !is_spi_slave { 19 } else { board.default_spi_mosi };
            if !allocated.contains(&def) { def } else { board.valid_gpios.iter().copied().find(|g| !allocated.contains(g)).unwrap_or(def) }
        } else if req.mode == "spi_miso" {
            let is_full_pico = matches!(board.id.as_str(), "pico_w" | "pico_2_w" | "pico_usb");
            let def = if is_full_pico && !is_spi_slave { 16 } else { board.default_spi_miso };
            if !allocated.contains(&def) { def } else { board.valid_gpios.iter().copied().find(|g| !allocated.contains(g)).unwrap_or(def) }
        } else if req.mode == "spi_sck" {
            let def = board.default_spi_sck;
            if !allocated.contains(&def) { def } else { board.valid_gpios.iter().copied().find(|g| !allocated.contains(g)).unwrap_or(def) }
        } else if req.mode == "spi_cs" {
            let def = board.default_spi_cs;
            if !allocated.contains(&def) { def } else { board.valid_gpios.iter().copied().find(|g| !allocated.contains(g)).unwrap_or(def) }
        } else if matches!(req.mode.as_str(), "adc" | "adc_ac_rms" | "adc_4_20ma") {
            if board.adc_gpios.contains(&req.recommended_gpio) && !allocated.contains(&req.recommended_gpio) {
                req.recommended_gpio
            } else {
                board
                    .adc_gpios
                    .iter()
                    .copied()
                    .find(|g| !allocated.contains(g))
                    .or_else(|| board.adc_gpios.first().copied())
                    .unwrap_or(req.recommended_gpio)
            }
        } else if board.valid_gpios.contains(&req.recommended_gpio) && !allocated.contains(&req.recommended_gpio) {
            req.recommended_gpio
        } else {
            req.allowed_gpios
                .iter()
                .copied()
                .find(|g| board.valid_gpios.contains(g) && !allocated.contains(g))
                .or_else(|| {
                    board
                        .valid_gpios
                        .iter()
                        .copied()
                        .find(|g| !allocated.contains(g))
                })
                .unwrap_or(req.recommended_gpio)
        };
        if req.mode != "i2c_sda" && req.mode != "i2c_scl" {
            allocated.insert(chosen);
        }
        result.push(PinBinding {
            role: req.role.clone(),
            gpio: chosen,
            mode: req.mode.clone(),
            pull: None,
        });
    }
    result
}

/// Suggest conflict-free pins for a catalog item given the GPIOs already in use on a Pico device.
#[allow(dead_code)]
pub fn recommend_pins(item: &CatalogHardware, used_gpios: &HashSet<u8>) -> Vec<PinBinding> {
    recommend_pins_for_board(item, used_gpios, "pico_w")
}

/// Helper that resolves an inline component from the loaded catalog by ID (preserving
/// real buy links, vendor, and exact name) with a safe fallback if the ID isn't present.
fn recipe_part_from_catalog(
    id: &str,
    catalog_id: &str,
    fallback_name: &str,
    part_type: &str,
    value: &str,
    placement: &str,
    pin_role: Option<&str>,
    quantity: u32,
    notes: &str,
) -> InlineComponent {
    let idx = catalog_index();
    let cat_item = idx.by_id.get(catalog_id).and_then(|&i| idx.items.get(i));
    InlineComponent {
        id: id.to_string(),
        catalog_id: Some(catalog_id.to_string()),
        name: cat_item
            .map(|c| c.name.clone())
            .unwrap_or_else(|| fallback_name.to_string()),
        part_type: part_type.to_string(),
        value: value.to_string(),
        placement: placement.to_string(),
        gpio: None,
        pin_role: pin_role.map(String::from),
        quantity,
        notes: notes.to_string(),
        purchase_url: cat_item.and_then(|c| c.purchase_url.clone()),
        vendor: cat_item.and_then(|c| c.vendor.clone()),
    }
}

/// Curated Raspberry Pi Pico (3.3V) interfacing circuit recipes that auto-populate
/// real intermediate resistors, capacitors, diodes, transistors, and level shifters from the catalog.
pub fn interfacing_recipes() -> Vec<InterfacingRecipe> {
    vec![
        InterfacingRecipe {
            id: "ac_ct_current".into(),
            name: "AC Current Transformer w/ Burden + 1.65V Bias (SCT-013-000)".into(),
            category: "AC Power & Energy".into(),
            summary: "Converts 0–50 mA AC current output into a 0.1–3.2V mid-rail biased waveform for Pico ADC RMS sampling.".into(),
            when_to_use: "Use for current-output CTs like YHDC SCT-013-000 (100A:50mA) that do NOT have an internal burden resistor.".into(),
            wiring_diagram: "3V3 ─[10kΩ]─┬─[10µF]─ GND\n            ├─ CT Sleeve ─[22Ω Burden]─ CT Tip ─[1kΩ]─▶ Pico GP26 (adc_ac_rms)\nGND ─[10kΩ]─┘".into(),
            pin_mode_hint: Some("adc_ac_rms".into()),
            components: vec![
                recipe_part_from_catalog("rec_ct_burden", "passive_res_22_ohm", "22 Ω 1/4W 1% Metal Film Resistor", "resistor", "22 Ω", "inline_series", Some("adc"), 1, "Burden resistor across CT Tip & Sleeve (22 Ω = up to ~100A; swap for 33 Ω for higher resolution up to ~65A). NEVER leave CT open-circuit on live mains!"),
                recipe_part_from_catalog("rec_ct_bias", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", Some("power"), 2, "Two equal 10 kΩ resistors (3V3 → mid-point ← GND) forming the 1.65V virtual ground."),
                recipe_part_from_catalog("rec_ct_cap", "passive_cap_10uf_elec", "10 µF 50V Electrolytic Capacitor", "capacitor", "10 µF", "decoupling", Some("power"), 1, "Connect (+) to 1.65V virtual ground node and (-) to GND for low-impedance AC return."),
                recipe_part_from_catalog("rec_ct_prot", "passive_res_1k", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", Some("adc"), 1, "Series protection resistor into Pico GP26–GP28 ADC pin."),
                recipe_part_from_catalog("rec_ct_jack", "passive_basic_trs_jack_3_5mm", "3.5mm TRS Stereo Audio Jack Breakout", "other", "3.5mm TRS", "custom", Some("adc"), 1, "Optional breadboard breakout for SCT-013 3.5mm plug (Tip & Sleeve)."),
            ],
        },
        InterfacingRecipe {
            id: "ac_ct_voltage".into(),
            name: "AC Voltage-Output CT w/ 1.65V Bias (SCT-013-030 / -050 / -100)".into(),
            category: "AC Power & Energy".into(),
            summary: "Adds a 1.65V mid-rail DC bias so a 1Vrms voltage-output CT clamp stays safely inside 0–3.3V on Pico ADC.".into(),
            when_to_use: "Use for SCT-013-030, SCT-013-050, or SCT-013-100 which already have an internal burden resistor (1Vrms output).".into(),
            wiring_diagram: "3V3 ─[10kΩ]─┬─[10µF]─ GND\n            ├─ CT Sleeve  ...  CT Tip ─[1kΩ]─▶ Pico GP26 (adc_ac_rms)\nGND ─[10kΩ]─┘".into(),
            pin_mode_hint: Some("adc_ac_rms".into()),
            components: vec![
                recipe_part_from_catalog("rec_ctv_bias", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", Some("power"), 2, "Two equal 10 kΩ resistors (3V3 → mid-point ← GND) creating the 1.65V virtual ground."),
                recipe_part_from_catalog("rec_ctv_cap", "passive_cap_10uf_elec", "10 µF 50V Electrolytic Capacitor", "capacitor", "10 µF", "decoupling", Some("power"), 1, "Connect (+) to 1.65V mid-point node and (-) to GND."),
                recipe_part_from_catalog("rec_ctv_prot", "passive_res_1k", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", Some("adc"), 1, "Series protection resistor into Pico GP26–GP28 ADC pin."),
                recipe_part_from_catalog("rec_ctv_jack", "passive_basic_trs_jack_3_5mm", "3.5mm TRS Stereo Audio Jack Breakout", "other", "3.5mm TRS", "custom", Some("adc"), 1, "Optional breadboard breakout for SCT-013 3.5mm plug (Tip & Sleeve)."),
            ],
        },
        InterfacingRecipe {
            id: "5v_relay_safe_bjt".into(),
            name: "5V Relay Module Safe Trigger — NPN Transistor (HW-803 / JQC-3F / SRD-05VDC)".into(),
            category: "Relays & Switching".into(),
            summary: "Uses a 2N2222A low-side open-collector switch so a 3.3V Pico GPIO reliably triggers 5V optocoupled relay modules with zero 5V back-feed.".into(),
            when_to_use: "Use for HW-803 (JQC-3F), Songle SRD-05VDC, or Omron G3MB 5V relay boards powered from 5V VBUS / external 5V PSU.".into(),
            wiring_diagram: "Pico GPIO ─[1kΩ]─▶ Base (2N2222A) | Collector ─▶ Relay Module IN | Emitter ─▶ GND\n5V (VBUS) ─▶ Relay DC+ (with 100µF cap to GND)".into(),
            pin_mode_hint: Some("digital_out".into()),
            components: vec![
                recipe_part_from_catalog("rec_rly_bjt", "passive_trans_2n2222a", "2N2222A NPN BJT Transistor (40V 600mA)", "transistor", "2N2222A", "inline_series", Some("signal"), 1, "Collector → Relay IN, Emitter → GND. Pulls IN cleanly to 0V when Pico GPIO is HIGH without exposing Pico to 5V."),
                recipe_part_from_catalog("rec_rly_rb", "passive_res_1k", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", Some("signal"), 1, "Base current-limiting resistor between Pico GPIO and 2N2222A Base."),
                recipe_part_from_catalog("rec_rly_cap", "passive_cap_100uf_elec", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", Some("power"), 1, "Across 5V (DC+) and GND (DC-) near relay board to absorb coil turn-on spikes."),
            ],
        },
        InterfacingRecipe {
            id: "5v_relay_level_shift".into(),
            name: "5V Relay / 5V Input Safe Trigger — 3.3V→5V Level Shifter".into(),
            category: "Relays & Switching".into(),
            summary: "Translates 3.3V Pico GPIO cleanly up to 5V logic using a 74AHCT125 quad buffer + 5V rail decoupling.".into(),
            when_to_use: "Use when driving multiple 5V high-level-trigger relay channels, 5V PWM fans, or 5V digital inputs from a Pico.".into(),
            wiring_diagram: "Pico GPIO ─▶ 74AHCT125 1A | 1Y (5V) ─▶ Module IN (VCC=5V, /OE=GND)".into(),
            pin_mode_hint: Some("digital_out".into()),
            components: vec![
                recipe_part_from_catalog("rec_lvl_74", "passive_basic_74ahct125", "74AHCT125 Quad 3.3V-to-5V High-Speed Level Shifter", "level_shifter", "3.3V → 5V", "level_shift", Some("signal"), 1, "VCC → 5V, /OE & GND → GND; translates 3.3V Pico GPIO cleanly to 5V output."),
                recipe_part_from_catalog("rec_lvl_cap", "passive_cap_100uf_elec", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", Some("power"), 1, "Bulk decoupling across 5V rail and GND."),
            ],
        },
        InterfacingRecipe {
            id: "bare_relay_coil".into(),
            name: "Bare Relay or Solenoid Coil Driver (BJT + Flyback Diode)".into(),
            category: "Relays & Switching".into(),
            summary: "Complete low-side driver stage with mandatory flyback diode for driving a bare JQC-3F/SRD relay coil or 5V–12V solenoid.".into(),
            when_to_use: "Use whenever wiring a bare relay (not on a breakout PCB) or DC solenoid coil to a Pico.".into(),
            wiring_diagram: "+5V/+12V ─┬─[Coil]─┬─ Collector (2N2222A) ─ Emitter ─ GND\n          └◀[1N4007]┘  |  Base ◀─[1kΩ]─ Pico GPIO".into(),
            pin_mode_hint: Some("digital_out".into()),
            components: vec![
                recipe_part_from_catalog("rec_bcoil_bjt", "passive_trans_2n2222a", "2N2222A NPN BJT Transistor (40V 600mA)", "transistor", "2N2222A", "inline_series", Some("coil"), 1, "Low-side coil switch (for >500 mA solenoids, swap for IRLZ44N logic MOSFET)."),
                recipe_part_from_catalog("rec_bcoil_rb", "passive_res_1k", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", Some("coil"), 1, "Base resistor between Pico GPIO and transistor base."),
                recipe_part_from_catalog("rec_bcoil_fly", "passive_diode_1n4007", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", Some("power"), 1, "Mandatory flyback diode anti-parallel across coil (cathode band to +V) to clamp inductive kickback."),
                recipe_part_from_catalog("rec_bcoil_cap", "passive_cap_100uf_elec", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", Some("power"), 1, "Decoupling cap across coil power rail and GND."),
            ],
        },
        InterfacingRecipe {
            id: "5v_bidir_singlewire".into(),
            name: "5V Bidirectional Single-Wire Sensor ↔ 3.3V Pico (RadioShack 276-0342 / PING))) / Grove)".into(),
            category: "Level Shifting & ADC".into(),
            summary: "Safely translates a 5V bidirectional single-wire SIG pin (output trigger + input echo) to 3.3V Pico GPIO using a BSS138 MOSFET level shifter.".into(),
            when_to_use: "Required for 3-pin 5V single-wire ultrasonic rangers like RadioShack 276-0342 (date code 02A14), Parallax PING))), and Grove Ultrasonic v1.0 where a one-way resistor divider won't cleanly pass bidirectional pulses.".into(),
            wiring_diagram: "Pico 3V3 ─▶ BSS138 LV  |  Pico GP14 (ultrasonic_1pin) ◀─▶ A1  |  B1 ◀─▶ Sensor SIG\n5V VBUS ──▶ BSS138 HV & Sensor 5V (+ 100nF cap to GND)  |  GND ─▶ Shared GND".into(),
            pin_mode_hint: Some("ultrasonic_1pin".into()),
            components: vec![
                recipe_part_from_catalog("rec_bidir_lvl", "passive_basic_bss138_4ch", "4-Channel I2C-Safe Bidirectional Logic Level Converter (BSS138)", "level_shifter", "3.3V ↔ 5V", "level_shift", Some("sig"), 1, "LV → Pico 3V3 (Pin 36), HV → 5V (Pin 40), A1 ↔ Pico GPIO, B1 ↔ Sensor SIG, GND → shared GND."),
                recipe_part_from_catalog("rec_bidir_cap", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("power"), 1, "Placed across Sensor 5V and GND to smooth 40 kHz ultrasonic TX pulse current."),
            ],
        },
        InterfacingRecipe {
            id: "5v_to_3v3_divider".into(),
            name: "5V Sensor Output → 3.3V Pico Voltage Divider (HC-SR04 / ACS712 / MQ Gas)".into(),
            category: "Level Shifting & ADC".into(),
            summary: "Scales a 0–5V sensor signal cleanly down to 0–3.00V (×0.60) so it never exceeds RP2040/RP2350 3.3V pin limits.".into(),
            when_to_use: "Use on 5V-powered sensors whose output pin swings up to 5V (HC-SR04 Echo, ACS712 OUT, MQ-2/MQ-135 AOUT).".into(),
            wiring_diagram: "5V Sensor OUT ─[2.2kΩ]─┬─▶ Pico GPIO / ADC (max 3.00V)\n                       [3.3kΩ]\n                         GND".into(),
            pin_mode_hint: None,
            components: vec![
                recipe_part_from_catalog("rec_div_top", "passive_res_2_2k", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", Some("signal"), 1, "Upper divider resistor between 5V sensor OUT and Pico GPIO."),
                recipe_part_from_catalog("rec_div_bot", "passive_res_3_3k", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", Some("signal"), 1, "Lower divider resistor from Pico GPIO to GND (5.0V × 3.3 / 5.5 = 3.00V)."),
            ],
        },
        InterfacingRecipe {
            id: "mosfet_12v_load".into(),
            name: "12V/24V High-Current Load — Logic MOSFET Low-Side PWM Switch".into(),
            category: "Motors, Fans & Power".into(),
            summary: "Drives 12V/24V DC fans, heaters, LED strips, pumps, or solenoids up to 10A+ directly from a 3.3V Pico PWM pin.".into(),
            when_to_use: "Use when building your own discrete MOSFET driver stage for high-current 12V/24V DC loads.".into(),
            wiring_diagram: "Pico PWM ─[100Ω]─┬─▶ IRLZ44N Gate | Drain ─▶ Load(-) | Source ─▶ GND\n               [10kΩ]─ GND   (+ 1N4007 across inductive loads)".into(),
            pin_mode_hint: Some("pwm".into()),
            components: vec![
                recipe_part_from_catalog("rec_fet_main", "passive_trans_irlz44n", "IRLZ44N Logic-Level N-Channel Power MOSFET (55V 47A)", "mosfet", "IRLZ44N", "inline_series", Some("pwm"), 1, "Low-side logic-level MOSFET switch (turns fully on at 3.3V gate drive)."),
                recipe_part_from_catalog("rec_fet_rg", "passive_res_100_ohm", "100 Ω 1/4W 1% Metal Film Resistor", "resistor", "100 Ω", "inline_series", Some("pwm"), 1, "Gate series resistor to limit gate-charge inrush and suppress PWM ringing."),
                recipe_part_from_catalog("rec_fet_pd", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_down", Some("pwm"), 1, "Gate pull-down to GND ensuring the load stays safely OFF while Pico boots/resets."),
                recipe_part_from_catalog("rec_fet_fly", "passive_diode_1n4007", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", Some("power"), 1, "Anti-parallel across inductive loads (fans, motors, pumps, solenoids); omit for purely resistive heaters/LEDs."),
            ],
        },
        InterfacingRecipe {
            id: "i2c_pullups".into(),
            name: "3.3V I2C Bus Pull-Ups & Decoupling (Bare I2C ICs / Long Wires)".into(),
            category: "Buses & Sensors".into(),
            summary: "Adds external 4.7 kΩ pull-ups on SDA & SCL to 3V3 plus a local 100 nF decoupling cap.".into(),
            when_to_use: "Required for bare I2C sensor ICs or breakout boards without onboard pull-ups (use 2.2 kΩ for long wires / 400 kHz).".into(),
            wiring_diagram: "3V3 ─[4.7kΩ]─ SDA (GP4)  |  3V3 ─[4.7kΩ]─ SCL (GP5)  |  3V3 ─[100nF]─ GND".into(),
            pin_mode_hint: Some("i2c_sda".into()),
            components: vec![
                recipe_part_from_catalog("rec_i2c_pu", "passive_res_4_7k", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", Some("sda"), 2, "One resistor from SDA → 3V3 and one from SCL → 3V3."),
                recipe_part_from_catalog("rec_i2c_cap", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("power"), 1, "Placed right across IC VCC & GND pins."),
            ],
        },
        InterfacingRecipe {
            id: "onewire_pullup".into(),
            name: "1-Wire / Single-Bus Pull-Up (DS18B20 / DHT22)".into(),
            category: "Buses & Sensors".into(),
            summary: "Adds the mandatory 4.7 kΩ open-drain pull-up resistor between Data (DQ) and 3V3.".into(),
            when_to_use: "Required for bare waterproof DS18B20 probes and standalone DHT22/DHT11 sensors.".into(),
            wiring_diagram: "3V3 ─[4.7kΩ]─┬─▶ Pico GP6 (onewire)\n             └─▶ Sensor DQ/DATA".into(),
            pin_mode_hint: Some("onewire".into()),
            components: vec![
                recipe_part_from_catalog("rec_1w_pu", "passive_res_4_7k", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", Some("data"), 1, "Wired between DQ/DATA pin and Pico 3V3 (Pin 36)."),
                recipe_part_from_catalog("rec_1w_cap", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("power"), 1, "Optional local decoupling across sensor VCC and GND."),
            ],
        },
        InterfacingRecipe {
            id: "ntc_divider".into(),
            name: "10K NTC Thermistor Divider (Steinhart-Hart ADC)".into(),
            category: "Buses & Sensors".into(),
            summary: "Precision 10 kΩ upper reference resistor + 100 nF ADC filter cap for reading 10K NTC thermistors.".into(),
            when_to_use: "Use with any 10K NTC epoxy/bead thermistor connected to GP26–GP28 with Steinhart-Hart calibration.".into(),
            wiring_diagram: "3V3 ─[10kΩ 1%]─┬─▶ Pico GP26 (ADC0)\n               ├─[NTC 10K]─ AGND\n               └─[100nF]─── AGND".into(),
            pin_mode_hint: Some("adc".into()),
            components: vec![
                recipe_part_from_catalog("rec_ntc_r", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ 1%", "voltage_divider", Some("adc"), 1, "Upper divider resistor between 3V3(OUT) (Pin 36) and GP26."),
                recipe_part_from_catalog("rec_ntc_c", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("adc"), 1, "Optional ADC noise filter from GP26 to AGND (Pin 33)."),
            ],
        },
        InterfacingRecipe {
            id: "led_series".into(),
            name: "3.3V GPIO Indicator LED Current Limiter".into(),
            category: "LEDs & Lighting".into(),
            summary: "Protects Pico GPIO pins when driving a bare 5mm/3mm LED (~6 mA @ 3.3V).".into(),
            when_to_use: "Always use an inline series resistor when wiring a bare LED directly to a Pico GPIO.".into(),
            wiring_diagram: "Pico GPIO ─[220Ω]─▶ LED Anode (+) | Cathode (-) ─▶ GND".into(),
            pin_mode_hint: Some("digital_out".into()),
            components: vec![
                recipe_part_from_catalog("rec_led_r", "passive_res_220_ohm", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", Some("led"), 1, "Limits LED current safely below RP2040 12 mA GPIO spec."),
            ],
        },
        InterfacingRecipe {
            id: "coffee_timer_current".into(),
            name: "Coffee Maker / AC Appliance — Brew-Complete Current Monitor (SCT-013 + 1.65V Bias)".into(),
            category: "Home Appliances & Retrofits".into(),
            summary: "Non-invasively watches a coffee pot, kettle, washer, or dryer's AC draw on Pico GP26 (adc_ac_rms) so MCUHive fires a 'Cycle Complete!' alert when brew/wash current drops.".into(),
            when_to_use: "Use on any plugged-in 120VAC appliance (pair with a UL-listed IoT Power Relay for scheduled timer control and an AC line splitter so you clamp ONE conductor only!).".into(),
            wiring_diagram: "3V3 ─[10kΩ]─┬─[10µF]─ AGND   (Virtual 1.65V Ground)\n            ├─ CT Sleeve  ...  CT Tip ─[1kΩ]─▶ Pico GP26 (adc_ac_rms)\nAGND ─[10kΩ]┘   [Clamp SCT-013-030 around ONE cord wire via line splitter!]".into(),
            pin_mode_hint: Some("adc_ac_rms".into()),
            components: vec![
                recipe_part_from_catalog("rec_app_bias", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", Some("power"), 2, "Two equal 10 kΩ resistors between 3V3 and AGND forming the 1.65V virtual ground."),
                recipe_part_from_catalog("rec_app_cap", "passive_cap_10uf_elec", "10 µF 50V Electrolytic Capacitor", "capacitor", "10 µF", "decoupling", Some("power"), 1, "Bypasses the 1.65V virtual ground node to AGND for clean 60 Hz RMS sampling."),
                recipe_part_from_catalog("rec_app_prot", "passive_res_1k", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", Some("adc"), 1, "Series protection resistor between SCT-013 Tip and Pico GP26."),
                recipe_part_from_catalog("rec_app_jack", "passive_basic_trs_jack_3_5mm", "3.5mm TRS Stereo Audio Jack Breakout", "other", "3.5mm TRS", "custom", Some("adc"), 1, "Clean breadboard adapter for the SCT-013 3.5mm audio plug."),
            ],
        },
        InterfacingRecipe {
            id: "optocoupler_button_tap".into(),
            name: "Option A: Isolated Pushbutton Tapper (PC817 Optocoupler — Hot-Chassis Safe)".into(),
            category: "Home Appliances & Retrofits".into(),
            summary: "Presses tactile front-panel buttons (Ninja, Keurig, Cuisinart, Breville, microwave, air purifier) with 5,000 Vrms galvanic isolation so a hot-chassis appliance PCB can never harm your Pico.".into(),
            when_to_use: "Option A (Internal Mod): Use on physical clicking buttons after verifying idle DC polarity with a multimeter. Set pulse_ms = 350 ms for a crisp momentary button tap!".into(),
            wiring_diagram: "Pico GP14 ─[220Ω]─▶ PC817 Pin 1 (LED+) | Pin 2 ─▶ Pico GND\n                    ═══ 5kV Optical Isolation ═══\nAppliance Button (+) ◀─ PC817 Pin 4 (C) | Pin 3 (E) ─▶ Appliance Button (-)".into(),
            pin_mode_hint: Some("digital_out".into()),
            components: vec![
                recipe_part_from_catalog("rec_opto_ic", "passive_basic_pc817", "PC817 / LTV-817 Optocoupler (4-Pin DIP, 5kV Isolation)", "other", "PC817", "inline_series", Some("button"), 1, "Pin 1/2 on Pico side; isolated Pin 4 (Collector) & Pin 3 (Emitter) soldered across appliance tactile switch pads."),
                recipe_part_from_catalog("rec_opto_r", "passive_res_220_ohm", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", Some("button"), 1, "Limits PC817 internal IR LED current to ~9 mA from Pico 3.3V GPIO."),
            ],
        },
        InterfacingRecipe {
            id: "servo_button_pusher".into(),
            name: "Option B: Zero-Opening Button Pusher (SG90 / MG90S Micro-Servo — Tactile & Capacitive)".into(),
            category: "Home Appliances & Retrofits".into(),
            summary: "Externally presses ANY appliance button (including capacitive touch panels with copper foil/stylus foam on the horn) with zero chassis opening and zero AC mains exposure.".into(),
            when_to_use: "Option B (No-Open / Zero Soldering): Use when you don't want to open the appliance, void warranty, or touch hot-chassis PCBs — works at 50 Hz PWM with pulse_ms = 600 ms auto-return & silent relax!".into(),
            wiring_diagram: "Pico VBUS 5V (Pin 40) ─┬─[100µF]─ GND\n                       └─▶ SG90 Red (+5V)  |  SG90 Brown ─▶ Pico GND\nPico GP14 (50Hz PWM) ──[330Ω]─▶ SG90 Orange (Signal)  [Mounts beside Brew button]".into(),
            pin_mode_hint: Some("pwm".into()),
            components: vec![
                recipe_part_from_catalog("rec_srv_cap", "passive_cap_100uf_elec", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", Some("power"), 1, "Placed across VBUS 5V & GND right at the SG90 header to absorb servo startup current spikes."),
                recipe_part_from_catalog("rec_srv_r", "passive_res_330_ohm", "330 Ω 1/4W 1% Metal Film Resistor", "resistor", "330 Ω", "inline_series", Some("pwm"), 1, "Optional signal protection resistor between Pico GP14 and SG90 Orange control wire."),
            ],
        },
        InterfacingRecipe {
            id: "appliance_led_optical_tap".into(),
            name: "Monitoring Option A: Optical Ready-LED Sensor Tap (Non-Invasive LDR)".into(),
            category: "Home Appliances & Retrofits".into(),
            summary: "Reads a coffee pot, dishwasher, or oven indicator LED externally using an LDR divider taped over the bezel — zero mains contact or soldering inside the appliance.".into(),
            when_to_use: "Use whenever an appliance lights up or turns off an LED to signal brew/cycle completion and you prefer not to open the chassis.".into(),
            wiring_diagram: "Pico 3V3 ─[LDR over LED]─┬─▶ Pico GP26 (ADC0)\n                         ├─[10kΩ]── AGND\n                         └─[100nF]─ AGND (smooths PWM-dimmed LEDs)".into(),
            pin_mode_hint: Some("adc".into()),
            components: vec![
                recipe_part_from_catalog("rec_ledtap_r", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", Some("adc"), 1, "Lower divider resistor from Pico GP26 to AGND."),
                recipe_part_from_catalog("rec_ledtap_c", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("adc"), 1, "Filters PWM flicker on multiplexed appliance front-panel LEDs."),
            ],
        },
        InterfacingRecipe {
            id: "pcb_led_optocoupler_tap".into(),
            name: "Monitoring Option B: Direct PCB Status-LED Tap (PC817 Optocoupler — 5 kV Isolated)".into(),
            category: "Home Appliances & Retrofits".into(),
            summary: "Taps directly across an internal Brew/Ready indicator LED on an appliance control board via a 5 kV-isolated PC817 + 470 Ω resistor so the Pico stays safe from hot-chassis mains and the front-panel LED stays bright.".into(),
            when_to_use: "Use when you are already opening the control panel and want a clean, light-tight digital input (1=ON, 0=OFF via scale=-1, offset=1) directly from an internal status LED.".into(),
            wiring_diagram: "Appliance LED (+) ─[470Ω]─▶ PC817 Pin 1 | Pin 2 ─▶ Appliance LED (-)\n                           ═══ 5kV Optical Isolation ═══\nPico GP16 (digital_in PULL_UP) ◀─┬─ PC817 Pin 4 (C) | Pin 3 (E) ─▶ Pico GND\n                                 └─[100nF]─ Pico GND (PWM LED filter)".into(),
            pin_mode_hint: Some("digital_in".into()),
            components: vec![
                recipe_part_from_catalog("rec_pled_opto", "passive_basic_pc817", "PC817 / LTV-817 Optocoupler (4-Pin DIP, 5kV Isolation)", "other", "PC817", "inline_series", Some("led_sense"), 1, "Provides 5 kV galvanic isolation between appliance PCB LED and Pico GP16."),
                recipe_part_from_catalog("rec_pled_r", "passive_res_470_ohm", "470 Ω 1/4W 1% Metal Film Resistor", "resistor", "470 Ω", "inline_series", Some("led_sense"), 1, "Limits PC817 IR LED current (~2–4 mA) so PC817 (1.2V Vf) does not dim or starve the appliance's own indicator LED."),
                recipe_part_from_catalog("rec_pled_c", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("led_sense"), 1, "Filters PWM-dimmed/multiplexed front-panel LEDs into a steady digital state."),
            ],
        },
        InterfacingRecipe {
            id: "acs712_inline_ac_current".into(),
            name: "Monitoring Option D: Invasive Inline AC Current Sensor (ACS712-20A/30A + 5V→3.0V Divider)".into(),
            category: "Home Appliances & Retrofits".into(),
            summary: "Wires an ACS712 Hall-effect current sensor in series with the AC Live conductor inside an insulated enclosure, scaling its 0–5V output cleanly to 0–3.0V for Pico adc_ac_rms (scale=16.67 for 20A / 25.25 for 30A).".into(),
            when_to_use: "Use when building an enclosed inline current monitor box instead of a split-core SCT-013 clamp. ALWAYS enclose bare AC screw terminals and NEVER skip the 2.2 kΩ / 3.3 kΩ Pico protection divider!".into(),
            wiring_diagram: "AC Live (Hot) ─▶ ACS712 IP+ / IP- ─▶ Appliance (2.1 kVrms Hall Isolation — ENCLOSE!)\nPico 5V VBUS ─[100nF to GND]─▶ ACS712 VCC  |  ACS712 OUT ─[2.2kΩ]─┬─▶ Pico GP26 (adc_ac_rms)\n                                                                  [3.3kΩ]─ AGND".into(),
            pin_mode_hint: Some("adc_ac_rms".into()),
            components: vec![
                recipe_part_from_catalog("rec_acs_top", "passive_res_2_2k", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", Some("adc"), 1, "Mandatory upper 5V→3.0V divider resistor between ACS712 OUT and Pico ADC pin."),
                recipe_part_from_catalog("rec_acs_bot", "passive_res_3_3k", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", Some("adc"), 1, "Lower divider resistor from Pico ADC pin to AGND (scales 2.5V center → 1.50V, 4.5V peak → 2.70V)."),
                recipe_part_from_catalog("rec_acs_cap", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("power"), 1, "Local 5V supply decoupling capacitor across ACS712 VCC and GND."),
            ],
        },
        InterfacingRecipe {
            id: "rs485_modbus_rj45".into(),
            name: "RS-485 / Modbus RTU over RJ45 (SP3485 3.3V Transceiver + 120 Ω Termination)".into(),
            category: "Weather & RJ45 Data Buses".into(),
            summary: "Connects Raspberry Pi Pico UART0 directly to industrial RS-485 / Modbus RTU sensors, 7-in-1 weather stations, solar inverters, smart meters, and DMX512 over Cat5/Cat6 RJ45 using a native 3.3V SP3485 transceiver.".into(),
            when_to_use: "Use for ANY RS-485 / Modbus RTU device (Renogy, EPEVER, Eastron SDM120/630, Pylontech, 7-in-1 Weather Stations, Soil NPK probes, industrial meters). Always prefer 3.3V SP3485/MAX3485 over 5V MAX485 so Pico GP1 RX stays 3.3V-safe!".into(),
            wiring_diagram: "Pico GP0 (TX) ─▶ SP3485 DI  |  Pico GP1 (RX) ◀─ SP3485 RO  |  Pico GP2 ─▶ DE+/RE\nSP3485 A (D+) ─┬─[120Ω]─┬─ SP3485 B (D-)  ──▶ RJ45 Pin 4 (A+) / Pin 5 (B-) / Pin 7-8 (GND)".into(),
            pin_mode_hint: Some("uart_tx".into()),
            components: vec![
                recipe_part_from_catalog("rec_485_ic", "passive_basic_sp3485", "SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout", "transceiver", "SP3485 (3.3V)", "level_shift", Some("tx"), 1, "Native 3.3V RS-485 transceiver: VCC→3V3, GND→GND, DI→GP0, RO→GP1, DE+RE→GP2."),
                recipe_part_from_catalog("rec_485_term", "passive_res_120_ohm", "120 Ω 1/4W 1% Metal Film Resistor", "resistor", "120 Ω", "inline_series", Some("tx"), 1, "Differential bus termination resistor wired directly across A (D+) and B (D-) at bus ends."),
                recipe_part_from_catalog("rec_485_rj45", "passive_basic_rj45_breakout", "RJ45 8P8C Modular Jack Breakout Board (8-Pin Screw/Header)", "connector", "RJ45 8P8C", "custom", Some("rx"), 1, "Breaks out Cat5/Cat6 RJ45 pins cleanly without cutting cables (verify vendor A+/B-/Power pinout!)."),
            ],
        },
        InterfacingRecipe {
            id: "rj11_weather_anemometer_rain".into(),
            name: "RJ11 / RJ12 Weather Station Sensors (Davis 6410 / 6463 / SparkFun / Misol)".into(),
            category: "Weather & RJ45 Data Buses".into(),
            summary: "Breaks out 6P4C/6P6C RJ11/RJ12 weather station cables (Davis Vantage Pro2, SparkFun, Fine Offset, Misol) with external 10 kΩ pull-up and 100 nF hardware reed debounce for reliable wind speed & rain counting.".into(),
            when_to_use: "Use when wiring a Davis 6410 Anemometer (Red=GND, Black=Speed, Green=Vane, Yellow=3V3), Davis 6463/7852 Rain Bucket, or SparkFun/Misol RJ11 weather meters directly to Pico GPIOs.".into(),
            wiring_diagram: "Davis 6410 RJ11/RJ12: Yellow(P6)→3V3 | Red(P3)→AGND | Green(P5)→GP26 (ADC Vane)\n                      Black(P4)─┬─▶ Pico GP14 (pulse_counter)\n                                ├─[10kΩ]─ 3V3  |  └─[100nF]─ GND (reed debounce)".into(),
            pin_mode_hint: Some("pulse_counter".into()),
            components: vec![
                recipe_part_from_catalog("rec_wx_rj11", "passive_basic_rj11_breakout", "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)", "connector", "RJ11/RJ12", "custom", Some("speed"), 1, "Cleanly breaks out 4/6-pin weather cords — NEVER plug RJ11 weather sensors into an Ethernet jack!"),
                recipe_part_from_catalog("rec_wx_pu", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_up", Some("speed"), 1, "Strong 3.3V pull-up for long 40 ft outdoor anemometer/rain cable runs (or upper divider for SparkFun wind vane)."),
                recipe_part_from_catalog("rec_wx_deb", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("speed"), 1, "Hardware reed-switch debounce & EMI filter from GPIO to GND."),
            ],
        },
        InterfacingRecipe {
            id: "subghz_davis_iss_radio".into(),
            name: "Wireless Weather Station Sub-GHz SPI Receiver (RFM69HCW / CC1101 — Davis ISS / 433 / 915 MHz)".into(),
            category: "Weather & RJ45 Data Buses".into(),
            summary: "Adds a 3.3V RFM69HCW or TI CC1101 SPI sub-GHz radio module to receive wireless Davis Vantage Pro2 ISS, AcuRite, Fine Offset, Ecowitt, and Oregon Scientific weather broadcasts directly on your Pico.".into(),
            when_to_use: "Use when you want to read your existing outdoor wireless weather station (Davis ISS 915/868 MHz, AcuRite 433 MHz, Fine Offset) without running cables or touching outdoor sensor wiring.".into(),
            wiring_diagram: "Pico 3V3 ─[100nF to GND]─▶ RFM69/CC1101 VCC (3.3V ONLY!)\nPico GP18(SCK)/GP19(MOSI)/GP16(MISO)/GP17(CS) ◀─▶ SPI Radio ──▶ Quarter-Wave Antenna".into(),
            pin_mode_hint: Some("digital_out".into()),
            components: vec![
                recipe_part_from_catalog("rec_rf_mod", "passive_basic_rfm69hcw", "RFM69HCW 915/868 MHz SPI Packet Radio Transceiver (Davis ISS Receiver)", "transceiver", "RFM69 / CC1101", "level_shift", Some("cs"), 1, "Strictly 3.3V SPI sub-GHz receiver (use 915 MHz for US Davis ISS, 868 MHz EU, or CC1101 for 433 MHz AcuRite/Fine Offset)."),
                recipe_part_from_catalog("rec_rf_cap", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("power"), 1, "Local RF supply decoupling capacitor right across radio VCC and GND."),
            ],
        },
        InterfacingRecipe {
            id: "rj45_diff_i2c_qwiicbus".into(),
            name: "Long-Distance Differential I2C over Cat5/Cat6 RJ45 (QwiicBus PCA9615 — 100 ft)".into(),
            category: "Weather & RJ45 Data Buses".into(),
            summary: "Extends standard 3.3V Pico I2C sensors (BME280, SHT31, ADS1115, VEML7700) up to 100 feet across a home, greenhouse, or weather mast using ordinary Cat5e/Cat6 RJ45 patch cables.".into(),
            when_to_use: "Use whenever an I2C sensor needs to sit more than 2–3 feet away from your Raspberry Pi Pico (e.g. outdoor radiation shield or remote greenhouse bed).".into(),
            wiring_diagram: "Pico GP4(SDA)/GP5(SCL)/3V3/GND ─▶ PCA9615 Endpoint #1 ══[Cat5/Cat6 RJ45 up to 100ft]══ ▶ PCA9615 #2 ─▶ Remote I2C Sensors".into(),
            pin_mode_hint: Some("i2c_sda".into()),
            components: vec![
                recipe_part_from_catalog("rec_qb_pair", "passive_basic_pca9615_qwiicbus", "SparkFun QwiicBus PCA9615 Differential I2C-over-RJ45 Endpoint", "ic", "PCA9615 Diff-I2C", "level_shift", Some("sda"), 2, "Requires 2 PCA9615 endpoints (1 local at Pico + 1 remote at sensor box) linked by a straight-through Cat5e/Cat6 cable."),
            ],
        },
        InterfacingRecipe {
            id: "neopixel_5v".into(),
            name: "5V Addressable LED / NeoPixel Strip Interface (WS2812B)".into(),
            category: "LEDs & Lighting".into(),
            summary: "Adds 3.3V→5V data level shifting, 330 Ω data protection, and 1000 µF 5V bulk capacitance.".into(),
            when_to_use: "Recommended for reliable, flicker-free 5V WS2812B / SK6812 NeoPixel strips powered by an external 5V PSU.".into(),
            wiring_diagram: "Pico GPIO ─▶ 74AHCT125 ─[330Ω]─▶ Strip DIN  |  Ext 5V ─[1000µF]─ GND".into(),
            pin_mode_hint: Some("pwm".into()),
            components: vec![
                recipe_part_from_catalog("rec_np_lvl", "passive_basic_74ahct125", "74AHCT125 Quad 3.3V-to-5V High-Speed Level Shifter", "level_shifter", "3.3V → 5V", "level_shift", Some("din"), 1, "Boosts 3.3V Pico data signal to 5V logic."),
                recipe_part_from_catalog("rec_np_r", "passive_res_330_ohm", "330 Ω 1/4W 1% Metal Film Resistor", "resistor", "330 Ω", "inline_series", Some("din"), 1, "Inline data-line damping & protection resistor close to strip DIN."),
                recipe_part_from_catalog("rec_np_c", "passive_cap_1000uf_elec", "1000 µF 16V–25V Electrolytic Capacitor", "capacitor", "1000 µF", "decoupling", Some("power"), 1, "Across external 5V and GND at the LED strip power feed."),
            ],
        },
        InterfacingRecipe {
            id: "industrial_4_20ma_receiver".into(),
            name: "4–20 mA Industrial Current Loop Receiver (150 Ω 0.1% Shunt + NAMUR NE43 Faults)".into(),
            category: "Industrial & Scientific Conditioning".into(),
            summary: "Converts any 24VDC 4–20 mA pressure transmitter, pyrometer, level sensor, or plant gas detector cleanly into 0.600V–3.000V for Pico GP26 (adc_4_20ma) with automatic <3.2 mA open-wire & >21 mA short detection.".into(),
            when_to_use: "Use for ANY 2-wire or 4-wire 4–20 mA industrial process transmitter (WIKA, Rosemount, Omega, Honeywell, MSA, Dräger, Optris). 150 Ω gives exact 0.60V–3.00V span with safe headroom up to 22 mA = 3.30V!".into(),
            wiring_diagram: "+24VDC ─▶ Sensor (+) | Sensor (-) ─┬─▶ Pico GP26 (adc_4_20ma)\n                                   ├─[150Ω 0.1%]─ AGND & 24V (-)\n                                   ├─[100nF]───── AGND\n                                   └─[3.3V Zener]─ AGND (over-current clamp)".into(),
            pin_mode_hint: Some("adc_4_20ma".into()),
            components: vec![
                recipe_part_from_catalog("rec_420_shunt", "passive_res_150_01pct", "150 Ω 0.1% Precision Metal Film Resistor (4–20 mA Loop Shunt)", "resistor", "150 Ω 0.1%", "voltage_divider", Some("loop"), 1, "Precision shunt across Pico ADC & AGND: 4 mA = 0.600V, 20 mA = 3.000V, 22 mA = 3.300V."),
                recipe_part_from_catalog("rec_420_cap", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("loop"), 1, "Filters 50/60 Hz plant EMI right across Pico ADC & AGND."),
                recipe_part_from_catalog("rec_420_zen", "passive_diode_zener_3v3", "1N4728A / BZX55C3V3 3.3V Zener Clamp Diode", "diode", "3.3V Zener", "voltage_divider", Some("loop"), 1, "Protects Pico ADC pin if sensor fails shorted (>22 mA)."),
            ],
        },
        InterfacingRecipe {
            id: "industrial_0_10v_dac_output".into(),
            name: "0–10V / 0–5V Industrial Analog Setpoint Output (MCP4725 I2C DAC + LM358 3× Op-Amp)".into(),
            category: "Industrial & Scientific Conditioning".into(),
            summary: "Amplifies a 3.3V MCP4725 12-bit I2C DAC cleanly to 0–10.0V (or 0–5.0V) to drive MKS/Bronkhorst MFC setpoints, VFDs, proportional valves, and piezo nanopositioning stages.".into(),
            when_to_use: "Use whenever an industrial or lab controller requires a true DC 0–10V or 0–5V analog control voltage instead of raw PWM.".into(),
            wiring_diagram: "Pico GP4/GP5 (I2C) ─▶ MCP4725 (0–3.3V) ─▶ LM358 (+IN, powered by 12–24V)\nLM358 Out (0–10V) ─┬─▶ Target Setpoint (+)  |  LM358 (-IN) ◀─[22kΩ/10kΩ]─ GND".into(),
            pin_mode_hint: Some("i2c_sda".into()),
            components: vec![
                recipe_part_from_catalog("rec_010o_op", "passive_basic_lm358_opamp", "LM358 Dual Single-Supply Op-Amp (3V–32V, DIP-8)", "ic", "LM358", "inline_series", Some("sda"), 1, "Power Pin 8 from +12V–24VDC (linear PSU recommended for piezo stages) so output swings cleanly to 10.0V."),
                recipe_part_from_catalog("rec_010o_rf", "passive_res_22k", "22 kΩ 1/4W 1% Metal Film Resistor", "resistor", "22 kΩ", "voltage_divider", Some("sda"), 1, "Non-inverting feedback resistor Rf (Pin 1 → Pin 2)."),
                recipe_part_from_catalog("rec_010o_rg", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", Some("sda"), 1, "Gain-setting resistor Rg (Pin 2 → GND) yielding G = 1 + 22k/10k = 3.2× headroom."),
            ],
        },
        InterfacingRecipe {
            id: "industrial_0_10v_input_divider".into(),
            name: "0–10V Industrial / Baratron Sensor → 3.12V Pico ADC Divider + Clamp".into(),
            category: "Industrial & Scientific Conditioning".into(),
            summary: "Scales a 0–10VDC analog sensor output (MKS Baratron, biased Thorlabs DET photodiode, 0–10V pressure/flow transmitter) cleanly to 0–3.125V for Pico GP26–GP28.".into(),
            when_to_use: "Mandatory whenever reading a 0–10VDC industrial transmitter or laboratory voltage monitor on a 3.3V RP2040 ADC pin.".into(),
            wiring_diagram: "0–10V Sensor Out ─[22kΩ 1%]─┬─▶ Pico GP26 (ADC0, max 3.125V)\n                            ├─[10kΩ 1%]── AGND\n                            ├─[100nF]──── AGND  |  └─[3.3V Zener]─ AGND".into(),
            pin_mode_hint: Some("adc".into()),
            components: vec![
                recipe_part_from_catalog("rec_010i_top", "passive_res_22k", "22 kΩ 1/4W 1% Metal Film Resistor", "resistor", "22 kΩ", "voltage_divider", Some("adc"), 1, "Upper 10V→3.125V divider resistor."),
                recipe_part_from_catalog("rec_010i_bot", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", Some("adc"), 1, "Lower divider resistor to Pico AGND (10.0V × 10 / 32 = 3.125V)."),
                recipe_part_from_catalog("rec_010i_cap", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("adc"), 1, "Anti-aliasing RC filter across GP26 & AGND."),
                recipe_part_from_catalog("rec_010i_zen", "passive_diode_zener_3v3", "1N4728A / BZX55C3V3 3.3V Zener Clamp Diode", "diode", "3.3V Zener", "voltage_divider", Some("adc"), 1, "Clamps transient spikes >10.5V to 3.3V."),
            ],
        },
        InterfacingRecipe {
            id: "industrial_24vdc_pnp_opto_in".into(),
            name: "24VDC PLC / M12 Industrial Sensor → 3.3V Pico (5 kV PC817 Isolated)".into(),
            category: "Industrial & Scientific Conditioning".into(),
            summary: "Galvanically isolates 24VDC PNP/NPN discrete outputs from Allen-Bradley/Rockwell PLCs, Omron photoeyes, or M12 4-pin IO-Link SIO sensors into a 3.3V Pico GPIO.".into(),
            when_to_use: "Use on ANY 24VDC industrial discrete sensor or PLC cabinet output so 24V surges and plant ground loops can never reach your Pico.".into(),
            wiring_diagram: "24V Sensor (M12 Pin 4 Blk) ─[2.2kΩ 0.5W]─▶ PC817 P1 | P2 ─▶ 24V 0V (Pin 3 Blu)\n                                           ═══ 5kV Isolation ═══\nPico GP16 (PULL_UP) ◀─┬─ PC817 P4 (C) | P3 (E) ─▶ Pico GND  (└─[100nF]─ GND)".into(),
            pin_mode_hint: Some("digital_in".into()),
            components: vec![
                recipe_part_from_catalog("rec_24i_m12", "passive_basic_m12_4pin_breakout", "M12 4-Pin A-Coded Field Sensor Breakout / Pigtail", "connector", "M12 4-Pin", "custom", Some("signal"), 1, "IEC M12 wire colors: 1=Brown (+24V), 2=White (Aux), 3=Blue (0V), 4=Black (Signal Q/C)."),
                recipe_part_from_catalog("rec_24i_opto", "passive_basic_pc817", "PC817 1-Channel Optocoupler Isolator (DIP-4)", "ic", "PC817", "inline_series", Some("signal"), 1, "5 kV isolation between 24V cabinet ground and Pico 3.3V ground."),
                recipe_part_from_catalog("rec_24i_r", "passive_res_2_2k", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "inline_series", Some("signal"), 1, "Limits 24VDC LED current to ~10 mA (parallel two 4.7 kΩ 1/4W resistors for 0.5W rating)."),
                recipe_part_from_catalog("rec_24i_c", "passive_cap_100nf", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", Some("signal"), 1, "Hardware EMI & contact-bounce filter on Pico GP16."),
            ],
        },
        InterfacingRecipe {
            id: "industrial_rs232_max3232_db9".into(),
            name: "Industrial / Lab RS-232 DB9 Bridge (3.3V MAX3232 — Bronkhorst / Alicat / Fisher / SCPI)".into(),
            category: "Industrial & Scientific Conditioning".into(),
            summary: "Safely translates true ±12V RS-232 serial ports on Bronkhorst/Alicat MFCs, Fisher/Orion benchtop meters, and PyMeasure/QCoDeS SCPI lab instruments to 3.3V Pico UART0.".into(),
            when_to_use: "Required for ANY DB9 RS-232 lab or plant instrument — connecting ±12V RS-232 directly to a Pico destroys the RP2040! Always use 3.3V-capable MAX3232 (not 5V-only MAX232).".into(),
            wiring_diagram: "Pico GP0 (TX) ─▶ MAX3232 T1IN | T1OUT (±9V) ─▶ DB9 Pin 3 (or 2)\nPico GP1 (RX) ◀─ MAX3232 R1OUT | R1IN (±12V) ◀─ DB9 Pin 2 (or 3)  |  GND ↔ DB9 Pin 5".into(),
            pin_mode_hint: Some("uart_tx".into()),
            components: vec![
                recipe_part_from_catalog("rec_232_ic", "passive_basic_max3232", "MAX3232 3.3V RS-232 to TTL Serial Transceiver Module", "transceiver", "MAX3232 (3.3V)", "level_shift", Some("tx"), 1, "3.3V-native RS-232 charge-pump transceiver with ±15kV ESD protection."),
                recipe_part_from_catalog("rec_232_db9", "passive_basic_db9_breakout", "DB9 Male/Female Screw-Terminal Breakout Board (9-Pin D-Sub)", "connector", "DB9 9-Pin", "custom", Some("rx"), 1, "Solderless screw terminals for RS-232 and Bronkhorst MFC cables."),
            ],
        },
        InterfacingRecipe {
            id: "industrial_solenoid_24v_din43650".into(),
            name: "24VDC Process Solenoid Valve Driver (IRLZ44N MOSFET + 1N4007 Flyback + DIN 43650)".into(),
            category: "Industrial & Scientific Conditioning".into(),
            summary: "Drives 24VDC ASCO, SMC, Festo, or Grainger industrial solenoid valves cleanly from a 3.3V Pico GPIO with fail-safe boot pull-down and mandatory inductive kickback clamping.".into(),
            when_to_use: "Use for ANY 12VDC/24VDC industrial pneumatic or fluid solenoid valve (DIN 43650 Form A plug or flying leads).".into(),
            wiring_diagram: "+24VDC ─┬─ DIN43650 P1 ─[Coil]─ P2 ─┬─ IRLZ44N Drain | Source ─▶ GND & 24V(-)\n        └──────◀[1N4007]────────────┘   Gate ◀─[100Ω]─ Pico GP14 (+[10kΩ]─GND)".into(),
            pin_mode_hint: Some("digital_out".into()),
            components: vec![
                recipe_part_from_catalog("rec_dsol_fet", "passive_trans_irlz44n", "IRLZ44N Logic-Level N-Channel Power MOSFET (55V 47A)", "mosfet", "IRLZ44N", "inline_series", Some("valve"), 1, "Low-side logic MOSFET switching 24VDC coils cleanly at 3.3V gate drive."),
                recipe_part_from_catalog("rec_dsol_fly", "passive_diode_1n4007", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", Some("power"), 1, "MANDATORY anti-parallel diode across DIN 43650 Pins 1 & 2 (cathode band to +24V)."),
                recipe_part_from_catalog("rec_dsol_rg", "passive_res_100_ohm", "100 Ω 1/4W 1% Metal Film Resistor", "resistor", "100 Ω", "inline_series", Some("valve"), 1, "Limits gate charge current from Pico GPIO."),
                recipe_part_from_catalog("rec_dsol_pd", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_down", Some("valve"), 1, "Fail-safe pull-down keeping solenoid CLOSED while Pico reboots."),
                recipe_part_from_catalog("rec_dsol_din", "passive_basic_din43650_conn", "DIN 43650 Form A (EN 175301-803) Solenoid Connector", "connector", "DIN 43650", "custom", Some("power"), 1, "Standard 18mm industrial solenoid connector plug."),
            ],
        },
        InterfacingRecipe {
            id: "scientific_photodiode_tia_bnc".into(),
            name: "Si/Ge Photodiode Transimpedance Amplifier (BNC + TIA Op-Amp + 3.3V Clamp)".into(),
            category: "Industrial & Scientific Conditioning".into(),
            summary: "Converts nanoamp–milliamp photocurrent from Thorlabs/Hamamatsu Silicon or Germanium photodiodes into a linear, low-dark-current 0–3.3V signal for Pico GP26 ADC.".into(),
            when_to_use: "Use for bare Si/Ge photodiodes (zero-bias photovoltaic mode eliminates Ge dark current!) or BNC lab detectors needing TIA amplification & 3.3V over-voltage clamping.".into(),
            wiring_diagram: "BNC Photodiode (K→OpAmp -IN, A→AGND) | Feedback: [100kΩ || 100pF] Out→-IN\nOp-Amp Out ─┬─▶ Pico GP26 (ADC0)  |  └─[3.3V Zener]─ AGND (saturation clamp)".into(),
            pin_mode_hint: Some("adc".into()),
            components: vec![
                recipe_part_from_catalog("rec_tia_bnc", "passive_basic_bnc_breakout", "BNC Female Coaxial Terminal Breakout Adapter", "connector", "BNC Coaxial", "custom", Some("vout"), 1, "Shielded coaxial BNC adapter to optical photodiode housing."),
                recipe_part_from_catalog("rec_tia_op", "passive_basic_lm358_opamp", "LM358 / Low-Noise TIA Op-Amp Stage", "ic", "TIA Op-Amp", "inline_series", Some("vout"), 1, "Virtual-ground current-to-voltage converter (upgrade to OPA380/LMC6482 for picoamp labs)."),
                recipe_part_from_catalog("rec_tia_rf", "passive_res_100k", "100 kΩ 1/4W 1% Metal Film Resistor", "resistor", "100 kΩ", "inline_series", Some("vout"), 1, "Transimpedance gain resistor Rf (Vout = I_photo × Rf)."),
                recipe_part_from_catalog("rec_tia_cf", "passive_cap_100pf", "100 pF 50V C0G Capacitor", "capacitor", "100 pF", "decoupling", Some("vout"), 1, "Parallel feedback stability cap preventing oscillation from Ge diode junction capacitance."),
                recipe_part_from_catalog("rec_tia_zen", "passive_diode_zener_3v3", "1N4728A / BZX55C3V3 3.3V Zener Clamp Diode", "diode", "3.3V Zener", "voltage_divider", Some("vout"), 1, "Protects Pico ADC when laser power spikes."),
            ],
        },
        InterfacingRecipe {
            id: "scientific_quadrature_rs422_pio".into(),
            name: "RS-422 Differential Quadrature Receiver (Zygo Interferometer / Optical Encoder → Pico PIO)".into(),
            category: "Industrial & Scientific Conditioning".into(),
            summary: "Receives high-speed differential RS-422 A+/A- & B+/B- pulses from Zygo/Renishaw laser interferometers and linear encoders via AM26LS32 + 120 Ω terminators + 5V→3.0V dividers into Pico GP14/GP15.".into(),
            when_to_use: "Use for ANY differential RS-422 laser interferometer (Zygo, Keysight, Renishaw) or industrial linear/rotary optical encoder feeding MCUHive native `quadrature_pio`!".into(),
            wiring_diagram: "RS-422 A+/A- (120Ω) ─▶ AM26LS32 Ch1 ─[2.2k/3.3k]─▶ Pico GP14 (quadrature_a)\nRS-422 B+/B- (120Ω) ─▶ AM26LS32 Ch2 ─[2.2k/3.3k]─▶ Pico GP15 (quadrature_b)".into(),
            pin_mode_hint: Some("quadrature_a".into()),
            components: vec![
                recipe_part_from_catalog("rec_q422_rx", "passive_basic_am26ls32", "AM26LS32 Quad Differential RS-422 Line Receiver (DIP-16)", "transceiver", "AM26LS32", "level_shift", Some("quad_a"), 1, "Differential RS-422 quad receiver powered from 5V VBUS (Pin 4=5V, Pin 12=GND)."),
                recipe_part_from_catalog("rec_q422_term", "passive_res_120_ohm", "120 Ω 1/4W 1% Metal Film Resistor", "resistor", "120 Ω", "inline_series", Some("quad_a"), 2, "Differential impedance terminators across A+/A- and B+/B-."),
                recipe_part_from_catalog("rec_q422_top", "passive_res_2_2k", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", Some("quad_a"), 2, "Upper 5V→3.0V divider resistors on AM26LS32 Out A & Out B."),
                recipe_part_from_catalog("rec_q422_bot", "passive_res_3_3k", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", Some("quad_b"), 2, "Lower divider resistors to Pico GND on GP14 & GP15."),
            ],
        },
        InterfacingRecipe {
            id: "discrete_pwm_rc_dac_0_10v".into(),
            name: "Discrete 0–5V / 0–10V Analog Setpoint (PWM + 2-Stage RC Filter + LM358 — No DAC Breakout!)".into(),
            category: "Discrete / Low-Cost Substitutes".into(),
            summary: "Replaces an MCP4725 I2C DAC breakout with 20 kHz MCU PWM filtered through two 10 kΩ + 1 µF RC stages into a $0.30 DIP-8 LM358 op-amp (G=1.52× for 0–5V or G=3.03× for 0–10V).".into(),
            when_to_use: "Use whenever you want to drive an MFC, VFD, dimmer, or laser modulation input using $0.50 of jellybean parts instead of ordering an MCP4725 / GP8403 I2C DAC module.".into(),
            wiring_diagram: "MCU PWM ─[10kΩ]─┬─[10kΩ]─┬─▶ LM358 Pin 3 (+IN) ─▶ Pin 1 (0–5V / 0–10V Out)\n                [1µF]   [1µF]   (Feed LM358 Pin 8 from +12–15V ext PSU; tie 0V to MCU GND)".into(),
            pin_mode_hint: Some("pwm_output".into()),
            components: vec![
                recipe_part_from_catalog("rec_dpwm_r", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "inline_series", Some("pwm"), 3, "2× series RC filter resistors + 1× LM358 gain divider resistor."),
                recipe_part_from_catalog("rec_dpwm_c", "passive_cap_1uf", "1 µF 25V X7R Ceramic Capacitor", "capacitor", "1 µF", "decoupling", Some("pwm"), 2, "2× shunt filter capacitors to GND (fc ≈ 16 Hz, <5 mV ripple at 20 kHz PWM)."),
                recipe_part_from_catalog("rec_dpwm_op", "passive_basic_lm358_opamp", "LM358 Dual Single-Supply Op-Amp (DIP-8)", "ic", "LM358", "level_shift", Some("pwm"), 1, "Non-inverting gain stage powered from +12V/+15V external supply."),
                recipe_part_from_catalog("rec_dpwm_rf", "passive_res_22k", "22 kΩ 1/4W 1% Metal Film Resistor", "resistor", "22 kΩ", "voltage_divider", Some("pwm"), 1, "Feedback resistor Rf (22k/10k → 3.2× for 0–10V; swap for 4.7k/10k → 1.47× for 0–5V)."),
            ],
        },
        InterfacingRecipe {
            id: "discrete_max485_5v_to_3v3".into(),
            name: "Low-Cost RS-485 over Cut Cat5e (5V MAX485 + 2.2k/3.3k RX Divider — No SP3485 / RJ45 Breakout!)".into(),
            category: "Discrete / Low-Cost Substitutes".into(),
            summary: "Replaces hard-to-find 3.3V SP3485 & RJ45 breakout PCBs with a ubiquitous $0.50 5V MAX485, a 2-resistor RX voltage divider (3.0V safe on 3.3V MCUs), and a stripped Cat5e patch cord.".into(),
            when_to_use: "Use for Modbus RTU energy meters, weather stations, and industrial RS-485 buses when you only have standard 5V MAX485 chips and a spare Ethernet cable on hand.".into(),
            wiring_diagram: "MCU TX ─▶ MAX485 DI  |  MAX485 RO ─[2.2kΩ]─┬─▶ MCU RX (3.0V safe!)\nMAX485 A/B ─[120Ω]─▶ Cut Cat5e Blue(P4)/Blu-Wht(P5)   └─[3.3kΩ]─ GND".into(),
            pin_mode_hint: Some("uart_tx".into()),
            components: vec![
                recipe_part_from_catalog("rec_dm485_ic", "passive_basic_max485", "MAX485 5V Half-Duplex RS-485 Transceiver", "transceiver", "MAX485 (5V)", "level_shift", Some("tx"), 1, "Power from 5V rail; 3.3V TX drives DI high cleanly (>2.0V threshold)."),
                recipe_part_from_catalog("rec_dm485_r1", "passive_res_2_2k", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", Some("rx"), 1, "Series resistor from 5V MAX485 RO pin to 3.3V MCU RX."),
                recipe_part_from_catalog("rec_dm485_r2", "passive_res_3_3k", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", Some("rx"), 1, "Shunt resistor from MCU RX to GND (clamps 5V RO to 3.0V)."),
                recipe_part_from_catalog("rec_dm485_t", "passive_res_120_ohm", "120 Ω 1/4W 1% Metal Film Resistor", "resistor", "120 Ω", "inline_series", Some("tx"), 1, "Differential termination across A+ and B-."),
                recipe_part_from_catalog("rec_dm485_c5", "passive_basic_cat5_patch_cable", "Cut Cat5e Patch Cable + Screw Terminals", "connector", "Cut Cat5e", "custom", Some("rx"), 1, "Pin 4 Blue = A+, Pin 5 Blue/White = B-, Pin 7/8 Brown = Ref GND."),
            ],
        },
        InterfacingRecipe {
            id: "discrete_2n7000_i2c_shifter".into(),
            name: "Discrete Bidirectional 3.3V↔5V Level Shifter (2× 2N7000 MOSFET + 4× 10 kΩ — No Breakout PCB!)".into(),
            category: "Discrete / Low-Cost Substitutes".into(),
            summary: "Builds the classic Phillips/NXP AN97055 bidirectional I2C / 1-Wire level shifter directly on a breadboard from two $0.10 TO-92 2N7000 MOSFETs and four 10 kΩ resistors.".into(),
            when_to_use: "Use to connect 5V I2C, 1-Wire, or UART devices to a 3.3V MCU without waiting for a BSS138 or TXS0108E level-shifter breakout module.".into(),
            wiring_diagram: "3.3V MCU Pin ─┬─(S) [2N7000] (D)─┬─ 5V Device Pin\n              [10kΩ→3V3]  (G)→3V3  [10kΩ→5V]".into(),
            pin_mode_hint: Some("i2c_sda".into()),
            components: vec![
                recipe_part_from_catalog("rec_d2n7_fet", "passive_trans_2n7000", "2N7000 N-Channel Small-Signal MOSFET (TO-92)", "mosfet", "2N7000", "level_shift", Some("sda"), 2, "Gate tied to 3.3V rail, Source to 3.3V MCU side, Drain to 5V device side."),
                recipe_part_from_catalog("rec_d2n7_pu", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_up", Some("sda"), 4, "2× pull-ups on 3.3V side + 2× pull-ups on 5V side (use 4.7 kΩ for 400 kHz I2C)."),
            ],
        },
        InterfacingRecipe {
            id: "discrete_bjt_rs232_db9".into(),
            name: "Discrete RS-232 Interface (2× 2N2222A + 1N4148 Clamp + Cut DB9 — No MAX3232 Module!)".into(),
            category: "Discrete / Low-Cost Substitutes".into(),
            summary: "Replaces a MAX3232 module & DB9 breakout with two jellybean NPN transistors, a reverse-voltage clamp diode, and resistors for short-cable benchtop RS-232 (≤38400 baud).".into(),
            when_to_use: "Use for short benchtop serial links to MFCs, lab scales, or SCPI instruments when you don't have a MAX3232 breakout on hand.".into(),
            wiring_diagram: "DB9 TX (±12V) ─[10kΩ]─┬─▶ 2N2222A Base (1N4148 clamp to GND) ─▶ Coll [4.7kΩ→3V3] ─▶ MCU RX\nMCU TX ─[1kΩ]─▶ 2N2222A Base ─▶ Coll [4.7kΩ→5V] ─▶ DB9 RX (inverted 0–5V)".into(),
            pin_mode_hint: Some("uart_tx".into()),
            components: vec![
                recipe_part_from_catalog("rec_d232_q", "passive_trans_2n2222a", "2N2222A NPN BJT Transistor", "transistor", "2N2222A", "level_shift", Some("tx"), 2, "One inverter/clamping stage for RX, one inverting driver for TX."),
                recipe_part_from_catalog("rec_d232_d", "passive_diode_1n4148", "1N4148 Fast Switching Signal Diode", "diode", "1N4148", "flyback", Some("rx"), 1, "Clamps negative −12V RS-232 swings safely to −0.7V at RX transistor base."),
                recipe_part_from_catalog("rec_d232_r10", "passive_res_10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "inline_series", Some("rx"), 1, "Current-limiting input resistor for ±12V RS-232 RX."),
                recipe_part_from_catalog("rec_d232_r47", "passive_res_4_7k", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", Some("tx"), 2, "Collector pull-up resistors (3.3V on MCU RX side, 5V on DB9 TX side)."),
            ],
        },
        InterfacingRecipe {
            id: "discrete_slow_i2c_cat5".into(),
            name: "Long-Run I2C over Cut Cat5e (2.2 kΩ Pull-Ups + 100 Ω Damping — No QwiicBus PCA9615!)".into(),
            category: "Discrete / Low-Cost Substitutes".into(),
            summary: "Extends I2C 15–30 ft over an ordinary Ethernet cable by pairing SDA+GND & SCL+3V3, lowering clock to 10–25 kHz, and adding 2.2 kΩ pull-ups + 100 Ω series damping resistors.".into(),
            when_to_use: "Use for medium-distance remote I2C sensors (10–30 ft) instead of buying a pair of SparkFun QwiicBus PCA9615 differential extender boards.".into(),
            wiring_diagram: "MCU SDA ─[100Ω]─┬─▶ Cat5e Blue (paired w/ GND)   |  [2.2kΩ→3V3] on SDA & SCL\nMCU SCL ─[100Ω]─┬─▶ Cat5e Orange (paired w/ 3V3) |  Run I2C at 10–25 kHz".into(),
            pin_mode_hint: Some("i2c_sda".into()),
            components: vec![
                recipe_part_from_catalog("rec_di2c_pu", "passive_res_2_2k", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "pull_up", Some("sda"), 2, "Stronger pull-ups to overcome Cat5e cable capacitance (~50 pF/m)."),
                recipe_part_from_catalog("rec_di2c_damp", "passive_res_100_ohm", "100 Ω 1/4W 1% Metal Film Resistor", "resistor", "100 Ω", "inline_series", Some("sda"), 2, "Series damping resistors suppress ringing & ESD spikes on long wires."),
                recipe_part_from_catalog("rec_di2c_c5", "passive_basic_cat5_patch_cable", "Cut Cat5e Patch Cable + Screw Terminals", "connector", "Cut Cat5e", "custom", Some("sda"), 1, "NEVER pair SDA and SCL in the same twisted pair (causes crosstalk)! Pair SDA+GND and SCL+3V3."),
            ],
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::SpiSlaveConfig;

    #[test]
    fn embedded_catalog_loads_thousands_of_parts_and_passives() {
        let idx = catalog_index();
        assert!(
            idx.items.len() >= 8500,
            "Expected >= 8500 catalog items, got {}",
            idx.items.len()
        );
        let passives = search_catalog(
            &CatalogSearchParams {
                q: Some("4.7".into()),
                inline_only: true,
                limit: 20,
                ..Default::default()
            },
            &[],
        );
        assert!(passives.total >= 1, "Expected 4.7k resistor match");
        assert!(passives.items.iter().any(|i| i.id == "passive_res_4_7k"));

        // Verify SCT-013, HW-803, and RadioShack 276-0342 (02A14) commodity entries
        let sct = find_catalog_item("yhdc_sct013_000", &[]).expect("SCT-013-000 present");
        assert!(sct.default_inline_components.len() >= 4);
        assert!(!sct.pin_guide.is_empty());
        let hw803 = find_catalog_item("hw803_jqc3f_relay", &[]).expect("HW-803 JQC-3F present");
        assert!(hw803.default_inline_components.len() >= 3);
        let rs_us = find_catalog_item("radioshack_2760342_ultrasonic", &[])
            .expect("RadioShack 276-0342 / 02A14 present");
        assert_eq!(rs_us.pin_requirements[0].mode, "ultrasonic_1pin");
        assert!(rs_us.default_inline_components.len() >= 2);
        assert!(rs_us.pin_guide.len() >= 3);

        // Verify L3G4200D Fritzing entry now resolves to Verified + Native I2C with °/s unit and complete pin-by-pin guide
        let l3g = find_catalog_item("fz_l3g4200d_breakout_v10", &[]).expect("L3G4200D present");
        assert!(l3g.pin_requirements.iter().any(|p| p.mode == "i2c_sda"));
        assert!(l3g.i2c_addresses.contains(&"0x68".to_string()));
        assert_eq!(l3g.default_config.unit, "°/s");
        assert_eq!(l3g.default_config.scale, 1.0);
        assert_eq!(l3g.verification, "verified");
        assert_eq!(l3g.driver_support, "native");
        assert!(l3g.pin_guide.iter().any(|g| g.pin == "CS" && g.category == "tie"));
        assert!(l3g.pin_guide.iter().any(|g| g.pin == "SDO" && g.category == "tie"));

        // Verify Phase 7 trust metadata & zero validation errors on flagship + key parts
        for id in ["bme280_climate", "yhdc_sct013_000", "hw803_jqc3f_relay", "fz_l3g4200d_breakout_v10"] {
            let item = find_catalog_item(id, &[]).expect("key part present");
            let errs: Vec<_> = validate_catalog_item(&item, 0)
                .into_iter()
                .filter(|i| i.severity == "error")
                .collect();
            assert!(errs.is_empty(), "Unexpected errors on {id}: {errs:?}");
        }

        // Verify enriched intermediate boards & discrete simple-parts substitutes all exist with buy links
        for id in [
            "passive_basic_srd05_relay",
            "passive_basic_gl5528_ldr",
            "passive_basic_iot_power_relay",
            "passive_basic_lm393_comp",
            "passive_basic_reed_switch",
            "passive_basic_float_switch",
            "passive_basic_cat5_patch_cable",
            "passive_basic_rj11_cord_cut",
            "passive_basic_pc817",
            "passive_basic_max485",
            "passive_trans_2n7000",
            "passive_diode_zener_3v3",
        ] {
            let item = find_catalog_item(id, &[]).unwrap_or_else(|| panic!("Missing {id}"));
            assert!(
                item.purchase_url.as_ref().is_some_and(|u| u.starts_with("http")),
                "Expected purchase_url on {id}"
            );
        }
        assert!(
            interfacing_recipes()
                .iter()
                .any(|r| r.id == "discrete_pwm_rc_dac_0_10v"),
            "Expected discrete PWM RC DAC recipe"
        );

        // Verify KiCad LaTeX subscript fix (LM35 V_{OUT} -> VOUT mapped to Pico GP26)
        if let Some(lm35) = find_catalog_item("kc_sensor_temperature_lm35_d", &[]) {
            assert_eq!(lm35.form_factor, "bare_ic");
            assert!(lm35.pin_guide.iter().any(|g| g.category == "gpio" && g.pin == "VOUT"));
        }

        // Verify recipes resolve real catalog items (31 recipes including Phase 8 industrial & scientific signal conditioning)
        let recipes = interfacing_recipes();
        assert!(recipes.len() >= 31, "Expected >= 31 recipes, got {}", recipes.len());
        assert!(recipes.iter().any(|r| r.id == "servo_button_pusher"));
        assert!(recipes.iter().any(|r| r.id == "optocoupler_button_tap"));
        assert!(recipes.iter().any(|r| r.id == "pcb_led_optocoupler_tap"));
        assert!(recipes.iter().any(|r| r.id == "acs712_inline_ac_current"));
        assert!(recipes.iter().any(|r| r.id == "rs485_modbus_rj45"));
        assert!(recipes.iter().any(|r| r.id == "rj11_weather_anemometer_rain"));
        assert!(recipes.iter().any(|r| r.id == "industrial_4_20ma_receiver"));
        assert!(recipes.iter().any(|r| r.id == "industrial_0_10v_dac_output"));
        assert!(recipes.iter().any(|r| r.id == "industrial_rs232_max3232_db9"));
        assert!(recipes.iter().any(|r| r.id == "scientific_quadrature_rs422_pio"));
        assert!(recipes.iter().all(|r| !r.components.is_empty()));

        // Verify Phase 8 industrial & scientific curated blueprints + harvested brands
        for id in [
            "mks_1179a_1479a_mfc",
            "bronkhorst_elflow_mfc",
            "thermocouple_max31856_universal",
            "rtd_max31865_pt100_pt1000",
            "pressure_transmitter_4_20ma",
            "solenoid_valve_24vdc_din43650",
            "omron_e5cc_e5cn_pid_rs485",
            "allen_bradley_24vdc_plc_io",
            "thorlabs_si_ge_photodiode_tia",
            "hamamatsu_pmt_detector_hv",
            "ortec_canberra_hpge_detector",
            "zygo_interferometer_quadrature",
        ] {
            let item = find_catalog_item(id, &[]).unwrap_or_else(|| panic!("Phase 8 flagship {} missing", id));
            assert_eq!(item.verification, "verified");
            let errs: Vec<_> = validate_catalog_item(&item, 0)
                .into_iter()
                .filter(|i| i.severity == "error")
                .collect();
            assert!(errs.is_empty(), "Unexpected validation errors for {}: {:?}", id, errs);
        }
        let press_420 = find_catalog_item("pressure_transmitter_4_20ma", &[]).unwrap();
        assert!(press_420.pin_requirements.iter().any(|p| p.mode == "adc_4_20ma"));
        let zygo = find_catalog_item("zygo_interferometer_quadrature", &[]).unwrap();
        assert!(zygo.pin_requirements.iter().any(|p| p.mode == "quadrature_a"));
        assert!(zygo.pin_requirements.iter().any(|p| p.mode == "quadrature_b"));

        let thorlabs = search_catalog(
            &CatalogSearchParams {
                q: Some("thorlabs".into()),
                limit: 20,
                ..Default::default()
            },
            &[],
        );
        assert!(thorlabs.total >= 10, "Expected >= 10 Thorlabs matches, got {}", thorlabs.total);
        let omron = search_catalog(
            &CatalogSearchParams {
                q: Some("omron".into()),
                limit: 20,
                ..Default::default()
            },
            &[],
        );
        assert!(omron.total >= 15, "Expected >= 15 Omron matches, got {}", omron.total);

        // Verify Davis Vantage Pro2 weather suite & RJ45/RS-485 Modbus catalog entries
        let davis = find_catalog_item("davis_vantage_pro2_iss", &[])
            .expect("Davis Vantage Pro2 ISS present");
        assert_eq!(davis.verification, "verified");
        assert!(davis.pin_requirements.iter().any(|p| p.mode == "pulse_counter"));
        let d6410 = find_catalog_item("davis_6410_anemometer", &[])
            .expect("Davis 6410 Anemometer present");
        assert_eq!(d6410.default_config.unit, "mph");
        let rs485_gw = find_catalog_item("rj45_rs485_modbus_generic", &[])
            .expect("RS-485 RJ45 Gateway present");
        assert!(rs485_gw.pin_requirements.iter().any(|p| p.mode == "uart_tx"));

        // Verify Ninja / iFixit consumer appliances & dual-path blueprints are searchable
        let ninja = search_catalog(
            &CatalogSearchParams {
                q: Some("ninja".into()),
                limit: 20,
                ..Default::default()
            },
            &[],
        );
        assert!(ninja.total >= 10, "Expected >= 10 Ninja matches, got {}", ninja.total);
        let servo_bp = find_catalog_item("appliance_servo_button_pusher", &[])
            .expect("SG90 zero-opening servo pusher blueprint present");
        assert_eq!(servo_bp.default_config.pwm_freq_hz, Some(50));
        assert_eq!(servo_bp.default_config.pulse_ms, Some(600));

        let i2c_76 = match_i2c_address_in_catalog(0x76);
        assert!(!i2c_76.is_empty(), "Expected I2C 0x76 matches (BME280/BMP280)");
    }

    #[test]
    fn recommend_pins_for_board_slots_spi_slave_and_master_per_mcu() {
        let mut spi_item = CatalogHardware {
            id: "test_spi_hs".into(),
            name: "Portable SPI Handshake".into(),
            manufacturer: "Test".into(),
            part_number: "SPI-1".into(),
            category: "Custom".into(),
            kind: ComponentKind::AnalogSensor,
            description: "Test".into(),
            supply_voltage: "3.3V".into(),
            wiring_notes: "".into(),
            formula_description: "".into(),
            driver_hint: "spi_slave_responder".into(),
            purchase_url: None,
            vendor: None,
            datasheet_url: None,
            image_url: None,
            i2c_addresses: vec![],
            source: "Imported Code".into(),
            verification: "verified".into(),
            form_factor: "module".into(),
            driver_support: "generic_io".into(),
            electrical_value: None,
            is_inline_part: false,
            pin_requirements: vec![
                PinRequirement { role: "spi_mosi".into(), label: "MOSI".into(), mode: "spi_mosi".into(), recommended_gpio: 16, allowed_gpios: valid_pico_w_gpios(), required: true },
                PinRequirement { role: "spi_cs".into(), label: "CS".into(), mode: "spi_cs".into(), recommended_gpio: 17, allowed_gpios: valid_pico_w_gpios(), required: true },
                PinRequirement { role: "spi_sck".into(), label: "SCK".into(), mode: "spi_sck".into(), recommended_gpio: 18, allowed_gpios: valid_pico_w_gpios(), required: true },
                PinRequirement { role: "spi_miso".into(), label: "MISO".into(), mode: "spi_miso".into(), recommended_gpio: 19, allowed_gpios: valid_pico_w_gpios(), required: true },
            ],
            pin_guide: vec![],
            companion_hardware: vec![],
            default_inline_components: vec![],
            default_config: ComponentConfig {
                spi_slave: Some(SpiSlaveConfig {
                    enabled: true,
                    spi_mode: 0,
                    ..Default::default()
                }),
                ..Default::default()
            },
            secondary_unit: None,
            custom: true,
        };

        let used = HashSet::new();
        let pin_map = |pins: Vec<PinBinding>| -> HashMap<String, u8> {
            pins.into_iter().map(|p| (p.role, p.gpio)).collect()
        };

        // SPI Slave on Pico W: GP16=MOSI(RX), GP17=CS, GP18=SCK, GP19=MISO(TX)
        let pico_slave = pin_map(recommend_pins_for_board(&spi_item, &used, "pico_w"));
        assert_eq!(pico_slave.get("spi_mosi"), Some(&16));
        assert_eq!(pico_slave.get("spi_cs"), Some(&17));
        assert_eq!(pico_slave.get("spi_sck"), Some(&18));
        assert_eq!(pico_slave.get("spi_miso"), Some(&19));

        // ESP32 DevKit VSPI: GPIO23=MOSI, GPIO19=MISO, GPIO18=SCK, GPIO5=CS
        let esp32 = pin_map(recommend_pins_for_board(&spi_item, &used, "esp32_devkit"));
        assert_eq!(esp32.get("spi_mosi"), Some(&23));
        assert_eq!(esp32.get("spi_miso"), Some(&19));
        assert_eq!(esp32.get("spi_sck"), Some(&18));
        assert_eq!(esp32.get("spi_cs"), Some(&5));

        // Arduino Uno R3: D11=MOSI, D12=MISO, D13=SCK, D10=CS
        let uno = pin_map(recommend_pins_for_board(&spi_item, &used, "arduino_uno_r3"));
        assert_eq!(uno.get("spi_mosi"), Some(&11));
        assert_eq!(uno.get("spi_miso"), Some(&12));
        assert_eq!(uno.get("spi_sck"), Some(&13));
        assert_eq!(uno.get("spi_cs"), Some(&10));

        // Linux Raspberry Pi: BCM10=MOSI, BCM9=MISO, BCM11=SCK, BCM8=CS
        let rpi = pin_map(recommend_pins_for_board(&spi_item, &used, "linux_rpi"));
        assert_eq!(rpi.get("spi_mosi"), Some(&10));
        assert_eq!(rpi.get("spi_miso"), Some(&9));
        assert_eq!(rpi.get("spi_sck"), Some(&11));
        assert_eq!(rpi.get("spi_cs"), Some(&8));

        // SPI Master on Pico W swaps MOSI(TX)=19 and MISO(RX)=16
        spi_item.default_config.spi_slave = None;
        let pico_master = pin_map(recommend_pins_for_board(&spi_item, &used, "pico_w"));
        assert_eq!(pico_master.get("spi_mosi"), Some(&19));
        assert_eq!(pico_master.get("spi_miso"), Some(&16));
    }
}
