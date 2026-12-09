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

import gzip
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path
from typing import Any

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
    invert: bool = False,
) -> dict[str, Any]:
    return {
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
        ("22_ohm", "22 Ω", "USB/SPI series damping resistor to reduce signal ringing on fast lines."),
        ("47_ohm", "47 Ω", "MOSFET gate series resistor to suppress ringing on PWM switching pins."),
        ("100_ohm", "100 Ω", "Series protection resistor for MOSFET gates, optocouplers, or 3.3V LEDs."),
        ("150_ohm", "150 Ω", "Current-limiting resistor for 3.3V indicator LEDs (~10 mA)."),
        ("220_ohm", "220 Ω", "Classic GPIO current-limiting resistor for 5mm LEDs and logic protection (~6 mA @ 3.3V)."),
        ("330_ohm", "330 Ω", "Recommended inline data-line protection resistor for WS2812B / NeoPixel strips and LEDs."),
        ("470_ohm", "470 Ω", "General-purpose GPIO current limiter for NeoPixels, IR LEDs, and optocouplers."),
        ("680_ohm", "680 Ω", "Low-brightness LED series resistor or transistor base drive resistor."),
        ("1k", "1 kΩ", "Standard NPN/PNP transistor base resistor, voltage divider leg, or GPIO protection."),
        ("1_5k", "1.5 kΩ", "Strong I2C pull-up for 400 kHz Fast-Mode buses or transistor base bias."),
        ("2_2k", "2.2 kΩ", "Strong I2C SDA/SCL pull-up resistor for long wires or multi-device 3.3V I2C buses."),
        ("3_3k", "3.3 kΩ", "Voltage divider resistor (e.g., 5V sensor echo → 3.3V Pico GPIO with 1.8k–2.2k)."),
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

    return (
        {k: sorted(v)[:6] for k, v in addr_map.items()},
        {k: sorted(v)[:6] for k, v in pid_map.items()},
    )


def lookup_i2c_addrs(name: str, part_number: str, addr_map: dict[str, list[str]]) -> list[str]:
    text = f"{part_number} {name}".upper()
    found: set[str] = set()
    for tok in re.findall(r"\b[A-Z]{2,6}[-_]?[0-9]{2,5}[A-Z0-9]*\b", text):
        norm = re.sub(r"[^A-Z0-9]", "", tok)
        if norm in addr_map:
            found.update(addr_map[norm])
        # Try stripping trailing package letters (e.g., SHT31DIS -> SHT31)
        m = re.match(r"^([A-Z]{2,5}[0-9]{2,5})", norm)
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
            kind, pin_reqs, default_cfg, hint, default_inline = infer_pins_from_kicad(
                sname, desc, pins, mcuhive_cat, default_kind, is_inline, i2c_addrs
            )
            mfr = guess_manufacturer_from_datasheet(ds or "", desc)
            # Clean title: "BMP280 — Absolute Barometric Pressure Sensor"
            short_desc = desc.split(",")[0].strip()
            display_name = f"{sname} — {short_desc}" if short_desc and short_desc.lower() != sname.lower() else sname
            if len(display_name) > 96:
                display_name = display_name[:93].rstrip() + "…"

            pin_list_str = ", ".join(pins[:12]) + ("…" if len(pins) > 12 else "")
            wiring = f"IC pins: {pin_list_str}." if pin_list_str else "Consult manufacturer datasheet for pinout."
            if pin_reqs:
                wiring += " Pico mapping: " + ", ".join(f"{pr['label']} → GP{pr['recommended_gpio']}" for pr in pin_reqs) + "."
            if i2c_addrs:
                wiring += f" I2C addr: {', '.join(i2c_addrs)}."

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
                "supply_voltage": "See datasheet (typically 3.3V / 5V)" if not is_inline else (elec_val or "See datasheet"),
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

            kind, pin_reqs, default_cfg, hint, default_inline = infer_pins_from_kicad(
                clean_pn, desc, s["pins"], cat, default_kind, is_inline, i2c_addrs
            )
            ds = s["datasheet"] if s["datasheet"].startswith("http") else None
            short_desc = desc.split(".")[0].split("\n")[0].strip()
            display_name = f"SparkFun {clean_pn} — {short_desc}" if short_desc and clean_pn.lower() not in short_desc.lower() else f"SparkFun {clean_pn}"
            if len(display_name) > 96:
                display_name = display_name[:93].rstrip() + "…"

            pin_list = ", ".join(s["pins"][:10])
            wiring = f"Pins: {pin_list}." if pin_list else "See SparkFun schematic/datasheet."
            if pin_reqs:
                wiring += " Pico mapping: " + ", ".join(f"{pr['label']} → GP{pr['recommended_gpio']}" for pr in pin_reqs) + "."

            results.append({
                "id": f"sf_{slugify(rel_path.split('/')[-1].replace('.kicad_sym', ''))}_{slugify(sname)}",
                "name": display_name,
                "manufacturer": "SparkFun Electronics",
                "part_number": clean_pn,
                "category": cat,
                "kind": kind,
                "description": desc[:400],
                "supply_voltage": "3.3V Logic (Qwiic / SparkFun)",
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
                "companion_hardware": [],
                "default_inline_components": default_inline,
                "default_config": default_cfg,
                "secondary_unit": None,
                "custom": False,
            })
    return results


def main() -> None:
    print("==> Building MCUHive Multi-Source Hardware Catalog...")
    addr_map, pid_addr_map = load_i2c_address_map()
    print(f"    Loaded I2C address map for {len(addr_map)} chips and {len(pid_addr_map)} Adafruit PIDs.")

    basics = build_basic_passive_catalog()
    print(f"    [1/4] Curated Basic & Passive Electronics: {len(basics)} parts")

    adafruit = build_adafruit_catalog(addr_map, pid_addr_map)
    print(f"    [2/4] Adafruit Public Product API:         {len(adafruit)} parts")

    kicad = build_kicad_catalog(addr_map)
    print(f"    [3/4] Official KiCad Symbol Libraries:     {len(kicad)} parts")

    existing_pns = {
        re.sub(r"[^A-Z0-9]", "", str(item["part_number"]).upper())
        for item in (basics + adafruit + kicad)
    }
    sparkfun = build_sparkfun_catalog(addr_map, existing_pns)
    print(f"    [4/4] SparkFun KiCad Libraries:            {len(sparkfun)} parts")

    # Merge & enforce unique IDs
    all_items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for item in (basics + adafruit + kicad + sparkfun):
        cid = item["id"]
        if cid in seen_ids:
            continue
        seen_ids.add(cid)
        all_items.append(item)

    OUT_GZ.parent.mkdir(parents=True, exist_ok=True)
    raw_json = json.dumps(all_items, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(OUT_GZ, "wb", compresslevel=9) as gz:
        gz.write(raw_json)

    # Print breakdown
    by_cat: dict[str, int] = {}
    by_src: dict[str, int] = {}
    inline_cnt = 0
    i2c_cnt = 0
    for it in all_items:
        by_cat[it["category"]] = by_cat.get(it["category"], 0) + 1
        by_src[it["source"]] = by_src.get(it["source"], 0) + 1
        if it["is_inline_part"]:
            inline_cnt += 1
        if it["i2c_addresses"]:
            i2c_cnt += 1

    print(f"\n==> Wrote {len(all_items):,} catalog parts to {OUT_GZ.relative_to(ROOT_DIR)}")
    print(f"    Raw JSON: {len(raw_json)/1024:.1f} KB | Gzipped: {OUT_GZ.stat().st_size/1024:.1f} KB")
    print(f"    Inline/Passive parts: {inline_cnt:,} | Parts with I2C addresses: {i2c_cnt:,}")
    print("    By Source:", dict(sorted(by_src.items(), key=lambda x: -x[1])))
    print("    By Category:")
    for k, v in sorted(by_cat.items(), key=lambda x: -x[1]):
        print(f"      - {k}: {v:,}")


if __name__ == "__main__":
    main()
