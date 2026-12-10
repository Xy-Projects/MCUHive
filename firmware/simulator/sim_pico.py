#!/usr/bin/env python3
"""
MCUHive Virtual Pico W / Pico 2 W Fleet Simulator (Zero external dependencies).

Bootstraps the demo fleet via POST /api/demo/bootstrap and connects each virtual Pico
to the MCUHive server over real `/ws/device` WebSockets, streaming live pin states,
realistic coupled fan/temperature physics, and executing live setpoint commands.
"""

import argparse
import base64
import json
import math
import os
import random
import socket
import struct
import sys
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse


class SimpleWS:
    """Zero-dependency RFC6455 WebSocket client using Python stdlib sockets."""

    def __init__(self, sock: socket.socket):
        self.sock = sock
        self.lock = threading.Lock()
        self.closed = False

    @classmethod
    def connect(cls, url: str, timeout: float = 5.0) -> "SimpleWS":
        parsed = urlparse(url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or (443 if parsed.scheme == "wss" else 80)
        path = parsed.path or "/"
        if parsed.query:
            path += "?" + parsed.query

        sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        sock.sendall(req.encode("utf-8"))

        resp = b""
        while b"\r\n\r\n" not in resp:
            chunk = sock.recv(512)
            if not chunk:
                sock.close()
                raise ConnectionError("Server closed during WS handshake")
            resp += chunk
        status = resp.split(b"\r\n", 1)[0]
        if b"101" not in status:
            sock.close()
            raise ConnectionError(f"WS handshake failed: {status!r}")

        sock.settimeout(0.25)
        return cls(sock)

    def _send_frame(self, opcode: int, payload: bytes):
        with self.lock:
            if self.closed:
                raise ConnectionError("WebSocket closed")
            length = len(payload)
            header = bytearray([0x80 | (opcode & 0x0F)])
            if length < 126:
                header.append(0x80 | length)
            elif length < 65536:
                header.append(0x80 | 126)
                header.extend(struct.pack("!H", length))
            else:
                header.append(0x80 | 127)
                header.extend(struct.pack("!Q", length))
            mask = os.urandom(4)
            header.extend(mask)
            masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
            self.sock.sendall(bytes(header) + masked)

    def send_json(self, obj: dict):
        self._send_frame(0x1, json.dumps(obj).encode("utf-8"))

    def _recv_exact(self, n: int) -> bytes:
        buf = bytearray()
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                self.closed = True
                raise ConnectionError("EOF")
            buf.extend(chunk)
        return bytes(buf)

    def recv_json(self):
        try:
            hdr = self.sock.recv(2)
        except socket.timeout:
            return None
        if not hdr:
            self.closed = True
            raise ConnectionError("EOF")
        if len(hdr) < 2:
            hdr += self._recv_exact(2 - len(hdr))

        opcode = hdr[0] & 0x0F
        masked = (hdr[1] & 0x80) != 0
        length = hdr[1] & 0x7F
        if length == 126:
            length = struct.unpack("!H", self._recv_exact(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", self._recv_exact(8))[0]
        mask = self._recv_exact(4) if masked else None
        payload = self._recv_exact(length) if length else b""
        if mask:
            payload = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))

        if opcode == 0x8:
            self.closed = True
            raise ConnectionError("Remote closed")
        if opcode == 0x9:
            self._send_frame(0xA, payload)
            return None
        if opcode == 0x1:
            return json.loads(payload.decode("utf-8"))
        return None

    def close(self):
        self.closed = True
        try:
            self.sock.close()
        except Exception:
            pass


class VirtualPico:
    def __init__(self, device_id: str, site_id: str, token: str, ws_url: str, board_type: str, ip: str, base_temp_c: float):
        self.device_id = device_id
        self.site_id = site_id
        self.token = token
        self.ws_url = ws_url
        self.board_type = board_type
        self.ip = ip
        self.base_temp_c = base_temp_c
        self.current_temp_c = base_temp_c
        self.components: list[dict] = []
        self.setpoints: dict[str, float] = {}
        self.telemetry_ms: int = 2000
        self.stop_event = threading.Event()
        self.tick = 0

    def _sync_config(self, components: list[dict]):
        self.components = components
        for c in components:
            cid = c["id"]
            st = c.get("state") or {}
            if cid not in self.setpoints and st.get("setpoint") is not None:
                self.setpoints[cid] = float(st["setpoint"])

    def _compute_telemetry(self):
        self.tick += 1
        # Couple fan speed & relay heating to simulated room temperature!
        fan_pct = 0.0
        heat_on = 0.0
        for c in self.components:
            kind = c.get("kind")
            sp = self.setpoints.get(c["id"], 0.0)
            if kind == "fan_controller":
                fan_pct = max(fan_pct, sp)
            elif kind == "relay_switch":
                heat_on = max(heat_on, 1.0 if sp > 0.5 else 0.0)

        target_temp_c = (
            self.base_temp_c
            - (fan_pct / 100.0) * 3.8
            + heat_on * 1.6
            + math.sin(self.tick * 0.12) * 0.25
        )
        # Smooth thermal inertia
        self.current_temp_c += (target_temp_c - self.current_temp_c) * 0.22
        noisy_c = self.current_temp_c + random.uniform(-0.08, 0.08)

        pin_states: dict[str, dict] = {}
        comp_readings = []

        for c in self.components:
            cid = c["id"]
            kind = c.get("kind")
            pins = c.get("pins") or []
            cfg = c.get("config") or {}
            sp = self.setpoints.get(cid, (c.get("state") or {}).get("setpoint") or 0.0)

            entry = {"component_id": cid}

            if kind == "fan_controller":
                rpm = round((420.0 + sp * 20.5 + random.uniform(-18, 18)) if sp > 0 else 0.0, 1)
                entry["value"] = round(sp, 1)
                entry["secondary_value"] = rpm
                for p in pins:
                    g = int(p["gpio"])
                    mode = p["mode"]
                    if mode == "pwm":
                        pin_states[str(g)] = {"mode": "pwm", "value": round(sp, 1)}
                    elif mode == "digital_out":
                        pin_states[str(g)] = {"mode": "digital_out", "value": 1.0 if sp > 0 else 0.0}
                    elif mode == "pulse_in":
                        pin_states[str(g)] = {"mode": "pulse_in", "value": rpm}

            elif kind == "temperature_sensor":
                # Check if analog ADC sensor (like TMP36: 10mV/°C + 500mV offset)
                is_adc = any(p["mode"] == "adc" for p in pins)
                if is_adc:
                    volts = round(0.5 + noisy_c * 0.01, 4)
                    entry["raw_value"] = volts
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": "adc", "value": volts}
                else:
                    entry["raw_value"] = round(noisy_c, 2)
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": p["mode"], "value": round(noisy_c, 2)}
                # BME280 / SHT40 / AHT20 secondary humidity
                if c.get("catalog_id") in ("bme280_climate", "sht40_climate", "aht20_climate") or (c.get("state") or {}).get("secondary_unit") == "%RH":
                    entry["secondary_value"] = round(45.5 + math.cos(self.tick * 0.09) * 2.1, 1)

            elif kind == "relay_switch":
                on_val = 1.0 if sp > 0.5 else 0.0
                entry["value"] = on_val
                for p in pins:
                    pin_states[str(p["gpio"])] = {"mode": "digital_out", "value": on_val}

            elif kind == "pwm_output":
                entry["value"] = round(sp, 1)
                for p in pins:
                    pin_states[str(p["gpio"])] = {"mode": "pwm", "value": round(sp, 1)}

            elif kind == "analog_sensor":
                cat_id = c.get("catalog_id")
                if cat_id == "stemma_soil_moisture":
                    raw_cap = round(1220.0 + math.sin(self.tick * 0.08) * 35.0 + random.uniform(-4, 4), 1)
                    entry["raw_value"] = raw_cap
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": p["mode"], "value": raw_cap}
                elif cat_id == "scd40_co2":
                    ppm = round(680.0 + math.sin(self.tick * 0.1) * 45.0 + random.uniform(-6, 6), 1)
                    entry["raw_value"] = ppm
                    entry["secondary_value"] = round(noisy_c * 1.8 + 32.0, 1)
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": p["mode"], "value": ppm}
                elif cat_id == "ina219_power":
                    ma = round(420.0 + fan_pct * 3.5 + random.uniform(-5, 5), 1)
                    entry["raw_value"] = ma
                    entry["secondary_value"] = round(12.04 + random.uniform(-0.04, 0.04), 2)
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": p["mode"], "value": ma}
                elif any(k in f"{cat_id or ''} {c.get('hardware_label', '')}".lower() for k in ("l3g4200", "l3gd20", "gyro")):
                    gx = round(math.sin(self.tick * 0.25) * 18.5 + random.uniform(-0.4, 0.4), 2)
                    gy = round(math.cos(self.tick * 0.18) * 12.2 + random.uniform(-0.4, 0.4), 2)
                    gz = round(math.sin(self.tick * 0.11) * 9.8 + random.uniform(-0.4, 0.4), 2)
                    ax = round(math.sin(self.tick * 0.08) * 45.0, 1)
                    ay = round(math.cos(self.tick * 0.06) * 30.0, 1)
                    az = round((self.tick * 3.5) % 360.0 - 180.0, 1)
                    mag = round(math.sqrt(gx * gx + gy * gy + gz * gz), 1)
                    entry["raw_value"] = mag
                    entry["channels"] = [
                        {"label": "X", "value": gx, "unit": "°/s"},
                        {"label": "Y", "value": gy, "unit": "°/s"},
                        {"label": "Z", "value": gz, "unit": "°/s"},
                        {"label": "Angle X", "value": ax, "unit": "°"},
                        {"label": "Angle Y", "value": ay, "unit": "°"},
                        {"label": "Angle Z", "value": az, "unit": "°"},
                    ]
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": p["mode"], "value": mag}
                elif any(p["mode"] == "pulse_counter" for p in pins):
                    ident_s = f"{cat_id or ''} {c.get('hardware_label', '')} {c.get('name', '')}".lower()
                    if "rain" in ident_s or "bucket" in ident_s:
                        tips = float(int(self.tick // 6))
                        entry["raw_value"] = tips
                        entry["secondary_value"] = tips
                        entry["channels"] = [
                            {"label": "Tips Total", "value": tips, "unit": "tips"},
                            {"label": "Interval", "value": 1.0 if self.tick % 6 == 0 else 0.0, "unit": "tips"},
                        ]
                        for p in pins:
                            pin_states[str(p["gpio"])] = {"mode": "pulse_counter", "value": tips}
                    else:
                        wind_hz = round(3.8 + math.sin(self.tick * 0.14) * 2.1 + random.uniform(-0.2, 0.2), 2)
                        wind_deg = round((225.0 + math.sin(self.tick * 0.05) * 35.0) % 360.0, 1)
                        entry["raw_value"] = max(0.0, wind_hz)
                        entry["secondary_value"] = wind_deg
                        entry["channels"] = [
                            {"label": "Wind Freq", "value": max(0.0, wind_hz), "unit": "Hz"},
                            {"label": "Direction", "value": wind_deg, "unit": "°"},
                        ]
                        for p in pins:
                            if p["mode"] == "pulse_counter":
                                pin_states[str(p["gpio"])] = {"mode": "pulse_counter", "value": max(0.0, wind_hz)}
                            elif p["mode"] == "adc":
                                pin_states[str(p["gpio"])] = {"mode": "adc", "value": round((wind_deg / 360.0) * 3.3, 3)}
                elif any(p["mode"] in ("uart_tx", "uart_rx") for p in pins):
                    mb_val = round(385.0 + math.sin(self.tick * 0.12) * 42.0 + random.uniform(-3.0, 3.0), 1)
                    entry["raw_value"] = mb_val
                    entry["channels"] = [
                        {"label": "Modbus Reg 0", "value": mb_val, "unit": ""},
                        {"label": "Bus Status", "value": 1.0, "unit": "OK"},
                    ]
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": p["mode"], "value": mb_val}
                elif any(p["mode"] in ("ultrasonic_1pin", "ultrasonic_echo") for p in pins):
                    dist_cm = round(48.0 + math.sin(self.tick * 0.1) * 14.0 + random.uniform(-0.6, 0.6), 1)
                    entry["raw_value"] = dist_cm
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": p["mode"], "value": dist_cm}
                elif any(p["mode"] == "adc_4_20ma" for p in pins):
                    ma = round(11.4 + math.sin(self.tick * 0.11) * 4.2 + random.uniform(-0.04, 0.04), 3)
                    shunt_v = round((ma / 1000.0) * 150.0, 4)
                    entry["raw_value"] = ma
                    entry["secondary_value"] = 0.0
                    entry["channels"] = [
                        {"label": "Loop Current", "value": ma, "unit": "mA"},
                        {"label": "Shunt V", "value": shunt_v, "unit": "V"},
                        {"label": "NAMUR Status", "value": 0.0, "unit": "OK"},
                    ]
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": "adc_4_20ma", "value": ma}
                elif any(p["mode"] in ("quadrature_a", "quadrature_b") for p in pins):
                    pos = float(int(round(math.sin(self.tick * 0.09) * 2500.0)))
                    vel = round(math.cos(self.tick * 0.09) * 225.0, 2)
                    entry["raw_value"] = pos
                    entry["secondary_value"] = vel
                    entry["channels"] = [
                        {"label": "Position", "value": pos, "unit": "cnt"},
                        {"label": "Velocity", "value": vel, "unit": "cnt/s"},
                    ]
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": p["mode"], "value": pos if p["mode"] == "quadrature_a" else 1.0}
                elif any(p["mode"] == "adc_ac_rms" for p in pins):
                    v_rms = round(0.18 + math.sin(self.tick * 0.12) * 0.06 + random.uniform(-0.004, 0.004), 4)
                    entry["raw_value"] = v_rms
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": "adc_ac_rms", "value": v_rms}
                else:
                    volts = round(1.65 + math.sin(self.tick * 0.15) * 0.45 + random.uniform(-0.02, 0.02), 3)
                    entry["raw_value"] = volts
                    for p in pins:
                        pin_states[str(p["gpio"])] = {"mode": "adc", "value": volts}

            elif kind == "digital_input":
                state_val = 0.0
                entry["raw_value"] = state_val
                for p in pins:
                    pin_states[str(p["gpio"])] = {"mode": "digital_in", "value": state_val}

            comp_readings.append(entry)

        rssi = -54 + int(math.sin(self.tick * 0.2) * 3) + random.randint(-1, 1)
        return rssi, pin_states, comp_readings

    def run(self):
        boot_ts = time.time()
        boot_count = 1
        safety_cfg = {}
        while not self.stop_event.is_set():
            ws = None
            try:
                ws = SimpleWS.connect(self.ws_url)
                ws.send_json({
                    "type": "hello",
                    "site_id": self.site_id,
                    "device_id": self.device_id,
                    "token": self.token,
                    "board_type": self.board_type,
                    "firmware_version": "0.8.0-sim",
                    "ip_address": self.ip,
                    "rssi": -54,
                    "uptime_s": int(time.time() - boot_ts),
                    "boot_count": boot_count,
                    "reset_reason": getattr(self, "reset_reason", "power_on"),
                    "free_mem_bytes": 118400,
                })
                print(f"[sim] {self.device_id} ({self.site_id}) connected to {self.ws_url}")
                last_tx = 0.0

                while not self.stop_event.is_set():
                    msg = ws.recv_json()
                    if msg:
                        mtype = msg.get("type")
                        if mtype == "sync_config":
                            self._sync_config(msg.get("components", []))
                            if msg.get("safety"):
                                safety_cfg = msg["safety"]
                            if msg.get("telemetry_interval_ms") is not None:
                                try:
                                    self.telemetry_ms = max(200, min(60000, int(msg["telemetry_interval_ms"])))
                                except Exception:
                                    pass
                            print(f"[sim] {self.device_id} synced {len(self.components)} components (poll={self.telemetry_ms}ms, wdt={safety_cfg.get('watchdog_enabled', True)})")
                            last_tx = 0.0
                        elif mtype == "command":
                            cid = msg.get("component_id")
                            val = float(msg.get("value", 0.0))
                            if cid:
                                comp = next((c for c in self.components if c["id"] == cid), None)
                                pms = int(((comp or {}).get("config") or {}).get("pulse_ms") or 0)
                                if pms > 0 and val > float(((comp or {}).get("config") or {}).get("min_value", 0.0)):
                                    print(f"[sim] {self.device_id} -> {cid} momentary tap ({val} for {pms}ms)")
                                    self.setpoints[cid] = float(((comp or {}).get("config") or {}).get("min_value", 0.0))
                                else:
                                    self.setpoints[cid] = val
                                    print(f"[sim] {self.device_id} -> {cid} setpoint = {val}")
                            ws.send_json({
                                "type": "ack",
                                "command_id": msg.get("command_id", ""),
                                "ok": True,
                            })
                            last_tx = 0.0
                        elif mtype == "scan_i2c":
                            req_id = msg.get("request_id", "")
                            sda = int(msg.get("sda_gpio", 0))
                            scl = int(msg.get("scl_gpio", 1))
                            # Return realistic simulated I2C addresses matching components on this bus
                            found = []
                            addr_map = {
                                "bme280_climate": 0x76,
                                "mcp9808_temp": 0x18,
                                "sht40_climate": 0x44,
                                "aht20_climate": 0x38,
                                "scd40_co2": 0x62,
                                "emc2101_fan": 0x4C,
                                "stemma_soil_moisture": 0x36,
                                "ina219_power": 0x40,
                                "sparkfun_qwiic_relay": 0x18,
                            }
                            for c in self.components:
                                gpios = {int(p["gpio"]) for p in (c.get("pins") or [])}
                                if sda in gpios and scl in gpios:
                                    a = addr_map.get(c.get("catalog_id") or "")
                                    if a is not None and a not in found:
                                        found.append(a)
                            ws.send_json({
                                "type": "i2c_scan_result",
                                "request_id": req_id,
                                "addresses": sorted(found),
                                "error": None,
                            })
                        elif mtype == "pin_test":
                            req_id = msg.get("request_id", "")
                            g = int(msg.get("gpio", 0))
                            mode = msg.get("mode", "read")
                            val = float(msg.get("value") or (1.0 if mode == "high" else 0.0 if mode in ("low", "pulse") else 1.65))
                            ws.send_json({
                                "type": "pin_test_result",
                                "request_id": req_id,
                                "gpio": g,
                                "ok": True,
                                "value": val,
                                "error": None,
                            })
                        elif mtype == "ota_chunk":
                            cmd_id = msg.get("command_id", "")
                            ws.send_json({"type": "ack", "command_id": cmd_id, "ok": True})
                        elif mtype == "ota_commit":
                            cmd_id = msg.get("command_id", "")
                            print(f"[sim] {self.device_id} simulated chunked OTA commit to v{msg.get('version')}")
                            ws.send_json({"type": "ack", "command_id": cmd_id, "ok": True})
                        elif mtype == "ota_update":
                            cmd_id = msg.get("command_id", "")
                            print(f"[sim] {self.device_id} simulated OTA update to v{msg.get('version')} ({len(msg.get('files', {}))} files)")
                            ws.send_json({"type": "ack", "command_id": cmd_id, "ok": True})
                        elif mtype == "ping":
                            ws.send_json({"type": "pong"})
                        elif mtype == "error":
                            print(f"[sim] {self.device_id} server error: {msg.get('message')}")
                            break

                    now = time.time()
                    if now - last_tx >= (self.telemetry_ms / 1000.0):
                        last_tx = now
                        rssi, pin_states, readings = self._compute_telemetry()
                        ws.send_json({
                            "type": "telemetry",
                            "rssi": rssi,
                            "uptime_s": int(now - boot_ts),
                            "free_mem_bytes": 116000 + random.randint(-1500, 1500),
                            "failsafe_active": False,
                            "pin_states": pin_states,
                            "components": readings,
                        })
            except Exception as e:
                print(f"[sim] {self.device_id} disconnected ({e}); retrying in 2s...")
            finally:
                if ws:
                    ws.close()
            self.stop_event.wait(2.0)


DEFAULT_DEMO_CREDS = [
    {"device_id": "rpi2-office", "site_id": "site-home", "token": "demo-token-rpi2-office"},
    {"device_id": "rpi4-garage", "site_id": "site-home", "token": "demo-token-rpi4-garage"},
    {"device_id": "rpi3-greenhouse", "site_id": "site-johns-house", "token": "demo-token-rpi3-greenhouse"},
    {"device_id": "rpi5-serverroom", "site_id": "site-work", "token": "demo-token-rpi5-serverroom"},
]


def login_owner(http_base: str, username: str, password: str) -> str:
    body = json.dumps({"username": username, "password": password}).encode("utf-8")
    req = urllib.request.Request(
        f"{http_base}/api/auth/login",
        method="POST",
        data=body,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        return payload["token"]


def bootstrap_demo(http_base: str, bearer_token: str | None = None) -> list[dict]:
    headers = {"Content-Type": "application/json"}
    if bearer_token:
        headers["Authorization"] = f"Bearer {bearer_token}"
    req = urllib.request.Request(f"{http_base}/api/demo/bootstrap", method="POST", data=b"{}", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            return payload.get("credentials", [])
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            print("[sim] Note: /api/demo/bootstrap requires owner login (--username / --password) or clicking 'Load Demo Fleet' in the web UI.")
            print("[sim] Connecting directly using default demo device credentials...")
            return DEFAULT_DEMO_CREDS
        raise


def main():
    parser = argparse.ArgumentParser(description="MCUHive Virtual Pico W Multi-Site Fleet Simulator")
    parser.add_argument("--host", default="127.0.0.1:8080", help="MCUHive server host:port")
    parser.add_argument("--username", default=None, help="Optional owner username to bootstrap demo sites/devices")
    parser.add_argument("--password", default=None, help="Optional owner password to bootstrap demo sites/devices")
    parser.add_argument("--reset-reason", default="power_on", help="Simulated reset cause: power_on|watchdog|soft_reset")
    args = parser.parse_args()

    http_base = f"http://{args.host}"
    ws_url = f"ws://{args.host}/ws/device"

    token = None
    if args.username and args.password:
        print(f"[sim] Logging in as owner '{args.username}' on {http_base} ...")
        token = login_owner(http_base, args.username, args.password)

    print(f"[sim] Preparing multi-site demo fleet on {http_base} ...")
    creds = bootstrap_demo(http_base, token)

    profiles = {
        "rpi2-office": ("pico_w", "192.168.1.42", 24.4),
        "rpi4-garage": ("pico_w", "192.168.1.54", 19.2),
        "rpi3-greenhouse": ("pico_2_w", "10.0.20.48", 24.8),
        "rpi5-serverroom": ("pico_2_w", "172.16.4.88", 21.8),
    }

    simulators = []
    threads = []
    for item in creds:
        did = item["device_id"]
        sid = item.get("site_id", "site-home")
        tok = item["token"]
        btype, ip, base_c = profiles.get(did, ("pico_w", "192.168.1.99", 22.0))
        sim = VirtualPico(did, sid, tok, ws_url, btype, ip, base_c)
        sim.reset_reason = args.reset_reason
        t = threading.Thread(target=sim.run, daemon=True)
        t.start()
        simulators.append(sim)
        threads.append(t)

    print(f"[sim] Running {len(simulators)} virtual Picos. Press Ctrl+C to stop.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print("\n[sim] Stopping simulators...")
        for s in simulators:
            s.stop_event.set()
        sys.exit(0)


if __name__ == "__main__":
    main()
