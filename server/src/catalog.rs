use crate::models::{
    adc_pico_w_gpios, valid_pico_w_gpios, CalibrationCurve, CatalogHardware, CompanionHardware,
    ComponentConfig, ComponentKind, PinBinding, PinRequirement,
};
use std::collections::HashSet;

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

pub fn builtin_catalog() -> Vec<CatalogHardware> {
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
                invert: false,
                calibration: None,
            },
            secondary_unit: Some("RPM".to_string()),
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
                invert: false,
                calibration: None,
            },
            secondary_unit: Some("RPM".to_string()),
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
                invert: false,
                calibration: None,
            },
            secondary_unit: Some("RPM".to_string()),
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: Some("%RH".to_string()),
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: Some("%RH".to_string()),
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
                invert: false,
                calibration: None,
            },
            secondary_unit: Some("%RH".to_string()),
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
                invert: false,
                calibration: None,
            },
            secondary_unit: Some("°F".to_string()),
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: Some("V".to_string()),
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: None,
            },
            secondary_unit: None,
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
                invert: false,
                calibration: Some(CalibrationCurve::SteinhartHart {
                    a: 0.001129148,
                    b: 0.000234125,
                    c: 0.0000000876741,
                    r_series_ohms: 10000.0,
                    v_ref: 3.3,
                    output_fahrenheit: true,
                }),
            },
            secondary_unit: None,
            custom: false,
        },
    ]
}

pub fn find_catalog_item(id: &str, custom_items: &[CatalogHardware]) -> Option<CatalogHardware> {
    custom_items
        .iter()
        .find(|i| i.id == id)
        .cloned()
        .or_else(|| builtin_catalog().into_iter().find(|item| item.id == id))
}

/// Suggest conflict-free pins for a catalog item given the GPIOs already in use on a device.
pub fn recommend_pins(item: &CatalogHardware, used_gpios: &HashSet<u8>) -> Vec<PinBinding> {
    let mut allocated = used_gpios.clone();
    let mut result = Vec::new();
    for req in &item.pin_requirements {
        let chosen = if !allocated.contains(&req.recommended_gpio) {
            req.recommended_gpio
        } else {
            req.allowed_gpios
                .iter()
                .copied()
                .find(|g| !allocated.contains(g))
                .unwrap_or(req.recommended_gpio)
        };
        allocated.insert(chosen);
        result.push(PinBinding {
            role: req.role.clone(),
            gpio: chosen,
            mode: req.mode.clone(),
        });
    }
    result
}
