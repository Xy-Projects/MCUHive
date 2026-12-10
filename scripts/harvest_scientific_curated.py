#!/usr/bin/env python3
"""
MCUHive Phase 8 Part 2 — Scientific Instrument Harvesters & Curated Plant/Lab Blueprints:
  1. 26 Curated Verified Industrial Chemical-Plant & Scientific Photonics Blueprints:
       - Industrial: MKS 1179A/1479A MFC (DB15), MKS Baratron 627, Bronkhorst EL-FLOW (DB9),
         Alicat MC MFC, MAX31856 Universal Thermocouple, MAX31855 K-Type, MAX31865 PT100/PT1000 RTD,
         4-20 mA Optical Pyrometer, 24VDC DIN 43650 Solenoid Valve (ASCO/SMC/Festo/Grainger),
         120VAC/24VAC SSR Solenoid, 4-20 mA Pressure Transmitter (WIKA/Rosemount/Omega),
         Industrial BNC pH/ORP Glass Electrode, Fixed Plant 4-20 mA Gas Detector (Honeywell/MSA/Dräger),
         Omron E5CC/E5CN PID Controller (RS-485), Allen-Bradley 24VDC PLC I/O Tap,
         Industrial 0-10V DAC Output (MCP4725+LM358), DB9 RS-232 MAX3232 Bridge, M12 4-Pin SIO Sensor.
       - Scientific: Thorlabs Si/Ge Photodiode + TIA, Hamamatsu PMT (SHV Safety Barrier),
         ORTEC/Canberra HPGe Germanium Detector (NIM SCA Counter Tap), Thorlabs Laser Diode & TEC Cavity,
         Zygo Laser Interferometer (RS-422 Quadrature PIO), Thorlabs/PI Piezo Stage (0-10V),
         Fisher Scientific / Thermo Orion Benchtop Meter (DB9 RS-232), Optical RS-422 Quadrature Encoder.
  2. pymeasure/pymeasure (195 lab instrument drivers across 78 vendors: MKS, Thorlabs, Teledyne, Fluke, Parker, Newport, Lakeshore, SRS, Edwards, Ophir, Keithley)
  3. QCoDeS/QCoDeS + QCoDeS/Qcodes_contrib_drivers (352 quantum/optical/cryo drivers: Thorlabs, Teledyne, Newport, Lakeshore, Attocube, Oxford Instruments)
  4. AlexShkarin/pyLabLib (145 photonics/detector/vacuum drivers: Thorlabs, Teledyne, Omron, Newport, Pfeiffer, SmarAct, Andor)
  5. epics-modules + epics-motor + bronkhorst-developer/bronkhorst-propar (synchrotron/beamline motor, vacuum, PLC & Bronkhorst drivers)

100% Python stdlib — zero external pip dependencies.
"""

from __future__ import annotations

import json
import re
import subprocess
import urllib.request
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
UA = "MCUHive-CatalogBuilder/0.8 (+https://github.com/Xy-Projects/MCUHive)"

CAT_INDUSTRIAL = "Industrial Process & Plant Controls"
CAT_SCIENTIFIC = "Scientific Detectors & Photonics"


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


def _fetch_json_cached(cache_name: str, url: str) -> Any:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dest = CACHE_DIR / cache_name
    if dest.exists() and dest.stat().st_size > 10:
        return json.loads(dest.read_text(encoding="utf-8", errors="replace"))
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=25) as r:
        raw = r.read().decode("utf-8", errors="replace")
    dest.write_text(raw, encoding="utf-8")
    return json.loads(raw)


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
    poll_interval_ms: int = 2000,
    pulse_ms: int | None = None,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "unit": unit,
        "scale": scale,
        "offset": offset,
        "min_value": min_value,
        "max_value": max_value,
        "pwm_freq_hz": pwm_freq_hz,
        "poll_interval_ms": poll_interval_ms,
    }
    if pulse_ms is not None:
        out["pulse_ms"] = pulse_ms
    return out


# ============================================================================
# 1. CURATED VERIFIED INDUSTRIAL & SCIENTIFIC BLUEPRINTS (26 FLAGSHIP PARTS)
# ============================================================================
def build_curated_industrial_scientific_catalog() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []

    def add_item(
        cid: str,
        name: str,
        mfr: str,
        pn: str,
        category: str,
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
        *,
        form_factor: str = "module",
        companions: list[dict[str, Any]] | None = None,
        sec_unit: str | None = None,
        i2c_addrs: list[str] | None = None,
        buy_url: str | None = None,
        vendor: str | None = None,
        doc_url: str | None = None,
        elec_val: str | None = None,
    ) -> None:
        items.append({
            "id": cid,
            "name": name,
            "manufacturer": mfr,
            "part_number": pn,
            "category": category,
            "kind": kind,
            "description": desc,
            "supply_voltage": supply,
            "wiring_notes": wiring,
            "formula_description": formula,
            "driver_hint": hint,
            "purchase_url": buy_url,
            "vendor": vendor,
            "datasheet_url": doc_url,
            "image_url": None,
            "i2c_addresses": i2c_addrs or [],
            "source": "Curated",
            "verification": "verified",
            "form_factor": form_factor,
            "electrical_value": elec_val,
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": companions or [],
            "default_inline_components": inline,
            "default_config": cfg,
            "secondary_unit": sec_unit,
            "custom": False,
        })

    # Shared reusable inline pieces
    shunt_150 = lambda role="loop": _inline(
        "inl_420_shunt", "150 Ω 0.1% Precision Metal Film Resistor (4–20 mA Shunt)", "resistor", "150 Ω 0.1%",
        "voltage_divider", "Converts 4–20 mA current loop to 0.600V–3.000V directly across Pico ADC & AGND (headroom to 22 mA = 3.30V).",
        catalog_id="passive_res_150_01pct", pin_role=role,
    )
    cap_100nf_adc = lambda role="loop": _inline(
        "inl_420_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF",
        "decoupling", "Hardware RC noise filter across Pico ADC & AGND (shunts 50/60 Hz plant EMI).",
        catalog_id="passive_cap_100nf", pin_role=role,
    )
    zener_3v3 = lambda role="loop": _inline(
        "inl_420_zen", "1N4728A / BZX55C3V3 3.3V Zener Clamp Diode", "diode", "3.3V Zener",
        "voltage_divider", "Clamps over-current loop faults (>22 mA) to 3.3V to protect RP2040/RP2350 ADC silicon.",
        catalog_id="passive_diode_zener_3v3", pin_role=role,
    )

    # ---- 1. MKS 1179A / 1479A / M100B Mass Flow Controller (DB15) ----
    add_item(
        "mks_1179a_1479a_mfc",
        "MKS 1179A / 1479A / GE50A Mass Flow Controller (DB15 Analog 0–5V ±15VDC)",
        "MKS Instruments",
        "MKS-1179A-DB15",
        CAT_INDUSTRIAL,
        "analog_sensor",
        "Workhorse semiconductor & chemical-plant thermal Mass Flow Controller (MFC) using the industry-standard MKS 15-pin D-Sub (DB15) connector. Features 0–5VDC analog flow readback (Pin 2) and 0–5VDC setpoint input (Pin 8) plus Valve Override (Pins 3/4). Includes multi-option guides for Analog 0–5V readback, MCP4725+LM358 setpoint control, and Valve Close/Purge interlocks!",
        "±15VDC External Dual Supply (DB15 Pins 5, 6, 7) + 3.3V Pico Logic",
        "⚡ ±15VDC POWER SAFETY: NEVER apply ±15VDC or 0–5V directly to a Pico GPIO! Power the MKS 1179A/1479A from an external ±15VDC dual supply on DB15 Pin 7 (+15V), Pin 6 (-15V), and Pin 5 (Power Common). Tie DB15 Pin 12 (Signal Common) to Pico AGND (Pin 33). Pass DB15 Pin 2 (0–5V Flow Output) through a 2.2 kΩ + 3.3 kΩ divider into Pico GP26 (ADC0) → 0–3.00V full scale (0–100% flow). Drive DB15 Pin 8 (0–5V Setpoint) via an MCP4725 I2C DAC + LM358 gain-of-1.52× op-amp!",
        "Flow % = (V_adc / 3.00V) × 100% via 2.2k/3.3k divider on DB15 Pin 2 (0–5V full scale); optional MCP4725 DAC drives Pin 8 Setpoint.",
        "adc_generic",
        [_pin_req("flow_out", "Flow Signal Readback (DB15 Pin 2 via 2.2k/3.3k)", "adc", 26, ADC_GPIOS)],
        [
            make_guide_row("⚡ ±15VDC Power", "External ±15VDC Supply (NEVER Pico!)", "external", "DB15 Pin 7 = +15VDC, Pin 6 = -15VDC, Pin 5 = Power Return. Confirm ±15V with multimeter before connecting MFC!"),
            make_guide_row("DB15 Pin 2 (Flow Out)", "Pico GP26 (Pin 31) via 2.2 kΩ / 3.3 kΩ", "gpio", "0–5.00VDC analog flow output divided cleanly to 0–3.00VDC (100% FS) for RP2040 ADC0.", pin_role="flow_out"),
            make_guide_row("DB15 Pin 12 (Sig Com)", "Pico AGND (Pin 33)", "ground", "Analog signal reference return — star-ground with Power Common (Pin 5) at the power supply."),
            make_guide_row("DB15 Pin 8 (Setpoint)", "Optional MCP4725 + LM358 (0–5V DAC)", "external", "0–5.00VDC analog flow setpoint input (Pin 11 = Setpoint Common). Use companion MCP4725+LM358 option for closed-loop flow control!"),
            make_guide_row("DB15 Pin 3 / 4 (Valve)", "Optional PC817 / Relay (Open/Close)", "optional", "Pin 3 = Valve Close (pull to -15V/GND per model), Pin 4 = Valve Open/Purge override."),
            make_guide_row("DB15 Pin 15 (Chassis)", "Earth / Cable Shield", "ground", "Connect DB15 metal hood / braided cable shield to chassis earth at one end only."),
        ],
        _cfg("%", scale=33.333, offset=0.0, min_value=0.0, max_value=100.0, poll_interval_ms=500),
        [
            _inline("inl_mks_db15", "DB15 Male/Female Screw-Terminal Breakout Board", "other", "DB15 Breakout", "inline_series", "Clean solderless breakout for standard MKS 15-pin D-Sub MFC cables.", catalog_id="passive_basic_db15_breakout", pin_role="flow_out"),
            _inline("inl_mks_rtop", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper 5V→3.00V divider resistor between DB15 Pin 2 and Pico GP26.", catalog_id="passive_res_2_2k", pin_role="flow_out"),
            _inline("inl_mks_rbot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower divider resistor between Pico GP26 and AGND (Pin 33).", catalog_id="passive_res_3_3k", pin_role="flow_out"),
            _inline("inl_mks_cap", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Analog filter cap across GP26 and AGND to smooth valve switching ripple.", catalog_id="passive_cap_100nf", pin_role="flow_out"),
        ],
        form_factor="appliance",
        doc_url="https://www.mks.com/p/1179A",
        elec_val="DB15 · 0–5V · ±15VDC",
    )

    # ---- 2. MKS Baratron 627 / 626 / 122A Vacuum Pressure Manometer (DB15 0-10V) ----
    add_item(
        "mks_baratron_627_pressure",
        "MKS Baratron 627 / 626 / 122A Capacitance Manometer (DB15 0–10V Vacuum Gauge)",
        "MKS Instruments",
        "MKS-BARATRON-627",
        CAT_INDUSTRIAL,
        "analog_sensor",
        "High-accuracy gas-independent capacitance manometer (vacuum & process pressure transducer) with standard MKS DB15 connector and 0–10VDC linear pressure output (0–1 Torr to 0–1000 Torr ranges).",
        "±15VDC External Dual Supply (DB15) + 0–10V → 3.12V Divider",
        "⚡ ±15VDC / 10V SAFETY: NEVER connect a 0–10V Baratron output directly to Pico ADC! Power Baratron via external ±15VDC (DB15 Pin 7=+15V, Pin 6=-15V, Pin 5=Power Common). Divide DB15 Pin 2 (0–10V Signal Out) using 22 kΩ (series) + 10 kΩ (to AGND) → 10V × 10/(22+10) = 3.125V into Pico GP26 (ADC0), plus 100 nF filter cap & 3.3V Zener clamp.",
        "Pressure % = (V_adc / 3.125V) × Full-Scale Torr (22 kΩ + 10 kΩ divider scales 0–10V linearly to 0–3.125V).",
        "adc_generic",
        [_pin_req("pressure", "0–10V Pressure Out (DB15 Pin 2 via 22k/10k)", "adc", 26, ADC_GPIOS)],
        [
            make_guide_row("⚡ ±15VDC Supply", "External ±15VDC Power (DB15 Pins 7/6/5)", "external", "Heated 627 models draw up to ~1A during warm-up; allow 2–4 hr thermal stabilization for zero drift."),
            make_guide_row("DB15 Pin 2 (0–10V Out)", "Pico GP26 (Pin 31) via 22 kΩ / 10 kΩ", "gpio", "0–10.0VDC linear pressure output safely divided to 0–3.125VDC for Pico ADC0.", pin_role="pressure"),
            make_guide_row("DB15 Pin 12 (Sig Return)", "Pico AGND (Pin 33)", "ground", "Differential analog signal return referenced to Pico AGND."),
            make_guide_row("DB15 Pin 15 (Shield)", "Chassis / Vacuum Chamber Earth", "ground", "Single-point shield ground."),
        ],
        _cfg("Torr", scale=320.0, offset=0.0, min_value=0.0, max_value=1000.0, poll_interval_ms=500),
        [
            _inline("inl_bar_db15", "DB15 Male/Female Screw-Terminal Breakout Board", "other", "DB15 Breakout", "inline_series", "Breaks out MKS Baratron DB15 cable without cutting factory connector.", catalog_id="passive_basic_db15_breakout", pin_role="pressure"),
            _inline("inl_bar_rtop", "22 kΩ 1/4W 1% Metal Film Resistor", "resistor", "22 kΩ", "voltage_divider", "Upper 10V→3.125V voltage divider resistor on DB15 Pin 2.", catalog_id="passive_res_22k", pin_role="pressure"),
            _inline("inl_bar_rbot", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", "Lower 10V→3.125V divider resistor to Pico AGND (Pin 33).", catalog_id="passive_res_10k", pin_role="pressure"),
            cap_100nf_adc("pressure"),
            zener_3v3("pressure"),
        ],
        doc_url="https://www.mks.com/c/baratron-capacitance-manometers",
        elec_val="DB15 · 0–10V · ±15VDC",
    )

    # ---- 3. Bronkhorst EL-FLOW Select / Prestige / CORI-FLOW MFC (DB9) ----
    add_item(
        "bronkhorst_elflow_mfc",
        "Bronkhorst EL-FLOW Select / CORI-FLOW Mass Flow Controller (DB9 RS-232 / 0–5V / 4–20 mA)",
        "Bronkhorst",
        "BRONKHORST-ELFLOW-DB9",
        CAT_INDUSTRIAL,
        "analog_sensor",
        "Precision European chemical-plant Mass Flow Controller (Bronkhorst High-Tech EL-FLOW / IN-FLOW / mini CORI-FLOW) using the standard Bronkhorst 9-pin D-Sub (DB9) connector carrying +15–24VDC power, 0–5V/0–10V/4–20 mA analog I/O, AND built-in RS-232 ProPar ASCII/binary digital communications!",
        "+15V to +24VDC External Supply (DB9 Pin 7) + 3.3V Pico (via MAX3232 or Divider)",
        "⚡ 24VDC / RS-232 SAFETY: NEVER connect Bronkhorst DB9 RS-232 (±12V) or +24V directly to a Pico! Power unit from external +15–24VDC on DB9 Pin 7 (+V) and Pin 8 (Power 0V). Option A (Digital ProPar RS-232 — full measure + setpoint + valve readback): bridge DB9 Pin 1 (RS-232 TxD) & Pin 6 (RS-232 RxD) + Pin 8 (GND) through a 3.3V MAX3232 transceiver to Pico GP0/GP1 (38400 8N1). Option B (Analog): read DB9 Pin 2 (0–5V via 2.2k/3.3k, or 4–20 mA via 150 Ω shunt) on GP26!",
        "ProPar RS-232 (38400 8N1 via MAX3232) or Analog DB9 Pin 2 (0–5V / 4–20 mA) + Pin 4 Setpoint.",
        "uart_scpi_ascii",
        [
            _pin_req("tx", "Pico UART TX → MAX3232 → DB9 Pin 6 (RxD)", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("rx", "Pico UART RX ← MAX3232 ← DB9 Pin 1 (TxD)", "uart_rx", 1, UART_RX_GPIOS),
        ],
        [
            make_guide_row("⚡ +15–24VDC Power", "External +15–24VDC Supply (DB9 Pin 7 / 8)", "external", "DB9 Pin 7 = +15 to +24VDC Supply, Pin 8 = Power/RS-232 GND. Never connect to Pico VBUS!"),
            make_guide_row("DB9 Pin 6 (RS-232 Rx)", "Pico GP0 (Pin 1) via MAX3232 T1OUT", "gpio", "MAX3232 converts 3.3V Pico UART0 TX to true ±9V RS-232 into Bronkhorst RxD (38400 8N1 ProPar).", pin_role="tx"),
            make_guide_row("DB9 Pin 1 (RS-232 Tx)", "Pico GP1 (Pin 2) via MAX3232 R1IN", "gpio", "MAX3232 safely translates Bronkhorst ±9V RS-232 TxD to 3.3V Pico UART0 RX.", pin_role="rx"),
            make_guide_row("DB9 Pin 8 (Common)", "MAX3232 GND & Pico GND (Pin 38)", "ground", "Shared signal ground reference."),
            make_guide_row("DB9 Pin 2 (Analog Out)", "Optional GP26 (via 2.2k/3.3k or 150 Ω)", "optional", "0–5V (or 4–20 mA) analog flow output for analog-only mode."),
            make_guide_row("DB9 Pin 4 (Setpoint)", "Optional MCP4725 + LM358 (0–5V)", "optional", "Analog setpoint input (Pin 3 = Analog Output GND, Pin 5 = Setpoint GND)."),
        ],
        _cfg("sccm", scale=1.0, offset=0.0, min_value=0.0, max_value=1000.0, poll_interval_ms=1000),
        [
            _inline("inl_br_m3232", "MAX3232 3.3V RS-232 to TTL Serial Transceiver Module", "other", "MAX3232 (3.3V)", "inline_series", "Required 3.3V-native RS-232 charge-pump transceiver protecting Pico UART from ±12V RS-232 levels.", catalog_id="passive_basic_max3232", pin_role="tx"),
            _inline("inl_br_db9", "DB9 Male/Female Screw-Terminal Breakout Board", "other", "DB9 Breakout", "inline_series", "Standard 9-pin D-Sub breakout matching Bronkhorst EL-FLOW / CORI-FLOW pinout.", catalog_id="passive_basic_db9_breakout", pin_role="rx"),
        ],
        form_factor="appliance",
        doc_url="https://github.com/bronkhorst-developer/bronkhorst-propar",
        elec_val="DB9 · RS-232 / 0–5V · 24VDC",
    )

    # ---- 4. Alicat MC / M-Series Mass Flow Controller (8-Pin Mini-DIN RS-232) ----
    add_item(
        "alicat_mc_mfc",
        "Alicat Scientific MC / M-Series Mass Flow Controller (8-Pin Mini-DIN RS-232 ASCII)",
        "Alicat Scientific",
        "ALICAT-MC-SERIAL",
        CAT_INDUSTRIAL,
        "analog_sensor",
        "Ultra-fast laminar-flow Mass Flow Controller / Meter with simple human-readable RS-232 ASCII serial protocol (19200 8N1: send 'A\\r' to poll Pressure, Temp, Volumetric Flow, Mass Flow, Setpoint & Gas in one line!).",
        "12–24VDC External Supply (Mini-DIN Pin 7) + 3.3V Pico via MAX3232",
        "Power Alicat from 12–24VDC on 8-pin Mini-DIN Pin 7 (+V) and Pin 8 (GND). Bridge Pin 3 (Alicat RS-232 Rx) and Pin 5 (Alicat RS-232 Tx) through a 3.3V MAX3232 module to Pico GP0/GP1 (19200 8N1). Analog 0–5V output is also available on Pin 6.",
        "Alicat ASCII RS-232 (19200 8N1): polling 'A\\r' returns Pressure, Temp, VolFlow, MassFlow, Setpoint.",
        "uart_scpi_ascii",
        [
            _pin_req("tx", "Pico UART TX → MAX3232 → Mini-DIN Pin 3 (Rx)", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("rx", "Pico UART RX ← MAX3232 ← Mini-DIN Pin 5 (Tx)", "uart_rx", 1, UART_RX_GPIOS),
        ],
        [
            make_guide_row("⚡ 12–24VDC Power", "External 12–24VDC (Mini-DIN Pin 7 / 8)", "external", "Pin 7 = +12–24VDC power input, Pin 8 = Power & Signal GND."),
            make_guide_row("Mini-DIN Pin 3 (Rx)", "Pico GP0 (Pin 1) via MAX3232", "gpio", "3.3V MAX3232 translates Pico TX to RS-232 into Alicat.", pin_role="tx"),
            make_guide_row("Mini-DIN Pin 5 (Tx)", "Pico GP1 (Pin 2) via MAX3232", "gpio", "3.3V MAX3232 translates Alicat RS-232 TX to 3.3V Pico RX.", pin_role="rx"),
            make_guide_row("Mini-DIN Pin 8 (GND)", "MAX3232 GND & Pico GND (Pin 38)", "ground", "Shared signal ground."),
            make_guide_row("Mini-DIN Pin 6 (0–5V)", "Optional GP26 via 2.2k/3.3k Divider", "optional", "Secondary 0–5VDC analog flow readback."),
        ],
        _cfg("sccm", scale=1.0, offset=0.0, min_value=0.0, max_value=1000.0, poll_interval_ms=1000),
        [
            _inline("inl_ali_m3232", "MAX3232 3.3V RS-232 to TTL Serial Transceiver Module", "other", "MAX3232 (3.3V)", "inline_series", "Translates ±12V Alicat RS-232 to 3.3V Pico UART0.", catalog_id="passive_basic_max3232", pin_role="tx"),
        ],
        doc_url="https://www.alicat.com/support/documents/",
        elec_val="RS-232 ASCII · 12–24VDC",
    )

    # ---- 5. MAX31856 Universal Industrial Thermocouple Amplifier (K/J/N/R/S/T/E/B) ----
    add_item(
        "thermocouple_max31856_universal",
        "MAX31856 Universal Industrial Thermocouple Amplifier (Types K, J, N, R, S, T, E, B — SPI)",
        "Analog Devices / Adafruit",
        "MAX31856-SPI",
        CAT_INDUSTRIAL,
        "temperature_sensor",
        "Precision 19-bit universal thermocouple-to-digital converter supporting ALL industrial thermocouple types (K, J, N, R, S, T, E, B) from -210°C to +1800°C with built-in cold-junction compensation, 50/60 Hz plant noise rejection, and open-thermocouple fault detection! Native MCUHive 0.8.0-mpy SPI driver.",
        "3.3V Logic (Pico 3V3 Pin 36)",
        "Direct 3.3V SPI0 connection! Wire VIN→3V3 (Pin 36), GND→GND (Pin 38), SCK→GP18, SDI (MOSI)→GP19, SDO (MISO)→GP16, CS→GP17. Connect thermocouple probe leads to T+ / T- screw terminals (observe alloy polarity!). Add a 10 nF film/ceramic filter cap across T+ & T- in noisy kiln/furnace environments.",
        "Native MAX31856 19-bit linearized thermocouple °C → °F (0.0078125 °C/LSB) + Cold-Junction °C + Open-Circuit fault check.",
        "max31856",
        [
            _pin_req("sck", "SPI Clock (SCK)", "digital_out", 18, SPI_SCK_GPIOS),
            _pin_req("mosi", "SPI Data In (SDI/MOSI)", "digital_out", 19, SPI_TX_GPIOS),
            _pin_req("miso", "SPI Data Out (SDO/MISO)", "digital_in", 16, SPI_RX_GPIOS),
            _pin_req("cs", "SPI Chip Select (CS)", "digital_out", 17, ALL_GPIOS),
        ],
        [
            make_guide_row("VIN / 3V3", "Pico 3V3 (Pin 36)", "power", "3.3V supply — native 3.3V SPI logic, no level shifting required."),
            make_guide_row("GND", "Pico GND (Pin 38)", "ground", "Common Pico ground."),
            make_guide_row("SCK", "Pico GP18 (Pin 24)", "gpio", "SPI0 clock (Mode 1/3).", pin_role="sck"),
            make_guide_row("SDI (MOSI)", "Pico GP19 (Pin 25)", "gpio", "SPI0 data to MAX31856 (configures thermocouple type K/J/T/S/B).", pin_role="mosi"),
            make_guide_row("SDO (MISO)", "Pico GP16 (Pin 21)", "gpio", "SPI0 data readback from MAX31856.", pin_role="miso"),
            make_guide_row("CS", "Pico GP17 (Pin 22)", "gpio", "Active-low SPI chip select.", pin_role="cs"),
            make_guide_row("T+ / T-", "Industrial Thermocouple Probe (K/J/N/R/S/T/E/B)", "external", "Use matching thermocouple extension wire only! Keep ungrounded probe tips electrically isolated from mains heaters."),
        ],
        _cfg("°F", scale=1.8, offset=32.0, min_value=-340.0, max_value=3200.0, poll_interval_ms=1000),
        [
            _inline("inl_m56_cap", "10 nF (0.01 µF) 50V Ceramic Capacitor", "capacitor", "10 nF", "decoupling", "Differential RFI noise filter placed across T+ and T- thermocouple screw terminals.", catalog_id="passive_cap_10nf", pin_role="power"),
        ],
        sec_unit="°C",
        buy_url="https://www.adafruit.com/product/3263",
        vendor="Adafruit",
        doc_url="https://www.analog.com/en/products/max31856.html",
        elec_val="SPI · 19-bit · Types K/J/N/R/S/T/E/B",
    )

    # ---- 6. MAX31855 K-Type Thermocouple Amplifier (SPI) ----
    add_item(
        "thermocouple_max31855_ktype",
        "MAX31855 K-Type Industrial Thermocouple Amplifier (-200°C to +1350°C, SPI)",
        "Analog Devices / Adafruit",
        "MAX31855-K",
        CAT_INDUSTRIAL,
        "temperature_sensor",
        "Read-only 14-bit K-type thermocouple-to-digital converter (0.25°C resolution, -200°C to +1350°C) with internal cold-junction reference and short-to-VCC/short-to-GND/open-circuit fault bits. Native MCUHive 0.8.0-mpy SPI driver.",
        "3.3V Logic (Pico 3V3 Pin 36)",
        "Wire VIN→3V3 (Pin 36), GND→GND (Pin 38), CLK→GP18, DO (MISO)→GP16, CS→GP17. Connect K-type probe Yellow (+) to T+ and Red (-) to T- (ANSI color code) with a 10 nF ceramic cap across T+/T- to stop noise dropouts.",
        "Native MAX31855 32-bit SPI frame: 14-bit signed thermocouple °C (0.25 °C/LSB) + internal CJ °C + fault flags.",
        "max31855",
        [
            _pin_req("sck", "SPI Clock (CLK/SCK)", "digital_out", 18, SPI_SCK_GPIOS),
            _pin_req("miso", "SPI Data Out (DO/MISO)", "digital_in", 16, SPI_RX_GPIOS),
            _pin_req("cs", "SPI Chip Select (CS)", "digital_out", 17, ALL_GPIOS),
        ],
        [
            make_guide_row("VIN / 3Vo", "Pico 3V3 (Pin 36)", "power", "3.3V supply."),
            make_guide_row("GND", "Pico GND (Pin 38)", "ground", "Common ground."),
            make_guide_row("CLK", "Pico GP18 (Pin 24)", "gpio", "SPI0 clock.", pin_role="sck"),
            make_guide_row("DO (MISO)", "Pico GP16 (Pin 21)", "gpio", "32-bit temperature & fault bitstream.", pin_role="miso"),
            make_guide_row("CS", "Pico GP17 (Pin 22)", "gpio", "Active-low chip select.", pin_role="cs"),
            make_guide_row("T+ / T-", "K-Type Probe (ANSI Yellow + / Red -)", "external", "Ungrounded K-type probe only (grounded tips touching earth cause SCG fault!)."),
        ],
        _cfg("°F", scale=1.8, offset=32.0, min_value=-328.0, max_value=2460.0, poll_interval_ms=1000),
        [
            _inline("inl_m55_cap", "10 nF (0.01 µF) 50V Ceramic Capacitor", "capacitor", "10 nF", "decoupling", "Eliminates high-frequency thermocouple pickup across T+ and T-.", catalog_id="passive_cap_10nf", pin_role="power"),
        ],
        sec_unit="°C",
        buy_url="https://www.adafruit.com/product/269",
        vendor="Adafruit",
        doc_url="https://www.analog.com/en/products/max31855.html",
        elec_val="SPI · 14-bit · K-Type",
    )

    # ---- 7. MAX31865 Industrial PT100 / PT1000 RTD Amplifier (2/3/4-Wire) ----
    add_item(
        "rtd_max31865_pt100_pt1000",
        "MAX31865 Industrial PT100 / PT1000 Platinum RTD Amplifier (2/3/4-Wire SPI)",
        "Analog Devices / Adafruit",
        "MAX31865-RTD",
        CAT_INDUSTRIAL,
        "temperature_sensor",
        "Chemical-plant standard 15-bit Platinum RTD-to-digital converter (0.03125°C resolution, ±0.5°C accuracy) for 2-wire, 3-wire (lead-compensated), or 4-wire PT100 (Rref=430 Ω) and PT1000 (Rref=4300 Ω) stainless thermowell probes. Native MCUHive 0.8.0-mpy Callendar–Van Dusen driver!",
        "3.3V Logic (Pico 3V3 Pin 36)",
        "Wire VIN→3V3 (Pin 36), GND→GND (Pin 38), CLK→GP18, SDI (MOSI)→GP19, SDO (MISO)→GP16, CS→GP17. Match the breakout's 2/3/4-wire solder jumpers to your RTD probe (4-wire: 2 same-color wires to F+/RTD+, other 2 to F-/RTD-). Verify onboard Rref (430 Ω for PT100 vs 4300 Ω for PT1000).",
        "Native MAX31865 Callendar–Van Dusen equation converts 15-bit RTD resistance ratio to exact °C / °F.",
        "max31865",
        [
            _pin_req("sck", "SPI Clock (CLK/SCK)", "digital_out", 18, SPI_SCK_GPIOS),
            _pin_req("mosi", "SPI Data In (SDI/MOSI)", "digital_out", 19, SPI_TX_GPIOS),
            _pin_req("miso", "SPI Data Out (SDO/MISO)", "digital_in", 16, SPI_RX_GPIOS),
            _pin_req("cs", "SPI Chip Select (CS)", "digital_out", 17, ALL_GPIOS),
        ],
        [
            make_guide_row("VIN / 3V3", "Pico 3V3 (Pin 36)", "power", "3.3V supply."),
            make_guide_row("GND", "Pico GND (Pin 38)", "ground", "Common Pico ground."),
            make_guide_row("CLK", "Pico GP18 (Pin 24)", "gpio", "SPI0 clock (Mode 1/3).", pin_role="sck"),
            make_guide_row("SDI (MOSI)", "Pico GP19 (Pin 25)", "gpio", "SPI0 config register writes (auto-bias, 3-wire/4-wire, 60 Hz filter).", pin_role="mosi"),
            make_guide_row("SDO (MISO)", "Pico GP16 (Pin 21)", "gpio", "15-bit RTD ratio & fault readback.", pin_role="miso"),
            make_guide_row("CS", "Pico GP17 (Pin 22)", "gpio", "Active-low chip select.", pin_role="cs"),
            make_guide_row("F+ / RTD+ / RTD- / F-", "PT100 / PT1000 Industrial RTD Probe", "external", "Set PCB solder jumpers for 2-wire, 3-wire, or 4-wire Kelvin sensing to eliminate cable resistance error."),
        ],
        _cfg("°F", scale=1.8, offset=32.0, min_value=-328.0, max_value=1560.0, poll_interval_ms=1000),
        [],
        sec_unit="°C",
        buy_url="https://www.adafruit.com/product/3328",
        vendor="Adafruit",
        doc_url="https://www.analog.com/en/products/max31865.html",
        elec_val="SPI · 15-bit · PT100/PT1000",
    )

    # ---- 8. Industrial Optical / IR Pyrometer (4-20 mA Loop) ----
    add_item(
        "ir_pyrometer_4_20ma",
        "Industrial Optical / Infrared Pyrometer (4–20 mA Loop — Omega / Optris / Raytek / Fluke)",
        "Omega / Optris / Raytek",
        "PYRO-IR-4-20MA",
        CAT_INDUSTRIAL,
        "temperature_sensor",
        "Non-contact industrial infrared / two-color optical pyrometer for furnaces, kilns, molten glass, and chemical reactors outputting a standard 4–20 mA current loop over long shielded runs. Native MCUHive 0.8.0-mpy `adc_4_20ma` driver with automatic NAMUR NE43 open-wire (<3.2 mA) & short-circuit (>21 mA) loop fault alarms!",
        "24VDC External Loop Power + 150 Ω 0.1% Shunt → Pico GP26 (0.60–3.00V)",
        "⚡ 24VDC LOOP SAFETY: NEVER wire +24V directly to Pico! Wire +24V → Pyrometer (+), Pyrometer (-) → TOP of precision 150 Ω 0.1% resistor AND Pico GP26 (Pin 31), BOTTOM of 150 Ω resistor → 24V Return (0V) AND Pico AGND (Pin 33). Add 100 nF filter cap & 3.3V Zener across GP26/AGND. At 4 mA GP26 reads 0.600V; at 20 mA GP26 reads 3.000V. Calibrate scale/offset to your pyrometer's min/max °C span!",
        "I(mA) = V_adc / 150 Ω × 1000 (4 mA = 0.60V, 20 mA = 3.00V); NAMUR fault if <3.2 mA (open wire) or >21 mA (short).",
        "adc_4_20ma",
        [_pin_req("loop", "4–20 mA Shunt Sense (150 Ω → 0.6–3.0V)", "adc_4_20ma", 26, ADC_GPIOS)],
        [
            make_guide_row("⚡ +24VDC Loop (+)", "External 24VDC Supply (+) → Pyrometer (+)", "external", "Powers the 2-wire/4-wire IR pyrometer head (never connect +24V to Pico!)."),
            make_guide_row("Loop Return (-)", "Pico GP26 (Pin 31) + Top of 150 Ω Shunt", "gpio", "Precision 150 Ω 0.1% resistor converts 4–20 mA cleanly to 0.600V–3.000V.", pin_role="loop"),
            make_guide_row("Shunt Bottom / 0V", "Pico AGND (Pin 33) + 24VDC Supply (-)", "ground", "Single-point star ground connecting 24V loop return and Pico AGND."),
            make_guide_row("Cable Shield", "Panel Earth Ground (1 End Only)", "ground", "Prevents ground-loop drift on long furnace/plant runs."),
        ],
        _cfg("mA", scale=1.0, offset=0.0, min_value=4.0, max_value=20.0, poll_interval_ms=500),
        [shunt_150("loop"), cap_100nf_adc("loop"), zener_3v3("loop")],
        sec_unit="fault",
        doc_url="https://www.omega.com/en-us/temperature-measurement/c/infrared-thermometers",
        elec_val="4–20 mA · 150 Ω · 24VDC",
    )

    # ---- 9. 24VDC Industrial Solenoid Valve (ASCO / SMC / Festo / Grainger — DIN 43650) ----
    add_item(
        "solenoid_valve_24vdc_din43650",
        "24VDC Industrial Process Solenoid Valve (ASCO / SMC / Festo / Grainger — DIN 43650 Form A)",
        "ASCO / SMC / Festo / Grainger",
        "SOL-24VDC-DIN43650",
        CAT_INDUSTRIAL,
        "relay_switch",
        "Standard 24VDC pneumatic or fluid process solenoid valve (2-way / 3-way / 5-way) using a DIN 43650 Form A (EN 175301-803) plug. Driven safely from a 3.3V Pico GPIO using an IRLZ44N logic-level power MOSFET + mandatory 1N4007 anti-parallel flyback diode across the coil to clamp inductive kickback!",
        "24VDC External Coil Supply + 3.3V Pico Gate Drive (IRLZ44N)",
        "⚡ INDUCTIVE KICKBACK & 24V SAFETY: NEVER connect a 24VDC solenoid directly to Pico! Wire +24VDC → DIN 43650 Pin 1 (Coil +). Wire DIN 43650 Pin 2 (Coil -) → IRLZ44N Drain AND 1N4007 Anode (Cathode stripe to +24V!). Wire IRLZ44N Source → 24V GND & Pico GND (Pin 38). Drive IRLZ44N Gate from Pico GP14 via 100 Ω series resistor, with a 10 kΩ pull-down from Gate to GND so the valve stays safely CLOSED during Pico boot!",
        "Low-side logic MOSFET (IRLZ44N, 55V 47A) + 1N4007 flyback diode switches 24VDC coils cleanly from 3.3V Pico GPIO.",
        "digital_out",
        [_pin_req("valve", "MOSFET Gate Drive (via 100 Ω + 10 kΩ PD)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("DIN 43650 Pin 1 (+)", "External +24VDC Supply (+) & 1N4007 Cathode", "external", "Continuous +24VDC coil supply (fuse appropriately for coil wattage, typically 4–15W)."),
            make_guide_row("DIN 43650 Pin 2 (-)", "IRLZ44N Drain & 1N4007 Anode", "external", "Low-side switched return — 1N4007 flyback diode MUST bridge Pin 1 & Pin 2 to suppress >100V turn-off spikes!"),
            make_guide_row("DIN 43650 PE (⏚)", "Chassis / Pipe Earth Ground", "ground", "Protective earth terminal on DIN 43650 connector (opposite flat face)."),
            make_guide_row("IRLZ44N Gate", "Pico GP14 (Pin 19) via 100 Ω (+ 10 kΩ→GND)", "gpio", "10 kΩ pull-down guarantees valve defaults CLOSED while Pico resets or flashes.", pin_role="valve"),
            make_guide_row("IRLZ44N Source", "Pico GND (Pin 38) + 24VDC Supply (-)", "ground", "Heavy common ground return between MOSFET Source and 24V PSU negative."),
        ],
        _cfg("state", min_value=0.0, max_value=1.0, poll_interval_ms=1000),
        [
            _inline("inl_sol_fet", "IRLZ44N Logic-Level N-Channel Power MOSFET (55V 47A)", "transistor", "IRLZ44N", "inline_series", "Switches 24VDC solenoid coils (up to 10A+ with heatsink) directly from 3.3V Pico GPIO.", catalog_id="passive_trans_irlz44n", pin_role="valve"),
            _inline("inl_sol_fly", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", "MANDATORY across solenoid coil (cathode band to +24V, anode to MOSFET Drain) to prevent instant MOSFET destruction!", catalog_id="passive_diode_1n4007", pin_role="power"),
            _inline("inl_sol_rg", "100 Ω 1/4W 1% Metal Film Resistor", "resistor", "100 Ω", "inline_series", "Limits MOSFET gate charge surge current from Pico GPIO.", catalog_id="passive_res_100_ohm", pin_role="valve"),
            _inline("inl_sol_rpd", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "pull_down", "Fail-safe Gate→GND pull-down holding valve CLOSED during Pico reboot.", catalog_id="passive_res_10k", pin_role="valve"),
            _inline("inl_sol_din", "DIN 43650 Form A (EN 175301-803) Solenoid Connector", "other", "DIN 43650", "inline_series", "Standard industrial square 3-pin solenoid valve plug.", catalog_id="passive_basic_din43650_conn", pin_role="power"),
        ],
        elec_val="DIN 43650 · 24VDC · IRLZ44N",
    )

    # ---- 10. 120VAC / 24VAC Process Solenoid Valve (Opto-Isolated AC SSR) ----
    add_item(
        "solenoid_valve_120vac_24vac",
        "120VAC / 24VAC Process Solenoid Valve (ASCO RedHat / Grainger — AC Solid-State Relay)",
        "ASCO / Grainger / Dayton",
        "SOL-AC-SSR",
        CAT_INDUSTRIAL,
        "relay_switch",
        "AC-coil chemical/water/steam solenoid valve (120VAC or 24VAC) switched safely from a 3.3V Pico GPIO via an opto-isolated AC Solid-State Relay (Crydom / Omron G3MB / Fotek zero-cross SSR) with 4 kV galvanic isolation and zero mechanical contact arcing!",
        "3.3V Pico SSR Input Drive (4 kV Isolated from 24VAC/120VAC Coil)",
        "⚡ AC MAINS SAFETY: De-energize and lock out AC circuit before wiring! Connect SSR Input (+) Pin 3 to Pico GP14 (via 220 Ω resistor if driving bare LED SSR, or direct for 3–32VDC regulated SSRs like Crydom/Omron) and SSR Input (-) Pin 4 to Pico GND. Wire SSR AC Output Pins 1 & 2 strictly in series with the Hot/Line wire feeding the solenoid coil. Add an RC snubber (0.1 µF X2 + 100 Ω) across AC output for high-inductance coils.",
        "Opto-isolated zero-cross AC SSR switches 24VAC/120VAC solenoid coil cleanly from 3.3V Pico GPIO.",
        "digital_out",
        [_pin_req("ssr", "AC SSR Input Control (+)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("⚡ AC Mains Lockout", "De-energize 24VAC/120VAC Before Wiring!", "external", "Use a UL-listed enclosed DIN-rail SSR (Crydom/Omron/Sensata) with finger-safe terminal covers."),
            make_guide_row("SSR Input 3 (+)", "Pico GP14 (Pin 19) via 220 Ω", "gpio", "Drives the opto-isolated SSR LED control input (~8–12 mA).", pin_role="ssr"),
            make_guide_row("SSR Input 4 (-)", "Pico GND (Pin 38)", "ground", "Isolated low-voltage control ground ONLY."),
            make_guide_row("SSR AC Out 1 & 2", "In Series w/ 120VAC/24VAC Solenoid Coil", "external", "4 kV isolated TRIAC output switching AC line to solenoid coil."),
        ],
        _cfg("state", min_value=0.0, max_value=1.0, poll_interval_ms=1000),
        [
            _inline("inl_acsol_r", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", "Current limiter on SSR control input (optional if SSR has internal 3–32VDC regulator).", catalog_id="passive_res_220_ohm", pin_role="ssr"),
        ],
        elec_val="120VAC/24VAC · 4kV SSR",
    )

    # ---- 11. 4-20 mA 2-Wire Industrial Pressure Transmitter (WIKA / Rosemount / Omega) ----
    add_item(
        "pressure_transmitter_4_20ma",
        "4–20 mA Industrial Pressure Transmitter (WIKA A-10 / Rosemount 3051 / Omega PX309 — M12)",
        "WIKA / Rosemount / Omega",
        "PRESS-4-20MA-M12",
        CAT_INDUSTRIAL,
        "analog_sensor",
        "Universal 2-wire loop-powered 4–20 mA process pressure transmitter (vacuum, gauge, or differential pressure up to 10,000 PSI) with standard M12 4-pin or DIN 43650 connector. Native MCUHive 0.8.0-mpy `adc_4_20ma` driver reports live mA + automatic open-wire (<3.2 mA) & short-circuit (>21 mA) diagnostics!",
        "24VDC Loop Supply + 150 Ω 0.1% Shunt → Pico GP26 (0.60–3.00V)",
        "⚡ 24VDC LOOP SAFETY: Wire External +24VDC → Transmitter Pin 1 (Brown / +UB). Wire Transmitter Pin 3 (Blue / 0V-Signal Return) → Pico GP26 (Pin 31) AND top of 150 Ω 0.1% shunt resistor. Wire bottom of 150 Ω resistor → 24VDC (-) AND Pico AGND (Pin 33). Add 100 nF filter cap & 3.3V Zener across GP26/AGND. 4 mA = 0.600V (0% FS), 20 mA = 3.000V (100% FS)!",
        "Native `adc_4_20ma`: I(mA) = V_adc / 150 Ω × 1000; NAMUR NE43 open-wire (<3.2 mA) & short (>21 mA) detection.",
        "adc_4_20ma",
        [_pin_req("loop", "4–20 mA Loop Sense (150 Ω → 0.6–3.0V)", "adc_4_20ma", 26, ADC_GPIOS)],
        [
            make_guide_row("M12 Pin 1 (Brown +UB)", "External +24VDC Supply (+)", "external", "2-wire current loop supply (typical 10–30VDC compliance). NEVER connect +24V to Pico!"),
            make_guide_row("M12 Pin 3 (Blue I-Out)", "Pico GP26 (Pin 31) + 150 Ω Shunt Top", "gpio", "Loop current returns through 150 Ω 0.1% precision resistor → 0.600V at 4 mA, 3.000V at 20 mA.", pin_role="loop"),
            make_guide_row("150 Ω Shunt Bottom", "Pico AGND (Pin 33) + 24VDC Supply (-)", "ground", "Shared ground return for loop & Pico ADC."),
            make_guide_row("M12 Pin 2 / 4", "Unused (2-Wire) or Signal Out (3-Wire)", "optional", "On 3-wire transmitters, Pin 3 goes direct to 24V (-) and Pin 4 (Black) feeds the 150 Ω shunt + GP26."),
        ],
        _cfg("mA", scale=1.0, offset=0.0, min_value=4.0, max_value=20.0, poll_interval_ms=500),
        [
            _inline("inl_pr_m12", "M12 4-Pin A-Coded Field Breakout / Pigtail", "other", "M12 4-Pin", "inline_series", "Standard IEC 61076-2-101 M12 4-pin sensor cable (Brn=1, Wht=2, Blu=3, Blk=4).", catalog_id="passive_basic_m12_4pin_breakout", pin_role="loop"),
            shunt_150("loop"), cap_100nf_adc("loop"), zener_3v3("loop"),
        ],
        sec_unit="fault",
        doc_url="https://www.wika.com/en-us/a_10.WIKA",
        elec_val="M12 · 4–20 mA · 150 Ω",
    )

    # ---- 12. Industrial / Lab BNC pH & ORP Glass Electrode + Buffer Amplifier ----
    add_item(
        "ph_orp_bnc_electrode_industrial",
        "Industrial / Lab BNC pH & ORP Glass Electrode + High-Z Buffer (Fisher / Orion / Atlas / DFRobot)",
        "Fisher Scientific / Thermo Orion",
        "PH-ORP-BNC-BUF",
        CAT_INDUSTRIAL,
        "analog_sensor",
        "Standard coaxial BNC glass pH / ORP electrode (±414 mV Nernst response, 10–1000 MΩ source impedance!) interfaced to Raspberry Pi Pico via an ultra-high-impedance (>10¹² Ω) unity-gain op-amp / Gravity pH analog conditioning board. Direct connection of a bare BNC pH probe to an MCU ADC will NOT work because RP2040 ADC input impedance loads down the glass bulb!",
        "3.3V–5V Analog Buffer Board (BNC Coax Input → 0–3.0V Pico GP26)",
        "NEVER wire a bare BNC pH electrode straight to a Pico ADC pin (source impedance is ~100 MΩ!). Plug the BNC pH/ORP electrode into a JFET/CMOS high-Z pH buffer board (DFRobot Gravity V2 / Atlas EZO-pH / LMC6482 buffer). Power buffer from Pico 3V3 (or 5V with 2.2k/3.3k divider if output exceeds 3.3V), wire Analog Out → Pico GP26 (Pin 31), GND → AGND (Pin 33). Perform 2-point calibration in pH 4.01 & pH 7.00 buffers!",
        "Nernst slope ≈ -59.16 mV/pH at 25°C (0 mV at pH 7.00); offset-shifted & buffered to 0–3.0V for GP26 ADC.",
        "adc_generic",
        [_pin_req("ph_v", "Buffered pH / ORP Voltage (0–3.0V)", "adc", 26, ADC_GPIOS)],
        [
            make_guide_row("BNC Center Pin", "High-Z pH Buffer Input (>10¹² Ω Op-Amp)", "external", "Glass bulb sensing lead — keep dry and shielded; never touch bare wire with fingers!"),
            make_guide_row("BNC Outer Shield", "Buffer Virtual Ground / Ref Electrode", "external", "Ag/AgCl reference junction — isolate from earth ground if submerged in grounded metal tanks!"),
            make_guide_row("Buffer Analog Out", "Pico GP26 (Pin 31)", "gpio", "Low-impedance buffered pH voltage (0–3.0V) ready for Pico ADC0.", pin_role="ph_v"),
            make_guide_row("Buffer VCC / GND", "Pico 3V3 (Pin 36) / AGND (Pin 33)", "power", "Use galvanic isolator (ADM3260) if placing pH probe in same tank as EC/grounded pumps!"),
        ],
        _cfg("pH", scale=4.667, offset=0.0, min_value=0.0, max_value=14.0, poll_interval_ms=1000),
        [
            _inline("inl_ph_bnc", "BNC Female Coaxial Terminal Breakout Adapter", "other", "BNC Breakout", "inline_series", "Breaks out coaxial BNC lab/plant electrode into clean shielded terminals.", catalog_id="passive_basic_bnc_breakout", pin_role="ph_v"),
            _inline("inl_ph_amp", "LM358 / High-Z Op-Amp Conditioning Stage", "other", "High-Z Buffer", "inline_series", "High-impedance op-amp / pH amplifier board required between BNC glass electrode and Pico ADC.", catalog_id="passive_basic_lm358_opamp", pin_role="ph_v"),
            cap_100nf_adc("ph_v"),
        ],
        doc_url="https://www.thermofisher.com/us/en/home/industrial/environmental/water-analysis/ph-measurement.html",
        elec_val="BNC · >10¹² Ω · 0–14 pH",
    )

    # ---- 13. Fixed Plant Chemical / Toxic / LEL Gas Detector (Honeywell / MSA / Dräger 4-20 mA) ----
    add_item(
        "gas_detector_4_20ma_plant",
        "Fixed Plant Chemical / Toxic / LEL Gas Detector (Honeywell / MSA / Dräger — 4–20 mA Loop)",
        "Honeywell / MSA / Dräger",
        "GAS-4-20MA-PLANT",
        CAT_INDUSTRIAL,
        "analog_sensor",
        "Industrial fixed-point catalytic LEL, electrochemical toxic (H₂S, CO, Cl₂, NH₃, O₂), or IR gas transmitter (Honeywell Sensepoint/Searchpoint, MSA Ultima X5000, Dräger Polytron) outputting standard 4–20 mA with NAMUR NE43 fault signaling (<3.2 mA fault/beam-block, >21 mA over-range). Native `adc_4_20ma` driver!",
        "24VDC External Plant Loop + 150 Ω 0.1% Shunt → Pico GP26",
        "⚡ LIFE-SAFETY & HAZARDOUS-AREA NOTICE: Raspberry Pi Pico is for AUXILIARY DATA LOGGING & REMOTE ALERTING ONLY — NEVER replace certified SIL-2/SIL-3 plant safety interlocks, and NEVER install non-EX electronics inside Class I Div 1/2 hazardous zones (keep Pico in the safe control room behind an approved intrinsic-safety barrier!). Wire loop return across 150 Ω 0.1% shunt into GP26 + AGND with 100 nF + 3.3V Zener.",
        "Native `adc_4_20ma` across 150 Ω 0.1% shunt: 4–20 mA linear ppm/%LEL + automatic <3.2 mA fault alarm.",
        "adc_4_20ma",
        [_pin_req("loop", "4–20 mA Gas Loop Sense (150 Ω Shunt)", "adc_4_20ma", 26, ADC_GPIOS)],
        [
            make_guide_row("⚡ Safe-Zone Barrier", "Keep Pico in Safe Control Room ONLY!", "external", "Auxiliary logging only — maintain existing certified plant gas alarm panel & Zener/galvanic IS barriers!"),
            make_guide_row("Transmitter +24V", "External +24VDC Supply (+)", "external", "Industrial 24VDC power rail."),
            make_guide_row("4–20 mA Signal Out", "Pico GP26 (Pin 31) + 150 Ω Shunt Top", "gpio", "0.600V (0 ppm) to 3.000V (Full Scale); <0.48V (<3.2 mA) triggers NAMUR fault alert.", pin_role="loop"),
            make_guide_row("Shunt Return (0V)", "Pico AGND (Pin 33) + 24VDC Supply (-)", "ground", "Star ground at power supply negative."),
        ],
        _cfg("mA", scale=1.0, offset=0.0, min_value=4.0, max_value=20.0, poll_interval_ms=1000),
        [shunt_150("loop"), cap_100nf_adc("loop"), zener_3v3("loop")],
        sec_unit="fault",
        doc_url="https://automation.honeywell.com/us/en/products/sensing-solutions/gas-and-flame-detection",
        elec_val="4–20 mA · NAMUR NE43",
    )

    # ---- 14. Omron E5CC / E5CN / E5DC Industrial PID Controller (RS-485 Modbus RTU) ----
    add_item(
        "omron_e5cc_e5cn_pid_rs485",
        "Omron E5CC / E5CN / E5DC Industrial PID Temperature Controller (RS-485 Modbus RTU)",
        "Omron",
        "OMRON-E5CC-RS485",
        CAT_INDUSTRIAL,
        "temperature_sensor",
        "Ubiquitous 1/16 DIN chemical-plant PID process controller with built-in RS-485 Modbus RTU port (Terminals 13=B+ and 14=A- on E5CC). Read live Process Value (PV, reg 0x2000), read/write Setpoint (SP, reg 0x2103), and monitor alarm & heater burnout status directly from Raspberry Pi Pico using native `modbus_rtu` over SP3485!",
        "100–240VAC or 24VAC/DC Panel Power (Isolated) + 3.3V Pico SP3485 RS-485",
        "⚡ PANEL MAINS ISOLATION: E5CC RS-485 terminals 13 (B+) & 14 (A-) are internally isolated from AC power, but ALWAYS de-energize panel before wiring! Configure E5CC menu: PSEL=Modb, bps=9.6, U-No=1. Connect SP3485 VCC→3V3, GND→GND, DI→GP0 (TX), RO→GP1 (RX), DE+RE→GP2 (DIR), A→Omron Term 13 (B+), B→Omron Term 14 (A-), with a 120 Ω termination resistor across A/B.",
        "Native Modbus RTU (9600 8E1/8N2, FC03): Reg 0x2000 = PV (0.1°C), Reg 0x2103 = SP (0.1°C).",
        "modbus_rtu",
        [
            _pin_req("tx", "RS-485 UART TX (SP3485 DI)", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("rx", "RS-485 UART RX (SP3485 RO)", "uart_rx", 1, UART_RX_GPIOS),
            _pin_req("de", "RS-485 Direction (SP3485 DE+RE)", "digital_out", 2, ALL_GPIOS),
        ],
        [
            make_guide_row("⚡ Mains Terminals 11/12", "100–240VAC Panel Supply (ISOLATED)", "external", "Keep high-voltage power & relay output terminals completely segregated from RS-485 wiring!"),
            make_guide_row("SP3485 DI (TX)", "Pico GP0 (Pin 1)", "gpio", "UART0 TX to 3.3V RS-485 transceiver.", pin_role="tx"),
            make_guide_row("SP3485 RO (RX)", "Pico GP1 (Pin 2)", "gpio", "UART0 RX from 3.3V RS-485 transceiver.", pin_role="rx"),
            make_guide_row("SP3485 DE + RE", "Pico GP2 (Pin 4)", "gpio", "Half-duplex TX/RX direction control.", pin_role="de"),
            make_guide_row("Omron Term 13 (B+)", "SP3485 A (D+) + 120 Ω Terminator", "external", "Note Omron labels positive RS-485 as B(+) and negative as A(-)!"),
            make_guide_row("Omron Term 14 (A-)", "SP3485 B (D-) + 120 Ω Terminator", "external", "RS-485 inverting line; swap A/B if no response."),
        ],
        _cfg("°C", scale=0.1, offset=0.0, min_value=-200.0, max_value=1300.0, poll_interval_ms=2000),
        [
            _inline("inl_omr_sp", "SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout", "other", "SP3485 (3.3V)", "inline_series", "Native 3.3V RS-485 transceiver wired directly to Pico UART0.", catalog_id="passive_basic_sp3485", pin_role="tx"),
            _inline("inl_omr_term", "120 Ω 1/4W 1% Metal Film Resistor", "resistor", "120 Ω", "inline_series", "Differential RS-485 bus termination resistor across A & B.", catalog_id="passive_res_120_ohm", pin_role="tx"),
        ],
        doc_url="https://automation.omron.com/en/us/products/family/E5CC",
        elec_val="RS-485 Modbus RTU · PID",
    )

    # ---- 15. Allen-Bradley / Rockwell 24VDC PLC Discrete I/O & Sensor Tap (PC817) ----
    add_item(
        "allen_bradley_24vdc_plc_io",
        "Allen-Bradley / Rockwell 24VDC PLC Discrete I/O & Proximity Switch (PC817 Isolated)",
        "Allen-Bradley / Rockwell Automation",
        "AB-24VDC-PLC-OPTO",
        CAT_INDUSTRIAL,
        "digital_input",
        "Safely read 24VDC PNP (sourcing) or NPN (sinking) discrete signals from Allen-Bradley MicroLogix / CompactLogix / ControlLogix I/O cards, photoeyes (42EF/42JT), or inductive proximity switches (872C) on a Raspberry Pi Pico with full 5 kV galvanic isolation via a PC817 optocoupler!",
        "24VDC Field Signal (5 kV Isolated) → 3.3V Pico GPIO (PC817)",
        "⚡ 24VDC INDUSTRIAL ISOLATION: NEVER wire 24VDC PLC signals to a Pico GPIO! For 24V PNP (sourcing): wire 24V Signal → 2.2 kΩ (1/2W) resistor → PC817 Pin 1 (Anode), PC817 Pin 2 (Cathode) → 24V Field Common (0V). On the isolated Pico side, wire PC817 Pin 4 (Collector) → Pico GP16 (internal pull-up enabled) + 100 nF debounce cap, and PC817 Pin 3 (Emitter) → Pico GND (Pin 38). Zero ground loops!",
        "24V field LED current ≈ (24V - 1.2V) / 2.2 kΩ = 10.3 mA; active-low isolated logic into GP16.",
        "digital_in",
        [_pin_req("signal", "Isolated 24VDC Signal (PC817 Collector)", "digital_in", 16, ALL_GPIOS)],
        [
            make_guide_row("⚡ 24V Isolation", "Keep 24VDC Field Return Separate from Pico GND!", "external", "PC817 provides 5,000 Vrms galvanic isolation eliminating plant ground-loop surges."),
            make_guide_row("PC817 Pin 1 (Anode)", "24VDC PNP Signal via 2.2 kΩ (0.5W)", "external", "Limits optocoupler IR LED current safely to ~10 mA at 24VDC (dissipates ~0.24W — use 0.5W resistor!)."),
            make_guide_row("PC817 Pin 2 (Cathode)", "24VDC Field Supply Return (0V)", "external", "For NPN sinking sensors, tie Pin 1 via 2.2 kΩ to +24VDC and Pin 2 to the NPN output instead."),
            make_guide_row("PC817 Pin 4 (Collector)", "Pico GP16 (Pin 21) (+ 100 nF → GND)", "gpio", "Pico internal pull-up pulls HIGH when idle, LOW when 24V input is active.", pin_role="signal"),
            make_guide_row("PC817 Pin 3 (Emitter)", "Pico GND (Pin 38)", "ground", "Isolated Pico logic ground ONLY."),
        ],
        _cfg("state", min_value=0.0, max_value=1.0, poll_interval_ms=250),
        [
            _inline("inl_ab_opto", "PC817 1-Channel Optocoupler Isolator (DIP-4)", "other", "PC817", "inline_series", "5 kV galvanic isolator between 24VDC PLC cabinet and 3.3V Pico.", catalog_id="passive_basic_pc817", pin_role="signal"),
            _inline("inl_ab_r", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "inline_series", "24VDC LED current limiter (~10 mA; parallel two 4.7 kΩ 1/4W resistors for generous 0.5W rating).", catalog_id="passive_res_2_2k", pin_role="signal"),
            _inline("inl_ab_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Hardware EMI & contact-bounce filter on GP16 to Pico GND.", catalog_id="passive_cap_100nf", pin_role="signal"),
        ],
        doc_url="https://www.rockwellautomation.com/en-us/products/hardware/allen-bradley/sensors-and-switches.html",
        elec_val="24VDC PLC · 5 kV PC817",
    )

    # ---- 16. Industrial 0-10V / 0-5V Analog Control Output (MCP4725 + LM358) ----
    add_item(
        "industrial_0_10v_dac_output",
        "Industrial 0–10V / 0–5V Analog Setpoint Output (MCP4725 I2C DAC + LM358 Op-Amp)",
        "Microchip / TI / MCUHive",
        "IND-DAC-0-10V",
        CAT_INDUSTRIAL,
        "pwm_output",
        "Clean DC 0–10.0V (or 0–5.0V) precision 12-bit analog setpoint generator for controlling VFDs (variable frequency drives), proportional valves, MKS/Bronkhorst MFCs, SCR power controllers, and piezo drivers from Raspberry Pi Pico! Native `mcp4725` I2C DAC amplified 3.03× by a single-supply LM358 powered from 12–24VDC.",
        "3.3V Pico I2C (MCP4725) + 12–24VDC External Supply (LM358 Op-Amp)",
        "Wire MCP4725 VCC→3V3 (Pin 36), GND→GND (Pin 38), SDA→GP4, SCL→GP5 (0x60). Feed MCP4725 VOUT (0–3.30V) into LM358 Pin 3 (+IN). Power LM358 Pin 8 from +12V–24VDC (minimum 12V for full 10.0V swing!) and Pin 4 to shared GND. Set non-inverting gain G = 1 + (20 kΩ / 10 kΩ) = 3.00× (20 kΩ Pin 1→Pin 2, 10 kΩ Pin 2→GND) so 0–100% setpoint outputs 0.00V–9.90V! (Or use GP8403 integrated 0–10V I2C DAC module!)",
        "V_out = V_dac × (1 + Rf/Rg): 0–3.3V × 3.03 = 0–10.0V (use 10 kΩ/20 kΩ for 0–10V, or 10 kΩ/5.1 kΩ for 0–5V).",
        "mcp4725",
        [
            _pin_req("sda", "I2C SDA (MCP4725 0x60)", "i2c_sda", 4, I2C_SDA_GPIOS),
            _pin_req("scl", "I2C SCL (MCP4725 0x60)", "i2c_scl", 5, I2C_SCL_GPIOS),
        ],
        [
            make_guide_row("MCP4725 VCC/GND", "Pico 3V3 (Pin 36) / GND (Pin 38)", "power", "3.3V DAC reference (0–3.30V 12-bit output)."),
            make_guide_row("MCP4725 SDA", "Pico GP4 (Pin 6)", "gpio", "I2C0 data (0x60).", pin_role="sda"),
            make_guide_row("MCP4725 SCL", "Pico GP5 (Pin 7)", "gpio", "I2C0 clock.", pin_role="scl"),
            make_guide_row("LM358 Pin 8 (+V)", "External +12V to +24VDC Supply", "external", "Must be ≥12VDC so LM358 output reaches full 10.0V cleanly!"),
            make_guide_row("LM358 Pin 1 (0–10V)", "Target VFD / Valve / MFC Setpoint (+)", "external", "0–10V buffered output via 100 Ω short-circuit protection resistor (Pin 2 feedback: 20 kΩ→Pin 1, 10 kΩ→GND)."),
        ],
        _cfg("%", scale=1.0, offset=0.0, min_value=0.0, max_value=100.0, poll_interval_ms=1000),
        [
            _inline("inl_dac_op", "LM358 Dual Single-Supply Op-Amp (3V–32V, DIP-8)", "other", "LM358", "inline_series", "Non-inverting 3× gain stage converting 0–3.3V MCP4725 output to 0–10V industrial setpoint.", catalog_id="passive_basic_lm358_opamp", pin_role="sda"),
            _inline("inl_dac_rf", "22 kΩ 1/4W 1% Metal Film Resistor", "resistor", "22 kΩ", "voltage_divider", "Op-amp feedback resistor Rf (Pin 1 → Pin 2) — pairs with 10 kΩ Rg for 3.2× headroom.", catalog_id="passive_res_22k", pin_role="sda"),
            _inline("inl_dac_rg", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", "Op-amp gain resistor Rg (Pin 2 → GND).", catalog_id="passive_res_10k", pin_role="sda"),
        ],
        i2c_addrs=["0x60", "0x61"],
        buy_url="https://www.adafruit.com/product/935",
        vendor="Adafruit",
        elec_val="I2C 0x60 · 0–10V / 0–5V",
    )

    # ---- 17. Industrial / Lab RS-232 DB9 Serial Instrument Bridge (MAX3232) ----
    add_item(
        "industrial_rs232_db9_max3232",
        "Universal Industrial / Lab RS-232 DB9 Instrument Bridge (MAX3232 3.3V — SCPI / ASCII)",
        "Texas Instruments / SparkFun",
        "RS232-DB9-MAX3232",
        CAT_INDUSTRIAL,
        "analog_sensor",
        "Connect almost any legacy chemical-plant analyzer, laboratory balance, vacuum gauge controller, pump, or SCPI test instrument (DB9 RS-232) directly to Raspberry Pi Pico UART using a native 3.3V MAX3232 charge-pump transceiver and MCUHive 0.8.0-mpy `uart_scpi_ascii` driver!",
        "3.3V Logic (Pico 3V3 Pin 36 — Translates ±12V RS-232 Safely)",
        "⚡ RS-232 VOLTAGE SAFETY: NEVER wire DB9 Pin 2/3 (±12V RS-232) straight to Pico UART — it will immediately destroy the RP2040! Use a 3.3V MAX3232 (NOT 5V-only MAX232!). Wire MAX3232 VCC→3V3 (Pin 36), GND→GND (Pin 38), TXD/T1IN→GP0 (Pico UART0 TX), RXD/R1OUT→GP1 (Pico UART0 RX). Connect DB9 Pin 2 (RxD), Pin 3 (TxD), Pin 5 (GND) — use null-modem swap on Pins 2/3 if DCE vs DTE!",
        "Native `uart_scpi_ascii` UART query/parser (9600/19200/38400/115200 8N1) parses numeric lab/SCPI responses.",
        "uart_scpi_ascii",
        [
            _pin_req("tx", "Pico UART TX → MAX3232 T1IN", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("rx", "Pico UART RX ← MAX3232 R1OUT", "uart_rx", 1, UART_RX_GPIOS),
        ],
        [
            make_guide_row("MAX3232 VCC", "Pico 3V3 (Pin 36)", "power", "Use true 3.3V MAX3232 (3.0–5.5V) — never a 5V-only MAX232!"),
            make_guide_row("MAX3232 GND", "Pico GND (Pin 38) & DB9 Pin 5", "ground", "Common signal ground."),
            make_guide_row("MAX3232 T1IN", "Pico GP0 (Pin 1)", "gpio", "Pico UART0 TX → drives DB9 RS-232 output (±9V).", pin_role="tx"),
            make_guide_row("MAX3232 R1OUT", "Pico GP1 (Pin 2)", "gpio", "Pico UART0 RX ← receives ±12V DB9 input safely at 3.3V.", pin_role="rx"),
            make_guide_row("DB9 Pins 2 / 3 / 5", "Target Instrument RS-232 Port", "external", "Pin 2=RxD, Pin 3=TxD, Pin 5=GND (swap 2 & 3 if using straight vs null-modem cable)."),
        ],
        _cfg("value", scale=1.0, offset=0.0, min_value=-10000.0, max_value=10000.0, poll_interval_ms=1000),
        [
            _inline("inl_r232_ic", "MAX3232 3.3V RS-232 to TTL Serial Transceiver Module", "other", "MAX3232 (3.3V)", "inline_series", "True 3.3V-compatible ±15kV ESD-protected RS-232 transceiver.", catalog_id="passive_basic_max3232", pin_role="tx"),
            _inline("inl_r232_db9", "DB9 Male/Female Screw-Terminal Breakout Board", "other", "DB9 Breakout", "inline_series", "Standard 9-pin D-Sub serial connector breakout.", catalog_id="passive_basic_db9_breakout", pin_role="rx"),
        ],
        buy_url="https://www.sparkfun.com/products/11189",
        vendor="SparkFun",
        elec_val="DB9 · RS-232 ±12V ↔ 3.3V",
    )

    # ---- 18. Industrial M12 4-Pin A-Coded 24VDC Sensor (IO-Link SIO Mode) ----
    add_item(
        "industrial_m12_iolink_sio_sensor",
        "Industrial M12 4-Pin A-Coded 24VDC Sensor (IO-Link SIO Mode — ifm / SICK / Omron / Balluff)",
        "ifm / SICK / Omron / Balluff",
        "M12-4PIN-SIO-24V",
        CAT_INDUSTRIAL,
        "digital_input",
        "Universal IEC 61076-2-101 M12 4-pin A-coded industrial sensor blueprint (inductive, capacitive, photoelectric, ultrasonic, flow switch, level switch, or IO-Link device running in standard 24VDC SIO switching mode). Color-coded Brown/White/Blue/Black pinout with 5 kV PC817 isolation!",
        "24VDC External Sensor Supply (M12 Pins 1/3) → 5 kV PC817 → Pico GP16",
        "⚡ 24VDC M12 SAFETY: Wire M12 Pin 1 (Brown, L+) → +24VDC, M12 Pin 3 (Blue, L-) → 24V 0V. NEVER wire Pin 4 (Black, Q/C) directly to Pico! Feed Pin 4 (Black) → 2.2 kΩ (0.5W) → PC817 Pin 1 (Anode), PC817 Pin 2 (Cathode) → 24V 0V. On Pico side: PC817 Pin 4 (Collector) → Pico GP16 (+ 100 nF→GND), PC817 Pin 3 (Emitter) → Pico GND (Pin 38).",
        "Standard IEC M12-4A color code: 1=Brown (+24V), 2=White (Aux), 3=Blue (0V), 4=Black (SIO Output Q/C).",
        "digital_in",
        [_pin_req("sio", "M12 Pin 4 (Black Q/C) via PC817", "digital_in", 16, ALL_GPIOS)],
        [
            make_guide_row("M12 Pin 1 (Brown)", "External +24VDC Supply (L+)", "external", "Standard IEC industrial +24VDC sensor power."),
            make_guide_row("M12 Pin 3 (Blue)", "External 24VDC Supply Return (L-)", "external", "Standard IEC 0V return (kept isolated from Pico GND!)."),
            make_guide_row("M12 Pin 4 (Black Q/C)", "PC817 Pin 1 (Anode) via 2.2 kΩ (0.5W)", "external", "24VDC PNP SIO switching output — PC817 Pin 2 ties to M12 Pin 3 (Blue 0V)."),
            make_guide_row("M12 Pin 2 (White)", "Optional Aux / NC / Complementary Output", "optional", "Second switching channel or analog output on 4-pin sensors."),
            make_guide_row("PC817 Pin 4 (Collector)", "Pico GP16 (Pin 21) (+ 100 nF → GND)", "gpio", "Isolated 3.3V logic into Pico (internal pull-up enabled).", pin_role="sio"),
            make_guide_row("PC817 Pin 3 (Emitter)", "Pico GND (Pin 38)", "ground", "Isolated Pico logic ground."),
        ],
        _cfg("state", min_value=0.0, max_value=1.0, poll_interval_ms=250),
        [
            _inline("inl_m12_brk", "M12 4-Pin A-Coded Field Breakout / Pigtail", "other", "M12 4-Pin", "inline_series", "Standard 4-pin A-coded M12 cable/breakout.", catalog_id="passive_basic_m12_4pin_breakout", pin_role="sio"),
            _inline("inl_m12_opto", "PC817 1-Channel Optocoupler Isolator (DIP-4)", "other", "PC817", "inline_series", "5 kV isolation between 24V industrial sensor and 3.3V Pico.", catalog_id="passive_basic_pc817", pin_role="sio"),
            _inline("inl_m12_r", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "inline_series", "Limits 24VDC sensor output into PC817 LED to ~10 mA.", catalog_id="passive_res_2_2k", pin_role="sio"),
            _inline("inl_m12_c", "100 nF (0.1 µF) 50V X7R Ceramic Capacitor", "capacitor", "100 nF", "decoupling", "Filters plant EMI on Pico GP16.", catalog_id="passive_cap_100nf", pin_role="sio"),
        ],
        elec_val="M12 4-Pin A-Coded · 24VDC",
    )

    # =========================================================================
    # SCIENTIFIC DETECTORS, LASERS, INTERFEROMETERS & PHOTONICS (8 FLAGSHIPS)
    # =========================================================================

    # ---- 19. Thorlabs / Hamamatsu Si & Ge Photodiode Detector (BNC + TIA) ----
    add_item(
        "thorlabs_si_ge_photodiode_tia",
        "Thorlabs / Hamamatsu Si & Ge Photodiode Optical Detector (DET10A / DET36A / FDG03 — BNC + TIA)",
        "Thorlabs / Hamamatsu",
        "THORLABS-DET-SI-GE",
        CAT_SCIENTIFIC,
        "analog_sensor",
        "Precision Silicon (200–1100 nm) or Germanium / InGaAs (800–1800 nm) optical photodiode detector (bare TO-can FDS100/FDG03 or Thorlabs DET-series biased BNC module). Interfaced cleanly to Raspberry Pi Pico ADC via a Transimpedance Amplifier (TIA) for linear photocurrent-to-voltage conversion (Vout = I_photo × Rf) or a terminated BNC load resistor with 3.3V clamp!",
        "3.3V–5V TIA Op-Amp (or Biased DET BNC Output clamped to ≤3.3V)",
        "⚡ DETECTOR SATURATION & BIAS SAFETY: Thorlabs biased DET detectors (12V internal battery) can output up to 10V into high-Z! ALWAYS terminate DET BNC outputs with a 50 Ω–10 kΩ load resistor + 3.3V Zener clamp (or 22 kΩ/10 kΩ divider for 0–10V) before Pico GP26! For bare Si/Ge photodiodes (photovoltaic zero-bias mode for lowest dark current — critical for Germanium!), connect Anode→AGND and Cathode→Op-Amp Inverting Input (-) with feedback Rf (10 kΩ–1 MΩ) + Cf (10–100 pF) to Output → Pico GP26 (Pin 31)!",
        "V_out = I_photo × R_f (e.g., 10 µA × 100 kΩ = 1.00V); Optical Power (W) = I_photo / Responsivity(A/W).",
        "adc_generic",
        [_pin_req("vout", "Photodiode TIA / BNC Output (0–3.3V)", "adc", 26, ADC_GPIOS)],
        [
            make_guide_row("BNC Center (Signal)", "TIA Op-Amp (-) or Terminated Load → GP26", "gpio", "Zero-bias photovoltaic TIA eliminates Ge dark-current drift; biased DET BNC uses 1 kΩ–10 kΩ load + 3.3V Zener.", pin_role="vout"),
            make_guide_row("BNC Shield (Return)", "Pico AGND (Pin 33) + TIA Non-Inverting (+)", "ground", "Coaxial shield connects strictly to low-noise analog ground (AGND)."),
            make_guide_row("Feedback Rf / Cf", "100 kΩ + 100 pF Across TIA (-) & Out", "external", "Sets transimpedance gain (V/A) and prevents op-amp oscillation against large Ge photodiode junction capacitance!"),
            make_guide_row("3.3V Zener Clamp", "Across Pico GP26 & AGND", "external", "Protects RP2040 ADC if laser beam saturates a 10V-biased DET detector."),
        ],
        _cfg("mW", scale=1.0, offset=0.0, min_value=0.0, max_value=100.0, poll_interval_ms=250),
        [
            _inline("inl_pd_bnc", "BNC Female Coaxial Terminal Breakout Adapter", "other", "BNC Breakout", "inline_series", "Shielded coaxial breakout for Thorlabs DET / SM1 photodiode housings.", catalog_id="passive_basic_bnc_breakout", pin_role="vout"),
            _inline("inl_pd_tia", "LM358 / Low-Noise TIA Op-Amp Stage", "other", "TIA Op-Amp", "inline_series", "Transimpedance amplifier converting nanoamp–milliamp Si/Ge photocurrent linearly into 0–3.3V.", catalog_id="passive_basic_lm358_opamp", pin_role="vout"),
            _inline("inl_pd_rf", "100 kΩ 1/4W 1% Metal Film Resistor", "resistor", "100 kΩ", "inline_series", "TIA feedback gain resistor Rf (100 kV/A; adjust 1 kΩ–10 MΩ for optical power range).", catalog_id="passive_res_100k", pin_role="vout"),
            _inline("inl_pd_cf", "100 pF 50V C0G Capacitor", "capacitor", "100 pF", "decoupling", "TIA phase-compensation capacitor Cf parallel to Rf (critical for high-capacitance Ge photodiodes).", catalog_id="passive_cap_100pf", pin_role="vout"),
            zener_3v3("vout"),
        ],
        form_factor="appliance",
        doc_url="https://www.thorlabs.com/navigation.cfm?guide_id=2411",
        elec_val="BNC · Si/Ge · TIA",
    )

    # ---- 20. Hamamatsu Photomultiplier Tube (PMT) Detector (SHV HV Safety + BNC Anode) ----
    add_item(
        "hamamatsu_pmt_detector_hv",
        "Hamamatsu Photomultiplier Tube (PMT — R928 / H10721 / SHV High-Voltage + BNC Anode)",
        "Hamamatsu / Electron Tubes",
        "PMT-HAMAMATSU-HV",
        CAT_SCIENTIFIC,
        "analog_sensor",
        "Single-photon & ultra-low-light Photomultiplier Tube (PMT) with negative high-voltage SHV bias (-500V to -2000VDC) and ground-referenced BNC anode output! Safely logs photon count rate (CPS/CPM via discriminator → Pico `pulse_counter`) or average photocurrent (via protected BNC TIA → Pico ADC) while maintaining an absolute safety barrier against the SHV high-voltage supply.",
        "⚡ -500V to -2000V SHV External HV Supply (NEVER Pico!) + 3.3V Pico Signal Readout",
        "⚡ LETHAL HIGH-VOLTAGE & AMBIENT-LIGHT SAFETY: 1) NEVER connect or probe the SHV High-Voltage (-500V to -2000V) cable near a Pico! 2) NEVER power on a PMT exposed to room light — photocathode will be permanently destroyed in milliseconds! 3) Tap ONLY the ground-referenced BNC Anode output (negative-going current pulses into 50 Ω / TIA, or NIM/TTL photon-counting discriminator output via 2.2 kΩ + 3.3 kΩ divider) into Pico GP14 (`pulse_counter`) or GP26 (`adc`).",
        "Photon Count Rate (CPS) via discriminator → GP14 `pulse_counter`, OR DC Anode current via TIA → GP26.",
        "pulse_counter",
        [_pin_req("pulse", "Discriminator TTL Pulse (via 2.2k/3.3k Divider)", "pulse_counter", 14, ALL_GPIOS)],
        [
            make_guide_row("⚡ SHV High Voltage", "External -500V to -2000V HV PSU ONLY!", "external", "DANGER — LETHAL VOLTAGE! Keep SHV coax 100% isolated from microcontroller circuitry; ramp HV slowly in total darkness!"),
            make_guide_row("BNC Anode Signal", "External Preamp / Fast Discriminator Input", "external", "Negative-going ns current pulses (50 Ω terminated) into photon-counting discriminator or TIA."),
            make_guide_row("Discriminator TTL Out", "Pico GP14 (Pin 19) via 2.2 kΩ / 3.3 kΩ", "gpio", "5V NIM/TTL photon pulses divided safely to 3.0V for native RP2040 `pulse_counter` (CPS/CPM).", pin_role="pulse"),
            make_guide_row("BNC Shield / Chassis", "Pico GND (Pin 38) + Optical Table Ground", "ground", "Single-point shielded signal ground."),
        ],
        _cfg("cps", scale=1.0, offset=0.0, min_value=0.0, max_value=1000000.0, poll_interval_ms=1000),
        [
            _inline("inl_pmt_bnc", "BNC Female Coaxial Terminal Breakout Adapter", "other", "BNC Breakout", "inline_series", "Shielded BNC tap for photon-counter discriminator TTL output.", catalog_id="passive_basic_bnc_breakout", pin_role="pulse"),
            _inline("inl_pmt_rtop", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper 5V→3.0V protection divider resistor on TTL discriminator output.", catalog_id="passive_res_2_2k", pin_role="pulse"),
            _inline("inl_pmt_rbot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower divider resistor to Pico GND.", catalog_id="passive_res_3_3k", pin_role="pulse"),
        ],
        doc_url="https://www.hamamatsu.com/us/en/product/optical-sensors/pmt.html",
        elec_val="⚡ SHV HV Barrier · BNC TTL",
    )

    # ---- 21. ORTEC / Canberra HPGe Germanium & Si(Li) Nuclear Detector (NIM SCA Tap) ----
    add_item(
        "ortec_canberra_hpge_detector",
        "ORTEC / Canberra HPGe Germanium & Si(Li) Detector (SHV HV Safety + NIM SCA Pulse Counter)",
        "ORTEC / Mirion Canberra",
        "HPGE-NIM-SCA",
        CAT_SCIENTIFIC,
        "analog_sensor",
        "High-Purity Germanium (HPGe) or Lithium-Drifted Silicon Si(Li) gamma/X-ray spectroscopy detector with cryostat LN₂/mechanical cooler and ±2000V–5000V SHV bias! Interface cleanly to Raspberry Pi Pico by tapping the downstream NIM Single-Channel Analyzer (SCA) or ratemeter TTL/5V BNC pulse output into native `pulse_counter` for automated CPM/CPS radiation & spectroscopy rate logging, plus LN₂ dewar temperature monitoring via companion RTD!",
        "⚡ ±2000–5000V SHV Cryostat Bias (ISOLATED!) + 5V→3.0V NIM SCA TTL → Pico GP14",
        "⚡ CRITICAL HPGe HV & CRYOSTAT SAFETY: 1) NEVER touch or interrupt the SHV Bias cable (up to ±5,000VDC) — always use the built-in HV shutdown interlock so bias trips OFF automatically if the LN₂ cryostat warms up! 2) NEVER connect the charge-sensitive preamplifier output directly to a Pico; connect ONLY downstream of the NIM Shaping Amplifier + Single-Channel Analyzer (SCA) 5V TTL BNC output through a 2.2 kΩ + 3.3 kΩ divider into Pico GP14 (`pulse_counter`)!",
        "Native `pulse_counter` on GP14 counts SCA gamma/X-ray events per second (CPS) & per minute (CPM = CPS × 60).",
        "pulse_counter",
        [_pin_req("sca", "NIM SCA TTL Pulse Out (via 2.2k/3.3k)", "pulse_counter", 14, ALL_GPIOS)],
        [
            make_guide_row("⚡ SHV HV Bias (±5kV)", "NIM HV Bias Supply w/ Cryostat Interlock!", "external", "LETHAL VOLTAGE! Never connect to Pico; always engage LN₂ warm-up HV inhibit interlock before applying bias!"),
            make_guide_row("Preamp + Shaping Amp", "Standard NIM Spectroscopy Chain", "external", "Charge preamp → Gaussian shaping amp → Single-Channel Analyzer (SCA) sets energy ROI window."),
            make_guide_row("NIM SCA TTL Out (BNC)", "Pico GP14 (Pin 19) via 2.2 kΩ / 3.3 kΩ", "gpio", "5V positive SCA logic pulses cleanly scaled to 3.0V for RP2040 `pulse_counter`.", pin_role="sca"),
            make_guide_row("BNC Shield", "Pico GND (Pin 38) + NIM Bin Ground", "ground", "Shared signal reference ground."),
        ],
        _cfg("cps", scale=1.0, offset=0.0, min_value=0.0, max_value=500000.0, poll_interval_ms=1000),
        [
            _inline("inl_ge_bnc", "BNC Female Coaxial Terminal Breakout Adapter", "other", "BNC Breakout", "inline_series", "Connects NIM SCA BNC output to voltage divider.", catalog_id="passive_basic_bnc_breakout", pin_role="sca"),
            _inline("inl_ge_rtop", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper 5V→3.0V protection divider resistor on NIM SCA TTL output.", catalog_id="passive_res_2_2k", pin_role="sca"),
            _inline("inl_ge_rbot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower divider resistor to Pico GND.", catalog_id="passive_res_3_3k", pin_role="sca"),
        ],
        doc_url="https://www.ortec-online.com/products/radiation-detectors/germanium-hpge-radiation-detectors",
        elec_val="⚡ SHV ±5kV Barrier · NIM SCA",
    )

    # ---- 22. Thorlabs / Newport Laser Diode & TEC Cavity Controller (DB9 + Interlock) ----
    add_item(
        "thorlabs_laser_diode_tec_cavity",
        "Thorlabs / Newport Laser Diode & TEC Optical Cavity Controller (DB9 Remote Modulation & Shutter)",
        "Thorlabs / Newport / ILX Lightwave",
        "LASER-CAVITY-TEC-DB9",
        CAT_SCIENTIFIC,
        "pwm_output",
        "Automate an optical laser cavity, diode laser driver (Thorlabs LDC205C/LDC4005, Newport 505B, ILX Lightwave), or motorized beam shutter from Raspberry Pi Pico! Supports 5 kV opto-isolated beam shutter / enable trigger, MCP4725 0–10V analog current/power modulation, and photodiode cavity power readback — while strictly preserving the hardware key-switch and door safety interlock loop!",
        "3.3V Pico Logic → 5 kV PC817 Shutter/Enable + Optional MCP4725 Analog Mod",
        "⚡ CLASS 3B / CLASS 4 LASER SAFETY: Wear wavelength-matched OD-rated laser safety eyewear! NEVER bypass the hardware key-switch, emergency E-Stop, or lab door safety interlock — wire the Pico PC817 / relay strictly IN SERIES with the hardware interlock (so Pico can only add an extra safety cutoff or actuate an electromechanical beam shutter, NEVER override a tripped lab interlock!). Wire PC817 Pin 1→GP14 via 220 Ω, Pin 2→GND, Pins 4/3→Controller Remote Enable / Shutter terminal.",
        "5 kV isolated PC817 controls Laser Enable/Beam Shutter; optional MCP4725+LM358 provides 0–5V/0–10V analog current modulation.",
        "digital_out",
        [_pin_req("shutter", "Isolated Beam Shutter / Enable (PC817)", "digital_out", 14, ALL_GPIOS)],
        [
            make_guide_row("⚡ Laser Safety Interlock", "Keep Hardwired Key-Switch & Door Loop IN SERIES!", "external", "CLASS 3B/4 EYE HAZARD! Never defeat hardware safety interlocks; use mechanical beam dump/shutter for remote blanking."),
            make_guide_row("PC817 Pin 1 (Anode)", "Pico GP14 (Pin 19) via 220 Ω", "gpio", "Drives isolated optocoupler LED (~9 mA) for beam shutter or remote enable.", pin_role="shutter"),
            make_guide_row("PC817 Pin 2 (Cathode)", "Pico GND (Pin 38)", "ground", "Isolated Pico ground — NEVER share with floating laser diode anode/cathode!"),
            make_guide_row("PC817 Pins 4 / 3", "Controller DB9 Remote Enable / Shutter", "external", "5 kV isolated dry-contact control into Thorlabs/Newport controller."),
            make_guide_row("BNC Mod In / Mon Out", "Optional MCP4725 DAC + Photodiode GP26", "optional", "Add analog power modulation (0–5V/0–10V) and cavity power-meter feedback via Option selector!"),
        ],
        _cfg("state", min_value=0.0, max_value=1.0, poll_interval_ms=500),
        [
            _inline("inl_las_opto", "PC817 1-Channel Optocoupler Isolator (DIP-4)", "other", "PC817", "inline_series", "5 kV galvanic isolation between Pico and laser/TEC controller ground.", catalog_id="passive_basic_pc817", pin_role="shutter"),
            _inline("inl_las_r", "220 Ω 1/4W 1% Metal Film Resistor", "resistor", "220 Ω", "inline_series", "Limits PC817 LED drive current from Pico GP14.", catalog_id="passive_res_220_ohm", pin_role="shutter"),
            _inline("inl_las_db9", "DB9 Male/Female Screw-Terminal Breakout Board", "other", "DB9 Breakout", "inline_series", "Clean access to Thorlabs/Newport DB9 laser/TEC control header.", catalog_id="passive_basic_db9_breakout", pin_role="shutter"),
        ],
        form_factor="appliance",
        doc_url="https://www.thorlabs.com/navigation.cfm?guide_id=2000",
        elec_val="⚡ Laser Safety · DB9 · PC817",
    )

    # ---- 23. Zygo / Renishaw / Keysight Laser Interferometer Quadrature Output (RS-422) ----
    add_item(
        "zygo_interferometer_quadrature",
        "Zygo / Renishaw / Keysight Laser Interferometer Quadrature Output (RS-422 A/B → Pico PIO)",
        "Zygo / Renishaw / Keysight",
        "ZYGO-QUAD-RS422",
        CAT_SCIENTIFIC,
        "analog_sensor",
        "Sub-micron / nanometer displacement readout from Zygo ZMI, Renishaw RLE, or Keysight/Agilent heterodyne laser interferometer quadrature A/B differential RS-422 outputs! Converts differential A+/A- and B+/B- pairs via an AM26LS32 receiver (+ 120 Ω termination + 5V→3.0V divider) directly into Raspberry Pi Pico native `quadrature_pio` step counting on GP14 & GP15!",
        "5V AM26LS32 RS-422 Receiver (VBUS) + 2.2k/3.3k Divider → Pico GP14/GP15",
        "Connect Interferometer RS-422 differential pairs A+/A- (w/ 120 Ω across pair) to AM26LS32 Ch1 (Pins 1/2) and B+/B- (w/ 120 Ω across pair) to AM26LS32 Ch2 (Pins 6/7). Power AM26LS32 Pin 16 from 5V VBUS (Pin 40), Pin 8 & Pin 12 (/G) to GND, Pin 4 (G) to 5V. Scale AM26LS32 5V outputs (Pin 3 = A, Pin 5 = B) through two 2.2 kΩ + 3.3 kΩ dividers into Pico GP14 (`quadrature_a`) and GP15 (`quadrature_b`)! Multiply counts by λ/4 (e.g., 158.2 nm for HeNe 632.8 nm single-pass) in Scale!",
        "Native `quadrature_pio` A/B decoder counts signed ±quadrature edges; Displacement(µm) = counts × scale (e.g. 0.1582 µm/count).",
        "quadrature_pio",
        [
            _pin_req("quad_a", "Quadrature Ch A (AM26LS32 Out A via 2.2k/3.3k)", "quadrature_a", 14, ALL_GPIOS),
            _pin_req("quad_b", "Quadrature Ch B (AM26LS32 Out B via 2.2k/3.3k)", "quadrature_b", 15, ALL_GPIOS),
        ],
        [
            make_guide_row("RS-422 A+ / A-", "AM26LS32 Pins 1 & 2 (+ 120 Ω Across Pair)", "external", "Differential RS-422 quadrature Channel A from Zygo/Renishaw/Keysight AQB output."),
            make_guide_row("RS-422 B+ / B-", "AM26LS32 Pins 6 & 7 (+ 120 Ω Across Pair)", "external", "Differential RS-422 quadrature Channel B (90° phase shifted)."),
            make_guide_row("AM26LS32 Out A (Pin 3)", "Pico GP14 (Pin 19) via 2.2 kΩ / 3.3 kΩ", "gpio", "5V→3.0V scaled quadrature Channel A into RP2040/RP2350 quadrature counter.", pin_role="quad_a"),
            make_guide_row("AM26LS32 Out B (Pin 5)", "Pico GP15 (Pin 20) via 2.2 kΩ / 3.3 kΩ", "gpio", "5V→3.0V scaled quadrature Channel B (must be GP_A + 1 for hardware PIO mode!).", pin_role="quad_b"),
            make_guide_row("AM26LS32 VCC / GND", "Pico VBUS 5V (Pin 40) / GND (Pin 38)", "power", "5V transceiver power; tie Pin 4 (G)→5V and Pin 12 (/G)→GND to enable all 4 receivers."),
            make_guide_row("RS-422 Z+ / Z- (Index)", "Optional AM26LS32 Ch3 → GP16 (Home)", "optional", "Optional reference index / zero-marker channel."),
        ],
        _cfg("counts", scale=1.0, offset=0.0, min_value=-1000000.0, max_value=1000000.0, poll_interval_ms=250),
        [
            _inline("inl_zyg_rx", "AM26LS32 Quad Differential RS-422 Line Receiver (DIP-16)", "other", "AM26LS32", "inline_series", "Converts differential RS-422 A+/A- and B+/B- interferometer outputs to clean single-ended logic.", catalog_id="passive_basic_am26ls32", pin_role="quad_a"),
            _inline("inl_zyg_term", "120 Ω 1/4W 1% Metal Film Resistor", "resistor", "120 Ω", "inline_series", "RS-422 differential impedance termination across A+/A- and B+/B- (qty 2).", catalog_id="passive_res_120_ohm", pin_role="quad_a", quantity=2),
            _inline("inl_zyg_rtop", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper 5V→3.0V divider resistors on A & B outputs (qty 2).", catalog_id="passive_res_2_2k", pin_role="quad_a", quantity=2),
            _inline("inl_zyg_rbot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower 5V→3.0V divider resistors to GND on A & B (qty 2).", catalog_id="passive_res_3_3k", pin_role="quad_b", quantity=2),
        ],
        sec_unit="cnt/s",
        doc_url="https://www.zygo.com/products/metrology-systems/laser-interferometers",
        elec_val="RS-422 A/B · AM26LS32 · PIO",
    )

    # ---- 24. Thorlabs / PI / Newport Piezo Nanopositioning Stage (0-10V BNC) ----
    add_item(
        "thorlabs_pi_piezo_stage_0_10v",
        "Thorlabs / PI / Newport Piezo Nanopositioning Stage Controller (0–10V BNC Analog Mod)",
        "Thorlabs / Physik Instrumente",
        "PIEZO-STAGE-0-10V",
        CAT_SCIENTIFIC,
        "pwm_output",
        "Precision nanometer-resolution open/closed-loop piezo actuator control (Thorlabs KPZ101 / MDT693B, PI E-665, Newport NPC3SG) using the standard 0–10VDC BNC external modulation input driven from a Pico `mcp4725` 12-bit I2C DAC + low-noise LM358 3× amplifier stage!",
        "3.3V Pico I2C (MCP4725) + 12–15VDC Low-Noise Supply (LM358 → 0–10V BNC)",
        "⚡ PIEZO HIGH-VOLTAGE CAUTION: Drive ONLY the controller's low-voltage 0–10V BNC External Modulation input — NEVER connect to the 75V–150V piezo stack output! Wire MCP4725 (SDA→GP4, SCL→GP5, 3V3, GND) → LM358 non-inverting 3.0× stage (powered from clean linear +12V–15VDC) → 100 Ω + 100 nF RC low-pass filter → BNC External Control In.",
        "Native `mcp4725` 12-bit DAC (0–4095) × 3.03× LM358 = 0.00–10.00V (2.44 mV/step = ~5 nm step on a 20 µm piezo stage!).",
        "mcp4725",
        [
            _pin_req("sda", "I2C SDA (MCP4725 0x60)", "i2c_sda", 4, I2C_SDA_GPIOS),
            _pin_req("scl", "I2C SCL (MCP4725 0x60)", "i2c_scl", 5, I2C_SCL_GPIOS),
        ],
        [
            make_guide_row("MCP4725 SDA/SCL", "Pico GP4 (Pin 6) / GP5 (Pin 7)", "gpio", "12-bit I2C DAC setpoint control (0x60).", pin_role="sda"),
            make_guide_row("MCP4725 SCL", "Pico GP5 (Pin 7)", "gpio", "I2C0 clock.", pin_role="scl"),
            make_guide_row("LM358 +V Supply", "Clean Linear +12V–15VDC PSU", "external", "Linear PSU minimizes piezo nanometer jitter vs noisy buck converters."),
            make_guide_row("BNC Ext Mod In", "LM358 Pin 1 (0–10V) + Shield→AGND", "external", "Connect ONLY to 0–10V modulation BNC — NEVER to 75V/150V HV piezo output!"),
        ],
        _cfg("%", scale=1.0, offset=0.0, min_value=0.0, max_value=100.0, poll_interval_ms=500),
        [
            _inline("inl_pz_op", "LM358 Dual Single-Supply Op-Amp (3V–32V, DIP-8)", "other", "LM358", "inline_series", "Amplifies 0–3.3V MCP4725 cleanly to 0–10V BNC external modulation.", catalog_id="passive_basic_lm358_opamp", pin_role="sda"),
            _inline("inl_pz_bnc", "BNC Female Coaxial Terminal Breakout Adapter", "other", "BNC Breakout", "inline_series", "Shielded coaxial link to piezo controller Ext Mod BNC.", catalog_id="passive_basic_bnc_breakout", pin_role="sda"),
            _inline("inl_pz_rf", "22 kΩ 1/4W 1% Metal Film Resistor", "resistor", "22 kΩ", "voltage_divider", "LM358 feedback resistor Rf.", catalog_id="passive_res_22k", pin_role="sda"),
            _inline("inl_pz_rg", "10 kΩ 1/4W 1% Metal Film Resistor", "resistor", "10 kΩ", "voltage_divider", "LM358 gain resistor Rg.", catalog_id="passive_res_10k", pin_role="sda"),
        ],
        i2c_addrs=["0x60", "0x61"],
        doc_url="https://www.thorlabs.com/navigation.cfm?guide_id=2074",
        elec_val="BNC · 0–10V · Piezo DAC",
    )

    # ---- 25. Fisher Scientific / Thermo Orion / Mettler Benchtop Lab Meter (RS-232) ----
    add_item(
        "fisher_thermo_orion_lab_serial",
        "Fisher Scientific / Thermo Orion / Mettler Benchtop Meter (pH / Conductivity / Balance — DB9 RS-232)",
        "Fisher Scientific / Thermo Orion",
        "FISHER-ORION-RS232",
        CAT_SCIENTIFIC,
        "analog_sensor",
        "Log real-time pH, mV, dissolved oxygen, conductivity, or analytical balance readings directly from Fisher Scientific Accumet, Thermo Orion Star A-Series, or Mettler Toledo benchtop instruments via their rear DB9/RJ11 RS-232 data port using a 3.3V MAX3232 bridge and native `uart_scpi_ascii` driver!",
        "3.3V Pico UART0 ↔ MAX3232 (±12V RS-232) ↔ Benchtop Instrument DB9",
        "Set instrument serial menu to 9600 8N1 (Continuous or Poll mode). Connect MAX3232 VCC→3V3 (Pin 36), GND→GND (Pin 38), T1IN→GP0 (Pico TX), R1OUT→GP1 (Pico RX). Wire MAX3232 DB9 to instrument RS-232 port (use null-modem adapter if Pin 2/3 are straight-through).",
        "Native `uart_scpi_ascii` parses floating-point measurements from Orion/Accumet/Mettler ASCII serial frames.",
        "uart_scpi_ascii",
        [
            _pin_req("tx", "Pico UART TX → MAX3232 → DB9", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("rx", "Pico UART RX ← MAX3232 ← DB9", "uart_rx", 1, UART_RX_GPIOS),
        ],
        [
            make_guide_row("MAX3232 VCC/GND", "Pico 3V3 (Pin 36) / GND (Pin 38)", "power", "3.3V-native RS-232 transceiver (never connect RS-232 straight to Pico!)."),
            make_guide_row("MAX3232 T1IN", "Pico GP0 (Pin 1)", "gpio", "UART0 TX query trigger (e.g., GETMEAS / SI).", pin_role="tx"),
            make_guide_row("MAX3232 R1OUT", "Pico GP1 (Pin 2)", "gpio", "UART0 RX streaming/polled numeric readout.", pin_role="rx"),
            make_guide_row("DB9 Pin 2 / 3 / 5", "Benchtop Instrument RS-232 Port", "external", "Standard 9600 8N1 ASCII output."),
        ],
        _cfg("pH", scale=1.0, offset=0.0, min_value=0.0, max_value=14.0, poll_interval_ms=2000),
        [
            _inline("inl_fsh_m", "MAX3232 3.3V RS-232 to TTL Serial Transceiver Module", "other", "MAX3232 (3.3V)", "inline_series", "Protects Pico 3.3V UART from benchtop ±12V RS-232 levels.", catalog_id="passive_basic_max3232", pin_role="tx"),
            _inline("inl_fsh_db9", "DB9 Male/Female Screw-Terminal Breakout Board", "other", "DB9 Breakout", "inline_series", "Clean access to Fisher/Orion DB9 serial pins.", catalog_id="passive_basic_db9_breakout", pin_role="rx"),
        ],
        doc_url="https://www.thermofisher.com/us/en/home/industrial/environmental/water-analysis.html",
        elec_val="DB9 · RS-232 · 9600 8N1",
    )

    # ---- 26. Industrial / Optical Quadrature Encoder (5V TTL / RS-422 A/B/Z) ----
    add_item(
        "optical_quadrature_encoder_rs422",
        "Industrial / Optical Linear & Rotary Quadrature Encoder (5V TTL / RS-422 A/B/Z — Pico PIO)",
        "Heidenhain / Renishaw / Omron / US Digital",
        "ENC-QUAD-ABZ-PIO",
        CAT_SCIENTIFIC,
        "analog_sensor",
        "High-speed optical glass-scale linear encoder or industrial rotary shaft encoder (Omron E6B2, US Digital, Renishaw, Heidenhain) outputting quadrature A/B (+ optional Index Z) pulses. Uses RP2040/RP2350 native `quadrature_pio` signed bidirectional step counter on consecutive pins GP14 & GP15!",
        "5V Encoder Supply (VBUS Pin 40) + 2.2k/3.3k Divider (or AM26LS32) → Pico GP14/GP15",
        "⚡ 5V ENCODER LOGIC SAFETY: Most optical encoders power from 5V (or 5–24V) and output 5V TTL or RS-422! For 5V single-ended TTL: scale Ch A & Ch B through two 2.2 kΩ + 3.3 kΩ dividers into Pico GP14 (`quadrature_a`) and GP15 (`quadrature_b`). For differential RS-422 (A+/A-, B+/B-): add an AM26LS32 line receiver + 120 Ω terminators before the dividers! Keep GP_B = GP_A + 1.",
        "Native `quadrature_pio` tracks signed ±position counts & velocity (counts/sec) without missing fast transitions.",
        "quadrature_pio",
        [
            _pin_req("quad_a", "Encoder Ch A (via 2.2k/3.3k Divider)", "quadrature_a", 14, ALL_GPIOS),
            _pin_req("quad_b", "Encoder Ch B (via 2.2k/3.3k Divider)", "quadrature_b", 15, ALL_GPIOS),
        ],
        [
            make_guide_row("Encoder +5V / GND", "Pico VBUS 5V (Pin 40) / GND (Pin 38)", "power", "For 12–24V encoders, use external supply + PC817/divider — NEVER connect >3.3V directly to Pico!"),
            make_guide_row("Encoder Ch A", "Pico GP14 (Pin 19) via 2.2 kΩ / 3.3 kΩ", "gpio", "5V→3.0V scaled Channel A (add AM26LS32 if differential RS-422).", pin_role="quad_a"),
            make_guide_row("Encoder Ch B", "Pico GP15 (Pin 20) via 2.2 kΩ / 3.3 kΩ", "gpio", "5V→3.0V scaled Channel B (90° quadrature phase).", pin_role="quad_b"),
            make_guide_row("Encoder Ch Z (Index)", "Optional Pico GP16 (via 2.2k/3.3k)", "optional", "Once-per-rev or home reference pulse."),
        ],
        _cfg("counts", scale=1.0, offset=0.0, min_value=-1000000.0, max_value=1000000.0, poll_interval_ms=250),
        [
            _inline("inl_enc_rtop", "2.2 kΩ 1/4W 1% Metal Film Resistor", "resistor", "2.2 kΩ", "voltage_divider", "Upper 5V→3.0V divider resistors for Ch A & Ch B (qty 2).", catalog_id="passive_res_2_2k", pin_role="quad_a", quantity=2),
            _inline("inl_enc_rbot", "3.3 kΩ 1/4W 1% Metal Film Resistor", "resistor", "3.3 kΩ", "voltage_divider", "Lower 5V→3.0V divider resistors to GND for Ch A & Ch B (qty 2).", catalog_id="passive_res_3_3k", pin_role="quad_b", quantity=2),
        ],
        sec_unit="cnt/s",
        elec_val="A/B/Z Quadrature · PIO",
    )

    return items


# ============================================================================
# 2. SCIENTIFIC & LAB OPEN-SOURCE INSTRUMENT HARVESTERS
#    (PyMeasure + QCoDeS + QCoDeS Contrib + pyLabLib + EPICS + Bronkhorst)
# ============================================================================
_VENDOR_PRETTY: dict[str, str] = {
    "mksinst": "MKS Instruments",
    "thorlabs": "Thorlabs",
    "teledyne": "Teledyne",
    "teledynelecroy": "Teledyne LeCroy",
    "fluke": "Fluke",
    "parker": "Parker Hannifin",
    "newport": "Newport",
    "ilxlightwave": "ILX Lightwave",
    "lakeshore": "Lake Shore Cryotronics",
    "srs": "Stanford Research Systems",
    "stanfordresearchsystems": "Stanford Research Systems",
    "edwards": "Edwards Vacuum",
    "ophir": "Ophir Photonics",
    "keithley": "Keithley",
    "keysight": "Keysight",
    "agilent": "Agilent / Keysight",
    "hp": "HP / Keysight",
    "tektronix": "Tektronix",
    "rohdeschwarz": "Rohde & Schwarz",
    "rs": "Rohde & Schwarz",
    "yokogawa": "Yokogawa",
    "eurotherm": "Eurotherm",
    "watlow": "Watlow",
    "omron": "Omron",
    "pfeiffer": "Pfeiffer Vacuum",
    "leybold": "Leybold Vacuum",
    "inficon": "INFICON",
    "vat": "VAT Vacuum",
    "bronkhorst": "Bronkhorst",
    "alicat": "Alicat Scientific",
    "attocube": "attocube",
    "oxford": "Oxford Instruments",
    "oxfordinstruments": "Oxford Instruments",
    "zurichinstruments": "Zurich Instruments",
    "smaract": "SmarAct",
    "andor": "Oxford Instruments Andor",
    "mightex": "Mightex",
    "pi": "Physik Instrumente (PI)",
    "physikinstrumente": "Physik Instrumente (PI)",
    "aerotech": "Aerotech",
    "coherent": "Coherent",
    "toptica": "TOPTICA Photonics",
    "nkt": "NKT Photonics",
    "anritsu": "Anritsu",
    "rigol": "Rigol",
    "siglent": "Siglent",
    "bkprecision": "B&K Precision",
    "aimtti": "Aim-TTi",
    "danfysik": "Danfysik",
    "heinzinger": "Heinzinger",
    "deltaelektronika": "Delta Elektronika",
    "advantest": "Advantest",
    "signalrecovery": "Signal Recovery (AMETEK)",
    "ametek": "AMETEK",
    "cryomagnetics": "Cryomagnetics",
    "janis": "Lake Shore / Janis",
    "bluefors": "Bluefors",
    "qdevil": "QDevil / Quantum Machines",
    "gentec": "Gentec-EO",
    "hamamatsu": "Hamamatsu",
    "pco": "PCO / Excelitas",
    "basler": "Basler",
    "alliedvision": "Allied Vision",
    "princetoninstruments": "Teledyne Princeton Instruments",
    "photometrics": "Teledyne Photometrics",
    "lumenera": "Teledyne Lumenera",
    "dalsa": "Teledyne DALSA",
    "trinamic": "Trinamic / Analog Devices",
    "arcus": "Arcus Technology",
    "standa": "Standa",
    "zaber": "Zaber Technologies",
    "holzworth": "Holzworth",
    "minicircuits": "Mini-Circuits",
    "pendulum": "Pendulum Instruments",
    "novatech": "Novatech Instruments",
    "vaunix": "Vaunix",
    "weinschel": "Weinschel",
    "chroma": "Chroma ATE",
    "tdk": "TDK-Lambda",
    "temptronic": "Temptronic",
    "thermotron": "Thermotron",
    "swabian": "Swabian Instruments",
    "picoquant": "PicoQuant",
    "highfinesse": "HighFinesse",
    "moglabs": "MOGLabs",
    "sacher": "Sacher Lasertechnik",
    "newfocus": "Newport / New Focus",
    "spectra_physics": "Spectra-Physics",
    "sutter": "Sutter Instrument",
    "prior": "Prior Scientific",
    "asi": "Applied Scientific Instrumentation",
    "marzhauser": "Märzhäuser Wetzlar",
    "olympus": "Evident / Olympus",
    "nikon": "Nikon Instruments",
}

_INDUSTRIAL_VENDORS = {
    "MKS Instruments", "Bronkhorst", "Alicat Scientific", "Omron", "Parker Hannifin",
    "Eurotherm", "Watlow", "Edwards Vacuum", "Pfeiffer Vacuum", "Leybold Vacuum",
    "INFICON", "VAT Vacuum", "Fluke", "Yokogawa", "Chroma ATE", "TDK-Lambda",
    "Trinamic / Analog Devices", "Thermotron", "Temptronic",
}

_SKIP_STEMS = {
    "__init__", "common", "base", "utils", "helpers", "exceptions", "errors",
    "constants", "types", "protocol", "interface", "generic", "mock", "dummy",
    "test", "tests", "conftest", "channel", "channels", "subsystem", "registers",
    "commands", "enums", "status", "config", "factory", "mixins", "validators",
    "adapter", "adapters", "visa", "scpi", "serial", "network", "usb", "dll",
    "sdk", "wrapper", "backend", "comm", "defs", "lib", "private", "deprecated",
}


def _pretty_vendor(raw_dir: str) -> str:
    k = re.sub(r"[^a-z0-9_]", "", raw_dir.lower())
    if k in _VENDOR_PRETTY:
        return _VENDOR_PRETTY[k]
    k2 = k.replace("_", "")
    if k2 in _VENDOR_PRETTY:
        return _VENDOR_PRETTY[k2]
    # Split camelCase or underscores
    spaced = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", raw_dir).replace("_", " ").strip()
    return spaced.title() if spaced.islower() else spaced


def _extract_py_summary(path: Path) -> tuple[str, str, str]:
    """Extracts (primary_class_name, clean_first_docstring_line, interface_hint) from a Python driver."""
    try:
        src = path.read_text(encoding="utf-8", errors="replace")[:5500]
    except Exception:
        return ("", "", "rs232")

    # Find first public class inheriting from Instrument / Device / VisaInstrument / etc.
    cls_name = ""
    for m in re.finditer(r"^class\s+([A-Z][A-Za-z0-9_]+)\s*(?:\(([^)]*)\))?:", src, re.M):
        cname = m.group(1)
        bases = (m.group(2) or "").lower()
        if any(skip in cname.lower() for skip in ("error", "exception", "channel", "validator", "enum", "base", "mixin", "mock", "backend")):
            continue
        cls_name = cname
        if any(k in bases for k in ("instrument", "device", "stage", "camera", "sensor", "controller", "visa", "serial", "scpi", "comm")):
            break

    # Extract concise docstring sentence
    doc = ""
    m_doc = re.search(r'"""([^"]{12,420}?)"""', src, re.S)
    if not m_doc:
        m_doc = re.search(r"'''([^']{12,420}?)'''", src, re.S)
    if m_doc:
        lines = [ln.strip() for ln in m_doc.group(1).splitlines() if ln.strip() and not ln.strip().startswith((":", "Args", "Note", "Copyright", "This file is part", "SPDX", "License"))]
        if lines:
            doc = re.sub(r"\s+", " ", " ".join(lines[:2])).strip()
            doc = re.sub(r"[`*_]", "", doc)[:240]

    low = src.lower()
    if "rs485" in low or "rs-485" in low or "modbus" in low:
        iface = "rs485"
    elif "quadrature" in low or "interferometer" in low or "encoder" in low:
        iface = "quadrature"
    elif "photodiode" in low or "power meter" in low or "powermeter" in low or "detector" in low:
        iface = "scpi_serial"
    elif "scpi" in low or "visa" in low or "rs232" in low or "rs-232" in low or "serial" in low or "baud" in low:
        iface = "scpi_serial"
    else:
        iface = "scpi_serial"
    return (cls_name, doc, iface)


def _make_instrument_item(
    *,
    cid: str,
    title: str,
    vendor: str,
    pn: str,
    source: str,
    doc_url: str,
    summary: str,
    iface: str,
) -> dict[str, Any]:
    low = f"{title} {summary} {vendor}".lower()
    cat = CAT_INDUSTRIAL if (
        vendor in _INDUSTRIAL_VENDORS
        or any(k in low for k in ("flow controller", "mfc", "vacuum", "manometer", "baratron", "thermocouple", "pid", "furnace", "valve", "pressure", "plc"))
    ) else CAT_SCIENTIFIC

    if any(k in low for k in ("temp", "cryo", "lakeshore", "thermocouple", "oven", "furnace", "eurotherm", "watlow", "pid", "tec", "chiller")):
        kind = "temperature_sensor"
        unit, min_v, max_v = "°C", -270.0, 1500.0
    elif any(k in low for k in ("laser", "stage", "motor", "piezo", "actuator", "shutter", "supply", "source", "generator", "smu", "awg", "rotator", "flipper")):
        kind = "pwm_output"
        unit, min_v, max_v = "%", 0.0, 100.0
    else:
        kind = "analog_sensor"
        if any(k in low for k in ("pressure", "vacuum", "baratron", "gauge")):
            unit, min_v, max_v = "Torr", 0.0, 1000.0
        elif any(k in low for k in ("flow", "mfc")):
            unit, min_v, max_v = "sccm", 0.0, 1000.0
        elif any(k in low for k in ("power", "optical", "photodiode", "ophir", "gentec")):
            unit, min_v, max_v = "mW", 0.0, 1000.0
        else:
            unit, min_v, max_v = "value", -10000.0, 10000.0

    is_laser = any(k in low for k in ("laser", "diode driver", "ldc", "optical cavity", "toptica", "coherent"))
    is_hv = any(k in low for k in ("high voltage", "hv supply", "pmt", "photomultiplier", "keithley 24", "heinzinger", "shv", "ionization"))

    safety_prefix = ""
    if is_laser:
        safety_prefix = "⚡ CLASS 3B/4 LASER SAFETY: Wear OD-rated eyewear & never bypass hardware interlocks! "
    elif is_hv:
        safety_prefix = "⚡ HIGH-VOLTAGE INSTRUMENT SAFETY: Never connect HV terminals to Pico — interface strictly via isolated serial/SCPI control port! "

    if iface == "rs485":
        pin_reqs = [
            _pin_req("tx", "RS-485 UART TX (SP3485 DI)", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("rx", "RS-485 UART RX (SP3485 RO)", "uart_rx", 1, UART_RX_GPIOS),
            _pin_req("de", "RS-485 Direction (SP3485 DE+RE)", "digital_out", 2, ALL_GPIOS),
        ]
        pin_guide = [
            make_guide_row("SP3485 DI / RO", "Pico GP0 (Pin 1) / GP1 (Pin 2)", "gpio", "3.3V UART0 ↔ SP3485 RS-485 transceiver.", pin_role="tx"),
            make_guide_row("SP3485 RO (RX)", "Pico GP1 (Pin 2)", "gpio", "UART0 RX from instrument RS-485 bus.", pin_role="rx"),
            make_guide_row("SP3485 DE + RE", "Pico GP2 (Pin 4)", "gpio", "Half-duplex TX/RX direction control.", pin_role="de"),
            make_guide_row("RS-485 A+ / B-", f"{title[:40]} RS-485 Bus (+ 120 Ω)", "external", "Differential RS-485 instrument bus with 120 Ω termination."),
            make_guide_row("SP3485 3V3 / GND", "Pico 3V3 (Pin 36) / GND (Pin 38)", "power", "3.3V transceiver power & common ground."),
        ]
        inline = [
            _inline("inl_sci_sp", "SP3485 / MAX3485 3.3V Half-Duplex RS-485 Transceiver Breakout", "other", "SP3485 (3.3V)", "inline_series", "Native 3.3V RS-485 transceiver for industrial/lab instruments.", catalog_id="passive_basic_sp3485", pin_role="tx"),
            _inline("inl_sci_rt", "120 Ω 1/4W 1% Metal Film Resistor", "resistor", "120 Ω", "inline_series", "RS-485 bus terminator across A & B.", catalog_id="passive_res_120_ohm", pin_role="tx"),
        ]
        hint = "modbus_rtu"
        supply = "External Instrument Mains + 3.3V Pico SP3485 RS-485"
        wiring = f"{safety_prefix}Connect via 3.3V SP3485 RS-485 transceiver (DI→GP0, RO→GP1, DE+RE→GP2, 120 Ω across A/B). Protocol reference: {source}."
        elec_val = "RS-485 · SCPI/Modbus"
    else:
        pin_reqs = [
            _pin_req("tx", "Pico UART TX → MAX3232 → DB9 RS-232", "uart_tx", 0, UART_TX_GPIOS),
            _pin_req("rx", "Pico UART RX ← MAX3232 ← DB9 RS-232", "uart_rx", 1, UART_RX_GPIOS),
        ]
        pin_guide = [
            make_guide_row("MAX3232 VCC / GND", "Pico 3V3 (Pin 36) / GND (Pin 38)", "power", "Use 3.3V-compatible MAX3232 (NEVER wire ±12V RS-232 directly to Pico!)."),
            make_guide_row("MAX3232 T1IN (TX)", "Pico GP0 (Pin 1)", "gpio", "Pico UART0 TX → MAX3232 → Instrument DB9 RxD (SCPI/ASCII query).", pin_role="tx"),
            make_guide_row("MAX3232 R1OUT (RX)", "Pico GP1 (Pin 2)", "gpio", "Instrument DB9 TxD → MAX3232 → Pico UART0 RX.", pin_role="rx"),
            make_guide_row("DB9 Pins 2 / 3 / 5", f"{title[:40]} Serial / SCPI Port", "external", "Standard RS-232 DB9 connection (check baud rate & SCPI command reference in linked driver source)."),
        ]
        inline = [
            _inline("inl_sci_m32", "MAX3232 3.3V RS-232 to TTL Serial Transceiver Module", "other", "MAX3232 (3.3V)", "inline_series", "Translates ±12V RS-232 instrument port safely to 3.3V Pico UART.", catalog_id="passive_basic_max3232", pin_role="tx"),
            _inline("inl_sci_db9", "DB9 Male/Female Screw-Terminal Breakout Board", "other", "DB9 Breakout", "inline_series", "Breakout for standard laboratory DB9 RS-232 cable.", catalog_id="passive_basic_db9_breakout", pin_role="rx"),
        ]
        hint = "uart_scpi_ascii"
        supply = "External Instrument Power + 3.3V Pico MAX3232 RS-232"
        wiring = f"{safety_prefix}Never connect ±12V RS-232 directly to Pico! Bridge instrument DB9 serial port through a 3.3V MAX3232 transceiver to Pico GP0 (TX) & GP1 (RX). See linked {source} driver for exact SCPI/ASCII command set."
        elec_val = "DB9 · RS-232 / SCPI"

    desc = summary if len(summary) >= 24 else f"{title} ({vendor}) open-source scientific/process instrument driver cataloged from {source} with documented serial/SCPI command protocol."
    if source not in desc:
        desc = f"{desc[:280]} [{source}]"

    return {
        "id": cid,
        "name": title[:96],
        "manufacturer": vendor[:48],
        "part_number": pn[:48],
        "category": cat,
        "kind": kind,
        "description": desc[:340],
        "supply_voltage": supply,
        "wiring_notes": wiring[:380],
        "formula_description": f"{source} Protocol Driver · {elec_val}",
        "driver_hint": hint,
        "purchase_url": doc_url,
        "vendor": source,
        "datasheet_url": doc_url,
        "image_url": None,
        "i2c_addresses": [],
        "source": source,
        "verification": "schematic",
        "form_factor": "module",
        "electrical_value": elec_val,
        "is_inline_part": False,
        "pin_requirements": pin_reqs,
        "pin_guide": pin_guide,
        "companion_hardware": [],
        "default_inline_components": inline,
        "default_config": _cfg(unit, min_value=min_v, max_value=max_v, poll_interval_ms=2000),
        "secondary_unit": None,
        "custom": False,
    }


def _harvest_python_driver_tree(
    *,
    cache_name: str,
    repo_url: str,
    sparse_root: str,
    blob_prefix: str,
    source_name: str,
    id_prefix: str,
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    try:
        repo = _ensure_sparse_repo(cache_name, repo_url, [sparse_root])
    except Exception as e:
        print(f"      [warn] {source_name} sparse clone failed: {e}")
        return results

    base = repo / Path(sparse_root)
    if not base.exists():
        return results

    for py_path in sorted(base.rglob("*.py")):
        stem = py_path.stem
        low_stem = stem.lower()
        if low_stem in _SKIP_STEMS or low_stem.startswith(("_", "test_", "mock_")) or low_stem.endswith(("_base", "_common", "_channel", "_mixin", "_test")):
            continue
        rel = py_path.relative_to(base)
        parts = rel.parts
        if len(parts) < 2:
            continue
        vendor_dir = parts[0]
        if vendor_dir.lower() in ("generic", "mock", "tests", "common", "utils", "base", "__pycache__", "interface"):
            continue
        if any(p.lower() in ("tests", "private", "examples", "__pycache__") for p in parts):
            continue

        vendor = _pretty_vendor(vendor_dir)
        cls_name, summary, iface = _extract_py_summary(py_path)

        # Build clean model name
        raw_model = cls_name if (cls_name and len(cls_name) >= 3) else stem.replace("_", " ").strip()
        # Strip leading duplicate vendor name from class/stem
        v_first = re.sub(r"[^a-z0-9]", "", vendor.split()[0].lower())
        raw_clean = re.sub(r"^(?:" + re.escape(v_first) + r")[_\s-]?", "", raw_model, flags=re.I).strip() if len(v_first) >= 3 else raw_model
        raw_clean = re.sub(r"(?<=[a-z])(?=[A-Z0-9])", " ", raw_clean).replace("_", " ").strip()
        raw_clean = re.sub(r"\s+", " ", raw_clean)
        if not raw_clean or len(raw_clean) < 2:
            raw_clean = stem.replace("_", " ").upper()

        title = f"{vendor} {raw_clean}" if vendor.lower().split()[0] not in raw_clean.lower() else raw_clean
        norm_title = re.sub(r"[^a-z0-9]", "", title.lower())
        if norm_title in seen_titles or len(norm_title) < 5:
            continue
        seen_titles.add(norm_title)

        pn = f"{re.sub(r'[^A-Z0-9]', '', vendor.upper())[:8]}-{re.sub(r'[^A-Z0-9]', '', stem.upper())[:16]}"
        norm_pn = re.sub(r"[^A-Z0-9]", "", pn)
        if norm_pn in existing_pns:
            continue
        existing_pns.add(norm_pn)

        rel_posix = rel.as_posix()
        doc_url = f"{blob_prefix}/{rel_posix}"
        cid = f"{id_prefix}_{_slugify(f'{vendor_dir}_{stem}')[:48]}"

        results.append(_make_instrument_item(
            cid=cid,
            title=title,
            vendor=vendor,
            pn=pn,
            source=source_name,
            doc_url=doc_url,
            summary=summary,
            iface=iface,
        ))

    return results


def _harvest_epics_org(
    org: str,
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    try:
        repos = _fetch_json_cached(f"github_{org}_repos.json", f"https://api.github.com/orgs/{org}/repos?per_page=100&type=public")
    except Exception as e:
        print(f"      [warn] EPICS {org} fetch failed: {e}")
        return results

    if not isinstance(repos, list):
        return results

    skip_names = {
        "asyn", "autosave", "busy", "calc", "caputlog", "devIocStats", "iocStats",
        "ipac", "lua", "mca", "motor", "optics", "sscan", "std", "stream", "StreamDevice",
        "seq", "sequencer", "softGlue", "softGlueZynq", "xxx", "alive", "delaygen",
        "dxp", "dxpSITORO", "quadEM", "measComp", "modbus", "allenBradley", "ether_ip",
    }
    # Actually keep allenBradley, ether_ip, modbus, quadEM, mca, dxp, vac, motor*!
    keep_always = {"allenBradley", "ether_ip", "quadEM", "dxp", "vac", "measComp", "ip", "dac128V"}
    skip_meta = {
        "asyn", "autosave", "busy", "calc", "caputlog", "devIocStats", "iocStats",
        "lua", "sscan", "std", "seq", "sequencer", "xxx", "alive", "motor",
        ".github", "epics-motor.github.io", "motor-docs", "motor-ci",
    }

    for r in repos:
        if not isinstance(r, dict) or r.get("archived"):
            continue
        rname = str(r.get("name") or "").strip()
        if not rname or rname in skip_meta:
            continue
        if org == "epics-modules" and rname not in keep_always and not rname.lower().startswith(("motor", "vac", "plc", "temp", "power", "laser")):
            continue

        desc = re.sub(r"\s+", " ", str(r.get("description") or "").strip())
        html_url = str(r.get("html_url") or f"https://github.com/{org}/{rname}")

        # Pretty name from motorThorLabs -> ThorLabs Motion Controller (EPICS)
        clean_r = re.sub(r"^motor", "", rname) if rname.startswith("motor") and len(rname) > 5 else rname
        vendor = _pretty_vendor(clean_r)
        if rname.startswith("motor") and len(rname) > 5:
            title = f"{vendor} Motion / Stage Controller (EPICS {rname})"
        elif rname in ("allenBradley", "ether_ip"):
            vendor = "Allen-Bradley / Rockwell Automation"
            title = f"Allen-Bradley PLC Industrial I/O Driver (EPICS {rname})"
        else:
            title = f"{vendor} Scientific Beamline Controller (EPICS {rname})"

        norm_t = re.sub(r"[^a-z0-9]", "", title.lower())
        if norm_t in seen_titles:
            continue
        seen_titles.add(norm_t)

        pn = f"EPICS-{re.sub(r'[^A-Z0-9]', '', rname.upper())[:20]}"
        existing_pns.add(re.sub(r"[^A-Z0-9]", "", pn))

        results.append(_make_instrument_item(
            cid=f"epics_{_slugify(rname)[:48]}",
            title=title,
            vendor=vendor,
            pn=pn,
            source="EPICS",
            doc_url=html_url,
            summary=desc or f"Official EPICS synchrotron/accelerator hardware support module '{rname}' for {vendor}.",
            iface="rs485" if "modbus" in desc.lower() or "rs485" in desc.lower() else "scpi_serial",
        ))
    return results


def build_scientific_drivers_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Harvests all open-source scientific/lab instrument driver repositories:
      - PyMeasure, QCoDeS, QCoDeS Contrib, pyLabLib, EPICS (epics-modules + epics-motor)
    Returns (all_items, per_source_counts).
    """
    pym = _harvest_python_driver_tree(
        cache_name="pymeasure-instruments",
        repo_url="https://github.com/pymeasure/pymeasure.git",
        sparse_root="pymeasure/instruments",
        blob_prefix="https://github.com/pymeasure/pymeasure/blob/master/pymeasure/instruments",
        source_name="PyMeasure",
        id_prefix="pym",
        seen_titles=seen_titles,
        existing_pns=existing_pns,
    )
    qc1 = _harvest_python_driver_tree(
        cache_name="qcodes-drivers",
        repo_url="https://github.com/QCoDeS/QCoDeS.git",
        sparse_root="src/qcodes/instrument_drivers",
        blob_prefix="https://github.com/QCoDeS/QCoDeS/blob/main/src/qcodes/instrument_drivers",
        source_name="QCoDeS",
        id_prefix="qc",
        seen_titles=seen_titles,
        existing_pns=existing_pns,
    )
    qc2 = _harvest_python_driver_tree(
        cache_name="qcodes-contrib-drivers",
        repo_url="https://github.com/QCoDeS/Qcodes_contrib_drivers.git",
        sparse_root="src/qcodes_contrib_drivers/drivers",
        blob_prefix="https://github.com/QCoDeS/Qcodes_contrib_drivers/blob/main/src/qcodes_contrib_drivers/drivers",
        source_name="QCoDeS",
        id_prefix="qcc",
        seen_titles=seen_titles,
        existing_pns=existing_pns,
    )
    pll = _harvest_python_driver_tree(
        cache_name="pylablib-devices",
        repo_url="https://github.com/AlexShkarin/pyLabLib.git",
        sparse_root="pylablib/devices",
        blob_prefix="https://github.com/AlexShkarin/pyLabLib/blob/main/pylablib/devices",
        source_name="pyLabLib",
        id_prefix="pll",
        seen_titles=seen_titles,
        existing_pns=existing_pns,
    )
    epics = _harvest_epics_org("epics-motor", seen_titles, existing_pns) + _harvest_epics_org("epics-modules", seen_titles, existing_pns)

    counts = {
        "PyMeasure": len(pym),
        "QCoDeS": len(qc1) + len(qc2),
        "pyLabLib": len(pll),
        "EPICS": len(epics),
    }
    return (pym + qc1 + qc2 + pll + epics), counts
