# MCUHive Base Agent for Raspberry Pi Pico W / Pico 2 W (MicroPython)
# Supports:
# - Zero-touch flash config-block bootstrap (patched UF2 sector) OR local config.json
# - Site-bound WebSocket authentication (device_id + site_id + token)
# - Dynamic pin, PWM, ADC, I2C, 1-Wire (DS18B20), NeoPixel, and Tachometer RPM binding
# - Live I2C bus scanning, interactive pin-test mode, and OTA agent/driver self-updates
# - Phase 5: Hardware watchdog timer, reboot diagnostics, and autonomous disconnected edge failsafes

import gc
import json
import math
import os
import struct
import time
import machine
import network
from ws_client import WebSocketClient, WebSocketClosed

try:
    import drivers
except ImportError:
    drivers = None

FIRMWARE_VERSION = "0.8.0-mpy"
CONFIG_PATH = "config.json"
FAILSAFE_PATH = "failsafe.json"
BOOT_STATE_PATH = "boot_state.json"
UF2_CFG_MAGIC = b"MCUHIVE_CFG1\x00"


def detect_reset_reason():
    try:
        cause = machine.reset_cause()
        if cause == getattr(machine, "WDT_RESET", -1):
            return "watchdog"
        if cause == getattr(machine, "PWRON_RESET", -1):
            return "power_on"
        if cause == getattr(machine, "SOFT_RESET", -1):
            return "soft_reset"
        if cause == getattr(machine, "DEEPSLEEP_RESET", -1):
            return "deep_sleep"
    except Exception:
        pass
    return "unknown"


def increment_boot_count():
    count = 0
    try:
        with open(BOOT_STATE_PATH, "r") as f:
            count = int(json.load(f).get("boot_count", 0))
    except Exception:
        pass
    count += 1
    try:
        with open(BOOT_STATE_PATH, "w") as f:
            json.dump({"boot_count": count}, f)
    except Exception:
        pass
    return count


def save_local_failsafe(components_list, safety_cfg, telemetry_ms=None):
    try:
        payload = {"components": components_list, "safety": safety_cfg}
        if telemetry_ms is not None:
            payload["telemetry_interval_ms"] = int(telemetry_ms)
        with open(FAILSAFE_PATH, "w") as f:
            json.dump(payload, f)
    except Exception as e:
        print("Failed saving local failsafe.json:", e)


def load_local_failsafe():
    try:
        with open(FAILSAFE_PATH, "r") as f:
            return json.load(f)
    except Exception:
        return None


def eval_local_curve(val, points):
    if not points:
        return 0.0
    pts = sorted(points, key=lambda p: p[0])
    if val <= pts[0][0]:
        return float(pts[0][1])
    if val >= pts[-1][0]:
        return float(pts[-1][1])
    for i in range(len(pts) - 1):
        x0, y0 = float(pts[i][0]), float(pts[i][1])
        x1, y1 = float(pts[i + 1][0]), float(pts[i + 1][1])
        if x0 <= val <= x1:
            if abs(x1 - x0) < 1e-6:
                return y1
            return y0 + ((val - x0) / (x1 - x0)) * (y1 - y0)
    return float(pts[-1][1])


def feed_wdt(wdt):
    if wdt is not None:
        try:
            wdt.feed()
        except Exception:
            pass


def detect_board_type():
    try:
        m = os.uname().machine.lower()
        if "rp2350" in m or "pico 2" in m:
            return "pico_2_w"
    except Exception:
        pass
    return "pico_w"


def _bootstrap_config_from_uf2_flash():
    """If a custom MCUHive-patched UF2 wrote config to the reserved top flash sector, extract it to config.json."""
    try:
        import uctypes
        board = detect_board_type()
        addr = 0x103FF000 if board == "pico_2_w" else 0x101FF000
        hdr = uctypes.bytes_at(addr, 21)
        if not hdr.startswith(UF2_CFG_MAGIC):
            return None
        length, _crc = struct.unpack("<II", hdr[13:21])
        if length == 0 or length > 3800:
            return None
        raw = uctypes.bytes_at(addr + 21, length)
        cfg = json.loads(raw.decode("utf-8"))
        with open(CONFIG_PATH, "w") as f:
            json.dump(cfg, f)
        print("Bootstrapped config.json from MCUHive UF2 flash sector!")
        return cfg
    except Exception:
        return None


def load_config():
    try:
        with open(CONFIG_PATH, "r") as f:
            return json.load(f)
    except OSError:
        cfg = _bootstrap_config_from_uf2_flash()
        if cfg is not None:
            return cfg
        raise


class HardwareManager:
    """Dynamically binds GPIO, PWM, ADC, I2C, 1-Wire, NeoPixel, and Tach pins from server sync_config."""

    def __init__(self):
        self.components = {}
        self.handles = {}
        self.i2c_buses = {}  # component_id -> SoftI2C
        self.uart_buses = {}  # component_id -> (UART, de_pin_or_None)
        self.driver_states = {}  # component_id -> per-driver state dict (e.g. gyro angles & bias)
        self.setpoints = {}
        self.pulse_deadlines = {}  # component_id -> (ticks_ms_deadline, phase)
        self.pulse_counts = {}
        self.total_pulses = {}  # cumulative debounced pulse counters (rain buckets, flow meters)
        self.last_edge_ms = {}  # per-GPIO debounce timestamp for pulse_counter
        self.last_pulse_ms = {}
        self.quad_counts = {}  # component_id -> signed quadrature step count
        self.quad_prev_ab = {}  # component_id -> 2-bit previous (A<<1)|B state
        self.quad_last_counts = {}  # component_id -> previous telemetry count (for velocity cnt/s)
        self.quad_last_ms = {}
        self._hw_sig = None
        self.led = None
        try:
            self.led = machine.Pin("LED", machine.Pin.OUT)
        except Exception:
            pass

    def set_status_led(self, on):
        if self.led is not None:
            try:
                self.led.value(1 if on else 0)
            except Exception:
                pass

    def _release_all(self):
        for comp_handles in self.handles.values():
            for h in comp_handles.values():
                if hasattr(h, "deinit"):
                    try:
                        h.deinit()
                    except Exception:
                        pass
                if hasattr(h, "irq"):
                    try:
                        h.irq(handler=None)
                    except Exception:
                        pass
        self.handles.clear()
        self.i2c_buses.clear()
        for u_item in self.uart_buses.values():
            try:
                if hasattr(u_item[0], "deinit"):
                    u_item[0].deinit()
            except Exception:
                pass
        self.uart_buses.clear()
        self.driver_states.clear()
        self.pulse_deadlines.clear()
        self.pulse_counts.clear()
        self.total_pulses.clear()
        self.last_edge_ms.clear()
        self.last_pulse_ms.clear()
        self.quad_counts.clear()
        self.quad_prev_ab.clear()
        self.quad_last_counts.clear()
        self.quad_last_ms.clear()

    def _compute_hw_sig(self, components_list):
        sig = []
        for comp in components_list or []:
            cfg = comp.get("config") or {}
            pins = [
                (int(b["gpio"]), b.get("role", ""), b.get("mode", ""))
                for b in (comp.get("pins") or [])
            ]
            sig.append((
                comp.get("id", ""),
                comp.get("catalog_id") or "",
                comp.get("hardware_label") or "",
                comp.get("kind") or "",
                tuple(pins),
                cfg.get("pwm_freq_hz"),
                bool(cfg.get("invert", False)),
            ))
        return tuple(sig)

    def apply_config(self, components_list):
        sig = self._compute_hw_sig(components_list)
        if sig == self._hw_sig and self.components:
            # Wiring/driver config unchanged (e.g. live polling rate or label update):
            # refresh metadata without resetting I2C buses or gyro angle integrators!
            self.components = {comp["id"]: comp for comp in components_list}
            return
        self._release_all()
        self._hw_sig = sig
        self.components = {}
        for comp in components_list:
            cid = comp["id"]
            self.components[cid] = comp
            cfg = comp.get("config", {})
            state = comp.get("state", {})
            comp_handles = {}
            sda_gpio = None
            scl_gpio = None
            uart_tx_gpio = None
            uart_rx_gpio = None
            de_re_pin = None
            quad_a_pin = None
            quad_b_pin = None

            for binding in comp.get("pins", []):
                gpio = int(binding["gpio"])
                role = binding["role"]
                mode = binding["mode"]
                try:
                    if mode == "pwm":
                        pwm = machine.PWM(machine.Pin(gpio))
                        pwm.freq(int(cfg.get("pwm_freq_hz") or 25000))
                        pwm.duty_u16(0)
                        comp_handles[role] = pwm
                    elif mode == "digital_out":
                        pin = machine.Pin(gpio, machine.Pin.OUT)
                        pin.value(1 if cfg.get("invert") else 0)
                        comp_handles[role] = pin
                        if role in ("de_re", "de", "rs485_de"):
                            de_re_pin = pin
                    elif mode == "digital_in":
                        pin = machine.Pin(gpio, machine.Pin.IN, machine.Pin.PULL_UP)
                        comp_handles[role] = pin
                    elif mode in ("adc", "adc_ac_rms", "adc_4_20ma"):
                        comp_handles[role] = machine.ADC(machine.Pin(gpio))
                    elif mode == "quadrature_a":
                        pin = machine.Pin(gpio, machine.Pin.IN, machine.Pin.PULL_UP)
                        comp_handles[role] = pin
                        quad_a_pin = pin
                    elif mode == "quadrature_b":
                        pin = machine.Pin(gpio, machine.Pin.IN, machine.Pin.PULL_UP)
                        comp_handles[role] = pin
                        quad_b_pin = pin
                    elif mode == "pulse_in":
                        pin = machine.Pin(gpio, machine.Pin.IN, machine.Pin.PULL_UP)
                        self.pulse_counts[gpio] = 0
                        self.last_pulse_ms[gpio] = time.ticks_ms()

                        def _make_irq(g):
                            def _cb(_p):
                                self.pulse_counts[g] = self.pulse_counts.get(g, 0) + 1
                            return _cb

                        pin.irq(trigger=machine.Pin.IRQ_FALLING, handler=_make_irq(gpio))
                        comp_handles[role] = pin
                    elif mode == "pulse_counter":
                        # Debounced falling-edge IRQ for anemometers (Davis 6410 / SparkFun / Misol) & rain buckets
                        pin = machine.Pin(gpio, machine.Pin.IN, machine.Pin.PULL_UP)
                        self.pulse_counts[gpio] = 0
                        self.total_pulses[gpio] = 0
                        self.last_edge_ms[gpio] = 0
                        self.last_pulse_ms[gpio] = time.ticks_ms()

                        def _make_deb_irq(g):
                            def _cb(_p):
                                now = time.ticks_ms()
                                if time.ticks_diff(now, self.last_edge_ms.get(g, 0)) >= 15:
                                    self.last_edge_ms[g] = now
                                    self.pulse_counts[g] = self.pulse_counts.get(g, 0) + 1
                                    self.total_pulses[g] = self.total_pulses.get(g, 0) + 1
                            return _cb

                        pin.irq(trigger=machine.Pin.IRQ_FALLING, handler=_make_deb_irq(gpio))
                        comp_handles[role] = pin
                    elif mode == "uart_tx":
                        uart_tx_gpio = gpio
                    elif mode == "uart_rx":
                        uart_rx_gpio = gpio
                    elif mode == "i2c_sda":
                        sda_gpio = gpio
                    elif mode == "i2c_scl":
                        scl_gpio = gpio
                    elif mode == "onewire":
                        comp_handles[role] = gpio
                    elif mode in ("ultrasonic_1pin", "ultrasonic_echo"):
                        comp_handles[role] = machine.Pin(gpio, machine.Pin.IN)
                    else:
                        comp_handles[role] = machine.Pin(gpio, machine.Pin.IN)
                except Exception as e:
                    print("MCUHive pin bind error GP{}: {}".format(gpio, e))

            if sda_gpio is not None and scl_gpio is not None and drivers is not None:
                try:
                    self.i2c_buses[cid] = drivers.make_i2c(sda_gpio, scl_gpio)
                except Exception as e:
                    print("MCUHive I2C init error on GP{}/GP{}: {}".format(sda_gpio, scl_gpio, e))

            if uart_tx_gpio is not None or uart_rx_gpio is not None:
                try:
                    ident_u = "{} {} {}".format(
                        comp.get("catalog_id") or "",
                        comp.get("hardware_label") or "",
                        comp.get("name") or "",
                    ).lower()
                    u_id = 1 if (uart_tx_gpio in (4, 8) or uart_rx_gpio in (5, 9)) else 0
                    baud = (
                        115200 if "epever" in ident_u else (
                            38400 if "bronkhorst" in ident_u else (
                                19200 if ("davis" in ident_u or "victron" in ident_u or "alicat" in ident_u) else (
                                    4800 if "soil" in ident_u else 9600
                                )
                            )
                        )
                    )
                    kwargs = {"baudrate": baud}
                    if uart_tx_gpio is not None:
                        kwargs["tx"] = machine.Pin(uart_tx_gpio)
                    if uart_rx_gpio is not None:
                        kwargs["rx"] = machine.Pin(uart_rx_gpio)
                    u = machine.UART(u_id, **kwargs)
                    self.uart_buses[cid] = (u, de_re_pin, baud)
                    st_u = self.driver_states.setdefault(cid, {})
                    st_u["mb_baud"] = baud
                except Exception as e:
                    print("MCUHive UART init error on TX={} RX={}: {}".format(uart_tx_gpio, uart_rx_gpio, e))

            if quad_a_pin is not None and quad_b_pin is not None:
                self.quad_counts[cid] = 0
                self.quad_last_counts[cid] = 0
                self.quad_last_ms[cid] = time.ticks_ms()
                self.quad_prev_ab[cid] = (quad_a_pin.value() << 1) | quad_b_pin.value()
                _QLUT = (0, -1, 1, 0, 1, 0, 0, -1, -1, 0, 0, 1, 0, 1, -1, 0)

                def _make_quad_irq(comp_id, pa, pb):
                    def _qcb(_p):
                        cur = (pa.value() << 1) | pb.value()
                        prev = self.quad_prev_ab.get(comp_id, cur)
                        d = _QLUT[(prev << 2) | cur]
                        if d:
                            self.quad_counts[comp_id] = self.quad_counts.get(comp_id, 0) + d
                        self.quad_prev_ab[comp_id] = cur
                    return _qcb

                q_handler = _make_quad_irq(cid, quad_a_pin, quad_b_pin)
                trig = machine.Pin.IRQ_RISING | machine.Pin.IRQ_FALLING
                quad_a_pin.irq(trigger=trig, handler=q_handler)
                quad_b_pin.irq(trigger=trig, handler=q_handler)

            self.handles[cid] = comp_handles
            sp = state.get("setpoint")
            # Never replay momentary pulse triggers (e.g., coffee-maker button taps) on reboot or reconnect!
            if sp is not None and not int(cfg.get("pulse_ms") or 0):
                self.apply_setpoint(cid, float(sp))

    def _is_servo(self, comp):
        cfg = comp.get("config") or {}
        if int(cfg.get("pwm_freq_hz") or 0) == 50:
            return True
        ident = "{} {} {}".format(
            comp.get("catalog_id") or "",
            comp.get("hardware_label") or "",
            comp.get("name") or "",
        ).lower()
        return "servo" in ident or "sg90" in ident or "mg90" in ident

    def _servo_duty_u16(self, frac, invert=False):
        f = max(0.0, min(1.0, (1.0 - frac) if invert else frac))
        # Standard 50 Hz hobby servo pulse width: 500 us (0 deg) .. 2400 us (180 deg) in 20,000 us period
        pulse_us = 500.0 + f * 1900.0
        return int((pulse_us / 20000.0) * 65535.0)

    def apply_setpoint(self, component_id, value):
        comp = self.components.get(component_id)
        if not comp:
            return False
        self.setpoints[component_id] = value
        cfg = comp.get("config", {})
        cat_id = comp.get("catalog_id") or ""
        min_v = float(cfg.get("min_value", 0.0))
        max_v = float(cfg.get("max_value", 100.0))
        invert = bool(cfg.get("invert", False))
        frac = 0.0
        if max_v > min_v:
            frac = max(0.0, min(1.0, (value - min_v) / (max_v - min_v)))

        # Allow zeroing integrated gyroscope angles or cumulative rain-bucket pulse counters (value == 0)
        if comp.get("kind") == "analog_sensor":
            if component_id in self.driver_states and "angles" in self.driver_states[component_id]:
                st = self.driver_states[component_id]
                st["angles"] = [0.0, 0.0, 0.0]
                st["last_ms"] = time.ticks_ms()
                return True
            for b in comp.get("pins", []):
                if b.get("mode") == "pulse_counter":
                    g = int(b["gpio"])
                    self.total_pulses[g] = 0
                    self.pulse_counts[g] = 0
                    return True
                if b.get("mode") in ("quadrature_a", "quadrature_b"):
                    self.quad_counts[component_id] = 0
                    self.quad_last_counts[component_id] = 0
                    self.quad_last_ms[component_id] = time.ticks_ms()
                    return True

        # Specialized I2C / NeoPixel actuators
        if cat_id == "emc2101_fan" and component_id in self.i2c_buses and drivers:
            try:
                drivers.set_emc2101_pwm(self.i2c_buses[component_id], value)
                return True
            except Exception as e:
                print("EMC2101 set error:", e)
        if cat_id == "sparkfun_qwiic_relay" and component_id in self.i2c_buses and drivers:
            try:
                drivers.set_qwiic_relay(self.i2c_buses[component_id], value > 0.5)
                return True
            except Exception as e:
                print("Qwiic relay error:", e)
        ident = "{} {} {}".format(cat_id, comp.get("hardware_label") or "", comp.get("name") or "").lower()
        if "mcp4725" in ident and component_id in self.i2c_buses and drivers:
            try:
                return drivers.set_mcp4725_dac(self.i2c_buses[component_id], value)
            except Exception as e:
                print("MCP4725 set error:", e)
        if "pca9685" in ident and component_id in self.i2c_buses and drivers:
            try:
                st = self.driver_states.setdefault(component_id, {})
                return drivers.set_pca9685_pwm(self.i2c_buses[component_id], value, st)
            except Exception as e:
                print("PCA9685 set error:", e)
        if (cat_id == "neopixel_ws2812b" or "ws2812" in ident or "neopixel" in ident) and drivers:
            for b in comp.get("pins", []):
                try:
                    drivers.set_neopixel_brightness(b["gpio"], value)
                    return True
                except Exception as e:
                    print("NeoPixel error:", e)

        comp_handles = self.handles.get(component_id, {})
        pulse_ms = int(cfg.get("pulse_ms") or 0)
        is_servo = self._is_servo(comp)
        if pulse_ms > 0:
            pulse_ms = max(50, min(10000, pulse_ms))
        self.pulse_deadlines.pop(component_id, None)

        for binding in comp.get("pins", []):
            role = binding["role"]
            mode = binding["mode"]
            handle = comp_handles.get(role)
            if handle is None:
                continue
            if mode == "pwm":
                if is_servo:
                    try:
                        handle.freq(50)
                    except Exception:
                        pass
                    if value > min_v:
                        handle.duty_u16(self._servo_duty_u16(frac, invert))
                        if pulse_ms > 0:
                            self.pulse_deadlines[component_id] = (
                                time.ticks_add(time.ticks_ms(), pulse_ms),
                                "servo_return",
                            )
                    else:
                        handle.duty_u16(self._servo_duty_u16(0.0, invert))
                        self.pulse_deadlines[component_id] = (
                            time.ticks_add(time.ticks_ms(), 450),
                            "servo_relax",
                        )
                else:
                    duty_frac = (1.0 - frac) if invert else frac
                    handle.duty_u16(int(duty_frac * 65535))
                    if pulse_ms > 0 and value > min_v:
                        self.pulse_deadlines[component_id] = (
                            time.ticks_add(time.ticks_ms(), pulse_ms),
                            "pwm_release",
                        )
            elif mode == "digital_out":
                active = value > min_v
                level = (0 if active else 1) if invert else (1 if active else 0)
                handle.value(level)
                if pulse_ms > 0 and active:
                    self.pulse_deadlines[component_id] = (
                        time.ticks_add(time.ticks_ms(), pulse_ms),
                        "digital_release",
                    )
        return True

    def tick_fast(self, wdt=None):
        """High-rate background loop for hardware-timed momentary button/servo releases and rate gyros."""
        if self.pulse_deadlines:
            now_ms = time.ticks_ms()
            for cid, (deadline, phase) in list(self.pulse_deadlines.items()):
                if time.ticks_diff(now_ms, deadline) < 0:
                    continue
                comp = self.components.get(cid)
                if not comp:
                    self.pulse_deadlines.pop(cid, None)
                    continue
                cfg = comp.get("config") or {}
                min_v = float(cfg.get("min_value", 0.0))
                invert = bool(cfg.get("invert", False))
                comp_handles = self.handles.get(cid, {})
                if phase == "digital_release":
                    self.pulse_deadlines.pop(cid, None)
                    for b in comp.get("pins", []):
                        h = comp_handles.get(b["role"])
                        if h is not None and b["mode"] == "digital_out":
                            h.value(1 if invert else 0)
                    self.setpoints[cid] = min_v
                elif phase == "pwm_release":
                    self.pulse_deadlines.pop(cid, None)
                    for b in comp.get("pins", []):
                        h = comp_handles.get(b["role"])
                        if h is not None and b["mode"] == "pwm":
                            h.duty_u16(65535 if invert else 0)
                    self.setpoints[cid] = min_v
                elif phase == "servo_return":
                    for b in comp.get("pins", []):
                        h = comp_handles.get(b["role"])
                        if h is not None and b["mode"] == "pwm":
                            h.duty_u16(self._servo_duty_u16(0.0, invert))
                    self.pulse_deadlines[cid] = (time.ticks_add(now_ms, 450), "servo_relax")
                elif phase == "servo_relax":
                    self.pulse_deadlines.pop(cid, None)
                    for b in comp.get("pins", []):
                        h = comp_handles.get(b["role"])
                        if h is not None and b["mode"] == "pwm":
                            h.duty_u16(0)  # De-energize servo coil so it sits dead-silent!
                    self.setpoints[cid] = min_v

        if drivers is None:
            return
        for cid, i2c in self.i2c_buses.items():
            st = self.driver_states.get(cid)
            if not st or st.get("addr") is None:
                continue
            comp = self.components.get(cid)
            if not comp:
                continue
            ident = "{} {}".format(comp.get("catalog_id") or "", comp.get("hardware_label") or "").lower()
            if "l3g4200" in ident or "l3gd20" in ident:
                feed_wdt(wdt)
                try:
                    drivers.read_l3g_gyro(i2c, st)
                except Exception:
                    pass

    def read_telemetry(self, wdt=None):
        pin_states = {}
        comp_readings = []
        now_ms = time.ticks_ms()

        for cid, comp in self.components.items():
            feed_wdt(wdt)
            comp_handles = self.handles.get(cid, {})
            kind = comp.get("kind", "")
            cat_id = comp.get("catalog_id") or ""
            ident = "{} {} {}".format(cat_id, comp.get("hardware_label") or "", comp.get("name") or "").lower()
            raw_val = None
            val = None
            sec_val = None
            channels = []

            # Specialized I2C drivers matched across ALL catalog sources by chip family
            i2c = self.i2c_buses.get(cid)
            if i2c is not None and drivers is not None:
                st = self.driver_states.setdefault(cid, {})
                try:
                    if "l3g4200" in ident or "l3gd20" in ident:
                        raw_val, channels = drivers.read_l3g_gyro(i2c, st)
                    elif "mpu6050" in ident or "mpu-6050" in ident or "mpu6500" in ident or "mpu9250" in ident:
                        raw_val, channels = drivers.read_mpu6050(i2c, st)
                    elif "adxl345" in ident:
                        raw_val, channels = drivers.read_adxl345(i2c, st)
                    elif "lis3dh" in ident:
                        raw_val, channels = drivers.read_lis3dh(i2c, st)
                    elif "mcp9808" in ident:
                        raw_val = drivers.read_mcp9808_c(i2c)
                    elif "sht40" in ident or "sht41" in ident or "sht45" in ident:
                        raw_val, sec_val = drivers.read_sht40(i2c)
                    elif "sht30" in ident or "sht31" in ident or "sht35" in ident:
                        raw_val, sec_val = drivers.read_sht3x(i2c)
                    elif "aht20" in ident or "aht10" in ident or "aht21" in ident:
                        raw_val, sec_val = drivers.read_aht20(i2c)
                    elif "bme280" in ident or "bmp280" in ident:
                        raw_val = drivers.read_bme280(i2c)
                    elif "emc2101" in ident:
                        val = self.setpoints.get(cid, 0.0)
                        sec_val = drivers.read_emc2101_rpm(i2c)
                    elif "ina219" in ident:
                        raw_val, sec_val = drivers.read_ina219(i2c)
                    elif "ina260" in ident:
                        raw_val, sec_val = drivers.read_ina260(i2c, st)
                    elif "ina3221" in ident:
                        raw_val, sec_val, channels = drivers.read_ina3221(i2c, st)
                    elif "bh1750" in ident:
                        raw_val = drivers.read_bh1750(i2c)
                    elif "veml7700" in ident:
                        raw_val = drivers.read_veml7700(i2c, st)
                    elif "tsl2591" in ident:
                        raw_val, channels = drivers.read_tsl2591(i2c, st)
                    elif "tcs34725" in ident:
                        raw_val, channels = drivers.read_tcs34725(i2c, st)
                    elif "ads1115" in ident or "ads1015" in ident:
                        raw_val, channels = drivers.read_ads1115(i2c)
                    elif "tmp102" in ident or "tmp117" in ident or "lm75" in ident:
                        raw_val = drivers.read_tmp102_117_lm75_c(i2c, st, ident)
                    elif "htu21" in ident or "si7021" in ident:
                        raw_val, sec_val = drivers.read_htu21_si7021(i2c, st)
                    elif "mlx90614" in ident:
                        raw_val, sec_val = drivers.read_mlx90614(i2c, st)
                    elif "hmc5883" in ident:
                        raw_val, channels = drivers.read_magnetometer(i2c, st, is_qmc=False)
                    elif "qmc5883" in ident:
                        raw_val, channels = drivers.read_magnetometer(i2c, st, is_qmc=True)
                    elif "ds3231" in ident:
                        raw_val = drivers.read_ds3231_temp_c(i2c, st)
                    elif "mcp4725" in ident or "pca9685" in ident or "qwiic_relay" in ident:
                        val = self.setpoints.get(cid, 0.0)
                    else:
                        # Wiring-only I2C part: verify live bus ACK presence so user can confirm wiring!
                        raw_val, channels = drivers.probe_i2c_wiring(i2c, st)
                except Exception as e:
                    print("I2C read error ({}): {}".format(cat_id or comp.get("name"), e))

            # Specialized non-I2C bit-bang / single-wire chip drivers (DHT11/22, HX711, MAX6675)
            if i2c is None and drivers is not None:
                try:
                    if "dht11" in ident or "dht22" in ident or "am2302" in ident:
                        for b in comp.get("pins", []):
                            raw_val, sec_val = drivers.read_dht(b["gpio"], is_dht11=("dht11" in ident))
                            if raw_val is not None:
                                pin_states[str(int(b["gpio"]))] = {"mode": "digital_in", "value": raw_val}
                            break
                    elif "hx711" in ident:
                        dt_h = comp_handles.get("dt") or comp_handles.get("dout")
                        sck_h = comp_handles.get("sck") or comp_handles.get("pd_sck")
                        if dt_h is not None and sck_h is not None:
                            raw_val = drivers.read_hx711(dt_h, sck_h)
                    elif "max6675" in ident:
                        sck_h = comp_handles.get("sck")
                        miso_h = comp_handles.get("miso") or comp_handles.get("so")
                        cs_h = comp_handles.get("cs")
                        if sck_h is not None and miso_h is not None and cs_h is not None:
                            raw_val = drivers.read_max6675_c(sck_h, miso_h, cs_h)
                    elif "max31855" in ident:
                        sck_h = comp_handles.get("sck") or comp_handles.get("clk")
                        miso_h = comp_handles.get("miso") or comp_handles.get("do") or comp_handles.get("so")
                        cs_h = comp_handles.get("cs")
                        if sck_h is not None and miso_h is not None and cs_h is not None:
                            raw_val, channels = drivers.read_max31855_c(sck_h, miso_h, cs_h)
                    elif "max31856" in ident:
                        sck_h = comp_handles.get("sck") or comp_handles.get("clk")
                        mosi_h = comp_handles.get("mosi") or comp_handles.get("sdi")
                        miso_h = comp_handles.get("miso") or comp_handles.get("sdo")
                        cs_h = comp_handles.get("cs")
                        if sck_h is not None and mosi_h is not None and miso_h is not None and cs_h is not None:
                            st_spi = self.driver_states.setdefault(cid, {})
                            raw_val, channels = drivers.read_max31856_c(sck_h, mosi_h, miso_h, cs_h, st_spi)
                    elif "max31865" in ident or "pt100" in ident or "pt1000" in ident:
                        sck_h = comp_handles.get("sck") or comp_handles.get("clk")
                        mosi_h = comp_handles.get("mosi") or comp_handles.get("sdi")
                        miso_h = comp_handles.get("miso") or comp_handles.get("sdo")
                        cs_h = comp_handles.get("cs")
                        if sck_h is not None and mosi_h is not None and miso_h is not None and cs_h is not None:
                            st_spi = self.driver_states.setdefault(cid, {})
                            raw_val, channels = drivers.read_max31865_rtd_c(
                                sck_h, mosi_h, miso_h, cs_h, st_spi, is_pt1000=("pt1000" in ident)
                            )
                except Exception as e:
                    print("Sensor read error ({}): {}".format(cat_id or comp.get("name"), e))

            # Native RS-485 / Modbus RTU OR RS-232 / SCPI ASCII over Pico UART
            if cid in self.uart_buses and drivers is not None:
                u_obj, de_pin, _baud = self.uart_buses[cid]
                st_u = self.driver_states.setdefault(cid, {})
                if any(k in ident for k in ("modbus", "rs485", "rs-485", "eastron", "sdm", "renogy", "epever", "pylontech", "soil", "7in1", "evcc", "mbmap", "mbdb", "omron", "e5cc", "e5cn")):
                    try:
                        mb_val, mb_ch = drivers.read_modbus_sensor(u_obj, de_pin, st_u, ident)
                        if mb_val is not None:
                            raw_val = mb_val
                        if mb_ch:
                            channels = mb_ch
                    except Exception as e:
                        print("Modbus RTU error ({}): {}".format(cat_id or comp.get("name"), e))
                else:
                    try:
                        sc_val, sc_ch = drivers.read_scpi_ascii(u_obj, st_u, ident)
                        if sc_val is not None:
                            raw_val = sc_val
                        if sc_ch:
                            channels = sc_ch
                    except Exception as e:
                        print("SCPI/UART error ({}): {}".format(cat_id or comp.get("name"), e))

            has_pulse_counter = any(b.get("mode") == "pulse_counter" for b in comp.get("pins", []))

            for binding in comp.get("pins", []):
                gpio = int(binding["gpio"])
                role = binding["role"]
                mode = binding["mode"]
                handle = comp_handles.get(role)

                if mode == "onewire" and drivers is not None:
                    try:
                        t_c = drivers.read_ds18b20_c(gpio)
                        if t_c is not None:
                            raw_val = t_c
                            pin_states[str(gpio)] = {"mode": "onewire", "value": t_c}
                    except Exception:
                        pass
                    continue

                if handle is None:
                    if mode in ("i2c_sda", "i2c_scl") and raw_val is not None:
                        pin_states[str(gpio)] = {"mode": mode, "value": raw_val}
                    continue

                if mode == "adc":
                    raw_u16 = handle.read_u16()
                    volts = (raw_u16 / 65535.0) * 3.3
                    pin_states[str(gpio)] = {"mode": "adc", "value": round(volts, 4)}
                    if has_pulse_counter and role in ("vane", "wind_dir", "direction"):
                        # Dual-pin weather anemometer + 20kΩ wind vane (e.g. Davis 6410): keep wind speed as primary & emit compass degrees!
                        deg = round((volts / 3.3) * 360.0, 1)
                        sec_val = deg
                        channels.append({"label": "Direction", "value": deg, "unit": "°"})
                        channels.append({"label": "Vane V", "value": round(volts, 3), "unit": "V"})
                    else:
                        raw_val = volts
                elif mode == "adc_ac_rms":
                    # Sample ~3 full 60 Hz AC cycles (~50 ms total), subtract dynamic mid-rail DC bias (~1.65V),
                    # and compute true V_rms for non-invasive CT clamps (SCT-013) & AC voltage sensors (ZMPT101B).
                    n_samp = 240
                    samples = [0] * n_samp
                    total_u16 = 0
                    for s_idx in range(n_samp):
                        v_u16 = handle.read_u16()
                        samples[s_idx] = v_u16
                        total_u16 += v_u16
                        time.sleep_us(190)
                    mean_u16 = total_u16 / n_samp
                    sq_sum = 0.0
                    scale_v = 3.3 / 65535.0
                    for v_u16 in samples:
                        dv = (v_u16 - mean_u16) * scale_v
                        sq_sum += dv * dv
                    v_rms = math.sqrt(sq_sum / n_samp)
                    if v_rms < 0.006:
                        v_rms = 0.0
                    v_rms = round(v_rms, 4)
                    pin_states[str(gpio)] = {"mode": "adc_ac_rms", "value": v_rms}
                    raw_val = v_rms
                elif mode == "adc_4_20ma":
                    if drivers is not None:
                        ma, fault_code, ch_420 = drivers.read_4_20ma_loop(handle)
                        pin_states[str(gpio)] = {"mode": "adc_4_20ma", "value": ma}
                        raw_val = ma
                        sec_val = fault_code
                        channels = ch_420
                    else:
                        volts = (handle.read_u16() / 65535.0) * 3.3
                        ma = round((volts / 150.0) * 1000.0, 3)
                        pin_states[str(gpio)] = {"mode": "adc_4_20ma", "value": ma}
                        raw_val = ma
                elif mode == "quadrature_a":
                    pos = self.quad_counts.get(cid, 0)
                    prev_pos = self.quad_last_counts.get(cid, pos)
                    elapsed = time.ticks_diff(now_ms, self.quad_last_ms.get(cid, now_ms))
                    vel = round(((pos - prev_pos) * 1000.0) / elapsed, 2) if elapsed > 0 else 0.0
                    self.quad_last_counts[cid] = pos
                    self.quad_last_ms[cid] = now_ms
                    pin_states[str(gpio)] = {"mode": "quadrature_a", "value": float(pos)}
                    raw_val = float(pos)
                    sec_val = vel
                    channels = [
                        {"label": "Position", "value": float(pos), "unit": "cnt"},
                        {"label": "Velocity", "value": vel, "unit": "cnt/s"},
                    ]
                elif mode == "quadrature_b":
                    pin_states[str(gpio)] = {"mode": "quadrature_b", "value": float(handle.value())}
                elif mode == "digital_in":
                    v = handle.value()
                    pin_states[str(gpio)] = {"mode": "digital_in", "value": float(v)}
                    if raw_val is None:
                        raw_val = float(v)
                elif mode == "digital_out":
                    v = handle.value()
                    pin_states[str(gpio)] = {"mode": "digital_out", "value": float(v)}
                elif mode == "pwm":
                    pct = round((handle.duty_u16() / 65535.0) * 100.0, 1)
                    pin_states[str(gpio)] = {"mode": "pwm", "value": pct}
                    if kind in ("fan_controller", "pwm_output"):
                        val = self.setpoints.get(cid, pct)
                elif mode == "pulse_in":
                    elapsed = time.ticks_diff(now_ms, self.last_pulse_ms.get(gpio, now_ms))
                    pulses = self.pulse_counts.get(gpio, 0)
                    self.pulse_counts[gpio] = 0
                    self.last_pulse_ms[gpio] = now_ms
                    rpm = 0.0
                    if elapsed > 0:
                        rpm = round((pulses / 2.0) * (60000.0 / elapsed), 1)
                    pin_states[str(gpio)] = {"mode": "pulse_in", "value": rpm}
                    sec_val = rpm
                elif mode == "pulse_counter":
                    elapsed = time.ticks_diff(now_ms, self.last_pulse_ms.get(gpio, now_ms))
                    pulses = self.pulse_counts.get(gpio, 0)
                    self.pulse_counts[gpio] = 0
                    self.last_pulse_ms[gpio] = now_ms
                    total = self.total_pulses.get(gpio, 0)
                    hz = round((pulses * 1000.0) / elapsed, 3) if elapsed > 0 else 0.0
                    is_rain = ("rain" in ident) or ("bucket" in ident) or (role in ("rain_tip", "rain"))
                    if is_rain:
                        pin_states[str(gpio)] = {"mode": "pulse_counter", "value": float(total)}
                        raw_val = float(total)
                        sec_val = float(total)
                        channels.insert(0, {"label": "Tips Total", "value": float(total), "unit": "tips"})
                        channels.append({"label": "Interval", "value": float(pulses), "unit": "tips"})
                    else:
                        pin_states[str(gpio)] = {"mode": "pulse_counter", "value": hz}
                        raw_val = hz
                        channels.insert(0, {"label": "Wind Freq", "value": hz, "unit": "Hz"})
                        channels.append({"label": "Total Pulses", "value": float(total), "unit": "cnt"})
                elif mode in ("uart_tx", "uart_rx"):
                    if raw_val is not None:
                        pin_states[str(gpio)] = {"mode": mode, "value": raw_val}
                elif mode == "ultrasonic_1pin":
                    # 3-pin single-wire ultrasonic ranger (RadioShack 276-0342 / 02A14, Parallax PING))), Grove)
                    try:
                        handle.init(machine.Pin.OUT)
                        handle.value(0)
                        time.sleep_us(2)
                        handle.value(1)
                        time.sleep_us(5)
                        handle.value(0)
                        handle.init(machine.Pin.IN)
                        dur_us = machine.time_pulse_us(handle, 1, 30000)
                        if dur_us > 0:
                            dist_cm = round(dur_us / 58.0, 1)
                            pin_states[str(gpio)] = {"mode": "ultrasonic_1pin", "value": dist_cm}
                            raw_val = dist_cm
                    except Exception:
                        pass
                elif mode == "ultrasonic_echo":
                    # 4-pin ultrasonic ranger (HC-SR04, US-100, JSN-SR04T)
                    try:
                        trig_h = comp_handles.get("trig") or comp_handles.get("trigger")
                        if trig_h is not None:
                            trig_h.value(0)
                            time.sleep_us(2)
                            trig_h.value(1)
                            time.sleep_us(10)
                            trig_h.value(0)
                        dur_us = machine.time_pulse_us(handle, 1, 30000)
                        if dur_us > 0:
                            dist_cm = round(dur_us / 58.0, 1)
                            pin_states[str(gpio)] = {"mode": "ultrasonic_echo", "value": dist_cm}
                            raw_val = dist_cm
                    except Exception:
                        pass

            if kind == "temperature_sensor" and raw_val is None:
                try:
                    adc4 = machine.ADC(4)
                    volts = (adc4.read_u16() / 65535.0) * 3.3
                    temp_c = 27.0 - (volts - 0.706) / 0.001721
                    raw_val = round(temp_c, 2)
                except Exception:
                    pass

            if kind == "relay_switch" and val is None:
                val = self.setpoints.get(cid, 0.0)

            entry = {"component_id": cid}
            if raw_val is not None:
                entry["raw_value"] = raw_val
            if val is not None:
                entry["value"] = val
            if sec_val is not None:
                entry["secondary_value"] = sec_val
            if channels:
                entry["channels"] = channels
            comp_readings.append(entry)

        return pin_states, comp_readings


_WIFI_STATUS_NAMES = {
    0: "IDLE (link down)",
    1: "CONNECTING (joining AP)",
    2: "NO_IP (associated, waiting for DHCP)",
    3: "GOT_IP (connected)",
    -1: "CONNECT_FAIL (check WPA2/WPA3 router setting or signal)",
    -2: "NO_AP_FOUND (2.4 GHz SSID not found — SSID is case-sensitive, 5 GHz unsupported)",
    -3: "WRONG_PASSWORD (incorrect Wi-Fi password)",
}


def _describe_wifi_status(st):
    return _WIFI_STATUS_NAMES.get(st, "UNKNOWN (code={})".format(st))


def connect_wifi(ssid, password, hw, wdt=None):
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
    # Disable CYW43439 Wi-Fi power-saving sleep so DNS/TLS packets never stall at the AP
    try:
        wlan.config(pm=0xA11140)
    except Exception:
        pass
    if wlan.isconnected():
        return wlan
    try:
        wlan.disconnect()
    except Exception:
        pass
    print("Wi-Fi: connecting to '{}'...".format(ssid))
    wlan.connect(ssid, password)
    last_st = None
    for i in range(40):
        feed_wdt(wdt)
        st = wlan.status()
        if st != last_st:
            print("Wi-Fi: status {} — {}".format(st, _describe_wifi_status(st)))
            last_st = st
        if wlan.isconnected() or st == 3:
            hw.set_status_led(True)
            # Brief settle so lwIP DHCP gateway/DNS routes are ready before first socket call
            time.sleep_ms(200)
            feed_wdt(wdt)
            ip = wlan.ifconfig()[0]
            try:
                rssi = wlan.status("rssi")
                print("Wi-Fi: connected! IP={} RSSI={} dBm".format(ip, rssi))
            except Exception:
                print("Wi-Fi: connected! IP={}".format(ip))
            return wlan
        if st < 0:
            reason = "status={} ({})".format(st, _describe_wifi_status(st))
            if st == -2:
                try:
                    feed_wdt(wdt)
                    nets = wlan.scan()
                    feed_wdt(wdt)
                    near = []
                    seen = []
                    for n in sorted(nets, key=lambda x: -x[3]):
                        ap_ssid = n[0].decode("utf-8", "ignore")
                        if not ap_ssid:
                            continue
                        if ap_ssid not in seen and len(seen) < 6:
                            seen.append("{} ({} dBm)".format(ap_ssid, n[3]))
                        if ap_ssid.lower() == ssid.lower() and ap_ssid != ssid and ap_ssid not in near:
                            near.append(ap_ssid)
                    if near:
                        print("Wi-Fi: HINT — found case-different 2.4 GHz SSID: {} (SSIDs are case-sensitive!)".format(", ".join(near)))
                    if seen:
                        print("Wi-Fi: visible 2.4 GHz networks: " + ", ".join(seen))
                except Exception as scan_err:
                    print("Wi-Fi: scan error:", scan_err)
            raise RuntimeError("Wi-Fi failed: " + reason)
        hw.set_status_led((i % 2) == 0)
        time.sleep(0.25)
        hw.set_status_led(False)
        time.sleep(0.25)
    final_st = wlan.status()
    raise RuntimeError("Wi-Fi timed out: status={} ({})".format(final_st, _describe_wifi_status(final_st)))


def apply_offline_failsafes(hw, safety_cfg):
    """Applies configured fixed setpoints or local failsafe thermostat curves while disconnected."""
    fallbacks = (safety_cfg or {}).get("fallbacks") or []
    if not fallbacks:
        return
    _pins, readings = hw.read_telemetry()
    sensor_vals = {}
    for r in readings:
        cid = r.get("component_id")
        comp = hw.components.get(cid)
        if not comp:
            continue
        cfg = comp.get("config", {})
        if "raw_value" in r and r["raw_value"] is not None:
            scale = float(cfg.get("scale", 1.0))
            offset = float(cfg.get("offset", 0.0))
            sensor_vals[cid] = float(r["raw_value"]) * scale + offset
        elif "value" in r and r["value"] is not None:
            sensor_vals[cid] = float(r["value"])

    for fb in fallbacks:
        cid = fb.get("component_id")
        mode = fb.get("mode", "hold_last")
        if not cid or cid not in hw.components:
            continue
        if mode == "fixed_setpoint" and fb.get("fixed_value") is not None:
            hw.apply_setpoint(cid, float(fb["fixed_value"]))
        elif mode == "local_thermostat":
            src = fb.get("sensor_component_id")
            pts = fb.get("curve_points") or []
            if src in sensor_vals and pts:
                out_sp = eval_local_curve(sensor_vals[src], pts)
                hw.apply_setpoint(cid, out_sp)


def apply_ota_files(files_dict):
    for fname, content in files_dict.items():
        if fname not in ("main.py", "ws_client.py", "drivers.py"):
            continue
        tmp = fname + ".tmp"
        with open(tmp, "w") as f:
            f.write(content)
        try:
            os.remove(fname)
        except OSError:
            pass
        os.rename(tmp, fname)


def run():
    hw = HardwareManager()
    boot_ms = time.ticks_ms()
    reset_reason = detect_reset_reason()
    boot_count = increment_boot_count()

    cfg = load_config()
    device_id = cfg["device_id"]
    site_id = cfg.get("site_id", "site-home")
    token = cfg["token"]
    server_url = cfg["server_url"]
    wifi_ssid = cfg["wifi_ssid"]
    wifi_password = cfg["wifi_password"]
    board_type = cfg.get("board_type") or detect_board_type()
    telemetry_ms = int(cfg.get("telemetry_interval_ms", 2000))
    cfg = None
    print(
        "MCUHive Agent {} booting (device={}, site={}, board={}, reset={}, boot=#{})".format(
            FIRMWARE_VERSION, device_id, site_id, board_type, reset_reason, boot_count
        )
    )

    # Restore saved components & safety config from flash immediately so offline cold-boots remain safe
    safety_cfg = {"watchdog_enabled": True, "watchdog_timeout_ms": 8000, "offline_timeout_s": 30, "fallbacks": []}
    cached = load_local_failsafe()
    if cached:
        if cached.get("components"):
            hw.apply_config(cached["components"])
        if cached.get("safety"):
            safety_cfg = cached["safety"]
        if cached.get("telemetry_interval_ms") is not None:
            try:
                telemetry_ms = max(150, min(60000, int(cached["telemetry_interval_ms"])))
            except Exception:
                pass
    cached = None
    gc.collect()

    # Brief USB/REPL startup grace window before networking starts
    # so re-flashing over WebSerial or interrupting via Ctrl-C can stop cleanly first.
    for i in range(10):
        hw.set_status_led((i % 2) == 0)
        time.sleep(0.25)
    hw.set_status_led(False)

    # Defer arming the RP2040 hardware watchdog until after the initial Wi-Fi + TLS handshake
    # succeeds (or after 45 s offline), so a slow DNS/TLS handshake can never cause a boot loop!
    wdt = None

    def _ensure_wdt():
        nonlocal wdt
        if wdt is not None:
            return wdt
        if safety_cfg.get("watchdog_enabled", True):
            try:
                # RP2040 hardware WDT maximum timeout is 8388 ms
                wdt_ms = max(1000, min(8300, int(safety_cfg.get("watchdog_timeout_ms", 8000))))
                wdt = machine.WDT(timeout=wdt_ms)
                print("MCUHive hardware watchdog armed:", wdt_ms, "ms")
            except Exception as e:
                print("Watchdog unavailable:", e)
        return wdt

    last_server_comm_ms = time.ticks_ms()
    failsafe_active = False

    while True:
        ws = None
        try:
            feed_wdt(wdt)
            wlan = connect_wifi(wifi_ssid, wifi_password, hw, wdt=wdt)
            ip_addr = wlan.ifconfig()[0]
            try:
                rssi = wlan.status("rssi")
            except Exception:
                rssi = -55

            gc.collect()
            print("Hub: connecting to {} (site={}, free RAM: {} B)...".format(server_url, site_id, gc.mem_free()))
            # If hardware WDT is already armed (reconnect path), run a bounded Timer feeder
            # (at most 4 feeds @ 2.5 s) so a slow TLS handshake on weak Wi-Fi cannot reboot the Pico.
            conn_timer = None
            if wdt is not None:
                try:
                    rem_feeds = [4]

                    def _conn_wdt_cb(_t):
                        if rem_feeds[0] > 0:
                            rem_feeds[0] -= 1
                            feed_wdt(wdt)

                    conn_timer = machine.Timer(-1)
                    conn_timer.init(period=2500, mode=machine.Timer.PERIODIC, callback=_conn_wdt_cb)
                except Exception:
                    conn_timer = None
            try:
                ws = WebSocketClient.connect(server_url, timeout=4.0, feed_fn=lambda: feed_wdt(wdt))
            finally:
                if conn_timer is not None:
                    try:
                        conn_timer.deinit()
                    except Exception:
                        pass
            uptime_s = max(0, time.ticks_diff(time.ticks_ms(), boot_ms) // 1000)
            ws.send_text(json.dumps({
                "type": "hello",
                "site_id": site_id,
                "device_id": device_id,
                "token": token,
                "board_type": board_type,
                "firmware_version": FIRMWARE_VERSION,
                "ip_address": ip_addr,
                "rssi": rssi,
                "uptime_s": uptime_s,
                "boot_count": boot_count,
                "reset_reason": reset_reason,
                "free_mem_bytes": gc.mem_free(),
            }))
            print("Hub: WebSocket connected! Sent hello as '{}' (free RAM: {} B)".format(device_id, gc.mem_free()))
            last_server_comm_ms = time.ticks_ms()
            failsafe_active = False

            last_tx = time.ticks_ms()
            last_fast = last_tx
            while True:
                feed_wdt(wdt)
                now_loop = time.ticks_ms()
                if time.ticks_diff(now_loop, last_fast) >= 80:
                    last_fast = now_loop
                    hw.tick_fast(wdt)
                msg = ws.recv_text()
                if msg:
                    last_server_comm_ms = time.ticks_ms()
                    data = json.loads(msg)
                    mtype = data.get("type")
                    if mtype == "sync_config":
                        comps = data.get("components", [])
                        hw.apply_config(comps)
                        if "safety" in data and data["safety"]:
                            safety_cfg = data["safety"]
                        if "telemetry_interval_ms" in data and data["telemetry_interval_ms"] is not None:
                            try:
                                new_ms = max(150, min(60000, int(data["telemetry_interval_ms"])))
                                if new_ms != telemetry_ms:
                                    telemetry_ms = new_ms
                                    last_tx = time.ticks_add(time.ticks_ms(), -telemetry_ms)
                            except Exception:
                                pass
                        save_local_failsafe(comps, safety_cfg, telemetry_ms)
                        print("Hub: synced {} component(s) (poll={} ms).".format(len(comps), telemetry_ms))
                        _ensure_wdt()
                    elif mtype == "command":
                        cid = data.get("component_id")
                        action = data.get("action")
                        cmd_id = data.get("command_id", "")
                        ok = False
                        if action == "set_setpoint" and cid:
                            ok = hw.apply_setpoint(cid, float(data.get("value", 0.0)))
                        ws.send_text(json.dumps({
                            "type": "ack",
                            "command_id": cmd_id,
                            "ok": ok,
                        }))
                        last_tx = time.ticks_add(time.ticks_ms(), -telemetry_ms)
                    elif mtype == "scan_i2c":
                        req_id = data.get("request_id", "")
                        try:
                            addrs = drivers.scan_i2c_bus(data.get("sda_gpio", 0), data.get("scl_gpio", 1)) if drivers else []
                            ws.send_text(json.dumps({
                                "type": "i2c_scan_result",
                                "request_id": req_id,
                                "addresses": addrs,
                                "error": None,
                            }))
                        except Exception as e:
                            ws.send_text(json.dumps({
                                "type": "i2c_scan_result",
                                "request_id": req_id,
                                "addresses": [],
                                "error": str(e),
                            }))
                    elif mtype == "pin_test":
                        req_id = data.get("request_id", "")
                        g = int(data.get("gpio", 0))
                        try:
                            val = drivers.run_pin_test(g, data.get("mode", "read"), data.get("value"), data.get("duration_ms")) if drivers else None
                            ws.send_text(json.dumps({
                                "type": "pin_test_result",
                                "request_id": req_id,
                                "gpio": g,
                                "ok": True,
                                "value": val,
                                "error": None,
                            }))
                        except Exception as e:
                            ws.send_text(json.dumps({
                                "type": "pin_test_result",
                                "request_id": req_id,
                                "gpio": g,
                                "ok": False,
                                "value": None,
                                "error": str(e),
                            }))
                    elif mtype == "ota_chunk":
                        cmd_id = data.get("command_id", "")
                        feed_wdt(wdt)
                        try:
                            fname = data.get("filename", "")
                            if fname not in ("main.py", "ws_client.py", "drivers.py"):
                                raise ValueError("Invalid OTA filename")
                            mode = "a" if data.get("append") else "w"
                            with open(fname + ".ota", mode) as f:
                                f.write(data.get("data", ""))
                            gc.collect()
                            ws.send_text(json.dumps({"type": "ack", "command_id": cmd_id, "ok": True}))
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "ack", "command_id": cmd_id, "ok": False, "error": str(e)}))
                    elif mtype == "ota_commit":
                        cmd_id = data.get("command_id", "")
                        feed_wdt(wdt)
                        try:
                            files_list = data.get("files", [])
                            for fname in files_list:
                                if fname not in ("main.py", "ws_client.py", "drivers.py"):
                                    continue
                                if os.stat(fname + ".ota")[6] <= 0:
                                    raise OSError("Empty OTA file: " + fname)
                            for fname in files_list:
                                if fname not in ("main.py", "ws_client.py", "drivers.py"):
                                    continue
                                tmp = fname + ".ota"
                                try:
                                    os.remove(fname)
                                except OSError:
                                    pass
                                os.rename(tmp, fname)
                            ws.send_text(json.dumps({"type": "ack", "command_id": cmd_id, "ok": True}))
                            ws.close()
                            time.sleep(0.5)
                            machine.reset()
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "ack", "command_id": cmd_id, "ok": False, "error": str(e)}))
                    elif mtype == "ota_update":
                        cmd_id = data.get("command_id", "")
                        try:
                            apply_ota_files(data.get("files", {}))
                            ws.send_text(json.dumps({"type": "ack", "command_id": cmd_id, "ok": True}))
                            ws.close()
                            time.sleep(0.5)
                            machine.reset()
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "ack", "command_id": cmd_id, "ok": False, "error": str(e)}))
                    elif mtype == "ping":
                        ws.send_text(json.dumps({"type": "pong"}))

                now = time.ticks_ms()
                if time.ticks_diff(now, last_tx) >= telemetry_ms:
                    _ensure_wdt()
                    last_tx = now
                    try:
                        rssi = wlan.status("rssi")
                    except Exception:
                        rssi = None
                    pin_states, comp_readings = hw.read_telemetry(wdt)
                    uptime_s = max(0, time.ticks_diff(now, boot_ms) // 1000)
                    ws.send_text(json.dumps({
                        "type": "telemetry",
                        "rssi": rssi,
                        "uptime_s": uptime_s,
                        "free_mem_bytes": gc.mem_free(),
                        "failsafe_active": failsafe_active,
                        "pin_states": pin_states,
                        "components": comp_readings,
                    }))
        except (WebSocketClosed, Exception) as e:
            print("MCUHive connection interrupted ({}): {}".format(type(e).__name__, e))
            hw.set_status_led(False)
            if ws:
                ws.close()
            # Evaluate disconnected failsafe states if offline longer than configured timeout
            offline_ms = int(safety_cfg.get("offline_timeout_s", 30)) * 1000
            for _ in range(3):
                feed_wdt(wdt)
                if time.ticks_diff(time.ticks_ms(), last_server_comm_ms) >= offline_ms:
                    _ensure_wdt()
                    if not failsafe_active:
                        print("MCUHive entering autonomous edge failsafe mode!")
                    failsafe_active = True
                    apply_offline_failsafes(hw, safety_cfg)
                time.sleep(1)


if __name__ == "__main__":
    run()
