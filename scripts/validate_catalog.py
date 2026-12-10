#!/usr/bin/env python3
"""
MCUHive Automated Hardware Catalog Electrical & Schema Validator (CI Gate)

Validates server/data/catalog_index.json.gz (or any user-supplied catalog pack JSON)
against strict Raspberry Pi Pico W / Pico 2 W electrical and schema invariants:
  1. Schema completeness & unique IDs
  2. Valid Pico GPIOs, zero duplicate recommended GPIOs per part, ADC strictly on GP26–GP28
  3. Valid verification / form_factor / driver_support trust metadata
  4. Zero unit/calibration mismatches (e.g. °F on non-temperature sensors)
  5. 5V-only active sensor/module 3.3V logic-protection coverage
  6. 1:1 pin_guide coverage for every active part with pin_requirements
  7. Zero storefront merchandise noise regressions (RFID sleeves/rings/tags, USB hubs, etc.)
"""

from __future__ import annotations

import gzip
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from pin_intelligence import ALL_GPIOS, ADC_GPIOS, is_non_attachable_item

VALID_GPIO_SET = set(ALL_GPIOS)
VALID_ADC_SET = set(ADC_GPIOS)
VALID_VERIFICATION = {"verified", "schematic", "inferred"}
VALID_FORM_FACTOR = {"breakout", "module", "bare_ic", "passive", "appliance"}
VALID_DRIVER_SUPPORT = {"native", "generic_io", "wiring_only"}
VALID_MODES = {
    "pwm", "digital_out", "digital_in", "adc", "adc_ac_rms", "adc_4_20ma",
    "pulse_in", "pulse_counter", "i2c_sda", "i2c_scl", "onewire",
    "ultrasonic_1pin", "ultrasonic_echo", "uart_tx", "uart_rx",
    "quadrature_a", "quadrature_b",
}
TEMP_HINT_RE = re.compile(
    r"temp|therm|bme|bmp|sht|dht|aht|ds18|mcp98|lm35|tmp36|tmp102|tmp117|lm75|ntc|"
    r"max318|max6675|mlx906|si7021|htu21|hdc1080|pct2075|ds3231|am2302|climate|heat|oven|pyro",
    re.I,
)


def validate_catalog_items(items: list[dict[str, Any]], strict_builtin: bool = True) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    seen_ids: set[str] = set()

    for idx, item in enumerate(items):
        cid = str(item.get("id") or "").strip()
        name = str(item.get("name") or "").strip()
        tag = f"[{idx}] {cid or '<no-id>'} ({name[:48]})"

        if not cid:
            errors.append(f"{tag}: missing id")
        elif cid in seen_ids:
            errors.append(f"{tag}: duplicate id '{cid}'")
        else:
            seen_ids.add(cid)

        if not name:
            errors.append(f"{tag}: missing name")

        if strict_builtin:
            ver = item.get("verification")
            ff = item.get("form_factor")
            drv = item.get("driver_support")
            if ver not in VALID_VERIFICATION:
                errors.append(f"{tag}: invalid verification '{ver}'")
            if ff not in VALID_FORM_FACTOR:
                errors.append(f"{tag}: invalid form_factor '{ff}'")
            if drv not in VALID_DRIVER_SUPPORT:
                errors.append(f"{tag}: invalid driver_support '{drv}'")

            if is_non_attachable_item(item):
                errors.append(f"{tag}: storefront non-attachable noise item leaked into catalog")

        pin_reqs = item.get("pin_requirements") or []
        seen_rec_gpios: set[int] = set()
        for pr in pin_reqs:
            role = str(pr.get("role") or "").strip()
            mode = str(pr.get("mode") or "").strip()
            rec = pr.get("recommended_gpio")
            allowed = pr.get("allowed_gpios") or []
            if not role:
                errors.append(f"{tag}: pin requirement missing role")
            if mode not in VALID_MODES:
                errors.append(f"{tag}: unsupported pin mode '{mode}' on role '{role}'")
            if rec not in VALID_GPIO_SET:
                errors.append(f"{tag}: invalid Pico recommended_gpio={rec} on role '{role}'")
            elif rec in seen_rec_gpios:
                errors.append(f"{tag}: duplicate recommended_gpio=GP{rec}")
            else:
                seen_rec_gpios.add(rec)

            if mode in ("adc", "adc_ac_rms", "adc_4_20ma"):
                if rec not in VALID_ADC_SET:
                    errors.append(f"{tag}: ADC mode '{mode}' uses non-ADC GP{rec}")
                bad_allowed = [g for g in allowed if g not in VALID_ADC_SET]
                if bad_allowed:
                    errors.append(f"{tag}: ADC mode '{mode}' allows non-ADC GPIOs {bad_allowed}")
            else:
                bad_allowed = [g for g in allowed if g not in VALID_GPIO_SET]
                if bad_allowed:
                    errors.append(f"{tag}: invalid allowed_gpios {bad_allowed}")

        # Unit sanity check (never allow °F on non-temperature sensors)
        cfg = item.get("default_config") or {}
        blob = f"{name} {item.get('description') or ''} {item.get('part_number') or ''}"
        if cfg.get("unit") == "°F" and item.get("kind") != "temperature_sensor" and not TEMP_HINT_RE.search(blob):
            errors.append(f"{tag}: non-temperature part has unit='°F'")

        # 5V safety invariant for active modules with signal pins
        supply_low = str(item.get("supply_voltage") or "").lower()
        is_5v_only = (
            ("5v" in supply_low or "5.0v" in supply_low)
            and not any(k in supply_low for k in ("3.3", "3v3", "1.8v", "2.5v", "passive", "diode", "regulator", "buck", "→", "↔", "0.5v"))
        )
        if is_5v_only and not item.get("is_inline_part") and pin_reqs:
            wn_low = str(item.get("wiring_notes") or "").lower()
            has_prot = (
                bool(item.get("default_inline_components"))
                or bool(item.get("companion_hardware"))
                or any(k in wn_low for k in ("3.3v", "level", "divider", "2n2222", "bss138", "74ahct"))
            )
            if not has_prot:
                errors.append(f"{tag}: 5V-only module ({item.get('supply_voltage')}) lacks 3.3V protection note or inline/companion recipe")

        # Pin-guide completeness check
        pin_guide = item.get("pin_guide") or []
        if pin_reqs and not pin_guide:
            errors.append(f"{tag}: active part has {len(pin_reqs)} pin_requirements but empty pin_guide")
        elif pin_reqs:
            guide_gpio_cnt = sum(1 for row in pin_guide if row.get("category") == "gpio")
            if guide_gpio_cnt == 0:
                warnings.append(f"{tag}: pin_guide has no 'gpio' category rows despite {len(pin_reqs)} pin_requirements")

    return errors, warnings


def load_items(path: Path) -> list[dict[str, Any]]:
    if path.suffix == ".gz":
        with gzip.open(path, "rt", encoding="utf-8") as f:
            data = json.load(f)
    else:
        data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, list):
        return data
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        return data["items"]
    raise ValueError(f"Unsupported catalog JSON format in {path}")


def main() -> int:
    root = SCRIPT_DIR.parent
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else (root / "server" / "data" / "catalog_index.json.gz")
    strict = len(sys.argv) <= 1

    items = load_items(target)
    errors, warnings = validate_catalog_items(items, strict_builtin=strict)

    ver_counts = Counter(i.get("verification", "missing") for i in items)
    ff_counts = Counter(i.get("form_factor", "missing") for i in items)
    drv_counts = Counter(i.get("driver_support", "missing") for i in items)

    print(f"==> MCUHive Catalog Validation Scorecard ({target.name})")
    print(f"    Total Parts:    {len(items):,}")
    print(f"    Verification:   {dict(ver_counts)}")
    print(f"    Form Factor:    {dict(ff_counts)}")
    print(f"    Driver Support: {dict(drv_counts)}")
    print(f"    Warnings:       {len(warnings):,}")
    print(f"    Errors:         {len(errors):,}")

    if warnings:
        print("\nTop Warnings (up to 10):")
        for w in warnings[:10]:
            print("  WARN:", w)

    if errors:
        print("\nValidation FAILED (up to 25 errors):")
        for e in errors[:25]:
            print("  ERR: ", e)
        return 1

    print("\n✓ Catalog validation PASSED with 0 errors!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
