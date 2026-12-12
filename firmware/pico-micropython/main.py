# MCUHive Base Agent for Raspberry Pi Pico W / Pico 2 W (MicroPython 0.9.5-mpy)
# Ultra-low RAM: compiles ONLY the active sensor's <=4 KB section from drivers.py on demand!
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

FIRMWARE_VERSION = "0.9.5-mpy"
CONFIG_PATH = "config.json"
FAILSAFE_PATH = "failsafe.json"
BOOT_STATE_PATH = "boot_state.json"
UF2_CFG_MAGIC = b"MCUHIVE_CFG1\x00"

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
            _drv_ns["math"] = math
            _drv_ns["struct"] = struct
            _drv_ns["time"] = time
            _drv_ns["machine"] = machine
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


def _dispatch_setpoint(ident, cat_id, comp, cid, value, i2c_buses, driver_states):
    i2c = i2c_buses.get(cid)
    if i2c is not None:
        if cat_id == "emc2101_fan":
            fn = _drv_fn("pwr", "set_emc2101_pwm")
            if fn:
                fn(i2c, value)
                return True
        if cat_id == "sparkfun_qwiic_relay":
            fn = _drv_fn("pwr", "set_qwiic_relay")
            if fn:
                fn(i2c, value > 0.5)
                return True
        if "mcp4725" in ident:
            fn = _drv_fn("pwr", "set_mcp4725_dac")
            return fn(i2c, value) if fn else False
        if "pca9685" in ident:
            fn = _drv_fn("pwr", "set_pca9685_pwm")
            return fn(i2c, value, driver_states.setdefault(cid, {})) if fn else False
    if cat_id == "neopixel_ws2812b" or "ws2812" in ident or "neopixel" in ident:
        fn = _drv_fn("opt", "set_neopixel_brightness")
        if fn:
            for b in comp.get("pins", []):
                return fn(b["gpio"], value)
    return None


_I2C_RT = (
    (("l3g4200", "l3gd20"), "imu", "read_l3g_gyro", "c"),
    (("mpu6050", "mpu-6050", "mpu6500", "mpu9250"), "imu", "read_mpu6050", "c"),
    (("adxl345",), "imu", "read_adxl345", "c"),
    (("lis3dh",), "imu", "read_lis3dh", "c"),
    (("mcp9808",), "env", "read_mcp9808_c", "r"),
    (("sht40", "sht41", "sht45"), "env", "read_sht40", "rs"),
    (("sht30", "sht31", "sht35"), "env", "read_sht3x", "rs"),
    (("aht20", "aht10", "aht21"), "env", "read_aht20", "rs"),
    (("bme280", "bmp280"), "env", "read_bme280", "r"),
    (("tmp102", "tmp117", "lm75"), "env2", "read_tmp102_117_lm75_c", "ri"),
    (("htu21", "si7021"), "env2", "read_htu21_si7021", "rst"),
    (("mlx90614",), "env2", "read_mlx90614", "rst"),
    (("ds3231",), "env2", "read_ds3231_temp_c", "rt"),
    (("ina219",), "pwr", "read_ina219", "rs"),
    (("ina260",), "pwr", "read_ina260", "rst"),
    (("ina3221",), "pwr", "read_ina3221", "rsc"),
    (("ads1115", "ads1015"), "pwr", "read_ads1115", "rc"),
    (("bh1750",), "opt", "read_bh1750", "r"),
    (("veml7700",), "opt", "read_veml7700", "rt"),
    (("tsl2591",), "opt", "read_tsl2591", "c"),
    (("tcs34725",), "opt", "read_tcs34725", "c"),
    (("hmc5883",), "opt", "read_magnetometer", "m0"),
    (("qmc5883",), "opt", "read_magnetometer", "m1"),
)


def _dispatch_i2c_read(i2c, ident, st, cid, setpoints):
    if "emc2101" in ident:
        fn = _drv_fn("pwr", "read_emc2101_rpm")
        return None, setpoints.get(cid, 0.0), (fn(i2c) if fn else None), []
    if "mcp4725" in ident or "pca9685" in ident or "qwiic_relay" in ident:
        return None, setpoints.get(cid, 0.0), None, []
    for keys, sec_n, fn_n, mode in _I2C_RT:
        if any(k in ident for k in keys):
            fn = _drv_fn(sec_n, fn_n)
            if not fn:
                return None, None, None, []
            if mode == "c":
                r, ch = fn(i2c, st)
                return r, None, None, ch
            if mode == "r":
                return fn(i2c), None, None, []
            if mode == "rs":
                r, s = fn(i2c)
                return r, None, s, []
            if mode == "rt":
                return fn(i2c, st), None, None, []
            if mode == "ri":
                return fn(i2c, st, ident), None, None, []
            if mode == "rst":
                r, s = fn(i2c, st)
                return r, None, s, []
            if mode == "rsc":
                r, s, ch = fn(i2c, st)
                return r, None, s, ch
            if mode == "rc":
                r, ch = fn(i2c)
                return r, None, None, ch
            r, ch = fn(i2c, st, mode == "m1")
            return r, None, None, ch
    fn = _drv_fn("tools", "probe_i2c_wiring")
    if fn:
        r, ch = fn(i2c, st)
        return r, None, None, ch
    return None, None, None, []


def _dispatch_chip_read(ident, comp, hs, st, pin_states):
    raw = sec = None
    chs = []
    if "dht11" in ident or "dht22" in ident or "am2302" in ident:
        fn = _drv_fn("wire", "read_dht")
        if fn:
            for b in comp.get("pins", []):
                raw, sec = fn(b["gpio"], "dht11" in ident)
                if raw is not None:
                    pin_states[str(int(b["gpio"]))] = {"mode": "digital_in", "value": raw}
                break
    elif "hx711" in ident:
        dt, sck = hs.get("dt") or hs.get("dout"), hs.get("sck") or hs.get("pd_sck")
        fn = _drv_fn("wire", "read_hx711") if (dt is not None and sck is not None) else None
        if fn:
            raw = fn(dt, sck)
    elif "max6675" in ident:
        sck, mi, cs = hs.get("sck"), hs.get("miso") or hs.get("so"), hs.get("cs")
        fn = _drv_fn("spi", "read_max6675_c") if (sck and mi and cs) else None
        if fn:
            raw = fn(sck, mi, cs)
    elif "max31855" in ident:
        sck, mi, cs = hs.get("sck") or hs.get("clk"), hs.get("miso") or hs.get("do") or hs.get("so"), hs.get("cs")
        fn = _drv_fn("spi", "read_max31855_c") if (sck and mi and cs) else None
        if fn:
            raw, chs = fn(sck, mi, cs)
    elif "max31856" in ident:
        sck, mo, mi, cs = hs.get("sck") or hs.get("clk"), hs.get("mosi") or hs.get("sdi"), hs.get("miso") or hs.get("sdo"), hs.get("cs")
        fn = _drv_fn("spi", "read_max31856_c") if (sck and mo and mi and cs) else None
        if fn:
            raw, chs = fn(sck, mo, mi, cs, st)
    elif "max31865" in ident or "pt100" in ident or "pt1000" in ident:
        sck, mo, mi, cs = hs.get("sck") or hs.get("clk"), hs.get("mosi") or hs.get("sdi"), hs.get("miso") or hs.get("sdo"), hs.get("cs")
        fn = _drv_fn("spi", "read_max31865_rtd_c") if (sck and mo and mi and cs) else None
        if fn:
            raw, chs = fn(sck, mo, mi, cs, st, "pt1000" in ident)
    return raw, sec, chs


def _dispatch_uart_read(u_obj, de_pin, st, ident, cfg=None):
    bp = str((cfg or {}).get("bus_protocol") or "").lower()
    bch = (cfg or {}).get("bus_channels") or []
    if bp == "davis_loop":
        fn = _drv_fn("davis_loop", "read_davis_loop")
        return fn(u_obj, st, bch) if fn else (None, [])
    if bp == "davis_cabled_iss":
        fn = _drv_fn("davis_iss", "read_davis_cabled_iss")
        return fn(u_obj, de_pin, st, bch) if fn else (None, [])
    if bp == "modbus_rtu" and bch:
        _load_drv("modbus")
        fn = _drv_fn("modbus_bus", "read_modbus_bus")
        return fn(u_obj, de_pin, st, bch) if fn else (None, [])
    if bp == "modbus_rtu" or any(k in ident for k in ("modbus", "rs485", "rs-485", "eastron", "sdm", "renogy", "epever", "pylontech", "soil", "7in1", "evcc", "mbmap", "mbdb", "omron", "e5cc", "e5cn")):
        fn = _drv_fn("modbus", "read_modbus_sensor")
        return fn(u_obj, de_pin, st, ident) if fn else (None, [])
    fn = _drv_fn("scpi", "read_scpi_ascii")
    return fn(u_obj, st, ident) if fn else (None, [])


def _make_i2c(sda_g, scl_g, freq=100000):
    try:
        sda = machine.Pin(int(sda_g), machine.Pin.OPEN_DRAIN, machine.Pin.PULL_UP)
        scl = machine.Pin(int(scl_g), machine.Pin.OPEN_DRAIN, machine.Pin.PULL_UP)
    except Exception:
        sda = machine.Pin(int(sda_g))
        scl = machine.Pin(int(scl_g))
    return machine.SoftI2C(sda=sda, scl=scl, freq=freq, timeout=5000)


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


def eval_local_curve(val, pts):
    if not pts:
        return 0.0
    s = sorted(pts, key=lambda p: p[0])
    if val <= s[0][0]:
        return float(s[0][1])
    if val >= s[-1][0]:
        return float(s[-1][1])
    for i in range(len(s) - 1):
        x0, y0 = float(s[i][0]), float(s[i][1])
        x1, y1 = float(s[i + 1][0]), float(s[i + 1][1])
        if x0 <= val <= x1:
            return y1 if abs(x1 - x0) < 1e-6 else y0 + ((val - x0) / (x1 - x0)) * (y1 - y0)
    return float(s[-1][1])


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

    def _release_all(self):
        for ch in self.handles.values():
            for h in ch.values():
                for fn in ("deinit",):
                    if hasattr(h, fn):
                        try:
                            h.deinit()
                        except Exception:
                            pass
                if hasattr(h, "irq"):
                    try:
                        h.irq(handler=None)
                    except Exception:
                        pass
        for u in self.uart_buses.values():
            try:
                if hasattr(u[0], "deinit"):
                    u[0].deinit()
            except Exception:
                pass
        if self.spi_slaves:
            sfn = _drv_ns.get("stop_rp2_spi_slave")
            for sl in self.spi_slaves.values():
                if sfn:
                    try: sfn(sl)
                    except Exception: pass
        for d in (
            self.handles, self.i2c_buses, self.uart_buses, self.spi_buses, self.spi_slaves, self.driver_states,
            self.pulse_deadlines, self.pulse_counts, self.total_pulses,
            self.last_edge_ms, self.last_pulse_ms, self.quad_counts,
            self.quad_prev_ab, self.quad_last_counts, self.quad_last_ms,
            self.hs_trigger_cids, self.hs_uart_cids, self.hs_periodic_cids,
        ):
            d.clear()

    def _hw_signature(self, comps):
        out = []
        for c in comps or []:
            cfg = c.get("config") or {}
            ps = tuple((int(b["gpio"]), b.get("role", ""), b.get("mode", ""), b.get("pull") or "") for b in (c.get("pins") or []))
            hs_s = json.dumps(cfg.get("handshake_steps") or [])
            ser_s = json.dumps(cfg.get("handshake_serial") or {})
            slv_s = json.dumps(cfg.get("spi_slave") or {})
            out.append((c.get("id", ""), c.get("catalog_id") or "", c.get("hardware_label") or "", c.get("kind") or "", ps, cfg.get("pwm_freq_hz"), bool(cfg.get("invert", False)), hs_s, ser_s, slv_s))
        return tuple(out)

    def _make_uart(self, utx, urx, baud, ser):
        uid = 1 if (utx in (4, 8) or urx in (5, 9)) else 0
        ser = ser or {}
        bd = int(ser.get("baud_rate") or baud or 9600)
        kw = {"baudrate": bd, "bits": int(ser.get("data_bits") or 8), "stop": int(ser.get("stop_bits") or 1)}
        par = (ser.get("parity") or "none").lower()
        kw["parity"] = 0 if par == "even" else (1 if par == "odd" else None)
        if utx is not None:
            kw["tx"] = machine.Pin(utx)
        if urx is not None:
            kw["rx"] = machine.Pin(urx)
        inv = (getattr(machine.UART, "INV_TX", 0) if ser.get("invert_tx") else 0) | (getattr(machine.UART, "INV_RX", 0) if ser.get("invert_rx") else 0)
        if inv:
            kw["invert"] = inv
        try:
            return machine.UART(uid, **kw), bd
        except Exception:
            kw.pop("invert", None)
            return machine.UART(uid, **kw), bd

    def _run_hs(self, steps, trigger, hs, uart=None, de_pin=None, baud=9600, i2c=None, spi=None, serial=None, state=None, wdt=None, fired=None, uart_rx=None, group=None, trace=False):
        if not steps:
            return {"ok": True, "aborted": False, "skip_poll": False, "total_ms": 0, "steps": []}
        if _load_drv("hs_util") is None:
            return {"ok": False, "aborted": True, "skip_poll": False, "total_ms": 0, "steps": [], "error": "hs_util load failed"}
        fn = _drv_fn("handshake", "run_handshake_steps")
        if fn is None:
            return {"ok": False, "aborted": True, "skip_poll": False, "total_ms": 0, "steps": [], "error": "handshake load failed"}
        need_u = any((s.get("action") or "").startswith("uart_") for s in steps)
        need_b = any((s.get("action") or "").startswith("i2c_") or s.get("action") == "spi_transfer" for s in steps)
        need_p = any(not ((s.get("action") or "").startswith("uart_") or (s.get("action") or "").startswith("i2c_") or s.get("action") == "spi_transfer") for s in steps)
        ctx = {
            "de_pin": de_pin, "baud": baud, "i2c": i2c, "spi": spi, "serial": serial or {},
            "state": state, "uart_rx": uart_rx, "group": group, "trace": trace,
            "uart_fn": _drv_fn("hs_uart", "_exec_hs_uart") if need_u else None,
            "bus_fn": _drv_fn("hs_bus", "_exec_hs_bus") if need_b else None,
            "pin_fn": _drv_fn("hs_pin", "_exec_hs_pin") if need_p else None,
        }
        return fn(steps, trigger, hs, uart, lambda: feed_wdt(wdt), fired, ctx)

    def _run_comp_hs(self, cid, trigger, wdt=None, fired=None, uart_rx=None):
        comp = self.components.get(cid)
        if not comp:
            return None
        cfg = comp.get("config") or {}
        hsteps = cfg.get("handshake_steps") or []
        if not hsteps or not any((s.get("enabled", True) is not False) and (s.get("trigger") or "on_init") == trigger for s in hsteps):
            return None
        u_t = self.uart_buses.get(cid)
        try:
            return self._run_hs(
                hsteps, trigger, self.handles.get(cid, {}),
                uart=u_t[0] if u_t else None, de_pin=u_t[1] if u_t else None, baud=u_t[2] if u_t else 9600,
                i2c=self.i2c_buses.get(cid), spi=self.spi_buses.get(cid),
                serial=cfg.get("handshake_serial"), state=self.driver_states.setdefault(cid, {}),
                wdt=wdt, fired=fired, uart_rx=uart_rx,
            )
        except Exception as e:
            print("handshake {} err:".format(trigger), e)
            return None

    def _start_spi_slave(self, pins, slv_cfg):
        if not slv_cfg or not slv_cfg.get("enabled"):
            return None
        if _load_drv("hs_spi_irq") is None or _load_drv("hs_spi_gen") is None:
            return {"ok": False, "error": "hs_spi_irq/gen load failed"}
        fn = _drv_fn("hs_spi_slave", "start_rp2_spi_slave")
        if fn is None:
            return {"ok": False, "error": "hs_spi_slave load failed"}
        return fn(pins, slv_cfg)

    def run_handshake_test(self, req, wdt=None):
        cid = req.get("component_id")
        steps = req.get("steps") or []
        pins = req.get("pins") or []
        ser = req.get("serial")
        slv_cfg = req.get("spi_slave")
        trig = req.get("trigger") or "all"
        grp = req.get("group") or None
        if trig == "spi_slave" or (slv_cfg and slv_cfg.get("enabled") and not steps):
            st_fn = _drv_fn("hs_spi_gen", "read_spi_slave_status")
            hex_fn = _drv_fn("hs_util", "_hs_hex")
            handle = self.spi_slaves.get(cid) if cid else None
            tmp = False
            if handle is None and slv_cfg and slv_cfg.get("enabled"):
                handle = self._start_spi_slave(pins, slv_cfg)
                tmp = True
            try:
                info = st_fn(handle) if (st_fn and handle) else (handle or {"ok": False, "error": "SPI slave disabled"})
                ok = bool(info.get("ok"))
                rx = info.get("last_rx") or b""
                det = (
                    "SPI{} Mode {} ({} rules) · txns={} matched={} unmatched={} tx={}B last_cmd=0x{:02X}".format(
                        info.get("spi_id", 0), info.get("mode", 0), info.get("rules", 0),
                        info.get("transactions", 0), info.get("matched", 0), info.get("unmatched", 0),
                        info.get("tx_bytes", 0), info.get("last_cmd", 0),
                    )
                    if ok
                    else str(info.get("error") or "SPI slave error")
                )
                ent = {"step_id": "spi-slave", "index": 0, "action": "spi_slave_responder", "status": "ok" if ok else "error", "duration_ms": 0, "attempts": 1, "detail": det}
                if rx and hex_fn:
                    ent["rx_hex"] = hex_fn(rx)
                return {"ok": ok, "aborted": not ok, "skip_poll": False, "total_ms": 0, "steps": [ent], "error": None if ok else det}
            finally:
                if tmp and handle and handle.get("ok"):
                    sfn = _drv_ns.get("stop_rp2_spi_slave")
                    if sfn: sfn(handle)
        comp = self.components.get(cid) if cid else None
        use_live = False
        if comp is not None and not ser:
            cp = [(int(b["gpio"]), b.get("role", ""), b.get("mode", ""), b.get("pull") or "") for b in (comp.get("pins") or [])]
            rp = [(int(b["gpio"]), b.get("role", ""), b.get("mode", ""), b.get("pull") or "") for b in pins]
            if not rp or rp == cp:
                use_live = True
        if use_live:
            u_t = self.uart_buses.get(cid)
            cfg = comp.get("config") or {}
            return self._run_hs(
                steps, trig, self.handles.get(cid, {}),
                uart=u_t[0] if u_t else None, de_pin=u_t[1] if u_t else None, baud=u_t[2] if u_t else 9600,
                i2c=self.i2c_buses.get(cid), spi=self.spi_buses.get(cid),
                serial=ser or cfg.get("handshake_serial"), state={}, wdt=wdt, group=grp, trace=True,
            )
        hs, spi = {}, {}
        sda = scl = utx = urx = de_pin = None
        tmp_u = None
        try:
            for b in pins:
                g, role, mode, pl = int(b["gpio"]), b["role"], b["mode"], (b.get("pull") or "")
                pc = machine.Pin.PULL_UP if pl == "pull_up" else (getattr(machine.Pin, "PULL_DOWN", None) if pl == "pull_down" else None)
                if mode == "digital_out":
                    p = machine.Pin(g, getattr(machine.Pin, "OPEN_DRAIN", machine.Pin.OUT) if pl == "open_drain" else machine.Pin.OUT)
                    hs[role] = p
                    if role in ("de_re", "de", "rs485_de") or (ser and ser.get("de_re_pin_role") == role):
                        de_pin = p
                elif mode == "digital_in":
                    hs[role] = machine.Pin(g, machine.Pin.IN, pc if pl else machine.Pin.PULL_UP)
                elif mode in ("adc", "adc_ac_rms", "adc_4_20ma"):
                    hs[role] = machine.ADC(machine.Pin(g))
                elif mode == "uart_tx":
                    utx = g
                elif mode == "uart_rx":
                    urx = g
                elif mode == "i2c_sda":
                    sda = g
                elif mode == "i2c_scl":
                    scl = g
                elif mode == "spi_sck":
                    p = machine.Pin(g, machine.Pin.OUT); hs[role] = p; spi["sck"] = p
                elif mode == "spi_mosi":
                    p = machine.Pin(g, machine.Pin.OUT); hs[role] = p; spi["mosi"] = p
                elif mode == "spi_miso":
                    p = machine.Pin(g, machine.Pin.IN); hs[role] = p; spi["miso"] = p
                elif mode == "spi_cs":
                    p = machine.Pin(g, machine.Pin.OUT); p.value(1); hs[role] = p; spi["cs"] = p
                else:
                    hs[role] = machine.Pin(g, machine.Pin.IN)
            i2c = _make_i2c(sda, scl) if (sda is not None and scl is not None) else None
            bd = 9600
            if utx is not None or urx is not None:
                tmp_u, bd = self._make_uart(utx, urx, 9600, ser)
            return self._run_hs(
                steps, trig, hs, uart=tmp_u, de_pin=de_pin, baud=bd, i2c=i2c, spi=spi or None,
                serial=ser, state={}, wdt=wdt, group=grp, trace=True,
            )
        finally:
            if tmp_u is not None and hasattr(tmp_u, "deinit"):
                try: tmp_u.deinit()
                except Exception: pass

    def apply_config(self, comps, wdt=None):
        sig = self._hw_signature(comps)
        if sig == self._hw_sig and self.components:
            self.components = {c["id"]: c for c in comps}
            return
        self._release_all()
        self._hw_sig = sig
        self.components = {}
        for comp in comps:
            cid = comp["id"]
            self.components[cid] = comp
            cfg = comp.get("config", {})
            state = comp.get("state", {})
            hs = {}
            spi_d = {}
            sda = scl = utx = urx = de_pin = qa = qb = None
            ser_cfg = cfg.get("handshake_serial") or {}
            slv_cfg = cfg.get("spi_slave") or {}
            slv_on = bool(slv_cfg.get("enabled"))
            for b in comp.get("pins", []):
                g = int(b["gpio"])
                role, mode, pl = b["role"], b["mode"], (b.get("pull") or "")
                if slv_on and mode in ("spi_sck", "spi_mosi", "spi_miso", "spi_cs"):
                    continue
                pc = machine.Pin.PULL_UP if pl == "pull_up" else (getattr(machine.Pin, "PULL_DOWN", None) if pl == "pull_down" else None)
                try:
                    if mode == "pwm":
                        pwm = machine.PWM(machine.Pin(g))
                        pwm.freq(int(cfg.get("pwm_freq_hz") or 25000))
                        pwm.duty_u16(0)
                        hs[role] = pwm
                    elif mode == "digital_out":
                        pm = getattr(machine.Pin, "OPEN_DRAIN", machine.Pin.OUT) if pl == "open_drain" else machine.Pin.OUT
                        p = machine.Pin(g, pm, pc) if pc is not None else machine.Pin(g, pm)
                        p.value(1 if cfg.get("invert") else 0)
                        hs[role] = p
                        if role in ("de_re", "de", "rs485_de") or ser_cfg.get("de_re_pin_role") == role:
                            de_pin = p
                    elif mode == "digital_in":
                        hs[role] = machine.Pin(g, machine.Pin.IN, pc if pl else machine.Pin.PULL_UP)
                    elif mode in ("adc", "adc_ac_rms", "adc_4_20ma"):
                        hs[role] = machine.ADC(machine.Pin(g))
                    elif mode == "spi_sck":
                        p = machine.Pin(g, machine.Pin.OUT); hs[role] = p; spi_d["sck"] = p
                    elif mode == "spi_mosi":
                        p = machine.Pin(g, machine.Pin.OUT); hs[role] = p; spi_d["mosi"] = p
                    elif mode == "spi_miso":
                        p = machine.Pin(g, machine.Pin.IN, pc) if pc is not None else machine.Pin(g, machine.Pin.IN); hs[role] = p; spi_d["miso"] = p
                    elif mode == "spi_cs":
                        p = machine.Pin(g, machine.Pin.OUT); p.value(1); hs[role] = p; spi_d["cs"] = p
                    elif mode == "quadrature_a":
                        qa = machine.Pin(g, machine.Pin.IN, machine.Pin.PULL_UP)
                        hs[role] = qa
                    elif mode == "quadrature_b":
                        qb = machine.Pin(g, machine.Pin.IN, machine.Pin.PULL_UP)
                        hs[role] = qb
                    elif mode == "pulse_in":
                        p = machine.Pin(g, machine.Pin.IN, machine.Pin.PULL_UP)
                        self.pulse_counts[g] = 0
                        self.last_pulse_ms[g] = time.ticks_ms()

                        def _mk_irq(gg):
                            def _cb(_p):
                                self.pulse_counts[gg] = self.pulse_counts.get(gg, 0) + 1
                            return _cb

                        p.irq(trigger=machine.Pin.IRQ_FALLING, handler=_mk_irq(g))
                        hs[role] = p
                    elif mode == "pulse_counter":
                        p = machine.Pin(g, machine.Pin.IN, machine.Pin.PULL_UP)
                        self.pulse_counts[g] = 0
                        self.total_pulses[g] = 0
                        self.last_edge_ms[g] = 0
                        self.last_pulse_ms[g] = time.ticks_ms()

                        def _mk_deb(gg):
                            def _cb(_p):
                                nw = time.ticks_ms()
                                if time.ticks_diff(nw, self.last_edge_ms.get(gg, 0)) >= 15:
                                    self.last_edge_ms[gg] = nw
                                    self.pulse_counts[gg] = self.pulse_counts.get(gg, 0) + 1
                                    self.total_pulses[gg] = self.total_pulses.get(gg, 0) + 1
                            return _cb

                        p.irq(trigger=machine.Pin.IRQ_FALLING, handler=_mk_deb(g))
                        hs[role] = p
                    elif mode == "uart_tx":
                        utx = g
                    elif mode == "uart_rx":
                        urx = g
                    elif mode == "i2c_sda":
                        sda = g
                    elif mode == "i2c_scl":
                        scl = g
                    elif mode == "onewire":
                        hs[role] = g
                    else:
                        hs[role] = machine.Pin(g, machine.Pin.IN)
                except Exception as e:
                    print("pin bind err GP{}: {}".format(g, e))

            if sda is not None and scl is not None:
                try:
                    self.i2c_buses[cid] = _make_i2c(sda, scl)
                except Exception as e:
                    print("I2C init err:", e)

            if spi_d:
                self.spi_buses[cid] = spi_d
            if slv_on:
                try:
                    slv_h = self._start_spi_slave(comp.get("pins", []), slv_cfg)
                    if slv_h:
                        self.spi_slaves[cid] = slv_h
                        if slv_h.get("ok"):
                            print("SPI{} slave armed ({} rules, mode {})".format(slv_h["spi_id"], slv_h["rules"], slv_h["mode"]))
                        else:
                            print("SPI slave err:", slv_h.get("error"))
                except Exception as e:
                    print("SPI slave init err:", e)

            if utx is not None or urx is not None:
                try:
                    iu = "{} {} {}".format(comp.get("catalog_id") or "", comp.get("hardware_label") or "", comp.get("name") or "").lower()
                    bp = str(cfg.get("bus_protocol") or "").lower()
                    if bp in ("davis_loop", "davis_cabled_iss"):
                        baud = 19200
                    else:
                        baud = 115200 if "epever" in iu else (38400 if "bronkhorst" in iu else (19200 if ("davis" in iu or "victron" in iu or "alicat" in iu) else (4800 if "soil" in iu else 9600)))
                    u_obj, bd = self._make_uart(utx, urx, baud, ser_cfg)
                    self.uart_buses[cid] = (u_obj, de_pin, bd)
                    self.driver_states.setdefault(cid, {})["mb_baud"] = bd
                except Exception as e:
                    print("UART init err:", e)

            if qa is not None and qb is not None:
                self.quad_counts[cid] = 0
                self.quad_last_counts[cid] = 0
                self.quad_last_ms[cid] = time.ticks_ms()
                self.quad_prev_ab[cid] = (qa.value() << 1) | qb.value()
                lut = (0, -1, 1, 0, 1, 0, 0, -1, -1, 0, 0, 1, 0, 1, -1, 0)

                def _mk_q(cc, pa, pb):
                    def _qcb(_p):
                        cur = (pa.value() << 1) | pb.value()
                        d = lut[(self.quad_prev_ab.get(cc, cur) << 2) | cur]
                        if d:
                            self.quad_counts[cc] = self.quad_counts.get(cc, 0) + d
                        self.quad_prev_ab[cc] = cur
                    return _qcb

                qh = _mk_q(cid, qa, qb)
                tr = machine.Pin.IRQ_RISING | machine.Pin.IRQ_FALLING
                qa.irq(trigger=tr, handler=qh)
                qb.irq(trigger=tr, handler=qh)

            self.handles[cid] = hs
            sp = state.get("setpoint")
            if sp is not None and not int(cfg.get("pulse_ms") or 0):
                self.apply_setpoint(cid, float(sp))
            hsteps = cfg.get("handshake_steps") or []
            if hsteps:
                active_hs = [s for s in hsteps if s.get("enabled", True) is not False]
                if any((s.get("trigger") or "on_init") == "on_pin_trigger" for s in active_hs):
                    prev_in = {}
                    for b in comp.get("pins", []):
                        if b.get("mode") == "digital_in":
                            hp = hs.get(b["role"])
                            if hp is not None and hasattr(hp, "value"):
                                prev_in[b["role"]] = hp.value()
                    self.driver_states.setdefault(cid, {})["hs_prev"] = prev_in
                    self.hs_trigger_cids.add(cid)
                if any((s.get("trigger") or "on_init") == "on_uart_rx" for s in active_hs):
                    self.hs_uart_cids.add(cid)
                if any((s.get("trigger") or "on_init") == "periodic" for s in active_hs):
                    self.hs_periodic_cids.add(cid)
                self._run_comp_hs(cid, "on_init", wdt=wdt)

    def _is_servo(self, comp):
        cfg = comp.get("config") or {}
        if int(cfg.get("pwm_freq_hz") or 0) == 50:
            return True
        idn = "{} {} {}".format(comp.get("catalog_id") or "", comp.get("hardware_label") or "", comp.get("name") or "").lower()
        return "servo" in idn or "sg90" in idn or "mg90" in idn

    def _servo_duty(self, frac, inv=False):
        f = max(0.0, min(1.0, (1.0 - frac) if inv else frac))
        return int(((500.0 + f * 1900.0) / 20000.0) * 65535.0)

    def apply_setpoint(self, cid, value):
        comp = self.components.get(cid)
        if not comp:
            return False
        pre_r = self._run_comp_hs(cid, "before_command")
        if pre_r and pre_r.get("aborted"):
            return False
        self.setpoints[cid] = value
        cfg = comp.get("config", {})
        cat_id = comp.get("catalog_id") or ""
        min_v = float(cfg.get("min_value", 0.0))
        max_v = float(cfg.get("max_value", 100.0))
        inv = bool(cfg.get("invert", False))
        frac = max(0.0, min(1.0, (value - min_v) / (max_v - min_v))) if max_v > min_v else 0.0

        if comp.get("kind") == "analog_sensor":
            if cid in self.driver_states and "angles" in self.driver_states[cid]:
                self.driver_states[cid]["angles"] = [0.0, 0.0, 0.0]
                self.driver_states[cid]["last_ms"] = time.ticks_ms()
                return True
            for b in comp.get("pins", []):
                m = b.get("mode")
                if m == "pulse_counter":
                    g = int(b["gpio"])
                    self.total_pulses[g] = 0
                    self.pulse_counts[g] = 0
                    return True
                if m in ("quadrature_a", "quadrature_b"):
                    self.quad_counts[cid] = self.quad_last_counts[cid] = 0
                    self.quad_last_ms[cid] = time.ticks_ms()
                    return True

        ident = "{} {} {}".format(cat_id, comp.get("hardware_label") or "", comp.get("name") or "").lower()
        if cid in self.i2c_buses or cat_id == "neopixel_ws2812b" or "ws2812" in ident or "neopixel" in ident:
            try:
                res = _dispatch_setpoint(ident, cat_id, comp, cid, value, self.i2c_buses, self.driver_states)
                if res is not None:
                    return res
            except Exception as e:
                print("driver set err:", e)

        hs = self.handles.get(cid, {})
        pulse_ms = int(cfg.get("pulse_ms") or 0)
        if pulse_ms > 0:
            pulse_ms = max(50, min(10000, pulse_ms))
        is_srv = self._is_servo(comp)
        self.pulse_deadlines.pop(cid, None)

        hs_roles = set(s.get("pin_role") for s in (cfg.get("handshake_steps") or []) if s.get("pin_role"))
        out_pins = [b for b in comp.get("pins", []) if b.get("mode") == "digital_out"]
        for b in comp.get("pins", []):
            h = hs.get(b["role"])
            if h is None:
                continue
            mode = b["mode"]
            if mode == "pwm":
                if is_srv:
                    try:
                        h.freq(50)
                    except Exception:
                        pass
                    if value > min_v:
                        h.duty_u16(self._servo_duty(frac, inv))
                        if pulse_ms > 0:
                            self.pulse_deadlines[cid] = (time.ticks_add(time.ticks_ms(), pulse_ms), "srv_ret")
                    else:
                        h.duty_u16(self._servo_duty(0.0, inv))
                        self.pulse_deadlines[cid] = (time.ticks_add(time.ticks_ms(), 450), "srv_rel")
                else:
                    h.duty_u16(int(((1.0 - frac) if inv else frac) * 65535))
                    if pulse_ms > 0 and value > min_v:
                        self.pulse_deadlines[cid] = (time.ticks_add(time.ticks_ms(), pulse_ms), "pwm_rel")
            elif mode == "digital_out":
                if b["role"] in hs_roles and len(out_pins) > 1:
                    continue
                act = value > min_v
                h.value((0 if act else 1) if inv else (1 if act else 0))
                if pulse_ms > 0 and act:
                    self.pulse_deadlines[cid] = (time.ticks_add(time.ticks_ms(), pulse_ms), "dig_rel")
        self._run_comp_hs(cid, "after_command")
        return True

    def tick_fast(self, wdt=None):
        if self.pulse_deadlines:
            now = time.ticks_ms()
            for cid, (dl, ph) in list(self.pulse_deadlines.items()):
                if time.ticks_diff(now, dl) < 0:
                    continue
                comp = self.components.get(cid)
                if not comp:
                    self.pulse_deadlines.pop(cid, None)
                    continue
                cfg = comp.get("config") or {}
                min_v = float(cfg.get("min_value", 0.0))
                inv = bool(cfg.get("invert", False))
                hs = self.handles.get(cid, {})
                if ph == "dig_rel":
                    self.pulse_deadlines.pop(cid, None)
                    hs_roles = set(s.get("pin_role") for s in (cfg.get("handshake_steps") or []) if s.get("pin_role"))
                    out_pins = [b for b in comp.get("pins", []) if b.get("mode") == "digital_out"]
                    for b in comp.get("pins", []):
                        h = hs.get(b["role"])
                        if h is not None and b["mode"] == "digital_out":
                            if b["role"] in hs_roles and len(out_pins) > 1:
                                continue
                            h.value(1 if inv else 0)
                    self.setpoints[cid] = min_v
                elif ph == "pwm_rel":
                    self.pulse_deadlines.pop(cid, None)
                    for b in comp.get("pins", []):
                        h = hs.get(b["role"])
                        if h is not None and b["mode"] == "pwm":
                            h.duty_u16(65535 if inv else 0)
                    self.setpoints[cid] = min_v
                elif ph == "srv_ret":
                    for b in comp.get("pins", []):
                        h = hs.get(b["role"])
                        if h is not None and b["mode"] == "pwm":
                            h.duty_u16(self._servo_duty(0.0, inv))
                    self.pulse_deadlines[cid] = (time.ticks_add(now, 450), "srv_rel")
                elif ph == "srv_rel":
                    self.pulse_deadlines.pop(cid, None)
                    for b in comp.get("pins", []):
                        h = hs.get(b["role"])
                        if h is not None and b["mode"] == "pwm":
                            h.duty_u16(0)
                    self.setpoints[cid] = min_v

        if self.hs_trigger_cids:
            for cid in list(self.hs_trigger_cids):
                comp = self.components.get(cid)
                if not comp:
                    continue
                hs = self.handles.get(cid, {})
                st = self.driver_states.setdefault(cid, {})
                prev = st.setdefault("hs_prev", {})
                changed = {}
                for b in comp.get("pins", []):
                    if b.get("mode") == "digital_in":
                        role = b["role"]
                        hp = hs.get(role)
                        if hp is not None and hasattr(hp, "value"):
                            cur = hp.value()
                            pv = prev.get(role, cur)
                            if cur != pv:
                                changed[role] = (pv, cur)
                                prev[role] = cur
                hsteps = (comp.get("config") or {}).get("handshake_steps") or []
                has_lvl = any((s.get("trigger") == "on_pin_trigger") and (s.get("trigger_edge") in ("high", "low")) for s in hsteps)
                if changed or has_lvl:
                    self._run_comp_hs(cid, "on_pin_trigger", wdt=wdt, fired=changed)

        if self.hs_uart_cids:
            for cid in list(self.hs_uart_cids):
                u_t = self.uart_buses.get(cid)
                if u_t and u_t[0].any():
                    try:
                        chunk = u_t[0].read()
                        if chunk:
                            self._run_comp_hs(cid, "on_uart_rx", wdt=wdt, uart_rx=bytes(chunk))
                    except Exception as e:
                        print("handshake rx err:", e)

        if self.hs_periodic_cids:
            for cid in list(self.hs_periodic_cids):
                self._run_comp_hs(cid, "periodic", wdt=wdt)

        if self.spi_slaves:
            rfn = _drv_ns.get("refresh_spi_slave")
            if rfn:
                for sl in self.spi_slaves.values():
                    try: rfn(sl)
                    except Exception: pass

        gyro_fn = _drv_ns.get("read_l3g_gyro")
        if gyro_fn is None or not self.i2c_buses:
            return
        for cid, i2c in self.i2c_buses.items():
            st = self.driver_states.get(cid)
            if not st or st.get("addr") is None:
                continue
            comp = self.components.get(cid)
            if not comp:
                continue
            idn = "{} {}".format(comp.get("catalog_id") or "", comp.get("hardware_label") or "").lower()
            if "l3g4200" in idn or "l3gd20" in idn:
                feed_wdt(wdt)
                try:
                    gyro_fn(i2c, st)
                except Exception:
                    pass

    def read_telemetry(self, wdt=None):
        pin_states = {}
        comp_readings = []
        now = time.ticks_ms()

        for cid, comp in self.components.items():
            feed_wdt(wdt)
            hs = self.handles.get(cid, {})
            cfg = comp.get("config") or {}
            pre_r = self._run_comp_hs(cid, "before_poll", wdt=wdt)
            if pre_r and pre_r.get("skip_poll"):
                continue
            kind = comp.get("kind", "")
            cat_id = comp.get("catalog_id") or ""
            ident = "{} {} {}".format(cat_id, comp.get("hardware_label") or "", comp.get("name") or "").lower()
            raw = val = sec = None
            chs = []

            i2c = self.i2c_buses.get(cid)
            if i2c is not None:
                try:
                    raw, val, sec, chs = _dispatch_i2c_read(i2c, ident, self.driver_states.setdefault(cid, {}), cid, self.setpoints)
                except Exception as e:
                    print("I2C read err:", e)
            elif any(k in ident for k in ("dht11", "dht22", "am2302", "hx711", "max6675", "max31855", "max31856", "max31865", "pt100")):
                try:
                    raw, sec, chs = _dispatch_chip_read(ident, comp, hs, self.driver_states.setdefault(cid, {}), pin_states)
                except Exception as e:
                    print("chip read err:", e)

            if cid in self.uart_buses:
                u_obj, de_pin, _b = self.uart_buses[cid]
                try:
                    uv, uc = _dispatch_uart_read(u_obj, de_pin, self.driver_states.setdefault(cid, {}), ident, cfg)
                    if uv is not None:
                        raw = uv
                    if uc:
                        chs = uc
                except Exception as e:
                    print("UART read err:", e)

            has_pc = any(b.get("mode") == "pulse_counter" for b in comp.get("pins", []))
            for b in comp.get("pins", []):
                g = int(b["gpio"])
                role, mode = b["role"], b["mode"]
                h = hs.get(role)

                if mode == "onewire":
                    fn = _drv_fn("wire", "read_ds18b20_c")
                    if fn is not None:
                        try:
                            tc = fn(g)
                            if tc is not None:
                                raw = tc
                                pin_states[str(g)] = {"mode": "onewire", "value": tc}
                        except Exception:
                            pass
                    continue

                if h is None:
                    if mode in ("i2c_sda", "i2c_scl") and raw is not None:
                        pin_states[str(g)] = {"mode": mode, "value": raw}
                    continue

                if mode == "adc":
                    v = (h.read_u16() / 65535.0) * 3.3
                    pin_states[str(g)] = {"mode": "adc", "value": round(v, 4)}
                    if has_pc and role in ("vane", "wind_dir", "direction"):
                        deg = round((v / 3.3) * 360.0, 1)
                        sec = deg
                        chs.append({"label": "Direction", "value": deg, "unit": "°"})
                        chs.append({"label": "Vane V", "value": round(v, 3), "unit": "V"})
                    else:
                        raw = v
                elif mode == "adc_ac_rms":
                    n = 240
                    smps = [0] * n
                    tot = 0
                    for idx in range(n):
                        u = h.read_u16()
                        smps[idx] = u
                        tot += u
                        time.sleep_us(190)
                    mean = tot / n
                    sc = 3.3 / 65535.0
                    sq = 0.0
                    for u in smps:
                        dv = (u - mean) * sc
                        sq += dv * dv
                    vrms = math.sqrt(sq / n)
                    vrms = 0.0 if vrms < 0.006 else round(vrms, 4)
                    pin_states[str(g)] = {"mode": "adc_ac_rms", "value": vrms}
                    raw = vrms
                elif mode == "adc_4_20ma":
                    fn = _drv_fn("pwr", "read_4_20ma_loop")
                    if fn is not None:
                        raw, sec, chs = fn(h)
                        pin_states[str(g)] = {"mode": "adc_4_20ma", "value": raw}
                    else:
                        raw = round((((h.read_u16() / 65535.0) * 3.3) / 150.0) * 1000.0, 3)
                        pin_states[str(g)] = {"mode": "adc_4_20ma", "value": raw}
                elif mode == "quadrature_a":
                    pos = self.quad_counts.get(cid, 0)
                    prev = self.quad_last_counts.get(cid, pos)
                    el = time.ticks_diff(now, self.quad_last_ms.get(cid, now))
                    vel = round(((pos - prev) * 1000.0) / el, 2) if el > 0 else 0.0
                    self.quad_last_counts[cid], self.quad_last_ms[cid] = pos, now
                    pin_states[str(g)] = {"mode": "quadrature_a", "value": float(pos)}
                    raw, sec = float(pos), vel
                    chs = [{"label": "Position", "value": float(pos), "unit": "cnt"}, {"label": "Velocity", "value": vel, "unit": "cnt/s"}]
                elif mode == "quadrature_b":
                    pin_states[str(g)] = {"mode": "quadrature_b", "value": float(h.value())}
                elif mode == "digital_in":
                    v = float(h.value())
                    pin_states[str(g)] = {"mode": "digital_in", "value": v}
                    if raw is None:
                        raw = v
                elif mode == "digital_out":
                    pin_states[str(g)] = {"mode": "digital_out", "value": float(h.value())}
                elif mode == "pwm":
                    pct = round((h.duty_u16() / 65535.0) * 100.0, 1)
                    pin_states[str(g)] = {"mode": "pwm", "value": pct}
                    if kind in ("fan_controller", "pwm_output"):
                        val = self.setpoints.get(cid, pct)
                elif mode == "pulse_in":
                    el = time.ticks_diff(now, self.last_pulse_ms.get(g, now))
                    ps = self.pulse_counts.get(g, 0)
                    self.pulse_counts[g] = 0
                    self.last_pulse_ms[g] = now
                    rpm = round((ps / 2.0) * (60000.0 / el), 1) if el > 0 else 0.0
                    pin_states[str(g)] = {"mode": "pulse_in", "value": rpm}
                    sec = rpm
                elif mode == "pulse_counter":
                    el = time.ticks_diff(now, self.last_pulse_ms.get(g, now))
                    ps = self.pulse_counts.get(g, 0)
                    self.pulse_counts[g] = 0
                    self.last_pulse_ms[g] = now
                    tot = self.total_pulses.get(g, 0)
                    hz = round((ps * 1000.0) / el, 3) if el > 0 else 0.0
                    if "rain" in ident or "bucket" in ident or role in ("rain_tip", "rain"):
                        pin_states[str(g)] = {"mode": "pulse_counter", "value": float(tot)}
                        raw = sec = float(tot)
                        chs.insert(0, {"label": "Tips Total", "value": float(tot), "unit": "tips"})
                        chs.append({"label": "Interval", "value": float(ps), "unit": "tips"})
                    else:
                        pin_states[str(g)] = {"mode": "pulse_counter", "value": hz}
                        raw = hz
                        chs.insert(0, {"label": "Wind Freq", "value": hz, "unit": "Hz"})
                        chs.append({"label": "Total Pulses", "value": float(tot), "unit": "cnt"})
                elif mode in ("uart_tx", "uart_rx"):
                    if raw is not None:
                        pin_states[str(g)] = {"mode": mode, "value": raw}
                elif mode == "ultrasonic_1pin":
                    try:
                        h.init(machine.Pin.OUT)
                        h.value(0)
                        time.sleep_us(2)
                        h.value(1)
                        time.sleep_us(5)
                        h.value(0)
                        h.init(machine.Pin.IN)
                        du = machine.time_pulse_us(h, 1, 30000)
                        if du > 0:
                            raw = round(du / 58.0, 1)
                            pin_states[str(g)] = {"mode": mode, "value": raw}
                    except Exception:
                        pass
                elif mode == "ultrasonic_echo":
                    try:
                        tr = hs.get("trig") or hs.get("trigger")
                        if tr is not None:
                            tr.value(0)
                            time.sleep_us(2)
                            tr.value(1)
                            time.sleep_us(10)
                            tr.value(0)
                        du = machine.time_pulse_us(h, 1, 30000)
                        if du > 0:
                            raw = round(du / 58.0, 1)
                            pin_states[str(g)] = {"mode": mode, "value": raw}
                    except Exception:
                        pass

            if kind == "temperature_sensor" and raw is None:
                try:
                    v4 = (machine.ADC(4).read_u16() / 65535.0) * 3.3
                    raw = round(27.0 - (v4 - 0.706) / 0.001721, 2)
                except Exception:
                    pass
            if kind == "relay_switch" and val is None:
                val = self.setpoints.get(cid, 0.0)

            entry = {"component_id": cid}
            if raw is not None:
                entry["raw_value"] = raw
            if val is not None:
                entry["value"] = val
            if sec is not None:
                entry["secondary_value"] = sec
            if cid in self.spi_slaves:
                sfn = _drv_ns.get("read_spi_slave_status")
                if sfn:
                    si = sfn(self.spi_slaves[cid])
                    if si and si.get("ok"):
                        txns = float(si.get("transactions", 0))
                        if raw is None:
                            raw = txns
                        chs.append({"label": "SPI Txns", "value": txns, "unit": ""})
                        chs.append({"label": "Matched", "value": float(si.get("matched", 0)), "unit": ""})
                        chs.append({"label": "TX Bytes", "value": float(si.get("tx_bytes", 0)), "unit": "B"})
            if chs:
                entry["channels"] = chs
            comp_readings.append(entry)
            self._run_comp_hs(cid, "after_poll", wdt=wdt)

        return pin_states, comp_readings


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
    fbs = (safety_cfg or {}).get("fallbacks") or []
    if not fbs:
        return
    _ps, rds = hw.read_telemetry()
    svals = {}
    for r in rds:
        cid = r.get("component_id")
        c = hw.components.get(cid)
        if not c:
            continue
        cfg = c.get("config", {})
        if r.get("raw_value") is not None:
            svals[cid] = float(r["raw_value"]) * float(cfg.get("scale", 1.0)) + float(cfg.get("offset", 0.0))
        elif r.get("value") is not None:
            svals[cid] = float(r["value"])
    for fb in fbs:
        cid = fb.get("component_id")
        if not cid or cid not in hw.components:
            continue
        m = fb.get("mode", "hold_last")
        if m == "fixed_setpoint" and fb.get("fixed_value") is not None:
            hw.apply_setpoint(cid, float(fb["fixed_value"]))
        elif m == "local_thermostat":
            src, pts = fb.get("sensor_component_id"), fb.get("curve_points") or []
            if src in svals and pts:
                hw.apply_setpoint(cid, eval_local_curve(svals[src], pts))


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
    device_id = cfg["device_id"]
    site_id = cfg.get("site_id", "site-home")
    token = cfg["token"]
    server_url = cfg["server_url"]
    wifi_ssid = cfg["wifi_ssid"]
    wifi_password = cfg["wifi_password"]
    board_type = cfg.get("board_type") or detect_board_type()
    telemetry_ms = int(cfg.get("telemetry_interval_ms", 2000))
    cfg = None

    print("MCUHive Agent {} booting (device={}, site={}, board={}, reset={}, boot=#{})".format(
        FIRMWARE_VERSION, device_id, site_id, board_type, reset_reason, boot_count
    ))

    # Load saved safety & telemetry rate, but defer hw.apply_config() until AFTER first TLS handshake
    # (or offline failsafe timeout) so mbedTLS gets a pristine, unfragmented RP2040 heap!
    safety_cfg = {"watchdog_enabled": True, "watchdog_timeout_ms": 8000, "offline_timeout_s": 30, "fallbacks": []}
    cached_comps = None
    cached = load_local_failsafe()
    if cached:
        if cached.get("components"):
            cached_comps = cached["components"]
        if cached.get("safety"):
            safety_cfg = cached["safety"]
        if cached.get("telemetry_interval_ms") is not None:
            try:
                telemetry_ms = max(150, min(60000, int(cached["telemetry_interval_ms"])))
            except Exception:
                pass
    cached = None
    gc.collect()

    for i in range(10):
        hw.set_status_led((i % 2) == 0)
        time.sleep(0.25)
    hw.set_status_led(False)

    wdt = None

    def _ensure_wdt():
        nonlocal wdt
        if wdt is not None:
            return wdt
        if safety_cfg.get("watchdog_enabled", True):
            try:
                wdt_ms = max(1000, min(8300, int(safety_cfg.get("watchdog_timeout_ms", 8000))))
                wdt = machine.WDT(timeout=wdt_ms)
                print("MCUHive WDT armed:", wdt_ms, "ms")
            except Exception as e:
                print("WDT unavailable:", e)
        return wdt

    last_comm_ms = time.ticks_ms()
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

            # Free driver module bytecode right before TLS handshake so mbedTLS always has huge contiguous RAM!
            if server_url.startswith("wss://"):
                _unload_drivers()
            gc.collect()
            print("Hub: connecting to {} (site={}, free RAM: {} B)...".format(server_url, site_id, gc.mem_free()))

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
            last_comm_ms = time.ticks_ms()
            failsafe_active = False
            last_tx = last_fast = last_comm_ms

            while True:
                feed_wdt(wdt)
                now_l = time.ticks_ms()
                if time.ticks_diff(now_l, last_fast) >= 80:
                    last_fast = now_l
                    hw.tick_fast(wdt)
                msg = ws.recv_text()
                if msg:
                    last_comm_ms = time.ticks_ms()
                    data = json.loads(msg)
                    mt = data.get("type")
                    if mt == "sync_config":
                        comps = data.get("components", [])
                        cached_comps = None
                        hw.apply_config(comps, wdt=wdt)
                        if data.get("safety"):
                            safety_cfg = data["safety"]
                        if data.get("telemetry_interval_ms") is not None:
                            try:
                                nm = max(150, min(60000, int(data["telemetry_interval_ms"])))
                                if nm != telemetry_ms:
                                    telemetry_ms = nm
                                    last_tx = time.ticks_add(time.ticks_ms(), -telemetry_ms)
                            except Exception:
                                pass
                        save_local_failsafe(comps, safety_cfg, telemetry_ms)
                        print("Hub: synced {} component(s) (poll={} ms, free={} B)".format(len(comps), telemetry_ms, gc.mem_free()))
                        _ensure_wdt()
                    elif mt == "command":
                        cid = data.get("component_id")
                        ok = hw.apply_setpoint(cid, float(data.get("value", 0.0))) if (data.get("action") == "set_setpoint" and cid) else False
                        ws.send_text(json.dumps({"type": "ack", "command_id": data.get("command_id", ""), "ok": ok}))
                        last_tx = time.ticks_add(time.ticks_ms(), -telemetry_ms)
                    elif mt == "scan_i2c":
                        rid = data.get("request_id", "")
                        try:
                            fn = _drv_fn("tools", "scan_i2c_bus")
                            addrs = fn(data.get("sda_gpio", 0), data.get("scl_gpio", 1)) if fn else []
                            ws.send_text(json.dumps({"type": "i2c_scan_result", "request_id": rid, "addresses": addrs, "error": None}))
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "i2c_scan_result", "request_id": rid, "addresses": [], "error": str(e)}))
                    elif mt == "pin_test":
                        rid = data.get("request_id", "")
                        g = int(data.get("gpio", 0))
                        try:
                            fn = _drv_fn("tools", "run_pin_test")
                            v = fn(g, data.get("mode", "read"), data.get("value"), data.get("duration_ms")) if fn else None
                            ws.send_text(json.dumps({"type": "pin_test_result", "request_id": rid, "gpio": g, "ok": True, "value": v, "error": None}))
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "pin_test_result", "request_id": rid, "gpio": g, "ok": False, "value": None, "error": str(e)}))
                    elif mt == "run_handshake":
                        rid = data.get("request_id", "")
                        try:
                            res = hw.run_handshake_test(data, wdt=wdt)
                            ws.send_text(json.dumps({
                                "type": "handshake_result", "request_id": rid,
                                "ok": bool(res.get("ok")), "aborted": bool(res.get("aborted")),
                                "skip_poll": bool(res.get("skip_poll")), "total_ms": int(res.get("total_ms") or 0),
                                "steps": res.get("steps") or [], "error": res.get("error"),
                            }))
                        except Exception as e:
                            ws.send_text(json.dumps({
                                "type": "handshake_result", "request_id": rid,
                                "ok": False, "aborted": True, "skip_poll": False,
                                "total_ms": 0, "steps": [], "error": str(e),
                            }))
                    elif mt == "ota_chunk":
                        cid = data.get("command_id", "")
                        feed_wdt(wdt)
                        try:
                            fn = data.get("filename", "")
                            if fn not in ("main.py", "ws_client.py", "drivers.py"):
                                raise ValueError("Bad OTA file")
                            with open(fn + ".ota", "a" if data.get("append") else "w") as f:
                                f.write(data.get("data", ""))
                            gc.collect()
                            ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": False, "error": str(e)}))
                    elif mt == "ota_commit":
                        cid = data.get("command_id", "")
                        feed_wdt(wdt)
                        try:
                            fl = data.get("files", [])
                            for fn in fl:
                                if fn in ("main.py", "ws_client.py", "drivers.py") and os.stat(fn + ".ota")[6] <= 0:
                                    raise OSError("Empty OTA: " + fn)
                            for fn in fl:
                                if fn not in ("main.py", "ws_client.py", "drivers.py"):
                                    continue
                                try:
                                    os.remove(fn)
                                except OSError:
                                    pass
                                os.rename(fn + ".ota", fn)
                            ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
                            ws.close()
                            time.sleep(0.5)
                            machine.reset()
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": False, "error": str(e)}))
                    elif mt == "ota_update":
                        cid = data.get("command_id", "")
                        try:
                            apply_ota_files(data.get("files", {}))
                            ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
                            ws.close()
                            time.sleep(0.5)
                            machine.reset()
                        except Exception as e:
                            ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": False, "error": str(e)}))
                    elif mt == "ping":
                        ws.send_text(json.dumps({"type": "pong"}))

                now = time.ticks_ms()
                if time.ticks_diff(now, last_tx) >= telemetry_ms:
                    _ensure_wdt()
                    last_tx = now
                    try:
                        rssi = wlan.status("rssi")
                    except Exception:
                        rssi = None
                    ps, cr = hw.read_telemetry(wdt)
                    ws.send_text(json.dumps({
                        "type": "telemetry",
                        "rssi": rssi,
                        "uptime_s": max(0, time.ticks_diff(now, boot_ms) // 1000),
                        "free_mem_bytes": gc.mem_free(),
                        "failsafe_active": failsafe_active,
                        "pin_states": ps,
                        "components": cr,
                    }))
        except (WebSocketClosed, Exception) as e:
            print("MCUHive connection interrupted ({}): {}".format(type(e).__name__, e))
            hw.set_status_led(False)
            if ws:
                ws.close()
            gc.collect()
            if getattr(e, "args", None) and e.args and e.args[0] == 12:
                try:
                    import micropython
                    micropython.mem_info()
                except Exception:
                    pass
            off_ms = int(safety_cfg.get("offline_timeout_s", 30)) * 1000
            for _ in range(3):
                feed_wdt(wdt)
                if time.ticks_diff(time.ticks_ms(), last_comm_ms) >= off_ms:
                    _ensure_wdt()
                    if not hw.components and cached_comps:
                        hw.apply_config(cached_comps, wdt=wdt)
                    if not failsafe_active:
                        print("MCUHive entering offline edge failsafe!")
                    failsafe_active = True
                    apply_offline_failsafes(hw, safety_cfg)
                time.sleep(1)


if __name__ == "__main__":
    run()
