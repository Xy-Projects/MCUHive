# MCUHive MicroPython Agent for ESP32 / ESP32-S3 / ESP32-C3 / ESP8266 (0.9.0-esp-mpy)
# Speaks the identical MCUHive /ws/device protocol & reuses ws_client.py + section-selective drivers.py!
import gc
import json
import math
import os
import struct
import sys
import time
import machine
import network
gc.collect()
from ws_client import WebSocketClient, WebSocketClosed
gc.collect()

FIRMWARE_VERSION = "0.9.0-esp-mpy"
CONFIG_PATH = "config.json"
FAILSAFE_PATH = "failsafe.json"

_drv_ns = {}
_drv_loaded = set()
_drv_retry = {}


def _load_drv(sec):
    if sec in _drv_loaded:
        return _drv_ns
    now = time.ticks_ms()
    nxt = _drv_retry.get(sec)
    if nxt is not None and time.ticks_diff(now, nxt) < 0:
        return None
    if sec != "core" and "core" not in _drv_loaded:
        if _load_drv("core") is None:
            return None
    gc.collect()
    try:
        if not _drv_ns:
            _drv_ns.update({"math": math, "struct": struct, "time": time, "machine": machine})
        mark = "# ===DRV:" + sec + "==="
        buf = []
        cap = False
        with open("drivers.py", "r") as f:
            for line in f:
                if line.startswith("# ===DRV:"):
                    if cap:
                        break
                    if line.strip() == mark:
                        cap = True
                elif cap:
                    buf.append(line)
        if not buf:
            return None
        src = "".join(buf)
        buf = None
        gc.collect()
        exec(src, _drv_ns)
        src = None
        _drv_loaded.add(sec)
        _drv_retry.pop(sec, None)
        gc.collect()
        print("ESP drv loaded '{}' (free={} B)".format(sec, gc.mem_free()))
        return _drv_ns
    except Exception as e:
        _drv_retry[sec] = time.ticks_add(now, 10000)
        print("ESP drv load err [{}]: {}".format(sec, e))
        return None


def _drv_fn(sec, name):
    ns = _load_drv(sec)
    return ns.get(name) if ns else None


def _unload_drivers():
    _drv_ns.clear()
    _drv_loaded.clear()
    _drv_retry.clear()
    gc.collect()


def _detect_esp_board():
    try:
        m = os.uname().machine.lower()
        if "esp32s3" in m or "esp32-s3" in m:
            return "esp32_s3"
        if "esp32c3" in m or "esp32-c3" in m:
            return "esp32_c3"
        if "esp8266" in m:
            return "esp8266_d1mini"
    except Exception:
        pass
    return "esp32_devkit"


def _make_adc(gpio):
    if sys.platform == "esp8266":
        return machine.ADC(0)
    adc = machine.ADC(machine.Pin(int(gpio)))
    try:
        adc.atten(machine.ADC.ATTN_11DB)  # Full 0..3.3V range on ESP32/S3/C3
    except Exception:
        pass
    return adc


def _read_adc_volts(adc):
    if hasattr(adc, "read_uv"):
        try:
            return round(adc.read_uv() / 1_000_000.0, 4)
        except Exception:
            pass
    if hasattr(adc, "read_u16"):
        return round((adc.read_u16() / 65535.0) * 3.3, 4)
    return round((adc.read() / 1023.0) * 3.3, 4)


def _set_pwm_frac(pwm, frac):
    f = max(0.0, min(1.0, float(frac)))
    if hasattr(pwm, "duty_u16"):
        pwm.duty_u16(int(f * 65535))
    else:
        pwm.duty(int(f * 1023))


class EspHardwareManager:
    def __init__(self):
        self.components = {}
        self.handles = {}
        self.i2c_buses = {}
        self.uart_buses = {}
        self.driver_states = {}
        self.setpoints = {}
        self.pulse_counts = {}
        self.last_pulse_ms = {}

    def _release_all(self):
        for ch in self.handles.values():
            for h in ch.values():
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
        self.uart_buses.clear()
        self.driver_states.clear()
        self.pulse_counts.clear()
        self.last_pulse_ms.clear()

    def apply_config(self, comps):
        self._release_all()
        self.components = {}
        for comp in comps:
            cid = comp["id"]
            self.components[cid] = comp
            cfg = comp.get("config", {})
            state = comp.get("state", {})
            hs = {}
            sda = scl = utx = urx = de_pin = None
            for b in comp.get("pins", []):
                g = int(b["gpio"])
                role, mode = b["role"], b["mode"]
                try:
                    if mode == "pwm":
                        pwm = machine.PWM(machine.Pin(g))
                        try:
                            pwm.freq(int(cfg.get("pwm_freq_hz") or 5000))
                        except Exception:
                            pwm.freq(1000)
                        _set_pwm_frac(pwm, 0.0)
                        hs[role] = pwm
                    elif mode == "digital_out":
                        p = machine.Pin(g, machine.Pin.OUT)
                        p.value(1 if cfg.get("invert") else 0)
                        hs[role] = p
                        if role in ("de_re", "de", "rs485_de"):
                            de_pin = p
                    elif mode == "digital_in":
                        hs[role] = machine.Pin(g, machine.Pin.IN, machine.Pin.PULL_UP)
                    elif mode in ("adc", "adc_ac_rms", "adc_4_20ma"):
                        hs[role] = _make_adc(g)
                    elif mode in ("pulse_in", "pulse_counter"):
                        p = machine.Pin(g, machine.Pin.IN, machine.Pin.PULL_UP)
                        self.pulse_counts[g] = 0
                        self.last_pulse_ms[g] = time.ticks_ms()

                        def _mk(gg):
                            def _cb(_p):
                                self.pulse_counts[gg] = self.pulse_counts.get(gg, 0) + 1
                            return _cb

                        p.irq(trigger=machine.Pin.IRQ_FALLING, handler=_mk(g))
                        hs[role] = p
                    elif mode == "i2c_sda":
                        sda = g
                    elif mode == "i2c_scl":
                        scl = g
                    elif mode == "uart_tx":
                        utx = g
                    elif mode == "uart_rx":
                        urx = g
                    elif mode == "onewire":
                        hs[role] = g
                    else:
                        hs[role] = machine.Pin(g, machine.Pin.IN)
                except Exception as e:
                    print("ESP pin err GPIO{}: {}".format(g, e))

            if sda is not None and scl is not None:
                try:
                    self.i2c_buses[cid] = machine.SoftI2C(sda=machine.Pin(sda), scl=machine.Pin(scl), freq=100000)
                except Exception as e:
                    print("ESP I2C err:", e)
            if utx is not None and urx is not None:
                try:
                    self.uart_buses[cid] = (machine.UART(1, baudrate=9600, tx=utx, rx=urx), de_pin)
                except Exception as e:
                    print("ESP UART err:", e)
            self.handles[cid] = hs
            sp = state.get("setpoint")
            if sp is not None:
                self.apply_setpoint(cid, float(sp))

    def apply_setpoint(self, cid, value):
        comp = self.components.get(cid)
        if not comp:
            return False
        self.setpoints[cid] = value
        cfg = comp.get("config", {})
        min_v = float(cfg.get("min_value", 0.0))
        max_v = float(cfg.get("max_value", 100.0))
        inv = bool(cfg.get("invert", False))
        frac = max(0.0, min(1.0, (value - min_v) / (max_v - min_v))) if max_v > min_v else 0.0
        hs = self.handles.get(cid, {})
        for b in comp.get("pins", []):
            h = hs.get(b["role"])
            if h is None:
                continue
            if b["mode"] == "pwm":
                _set_pwm_frac(h, (1.0 - frac) if inv else frac)
            elif b["mode"] == "digital_out":
                act = value > min_v
                h.value((0 if act else 1) if inv else (1 if act else 0))
        return True

    def read_telemetry(self):
        pin_states = {}
        comp_readings = []
        now = time.ticks_ms()
        for cid, comp in self.components.items():
            hs = self.handles.get(cid, {})
            ident = "{} {} {}".format(comp.get("catalog_id") or "", comp.get("hardware_label") or "", comp.get("name") or "").lower()
            raw = val = sec = None
            chs = []
            i2c = self.i2c_buses.get(cid)
            if i2c is not None:
                try:
                    if "l3g4200" in ident or "l3gd20" in ident:
                        fn = _drv_fn("imu", "read_l3g_gyro")
                        if fn: raw, chs = fn(i2c, self.driver_states.setdefault(cid, {}))
                    elif "mpu6050" in ident:
                        fn = _drv_fn("imu", "read_mpu6050")
                        if fn: raw, chs = fn(i2c, self.driver_states.setdefault(cid, {}))
                    elif "sht40" in ident or "sht41" in ident:
                        fn = _drv_fn("env", "read_sht40")
                        if fn: raw, sec = fn(i2c)
                    elif "bme280" in ident or "bmp280" in ident:
                        fn = _drv_fn("env", "read_bme280")
                        if fn: raw = fn(i2c)
                    elif "ina219" in ident:
                        fn = _drv_fn("pwr", "read_ina219")
                        if fn: raw, sec = fn(i2c)
                    elif "ads1115" in ident:
                        fn = _drv_fn("pwr", "read_ads1115")
                        if fn: raw, chs = fn(i2c)
                    else:
                        fn = _drv_fn("tools", "probe_i2c_wiring")
                        if fn: raw, chs = fn(i2c, self.driver_states.setdefault(cid, {}))
                except Exception as e:
                    print("ESP I2C read err:", e)

            for b in comp.get("pins", []):
                g = int(b["gpio"])
                role, mode = b["role"], b["mode"]
                h = hs.get(role)
                if mode == "onewire":
                    fn = _drv_fn("wire", "read_ds18b20_c")
                    if fn:
                        try:
                            tc = fn(g)
                            if tc is not None:
                                raw = tc
                                pin_states[str(g)] = {"mode": "onewire", "value": tc}
                        except Exception:
                            pass
                    continue
                if h is None:
                    continue
                if mode in ("adc", "adc_4_20ma"):
                    v = _read_adc_volts(h)
                    if mode == "adc_4_20ma":
                        ma = round((v / 150.0) * 1000.0, 3)
                        raw = ma
                        pin_states[str(g)] = {"mode": mode, "value": ma}
                    else:
                        raw = v
                        pin_states[str(g)] = {"mode": "adc", "value": v}
                elif mode == "digital_in":
                    v = float(h.value())
                    pin_states[str(g)] = {"mode": "digital_in", "value": v}
                    if raw is None:
                        raw = v
                elif mode == "digital_out":
                    pin_states[str(g)] = {"mode": "digital_out", "value": float(h.value())}
                elif mode == "pwm":
                    val = self.setpoints.get(cid, 0.0)
                    pin_states[str(g)] = {"mode": "pwm", "value": val}
                elif mode in ("pulse_in", "pulse_counter"):
                    el = time.ticks_diff(now, self.last_pulse_ms.get(g, now))
                    ps = self.pulse_counts.get(g, 0)
                    self.pulse_counts[g] = 0
                    self.last_pulse_ms[g] = now
                    hz = round((ps * 1000.0) / el, 3) if el > 0 else 0.0
                    raw = hz
                    pin_states[str(g)] = {"mode": mode, "value": hz}

            entry = {"component_id": cid}
            if raw is not None:
                entry["raw_value"] = raw
            if val is not None:
                entry["value"] = val
            if sec is not None:
                entry["secondary_value"] = sec
            if chs:
                entry["channels"] = chs
            comp_readings.append(entry)
        return pin_states, comp_readings


def connect_wifi(ssid, password):
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
    if wlan.isconnected():
        return wlan
    print("ESP Wi-Fi connecting to '{}'...".format(ssid))
    wlan.connect(ssid, password)
    for _ in range(40):
        if wlan.isconnected():
            print("ESP Wi-Fi connected:", wlan.ifconfig()[0])
            return wlan
        time.sleep(0.5)
    raise RuntimeError("Wi-Fi timeout")


def run():
    with open(CONFIG_PATH, "r") as f:
        cfg = json.load(f)
    hw = EspHardwareManager()
    boot_ms = time.ticks_ms()
    tel_ms = int(cfg.get("telemetry_interval_ms", 2000))
    board_type = cfg.get("board_type") or _detect_esp_board()

    while True:
        ws = None
        try:
            wlan = connect_wifi(cfg["wifi_ssid"], cfg["wifi_password"])
            if cfg["server_url"].startswith("wss://"):
                _unload_drivers()
            gc.collect()
            ws = WebSocketClient.connect(cfg["server_url"], timeout=5.0)
            ws.send_text(json.dumps({
                "type": "hello",
                "site_id": cfg.get("site_id", "site-home"),
                "device_id": cfg["device_id"],
                "token": cfg["token"],
                "board_type": board_type,
                "firmware_version": FIRMWARE_VERSION,
                "ip_address": wlan.ifconfig()[0],
                "rssi": wlan.status("rssi") if hasattr(wlan, "status") else -55,
                "free_mem_bytes": gc.mem_free(),
            }))
            last_tx = time.ticks_ms()
            while True:
                msg = ws.recv_text()
                if msg:
                    data = json.loads(msg)
                    mt = data.get("type")
                    if mt == "sync_config":
                        hw.apply_config(data.get("components", []))
                        if data.get("telemetry_interval_ms"):
                            tel_ms = max(200, min(60000, int(data["telemetry_interval_ms"])))
                    elif mt == "command":
                        ok = hw.apply_setpoint(data.get("component_id"), float(data.get("value", 0.0)))
                        ws.send_text(json.dumps({"type": "ack", "command_id": data.get("command_id", ""), "ok": ok}))
                    elif mt == "scan_i2c":
                        rid = data.get("request_id", "")
                        try:
                            addrs = machine.SoftI2C(sda=machine.Pin(int(data.get("sda_gpio", 21))), scl=machine.Pin(int(data.get("scl_gpio", 22)))).scan()
                            ws.send_text(json.dumps({"type": "i2c_scan_result", "request_id": rid, "addresses": addrs, "error": None}))
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "i2c_scan_result", "request_id": rid, "addresses": [], "error": str(e)}))
                    elif mt == "pin_test":
                        rid = data.get("request_id", "")
                        g = int(data.get("gpio", 2))
                        try:
                            fn = _drv_fn("tools", "run_pin_test")
                            v = fn(g, data.get("mode", "read"), data.get("value"), data.get("duration_ms")) if fn else None
                            ws.send_text(json.dumps({"type": "pin_test_result", "request_id": rid, "gpio": g, "ok": True, "value": v, "error": None}))
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "pin_test_result", "request_id": rid, "gpio": g, "ok": False, "value": None, "error": str(e)}))
                    elif mt == "ota_chunk":
                        cid = data.get("command_id", "")
                        fn = data.get("filename", "")
                        if fn in ("main.py", "ws_client.py", "drivers.py"):
                            with open(fn + ".ota", "a" if data.get("append") else "w") as out:
                                out.write(data.get("data", ""))
                            ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
                    elif mt == "ota_commit":
                        cid = data.get("command_id", "")
                        for fn in data.get("files", []):
                            if fn in ("main.py", "ws_client.py", "drivers.py"):
                                try: os.remove(fn)
                                except OSError: pass
                                os.rename(fn + ".ota", fn)
                        ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
                        ws.close()
                        time.sleep(0.5)
                        machine.reset()
                    elif mt == "ping":
                        ws.send_text('{"type":"pong"}')

                now = time.ticks_ms()
                if time.ticks_diff(now, last_tx) >= tel_ms:
                    last_tx = now
                    ps, cr = hw.read_telemetry()
                    ws.send_text(json.dumps({
                        "type": "telemetry",
                        "uptime_s": max(0, time.ticks_diff(now, boot_ms) // 1000),
                        "free_mem_bytes": gc.mem_free(),
                        "pin_states": ps,
                        "components": cr,
                    }))
        except (WebSocketClosed, Exception) as e:
            print("ESP hub error:", e)
            if ws:
                ws.close()
            gc.collect()
            time.sleep(3)


if __name__ == "__main__":
    run()
