#!/usr/bin/env python3
"""
MCUHive Phase 8 Part 1 — Industrial Automation Harvesters & Existing-Brand Cross-Enrichment:
  1. IODDfinder Public REST API (ioddfinder.io-link.com/api/drivers) — curated deduplicated
     industrial sensors & actuators from OMRON, Rockwell/Allen-Bradley, ASCO, WIKA, SMC, Festo,
     Siemens, ifm, SICK, Pepperl+Fuchs, Balluff, Baumer, Banner, JUMO, KROHNE, Endress+Hauser,
     VEGA, Parker, and ABB (standardized M12 4-pin A-coded 24VDC SIO/IO-Link pinout).
  2. MikroElektronika/mikrosdk_click_v2 — 2,033 standardized 16-pin mikroBUS Click Boards
     (including 132+ industrial 4-20 mA, Thermocouple, RTD, pH, RS-485, CAN, Isolated ADC/DAC).
  3. Waveshare MediaWiki API (waveshare.com/w/api.php) — real wiki docs & pinout enrichment
     for existing Waveshare listings + direct industrial RS-485/CAN/Modbus/Pico modules.
  4. DFRobot GitHub Organization (506 sensor repos — Gravity pH, EC, DO, Turbidity, Gas, IR).
  5. Cross-Enrichment Engine using:
       - zephyrproject-rtos/zephyr (523 verified dts/bindings/sensor/*.yaml schemas)
       - adafruit/Adafruit_CircuitPython_Bundle (421) + CircuitPython_Community_Bundle (188)
       - Waveshare MediaWiki title index
     Upgrading existing inferred catalog entries with verified datasheets, I2C/SPI specs & docs.

100% Python stdlib — zero external pip dependencies.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import re
import subprocess
import urllib.parse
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
        has_glob = any("*" in p or "?" in p for p in sparse_paths)
        sc_cmd = ["sparse-checkout", "set", "--no-cone", *sparse_paths] if has_glob else ["sparse-checkout", "set", *sparse_paths]
        _run_git(sc_cmd, cwd=dest)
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


def _fetch_text_cached(cache_name: str, url: str) -> str:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dest = CACHE_DIR / cache_name
    if dest.exists() and dest.stat().st_size > 10:
        return dest.read_text(encoding="utf-8", errors="replace")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/plain, */*"})
    with urllib.request.urlopen(req, timeout=25) as r:
        raw = r.read().decode("utf-8", errors="replace")
    dest.write_text(raw, encoding="utf-8")
    return raw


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


# ============================================================================
# 1. IODDFINDER PUBLIC API — INDUSTRIAL PLANT AUTOMATION SENSORS & ACTUATORS
# ============================================================================
# Targeted chemical-plant & automation leaders with per-vendor caps so we pull
# high-value unique product models (~1,600–2,200) without version-number bloat.
IODD_VENDOR_TARGETS: list[tuple[str, int]] = [
    ("OMRON", 180),
    ("Rockwell", 160),
    ("ASCO", 140),
    ("WIKA", 160),
    ("SMC", 140),
    ("Festo", 140),
    ("Endress", 50),
    ("KROHNE", 80),
    ("JUMO", 80),
    ("VEGA", 40),
    ("Parker", 40),
    ("ABB", 20),
    ("AVENTICS", 50),
    ("Siemens", 120),
    ("ifm", 160),
    ("SICK", 140),
    ("Pepperl", 140),
    ("Balluff", 120),
    ("Baumer", 100),
    ("Banner", 100),
    ("Schneider", 60),
]


def _m12_24v_inline(prefix: str) -> list[dict[str, Any]]:
    return [
        _inline(
            f"{prefix}_m12",
            "M12 4-Pin A-Coded Industrial Sensor Breakout / Pigtail (Brn +24V / Blu 0V / Blk C/Q / Wht Aux)",
            "connector",
            "M12 4-Pin",
            "custom",
            "Standardized IEC 61076-2-101 M12 A-coded pinout: Pin 1 Brown=+24VDC, Pin 3 Blue=0V, Pin 4 Black=C/Q (24V SIO / IO-Link), Pin 2 White=Aux.",
            catalog_id="passive_basic_m12_4pin_breakout",
            pin_role="sio_in",
        ),
        _inline(
            f"{prefix}_opto",
            "PC817 1-Channel Optocoupler Isolator (DIP-4)",
            "optocoupler",
            "PC817",
            "inline_series",
            "Galvanically isolates 24VDC industrial sensor output from Raspberry Pi Pico 3.3V GPIO (5 kV isolation).",
            catalog_id="passive_basic_pc817",
            pin_role="sio_in",
        ),
        _inline(
            f"{prefix}_r2k2",
            "2.2 kΩ 1/4W 1% Metal Film Resistor",
            "resistor",
            "2.2 kΩ",
            "inline_series",
            "Limits 24VDC sensor output current to ~10 mA into PC817 Pin 1 Anode (use 1/2W resistor for continuous 24V ON!).",
            catalog_id="passive_res_2_2k",
            pin_role="sio_in",
        ),
    ]


def build_ioddfinder_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    """Fetches unique industrial sensor & valve product lines from the public IODDfinder API."""
    results: list[dict[str, Any]] = []

    def _fetch_vendor(vendor_q: str, cap: int) -> list[dict[str, Any]]:
        cache_file = f"iodd_v_{_slugify(vendor_q)}.json"
        url = (
            f"https://ioddfinder.io-link.com/api/drivers?page=0&size={min(250, cap)}"
            f"&vendorName={urllib.parse.quote(vendor_q)}"
        )
        try:
            data = _fetch_json_cached(cache_file, url)
            return data.get("content", []) if isinstance(data, dict) else []
        except Exception as e:
            print(f"    [warn] IODDfinder '{vendor_q}' skipped: {e}")
            return []

    raw_rows: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(_fetch_vendor, v, cap): v for v, cap in IODD_VENDOR_TARGETS}
        for f in as_completed(futs):
            raw_rows.extend(f.result())

    seen_family: set[str] = set()
    for row in raw_rows:
        if not isinstance(row, dict):
            continue
        vname = str(row.get("vendorName") or "").strip()
        pname = str(row.get("productName") or "").strip()
        pid = str(row.get("productId") or "").strip()
        iodd_id = row.get("ioddId")
        dev_id = row.get("deviceId")
        ven_id = row.get("vendorId")
        rev = str(row.get("ioLinkRev") or "1.1")
        if not vname or not pname:
            continue

        # Normalize vendor display name
        short_v = re.sub(r"\b(Corporation|GmbH|AG|SE\s*&\s*Co\.?\s*KG|u\.?\s*Co\.?\s*KG|Inc\.?|Ltd\.?|Co\.?)\b", "", vname, flags=re.I).strip(" ,.-")
        short_v = short_v or vname

        # Deduplicate minor firmware/variant duplicates on the same productName
        fam_key = re.sub(r"[^a-z0-9]", "", f"{short_v}_{pname}".lower())
        if fam_key in seen_family:
            continue
        seen_family.add(fam_key)

        title = f"{short_v} {pname}" if short_v.lower() not in pname.lower() else pname
        title = f"{title} (Industrial M12 / IO-Link)"
        tkey = re.sub(r"[^a-z0-9]", "", title.lower())
        pn = (pid or pname)[:48]
        pn_key = re.sub(r"[^A-Z0-9]", "", f"{short_v}{pn}".upper())
        if tkey in seen_titles or pn_key in existing_pns:
            continue
        seen_titles.add(tkey)
        existing_pns.add(pn_key)

        is_valve = bool(re.search(r"valve|manifold|solenoid|actuator|pneumatic|asco|festo|aventics", f"{vname} {pname}", re.I))
        is_pressure = bool(re.search(r"press|bar|psi|wika|vega|psd|pv\d|pg\d", f"{vname} {pname}", re.I))
        is_flow = bool(re.search(r"flow|krohne|sm\d|sa\d|mass", f"{vname} {pname}", re.I))
        is_chem = bool(re.search(r"ph|cond|cld|jumo|endress|digiline|temp|rtd", f"{vname} {pname}", re.I))

        role_hint = (
            "Pneumatic Valve / Actuator" if is_valve else
            "Pressure Transmitter / Switch" if is_pressure else
            "Flow Meter / Switch" if is_flow else
            "Process Analytical / Temp Transmitter" if is_chem else
            "Industrial Sensor / Switch"
        )
        kind = "relay_switch" if is_valve else "digital_input"
        pin_mode = "digital_out" if is_valve else "digital_in"
        pin_role = "valve_ctrl" if is_valve else "sio_in"
        doc_url = f"https://ioddfinder.io-link.com/productvariants/public/{iodd_id}" if iodd_id else "https://ioddfinder.io-link.com/"
        slug = _slugify(f"{short_v}_{pname}")

        if is_valve:
            pin_reqs = [_pin_req("valve_ctrl", "24VDC Solenoid / Valve Drive (via IRLZ44N / Relay)", "digital_out", 14, ALL_GPIOS)]
            inlines = [
                _inline(f"io_{slug[:6]}_m12", "M12 4-Pin A-Coded Industrial Sensor Breakout / Pigtail (Brn +24V / Blu 0V / Blk C/Q / Wht Aux)", "connector", "M12 4-Pin", "custom", "Pin 1 Brown=+24VDC, Pin 3 Blue=0V, Pin 4 Black=Control/C/Q.", catalog_id="passive_basic_m12_4pin_breakout", pin_role="valve_ctrl"),
                _inline(f"io_{slug[:6]}_fet", "IRLZ44N Logic-Level N-Channel Power MOSFET (55V 47A)", "mosfet", "IRLZ44N", "inline_series", "Switches 24VDC valve/manifold control from 3.3V Pico GPIO.", catalog_id="passive_trans_irlz44n", pin_role="valve_ctrl"),
                _inline(f"io_{slug[:6]}_fly", "1N4007 Rectifier / Flyback Diode (1000V 1A)", "diode", "1N4007", "flyback", "Clamps inductive coil flyback across 24VDC valve terminals.", catalog_id="passive_diode_1n4007", pin_role="power"),
            ]
            pin_guide = [
                make_guide_row("⚡ 24VDC Industrial Power", "External 24VDC Supply ONLY — Never Connect to Pico!", "external", "M12 Pin 1 (Brown) = +24VDC, Pin 3 (Blue) = 0V Common."),
                make_guide_row("M12 Pin 4 (Black · C/Q)", "Pico GP14 (Pin 19) via IRLZ44N / 24V Driver", "gpio", "Drives 24V SIO valve control (or use MAX14819 / L6360 IO-Link Master for full IO-Link).", pin_role="valve_ctrl"),
                make_guide_row("M12 Pin 3 (Blue · 0V)", "Shared 24V / Pico GND (or Opto-Isolated)", "ground", "Reference ground."),
            ]
        else:
            pin_reqs = [_pin_req("sio_in", "24V SIO Switch Output (via PC817 + 2.2 kΩ)", "digital_in", 16, ALL_GPIOS)]
            inlines = _m12_24v_inline(f"io_{slug[:6]}")
            pin_guide = [
                make_guide_row("⚡ 24VDC Industrial Power", "External 24VDC Supply ONLY — Isolate via PC817!", "external", "M12 Pin 1 (Brown) = +24VDC, Pin 3 (Blue) = 0V (NEVER wire 24V straight into Pico 3.3V GPIOs!)."),
                make_guide_row("M12 Pin 4 (Black · C/Q)", "Pico GP16 (Pin 21) via 2.2 kΩ + PC817", "gpio", "24V PNP/SIO output isolated through PC817 into Pico GP16 pull-up (use MAX14819/L6360 for digital IO-Link packets).", pin_role="sio_in"),
                make_guide_row("PC817 Pin 3 (Emitter)", "Pico GND (Pin 38)", "ground", "Pico-side isolated ground."),
                make_guide_row("M12 Pin 2 (White · Aux)", "Optional 4–20 mA / Aux Output", "optional", "Many WIKA/ifm/Endress sensors expose secondary 4–20 mA (use 150 Ω sense resistor → Pico ADC!) or Aux switch on Pin 2."),
            ]

        results.append({
            "id": f"iodd_{slug[:52]}",
            "name": title[:96],
            "manufacturer": short_v[:40],
            "part_number": pn,
            "category": CAT_INDUSTRIAL,
            "kind": kind,
            "description": f"Official IODDfinder industrial {role_hint} by {vname} (IO-Link v{rev}, VendorID {ven_id}, DeviceID {dev_id}). Standardized M12 4-pin A-coded 24VDC connector — works with Pico via PC817 24V SIO isolation, 4–20 mA aux loop, or IO-Link master."[:360],
            "supply_voltage": "24VDC Industrial (⚡ Isolate via PC817 / IRLZ44N — Never Direct to Pico 3.3V!)",
            "wiring_notes": f"⚡ 24VDC INDUSTRIAL SAFETY: Power M12 Pin 1 (Brown)=+24VDC & Pin 3 (Blue)=0V externally. Interface M12 Pin 4 (Black C/Q) to Pico through PC817 + 2.2 kΩ (or IRLZ44N for valves); check IODD doc for optional 4–20 mA analog output on Pin 2 (White).",
            "formula_description": f"IEC 61131-9 IO-Link v{rev} / 24V SIO · M12 4-Pin A-Coded (DeviceID {dev_id})",
            "driver_hint": "digital_out" if is_valve else "digital_in_pullup",
            "purchase_url": doc_url,
            "vendor": "IODDfinder",
            "datasheet_url": doc_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "IODDfinder",
            "verification": "schematic",
            "form_factor": "module",
            "electrical_value": f"M12 · 24VDC · IO-Link v{rev}",
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [],
            "default_inline_components": inlines,
            "default_config": _cfg("state", min_value=0.0, max_value=1.0, poll_interval_ms=2000),
            "secondary_unit": None,
            "custom": False,
        })

    return results


# ============================================================================
# 2. MIKROELEKTRONIKA CLICK BOARDS (2,033 STANDARDIZED 16-PIN mikroBUS BOARDS)
# ============================================================================
def build_mikroe_click_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    """Clones MikroElektronika/mikrosdk_click_v2 (sparse: only README.md per click!) — super fast!"""
    try:
        repo = _ensure_sparse_repo(
            "mikrosdk_click_v2",
            "https://github.com/MikroElektronika/mikrosdk_click_v2.git",
            ["clicks/*/README.md", "clicks/*/DETAILS.md"],
        )
    except Exception as e:
        print(f"    [warn] mikrosdk_click_v2 clone skipped: {e}")
        return []

    clicks_dir = repo / "clicks"
    if not clicks_dir.exists():
        return []

    results: list[dict[str, Any]] = []
    for cdir in sorted(clicks_dir.iterdir()):
        if not cdir.is_dir():
            continue
        readme = cdir / "README.md"
        if not readme.exists():
            continue
        try:
            txt = readme.read_text(encoding="utf-8", errors="replace")
        except Exception:
            continue

        m_title = re.search(r"^#\s+(.+)$", txt, re.M)
        cname = m_title.group(1).strip() if m_title else f"{cdir.name.upper()} Click"
        m_pid = re.search(r"pid_product=(MIKROE-\d+)", txt, re.I)
        sku = m_pid.group(1).upper() if m_pid else f"MIKROE-{cdir.name.upper()[:16]}"
        buy_url = f"https://www.mikroe.com/?pid_product={sku}" if m_pid else f"https://github.com/MikroElektronika/mikrosdk_click_v2/tree/master/clicks/{cdir.name}"
        gh_url = f"https://github.com/MikroElektronika/mikrosdk_click_v2/tree/master/clicks/{cdir.name}"

        full_title = f"MikroE {cname}" if not cname.lower().startswith("mikroe") else cname
        tkey = re.sub(r"[^a-z0-9]", "", full_title.lower())
        pn_key = re.sub(r"[^A-Z0-9]", "", sku)
        if tkey in seen_titles or pn_key in existing_pns:
            continue
        seen_titles.add(tkey)
        existing_pns.add(pn_key)

        low = f"{cname} {cdir.name} {txt[:1800]}".lower()
        is_420 = bool(re.search(r"4-?20\s*ma|420ma", low))
        is_thermo = bool(re.search(r"thermo|max31855|max31856|mcp9600|max6675", low))
        is_rtd = bool(re.search(r"\brtd\b|max31865|pt100", low))
        is_ph = bool(re.search(r"\bph\s*\d*\s*click|\borp\b", low))
        is_rs485 = bool(re.search(r"rs485|rs-485|modbus|dmx", low))
        is_rs232 = bool(re.search(r"rs232|rs-232", low))
        is_can = bool(re.search(r"\bcan\b|canfd|mcp2515", low))
        is_photo = bool(re.search(r"photodiode|uv\s|spectral|optical|light|ir\s|pyro|lidar|tof", low))
        is_relay = bool(re.search(r"relay|ssr|solid\s*state|optocoupler|opto|solenoid", low))
        is_dac = bool(re.search(r"\bdac\b|0-?10v|analog\s*out", low))
        is_ind = is_420 or is_thermo or is_rtd or is_ph or is_rs485 or is_rs232 or is_can or bool(re.search(r"isolat|industrial|pressure|gas|flow|current|volt|load\s*cell|plc|24v", low))

        # Infer primary mikroBUS interface from README/name
        use_i2c = bool(re.search(r"\bi2c\b|sda|scl", low))
        use_spi = bool(re.search(r"\bspi\b|miso|mosi|sck", low)) or is_thermo or is_rtd or is_can or is_420
        use_uart = bool(re.search(r"\buart\b|rs485|rs232|gps|gnss|gsm|lte|lora|ble|wifi", low))

        if is_rs485 or is_rs232 or (use_uart and not use_i2c and not use_spi):
            pin_reqs = [
                _pin_req("tx", "mikroBUS RX ← Pico UART0 TX", "uart_tx", 0, UART_TX_GPIOS),
                _pin_req("rx", "mikroBUS TX → Pico UART0 RX", "uart_rx", 1, UART_RX_GPIOS),
            ]
            if is_rs485:
                pin_reqs.append(_pin_req("de_re", "mikroBUS CS/DE Direction", "digital_out", 2, ALL_GPIOS))
            bus_str = "UART (mikroBUS TX/RX)"
        elif use_i2c and not is_thermo and not is_rtd:
            pin_reqs = [
                _pin_req("sda", "mikroBUS SDA (I2C)", "i2c_sda", 4, I2C_SDA_GPIOS),
                _pin_req("scl", "mikroBUS SCL (I2C)", "i2c_scl", 5, I2C_SCL_GPIOS),
            ]
            bus_str = "I2C (mikroBUS SDA/SCL)"
        elif use_spi:
            pin_reqs = [
                _pin_req("sck", "mikroBUS SCK (SPI0)", "digital_out", 18, SPI_SCK_GPIOS),
                _pin_req("mosi", "mikroBUS SDI/MOSI (SPI0)", "digital_out", 19, SPI_TX_GPIOS),
                _pin_req("miso", "mikroBUS SDO/MISO (SPI0)", "digital_in", 16, SPI_RX_GPIOS),
                _pin_req("cs", "mikroBUS CS (SPI0)", "digital_out", 17, ALL_GPIOS),
            ]
            bus_str = "SPI (mikroBUS SCK/MISO/MOSI/CS)"
        elif is_relay:
            pin_reqs = [_pin_req("relay", "mikroBUS PWM/CS Relay Control", "digital_out", 14, ALL_GPIOS)]
            bus_str = "Digital Output (mikroBUS)"
        else:
            pin_reqs = [_pin_req("an", "mikroBUS AN Analog Output", "adc", 26, ADC_GPIOS)]
            bus_str = "Analog (mikroBUS AN → Pico ADC)"

        cat = (
            CAT_SCIENTIFIC if (is_photo and not is_ind) else
            CAT_INDUSTRIAL if is_ind else
            "Switching & Relays" if is_relay else
            "Sensors & Breakouts"
        )
        kind = "relay_switch" if is_relay else ("pwm_output" if is_dac else ("temperature_sensor" if (is_thermo or is_rtd) else "analog_sensor"))
        unit = "mA" if is_420 else ("°F" if (is_thermo or is_rtd) else ("pH" if is_ph else ("state" if is_relay else ("%" if is_dac else "raw"))))
        scale = 1.8 if unit == "°F" else 1.0
        offset = 32.0 if unit == "°F" else 0.0
        drv_hint = (
            "max31865_rtd" if is_rtd else
            "max31856_thermocouple" if is_thermo else
            "modbus_rtu" if is_rs485 else
            "uart_scpi_ascii" if is_rs232 else
            "digital_out" if is_relay else
            "mikrobus_generic"
        )

        pin_guide = [
            make_guide_row("mikroBUS 3.3V", "Pico 3V3 (Pin 36)", "power", "Standard 3.3V mikroBUS logic supply (verify 3V3/5V solder jumper on Click PCB is set to 3.3V!)."),
            make_guide_row("mikroBUS GND", "Pico GND (Pin 38)", "ground", "Shared mikroBUS ground (Pins 8 & 16)."),
        ]
        for pr in pin_reqs:
            pin_guide.append(make_guide_row(pr["label"], f"Pico GP{pr['recommended_gpio']}", "gpio", f"Standardized 16-pin mikroBUS {bus_str}.", pin_role=pr["role"]))

        results.append({
            "id": f"mikroe_{_slugify(cdir.name)[:50]}",
            "name": full_title[:96],
            "manufacturer": "MikroElektronika",
            "part_number": sku,
            "category": cat,
            "kind": kind,
            "description": f"Standardized 16-pin mikroBUS Click Board ({sku}, {bus_str}) with open-source mikroSDK C driver. Connects cleanly to Raspberry Pi Pico via Pi Pico Click Shield or direct jumper headers."[:350],
            "supply_voltage": "3.3V mikroBUS (Set PCB Power Jumper to 3.3V!)",
            "wiring_notes": f"Standard 16-pin mikroBUS pinout ({bus_str}). Ensure the onboard VCC SEL jumper is set to 3.3V before connecting to Raspberry Pi Pico 3V3 (Pin 36).",
            "formula_description": f"MikroE {sku} · {bus_str}",
            "driver_hint": drv_hint,
            "purchase_url": buy_url,
            "vendor": "MikroElektronika",
            "datasheet_url": gh_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "MikroE Click",
            "verification": "schematic",
            "form_factor": "breakout",
            "electrical_value": f"mikroBUS · {bus_str.split()[0]}",
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [],
            "default_inline_components": [],
            "default_config": _cfg(unit, scale=scale, offset=offset, min_value=0.0, max_value=100.0, poll_interval_ms=2000),
            "secondary_unit": None,
            "custom": False,
        })

    return results


# ============================================================================
# 3. DFROBOT GITHUB ORG (506 GRAVITY / FERMION SENSOR REPOS — pH, EC, DO, GAS)
# ============================================================================
_DFR_SKIP_RE = re.compile(r"rk\d+|notebook|kit|tutorial|micropython|unihiker|lattepanda|boson|maqueen|husky|mindplus|firebeetle|beetle|esp32|esp8266|arduino-esp", re.I)


def build_dfrobot_github_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> list[dict[str, Any]]:
    repos: list[dict[str, Any]] = []
    for page in range(1, 6):
        try:
            batch = _fetch_json_cached(
                f"dfrobot_repos_p{page}.json",
                f"https://api.github.com/orgs/DFRobot/repos?per_page=100&page={page}&sort=updated",
            )
            if not isinstance(batch, list) or not batch:
                break
            repos.extend(batch)
            if len(batch) < 100:
                break
        except Exception as e:
            print(f"    [warn] DFRobot page {page} skipped: {e}")
            break

    results: list[dict[str, Any]] = []
    for r in repos:
        rname = str(r.get("name") or "").strip()
        desc = str(r.get("description") or "").strip()
        if not rname.startswith("DFRobot_") or _DFR_SKIP_RE.search(rname):
            continue
        short = rname[len("DFRobot_"):].replace("_", " ").strip()
        if len(short) < 2:
            continue
        title = f"DFRobot Gravity / Fermion {short}"
        tkey = re.sub(r"[^a-z0-9]", "", title.lower())
        pn = rname[:48]
        pn_key = re.sub(r"[^A-Z0-9]", "", pn.upper())
        if tkey in seen_titles or pn_key in existing_pns:
            continue
        seen_titles.add(tkey)
        existing_pns.add(pn_key)

        low = f"{short} {desc}".lower()
        is_chem = bool(re.search(r"\bph\b|\bec\b|\bdo\b|dissolved\s*oxygen|turbidity|tds|orp|oxygen|o2|co2|ozone|o3|h2s|nh3|no2|so2|ch4|co\b|gas|voc|formaldehyde|hcho|water", low))
        is_temp = bool(re.search(r"temp|mlx906|sht|bme|bmp|dht|max318|thermo|rtd|pt100|ds18", low))
        is_uart = bool(re.search(r"uart|rs485|modbus|serial|lidar|radar|mmwave|gps", low))
        is_i2c = bool(re.search(r"i2c|sht|bme|bmp|ads1115|ina|veml|vl53|bno|bmi|icm|ens160|scd|sgp|ccs|mlx|gp8403|mcp4725|oxygen|ozone|gas|dac|adc", low))
        is_spi = bool(re.search(r"spi|max31855|max31856|max31865|sx12|rfm|lora|epaper|tft", low))

        if is_uart and not is_i2c:
            pin_reqs = [
                _pin_req("tx", "UART0 TX", "uart_tx", 0, UART_TX_GPIOS),
                _pin_req("rx", "UART0 RX", "uart_rx", 1, UART_RX_GPIOS),
            ]
        elif is_i2c:
            pin_reqs = [
                _pin_req("sda", "Gravity I2C SDA", "i2c_sda", 4, I2C_SDA_GPIOS),
                _pin_req("scl", "Gravity I2C SCL", "i2c_scl", 5, I2C_SCL_GPIOS),
            ]
        elif is_spi:
            pin_reqs = [
                _pin_req("sck", "SPI0 SCK", "digital_out", 18, SPI_SCK_GPIOS),
                _pin_req("mosi", "SPI0 MOSI", "digital_out", 19, SPI_TX_GPIOS),
                _pin_req("miso", "SPI0 MISO", "digital_in", 16, SPI_RX_GPIOS),
                _pin_req("cs", "SPI0 CS", "digital_out", 17, ALL_GPIOS),
            ]
        else:
            pin_reqs = [_pin_req("adc", "Gravity Analog Signal (ADC0)", "adc", 26, ADC_GPIOS)]

        cat = CAT_INDUSTRIAL if is_chem else ("Temperature & Climate" if is_temp else "Sensors & Breakouts")
        unit = "pH" if re.search(r"\bph\b", low) else ("ppm" if re.search(r"co2|gas|tds|voc|o3|h2s|nh3|ch4", low) else ("°F" if is_temp else "V"))
        kind = "temperature_sensor" if unit == "°F" else "analog_sensor"
        gh_url = str(r.get("html_url") or f"https://github.com/DFRobot/{rname}")

        pin_guide = [
            make_guide_row("Gravity VCC (+)", "Pico 3V3 (Pin 36)", "power", "3.3V–5V Gravity module power (run at 3.3V directly for Pico logic safety!)."),
            make_guide_row("Gravity GND (-)", "Pico GND (Pin 38)", "ground", "Common ground."),
        ]
        for pr in pin_reqs:
            pin_guide.append(make_guide_row(pr["label"], f"Pico GP{pr['recommended_gpio']}", "gpio", f"DFRobot {short} signal pin.", pin_role=pr["role"]))

        results.append({
            "id": f"dfrgh_{_slugify(short)[:50]}",
            "name": title[:96],
            "manufacturer": "DFRobot",
            "part_number": pn,
            "category": cat,
            "kind": kind,
            "description": (desc or f"DFRobot Gravity/Fermion {short} sensor/controller module with official open-source driver library.")[:340],
            "supply_voltage": "3.3V–5V Logic (Power at 3.3V for Pico!)",
            "wiring_notes": f"Standard DFRobot Gravity 3/4-pin color code: Red=3V3, Black=GND, Blue/Green=Signal ({', '.join(p['label'] for p in pin_reqs)}).",
            "formula_description": f"DFRobot {short} · Open-Source Library",
            "driver_hint": "modbus_rtu" if ("modbus" in low or "rs485" in low) else "generic_io",
            "purchase_url": gh_url,
            "vendor": "DFRobot",
            "datasheet_url": gh_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "DFRobot",
            "verification": "schematic",
            "form_factor": "breakout",
            "electrical_value": "Gravity 3.3V–5V",
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [],
            "default_inline_components": [],
            "default_config": _cfg(unit, scale=1.8 if unit == "°F" else 1.0, offset=32.0 if unit == "°F" else 0.0, min_value=0.0, max_value=14.0 if unit == "pH" else 100.0, poll_interval_ms=2000),
            "secondary_unit": None,
            "custom": False,
        })

    return results


# ============================================================================
# 4. WAVESHARE MEDIAWIKI API — DIRECT INDUSTRIAL RS-485/CAN/RELAY/PICO MODULES
# ============================================================================
_WS_INTEREST_RE = re.compile(
    r"(RS485|RS232|Modbus|CAN|Relay|ADC|DAC|Pico|Sensor|Thermal|TOF|UV|Gas|Soil|Weather|Stepper|Servo|Motor|UPS|Current|Power|OLED|e-Paper|IO|Expander|Thermocouple|RTD|4-20mA)",
    re.I,
)
_WS_EXCLUDE_RE = re.compile(
    r"(^File:|^Category:|^Template:|Case|Enclosure|Adapter|Cable|Bracket|Power_Supply|USB_HUB|Compute_Module|Jetson|Luckfox|ESP32-S3-Touch|STM32|NUCLEO|Open\d|Core\d|EVK|BPI-|Orange_Pi)",
    re.I,
)


def fetch_waveshare_wiki_titles(max_pages: int = 2000) -> list[str]:
    """Fetches Waveshare MediaWiki page titles via official /w/api.php (cached to disk)."""
    cache_file = CACHE_DIR / "waveshare_wiki_titles.json"
    if cache_file.exists() and cache_file.stat().st_size > 200:
        return json.loads(cache_file.read_text(encoding="utf-8"))
    titles: list[str] = []
    cont = ""
    for _ in range(5):
        url = "https://www.waveshare.com/w/api.php?action=query&list=allpages&aplimit=500&format=json"
        if cont:
            url += "&apcontinue=" + urllib.parse.quote(cont)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=20) as r:
                data = json.loads(r.read().decode("utf-8", errors="replace"))
            pages = data.get("query", {}).get("allpages", [])
            titles.extend(p["title"] for p in pages if p.get("title"))
            cont = data.get("continue", {}).get("apcontinue", "")
            if not cont or len(titles) >= max_pages:
                break
        except Exception as e:
            print(f"    [warn] Waveshare wiki fetch stopped: {e}")
            break
    if titles:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(json.dumps(titles), encoding="utf-8")
    return titles


def build_waveshare_wiki_catalog(
    seen_titles: set[str],
    existing_pns: set[str],
) -> tuple[list[dict[str, Any]], list[str]]:
    titles = fetch_waveshare_wiki_titles()
    results: list[dict[str, Any]] = []
    for raw_t in titles:
        if _WS_EXCLUDE_RE.search(raw_t) or not _WS_INTEREST_RE.search(raw_t):
            continue
        # Focus on high-value Pico, Industrial RS-485/CAN/Modbus/Relay, and Sensor pages
        if not re.search(r"Pico|RS485|Modbus|CAN|Relay|ADC|DAC|Sensor|TOF|Thermal|Soil|Weather|4-20mA|Current|Motor|Stepper|Servo|Thermocouple", raw_t, re.I):
            continue
        clean = raw_t.replace("_", " ").strip()
        full_title = f"Waveshare {clean}" if not clean.lower().startswith("waveshare") else clean
        tkey = re.sub(r"[^a-z0-9]", "", full_title.lower())
        pn = re.sub(r"[^A-Za-z0-9-]", "-", raw_t)[:48].strip("-")
        pn_key = re.sub(r"[^A-Z0-9]", "", pn.upper())
        if tkey in seen_titles or pn_key in existing_pns:
            continue
        seen_titles.add(tkey)
        existing_pns.add(pn_key)

        low = clean.lower()
        wiki_url = f"https://www.waveshare.com/wiki/{urllib.parse.quote(raw_t.replace(' ', '_'))}"
        is_485 = "rs485" in low or "modbus" in low
        is_can = "can" in low and "scan" not in low
        is_relay = "relay" in low
        is_adc = "adc" in low or "dac" in low or "ads1" in low or "4-20ma" in low

        if is_485:
            pin_reqs = [
                _pin_req("tx", "UART0 TX", "uart_tx", 0, UART_TX_GPIOS),
                _pin_req("rx", "UART0 RX", "uart_rx", 1, UART_RX_GPIOS),
                _pin_req("de_re", "RS-485 DE/RE", "digital_out", 2, ALL_GPIOS, required=False),
            ]
            cat = CAT_INDUSTRIAL
            kind = "analog_sensor"
            drv = "modbus_rtu"
        elif is_relay:
            pin_reqs = [_pin_req("relay", "Relay Control Input", "digital_out", 14, ALL_GPIOS)]
            cat = "Switching & Relays"
            kind = "relay_switch"
            drv = "digital_out"
        elif is_can:
            pin_reqs = [
                _pin_req("sck", "SPI0 SCK", "digital_out", 18, SPI_SCK_GPIOS),
                _pin_req("mosi", "SPI0 MOSI", "digital_out", 19, SPI_TX_GPIOS),
                _pin_req("miso", "SPI0 MISO", "digital_in", 16, SPI_RX_GPIOS),
                _pin_req("cs", "SPI0 CS", "digital_out", 17, ALL_GPIOS),
            ]
            cat = CAT_INDUSTRIAL
            kind = "analog_sensor"
            drv = "mcp2515_spi"
        elif is_adc or "i2c" in low or "sensor" in low or "thermal" in low or "tof" in low:
            pin_reqs = [
                _pin_req("sda", "I2C SDA", "i2c_sda", 4, I2C_SDA_GPIOS),
                _pin_req("scl", "I2C SCL", "i2c_scl", 5, I2C_SCL_GPIOS),
            ]
            cat = "ADC, DAC & IO Expanders" if is_adc else "Sensors & Breakouts"
            kind = "analog_sensor"
            drv = "i2c_generic"
        else:
            pin_reqs = [_pin_req("signal", "Control / Signal Pin", "pwm" if ("motor" in low or "servo" in low or "stepper" in low) else "digital_out", 14, ALL_GPIOS)]
            cat = "Motors, Servos & Actuators" if ("motor" in low or "servo" in low or "stepper" in low) else "Sensors & Breakouts"
            kind = "pwm_output" if ("motor" in low or "servo" in low or "stepper" in low) else "analog_sensor"
            drv = "generic_io"

        pin_guide = [
            make_guide_row("VCC", "Pico 3V3 (Pin 36)", "power", "3.3V logic power (verify Waveshare Wiki for 5V/24V industrial supply rails!)."),
            make_guide_row("GND", "Pico GND (Pin 38)", "ground", "Common ground."),
        ]
        for pr in pin_reqs:
            pin_guide.append(make_guide_row(pr["label"], f"Pico GP{pr['recommended_gpio']}", "gpio", f"Waveshare {clean} ({pr['mode']}).", pin_role=pr["role"]))

        results.append({
            "id": f"wswiki_{_slugify(raw_t)[:50]}",
            "name": full_title[:96],
            "manufacturer": "Waveshare",
            "part_number": pn,
            "category": cat,
            "kind": kind,
            "description": f"Waveshare hardware module with official Wiki schematics, pinout tables, and Raspberry Pi / Pico code examples ({clean}).",
            "supply_voltage": "3.3V Logic (Verify Wiki for External Load Power)",
            "wiring_notes": f"See official Waveshare Wiki ({wiki_url}) for full jumper/DIP switch and pinout table.",
            "formula_description": f"Waveshare Wiki · {clean[:48]}",
            "driver_hint": drv,
            "purchase_url": wiki_url,
            "vendor": "Waveshare",
            "datasheet_url": wiki_url,
            "image_url": None,
            "i2c_addresses": [],
            "source": "Waveshare Wiki",
            "verification": "schematic",
            "form_factor": "module",
            "electrical_value": "Waveshare Wiki",
            "is_inline_part": False,
            "pin_requirements": pin_reqs,
            "pin_guide": pin_guide,
            "companion_hardware": [],
            "default_inline_components": [],
            "default_config": _cfg("state" if is_relay else "raw", min_value=0.0, max_value=1.0 if is_relay else 100.0, poll_interval_ms=2000),
            "secondary_unit": None,
            "custom": False,
        })

    return results, titles


# ============================================================================
# 5. EXISTING-BRAND CROSS-ENRICHMENT ENGINE (ZEPHYR + CIRCUITPYTHON + WAVESHARE)
# ============================================================================
def build_cross_enrichment_tables(waveshare_titles: list[str]) -> dict[str, Any]:
    """Loads Zephyr 523 sensor bindings + 609 CircuitPython drivers + Waveshare Wiki index."""
    zephyr_map: dict[str, dict[str, str]] = {}
    cp_map: dict[str, str] = {}
    ws_map: dict[str, str] = {}

    # 1. Zephyr RTOS dts/bindings/sensor/*.yaml (sparse clone — fast!)
    try:
        z_repo = _ensure_sparse_repo(
            "zephyr-sensor-bindings",
            "https://github.com/zephyrproject-rtos/zephyr.git",
            ["dts/bindings/sensor"],
        )
        sdir = z_repo / "dts" / "bindings" / "sensor"
        if sdir.exists():
            for ypath in sdir.glob("*.yaml"):
                stem = ypath.stem
                if "," not in stem or stem.endswith("-common"):
                    continue
                vendor_tok, chip_tok = stem.split(",", 1)
                chip_key = re.sub(r"[^a-z0-9]", "", chip_tok.lower())
                if len(chip_key) < 4:
                    continue
                try:
                    head = ypath.read_text(encoding="utf-8", errors="replace")[:700]
                except Exception:
                    head = ""
                bus = "i2c" if "i2c-device.yaml" in head else ("spi" if "spi-device.yaml" in head else "")
                doc_url = f"https://github.com/zephyrproject-rtos/zephyr/blob/main/dts/bindings/sensor/{ypath.name}"
                zephyr_map[chip_key] = {"vendor": vendor_tok, "chip": chip_tok, "bus": bus, "url": doc_url}
    except Exception as e:
        print(f"    [warn] Zephyr bindings cross-enrich skipped: {e}")

    # 2. Adafruit CircuitPython Bundle (421) + Community Bundle (188) = 609 drivers!
    for fname, url in (
        ("cp_adafruit_gitmodules.txt", "https://raw.githubusercontent.com/adafruit/Adafruit_CircuitPython_Bundle/main/.gitmodules"),
        ("cp_community_gitmodules.txt", "https://raw.githubusercontent.com/adafruit/CircuitPython_Community_Bundle/main/.gitmodules"),
    ):
        try:
            raw = _fetch_text_cached(fname, url)
            for m in re.finditer(r"url\s*=\s*(https://github\.com/[^\s]+?)(?:\.git)?\s*$", raw, re.M):
                gh = m.group(1).strip()
                rname = gh.rsplit("/", 1)[-1]
                # Extract chip token after CircuitPython_
                mc = re.search(r"CircuitPython_([A-Za-z0-9_]+)", rname, re.I)
                if mc:
                    tok = re.sub(r"[^a-z0-9]", "", mc.group(1).lower())
                    if len(tok) >= 4 and tok not in ("busdevice", "register", "requests", "ticks", "typing", "display", "framebuf"):
                        cp_map[tok] = gh
        except Exception as e:
            print(f"    [warn] CircuitPython bundle {fname} skipped: {e}")

    # 3. Waveshare Wiki lookup by normalized title tokens
    for t in waveshare_titles:
        norm = re.sub(r"[^a-z0-9]", "", t.lower())
        if len(norm) >= 6:
            ws_map[norm] = f"https://www.waveshare.com/wiki/{urllib.parse.quote(t.replace(' ', '_'))}"

    return {"zephyr": zephyr_map, "circuitpython": cp_map, "waveshare": ws_map}


def apply_cross_enrichment(all_items: list[dict[str, Any]], tables: dict[str, Any]) -> tuple[int, int]:
    """
    Upgrades existing catalog items (missing datasheets & inferred trust tiers) using
    Zephyr 523 verified sensor schemas, 609 CircuitPython drivers, and Waveshare Wiki docs.
    Returns (datasheets_filled, upgraded_to_schematic).
    """
    zephyr_map: dict[str, dict[str, str]] = tables.get("zephyr", {})
    cp_map: dict[str, str] = tables.get("circuitpython", {})
    ws_map: dict[str, str] = tables.get("waveshare", {})

    # Pre-filter to alphanumeric chip tokens >= 4 chars containing at least 1 digit (avoids generic English words like "temp"/"light")
    z_keys = {k: v for k, v in zephyr_map.items() if any(ch.isdigit() for ch in k) and len(k) >= 4}
    cp_keys = {k: v for k, v in cp_map.items() if any(ch.isdigit() for ch in k) and len(k) >= 4}

    ds_filled = 0
    upgraded = 0
    for item in all_items:
        if item.get("is_inline_part") or item.get("form_factor") == "appliance":
            continue
        name = str(item.get("name") or "")
        pn = str(item.get("part_number") or "")
        mfr = str(item.get("manufacturer") or "")
        tokens = set(re.findall(r"[a-z0-9]{4,16}", f"{name} {pn}".lower()))

        matched_url: str | None = None
        # 1. Waveshare Wiki match for existing Pi Hut / indirect Waveshare items
        if "waveshare" in f"{name} {mfr}".lower() and not item.get("datasheet_url"):
            norm_n = re.sub(r"[^a-z0-9]", "", re.sub(r"waveshare", "", name, flags=re.I).lower())
            if norm_n in ws_map:
                matched_url = ws_map[norm_n]

        # 2. Zephyr verified sensor binding match
        if not matched_url:
            for tok in tokens:
                if tok in z_keys:
                    matched_url = z_keys[tok]["url"]
                    break

        # 3. CircuitPython official driver match
        if not matched_url:
            for tok in tokens:
                if tok in cp_keys:
                    matched_url = cp_keys[tok]
                    break

        if matched_url:
            if not item.get("datasheet_url"):
                item["datasheet_url"] = matched_url
                ds_filled += 1
            if item.get("verification") == "inferred":
                item["verification"] = "schematic"
                upgraded += 1

    return ds_filled, upgraded
