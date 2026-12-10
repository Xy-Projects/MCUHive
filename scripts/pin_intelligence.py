#!/usr/bin/env python3
"""
MCUHive Electronics Pinout & Raspberry Pi Pico Wiring Intelligence Engine

Analyzes raw scraped module/IC pin names (from Fritzing .fzp/.fzpz, KiCad .kicad_sym,
SparkFun, Seeed, DFRobot, Waveshare, etc.) as well as store/doc metadata (Adafruit,
Pimoroni, M5Stack, The Pi Hut, ESPHome, RadioShack) to produce:
  1. Accurate bus/protocol detection & Pico GPIO PinRequirements (pin-first, not just keyword guesses)
  2. Complete per-pin ModulePinGuide rows telling the user for EVERY pin on the board:
       - Exact Pico GPIO + physical 40-pin header number (e.g. "Pico GP4 (Pin 6)")
       - Power / Ground rails ("Pico 3V3 (Pin 36)", "Pico VBUS 5V (Pin 40)", "Pico GND (Pin 38)", "AGND (Pin 33)")
       - Required logic/config straps (e.g. "Tie to Pico 3V3 (Pin 36)" for CS in I2C mode,
         "Tie to GND or 3V3" for SDO/AD0/SA0 I2C address selection, "/OE -> GND")
       - External connections that MUST NOT touch Pico GPIOs ("External Motor Supply (+)",
         "Isolated Switched Load (COM/NO/NC)", "Motor Coil", "External Filter Cap")
       - Optional / Do-Not-Connect pins (INT1/INT2/DRDY, NC, RSVD)
  3. Accurate inline passive defaults (pull-ups, decoupling, 5V->3.3V dividers, BJT relay drivers, BSS138 shifters)
"""

from __future__ import annotations

import re
from typing import Any

ALL_GPIOS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 26, 27, 28]
ADC_GPIOS = [26, 27, 28]
I2C_SDA_GPIOS = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 26]
I2C_SCL_GPIOS = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 27]
SPI_SCK_GPIOS = [2, 6, 10, 14, 18]
SPI_TX_GPIOS = [3, 7, 11, 15, 19]
SPI_RX_GPIOS = [0, 4, 8, 12, 16]
UART_TX_GPIOS = [0, 4, 8, 12, 16]
UART_RX_GPIOS = [1, 5, 9, 13, 17]

# Exact Raspberry Pi Pico / Pico W / Pico 2 W 40-pin physical header mapping
GPIO_TO_PHYS_PIN: dict[int, int] = {
    0: 1, 1: 2, 2: 4, 3: 5, 4: 6, 5: 7, 6: 9, 7: 10, 8: 11, 9: 12,
    10: 14, 11: 15, 12: 16, 13: 17, 14: 19, 15: 20,
    16: 21, 17: 22, 18: 24, 19: 25, 20: 26, 21: 27, 22: 29,
    26: 31, 27: 32, 28: 34,
}

# Supplemental well-known I2C chip addresses (merged with adafruit/I2C_Addresses)
KNOWN_I2C_ADDRESSES: dict[str, list[str]] = {
    "L3G4200D": ["0x68", "0x69"],
    "L3G4200": ["0x68", "0x69"],
    "L3GD20": ["0x6A", "0x6B"],
    "L3GD20H": ["0x6A", "0x6B"],
    "MPU6050": ["0x68", "0x69"],
    "MPU6500": ["0x68", "0x69"],
    "MPU9250": ["0x68", "0x69"],
    "ICM20948": ["0x68", "0x69"],
    "ICM20600": ["0x68", "0x69"],
    "ITG3200": ["0x68", "0x69"],
    "ADXL345": ["0x1D", "0x53"],
    "MMA8452": ["0x1C", "0x1D"],
    "MMA8452Q": ["0x1C", "0x1D"],
    "LIS3DH": ["0x18", "0x19"],
    "LIS2DH": ["0x18", "0x19"],
    "LSM303": ["0x19", "0x1E"],
    "LSM6DS3": ["0x6A", "0x6B"],
    "LSM6DSO": ["0x6A", "0x6B"],
    "LSM9DS1": ["0x1C", "0x6A"],
    "BNO055": ["0x28", "0x29"],
    "BNO085": ["0x4A", "0x4B"],
    "HMC5883L": ["0x1E"],
    "QMC5883L": ["0x0D"],
    "BMP085": ["0x77"],
    "BMP180": ["0x77"],
    "BMP280": ["0x76", "0x77"],
    "BME280": ["0x76", "0x77"],
    "BME680": ["0x76", "0x77"],
    "BME688": ["0x76", "0x77"],
    "MS5611": ["0x76", "0x77"],
    "MPL3115A2": ["0x60"],
    "SHT30": ["0x44", "0x45"],
    "SHT31": ["0x44", "0x45"],
    "SHT40": ["0x44", "0x45"],
    "SHT45": ["0x44", "0x45"],
    "AHT10": ["0x38", "0x39"],
    "AHT20": ["0x38"],
    "HTU21D": ["0x40"],
    "SI7021": ["0x40"],
    "TMP102": ["0x48", "0x49", "0x4A", "0x4B"],
    "TMP117": ["0x48", "0x49", "0x4A", "0x4B"],
    "LM75": ["0x48", "0x49", "0x4A", "0x4F"],
    "MCP9808": ["0x18", "0x19", "0x1A", "0x1B"],
    "MLX90614": ["0x5A"],
    "MLX90640": ["0x33"],
    "BH1750": ["0x23", "0x5C"],
    "TSL2561": ["0x29", "0x39", "0x49"],
    "TSL2591": ["0x29"],
    "TCS34725": ["0x29"],
    "APDS9960": ["0x39"],
    "VEML7700": ["0x10"],
    "VL53L0X": ["0x29"],
    "VL53L1X": ["0x29"],
    "VL6180X": ["0x29"],
    "CCS811": ["0x5A", "0x5B"],
    "SGP30": ["0x58"],
    "SGP40": ["0x59"],
    "SCD30": ["0x61"],
    "SCD40": ["0x62"],
    "SCD41": ["0x62"],
    "ENS160": ["0x52", "0x53"],
    "INA219": ["0x40", "0x41", "0x44", "0x45"],
    "INA226": ["0x40", "0x41", "0x44", "0x45"],
    "INA260": ["0x40", "0x41", "0x44", "0x45"],
    "INA3221": ["0x40", "0x41", "0x42", "0x43"],
    "ADS1015": ["0x48", "0x49", "0x4A", "0x4B"],
    "ADS1115": ["0x48", "0x49", "0x4A", "0x4B"],
    "MCP4725": ["0x60", "0x61", "0x62", "0x63"],
    "PCF8574": ["0x20", "0x21", "0x27", "0x38", "0x3F"],
    "PCF8575": ["0x20", "0x21", "0x27"],
    "MCP23008": ["0x20", "0x21", "0x27"],
    "MCP23017": ["0x20", "0x21", "0x27"],
    "PCA9685": ["0x40", "0x41"],
    "TCA9548A": ["0x70", "0x71", "0x77"],
    "DS1307": ["0x68"],
    "DS3231": ["0x68"],
    "PCF8523": ["0x68"],
    "SSD1306": ["0x3C", "0x3D"],
    "SH1106": ["0x3C", "0x3D"],
    "HT16K33": ["0x70", "0x71", "0x72", "0x77"],
    "MPR121": ["0x5A", "0x5B", "0x5C", "0x5D"],
    "MAX30102": ["0x57"],
    "MAX30105": ["0x57"],
    "AT24C32": ["0x50", "0x57"],
    "NAU7802": ["0x2A"],
}


def format_pico_gpio(gpio: int, role_hint: str | None = None) -> str:
    phys = GPIO_TO_PHYS_PIN.get(gpio)
    phys_str = f" (Pin {phys})" if phys else ""
    if role_hint:
        return f"Pico GP{gpio}{phys_str} [{role_hint}]"
    return f"Pico GP{gpio}{phys_str}"


def make_pin_req(role: str, label: str, mode: str, rec: int, allowed: list[int], required: bool = True) -> dict[str, Any]:
    return {
        "role": role,
        "label": label,
        "mode": mode,
        "recommended_gpio": rec,
        "allowed_gpios": allowed,
        "required": required,
    }


def make_guide_row(
    pin: str,
    target: str,
    category: str,
    notes: str,
    *,
    pin_role: str | None = None,
) -> dict[str, Any]:
    row: dict[str, Any] = {
        "pin": pin,
        "target": target,
        "category": category,
        "notes": notes,
    }
    if pin_role:
        row["pin_role"] = pin_role
    return row


def _norm_pin(raw: str) -> str:
    """Normalize a KiCad/Fritzing pin label into an uppercase canonical token."""
    s = raw.strip()
    # Strip KiCad overbar ~{CS}, subscript V_{OUT}, and superscript V^{+}
    s = re.sub(r"~\{([^}]+)\}", r"\1", s)
    s = re.sub(r"[_^]\{([^}]+)\}", r"\1", s)
    s = s.strip(" ~!/*()")
    s = re.sub(r"\s+", "_", s)
    return s.upper()


def _is_active_low_raw(raw: str) -> bool:
    s = raw.strip()
    return s.startswith(("~", "/", "!")) or s.upper().startswith(("NRESET", "NRST", "NCS", "NSS", "NOE", "NEN", "NSHDN", "NSLEEP"))


def _pin_tokens(norm: str) -> set[str]:
    """Split compound pin labels like 'SDA/SDI/MOSI' or 'SDO/SA0' into atomic tokens."""
    parts = [p for p in re.split(r"[/\\|,_\s]+", norm) if p]
    return set(parts) | {norm}


def _dedupe_pin_names(raw_pins: list[str]) -> list[str]:
    """Keep order, collapse meaningless duplicates (like multiple GND/RSVDG pads), skip numeric-only pin numbers."""
    out: list[str] = []
    seen_norm: set[str] = set()
    for p in raw_pins:
        clean = re.sub(r"\s+", " ", p).strip()
        if not clean or clean in ("~", "-", "?") or re.fullmatch(r"P?\d+", clean, re.I):
            continue
        # Clean KiCad ~{NAME}, V_{OUT}, V^{+} for readable display
        disp = re.sub(r"~\{([^}]+)\}", r"/\1", clean)
        disp = re.sub(r"[_^]\{([^}]+)\}", r"\1", disp)
        nk = _norm_pin(clean)
        if nk in seen_norm:
            continue
        seen_norm.add(nk)
        out.append(disp)
    return out


def _detect_is_5v_only(name: str, desc: str, supply_voltage: str, raw_pins: list[str]) -> bool:
    blob = f"{name} {desc} {supply_voltage}".lower()
    pin_norms = {_norm_pin(p) for p in raw_pins}
    # Explicit 3.3V support means not 5V-only
    if any(k in blob for k in ("3.3v", "3v3", "3.3 v", "1.8v", "2.5v", "stemma qt", "qwiic", "2.0v", "2.4v")):
        # Still 5V-only if it's a known 5V sensor whose output needs protection
        if not any(k in blob for k in ("hc-sr04", "acs712", "mq-2", "mq-3", "mq-4", "mq-5", "mq-6", "mq-7", "mq-8", "mq-9", "mq-135", "2760342", "276-0342", "srd-05", "jqc-3f", "hw-803")):
            return False
    if any(k in blob for k in ("5v only", "5vdc", "5v dc", "hc-sr04", "acs712", "mq-2", "mq-4", "mq-7", "mq-135", "srd-05", "jqc-3f", "hw-803", "2760342", "276-0342", "ping)))", "parallax ping")):
        return True
    if ("5V" in pin_norms or "+5V" in pin_norms) and not any(p in pin_norms for p in ("3V3", "3.3V", "+3V3", "+3.3V")):
        return True
    return False


def analyze_raw_pinout(
    name: str,
    desc: str,
    raw_pins: list[str],
    category: str,
    default_kind: str,
    is_inline: bool,
    i2c_addrs: list[str],
    supply_voltage: str = "",
) -> dict[str, Any]:
    """
    Pin-first protocol analyzer + complete per-pin ModulePinGuide generator.
    Returns dict with keys:
      kind, pin_requirements, default_config, driver_hint, default_inline,
      pin_guide, wiring_notes, supply_voltage, bus
    """
    from build_catalog import make_config, make_inline  # lazy import to avoid circular top-level

    clean_pins = _dedupe_pin_names(raw_pins)
    all_norms = [_norm_pin(p) for p in clean_pins]
    all_toks: set[str] = set()
    for n in all_norms:
        all_toks.update(_pin_tokens(n))

    blob = f"{name} {desc}".lower()
    is_5v_only = _detect_is_5v_only(name, desc, supply_voltage, clean_pins)
    is_breakout = any(k in blob for k in ("breakout", "module", "board", "shield", "grove", "qwiic", "stemma", "hat", "bonnet", "sensor"))

    # ---- Step 1: Pin-First Protocol Detection ----
    has_sda = any(t in all_toks for t in ("SDA", "I2C_SDA", "SDA0", "SDA1")) or ("SDI" in all_toks and "SPC" in all_toks)
    has_scl = any(t in all_toks for t in ("SCL", "I2C_SCL", "SCL0", "SCL1")) or ("SPC" in all_toks and ("SDA" in all_toks or "SDI" in all_toks))
    has_i2c_pins = has_sda and has_scl
    has_cs_pin = any(t in all_toks for t in ("CS", "CSB", "NCS", "SS", "NSS", "CE", "CSN", "SCE"))
    has_sdo_addr_pin = any(t in all_toks for t in ("SDO", "SA0", "AD0", "ADDR", "A0", "A1", "A2", "ADR"))
    has_spi_pins = (
        any(t in all_toks for t in ("SCK", "SCLK", "CLK", "SPC"))
        and any(t in all_toks for t in ("MOSI", "SDI", "DIN", "SI", "MISO", "SDO", "DOUT", "SO"))
        and (has_cs_pin or "spi" in blob)
    )
    has_uart_pins = (
        any(t in all_toks for t in ("TX", "TXD", "TXO", "SOUT", "UART_TX"))
        and any(t in all_toks for t in ("RX", "RXD", "RXI", "SIN", "UART_RX"))
    )
    has_trig_echo = any(t in all_toks for t in ("TRIG", "TRIGGER")) and "ECHO" in all_toks
    has_1pin_ultrasonic = (
        ("ultrasonic" in blob or "ping" in blob or "sonar" in blob or "range" in blob)
        and not has_trig_echo
        and any(t in all_toks for t in ("SIG", "SIGNAL", "IO", "DATA"))
    )
    has_onewire = any(t in all_toks for t in ("DQ", "1W", "ONEWIRE")) or "1-wire" in blob or "one-wire" in blob or "ds18b20" in blob
    has_step_dir = "STEP" in all_toks and "DIR" in all_toks
    has_hbridge = (
        ("IN1" in all_toks and "IN2" in all_toks)
        or ("AIN1" in all_toks and "AIN2" in all_toks)
        or ("INA" in all_toks and "INB" in all_toks)
        or ("RPWM" in all_toks and "LPWM" in all_toks)
    )
    has_relay_contacts = "COM" in all_toks and ("NO" in all_toks or "NC" in all_toks)
    has_encoder_pins = ("CLK" in all_toks and "DT" in all_toks) or ({"A", "B", "SW"}.issubset(all_toks) and "encoder" in blob)
    has_hx711_pins = ("DT" in all_toks or "DOUT" in all_toks) and ("SCK" in all_toks or "PD_SCK" in all_toks) and ("hx711" in blob or "load" in blob or "scale" in blob)
    has_analog_xyz = {"X", "Y", "Z"}.issubset(all_toks) or {"XOUT", "YOUT", "ZOUT"}.issubset(all_toks)
    has_analog_pin = any(t in all_toks for t in ("AOUT", "AO", "VOUT", "AN", "ANALOG", "ADC", "ADC0", "VO", "WIPER"))

    bus = "gpio"
    kind = default_kind
    pin_reqs: list[dict[str, Any]] = []
    default_inline: list[dict[str, Any]] = []
    driver_hint = "gpio_generic"
    default_cfg = make_config("value", min_value=0.0, max_value=100.0)
    dual_i2c_spi = has_i2c_pins and (has_cs_pin or has_sdo_addr_pin)

    if is_inline:
        bus = "passive"
        kind = default_kind
        pin_reqs = []
        driver_hint = "passive_inline"
        default_cfg = make_config("state", min_value=0.0, max_value=1.0)
    elif has_relay_contacts or category == "Switching & Relays":
        bus = "relay"
        kind = "relay_switch"
        pin_reqs = [make_pin_req("signal", "Relay Trigger / Coil Drive", "digital_out", 14, ALL_GPIOS)]
        driver_hint = "digital_out"
        default_cfg = make_config("state", min_value=0.0, max_value=1.0)
        if "solid" in blob or "ssr" in blob or "triac" in blob:
            default_inline = [
                make_inline("inl_ssr_res", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", "Limits SSR input LED current from 3.3V Pico GPIO.", catalog_id="passive_res_220_ohm", pin_role="signal"),
            ]
        elif is_breakout and ("module" in blob or "optocoupl" in blob or "board" in blob):
            if is_5v_only or "5v" in blob:
                default_inline = [
                    make_inline("inl_rly_bjt", "2N2222A NPN BJT Transistor (40V 600mA)", "transistor", "2N2222A", "inline_series", "Low-side open-collector switch so 3.3V Pico GPIO triggers 5V relay module safely with zero 5V back-feed.", catalog_id="passive_trans_2n2222a", pin_role="signal"),
                    make_inline("inl_rly_rb", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Base resistor between Pico GPIO and 2N2222A Base.", catalog_id="passive_res_1k", pin_role="signal"),
                    make_inline("inl_rly_cap", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", "Bulk decoupling cap across 5V rail and GND near relay board.", catalog_id="passive_cap_100uf_elec", pin_role="power"),
                ]
        else:
            default_inline = [
                make_inline("inl_rel_bjt", "2N2222A NPN BJT Transistor (40V 600mA)", "transistor", "2N2222A", "inline_series", "Low-side transistor driver so Pico GPIO never drives the inductive relay coil directly.", catalog_id="passive_trans_2n2222a", pin_role="signal"),
                make_inline("inl_rel_res", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Base current-limiting resistor between Pico GPIO and 2N2222A Base.", catalog_id="passive_res_1k", pin_role="signal"),
                make_inline("inl_rel_flyback", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", "Mandatory anti-parallel flyback diode across relay coil (cathode band to +V).", catalog_id="passive_diode_1n4007", pin_role="power"),
            ]
    elif has_trig_echo:
        bus = "ultrasonic_2pin"
        kind = "analog_sensor"
        pin_reqs = [
            make_pin_req("trig", "Ultrasonic Trigger", "digital_out", 14, ALL_GPIOS),
            make_pin_req("echo", "Ultrasonic Echo" + (" (via 5V→3V Divider!)" if is_5v_only else ""), "ultrasonic_echo", 15, ALL_GPIOS),
        ]
        driver_hint = "ultrasonic_2pin"
        default_cfg = make_config("cm", min_value=2.0, max_value=400.0)
        if is_5v_only:
            default_inline = [
                make_inline("inl_us_top", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper 5V→3.0V voltage divider resistor from 5V Echo pin to Pico GPIO.", catalog_id="passive_res_2_2k", pin_role="echo"),
                make_inline("inl_us_bot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower divider resistor from Pico GPIO to GND (clamps 5V Echo safely to 3.00V).", catalog_id="passive_res_3_3k", pin_role="echo"),
            ]
    elif has_1pin_ultrasonic:
        bus = "ultrasonic_1pin"
        kind = "analog_sensor"
        pin_reqs = [
            make_pin_req("sig", "Single-Wire SIG (Bidirectional)", "ultrasonic_1pin", 14, ALL_GPIOS),
        ]
        driver_hint = "ultrasonic_1pin"
        default_cfg = make_config("cm", min_value=2.0, max_value=400.0)
        if is_5v_only:
            default_inline = [
                make_inline("inl_us1_lvl", "4-Channel I2C-Safe Bidirectional Logic Level Converter (BSS138)", "level_shifter", "3.3V ↔ 5V", "level_shift", "Safely translates the bidirectional 5V SIG pulse to 3.3V Pico GPIO (LV→3V3, HV→5V, A1↔Pico GP14, B1↔Sensor SIG).", catalog_id="passive_basic_bss138_4ch", pin_role="sig"),
                make_inline("inl_us1_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Across 5V & GND near sensor to stabilize ultrasonic burst current.", catalog_id="passive_cap_100nf", pin_role="power"),
            ]
    elif has_i2c_pins or (bool(i2c_addrs) and not has_spi_pins) or ("i2c" in blob and not has_spi_pins and not has_uart_pins and not has_analog_pin):
        bus = "i2c"
        pin_reqs = [
            make_pin_req("sda", "I2C SDA", "i2c_sda", 4, I2C_SDA_GPIOS),
            make_pin_req("scl", "I2C SCL", "i2c_scl", 5, I2C_SCL_GPIOS),
        ]
        unit = _pick_unit(category, default_kind, blob)
        default_cfg = make_config(unit, scale=1.8 if unit == "°F" else 1.0, offset=32.0 if unit == "°F" else 0.0)
        driver_hint = "i2c_imu" if category == "Motion & IMU" else ("i2c_climate" if default_kind == "temperature_sensor" else "i2c_ic")
        default_inline = [
            make_inline("inl_i2c_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "I2C pull-up resistors from SDA & SCL to 3V3 (skip if your breakout PCB already has pull-ups).", catalog_id="passive_res_4_7k", pin_role="sda", quantity=2),
            make_inline("inl_ic_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Power bypass capacitor across VCC & GND (skip if populated on breakout board).", catalog_id="passive_cap_100nf", pin_role="power"),
        ]
    elif has_onewire:
        bus = "onewire"
        pin_reqs = [make_pin_req("data", "1-Wire DQ / Data", "onewire", 6, ALL_GPIOS)]
        driver_hint = "onewire_ic"
        default_cfg = make_config("°F", scale=1.8, offset=32.0)
        default_inline = [
            make_inline("inl_1w_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "Required 1-Wire pull-up resistor between DQ/DATA and Pico 3V3 (Pin 36).", catalog_id="passive_res_4_7k", pin_role="data"),
        ]
    elif has_spi_pins:
        bus = "spi"
        has_mosi_tok = any(t in all_toks for t in ("MOSI", "SDI", "DIN", "SI", "SDA"))
        has_miso_tok = any(t in all_toks for t in ("MISO", "SDO", "DOUT", "SO"))
        pin_reqs = [make_pin_req("sck", "SPI SCK", "digital_out", 18, SPI_SCK_GPIOS)]
        if has_mosi_tok or not has_miso_tok:
            pin_reqs.append(make_pin_req("mosi", "SPI MOSI (SDI)", "digital_out", 19, SPI_TX_GPIOS))
        if has_miso_tok:
            pin_reqs.append(make_pin_req("miso", "SPI MISO (SDO)", "digital_in", 16, SPI_RX_GPIOS, required=not has_mosi_tok))
        pin_reqs.append(make_pin_req("cs", "SPI CS", "digital_out", 17, ALL_GPIOS))
        if any(t in all_toks for t in ("DC", "RS", "D/C")):
            pin_reqs.append(make_pin_req("dc", "Display D/C (RS)", "digital_out", 20, ALL_GPIOS))
        driver_hint = "spi_display" if category == "Displays & Indicators" else ("spi_imu" if category == "Motion & IMU" else "spi_ic")
        unit = _pick_unit(category, default_kind, blob)
        default_cfg = make_config(unit, scale=1.8 if unit == "°F" else 1.0, offset=32.0 if unit == "°F" else 0.0)
        default_inline = [
            make_inline("inl_spi_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "VCC/GND bypass capacitor close to module/IC.", catalog_id="passive_cap_100nf", pin_role="power"),
        ]
    elif has_uart_pins:
        bus = "uart"
        pin_reqs = [
            make_pin_req("tx", "Pico UART TX (→ Module RX)", "digital_out", 0, UART_TX_GPIOS),
            make_pin_req("rx", "Pico UART RX (← Module TX)", "digital_in", 1, UART_RX_GPIOS),
        ]
        driver_hint = "uart_ic"
        default_cfg = make_config(_pick_unit(category, default_kind, blob))
        if is_5v_only:
            default_inline = [
                make_inline("inl_uart_lvl", "4-Channel I2C-Safe Bidirectional Logic Level Converter (BSS138)", "level_shifter", "3.3V ↔ 5V", "level_shift", "Protects Pico 3.3V UART RX from 5V module TX.", catalog_id="passive_basic_bss138_4ch", pin_role="rx"),
            ]
        else:
            default_inline = [
                make_inline("inl_uart_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "VCC/GND decoupling cap.", catalog_id="passive_cap_100nf", pin_role="power"),
            ]
    elif has_step_dir:
        bus = "stepper"
        kind = "pwm_output"
        pin_reqs = [
            make_pin_req("step", "STEP Pulse", "pwm", 12, ALL_GPIOS),
            make_pin_req("dir", "DIR Direction", "digital_out", 13, ALL_GPIOS),
            make_pin_req("en", "Enable (/EN)", "digital_out", 14, ALL_GPIOS, required=False),
        ]
        driver_hint = "stepper_driver"
        default_cfg = make_config("%", min_value=0.0, max_value=100.0, pwm_freq_hz=1000)
        default_inline = [
            make_inline("inl_step_cap", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", "Essential VMOT decoupling capacitor across motor power supply rails.", catalog_id="passive_cap_100uf_elec", pin_role="power"),
        ]
    elif has_hbridge or category == "Motors, Servos & Actuators":
        bus = "motor"
        kind = "pwm_output"
        pin_reqs = [
            make_pin_req("in1", "PWM / IN1", "pwm", 12, ALL_GPIOS),
            make_pin_req("in2", "Direction / IN2", "pwm", 13, ALL_GPIOS, required=False),
        ]
        driver_hint = "motor_driver"
        default_cfg = make_config("%", min_value=0.0, max_value=100.0, pwm_freq_hz=20000)
        default_inline = [
            make_inline("inl_mot_cap", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", "Bulk decoupling cap across external motor supply VMOT & GND.", catalog_id="passive_cap_100uf_elec", pin_role="power"),
        ]
    elif has_encoder_pins:
        bus = "encoder"
        kind = "digital_input"
        pin_reqs = [
            make_pin_req("clk", "Encoder CLK (A)", "digital_in", 14, ALL_GPIOS),
            make_pin_req("dt", "Encoder DT (B)", "digital_in", 15, ALL_GPIOS),
            make_pin_req("sw", "Push Switch (SW)", "digital_in", 16, ALL_GPIOS, required=False),
        ]
        driver_hint = "rotary_encoder"
        default_cfg = make_config("steps", min_value=0.0, max_value=100.0)
    elif has_hx711_pins:
        bus = "hx711"
        kind = "analog_sensor"
        pin_reqs = [
            make_pin_req("dt", "Data (DT / DOUT)", "digital_in", 14, ALL_GPIOS),
            make_pin_req("sck", "Clock (SCK)", "digital_out", 15, ALL_GPIOS),
        ]
        driver_hint = "hx711"
        default_cfg = make_config("g", min_value=0.0, max_value=5000.0)
    elif has_analog_xyz:
        bus = "adc_xyz"
        kind = "analog_sensor"
        pin_reqs = [
            make_pin_req("x", "X-Axis Analog (ADC0)", "adc", 26, ADC_GPIOS),
            make_pin_req("y", "Y-Axis Analog (ADC1)", "adc", 27, ADC_GPIOS, required=False),
            make_pin_req("z", "Z-Axis Analog (ADC2)", "adc", 28, ADC_GPIOS, required=False),
        ]
        driver_hint = "adc_xyz"
        default_cfg = make_config("g", min_value=-16.0, max_value=16.0)
        default_inline = [
            make_inline("inl_xyz_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "VCC/GND bypass capacitor for low-noise analog axis readings.", catalog_id="passive_cap_100nf", pin_role="power"),
        ]
    elif has_analog_pin or default_kind in ("temperature_sensor", "analog_sensor"):
        bus = "adc"
        pin_reqs = [make_pin_req("adc", "Analog Output (ADC)", "adc", 26, ADC_GPIOS)]
        driver_hint = "adc_generic"
        unit = _pick_unit(category, default_kind, blob)
        default_cfg = make_config(unit, min_value=0.0, max_value=3.3 if unit == "V" else 100.0)
        if is_5v_only:
            default_inline = [
                make_inline("inl_a5_top", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper 5V→3.0V divider resistor from 5V analog sensor output to Pico ADC.", catalog_id="passive_res_2_2k", pin_role="adc"),
                make_inline("inl_a5_bot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower divider resistor from Pico ADC pin to AGND (scales 0–5V safely to 0–3.00V).", catalog_id="passive_res_3_3k", pin_role="adc"),
            ]
        else:
            default_inline = [
                make_inline("inl_ana_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Decoupling cap across VCC and GND for clean ADC readings.", catalog_id="passive_cap_100nf", pin_role="power"),
            ]
    else:
        bus = "gpio"
        pin_mode = "pwm" if default_kind == "pwm_output" else ("digital_out" if default_kind == "status_led" else "digital_in")
        pin_reqs = [make_pin_req("signal", "GPIO Signal", pin_mode, 14, ALL_GPIOS)]
        driver_hint = pin_mode
        default_cfg = make_config("state", min_value=0.0, max_value=1.0)

    # ---- Step 2: Classify EVERY Printed Pin into ModulePinGuide ----
    pin_guide = build_pin_guide_from_raw_pins(
        clean_pins=clean_pins,
        bus=bus,
        dual_i2c_spi=dual_i2c_spi,
        pin_reqs=pin_reqs,
        i2c_addrs=i2c_addrs,
        is_5v_only=is_5v_only,
        category=category,
        blob=blob,
    )

    # Build clean human-readable wiring_notes summarizing Pico connections, straps, and external pins
    wiring_notes = format_wiring_summary(pin_guide, i2c_addrs, clean_pins)
    resolved_supply = supply_voltage or ("5V DC (VBUS Pin 40) — level-shift 5V signals!" if is_5v_only else "3.3V Logic (Pico 3V3 Pin 36)")

    return {
        "kind": kind,
        "pin_requirements": pin_reqs,
        "default_config": default_cfg,
        "driver_hint": driver_hint,
        "default_inline": default_inline,
        "pin_guide": pin_guide,
        "wiring_notes": wiring_notes,
        "supply_voltage": resolved_supply,
        "bus": bus,
    }


def _pick_unit(category: str, kind: str, blob: str) -> str:
    # Category-first unit selection so datasheet mentions of "operating temperature"
    # never turn a gyroscope, accelerometer, light sensor, or pressure sensor into °F!
    if category == "Motion & IMU":
        if "gyro" in blob:
            return "°/s"
        if "magnet" in blob or "compass" in blob:
            return "µT"
        return "g"
    if category == "Distance & Proximity":
        return "cm"
    if category == "Optical & Light":
        return "lux"
    if category == "Gas & Air Quality":
        return "ppm"
    if category == "Power & Current Sensing":
        if "voltage" in blob and "current" not in blob:
            return "V"
        return "mA" if "ina2" in blob else "A"
    if category == "Audio & Sound":
        return "dB"
    if category == "Temperature & Climate":
        if ("pressure" in blob or "baromet" in blob or "altimeter" in blob) and "temp" not in blob and "bme" not in blob:
            return "hPa"
        if "humid" in blob and "temp" not in blob:
            return "%RH"
        return "°F"
    if kind == "temperature_sensor":
        return "°F"
    if "gyro" in blob:
        return "°/s"
    if "accel" in blob or "imu" in blob:
        return "g"
    if "magnet" in blob or "compass" in blob:
        return "µT"
    if "distance" in blob or "tof" in blob or "ultrasonic" in blob or "range" in blob:
        return "cm"
    if "lux" in blob or "illumin" in blob:
        return "lux"
    if "co2" in blob or "voc" in blob or "pm2.5" in blob:
        return "ppm"
    if "pressure" in blob or "baromet" in blob:
        return "hPa"
    return "V" if kind == "analog_sensor" else "value"


def build_pin_guide_from_raw_pins(
    *,
    clean_pins: list[str],
    bus: str,
    dual_i2c_spi: bool,
    pin_reqs: list[dict[str, Any]],
    i2c_addrs: list[str],
    is_5v_only: bool,
    category: str,
    blob: str,
) -> list[dict[str, Any]]:
    """Map every physical pin printed on a scraped module/IC to its exact Pico or external destination."""
    if not clean_pins:
        return []

    req_by_role = {pr["role"]: pr for pr in pin_reqs}
    guide: list[dict[str, Any]] = []
    used_roles: set[str] = set()

    def bind_role(role: str) -> tuple[str, str | None]:
        pr = req_by_role.get(role)
        if pr:
            used_roles.add(role)
            return format_pico_gpio(pr["recommended_gpio"]), role
        return "Any free Pico GPIO", None

    addr_note = ""
    if len(i2c_addrs) >= 2:
        addr_note = f" (GND → {i2c_addrs[0]}, 3V3 → {i2c_addrs[1]})"
    elif len(i2c_addrs) == 1:
        addr_note = f" (default I2C addr {i2c_addrs[0]})"

    for raw_disp in clean_pins[:18]:
        norm = _norm_pin(raw_disp)
        toks = _pin_tokens(norm)
        act_low = _is_active_low_raw(raw_disp)

        # 1. Reserved / NC / No-Connect / Internal IC pins
        if norm in ("NC", "DNC", "N/C", "N.C.", "UNUSED", "TEST", "TP"):
            guide.append(make_guide_row(raw_disp, "Do Not Connect (Leave Floating)", "nc", "No-connect / test pin — leave floating."))
            continue
        if norm in ("RSVDG", "RSDVG", "EP", "EPAD", "PAD", "TAB", "SHIELD", "CASE", "METAL"):
            guide.append(make_guide_row(raw_disp, "Tie to Pico GND (Pin 38)", "ground", "Reserved ground / thermal / shield pad — tie to GND."))
            continue
        if norm.startswith(("RSVD", "RES", "RESV")) and norm not in ("RESET", "RES"):
            guide.append(make_guide_row(raw_disp, "Do Not Connect (Reserved)", "nc", "Manufacturer reserved pin — leave unconnected unless datasheet specifies otherwise."))
            continue
        if norm in ("PLL", "CAP", "FILT", "FILTER", "BYP", "BYPASS", "C1P", "C1N", "C2P", "C2N", "VCP", "CP1", "CP2", "REGOUT", "VREG", "CFLY", "CBOOT", "BST", "BOOT"):
            guide.append(make_guide_row(raw_disp, "External Filter Cap to GND", "external", "Internal PLL/regulator bypass pin — needs external capacitor on bare IC (already populated on breakouts)."))
            continue

        # 2. Ground pins
        if norm in ("AGND", "GNDA", "AVSS"):
            guide.append(make_guide_row(raw_disp, "Pico AGND (Pin 33)", "ground", "Analog ground reference for quieter ADC measurements."))
            continue
        if norm in ("GND", "DGND", "PGND", "VSS", "VSSIO", "0V", "DC-", "V-", "-VS", "-V", "-", "NEG", "COM_GND", "GND1", "GND2", "GND3"):
            guide.append(make_guide_row(raw_disp, "Pico GND (Pin 38)", "ground", "Common ground (any Pico GND pin: 3, 8, 13, 18, 23, 28, 33, or 38)."))
            continue

        # 3. External High-Power / Motor / Relay / Load / Sensor Terminals
        if norm in ("VMOT", "VM", "VPWR", "VLOAD", "VBB", "VS", "12V", "+12V", "24V", "+24V", "B+", "HV_IN", "SOLAR+", "PV+"):
            guide.append(make_guide_row(raw_disp, "External Power Supply (+)", "external", "High-power supply rail — NEVER connect to Pico 3V3! Share GND with Pico Pin 38."))
            continue
        if norm in ("B-", "SOLAR-", "PV-", "LOAD-", "M-", "OUT-", "MOTOR-"):
            guide.append(make_guide_row(raw_disp, "External Load / Supply (-)", "external", "External load or motor power return (do not wire to a Pico GPIO)."))
            continue
        if norm in ("COM", "NO", "NC_RLY", "C", "LOAD+", "AC", "AC_L", "AC_N", "LINE", "NEUTRAL", "L", "N") and (bus == "relay" or category == "Switching & Relays"):
            guide.append(make_guide_row(raw_disp, "External Switched Load", "external", "Isolated relay contact terminal — connect your external AC/DC load circuit here, NOT to the Pico."))
            continue
        if norm in ("OUT1", "OUT2", "OUT3", "OUT4", "M+", "M1", "M2", "M1A", "M1B", "M2A", "M2B", "A1", "A2", "B1", "B2", "1A", "1B", "2A", "2B", "MA", "MB", "COIL_A", "COIL_B") and bus in ("motor", "stepper"):
            guide.append(make_guide_row(raw_disp, "External Motor / Actuator", "external", "High-current H-bridge output terminal — connect directly to DC motor or stepper coil."))
            continue
        if norm in ("E+", "E-", "A+", "A-", "B+", "B-") and bus == "hx711":
            guide.append(make_guide_row(raw_disp, "External Load Cell Wire", "external", "Wheatstone bridge strain-gauge wire (E+/E- = Red/Black excitation, A+/A- = White/Green sense)."))
            continue
        if norm in ("T+", "T-", "TC+", "TC-", "K+", "K-"):
            guide.append(make_guide_row(raw_disp, "External Thermocouple Probe", "external", "Connect directly to K/J-type thermocouple wires (observe +/- polarity)."))
            continue
        if norm in ("SPK+", "SPK-", "SPEAKER+", "SPEAKER-", "ANT", "ANTENNA", "RF", "DOUT_LED"):
            guide.append(make_guide_row(raw_disp, "External Peripheral / Antenna", "external", "External speaker, antenna, or daisy-chain output — do not connect to Pico GPIO."))
            continue
        if norm in ("VBAT", "BAT", "BAT+", "BATT", "VBACKUP"):
            guide.append(make_guide_row(raw_disp, "External Backup Battery (+)", "external", "Optional coin-cell / LiPo battery input (or leave NC if unused)."))
            continue

        # 4. Logic / Board Power Pins
        if norm in ("3V3", "3.3V", "+3V3", "+3.3V", "VDD3V3", "VDD_3V3", "VDDIO", "VIO", "VL", "LV", "3V", "3VO", "3V3OUT"):
            if norm in ("3VO", "3V3OUT"):
                guide.append(make_guide_row(raw_disp, "Optional (Onboard 3.3V Out)", "optional", "Breakout onboard regulator output — leave NC when powering from Pico 3V3."))
            else:
                guide.append(make_guide_row(raw_disp, "Pico 3V3 (Pin 36)", "power", "3.3V regulated logic supply from Pico (≤300 mA total budget)."))
            continue
        if norm in ("5V", "+5V", "VBUS", "HV", "JD-VCC", "JDVCC", "5VDC"):
            guide.append(make_guide_row(raw_disp, "Pico VBUS 5V (Pin 40) or Ext 5V", "power", "5V supply rail (use an external 5V PSU with shared GND if drawing >300 mA)."))
            continue
        if norm in ("VCC", "VDD", "VIN", "V+", "+VS", "+V", "+", "AVDD", "DVDD", "PWR", "POWER", "VSUP", "DC+", "VCC1", "VCC2"):
            if is_5v_only:
                guide.append(make_guide_row(raw_disp, "Pico VBUS 5V (Pin 40) or Ext 5V", "power", "5V module supply (keep returning signal pins clamped/level-shifted to ≤3.3V for Pico!)."))
            else:
                guide.append(make_guide_row(raw_disp, "Pico 3V3 (Pin 36)", "power", "3.3V logic power from Pico Pin 36 (safe direct logic match for RP2040/RP2350)."))
            continue
        if norm in ("VREF", "AREF", "AVREF", "REF"):
            guide.append(make_guide_row(raw_disp, "Pico 3V3 (Pin 36) / ADC_VREF (Pin 35)", "power", "Analog reference voltage (or leave NC if using internal reference)."))
            continue

        # 5. Bus-Specific Active Pins & Required Straps!
        if bus == "i2c":
            if "SDA" in toks or (norm in ("SDI", "SDI/SDA", "SDA/SDI", "SDA/MOSI")):
                tgt, role = bind_role("sda")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "I2C serial data line (connect to Pico I2C SDA).", pin_role=role))
                continue
            if "SCL" in toks or norm in ("SPC", "SCK/SCL", "SCL/SCK", "SCLK/SCL"):
                tgt, role = bind_role("scl")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "I2C serial clock line (connect to Pico I2C SCL).", pin_role=role))
                continue
            if any(t in toks for t in ("CS", "CSB", "NCS", "SS", "NSS", "CSN")):
                guide.append(make_guide_row(
                    raw_disp,
                    "Tie to Pico 3V3 (Pin 36)",
                    "tie",
                    "REQUIRED for I2C mode: pull HIGH to 3V3 to enable I2C (only pull LOW if wiring as SPI instead).",
                ))
                continue
            if any(t in toks for t in ("SDO", "SA0", "AD0", "ADDR", "ADR", "A0", "A1", "A2")):
                guide.append(make_guide_row(
                    raw_disp,
                    "Tie to GND (Pin 38) or 3V3 (Pin 36)",
                    "tie",
                    f"I2C address select pin{addr_note} — tie to GND or 3V3 so address stays deterministic.",
                ))
                continue

        if bus == "spi":
            if any(t in toks for t in ("SCK", "SCLK", "CLK", "SPC")):
                tgt, role = bind_role("sck")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "SPI serial clock (SPI0 SCK).", pin_role=role))
                continue
            if any(t in toks for t in ("MOSI", "SDI", "DIN", "SI", "SDA")):
                tgt, role = bind_role("mosi")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "SPI master-out / slave-in data (Pico SPI0 TX → Module SDI).", pin_role=role))
                continue
            if any(t in toks for t in ("MISO", "SDO", "DOUT", "SO")):
                tgt, role = bind_role("miso")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "SPI master-in / slave-out data (Module SDO → Pico SPI0 RX).", pin_role=role))
                continue
            if any(t in toks for t in ("CS", "CSB", "NCS", "SS", "NSS", "CE", "CSN")):
                tgt, role = bind_role("cs")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "SPI chip select (active LOW).", pin_role=role))
                continue
            if any(t in toks for t in ("DC", "RS", "D/C", "A0")):
                tgt, role = bind_role("dc")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Display Data/Command select pin.", pin_role=role))
                continue

        if bus == "uart":
            if any(t in toks for t in ("TX", "TXD", "TXO", "SOUT")):
                tgt, role = bind_role("rx")
                note = "Crossover: module TX connects to Pico UART RX" + (" via 3.3V↔5V level shifter!" if is_5v_only else ".")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", note, pin_role=role))
                continue
            if any(t in toks for t in ("RX", "RXD", "RXI", "SIN")):
                tgt, role = bind_role("tx")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Crossover: Pico UART TX connects to module RX.", pin_role=role))
                continue

        if bus == "ultrasonic_2pin":
            if any(t in toks for t in ("TRIG", "TRIGGER")):
                tgt, role = bind_role("trig")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "10 µs trigger pulse input (safe to drive directly from 3.3V Pico GPIO).", pin_role=role))
                continue
            if "ECHO" in toks:
                tgt, role = bind_role("echo")
                note = "5V Echo pulse — MUST route through 2.2 kΩ + 3.3 kΩ voltage divider (→ 3.0V max)!" if is_5v_only else "Echo pulse return into Pico GPIO."
                guide.append(make_guide_row(raw_disp, tgt, "gpio", note, pin_role=role))
                continue

        if bus == "ultrasonic_1pin" and any(t in toks for t in ("SIG", "SIGNAL", "IO", "DATA")):
            tgt, role = bind_role("sig")
            note = "Bidirectional 5V trigger+echo pin — route through BSS138 3.3V↔5V bidirectional level shifter!" if is_5v_only else "Bidirectional single-wire ultrasonic trigger+echo pin."
            guide.append(make_guide_row(raw_disp, tgt, "gpio", note, pin_role=role))
            continue

        if bus == "onewire" and any(t in toks for t in ("DQ", "1W", "DATA", "DAT", "OUT", "SIG")):
            tgt, role = bind_role("data")
            guide.append(make_guide_row(raw_disp, tgt, "gpio", "1-Wire data line (add 4.7 kΩ pull-up resistor between this pin and 3V3).", pin_role=role))
            continue

        if bus == "stepper":
            if "STEP" in toks:
                tgt, role = bind_role("step")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Step pulse input (PWM / pulsed GPIO).", pin_role=role))
                continue
            if "DIR" in toks:
                tgt, role = bind_role("dir")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Direction select (HIGH/LOW).", pin_role=role))
                continue
            if norm in ("MS1", "MS2", "MS3", "M0", "M1", "M2"):
                guide.append(make_guide_row(raw_disp, "Tie to GND or 3V3", "tie", "Microstepping mode select (leave LOW for full-step or tie HIGH to 3V3 per driver table)."))
                continue

        if bus == "motor":
            if norm in ("IN1", "AIN1", "ENA", "PWM", "PWMA", "RPWM", "INA"):
                tgt, role = bind_role("in1")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Motor PWM / forward drive control from Pico.", pin_role=role))
                continue
            if norm in ("IN2", "AIN2", "DIR", "LPWM", "INB", "ENB", "PWMB"):
                tgt, role = bind_role("in2")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Motor reverse / direction / channel B control.", pin_role=role))
                continue

        if bus == "encoder":
            if "CLK" in toks or norm == "A":
                tgt, role = bind_role("clk")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Quadrature phase A (CLK).", pin_role=role))
                continue
            if "DT" in toks or norm == "B":
                tgt, role = bind_role("dt")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Quadrature phase B (DT).", pin_role=role))
                continue
            if "SW" in toks or "BTN" in toks:
                tgt, role = bind_role("sw")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Optional pushbutton switch (active LOW to GND).", pin_role=role))
                continue

        if bus == "hx711":
            if norm in ("DT", "DOUT", "DATA", "DAT"):
                tgt, role = bind_role("dt")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "24-bit serial data output from HX711.", pin_role=role))
                continue
            if norm in ("SCK", "PD_SCK", "CLK"):
                tgt, role = bind_role("sck")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Serial clock driven by Pico.", pin_role=role))
                continue

        if bus == "adc_xyz":
            if norm in ("X", "XOUT"):
                tgt, role = bind_role("x")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "X-axis analog voltage into Pico ADC0.", pin_role=role))
                continue
            if norm in ("Y", "YOUT"):
                tgt, role = bind_role("y")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Y-axis analog voltage into Pico ADC1.", pin_role=role))
                continue
            if norm in ("Z", "ZOUT"):
                tgt, role = bind_role("z")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Z-axis analog voltage into Pico ADC2.", pin_role=role))
                continue

        if bus == "adc" and any(t in toks for t in ("AOUT", "AO", "VOUT", "AN", "ANALOG", "ADC", "OUT", "VO", "SIG", "SIGNAL", "WIPER", "SENSE", "IOUT", "TEMP")):
            tgt, role = bind_role("adc")
            note = "5V analog output — route through 2.2 kΩ + 3.3 kΩ divider into Pico ADC!" if is_5v_only else "Analog sensor voltage into Pico 12-bit ADC (0–3.3V max)."
            guide.append(make_guide_row(raw_disp, tgt, "gpio", note, pin_role=role))
            continue

        if bus == "relay" and any(t in toks for t in ("IN", "IN1", "SIG", "SIGNAL", "TRIG", "CTRL", "S", "CH1", "COIL")):
            tgt, role = bind_role("signal")
            note = "Drive via 2N2222A NPN transistor + 1 kΩ base resistor (or level shifter) for safe 5V relay switching." if is_5v_only else "Digital relay trigger from Pico GPIO."
            guide.append(make_guide_row(raw_disp, tgt, "gpio", note, pin_role=role))
            continue

        # 6. Interrupts / Data-Ready / Alerts / Status / Fault
        if any(t in toks for t in ("INT", "INT1", "INT2", "INTA", "INTB", "DRDY", "RDY", "IRQ", "ALERT", "ALM", "ALARM", "BUSY", "STAT", "STATUS", "PG", "FLT", "FAULT", "DONE", "READY", "OC")):
            guide.append(make_guide_row(
                raw_disp,
                "Optional (NC or any free Pico GPIO)",
                "optional",
                "Hardware interrupt / data-ready output — leave unconnected (NC) for polled reading, or connect to any free Pico GPIO (digital_in).",
            ))
            continue

        # 7. Reset / Enable / Shutdown / Sleep / OE / Backlight
        if norm in ("OE", "NOE", "G") or (act_low and norm in ("EN", "ENABLE", "NEN")):
            if "en" in req_by_role and "en" not in used_roles:
                tgt, role = bind_role("en")
                guide.append(make_guide_row(raw_disp, tgt, "gpio", "Active-LOW enable (or tie directly to GND to stay always enabled).", pin_role=role))
            else:
                guide.append(make_guide_row(raw_disp, "Tie to GND (Pin 38) or Pico GPIO", "tie", "Active-LOW enable: tie to GND for always-on, or drive from a Pico GPIO."))
            continue
        if any(t in toks for t in ("RST", "RESET", "NRST", "XSHUT", "SHDN", "NSHDN", "SLEEP", "NSLEEP", "STBY", "STANDBY", "EN", "ENABLE", "CE", "WAKE")):
            guide.append(make_guide_row(
                raw_disp,
                "Tie to 3V3 (Pin 36) or Pico GPIO",
                "tie",
                "Keep HIGH (3V3) for normal operation (often pulled up on breakouts), or wire to a Pico GPIO for software reset/sleep.",
            ))
            continue
        if norm in ("BL", "BLK", "BACKLIGHT", "LEDA", "LED+"):
            guide.append(make_guide_row(raw_disp, "Pico 3V3 (Pin 36) or PWM GPIO", "optional", "Display backlight power (or connect to a PWM GPIO for brightness control)."))
            continue

        # 8. Remaining primary signal pins or fallback
        if any(t in toks for t in ("SIG", "SIGNAL", "OUT", "DOUT", "DO", "IN", "DIN", "DATA", "DAT", "PWM", "IO", "S", "LED")):
            # Bind to first unused pin requirement if available
            unused = next((pr for pr in pin_reqs if pr["role"] not in used_roles), None)
            if unused:
                tgt, role = bind_role(unused["role"])
                guide.append(make_guide_row(raw_disp, tgt, "gpio", f"{unused['label']} ({unused['mode']}).", pin_role=role))
                continue
            guide.append(make_guide_row(raw_disp, "Optional (NC or free Pico GPIO)", "optional", "Auxiliary digital/signal pin — wire to a free Pico GPIO if used, otherwise leave NC."))
            continue

        # Default fallback for exotic IC pins (never drop them silently!)
        guide.append(make_guide_row(
            raw_disp,
            "See Datasheet / Optional",
            "optional",
            "Auxiliary IC/module pin — leave unconnected unless required by your circuit configuration.",
        ))

    # Guarantee every required Pico GPIO role appears explicitly in the pin guide (1:1 consistency)
    for pr in pin_reqs:
        role = pr["role"]
        if role not in used_roles:
            guide.append(make_guide_row(
                role.upper(),
                format_pico_gpio(int(pr["recommended_gpio"])),
                "gpio",
                f"{pr['label']} ({pr['mode']}) — see datasheet for IC pin label.",
                pin_role=role,
            ))

    return guide


def synthesize_pin_guide_from_item(item: dict[str, Any]) -> list[dict[str, Any]]:
    """
    Guarantees EVERY catalog entry (even store/doc parts without raw Fritzing/KiCad pin lists)
    has a clear, actionable Pin-by-Pin Wiring Guide covering power, GND, Pico GPIOs, and external terminals.
    """
    existing = item.get("pin_guide")
    if existing:
        return existing

    if item.get("is_inline_part") and not item.get("pin_requirements"):
        # Basic passive / inline part (resistor, cap, diode, MOSFET, regulator)
        cat = item.get("category", "")
        low = f"{item.get('name', '')} {item.get('description', '')}".lower()
        if "mosfet" in low or "irlz" in low or "irlb" in low or "fqp" in low or "bs170" in low or "2n7000" in low:
            return [
                make_guide_row("Gate (G)", "Pico GPIO via 100 Ω (+ 10 kΩ to GND)", "gpio", "Logic-level gate drive from Pico PWM/digital GPIO."),
                make_guide_row("Drain (D)", "External Load (-)", "external", "Switched low-side connection to motor/fan/LED strip negative."),
                make_guide_row("Source (S)", "Pico GND (Pin 38) + PSU GND", "ground", "Shared ground between Pico and external load power supply."),
            ]
        if "bjt" in low or "2n2222" in low or "2n3904" in low or "bc547" in low or "tip120" in low:
            return [
                make_guide_row("Base (B)", "Pico GPIO via 1 kΩ resistor", "gpio", "Current-limited base drive from Pico 3.3V GPIO."),
                make_guide_row("Collector (C)", "External Load (-) / Relay IN", "external", "Low-side open-collector switch output."),
                make_guide_row("Emitter (E)", "Pico GND (Pin 38)", "ground", "Common ground reference."),
            ]
        if "level shifter" in low or "bss138" in low or "txs0108" in low or "74ahct" in low:
            return [
                make_guide_row("LV / VA", "Pico 3V3 (Pin 36)", "power", "Low-voltage 3.3V reference side."),
                make_guide_row("HV / VB / VCC", "Pico VBUS 5V (Pin 40) or Ext 5V", "power", "High-voltage 5V reference side."),
                make_guide_row("GND", "Pico GND (Pin 38)", "ground", "Shared ground for both 3.3V and 5V domains."),
                make_guide_row("LV1–LV4 / A", "Pico 3.3V GPIO(s)", "gpio", "Low-voltage signal lines on the Pico side."),
                make_guide_row("HV1–HV4 / B / Y", "External 5V Sensor / Module", "external", "Level-shifted 5V signal lines on the peripheral side."),
            ]
        if "regulator" in low or "buck" in low or "ldo" in low or "lm78" in low or "ams1117" in low or "lm2596" in low or cat == "Power Supplies & Regulators":
            return [
                make_guide_row("VIN / IN+", "External Power Supply (+)", "external", "Unregulated input voltage within datasheet limits."),
                make_guide_row("GND", "Pico GND (Pin 38) + PSU GND", "ground", "Common ground reference."),
                make_guide_row("VOUT / OUT+", "Regulated Rail / Pico VSYS (Pin 39)", "power", "Verify output voltage with a multimeter before connecting to Pico!"),
            ]
        return []

    guide: list[dict[str, Any]] = []
    supply = str(item.get("supply_voltage") or "")
    low = f"{item.get('name', '')} {item.get('description', '')} {supply}".lower()
    cat = str(item.get("category") or "")
    pin_reqs = item.get("pin_requirements") or []
    i2c_addrs = item.get("i2c_addresses") or []

    is_adc_only = bool(pin_reqs) and all(pr.get("mode") in ("adc", "adc_ac_rms") for pr in pin_reqs)
    is_ac_ct = any(pr.get("mode") == "adc_ac_rms" for pr in pin_reqs) and ("ct" in low or "sct-013" in low or "current transformer" in low)
    is_5v = any(k in supply.lower() for k in ("5v", "vbus", "4v–", "4.5v")) and "3.3v" not in supply.lower()
    is_ext_power = any(k in supply.lower() for k in ("12v", "24v", "35v", "36v", "external", "motor"))

    # Power & Ground rows
    if is_ac_ct:
        guide.append(make_guide_row("3V3 Bias", "Pico 3V3 (Pin 36) via 10 kΩ", "power", "Top leg of the 1.65V mid-rail virtual ground divider."))
        guide.append(make_guide_row("GND Bias", "Pico AGND (Pin 33) via 10 kΩ + 10 µF", "ground", "Bottom leg + AC decoupling cap of the 1.65V virtual ground."))
        guide.append(make_guide_row("CT Sleeve", "1.65V Virtual Ground Node", "tie", "Connects to the 10 kΩ / 10 kΩ midpoint (+ across burden resistor if SCT-013-000)."))
        guide.append(make_guide_row("CT Tip", format_pico_gpio(pin_reqs[0]["recommended_gpio"]) + " via 1 kΩ", "gpio", "AC-biased sense signal into Pico ADC in adc_ac_rms mode.", pin_role=pin_reqs[0]["role"]))
        guide.append(make_guide_row("Clamp Core", "ONE Live AC Conductor (External)", "external", "Non-invasive clamp around a single hot/neutral mains wire (never both together!)."))
        return guide

    if is_5v:
        guide.append(make_guide_row("VCC / 5V", "Pico VBUS 5V (Pin 40) or Ext 5V", "power", f"5V module supply ({supply})."))
    else:
        guide.append(make_guide_row("VCC / 3V3", "Pico 3V3 (Pin 36)", "power", f"3.3V logic power ({supply or '3.3V DC'})."))

    if is_ext_power:
        guide.append(make_guide_row("VMOT / VLOAD", "External 5V–24V Power Supply (+)", "external", "External load/motor power rail — NEVER connect to Pico 3V3! Share GND with Pico."))

    guide.append(make_guide_row(
        "GND",
        "Pico AGND (Pin 33)" if is_adc_only else "Pico GND (Pin 38)",
        "ground",
        "Analog ground reference for quieter ADC readings." if is_adc_only else "Common ground (any Pico GND pin: 3, 8, 13, 18, 23, 28, 33, or 38).",
    ))

    # Active Pico GPIO rows from pin_requirements
    for pr in pin_reqs:
        role = pr["role"]
        label = pr["label"]
        mode = pr["mode"]
        gpio = int(pr["recommended_gpio"])
        pin_name = role.upper()
        note = f"{label} ({mode})."
        if mode == "i2c_sda" and i2c_addrs:
            note = f"I2C Data (default address {', '.join(i2c_addrs)})."
        elif mode == "i2c_scl":
            note = "I2C Clock line."
        elif mode == "onewire":
            note = "1-Wire / single-bus data (add 4.7 kΩ pull-up to 3V3)."
        elif mode == "ultrasonic_1pin":
            note = "Bidirectional single-wire trigger+echo (use BSS138 level shifter if 5V)."
        elif mode == "ultrasonic_echo":
            note = "Echo pulse return (use 2.2 kΩ + 3.3 kΩ 5V→3V divider if 5V sensor)."
        elif mode == "adc_ac_rms":
            note = "AC RMS ADC sampling (mid-rail biased 0–3.3V waveform)."
        guide.append(make_guide_row(pin_name, format_pico_gpio(gpio), "gpio", note, pin_role=role))

    # Common external terminals by category
    if cat == "Switching & Relays" or item.get("kind") == "relay_switch":
        guide.append(make_guide_row("COM / NO / NC", "External Switched AC/DC Load", "external", "Isolated relay output terminals — connect your switched load circuit here, NOT to Pico."))
    elif cat == "Motors, Servos & Actuators":
        guide.append(make_guide_row("OUT1 / OUT2", "External Motor / Actuator", "external", "High-current motor/stepper terminals."))

    return guide


def format_wiring_summary(pin_guide: list[dict[str, Any]], i2c_addrs: list[str], raw_pins: list[str]) -> str:
    """Create a crisp 1–2 sentence wiring_notes summary aligned with pin_guide."""
    if not pin_guide:
        return "Consult manufacturer datasheet for pinout."
    parts: list[str] = []
    pwr = [f"{r['pin']}→{r['target']}" for r in pin_guide if r["category"] in ("power", "ground")][:3]
    gpios = [f"{r['pin']}→{r['target']}" for r in pin_guide if r["category"] == "gpio"][:5]
    ties = [f"{r['pin']}→{r['target']}" for r in pin_guide if r["category"] == "tie"][:3]
    exts = [f"{r['pin']} ({r['target']})" for r in pin_guide if r["category"] == "external"][:3]
    if pwr:
        parts.append("Power: " + ", ".join(pwr))
    if gpios:
        parts.append("Pico: " + ", ".join(gpios))
    if ties:
        parts.append("Straps: " + ", ".join(ties))
    if exts:
        parts.append("External: " + ", ".join(exts))
    if i2c_addrs:
        parts.append(f"I2C: {', '.join(i2c_addrs)}")
    return ". ".join(parts) + "."


# ============================================================================
# PHASE 7: NOISE FILTER, CANONICAL CHIP KNOWLEDGE TABLE & TRUST CLASSIFICATION
# ============================================================================

# Storefront items that are NOT attachable electronic peripherals/components
_NON_ATTACHABLE_RE = re.compile(
    r"(?i)"
    r"\b("
    r"rfid\s+blocking|blocking\s+card|blocking\s+sleeve|card\s+holder|card\s+sleeve|"
    r"smart\s+ring|rfid/nfc\s+(card|tag|bracelet|keychain|fob|sticker|button|ring|disc)|"
    r"nfc\s+(card|tag|bracelet|keychain|fob|sticker|ring|nail)|"
    r"mifare\s+classic\s+(1k|4k)\s+(card|tag|fob|bracelet|sticker)|"
    r"ntag21[356]\s+(card|tag|sticker|ring|fob|bracelet|button)|"
    r"transponder\s*-\s*ntag|"
    r"usb\s+hub|6\s+port\s+usb|usb-c\s+adapter|usb\s+adapter|"
    r"una\s+watch|smartwatch|"
    r"dev\s+kit|starter\s+kit|assembly\s+kit|complete\s+kit|classroom\s+pack|"
    r"paperdiy|core\s+matrix|toughc5|"
    r"rp2350\s+matrix\s+dev\s+board|dev\s+board\b|development\s+board|"
    r"edge\s+carrier|carrier\s+board|"
    r"gift\s+card|voucher|t-shirt|hoodie|sticker\s+pack|enamel\s+pin|"
    r"storage\s+box|parts\s+box|organizer|carrying\s+case|protective\s+case|"
    r"aluminium\s+case|aluminum\s+case|acrylic\s+case|enclosure|"
    r"screwdriver|tweezers|wire\s+stripper|crimper|flush\s+cutter|multimeter|"
    r"soldering\s+iron|solder\s+wick|desoldering|heat\s+shrink|helping\s+hand|"
    r"breadboard\s+jumper|jumper\s+wires?|hook-up\s+wire|alligator\s+clip|"
    r"standoff\s+kit|screw\s+pack|nut\s+and\s+bolt|microsd\s+card|nvme\s+ssd"
    r")\b"
)

# Exceptions that SHOULD always be kept even if a broad word appears
_ATTACHABLE_ALLOW_RE = re.compile(
    r"(?i)\b(sensor|reader|writer|module|breakout|driver|relay|thermocouple|ultrasonic|"
    r"lidar|baromet|gyro|accel|imu|magnetometer|compass|thermistor|load\s+cell|hx711|"
    r"display|oled|lcd|tft|e-?ink|epaper|matrix\s+driver|backpack|neopixel|ws2812|"
    r"servo|stepper|motor|fan|pump|solenoid|buzzer|microphone|amplifier|adc|dac|"
    r"expander|multiplexer|rtc|gps|gnss|lora|can\s+bus|rs485|level\s+shifter|"
    r"regulator|buck|boost|mosfet|transistor|resistor|capacitor|diode|optocoupler)\b"
)


def is_non_attachable_item(item: dict[str, Any]) -> bool:
    """Returns True if a scraped vendor storefront item is merchandise/SBC/card noise, not an attachable part."""
    src = str(item.get("source") or "")
    if src in (
        "Curated", "KiCad", "Fritzing", "SparkFun", "ESPHome", "ESPHome Devices",
        "RadioShack", "DFRobot", "Seeed Studio", "Blakadder", "OpenBeken", "iFixit",
        "mbmap-library", "evcc", "Modbus-Database", "WeeWX", "rtl_433",
        "IODDfinder", "MikroE Click", "Waveshare Wiki", "PyMeasure", "QCoDeS", "pyLabLib", "EPICS",
    ):
        return False
    if item.get("is_inline_part"):
        return False
    name = str(item.get("name") or "")
    low = name.lower()
    # Hard exclusions (even if title mentions "RFID" or "sensor" loosely)
    if re.search(
        r"(?i)\b(blocking\s+card|blocking\s+sleeve|card\s+holder|smart\s+ring|"
        r"rfid/nfc\s+(bracelet|card|tag|white\s+tag|clear\s+tag|black\s+sewable|ring|sticker|fob)|"
        r"nfc\s+(bracelet|card|tag|ring|sticker|fob)|"
        r"transponder\s*-\s*ntag|usb\s+hub|una\s+watch|paperdiy|gift\s+card|voucher|"
        r"t-shirt|hoodie|mug|lanyard|case\s+for|enclosure\s+for)\b",
        name,
    ):
        return True
    # Standalone MCU dev boards / kits (e.g. "M5Stack Core Matrix Dev Kit (ESP32-C61)", "Waveshare RP2350 Dev Board")
    if re.search(r"(?i)\b(dev\s+kit|dev\s+board|development\s+board|starter\s+kit|assembly\s+kit|complete\s+kit)\b", name):
        if not re.search(r"(?i)\b(sensor|relay|motor|driver|imu|gyro|accel|lidar|ultrasonic|thermocouple)\b", name):
            return True
    if _NON_ATTACHABLE_RE.search(name) and not _ATTACHABLE_ALLOW_RE.search(name):
        return True
    # Pure passive wiring / cables / hubs from storefront feeds
    if any(k in low for k in ("usb-c adapter", "usb hub", "qw/st hub", "sp/ce screen hub", "edge carrier for")):
        return True
    return False


# Canonical chip profiles matched across ALL catalog sources (upgrades storefront guesses + sets native driver support)
# Fields: pattern, addrs, bus, kind, category, unit, scale, offset, min_v, max_v, sec_unit, native, extra_pins
# extra_pins: list of (pin_name, target, category, notes)
CANONICAL_CHIPS: list[dict[str, Any]] = [
    # --- Motion / IMU / Magnetometers ---
    {
        "re": r"\bl3g4200d?\b", "addrs": ["0x68", "0x69"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Motion & IMU", "unit": "°/s", "scale": 1.0, "offset": 0.0, "min_v": -250.0, "max_v": 250.0,
        "native": True,
        "extra_pins": [
            ("CS", "Tie to Pico 3V3 (Pin 36)", "tie", "Required HIGH (3.3V) to select I2C mode."),
            ("SDO", "Tie to GND (0x68) or 3V3 (0x69)", "tie", "I2C address select — do not leave floating."),
            ("INT1 / INT2", "Optional (NC)", "optional", "Programmable gyro interrupt outputs."),
        ],
    },
    {
        "re": r"\bl3gd20h?\b", "addrs": ["0x6A", "0x6B"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Motion & IMU", "unit": "°/s", "scale": 1.0, "offset": 0.0, "min_v": -250.0, "max_v": 250.0,
        "native": True,
        "extra_pins": [
            ("CS", "Tie to Pico 3V3 (Pin 36)", "tie", "Keep HIGH (3.3V) for I2C mode."),
            ("SA0 / SDO", "Tie to GND (0x6A) or 3V3 (0x6B)", "tie", "I2C address select."),
        ],
    },
    {
        "re": r"\bmpu[- ]?(6050|6500|9250)\b", "addrs": ["0x68", "0x69"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Motion & IMU", "unit": "g", "scale": 1.0, "offset": 0.0, "min_v": -16.0, "max_v": 16.0,
        "native": True,
        "extra_pins": [
            ("AD0", "Tie to GND (0x68) or 3V3 (0x69)", "tie", "I2C address select (often pulled down on breakouts)."),
            ("INT", "Optional (NC)", "optional", "Data-ready interrupt output."),
        ],
    },
    {
        "re": r"\badxl345\b", "addrs": ["0x53", "0x1D"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Motion & IMU", "unit": "g", "scale": 1.0, "offset": 0.0, "min_v": -16.0, "max_v": 16.0,
        "native": True,
        "extra_pins": [
            ("CS", "Tie to Pico 3V3 (Pin 36)", "tie", "Must be tied HIGH (3.3V) for I2C mode."),
            ("SDO / ALT", "Tie to GND (0x53) or 3V3 (0x1D)", "tie", "I2C address select."),
        ],
    },
    {
        "re": r"\blis3dh\b", "addrs": ["0x18", "0x19"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Motion & IMU", "unit": "g", "scale": 1.0, "offset": 0.0, "min_v": -16.0, "max_v": 16.0,
        "native": True,
        "extra_pins": [
            ("CS", "Tie to Pico 3V3 (Pin 36)", "tie", "Keep HIGH (3.3V) for I2C mode."),
            ("SA0 / SDO", "Tie to GND (0x18) or 3V3 (0x19)", "tie", "I2C address select."),
        ],
    },
    {
        "re": r"\bhmc5883l?\b", "addrs": ["0x1E"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Motion & IMU", "unit": "°", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 360.0,
        "native": True,
        "extra_pins": [("DRDY", "Optional (NC)", "optional", "Magnetometer data-ready output.")],
    },
    {
        "re": r"\bqmc5883l?\b", "addrs": ["0x0D"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Motion & IMU", "unit": "°", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 360.0,
        "native": True,
        "extra_pins": [("DRDY", "Optional (NC)", "optional", "Magnetometer data-ready output.")],
    },
    {
        "re": r"\b(bno055|bno085|icm[- ]?20948|lsm6ds[3o]|lsm9ds1|lsm303)\b", "addrs": [], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Motion & IMU", "unit": "g", "scale": 1.0, "offset": 0.0, "min_v": -16.0, "max_v": 16.0,
        "native": False,
        "extra_pins": [("INT", "Optional (NC)", "optional", "IMU interrupt pin (optional for polled reads).")],
    },
    # --- Temperature / Humidity / Pressure ---
    {
        "re": r"\bbme280\b", "addrs": ["0x76", "0x77"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 185.0,
        "sec_unit": "%RH", "native": True,
        "extra_pins": [
            ("CSB", "Tie to Pico 3V3 (Pin 36)", "tie", "Pull HIGH for I2C mode (pre-pulled on most breakouts)."),
            ("SDO", "Tie to GND (0x76) or 3V3 (0x77)", "tie", "Selects I2C address 0x76 or 0x77."),
        ],
    },
    {
        "re": r"\bbmp280\b", "addrs": ["0x76", "0x77"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 185.0,
        "sec_unit": "hPa", "native": True,
        "extra_pins": [
            ("CSB", "Tie to Pico 3V3 (Pin 36)", "tie", "Pull HIGH for I2C mode."),
            ("SDO", "Tie to GND (0x76) or 3V3 (0x77)", "tie", "Selects I2C address 0x76 or 0x77."),
        ],
    },
    {
        "re": r"\bbme68[08]\b", "addrs": ["0x76", "0x77"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 185.0,
        "sec_unit": "%RH", "native": False,
        "extra_pins": [
            ("CS", "Tie to Pico 3V3 (Pin 36)", "tie", "Keep HIGH for I2C mode."),
            ("SDO", "Tie to GND (0x76) or 3V3 (0x77)", "tie", "I2C address select."),
        ],
    },
    {
        "re": r"\bsht4[015]\b", "addrs": ["0x44", "0x45"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 250.0,
        "sec_unit": "%RH", "native": True, "extra_pins": [],
    },
    {
        "re": r"\bsht3[015]\b", "addrs": ["0x44", "0x45"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 250.0,
        "sec_unit": "%RH", "native": True,
        "extra_pins": [("ADDR", "Tie to GND (0x44) or 3V3 (0x45)", "tie", "I2C address select.")],
    },
    {
        "re": r"\baht(10|20|21)\b", "addrs": ["0x38"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 185.0,
        "sec_unit": "%RH", "native": True, "extra_pins": [],
    },
    {
        "re": r"\b(htu21d?|si7021)\b", "addrs": ["0x40"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 250.0,
        "sec_unit": "%RH", "native": True, "extra_pins": [],
    },
    {
        "re": r"\bmcp9808\b", "addrs": ["0x18", "0x19", "0x1A", "0x1B"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 250.0,
        "native": True,
        "extra_pins": [("A0 / A1 / A2", "Optional (GND = 0x18)", "optional", "Address bits (pre-pulled low on breakouts).")],
    },
    {
        "re": r"\b(tmp102|tmp117|lm75[a-z]?)\b", "addrs": ["0x48", "0x49", "0x4A", "0x4B"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 250.0,
        "native": True,
        "extra_pins": [("ADD0 / A0", "Tie to GND (0x48) or 3V3 (0x49)", "tie", "I2C address select.")],
    },
    {
        "re": r"\bmlx90614\b", "addrs": ["0x5A"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -90.0, "max_v": 700.0,
        "sec_unit": "°C amb", "native": True, "extra_pins": [],
    },
    {
        "re": r"\bmlx90640\b", "addrs": ["0x33"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 572.0,
        "native": False, "extra_pins": [],
    },
    {
        "re": r"\bdht(11|22)\b|\bam2302\b", "addrs": [], "bus": "dht", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 176.0,
        "sec_unit": "%RH", "native": True, "extra_pins": [],
    },
    {
        "re": r"\bds18b20\b", "addrs": [], "bus": "onewire", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -67.0, "max_v": 257.0,
        "native": True, "extra_pins": [],
    },
    # --- Optical / Light / Color / Distance ---
    {
        "re": r"\bbh1750\b", "addrs": ["0x23", "0x5C"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Optical & Light", "unit": "lux", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 65535.0,
        "native": True,
        "extra_pins": [("ADDR", "Tie to GND (0x23) or 3V3 (0x5C)", "tie", "I2C address select.")],
    },
    {
        "re": r"\bveml7700\b", "addrs": ["0x10"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Optical & Light", "unit": "lux", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 120000.0,
        "native": True, "extra_pins": [],
    },
    {
        "re": r"\btsl2591\b", "addrs": ["0x29"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Optical & Light", "unit": "lux", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 88000.0,
        "native": True, "extra_pins": [],
    },
    {
        "re": r"\btcs34725\b", "addrs": ["0x29"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Optical & Light", "unit": "lux", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 65535.0,
        "native": True,
        "extra_pins": [("LED", "Optional (NC or Pico GPIO)", "optional", "Onboard white illumination LED control.")],
    },
    {
        "re": r"\bvl53l[01]x\b|\bvl6180x?\b", "addrs": ["0x29"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Distance & Proximity", "unit": "mm", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 4000.0,
        "native": False,
        "extra_pins": [
            ("XSHUT", "Tie to 3V3 (Pin 36) or Pico GPIO", "tie", "Shutdown control — keep HIGH for normal operation."),
            ("GPIO1", "Optional (NC)", "optional", "Interrupt output."),
        ],
    },
    # --- Power / Current / ADC / DAC / PWM / Expanders / RTC ---
    {
        "re": r"\bina219\b", "addrs": ["0x40", "0x41", "0x44", "0x45"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Power & Current Sensing", "unit": "mA", "scale": 1.0, "offset": 0.0, "min_v": -3200.0, "max_v": 3200.0,
        "sec_unit": "V", "native": True,
        "extra_pins": [("VIN+ / VIN-", "External Load Power Series Path", "external", "Wire in series with the positive DC load rail being measured (0–26V max).")],
    },
    {
        "re": r"\bina260\b", "addrs": ["0x40", "0x41", "0x44", "0x45"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Power & Current Sensing", "unit": "mA", "scale": 1.0, "offset": 0.0, "min_v": -15000.0, "max_v": 15000.0,
        "sec_unit": "V", "native": True,
        "extra_pins": [("VIN+ / VIN-", "External Load Power Series Path", "external", "Integrated 2 mΩ shunt — wire in series with positive DC load rail (up to 36V / 15A).")],
    },
    {
        "re": r"\bina3221\b", "addrs": ["0x40", "0x41", "0x42", "0x43"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Power & Current Sensing", "unit": "mA", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 3200.0,
        "sec_unit": "V", "native": True,
        "extra_pins": [("IN1–IN3 (+/-)", "3 External DC Load Rails", "external", "Three independent high-side shunt sense channels (up to 26V).")],
    },
    {
        "re": r"\bads1[01]15\b", "addrs": ["0x48", "0x49", "0x4A", "0x4B"], "bus": "i2c", "kind": "analog_sensor",
        "cat": "ADC, DAC & IO Expanders", "unit": "V", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 4.096,
        "native": True,
        "extra_pins": [
            ("ADDR", "Tie to GND (0x48) or 3V3 (0x49)", "tie", "I2C address select."),
            ("A0–A3", "External Analog Signal Inputs", "external", "4 analog input channels (0V to VDD max)."),
        ],
    },
    {
        "re": r"\bmcp4725\b", "addrs": ["0x60", "0x61", "0x62", "0x63"], "bus": "i2c", "kind": "pwm_output",
        "cat": "ADC, DAC & IO Expanders", "unit": "%", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 100.0,
        "native": True,
        "extra_pins": [("VOUT", "External Analog Output (0–3.3V)", "external", "12-bit analog DAC voltage output (0% = 0V, 100% = VCC).")],
    },
    {
        "re": r"\bpca9685\b", "addrs": ["0x40", "0x41"], "bus": "i2c", "kind": "pwm_output",
        "cat": "Motors, Servos & Actuators", "unit": "%", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 100.0,
        "native": True,
        "extra_pins": [
            ("V+", "External 5V–6V Servo/LED Supply", "external", "Separate servo power terminal — do NOT power multiple servos from Pico 3V3!"),
            ("PWM0–PWM15", "External Servos / LEDs", "external", "16 independent 12-bit PWM channels."),
        ],
    },
    {
        "re": r"\bds3231\b", "addrs": ["0x68"], "bus": "i2c", "kind": "temperature_sensor",
        "cat": "ADC, DAC & IO Expanders", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": -40.0, "max_v": 185.0,
        "native": True,
        "extra_pins": [("SQW / 32K", "Optional (NC)", "optional", "Square-wave / alarm outputs.")],
    },
    {
        "re": r"\bemc2101\b", "addrs": ["0x4C"], "bus": "i2c", "kind": "fan_controller",
        "cat": "Cooling & Fans", "unit": "%", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 100.0,
        "sec_unit": "RPM", "native": True, "extra_pins": [],
    },
    {
        "re": r"\b(mcp23008|mcp23017|pcf8574|pcf8575|tca9548a?)\b", "addrs": [], "bus": "i2c", "kind": "digital_input",
        "cat": "ADC, DAC & IO Expanders", "unit": "state", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 1.0,
        "native": False, "extra_pins": [],
    },
    # --- Gas / CO2 / Load Cell / Thermocouple ---
    {
        "re": r"\b(scd4[01]|scd30|sgp30|sgp40|ccs811|ens160)\b", "addrs": [], "bus": "i2c", "kind": "analog_sensor",
        "cat": "Gas & Air Quality", "unit": "ppm", "scale": 1.0, "offset": 0.0, "min_v": 0.0, "max_v": 5000.0,
        "native": False, "extra_pins": [],
    },
    {
        "re": r"\bhx711\b", "addrs": [], "bus": "hx711", "kind": "analog_sensor",
        "cat": "Greenhouse & Power", "unit": "raw", "scale": 1.0, "offset": 0.0, "min_v": -100000.0, "max_v": 100000.0,
        "native": True,
        "extra_pins": [("E+/E-/A+/A-", "External Wheatstone Load Cell", "external", "4-wire bridge excitation & differential sense inputs.")],
    },
    {
        "re": r"\bmax6675\b", "addrs": [], "bus": "max6675", "kind": "temperature_sensor",
        "cat": "Temperature & Climate", "unit": "°F", "scale": 1.8, "offset": 32.0, "min_v": 32.0, "max_v": 1875.0,
        "native": True,
        "extra_pins": [("T+ / T-", "External K-Type Thermocouple", "external", "Connect thermocouple probe leads to screw terminal.")],
    },
]

# Native driver regex matching everything implemented in firmware/pico-micropython/{drivers,main}.py (0.8.0-mpy)
_NATIVE_DRIVER_RE = re.compile(
    r"(?i)("
    r"l3g4200|l3gd20|mpu[- ]?(6050|6500|9250)|adxl345|lis3dh|hmc5883|qmc5883|"
    r"bme280|bmp280|mcp9808|sht4[015]|sht3[015]|aht(10|20|21)|htu21|si7021|"
    r"tmp102|tmp117|lm75|mlx90614|ds3231|ds18b20|dht(11|22)|am2302|"
    r"bh1750|veml7700|tsl2591|tcs34725|ina219|ina260|ina3221|ads1[01]15|"
    r"mcp4725|pca9685|emc2101|qwiic.*relay|stemma.*soil|neopixel|ws2812|"
    r"hx711|max6675|max31855|max31856|max31865|hc-sr04|2760342|276-0342|ping\)\)\)|sct-?013|servo_pusher|"
    r"pulse_counter|modbus_rtu|davis_6410|davis_6463|davis_6450|davis_6490|anemometer_pulse|rain_bucket|"
    r"adc_4_20ma|quadrature_pio|uart_scpi_ascii"
    r")"
)


def enrich_and_classify_item(item: dict[str, Any], had_raw_pin_guide: bool) -> dict[str, Any]:
    """
    Phase 7 canonical enrichment & trust tier pass run on every built-in catalog entry:
      1. Cross-enriches vendor breakouts against CANONICAL_CHIPS (fixing generic guesses).
      2. Fixes any remaining unit/scale mismatches (e.g. °F on pressure/load-cell sensors).
      3. Enforces 5V→3.3V safety notes on every 5V-only active sensor/module.
      4. Assigns explicit `verification`, `form_factor`, and `driver_support`.
    """
    from build_catalog import make_config, make_inline

    src = str(item.get("source") or "Curated")
    name = str(item.get("name") or "")
    pn = str(item.get("part_number") or "")
    desc = str(item.get("description") or "")
    ident = f"{item.get('id', '')} {name} {pn} {desc}"
    low = ident.lower()

    # 1. Canonical chip match (prefer specific match on name + part_number first; never hijack appliance/weather/modbus/industrial/scientific system entries)
    is_appliance_item = (
        item.get("form_factor") == "appliance"
        or item.get("category") in (
            "Home Appliances & Retrofits",
            "Weather Stations & Meteorology",
            "Industrial Modbus & RJ45 / RS-485",
            "Industrial Process & Plant Controls",
            "Scientific Detectors & Photonics",
        )
        or src in (
            "Blakadder", "OpenBeken", "iFixit", "ESPHome Devices",
            "mbmap-library", "evcc", "Modbus-Database", "WeeWX", "rtl_433",
            "IODDfinder", "MikroE Click", "Waveshare Wiki", "PyMeasure", "QCoDeS", "pyLabLib", "EPICS",
        )
    )
    matched_chip: dict[str, Any] | None = None
    name_pn = f"{name} {pn}"
    if not is_appliance_item:
        for chip in CANONICAL_CHIPS:
            if re.search(chip["re"], name_pn, re.I):
                matched_chip = chip
                break
        if matched_chip is None and not item.get("is_inline_part"):
            for chip in CANONICAL_CHIPS:
                if re.search(chip["re"], ident, re.I):
                    matched_chip = chip
                    break

    chip_upgraded = False
    if matched_chip and not item.get("is_inline_part"):
        # Merge canonical I2C addresses
        addrs = list(item.get("i2c_addresses") or [])
        for a in matched_chip.get("addrs") or []:
            if a not in addrs:
                addrs.append(a)
        if not addrs:
            # Look up from KNOWN_I2C_ADDRESSES by matched token
            m_tok = re.search(matched_chip["re"], ident, re.I)
            if m_tok:
                key = re.sub(r"[^A-Z0-9]", "", m_tok.group(0).upper())
                for ka in KNOWN_I2C_ADDRESSES.get(key, []):
                    if ka not in addrs:
                        addrs.append(ka)
        item["i2c_addresses"] = addrs

        # Upgrade vendor listings that didn't have a real schematic pinout
        if not had_raw_pin_guide and src not in ("Curated",):
            bus = matched_chip["bus"]
            if bus == "i2c":
                item["pin_requirements"] = [
                    make_pin_req("sda", "I2C SDA", "i2c_sda", 4, I2C_SDA_GPIOS),
                    make_pin_req("scl", "I2C SCL", "i2c_scl", 5, I2C_SCL_GPIOS),
                ]
            elif bus == "dht":
                item["pin_requirements"] = [
                    make_pin_req("data", "DHT Data Pin", "digital_in", 6, ALL_GPIOS),
                ]
            elif bus == "onewire":
                item["pin_requirements"] = [
                    make_pin_req("dq", "1-Wire DQ", "onewire", 6, ALL_GPIOS),
                ]
            elif bus == "hx711":
                item["pin_requirements"] = [
                    make_pin_req("dt", "HX711 Data (DOUT/DT)", "digital_in", 14, ALL_GPIOS),
                    make_pin_req("sck", "HX711 Clock (PD_SCK)", "digital_out", 15, ALL_GPIOS),
                ]
            elif bus == "max6675":
                item["pin_requirements"] = [
                    make_pin_req("sck", "SPI Clock (SCK)", "digital_out", 18, SPI_SCK_GPIOS),
                    make_pin_req("miso", "SPI Data Out (SO/MISO)", "digital_in", 16, SPI_RX_GPIOS),
                    make_pin_req("cs", "Chip Select (CS)", "digital_out", 17, ALL_GPIOS),
                ]

            item["kind"] = matched_chip["kind"]
            item["category"] = matched_chip["cat"]
            cfg = item.get("default_config") or make_config()
            cfg["unit"] = matched_chip["unit"]
            cfg["scale"] = matched_chip["scale"]
            cfg["offset"] = matched_chip["offset"]
            cfg["min_value"] = matched_chip["min_v"]
            cfg["max_value"] = matched_chip["max_v"]
            item["default_config"] = cfg
            if matched_chip.get("sec_unit"):
                item["secondary_unit"] = matched_chip["sec_unit"]
            chip_upgraded = True

    # 2. Fix remaining unit bugs (e.g. non-temp pressure / load cell parts accidentally given °F)
    cfg = item.get("default_config") or {}
    if cfg.get("unit") == "°F" and item.get("kind") != "temperature_sensor":
        if not re.search(r"temp|therm|bme|bmp|sht|dht|aht|ds18|mcp98|lm35|tmp36|ntc|max318|max6675|mlx906|si7021|htu21|hdc1080|pct2075|ds3231", low):
            if "pressure" in low or "xgzp" in low or "baromet" in low:
                cfg["unit"] = "kPa"
            elif "load" in low or "weight" in low or "strain" in low:
                cfg["unit"] = "g"
            else:
                cfg["unit"] = _pick_unit(str(item.get("category") or ""), str(item.get("kind") or ""), low)
            cfg["scale"] = 1.0
            cfg["offset"] = 0.0
            item["default_config"] = cfg

    # 3. Synthesize pin_guide if empty, and append canonical extra pins (straps / external terminals)
    guide = synthesize_pin_guide_from_item(item)
    if matched_chip and not had_raw_pin_guide and matched_chip.get("extra_pins"):
        existing_pins = {_norm_pin(r.get("pin", "")) for r in guide}
        for ep_name, ep_tgt, ep_cat, ep_note in matched_chip["extra_pins"]:
            if _norm_pin(ep_name) not in existing_pins:
                guide.append(make_guide_row(ep_name, ep_tgt, ep_cat, ep_note))
    item["pin_guide"] = guide
    if chip_upgraded and guide:
        item["wiring_notes"] = format_wiring_summary(guide, item.get("i2c_addresses") or [], [])

    # 4. Enforce 5V-only safety guidance for active signal parts
    supply_low = str(item.get("supply_voltage") or "").lower()
    is_5v_only = (
        ("5v" in supply_low or "5.0v" in supply_low)
        and not any(k in supply_low for k in ("3.3", "3v3", "1.8v", "2.5v", "passive", "diode", "regulator", "buck", "→", "↔", "0.5v"))
    )
    if is_5v_only and not item.get("is_inline_part") and item.get("pin_requirements"):
        wn = str(item.get("wiring_notes") or "")
        if not any(k in wn.lower() for k in ("3.3v", "level", "divider", "2n2222", "bss138", "74ahct")):
            item["wiring_notes"] = (
                wn.rstrip(".") + ". ⚠️ 5V module: protect Pico 3.3V GPIOs using a 2.2 kΩ + 3.3 kΩ voltage divider or BSS138/74AHCT125 level shifter."
            ).lstrip(". ")
        if not item.get("default_inline_components") and not item.get("companion_hardware"):
            pr0 = item["pin_requirements"][0]
            if pr0.get("mode") in ("digital_in", "adc", "ultrasonic_echo"):
                item["default_inline_components"] = [
                    make_inline("inl_5v_top", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper 5V→3.0V protection divider resistor into Pico 3.3V pin.", catalog_id="passive_res_2_2k", pin_role=pr0["role"]),
                    make_inline("inl_5v_bot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower divider resistor to GND (clamps 5V output safely to 3.0V).", catalog_id="passive_res_3_3k", pin_role=pr0["role"]),
                ]

    # 5. Assign form_factor: "passive" | "bare_ic" | "appliance" | "module" | "breakout"
    if item.get("form_factor") in ("appliance", "passive", "bare_ic", "module", "breakout"):
        form_factor = str(item["form_factor"])
    elif item.get("is_inline_part") or item.get("kind") == "passive_component":
        form_factor = "passive"
    elif src == "KiCad":
        form_factor = "bare_ic"
    elif src in ("Blakadder", "OpenBeken", "iFixit", "ESPHome Devices") or item.get("category") == "Home Appliances & Retrofits":
        form_factor = "appliance"
    elif item.get("category") in ("Switching & Relays", "Cooling & Fans", "Motors, Servos & Actuators", "Power Supplies & Regulators") or any(
        k in name.lower() for k in ("relay", "fan", "motor", "servo", "pump", "solenoid", "transformer", "sct-013", "ultrasonic")
    ):
        form_factor = "module"
    else:
        form_factor = "breakout"
    item["form_factor"] = form_factor

    # 6. Assign verification: "verified" | "schematic" | "inferred"
    if src == "Curated":
        verification = "verified"
    elif src == "iFixit" and item.get("verification") in ("schematic", "inferred"):
        verification = str(item["verification"])
    elif had_raw_pin_guide and matched_chip and matched_chip.get("native") and form_factor != "bare_ic":
        verification = "verified"
    elif had_raw_pin_guide or src in (
        "KiCad", "Fritzing", "SparkFun", "ESPHome", "ESPHome Devices", "RadioShack",
        "DFRobot", "Seeed Studio", "Blakadder", "OpenBeken", "mbmap-library", "evcc",
        "Modbus-Database", "WeeWX", "rtl_433", "IODDfinder", "MikroE Click",
        "Waveshare Wiki", "PyMeasure", "QCoDeS", "pyLabLib", "EPICS",
    ) or chip_upgraded:
        verification = "schematic"
    else:
        verification = "inferred"
    item["verification"] = verification

    # 7. Assign driver_support: "native" | "generic_io" | "wiring_only"
    pin_reqs = item.get("pin_requirements") or []
    modes = {pr.get("mode", "") for pr in pin_reqs}
    roles = {pr.get("role", "").lower() for pr in pin_reqs}
    is_i2c_bus = "i2c_sda" in modes or "i2c_scl" in modes
    is_spi_uart_bus = (
        {"mosi", "sck"}.issubset(roles)
        or {"miso", "sck", "cs"}.issubset(roles)
        or {"tx", "rx"}.issubset(roles)
    )
    if (matched_chip and matched_chip.get("native")) or _NATIVE_DRIVER_RE.search(f"{name_pn} {item.get('driver_hint', '')}") or (
        item.get("id", "") in ("emc2101_fan", "bme280_climate", "mcp9808_temp", "sht40_climate", "aht20_climate", "ina219_power", "sparkfun_qwiic_relay", "neopixel_ws2812b", "ds18b20_temp")
    ):
        driver_support = "native"
    elif is_i2c_bus or is_spi_uart_bus:
        driver_support = "wiring_only"
    else:
        driver_support = "generic_io"
    item["driver_support"] = driver_support

    return item
