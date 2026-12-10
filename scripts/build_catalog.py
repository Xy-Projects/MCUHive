#!/usr/bin/env python3
"""
MCUHive Multi-Source Hardware Catalog Builder

Harvests real, verified sensors, controllers, breakout boards, drivers, relays,
displays, and basic/passive electronic components from open, public sources:
  1. Curated Standard Basic & Passive Electronics (E12/E24 resistors, ceramic &
     electrolytic capacitors, diodes, MOSFETs, BJTs, optocouplers, regulators,
     level shifters, LEDs, switches, fuses, inductors, terminal blocks)
  2. Adafruit Official Public Product API (https://www.adafruit.com/api/products
     and /api/categories) — respectful cached GET with attribution & buy links
  3. Adafruit I2C_Addresses & Wippersnapper_Components (GitHub) — I2C hex address enrichment
  4. Official KiCad Symbol Libraries (gitlab.com/kicad/libraries/kicad-symbols, CC-BY-SA 4.0)
     — industrial sensors, motor/LED/FET drivers, ADCs/DACs, IO expanders, relays,
     regulators, transistors, diodes, and isolators with real pinouts & datasheets
  5. SparkFun KiCad Libraries (github.com/sparkfun/SparkFun-KiCad-Libraries)

Outputs: server/data/catalog_index.json.gz (embedded into mcuhive-server at compile time)
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import gzip
import html
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from pin_intelligence import (
    KNOWN_I2C_ADDRESSES,
    analyze_raw_pinout,
    enrich_and_classify_item,
    format_wiring_summary,
    is_non_attachable_item,
    make_guide_row,
    synthesize_pin_guide_from_item,
)
from harvest_weather_rj45 import (
    build_curated_weather_rj45_catalog,
    build_evcc_modbus_catalog,
    build_mbmap_library_catalog,
    build_modbus_database_catalog,
    build_weather_weewx_rtl433_catalog,
)
from harvest_enrichment_industrial import (
    apply_cross_enrichment,
    build_cross_enrichment_tables,
    build_dfrobot_github_catalog,
    build_ioddfinder_catalog,
    build_mikroe_click_catalog,
    build_waveshare_wiki_catalog,
)
from harvest_scientific_curated import (
    build_curated_industrial_scientific_catalog,
    build_scientific_drivers_catalog,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT_DIR / "scripts" / ".cache"
OUT_GZ = ROOT_DIR / "server" / "data" / "catalog_index.json.gz"
UA = "MCUHive-CatalogBuilder/0.7 (+https://github.com/Xy-Projects/MCUHive)"

ALL_GPIOS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 26, 27, 28]
ADC_GPIOS = [26, 27, 28]
I2C_SDA_GPIOS = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 26]
I2C_SCL_GPIOS = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 27]
SPI_SCK_GPIOS = [2, 6, 10, 14, 18]
SPI_TX_GPIOS = [3, 7, 11, 15, 19]
SPI_RX_GPIOS = [0, 4, 8, 12, 16]
UART_TX_GPIOS = [0, 4, 8, 12, 16]
UART_RX_GPIOS = [1, 5, 9, 13, 17]

# Hand-curated flagship IDs in server/src/catalog.rs (skipped/deduped here)
FLAGSHIP_ADA_PIDS = {
    "4808", "5648", "2652", "1782", "4885", "4566", "5187", "165", "381", "372",
    "4409", "1461", "3297", "4026", "904", "189", "375",
}


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    return s[:64] or "part"


def fetch_cached(name: str, url: str) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dest = CACHE_DIR / name
    if dest.exists() and dest.stat().st_size > 100:
        return dest
    print(f"  [fetch] {name} <- {url}")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json, text/plain, */*"})
    with urllib.request.urlopen(req, timeout=45) as resp:
        dest.write_bytes(resp.read())
    return dest


def run_git(args: list[str], cwd: Path | None = None) -> None:
    res = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {res.stderr.strip()}")


def make_pin_req(role: str, label: str, mode: str, rec: int, allowed: list[int], required: bool = True) -> dict[str, Any]:
    return {
        "role": role,
        "label": label,
        "mode": mode,
        "recommended_gpio": rec,
        "allowed_gpios": allowed,
        "required": required,
    }


def make_inline(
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


def make_config(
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
    cfg: dict[str, Any] = {
        "unit": unit,
        "scale": scale,
        "offset": offset,
        "min_value": min_value,
        "max_value": max_value,
        "pwm_freq_hz": pwm_freq_hz,
        "poll_interval_ms": poll_interval_ms,
        "invert": invert,
        "calibration": None,
    }
    if pulse_ms is not None:
        cfg["pulse_ms"] = pulse_ms
    return cfg


# ============================================================================
# 1. CURATED BASIC & PASSIVE ELECTRONIC COMPONENTS (INLINE-READY)
# ============================================================================
def build_basic_passive_catalog() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []

    def add_passive(
        pid: str,
        name: str,
        manufacturer: str,
        part_number: str,
        electrical_value: str,
        description: str,
        wiring_notes: str,
        *,
        supply_voltage: str = "Passive (up to 50V)",
        kind: str = "passive_component",
        purchase_url: str | None = None,
        vendor: str | None = None,
        datasheet_url: str | None = None,
        pin_requirements: list[dict[str, Any]] | None = None,
        default_config: dict[str, Any] | None = None,
        default_inline: list[dict[str, Any]] | None = None,
        driver_hint: str = "passive_inline",
    ) -> None:
        items.append({
            "id": pid,
            "name": name,
            "manufacturer": manufacturer,
            "part_number": part_number,
            "category": "Passive & Basic Electronics",
            "kind": kind,
            "description": description,
            "supply_voltage": supply_voltage,
            "wiring_notes": wiring_notes,
            "formula_description": electrical_value,
            "driver_hint": driver_hint,
            "purchase_url": purchase_url,
            "vendor": vendor,
            "datasheet_url": datasheet_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "Curated",
            "electrical_value": electrical_value,
            "is_inline_part": True,
            "pin_requirements": pin_requirements or [],
            "companion_hardware": [],
            "default_inline_components": default_inline or [],
            "default_config": default_config or make_config("state", min_value=0.0, max_value=1.0),
            "secondary_unit": None,
            "custom": False,
        })

    # Standard E12 / E24 Through-Hole Resistors (1/4W 1% Metal Film)
    resistors = [
        ("10_ohm", "10 Ω", "Current-limiting / snubber / low-impedance damping resistor."),
        ("22_ohm", "22 Ω", "USB/SPI series damping resistor or 100A:50mA SCT-013-000 AC current transformer burden resistor."),
        ("33_ohm", "33 Ω", "Ideal 3.3V burden resistor for SCT-013-000 AC current transformers (up to ~65A max) or series damping."),
        ("39_ohm", "39 Ω", "3.3V burden resistor for SCT-013-000 AC current transformers (~55A range) or LED current limiter."),
        ("47_ohm", "47 Ω", "MOSFET gate series resistor to suppress ringing on PWM switching pins."),
        ("100_ohm", "100 Ω", "Series protection resistor for MOSFET gates, optocouplers, or 3.3V LEDs."),
        ("120_ohm", "120 Ω", "Standard differential bus termination resistor across A+/B- or CAN_H/CAN_L for RS-485 / Modbus RTU, CAN bus, and DMX512 over RJ45."),
        ("150_ohm", "150 Ω", "Current-limiting resistor for 3.3V indicator LEDs (~10 mA)."),
        ("220_ohm", "220 Ω", "Classic GPIO current-limiting resistor for 5mm LEDs and logic protection (~6 mA @ 3.3V)."),
        ("330_ohm", "330 Ω", "Recommended inline data-line protection resistor for WS2812B / NeoPixel strips and LEDs."),
        ("470_ohm", "470 Ω", "General-purpose GPIO current limiter for NeoPixels, IR LEDs, and optocouplers."),
        ("680_ohm", "680 Ω", "Low-brightness LED series resistor or transistor base drive resistor."),
        ("1k", "1 kΩ", "Standard NPN/PNP transistor base resistor, ADC input protection series resistor, or voltage divider leg."),
        ("1_5k", "1.5 kΩ", "Strong I2C pull-up for 400 kHz Fast-Mode buses or transistor base bias."),
        ("1_8k", "1.8 kΩ", "Voltage divider resistor (e.g., 5V sensor → 3.3V Pico GPIO paired with 3.3 kΩ)."),
        ("2_2k", "2.2 kΩ", "Strong I2C pull-up or upper resistor in a 5V→3.0V voltage divider (with 3.3 kΩ bottom to GND)."),
        ("3_3k", "3.3 kΩ", "Lower resistor in a 5V→3.0V Pico-safe voltage divider (paired with 2.2 kΩ top resistor)."),
        ("4_7k", "4.7 kΩ", "Standard pull-up resistor for 1-Wire (DS18B20), I2C (SDA/SCL), and open-drain tachometers."),
        ("6_8k", "6.8 kΩ", "RC low-pass filter or voltage divider resistor."),
        ("10k", "10 kΩ", "Universal pull-up / pull-down resistor, MOSFET gate pull-down, and 10K NTC thermistor divider reference."),
        ("22k", "22 kΩ", "High-impedance voltage divider or RC timing resistor."),
        ("47k", "47 kΩ", "Weak pull-down / pull-up resistor for low-power inputs and MOSFET gates."),
        ("100k", "100 kΩ", "High-impedance gate bleed resistor, battery voltage divider, or piezo sensor load."),
        ("220k", "220 kΩ", "Ultra-low-current battery-monitoring voltage divider resistor."),
        ("470k", "470 kΩ", "High-impedance bias resistor for piezo knock sensors or RC timers."),
        ("1m", "1 MΩ", "Very high-impedance bleed / capacitive touch / piezo discharge resistor."),
        ("10m", "10 MΩ", "Ultra-high-impedance bias resistor for electret/piezo/touch sensing."),
    ]
    for slug, val, desc in resistors:
        add_passive(
            f"passive_res_{slug}",
            f"{val} 1/4W 1% Metal Film Resistor",
            "Generic / Yageo",
            f"RES-TH-{val.replace(' ', '')}-0.25W",
            val,
            desc,
            f"Wire inline in series with a Pico GPIO pin, or between GPIO and 3V3 (pull-up) / GND (pull-down). Rated 0.25W, 1% tolerance.",
            supply_voltage="Passive (0.25W / 250V max)",
            purchase_url="https://www.adafruit.com/product/4293",
            vendor="Adafruit",
        )

    # Specialty Resistors & Potentiometers
    add_passive(
        "passive_res_0_1_shunt",
        "0.1 Ω 2W Current Sense Shunt Resistor",
        "Generic / Bourns",
        "RES-SHUNT-0.1R-2W",
        "0.1 Ω 2W",
        "Low-value power shunt resistor for measuring DC load current via an INA219/INA226 or op-amp.",
        "Wire in series on the high-side or low-side power line; measure millivolt drop across terminals.",
        supply_voltage="Passive (2W)",
    )
    add_passive(
        "passive_res_150_01pct",
        "150 Ω 0.1% Precision Metal Film Resistor (4–20 mA Loop Shunt)",
        "Vishay / Susumu / Yageo",
        "RES-150R-0.1PCT-0.25W",
        "150 Ω 0.1%",
        "Precision low-tempco shunt resistor that converts an industrial 4–20 mA current loop cleanly to 0.600V–3.000V (with safe 3.30V headroom to 22 mA) for Raspberry Pi Pico 3.3V ADC inputs!",
        "Wire from Pico ADC (GP26–GP28) to AGND (Pin 33); feed 4–20 mA transmitter return into the top of the 150 Ω resistor + add 100 nF filter cap & 3.3V Zener clamp.",
        supply_voltage="Passive (0.25W 0.1% Precision)",
    )
    for pot_val in ("1 kΩ", "10 kΩ", "50 kΩ", "100 kΩ"):
        pslug = pot_val.lower().replace(" ", "").replace("kω", "k")
        add_passive(
            f"passive_pot_{pslug}",
            f"{pot_val} Linear Rotary Potentiometer / Trimpot",
            "Bourns / Adafruit",
            f"POT-LIN-{pslug.upper()}",
            f"{pot_val} Linear",
            f"Three-terminal variable voltage divider ({pot_val}) for manual dimming, calibration trim, or analog setpoint input.",
            "Connect outer legs to 3V3 (Pin 36) and GND (Pin 38); connect center wiper to a Pico ADC pin (GP26–GP28).",
            supply_voltage="3.3V (ADC Divider)",
            kind="analog_sensor",
            purchase_url="https://www.adafruit.com/product/562",
            vendor="Adafruit",
            pin_requirements=[make_pin_req("wiper", "Potentiometer Wiper (ADC)", "adc", 26, ADC_GPIOS)],
            default_config=make_config("%", scale=30.303, offset=0.0, min_value=0.0, max_value=100.0),
            driver_hint="adc_generic",
        )

    # Ceramic & Electrolytic Capacitors
    ceramic_caps = [
        ("10pf", "10 pF", "50V C0G/NP0", "RF/oscillator load or fine high-frequency filtering capacitor."),
        ("22pf", "22 pF", "50V C0G/NP0", "Crystal oscillator load capacitor."),
        ("100pf", "100 pF", "50V C0G", "High-frequency noise suppression / EMI filter capacitor."),
        ("1nf", "1 nF (0.001 µF)", "50V Ceramic", "Analog signal RC anti-aliasing / RF bypass capacitor."),
        ("10nf", "10 nF (0.01 µF)", "50V Ceramic", "ADC input filter or switch debounce capacitor."),
        ("100nf", "100 nF (0.1 µF)", "50V X7R Ceramic", "Essential IC decoupling capacitor — place right across VCC and GND of every sensor, driver, or relay module."),
        ("1uf", "1 µF", "25V X7R Ceramic", "Power rail decoupling and linear regulator input/output stabilization capacitor."),
        ("4_7uf", "4.7 µF", "25V Ceramic", "Regulator output decoupling and sensor supply smoothing capacitor."),
        ("10uf_cer", "10 µF", "25V MLCC Ceramic", "Local power rail bypass capacitor for I2C sensors, RF modules, and voltage regulators."),
    ]
    for slug, val, rating, desc in ceramic_caps:
        add_passive(
            f"passive_cap_{slug}",
            f"{val} {rating} Capacitor",
            "Generic / Murata / TDK",
            f"CAP-CER-{slug.upper()}",
            f"{val} {rating}",
            desc,
            "Wire across VCC and GND close to the sensor/IC power pins, or from an ADC/button GPIO to GND for hardware filtering/debounce.",
            supply_voltage=f"Passive ({rating})",
            purchase_url="https://www.adafruit.com/product/753",
            vendor="Adafruit",
        )

    elec_caps = [
        ("10uf_elec", "10 µF", "50V Electrolytic", "General power smoothing and audio coupling capacitor (polarized)."),
        ("22uf_elec", "22 µF", "50V Electrolytic", "Power rail stabilization for voltage regulators and relay boards (polarized)."),
        ("47uf_elec", "47 µF", "25V Electrolytic", "Medium bulk decoupling for 3.3V/5V sensor rails (polarized)."),
        ("100uf_elec", "100 µF", "25V Electrolytic", "Bulk supply capacitor for servos, relays, and Wi-Fi TX current spikes (polarized)."),
        ("220uf_elec", "220 µF", "25V Electrolytic", "Bulk decoupling capacitor for motor drivers and 5V rails (polarized)."),
        ("470uf_elec", "470 µF", "25V Electrolytic", "Heavy bulk reservoir capacitor for 5V/12V motor and solenoid supplies (polarized)."),
        ("1000uf_elec", "1000 µF", "16V–25V Electrolytic", "Recommended inrush-protection bulk capacitor across 5V & GND for NeoPixel / WS2812B strips and motor drivers (observe +/- polarity!)."),
        ("2200uf_elec", "2200 µF", "25V Electrolytic", "High-capacitance bulk reservoir for high-current 12V fans, LED strips, and stepper drivers (observe +/- polarity!)."),
    ]
    for slug, val, rating, desc in elec_caps:
        add_passive(
            f"passive_cap_{slug}",
            f"{val} {rating} Capacitor",
            "Nichicon / Panasonic",
            f"CAP-ELEC-{slug.upper()}",
            f"{val} {rating}",
            desc,
            "Observe polarity: connect longer (+) lead to +3.3V/+5V/+12V rail and striped (-) lead to GND.",
            supply_voltage=f"Passive ({rating})",
            purchase_url="https://www.adafruit.com/product/1589",
            vendor="Adafruit",
        )

    # Diodes (Signal, Rectifier/Flyback, Schottky, Zener, TVS)
    diodes = [
        ("1n4148", "1N4148 Fast Switching Signal Diode", "Onsemi / Vishay", "1N4148", "100V 200mA", "Fast small-signal diode for button matrices, logic OR-ing, and light flyback clamping.", "Cathode (band) toward positive side; low reverse recovery (4 ns).", "https://www.adafruit.com/product/1641"),
        ("1n4001", "1N4001 Rectifier / Flyback Diode (50V 1A)", "Onsemi / Diodes Inc.", "1N4001", "50V 1A", "Standard 1A silicon diode for DC relay/solenoid flyback protection and reverse-polarity protection.", "Place anti-parallel across inductive loads (relay coil / DC motor / solenoid): cathode stripe to +V, anode to switched low side.", "https://www.adafruit.com/product/755"),
        ("1n4004", "1N4004 Rectifier / Flyback Diode (400V 1A)", "Onsemi / Vishay", "1N4004", "400V 1A", "1A general-purpose silicon rectifier and inductive flyback diode.", "Cathode band to +V rail across relay coils, motors, or solenoids.", "https://www.adafruit.com/product/755"),
        ("1n4007", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "Onsemi / Vishay", "1N4007", "1000V 1A", "Universal 1A flyback / freewheeling diode protecting Pico MOSFETs and transistors from inductive kickback.", "Wire anti-parallel across relay/solenoid/DC fan coil (cathode band to +12V/+5V, anode to transistor drain/collector).", "https://www.adafruit.com/product/755"),
        ("1n5817", "1N5817 Schottky Barrier Diode (20V 1A)", "Onsemi / Vishay", "1N5817", "20V 1A Vf≈0.32V", "Low forward-drop Schottky diode for power OR-ing (USB vs external 5V) and reverse-polarity protection.", "Cathode band toward load/VSYS; minimizes voltage drop (~0.3V).", "https://www.adafruit.com/product/755"),
        ("1n5819", "1N5819 Schottky Barrier Diode (40V 1A)", "Onsemi / Vishay", "1N5819", "40V 1A Vf≈0.45V", "40V 1A fast Schottky diode ideal for VSYS power OR-ing on Raspberry Pi Pico and fast PWM flyback.", "Wire in series with external 5V to Pico VSYS (Pin 39) to prevent back-feeding USB VBUS.", "https://www.adafruit.com/product/755"),
        ("1n5822", "1N5822 High-Current Schottky Diode (40V 3A)", "Onsemi / Vishay", "1N5822", "40V 3A", "3A Schottky diode for higher-current 12V/5V PWM motor freewheeling and reverse-polarity protection.", "Cathode band to +V rail across PWM-driven motors or power rails.", None),
        ("zener_3v3", "1N4728A / BZX55C3V3 3.3V Zener Clamp Diode", "Vishay / Onsemi", "1N4728A", "3.3V Zener", "Clamps over-voltage signals to 3.3V to protect RP2040/RP2350 GPIO & ADC inputs (always pair with a series resistor!).", "Connect cathode band to Pico GPIO, anode to GND, with a 1 kΩ–10 kΩ series resistor upstream from the higher-voltage signal.", None),
        ("zener_5v1", "1N4733A 5.1V 1W Zener Protection Diode", "Vishay / Onsemi", "1N4733A", "5.1V 1W Zener", "5.1V Zener clamp for protecting 5V power rails and sensor inputs.", "Cathode band to +5V rail, anode to GND.", None),
        ("tvs_5v", "SMBJ5.0A / P6KE6.8A Transient Voltage Suppressor (TVS)", "Littelfuse", "SMBJ5.0A", "5.0V TVS 600W", "Fast surge / ESD suppressor diode for long outdoor sensor cables and 5V rails.", "Connect across signal/power line and GND (cathode to +V for unidirectional).", None),
    ]
    for slug, name, mfr, pn, val, desc, wiring, url in diodes:
        add_passive(
            f"passive_diode_{slug}",
            name, mfr, pn, val, desc, wiring,
            supply_voltage=f"Diode ({val})",
            purchase_url=url,
            vendor="Adafruit" if url else None,
        )

    # Transistors & Logic-Level MOSFETs (3.3V Pico compatible!)
    transistors = [
        ("2n2222a", "2N2222A NPN BJT Transistor (40V 600mA)", "Onsemi", "PN2222A", "NPN 40V 0.6A", "Classic low-side NPN switch for driving relays, buzzers, and small LED loads from a 3.3V Pico GPIO.", "Emitter → GND, Collector → load negative, Base → 1 kΩ series resistor → Pico GPIO.", "https://www.adafruit.com/product/756"),
        ("2n3904", "2N3904 NPN General-Purpose BJT (40V 200mA)", "Onsemi", "2N3904", "NPN 40V 0.2A", "Low-current NPN transistor for indicator LEDs, signal inversion, and small relay coil triggers.", "Emitter → GND, Base → 1 kΩ–4.7 kΩ resistor → Pico GPIO, Collector → load.", "https://www.adafruit.com/product/756"),
        ("2n3906", "2N3906 PNP General-Purpose BJT (40V 200mA)", "Onsemi", "2N3906", "PNP 40V 0.2A", "Complementary PNP transistor for 3.3V high-side switching and level-shifting circuits.", "Emitter → 3V3, Base → 1 kΩ–4.7 kΩ resistor → Pico GPIO, Collector → load.", None),
        ("bc547", "BC547B NPN Signal Transistor (45V 100mA)", "Onsemi / Nexperia", "BC547B", "NPN 45V 0.1A", "Common European/maker NPN transistor for small signal switching and sensor buffering.", "Emitter → GND, Base → 1 kΩ–10 kΩ resistor → Pico GPIO, Collector → load.", None),
        ("tip120", "TIP120 NPN Darlington Power Transistor (60V 5A)", "STMicroelectronics / Onsemi", "TIP120", "NPN Darlington 60V 5A", "High-gain Darlington switch for 12V solenoids, motors, and LED strips (note ~1.4V Vce drop; logic MOSFET runs cooler).", "Emitter → GND, Base → 1 kΩ resistor → Pico GPIO, Collector → load negative (add 1N4007 flyback diode for inductive loads).", "https://www.adafruit.com/product/976"),
        ("2n7000", "2N7000 N-Channel Small-Signal MOSFET (60V 200mA)", "Onsemi", "2N7000", "NMOS 60V 0.2A TO-92", "Through-hole small-signal MOSFET for low-current switching and DIY I2C level shifting.", "Source → GND, Gate → 100 Ω series + 10 kΩ pull-down → Pico GPIO, Drain → load negative.", None),
        ("bs170", "BS170 N-Channel Logic MOSFET (60V 500mA)", "Onsemi", "BS170", "NMOS 60V 0.5A TO-92", "Low-threshold TO-92 N-channel MOSFET well suited for 3.3V Pico GPIO switching.", "Source → GND, Gate → 100 Ω series + 10 kΩ pull-down → Pico GPIO, Drain → load.", None),
        ("bss138", "BSS138 N-Channel Logic-Level MOSFET (50V 220mA)", "Onsemi / Nexperia", "BSS138", "NMOS 50V Vgs(th)≈1.3V", "Industry-standard MOSFET used in bidirectional 3.3V ↔ 5V I2C logic level shifters.", "Gate → 3V3, Source → 3.3V side (with 10 kΩ pull-up to 3V3), Drain → 5V side (with 10 kΩ pull-up to 5V).", "https://www.adafruit.com/product/757"),
        ("irlz44n", "IRLZ44N Logic-Level N-Channel Power MOSFET (55V 47A)", "Infineon / IR", "IRLZ44N", "Logic NMOS 55V 47A TO-220", "Workhorse logic-level power MOSFET that switches cleanly from 3.3V Pico PWM pins for 12V fans, heaters, LED strips, and motors.", "Source → GND, Gate → 100 Ω series resistor → Pico PWM GPIO (plus 10 kΩ pull-down Gate→GND), Drain → load negative.", "https://www.adafruit.com/product/355"),
        ("irlb8721", "IRLB8721PbF Logic-Level N-Channel MOSFET (30V 62A)", "Infineon / Adafruit", "IRLB8721PBF", "Logic NMOS 30V 62A TO-220", "Very low Rds(on) logic-level MOSFET ideal for high-current 5V–24V PWM dimming and motor/fan control.", "Source → GND, Gate → 100 Ω series + 10 kΩ pull-down → Pico GPIO, Drain → load negative.", "https://www.adafruit.com/product/355"),
        ("fqp30n06l", "FQP30N06L Logic-Level N-Channel MOSFET (60V 32A)", "Onsemi", "FQP30N06L", "Logic NMOS 60V 32A TO-220", "Logic-level 60V power MOSFET popular in SparkFun/maker builds for solenoids, motors, and 12V/24V loads.", "Source → GND, Gate → 100 Ω series + 10 kΩ pull-down → Pico GPIO, Drain → load negative.", None),
        ("ao3400a", "AO3400A Ultra-Low-Vgs SMD N-Channel MOSFET (30V 5.7A)", "Alpha & Omega", "AO3400A", "NMOS 30V 5.7A SOT-23", "Tiny SOT-23 logic MOSFET with sub-1.5V gate threshold — turns on rock-solid at 3.3V.", "Source → GND, Gate → 100 Ω series + 10 kΩ pull-down → Pico GPIO, Drain → load.", None),
    ]
    for slug, name, mfr, pn, val, desc, wiring, url in transistors:
        add_passive(
            f"passive_trans_{slug}",
            name, mfr, pn, val, desc, wiring,
            supply_voltage=f"3.3V Gate/Base ({val})",
            purchase_url=url,
            vendor="Adafruit" if url else None,
        )

    # Optocouplers, Level Shifters, Regulators, Fuses, Inductors, LEDs & Switches
    misc_basics = [
        ("pc817", "PC817 1-Channel Optocoupler Isolator (DIP-4)", "Sharp / Everlight", "PC817", "5kV Isolation", "Galvanically isolates noisy 12V/24V sensor inputs or relay drivers from Pico 3.3V GPIOs.", "Input LED (Anode/Cathode) needs inline 330 Ω–2.2 kΩ resistor; output phototransistor Collector → Pico GPIO (pull-up), Emitter → GND.", None),
        ("4n35", "4N35 General-Purpose Optocoupler (DIP-6)", "Vishay / Lite-On", "4N35", "5kV Isolation", "Classic 6-pin optocoupler for isolated switching and AC/DC zero-cross or voltage detection.", "Drive input IR LED through a 220 Ω–1 kΩ current-limiting resistor.", None),
        ("txs0108e", "TXS0108E 8-Channel Bidirectional Logic Level Shifter", "Texas Instruments / Adafruit", "TXS0108E", "1.2V–3.6V ↔ 1.65V–5.5V", "8-channel auto-direction level converter for interfacing 3.3V Pico GPIOs with 5V SPI/UART/I2C modules.", "VA → Pico 3V3, VB → 5V, OE → VA (3V3), GND → shared GND.", "https://www.adafruit.com/product/395"),
        ("bss138_4ch", "4-Channel I2C-Safe Bidirectional Logic Level Converter (BSS138)", "Adafruit", "ADA-757", "3.3V ↔ 5V (4-Ch)", "Safe bidirectional 3.3V ↔ 5V translator with built-in 10 kΩ pull-ups for 5V I2C sensors & modules.", "LV → Pico 3V3, HV → 5V, GND → shared GND, A1–A4 ↔ Pico GPIOs, B1–B4 ↔ 5V device.", "https://www.adafruit.com/product/757"),
        ("74ahct125", "74AHCT125 Quad 3.3V-to-5V High-Speed Level Shifter (DIP-14)", "Texas Instruments / Adafruit", "ADA-1787", "3.3V → 5V High-Speed", "Fast unidirectional buffer ideal for driving 5V NeoPixels (WS2812B), 5V PWM fans, and SPI displays from 3.3V Pico pins.", "VCC → 5V, GND & /OE pins → GND, A inputs → Pico 3.3V GPIO, Y outputs → 5V device.", "https://www.adafruit.com/product/1787"),
        ("ams1117_3v3", "AMS1117-3.3 3.3V 1A LDO Voltage Regulator", "Advanced Monolithic Systems", "AMS1117-3.3", "4.5V–12V → 3.3V 1A", "Low-dropout linear regulator to power high-draw 3.3V peripherals independently from the Pico's onboard 300 mA 3V3 rail.", "Pair with 10 µF input and 22 µF output decoupling capacitors to GND.", None),
        ("lm7805", "LM7805 5V 1.5A Linear Voltage Regulator (TO-220)", "Texas Instruments / Onsemi", "LM7805", "7V–24V → 5V 1.5A", "Simple 5V linear regulator for stepping down 9V–12V supplies to 5V logic/relays (use heatsink above 300 mA).", "Add 0.33 µF input cap and 0.1 µF output cap to GND.", "https://www.adafruit.com/product/2164"),
        ("lm2596_buck", "LM2596 Adjustable DC-DC Buck Converter (3A)", "Texas Instruments", "LM2596", "4.5V–35V → 1.25V–30V 3A", "High-efficiency switching step-down regulator to power a Pico (5V to VSYS) from a 12V or 24V fan/HVAC supply.", "Adjust trimpot to 5.0V BEFORE connecting to Pico VSYS (Pin 39) + GND (Pin 38).", None),
        ("mp1584_buck", "MP1584EN Mini 3A DC-DC Step-Down Buck Converter", "Monolithic Power Systems", "MP1584EN", "4.5V–28V → 0.8V–20V 3A", "Compact high-frequency buck module for generating clean 5V or 3.3V rails from 12V/24V power supplies.", "Verify output voltage with multimeter before connecting to Pico VSYS.", None),
        ("ptc_500ma", "500 mA Resettable PTC Polyfuse (Hold 0.5A / Trip 1A)", "Bourns / Littelfuse", "MF-R050", "500 mA PTC Fuse", "Self-resetting overcurrent protection fuse placed inline on 5V/3.3V sensor branches.", "Wire in series with the positive supply line feeding external sensors.", None),
        ("ptc_2a", "2A Resettable PTC Polyfuse (Hold 2A / Trip 4A)", "Bourns / Littelfuse", "MF-R200", "2A PTC Fuse", "Self-resetting overcurrent fuse for 5V/12V fan, relay, or LED strip power lines.", "Wire inline on +5V or +12V supply rail.", None),
        ("inductor_100uh", "100 µH 1A Power Inductor / Ferrite Choke", "Bourns / Wurth", "IND-100UH-1A", "100 µH 1A", "LC power-supply filter choke for reducing switching noise on sensitive analog ADC sensors.", "Wire inline on sensor VCC followed by a 10 µF + 0.1 µF cap to GND.", None),
        ("terminal_2pin", "2-Pin 5.08mm Pitch Screw Terminal Block", "Phoenix / Adafruit", "ADA-724", "300V 10A 2-Pin", "Breadboard/PCB screw terminal block for clean detachable wiring to fans, relays, and external power.", "Solder or plug into protoboard for secure stranded-wire connections.", "https://www.adafruit.com/product/724"),
        ("trs_jack_3_5mm", "3.5mm TRS Stereo Audio Jack Breakout (for SCT-013 CT Clamps)", "SparkFun / Adafruit", "ADA-1699", "3.5mm TRS Jack", "Breadboard-friendly 3.5mm audio jack breakout for plugging in YHDC SCT-013 current transformer plugs without cutting the cable.", "SCT-013 uses Tip and Sleeve (Ring is unused). Wire Tip & Sleeve across your burden resistor and 1.65V mid-rail bias circuit.", "https://www.adafruit.com/product/1699"),
        ("rj45_breakout", "RJ45 8P8C Modular Jack Breakout Board (8-Pin Screw/Header)", "SparkFun / Generic", "BOB-00716", "RJ45 8P8C", "Breaks out all 8 pins of a standard Cat5/Cat6 RJ45 jack for RS-485/Modbus, DMX512, CAN, 1-Wire, and weather station wiring.", "Verify vendor RJ45 pinout before wiring! Never connect RJ45 power pins (+12V/+24V/PoE) directly to Pico 3.3V GPIOs.", "https://www.sparkfun.com/products/716"),
        ("rj11_breakout", "RJ11 / RJ12 6P6C Modular Jack Breakout Board (Weather Station Adapter)", "SparkFun / Generic", "RJ12-6P6C-BOB", "RJ11/RJ12 6P6C", "Clean breadboard/screw-terminal adapter for Davis Vantage Pro2, SparkFun, Fine Offset, and Misol RJ11/RJ12 weather sensors.", "Always inspect actual wire colors entering the molded plug (telephone patch cords frequently reverse pin order!).", "https://www.amazon.com/s?k=RJ11+RJ12+6P6C+breakout+board"),
        ("sp3485", "SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout", "SparkFun / MaxLinear", "BOB-10124", "SP3485 (3.3V)", "Native 3.3V RS-485 transceiver connecting Raspberry Pi Pico UART directly to Modbus RTU / DMX512 / industrial RJ45 buses with zero 5V level shifting.", "VCC→3V3, GND→GND, DI→GP0 (UART0 TX), RO→GP1 (UART0 RX), DE+RE→GP2; connect A (D+) & B (D-) + 120 Ω terminator to bus.", "https://www.sparkfun.com/products/10124"),
        ("max485", "MAX485 5V Half-Duplex RS-485 Transceiver Module (Use 2.2k/3.3k Divider on RO!)", "Maxim / Generic", "MAX485-MOD", "MAX485 (5V)", "Ubiquitous low-cost 5V RS-485 module — requires 5V VCC and a 2.2 kΩ + 3.3 kΩ voltage divider on RO before entering Pico 3.3V UART RX (or use 3.3V SP3485 instead!).", "VCC→5V VBUS, GND→GND, DI→GP0, DE+RE→GP2, RO→2.2 kΩ/3.3 kΩ divider→GP1; A/B (+ 120 Ω) to RS-485 bus.", "https://www.amazon.com/s?k=MAX485+RS485+module"),
        ("pca9615_qwiicbus", "SparkFun QwiicBus PCA9615 Differential I2C-over-RJ45 Endpoint", "SparkFun / NXP", "COM-16988", "PCA9615 Diff-I2C", "Extends 3.3V I2C sensors (BME280, SHT31, ADS1115) up to 100 feet over standard Cat5e/Cat6 RJ45 Ethernet cables.", "Connect local endpoint to Pico 3V3/GND/SDA/SCL, run straight-through Cat5e/Cat6 RJ45 cable to remote endpoint.", "https://www.sparkfun.com/products/16988"),
        ("mcp2515_can", "MCP2515 SPI CAN Bus Controller + TJA1050 / SN65HVD230 Transceiver", "Microchip / TI", "MCP2515-CAN", "CAN 2.0B SPI", "Bridges Pico SPI0 to differential CAN_H / CAN_L for industrial CANopen and solar BMS (Victron/Pylontech) RJ45 buses.", "Use 3.3V SN65HVD230 transceiver (or level-shift 5V TJA1050 SO/INT), add 120 Ω termination across CAN_H/CAN_L.", "https://www.amazon.com/s?k=MCP2515+CAN+bus+module+3.3V"),
        ("rfm69hcw", "RFM69HCW 915/868 MHz SPI Packet Radio Transceiver (Davis ISS Receiver)", "HopeRF / Adafruit", "ADA-3070", "915/868 MHz SPI", "3.3V SPI sub-GHz FSK/OOK radio transceiver capable of directly receiving wireless Davis Vantage Pro2 ISS and outdoor weather station broadcasts.", "VCC→3V3 (NEVER 5V!), GND→GND, SCK→GP18, MOSI→GP19, MISO→GP16, CS→GP17, attach 82mm (915 MHz) / 86mm (868 MHz) wire antenna.", "https://www.adafruit.com/product/3070"),
        ("cc1101", "TI CC1101 Sub-GHz 315/433/868/915 MHz SPI RF Transceiver", "Texas Instruments", "CC1101-SPI", "Sub-GHz SPI", "Multi-band 3.3V sub-GHz SPI transceiver for receiving 433/868/915 MHz Davis, AcuRite, Fine Offset, Ecowitt, and LaCrosse wireless weather stations.", "VCC→3V3 (strictly 3.3V!), GND→GND, SCK→GP18, MOSI→GP19, MISO→GP16, CSN→GP17.", "https://www.amazon.com/s?k=CC1101+433MHz+868MHz+SPI+module"),
        ("max3232", "MAX3232 3.3V RS-232 to TTL Serial Transceiver Module", "Texas Instruments / SparkFun", "BOB-11189", "MAX3232 (3.3V)", "True 3.3V-compatible RS-232 charge-pump transceiver (±15kV ESD) bridging ±12V DB9 industrial/laboratory instruments safely to Pico UART0/UART1.", "VCC→Pico 3V3 (Pin 36), GND→GND, T1IN→GP0 (UART TX), R1OUT→GP1 (UART RX); DB9 Pins 2/3/5 to instrument.", "https://www.sparkfun.com/products/11189"),
        ("lm358_opamp", "LM358 Dual Single-Supply Op-Amp (3V–32V, DIP-8)", "Texas Instruments / Onsemi", "LM358P", "Dual Op-Amp 3–32V", "Workhorse single-supply dual operational amplifier for 0–3.3V → 0–10V industrial DAC gain stages, photodiode TIAs, and analog sensor buffering.", "Pin 8 → +12V–24VDC (for 0–10V output) or 5V, Pin 4 → GND, Pin 3 → +IN, Pin 2 → feedback divider, Pin 1 → VOUT.", "https://www.digikey.com/en/products/filter/linear/amplifiers/instrumentation-op-amps-buffer-amps/687?s=N4IgTCBcDaILJgMwgBwDYAc0g"),
        ("am26ls32", "AM26LS32 Quad Differential RS-422 Line Receiver (DIP-16)", "Texas Instruments", "AM26LS32ACN", "RS-422 Quad Rx", "Receives high-speed differential RS-422 A+/A-, B+/B-, Z+/Z- outputs from Zygo/Renishaw laser interferometers and optical linear encoders.", "Pin 16 → 5V VBUS, Pin 8 & 12 (/G) → GND, Pin 4 (G) → 5V; add 120 Ω across each differential pair and 2.2 kΩ + 3.3 kΩ dividers on 5V outputs to Pico 3.3V GPIOs!", None),
        ("max31856", "MAX31856 Universal Thermocouple Amplifier Breakout (Types K/J/N/R/S/T/E/B)", "Analog Devices / Adafruit", "ADA-3263", "MAX31856 SPI", "19-bit universal thermocouple amplifier supporting every industrial alloy with cold-junction compensation and 50/60 Hz plant noise rejection.", "VIN→3V3, GND→GND, SCK→GP18, SDI→GP19, SDO→GP16, CS→GP17; connect probe to T+/T-.", "https://www.adafruit.com/product/3263"),
        ("max31865", "MAX31865 PT100 / PT1000 Platinum RTD Amplifier Breakout (2/3/4-Wire)", "Analog Devices / Adafruit", "ADA-3328", "MAX31865 SPI", "15-bit industrial Platinum RTD amplifier for 2/3/4-wire PT100 (Rref=430 Ω) and PT1000 (Rref=4300 Ω) stainless thermowell probes.", "VIN→3V3, GND→GND, CLK→GP18, SDI→GP19, SDO→GP16, CS→GP17; set PCB jumpers for 2/3/4-wire probe.", "https://www.adafruit.com/product/3328"),
        ("db9_breakout", "DB9 Male/Female Screw-Terminal Breakout Board (9-Pin D-Sub)", "SparkFun / Generic", "DB9-BOB-SCREW", "DB9 9-Pin", "Solderless screw-terminal adapter for standard RS-232 serial instruments, Bronkhorst MFCs, and Thorlabs/Newport laser controllers.", "Match pin numbering stamped next to each screw terminal (Pin 5 = standard RS-232 GND; check vendor sheet for proprietary pinouts like Bronkhorst!).", "https://www.amazon.com/s?k=DB9+screw+terminal+breakout+board"),
        ("db15_breakout", "DB15 Male/Female Screw-Terminal Breakout Board (15-Pin D-Sub)", "Generic / Industrial", "DB15-BOB-SCREW", "DB15 15-Pin", "Solderless screw-terminal adapter for standard MKS 1179A/1479A mass flow controllers, Baratron vacuum gauges, and industrial analog I/O cables.", "Confirm MKS/vendor DB15 pin numbering before energizing ±15VDC power rails!", "https://www.amazon.com/s?k=DB15+screw+terminal+breakout+board"),
        ("m12_4pin_breakout", "M12 4-Pin A-Coded Field Sensor Breakout / Pigtail Cable (IEC 61076-2-101)", "ifm / Phoenix / Generic", "M12-4A-PIGTAIL", "M12 4-Pin A-Coded", "Standard 4-pin industrial circular connector cable with universal IEC wire colors: 1=Brown (+24V), 2=White (Aux/NC), 3=Blue (0V), 4=Black (Signal Q/C).", "NEVER wire 24VDC Brown/Black leads directly to Pico GPIOs — isolate Pin 4 through PC817 + 2.2 kΩ or 150 Ω 4–20 mA shunt!", "https://www.amazon.com/s?k=M12+4+pin+A+coded+female+pigtail+cable"),
        ("din43650_conn", "DIN 43650 Form A (EN 175301-803) Industrial Solenoid Valve Connector", "Hirschmann / ASCO / Generic", "DIN43650-A", "DIN 43650 Form A", "Standard square 18mm industrial solenoid valve plug (Pins 1 & 2 = Coil, Earth ⏚ = Protective Ground).", "Always place a 1N4007 flyback diode anti-parallel across Pins 1 & 2 on DC solenoid coils!", "https://www.amazon.com/s?k=DIN+43650+Form+A+solenoid+connector"),
        ("bnc_breakout", "BNC Female Coaxial Terminal Breakout Adapter (50 Ω Lab / Optical)", "Pomona / Generic", "BNC-F-SCREW", "BNC Coaxial", "Shielded coaxial BNC-to-screw-terminal adapter for Thorlabs photodiodes, glass pH electrodes, piezo stages, and NIM/TTL counter signals.", "Center terminal = inner coaxial signal; outer shell terminal = coaxial shield (wire to Pico AGND / GND).", "https://www.amazon.com/s?k=BNC+female+to+screw+terminal+adapter"),
        ("gp8403_dac", "DFRobot Gravity GP8403 Dual-Channel 0–10V / 0–5V I2C DAC Module", "DFRobot / Guestgood", "DFR0971", "0–10V Dual I2C DAC", "Turnkey 12-bit dual-channel I2C DAC outputting true 0–5V or 0–10V industrial analog control signals (with built-in boost converter!) directly from Pico 3.3V I2C!", "VCC→3.3V–5V, GND→GND, SDA→GP4, SCL→GP5 (I2C 0x58–0x5F); VOUT0/VOUT1 deliver calibrated 0–10V to VFDs, valves, and MFCs.", "https://www.dfrobot.com/product-2613.html"),
    ]
    for slug, name, mfr, pn, val, desc, wiring, url in misc_basics:
        add_passive(
            f"passive_basic_{slug}",
            name, mfr, pn, val, desc, wiring,
            supply_voltage=val,
            purchase_url=url,
            vendor="Adafruit" if url else None,
        )

    # Interactive basic components (LEDs, Tactile Button, Buzzer) with default inline resistors!
    for color in ("Red", "Green", "Blue", "Yellow", "White"):
        cslug = color.lower()
        res_val = "220 Ω" if color in ("Red", "Yellow", "Green") else "100 Ω"
        res_id = "passive_res_220_ohm" if res_val == "220 Ω" else "passive_res_100_ohm"
        add_passive(
            f"passive_led_5mm_{cslug}",
            f"5mm Diffused {color} Indicator LED",
            "Generic / Adafruit",
            f"LED-5MM-{cslug.upper()}",
            f"{color} LED (~20mA max)",
            f"Standard 5mm through-hole {color} status LED driven directly from a Pico GPIO pin through a series current-limiting resistor.",
            f"Connect longer Anode (+) leg → {res_val} inline resistor → Pico GPIO; shorter Cathode (-) flat side → GND.",
            supply_voltage="3.3V GPIO (via series resistor)",
            kind="status_led",
            purchase_url="https://www.adafruit.com/product/299",
            vendor="Adafruit",
            pin_requirements=[make_pin_req("led", f"{color} LED Anode (via {res_val})", "digital_out", 15, ALL_GPIOS)],
            default_config=make_config("state", min_value=0.0, max_value=1.0),
            default_inline=[
                make_inline(
                    f"inl_led_{cslug}",
                    f"{res_val} 1/4W 1% Metal Film Resistor",
                    "resistor",
                    res_val,
                    "inline_series",
                    f"Limits LED current safely (~6–10 mA) between Pico GPIO and {color} LED Anode (+).",
                    catalog_id=res_id,
                    pin_role="led",
                    purchase_url="https://www.adafruit.com/product/4293",
                    vendor="Adafruit",
                )
            ],
            driver_hint="digital_out",
        )

    add_passive(
        "passive_tactile_button",
        "6mm Momentary Tactile Pushbutton Switch",
        "Omron / Adafruit",
        "ADA-367",
        "SPST Momentary",
        "Standard breadboard tactile pushbutton for manual override triggers, reset inputs, or limit switches.",
        "Wire one side to a Pico GPIO (internal pull-up enabled) and the opposite corner to GND; optional 10 kΩ external pull-up + 100 nF debounce cap.",
        supply_voltage="3.3V Logic",
        kind="digital_input",
        purchase_url="https://www.adafruit.com/product/367",
        vendor="Adafruit",
        pin_requirements=[make_pin_req("button", "Switch Input", "digital_in", 14, ALL_GPIOS)],
        default_config=make_config("state", min_value=0.0, max_value=1.0),
        default_inline=[
            make_inline(
                "inl_btn_cap",
                "100 nF (0.1 µF) 50V X7R Ceramic Capacitor",
                "capacitor",
                "100 nF",
                "decoupling",
                "Optional hardware switch debounce capacitor wired between GPIO and GND.",
                catalog_id="passive_cap_100nf",
                pin_role="button",
                purchase_url="https://www.adafruit.com/product/753",
                vendor="Adafruit",
            )
        ],
        driver_hint="digital_in_pullup",
    )

    add_passive(
        "passive_piezo_buzzer",
        "5V / 3.3V Passive Piezo Buzzer (PWM Tone)",
        "TDK / Adafruit",
        "ADA-160",
        "2–4 kHz Piezo",
        "Audible alert piezo transducer driven by a Pico PWM pin for local alarm beeps.",
        "Connect (+) pin via optional 100 Ω series resistor to a Pico PWM GPIO and (-) pin to GND.",
        supply_voltage="3.3V PWM",
        kind="pwm_output",
        purchase_url="https://www.adafruit.com/product/160",
        vendor="Adafruit",
        pin_requirements=[make_pin_req("pwm", "Piezo PWM Drive", "pwm", 16, ALL_GPIOS)],
        default_config=make_config("%", min_value=0.0, max_value=100.0, pwm_freq_hz=2700),
        default_inline=[
            make_inline(
                "inl_piezo_res",
                "100 Ω 1/4W 1% Metal Film Resistor",
                "resistor",
                "100 Ω",
                "inline_series",
                "Limits capacitive inrush current from Pico GPIO into piezo element.",
                catalog_id="passive_res_100_ohm",
                pin_role="pwm",
            )
        ],
        driver_hint="pwm_output",
    )

    return items


# ============================================================================
# 2. ADAFRUIT I2C ADDRESSES + WIPPERSNAPPER ENRICHMENT
# ============================================================================
def load_i2c_address_map() -> tuple[dict[str, list[str]], dict[str, list[str]]]:
    """Parses adafruit/I2C_Addresses (GitHub) -> (chip_key -> addrs, adafruit_pid -> addrs)."""
    repo_dir = CACHE_DIR / "I2C_Addresses"
    if not (repo_dir / ".git").exists():
        print("  [git] cloning adafruit/I2C_Addresses...")
        run_git(["clone", "--depth", "1", "https://github.com/adafruit/I2C_Addresses.git", str(repo_dir)])

    addr_map: dict[str, set[str]] = {}
    pid_map: dict[str, set[str]] = {}
    hex_re = re.compile(r"0x[0-9A-Fa-f]{2}")
    pid_re = re.compile(r"adafruit\.com/product/(\d+)")
    chip_re = re.compile(r"\b[A-Za-z]{2,6}[-_]?[0-9]{2,5}[A-Za-z0-9]*\b")
    for md in sorted(repo_dir.glob("*.md")):
        text = md.read_text(encoding="utf-8", errors="ignore")
        current_addr: str | None = None
        for line in text.splitlines():
            m_head = re.match(r"^#{1,4}\s*(0x[0-9A-Fa-f]{2})", line.strip())
            if m_head:
                current_addr = "0x" + m_head.group(1)[2:].upper()
                continue
            if current_addr and (line.strip().startswith("*") or line.strip().startswith("-")):
                for pm in pid_re.finditer(line):
                    pid_map.setdefault(pm.group(1), set()).add(current_addr)
                cleaned = re.sub(r"\[([^\]]+)\]\([^\)]+\)", r"\1", line)
                for tok in chip_re.findall(cleaned):
                    if tok.lower().startswith("0x"):
                        continue
                    key = re.sub(r"[^A-Z0-9]", "", tok.upper())
                    if len(key) >= 4:
                        addr_map.setdefault(key, set()).add(current_addr)
            elif not current_addr:
                addrs = hex_re.findall(line)
                if addrs:
                    for tok in chip_re.findall(line):
                        if tok.lower().startswith("0x"):
                            continue
                        key = re.sub(r"[^A-Z0-9]", "", tok.upper())
                        if len(key) >= 4:
                            for a in addrs:
                                addr_map.setdefault(key, set()).add("0x" + a[2:].upper())

    for chip_key, addrs in KNOWN_I2C_ADDRESSES.items():
        addr_map.setdefault(chip_key, set()).update(addrs)

    return (
        {k: sorted(v)[:6] for k, v in addr_map.items()},
        {k: sorted(v)[:6] for k, v in pid_map.items()},
    )


def lookup_i2c_addrs(name: str, part_number: str, addr_map: dict[str, list[str]]) -> list[str]:
    text = f"{part_number} {name}".upper()
    found: set[str] = set()
    for tok in re.findall(r"\b[A-Z][A-Z0-9]{0,5}[-_]?[0-9]{2,5}[A-Z0-9]*\b", text):
        norm = re.sub(r"[^A-Z0-9]", "", tok)
        if norm in addr_map:
            found.update(addr_map[norm])
        # Try stripping trailing package letters (e.g., SHT31DIS -> SHT31)
        m = re.match(r"^([A-Z][A-Z0-9]{0,4}[0-9]{2,5})", norm)
        if m and m.group(1) in addr_map:
            found.update(addr_map[m.group(1)])
    return sorted(found)[:6]


# ============================================================================
# 3. ADAFRUIT OFFICIAL PUBLIC PRODUCT API HARVESTER
# ============================================================================
ADAFRUIT_INCLUDE_CAT_IDS = {
    # Sensors & subcategories
    "35", "56", "57", "58", "59", "60", "61", "66", "68", "73", "106", "114", "115",
    "119", "521", "822", "897", "959",
    # Breakout boards & subcategories
    "42", "522", "524", "525", "526", "858", "859", "861", "862", "863", "864", "865", "866", "1013",
    # STEMMA / STEMMA QT
    "1005", "1018", "1019",
    # Components & Parts (passives, resistors, buttons, switches, ICs, encoders, heating/cooling)
    "54", "118", "153", "155", "156", "235", "236", "238", "239", "271", "334", "650", "837",
    # Power (converters, measurement, switches, wall supplies, solar)
    "44", "67", "137", "139", "140", "774",
    # NeoPixels / LEDs / Displays
    "168", "183", "184", "211", "275", "277", "1026", "400", "804", "958",
    # Robotics (motors, steppers, servos, solenoids)
    "229", "231", "232", "970", "973", "977",
    # Raspberry Pi HATs & Bonnets & Pimoroni
    "286", "953",
    # Wireless (RF, RFID/NFC, Bluetooth, Cellular)
    "55", "257", "281", "883",
}

ADAFRUIT_EXCLUDE_KEYWORDS = (
    "sticker", "t-shirt", "shirt", "hoodie", "plush", "plushie", "enamel pin", "patch",
    "coaster", "gift certificate", "book", "magazine", "coloring", "comic", "poster",
    "case for", "enclosure", "standoff", "screw", "brass", "nylon", "mounting", "bracket",
    "usb cable", "hdmi", "ethernet cable", "adapter cable", "jumper wire", "alligator",
    "heat shrink", "solder", "tweezers", "screwdriver", "pliers", "multimeter", "oscilloscope",
    "keycap", "key cap", "knob", "bezel", "faceplate", "diffuser", "lens", "tripod",
    "silicone cover", "protective", "carrying case", "storage box", "organizer", "tote",
    "clearance", "mystery box", "adabox", "classroom pack", "school pack", "gift pack",
    "breadboard trim", "copper tape", "conductive thread", "fabric", "sewing", "velcro",
    "slip ring", "extrusion", "wheel", "tire", "chassis", "gearbox kit", "bearing",
    "connector only", "header strip", "stacking header", "socket strip", "jst cable",
    "stemm qt cable", "stemma qt cable", "qwiic cable", "ribbon cable", "extension cable",
    "panel mount", "microsd card", "sd card", "battery holder", "aa battery", "coin cell",
    "lipo battery", "lithium ion", "heat sink", "heatsink", "thermal tape", "thermal pad",
    "antenna", "u.fl", "sma connector", "rp-sma", "pigtail", "coax", "proto-board", "perma-proto",
)


def classify_adafruit_product(name: str, cat_names: list[str], i2c_addrs: list[str]) -> tuple[str, str, list[dict[str, Any]], dict[str, Any], bool, str | None, str]:
    """Returns (mcuhive_category, kind, pin_reqs, default_cfg, is_inline, secondary_unit, driver_hint)."""
    low = name.lower()
    cats_low = " ".join(cat_names).lower()
    is_i2c = bool(i2c_addrs) or any(k in low or k in cats_low for k in ("i2c", "stemma qt", "qwiic"))
    is_spi = any(k in low for k in ("spi ", " spi", "tft", "e-ink", "eink", "epaper", "max31855", "max31856", "max31865", "rfm69", "rfm95", "lora", "mcp3008", "oled spi"))
    is_uart = any(k in low for k in ("gps", "gnss", "uart", "serial", "pm2.5", "pmsa003", "fingerprint", "lidar", "gsm", "lte", "cellular", "midi", "rs485", "rs232"))
    is_onewire = any(k in low for k in ("1-wire", "one-wire", "ds18b20", "dht11", "dht22", "am2302"))

    def i2c_pins():
        return [
            make_pin_req("sda", "I2C SDA", "i2c_sda", 4, I2C_SDA_GPIOS),
            make_pin_req("scl", "I2C SCL", "i2c_scl", 5, I2C_SCL_GPIOS),
        ]

    def spi_pins():
        return [
            make_pin_req("sck", "SPI SCK", "digital_out", 18, SPI_SCK_GPIOS),
            make_pin_req("mosi", "SPI MOSI (TX)", "digital_out", 19, SPI_TX_GPIOS),
            make_pin_req("miso", "SPI MISO (RX)", "digital_in", 16, SPI_RX_GPIOS, required=False),
            make_pin_req("cs", "SPI Chip Select (CS)", "digital_out", 17, ALL_GPIOS),
        ]

    def uart_pins():
        return [
            make_pin_req("tx", "UART TX", "digital_out", 0, UART_TX_GPIOS),
            make_pin_req("rx", "UART RX", "digital_in", 1, UART_RX_GPIOS),
        ]

    # Passive / basic components
    if any(k in low for k in ("resistor", "capacitor", "diode", "mosfet", "transistor", "optocoupler", "potentiometer", "trimpot", "level shifter", "logic level", "voltage regulator", "buck converter", "boost converter", "ldo", "polyfuse", "fuse")):
        is_inline = True
        if "potentiometer" in low or "trimpot" in low:
            return ("Passive & Basic Electronics", "analog_sensor", [make_pin_req("wiper", "Analog Wiper", "adc", 26, ADC_GPIOS)], make_config("%", scale=30.303), True, None, "adc_generic")
        return ("Passive & Basic Electronics", "passive_component", [], make_config("state", min_value=0, max_value=1), is_inline, None, "passive_inline")

    # Cooling / Fans / Heaters
    if any(k in low for k in ("fan controller", "emc2101", "emc2301", "cooling fan", "blower fan", "5v fan", "12v fan", "peltier", "heating pad")):
        pins = i2c_pins() if is_i2c else [make_pin_req("pwm", "PWM Speed/Heat Control", "pwm", 2, ALL_GPIOS)]
        return ("Cooling & Fans", "fan_controller", pins, make_config("%", min_value=0, max_value=100, pwm_freq_hz=25000), False, "RPM" if "fan" in low else None, "i2c_fan" if is_i2c else "pwm_fan")

    # Relays & Power Switches
    if any(k in low for k in ("relay", "power switch", "load switch", "solid state")):
        pins = i2c_pins() if is_i2c else [make_pin_req("signal", "Relay Trigger", "digital_out", 14, ALL_GPIOS)]
        return ("Switching & Relays", "relay_switch", pins, make_config("state", min_value=0, max_value=1), False, None, "i2c_relay" if is_i2c else "digital_out")

    # Temperature / Humidity / Pressure / Gas / Air Quality
    if any(k in low or k in cats_low for k in ("co2", "voc", "tvoc", "air quality", "gas sensor", "pm2.5", "particulate", "sgp", "scd", "ccs811", "ens160", "mq-")):
        pins = i2c_pins() if is_i2c else (uart_pins() if is_uart else [make_pin_req("out", "Analog Sensor Output", "adc", 26, ADC_GPIOS)])
        return ("Gas & Air Quality", "analog_sensor", pins, make_config("ppm", min_value=0, max_value=5000), False, None, "i2c_sensor" if is_i2c else "adc_generic")

    if any(k in low for k in ("temp", "thermistor", "thermocouple", "rtd", "pt100", "pt1000", "mcp9808", "tmp117", "tmp102", "adt7410", "mlx90614", "mlx90640", "amg8833", "bme280", "bme680", "bme688", "bmp280", "bmp388", "bmp390", "sht3", "sht4", "aht20", "htu21", "si7021", "hdc1080", "ds18b20", "dht22", "dht11")):
        if is_onewire:
            pins = [make_pin_req("data", "1-Wire / Data", "onewire", 6, ALL_GPIOS)]
            hint = "onewire_temp"
        elif is_i2c:
            pins = i2c_pins()
            hint = "i2c_climate"
        elif is_spi:
            pins = spi_pins()
            hint = "spi_temp"
        else:
            pins = [make_pin_req("vout", "Analog Voltage", "adc", 26, ADC_GPIOS)]
            hint = "adc_temp"
        sec = "%RH" if any(k in low for k in ("humid", "bme", "sht", "aht", "htu", "si70", "hdc", "dht")) else ("hPa" if any(k in low for k in ("bmp", "pressure", "baromet")) else None)
        return ("Temperature & Climate", "temperature_sensor", pins, make_config("°F", scale=1.8, offset=32.0, min_value=-40, max_value=250), False, sec, hint)

    if any(k in low or k in cats_low for k in ("barometric", "pressure", "altimeter", "dps310", "lps2", "mprls", "mpl3115", "ms8607")):
        pins = i2c_pins() if is_i2c else [make_pin_req("out", "Analog Output", "adc", 26, ADC_GPIOS)]
        return ("Temperature & Climate", "analog_sensor", pins, make_config("hPa", min_value=300, max_value=1100), False, "°F", "i2c_pressure" if is_i2c else "adc_generic")

    # Motion / IMU / Accelerometer / Gyro / Magnetometer
    if any(k in low or k in cats_low for k in ("accel", "gyro", "imu", "magnetometer", "compass", "dof", "mpu", "lsm6", "lsm303", "bno055", "bno085", "icm-", "adxl", "lis3", "lis2", "mmc56", "mlx90393")):
        pins = i2c_pins() if is_i2c else (spi_pins() if is_spi else [make_pin_req("x", "Analog Axis", "adc", 26, ADC_GPIOS)])
        return ("Motion & IMU", "analog_sensor", pins, make_config("g", min_value=-16, max_value=16), False, "°/s", "i2c_imu" if is_i2c else "spi_imu")

    # Distance / Proximity / Time-of-Flight / PIR
    if any(k in low or k in cats_low for k in ("time of flight", "tof", "vl53", "vl6180", "ultrasonic", "hc-sr04", "lidar", "proximity", "distance", "rangefinder", "vcnl", "apds")):
        pins = i2c_pins() if is_i2c else (uart_pins() if is_uart else [make_pin_req("trig", "Trigger", "digital_out", 14, ALL_GPIOS), make_pin_req("echo", "Echo", "digital_in", 15, ALL_GPIOS)])
        return ("Distance & Proximity", "analog_sensor", pins, make_config("mm", min_value=0, max_value=4000), False, None, "i2c_tof" if is_i2c else "ultrasonic")

    if any(k in low for k in ("pir ", "motion sensor", "reed switch", "hall effect", "tilt switch", "vibration", "limit switch", "microswitch", "break beam")):
        return ("Security & Inputs", "digital_input", [make_pin_req("signal", "Digital Trigger", "digital_in", 16, ALL_GPIOS)], make_config("state", min_value=0, max_value=1), False, None, "digital_in")

    # Optical / Light / Color / UV / Camera
    if any(k in low or k in cats_low for k in ("light sensor", "lux", "luminosity", "color sensor", "uv ", "spectral", "as7341", "as726", "tsl25", "bh1750", "veml", "ltr3", "tcs34725", "photocell", "photoresistor", "photodiode")):
        pins = i2c_pins() if is_i2c else [make_pin_req("out", "Analog Light Level", "adc", 26, ADC_GPIOS)]
        return ("Optical & Light", "analog_sensor", pins, make_config("lux", min_value=0, max_value=100000), False, None, "i2c_light" if is_i2c else "adc_generic")

    # Power / Current / Voltage / Battery Monitoring
    if any(k in low or k in cats_low for k in ("current sensor", "power monitor", "fuel gauge", "ina219", "ina260", "ina228", "ina237", "ina238", "ina3221", "max17048", "lc709203", "acs712", "watt")):
        pins = i2c_pins() if is_i2c else [make_pin_req("out", "Analog Current Output", "adc", 26, ADC_GPIOS)]
        return ("Power & Current Sensing", "analog_sensor", pins, make_config("mA", min_value=0, max_value=5000), False, "V", "i2c_power" if is_i2c else "adc_generic")

    # Liquid / Soil / Flow / Weight / Load Cell
    if any(k in low or k in cats_low for k in ("soil", "moisture", "water level", "liquid", "flow meter", "load cell", "strain gauge", "hx711", "nau7802", "ph sensor", "turbidity")):
        pins = i2c_pins() if is_i2c else [make_pin_req("out", "Sensor Output", "adc", 26, ADC_GPIOS)]
        unit = "g" if any(k in low for k in ("load cell", "weight", "hx711", "nau7802")) else "%"
        return ("Greenhouse & Power", "analog_sensor", pins, make_config(unit, min_value=0, max_value=1000), False, None, "i2c_sensor" if is_i2c else "adc_generic")

    # Motors / Servos / Solenoids / PWM Drivers
    if any(k in low or k in cats_low for k in ("motor driver", "stepper", "servo", "drv88", "tb6612", "l298", "l293", "tmc22", "a4988", "pca9685", "solenoid", "dc motor", "gear motor", "actuator", "pump", "valve")):
        pins = i2c_pins() if is_i2c else [
            make_pin_req("in1", "Drive PWM / IN1", "pwm", 12, ALL_GPIOS),
            make_pin_req("in2", "Direction / IN2", "pwm", 13, ALL_GPIOS, required=False),
        ]
        return ("Motors, Servos & Actuators", "pwm_output", pins, make_config("%", min_value=0, max_value=100, pwm_freq_hz=1000), False, None, "i2c_motor" if is_i2c else "pwm_motor")

    # NeoPixels / LEDs / Displays
    if any(k in low or k in cats_low for k in ("neopixel", "dotstar", "ws2812", "sk6812", "apa102", "led strip", "led ring", "led matrix", "led driver", "is31fl", "ht16k33", "tlc59")):
        pins = i2c_pins() if is_i2c else [make_pin_req("din", "Data Signal (DIN)", "pwm", 15, ALL_GPIOS)]
        return ("Lighting & PWM", "pwm_output", pins, make_config("%", min_value=0, max_value=100, pwm_freq_hz=1000), False, None, "i2c_led" if is_i2c else "neopixel_pio")

    if any(k in low or k in cats_low for k in ("oled", "lcd", "tft", "e-ink", "eink", "epaper", "display", "7-segment", "alphanumeric", "ssd1306", "sh1107", "st7789", "ili9341")):
        pins = i2c_pins() if is_i2c else spi_pins()
        return ("Displays & Indicators", "pwm_output", pins, make_config("%", min_value=0, max_value=100), False, None, "i2c_display" if is_i2c else "spi_display")

    # ADC / DAC / GPIO Expanders / RTC / Storage
    if any(k in low or k in cats_low for k in ("adc", "dac", "ads1115", "ads1015", "mcp4725", "mcp4728", "pcf8591", "mcp3008", "mcp23017", "mcp23008", "pcf8574", "pcf8575", "aw9523", "seesaw", "expander", "multiplexer", "tca9548", "pca954", "rtc", "ds3231", "pcf8523", "ds1307")):
        pins = i2c_pins() if is_i2c or not is_spi else spi_pins()
        return ("ADC, DAC & IO Expanders", "analog_sensor", pins, make_config("V", min_value=0, max_value=3.3), False, None, "i2c_expander" if is_i2c else "spi_adc")

    # Touch / Buttons / Switches / Encoders / Audio
    if any(k in low or k in cats_low for k in ("touch", "mpr121", "cap1188", "rotary encoder", "button", "switch", "keypad", "joystick", "thumbstick")):
        pins = i2c_pins() if is_i2c else [make_pin_req("signal", "Input Signal", "digital_in", 14, ALL_GPIOS)]
        return ("Security & Inputs", "digital_input", pins, make_config("state", min_value=0, max_value=1), False, None, "i2c_input" if is_i2c else "digital_in")

    if any(k in low or k in cats_low for k in ("microphone", "audio", "speaker", "amplifier", "buzzer", "i2s", "max98357", "pam8302", "sound")):
        pins = i2c_pins() if is_i2c else [make_pin_req("signal", "Audio / I2S / Analog", "adc", 26, ADC_GPIOS)]
        return ("Audio & Sound", "analog_sensor", pins, make_config("dB", min_value=0, max_value=120), False, None, "audio_io")

    # RF / GPS / RFID / NFC / Comms
    if any(k in low or k in cats_low for k in ("gps", "gnss", "rfid", "nfc", "pn532", "lora", "rfm69", "rfm95", "can bus", "mcp2515", "rs485", "ir receiver", "infrared", "cellular", "bluetooth")):
        pins = i2c_pins() if is_i2c else (spi_pins() if is_spi else uart_pins())
        return ("RF, GPS & Communications", "digital_input", pins, make_config("state", min_value=0, max_value=1), False, None, "comms_bus")

    # Power Supplies & Converters
    if any(k in low or k in cats_low for k in ("power supply", "wall adapter", "solar panel", "charger", "ubec", "converter", "powerboost")):
        return ("Power Supplies & Regulators", "passive_component", [], make_config("V", min_value=0, max_value=24), True, None, "power_supply")

    # Fallback breakout/sensor
    pins = i2c_pins() if is_i2c else (spi_pins() if is_spi else [make_pin_req("signal", "GPIO Signal", "digital_in", 14, ALL_GPIOS)])
    return ("Sensors & Breakouts", "analog_sensor" if is_i2c else "digital_input", pins, make_config("value", min_value=0, max_value=100), False, None, "i2c_generic" if is_i2c else "gpio_generic")


def build_adafruit_catalog(addr_map: dict[str, list[str]], pid_addr_map: dict[str, list[str]]) -> list[dict[str, Any]]:
    prod_path = fetch_cached("adafruit_products.json", "https://www.adafruit.com/api/products")
    cat_path = fetch_cached("adafruit_categories.json", "https://www.adafruit.com/api/categories")

    products = json.loads(prod_path.read_text(encoding="utf-8", errors="ignore"))
    categories = json.loads(cat_path.read_text(encoding="utf-8", errors="ignore"))

    # Map product_id -> list of category IDs and names
    pid_cats: dict[str, set[str]] = {}
    pid_cat_names: dict[str, list[str]] = {}

    def walk_cat(cat_list: list[dict[str, Any]]) -> None:
        for c in cat_list:
            cid = str(c.get("category_id", ""))
            cname = str(c.get("category_name", "")).strip()
            for p in c.get("products") or []:
                pid = str(p.get("product_id", ""))
                if pid:
                    pid_cats.setdefault(pid, set()).add(cid)
                    if cname and cname not in pid_cat_names.setdefault(pid, []):
                        pid_cat_names[pid].append(cname)
            subs = c.get("subcategories")
            if isinstance(subs, list):
                walk_cat(subs)

    walk_cat(categories)

    results: list[dict[str, Any]] = []
    for p in products:
        pid = str(p.get("product_id", "")).strip()
        if not pid or pid in FLAGSHIP_ADA_PIDS:
            continue
        # Skip discontinued or virtual products
        if str(p.get("discontinue_status", "")).strip().lower() not in ("", "0", "none", "null", "false"):
            continue
        if str(p.get("products_virtual", "0")).strip() == "1":
            continue

        name = re.sub(r"\s+", " ", str(p.get("product_name", "")).strip())
        if not name or len(name) < 4:
            continue

        low = name.lower()
        if any(bad in low for bad in ADAFRUIT_EXCLUDE_KEYWORDS):
            continue

        master_cat = str(p.get("product_master_category", ""))
        cids = set(pid_cats.get(pid, set()))
        if master_cat:
            cids.add(master_cat)
        if not (cids & ADAFRUIT_INCLUDE_CAT_IDS):
            continue

        cnames = pid_cat_names.get(pid, [])
        mfr = str(p.get("product_manufacturer") or "Adafruit").strip() or "Adafruit"
        mpn = str(p.get("product_mpn") or f"ADA-{pid}").strip() or f"ADA-{pid}"
        url = str(p.get("product_url") or f"https://www.adafruit.com/product/{pid}").strip()
        img = str(p.get("product_image") or "").strip() or None
        i2c_addrs = sorted(set(lookup_i2c_addrs(name, mpn, addr_map)) | set(pid_addr_map.get(pid, [])))[:6]

        cat_label, kind, pin_reqs, default_cfg, is_inline, sec_unit, hint = classify_adafruit_product(name, cnames, i2c_addrs)

        # Smart supply voltage & wiring notes
        is_stemma_qt = "stemma qt" in low or "qwiic" in low
        supply_v = "3.3V–5V DC (STEMMA QT / Qwiic)" if is_stemma_qt else ("5V–12V External + 3.3V Logic" if cat_label in ("Motors, Servos & Actuators", "Switching & Relays", "Cooling & Fans") else "3.3V Logic (Pico 3V3 Pin 36)")
        if is_stemma_qt:
            wiring = f"Connect via STEMMA QT / Qwiic I2C (3V3 → Pin 36, GND → Pin 38, SDA → GP4, SCL → GP5)."
            if i2c_addrs:
                wiring += f" Default I2C address: {', '.join(i2c_addrs)}."
        elif pin_reqs and pin_reqs[0]["mode"] == "i2c_sda":
            wiring = f"Wire VIN → Pico 3V3 (Pin 36), GND → Pin 38, SDA → GP4, SCL → GP5."
            if i2c_addrs:
                wiring += f" I2C address: {', '.join(i2c_addrs)}."
        elif is_inline:
            wiring = "Attach inline on a Pico GPIO pin or across the 3.3V/5V/12V power rail as needed for your circuit."
        else:
            pin_summary = ", ".join(f"{pr['label']} → GP{pr['recommended_gpio']}" for pr in pin_reqs)
            wiring = f"Power from appropriate rail with shared Pico GND (Pin 38). Connect {pin_summary}." if pin_summary else "Connect to your Pico circuit per manufacturer pinout."

        default_inline: list[dict[str, Any]] = []
        if "neopixel" in low or "ws2812" in low:
            default_inline.append(make_inline("inl_np_res", "330 Ω 1/4W 1% Metal Film Resistor", "resistor", "330 Ω", "inline_series", "Data-line protection resistor between Pico GPIO and NeoPixel DIN.", catalog_id="passive_res_330_ohm", pin_role="din"))
            default_inline.append(make_inline("inl_np_cap", "1000 µF 16V–25V Electrolytic Capacitor", "capacitor", "1000 µF", "decoupling", "Inrush suppression across +5V and GND at the LED strip power feed.", catalog_id="passive_cap_1000uf_elec", pin_role="power"))
        elif "ds18b20" in low or "1-wire" in low:
            default_inline.append(make_inline("inl_1w_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "Required 1-Wire data pull-up between DQ pin and 3V3.", catalog_id="passive_res_4_7k", pin_role="data"))

        cat_trail = " / ".join(cnames[:3]) if cnames else cat_label
        desc = f"{name}. Adafruit catalog module ({cat_trail})."
        if i2c_addrs:
            desc += f" I2C addr: {', '.join(i2c_addrs)}."

        results.append({
            "id": f"ada_{pid}",
            "name": name,
            "manufacturer": mfr,
            "part_number": mpn,
            "category": cat_label,
            "kind": kind,
            "description": desc,
            "supply_voltage": supply_v,
            "wiring_notes": wiring,
            "formula_description": f"Bus/Mode: {hint}" + (f" · I2C {', '.join(i2c_addrs)}" if i2c_addrs else ""),
            "driver_hint": hint,
            "purchase_url": url,
            "vendor": "Adafruit",
            "datasheet_url": None,
            "image_url": img,
            "i2c_addresses": i2c_addrs,
            "source": "Adafruit",
            "electrical_value": None,
            "is_inline_part": is_inline,
            "pin_requirements": pin_reqs,
            "companion_hardware": [],
            "default_inline_components": default_inline,
            "default_config": default_cfg,
            "secondary_unit": sec_unit,
            "custom": False,
        })

    return results


# ============================================================================
# 4. KICAD & SPARKFUN SYMBOL LIBRARY PARSER (THOUSANDS OF REAL ICs & PARTS)
# ============================================================================
KICAD_LIBRARIES: list[tuple[str, str, str, bool]] = [
    # (symdir_name, mcuhive_category, default_kind, is_inline_part)
    ("Sensor_Temperature.kicad_symdir", "Temperature & Climate", "temperature_sensor", False),
    ("Sensor_Humidity.kicad_symdir", "Temperature & Climate", "temperature_sensor", False),
    ("Sensor_Pressure.kicad_symdir", "Temperature & Climate", "analog_sensor", False),
    ("Sensor_Gas.kicad_symdir", "Gas & Air Quality", "analog_sensor", False),
    ("Sensor_Motion.kicad_symdir", "Motion & IMU", "analog_sensor", False),
    ("Sensor_Magnetic.kicad_symdir", "Motion & IMU", "analog_sensor", False),
    ("Sensor_Optical.kicad_symdir", "Optical & Light", "analog_sensor", False),
    ("Sensor_Proximity.kicad_symdir", "Distance & Proximity", "analog_sensor", False),
    ("Sensor_Distance.kicad_symdir", "Distance & Proximity", "analog_sensor", False),
    ("Sensor_Current.kicad_symdir", "Power & Current Sensing", "analog_sensor", False),
    ("Sensor_Energy.kicad_symdir", "Power & Current Sensing", "analog_sensor", False),
    ("Sensor_Voltage.kicad_symdir", "Power & Current Sensing", "analog_sensor", False),
    ("Sensor_Audio.kicad_symdir", "Audio & Sound", "analog_sensor", False),
    ("Sensor_Touch.kicad_symdir", "Security & Inputs", "digital_input", False),
    ("Sensor.kicad_symdir", "Sensors & Breakouts", "analog_sensor", False),
    ("Driver_Motor.kicad_symdir", "Motors, Servos & Actuators", "pwm_output", False),
    ("Driver_LED.kicad_symdir", "Lighting & PWM", "pwm_output", False),
    ("Driver_FET.kicad_symdir", "Motors, Servos & Actuators", "pwm_output", False),
    ("Driver_Display.kicad_symdir", "Displays & Indicators", "pwm_output", False),
    ("Display_Character.kicad_symdir", "Displays & Indicators", "pwm_output", False),
    ("Display_Graphic.kicad_symdir", "Displays & Indicators", "pwm_output", False),
    ("Analog_ADC.kicad_symdir", "ADC, DAC & IO Expanders", "analog_sensor", False),
    ("Analog_DAC.kicad_symdir", "ADC, DAC & IO Expanders", "pwm_output", False),
    ("Interface_Expansion.kicad_symdir", "ADC, DAC & IO Expanders", "digital_input", False),
    ("Relay.kicad_symdir", "Switching & Relays", "relay_switch", False),
    ("Relay_SolidState.kicad_symdir", "Switching & Relays", "relay_switch", False),
    ("Isolator.kicad_symdir", "Passive & Basic Electronics", "passive_component", True),
    ("Regulator_Linear.kicad_symdir", "Power Supplies & Regulators", "passive_component", True),
    ("Regulator_Switching.kicad_symdir", "Power Supplies & Regulators", "passive_component", True),
    ("Transistor_FET.kicad_symdir", "Passive & Basic Electronics", "passive_component", True),
    ("Transistor_BJT.kicad_symdir", "Passive & Basic Electronics", "passive_component", True),
    ("Diode.kicad_symdir", "Passive & Basic Electronics", "passive_component", True),
]

PROP_RE = re.compile(r'\(property\s+"([^"]+)"\s+"((?:[^"\\]|\\.)*)"')
EXTENDS_RE = re.compile(r'\(extends\s+"([^"]+)"\)')
PIN_NAME_RE = re.compile(r'\(pin\s+[a-z_]+\s+[a-z_]+.*?\(name\s+"([^"]+)"', re.S)
TOP_SYMBOL_RE = re.compile(r'^\t\(symbol\s+"([^"]+)"', re.M)


def parse_kicad_sym_file(text: str) -> list[dict[str, Any]]:
    """Lightweight fast parser for KiCad v6-v10 .kicad_sym files."""
    symbols: list[dict[str, Any]] = []
    # Split on top-level `(symbol "Name"` (single tab or 2 spaces indent)
    matches = list(re.finditer(r'(?m)^(?:\t|  )\(symbol\s+"([^"]+)"', text))
    for idx, m in enumerate(matches):
        name = m.group(1)
        # Skip sub-units like Foo_0_1
        if re.search(r"_\d+_\d+$", name):
            continue
        start = m.start()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        block = text[start:end]

        props: dict[str, str] = {}
        for pm in PROP_RE.finditer(block):
            k = pm.group(1)
            v = pm.group(2).replace('\\"', '"').replace("\\n", " ").strip()
            if k not in props:
                props[k] = v

        ext_m = EXTENDS_RE.search(block)
        extends = ext_m.group(1) if ext_m else None
        pins = []
        for pin_m in PIN_NAME_RE.finditer(block):
            pn = pin_m.group(1).strip()
            if pn and pn != "~" and pn not in pins:
                pins.append(pn)

        symbols.append({
            "name": name,
            "extends": extends,
            "description": props.get("Description") or props.get("ki_description") or "",
            "keywords": props.get("ki_keywords") or "",
            "datasheet": props.get("Datasheet") or "",
            "footprint": props.get("Footprint") or "",
            "prod_id": props.get("PROD_ID") or "",
            "pins": pins,
        })
    return symbols


def infer_pins_from_kicad(
    sym_name: str,
    desc: str,
    pin_names: list[str],
    cat: str,
    default_kind: str,
    is_inline: bool,
    i2c_addrs: list[str],
) -> tuple[str, list[dict[str, Any]], dict[str, Any], str, list[dict[str, Any]]]:
    p_up = {p.upper().strip("~/{}") for p in pin_names}
    d_low = f"{sym_name} {desc}".lower()

    has_i2c = (
        any(p in p_up for p in ("SDA", "SDI/SDA", "SDA/SDI", "I2C_SDA"))
        and any(p in p_up for p in ("SCL", "SCK/SCL", "SCL/SCK", "SCLK/SCL"))
    ) or "i2c" in d_low or "smbus" in d_low or bool(i2c_addrs)

    has_spi = (
        any(p in p_up for p in ("MOSI", "SDI", "DIN", "SDO", "MISO"))
        and any(p in p_up for p in ("SCK", "SCLK", "CLK"))
        and any(p in p_up for p in ("CS", "CSB", "NSS", "SS", "CE", "SYNC"))
    ) or " spi" in d_low or "spi " in d_low

    has_onewire = "1-wire" in d_low or "one-wire" in d_low or "DQ" in p_up
    has_uart = ("TX" in p_up and "RX" in p_up) or ("TXD" in p_up and "RXD" in p_up) or "uart" in d_low

    default_inline: list[dict[str, Any]] = []

    if is_inline:
        return (default_kind, [], make_config("state", min_value=0, max_value=1), "passive_ic", default_inline)

    if cat == "Switching & Relays":
        default_inline = [
            make_inline("inl_rel_flyback", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", "Place anti-parallel across relay coil (cathode to +V) to suppress inductive kickback.", catalog_id="passive_diode_1n4007", pin_role="coil"),
            make_inline("inl_rel_bjt", "2N2222A NPN BJT Transistor (40V 600mA)", "transistor", "2N2222A", "inline_series", "Low-side transistor switch so the Pico GPIO doesn't drive the relay coil directly.", catalog_id="passive_trans_2n2222a", pin_role="coil"),
            make_inline("inl_rel_res", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Base current-limiting resistor between Pico GPIO and 2N2222A base.", catalog_id="passive_res_1k", pin_role="coil"),
        ]
        if "solid" in d_low or "ssr" in d_low or "triac" in d_low:
            default_inline = [
                make_inline("inl_ssr_res", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", "Limits input LED current into solid-state relay from 3.3V Pico GPIO.", catalog_id="passive_res_220_ohm", pin_role="coil"),
            ]
        return (
            "relay_switch",
            [make_pin_req("coil", "Relay Control Input", "digital_out", 14, ALL_GPIOS)],
            make_config("state", min_value=0, max_value=1),
            "digital_out",
            default_inline,
        )

    if has_i2c:
        default_inline = [
            make_inline("inl_i2c_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "Pull-up resistors from SDA and SCL to 3V3 (omit if breakout board already includes pull-ups).", catalog_id="passive_res_4_7k", pin_role="sda", quantity=2),
            make_inline("inl_ic_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Place across VCC and GND close to the IC.", catalog_id="passive_cap_100nf", pin_role="power"),
        ]
        unit = "°F" if default_kind == "temperature_sensor" else ("hPa" if "pressure" in d_low else ("mA" if "current" in d_low else ("lux" if "light" in d_low or "lux" in d_low else "value")))
        cfg = make_config(unit, scale=1.8 if unit == "°F" else 1.0, offset=32.0 if unit == "°F" else 0.0)
        return (
            default_kind,
            [
                make_pin_req("sda", "I2C SDA", "i2c_sda", 4, I2C_SDA_GPIOS),
                make_pin_req("scl", "I2C SCL", "i2c_scl", 5, I2C_SCL_GPIOS),
            ],
            cfg,
            "i2c_ic",
            default_inline,
        )

    if has_onewire:
        default_inline = [
            make_inline("inl_1w_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "Required 1-Wire pull-up between DQ and 3V3.", catalog_id="passive_res_4_7k", pin_role="dq"),
        ]
        return (
            default_kind,
            [make_pin_req("dq", "1-Wire DQ", "onewire", 6, ALL_GPIOS)],
            make_config("°F", scale=1.8, offset=32.0),
            "onewire_ic",
            default_inline,
        )

    if has_spi:
        default_inline = [
            make_inline("inl_spi_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "VCC/GND bypass capacitor close to IC.", catalog_id="passive_cap_100nf", pin_role="power"),
        ]
        return (
            default_kind,
            [
                make_pin_req("sck", "SPI SCK", "digital_out", 18, SPI_SCK_GPIOS),
                make_pin_req("mosi", "SPI MOSI", "digital_out", 19, SPI_TX_GPIOS),
                make_pin_req("miso", "SPI MISO", "digital_in", 16, SPI_RX_GPIOS, required=False),
                make_pin_req("cs", "SPI CS", "digital_out", 17, ALL_GPIOS),
            ],
            make_config("°F" if default_kind == "temperature_sensor" else "value"),
            "spi_ic",
            default_inline,
        )

    if has_uart:
        return (
            default_kind,
            [
                make_pin_req("tx", "UART TX", "digital_out", 0, UART_TX_GPIOS),
                make_pin_req("rx", "UART RX", "digital_in", 1, UART_RX_GPIOS),
            ],
            make_config("value"),
            "uart_ic",
            [make_inline("inl_uart_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "VCC/GND decoupling cap.", catalog_id="passive_cap_100nf", pin_role="power")],
        )

    if cat == "Motors, Servos & Actuators":
        pins = []
        if "STEP" in p_up and "DIR" in p_up:
            pins = [
                make_pin_req("step", "STEP Pulse", "pwm", 12, ALL_GPIOS),
                make_pin_req("dir", "DIR Direction", "digital_out", 13, ALL_GPIOS),
                make_pin_req("en", "Enable (/EN)", "digital_out", 14, ALL_GPIOS, required=False),
            ]
        else:
            pins = [
                make_pin_req("in1", "PWM / IN1", "pwm", 12, ALL_GPIOS),
                make_pin_req("in2", "Direction / IN2", "pwm", 13, ALL_GPIOS, required=False),
            ]
        default_inline = [
            make_inline("inl_mot_cap", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF", "decoupling", "Bulk decoupling cap across motor driver VMOT and GND.", catalog_id="passive_cap_100uf_elec", pin_role="power"),
        ]
        return ("pwm_output", pins, make_config("%", min_value=0, max_value=100, pwm_freq_hz=20000), "motor_driver_ic", default_inline)

    if default_kind in ("temperature_sensor", "analog_sensor"):
        default_inline = [
            make_inline("inl_ana_dec", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Decoupling cap across VCC and GND for clean ADC readings.", catalog_id="passive_cap_100nf", pin_role="power"),
        ]
        return (
            default_kind,
            [make_pin_req("vout", "Analog Output (ADC)", "adc", 26, ADC_GPIOS)],
            make_config("°F" if default_kind == "temperature_sensor" else "V", min_value=0, max_value=3.3),
            "adc_ic",
            default_inline,
        )

    return (
        default_kind,
        [make_pin_req("signal", "GPIO Signal", "pwm" if default_kind == "pwm_output" else "digital_in", 14, ALL_GPIOS)],
        make_config("state", min_value=0, max_value=1),
        "gpio_ic",
        [],
    )


def guess_manufacturer_from_datasheet(url: str, desc: str) -> str:
    u = url.lower()
    mapping = [
        ("ti.com", "Texas Instruments"),
        ("analog.com", "Analog Devices"),
        ("microchip.com", "Microchip"),
        ("st.com", "STMicroelectronics"),
        ("bosch-sensortec", "Bosch Sensortec"),
        ("sensirion.com", "Sensirion"),
        ("infineon.com", "Infineon"),
        ("nxp.com", "NXP"),
        ("onsemi.com", "onsemi"),
        ("vishay.com", "Vishay"),
        ("maximintegrated", "Analog Devices / Maxim"),
        ("silabs.com", "Silicon Labs"),
        ("allegromicro", "Allegro MicroSystems"),
        ("melexis.com", "Melexis"),
        ("ams.com", "ams OSRAM"),
        ("ams-osram", "ams OSRAM"),
        ("tdk.com", "TDK / InvenSense"),
        ("invensense", "TDK / InvenSense"),
        ("rohm", "ROHM"),
        ("diodes.com", "Diodes Inc."),
        ("nexperia.com", "Nexperia"),
        ("omron", "Omron"),
        ("panasonic", "Panasonic"),
        ("te.com", "TE Connectivity"),
        ("honeywell", "Honeywell"),
        ("renesas", "Renesas"),
        ("monolithicpower", "Monolithic Power Systems"),
        ("trinamic", "Analog Devices / Trinamic"),
        ("toshiba", "Toshiba"),
        ("sharp", "Sharp"),
        ("liteon", "Lite-On"),
        ("broadcom", "Broadcom"),
        ("sparkfun", "SparkFun"),
        ("adafruit", "Adafruit"),
        ("pololu", "Pololu"),
    ]
    for dom, name in mapping:
        if dom in u:
            return name
    dl = desc.lower()
    for kw, name in (("bosch", "Bosch Sensortec"), ("sensirion", "Sensirion"), ("texas instruments", "Texas Instruments"), ("microchip", "Microchip"), ("stmicro", "STMicroelectronics"), ("omron", "Omron"), ("trinamic", "Trinamic")):
        if kw in dl:
            return name
    return "Industry Standard IC"


def build_kicad_catalog(addr_map: dict[str, list[str]], max_per_passive_lib: int = 120) -> list[dict[str, Any]]:
    repo_dir = CACHE_DIR / "kicad-symbols"
    lib_names = [x[0] for x in KICAD_LIBRARIES]
    if not (repo_dir / ".git").exists():
        print("  [git] sparse-cloning gitlab.com/kicad/libraries/kicad-symbols...")
        run_git([
            "clone", "--depth", "1", "--filter=blob:none", "--sparse",
            "https://gitlab.com/kicad/libraries/kicad-symbols.git",
            str(repo_dir),
        ])
        run_git(["sparse-checkout", "set", *lib_names], cwd=repo_dir)

    results: list[dict[str, Any]] = []
    seen_norm: set[str] = set()

    for symdir_name, mcuhive_cat, default_kind, is_inline in KICAD_LIBRARIES:
        symdir = repo_dir / symdir_name
        if not symdir.exists():
            continue

        # Parse all symbols in this library first so we can resolve (extends "Parent")
        raw_syms: dict[str, dict[str, Any]] = {}
        for f in sorted(symdir.glob("*.kicad_sym")):
            for s in parse_kicad_sym_file(f.read_text(encoding="utf-8", errors="ignore")):
                raw_syms[s["name"]] = s

        added_in_lib = 0
        for sname, s in raw_syms.items():
            # Skip generic template symbols with no real part number
            if sname.startswith(("Q_", "D_", "R_", "C_", "LED_", "Relay_", "Motor_", "SW_")) and not s["datasheet"].startswith("http"):
                continue
            desc = s["description"]
            ds = s["datasheet"] if s["datasheet"].startswith("http") else None
            pins = list(s["pins"])

            # Inherit missing pins / datasheet / description from parent
            parent_name = s["extends"]
            hop = 0
            while parent_name and parent_name in raw_syms and hop < 3:
                parent = raw_syms[parent_name]
                if not pins:
                    pins = list(parent["pins"])
                if not desc:
                    desc = parent["description"]
                if not ds and parent["datasheet"].startswith("http"):
                    ds = parent["datasheet"]
                parent_name = parent["extends"]
                hop += 1

            if not desc or len(desc) < 6:
                continue

            # Deduplicate package-only variants (e.g., ADS1115IDGS vs ADS1115IRUG -> keep first clean base)
            base_key = re.sub(r"[-_](SOIC|TSSOP|MSOP|QFN|DFN|SOT|DIP|TO\d+|WLP|BGA|LGA|VQFN|WQFN|TQFP|LQFP)[A-Z0-9-]*$", "", sname, flags=re.I)
            norm_key = f"{mcuhive_cat}:{base_key.upper()}"
            if norm_key in seen_norm:
                continue
            seen_norm.add(norm_key)

            # Cap huge passive/transistor/diode/regulator libs so sensors & controllers dominate signal
            if is_inline and added_in_lib >= max_per_passive_lib:
                continue

            i2c_addrs = lookup_i2c_addrs(desc, sname, addr_map)
            analyzed = analyze_raw_pinout(
                sname, desc, pins, mcuhive_cat, default_kind, is_inline, i2c_addrs
            )
            kind = analyzed["kind"]
            pin_reqs = analyzed["pin_requirements"]
            default_cfg = analyzed["default_config"]
            hint = analyzed["driver_hint"]
            default_inline = analyzed["default_inline"]
            pin_guide = analyzed["pin_guide"]
            wiring = analyzed["wiring_notes"]
            mfr = guess_manufacturer_from_datasheet(ds or "", desc)
            # Clean title: "BMP280 — Absolute Barometric Pressure Sensor"
            short_desc = desc.split(",")[0].strip()
            display_name = f"{sname} — {short_desc}" if short_desc and short_desc.lower() != sname.lower() else sname
            if len(display_name) > 96:
                display_name = display_name[:93].rstrip() + "…"

            # Extract compact electrical value for inline/passive ICs
            elec_val = None
            if is_inline:
                m_val = re.search(r"\b(\d+(?:\.\d+)?\s*(?:V|mV|A|mA|kV|W|Ω|kΩ|MΩ|uF|µF|nF|pF))\b", desc)
                elec_val = m_val.group(1) if m_val else short_desc[:32]

            results.append({
                "id": f"kc_{slugify(symdir_name.replace('.kicad_symdir', ''))}_{slugify(sname)}",
                "name": display_name,
                "manufacturer": mfr,
                "part_number": sname,
                "category": mcuhive_cat,
                "kind": kind,
                "description": desc,
                "supply_voltage": analyzed["supply_voltage"] if not is_inline else (elec_val or "See datasheet"),
                "wiring_notes": wiring,
                "formula_description": f"Interface: {hint}" + (f" · I2C {', '.join(i2c_addrs)}" if i2c_addrs else ""),
                "driver_hint": hint,
                "purchase_url": None,
                "vendor": None,
                "datasheet_url": ds,
                "image_url": None,
                "i2c_addresses": i2c_addrs,
                "source": "KiCad",
                "electrical_value": elec_val,
                "is_inline_part": is_inline,
                "pin_requirements": pin_reqs,
                "pin_guide": pin_guide,
                "companion_hardware": [],
                "default_inline_components": default_inline,
                "default_config": default_cfg,
                "secondary_unit": None,
                "custom": False,
            })
            added_in_lib += 1

    return results


# ============================================================================
# 5. SPARKFUN KICAD LIBRARIES HARVESTER
# ============================================================================
SPARKFUN_LIBS: list[tuple[str, str, str, bool]] = [
    ("symbols/SparkFun-Sensor.kicad_sym", "Sensors & Breakouts", "analog_sensor", False),
    ("symbols/SparkFun-Display.kicad_sym", "Displays & Indicators", "pwm_output", False),
    ("symbols/SparkFun-Electromechanical.kicad_sym", "Switching & Relays", "relay_switch", False),
    ("symbols/SparkFun-GNSS.kicad_sym", "RF, GPS & Communications", "digital_input", False),
    ("symbols/SparkFun-RF.kicad_sym", "RF, GPS & Communications", "digital_input", False),
    ("symbols/SparkFun-Regulator.kicad_sym", "Power Supplies & Regulators", "passive_component", True),
    ("symbols/SparkFun-DiscreteSemi.kicad_sym", "Passive & Basic Electronics", "passive_component", True),
    ("symbols/SparkFun-IC-Conversion.kicad_sym", "ADC, DAC & IO Expanders", "analog_sensor", False),
    ("symbols/SparkFun-IC-Power.kicad_sym", "Power & Current Sensing", "analog_sensor", False),
    ("symbols/SparkFun-LED.kicad_sym", "Lighting & PWM", "status_led", True),
]


def build_sparkfun_catalog(addr_map: dict[str, list[str]], existing_pns: set[str]) -> list[dict[str, Any]]:
    repo_dir = CACHE_DIR / "SparkFun-KiCad-Libraries"
    if not (repo_dir / ".git").exists():
        print("  [git] cloning sparkfun/SparkFun-KiCad-Libraries...")
        run_git([
            "clone", "--depth", "1", "--filter=blob:none", "--sparse",
            "https://github.com/sparkfun/SparkFun-KiCad-Libraries.git",
            str(repo_dir),
        ])
        run_git(["sparse-checkout", "set", "symbols"], cwd=repo_dir)

    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    for rel_path, default_cat, default_kind, is_inline in SPARKFUN_LIBS:
        fp = repo_dir / rel_path
        if not fp.exists():
            continue
        for s in parse_kicad_sym_file(fp.read_text(encoding="utf-8", errors="ignore")):
            sname = s["name"].strip()
            desc = s["description"].strip()
            if not sname or len(sname) < 3 or not desc or len(desc) < 8:
                continue
            # Clean SparkFun symbol prefixes/suffixes
            clean_pn = re.sub(r"^[A-Z]+_", "", sname) if sname.startswith(("SEN_", "IC_", "LED_")) else sname
            norm = re.sub(r"[^A-Z0-9]", "", clean_pn.upper())
            if not norm or norm in seen or norm in existing_pns:
                continue
            seen.add(norm)

            i2c_addrs = lookup_i2c_addrs(desc, clean_pn, addr_map)
            # Refine category using description
            cat = default_cat
            dl = f"{sname} {desc}".lower()
            if "temp" in dl or "humid" in dl or "baromet" in dl or "pressure" in dl:
                cat = "Temperature & Climate"
            elif "accel" in dl or "gyro" in dl or "imu" in dl or "magnet" in dl:
                cat = "Motion & IMU"
            elif "gas" in dl or "co2" in dl or "voc" in dl:
                cat = "Gas & Air Quality"
            elif "light" in dl or "lux" in dl or "color" in dl or "ir " in dl:
                cat = "Optical & Light"
            elif "distance" in dl or "proximity" in dl or "tof" in dl or "ultrasonic" in dl:
                cat = "Distance & Proximity"
            elif "motor" in dl or "servo" in dl or "stepper" in dl or "solenoid" in dl:
                cat = "Motors, Servos & Actuators"

            analyzed = analyze_raw_pinout(
                clean_pn, desc, s["pins"], cat, default_kind, is_inline, i2c_addrs, "3.3V Logic (Qwiic / SparkFun)"
            )
            kind = analyzed["kind"]
            pin_reqs = analyzed["pin_requirements"]
            default_cfg = analyzed["default_config"]
            hint = analyzed["driver_hint"]
            default_inline = analyzed["default_inline"]
            pin_guide = analyzed["pin_guide"]
            wiring = analyzed["wiring_notes"]
            ds = s["datasheet"] if s["datasheet"].startswith("http") else None
            short_desc = desc.split(".")[0].split("\n")[0].strip()
            display_name = f"SparkFun {clean_pn} — {short_desc}" if short_desc and clean_pn.lower() not in short_desc.lower() else f"SparkFun {clean_pn}"
            if len(display_name) > 96:
                display_name = display_name[:93].rstrip() + "…"

            results.append({
                "id": f"sf_{slugify(rel_path.split('/')[-1].replace('.kicad_sym', ''))}_{slugify(sname)}",
                "name": display_name,
                "manufacturer": "SparkFun Electronics",
                "part_number": clean_pn,
                "category": cat,
                "kind": kind,
                "description": desc[:400],
                "supply_voltage": analyzed["supply_voltage"],
                "wiring_notes": wiring,
                "formula_description": f"Interface: {hint}" + (f" · I2C {', '.join(i2c_addrs)}" if i2c_addrs else ""),
                "driver_hint": hint,
                "purchase_url": f"https://www.sparkfun.com/search/results?term={urllib.request.quote(clean_pn)}",
                "vendor": "SparkFun",
                "datasheet_url": ds,
                "image_url": None,
                "i2c_addresses": i2c_addrs,
                "source": "SparkFun",
                "electrical_value": None,
                "is_inline_part": is_inline,
                "pin_requirements": pin_reqs,
                "pin_guide": pin_guide,
                "companion_hardware": [],
                "default_inline_components": default_inline,
                "default_config": default_cfg,
                "secondary_unit": None,
                "custom": False,
            })
    return results


# ============================================================================
# 6. COMMODITY MAKER MODULES WITH AUTO-FILLED INTERFACING RECIPES
#    (SCT-013, HW-803 / JQC-3F, SRD-05VDC, HC-SR04, ACS712, KY-0xx, MQ-*, etc.)
# ============================================================================
def recipe_ac_ct_current(pin_role: str = "adc") -> list[dict[str, Any]]:
    return [
        make_inline("inl_ct_burden", "22 Ω 1/4W 1% Metal Film Resistor", "resistor", "22 Ω", "inline_series", "Required burden resistor wired directly across SCT-013 Tip & Sleeve (converts 0–50mA AC to ±1.55V peak; never leave CT open-circuit!). Use 33 Ω for ~65A max range.", catalog_id="passive_res_22_ohm", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/4293", vendor="Adafruit"),
        make_inline("inl_ct_bias", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", "Two equal 10 kΩ resistors (3V3 → mid-point ← GND) create a 1.65V virtual ground so the Pico ADC captures both positive and negative AC half-cycles.", catalog_id="passive_res_10k", pin_role="power", quantity=2, purchase_url="https://www.adafruit.com/product/4293", vendor="Adafruit"),
        make_inline("inl_ct_cap", "10 µF 50V Electrolytic Capacitor", "capacitor", "10 µF", "decoupling", "Connect (+) to the 1.65V mid-point node and (-) to GND for a low-impedance AC return path.", catalog_id="passive_cap_10uf_elec", pin_role="power", purchase_url="https://www.adafruit.com/product/1589", vendor="Adafruit"),
        make_inline("inl_ct_prot", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Series input protection resistor between the CT hot lead and Pico ADC pin (GP26–GP28).", catalog_id="passive_res_1k", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/4293", vendor="Adafruit"),
        make_inline("inl_ct_jack", "3.5mm TRS Stereo Audio Jack Breakout (for SCT-013 CT Clamps)", "other", "3.5mm TRS", "custom", "Breaks out the SCT-013 3.5mm plug (Tip & Sleeve) cleanly to your breadboard without cutting the cable.", catalog_id="passive_basic_trs_jack_3_5mm", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/1699", vendor="Adafruit"),
    ]


def recipe_ac_ct_voltage(pin_role: str = "adc") -> list[dict[str, Any]]:
    return [
        make_inline("inl_ctv_bias", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", "Two equal 10 kΩ resistors (3V3 → mid-point ← GND) create a 1.65V virtual ground (burden resistor is built into this voltage-output SCT-013 model).", catalog_id="passive_res_10k", pin_role="power", quantity=2, purchase_url="https://www.adafruit.com/product/4293", vendor="Adafruit"),
        make_inline("inl_ctv_cap", "10 µF 50V Electrolytic Capacitor", "capacitor", "10 µF", "decoupling", "Connect (+) to the 1.65V mid-point node and (-) to GND for a stable AC return path.", catalog_id="passive_cap_10uf_elec", pin_role="power", purchase_url="https://www.adafruit.com/product/1589", vendor="Adafruit"),
        make_inline("inl_ctv_prot", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Series protection resistor between the CT output lead and Pico ADC pin (GP26–GP28).", catalog_id="passive_res_1k", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/4293", vendor="Adafruit"),
        make_inline("inl_ctv_jack", "3.5mm TRS Stereo Audio Jack Breakout (for SCT-013 CT Clamps)", "other", "3.5mm TRS", "custom", "Optional: plugs directly into the SCT-013 3.5mm cable (Tip & Sleeve).", catalog_id="passive_basic_trs_jack_3_5mm", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/1699", vendor="Adafruit"),
    ]


def recipe_5v_relay_module(pin_role: str = "signal") -> list[dict[str, Any]]:
    return [
        make_inline("inl_rly_bjt", "2N2222A NPN BJT Transistor (40V 600mA)", "transistor", "2N2222A", "inline_series", "Low-side open-collector trigger: Collector → Relay Module IN, Emitter → GND. Keeps 5V pull-up off the 3.3V Pico GPIO and guarantees crisp active-LOW switching.", catalog_id="passive_trans_2n2222a", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/756", vendor="Adafruit"),
        make_inline("inl_rly_rb", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Base current-limiting resistor between Pico GPIO and 2N2222A Base pin.", catalog_id="passive_res_1k", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/4293", vendor="Adafruit"),
        make_inline("inl_rly_cap", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", "Bulk decoupling cap across 5V (DC+) and GND (DC-) near the relay board so coil inrush doesn't brown out the Pico.", catalog_id="passive_cap_100uf_elec", pin_role="power", purchase_url="https://www.adafruit.com/product/1589", vendor="Adafruit"),
    ]


def recipe_5v_to_3v3_divider(pin_role: str = "signal") -> list[dict[str, Any]]:
    return [
        make_inline("inl_div_top", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper voltage-divider resistor wired inline from 5V sensor output to Pico GPIO (paired with 3.3 kΩ to GND → 5.0V × 3.3/5.5 = 3.00V safe!).", catalog_id="passive_res_2_2k", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/4293", vendor="Adafruit"),
        make_inline("inl_div_bot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower voltage-divider resistor from Pico GPIO to GND (scales 5V output cleanly to 3.0V max).", catalog_id="passive_res_3_3k", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/4293", vendor="Adafruit"),
    ]


def recipe_5v_bidir_shifter(pin_role: str = "sig") -> list[dict[str, Any]]:
    return [
        make_inline("inl_bidir_lvl", "4-Channel I2C-Safe Bidirectional Logic Level Converter (BSS138)", "level_shifter", "3.3V ↔ 5V", "level_shift", "Translates the bidirectional 5V single-wire SIG pin safely to 3.3V Pico GPIO (LV→3V3, HV→5V, A1↔Pico GPIO, B1↔Sensor SIG).", catalog_id="passive_basic_bss138_4ch", pin_role=pin_role, purchase_url="https://www.adafruit.com/product/757", vendor="Adafruit"),
        make_inline("inl_bidir_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Across sensor 5V & GND to stabilize 40 kHz ultrasonic burst current.", catalog_id="passive_cap_100nf", pin_role="power", purchase_url="https://www.adafruit.com/product/753", vendor="Adafruit"),
    ]


def build_commodity_modules_catalog() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []

    def add_mod(
        mid: str,
        name: str,
        manufacturer: str,
        part_number: str,
        category: str,
        kind: str,
        description: str,
        supply_voltage: str,
        wiring_notes: str,
        formula: str,
        driver_hint: str,
        pins: list[dict[str, Any]],
        cfg: dict[str, Any],
        default_inline: list[dict[str, Any]],
        *,
        datasheet_url: str | None = None,
        purchase_url: str | None = None,
        vendor: str | None = None,
        secondary_unit: str | None = None,
    ) -> None:
        items.append({
            "id": mid,
            "name": name,
            "manufacturer": manufacturer,
            "part_number": part_number,
            "category": category,
            "kind": kind,
            "description": description,
            "supply_voltage": supply_voltage,
            "wiring_notes": wiring_notes,
            "formula_description": formula,
            "driver_hint": driver_hint,
            "purchase_url": purchase_url,
            "vendor": vendor,
            "datasheet_url": datasheet_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "Curated",
            "electrical_value": None,
            "is_inline_part": False,
            "pin_requirements": pins,
            "companion_hardware": [],
            "default_inline_components": default_inline,
            "default_config": cfg,
            "secondary_unit": secondary_unit,
            "custom": False,
        })

    # --- Current Transformers (YHDC SCT-013 family, solid & split-core) ---
    add_mod(
        "yhdc_sct013_000",
        "YHDC SCT-013-000 AC Current Transformer (100A:50mA Solid / Split-Core)",
        "YHDC",
        "SCT-013-000",
        "Power & Current Sensing",
        "analog_sensor",
        "Non-invasive 100A:50mA AC current transformer (2000:1 turns ratio, current output). Requires an external burden resistor (22 Ω–33 Ω) and a 1.65V mid-rail DC bias circuit to interface safely with Pico's 0–3.3V ADC.",
        "Passive AC Sensor + 3.3V Mid-Rail Bias (Pico Pin 36)",
        "Clamp around ONE live AC conductor (never both hot+neutral). Wire a 22 Ω burden resistor across CT Tip & Sleeve. Connect one CT lead to the 1.65V mid-point (two 10 kΩ resistors 3V3↔GND + 10 µF cap to GND) and the other CT lead through a 1 kΩ resistor to GP26 (ADC0) in adc_ac_rms mode.",
        "I_rms (A) = V_rms × (2000 / R_burden); e.g. scale = 90.91 A/V for 22 Ω or 60.61 A/V for 33 Ω",
        "adc_ac_rms",
        [make_pin_req("adc", "AC CT Sense (ADC RMS)", "adc_ac_rms", 26, ADC_GPIOS)],
        make_config("A", scale=90.91, offset=0.0, min_value=0.0, max_value=100.0),
        recipe_ac_ct_current("adc"),
        datasheet_url="https://learn.openenergymonitor.org/electricity-monitoring/ct-sensors/files/Yhdc_SCT013.pdf",
    )

    for amps in (30, 50, 100):
        add_mod(
            f"yhdc_sct013_{amps:03d}",
            f"YHDC SCT-013-{amps:03d} AC Current Transformer ({amps}A:1V Voltage Output)",
            "YHDC",
            f"SCT-013-{amps:03d}",
            "Power & Current Sensing",
            "analog_sensor",
            f"Non-invasive {amps}A:1V RMS AC current transformer with built-in internal burden resistor. Needs a 1.65V mid-rail DC bias circuit (2× 10 kΩ + 10 µF cap) so the ±1.41V AC waveform stays inside Pico's 0–3.3V ADC window.",
            "Passive AC Sensor (1Vrms out) + 3.3V Mid-Rail Bias",
            "Clamp around ONE live AC conductor. Connect one CT lead to the 1.65V mid-point (two 10 kΩ resistors between 3V3 and GND + 10 µF cap to GND) and the other lead through a 1 kΩ protection resistor to GP26 (ADC0) in adc_ac_rms mode.",
            f"I_rms (A) = V_rms × {amps}.0 (built-in burden resistor; 1.0 Vrms = {amps}A)",
            "adc_ac_rms",
            [make_pin_req("adc", "AC CT Sense (ADC RMS)", "adc_ac_rms", 26, ADC_GPIOS)],
            make_config("A", scale=float(amps), offset=0.0, min_value=0.0, max_value=float(amps)),
            recipe_ac_ct_voltage("adc"),
            datasheet_url="https://learn.openenergymonitor.org/electricity-monitoring/ct-sensors/files/Yhdc_SCT013.pdf",
        )

    # --- Commodity Relay Modules (HW-803 / JQC-3F, SRD-05VDC, G3MB-202P) ---
    add_mod(
        "hw803_jqc3f_relay",
        "HW-803 1-Channel 5V Relay Module (JQC-3F(T73) Optocoupled)",
        "Tongling / Generic",
        "HW-803 / JQC-3F(T73)-5VDC",
        "Switching & Relays",
        "relay_switch",
        "Popular 1-channel 5V relay module using a JQC-3F(T73) 10A/250VAC relay with onboard PC817 optocoupler, driver transistor, and flyback diode. Coil requires 5V; use an NPN transistor (2N2222A + 1 kΩ) or 3.3V→5V level shifter so Pico 3.3V GPIO triggers reliably without 5V back-feed.",
        "5V DC Coil (VBUS Pin 40 / Ext 5V) + 3.3V Trigger via BJT/Shifter",
        "Wire DC+ to 5V (Pico VBUS Pin 40 or external 5V PSU) and DC- to Pico GND (Pin 38). Drive IN cleanly via a 2N2222A low-side NPN switch (GPIO → 1 kΩ → Base, Collector → HW-803 IN, Emitter → GND) and add a 100 µF cap across DC+/DC-. Load wires connect to COM + NO/NC.",
        "Digital Output (active-HIGH through NPN low-side trigger pulls HW-803 IN LOW)",
        "digital_out",
        [make_pin_req("signal", "Relay Trigger (via 2N2222A / Shifter)", "digital_out", 14, ALL_GPIOS)],
        make_config("state", min_value=0.0, max_value=1.0, invert=False),
        recipe_5v_relay_module("signal"),
    )

    add_mod(
        "bare_jqc3f_t73_relay",
        "JQC-3F(T73) 5VDC Bare Electromechanical Relay (10A 250VAC)",
        "Tongling / Generic",
        "JQC-3F(T73)-5VDC",
        "Switching & Relays",
        "relay_switch",
        "Standalone 5-pin SPDT sugar-cube relay (5V coil ~72 mA, 10A contacts). Cannot be driven directly by a Pico GPIO — requires a low-side NPN transistor (2N2222A), 1 kΩ base resistor, and 1N4007 flyback diode across the coil.",
        "5V DC Coil (~72 mA) + 3.3V GPIO Driver",
        "Connect one coil pin to +5V, the other coil pin to 2N2222A Collector; put 1N4007 flyback diode anti-parallel across the coil (band to +5V); drive Base from Pico GPIO through a 1 kΩ resistor; tie Emitter to GND.",
        "Digital Output (HIGH energizes coil via 2N2222A)",
        "digital_out",
        [make_pin_req("coil", "Transistor Base Drive", "digital_out", 14, ALL_GPIOS)],
        make_config("state", min_value=0.0, max_value=1.0),
        [
            make_inline("inl_jqc_bjt", "2N2222A NPN BJT Transistor (40V 600mA)", "transistor", "2N2222A", "inline_series", "Switches the 72 mA 5V relay coil safely from a 3.3V Pico GPIO.", catalog_id="passive_trans_2n2222a", pin_role="coil"),
            make_inline("inl_jqc_rb", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Base current-limiting resistor between Pico GPIO and 2N2222A Base.", catalog_id="passive_res_1k", pin_role="coil"),
            make_inline("inl_jqc_fly", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", "Required anti-parallel flyback diode across coil pins (cathode band to +5V) to clamp inductive spikes.", catalog_id="passive_diode_1n4007", pin_role="power"),
            make_inline("inl_jqc_cap", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", "Bulk decoupling cap across 5V rail and GND.", catalog_id="passive_cap_100uf_elec", pin_role="power"),
        ],
    )

    for ch in (1, 2, 4, 8):
        pins = [make_pin_req(f"in{c}", f"Relay CH{c} IN", "digital_out", 10 + c - 1, ALL_GPIOS, required=(c == 1)) for c in range(1, min(ch, 4) + 1)]
        add_mod(
            f"songle_srd05vdc_{ch}ch",
            f"Songle SRD-05VDC-SL-C {ch}-Channel 5V Optocoupled Relay Board",
            "Songle / Generic",
            f"SRD-05VDC-{ch}CH",
            "Switching & Relays",
            "relay_switch",
            f"Ubiquitous {ch}-channel 5V relay board (10A/250VAC contacts, active-LOW optocoupled inputs). Use external 5V supply (JD-VCC) and NPN transistor / level shifter per channel for reliable 3.3V Pico operation.",
            "5V DC (JD-VCC External PSU recommended for 2+ channels)",
            "Power JD-VCC/VCC from 5V with shared GND (remove JD-VCC jumper for full optical isolation). Use 2N2222A + 1 kΩ or 74AHCT125/ULN2803A to drive IN pins cleanly from 3.3V Pico GPIOs.",
            "Digital Output (1 channel per GPIO)",
            "digital_out",
            pins,
            make_config("state", min_value=0.0, max_value=1.0),
            recipe_5v_relay_module("in1"),
        )

    add_mod(
        "omron_g3mb202p_ssr",
        "Omron G3MB-202P 5V Solid State Relay (SSR) Module (2A 240VAC)",
        "Omron / Generic",
        "G3MB-202P-MOD",
        "Switching & Relays",
        "relay_switch",
        "Silent zero-crossing AC solid-state relay module (240VAC 2A resistive loads only — AC only, will not turn off DC loads). Requires 5V DC+ and safe 3.3V→5V trigger.",
        "5V DC Control + AC Load Only (240VAC 2A max)",
        "Power DC+ from 5V and DC- to GND; drive CH1 via 2N2222A + 1 kΩ resistor or 74AHCT125 level shifter.",
        "Digital Output (AC zero-cross SSR switch)",
        "digital_out",
        [make_pin_req("signal", "SSR Trigger", "digital_out", 14, ALL_GPIOS)],
        make_config("state", min_value=0.0, max_value=1.0),
        recipe_5v_relay_module("signal"),
    )

    # --- Other ubiquitous commodity maker boards ---
    add_mod(
        "hc_sr04_ultrasonic",
        "HC-SR04 5V Ultrasonic Distance Sensor (2 cm – 400 cm)",
        "Generic",
        "HC-SR04",
        "Distance & Proximity",
        "analog_sensor",
        "Classic 40 kHz ultrasonic rangefinder. Runs on 5V and outputs a **5V Echo pulse** — MUST use a 2.2 kΩ + 3.3 kΩ voltage divider on the Echo pin to protect the Pico's 3.3V GPIO!",
        "5V DC (VBUS Pin 40) — 5V Echo requires divider!",
        "Wire VCC → 5V (Pin 40), GND → Pin 38, TRIG → GP14 directly, and route ECHO through a 2.2 kΩ + 3.3 kΩ voltage divider (5V → 3.0V) into GP15.",
        "Distance (cm) = echo_pulse_us / 58.0",
        "ultrasonic_2pin",
        [
            make_pin_req("trig", "Trigger Pulse", "digital_out", 14, ALL_GPIOS),
            make_pin_req("echo", "Echo Return (via 5V→3V Divider!)", "ultrasonic_echo", 15, ALL_GPIOS),
        ],
        make_config("cm", min_value=2.0, max_value=400.0),
        recipe_5v_to_3v3_divider("echo"),
    )

    add_mod(
        "radioshack_2760342_ultrasonic",
        "RadioShack Ultrasonic Range Sensor (Cat. No. 276-0342 / Date Code 02A14)",
        "RadioShack / Seeed Studio OEM",
        "276-0342 / 02A14",
        "Distance & Proximity",
        "analog_sensor",
        "3-pin single-wire 40 kHz ultrasonic distance sensor (2 cm – 400 cm / 1 – 157 in) sold by RadioShack (SKU 276-0342, often stamped with manufacturing date codes like 02A14 = Feb 2014). OEM-built by Seeed Studio with Parallax PING))) single-pin SIG protocol. Runs on 5V and uses a bidirectional 5V SIG pin — route SIG through a BSS138 bidirectional level shifter into Pico GPIO!",
        "5V DC (VBUS Pin 40) — Bidirectional 5V SIG requires level shifter!",
        "Power: 5V → Pico VBUS (Pin 40), GND → Pico GND (Pin 38). Route bidirectional SIG through a BSS138 3.3V↔5V level shifter (LV→3V3, HV→5V, A1↔Pico GP14, B1↔Sensor SIG) in ultrasonic_1pin mode.",
        "Distance (cm) = echo_pulse_us / 58.0 (or inches = echo_pulse_us / 148.0)",
        "ultrasonic_1pin",
        [make_pin_req("sig", "Bidirectional SIG (via BSS138 Shifter!)", "ultrasonic_1pin", 14, ALL_GPIOS)],
        make_config("cm", min_value=2.0, max_value=400.0),
        recipe_5v_bidir_shifter("sig"),
        datasheet_url="https://github.com/RadioShackCorp/2760342-Range-Sensor/blob/master/2760342_PM_EN.pdf",
    )

    add_mod(
        "parallax_ping_28015",
        "Parallax PING))) 3-Pin Ultrasonic Distance Sensor (28015)",
        "Parallax",
        "28015",
        "Distance & Proximity",
        "analog_sensor",
        "Classic 3-pin single-wire ultrasonic distance sensor (2 cm – 3 m). Uses a single bidirectional 5V SIG pin (5 µs trigger pulse followed by echo pulse). Route SIG through a BSS138 3.3V↔5V bidirectional level shifter for Raspberry Pi Pico.",
        "5V DC (VBUS Pin 40) — Bidirectional 5V SIG",
        "Power: 5V → Pico VBUS (Pin 40), GND → Pico GND (Pin 38). Route SIG through a BSS138 bidirectional level shifter to Pico GP14 in ultrasonic_1pin mode.",
        "Distance (cm) = echo_pulse_us / 58.0",
        "ultrasonic_1pin",
        [make_pin_req("sig", "Bidirectional SIG (via BSS138 Shifter!)", "ultrasonic_1pin", 14, ALL_GPIOS)],
        make_config("cm", min_value=2.0, max_value=300.0),
        recipe_5v_bidir_shifter("sig"),
    )

    add_mod(
        "seeed_grove_ultrasonic",
        "Seeed Studio Grove Ultrasonic Ranger v2.0 (101020010)",
        "Seeed Studio",
        "101020010",
        "Distance & Proximity",
        "analog_sensor",
        "3.3V / 5V compatible single-wire Grove ultrasonic distance sensor (3 cm – 350 cm). v2.0 works directly at 3.3V on Pico; older v1.0 (5V only) requires a BSS138 bidirectional level shifter on SIG.",
        "3.3V–5V DC (v2.0 safe at 3.3V; v1.0 needs 5V + shifter)",
        "Power: VCC → Pico 3V3 (Pin 36 for v2.0), GND → Pico GND (Pin 38), SIG → Pico GP14 (ultrasonic_1pin mode); NC pin left unconnected.",
        "Distance (cm) = echo_pulse_us / 58.0",
        "ultrasonic_1pin",
        [make_pin_req("sig", "Single-Wire SIG", "ultrasonic_1pin", 14, ALL_GPIOS)],
        make_config("cm", min_value=3.0, max_value=350.0),
        [make_inline("inl_grv_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Optional local decoupling across VCC & GND.", catalog_id="passive_cap_100nf", pin_role="power")],
    )

    for rating, mv_per_a in ((5, 185.0), (20, 100.0), (30, 66.0)):
        add_mod(
            f"acs712_{rating}a",
            f"ACS712 {rating}A Hall-Effect AC/DC Current Sensor Module",
            "Allegro / Generic",
            f"ACS712ELCTR-{rating:02d}B",
            "Power & Current Sensing",
            "analog_sensor",
            f"Inline Hall-effect ±{rating}A AC/DC current sensor ({mv_per_a:.0f} mV/A centered at 2.5V on 5V VCC). Because output can reach 4.5V–5V, wire through a 2.2 kΩ + 3.3 kΩ voltage divider into a Pico ADC pin (scales output ×0.6 to 0–3.0V).",
            "5V DC (output scaled 5V→3.0V via divider)",
            "Power VCC from 5V and GND to Pin 38. Route OUT through a 2.2 kΩ + 3.3 kΩ divider into GP26 (ADC0); zero-current midpoint sits at 1.50V after the 0.6× divider.",
            f"I (A) = (V_adc - 1.50) / ({mv_per_a * 0.6 / 1000.0:.4f})",
            "adc_generic",
            [make_pin_req("adc", "Divided Output (ADC)", "adc", 26, ADC_GPIOS)],
            make_config("A", scale=round(1000.0 / (mv_per_a * 0.6), 3), offset=round(-1500.0 / (mv_per_a * 0.6), 3), min_value=-float(rating), max_value=float(rating)),
            recipe_5v_to_3v3_divider("adc") + [
                make_inline("inl_acs_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Filters high-frequency noise on ADC input/VCC.", catalog_id="passive_cap_100nf", pin_role="power"),
            ],
        )

    add_mod(
        "zmpt101b_ac_voltage",
        "ZMPT101B Active Single-Phase AC Mains Voltage Sensor Module",
        "Generic",
        "ZMPT101B",
        "Power & Current Sensing",
        "analog_sensor",
        "Miniature precision voltage transformer + op-amp module that outputs a mid-rail biased sine wave proportional to AC mains voltage (120V/240VAC). Power at 3.3V so output stays safely within 0–3.3V for Pico ADC.",
        "3.3V DC (Pico Pin 36) + Isolated AC Mains Input",
        "Power VCC from Pico 3V3 (Pin 36) and GND to AGND (Pin 33) so the output waveform stays strictly within 0–3.3V! Wire OUT → GP26 (adc_ac_rms mode) and tune the onboard trimpot so sine wave doesn't clip.",
        "V_ac_rms = V_adc_rms × calibration_scale (calibrate against a known multimeter reading)",
        "adc_ac_rms",
        [make_pin_req("adc", "AC Voltage Sense (ADC RMS)", "adc_ac_rms", 26, ADC_GPIOS)],
        make_config("V", scale=250.0, offset=0.0, min_value=0.0, max_value=260.0),
        [make_inline("inl_zmpt_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "VCC/GND bypass capacitor close to ZMPT101B.", catalog_id="passive_cap_100nf", pin_role="power")],
    )

    add_mod(
        "pzem_004t_v3",
        "PZEM-004T v3.0 AC Energy, Voltage, Current & Power Meter (Modbus UART)",
        "Peacefair",
        "PZEM-004T-V3",
        "Power & Current Sensing",
        "analog_sensor",
        "All-in-one AC mains meter (80–260VAC, 100A CT included) measuring V, A, W, kWh, Hz, and Power Factor over isolated TTL UART. Uses 5V UART optocouplers — needs a 3.3V↔5V level shifter for Pico UART.",
        "5V TTL Side + Isolated AC Mains",
        "Connect 5V & GND to PZEM TTL header and interface TX/RX through a 4-Ch BSS138 3.3V↔5V level shifter to Pico UART0 (GP0 TX / GP1 RX) @ 9600 baud.",
        "Modbus-RTU over 9600-8N1 UART",
        "uart_modbus",
        [
            make_pin_req("tx", "UART TX (via 3.3V↔5V Shifter)", "digital_out", 0, UART_TX_GPIOS),
            make_pin_req("rx", "UART RX (via 3.3V↔5V Shifter)", "digital_in", 1, UART_RX_GPIOS),
        ],
        make_config("W", min_value=0.0, max_value=24000.0),
        [make_inline("inl_pzem_lvl", "4-Channel I2C-Safe Bidirectional Logic Level Converter (BSS138)", "level_shifter", "3.3V ↔ 5V", "level_shift", "Translates PZEM 5V UART TX/RX safely to Pico 3.3V UART0.", catalog_id="passive_basic_bss138_4ch", pin_role="rx", purchase_url="https://www.adafruit.com/product/757", vendor="Adafruit")],
    )

    for mq_num, gas_desc in (("2", "LPG / Smoke / Methane / Hydrogen"), ("4", "Methane / Natural Gas"), ("7", "Carbon Monoxide (CO)"), ("135", "Air Quality / NH3 / Benzene / Smoke")):
        add_mod(
            f"mq{mq_num}_gas_module",
            f"MQ-{mq_num} {gas_desc} Analog Gas Sensor Module",
            "Winsen / Generic",
            f"MQ-{mq_num}",
            "Gas & Air Quality",
            "analog_sensor",
            f"Heated SnO2 semiconductor gas sensor for {gas_desc}. Runs on 5V (~150 mA heater) and outputs 0–5V on AOUT — route AOUT through a 2.2 kΩ + 3.3 kΩ voltage divider into Pico ADC.",
            "5V DC (~150 mA heater) — 5V AOUT needs divider!",
            "Power VCC from 5V (external 5V recommended for multiple MQ sensors) and GND to Pin 38. Route AOUT through 2.2 kΩ + 3.3 kΩ divider into GP26 (ADC0).",
            "Scaled analog concentration index (allow 24h burn-in & 2 min warm-up)",
            "adc_generic",
            [make_pin_req("adc", "AOUT via 5V→3V Divider", "adc", 26, ADC_GPIOS)],
            make_config("ppm", scale=333.0, offset=0.0, min_value=0.0, max_value=1000.0),
            recipe_5v_to_3v3_divider("adc"),
        )

    other_mods = [
        ("dht22_am2302", "DHT22 / AM2302 Digital Temperature & Humidity Sensor", "Aosong", "DHT22 / AM2302", "Temperature & Climate", "temperature_sensor", "Low-cost digital single-bus temperature (-40 to 80°C) and humidity (0–100% RH) sensor. Requires a 4.7 kΩ–10 kΩ pull-up resistor on DATA.", "3.3V–5V DC", "VCC → 3V3 (Pin 36), GND → Pin 38, DATA → GP6 with a 4.7 kΩ pull-up resistor between DATA and 3V3.", "Single-wire digital (°C → °F = C×1.8+32)", "dht22", [make_pin_req("data", "DHT22 Data", "onewire", 6, ALL_GPIOS)], make_config("°F", scale=1.8, offset=32.0), [make_inline("inl_dht_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "Data-line pull-up between DHT22 DATA and 3V3.", catalog_id="passive_res_4_7k", pin_role="data")], "%RH"),
        ("dht11_sensor", "DHT11 Basic Temperature & Humidity Sensor Module", "Aosong", "DHT11", "Temperature & Climate", "temperature_sensor", "Entry-level digital temp (0–50°C) & humidity (20–80% RH) sensor.", "3.3V–5V DC", "VCC → 3V3, GND → Pin 38, DATA → GP6 with 4.7 kΩ pull-up resistor.", "Single-wire digital", "dht11", [make_pin_req("data", "DHT11 Data", "onewire", 6, ALL_GPIOS)], make_config("°F", scale=1.8, offset=32.0), [make_inline("inl_dht11_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "Data pull-up to 3V3 (omit if PCB module has onboard resistor).", catalog_id="passive_res_4_7k", pin_role="data")], "%RH"),
        ("l298n_dual_hbridge", "L298N Dual H-Bridge DC / Stepper Motor Driver Board (2A/ch)", "STMicroelectronics / Generic", "L298N-MOD", "Motors, Servos & Actuators", "pwm_output", "Classic dual H-bridge driver for 5V–35V DC motors, pumps, or bipolar steppers. Works directly with 3.3V Pico PWM/DIR logic.", "5V–35V Motor Supply + 3.3V Pico Logic", "Wire motor supply to 12V/GND (tie GND to Pico Pin 38). Remove ENA jumper and connect ENA → GP12 (PWM), IN1 → GP13, IN2 → GP14.", "PWM Duty 0–100% @ 1 kHz", "pwm_motor", [make_pin_req("ena", "ENA PWM Speed", "pwm", 12, ALL_GPIOS), make_pin_req("in1", "IN1 Direction", "digital_out", 13, ALL_GPIOS), make_pin_req("in2", "IN2 Direction", "digital_out", 14, ALL_GPIOS, required=False)], make_config("%", min_value=0.0, max_value=100.0, pwm_freq_hz=1000), [make_inline("inl_l298_cap", "470 µF 25V Electrolytic Capacitor", "capacitor", "470 µF 25V", "decoupling", "Bulk decoupling cap across motor supply VMOT & GND.", catalog_id="passive_cap_470uf_elec", pin_role="power")], None),
        ("bts7960_ibt2", "BTS7960 (IBT-2) 43A High-Current H-Bridge Motor Driver", "Infineon / Generic", "BTS7960 / IBT-2", "Motors, Servos & Actuators", "pwm_output", "Heavy-duty 43A 6V–27V H-bridge for linear actuators, high-torque DC motors, and large blowers with 3.3V–5V logic inputs.", "6V–27V Motor Rail + 3.3V Logic (VCC → Pico 3V3)", "Tie R_EN & L_EN to Pico 3V3 (or a GPIO enable), RPWM → GP12, LPWM → GP13, VCC → 3V3, GND → Pin 38.", "PWM Duty 0–100% @ 20 kHz", "pwm_motor", [make_pin_req("rpwm", "RPWM Forward", "pwm", 12, ALL_GPIOS), make_pin_req("lpwm", "LPWM Reverse", "pwm", 13, ALL_GPIOS, required=False)], make_config("%", min_value=0.0, max_value=100.0, pwm_freq_hz=20000), [make_inline("inl_bts_cap", "1000 µF 16V–25V Electrolytic Capacitor", "capacitor", "1000 µF", "decoupling", "Heavy supply reservoir across B+ and B- motor terminals.", catalog_id="passive_cap_1000uf_elec", pin_role="power")], None),
        ("xymos_aod4184_pwm", "XY-MOS / AOD4184 Dual-MOSFET 15A 400W PWM Trigger Switch", "Generic", "XY-MOS / AOD4184", "Lighting & PWM", "pwm_output", "Compact dual-MOSFET 5V–36V 15A PWM switch board for LED strips, 12V/24V fans, heaters, and solenoid valves; accepts 3.3V Pico PWM directly.", "5V–36V Load Supply + 3.3V Pico PWM", "Wire DC+/DC- to external 12V/24V supply, OUT+/OUT- to load, PWM → Pico GP12, GND → Pico Pin 38. Add a 1N4007 flyback diode across inductive loads!", "PWM Duty 0–100% (up to 20 kHz)", "pwm_output", [make_pin_req("pwm", "PWM Trigger", "pwm", 12, ALL_GPIOS)], make_config("%", min_value=0.0, max_value=100.0, pwm_freq_hz=2000), [make_inline("inl_xymos_fly", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", "Recommended anti-parallel across inductive loads (fans, pumps, solenoids) connected to OUT+/OUT-.", catalog_id="passive_diode_1n4007", pin_role="power")], None),
        ("hx711_loadcell", "HX711 24-Bit Load Cell / Strain Gauge Bridge Amplifier", "Avia Semiconductor", "HX711", "Greenhouse & Power", "analog_sensor", "24-bit differential ADC module for 1 kg – 50 kg strain gauge load cells (scales, keg/tank weight monitoring). Runs directly on 3.3V.", "3.3V DC (Pico Pin 36)", "VCC → 3V3 (Pin 36), GND → Pin 38, DT (DOUT) → GP14, SCK → GP15.", "24-bit raw counts × scale + tare offset", "hx711", [make_pin_req("dt", "HX711 Data (DT)", "digital_in", 14, ALL_GPIOS), make_pin_req("sck", "HX711 Clock (SCK)", "digital_out", 15, ALL_GPIOS)], make_config("g", min_value=0.0, max_value=5000.0), [make_inline("inl_hx_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Reduces supply ripple on HX711 VCC/GND for steadier 24-bit readings.", catalog_id="passive_cap_100nf", pin_role="power")], None),
        ("max6675_thermocouple", "MAX6675 K-Type Thermocouple SPI Amplifier Module (0–1024°C)", "Analog Devices / Maxim", "MAX6675", "Temperature & Climate", "temperature_sensor", "Cold-junction-compensated K-type thermocouple digitizer (0.25°C resolution up to 1024°C) for kilns, smokers, exhaust ducts, and heaters.", "3.3V DC (Pico Pin 36)", "VCC → 3V3, GND → Pin 38, SCK → GP18, SO (MISO) → GP16, CS → GP17.", "12-bit SPI × 0.25°C (→ °F = C×1.8+32)", "spi_temp", [make_pin_req("sck", "SPI SCK", "digital_out", 18, SPI_SCK_GPIOS), make_pin_req("miso", "SPI SO (MISO)", "digital_in", 16, SPI_RX_GPIOS), make_pin_req("cs", "SPI CS", "digital_out", 17, ALL_GPIOS)], make_config("°F", scale=1.8, offset=32.0, min_value=32.0, max_value=1800.0), [make_inline("inl_6675_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Place across MAX6675 VCC & GND to reduce thermocouple noise.", catalog_id="passive_cap_100nf", pin_role="power")], None),
        ("hc_sr501_pir", "HC-SR501 Adjustable PIR Motion Sensor Module", "Generic", "HC-SR501", "Security & Inputs", "digital_input", "Adjustable sensitivity/hold-time passive infrared motion detector. Needs 5V VCC (VBUS) but outputs a safe 3.3V logic HIGH on motion!", "5V DC (VBUS Pin 40) · 3.3V Safe OUT", "VCC → 5V (Pin 40), GND → Pin 38, OUT → GP16 directly (onboard 3.3V regulator keeps OUT at 3.3V).", "Digital Input (HIGH = Motion)", "digital_in", [make_pin_req("out", "Motion OUT (3.3V)", "digital_in", 16, ALL_GPIOS)], make_config("state", min_value=0.0, max_value=1.0), [make_inline("inl_pir_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Across VCC/GND to prevent Wi-Fi RF false triggers on HC-SR501.", catalog_id="passive_cap_100nf", pin_role="power")], None),
        ("rcwl_0516_radar", "RCWL-0516 Microwave Doppler Radar Motion Sensor", "Generic", "RCWL-0516", "Security & Inputs", "digital_input", "3.2 GHz Doppler radar motion detector that senses through plastic/drywall enclosures. Power at 5V VBUS; OUT is safe 3.3V.", "4V–28V DC (VBUS Pin 40) · 3.3V Safe OUT", "VIN → 5V (Pin 40), GND → Pin 38, OUT → GP16.", "Digital Input (HIGH = Motion)", "digital_in", [make_pin_req("out", "Radar OUT (3.3V)", "digital_in", 16, ALL_GPIOS)], make_config("state", min_value=0.0, max_value=1.0), [make_inline("inl_rcwl_cap", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", "Reduces false motion triggers from 5V USB supply ripple.", catalog_id="passive_cap_100uf_elec", pin_role="power")], None),
        ("cap_soil_v1_2", "Capacitive Soil Moisture Sensor v1.2 (Corrosion-Resistant Analog)", "DFRobot / Generic", "SEN0193 / v1.2", "Greenhouse & Power", "analog_sensor", "Corrosion-resistant capacitive soil moisture probe outputting ~2.6V (dry) down to ~1.2V (wet) on 3.3V power.", "3.3V DC (Pico Pin 36)", "VCC → 3V3 (Pin 36), GND → AGND (Pin 33), AOUT → GP26 (ADC0). Use Lookup Table calibration for dry/wet %.", "Dry ≈ 2.6V (0%), Wet ≈ 1.2V (100%)", "adc_generic", [make_pin_req("adc", "AOUT (ADC)", "adc", 26, ADC_GPIOS)], make_config("%", scale=-71.4, offset=185.7, min_value=0.0, max_value=100.0), [make_inline("inl_soil_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Smooths analog probe jitter between AOUT/VCC and GND.", catalog_id="passive_cap_100nf", pin_role="power")], None),
        ("ky040_rotary_encoder", "KY-040 Rotary Encoder Module with Pushbutton", "Keyes / Generic", "KY-040", "Security & Inputs", "digital_input", "Incremental quadrature rotary encoder with detents and integrated push switch for manual local dimming/menu control.", "3.3V DC (Pico Pin 36)", "+ → 3V3 (Pin 36), GND → Pin 38, CLK → GP14, DT → GP15, SW → GP16.", "Quadrature A/B + Switch", "rotary_encoder", [make_pin_req("clk", "CLK (A)", "digital_in", 14, ALL_GPIOS), make_pin_req("dt", "DT (B)", "digital_in", 15, ALL_GPIOS), make_pin_req("sw", "Push Switch", "digital_in", 16, ALL_GPIOS, required=False)], make_config("steps", min_value=0.0, max_value=100.0), [make_inline("inl_enc_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Optional debounce caps on CLK & DT to GND.", catalog_id="passive_cap_100nf", pin_role="clk", quantity=2)], None),
        ("ky018_ldr_photoresistor", "KY-018 Photoresistor (LDR) Light Sensor Module", "Keyes / Generic", "KY-018", "Optical & Light", "analog_sensor", "Simple CdS photoresistor + onboard 10 kΩ divider outputting an analog voltage proportional to ambient light.", "3.3V DC (Pico Pin 36)", "Middle VCC → 3V3, (-) → GND, S → GP26 (ADC0).", "Analog 0–3.3V", "adc_generic", [make_pin_req("adc", "Light Signal (ADC)", "adc", 26, ADC_GPIOS)], make_config("%", scale=30.303, offset=0.0, min_value=0.0, max_value=100.0), [], None),
        ("mfrc522_rfid", "MFRC522 (RC522) 13.56 MHz RFID / NFC Reader Module (SPI)", "NXP / Generic", "MFRC522 / RC522", "RF, GPS & Communications", "digital_input", "Popular 3.3V 13.56 MHz MIFARE RFID reader/writer communicating over SPI (strictly 3.3V — never connect to 5V!).", "3.3V DC ONLY (Pico Pin 36)", "3.3V → Pin 36, GND → Pin 38, SCK → GP18, MOSI → GP19, MISO → GP16, SDA(CS) → GP17, RST → GP20.", "SPI 13.56 MHz RFID", "spi_rfid", [make_pin_req("sck", "SPI SCK", "digital_out", 18, SPI_SCK_GPIOS), make_pin_req("mosi", "SPI MOSI", "digital_out", 19, SPI_TX_GPIOS), make_pin_req("miso", "SPI MISO", "digital_in", 16, SPI_RX_GPIOS), make_pin_req("cs", "SDA / CS", "digital_out", 17, ALL_GPIOS)], make_config("state", min_value=0.0, max_value=1.0), [], None),
    ]
    for tup in other_mods:
        add_mod(*tup[:14], secondary_unit=tup[14])

    return items


# ============================================================================
# 7. FRITZING CORE PARTS HARVESTER (fritzing/fritzing-parts)
# ============================================================================
FRITZING_SKIP_WORDS = (
    "breadboard", "perfboard", "stripboard", "pcb", "logo", "icon", "mystery",
    "schematic", "wire", "jumper", "header", "pinhead", "screwterminal", "screw_terminal",
    "pad", "hole", "via", "silkscreen", "text", "ruler", "copper", "note",
    "arduino uno", "arduino mega", "arduino nano", "arduino pro", "raspberry pi",
    "beaglebone", "teensy", "esp8266", "esp32", "feather", "flora", "gemma", "trinket",
    "lilypad", "netduino", "spark core", "photon", "pinoccio", "galileo", "edison",
    "atmega", "attiny", "pic16", "pic18", "msp430", "stm32", "battery", "power plug",
    "barrel jack", "usb", "rj45", "db9", "dsub", "audio jack", "din-", "molex", "jst",
    "generic ic", "generic_ic", "74hc", "74ls", "cd40", "hef40", "sn74", "crystal", "resonator",
    "resistor", "capacitor", "inductor", "fuse",
)

FRITZING_KEEP_HINTS = (
    "sensor", "temp", "humid", "pressure", "baro", "accel", "gyro", "imu", "magnet",
    "compass", "gas", "mq-", "co2", "light", "lux", "color", "photo", "ir ", "infrared",
    "pir", "motion", "ultrasonic", "sonar", "range", "distance", "tof", "proximity",
    "relay", "motor", "servo", "stepper", "driver", "h-bridge", "solenoid", "pump", "fan",
    "display", "oled", "lcd", "tft", "7-segment", "matrix", "neopixel", "ws2812", "led",
    "gps", "gnss", "rfid", "nfc", "lora", "xbee", "nrf24", "rf ", "bluetooth", "gsm",
    "current", "acs712", "ina219", "voltage", "power", "adc", "dac", "expander", "rtc",
    "touch", "keypad", "joystick", "encoder", "rotary", "buzzer", "speaker", "mic", "sound",
    "soil", "moisture", "water", "flow", "ph ", "load cell", "force", "flex", "piezo",
    "hall", "reed", "tilt", "vibration", "flame", "mosfet", "transistor", "optocoupler",
    "level shifter", "regulator", "buck", "boost", "breakout", "grove", "qwiic", "sparkfun",
)


def strip_html(raw: str) -> str:
    txt = html.unescape(re.sub(r"<[^>]+>", " ", raw or ""))
    return re.sub(r"\s+", " ", txt).strip()


FRITZING_JUNK_TITLES = {
    "package:", "package", "schematic", "part", "module", "board", "breakout",
    "sensor", "component", "untitled", "mystery part", "sparkfun", "seeed", "dfrobot",
}


def _iter_fzp_xml_from_path(base_dir: Path) -> list[tuple[str, str]]:
    """Yield (stem, xml_text) from standalone .fzp files and .fzpz / .fzbz ZIP archives."""
    found: list[tuple[str, str]] = []
    for fzp in sorted(base_dir.rglob("*.fzp")):
        try:
            found.append((fzp.stem, fzp.read_text(encoding="utf-8", errors="ignore")))
        except Exception:
            continue
    for archive in sorted(list(base_dir.rglob("*.fzpz")) + list(base_dir.rglob("*.fzbz"))):
        try:
            with zipfile.ZipFile(archive, "r") as zf:
                for member in zf.namelist():
                    if member.lower().endswith(".fzp"):
                        xml_txt = zf.read(member).decode("utf-8", errors="ignore")
                        stem = Path(member).stem if member.lower().endswith(".fzp") else archive.stem
                        if stem.startswith("part."):
                            stem = stem[5:]
                        if len(stem) < 4 or re.fullmatch(r"[0-9a-f_]{20,}", stem):
                            stem = archive.stem
                        found.append((stem, xml_txt))
        except Exception:
            continue
    return found


def _parse_fzp_collection(
    fzp_entries: list[tuple[str, str]],
    source_name: str,
    id_prefix: str,
    default_mfr: str,
    addr_map: dict[str, list[str]],
    existing_norms: set[str],
    seen_titles: set[str],
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for stem, xml_txt in fzp_entries:
        try:
            root = ET.fromstring(xml_txt)
        except Exception:
            continue

        raw_title = (root.findtext("title") or "").strip()
        desc = strip_html(root.findtext("description") or "")
        tags = [(t.text or "").strip() for t in root.findall("./tags/tag") if t.text]
        props = {
            (p.attrib.get("name") or "").lower(): (p.text or "").strip()
            for p in root.findall("./properties/property")
        }

        # Recover clean title when .fzp uses junk headers like "Package:" or empty title
        title = raw_title
        if not title or len(title) < 4 or title.lower().strip() in FRITZING_JUNK_TITLES or title.endswith(":"):
            cand = (props.get("family") or "").strip()
            if not cand or cand.lower() in FRITZING_JUNK_TITLES or len(cand) < 4:
                first_clause = desc.split(".")[0].split("Features:")[0].strip() if desc else ""
                cand = first_clause[:72] if len(first_clause) >= 5 else re.sub(r"[_-]+", " ", stem).strip()
            title = cand
        title = re.sub(r"\s+", " ", title).strip()
        if not title or len(title) < 4 or title.lower() in FRITZING_JUNK_TITLES:
            continue

        url = (root.findtext("url") or "").strip()
        if not url.startswith("http"):
            url = None

        blob = f"{title} {desc} {' '.join(tags)} {props.get('family', '')}".lower()
        if any(sk in title.lower() or sk in props.get("family", "").lower() for sk in FRITZING_SKIP_WORDS):
            continue
        if not any(hk in blob for hk in FRITZING_KEEP_HINTS):
            continue

        # Extract a clean part number (avoid generic words like "Tri-Axis" or "Package:")
        pn = props.get("part number") or props.get("mpn") or props.get("sku") or ""
        if not pn or pn.lower() in FRITZING_JUNK_TITLES:
            m_chip = re.search(r"\b([A-Z]{2,6}[-_]?\d{2,5}[A-Z0-9-]*)\b", f"{title} {desc[:120]}")
            pn = m_chip.group(1) if m_chip else title.split()[0]
        norm_title = re.sub(r"[^a-z0-9]", "", title.lower())
        norm_pn = re.sub(r"[^A-Z0-9]", "", pn.upper())
        if norm_title in seen_titles or (len(norm_pn) >= 5 and norm_pn in existing_norms):
            continue
        seen_titles.add(norm_title)
        if len(norm_pn) >= 5:
            existing_norms.add(norm_pn)

        pin_names = [
            (c.attrib.get("name") or "").strip()
            for c in root.findall("./connectors/connector")
            if (c.attrib.get("name") or "").strip()
        ]
        i2c_addrs = lookup_i2c_addrs(f"{title} {desc}", pn, addr_map)
        cat_label, base_kind, base_pins, base_cfg, is_inline, sec_unit, base_hint = classify_adafruit_product(
            f"{title} {' '.join(tags)}", tags, i2c_addrs
        )

        # Pin-first intelligence! If Fritzing provides real module pins, ALWAYS analyze them!
        supply_prop = props.get("voltage") or ""
        if pin_names:
            analyzed = analyze_raw_pinout(
                title,
                f"{desc} {' '.join(tags)}",
                pin_names,
                cat_label,
                base_kind,
                is_inline,
                i2c_addrs,
                supply_prop,
            )
            kind = analyzed["kind"]
            pin_reqs = analyzed["pin_requirements"]
            default_cfg = analyzed["default_config"]
            hint = analyzed["driver_hint"]
            default_inline = analyzed["default_inline"]
            pin_guide = analyzed["pin_guide"]
            wiring = analyzed["wiring_notes"]
            supply_v = analyzed["supply_voltage"]
        else:
            kind = base_kind
            pin_reqs = base_pins
            default_cfg = base_cfg
            hint = base_hint
            default_inline = []
            pin_guide = []
            supply_v = supply_prop or ("5V / 3.3V" if "5v" in blob else "3.3V Logic")
            wiring = "Pico mapping: " + ", ".join(f"{pr['label']} → GP{pr['recommended_gpio']}" for pr in pin_reqs) + "." if pin_reqs else "Consult module pinout."

        if "ct" in tags or "current transformer" in blob or "sct-013" in blob:
            default_inline = recipe_ac_ct_current("adc")

        mfr = props.get("manufacturer") or (
            "SparkFun" if "sparkfun" in blob else (
                "Seeed Studio" if "grove" in blob or "seeed" in blob else (
                    "DFRobot" if "dfrobot" in blob else (
                        "Waveshare" if "waveshare" in blob else (
                            "Pololu" if "pololu" in blob else (
                                "Adafruit" if "adafruit" in blob else default_mfr
                            )
                        )
                    )
                )
            )
        )
        short_desc = desc[:340] if desc else f"{title} ({', '.join(tags[:5])})."

        results.append({
            "id": f"{id_prefix}_{slugify(stem)}",
            "name": title[:96],
            "manufacturer": mfr,
            "part_number": pn[:48],
            "category": cat_label,
            "kind": kind,
            "description": short_desc,
            "supply_voltage": supply_v,
            "wiring_notes": wiring,
            "formula_description": f"Interface: {hint}" + (f" · I2C {', '.join(i2c_addrs)}" if i2c_addrs else ""),
            "driver_hint": hint,
            "purchase_url": url,
            "vendor": mfr if url else None,
            "datasheet_url": None,
            "image_url": None,
            "i2c_addresses": i2c_addrs,
            "source": source_name,
            "electrical_value": props.get("resistance") or props.get("capacitance") or None,
            "is_inline_part": is_inline,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [],
            "default_inline_components": default_inline,
            "default_config": default_cfg,
            "secondary_unit": sec_unit,
            "custom": False,
        })
    return results


def build_fritzing_catalog(addr_map: dict[str, list[str]], existing_norms: set[str]) -> list[dict[str, Any]]:
    """Harvest Fritzing core parts + official vendor Fritzing libraries (Seeed, DFRobot, SparkFun, Waveshare, Johnny-Five)."""
    seen_titles: set[str] = set()
    all_results: list[dict[str, Any]] = []

    # 1. Core Fritzing parts (sparse checkout core/)
    core_repo = CACHE_DIR / "fritzing-parts"
    if not (core_repo / ".git").exists():
        print("  [git] sparse-cloning fritzing/fritzing-parts (core/)...")
        run_git([
            "clone", "--depth", "1", "--filter=blob:none", "--sparse",
            "https://github.com/fritzing/fritzing-parts.git",
            str(core_repo),
        ])
        run_git(["sparse-checkout", "set", "core"], cwd=core_repo)
    if (core_repo / "core").exists():
        all_results.extend(_parse_fzp_collection(
            _iter_fzp_xml_from_path(core_repo / "core"),
            "Fritzing", "fz", "Community / Generic", addr_map, existing_norms, seen_titles,
        ))

    # 2. Official Vendor Fritzing Repositories (.fzp / .fzpz / .fzbz)
    vendor_repos: list[tuple[str, str, list[str] | None, str, str, str]] = [
        ("seeed-fritzing", "https://github.com/Seeed-Studio/fritzing_parts.git", None, "Seeed Studio", "fz_seeed", "Seeed Studio"),
        ("dfrobot-fritzing", "https://github.com/DFRobot/Fritzing-library.git", None, "DFRobot", "fz_dfr", "DFRobot"),
        ("waveshare-fritzing", "https://github.com/waveshareteam/Fritzing-Parts.git", ["parts"], "Waveshare", "fz_ws", "Waveshare"),
        ("johnny5-fritzing", "https://github.com/rwaldron/fritzing-components.git", ["components"], "Fritzing", "fz_j5", "Community / Generic"),
        ("sparkfun-fritzing", "https://github.com/sparkfun/Fritzing_Parts.git", ["products", "parts"], "SparkFun", "fz_sf", "SparkFun Electronics"),
    ]
    for folder, git_url, sparse_dirs, source_name, prefix, default_mfr in vendor_repos:
        rdir = CACHE_DIR / folder
        try:
            if not (rdir / ".git").exists():
                print(f"  [git] cloning {git_url.split('github.com/')[-1]}...")
                if sparse_dirs:
                    run_git(["clone", "--depth", "1", "--filter=blob:none", "--sparse", git_url, str(rdir)])
                    run_git(["sparse-checkout", "set", *sparse_dirs], cwd=rdir)
                else:
                    run_git(["clone", "--depth", "1", git_url, str(rdir)])
            entries = _iter_fzp_xml_from_path(rdir)
            added = _parse_fzp_collection(entries, source_name, prefix, default_mfr, addr_map, existing_norms, seen_titles)
            print(f"      -> {source_name} ({folder}): {len(added)} parts from {len(entries)} .fzp definitions")
            all_results.extend(added)
        except Exception as exc:
            print(f"      [warn] skipping {folder}: {exc}")

    return all_results


# ============================================================================
# 8. ESPHOME HARDWARE COMPONENT DOCS HARVESTER (esphome/esphome-docs)
# ============================================================================
ESPHOME_VIRTUAL_SLUGS = {
    "index", "template", "homeassistant", "mqtt_subscribe", "uptime", "wifi_signal",
    "wifi_info", "copy", "debug", "integration", "total_daily_energy", "combination",
    "duty_cycle", "duty_time", "pulse_counter", "pulse_meter", "pulse_width", "resistance",
    "ntc", "internal_temperature", "version", "status", "restart", "shutdown", "safe_mode",
    "factory_reset", "ble_rssi", "ble_presence", "sun", "pid", "thermostat", "bang_bang",
    "gpio", "ledc", "esp8266_pwm", "rp2040_pio", "slow_pwm", "sigma_delta_output",
    "binary", "monochromatic", "rgb", "rgbw", "rgbww", "cwww", "color_temperature",
    "partition", "status_led", "esp32_rmt_led_strip", "fastled", "neopixelbus",
    "speed", "hbridge", "forced", "proportion", "adc", "analog_threshold",
}


def build_esphome_catalog(addr_map: dict[str, list[str]], existing_norms: set[str]) -> list[dict[str, Any]]:
    repo_dir = CACHE_DIR / "esphome-docs"
    if not (repo_dir / ".git").exists():
        print("  [git] sparse-cloning esphome/esphome-docs (components/)...")
        run_git([
            "clone", "--depth", "1", "--filter=blob:none", "--sparse",
            "https://github.com/esphome/esphome-docs.git",
            str(repo_dir),
        ])
        run_git([
            "sparse-checkout", "set",
            "src/content/docs/components/sensor",
            "src/content/docs/components/binary_sensor",
            "src/content/docs/components/switch",
            "src/content/docs/components/output",
            "src/content/docs/components/display",
            "src/content/docs/components/light",
            "src/content/docs/components/fan",
        ], cwd=repo_dir)

    base = repo_dir / "src" / "content" / "docs" / "components"
    if not base.exists():
        return []

    results: list[dict[str, Any]] = []
    fm_title_re = re.compile(r'^title:\s*["\']?(.+?)["\']?\s*$', re.M)
    fm_desc_re = re.compile(r'^description:\s*["\']?(.+?)["\']?\s*$', re.M)

    for sub in ("sensor", "binary_sensor", "switch", "output", "display", "light", "fan"):
        d = base / sub
        if not d.exists():
            continue
        for mdx in sorted(d.glob("*.mdx")):
            slug = mdx.stem.lower()
            if slug in ESPHOME_VIRTUAL_SLUGS or slug.startswith("_"):
                continue
            text = mdx.read_text(encoding="utf-8", errors="ignore")
            m_t = fm_title_re.search(text[:1000])
            if not m_t:
                continue
            title = m_t.group(1).strip()
            m_d = fm_desc_re.search(text[:1000])
            fm_desc = m_d.group(1).strip() if m_d else ""

            # Grab first non-import/non-heading body paragraph for richer description
            body = re.sub(r"^---.*?---\s*", "", text, count=1, flags=re.S)
            paras = []
            for line in body.splitlines():
                ls = line.strip()
                if not ls or ls.startswith(("import ", "<", "#", "```", ":::", "|", "!")):
                    continue
                cleaned = re.sub(r"\[([^\]]+)\]\([^\)]+\)", r"\1", ls).replace("`", "")
                if len(cleaned) > 25:
                    paras.append(cleaned)
                    if len(" ".join(paras)) > 240:
                        break
            desc = " ".join(paras)[:340] or fm_desc or f"{title} hardware integration."

            pn = slug.upper().replace("_", "-")
            norm = re.sub(r"[^A-Z0-9]", "", pn)
            if norm in existing_norms:
                continue
            existing_norms.add(norm)

            i2c_addrs = lookup_i2c_addrs(f"{title} {desc}", pn, addr_map)
            cat_label, kind, pin_reqs, default_cfg, is_inline, sec_unit, hint = classify_adafruit_product(
                f"{title} {desc}", [sub], i2c_addrs
            )

            default_inline: list[dict[str, Any]] = []
            if slug == "ct_clamp":
                pin_reqs = [make_pin_req("adc", "AC CT Sense (ADC RMS)", "adc_ac_rms", 26, ADC_GPIOS)]
                default_cfg = make_config("A", scale=30.0, min_value=0.0, max_value=100.0)
                default_inline = recipe_ac_ct_current("adc")
            elif "i2c" in desc.lower() or i2c_addrs:
                default_inline = [
                    make_inline("inl_esp_pu", "4.7 kΩ 1/4W 1% Metal Film Resistor", "resistor", "4.7 kΩ", "pull_up", "I2C pull-ups on SDA & SCL to 3V3 (omit if breakout includes them).", catalog_id="passive_res_4_7k", pin_role="sda", quantity=2),
                ]

            doc_url = f"https://esphome.io/components/{sub}/{slug}.html"
            wiring = f"Interface: {hint}."
            if pin_reqs:
                wiring += " Pico mapping: " + ", ".join(f"{pr['label']} → GP{pr['recommended_gpio']}" for pr in pin_reqs) + "."
            if i2c_addrs:
                wiring += f" I2C addr: {', '.join(i2c_addrs)}."

            results.append({
                "id": f"esph_{sub}_{slugify(slug)}",
                "name": title[:96],
                "manufacturer": "ESPHome Supported Hardware",
                "part_number": pn[:40],
                "category": cat_label,
                "kind": kind,
                "description": desc,
                "supply_voltage": "3.3V / 5V (see hardware docs)",
                "wiring_notes": wiring,
                "formula_description": f"Interface: {hint}" + (f" · I2C {', '.join(i2c_addrs)}" if i2c_addrs else ""),
                "driver_hint": hint,
                "purchase_url": None,
                "vendor": None,
                "datasheet_url": doc_url,
                "image_url": None,
                "i2c_addresses": i2c_addrs,
                "source": "ESPHome",
                "electrical_value": None,
                "is_inline_part": is_inline,
                "pin_requirements": pin_reqs,
                "pin_guide": [],
                "companion_hardware": [],
                "default_inline_components": default_inline,
                "default_config": default_cfg,
                "secondary_unit": sec_unit,
                "custom": False,
            })

    return results


# ============================================================================
# 9. LEGACY OFFICIAL GITHUB HARDWARE ORGS (RadioShackCorp)
# ============================================================================
def build_radioshack_catalog(addr_map: dict[str, list[str]], existing_norms: set[str]) -> list[dict[str, Any]]:
    """Harvests legacy official RadioShack sensor/module repositories from github.com/RadioShackCorp."""
    try:
        path = fetch_cached("radioshack_repos.json", "https://api.github.com/orgs/RadioShackCorp/repos?per_page=100")
        repos = json.loads(path.read_text(encoding="utf-8", errors="ignore"))
    except Exception as exc:
        print(f"  [warn] RadioShackCorp fetch skipped: {exc}")
        return []

    results: list[dict[str, Any]] = []
    for r in repos:
        rname = str(r.get("name") or "").strip()
        rdesc = str(r.get("description") or "").strip()
        html_url = str(r.get("html_url") or "").strip()
        # Skip 2760342 (already curated with full 02A14 date code & ultrasonic_1pin details) and software-only repos
        if "2760342" in rname or "infinitymirror" in rname.lower() or "clock-kit" in rname.lower():
            continue
        m_sku = re.search(r"(\d{7})", rname)
        if not m_sku:
            continue
        sku = m_sku.group(1)
        formatted_sku = f"{sku[:3]}-{sku[3:]}"
        norm = re.sub(r"[^A-Z0-9]", "", sku)
        if norm in existing_norms:
            continue
        existing_norms.add(norm)

        human_name = re.sub(r"^\d{7}[-_]+", "", rname).replace("-", " ").replace("_", " ").strip()
        title = f"RadioShack {human_name} (Cat. No. {formatted_sku})"
        desc = rdesc or f"Legacy RadioShack maker module ({formatted_sku}) with official documentation and example code on GitHub."
        i2c_addrs = lookup_i2c_addrs(f"{title} {desc}", formatted_sku, addr_map)
        cat_label, kind, pin_reqs, default_cfg, is_inline, sec_unit, hint = classify_adafruit_product(
            f"{title} {desc}", ["radioshack"], i2c_addrs
        )
        is_5v = any(k in desc.lower() or k in title.lower() for k in ("5v", "lcd", "led strip", "motor", "camera", "pir"))
        default_inline: list[dict[str, Any]] = []
        if "pir" in title.lower() or "light" in title.lower():
            default_inline = [make_inline("inl_rs_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "VCC/GND bypass capacitor.", catalog_id="passive_cap_100nf", pin_role="power")]
        elif "led strip" in title.lower() or "tricolor" in title.lower():
            default_inline = [make_inline("inl_rs_lvl", "74AHCT125 Quad 3.3V-to-5V High-Speed Level Shifter", "level_shifter", "3.3V → 5V", "level_shift", "Boosts 3.3V Pico data signal to 5V for legacy RadioShack LED strips.", catalog_id="passive_basic_74ahct125", pin_role=pin_reqs[0]["role"] if pin_reqs else "din")]

        results.append({
            "id": f"rs_{sku}",
            "name": title[:96],
            "manufacturer": "RadioShack",
            "part_number": formatted_sku,
            "category": cat_label,
            "kind": kind,
            "description": desc[:340],
            "supply_voltage": "5V DC (VBUS Pin 40) — check 3.3V logic safety" if is_5v else "3.3V–5V DC",
            "wiring_notes": "Official RadioShack docs & sketches archived on GitHub. " + (
                "Pico mapping: " + ", ".join(f"{pr['label']} → GP{pr['recommended_gpio']}" for pr in pin_reqs) + "." if pin_reqs else ""
            ),
            "formula_description": f"Interface: {hint}",
            "driver_hint": hint,
            "purchase_url": None,
            "vendor": None,
            "datasheet_url": html_url or None,
            "image_url": None,
            "i2c_addresses": i2c_addrs,
            "source": "RadioShack",
            "electrical_value": None,
            "is_inline_part": is_inline,
            "pin_requirements": pin_reqs,
            "pin_guide": [],
            "companion_hardware": [],
            "default_inline_components": default_inline,
            "default_config": default_cfg,
            "secondary_unit": sec_unit,
            "custom": False,
        })

    return results


# ============================================================================
# 10. PUBLIC MAKER STORE JSON FEEDS (Pimoroni, M5Stack, The Pi Hut)
# ============================================================================
SHOPIFY_KEEP_KEYWORDS = (
    "sensor", "breakout", "hat", "bonnet", "phat", "unit", "module", "relay",
    "mosfet", "motor", "servo", "stepper", "driver", "fan", "temp", "humid",
    "pressure", "baromet", "co2", "voc", "gas", "air quality", "accel", "gyro",
    "imu", "magnetometer", "compass", "tof", "time of flight", "ultrasonic",
    "lidar", "distance", "proximity", "pir", "radar", "light", "lux", "color",
    "uv ", "spectral", "thermal", "infrared", "current", "voltage", "power monitor",
    "ina2", "adc", "dac", "expander", "multiplexer", "rtc", "soil", "moisture",
    "load cell", "hx711", "thermocouple", "oled", "lcd", "e-ink", "eink", "epaper",
    "tft", "display", "matrix", "neopixel", "ws2812", "led strip", "led ring",
    "buzzer", "amplifier", "microphone", "i2s", "gps", "gnss", "lora", "rfid",
    "nfc", "can bus", "rs485", "rotary encoder", "joystick", "keypad", "touch",
    "resistor", "capacitor", "diode", "transistor", "level shifter", "regulator",
    "buck", "boost", "grove", "qwiic", "stemma", "gravity", "breakout garden",
)

SHOPIFY_EXCLUDE_KEYWORDS = ADAFRUIT_EXCLUDE_KEYWORDS + (
    "raspberry pi 5", "raspberry pi 4", "raspberry pi 3", "raspberry pi zero",
    "compute module", "starter kit", "essentials kit", "desktop kit", "media centre",
    "gift voucher", "voucher", "t-shirt", "mug", "bag", "lanyard", "badge", "hat for",
    "ssd", "nvme", "microsd", "sd card", "camera lens", "tripod", "keyboard", "mouse",
    "power supply uk", "power supply eu", "power supply us", "official power supply",
    "cooling case", "aluminium case", "argon", "flirc", "pimoroni pibow", "pibow",
    "coupe", "frame", "mount", "stand", "desk", "solderless breadboard", "jumper",
    "hook-up wire", "silicone wire", "dupont", "pin header", "female header",
    "male header", "soldering iron", "solder tip", "flux", "braid", "helping hand",
    "magnifying", "storage", "parts box", "bin", "label", "book", "magpi", "hackspace",
    "clearance", "bundle", "pack of 100 screws", "spacers", "nuts", "bolts",
)


def build_shopify_vendor_catalog(
    source_name: str,
    base_url: str,
    cache_prefix: str,
    id_prefix: str,
    addr_map: dict[str, list[str]],
    existing_norms: set[str],
    seen_global_titles: set[str],
    max_pages: int = 8,
) -> list[dict[str, Any]]:
    """Politely harvests & caches public Shopify /products.json feeds for Pimoroni, M5Stack, and The Pi Hut."""
    results: list[dict[str, Any]] = []
    for page in range(1, max_pages + 1):
        url = f"{base_url.rstrip('/')}/products.json?limit=250&page={page}"
        try:
            cache_path = fetch_cached(f"{cache_prefix}_p{page}.json", url)
            data = json.loads(cache_path.read_text(encoding="utf-8", errors="ignore"))
        except Exception as exc:
            print(f"      [warn] {source_name} page {page} stopped: {exc}")
            break
        prods = data.get("products") or []
        if not prods:
            break

        for p in prods:
            title = re.sub(r"\s+", " ", str(p.get("title") or "").strip())
            if not title or len(title) < 4:
                continue
            low = title.lower()
            if any(bad in low for bad in SHOPIFY_EXCLUDE_KEYWORDS):
                continue

            ptype = str(p.get("product_type") or "").strip()
            tags_raw = p.get("tags") or []
            tags = tags_raw if isinstance(tags_raw, list) else [t.strip() for t in str(tags_raw).split(",")]
            body_txt = strip_html(str(p.get("body_html") or ""))
            blob = f"{title} {ptype} {' '.join(tags)} {body_txt[:220]}".lower()

            if not any(hk in blob for hk in SHOPIFY_KEEP_KEYWORDS):
                continue

            variants = p.get("variants") or []
            sku = ""
            if variants and isinstance(variants[0], dict):
                sku = str(variants[0].get("sku") or "").strip()
            if not sku:
                sku = f"{id_prefix.upper()}-{p.get('id', '')}"

            norm_title = re.sub(r"[^a-z0-9]", "", low)
            norm_sku = re.sub(r"[^A-Z0-9]", "", sku.upper())
            if norm_title in seen_global_titles:
                continue
            if len(norm_sku) >= 5 and norm_sku in existing_norms:
                continue
            seen_global_titles.add(norm_title)
            if len(norm_sku) >= 5:
                existing_norms.add(norm_sku)

            vendor = str(p.get("vendor") or source_name).strip() or source_name
            handle = str(p.get("handle") or "").strip()
            buy_url = f"{base_url.rstrip('/')}/products/{handle}" if handle else None
            images = p.get("images") or []
            img_url = str(images[0].get("src") or "").strip() if images and isinstance(images[0], dict) else None

            i2c_addrs = lookup_i2c_addrs(f"{title} {body_txt[:250]}", sku, addr_map)
            cat_label, kind, pin_reqs, default_cfg, is_inline, sec_unit, hint = classify_adafruit_product(
                f"{title} {ptype} {' '.join(tags[:6])}", [ptype, *tags[:6]], i2c_addrs
            )

            is_qwiic = any(k in blob for k in ("qwiic", "stemma qt", "breakout garden", "grove"))
            supply_v = (
                "3.3V–5V DC (Qwiic / Grove / Breakout Garden)" if is_qwiic else (
                    "5V–12V External + 3.3V Logic" if cat_label in ("Motors, Servos & Actuators", "Switching & Relays", "Cooling & Fans")
                    else "3.3V Logic (Pico 3V3 Pin 36)"
                )
            )

            default_inline: list[dict[str, Any]] = []
            if "neopixel" in low or "ws2812" in low:
                default_inline = [
                    make_inline("inl_sh_np_r", "330 Ω 1/4W 1% Metal Film Resistor", "resistor", "330 Ω", "inline_series", "Data-line protection resistor on DIN.", catalog_id="passive_res_330_ohm", pin_role="din"),
                    make_inline("inl_sh_np_c", "1000 µF 16V–25V Electrolytic Capacitor", "capacitor", "1000 µF", "decoupling", "5V bulk supply capacitor.", catalog_id="passive_cap_1000uf_elec", pin_role="power"),
                ]
            elif "hc-sr04" in low:
                default_inline = recipe_5v_to_3v3_divider("echo")
            elif cat_label == "Switching & Relays" and "5v" in low and not i2c_addrs and not is_qwiic:
                default_inline = recipe_5v_relay_module(pin_reqs[0]["role"] if pin_reqs else "signal")

            desc = body_txt[:340] if len(body_txt) >= 16 else f"{title} ({vendor} · {ptype or cat_label})."
            if i2c_addrs and "0x" not in desc.lower():
                desc = f"{desc[:290]} I2C: {', '.join(i2c_addrs)}."

            pin_summary = ", ".join(f"{pr['label']} → GP{pr['recommended_gpio']}" for pr in pin_reqs)
            wiring = f"Power: {supply_v} with shared Pico GND (Pin 38)."
            if pin_summary:
                wiring += f" Pico: {pin_summary}."
            if i2c_addrs:
                wiring += f" I2C: {', '.join(i2c_addrs)}."

            results.append({
                "id": f"{id_prefix}_{p.get('id', slugify(title))}",
                "name": title[:96],
                "manufacturer": vendor,
                "part_number": sku[:48],
                "category": cat_label,
                "kind": kind,
                "description": desc,
                "supply_voltage": supply_v,
                "wiring_notes": wiring,
                "formula_description": f"Interface: {hint}" + (f" · I2C {', '.join(i2c_addrs)}" if i2c_addrs else ""),
                "driver_hint": hint,
                "purchase_url": buy_url,
                "vendor": source_name,
                "datasheet_url": None,
                "image_url": img_url,
                "i2c_addresses": i2c_addrs,
                "source": source_name,
                "electrical_value": None,
                "is_inline_part": is_inline,
                "pin_requirements": pin_reqs,
                "pin_guide": [],
                "companion_hardware": [],
                "default_inline_components": default_inline,
                "default_config": default_cfg,
                "secondary_unit": sec_unit,
                "custom": False,
            })

        if len(prods) < 250:
            break

    return results


# ============================================================================
# 11. CURATED HOME APPLIANCE RETROFIT BLUEPRINTS (SAFE MAINS ISOLATION)
# ============================================================================
def build_appliance_blueprints_catalog() -> list[dict[str, Any]]:
    """
    12 safety-engineered, verified blueprints for interfacing everyday household
    appliances (coffee pots, washers/dryers, digital buttons, garage doors, HVAC,
    sprinklers, sump pumps, crock-pots, space heaters, kettles, humidifiers) to
    a Raspberry Pi Pico using UL-listed relays, PC817 optocouplers, and non-invasive
    SCT-013 current clamps.
    """
    items: list[dict[str, Any]] = []

    def add_app(
        cid: str,
        name: str,
        pn: str,
        kind: str,
        desc: str,
        supply: str,
        wiring: str,
        formula: str,
        hint: str,
        pin_reqs: list[dict[str, Any]],
        pin_guide: list[dict[str, Any]],
        cfg: dict[str, Any],
        inline: list[dict[str, Any]],
        companions: list[dict[str, Any]] | None = None,
        sec_unit: str | None = None,
        buy_url: str | None = None,
        vendor: str | None = None,
    ) -> None:
        items.append({
            "id": cid,
            "name": name,
            "manufacturer": "MCUHive Blueprint",
            "part_number": pn,
            "category": "Home Appliances & Retrofits",
            "kind": kind,
            "description": desc,
            "supply_voltage": supply,
            "wiring_notes": wiring,
            "formula_description": formula,
            "driver_hint": hint,
            "purchase_url": buy_url,
            "vendor": vendor,
            "datasheet_url": None,
            "image_url": None,
            "i2c_addresses": [],
            "source": "Curated",
            "verification": "verified",
            "form_factor": "appliance",
            "electrical_value": None,
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": companions or [],
            "default_inline_components": inline,
            "default_config": cfg,
            "secondary_unit": sec_unit,
            "custom": False,
        })

    # 1. Drip Coffee Maker — Smart Timer + Brew-Complete Current Monitor
    add_app(
        "appliance_coffee_maker_timer_monitor",
        "Drip Coffee Maker — Smart Timer + Brew-Complete Monitor (IoT Relay + SCT-013)",
        "APP-COFFEE-TIMER",
        "relay_switch",
        "Safely automate any mechanical-switch drip coffee pot (Mr. Coffee, Bunn, Hamilton Beach): switch AC power via a UL-listed enclosed IoT Power Relay on a Daily Schedule Timer, and attach a companion SCT-013 AC clamp (adc_ac_rms) + Cycle-Complete Alert to get notified the moment brew current (~8A) drops to keep-warm (~0.5A) or off!",
        "3.3V Logic Control + Enclosed 120VAC IoT Power Relay",
        "⚡ MAINS SAFETY: Never tap bare 120VAC inside a coffee pot! Plug the coffee pot into the Normally-OFF outlet of a UL-listed Digital Loggers IoT Power Relay, leave the pot's mechanical switch ON, and wire IoT Relay (+)/(-) to Pico GP14 & GND. Add an SCT-013-030 clamp on ONE split cord leg (GP26 adc_ac_rms) to trigger a 'Cycle Complete' alert when brew finishes.",
        "Daily Timer rule sets Relay=1 at 06:30 & 0 at 08:00; SCT-013 Cycle-Complete Alert fires when Amps drop from >5A to <2A.",
        "digital_out",
        [make_pin_req("relay", "IoT Power Relay Control (+)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("Relay CTRL (+)", "Pico GP14 (Pin 19)", "gpio", "Drives the opto-isolated 3–48V control terminal of the enclosed IoT Power Relay directly from 3.3V Pico GPIO.", pin_role="relay"),
            make_guide_row("Relay CTRL (-)", "Pico GND (Pin 38)", "ground", "Control return ground (100% isolated from 120VAC mains inside the IoT Relay)."),
            make_guide_row("Normally-OFF Outlet", "Coffee Maker Power Plug (120VAC)", "external", "Plug the drip coffee pot into the 'Normally OFF' AC receptacle and leave its rocker switch ON."),
            make_guide_row("Optional SCT-013", "Companion Component on GP26 (adc_ac_rms)", "optional", "Attach YHDC SCT-013-030 around ONE cord wire (using an AC line splitter) + Cycle-Complete Alert (Active > 5A → Idle < 2A) for 'Coffee Ready!' notifications."),
        ],
        make_config("state", min_value=0.0, max_value=1.0),
        [],
        companions=[
            {
                "name": "Digital Loggers IoT Power Relay (UL-Listed Enclosed 120VAC)",
                "role": "Safe Enclosed AC Switching",
                "required": True,
                "connection": "Connect green terminal (+) to Pico GP14 and (-) to Pico GND; plug coffee pot into Normally-OFF outlet.",
                "purchase_url": "https://www.adafruit.com/product/2935",
                "vendor": "Adafruit",
            },
            {
                "name": "YHDC SCT-013-030 (30A/1V) Non-Invasive AC Current Clamp + Line Splitter",
                "role": "Brew-Complete Current Sensing",
                "required": False,
                "connection": "Clamp around ONE cord leg (via AC line splitter) and wire as a second component on GP26 (adc_ac_rms) with a Cycle-Complete Alert.",
                "purchase_url": "https://www.amazon.com/s?k=SCT-013-030+AC+line+splitter",
                "vendor": "Amazon",
            },
        ],
        buy_url="https://www.adafruit.com/product/2935",
        vendor="Adafruit",
    )

    # 2. Digital Front-Panel Pushbutton Tapper (PC817 Optocoupler Isolated)
    add_app(
        "appliance_optocoupler_button_tapper",
        "Digital Appliance Pushbutton Tapper (PC817 Optocoupler — Hot-Chassis Safe)",
        "APP-OPTO-BTN",
        "relay_switch",
        "Option A (Internal Mod): Safely press tactile front-panel buttons on digital coffee makers (Ninja, Keurig, Cuisinart, Breville), espresso machines, microwaves, or air purifiers from a Pico GPIO using a PC817 optocoupler (5 kV isolation) with automatic 350 ms momentary button-tap pulse.",
        "3.3V Pico LED Drive (5 kV Galvanically Isolated Output)",
        "⚡ HOT-CHASSIS SAFETY: Unplug appliance before opening! Many appliances float their 5V logic rail directly on AC mains — NEVER connect Pico GND to an appliance PCB! Step 1: With appliance unplugged, find the 2 diagonal legs of the tactile Start/Brew switch that beep in continuity when pressed. Step 2: Carefully check DC voltage across those 2 pads while powered (typically 3.3–5V idle → 0V pressed) to mark (+) and (-). Step 3: Unplug again; wire PC817 Pin 1 (Anode) via 220 Ω to Pico GP14, Pin 2 (Cathode) to Pico GND, Pin 4 (Collector) to Button (+), and Pin 3 (Emitter) to Button (-). Momentary pulse_ms=350 automatically releases after each tap!",
        "Momentary 350 ms tap (pulse_ms=350) simulates a crisp finger press; works with One-Shot Daily Timers!",
        "digital_out",
        [make_pin_req("button", "Optocoupler LED Drive (via 220Ω)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("⚡ Bench Safety", "Unplug AC Mains First!", "external", "Unplug appliance and wait 60s for bulk caps to discharge before opening the bezel. NEVER share Pico GND with an appliance control board!"),
            make_guide_row("🔍 Multimeter Check", "Tactile Button (+) & (-) Pads", "optional", "Unplugged: verify continuity beep across 2 diagonal switch legs when pressed. Powered briefly: measure idle DC volts (3.3–5V → 0V pressed) to identify (+) & (-). If capacitive touch or >12V AC, use Option B (SG90 Servo Pusher) instead!"),
            make_guide_row("PC817 Pin 1 (Anode)", "Pico GP14 (Pin 19) via 220 Ω", "gpio", "Drives internal IR LED (~9 mA @ 3.3V) safely within Pico GPIO limits.", pin_role="button"),
            make_guide_row("PC817 Pin 2 (Cathode)", "Pico GND (Pin 38)", "ground", "Pico-side ground ONLY — do NOT bridge to appliance ground!"),
            make_guide_row("PC817 Pin 4 (Collector)", "Appliance Tactile Switch (+) Pad", "external", "5 kV isolated output — wire to the more positive pad of the appliance's pushbutton."),
            make_guide_row("PC817 Pin 3 (Emitter)", "Appliance Tactile Switch (-) Pad", "external", "5 kV isolated output — wire to the lower-voltage pad of the pushbutton (swap pins 3 & 4 if it doesn't trigger)."),
        ],
        make_config("state", min_value=0.0, max_value=1.0, pulse_ms=350),
        [
            make_inline("inl_opto_ic", "PC817 / LTV-817 Optocoupler (4-Pin DIP, 5kV Isolation)", "other", "PC817", "inline_series", "Provides 5,000 Vrms galvanic isolation between Pico and appliance PCB.", catalog_id="passive_basic_pc817", pin_role="button"),
            make_inline("inl_opto_r", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", "Current-limiting resistor in series between Pico GPIO and PC817 Pin 1.", catalog_id="passive_res_220_ohm", pin_role="button"),
        ],
    )

    # 2b. Zero-Opening Micro-Servo Button Pusher (Option B — Tactile & Capacitive Touch!)
    add_app(
        "appliance_servo_button_pusher",
        "Zero-Opening Appliance Button Pusher (SG90 / MG90S Micro-Servo — Fingerbot Style)",
        "APP-SERVO-PUSH",
        "pwm_output",
        "Option B (Zero Opening / Zero AC Exposure): Externally press ANY appliance pushbutton — including Ninja, Keurig, Breville, washer, or capacitive-touch panels (using a tiny strip of conductive copper foil/stylus tip on the arm) — using a 50 Hz SG90/MG90S micro-servo with automatic press-and-return (pulse_ms=600) and silent auto-relax.",
        "5V Servo Power (Pico VBUS Pin 40) + 3.3V 50 Hz PWM Signal",
        "Zero disassembly & zero mains contact! Mount an SG90/MG90S micro-servo beside the appliance's Start/Brew button with 3M VHB tape (for capacitive touch panels, wrap the servo horn tip in conductive copper foil grounded via a 100 pF touch pad or stylus foam). Wire Brown→Pico GND, Red→Pico VBUS 5V (Pin 40) with a 100–470 µF cap across 5V/GND, and Orange→Pico GP14. Setpoint (e.g., 75%) swings the horn to press for pulse_ms (600 ms), returns to 0° rest, and disables PWM so the servo stays silent!",
        "50 Hz Servo PWM (0.5–2.4 ms pulse): Tap swings to Press Angle (%), holds pulse_ms (600 ms), returns to 0°, then relaxes.",
        "servo_pusher",
        [make_pin_req("pwm", "SG90 Servo Signal (Orange, 50 Hz)", "pwm", 14, ALL_GPIOS)],
        [
            make_guide_row("Orange (Signal)", "Pico GP14 (Pin 19)", "gpio", "50 Hz servo PWM driven by native MCUHive servo_pusher driver (auto-relaxes after press).", pin_role="pwm"),
            make_guide_row("Red (+5V Power)", "Pico VBUS 5V (Pin 40)", "power", "5V servo supply — add 100 µF–470 µF decoupling cap across Red & Brown near the servo to prevent Pico brownouts!"),
            make_guide_row("Brown (GND)", "Pico GND (Pin 38)", "ground", "Common Pico ground."),
            make_guide_row("Servo Horn Tip", "Mounted Over Appliance Start / Brew Button", "external", "Secure servo body with 3M VHB tape. For flat capacitive-touch buttons, attach a tiny piece of conductive stylus foam/copper tape to the horn tip!"),
            make_guide_row("Companion Sensor", "Optional GP26 (GL5528 LDR or SCT-013)", "optional", "Pair with an Optical LED Sensor or SCT-013 current clamp + Cycle-Complete Alert to get notified when brewing/cycle finishes."),
        ],
        make_config("%", min_value=0.0, max_value=100.0, pwm_freq_hz=50, pulse_ms=600),
        [
            make_inline("inl_srv_cap", "100 µF 25V Electrolytic Capacitor", "capacitor", "100 µF 25V", "decoupling", "Placed across 5V VBUS and GND right at the servo header to absorb startup current spikes.", catalog_id="passive_cap_100uf_elec", pin_role="power"),
            make_inline("inl_srv_r", "330 Ω 1/4W 1% Metal Film Resistor", "resistor", "330 Ω", "inline_series", "Optional signal protection resistor in series between Pico GP14 and SG90 Orange wire.", catalog_id="passive_res_330_ohm", pin_role="pwm"),
        ],
        companions=[
            {
                "name": "TowerPro SG90 / MG90S 9g Micro Servo Motor",
                "role": "External Mechanical Button Pusher",
                "required": True,
                "connection": "Wire Orange→GP14, Red→VBUS (Pin 40), Brown→GND (Pin 38) and mount next to the appliance's Brew/Start button.",
                "purchase_url": "https://www.adafruit.com/product/169",
                "vendor": "Adafruit",
            },
        ],
        buy_url="https://www.adafruit.com/product/169",
        vendor="Adafruit",
    )

    # 2c. Digital Coffee Maker Dual-Path Retrofit (Ninja / Keurig / Cuisinart / Breville)
    add_app(
        "appliance_digital_coffee_maker_retrofit",
        "Digital Coffee Maker — Dual-Path Smart Retrofit (Ninja / Keurig / Cuisinart / Breville)",
        "APP-DIGITAL-COFFEE",
        "relay_switch",
        "Complete Pico retrofit guide for modern microcontroller coffee makers (SharkNinja CE/CM/CF/CFP/CP series, Keurig, Cuisinart, Breville, DeLonghi) where an AC outlet relay alone only puts the machine in Standby. Choose Option A (5 kV isolated PC817 button tap), Option B (zero-opening SG90 micro-servo pusher), plus Option C (Optical LED or SCT-013 brew-complete alert) right in Step 2!",
        "Option A: 3.3V PC817 (5 kV Isolated) | Option B: 5V SG90 Servo (Zero-Opening)",
        "Digital coffee makers wake in Standby when plugged in — they need a momentary Brew button tap (NOT a latched AC switch)! Pick your preferred path in Step 2's Retrofit Switcher: Option A (Internal PC817 Optocoupler + 220 Ω on GP14, pulse_ms=350, after multimeter check on tactile Brew switch pads — NEVER share GND!) OR Option B (Zero-Opening SG90 Micro-Servo on GP14 @ 50 Hz, pulse_ms=600 — works even on capacitive touch panels!). Add a second component on GP26 (GL5528 Optical LED Sensor over the Brew/Ready LED, or SCT-013-030 clamp on a split AC cord) + Cycle-Complete Alert for 'Coffee Ready!' notifications.",
        "One-Shot Daily Timer triggers a 350 ms PC817 tap (or 600 ms SG90 press); GP26 Optical/SCT-013 Cycle-Complete Alert fires when brew finishes.",
        "digital_out",
        [make_pin_req("button", "Brew Button Trigger (Option A PC817 or switch to Option B Servo)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("⚡ Safety First", "Unplug Before Opening (or Pick Option B)", "external", "Digital coffee makers use a two-board Power/Relay PCB + Front UI PCB; many float UI logic on mains! Never tie Pico GND to coffee maker GND — use PC817 (Option A) or external SG90 Servo (Option B)."),
            make_guide_row("🔍 Bench Probe", "Verify Button Type & Polarity", "optional", "Physical clicking button → Option A: unplugged continuity across diagonal pads, then briefly check idle DC volts (3.3–5V → 0V pressed) to find (+)/(-). Flat capacitive touch → pick Option B (SG90 Servo + foil tip)!"),
            make_guide_row("Option A: PC817 Pin 1", "Pico GP14 (Pin 19) via 220 Ω", "gpio", "Drives PC817 LED for 350 ms momentary Brew tap (auto-releases on Pico).", pin_role="button"),
            make_guide_row("Option A: PC817 Pin 2", "Pico GND (Pin 38)", "ground", "Pico ground ONLY — isolated 5 kV from coffee maker PCB."),
            make_guide_row("Option A: PC817 Pins 4/3", "Coffee Maker Brew Switch (+) / (-)", "external", "Solder isolated Collector (Pin 4) → (+) pad and Emitter (Pin 3) → (-) pad."),
            make_guide_row("Option B (No-Open)", "Switch to SG90 Micro-Servo in Step 2", "optional", "Click 'Option B: SG90 Servo Pusher' in the Step 2 Retrofit Switcher for zero-soldering external button pressing (GP14 @ 50 Hz, 600 ms tap)."),
            make_guide_row("Option C (Ready Alert)", "Companion Sensor on GP26 (ADC0)", "optional", "Add a second component: GL5528 Optical LED Sensor taped over the Brew/Ready LED (zero AC contact) OR SCT-013-030 clamp on a split cord, then create a Cycle-Complete Alert!"),
        ],
        make_config("state", min_value=0.0, max_value=1.0, pulse_ms=350),
        [
            make_inline("inl_dcoff_opto", "PC817 / LTV-817 Optocoupler (4-Pin DIP, 5kV Isolation)", "other", "PC817", "inline_series", "5 kV galvanic isolation across tactile Brew switch (Option A).", catalog_id="passive_basic_pc817", pin_role="button"),
            make_inline("inl_dcoff_r", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", "Limits Pico GP14 current into PC817 Pin 1 (~9 mA).", catalog_id="passive_res_220_ohm", pin_role="button"),
        ],
        companions=[
            {
                "name": "Option B Alternative: TowerPro SG90 / MG90S 9g Micro Servo",
                "role": "Zero-Opening External Button Pusher",
                "required": False,
                "connection": "Use instead of PC817 if you prefer not to open the coffee maker or if your model uses capacitive touch buttons.",
                "purchase_url": "https://www.adafruit.com/product/169",
                "vendor": "Adafruit",
            },
            {
                "name": "Option C Ready Sensor: GL5528 Photoresistor (LDR) or YHDC SCT-013-030 Clamp",
                "role": "Brew-Complete Detection ('Coffee Ready!' Alert)",
                "required": False,
                "connection": "Wire as a 2nd component on Pico GP26 (ADC0) and attach an 'Appliance Cycle Finished' alert rule.",
                "purchase_url": "https://www.adafruit.com/product/161",
                "vendor": "Adafruit",
            },
        ],
    )

    # 3. Washer / Dryer Cycle-Complete Monitor (SCT-013 Current + Vibration)
    add_app(
        "appliance_washer_dryer_monitor",
        "Washing Machine / Dryer Cycle-Complete Monitor (SCT-013 AC Clamp)",
        "APP-LAUNDRY-MON",
        "analog_sensor",
        "Non-invasively monitor any standard washing machine, dryer, or dishwasher power cord with an SCT-013-030 AC clamp (adc_ac_rms) and fire a Cycle-Complete Alert to Discord/ntfy/Email when the load finishes!",
        "3.3V Bias Divider (Non-Invasive AC Clamp — Zero Mains Contact)",
        "⚡ MAINS SAFETY: Clamp SCT-013 around ONE insulated conductor ONLY (via an AC line splitter — never clamp an unsplit cord). Wire the 10k/10k 1.65V virtual ground divider + 10 µF cap + 1 kΩ series resistor into Pico GP26 (adc_ac_rms). Add a Cycle-Complete Alert (Active > 2.5A for 60s → Idle < 0.5A).",
        "Amps_RMS = V_rms × 30.0 (for SCT-013-030 30A/1V clamp).",
        "adc_ac_rms",
        [make_pin_req("adc", "AC Current RMS Input (ADC0)", "adc_ac_rms", 26, ADC_GPIOS)],
        [
            make_guide_row("3V3 Bias", "Pico 3V3 (Pin 36) via 10 kΩ", "power", "Upper leg of 1.65V virtual ground divider."),
            make_guide_row("GND Bias", "Pico AGND (Pin 33) via 10 kΩ + 10 µF", "ground", "Lower leg + AC bypass cap for 1.65V mid-rail reference."),
            make_guide_row("CT Sleeve", "1.65V Virtual Ground Midpoint", "tie", "References the AC sine wave safely around 1.65V."),
            make_guide_row("CT Tip", "Pico GP26 (Pin 31) via 1 kΩ", "gpio", "AC-biased RMS waveform sampled at 240 pts / 60 Hz.", pin_role="adc"),
            make_guide_row("Split Core", "ONE Appliance Hot/Neutral Conductor", "external", "Use a plug-in AC line splitter (1× loop) — never strip mains insulation!"),
        ],
        make_config("A", scale=30.0, offset=0.0, min_value=0.0, max_value=30.0, poll_interval_ms=2000),
        [
            make_inline("inl_laun_b", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", "Two equal 10 kΩ resistors creating 1.65V mid-rail virtual ground.", catalog_id="passive_res_10k", pin_role="power", quantity=2),
            make_inline("inl_laun_c", "10 µF 50V Electrolytic Capacitor", "capacitor", "10 µF", "decoupling", "Bypass cap from 1.65V virtual ground node to AGND.", catalog_id="passive_cap_10uf_elec", pin_role="power"),
            make_inline("inl_laun_p", "1 kΩ 1/4W 1% Metal Film Resistor", "resistor", "1 kΩ", "inline_series", "Series protection resistor into Pico GP26.", catalog_id="passive_res_1k", pin_role="adc"),
        ],
    )

    # 4. Non-Invasive Appliance "Ready / Done" Optical LED Sensor Tap
    add_app(
        "appliance_optical_led_sensor",
        "Appliance 'Ready / Done' Indicator LED Optical Sensor (LDR / Photodiode)",
        "APP-LED-TAP",
        "analog_sensor",
        "Tape a photoresistor (LDR) + black electrical tape directly over a coffee maker, dishwasher, oven, or dehydrator's status LED for 100% non-invasive, galvanically isolated 'Done' detection with zero warranty voiding.",
        "3.3V Voltage Divider (Pico 3V3 Pin 36)",
        "Wire LDR between Pico 3V3 (Pin 36) and GP26 (ADC0), and a 10 kΩ fixed resistor from GP26 to AGND (Pin 33). Tape the LDR face-down over the appliance's 'Ready' or 'Brew' LED with opaque tape to block ambient room light.",
        "LED ON raises ADC voltage (e.g., >1.8V); LED OFF drops near 0.1V. Use Threshold or Cycle-Complete Alert.",
        "adc_generic",
        [make_pin_req("adc", "Optical LED Divider (ADC0)", "adc", 26, ADC_GPIOS)],
        [
            make_guide_row("LDR Lead 1", "Pico 3V3 (Pin 36)", "power", "3.3V divider top rail."),
            make_guide_row("LDR Lead 2 + 10kΩ", "Pico GP26 (Pin 31)", "gpio", "Divider midpoint — voltage rises sharply when indicator LED illuminates.", pin_role="adc"),
            make_guide_row("10 kΩ Bottom", "Pico AGND (Pin 33)", "ground", "Analog ground return."),
            make_guide_row("LDR Face", "Taped Over Appliance Status LED", "external", "Cover with black tape so room lights do not cause false readings."),
        ],
        make_config("V", scale=1.0, offset=0.0, min_value=0.0, max_value=3.3, poll_interval_ms=1000),
        [
            make_inline("inl_ldr_r", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", "Lower divider resistor from GP26 to AGND.", catalog_id="passive_res_10k", pin_role="adc"),
            make_inline("inl_ldr_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Smooths PWM-dimmed appliance indicator LEDs for steady ADC readings.", catalog_id="passive_cap_100nf", pin_role="adc"),
        ],
    )

    # 5. Garage Door Opener (Isolated Dry-Contact Relay + Magnetic Reed Sensor)
    add_app(
        "appliance_garage_door_controller",
        "Garage Door Opener Controller (Dry-Contact Relay + Open/Closed Reed Switch)",
        "APP-GARAGE-CTRL",
        "relay_switch",
        "Control any standard dry-contact garage door opener (non-Security+ 2.0 encrypted wall button) by pulsing an isolated relay across the wall-button terminals while reading door Open/Closed state from a magnetic reed switch.",
        "5V Relay Supply (Pico VBUS Pin 40) + 3.3V Logic (BJT Isolated)",
        "Drive a 5V relay module via 2N2222A + 1 kΩ on Pico GP14 and wire the isolated relay COM + NO terminals in parallel with the garage wall pushbutton. Wire a magnetic reed switch between Pico GP16 and GND (internal pull-up: 0 = Closed, 1 = Open).",
        "Pulse Relay ON (500 ms) to toggle door; GP16 reads 0 (Closed) / 1 (Open).",
        "digital_out",
        [
            make_pin_req("relay", "Wall-Button Relay Trigger", "digital_out", 14, ALL_GPIOS),
            make_pin_req("door_reed", "Door Closed Reed Switch", "digital_in", 16, ALL_GPIOS, required=False),
        ],
        [
            make_guide_row("Relay DC+", "Pico VBUS 5V (Pin 40)", "power", "5V relay coil supply (+ 100 µF decoupling cap)."),
            make_guide_row("Relay GND", "Pico GND (Pin 38)", "ground", "Common Pico ground."),
            make_guide_row("Relay IN", "Pico GP14 (Pin 19) via 2N2222A + 1 kΩ", "gpio", "Safe low-side trigger (zero 5V back-feed to Pico).", pin_role="relay"),
            make_guide_row("Reed Switch", "Pico GP16 (Pin 21) & GND", "gpio", "Magnetic door contact (internal pull-up enabled).", pin_role="door_reed"),
            make_guide_row("COM / NO", "Garage Opener Wall-Button Terminals (Red/White)", "external", "Dry-contact isolated closure in parallel with existing push-button (low-voltage 12–24V)."),
        ],
        make_config("state", min_value=0.0, max_value=1.0, pulse_ms=500),
        recipe_5v_relay_module("relay"),
    )

    # 6. 24VAC Furnace / Boiler / HVAC Thermostat Call Relay (R-W-Y-G)
    add_app(
        "appliance_hvac_24vac_thermostat_relay",
        "24VAC Furnace / Boiler / HVAC Thermostat Relay Interface (R → W/Y/G)",
        "APP-HVAC-24VAC",
        "relay_switch",
        "Safely interface a 24VAC residential furnace, boiler, or HVAC air handler call wire (R→W Heat, R→Y Cool, or R→G Fan) using an opto-isolated relay board controlled by a Pico + closed-loop temperature automation.",
        "5V Relay Supply (Pico VBUS Pin 40) + Isolated 24VAC Contacts",
        "⚡ 24VAC ISOLATION: Never connect HVAC 24VAC wires to Pico GPIO! Drive the relay board IN from Pico GP14 via 2N2222A + 1 kΩ. Connect thermostat 'R' (24VAC hot) to relay COM and 'W' (Heat) / 'Y' (Cool) / 'G' (Fan) to relay NO. Pair with a BME280/MCP9808 sensor + Threshold/Hysteresis Automation rule.",
        "Relay=1 closes R→W/Y/G (24VAC call ON); failsafe holds OFF on disconnect.",
        "digital_out",
        [make_pin_req("call", "HVAC 24VAC Relay Trigger", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("Relay DC+", "Pico VBUS 5V (Pin 40)", "power", "5V relay coil supply."),
            make_guide_row("Relay GND", "Pico GND (Pin 38)", "ground", "Pico ground ONLY (isolated from HVAC 24VAC transformer)."),
            make_guide_row("Relay IN", "Pico GP14 (Pin 19) via 2N2222A + 1 kΩ", "gpio", "Safe 3.3V-to-5V relay driver stage.", pin_role="call"),
            make_guide_row("COM", "HVAC Thermostat R (24VAC Hot)", "external", "Isolated relay common terminal."),
            make_guide_row("NO", "HVAC Thermostat W (Heat) / Y (Cool) / G (Fan)", "external", "Closes when Relay=1 to call furnace/AC/fan."),
        ],
        make_config("state", min_value=0.0, max_value=1.0),
        recipe_5v_relay_module("call"),
    )

    # 7. 24VAC Lawn Sprinkler / Irrigation Solenoid Zone Controller
    add_app(
        "appliance_sprinkler_24vac_valve",
        "24VAC Lawn Sprinkler / Irrigation Solenoid Zone Controller",
        "APP-SPRINKLER-24V",
        "relay_switch",
        "Control standard 24VAC irrigation solenoid valves (Rain Bird, Hunter, Orbit) with Scheduled Daily Timers and optional soil moisture automation.",
        "5V Relay Supply (Pico VBUS Pin 40) + External 24VAC Irrigation Transformer",
        "Wire external 24VAC transformer leg 1 to relay COM, relay NO to solenoid valve wire 1, and solenoid wire 2 back to 24VAC common. Trigger relay safely from Pico GP14 via 2N2222A + 1 kΩ and configure a Daily Schedule Timer (e.g. 06:00–06:20).",
        "Relay=1 energizes 24VAC solenoid (Water ON); failsafe closes valve OFF if disconnected.",
        "digital_out",
        [make_pin_req("zone", "Irrigation Zone Relay Trigger", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("Relay DC+", "Pico VBUS 5V (Pin 40)", "power", "5V relay coil supply."),
            make_guide_row("Relay GND", "Pico GND (Pin 38)", "ground", "Pico-side ground."),
            make_guide_row("Relay IN", "Pico GP14 (Pin 19) via 2N2222A + 1 kΩ", "gpio", "Drives zone relay safely from Pico GPIO.", pin_role="zone"),
            make_guide_row("COM / NO", "External 24VAC Solenoid Valve Loop", "external", "Switches 24VAC (0.2–0.5A) to Rain Bird / Hunter / Orbit zone valve."),
        ],
        make_config("state", min_value=0.0, max_value=1.0),
        recipe_5v_relay_module("zone"),
    )

    # 8. Sump Pump Run-Time & High-Water Float Alarm
    add_app(
        "appliance_sump_pump_monitor",
        "Sump Pump High-Water Float & Run-Time Monitor",
        "APP-SUMP-MON",
        "digital_input",
        "Monitor a basement sump pit or condensate tank with a sealed magnetic float switch on Pico GP16 (plus an optional SCT-013 AC clamp on GP26) to fire instant Critical Alerts if water rises too high or the pump fails to kick on.",
        "3.3V Logic (Pico Internal Pull-Up — Zero Mains Contact)",
        "Connect the two sealed float-switch leads directly between Pico GP16 (Pin 21) and GND (Pin 38). Mount float switch 2–3 inches above normal pump-kick-on height. Add a Critical Alert rule when GP16 changes state!",
        "0 = Float Closed (Alarm/Normal depending on float orientation); 1 = Float Open.",
        "digital_in",
        [make_pin_req("float", "High-Water Float Switch", "digital_in", 16, ALL_GPIOS)],
        [
            make_guide_row("Float Wire 1", "Pico GP16 (Pin 21)", "gpio", "Digital input with internal 3.3V pull-up enabled.", pin_role="float"),
            make_guide_row("Float Wire 2", "Pico GND (Pin 38)", "ground", "Common ground return."),
            make_guide_row("Optional SCT-013", "Companion Component on GP26 (adc_ac_rms)", "optional", "Add an SCT-013 clamp on ONE pump cord wire to log pump cycles and alert if pump runs nonstop."),
        ],
        make_config("state", min_value=0.0, max_value=1.0),
        [make_inline("inl_flt_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Optional hardware debounce capacitor across GP16 and GND for long wire runs.", catalog_id="passive_cap_100nf", pin_role="float")],
    )

    # 9. Slow Cooker / Crock-Pot Smart Timer & Vessel Temp Probe
    add_app(
        "appliance_crockpot_smart_timer",
        "Slow Cooker / Crock-Pot Smart Timer & Auto-Shutoff (IoT Relay)",
        "APP-CROCKPOT",
        "relay_switch",
        "Turn any classic analog-dial slow cooker (Low / High knob) into a scheduled smart cooker using a UL-listed IoT Power Relay on a Daily Timer, optionally paired with a waterproof DS18B20 probe for closed-loop sous-vide / keep-warm control.",
        "3.3V Logic Control + Enclosed 120VAC IoT Power Relay",
        "⚡ MAINS SAFETY: Plug slow cooker into the Normally-OFF outlet of a UL-listed IoT Power Relay and set dial to LOW/HIGH. Connect IoT Relay (+) to Pico GP14 and (-) to GND. Configure a Daily Schedule Timer (or DS18B20 Threshold rule) and edge watchdog failsafe = OFF.",
        "Relay=1 energizes cooker; failsafe=0 prevents overcooking if hub disconnects.",
        "digital_out",
        [make_pin_req("relay", "IoT Power Relay Control (+)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("Relay CTRL (+)", "Pico GP14 (Pin 19)", "gpio", "Direct 3.3V logic input to enclosed IoT Power Relay.", pin_role="relay"),
            make_guide_row("Relay CTRL (-)", "Pico GND (Pin 38)", "ground", "Isolated control return."),
            make_guide_row("Normally-OFF Outlet", "Slow Cooker 120VAC Plug", "external", "UL-listed 12A enclosed switching — zero exposed mains wiring."),
        ],
        make_config("state", min_value=0.0, max_value=1.0),
        [],
        companions=[
            {
                "name": "Digital Loggers IoT Power Relay (UL-Listed Enclosed 120VAC)",
                "role": "Safe Enclosed AC Switching",
                "required": True,
                "connection": "Connect (+) to Pico GP14, (-) to GND; plug slow cooker into Normally-OFF outlet.",
                "purchase_url": "https://www.adafruit.com/product/2935",
                "vendor": "Adafruit",
            }
        ],
        buy_url="https://www.adafruit.com/product/2935",
        vendor="Adafruit",
    )

    # 10. Space Heater Safety Thermostat Controller
    add_app(
        "appliance_space_heater_thermostat",
        "Space Heater / Greenhouse Heater Safety Thermostat (15A UL IoT Relay)",
        "APP-HEATER-CTRL",
        "relay_switch",
        "Control a mechanical-switch space heater or greenhouse heater safely with room temperature hysteresis, hardware watchdog OFF failsafe, and overheat alerts. Always verify heater amperage stays under the relay's continuous UL rating (≤12A / 1440W continuous).",
        "3.3V Logic Control + Enclosed 120VAC IoT Power Relay (≤12A Continuous)",
        "⚡ HIGH-CURRENT SAFETY: NEVER use a cheap blue 10A bare relay board on a 1500W space heater! Use a UL-listed enclosed IoT Power Relay (≤12A continuous) or heavy-duty 25A heatsinked SSR, keep the heater's built-in tip-over & thermal fuse intact, and set MCUHive Edge Failsafe to Fixed Setpoint = 0 (OFF)!",
        "Pair with BME280/MCP9808 + Threshold Automation (Heat ON < 66°F, Hysteresis 2°F).",
        "digital_out",
        [make_pin_req("relay", "Heater Relay Control (+)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("Relay CTRL (+)", "Pico GP14 (Pin 19)", "gpio", "Drives enclosed UL-listed IoT Power Relay control input.", pin_role="relay"),
            make_guide_row("Relay CTRL (-)", "Pico GND (Pin 38)", "ground", "Isolated control return."),
            make_guide_row("Normally-OFF Outlet", "Mechanical-Switch Heater (≤12A / 1440W)", "external", "Verify heater wattage is within continuous relay rating and keep heater's internal thermostat/tip-over active."),
        ],
        make_config("state", min_value=0.0, max_value=1.0),
        [],
        buy_url="https://www.adafruit.com/product/2935",
        vendor="Adafruit",
    )

    # 11. Electric Kettle Boil-Done Monitor & Morning Auto-Boil
    add_app(
        "appliance_kettle_boil_monitor",
        "Electric Kettle Auto-Boil Timer & Boil-Done Monitor",
        "APP-KETTLE-MON",
        "relay_switch",
        "Pre-boil a mechanical-latch electric kettle on a morning Daily Timer via a UL-listed IoT Power Relay, and pair with an SCT-013 current clamp + Cycle-Complete Alert to ping you the instant its internal bimetallic switch clicks off at 100°C!",
        "3.3V Logic Control + Enclosed 120VAC IoT Power Relay",
        "⚡ MAINS SAFETY: Plug kettle into the Normally-OFF outlet of a UL-listed IoT Power Relay (keep continuous draw ≤12A). Wire (+) to Pico GP14 and (-) to GND. Add an SCT-013 clamp on GP26 + Cycle-Complete Alert (Active > 6A → Idle < 1A) for instant 'Water Boiled!' notifications.",
        "Daily Timer starts kettle; kettle's own boil-off thermostat cuts current -> Cycle-Complete Alert fires.",
        "digital_out",
        [make_pin_req("relay", "Kettle IoT Relay Control (+)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("Relay CTRL (+)", "Pico GP14 (Pin 19)", "gpio", "Direct 3.3V logic trigger to enclosed IoT Power Relay.", pin_role="relay"),
            make_guide_row("Relay CTRL (-)", "Pico GND (Pin 38)", "ground", "Isolated control return."),
            make_guide_row("Normally-OFF Outlet", "Electric Kettle Base (≤12A)", "external", "Kettle's own internal boil-dry & steam shutoff stays 100% intact for safety."),
        ],
        make_config("state", min_value=0.0, max_value=1.0),
        [],
        buy_url="https://www.adafruit.com/product/2935",
        vendor="Adafruit",
    )

    # 12. Humidifier / Dehumidifier Smart Humidistat
    add_app(
        "appliance_humidifier_humidistat",
        "Humidifier / Dehumidifier Smart Humidistat (IoT Relay + SHT40/BME280)",
        "APP-HUMIDISTAT",
        "relay_switch",
        "Automate any mechanical-switch humidifier, dehumidifier, or grow-tent fogger using an enclosed UL-listed IoT Power Relay driven by an SHT40/BME280/AHT20 humidity sensor with hysteresis anti-short-cycling.",
        "3.3V Logic Control + Enclosed 120VAC IoT Power Relay",
        "Plug the mechanical-switch humidifier/dehumidifier into the Normally-OFF outlet of a UL-listed IoT Power Relay. Wire (+) to Pico GP14 and (-) to GND. For compressor dehumidifiers, set Automation Cooldown ≥ 300s (5 min) to protect the compressor!",
        "Threshold Automation on %RH with 3–5% hysteresis & 300s compressor cooldown.",
        "digital_out",
        [make_pin_req("relay", "Humidifier IoT Relay Control (+)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("Relay CTRL (+)", "Pico GP14 (Pin 19)", "gpio", "Direct 3.3V logic trigger to enclosed IoT Power Relay.", pin_role="relay"),
            make_guide_row("Relay CTRL (-)", "Pico GND (Pin 38)", "ground", "Isolated control return."),
            make_guide_row("Normally-OFF Outlet", "Humidifier / Dehumidifier Plug (120VAC)", "external", "Use ≥300s cooldown on compressor dehumidifiers to avoid short-cycling."),
        ],
        make_config("state", min_value=0.0, max_value=1.0),
        [],
        buy_url="https://www.adafruit.com/product/2935",
        vendor="Adafruit",
    )

    return items


# ============================================================================
# 12. BLAKADDER CONSUMER CONTROL-BOARD TEMPLATES (templates.blakadder.com)
# ============================================================================
def _load_blakadder_gpio_labels() -> dict[int, str]:
    """Parses Blakadder's esp8266.yaml and esp32.yaml Tasmota GPIO component code tables."""
    labels: dict[int, str] = {}
    for fname in ("esp8266.yaml", "esp32.yaml"):
        url = f"https://raw.githubusercontent.com/blakadder/templates/master/_data/{fname}"
        try:
            p = fetch_cached(f"blakadder_{fname}", url)
            cur_id: int | None = None
            for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
                m_c = re.match(r"^\s*-\s*component:\s*(\d+)", line)
                if m_c:
                    cur_id = int(m_c.group(1))
                    continue
                m_l = re.match(r"^\s*label:\s*(.+?)\s*$", line)
                if m_l and cur_id is not None:
                    lbl = m_l.group(1).strip().strip("'\"")
                    if cur_id not in labels or lbl != "None":
                        labels[cur_id] = lbl
                    cur_id = None
        except Exception as exc:
            print(f"      [warn] blakadder {fname}: {exc}")
    return labels


BLAKADDER_SKIP_CATEGORIES = {"bulb", "light", "unsupported"}
BLAKADDER_SKIP_TYPES = {
    "rgbcct", "rgbw", "rgb", "cct", "dimmable", "downlight", "ceiling light", "light",
    "bulb", "led strip", "development board", "module", "display", "ir controller",
}
ESP8266_GPIO_SLOTS = [0, 1, 2, 3, 4, 5, 9, 10, 12, 13, 14, 15, 16, 17]


def build_blakadder_appliance_catalog(
    seen_global_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    """
    Harvests consumer appliance & smart control-board PCB pinouts from Blakadder's
    open templates.json database (filtering out lightbulbs & dev boards, decoding
    real internal Relay / Button / LED / HLW8012 / BL0937 / TuyaMCU GPIO maps).
    """
    gpio_map = _load_blakadder_gpio_labels()
    try:
        path = fetch_cached("blakadder_templates.json", "https://templates.blakadder.com/templates.json")
        raw = path.read_text(encoding="utf-8", errors="ignore")
        fixed = re.sub(
            r'("template"\s*:\s*)([^{\["\n][^\n]*?)(,\s*\n)',
            lambda m: m.group(1) + json.dumps(m.group(2).strip()) + m.group(3),
            raw,
        )
        fixed = re.sub(r",\s*([\]}])", r"\1", fixed)
        tmpls = json.loads(fixed).get("templates") or []
    except Exception as exc:
        print(f"      [warn] blakadder templates.json skipped: {exc}")
        return []

    results: list[dict[str, Any]] = []
    for entry in tmpls:
        if not isinstance(entry, dict):
            continue
        cat_raw = str(entry.get("category") or "").strip().lower()
        type_raw = str(entry.get("type") or "").strip()
        type_l = type_raw.lower()
        name = re.sub(r"\s+", " ", str(entry.get("name") or "").strip())
        model = str(entry.get("model") or "").strip()
        if not name or cat_raw in BLAKADDER_SKIP_CATEGORIES or type_l in BLAKADDER_SKIP_TYPES:
            continue
        tmpl_obj = entry.get("template")
        if isinstance(tmpl_obj, str) and tmpl_obj.strip().startswith("{"):
            try:
                tmpl_obj = json.loads(tmpl_obj)
            except Exception:
                continue
        if not isinstance(tmpl_obj, dict) or not isinstance(tmpl_obj.get("GPIO"), list):
            continue

        gpio_codes = tmpl_obj["GPIO"]
        is_esp8266 = len(gpio_codes) <= 14
        decoded_pins: list[tuple[str, str]] = []
        for idx, code in enumerate(gpio_codes):
            try:
                c_int = int(code)
            except Exception:
                continue
            if c_int in (0, 1, 255):
                continue
            lbl = gpio_map.get(c_int) or gpio_map.get(c_int & 0xFFE0) or f"Func_{c_int}"
            if lbl in ("None", "User"):
                continue
            pin_lbl = f"Board GPIO{ESP8266_GPIO_SLOTS[idx]}" if (is_esp8266 and idx < len(ESP8266_GPIO_SLOTS)) else f"Board GPIO{idx}"
            decoded_pins.append((pin_lbl, lbl))

        if not decoded_pins:
            continue

        display_name = f"{name} ({type_raw})" if type_raw and type_raw.lower() not in name.lower() else name
        norm_title = re.sub(r"[^a-z0-9]", "", display_name.lower())
        if norm_title in seen_global_titles:
            continue
        seen_global_titles.add(norm_title)
        pn = model if (model and model.lower() != "none") else slugify(name).upper()[:24]
        norm_pn = re.sub(r"[^A-Z0-9]", "", pn.upper())
        if len(norm_pn) >= 5:
            existing_pns.add(norm_pn)

        # Classify control-board functions from decoded GPIO table
        fn_blob = " ".join(fn.lower() for _, fn in decoded_pins)
        has_relay = "relay" in fn_blob
        has_pwm = "pwm" in fn_blob
        has_pwr_mon = any(k in fn_blob for k in ("hlw", "bl09", "cse77", "ade79", "cf1", "cf ", "sel"))
        has_tuya_mcu = "tuya" in fn_blob
        has_button = "button" in fn_blob or "switch" in fn_blob

        pin_reqs: list[dict[str, Any]] = []
        pin_guide: list[dict[str, Any]] = [
            make_guide_row(
                "⚡ AC Mains (L/N)",
                "Isolated AC Input / Load ONLY",
                "external",
                "DANGER: Disconnect AC mains before opening! Many consumer smart PCBs have non-isolated 3.3V rails — NEVER connect a USB-powered Pico while plugged into mains without an optocoupler or isolated DC supply.",
            ),
            make_guide_row("PCB 3V3", "Pico 3V3 (Pin 36) [Bench/Isolated Only]", "power", "3.3V logic rail on the consumer control board (verify galvanic isolation before attaching)."),
            make_guide_row("PCB GND", "Pico GND (Pin 38) [Bench/Isolated Only]", "ground", "Logic ground reference (only share GND when board is fully isolated from AC mains!)."),
        ]

        next_out_gpios = [14, 15, 12, 13]
        out_i = 0
        next_in_gpios = [16, 17, 18, 19]
        in_i = 0

        for b_pin, fn in decoded_pins[:10]:
            fn_l = fn.lower()
            if "relay" in fn_l and out_i < len(next_out_gpios):
                g = next_out_gpios[out_i]
                role = f"relay{out_i + 1}" if out_i > 0 else "relay"
                out_i += 1
                pin_reqs.append(make_pin_req(role, f"{fn} ({b_pin})", "digital_out", g, ALL_GPIOS))
                pin_guide.append(make_guide_row(f"{b_pin} ({fn})", f"Pico GP{g} (or PC817 Opto)", "gpio", f"Control-board relay driver line '{fn}' on original {b_pin}.", pin_role=role))
            elif "pwm" in fn_l and out_i < len(next_out_gpios):
                g = next_out_gpios[out_i]
                role = f"pwm{out_i + 1}" if out_i > 0 else "pwm"
                out_i += 1
                pin_reqs.append(make_pin_req(role, f"{fn} ({b_pin})", "pwm", g, ALL_GPIOS))
                pin_guide.append(make_guide_row(f"{b_pin} ({fn})", f"Pico GP{g}", "gpio", f"Control-board PWM output '{fn}' on original {b_pin}.", pin_role=role))
            elif ("button" in fn_l or "switch" in fn_l) and in_i < len(next_in_gpios):
                g = next_in_gpios[in_i]
                role = f"button{in_i + 1}" if in_i > 0 else "button"
                in_i += 1
                pin_reqs.append(make_pin_req(role, f"{fn} ({b_pin})", "digital_in", g, ALL_GPIOS, required=False))
                pin_guide.append(make_guide_row(f"{b_pin} ({fn})", f"Pico GP{g} (or PC817 Tap)", "gpio", f"Control-board tactile button / sensor input '{fn}' on original {b_pin}.", pin_role=role))
            elif any(k in fn_l for k in ("hlw", "bl09", "cse77", "cf")):
                pin_guide.append(make_guide_row(f"{b_pin} ({fn})", "Onboard Power Meter IC", "optional", f"Onboard energy-monitoring signal '{fn}' (often referenced to AC live — keep isolated!)."))
            elif "tuya" in fn_l:
                pin_guide.append(make_guide_row(f"{b_pin} ({fn})", "Secondary Appliance MCU (UART)", "optional", f"TuyaMCU serial control bridge '{fn}' (9600 baud UART to appliance front-panel MCU)."))
            else:
                pin_guide.append(make_guide_row(f"{b_pin} ({fn})", "Optional Control-Board Pin", "optional", f"Original board signal '{fn}' on {b_pin}."))

        if not pin_reqs:
            pin_reqs = [make_pin_req("signal", "Isolated Control Signal", "digital_out", 14, ALL_GPIOS)]
            pin_guide.append(make_guide_row("CTRL", "Pico GP14 (Pin 19) via PC817", "gpio", "Isolated control trigger for this appliance control board.", pin_role="signal"))

        kind = "pwm_output" if (has_pwm and not has_relay) else ("relay_switch" if has_relay else "digital_input")
        if any(k in display_name.lower() for k in ("fan", "ceiling", "pedestal", "tower")):
            kind = "fan_controller" if has_pwm else "relay_switch"

        standards = [str(s) for s in (entry.get("standard") or []) if s]
        std_txt = f" [{', '.join(standards[:3])}]" if standards else ""
        fn_summary = ", ".join(f"{bp}={fn}" for bp, fn in decoded_pins[:6])
        link = str(entry.get("link") or "").strip()
        doc_url = f"https://templates.blakadder.com{link}" if link.startswith("/") else None
        img = str(entry.get("image") or "").strip()
        img_url = f"https://templates.blakadder.com{img}" if img.startswith("/") else (img if img.startswith("http") else None)
        prod_url = str(entry.get("product") or "").strip() or doc_url

        features = []
        if has_relay:
            features.append("Relay")
        if has_pwr_mon:
            features.append("Power Monitoring")
        if has_tuya_mcu:
            features.append("TuyaMCU Serial")
        if has_button:
            features.append("Local Button")

        desc = f"Consumer {type_raw or 'appliance'} control board{std_txt} ({', '.join(features) or 'GPIO Control'}). Decoded PCB map: {fn_summary}."
        wiring = (
            f"⚡ MAINS ISOLATION WARNING: Unplug AC before probing! Original PCB map: {fn_summary}. "
            f"Use PC817 optocouplers or isolated 3.3V supply when bridging to Pico GPIOs."
        )

        results.append({
            "id": f"blk_{slugify(link.strip('/').replace('.html', '') or name)}",
            "name": display_name[:96],
            "manufacturer": name.split()[0][:32] if name else "Consumer OEM",
            "part_number": pn[:48],
            "category": "Home Appliances & Retrofits",
            "kind": kind,
            "description": desc[:340],
            "supply_voltage": "3.3V Internal Logic (⚡ AC Mains Powered PCB — Isolate!)",
            "wiring_notes": wiring,
            "formula_description": f"Decoded Consumer Control Board · {' + '.join(features) or 'Digital I/O'}",
            "driver_hint": "tuyamcu_uart" if (has_tuya_mcu and not has_relay) else ("pwm_generic" if kind == "pwm_output" else "digital_out"),
            "purchase_url": prod_url,
            "vendor": "Blakadder",
            "datasheet_url": doc_url,
            "image_url": img_url,
            "i2c_addresses": [],
            "source": "Blakadder",
            "verification": "schematic",
            "form_factor": "appliance",
            "electrical_value": None,
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [],
            "default_inline_components": [],
            "default_config": make_config("%" if kind in ("pwm_output", "fan_controller") else "state", min_value=0.0, max_value=100.0 if kind in ("pwm_output", "fan_controller") else 1.0),
            "secondary_unit": None,
            "custom": False,
        })

    return results


# ============================================================================
# 13. OPENBEKEN CONSUMER PCB & TEARDOWN DATABASE (OpenBekenIOT/webapp)
# ============================================================================
def build_openbeken_appliance_catalog(
    seen_global_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    """
    Harvests consumer appliance PCBs & Elektroda teardowns from OpenBekenIOT/webapp
    devices.json (water heaters, smart valves, fan controllers, relay PCBs, garage
    doors, heaters, pumps, feeders, plugs & switches — filtering out plain bulbs).
    """
    try:
        path = fetch_cached(
            "openbeken_devices.json",
            "https://raw.githubusercontent.com/OpenBekenIOT/webapp/gh-pages/devices.json",
        )
        raw = json.loads(path.read_text(encoding="utf-8", errors="ignore"))
        devs = raw.get("devices", raw) if isinstance(raw, dict) else raw
    except Exception as exc:
        print(f"      [warn] openbeken devices.json skipped: {exc}")
        return []

    results: list[dict[str, Any]] = []
    for idx, d in enumerate(devs):
        if not isinstance(d, dict):
            continue
        name = re.sub(r"\s+", " ", str(d.get("name") or "").strip())
        if not name or len(name) < 4:
            continue
        kws = [str(k).lower() for k in (d.get("keywords") or [])]
        low = f"{name} {' '.join(kws)}".lower()
        # Skip plain light bulbs / LED strips to focus on appliances & control boards
        if any(b in low for b in ("bulb", "e27", "e26", "gu10", "e14", "b22", "downlight", "rgbw", "rgbcw", "cct light", "led strip", "string light", "fairy light", "ceiling lamp", "desk lamp")):
            if not any(keep in low for keep in ("fan", "relay", "switch", "plug", "valve", "heater", "garage", "boiler")):
                continue

        pins_obj = d.get("pins") or {}
        if not isinstance(pins_obj, dict) or not pins_obj:
            continue

        norm_title = re.sub(r"[^a-z0-9]", "", name.lower())
        if norm_title in seen_global_titles:
            continue
        seen_global_titles.add(norm_title)

        vendor = str(d.get("vendor") or "OEM").strip() or "OEM"
        model = str(d.get("model") or "").strip()
        chip = str(d.get("chip") or "").strip()
        board = str(d.get("board") or "").strip()
        pn = model if model else (board or f"OBK-{idx}")
        norm_pn = re.sub(r"[^A-Z0-9]", "", pn.upper())
        if len(norm_pn) >= 5:
            existing_pns.add(norm_pn)

        pin_reqs: list[dict[str, Any]] = []
        pin_guide: list[dict[str, Any]] = [
            make_guide_row(
                "⚡ AC Mains / Load",
                "Isolated Mains Input / Appliance Load",
                "external",
                "DANGER: Unplug AC before servicing! Verify whether the PCB's 3.3V regulator is isolated before connecting a Pico; use PC817 optocouplers for non-isolated boards.",
            ),
            make_guide_row("PCB 3V3 / GND", "Pico 3V3 (Pin 36) / GND (Pin 38) [Isolated Only]", "power", f"Internal 3.3V logic rail ({board or chip or 'Control Module'})."),
        ]

        out_gpios = [14, 15, 12, 13]
        out_i = 0
        in_gpios = [16, 17, 18, 19]
        in_i = 0
        decoded_summary: list[str] = []
        has_relay = False
        has_pwm = False
        has_pwr = False

        for p_num, p_role_raw in list(pins_obj.items())[:10]:
            p_role = str(p_role_raw).split(";")[0].strip()
            pr_l = p_role.lower()
            decoded_summary.append(f"P{p_num}={p_role}")
            if pr_l.startswith("rel") and out_i < len(out_gpios):
                has_relay = True
                g = out_gpios[out_i]
                role = f"relay{out_i + 1}" if out_i > 0 else "relay"
                out_i += 1
                pin_reqs.append(make_pin_req(role, f"{p_role} (P{p_num})", "digital_out", g, ALL_GPIOS))
                pin_guide.append(make_guide_row(f"P{p_num} ({p_role})", f"Pico GP{g} (or PC817)", "gpio", f"Control-board relay output '{p_role}' on pad P{p_num}.", pin_role=role))
            elif pr_l.startswith("pwm") and out_i < len(out_gpios):
                has_pwm = True
                g = out_gpios[out_i]
                role = f"pwm{out_i + 1}" if out_i > 0 else "pwm"
                out_i += 1
                pin_reqs.append(make_pin_req(role, f"{p_role} (P{p_num})", "pwm", g, ALL_GPIOS))
                pin_guide.append(make_guide_row(f"P{p_num} ({p_role})", f"Pico GP{g}", "gpio", f"Control-board PWM channel '{p_role}' on pad P{p_num}.", pin_role=role))
            elif (pr_l.startswith("btn") or "input" in pr_l or "tgl" in pr_l) and in_i < len(in_gpios):
                g = in_gpios[in_i]
                role = f"input{in_i + 1}" if in_i > 0 else "button"
                in_i += 1
                pin_reqs.append(make_pin_req(role, f"{p_role} (P{p_num})", "digital_in", g, ALL_GPIOS, required=False))
                pin_guide.append(make_guide_row(f"P{p_num} ({p_role})", f"Pico GP{g} (or PC817)", "gpio", f"Control-board button/sensor input '{p_role}' on pad P{p_num}.", pin_role=role))
            elif any(k in pr_l for k in ("bl09", "hlw", "cse", "cf")):
                has_pwr = True
                pin_guide.append(make_guide_row(f"P{p_num} ({p_role})", "Onboard Energy Metering IC", "optional", f"Onboard AC power-monitor signal '{p_role}' (keep isolated!)."))
            else:
                pin_guide.append(make_guide_row(f"P{p_num} ({p_role})", "Optional Control-Board Pad", "optional", f"Board pad P{p_num} function '{p_role}'."))

        if not pin_reqs:
            pin_reqs = [make_pin_req("signal", "Isolated Control Signal", "digital_out", 14, ALL_GPIOS)]
            pin_guide.append(make_guide_row("CTRL", "Pico GP14 (Pin 19) via PC817", "gpio", "Isolated control trigger for this PCB.", pin_role="signal"))

        kind = "pwm_output" if (has_pwm and not has_relay) else ("relay_switch" if has_relay else "digital_input")
        wiki_url = str(d.get("wiki") or "").strip() or None
        img_url = str(d.get("image") or "").strip()
        if img_url and not img_url.startswith("http"):
            img_url = f"https://openbekeniot.github.io/webapp/{img_url.lstrip('/')}"
        pin_txt = ", ".join(decoded_summary[:6])
        hw_tag = " / ".join(x for x in (chip, board) if x)

        results.append({
            "id": f"obk_{idx}_{slugify(name)[:40]}",
            "name": name[:96],
            "manufacturer": vendor[:40],
            "part_number": pn[:48],
            "category": "Home Appliances & Retrofits",
            "kind": kind,
            "description": f"Consumer control board teardown ({vendor}{f' · {hw_tag}' if hw_tag else ''}{' · Power Monitor' if has_pwr else ''}). Decoded pads: {pin_txt}."[:340],
            "supply_voltage": "3.3V Internal Logic (⚡ AC Mains Powered PCB — Isolate!)",
            "wiring_notes": f"⚡ MAINS ISOLATION WARNING: Unplug AC before probing! Original PCB pads ({hw_tag or 'MCU'}): {pin_txt}. Use PC817 optocouplers or isolated supply when bridging to Pico.",
            "formula_description": f"OpenBeken Teardown PCB ({hw_tag or 'Consumer MCU'})",
            "driver_hint": "pwm_generic" if kind == "pwm_output" else "digital_out",
            "purchase_url": wiki_url,
            "vendor": "OpenBeken",
            "datasheet_url": wiki_url,
            "image_url": img_url or None,
            "i2c_addresses": [],
            "source": "OpenBeken",
            "verification": "schematic",
            "form_factor": "appliance",
            "electrical_value": None,
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [],
            "default_inline_components": [],
            "default_config": make_config("%" if kind == "pwm_output" else "state", min_value=0.0, max_value=100.0 if kind == "pwm_output" else 1.0),
            "secondary_unit": None,
            "custom": False,
        })

    return results


# ============================================================================
# 14. IFIXIT CONSUMER APPLIANCE TEARDOWN & CONTROL-BOARD CATALOG (PUBLIC API 2.0)
# ============================================================================
# (tree_path_tuple, human_label, default_control_style, max_models_per_brand)
IFIXIT_TREE_BRANCHES: list[tuple[tuple[str, ...], str, str, int]] = [
    (("Appliance", "Kitchen Appliance", "Coffee Maker"), "Coffee Maker", "digital_panel", 50),
    (("Appliance", "Kitchen Appliance", "Tea Kettle"), "Tea Kettle", "digital_or_mech", 30),
    (("Appliance", "Kitchen Appliance", "Air Fryer"), "Air Fryer", "digital_panel", 30),
    (("Appliance", "Kitchen Appliance", "cooker"), "Multi-Cooker / Slow Cooker", "digital_panel", 30),
    (("Appliance", "Kitchen Appliance", "Toaster Oven"), "Toaster Oven", "digital_or_mech", 25),
    (("Appliance", "Kitchen Appliance", "Toaster"), "Toaster", "mechanical", 20),
    (("Appliance", "Kitchen Appliance", "Blender"), "Blender", "digital_or_mech", 25),
    (("Appliance", "Kitchen Appliance", "Mixer"), "Stand / Hand Mixer", "mechanical", 20),
    (("Appliance", "Kitchen Appliance", "Food Processor"), "Food Processor", "digital_or_mech", 20),
    (("Appliance", "Kitchen Appliance", "Coffee Grinder"), "Coffee Grinder", "mechanical", 20),
    (("Appliance", "Kitchen Appliance", "Microwave"), "Microwave", "digital_panel", 25),
    (("Appliance", "Kitchen Appliance", "Milk Frother"), "Milk Frother", "digital_panel", 20),
    (("Appliance", "Kitchen Appliance", "Dessert Maker"), "Ice Cream / Dessert Maker", "digital_panel", 20),
    (("Appliance", "Ice Maker"), "Ice Maker", "digital_panel", 20),
    (("Appliance", "Water Dispenser"), "Water Dispenser", "digital_or_mech", 15),
    (("Appliance", "Warming Drawer"), "Warming Drawer", "digital_panel", 15),
    (("Appliance", "Washing Machine"), "Washing Machine", "digital_panel", 25),
    (("Appliance", "Dryer"), "Clothes Dryer", "digital_panel", 25),
    (("Appliance", "Combo Washer Dryer"), "Washer / Dryer Combo", "digital_panel", 20),
    (("Appliance", "Dishwasher"), "Dishwasher", "digital_panel", 25),
    (("Appliance", "Stove"), "Oven / Range", "digital_panel", 15),
    (("Appliance", "Refrigerator"), "Refrigerator", "digital_panel", 6),
    (("Appliance", "Vacuum Cleaner"), "Vacuum Cleaner", "digital_panel", 6),
    (("Household", "HVAC"), "HVAC / Fan / Heater / Humidifier", "digital_panel", 15),
]

_IFIXIT_PCB_GUIDE_RE = re.compile(
    r"(?i)\b(control\s*panel|control\s*board|main\s*board|circuit\s*board|pcb|power\s*module|"
    r"power\s*board|display|button|switch|relay|heater|heating\s*element|pump|thermostat|"
    r"thermal\s*fuse|sensor|motor|solenoid|valve|motherboard|ui\s*board|touchpad)\b"
)


def _ifixit_device_url(title: str) -> str:
    return "https://www.ifixit.com/Device/" + urllib.parse.quote(title.replace(" ", "_"), safe="_-()")


def _ifixit_fetch_category(slug: str) -> dict[str, Any] | None:
    enc = urllib.parse.quote(slug.replace(" ", "_"), safe="_-()")
    url = f"https://www.ifixit.com/api/2.0/wikis/CATEGORY/{enc}"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return json.loads(resp.read().decode("utf-8", errors="ignore"))
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 2:
                time.sleep(1.5 * (attempt + 1))
                continue
            return None
        except Exception:
            return None
    return None


def _crawl_ifixit_appliances_cached() -> list[dict[str, Any]]:
    """
    Loads iFixit's ENTIRE public category hierarchy in ONE HTTP request
    (https://www.ifixit.com/api/2.0/categories — zero rate-limiting!), extracts all
    real household appliance brand umbrellas & models (Ninja, Keurig, Breville,
    Cuisinart, Mr. Coffee, Whirlpool, LG, Samsung, GE, HVAC, etc.), and politely
    enriches top coffee-maker & Ninja models with their exact iFixit teardown guide
    URLs and photos. Cached in scripts/.cache/ for instant future builds.
    """
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    tree_cache = CACHE_DIR / "ifixit_categories_tree.json"
    guides_cache = CACHE_DIR / "ifixit_guide_enrichment_v2.json"

    if tree_cache.exists() and tree_cache.stat().st_size > 10000:
        tree = json.loads(tree_cache.read_text(encoding="utf-8", errors="ignore"))
    else:
        print("      [ifixit] downloading single-request /api/2.0/categories hierarchy...")
        req = urllib.request.Request("https://www.ifixit.com/api/2.0/categories", headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw_tree = resp.read()
        tree_cache.write_bytes(raw_tree)
        tree = json.loads(raw_tree.decode("utf-8", errors="ignore"))

    def _collect_leaves(subtree: Any, cap: int) -> list[str]:
        leaves: list[str] = []
        if not isinstance(subtree, dict):
            return leaves
        for k, v in sorted(subtree.items()):
            ks = str(k).strip()
            if not ks or ks.lower().startswith("other "):
                continue
            if isinstance(v, dict) and v:
                leaves.extend(_collect_leaves(v, cap - len(leaves)))
            else:
                leaves.append(ks)
            if len(leaves) >= cap:
                break
        return leaves[:cap]

    records: list[dict[str, Any]] = []
    seen_titles: set[str] = set()

    for path_tuple, hlabel, style, max_per_brand in IFIXIT_TREE_BRANCHES:
        cur: Any = tree
        for seg in path_tuple:
            if isinstance(cur, dict):
                cur = cur.get(seg)
            else:
                cur = None
                break
        if not isinstance(cur, dict):
            continue

        for brand_or_model, sub in sorted(cur.items()):
            title = str(brand_or_model).strip()
            if not title or len(title) < 3 or title.lower().startswith("other "):
                continue

            if isinstance(sub, dict) and sub:
                # Brand/Series umbrella node (e.g. "Ninja Coffee Makers", "Keurig Coffee Maker", "Whirlpool Washing Machine")
                leaves = _collect_leaves(sub, max_per_brand)
                if title.lower() not in seen_titles:
                    seen_titles.add(title.lower())
                    records.append({
                        "title": title,
                        "appliance_type": hlabel,
                        "control_style": style,
                        "is_brand_umbrella": True,
                        "sibling_models": leaves[:12],
                        "url": _ifixit_device_url(title),
                        "image_url": "",
                        "guides": [],
                    })
                for leaf in leaves:
                    if leaf.lower() in seen_titles:
                        continue
                    seen_titles.add(leaf.lower())
                    records.append({
                        "title": leaf,
                        "appliance_type": hlabel,
                        "control_style": style,
                        "is_brand_umbrella": False,
                        "parent_brand": title,
                        "sibling_models": [],
                        "url": _ifixit_device_url(leaf),
                        "image_url": "",
                        "guides": [],
                    })
            else:
                if title.lower() in seen_titles:
                    continue
                seen_titles.add(title.lower())
                records.append({
                    "title": title,
                    "appliance_type": hlabel,
                    "control_style": style,
                    "is_brand_umbrella": False,
                    "sibling_models": [],
                    "url": _ifixit_device_url(title),
                    "image_url": "",
                    "guides": [],
                })

    # Politely enrich priority models (all Ninja + Coffee Maker models + major Kitchen brands)
    # with live iFixit teardown guide links & photos (cached so it only runs once!).
    enriched_map: dict[str, dict[str, Any]] = {}
    if guides_cache.exists() and guides_cache.stat().st_size > 200:
        try:
            enriched_map = json.loads(guides_cache.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            enriched_map = {}

    priority_titles = [
        r["title"] for r in records
        if (
            "ninja" in r["title"].lower()
            or (r["appliance_type"] == "Coffee Maker" and not r["is_brand_umbrella"])
        )
        and r["title"] not in enriched_map
    ][:280]

    if priority_titles:
        print(f"      [ifixit] politely fetching teardown guides for {len(priority_titles)} priority coffee/Ninja models...")

        def _fetch_one(t: str) -> tuple[str, dict[str, Any]]:
            time.sleep(0.10)
            node = _ifixit_fetch_category(t)
            if not isinstance(node, dict):
                return t, {"guides": [], "image_url": ""}
            gs = [
                {"title": str(g.get("title") or "").strip(), "url": str(g.get("url") or "").strip(), "difficulty": str(g.get("difficulty") or "").strip()}
                for g in (node.get("guides") or [])
                if isinstance(g, dict) and g.get("title") and g.get("url")
            ]
            img_obj = node.get("image")
            img_u = str(img_obj.get("standard") or img_obj.get("medium") or "") if isinstance(img_obj, dict) else ""
            return t, {"guides": gs, "image_url": img_u}

        with ThreadPoolExecutor(max_workers=2) as ex:
            for t, info in ex.map(_fetch_one, priority_titles):
                enriched_map[t] = info
        guides_cache.write_text(json.dumps(enriched_map, ensure_ascii=False), encoding="utf-8")

    for r in records:
        info = enriched_map.get(r["title"])
        if info:
            r["guides"] = info.get("guides") or []
            if info.get("image_url"):
                r["image_url"] = info["image_url"]

    return records


def build_ifixit_appliance_catalog(
    seen_global_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    """
    Converts crawled iFixit household appliance teardown records (Ninja, Keurig, Breville,
    Cuisinart, Mr. Coffee, DeLonghi, KitchenAid, Whirlpool, LG, Samsung, GE, Bosch, etc.)
    into honest, dual-path Raspberry Pi Pico retrofit entries:
      - Option A: Galvanically isolated PC817 Optocoupler button tap (with multimeter verification checklist)
      - Option B: Zero-opening SG90 micro-servo external button pusher (works on tactile & capacitive touch!)
      - Option C: Non-invasive Optical LED / SCT-013 Cycle-Complete sensor
      - Option D: Enclosed UL-listed AC IoT Power Relay cutoff (for mechanical-switch units)
    """
    try:
        records = _crawl_ifixit_appliances_cached()
    except Exception as exc:
        print(f"      [warn] iFixit appliance crawl skipped: {exc}")
        return []

    results: list[dict[str, Any]] = []
    for rec in records:
        raw_title = str(rec.get("title") or "").strip()
        if not raw_title or len(raw_title) < 3:
            continue
        app_type = str(rec.get("appliance_type") or "Appliance").strip()
        style = str(rec.get("control_style") or "digital_panel")
        is_umbrella = bool(rec.get("is_brand_umbrella"))
        siblings: list[str] = list(rec.get("sibling_models") or [])
        guides: list[dict[str, str]] = list(rec.get("guides") or [])
        dev_url = str(rec.get("url") or "").strip() or None
        img_url = str(rec.get("image_url") or "").strip() or None

        # Ensure appliance type appears in title for great search discoverability (e.g., "Breville" -> "Breville (Coffee Maker)")
        if app_type.lower().split("/")[0].strip() not in raw_title.lower() and not any(
            k in raw_title.lower() for k in ("coffee", "espresso", "kettle", "fryer", "toaster", "blender", "mixer", "microwave", "washer", "dryer", "dishwasher", "fridge", "refrigerator", "oven", "stove", "cooker", "frother", "ice", "dispenser")
        ):
            base_name = f"{raw_title} ({app_type})"
        else:
            base_name = raw_title
        display_name = f"{base_name} — All Models Retrofit" if is_umbrella else base_name

        norm_title = re.sub(r"[^a-z0-9]", "", display_name.lower())
        if norm_title in seen_global_titles:
            continue
        seen_global_titles.add(norm_title)

        # Extract brand & model number cleanly
        brand = raw_title.split()[0][:32]
        m_model = re.search(r"\b([A-Z]{1,4}[-]?[0-9]{2,5}[A-Z0-9-]*)\b", raw_title)
        pn = m_model.group(1) if m_model else f"IFX-{slugify(raw_title).upper()[:18]}"
        norm_pn = re.sub(r"[^A-Z0-9]", "", pn.upper())
        if len(norm_pn) >= 5:
            existing_pns.add(norm_pn)

        # Identify real control-board / electrical teardown guides from iFixit
        pcb_guides = [g for g in guides if _IFIXIT_PCB_GUIDE_RE.search(g.get("title", ""))]
        has_real_pcb_guide = len(pcb_guides) > 0
        best_doc_url = (pcb_guides[0]["url"] if pcb_guides else (guides[0]["url"] if guides else dev_url))
        guide_names = [g["title"] for g in (pcb_guides or guides)[:3]]

        is_mech_default = (style == "mechanical")
        if is_mech_default:
            # Mechanical switch appliance -> default to safe enclosed UL-listed IoT Power Relay, with Servo/PC817 noted
            pin_reqs = [make_pin_req("relay", "Option D: Enclosed IoT Power Relay (+)", "digital_out", 14, ALL_GPIOS)]
            default_cfg = make_config("state", min_value=0.0, max_value=1.0)
            default_inline: list[dict[str, Any]] = []
            supply = "3.3V Logic → Enclosed 120VAC IoT Relay (or Option A/B Button Retrofit)"
            pin_guide = [
                make_guide_row("⚡ AC Mains Safety", "Use Enclosed UL-Listed Relay — Do NOT Tap Live Mains!", "external", "For mechanical-switch appliances, plug into an enclosed IoT Power Relay and leave the appliance switch ON. If your specific unit has digital pushbuttons instead, switch to Option A (PC817) or Option B (SG90 Servo) in Step 2!"),
                make_guide_row("Option D: Relay (+)", "Pico GP14 (Pin 19)", "gpio", "Drives the opto-isolated control input of a UL-listed enclosed IoT Power Relay.", pin_role="relay"),
                make_guide_row("Option D: Relay (-)", "Pico GND (Pin 38)", "ground", "Isolated control return ground."),
                make_guide_row("Option B (Digital?)", "Switch to SG90 Servo Pusher in Step 2", "optional", "If your model has digital buttons or capacitive touch, click 'Option B: SG90 Micro-Servo' in Step 2 (zero opening!)."),
                make_guide_row("Option C (Done Alert)", "Companion GP26 (SCT-013 or Optical LED)", "optional", "Add an SCT-013-030 AC clamp (split cord!) or GL5528 LDR sensor on GP26 + Cycle-Complete Alert."),
            ]
        else:
            # Digital front-panel consumer appliance -> Dual-Path Rigor (Option A: PC817 350ms tap + Option B: SG90 Servo + Option C: Done Sensor)
            pin_reqs = [make_pin_req("button", "Option A: PC817 Button Tap (via 220Ω) — or switch to Option B Servo", "digital_out", 14, ALL_GPIOS)]
            default_cfg = make_config("state", min_value=0.0, max_value=1.0, pulse_ms=350)
            default_inline = [
                make_inline("inl_ifx_opto", "PC817 / LTV-817 Optocoupler (4-Pin DIP, 5kV Isolation)", "other", "PC817", "inline_series", "5 kV galvanic isolation across tactile Start/Brew button (Option A — safe on hot-chassis PCBs).", catalog_id="passive_basic_pc817", pin_role="button"),
                make_inline("inl_ifx_r", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", "Current-limiting resistor from Pico GP14 to PC817 Pin 1 (~9 mA).", catalog_id="passive_res_220_ohm", pin_role="button"),
            ]
            supply = "Option A: 3.3V PC817 (5 kV Isolated) | Option B: 5V SG90 Servo (Zero-Opening)"
            pin_guide = [
                make_guide_row("⚡ Mains Isolation", "UNPLUG Before Opening! Never Share PCB GND!", "external", f"Consumer {app_type.lower()} control boards are proprietary and often non-isolated ('hot-chassis'). NEVER connect Pico GND to internal PCB rails! Use Option A (5 kV PC817) or Option B (external SG90 Servo)."),
                make_guide_row("🔍 Multimeter Check", "Identify Tactile Switch (+) & (-) Pads", "optional", "Option A bench check: (1) Unplugged, probe diagonal tactile switch legs for continuity beep on press. (2) Briefly powered, measure idle DC volts (3.3–5V → 0V pressed) to mark (+) & (-). Flat capacitive touch or >12V AC? Pick Option B (SG90 Servo) instead!"),
                make_guide_row("Option A: PC817 Pin 1", "Pico GP14 (Pin 19) via 220 Ω", "gpio", "Drives PC817 IR LED for a 350 ms momentary button tap (auto-releases on Pico).", pin_role="button"),
                make_guide_row("Option A: PC817 Pin 2", "Pico GND (Pin 38)", "ground", "Pico ground ONLY — isolated 5 kV from appliance control board."),
                make_guide_row("Option A: PC817 4 / 3", "Appliance Start / Brew Switch (+) & (-)", "external", "Solder Collector (Pin 4) → (+) pad, Emitter (Pin 3) → (-) pad (swap 3/4 if button doesn't trigger)."),
                make_guide_row("Option B (No-Open)", "Switch to SG90 Micro-Servo in Step 2", "optional", "Zero chassis opening & zero mains risk! Click 'Option B: SG90 Servo Pusher' in Step 2 (GP14 @ 50 Hz, 600 ms tap; add copper foil tip for capacitive touch)."),
                make_guide_row("Option C (Done Alert)", "Companion Sensor on GP26 (LDR or SCT-013)", "optional", "Add a 2nd component on GP26: GL5528 Optical LED Sensor taped over the Brew/Ready LED (zero AC contact) OR SCT-013-030 clamp on a split cord, paired with a Cycle-Complete Alert!"),
            ]

        if guide_names:
            pin_guide.append(make_guide_row(
                "📖 iFixit Teardown",
                f"{len(guides)} iFixit Guide(s) Linked",
                "optional",
                "Verified disassembly guides: " + "; ".join(guide_names) + ". Open datasheet/teardown link for exact screw locations & bezel clips.",
            ))

        desc_parts = [f"{display_name} ({app_type}) — dual-path Raspberry Pi Pico retrofit (Option A: 5 kV isolated PC817 button tap w/ multimeter check; Option B: zero-opening SG90 servo pusher; Option C: Optical LED or SCT-013 ready alert)."]
        if guide_names:
            desc_parts.append("iFixit teardown guides: " + ", ".join(guide_names[:2]) + ".")
        elif siblings:
            desc_parts.append("Covers series models such as: " + ", ".join(siblings[:4]) + ".")
        desc = " ".join(desc_parts)[:340]

        wiring = (
            f"⚡ DUAL-PATH RETROFIT ({app_type}): Official OEM PCB schematics are proprietary, so verify button pads with a multimeter before wiring! "
            f"Option A (Internal Tactile Button): PC817 + 220 Ω on GP14 (pulse_ms=350, 5 kV isolated — NEVER share GND!). "
            f"Option B (Zero-Opening / Capacitive Touch): Switch to SG90 Micro-Servo in Step 2 (GP14 @ 50 Hz, pulse_ms=600). "
            f"Option C (Done Alert): Add GL5528 Optical LED or SCT-013 clamp on GP26 + Cycle-Complete Alert."
        )
        if guide_names:
            wiring += f" iFixit disassembly: {guide_names[0]}."

        results.append({
            "id": f"ifx_{slugify(raw_title)[:48]}",
            "name": display_name[:96],
            "manufacturer": brand,
            "part_number": pn[:48],
            "category": "Home Appliances & Retrofits",
            "kind": "relay_switch",
            "description": desc,
            "supply_voltage": supply,
            "wiring_notes": wiring,
            "formula_description": (
                f"iFixit Teardown-Backed Retrofit ({len(guides)} guides) · Option A PC817 (350 ms tap) or Option B SG90 Servo"
                if guides else
                f"Brand-Series Appliance Retrofit · Option A PC817 (350 ms tap) or Option B SG90 Servo (verify with multimeter)"
            ),
            "driver_hint": "digital_out",
            "purchase_url": dev_url,
            "vendor": "iFixit",
            "datasheet_url": best_doc_url,
            "image_url": img_url,
            "i2c_addresses": [],
            "source": "iFixit",
            "verification": "schematic" if has_real_pcb_guide else "inferred",
            "form_factor": "appliance",
            "electrical_value": None,
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [
                {
                    "name": "Option B: TowerPro SG90 / MG90S Micro-Servo (Zero-Opening Button Pusher)",
                    "role": "External Button Pusher (No Teardown)",
                    "required": False,
                    "connection": "Use Option B in Step 2's Retrofit Switcher if you prefer not to open the appliance or if it uses capacitive touch buttons.",
                    "purchase_url": "https://www.adafruit.com/product/169",
                    "vendor": "Adafruit",
                },
                {
                    "name": "Option C: GL5528 Optical LED Sensor or YHDC SCT-013-030 Current Clamp",
                    "role": "Cycle-Complete / 'Ready!' Alert Sensor",
                    "required": False,
                    "connection": "Wire as a 2nd component on Pico GP26 (ADC0) and add an 'Appliance Cycle Finished' alert rule.",
                    "purchase_url": "https://www.adafruit.com/product/161",
                    "vendor": "Adafruit",
                },
            ],
            "default_inline_components": default_inline,
            "default_config": default_cfg,
            "secondary_unit": None,
            "custom": False,
        })

    return results


# ============================================================================
# 15. ESPHOME DEVICES COMMUNITY YAML DATABASE (esphome/esphome-devices)
# ============================================================================
def build_esphome_devices_catalog(
    seen_global_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    """
    Harvests consumer smart-appliance & control-board YAML pinouts from
    github.com/esphome/esphome-devices (kettles, ceiling fans, heaters,
    dehumidifiers, garage openers, switches, relays & power-monitoring plugs).
    """
    repo_dir = CACHE_DIR / "esphome-devices"
    try:
        if not (repo_dir / ".git").exists():
            print("  [git] sparse-cloning esphome/esphome-devices (src/docs/devices/)...")
            run_git([
                "clone", "--depth", "1", "--filter=blob:none", "--sparse",
                "https://github.com/esphome/esphome-devices.git",
                str(repo_dir),
            ])
            run_git(["sparse-checkout", "set", "src/docs/devices"], cwd=repo_dir)
    except Exception as exc:
        print(f"      [warn] esphome-devices clone skipped: {exc}")
        return []

    base = repo_dir / "src" / "docs" / "devices"
    if not base.exists():
        return []

    results: list[dict[str, Any]] = []
    fm_title_re = re.compile(r'^title:\s*["\']?(.+?)["\']?\s*$', re.M)
    fm_type_re = re.compile(r'^type:\s*["\']?(.+?)["\']?\s*$', re.M)
    gpio_pin_re = re.compile(r"(?:pin|number)\s*:\s*[\"']?(GPIO\d+|D\d+|P\d+)[\"']?", re.I)

    for md in sorted(base.glob("*/index.md")):
        slug = md.parent.name
        text = md.read_text(encoding="utf-8", errors="ignore")
        m_t = fm_title_re.search(text[:1200])
        title = m_t.group(1).strip() if m_t else slug.replace("-", " ")
        m_ty = fm_type_re.search(text[:1200])
        dtype = m_ty.group(1).strip().lower() if m_ty else ""
        low = f"{title} {dtype} {slug}".lower()

        # Skip plain light bulbs / LED strips to focus on appliances & control boards
        if dtype in ("light", "bulb") or any(b in low for b in ("bulb", "e27", "e26", "gu10", "downlight", "led-strip", "led strip", "rgbw", "cct")):
            if not any(k in low for k in ("fan", "relay", "switch", "plug", "kettle", "heater", "garage", "dehumidifier", "dryer")):
                continue

        # Extract decoded GPIO pins from YAML blocks
        yaml_blocks = re.findall(r"```ya?ml(.*?)```", text, flags=re.S | re.I)
        yaml_txt = "\n".join(yaml_blocks)
        found_pins = list(dict.fromkeys(m.upper() for m in gpio_pin_re.findall(yaml_txt)))[:10]
        if not found_pins:
            continue

        norm_title = re.sub(r"[^a-z0-9]", "", title.lower())
        if norm_title in seen_global_titles:
            continue
        seen_global_titles.add(norm_title)

        y_low = yaml_txt.lower()
        has_relay = "switch:" in y_low or "relay" in y_low
        has_fan = "fan:" in y_low or "fan" in low
        has_pwm = "esp8266_pwm" in y_low or "ledc" in y_low or "pwm" in y_low
        has_pwr = any(k in y_low for k in ("hlw8012", "bl0937", "bl0942", "cse7766", "ade7953"))
        has_tuya = "tuya:" in y_low

        kind = "fan_controller" if (has_fan and has_pwm) else ("pwm_output" if (has_pwm and not has_relay) else "relay_switch")
        pin_reqs = [
            make_pin_req(
                "pwm" if kind in ("pwm_output", "fan_controller") else "relay",
                f"Isolated Control ({found_pins[0]})",
                "pwm" if kind in ("pwm_output", "fan_controller") else "digital_out",
                14,
                ALL_GPIOS,
            )
        ]
        pin_guide = [
            make_guide_row("⚡ AC Mains Safety", "Isolated Mains Input / Appliance Load ONLY", "external", "Unplug AC before probing! Verify 3.3V rail isolation before connecting a Pico; use PC817 optocouplers on non-isolated PCBs."),
            make_guide_row("Board 3V3 / GND", "Pico 3V3 (Pin 36) / GND (Pin 38) [Isolated Only]", "power", "Internal 3.3V logic rail on original ESP control board."),
        ]
        for idx_p, bp in enumerate(found_pins[:6]):
            if idx_p == 0:
                pin_guide.append(make_guide_row(bp, "Pico GP14 (Pin 19) (or PC817)", "gpio", f"Primary control-board pin {bp} from ESPHome YAML.", pin_role=pin_reqs[0]["role"]))
            else:
                pin_guide.append(make_guide_row(bp, "Auxiliary Control-Board Pin", "optional", f"Decoded ESPHome control-board pin {bp}."))

        doc_url = f"https://devices.esphome.io/devices/{slug}/"
        pn = f"ESPD-{slugify(slug).upper()[:20]}"
        existing_pns.add(re.sub(r"[^A-Z0-9]", "", pn))

        feats = [f for f, ok in (("Relay", has_relay), ("Fan/PWM", has_fan or has_pwm), ("Power Meter", has_pwr), ("TuyaMCU UART", has_tuya)) if ok]
        results.append({
            "id": f"espd_{slugify(slug)[:48]}",
            "name": title[:96],
            "manufacturer": title.split()[0][:32] if title else "Consumer OEM",
            "part_number": pn[:48],
            "category": "Home Appliances & Retrofits",
            "kind": kind,
            "description": f"ESPHome community consumer device control board ({dtype or 'appliance'}{': ' + ', '.join(feats) if feats else ''}). Decoded YAML GPIOs: {', '.join(found_pins[:6])}."[:340],
            "supply_voltage": "3.3V Internal Logic (⚡ AC Mains Powered PCB — Isolate!)",
            "wiring_notes": f"⚡ MAINS ISOLATION WARNING: Unplug AC before servicing! ESPHome YAML pins: {', '.join(found_pins[:6])}. Use PC817 optocouplers or isolated 3.3V supply when bridging to Pico.",
            "formula_description": f"ESPHome Device YAML · {' + '.join(feats) or 'GPIO Control'}",
            "driver_hint": "tuyamcu_uart" if (has_tuya and not has_relay) else ("pwm_generic" if kind in ("pwm_output", "fan_controller") else "digital_out"),
            "purchase_url": doc_url,
            "vendor": "ESPHome Devices",
            "datasheet_url": doc_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "ESPHome Devices",
            "verification": "schematic",
            "form_factor": "appliance",
            "electrical_value": None,
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [],
            "default_inline_components": [],
            "default_config": make_config("%" if kind in ("pwm_output", "fan_controller") else "state", min_value=0.0, max_value=100.0 if kind in ("pwm_output", "fan_controller") else 1.0),
            "secondary_unit": None,
            "custom": False,
        })

    return results


def main() -> None:
    print("==> Building MCUHive Multi-Source Hardware Catalog...")
    addr_map, pid_addr_map = load_i2c_address_map()
    print(f"    Loaded I2C address map for {len(addr_map)} chips and {len(pid_addr_map)} Adafruit PIDs.")

    basics = build_basic_passive_catalog()
    print(f"    [1/14] Curated Basic & Passive Electronics: {len(basics)} parts")

    commodity = build_commodity_modules_catalog()
    print(f"    [2/14] Curated Commodity Maker Modules:     {len(commodity)} parts")

    appliances = build_appliance_blueprints_catalog()
    print(f"    [3/14] Curated Home Appliance Blueprints:   {len(appliances)} parts")

    adafruit = build_adafruit_catalog(addr_map, pid_addr_map)
    print(f"    [4/14] Adafruit Public Product API:         {len(adafruit)} parts")

    kicad = build_kicad_catalog(addr_map)
    print(f"    [5/14] Official KiCad Symbol Libraries:     {len(kicad)} parts")

    existing_pns = {
        re.sub(r"[^A-Z0-9]", "", str(item["part_number"]).upper())
        for item in (basics + commodity + appliances + adafruit + kicad)
    }
    seen_titles = {
        re.sub(r"[^a-z0-9]", "", str(item["name"]).lower())
        for item in (basics + commodity + appliances + adafruit + kicad)
    }

    sparkfun = build_sparkfun_catalog(addr_map, existing_pns)
    print(f"    [6/14] SparkFun KiCad Libraries:            {len(sparkfun)} parts")
    existing_pns.update(re.sub(r"[^A-Z0-9]", "", str(item["part_number"]).upper()) for item in sparkfun)

    fritzing = build_fritzing_catalog(addr_map, existing_pns)
    print(f"    [7/14] Fritzing + Vendor Libraries Total:   {len(fritzing)} parts")
    seen_titles.update(re.sub(r"[^a-z0-9]", "", str(item["name"]).lower()) for item in fritzing)

    esphome = build_esphome_catalog(addr_map, existing_pns)
    print(f"    [8/14] ESPHome Hardware Components:         {len(esphome)} parts")

    radioshack = build_radioshack_catalog(addr_map, existing_pns)
    print(f"    [9/14] RadioShackCorp Legacy GitHub Org:    {len(radioshack)} parts")

    pimoroni = build_shopify_vendor_catalog(
        "Pimoroni", "https://shop.pimoroni.com", "pimoroni", "pim",
        addr_map, existing_pns, seen_titles, max_pages=10,
    )
    print(f"    [10/14] Pimoroni Public JSON Catalog:       {len(pimoroni)} parts")

    m5stack = build_shopify_vendor_catalog(
        "M5Stack", "https://shop.m5stack.com", "m5stack", "m5",
        addr_map, existing_pns, seen_titles, max_pages=5,
    )
    print(f"    [11/14] M5Stack Public JSON Catalog:        {len(m5stack)} parts")

    pihut = build_shopify_vendor_catalog(
        "The Pi Hut", "https://thepihut.com", "thepihut", "pihut",
        addr_map, existing_pns, seen_titles, max_pages=12,
    )
    print(f"    [12/14] The Pi Hut Public JSON Catalog:     {len(pihut)} parts")

    blakadder = build_blakadder_appliance_catalog(seen_titles, existing_pns)
    print(f"    [13/16] Blakadder Consumer Control Boards:  {len(blakadder)} parts")

    openbeken = build_openbeken_appliance_catalog(seen_titles, existing_pns)
    print(f"    [14/16] OpenBeken Consumer PCB Teardowns:   {len(openbeken)} parts")

    ifixit = build_ifixit_appliance_catalog(seen_titles, existing_pns)
    print(f"    [15/16] iFixit Consumer Appliances:         {len(ifixit)} parts")

    esphome_devs = build_esphome_devices_catalog(seen_titles, existing_pns)
    print(f"    [16/21] ESPHome Devices Community Boards:   {len(esphome_devs)} parts")

    curated_wx_rj45 = build_curated_weather_rj45_catalog()
    print(f"    [17/21] Curated Weather & RJ45/RJ11 Suite:  {len(curated_wx_rj45)} parts")
    existing_pns.update(re.sub(r"[^A-Z0-9]", "", str(item["part_number"]).upper()) for item in curated_wx_rj45)
    seen_titles.update(re.sub(r"[^a-z0-9]", "", str(item["name"]).lower()) for item in curated_wx_rj45)

    mbmap = build_mbmap_library_catalog(seen_titles, existing_pns)
    print(f"    [18/21] mbmap-library Modbus RS-485 Maps:   {len(mbmap)} parts")

    evcc = build_evcc_modbus_catalog(seen_titles, existing_pns)
    print(f"    [19/21] evcc Solar/Meter/Charger RS-485:    {len(evcc)} parts")

    mbdb = build_modbus_database_catalog(seen_titles, existing_pns)
    print(f"    [20/21] modbus-database Industrial RTU:     {len(mbdb)} parts")

    wx_oss = build_weather_weewx_rtl433_catalog(seen_titles, existing_pns)
    print(f"    [21/29] WeeWX & rtl_433 Weather Stations:   {len(wx_oss)} parts")

    curated_ind_sci = build_curated_industrial_scientific_catalog()
    print(f"    [22/29] Curated Industrial & Lab Blueprints:{len(curated_ind_sci)} parts")
    existing_pns.update(re.sub(r"[^A-Z0-9]", "", str(item["part_number"]).upper()) for item in curated_ind_sci)
    seen_titles.update(re.sub(r"[^a-z0-9]", "", str(item["name"]).lower()) for item in curated_ind_sci)

    iodd = build_ioddfinder_catalog(seen_titles, existing_pns)
    print(f"    [23/29] IODDfinder Industrial Automation:   {len(iodd)} parts")

    mikroe = build_mikroe_click_catalog(seen_titles, existing_pns)
    print(f"    [24/29] MikroE Click Boards (mikroBUS):     {len(mikroe)} parts")

    dfrobot_gh = build_dfrobot_github_catalog(seen_titles, existing_pns)
    print(f"    [25/29] DFRobot GitHub Sensor Org:          {len(dfrobot_gh)} parts")

    waveshare_wiki, waveshare_titles = build_waveshare_wiki_catalog(seen_titles, existing_pns)
    print(f"    [26/29] Waveshare MediaWiki Industrial:     {len(waveshare_wiki)} parts")

    soldered = build_shopify_vendor_catalog(
        "Soldered", "https://soldered.com", "soldered", "soldered",
        addr_map, existing_pns, seen_titles, max_pages=6,
    )
    print(f"    [27/29] Soldered Public JSON Catalog:       {len(soldered)} parts")

    sci_drivers, sci_counts = build_scientific_drivers_catalog(seen_titles, existing_pns)
    print(f"    [28/29] Scientific Instrument Drivers:      {len(sci_drivers)} parts {sci_counts}")

    enrich_tables = build_cross_enrichment_tables(waveshare_titles)
    print(
        f"    [29/29] Cross-Enrichment Tables Loaded:     "
        f"Zephyr={len(enrich_tables['zephyr'])}, CircuitPython={len(enrich_tables['circuitpython'])}, Waveshare={len(enrich_tables['waveshare'])}"
    )

    # Merge, prune storefront noise, cross-enrich chips, classify trust tiers, and enforce unique IDs
    all_items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    pin_guided_cnt = 0
    pruned_cnt = 0
    for item in (
        basics + commodity + appliances + curated_wx_rj45 + curated_ind_sci
        + adafruit + kicad + sparkfun + fritzing + esphome + radioshack
        + pimoroni + m5stack + pihut + soldered + blakadder + openbeken + ifixit + esphome_devs
        + mbmap + evcc + mbdb + wx_oss
        + iodd + mikroe + dfrobot_gh + waveshare_wiki + sci_drivers
    ):
        cid = item["id"]
        if cid in seen_ids:
            continue
        if is_non_attachable_item(item):
            pruned_cnt += 1
            continue
        seen_ids.add(cid)
        had_raw_guide = bool(item.get("pin_guide"))
        enrich_and_classify_item(item, had_raw_guide)
        if item.get("pin_guide"):
            pin_guided_cnt += 1
        all_items.append(item)

    ds_filled, upgraded_schem = apply_cross_enrichment(all_items, enrich_tables)
    print(f"    [Cross-Enrich] Filled {ds_filled:,} missing datasheet/doc URLs & upgraded {upgraded_schem:,} inferred entries -> schematic")

    OUT_GZ.parent.mkdir(parents=True, exist_ok=True)
    raw_json = json.dumps(all_items, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(OUT_GZ, "wb", compresslevel=9) as gz:
        gz.write(raw_json)

    # Print breakdown
    by_cat: dict[str, int] = {}
    by_src: dict[str, int] = {}
    by_ver: dict[str, int] = {}
    by_ff: dict[str, int] = {}
    by_drv: dict[str, int] = {}
    inline_cnt = 0
    i2c_cnt = 0
    for it in all_items:
        by_cat[it["category"]] = by_cat.get(it["category"], 0) + 1
        by_src[it["source"]] = by_src.get(it["source"], 0) + 1
        by_ver[it["verification"]] = by_ver.get(it["verification"], 0) + 1
        by_ff[it["form_factor"]] = by_ff.get(it["form_factor"], 0) + 1
        by_drv[it["driver_support"]] = by_drv.get(it["driver_support"], 0) + 1
        if it["is_inline_part"]:
            inline_cnt += 1
        if it["i2c_addresses"]:
            i2c_cnt += 1

    print(f"\n==> Wrote {len(all_items):,} catalog parts to {OUT_GZ.relative_to(ROOT_DIR)} (pruned {pruned_cnt:,} non-attachable store items)")
    print(f"    Raw JSON: {len(raw_json)/1024:.1f} KB | Gzipped: {OUT_GZ.stat().st_size/1024:.1f} KB")
    print(f"    Inline/Passive parts: {inline_cnt:,} | I2C-addressed: {i2c_cnt:,} | With Pin-by-Pin Guide: {pin_guided_cnt:,}")
    print("    By Verification:", by_ver)
    print("    By Form Factor: ", by_ff)
    print("    By Driver:      ", by_drv)
    print("    By Source:", dict(sorted(by_src.items(), key=lambda x: -x[1])))
    print("    By Category:")
    for k, v in sorted(by_cat.items(), key=lambda x: -x[1]):
        print(f"      - {k}: {v:,}")


if __name__ == "__main__":
    main()
