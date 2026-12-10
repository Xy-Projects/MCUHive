#!/usr/bin/env python3
"""
MCUHive Phase 7 Part 7 Harvesters:
  1. Curated Verified Weather Stations (Davis Vantage Pro2 complete suite,
     SparkFun/Misol/Ecowitt RJ11 kits, 7-in-1 RS-485 Weather, Soil NPK)
     & RJ45 / RJ11 / RS-485 / DMX512 / CAN / QwiicBus / 1-Wire / SDI-12 standards
  2. nobrega8/mbmap-library (840+ Modbus RS-485 industrial/meter/solar JSON maps)
  3. evcc-io/evcc (470+ YAML templates for RS-485/Modbus solar inverters, meters & wallboxes)
  4. jibrilsharafi/modbus-database (274 Modbus RTU device tables w/ PDFs & serial settings)
  5. weewx/weewx + merbanan/rtl_433 (official weather station families & 250+ weather decoders)

100% Python stdlib — zero external pip dependencies required.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path
from typing import Any

from pin_intelligence import (
    ADC_GPIOS,
    ALL_GPIOS,
    I2C_SCL_GPIOS,
    I2C_SDA_GPIOS,
    SPI_RX_GPIOS,
    SPI_SCK_GPIOS,
    SPI_TX_GPIOS,
    UART_RX_GPIOS,
    UART_TX_GPIOS,
    make_guide_row,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT_DIR / "scripts" / ".cache"

CAT_WEATHER = "Weather Stations & Meteorology"
CAT_MODBUS_RJ45 = "Industrial Modbus & RJ45 / RS-485"


def _slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    return s[:64] or "part"


def _run_git(args: list[str], cwd: Path | None = None) -> None:
    res = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {res.stderr.strip()}")


def _ensure_sparse_repo(
    cache_name: str,
    repo_url: str,
    sparse_paths: list[str] | None = None,
) -> Path:
    dest = CACHE_DIR / cache_name
    if dest.exists() and (dest / ".git").exists():
        return dest
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    print(f"  [git] cloning {cache_name} <- {repo_url}")
    if sparse_paths:
        _run_git(["clone", "--depth", "1", "--filter=blob:none", "--sparse", repo_url, str(dest)])
        _run_git(["sparse-checkout", "set", *sparse_paths], cwd=dest)
    else:
        _run_git(["clone", "--depth", "1", repo_url, str(dest)])
    return dest


def _pin_req(role: str, label: str, mode: str, rec: int, allowed: list[int], required: bool = True) -> dict[str, Any]:
    return {
        "role": role,
        "label": label,
        "mode": mode,
        "recommended_gpio": rec,
        "allowed_gpios": allowed,
        "required": required,
    }


def _inline(
    id_: str,
    name: str,
    part_type: str,
    value: str,
    placement: str,
    notes: str,
    *,
    catalog_id: str | None = None,
    pin_role: str | None = None,
    quantity: int = 1,
    purchase_url: str | None = None,
    vendor: str | None = None,
) -> dict[str, Any]:
    return {
        "id": id_,
        "catalog_id": catalog_id,
        "name": name,
        "part_type": part_type,
        "value": value,
        "placement": placement,
        "gpio": None,
        "pin_role": pin_role,
        "quantity": quantity,
        "notes": notes,
        "purchase_url": purchase_url,
        "vendor": vendor,
    }


def _cfg(
    unit: str = "state",
    *,
    scale: float = 1.0,
    offset: float = 0.0,
    min_value: float = 0.0,
    max_value: float = 100.0,
    pwm_freq_hz: int | None = None,
    poll_interval_ms: int | None = 2000,
    pulse_ms: int | None = None,
    invert: bool = False,
) -> dict[str, Any]:
    c: dict[str, Any] = {
        "unit": unit,
        "scale": scale,
        "offset": offset,
        "min_value": min_value,
        "max_value": max_value,
        "pwm_freq_hz": pwm_freq_hz,
        "poll_interval_ms": poll_interval_ms,
        "invert": invert,
    }
    if pulse_ms is not None:
        c["pulse_ms"] = pulse_ms
    return c


def _rs485_standard_inline(prefix: str = "rs485") -> list[dict[str, Any]]:
    return [
        _inline(
            f"{prefix}_sp3485",
            "SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout",
            "transceiver",
            "SP3485 (3.3V)",
            "level_shift",
            "Native 3.3V RS-485 transceiver (NO 5V divider needed!): DI→GP0 (UART0 TX), RO→GP1 (UART0 RX), DE+RE→GP2, VCC→3V3, GND→GND.",
            catalog_id="passive_basic_sp3485",
            pin_role="tx",
            purchase_url="https://www.sparkfun.com/products/10124",
            vendor="SparkFun",
        ),
        _inline(
            f"{prefix}_term120",
            "120 Ω 1/4W 1% Metal Film Resistor",
            "resistor",
            "120 Ω",
            "inline_series",
            "RS-485 differential bus termination resistor wired directly across A (D+) and B (D-) at the ends of long Cat5/Cat6 runs.",
            catalog_id="passive_res_120_ohm",
            pin_role="tx",
            purchase_url="https://www.adafruit.com/product/4293",
            vendor="Adafruit",
        ),
        _inline(
            f"{prefix}_rj45",
            "RJ45 8P8C Modular Jack Breakout Board (8-Pin Screw/Header)",
            "connector",
            "RJ45 8P8C",
            "custom",
            "Breaks out all 8 RJ45 Cat5/Cat6 conductors cleanly to breadboard headers so you never cut factory cables.",
            catalog_id="passive_basic_rj45_breakout",
            pin_role="rx",
            purchase_url="https://www.sparkfun.com/products/716",
            vendor="SparkFun",
        ),
    ]


def _rs485_pin_reqs() -> list[dict[str, Any]]:
    return [
        _pin_req("tx", "UART0 TX → SP3485 DI", "uart_tx", 0, UART_TX_GPIOS),
        _pin_req("rx", "UART0 RX ← SP3485 RO", "uart_rx", 1, UART_RX_GPIOS),
        _pin_req("de_re", "RS-485 Direction (DE/RE)", "digital_out", 2, ALL_GPIOS, required=False),
    ]


def _rs485_pin_guide(
    device_label: str,
    serial_spec: str = "9600 8N1 (Slave ID 1)",
    rj45_pinout_note: str = "Typical RJ45 RS-485: Pin 4 (Blue)=A/D+, Pin 5 (Blue/Wht)=B/D-, Pin 7/8=GND — ALWAYS verify vendor RJ45 pinout before plugging in!",
    extra_external_note: str | None = None,
) -> list[dict[str, Any]]:
    rows = [
        make_guide_row("SP3485 VCC", "Pico 3V3 (Pin 36)", "power", "3.3V native SP3485/MAX3485 supply (if using a 5V MAX485 board instead, add a 2.2 kΩ / 3.3 kΩ divider on RO!)."),
        make_guide_row("SP3485 GND", "Pico GND (Pin 38)", "ground", "Shared signal ground reference between Pico, SP3485, and RJ45 GND."),
        make_guide_row("SP3485 DI (TX)", "Pico GP0 (Pin 1)", "gpio", f"UART0 TX into RS-485 driver input ({serial_spec}).", pin_role="tx"),
        make_guide_row("SP3485 RO (RX)", "Pico GP1 (Pin 2)", "gpio", "UART0 RX from RS-485 receiver output.", pin_role="rx"),
        make_guide_row("SP3485 DE + RE", "Pico GP2 (Pin 4)", "gpio", "Tie DE & /RE together to GP2 (HIGH = TX request, LOW = RX reply; omit on auto-direction RS-485 boards).", pin_role="de_re"),
        make_guide_row("RJ45 A (D+) / B (D-)", f"{device_label} RS-485 Bus (+ 120 Ω across A/B)", "external", rj45_pinout_note),
    ]
    if extra_external_note:
        rows.append(make_guide_row("⚡ Bus Power Warning", "External Supply ONLY — Check RJ45 Power Pins!", "external", extra_external_note))
    return rows


# ============================================================================
# 1. CURATED VERIFIED WEATHER STATIONS (DAVIS VP2 SUITE) & RJ45 / RJ11 BUSES
# ============================================================================
def build_curated_weather_rj45_catalog() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []

    # ---- DAVIS VANTAGE PRO2 COMPLETE SUITE ----
    items.append({
        "id": "davis_vantage_pro2_iss",
        "name": "Davis Vantage Pro2 Integrated Sensor Suite (ISS) — Weather Station Hub",
        "manufacturer": "Davis Instruments",
        "part_number": "DAVIS-6322 / 6322C / VP2-ISS",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": (
            "Complete Davis Vantage Pro2 outdoor weather station retrofit guide (Anemometer 6410, AeroCone/7852 Rain Bucket, "
            "SHT31 Temp/Hum, 6450 Solar & 6490 UV). Note: Davis ISS outdoor sensors use 6P4C/6P6C RJ11/RJ12 modular jacks "
            "(smaller siblings of RJ45); choose Direct Wired RJ11/RJ12 Breakout, Wireless 915/868 MHz RFM69/CC1101 Direct ISS Reception, "
            "or Console WeatherLink UART!"
        ),
        "supply_voltage": "3.3V Logic (Direct Pico Safe via RJ11/RJ12 Breakout or SPI Radio)",
        "wiring_notes": (
            "Option A (Direct Wired RJ11/RJ12): Plug Davis 6410/6463 sensors into a 6P6C RJ11/RJ12 breakout (NEVER plug into an Ethernet port!). "
            "6410 Anemometer: Red→GND, Black→GP14 (pulse_counter + 10kΩ pull-up + 100nF), Green→GP26 (ADC Wind Vane), Yellow→3V3. "
            "Option B (Wireless): Attach RFM69HCW / CC1101 SPI radio to receive 915/868 MHz Davis ISS packets without touching ISS wiring. "
            "Option C (Console): Tap Davis WeatherLink expansion UART (19200 8N1)."
        ),
        "formula_description": "Davis 6410 Wind: MPH = Hz × 2.25 | Wind Vane: Deg = (V / 3.3) × 360° | Rain: 0.01 in/tip",
        "driver_hint": "davis_6410_pulse_counter",
        "purchase_url": "https://www.davisinstruments.com/pages/vantage-pro2",
        "vendor": "Davis Instruments",
        "datasheet_url": "https://www.davisinstruments.com/pages/vantage-pro2",
        "image_url": None,
        "i2c_addresses": ["0x44"],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "appliance",
        "electrical_value": "RJ11/RJ12 / 915 MHz ISS",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("speed", "Anemometer Wind Speed (Black Wire · Pulse IRQ)", "pulse_counter", 14, ALL_GPIOS),
            _pin_req("vane", "Wind Direction Vane (Green Wire · ADC0)", "adc", 26, ADC_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("RJ11/RJ12 Pin 6 (Yellow)", "Pico 3V3 (Pin 36)", "power", "3.3V reference powering the 20 kΩ Davis 6410 wind vane potentiometer."),
            make_guide_row("RJ11/RJ12 Pin 3 (Red)", "Pico AGND (Pin 33) / GND (Pin 38)", "ground", "Shared ground for anemometer reed switch and 20 kΩ wind vane."),
            make_guide_row("RJ11/RJ12 Pin 4 (Black)", "Pico GP14 (Pin 19) + 10kΩ PU + 100nF", "gpio", "Wind Speed reed switch pulses (1 Hz = 2.25 mph; debounced pulse_counter IRQ).", pin_role="speed"),
            make_guide_row("RJ11/RJ12 Pin 5 (Green)", "Pico GP26 (Pin 31)", "gpio", "Wind Direction 20 kΩ pot wiper (0–3.3V = 0–360° compass heading).", pin_role="vane"),
            make_guide_row("RJ11 Rain / Solar / UV", "Optional Companion Channels on Pico", "external", "Add Davis 6463 Rain (GP15 pulse_counter), 6450 Solar (GP27 ADC), 6490 UV (GP28 ADC), or SHT31 Temp/Hum (I2C 0x44)."),
        ],
        "companion_hardware": [
            {
                "name": "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Screw Terminal / Header)",
                "role": "Modular Weather Sensor Breakout (Do NOT use Ethernet port)",
                "required": True,
                "connection": "Plug Davis RJ11/RJ12 sensor cords cleanly into 6P6C sockets (verify wire colors Red/Black/Green/Yellow entering plug!).",
                "purchase_url": "https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board",
                "vendor": "Amazon",
            },
        ],
        "default_inline_components": [
            _inline("inl_dvp2_rj11", "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)", "connector", "RJ11/RJ12", "custom", "Cleanly breaks out Davis 6410 4-conductor modular plug (Pin 3=Red, 4=Black, 5=Green, 6=Yellow).", catalog_id="passive_basic_rj11_breakout", pin_role="speed"),
            _inline("inl_dvp2_pu", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_up", "External pull-up on Black wind-speed reed line for long outdoor cable runs.", catalog_id="passive_res_10k", pin_role="speed"),
            _inline("inl_dvp2_deb", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Hardware reed-switch debounce & EMI noise filter from GP14 to GND.", catalog_id="passive_cap_100nf", pin_role="speed"),
        ],
        "default_config": _cfg("mph", scale=2.25, offset=0.0, min_value=0.0, max_value=150.0, poll_interval_ms=2000),
        "secondary_unit": "°",
        "custom": False,
    })

    items.append({
        "id": "davis_6410_anemometer",
        "name": "Davis 6410 Vantage Pro2 Anemometer (Wind Speed + 360° Vane, RJ11/RJ12)",
        "manufacturer": "Davis Instruments",
        "part_number": "DAVIS-6410",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "Heavy-duty Davis 6410 cup anemometer (magnetic reed switch, 1 Hz = 2.25 mph) + 20 kΩ potentiometer wind vane (0–360°) on a 40 ft RJ11/RJ12 modular cable.",
        "supply_voltage": "3.3V Logic (Passive Reed + 20 kΩ Potentiometer)",
        "wiring_notes": "Plug into 6P6C RJ11/RJ12 breakout (check wire colors at plug!). Yellow (Pin 6)→3V3, Red (Pin 3)→AGND, Black (Pin 4)→GP14 (pulse_counter + 10kΩ pull-up + 100nF to GND), Green (Pin 5)→GP26 (ADC0 wind direction).",
        "formula_description": "Wind Speed (mph) = Pulses/sec × 2.25  |  Wind Direction (°) = (ADC_V / 3.3) × 360°",
        "driver_hint": "davis_6410_pulse_counter",
        "purchase_url": "https://www.davisinstruments.com/products/anemometer-for-vantage-pro2-vantage-pro",
        "vendor": "Davis Instruments",
        "datasheet_url": "https://www.davisinstruments.com/products/anemometer-for-vantage-pro2-vantage-pro",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "RJ11/RJ12 · 20 kΩ Vane",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("speed", "Wind Speed Reed (Black · pulse_counter)", "pulse_counter", 14, ALL_GPIOS),
            _pin_req("vane", "Wind Vane Wiper (Green · ADC)", "adc", 26, ADC_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("Pin 6 · Yellow (+V Ref)", "Pico 3V3 (Pin 36)", "power", "3.3V excitation for the internal 20 kΩ wind-direction potentiometer."),
            make_guide_row("Pin 3 · Red (GND)", "Pico AGND (Pin 33)", "ground", "Shared ground for speed reed switch and wind-direction pot."),
            make_guide_row("Pin 4 · Black (Speed)", "Pico GP14 (Pin 19) + 10kΩ PU + 100nF", "gpio", "1 revolution/sec = 1 Hz = 2.25 mph (native debounced pulse_counter).", pin_role="speed"),
            make_guide_row("Pin 5 · Green (Vane)", "Pico GP26 (Pin 31)", "gpio", "0–3.3V analog wiper → 0–360° compass heading (with ~10° deadband at North).", pin_role="vane"),
        ],
        "companion_hardware": [
            {
                "name": "RJ11 / RJ12 6P6C Modular Jack Breakout Board",
                "role": "Modular Plug Adapter",
                "required": True,
                "connection": "Match physical wire colors entering the molded plug (Red, Black, Green, Yellow) — telephone couplers often reverse pin order!",
                "purchase_url": "https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board",
                "vendor": "Amazon",
            },
        ],
        "default_inline_components": [
            _inline("inl_d6410_rj11", "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)", "connector", "RJ11/RJ12", "custom", "Breaks out Davis 6410 RJ11/RJ12 plug cleanly.", catalog_id="passive_basic_rj11_breakout", pin_role="speed"),
            _inline("inl_d6410_pu", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_up", "Strong 3.3V pull-up on wind speed reed switch for 40 ft cable run.", catalog_id="passive_res_10k", pin_role="speed"),
            _inline("inl_d6410_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Hardware debounce & RF noise filter across GP14 and GND.", catalog_id="passive_cap_100nf", pin_role="speed"),
        ],
        "default_config": _cfg("mph", scale=2.25, offset=0.0, min_value=0.0, max_value=180.0, poll_interval_ms=2000),
        "secondary_unit": "°",
        "custom": False,
    })

    items.append({
        "id": "davis_6463_rain_collector",
        "name": "Davis 6463 AeroCone / 7852 Tipping-Bucket Rain Collector (RJ11/RJ12)",
        "manufacturer": "Davis Instruments",
        "part_number": "DAVIS-6463 / 6465 / 7852",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "Precision Davis AeroCone tipping-spoon / tipping-bucket rain gauge (0.01 in or 0.2 mm per reed switch closure) terminated in a 4-wire RJ11 modular plug.",
        "supply_voltage": "Passive Dry-Contact Reed Switch (3.3V Pull-Up)",
        "wiring_notes": "Plug into 6P6C RJ11 breakout: Red (Pin 3)→Pico GP15 (pulse_counter + 100nF debounce cap to GND), Green & Yellow (Pins 2 & 4, tied internally)→Pico GND (Pin 38). Black is unused. Set scale=0.01 for inches or 0.2 for mm!",
        "formula_description": "Rainfall (in) = Cumulative Tips × 0.01  (use scale=0.2 for mm; send 0 to reset counter)",
        "driver_hint": "davis_6463_rain_bucket",
        "purchase_url": "https://www.davisinstruments.com/products/aerocone-rain-collector-with-flat-base",
        "vendor": "Davis Instruments",
        "datasheet_url": "https://www.davisinstruments.com/products/aerocone-rain-collector-with-flat-base",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "RJ11 · 0.01 in/tip",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("rain_tip", "Rain Bucket Reed Switch (Red · pulse_counter)", "pulse_counter", 15, ALL_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("Pin 3 · Red (Reed A)", "Pico GP15 (Pin 20) + 100nF to GND", "gpio", "Momentary closure to GND on each 0.01 in (0.2 mm) bucket tip.", pin_role="rain_tip"),
            make_guide_row("Pins 2 & 4 · Grn+Yel (Reed B)", "Pico GND (Pin 38)", "ground", "Dry-contact return ground (polarity insensitive)."),
            make_guide_row("Pin 1 · Black", "Not Connected (NC)", "optional", "Unused conductor on Davis rain collectors."),
        ],
        "companion_hardware": [
            {
                "name": "RJ11 / RJ12 6P6C Modular Jack Breakout Board",
                "role": "Modular Plug Adapter",
                "required": True,
                "connection": "Connect Red to Pico GP15 and Green/Yellow to Pico GND.",
                "purchase_url": "https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board",
                "vendor": "Amazon",
            },
        ],
        "default_inline_components": [
            _inline("inl_d6463_rj11", "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)", "connector", "RJ11/RJ12", "custom", "Clean breakout for Davis 6463/7852 rain plug.", catalog_id="passive_basic_rj11_breakout", pin_role="rain_tip"),
            _inline("inl_d6463_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Suppresses mechanical reed switch bounce on each bucket tip.", catalog_id="passive_cap_100nf", pin_role="rain_tip"),
        ],
        "default_config": _cfg("in", scale=0.01, offset=0.0, min_value=0.0, max_value=50.0, poll_interval_ms=2000),
        "secondary_unit": "tips",
        "custom": False,
    })

    items.append({
        "id": "davis_6450_solar_radiation",
        "name": "Davis 6450 Solar Radiation Sensor (Pyranometer, 0–1800 W/m²)",
        "manufacturer": "Davis Instruments",
        "part_number": "DAVIS-6450",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "Silicon photodiode pyranometer for Vantage Pro2 measuring global solar irradiance (0–1800 W/m², 1.67 mV per W/m² → 0–3.0V direct Pico ADC safe).",
        "supply_voltage": "3.0V–3.3V Logic (0–3.0V Analog Out)",
        "wiring_notes": "Connect +3.3V excitation (Pin 36), AGND (Pin 33), and analog output signal to Pico GP27 (ADC1) with a 100 nF smoothing cap to AGND. Output is 1.67 mV per W/m² (scale = 600 W/m² per Volt).",
        "formula_description": "Irradiance (W/m²) = V_adc × 600.0  (1.67 mV / (W/m²), max 3.0V = 1800 W/m²)",
        "driver_hint": "davis_6450_adc",
        "purchase_url": "https://www.davisinstruments.com/products/solar-radiation-sensor",
        "vendor": "Davis Instruments",
        "datasheet_url": "https://www.davisinstruments.com/products/solar-radiation-sensor",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "0–3.0V · 1.67 mV/(W/m²)",
        "is_inline_part": False,
        "pin_requirements": [_pin_req("adc", "Solar Irradiance Output (ADC1)", "adc", 27, ADC_GPIOS)],
        "pin_guide": [
            make_guide_row("VCC (+3V)", "Pico 3V3 (Pin 36)", "power", "Low-current 3.3V supply for internal op-amp."),
            make_guide_row("GND", "Pico AGND (Pin 33)", "ground", "Quiet analog ground reference."),
            make_guide_row("SIG OUT", "Pico GP27 (Pin 32) + 100nF to AGND", "gpio", "0–3.0V linear irradiance output (×600 = W/m²).", pin_role="adc"),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_d6450_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Filters high-frequency noise on ADC1 solar input.", catalog_id="passive_cap_100nf", pin_role="adc"),
        ],
        "default_config": _cfg("W/m²", scale=600.0, offset=0.0, min_value=0.0, max_value=1800.0, poll_interval_ms=2000),
        "secondary_unit": None,
        "custom": False,
    })

    items.append({
        "id": "davis_6490_uv_sensor",
        "name": "Davis 6490 UV Index Sensor (0–16 UV Index, 0–2.4V Analog)",
        "manufacturer": "Davis Instruments",
        "part_number": "DAVIS-6490",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "Precision UV radiometer for Davis Vantage Pro2 outputting 150 mV per UV Index (0–2.4V for 0–16 UV Index — directly readable on Pico GP28 ADC2).",
        "supply_voltage": "3.0V–3.3V Logic (0–2.4V Analog Out)",
        "wiring_notes": "Connect +3.3V supply (Pin 36), AGND (Pin 33), and UV analog signal to Pico GP28 (ADC2) with a 100 nF smoothing cap to AGND (scale = 6.667 UV Index per Volt).",
        "formula_description": "UV Index = V_adc × 6.667  (150 mV per UV Index, 0–16 range)",
        "driver_hint": "davis_6490_adc",
        "purchase_url": "https://www.davisinstruments.com/products/uv-sensor",
        "vendor": "Davis Instruments",
        "datasheet_url": "https://www.davisinstruments.com/products/uv-sensor",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "0–2.4V · 150 mV/UVI",
        "is_inline_part": False,
        "pin_requirements": [_pin_req("adc", "UV Analog Output (ADC2)", "adc", 28, ADC_GPIOS)],
        "pin_guide": [
            make_guide_row("VCC (+3V)", "Pico 3V3 (Pin 36)", "power", "3.3V supply for internal UV photodiode amplifier."),
            make_guide_row("GND", "Pico AGND (Pin 33)", "ground", "Quiet analog ground reference."),
            make_guide_row("UV OUT", "Pico GP28 (Pin 34) + 100nF to AGND", "gpio", "0–2.4V output (150 mV / UV Index → ×6.667).", pin_role="adc"),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_d6490_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Smooths UV ADC reading on GP28.", catalog_id="passive_cap_100nf", pin_role="adc"),
        ],
        "default_config": _cfg("UVI", scale=6.667, offset=0.0, min_value=0.0, max_value=16.0, poll_interval_ms=2000),
        "secondary_unit": None,
        "custom": False,
    })

    items.append({
        "id": "davis_7345_sht31_temp_hum",
        "name": "Davis 7345 / SHT31 Radiation-Shield Temp & Humidity Assembly (I2C)",
        "manufacturer": "Davis Instruments / Sensirion",
        "part_number": "DAVIS-7345.166 / SHT31",
        "category": CAT_WEATHER,
        "kind": "temperature_sensor",
        "description": "Sensirion SHT31 digital temperature & relative humidity probe used inside modern Davis Vantage Pro2 radiation shields (native Pico I2C 0x44 driver).",
        "supply_voltage": "3.3V I2C Logic",
        "wiring_notes": "Wire VCC→Pico 3V3 (Pin 36), GND→Pin 38, SDA→GP4 (Pin 6), SCL→GP5 (Pin 7) with 4.7 kΩ pull-ups to 3V3 for longer cable runs. Supported natively via drivers.read_sht3x (0x44).",
        "formula_description": "Native SHT31 I2C (0x44) · Temp °F = (°C × 1.8) + 32 + %RH secondary",
        "driver_hint": "sht31",
        "purchase_url": "https://www.davisinstruments.com/products/temperature-humidity-sensor-for-vantage-pro2",
        "vendor": "Davis Instruments",
        "datasheet_url": "https://www.davisinstruments.com/products/temperature-humidity-sensor-for-vantage-pro2",
        "image_url": None,
        "i2c_addresses": ["0x44", "0x45"],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "I2C 0x44 · ±0.2°C",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("sda", "I2C SDA", "i2c_sda", 4, I2C_SDA_GPIOS),
            _pin_req("scl", "I2C SCL", "i2c_scl", 5, I2C_SCL_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("VCC", "Pico 3V3 (Pin 36)", "power", "3.3V logic power."),
            make_guide_row("GND", "Pico GND (Pin 38)", "ground", "Common ground."),
            make_guide_row("SDA", "Pico GP4 (Pin 6) + 4.7kΩ PU", "gpio", "I2C data line (0x44).", pin_role="sda"),
            make_guide_row("SCL", "Pico GP5 (Pin 7) + 4.7kΩ PU", "gpio", "I2C clock line.", pin_role="scl"),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_dsht_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "I2C SDA/SCL pull-ups to 3V3.", catalog_id="passive_res_4_7k", pin_role="sda", quantity=2),
        ],
        "default_config": _cfg("°F", scale=1.8, offset=32.0, min_value=-40.0, max_value=140.0, poll_interval_ms=2000),
        "secondary_unit": "%RH",
        "custom": False,
    })

    items.append({
        "id": "davis_weatherlink_console_uart",
        "name": "Davis Vantage Pro2 / Vue Console WeatherLink Serial Expansion (UART)",
        "manufacturer": "Davis Instruments",
        "part_number": "DAVIS-6510SER-TTL",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "Direct 3.3V TTL UART connection to the Davis Vantage Pro2 / Envoy console back-bay 20-pin WeatherLink expansion connector (19200 8N1 LOOP/LOOP2 protocol — zero proprietary logger needed!).",
        "supply_voltage": "3.3V TTL UART (Console Expansion Header)",
        "wiring_notes": "Console rear expansion connector: Console TX (Pin 16)→Pico GP1 (UART0 RX), Console RX (Pin 14)→Pico GP0 (UART0 TX), Console GND (Pin 18)→Pico GND (Pin 38). Wake console with '\\n' and query 'LOOP 1\\n' at 19200 8N1.",
        "formula_description": "Davis Serial LOOP/LOOP2 Protocol · 19200 baud 8N1 TTL UART",
        "driver_hint": "uart_davis_loop",
        "purchase_url": "https://www.weewx.com/docs/hardware.htm#vantage_notes",
        "vendor": "WeeWX / Davis",
        "datasheet_url": "https://www.davisinstruments.com/support/weather/download/VantageSerialProtocolDocs_v261.pdf",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "19200 8N1 TTL UART",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("tx", "Pico UART0 TX → Console RX (Pin 14)", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("rx", "Pico UART0 RX ← Console TX (Pin 16)", "uart_rx", 1, UART_RX_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("Console Pin 14 (RX)", "Pico GP0 (Pin 1)", "gpio", "Pico UART0 TX sends wakeup/LOOP commands to Davis console.", pin_role="tx"),
            make_guide_row("Console Pin 16 (TX)", "Pico GP1 (Pin 2)", "gpio", "Pico UART0 RX receives 99-byte LOOP packets at 19200 8N1.", pin_role="rx"),
            make_guide_row("Console Pin 18 (GND)", "Pico GND (Pin 38)", "ground", "Common 3.3V logic ground."),
        ],
        "companion_hardware": [],
        "default_inline_components": [],
        "default_config": _cfg("°F", scale=1.0, offset=0.0, min_value=-40.0, max_value=140.0, poll_interval_ms=5000),
        "secondary_unit": None,
        "custom": False,
    })

    # ---- OTHER POPULAR RJ11 & RJ45 WEATHER KITS ----
    items.append({
        "id": "sparkfun_weather_meters_rj11",
        "name": "SparkFun / Argent Data Weather Meters Kit (Wind, Vane & Rain — RJ11)",
        "manufacturer": "SparkFun / Argent Data",
        "part_number": "SEN-15901",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "Popular maker weather station kit with RJ11 anemometer (1 Hz = 1.492 mph), 16-position resistor-network wind vane (10 kΩ divider on ADC), and RJ11 tipping-bucket rain gauge (0.011 in/tip).",
        "supply_voltage": "3.3V Passive Sensors (2× RJ11 Jacks)",
        "wiring_notes": "Wind RJ11 (6P4C): Pins 2/3 (Red/Green) = Wind Speed reed (GP14 pulse_counter + 100nF), Pins 1/4 (Black/Yellow) = Wind Vane resistor ladder → GP26 ADC0 with 10 kΩ upper divider resistor to 3V3. Rain RJ11: center two pins → GP15 pulse_counter + GND.",
        "formula_description": "Wind Speed: 1 Hz = 1.492 mph | Vane: 16-point lookup table (10 kΩ divider) | Rain: 0.011 in/tip",
        "driver_hint": "anemometer_pulse_counter",
        "purchase_url": "https://www.sparkfun.com/products/15901",
        "vendor": "SparkFun",
        "datasheet_url": "https://cdn.sparkfun.com/assets/d/1/e/0/6/DS-15901-Weather_Meter.pdf",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "2× RJ11 · 1.492 mph/Hz",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("speed", "Anemometer Speed (RJ11 · pulse_counter)", "pulse_counter", 14, ALL_GPIOS),
            _pin_req("vane", "Wind Vane Ladder (RJ11 · ADC0)", "adc", 26, ADC_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("3V3 Divider Top", "Pico 3V3 (Pin 36) via 10 kΩ", "power", "Upper 10 kΩ divider resistor feeding the 16-position wind vane reed array."),
            make_guide_row("RJ11 Common GND", "Pico AGND (Pin 33)", "ground", "Shared ground for anemometer & wind vane."),
            make_guide_row("RJ11 Pins 2/3 (Speed)", "Pico GP14 (Pin 19) + 100nF", "gpio", "1 closure/sec = 1.492 mph (native pulse_counter).", pin_role="speed"),
            make_guide_row("RJ11 Pins 1/4 (Vane)", "Pico GP26 (Pin 31)", "gpio", "Analog voltage maps cleanly to 16 compass points.", pin_role="vane"),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_sfwx_rj11", "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)", "connector", "RJ11", "custom", "Breakout for SparkFun Weather Meter RJ11 cables.", catalog_id="passive_basic_rj11_breakout", pin_role="speed"),
            _inline("inl_sfwx_r10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_up", "Upper divider resistor (3V3 → GP26) for wind vane resistor ladder.", catalog_id="passive_res_10k", pin_role="vane"),
            _inline("inl_sfwx_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Debounces anemometer reed pulses on GP14.", catalog_id="passive_cap_100nf", pin_role="speed"),
        ],
        "default_config": _cfg("mph", scale=1.492, offset=0.0, min_value=0.0, max_value=140.0, poll_interval_ms=2000),
        "secondary_unit": "°",
        "custom": False,
    })

    items.append({
        "id": "fine_offset_misol_anemometer_rj11",
        "name": "Fine Offset / Misol / Ecowitt WH-SP-WS01 Wired Anemometer & Rain Kit (RJ11)",
        "manufacturer": "Fine Offset / Misol / Ecowitt",
        "part_number": "WH-SP-WS01 / WH-SP-WD / WH-SP-RG",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "Widely available Fine Offset / Ambient Weather / Misol replacement RJ11 wired wind speed (1 Hz = 1.492 mph), wind direction, and tipping-bucket rain sensors.",
        "supply_voltage": "3.3V Passive Sensors (RJ11)",
        "wiring_notes": "Connect RJ11 via 6P6C breakout: Wind Speed reed → GP14 (pulse_counter + 100nF to GND), Wind Vane → GP26 (ADC0 + 10kΩ pull-up to 3V3), shared return → AGND (Pin 33).",
        "formula_description": "Wind Speed: 1 Hz = 1.492 mph (2.4 km/h) | Rain: 0.3 mm/tip",
        "driver_hint": "anemometer_pulse_counter",
        "purchase_url": "https://www.amazon.com/s?k=Misol+WH-SP-WS01+anemometer+RJ11",
        "vendor": "Amazon",
        "datasheet_url": None,
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "RJ11 · 1.492 mph/Hz",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("speed", "Anemometer Reed (RJ11 · pulse_counter)", "pulse_counter", 14, ALL_GPIOS),
            _pin_req("vane", "Wind Direction Ladder (RJ11 · ADC0)", "adc", 26, ADC_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("3V3 Pull-Up", "Pico 3V3 (Pin 36) via 10 kΩ", "power", "Upper divider resistor for wind vane."),
            make_guide_row("RJ11 GND", "Pico AGND (Pin 33)", "ground", "Shared ground."),
            make_guide_row("RJ11 Speed", "Pico GP14 (Pin 19) + 100nF", "gpio", "1 Hz = 1.492 mph (native pulse_counter).", pin_role="speed"),
            make_guide_row("RJ11 Vane", "Pico GP26 (Pin 31)", "gpio", "16-point compass voltage divider.", pin_role="vane"),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_misol_rj11", "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)", "connector", "RJ11", "custom", "Clean breakout for Misol/Fine Offset RJ11 plugs.", catalog_id="passive_basic_rj11_breakout", pin_role="speed"),
            _inline("inl_misol_r10k", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_up", "Upper 10 kΩ divider resistor for wind vane.", catalog_id="passive_res_10k", pin_role="vane"),
            _inline("inl_misol_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Hardware reed debounce on GP14.", catalog_id="passive_cap_100nf", pin_role="speed"),
        ],
        "default_config": _cfg("mph", scale=1.492, offset=0.0, min_value=0.0, max_value=140.0, poll_interval_ms=2000),
        "secondary_unit": "°",
        "custom": False,
    })

    items.append({
        "id": "rs485_7in1_weather_station_rj45",
        "name": "7-in-1 Industrial RS-485 Modbus Weather Station (Ultrasonic Wind, Temp, Hum, Rain, Lux — RJ45)",
        "manufacturer": "Renke / Seeed SenseCAP / CWT",
        "part_number": "RS-QXZ-N01 / CWT-7IN1-RS485",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "All-in-one industrial outdoor weather station communicating over RS-485 Modbus RTU (9600 8N1, Slave ID 1, FC03 holding registers) via Cat5/RJ45 or waterproof 4-pin aviation cable.",
        "supply_voltage": "12V–24V External Sensor Power + 3.3V SP3485 Logic",
        "wiring_notes": "Power the weather station externally from 12V–24V DC (NEVER feed 12V/24V to Pico!). Connect RS-485 A+ and B- through a 3.3V SP3485 transceiver (+ 120 Ω termination resistor across A/B) into Pico UART0 GP0 (TX), GP1 (RX), GP2 (DE/RE).",
        "formula_description": "Native Modbus RTU (9600 8N1, ID 1, FC03) — reads Wind, Temp, Humidity, Pressure & Lux registers",
        "driver_hint": "modbus_rtu",
        "purchase_url": "https://www.amazon.com/s?k=RS485+Modbus+7+in+1+weather+station",
        "vendor": "Amazon",
        "datasheet_url": None,
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "RS-485 Modbus · RJ45",
        "is_inline_part": False,
        "pin_requirements": _rs485_pin_reqs(),
        "pin_guide": _rs485_pin_guide(
            "7-in-1 Weather Station",
            "9600 8N1 (Slave ID 1, FC03)",
            "RJ45 Pin 4 (Blue)=A+, Pin 5 (Blue/Wht)=B-, Pin 7/8=GND (verify cable color chart: Yellow=A+, Blue=B- on bare leads).",
            "Power sensor V+ (Brown) from external 12V–24V PSU; keep 12V completely off Pico pins!",
        ),
        "companion_hardware": [
            {
                "name": "External 12V DC Weatherproof Power Supply (for Sensor Head)",
                "role": "Sensor Power Supply",
                "required": True,
                "connection": "Feeds 12V DC to the weather station power leads (share GND with SP3485).",
                "purchase_url": "https://www.adafruit.com/product/798",
                "vendor": "Adafruit",
            },
        ],
        "default_inline_components": _rs485_standard_inline("wx7"),
        "default_config": _cfg("raw", scale=0.1, offset=0.0, min_value=0.0, max_value=200.0, poll_interval_ms=3000),
        "secondary_unit": None,
        "custom": False,
    })

    items.append({
        "id": "rs485_soil_npk_ec_probe_rj45",
        "name": "Industrial RS-485 Modbus 7-in-1 Soil Probe (Moisture, Temp, EC, pH, N-P-K — RJ45)",
        "manufacturer": "CWT / JXCT / DFRobot",
        "part_number": "CWT-SOIL-THC-S-NPK",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "IP68 stainless-steel 5-prong soil probe reading moisture (%), temperature (°C), conductivity (µS/cm), pH, and NPK over RS-485 Modbus RTU (4800/9600 8N1, Slave ID 1).",
        "supply_voltage": "5V–30V External Probe Power + 3.3V SP3485 Logic",
        "wiring_notes": "Power probe Brown (+5V–24V) & Black (GND) externally; wire Yellow (RS-485 A+) and Blue (RS-485 B-) via RJ45 breakout + SP3485 (3.3V) + 120 Ω termination into Pico GP0 (TX), GP1 (RX), GP2 (DE/RE).",
        "formula_description": "Native Modbus RTU (4800/9600 8N1, ID 1, FC03 Reg 0x0000: Moisture ×0.1%, Reg 0x0001: Temp ×0.1°C)",
        "driver_hint": "modbus_rtu",
        "purchase_url": "https://www.amazon.com/s?k=RS485+Modbus+soil+moisture+NPK+sensor",
        "vendor": "Amazon",
        "datasheet_url": None,
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "RS-485 Modbus · IP68",
        "is_inline_part": False,
        "pin_requirements": _rs485_pin_reqs(),
        "pin_guide": _rs485_pin_guide(
            "RS-485 Soil Probe",
            "4800 or 9600 8N1 (ID 1, FC03)",
            "Yellow=RS-485 A (D+), Blue=RS-485 B (D-), Black=GND (often adapted onto Cat5/RJ45 Pins 4/5/8 for field runs).",
            "Power Brown lead from 5V–12V external supply.",
        ),
        "companion_hardware": [],
        "default_inline_components": _rs485_standard_inline("soil"),
        "default_config": _cfg("%", scale=0.1, offset=0.0, min_value=0.0, max_value=100.0, poll_interval_ms=3000),
        "secondary_unit": "°C",
        "custom": False,
    })

    items.append({
        "id": "sdi12_weather_soil_bus",
        "name": "SDI-12 v1.4 Meteorological & Soil Probe Bus (Campbell / Meter / Teros — 3-Wire / RJ45)",
        "manufacturer": "SDI-12 Support Group",
        "part_number": "SDI-12-V1.4-BUS",
        "category": CAT_WEATHER,
        "kind": "analog_sensor",
        "description": "Half-duplex 1200 baud 7E1 inverted-logic SDI-12 instrumentation bus used by scientific soil, water-level, and weather sensors (Meter TEROS, Campbell Scientific, Decagon, Acclima).",
        "supply_voltage": "12V External Sensor Supply + 5V Bidirectional Logic (Use BSS138 Shifter!)",
        "wiring_notes": "⚠️ SDI-12 uses 5V bidirectional data + 12V sensor power! Keep 12V strictly on the sensor V+ lead, and bridge the 5V SDI-12 data wire to Pico GP4/GP5 through a BSS138 3.3V↔5V bidirectional level shifter.",
        "formula_description": "SDI-12 v1.4 · 1200 baud 7E1 inverted half-duplex (?I!, 0M!, 0D0!)",
        "driver_hint": "sdi12_uart",
        "purchase_url": "https://www.sdi-12.org/",
        "vendor": "SDI-12 Standard",
        "datasheet_url": "https://www.sdi-12.org/current_specification/SDI-12_version-1_4-Jan-30-2021.pdf",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "1200 7E1 · 5V Data + 12V Pwr",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("tx", "SDI-12 TX (via BSS138 3.3V↔5V)", "uart_tx", 4, UART_TX_GPIOS),
            _pin_req("rx", "SDI-12 RX (via BSS138 3.3V↔5V)", "uart_rx", 5, UART_RX_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("BSS138 LV", "Pico 3V3 (Pin 36)", "power", "3.3V Pico side of bidirectional level shifter."),
            make_guide_row("BSS138 HV", "Pico VBUS 5V (Pin 40)", "power", "5V SDI-12 data reference side."),
            make_guide_row("GND", "Pico GND (Pin 38)", "ground", "Shared ground between Pico, BSS138, 12V PSU, and SDI-12 sensor."),
            make_guide_row("SDI-12 TX", "Pico GP4 (Pin 6) via BSS138", "gpio", "1200 baud 7E1 half-duplex command line.", pin_role="tx"),
            make_guide_row("SDI-12 RX", "Pico GP5 (Pin 7) via BSS138", "gpio", "Shared with TX via 1 kΩ resistor on single-wire SDI-12 bus.", pin_role="rx"),
            make_guide_row("Sensor +12V", "External 12V DC Supply ONLY!", "external", "Never wire 12V sensor power to any Pico pin."),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_sdi_lvl", "4-Channel I2C-Safe Bidirectional Logic Level Converter (BSS138)", "level_shifter", "3.3V ↔ 5V", "level_shift", "Translates 5V SDI-12 bus safely to 3.3V Pico UART.", catalog_id="passive_basic_bss138_4ch", pin_role="tx"),
            _inline("inl_sdi_r1k", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Combines Pico TX and RX safely onto half-duplex single-wire SDI-12 data line.", catalog_id="passive_res_1k", pin_role="tx"),
        ],
        "default_config": _cfg("raw", scale=1.0, offset=0.0, min_value=0.0, max_value=100.0, poll_interval_ms=5000),
        "secondary_unit": None,
        "custom": False,
    })

    # ---- STANDARD RJ45 DATA-BUS ADAPTERS & POPULAR RJ45 SOLAR / METER / LIGHTING DEVICES ----
    items.append({
        "id": "rj45_rs485_modbus_generic",
        "name": "RS-485 / Modbus RTU over RJ45 Universal Gateway (SP3485 + 120 Ω)",
        "manufacturer": "TIA/EIA-485 / Modbus",
        "part_number": "RS485-RJ45-SP3485",
        "category": CAT_MODBUS_RJ45,
        "kind": "analog_sensor",
        "description": "Universal Raspberry Pi Pico RS-485 / Modbus RTU interface over Cat5/Cat6 RJ45 using a native 3.3V SP3485/MAX3485 transceiver and 120 Ω differential bus termination (runs up to 1,200 m!).",
        "supply_voltage": "3.3V Logic (SP3485 Native 3.3V)",
        "wiring_notes": "Wire SP3485 DI→GP0 (UART0 TX), RO→GP1 (UART0 RX), DE+RE→GP2, VCC→3V3, GND→GND. Connect SP3485 A (D+) & B (D-) + 120 Ω termination across RJ45 Pin 4 (Blue) & Pin 5 (Blue/White) (verify vendor RJ45 pinout!).",
        "formula_description": "Native MicroPython Modbus RTU Master (FC03/FC04, CRC-16, 9600 8N1 default)",
        "driver_hint": "modbus_rtu",
        "purchase_url": "https://www.sparkfun.com/products/10124",
        "vendor": "SparkFun",
        "datasheet_url": None,
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "breakout",
        "electrical_value": "RS-485 · 120 Ω · RJ45",
        "is_inline_part": False,
        "pin_requirements": _rs485_pin_reqs(),
        "pin_guide": _rs485_pin_guide("Target RS-485 Device", "9600 8N1 (Modbus RTU)"),
        "companion_hardware": [],
        "default_inline_components": _rs485_standard_inline("gen485"),
        "default_config": _cfg("raw", scale=1.0, offset=0.0, min_value=0.0, max_value=65535.0, poll_interval_ms=2000),
        "secondary_unit": None,
        "custom": False,
    })

    items.append({
        "id": "rj45_qwiicbus_diff_i2c",
        "name": "Differential I2C over Cat5/Cat6 RJ45 Extender (SparkFun QwiicBus PCA9615 — 100 ft)",
        "manufacturer": "SparkFun / NXP",
        "part_number": "COM-16988 / PCA9615",
        "category": CAT_MODBUS_RJ45,
        "kind": "analog_sensor",
        "description": "Converts standard single-ended Pico I2C (SDA/SCL) into balanced differential pairs over a standard Ethernet Cat5e/Cat6 RJ45 patch cable for reliable I2C sensor runs up to 100 feet!",
        "supply_voltage": "3.3V Logic (VDDA/VDDB)",
        "wiring_notes": "Connect Pico 3V3→VCC, GND→GND, GP4→SDA, GP5→SCL on the local PCA9615 QwiicBus Endpoint, run a straight-through Cat5e/Cat6 RJ45 cable up to 100 ft to a second PCA9615 Endpoint, and plug your remote I2C sensors (BME280/SHT31/etc.) in cleanly.",
        "formula_description": "Transparent Differential I2C Bridge (Up to 100 ft over Cat5e/Cat6 RJ45)",
        "driver_hint": "i2c_diff_bridge",
        "purchase_url": "https://www.sparkfun.com/products/16988",
        "vendor": "SparkFun",
        "datasheet_url": "https://cdn.sparkfun.com/assets/d/a/a/9/3/PCA9615.pdf",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "breakout",
        "electrical_value": "Diff-I2C · 100 ft RJ45",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("sda", "Local I2C SDA → PCA9615", "i2c_sda", 4, I2C_SDA_GPIOS),
            _pin_req("scl", "Local I2C SCL → PCA9615", "i2c_scl", 5, I2C_SCL_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("PCA9615 3V3", "Pico 3V3 (Pin 36)", "power", "3.3V supply to local QwiicBus endpoint."),
            make_guide_row("PCA9615 GND", "Pico GND (Pin 38)", "ground", "Common ground."),
            make_guide_row("PCA9615 SDA", "Pico GP4 (Pin 6)", "gpio", "Local I2C data input.", pin_role="sda"),
            make_guide_row("PCA9615 SCL", "Pico GP5 (Pin 7)", "gpio", "Local I2C clock input.", pin_role="scl"),
            make_guide_row("RJ45 Cat5/Cat6 Jack", "Remote PCA9615 Endpoint (up to 100 ft)", "external", "Pins 1/2=DSDA±, Pins 3/6=DSCL±, Pins 4/5=V+, Pins 7/8=GND — NEVER plug into an Ethernet switch!"),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_qb_pca", "SparkFun QwiicBus PCA9615 Differential I2C-over-RJ45 Endpoint", "ic", "PCA9615", "level_shift", "Converts Pico I2C to differential RJ45 twisted pairs (requires 2 endpoints: local + remote).", catalog_id="passive_basic_pca9615_qwiicbus", pin_role="sda", quantity=2),
        ],
        "default_config": _cfg("state", scale=1.0, offset=0.0, min_value=0.0, max_value=1.0, poll_interval_ms=2000),
        "secondary_unit": None,
        "custom": False,
    })

    items.append({
        "id": "rj45_onewire_network",
        "name": "1-Wire Sensor Network over RJ45 (Maxim / Hobby Boards Standard — DS18B20)",
        "manufacturer": "Maxim / Analog Devices",
        "part_number": "1WIRE-RJ45-MAXIM",
        "category": CAT_MODBUS_RJ45,
        "kind": "temperature_sensor",
        "description": "Industry-standard Maxim/Dallas 1-Wire over Cat5/RJ45 structured wiring for multi-drop DS18B20 temperature probes and legacy 1-Wire weather stations (Pin 4=DQ Data, Pin 5=DQ Return/GND, Pin 7/8=Power).",
        "supply_voltage": "3.3V Logic (4.7 kΩ Pull-Up)",
        "wiring_notes": "Wire Pico GP6 (onewire) → RJ45 Pin 4 (Blue, DQ) with a 4.7 kΩ pull-up to 3V3 (Pin 36); Pico GND (Pin 38) → RJ45 Pin 5 (Blue/White) & Pin 8; Pico 3V3 → RJ45 Pin 7 for powered sensors.",
        "formula_description": "Native 1-Wire DS18B20 over RJ45 · °F = (°C × 1.8) + 32",
        "driver_hint": "ds18b20",
        "purchase_url": "https://www.adafruit.com/product/381",
        "vendor": "Adafruit",
        "datasheet_url": "https://www.analog.com/en/resources/technical-articles/guidelines-for-reliable-long-line-1wire-networks.html",
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "1-Wire · RJ45 Pin 4/5",
        "is_inline_part": False,
        "pin_requirements": [_pin_req("data", "1-Wire DQ (RJ45 Pin 4)", "onewire", 6, ALL_GPIOS)],
        "pin_guide": [
            make_guide_row("RJ45 Pin 7 (Brn/Wht)", "Pico 3V3 (Pin 36)", "power", "3.3V supply for powered 1-Wire probes."),
            make_guide_row("RJ45 Pins 5 & 8 (GND)", "Pico GND (Pin 38)", "ground", "Twisted-pair data return (Pin 5) & power return (Pin 8)."),
            make_guide_row("RJ45 Pin 4 (Blue · DQ)", "Pico GP6 (Pin 9) + 4.7kΩ PU to 3V3", "gpio", "1-Wire bidirectional data line (use 2.2 kΩ for very long Cat5 runs).", pin_role="data"),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_1wrj_rj45", "RJ45 8P8C Modular Jack Breakout Board (8-Pin Screw/Header)", "connector", "RJ45 8P8C", "custom", "Standard Maxim 1-Wire RJ45 breakout (Pin 4=DQ, Pin 5=GND).", catalog_id="passive_basic_rj45_breakout", pin_role="data"),
            _inline("inl_1wrj_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "Mandatory 1-Wire open-drain pull-up between DQ (Pin 4) and 3V3.", catalog_id="passive_res_4_7k", pin_role="data"),
        ],
        "default_config": _cfg("°F", scale=1.8, offset=32.0, min_value=-40.0, max_value=185.0, poll_interval_ms=2000),
        "secondary_unit": None,
        "custom": False,
    })

    items.append({
        "id": "rj45_dmx512_lighting",
        "name": "DMX512-A Stage & Architectural Lighting over RJ45 (ANSI E1.27-2 — SP3485)",
        "manufacturer": "ESTA / PLASA",
        "part_number": "ANSI-E1.27-2-DMX512",
        "category": CAT_MODBUS_RJ45,
        "kind": "pwm_output",
        "description": "Official ANSI E1.27-2 DMX512-over-Cat5 RJ45 pinout (250 kbps 8N2 RS-485) for controlling stage dimmers, LED pars, fog machines, and architectural lighting from a Pico + SP3485 transceiver.",
        "supply_voltage": "3.3V Logic (SP3485 Differential Output)",
        "wiring_notes": "Wire SP3485 DI→GP0 (UART0 TX), DE+RE→3V3 (TX-only) or GP2, VCC→3V3, GND→GND. ANSI E1.27-2 RJ45 pinout: Pin 1 (Orange/Wht)=Data 1+ (A), Pin 2 (Orange)=Data 1- (B), Pins 7 & 8 (Brown pair)=Common GND (+ 120 Ω terminator at end of daisy chain).",
        "formula_description": "DMX512-A (250,000 baud 8N2, 88 µs BREAK + 512 channels, ANSI E1.27-2 RJ45)",
        "driver_hint": "dmx512_uart",
        "purchase_url": "https://www.sparkfun.com/products/10124",
        "vendor": "SparkFun",
        "datasheet_url": None,
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "250 kbps · ANSI E1.27-2",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("tx", "DMX512 UART0 TX → SP3485 DI", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("de_re", "RS-485 TX Enable (DE/RE)", "digital_out", 2, ALL_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("SP3485 VCC", "Pico 3V3 (Pin 36)", "power", "3.3V supply."),
            make_guide_row("SP3485 GND", "Pico GND (Pin 38) → RJ45 Pins 7/8", "ground", "ANSI E1.27-2 DMX Common / Shield on RJ45 Pins 7 & 8."),
            make_guide_row("SP3485 DI", "Pico GP0 (Pin 1)", "gpio", "250 kbps 8N2 DMX512 transmit line.", pin_role="tx"),
            make_guide_row("SP3485 DE/RE", "Pico GP2 (Pin 4) or Tie 3V3", "gpio", "Drive HIGH to transmit DMX512 frames.", pin_role="de_re"),
            make_guide_row("RJ45 Pin 1 / Pin 2", "DMX Data 1+ (A) / Data 1- (B) + 120 Ω", "external", "ANSI E1.27-2 Orange/White = Data 1+, Orange = Data 1- (terminate last fixture with 120 Ω)."),
        ],
        "companion_hardware": [],
        "default_inline_components": _rs485_standard_inline("dmx"),
        "default_config": _cfg("%", scale=1.0, offset=0.0, min_value=0.0, max_value=100.0, poll_interval_ms=1000),
        "secondary_unit": None,
        "custom": False,
    })

    items.append({
        "id": "rj45_can_bus_cia303",
        "name": "CAN Bus over RJ45 (CiA 303-1 — Solar BMS / Industrial / Automotive via MCP2515)",
        "manufacturer": "CiA / Microchip",
        "part_number": "CIA-303-1-MCP2515",
        "category": CAT_MODBUS_RJ45,
        "kind": "analog_sensor",
        "description": "Industrial CANopen / Solar BMS (Pylontech, Victron VE.Can, BYD, SMA) CAN-over-RJ45 interface using an MCP2515 SPI CAN controller + 3.3V SN65HVD230 transceiver and 120 Ω termination.",
        "supply_voltage": "3.3V Logic (SN65HVD230 or 3.3V-modded MCP2515)",
        "wiring_notes": "Wire MCP2515 SPI to Pico GP18 (SCK), GP19 (MOSI), GP16 (MISO), GP17 (CS). CiA 303-1 RJ45 pinout: Pin 1=CAN_H, Pin 2=CAN_L, Pin 3/7=CAN_GND (Note: Victron/Pylontech BMS CAN often uses Pin 4=CAN_H, Pin 5=CAN_L, Pin 2/6=GND — always verify device manual!).",
        "formula_description": "CAN 2.0B (250 kbps / 500 kbps) · CiA 303-1 / Victron / Pylontech BMS RJ45",
        "driver_hint": "mcp2515_spi",
        "purchase_url": "https://www.amazon.com/s?k=MCP2515+CAN+bus+module+3.3V",
        "vendor": "Amazon",
        "datasheet_url": None,
        "image_url": None,
        "i2c_addresses": [],
        "source": "Curated",
        "verification": "verified",
        "form_factor": "module",
        "electrical_value": "CAN 2.0B · 120 Ω · RJ45",
        "is_inline_part": False,
        "pin_requirements": [
            _pin_req("sck", "SPI0 SCK", "digital_out", 18, SPI_SCK_GPIOS),
            _pin_req("mosi", "SPI0 TX (MOSI)", "digital_out", 19, SPI_TX_GPIOS),
            _pin_req("miso", "SPI0 RX (MISO)", "digital_in", 16, SPI_RX_GPIOS),
            _pin_req("cs", "SPI Chip Select (CS)", "digital_out", 17, ALL_GPIOS),
        ],
        "pin_guide": [
            make_guide_row("VCC", "Pico 3V3 (Pin 36)", "power", "Use a 3.3V transceiver (SN65HVD230 / TJA1051T/3) or level-shift 5V TJA1050 SO/INT!"),
            make_guide_row("GND", "Pico GND (Pin 38)", "ground", "Shared ground."),
            make_guide_row("SCK", "Pico GP18 (Pin 24)", "gpio", "SPI0 Clock.", pin_role="sck"),
            make_guide_row("SI (MOSI)", "Pico GP19 (Pin 25)", "gpio", "SPI0 MOSI.", pin_role="mosi"),
            make_guide_row("SO (MISO)", "Pico GP16 (Pin 21)", "gpio", "SPI0 MISO.", pin_role="miso"),
            make_guide_row("CS", "Pico GP17 (Pin 22)", "gpio", "SPI0 Chip Select.", pin_role="cs"),
            make_guide_row("RJ45 CAN_H / CAN_L", "Bus Differential Pair + 120 Ω", "external", "CiA 303-1: Pin 1=CAN_H, Pin 2=CAN_L, Pin 3/7=GND. Victron/Pylontech BMS: Pin 4=CAN_H, Pin 5=CAN_L."),
        ],
        "companion_hardware": [],
        "default_inline_components": [
            _inline("inl_can_mcp", "MCP2515 SPI CAN Bus Controller + TJA1050 / SN65HVD230 Transceiver", "transceiver", "MCP2515", "level_shift", "SPI-to-CAN controller bridging Pico SPI0 to differential CAN_H / CAN_L.", catalog_id="passive_basic_mcp2515_can", pin_role="cs"),
            _inline("inl_can_120", "120 Ω 1/4W 1% Metal Film Resistor", "resistor", "120 Ω", "inline_series", "120 Ω CAN bus termination resistor across CAN_H and CAN_L.", catalog_id="passive_res_120_ohm", pin_role="cs"),
            _inline("inl_can_rj45", "RJ45 8P8C Modular Jack Breakout Board (8-Pin Screw/Header)", "connector", "RJ45 8P8C", "custom", "Clean RJ45 breakout for CANopen / Solar BMS cables.", catalog_id="passive_basic_rj45_breakout", pin_role="cs"),
        ],
        "default_config": _cfg("raw", scale=1.0, offset=0.0, min_value=0.0, max_value=100.0, poll_interval_ms=2000),
        "secondary_unit": None,
        "custom": False,
    })

    # Popular Verified RJ45 Solar / BMS / Smart Energy Meter Devices
    rj45_flagships = [
        (
            "eastron_sdm630_sdm120_rj45",
            "Eastron SDM120 / SDM630 RS-485 Modbus Smart Energy Meter",
            "Eastron",
            "SDM630-MODBUS-V2",
            "DIN-rail single/three-phase bidirectional kWh, Voltage, Current, Power Factor & Watts meter over RS-485 Modbus RTU (9600 8N1, ID 1, FC04 input registers).",
            "9600 8N1 (Slave ID 1, FC04 Input Regs: 0x0000=V, 0x0006=A, 0x000C=W)",
            "Terminals A (+) and B (-) wired over twisted-pair Cat5/RJ45 (Pins 4/5) + 120 Ω termination into SP3485.",
            "⚡ DIN-rail mains meter: keep RS-485 low-voltage terminals cleanly separated from 120V/240VAC mains terminals!",
            "W",
            "https://www.eastroneurope.com/",
        ),
        (
            "renogy_rover_rj45_rs485",
            "Renogy Rover / Wanderer MPPT Solar Charge Controller (RJ45 RS-485 Modbus)",
            "Renogy",
            "RNG-CTRL-RVR20/40",
            "Popular off-grid MPPT solar charge controller with dedicated RJ45 RS-485 Modbus RTU port (9600 8N1, ID 1) reporting Battery SOC %, Battery V, PV Watts, and Load state.",
            "9600 8N1 (Slave ID 1, FC03 Reg 0x0100=SOC%, 0x0101=Batt V×0.1, 0x0107=PV W)",
            "Renogy RJ45 RS-485 Pinout: Pin 1 & 2 = B- (TX/D-), Pin 3 & 4 = A+ (RX/D+), Pin 5 & 6 = GND. ⚠️ Pins 7 & 8 carry +12V — DO NOT CONNECT TO PICO!",
            "⚡ Renogy RJ45 Pins 7 & 8 output +12V! Leave Pins 7 & 8 completely disconnected from Pico 3.3V pins.",
            "W",
            "https://www.renogy.com/",
        ),
        (
            "epever_tracer_rj45_rs485",
            "EPEVER Tracer AN / BN / XTRA MPPT Solar Charge Controller (RJ45 RS-485 Modbus)",
            "EPEVER",
            "TRACER-4210AN",
            "MPPT solar charge controller exposing full PV voltage/current/power, battery SOC, and load control via RJ45 RS-485 Modbus RTU (115200 8N1, ID 1).",
            "115200 8N1 (Slave ID 1, FC04 Reg 0x3100=PV V, 0x3104=Batt V, 0x311A=SOC%)",
            "EPEVER RJ45 RS-485 Pinout: Pin 3 & 4 = B- (D-), Pin 5 & 6 = A+ (D+), Pin 7 & 8 = GND. ⚠️ Pins 1 & 2 carry +5V (use only for isolated supply, NEVER into Pico 3V3!).",
            "⚡ EPEVER RJ45 Pins 1 & 2 carry +5V; keep them off Pico 3.3V logic pins.",
            "W",
            "https://www.epever.com/",
        ),
        (
            "pylontech_bms_rj45_rs485",
            "Pylontech US2000 / US3000 / US5000 LiFePO4 Battery BMS (RJ45 RS-485 / CAN)",
            "Pylontech",
            "US3000C / US5000",
            "48V rack-mount LiFePO4 solar storage battery exposing cell voltages, temperatures, current, and SOC via front-panel RJ45 RS-485 (115200/9600 8N1) or CAN port.",
            "115200 or 9600 8N1 (RS-485 Port)",
            "Pylontech RS-485 RJ45 Pinout (US2000C/US3000C/US5000): Pin 7 = RS-485 A+, Pin 8 = RS-485 B-, Pin 6 = GND (Pins 1–5 NC on RS-485).",
            "Check your battery revision (C-series uses Pins 7/8/6 for RS-485; CAN port uses Pin 4=CAN_H, Pin 5=CAN_L, Pin 2=GND).",
            "%",
            "https://www.pylontech.com.cn/",
        ),
        (
            "victron_vedirect_rs485_rj45",
            "Victron Energy SmartSolar MPPT / BMV-712 / SmartShunt (VE.Direct UART / VE.Bus RJ45)",
            "Victron Energy",
            "VE.DIRECT / VE.BUS",
            "Victron Energy solar controllers and battery monitors supporting plain-text 19200 8N1 VE.Direct TTL UART (4-pin JST-PH) and RS-485 VE.Bus RJ45.",
            "19200 8N1 (VE.Direct ASCII Key-Value Stream)",
            "VE.Direct 4-Pin (JST-PH): Pin 1=GND, Pin 2=RX (from Pico TX), Pin 3=TX (to Pico RX), Pin 4=VCC (+5V — DO NOT connect to Pico 3V3!). Recommend ADuM1201/PC817 galvanic isolation on solar shunts.",
            "⚡ Isolate VE.Direct GND when monitoring high-current battery shunts so ground loops cannot flow through USB!",
            "W",
            "https://www.victronenergy.com/",
        ),
    ]
    for cid, name, mfr, pn, desc, serial_spec, rj_note, pwr_warn, unit, url in rj45_flagships:
        items.append({
            "id": cid,
            "name": name,
            "manufacturer": mfr,
            "part_number": pn,
            "category": CAT_MODBUS_RJ45,
            "kind": "analog_sensor",
            "description": desc,
            "supply_voltage": "3.3V SP3485 Logic (Bus Powered Externally)",
            "wiring_notes": f"Wire via 3.3V SP3485 transceiver + 120 Ω + RJ45 breakout into Pico GP0 (TX), GP1 (RX), GP2 (DE/RE). {rj_note}",
            "formula_description": f"Native Modbus RTU / RS-485 · {serial_spec}",
            "driver_hint": "modbus_rtu",
            "purchase_url": url,
            "vendor": mfr,
            "datasheet_url": url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "Curated",
            "verification": "verified",
            "form_factor": "module",
            "electrical_value": "RJ45 · RS-485 Modbus",
            "is_inline_part": False,
            "pin_requirements": _rs485_pin_reqs(),
            "pin_guide": _rs485_pin_guide(name.split("(")[0].strip(), serial_spec, rj_note, pwr_warn),
            "companion_hardware": [],
            "default_inline_components": _rs485_standard_inline(cid[:8]),
            "default_config": _cfg(unit, scale=1.0, offset=0.0, min_value=0.0, max_value=10000.0, poll_interval_ms=3000),
            "secondary_unit": None,
            "custom": False,
        })

    return items


# ============================================================================
# 2. MBMAP-LIBRARY (840+ INDUSTRIAL / SOLAR / METER MODBUS RS-485 JSON MAPS)
# ============================================================================
def build_mbmap_library_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    try:
        repo = _ensure_sparse_repo(
            "mbmap-library",
            "https://github.com/nobrega8/mbmap-library.git",
            ["maps"],
        )
    except Exception as e:
        print(f"    [warn] mbmap-library clone skipped: {e}")
        return []

    maps_dir = repo / "maps"
    if not maps_dir.exists():
        return []

    results: list[dict[str, Any]] = []
    for path in sorted(maps_dir.glob("*/*.mbmap.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8", errors="replace"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue

        vendor = str(data.get("vendor") or path.parent.name.replace("-", " ").title()).strip()
        model = str(data.get("model") or path.stem.replace(".mbmap", "").upper()).strip()
        models_list = data.get("models") if isinstance(data.get("models"), list) else []
        desc_raw = str(data.get("description") or "").strip()

        title = f"{vendor} {model}".strip()
        if vendor.lower() in model.lower():
            title = model
        title = f"{title} (Modbus RS-485)"
        tkey = re.sub(r"[^a-z0-9]", "", title.lower())
        pn_key = re.sub(r"[^A-Z0-9]", "", f"{vendor}{model}".upper())
        if tkey in seen_titles or pn_key in existing_pns:
            continue
        seen_titles.add(tkey)
        existing_pns.add(pn_key)

        # Extract sample register names & primary unit
        regs = data.get("registers") if isinstance(data.get("registers"), list) else []
        reg_names: list[str] = []
        primary_unit = "raw"
        for r in regs:
            if not isinstance(r, dict):
                continue
            rn = str(r.get("name") or r.get("description") or "").strip()
            ru = str(r.get("unit") or "").strip()
            if rn and len(reg_names) < 5:
                reg_names.append(f"{rn} ({ru})" if ru else rn)
            if primary_unit == "raw" and ru in ("W", "kW", "kWh", "V", "A", "Hz", "°C", "%", "bar", "Pa", "rpm", "m/s"):
                primary_unit = ru

        sources = data.get("sources") if isinstance(data.get("sources"), list) else []
        pdf_url = None
        for s in sources:
            if isinstance(s, dict) and s.get("url"):
                pdf_url = str(s["url"])
                break
            elif isinstance(s, str) and s.startswith("http"):
                pdf_url = s
                break
        if not pdf_url and isinstance(data.get("vendor_website"), str):
            pdf_url = data["vendor_website"]
        gh_url = f"https://github.com/nobrega8/mbmap-library/blob/main/{path.relative_to(repo).as_posix()}"

        is_weather_env = bool(re.search(r"weather|wind|rain|soil|meteo|temp|humid|co2|air|hvac|damper|actuator", f"{title} {desc_raw}", re.I))
        cat = CAT_WEATHER if re.search(r"weather|wind|rain|soil|meteo", f"{title} {desc_raw}", re.I) else CAT_MODBUS_RJ45
        desc_parts = [desc_raw] if desc_raw else [f"Industrial Modbus RS-485 device by {vendor}."]
        if models_list and len(models_list) > 1:
            desc_parts.append(f"Variants: {', '.join(str(m) for m in models_list[:5])}.")
        if reg_names:
            desc_parts.append(f"Mapped registers ({len(regs)} total): {', '.join(reg_names)}.")

        slug = _slugify(f"{path.parent.name}_{path.stem.replace('.mbmap', '')}")
        results.append({
            "id": f"mbmap_{slug[:52]}",
            "name": title[:96],
            "manufacturer": vendor[:40],
            "part_number": model[:48],
            "category": cat,
            "kind": "analog_sensor",
            "description": " ".join(desc_parts)[:360],
            "supply_voltage": "3.3V SP3485 RS-485 Interface (Device Externally Powered)",
            "wiring_notes": f"Connect {vendor} {model} RS-485 A+ & B- (via RJ45 Pin 4/5 or screw terminals + 120 Ω termination) through a 3.3V SP3485 transceiver into Pico GP0 (UART0 TX), GP1 (UART0 RX), and GP2 (DE/RE). Check vendor manual for RJ45 power pins & baud rate.",
            "formula_description": f"Modbus RTU Register Map ({len(regs)} registers) · Native Pico UART + SP3485",
            "driver_hint": "modbus_rtu",
            "purchase_url": gh_url,
            "vendor": "mbmap-library",
            "datasheet_url": pdf_url or gh_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "mbmap-library",
            "verification": "schematic",
            "form_factor": "module",
            "electrical_value": f"Modbus RTU · {len(regs)} regs" if regs else "Modbus RTU",
            "is_inline_part": False,
            "pin_requirements": _rs485_pin_reqs(),
            "pin_guide": _rs485_pin_guide(f"{vendor} {model}", f"Modbus RTU ({len(regs)} mapped registers)"),
            "companion_hardware": [],
            "default_inline_components": _rs485_standard_inline(f"mb_{slug[:8]}"),
            "default_config": _cfg(primary_unit, scale=1.0, offset=0.0, min_value=0.0, max_value=10000.0, poll_interval_ms=3000),
            "secondary_unit": None,
            "custom": False,
        })

    return results


# ============================================================================
# 3. EVCC (470+ YAML RS-485 / MODBUS METERS, SOLAR INVERTERS & WALLBOXES)
# ============================================================================
def _parse_evcc_yaml_light(text: str) -> dict[str, Any]:
    """Zero-dependency extractor for evcc template YAML headers (template, products, protocols, baudrate, comset, id)."""
    out: dict[str, Any] = {"template": "", "products": [], "protocols": [], "has_rs485": False, "baudrate": None, "comset": None, "slave_id": None}
    m = re.search(r"^template:\s*([^\n#]+)", text, re.M)
    if m:
        out["template"] = m.group(1).strip().strip("'\"")
    m_proto = re.search(r"^protocols:\s*\[([^\]]+)\]", text, re.M)
    if m_proto:
        out["protocols"] = [p.strip().strip("'\"") for p in m_proto.group(1).split(",") if p.strip()]
    out["has_rs485"] = bool(re.search(r"\brs485\b|modbus:\s*rs485|rs485serial|rs485tcpip", text, re.I))
    m_baud = re.search(r"^\s+baudrate:\s*(\d+)", text, re.M)
    if m_baud:
        out["baudrate"] = int(m_baud.group(1))
    m_com = re.search(r"^\s+comset:\s*['\"]?([78][NEO][12])['\"]?", text, re.M)
    if m_com:
        out["comset"] = m_com.group(1)
    m_id = re.search(r"^\s+id:\s*(\d+)", text, re.M)
    if m_id:
        out["slave_id"] = int(m_id.group(1))

    # Extract products list (brand + generic/en description)
    in_products = False
    cur_brand = ""
    cur_desc = ""
    for raw_line in text.splitlines():
        if re.match(r"^products:\s*$", raw_line):
            in_products = True
            continue
        if in_products and raw_line and not raw_line.startswith((" ", "\t", "-")):
            if cur_brand or cur_desc:
                out["products"].append((cur_brand, cur_desc))
            break
        if not in_products:
            continue
        mb = re.match(r"^\s*-\s*brand:\s*(.+)$", raw_line)
        if mb:
            if cur_brand or cur_desc:
                out["products"].append((cur_brand, cur_desc))
            cur_brand = mb.group(1).strip().strip("'\"")
            cur_desc = ""
            continue
        md = re.match(r"^\s+(?:generic|en):\s*(.+)$", raw_line)
        if md and not cur_desc:
            cur_desc = md.group(1).strip().strip("'\"")
    else:
        if in_products and (cur_brand or cur_desc):
            out["products"].append((cur_brand, cur_desc))
    return out


def build_evcc_modbus_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    try:
        repo = _ensure_sparse_repo(
            "evcc-templates",
            "https://github.com/evcc-io/evcc.git",
            ["templates/definition/meter", "templates/definition/charger"],
        )
    except Exception as e:
        print(f"    [warn] evcc clone skipped: {e}")
        return []

    results: list[dict[str, Any]] = []
    for subdir, kind_label in (("meter", "Solar Inverter / Energy Meter"), ("charger", "EV Wallbox / Charger")):
        folder = repo / "templates" / "definition" / subdir
        if not folder.exists():
            continue
        for ypath in sorted(folder.glob("*.yaml")):
            try:
                raw = ypath.read_text(encoding="utf-8", errors="replace")
            except Exception:
                continue
            parsed = _parse_evcc_yaml_light(raw)
            if not (parsed["has_rs485"] or "modbus" in " ".join(parsed["protocols"]).lower() or "rs485" in raw.lower()):
                continue

            tpl_slug = parsed["template"] or ypath.stem
            products = parsed["products"] or [(tpl_slug.split("-")[0].title(), tpl_slug)]
            brand = products[0][0] or tpl_slug.split("-")[0].title()
            model_names = [d for _, d in products if d]
            lead_model = model_names[0] if model_names else tpl_slug.upper()
            title = f"{brand} {lead_model}" if brand.lower() not in lead_model.lower() else lead_model
            title = f"{title} ({kind_label}, RS-485 Modbus)"

            tkey = re.sub(r"[^a-z0-9]", "", title.lower())
            pn_key = re.sub(r"[^A-Z0-9]", "", f"{brand}{lead_model}".upper())
            if tkey in seen_titles or pn_key in existing_pns:
                continue
            seen_titles.add(tkey)
            existing_pns.add(pn_key)

            baud = parsed["baudrate"] or 9600
            comset = parsed["comset"] or "8N1"
            sid = parsed["slave_id"] if parsed["slave_id"] is not None else 1
            serial_spec = f"{baud} {comset} (Modbus Slave ID {sid})"
            doc_url = f"https://github.com/evcc-io/evcc/blob/master/templates/definition/{subdir}/{ypath.name}"

            variants = f" Also covers: {', '.join(model_names[1:6])}." if len(model_names) > 1 else ""
            results.append({
                "id": f"evcc_{subdir[0]}_{_slugify(tpl_slug)[:48]}",
                "name": title[:96],
                "manufacturer": brand[:40],
                "part_number": lead_model[:48],
                "category": CAT_MODBUS_RJ45,
                "kind": "analog_sensor",
                "description": f"evcc-verified {kind_label} supporting RS-485 Modbus RTU ({serial_spec}).{variants} Connects to Pico via 3.3V SP3485 transceiver + RJ45 breakout."[:360],
                "supply_voltage": "3.3V SP3485 RS-485 Logic (Equipment Externally Powered)",
                "wiring_notes": f"Connect {brand} {lead_model} RS-485 port ({serial_spec}) through a 3.3V SP3485 transceiver + 120 Ω termination + RJ45 breakout to Pico GP0 (UART0 TX), GP1 (UART0 RX), GP2 (DE/RE). Verify manufacturer RJ45 A+/B-/GND pins!",
                "formula_description": f"Modbus RTU · {serial_spec} · Watts / kWh / Status",
                "driver_hint": "modbus_rtu",
                "purchase_url": doc_url,
                "vendor": "evcc",
                "datasheet_url": doc_url,
                "image_url": None,
                "i2c_addresses": [],
                "source": "evcc",
                "verification": "schematic",
                "form_factor": "module",
                "electrical_value": f"RS-485 · {baud} {comset}",
                "is_inline_part": False,
                "pin_requirements": _rs485_pin_reqs(),
                "pin_guide": _rs485_pin_guide(f"{brand} {lead_model}", serial_spec),
                "companion_hardware": [],
                "default_inline_components": _rs485_standard_inline(f"ev_{_slugify(tpl_slug)[:6]}"),
                "default_config": _cfg("W", scale=1.0, offset=0.0, min_value=0.0, max_value=25000.0, poll_interval_ms=3000),
                "secondary_unit": None,
                "custom": False,
            })

    return results


# ============================================================================
# 4. MODBUS-DATABASE (274 INDUSTRIAL MODBUS RTU TABLES W/ PDFS & SERIAL SPEC)
# ============================================================================
def build_modbus_database_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    try:
        repo = _ensure_sparse_repo(
            "modbus-database",
            "https://github.com/jibrilsharafi/modbus-database.git",
            ["modbus-tables"],
        )
    except Exception as e:
        print(f"    [warn] modbus-database clone skipped: {e}")
        return []

    root = repo / "modbus-tables"
    if not root.exists():
        return []

    results: list[dict[str, Any]] = []
    for meta_path in sorted(root.glob("*/*/latest/metadata.json")):
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8", errors="replace"))
        except Exception:
            continue
        if not isinstance(meta, dict):
            continue

        mfr = str(meta.get("manufacturer") or meta_path.parents[2].name).strip()
        model = str(meta.get("model") or meta_path.parents[1].name).strip()
        desc = str(meta.get("description") or "").strip()
        pdf_url = str(meta.get("url") or "").strip() or None
        tags = meta.get("tags") if isinstance(meta.get("tags"), dict) else {}
        app_tag = str(tags.get("application") or tags.get("industry") or "Industrial Metering").strip()

        title = f"{mfr} {model}" if mfr.lower() not in model.lower() else model
        title = f"{title} (Modbus RTU)"
        tkey = re.sub(r"[^a-z0-9]", "", title.lower())
        pn_key = re.sub(r"[^A-Z0-9]", "", f"{mfr}{model}".upper())
        if tkey in seen_titles or pn_key in existing_pns:
            continue
        seen_titles.add(tkey)
        existing_pns.add(pn_key)

        rtu = ((meta.get("connection") or {}).get("RTU")) if isinstance(meta.get("connection"), dict) else None
        if isinstance(rtu, dict):
            baud = rtu.get("baudrate") or 9600
            par = str(rtu.get("parity") or "none")[0].upper()
            db = rtu.get("data_bits") or 8
            sb = rtu.get("stop_bits") or 1
            sid = rtu.get("slave_id") or 1
            serial_spec = f"{baud} {db}{par}{sb} (Slave ID {sid})"
        else:
            baud = 9600
            serial_spec = "9600 8N1 (Slave ID 1)"

        gh_url = f"https://github.com/jibrilsharafi/modbus-database/tree/main/{meta_path.parent.relative_to(repo).as_posix()}"
        slug = _slugify(f"{mfr}_{model}")
        results.append({
            "id": f"mbdb_{slug[:52]}",
            "name": title[:96],
            "manufacturer": mfr[:40],
            "part_number": model[:48],
            "category": CAT_MODBUS_RJ45,
            "kind": "analog_sensor",
            "description": f"{desc or f'{app_tag} Modbus RTU device by {mfr}.'} Serial framing: {serial_spec}."[:360],
            "supply_voltage": "3.3V SP3485 RS-485 Logic (Device Externally Powered)",
            "wiring_notes": f"Wire {mfr} {model} RS-485 A+ & B- ({serial_spec}) via 3.3V SP3485 transceiver + 120 Ω + RJ45 breakout to Pico GP0 (TX), GP1 (RX), GP2 (DE/RE).",
            "formula_description": f"Modbus RTU · {serial_spec} · {app_tag}",
            "driver_hint": "modbus_rtu",
            "purchase_url": gh_url,
            "vendor": "Modbus-Database",
            "datasheet_url": pdf_url or gh_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "Modbus-Database",
            "verification": "schematic",
            "form_factor": "module",
            "electrical_value": f"Modbus RTU · {baud} bps",
            "is_inline_part": False,
            "pin_requirements": _rs485_pin_reqs(),
            "pin_guide": _rs485_pin_guide(f"{mfr} {model}", serial_spec),
            "companion_hardware": [],
            "default_inline_components": _rs485_standard_inline(f"md_{slug[:6]}"),
            "default_config": _cfg("W" if "energy" in app_tag.lower() or "power" in desc.lower() else "raw", scale=1.0, offset=0.0, min_value=0.0, max_value=10000.0, poll_interval_ms=3000),
            "secondary_unit": None,
            "custom": False,
        })

    return results


# ============================================================================
# 5. WEEWX + RTL_433 WEATHER STATIONS & OUTDOOR METEOROLOGICAL SENSORS
# ============================================================================
_WEATHER_INCLUDE_RE = re.compile(
    r"weather|anemometer|wind|rain|thermo|hygro|baromet|meteo|temp|humid|soil|pool|lightning|"
    r"acurite|oregon|lacrosse|fine\s*offset|ecowitt|ambient|bresser|davis|vent|ws\d|wh\d|tx\d|wmr|"
    r"tfa|alecto|nexus|prologue|rubicson|hideki|peet|rainwise|ultimeter|misol|froggit|caladir|"
    r"inFactory|maverick|thermopro|inkbird|govee|switchdoc|skywatch|cotech|auriol|solight|emontx",
    re.I,
)
_WEATHER_EXCLUDE_RE = re.compile(
    r"\b(tpms|tire\s*pressure|car\s*key|keyfob|garage\s*remote|doorbell|smoke\s*detector|"
    r"pager|pocsag|flex\s*decoder|gate\s*opener|alarm\s*sensor|power\s*outlet|remote\s*control|"
    r"ford|toyota|citroen|renault|schrader|jansite|elantra|honda|subaru|hyundai)\b",
    re.I,
)


def _rfm69_spi_inline(prefix: str = "rf") -> list[dict[str, Any]]:
    return [
        _inline(
            f"{prefix}_rfm69",
            "RFM69HCW 915/868 MHz SPI Packet Radio Transceiver (or CC1101)",
            "transceiver",
            "RFM69 / CC1101",
            "level_shift",
            "3.3V SPI Sub-GHz RF receiver enabling a Pico to receive 433/868/915 MHz wireless weather station packets directly.",
            catalog_id="passive_basic_rfm69hcw",
            pin_role="cs",
            purchase_url="https://www.adafruit.com/product/3070",
            vendor="Adafruit",
        ),
    ]


def _rfm69_pin_reqs() -> list[dict[str, Any]]:
    return [
        _pin_req("sck", "SPI0 SCK → RFM69/CC1101 SCK", "digital_out", 18, SPI_SCK_GPIOS),
        _pin_req("mosi", "SPI0 MOSI → RFM69/CC1101 MOSI", "digital_out", 19, SPI_TX_GPIOS),
        _pin_req("miso", "SPI0 MISO ← RFM69/CC1101 MISO", "digital_in", 16, SPI_RX_GPIOS),
        _pin_req("cs", "SPI0 CS → RFM69/CC1101 CS", "digital_out", 17, ALL_GPIOS),
    ]


def build_weather_weewx_rtl433_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []

    # ---- 5a. WeeWX Official Supported Weather Station Families ----
    weewx_families = [
        ("Davis Vantage Pro / Vantage Pro2 / Vantage Vue / Envoy", "Davis Instruments", "VANTAGE-PRO2-VUE", "docs_src/hardware/vantage.md", "RJ11/RJ12 wired sensors, 915/868 MHz ISS radio, or 19200 8N1 WeatherLink console UART."),
        ("Peet Bros Ultimeter 100 / 800 / 2000 / 2100 Weather Station", "Peet Bros", "ULTIMETER-2100", "docs_src/hardware/ultimeter.md", "2400 baud serial logger data stream + RJ11 wired wind/rain sensors."),
        ("Fine Offset WH1080 / WH2080 / WH3080 / Ambient WS-1080 / Maplin", "Fine Offset", "WH1080-WH3080", "docs_src/hardware/fousb.md", "RJ11 modular wired anemometer/vane/rain sensors + 433/868/915 MHz RF transmitter."),
        ("AcuRite 01036 / 01536 / 5-in-1 / Atlas Weather Station", "AcuRite", "ACURITE-5IN1-ATLAS", "docs_src/hardware/acurite.md", "433 MHz wireless sensor array decodable via CC1101/RFM69 or rtl_433."),
        ("RainWise CC-3000 / MK-III Weather Station", "RainWise", "RAINWISE-CC3000", "docs_src/hardware/cc3000.md", "RS-232/RS-485 serial interface + RJ11/wired tipping-bucket rain & anemometer."),
        ("Oregon Scientific WMR100 / WMR200 / WMR300 / WMR9x8 Station", "Oregon Scientific", "WMR100-WMR300", "docs_src/hardware/wmr100.md", "433 MHz OS v2.1/v3.0 wireless outdoor sensors decodable via CC1101/RFM69."),
        ("LaCrosse WS-2300 / WS-2310 / WS-2315 / WS-28xx Weather Station", "LaCrosse Technology", "WS-23XX-WS28XX", "docs_src/hardware/ws23xx.md", "RJ11 wired thermo-hygro/wind/rain daisy-chain (WS23xx) + 433/915 MHz RF."),
        ("Hideki / Honeywell / Meade TE923 / TE821 / DV928 Weather Station", "Hideki", "TE923", "docs_src/hardware/te923.md", "433 MHz multi-channel thermo-hygro, rain & wind wireless weather station."),
        ("ADS-WS1 Amateur Weather Station (Serial)", "Argent Data Systems", "ADS-WS1", "docs_src/hardware/ws1.md", "2400 8N1 Peet-compatible serial stream + SparkFun/Argent RJ11 weather meters."),
    ]
    for title, mfr, pn, doc_rel, note in weewx_families:
        tkey = re.sub(r"[^a-z0-9]", "", title.lower())
        pn_key = re.sub(r"[^A-Z0-9]", "", pn.upper())
        if tkey in seen_titles or pn_key in existing_pns:
            continue
        seen_titles.add(tkey)
        existing_pns.add(pn_key)
        doc_url = f"https://github.com/weewx/weewx/blob/master/{doc_rel}"
        slug = _slugify(pn)
        results.append({
            "id": f"weewx_{slug[:48]}",
            "name": title[:96],
            "manufacturer": mfr[:40],
            "part_number": pn[:48],
            "category": CAT_WEATHER,
            "kind": "analog_sensor",
            "description": f"WeeWX-documented weather station family: {note}",
            "supply_voltage": "3.3V Logic (RJ11 Breakout / Sub-GHz SPI Radio / UART)",
            "wiring_notes": f"Interface via RJ11/RJ12 modular breakout (anemometer pulse_counter + wind vane ADC) OR wireless 433/868/915 MHz RFM69HCW/CC1101 SPI receiver. {note}",
            "formula_description": "Weather Station Hub · Wind / Rain / Temp / Humidity / Pressure",
            "driver_hint": "davis_6410_pulse_counter" if "davis" in slug else "anemometer_pulse_counter",
            "purchase_url": doc_url,
            "vendor": "WeeWX",
            "datasheet_url": doc_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "WeeWX",
            "verification": "schematic",
            "form_factor": "appliance",
            "electrical_value": "Weather Station",
            "is_inline_part": False,
            "pin_requirements": [
                _pin_req("speed", "Anemometer Pulse (RJ11 · pulse_counter)", "pulse_counter", 14, ALL_GPIOS),
                _pin_req("vane", "Wind Vane Wiper (RJ11 · ADC0)", "adc", 26, ADC_GPIOS),
            ],
            "pin_guide": [
                make_guide_row("3V3 Ref", "Pico 3V3 (Pin 36)", "power", "3.3V excitation for wind vane divider / breakout."),
                make_guide_row("GND", "Pico AGND (Pin 33)", "ground", "Common ground."),
                make_guide_row("Wind Speed (RJ11)", "Pico GP14 (Pin 19) + 100nF", "gpio", "Reed/Hall pulse input (debounced pulse_counter).", pin_role="speed"),
                make_guide_row("Wind Vane (RJ11)", "Pico GP26 (Pin 31)", "gpio", "Analog wind direction input.", pin_role="vane"),
                make_guide_row("Wireless Alt", "Optional RFM69HCW / CC1101 SPI Radio", "external", note),
            ],
            "companion_hardware": [],
            "default_inline_components": [
                _inline(f"wx_{slug[:6]}_rj", "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)", "connector", "RJ11/RJ12", "custom", "Breakout for modular weather station cables.", catalog_id="passive_basic_rj11_breakout", pin_role="speed"),
                _inline(f"wx_{slug[:6]}_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Debounces reed pulses.", catalog_id="passive_cap_100nf", pin_role="speed"),
            ],
            "default_config": _cfg("mph", scale=2.25 if "davis" in slug else 1.492, offset=0.0, min_value=0.0, max_value=150.0, poll_interval_ms=2000),
            "secondary_unit": "°",
            "custom": False,
        })

    # ---- 5b. merbanan/rtl_433 Weather Stations & Outdoor Sensors ----
    try:
        r_repo = _ensure_sparse_repo(
            "rtl_433-devices",
            "https://github.com/merbanan/rtl_433.git",
            ["src/devices"],
        )
    except Exception as e:
        print(f"    [warn] rtl_433 clone skipped: {e}")
        return results

    dev_dir = r_repo / "src" / "devices"
    if not dev_dir.exists():
        return results

    for cpath in sorted(dev_dir.glob("*.c")):
        try:
            text = cpath.read_text(encoding="utf-8", errors="replace")
        except Exception:
            continue
        # Extract r_device .name string(s)
        names = re.findall(r'\.name\s*=\s*"([^"]{4,90})"', text)
        if not names:
            continue
        primary_name = names[0].strip()
        head_doc = text[:1600]
        check_blob = f"{primary_name} {cpath.stem} {head_doc[:600]}"
        if _WEATHER_EXCLUDE_RE.search(primary_name) or not _WEATHER_INCLUDE_RE.search(check_blob):
            continue

        # Detect measured metrics & RF frequency from C source
        metrics: list[str] = []
        for label, pat in (
            ("Temperature", r"temperature_[CF]"),
            ("Humidity", r'"humidity"'),
            ("Wind", r"wind_(?:avg|max|dir)"),
            ("Rain", r'"rain_'),
            ("UV/Light", r'"(?:uvi|uv|lux|light_lux)"'),
            ("Pressure", r'"pressure_'),
            ("Moisture", r'"moisture"'),
        ):
            if re.search(pat, text):
                metrics.append(label)
        if not metrics:
            continue

        freqs = sorted(set(re.findall(r"\b(315|433\.92|433|868|915)\s*MHz", head_doc, re.I)))
        freq_str = "/".join(freqs[:3]) + " MHz" if freqs else "433/868/915 MHz"

        clean_name = f"{primary_name} ({freq_str} Weather Sensor)" if "weather" not in primary_name.lower() else f"{primary_name} ({freq_str})"
        tkey = re.sub(r"[^a-z0-9]", "", clean_name.lower())
        pn = cpath.stem.upper()
        pn_key = re.sub(r"[^A-Z0-9]", "", pn)
        if tkey in seen_titles or pn_key in existing_pns:
            continue
        seen_titles.add(tkey)
        existing_pns.add(pn_key)

        mfr = primary_name.split()[0].strip(",-:") if primary_name else "Weather OEM"
        doc_url = f"https://github.com/merbanan/rtl_433/blob/master/src/devices/{cpath.name}"
        unit = "°F" if "Temperature" in metrics else ("mph" if "Wind" in metrics else ("in" if "Rain" in metrics else "%"))
        kind = "temperature_sensor" if unit == "°F" else "analog_sensor"

        results.append({
            "id": f"rtl433_{_slugify(cpath.stem)[:48]}",
            "name": clean_name[:96],
            "manufacturer": mfr[:40],
            "part_number": pn[:48],
            "category": CAT_WEATHER,
            "kind": kind,
            "description": f"Open-source decoded {freq_str} weather/environmental sensor ({', '.join(metrics)}). Receive wirelessly on Raspberry Pi Pico using a 3.3V CC1101 or RFM69HCW SPI sub-GHz radio module."[:360],
            "supply_voltage": "3.3V Logic (via CC1101 / RFM69HCW SPI Sub-GHz Radio)",
            "wiring_notes": f"Wire 3.3V RFM69HCW or CC1101 SPI transceiver to Pico GP18 (SCK), GP19 (MOSI), GP16 (MISO), GP17 (CS), 3V3 & GND to receive {freq_str} packets ({', '.join(metrics)}). Decoder reference: rtl_433 {cpath.name}.",
            "formula_description": f"Sub-GHz RF ({freq_str}) · Decodes {', '.join(metrics)}",
            "driver_hint": "subghz_rf_spi",
            "purchase_url": doc_url,
            "vendor": "rtl_433",
            "datasheet_url": doc_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "rtl_433",
            "verification": "schematic",
            "form_factor": "module",
            "electrical_value": freq_str,
            "is_inline_part": False,
            "pin_requirements": _rfm69_pin_reqs(),
            "pin_guide": [
                make_guide_row("RF VCC", "Pico 3V3 (Pin 36)", "power", "3.3V supply for RFM69HCW / CC1101 (NEVER 5V!)."),
                make_guide_row("RF GND", "Pico GND (Pin 38)", "ground", "Common RF ground."),
                make_guide_row("RF SCK", "Pico GP18 (Pin 24)", "gpio", "SPI0 Clock.", pin_role="sck"),
                make_guide_row("RF MOSI", "Pico GP19 (Pin 25)", "gpio", "SPI0 MOSI.", pin_role="mosi"),
                make_guide_row("RF MISO", "Pico GP16 (Pin 21)", "gpio", "SPI0 MISO.", pin_role="miso"),
                make_guide_row("RF CS", "Pico GP17 (Pin 22)", "gpio", "SPI0 Chip Select.", pin_role="cs"),
                make_guide_row("RF Antenna", f"{freq_str} Quarter-Wave Wire Antenna", "external", f"Receives wireless {primary_name} broadcasts ({', '.join(metrics)})."),
            ],
            "companion_hardware": [],
            "default_inline_components": _rfm69_spi_inline(f"r4_{_slugify(cpath.stem)[:6]}"),
            "default_config": _cfg(unit, scale=1.0, offset=0.0, min_value=-40.0 if unit == "°F" else 0.0, max_value=140.0, poll_interval_ms=5000),
            "secondary_unit": "%RH" if "Humidity" in metrics and unit == "°F" else None,
            "custom": False,
        })

    return results
