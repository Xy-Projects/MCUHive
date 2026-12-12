# MCUHive Base Agent for Raspberry Pi Pico W / Pico 2 W (MicroPython 0.9.6-mpy)
# Ultra-low RAM: main.py stays <20 KB with small functions; drivers compile lazily in <=4.8 KB chunks!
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

FIRMWARE_VERSION = "0.9.6-mpy"
CONFIG_PATH = "config.json"
FAILSAFE_PATH = "failsafe.json"
BOOT_STATE_PATH = "boot_state.json"
UF2_CFG_MAGIC = b"MCUHIVE_CFG1\x00"

_drv_ns = {}
_drv_loaded = set()
_drv_retry = {}


def _make_i2c(sda_g, scl_g, freq=100000):
    try:
        sda = machine.Pin(int(sda_g), machine.Pin.OPEN_DRAIN, machine.Pin.PULL_UP)
        scl = machine.Pin(int(scl_g), machine.Pin.OPEN_DRAIN, machine.Pin.PULL_UP)
    except Exception:
        sda = machine.Pin(int(sda_g))
        scl = machine.Pin(int(scl_g))
    return machine.SoftI2C(sda=sda, scl=scl, freq=freq, timeout=5000)


def feed_wdt(wdt):
    if wdt is not None:
        try:
            wdt.feed()
        except Exception:
            pass


def _load_drv(sec):
    if sec in _drv_loaded:
        return _drv_ns
    now = time.ticks_ms()
    nxt = _drv_retry.get(sec)
    if nxt is not None and time.ticks_diff(now, nxt) < 0:
        return None
    if sec != "core" and not sec.startswith("hw_") and "core" not in _drv_loaded:
        if _load_drv("core") is None:
            return None
    gc.collect()
    try:
        if not _drv_ns:
            _drv_ns.update({
                "math": math, "struct": struct, "time": time, "machine": machine,
                "json": json, "gc": gc, "_load_drv": _load_drv, "_drv_fn": _drv_fn,
                "_drv_ns": _drv_ns, "_make_i2c": _make_i2c, "feed_wdt": feed_wdt,
            })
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
            print("drv section missing:", sec)
            _drv_retry[sec] = time.ticks_add(now, 10000)
            return None
        src = "".join(buf)
        buf = None
        gc.collect()
        exec(src, _drv_ns)
        src = None
        _drv_loaded.add(sec)
        _drv_retry.pop(sec, None)
        gc.collect()
        print("drv loaded '{}' (free={} B)".format(sec, gc.mem_free()))
        return _drv_ns
    except Exception as e:
        _drv_retry[sec] = time.ticks_add(now, 10000)
        print("drv load err [{}]: {} (free={} B)".format(sec, e, gc.mem_free()))
        gc.collect()
        return None


def _drv_fn(sec, name):
    ns = _load_drv(sec)
    return ns.get(name) if ns else None


def _unload_drivers():
    _drv_ns.clear()
    _drv_loaded.clear()
    _drv_retry.clear()
    if "drivers" in sys.modules:
        try:
            del sys.modules["drivers"]
        except Exception:
            pass
    gc.collect()


def detect_reset_reason():
    try:
        c = machine.reset_cause()
        for attr, name in (("WDT_RESET", "watchdog"), ("PWRON_RESET", "power_on"), ("SOFT_RESET", "soft_reset"), ("DEEPSLEEP_RESET", "deep_sleep")):
            if c == getattr(machine, attr, -1):
                return name
    except Exception:
        pass
    return "unknown"


def increment_boot_count():
    n = 0
    try:
        with open(BOOT_STATE_PATH, "r") as f:
            n = int(json.load(f).get("boot_count", 0))
    except Exception:
        pass
    n += 1
    try:
        with open(BOOT_STATE_PATH, "w") as f:
            json.dump({"boot_count": n}, f)
    except Exception:
        pass
    return n


def save_local_failsafe(comps, safety, tel_ms=None):
    try:
        p = {"components": comps, "safety": safety}
        if tel_ms is not None:
            p["telemetry_interval_ms"] = int(tel_ms)
        with open(FAILSAFE_PATH, "w") as f:
            json.dump(p, f)
    except Exception as e:
        print("failsafe save err:", e)


def load_local_failsafe():
    try:
        with open(FAILSAFE_PATH, "r") as f:
            return json.load(f)
    except Exception:
        return None


def detect_board_type():
    try:
        m = os.uname().machine.lower()
        if "rp2350" in m or "pico 2" in m:
            return "pico_2_w"
    except Exception:
        pass
    return "pico_w"


def _bootstrap_uf2_cfg():
    try:
        import uctypes
        addr = 0x103FF000 if detect_board_type() == "pico_2_w" else 0x101FF000
        hdr = uctypes.bytes_at(addr, 21)
        if not hdr.startswith(UF2_CFG_MAGIC):
            return None
        ln, _crc = struct.unpack("<II", hdr[13:21])
        if ln == 0 or ln > 3800:
            return None
        cfg = json.loads(uctypes.bytes_at(addr + 21, ln).decode("utf-8"))
        with open(CONFIG_PATH, "w") as f:
            json.dump(cfg, f)
        return cfg
    except Exception:
        return None


def load_config():
    try:
        with open(CONFIG_PATH, "r") as f:
            return json.load(f)
    except OSError:
        cfg = _bootstrap_uf2_cfg()
        if cfg is not None:
            return cfg
        raise


class HardwareManager:
    def __init__(self):
        self.components = {}
        self.handles = {}
        self.i2c_buses = {}
        self.uart_buses = {}
        self.driver_states = {}
        self.setpoints = {}
        self.pulse_deadlines = {}
        self.pulse_counts = {}
        self.total_pulses = {}
        self.last_edge_ms = {}
        self.last_pulse_ms = {}
        self.quad_counts = {}
        self.quad_prev_ab = {}
        self.quad_last_counts = {}
        self.quad_last_ms = {}
        self.spi_buses = {}
        self.spi_slaves = {}
        self.hs_trigger_cids = set()
        self.hs_uart_cids = set()
        self.hs_periodic_cids = set()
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

    def apply_config(self, comps, wdt=None):
        fn = _drv_fn("hw_cfg", "hw_apply_config")
        if fn:
            fn(self, comps, wdt=wdt)

    def apply_setpoint(self, cid, value):
        fn = _drv_fn("hw_set", "hw_apply_setpoint")
        return fn(self, cid, value) if fn else False

    def tick_fast(self, wdt=None):
        if not (self.pulse_deadlines or self.hs_trigger_cids or self.hs_uart_cids or self.hs_periodic_cids or self.spi_slaves or self.i2c_buses):
            return
        fn = _drv_fn("hw_tick", "hw_tick_fast")
        if fn:
            fn(self, wdt=wdt)

    def read_telemetry(self, wdt=None):
        if not self.components:
            return {}, []
        fn = _drv_fn("hw_tel", "hw_read_telemetry")
        return fn(self, wdt=wdt) if fn else ({}, [])

    def run_handshake_test(self, req, wdt=None):
        fn = _drv_fn("hw_hs_test", "hw_run_handshake_test")
        if fn:
            return fn(self, req, wdt=wdt)
        return {"ok": False, "aborted": True, "skip_poll": False, "total_ms": 0, "steps": [], "error": "hw_hs_test load failed"}


_WIFI_ST = {0: "IDLE", 1: "CONNECTING", 2: "NO_IP", 3: "GOT_IP", -1: "CONNECT_FAIL", -2: "NO_AP_FOUND", -3: "WRONG_PASSWORD"}


def connect_wifi(ssid, password, hw, wdt=None):
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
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
            print("Wi-Fi: status {} ({})".format(st, _WIFI_ST.get(st, str(st))))
            last_st = st
        if wlan.isconnected() or st == 3:
            hw.set_status_led(True)
            time.sleep_ms(200)
            feed_wdt(wdt)
            print("Wi-Fi: connected IP={}".format(wlan.ifconfig()[0]))
            return wlan
        if st < 0:
            if st == -2:
                try:
                    feed_wdt(wdt)
                    nets = sorted(wlan.scan(), key=lambda x: -x[3])[:6]
                    print("Wi-Fi visible:", ", ".join(n[0].decode("utf-8", "ignore") for n in nets if n[0]))
                except Exception:
                    pass
            raise RuntimeError("Wi-Fi failed: status={}".format(st))
        hw.set_status_led((i % 2) == 0)
        time.sleep(0.25)
        hw.set_status_led(False)
        time.sleep(0.25)
    raise RuntimeError("Wi-Fi timed out: status={}".format(wlan.status()))


def apply_offline_failsafes(hw, safety_cfg):
    if not ((safety_cfg or {}).get("fallbacks") or []):
        return
    fn = _drv_fn("hw_failsafe", "apply_offline_failsafes")
    if fn:
        fn(hw, safety_cfg)


def apply_ota_files(files_dict):
    for fn, content in files_dict.items():
        if fn not in ("main.py", "ws_client.py", "drivers.py"):
            continue
        tmp = fn + ".tmp"
        with open(tmp, "w") as f:
            f.write(content)
        try:
            os.remove(fn)
        except OSError:
            pass
        os.rename(tmp, fn)


def _handle_ota(mt, data, ws, wdt):
    cid = data.get("command_id", "")
    feed_wdt(wdt)
    try:
        if mt == "ota_chunk":
            fn = data.get("filename", "")
            if fn not in ("main.py", "ws_client.py", "drivers.py"):
                raise ValueError("Bad OTA file")
            with open(fn + ".ota", "a" if data.get("append") else "w") as f:
                f.write(data.get("data", ""))
            gc.collect()
            ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
            return
        if mt == "ota_commit":
            fl = data.get("files", [])
            for fn in fl:
                if fn in ("main.py", "ws_client.py", "drivers.py") and os.stat(fn + ".ota")[6] <= 0:
                    raise OSError("Empty OTA: " + fn)
            for fn in fl:
                if fn not in ("main.py", "ws_client.py", "drivers.py"):
                    continue
                try: os.remove(fn)
                except OSError: pass
                os.rename(fn + ".ota", fn)
        else:
            apply_ota_files(data.get("files", {}))
        ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
        ws.close()
        time.sleep(0.5)
        machine.reset()
    except Exception as e:
        ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": False, "error": str(e)}))


def _connect_hub(server_url, wdt):
    conn_timer = None
    if wdt is not None:
        try:
            rem = [4]
            def _wcb(_t):
                if rem[0] > 0:
                    rem[0] -= 1
                    feed_wdt(wdt)
            conn_timer = machine.Timer(-1)
            conn_timer.init(period=2500, mode=machine.Timer.PERIODIC, callback=_wcb)
        except Exception:
            conn_timer = None
    try:
        return WebSocketClient.connect(server_url, timeout=4.0, feed_fn=lambda: feed_wdt(wdt))
    finally:
        if conn_timer is not None:
            try: conn_timer.deinit()
            except Exception: pass


def _arm_wdt(wdt, safety_cfg):
    if wdt is not None or not safety_cfg.get("watchdog_enabled", True):
        return wdt
    try:
        wdt_ms = max(1000, min(8300, int(safety_cfg.get("watchdog_timeout_ms", 8000))))
        wdt = machine.WDT(timeout=wdt_ms)
        print("MCUHive WDT armed:", wdt_ms, "ms")
    except Exception as e:
        print("WDT unavailable:", e)
    return wdt


def _handle_msg(data, ws, hw, st):
    mt = data.get("type")
    if mt == "sync_config":
        comps = data.get("components", [])
        st["cached"] = None
        hw.apply_config(comps, wdt=st["wdt"])
        if data.get("safety"):
            st["safety"] = data["safety"]
        if data.get("telemetry_interval_ms") is not None:
            try:
                nm = max(150, min(60000, int(data["telemetry_interval_ms"])))
                if nm != st["tel_ms"]:
                    st["tel_ms"] = nm
                    st["last_tx"] = time.ticks_add(time.ticks_ms(), -nm)
            except Exception:
                pass
        save_local_failsafe(comps, st["safety"], st["tel_ms"])
        print("Hub: synced {} component(s) (poll={} ms, free={} B)".format(len(comps), st["tel_ms"], gc.mem_free()))
        st["wdt"] = _arm_wdt(st["wdt"], st["safety"])
    elif mt == "command":
        cid = data.get("component_id")
        ok = hw.apply_setpoint(cid, float(data.get("value", 0.0))) if (data.get("action") == "set_setpoint" and cid) else False
        ws.send_text(json.dumps({"type": "ack", "command_id": data.get("command_id", ""), "ok": ok}))
        st["last_tx"] = time.ticks_add(time.ticks_ms(), -st["tel_ms"])
    elif mt in ("ota_chunk", "ota_commit", "ota_update"):
        _handle_ota(mt, data, ws, st["wdt"])
    elif mt in ("scan_i2c", "pin_test", "run_handshake"):
        fn = _drv_fn("hw_rpc", "hw_handle_rpc")
        if fn:
            fn(mt, data, ws, hw, wdt=st["wdt"])
    elif mt == "ping":
        ws.send_text(json.dumps({"type": "pong"}))


def run():
    gc.collect()
    try:
        gc.threshold(gc.mem_free() // 4 + gc.mem_alloc())
    except Exception:
        pass
    hw = HardwareManager()
    boot_ms = time.ticks_ms()
    reset_reason = detect_reset_reason()
    boot_count = increment_boot_count()

    cfg = load_config()
    device_id, site_id = cfg["device_id"], cfg.get("site_id", "site-home")
    token, server_url = cfg["token"], cfg["server_url"]
    wifi_ssid, wifi_password = cfg["wifi_ssid"], cfg["wifi_password"]
    board_type = cfg.get("board_type") or detect_board_type()
    st = {
        "tel_ms": int(cfg.get("telemetry_interval_ms", 2000)),
        "safety": {"watchdog_enabled": True, "watchdog_timeout_ms": 8000, "offline_timeout_s": 30, "fallbacks": []},
        "cached": None,
        "wdt": None,
        "last_tx": boot_ms,
    }
    cfg = None

    print("MCUHive Agent {} booting (device={}, site={}, board={}, reset={}, boot=#{})".format(
        FIRMWARE_VERSION, device_id, site_id, board_type, reset_reason, boot_count
    ))

    cached = load_local_failsafe()
    if cached:
        if cached.get("components"): st["cached"] = cached["components"]
        if cached.get("safety"): st["safety"] = cached["safety"]
        if cached.get("telemetry_interval_ms") is not None:
            try: st["tel_ms"] = max(150, min(60000, int(cached["telemetry_interval_ms"])))
            except Exception: pass
    cached = None
    gc.collect()

    for i in range(10):
        hw.set_status_led((i % 2) == 0)
        time.sleep(0.25)
    hw.set_status_led(False)

    last_comm_ms = time.ticks_ms()
    failsafe_active = False

    while True:
        ws = None
        try:
            feed_wdt(st["wdt"])
            wlan = connect_wifi(wifi_ssid, wifi_password, hw, wdt=st["wdt"])
            ip_addr = wlan.ifconfig()[0]
            try: rssi = wlan.status("rssi")
            except Exception: rssi = -55

            if server_url.startswith("wss://"):
                _unload_drivers()
            gc.collect()
            print("Hub: connecting to {} (site={}, free RAM: {} B)...".format(server_url, site_id, gc.mem_free()))
            ws = _connect_hub(server_url, st["wdt"])

            ws.send_text(json.dumps({
                "type": "hello", "site_id": site_id, "device_id": device_id, "token": token,
                "board_type": board_type, "firmware_version": FIRMWARE_VERSION,
                "ip_address": ip_addr, "rssi": rssi,
                "uptime_s": max(0, time.ticks_diff(time.ticks_ms(), boot_ms) // 1000),
                "boot_count": boot_count, "reset_reason": reset_reason, "free_mem_bytes": gc.mem_free(),
            }))
            print("Hub: WebSocket connected! Sent hello as '{}' (free RAM: {} B)".format(device_id, gc.mem_free()))
            last_comm_ms = st["last_tx"] = last_fast = time.ticks_ms()
            failsafe_active = False

            while True:
                feed_wdt(st["wdt"])
                now_l = time.ticks_ms()
                if time.ticks_diff(now_l, last_fast) >= 80:
                    last_fast = now_l
                    hw.tick_fast(st["wdt"])
                msg = ws.recv_text()
                if msg:
                    last_comm_ms = time.ticks_ms()
                    _handle_msg(json.loads(msg), ws, hw, st)
                now = time.ticks_ms()
                if time.ticks_diff(now, st["last_tx"]) >= st["tel_ms"]:
                    st["wdt"] = _arm_wdt(st["wdt"], st["safety"])
                    st["last_tx"] = now
                    try: rssi = wlan.status("rssi")
                    except Exception: rssi = None
                    ps, cr = hw.read_telemetry(st["wdt"])
                    ws.send_text(json.dumps({
                        "type": "telemetry", "rssi": rssi,
                        "uptime_s": max(0, time.ticks_diff(now, boot_ms) // 1000),
                        "free_mem_bytes": gc.mem_free(), "failsafe_active": failsafe_active,
                        "pin_states": ps, "components": cr,
                    }))
        except (WebSocketClosed, Exception) as e:
            print("MCUHive connection interrupted ({}): {}".format(type(e).__name__, e))
            hw.set_status_led(False)
            if ws: ws.close()
            gc.collect()
            if getattr(e, "args", None) and e.args and e.args[0] == 12:
                try:
                    import micropython
                    micropython.mem_info()
                except Exception:
                    pass
            off_ms = int(st["safety"].get("offline_timeout_s", 30)) * 1000
            for _ in range(3):
                feed_wdt(st["wdt"])
                if time.ticks_diff(time.ticks_ms(), last_comm_ms) >= off_ms:
                    st["wdt"] = _arm_wdt(st["wdt"], st["safety"])
                    if not hw.components and st["cached"]:
                        hw.apply_config(st["cached"], wdt=st["wdt"])
                    if not failsafe_active:
                        print("MCUHive entering offline edge failsafe!")
                    failsafe_active = True
                    apply_offline_failsafes(hw, st["safety"])
                time.sleep(1)


if __name__ == "__main__":
    run()
