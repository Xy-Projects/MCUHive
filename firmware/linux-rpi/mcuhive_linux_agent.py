#!/usr/bin/env python3
"""
MCUHive Linux Raspberry Pi Agent (v0.9.0-linux)
Runs on Raspberry Pi Zero 2 W, Pi 3, Pi 4, Pi 5 (or any Linux SBC) as a lightweight systemd daemon!
- Zero external dependencies required for WebSocket transport & Linux system telemetry (CPU temp, load, RAM, disk).
- Automatically uses `gpiod` / `RPi.GPIO` for 40-pin BCM GPIO control and `smbus2` for hardware I2C when installed.
"""

import argparse
import base64
import json
import os
import socket
import ssl
import struct
import time
from urllib.parse import urlparse

try:
    import RPi.GPIO as GPIO  # type: ignore
    GPIO.setmode(GPIO.BCM)
    GPIO.setwarnings(False)
except Exception:
    GPIO = None

try:
    import smbus2  # type: ignore
except Exception:
    smbus2 = None


class LinuxWS:
    def __init__(self, sock):
        self.sock = sock

    @classmethod
    def connect(cls, url: str, timeout: float = 6.0) -> "LinuxWS":
        u = urlparse(url)
        use_tls = u.scheme == "wss"
        host = u.hostname
        port = u.port or (443 if use_tls else 80)
        path = u.path or "/ws/device"
        raw = socket.create_connection((host, port), timeout=timeout)
        sock = ssl.create_default_context().wrap_socket(raw, server_hostname=host) if use_tls else raw
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        host_hdr = host if port in (80, 443) else f"{host}:{port}"
        hs = (
            f"GET {path} HTTP/1.1\r\nHost: {host_hdr}\r\nUpgrade: websocket\r\n"
            f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        sock.sendall(hs.encode("utf-8"))
        resp = b""
        while b"\r\n\r\n" not in resp:
            c = sock.recv(1024)
            if not c:
                raise ConnectionError("Closed during handshake")
            resp += c
        if b" 101" not in resp.split(b"\r\n", 1)[0]:
            raise ConnectionError(f"WS upgrade failed: {resp[:120]!r}")
        sock.settimeout(0.1)
        return cls(sock)

    def send_text(self, text: str):
        data = text.encode("utf-8")
        n = len(data)
        hdr = bytearray([0x81])
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr.append(0x80 | 126)
            hdr.extend(struct.pack("!H", n))
        else:
            hdr.append(0x80 | 127)
            hdr.extend(struct.pack("!Q", n))
        mask = os.urandom(4)
        hdr.extend(mask)
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(data))
        self.sock.settimeout(5.0)
        try:
            self.sock.sendall(hdr + masked)
        finally:
            self.sock.settimeout(0.1)

    def _recv_exact(self, n: int) -> bytes:
        buf = bytearray()
        self.sock.settimeout(5.0)
        try:
            while len(buf) < n:
                c = self.sock.recv(n - len(buf))
                if not c:
                    raise ConnectionError("EOF")
                buf.extend(c)
        finally:
            self.sock.settimeout(0.1)
        return bytes(buf)

    def recv_text(self):
        try:
            hdr = self.sock.recv(2)
        except (socket.timeout, TimeoutError, ssl.SSLWantReadError):
            return None
        if not hdr or len(hdr) < 2:
            raise ConnectionError("EOF")
        op = hdr[0] & 0x0F
        ln = hdr[1] & 0x7F
        if ln == 126:
            ln = struct.unpack("!H", self._recv_exact(2))[0]
        elif ln == 127:
            ln = struct.unpack("!Q", self._recv_exact(8))[0]
        payload = self._recv_exact(ln) if ln else b""
        if op == 0x8:
            raise ConnectionError("Server closed")
        if op == 0x9:
            self.send_text('{"type":"pong"}')
            return None
        return payload.decode("utf-8", "ignore") if op == 0x1 else None

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass


def read_cpu_temp_c():
    try:
        with open("/sys/class/thermal/thermal_zone0/temp", "r") as f:
            return round(int(f.read().strip()) / 1000.0, 2)
    except Exception:
        return None


def read_sys_metrics():
    chs = []
    tc = read_cpu_temp_c()
    if tc is not None:
        chs.append({"label": "CPU Temp", "value": tc, "unit": "°C"})
    try:
        load1 = round(os.getloadavg()[0], 2)
        chs.append({"label": "Load 1m", "value": load1, "unit": ""})
    except Exception:
        pass
    try:
        mem = {}
        with open("/proc/meminfo", "r") as f:
            for line in f:
                k, v = line.split(":", 1)
                mem[k.strip()] = int(v.strip().split()[0])
        if mem.get("MemTotal"):
            used_pct = round((1.0 - (mem.get("MemAvailable", 0) / mem["MemTotal"])) * 100.0, 1)
            chs.append({"label": "RAM Used", "value": used_pct, "unit": "%"})
    except Exception:
        pass
    try:
        st = os.statvfs("/")
        disk_pct = round((1.0 - (st.f_bavail / max(1, st.f_blocks))) * 100.0, 1)
        chs.append({"label": "Disk Used", "value": disk_pct, "unit": "%"})
    except Exception:
        pass
    return tc, chs


def local_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def scan_linux_i2c(bus_num=1):
    if smbus2 is None:
        return []
    found = []
    try:
        with smbus2.SMBus(bus_num) as bus:
            for addr in range(0x03, 0x78):
                try:
                    bus.write_quick(addr)
                    found.append(addr)
                except OSError:
                    pass
    except Exception:
        pass
    return found


def main():
    ap = argparse.ArgumentParser(description="MCUHive Linux Raspberry Pi Agent")
    ap.add_argument("--config", default="/etc/mcuhive/config.json")
    args = ap.parse_args()

    with open(args.config, "r", encoding="utf-8") as f:
        cfg = json.load(f)

    tel_ms = int(cfg.get("telemetry_interval_ms", 2000))
    components = []
    pwms = {}
    setpoints = {}
    start_t = time.monotonic()

    while True:
        ws = None
        try:
            print(f"[Linux RPi] Connecting to {cfg['server_url']} as {cfg['device_id']}...")
            ws = LinuxWS.connect(cfg["server_url"])
            ws.send_text(json.dumps({
                "type": "hello",
                "site_id": cfg.get("site_id", "site-home"),
                "device_id": cfg["device_id"],
                "token": cfg["token"],
                "board_type": cfg.get("board_type", "linux_rpi"),
                "firmware_version": "0.9.0-linux",
                "ip_address": local_ip(),
            }))
            print("[Linux RPi] Connected to MCUHive hub!")
            last_tx = time.monotonic()

            while True:
                msg = ws.recv_text()
                if msg:
                    data = json.loads(msg)
                    mt = data.get("type")
                    if mt == "sync_config":
                        components = data.get("components", [])
                        if data.get("telemetry_interval_ms"):
                            tel_ms = max(250, min(60000, int(data["telemetry_interval_ms"])))
                        if GPIO is not None:
                            for p in pwms.values():
                                try:
                                    p.stop()
                                except Exception:
                                    pass
                            pwms.clear()
                            for c in components:
                                for pin in c.get("pins", []):
                                    g = int(pin["gpio"])
                                    m = pin["mode"]
                                    if m == "digital_out":
                                        GPIO.setup(g, GPIO.OUT)
                                    elif m == "pwm":
                                        GPIO.setup(g, GPIO.OUT)
                                        p_obj = GPIO.PWM(g, int(c.get("config", {}).get("pwm_freq_hz") or 1000))
                                        p_obj.start(0)
                                        pwms[(c["id"], g)] = p_obj
                                    elif m == "digital_in":
                                        GPIO.setup(g, GPIO.IN, pull_up_down=GPIO.PUD_UP)
                    elif mt == "command":
                        cid = data.get("component_id")
                        val = float(data.get("value", 0.0))
                        setpoints[cid] = val
                        ok = True
                        if GPIO is not None:
                            for c in components:
                                if c["id"] != cid:
                                    continue
                                cfg_c = c.get("config", {})
                                mn, mx = float(cfg_c.get("min_value", 0)), float(cfg_c.get("max_value", 100))
                                inv = bool(cfg_c.get("invert", False))
                                pct = max(0.0, min(100.0, ((val - mn) / (mx - mn)) * 100.0)) if mx > mn else 0.0
                                for pin in c.get("pins", []):
                                    g = int(pin["gpio"])
                                    if pin["mode"] == "pwm" and (cid, g) in pwms:
                                        pwms[(cid, g)].ChangeDutyCycle((100.0 - pct) if inv else pct)
                                    elif pin["mode"] == "digital_out":
                                        GPIO.output(g, GPIO.HIGH if ((val > mn) != inv) else GPIO.LOW)
                        ws.send_text(json.dumps({"type": "ack", "command_id": data.get("command_id", ""), "ok": ok}))
                    elif mt == "scan_i2c":
                        ws.send_text(json.dumps({
                            "type": "i2c_scan_result",
                            "request_id": data.get("request_id", ""),
                            "addresses": scan_linux_i2c(1),
                            "error": None if smbus2 is not None else "Install python3-smbus2 for I2C scan",
                        }))
                    elif mt == "ping":
                        ws.send_text('{"type":"pong"}')

                if (time.monotonic() - last_tx) * 1000 >= tel_ms:
                    last_tx = time.monotonic()
                    pstates = {}
                    readings = []
                    cpu_c, sys_chs = read_sys_metrics()
                    for c in components:
                        entry = {"component_id": c["id"]}
                        if c.get("kind") == "temperature_sensor" and cpu_c is not None and not c.get("pins"):
                            entry["raw_value"] = cpu_c
                            entry["channels"] = sys_chs
                        for pin in c.get("pins", []):
                            g = int(pin["gpio"])
                            m = pin["mode"]
                            if m == "digital_in" and GPIO is not None:
                                v = float(GPIO.input(g))
                                entry["raw_value"] = v
                                pstates[str(g)] = {"mode": m, "value": v}
                            elif m in ("pwm", "digital_out"):
                                sp = setpoints.get(c["id"], 0.0)
                                entry["value"] = sp
                                pstates[str(g)] = {"mode": m, "value": sp}
                        if "raw_value" not in entry and "value" not in entry and cpu_c is not None:
                            entry["raw_value"] = cpu_c
                            entry["channels"] = sys_chs
                        readings.append(entry)
                    ws.send_text(json.dumps({
                        "type": "telemetry",
                        "uptime_s": int(time.monotonic() - start_t),
                        "pin_states": pstates,
                        "components": readings,
                    }))
        except Exception as e:
            print(f"[Linux RPi] Connection interrupted: {e}")
            if ws:
                ws.close()
            time.sleep(3)


if __name__ == "__main__":
    main()
