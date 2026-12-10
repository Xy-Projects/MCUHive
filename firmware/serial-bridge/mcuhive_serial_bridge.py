#!/usr/bin/env python3
"""
MCUHive USB-Serial to WebSocket Bridge (v0.9.0-bridge)
Bridges non-Wi-Fi boards — Arduino UNO R3 / Nano / Mega 2560 (5V AVR) and
non-Wi-Fi Raspberry Pi Pico / Pico 2 — over USB-Serial into any MCUHive server!

Requirements: Python 3.8+ and pyserial (`pip install pyserial`).
Usage:
  python mcuhive_serial_bridge.py --config config.json --port COM5
  python mcuhive_serial_bridge.py --config config.json --port /dev/ttyACM0
"""

import argparse
import base64
import json
import os
import socket
import ssl
import struct
import sys
import time
from urllib.parse import urlparse

try:
    import serial
    from serial.tools import list_ports
except ImportError:
    print("Missing pyserial! Install with: pip install pyserial", file=sys.stderr)
    sys.exit(1)


class BridgeWS:
    """Zero-dependency RFC6455 ws:// & wss:// client using Python stdlib sockets + ssl."""

    def __init__(self, sock):
        self.sock = sock
        self.closed = False

    @classmethod
    def connect(cls, url: str, timeout: float = 6.0) -> "BridgeWS":
        u = urlparse(url)
        use_tls = u.scheme == "wss"
        host = u.hostname
        port = u.port or (443 if use_tls else 80)
        path = u.path or "/ws/device"
        raw = socket.create_connection((host, port), timeout=timeout)
        sock = ssl.create_default_context().wrap_socket(raw, server_hostname=host) if use_tls else raw
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        host_hdr = host if (port in (80, 443)) else f"{host}:{port}"
        hs = (
            f"GET {path} HTTP/1.1\r\nHost: {host_hdr}\r\nUpgrade: websocket\r\n"
            f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        sock.sendall(hs.encode("utf-8"))
        resp = b""
        while b"\r\n\r\n" not in resp:
            chunk = sock.recv(1024)
            if not chunk:
                raise ConnectionError("Closed during WS handshake")
            resp += chunk
        if b" 101" not in resp.split(b"\r\n", 1)[0]:
            raise ConnectionError(f"WS upgrade failed: {resp[:120]!r}")
        sock.settimeout(0.05)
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
            self.sock.settimeout(0.05)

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
            self.sock.settimeout(0.05)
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
            raise ConnectionError("Closed by server")
        if op == 0x9:
            self.send_text('{"type":"pong"}')
            return None
        return payload.decode("utf-8", "ignore") if op == 0x1 else None

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass


def auto_detect_port():
    ports = list(list_ports.comports())
    for p in ports:
        desc = f"{p.description} {p.manufacturer or ''}".lower()
        if any(k in desc for k in ("arduino", "ch340", "cp210", "ftdi", "pico", "usb serial", "acm")):
            return p.device
    return ports[0].device if ports else None


def serial_cmd(ser, line: str) -> str:
    ser.reset_input_buffer()
    ser.write((line.strip() + "\n").encode("ascii"))
    ser.flush()
    return ser.readline().decode("utf-8", "ignore").strip()


def main():
    ap = argparse.ArgumentParser(description="MCUHive USB-Serial Bridge for Arduino & non-Wi-Fi Pico")
    ap.add_argument("--config", default="config.json", help="Path to MCUHive config.json")
    ap.add_argument("--port", default="", help="Serial port (e.g. COM5 or /dev/ttyACM0; auto-detects if empty)")
    ap.add_argument("--baud", type=int, default=115200)
    args = ap.parse_args()

    with open(args.config, "r", encoding="utf-8") as f:
        cfg = json.load(f)

    port = args.port or auto_detect_port()
    if not port:
        print("No USB serial ports detected. Pass --port explicitly.", file=sys.stderr)
        sys.exit(1)

    print(f"[Bridge] Opening {port} @ {args.baud} baud...")
    ser = serial.Serial(port, args.baud, timeout=0.4)
    time.sleep(2.0)  # Arduino auto-reset grace
    print(f"[Bridge] Serial probe: {serial_cmd(ser, 'PING') or '(no banner)'}")

    board_type = cfg.get("board_type", "arduino_uno_r3")
    is_5v = board_type.startswith("arduino_")
    shunt_ohms = 220.0 if is_5v else 150.0
    components = []
    setpoints = {}
    tel_ms = int(cfg.get("telemetry_interval_ms", 2000))
    start_t = time.monotonic()

    while True:
        ws = None
        try:
            print(f"[Bridge] Connecting to {cfg['server_url']} as {cfg['device_id']} ({board_type})...")
            ws = BridgeWS.connect(cfg["server_url"])
            ws.send_text(json.dumps({
                "type": "hello",
                "site_id": cfg.get("site_id", "site-home"),
                "device_id": cfg["device_id"],
                "token": cfg["token"],
                "board_type": board_type,
                "firmware_version": "0.9.0-bridge",
                "ip_address": f"usb:{port}",
            }))
            print("[Bridge] Connected to MCUHive hub!")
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
                        for c in components:
                            for p in c.get("pins", []):
                                m = p["mode"]
                                g = int(p["gpio"])
                                if m in ("digital_out", "pwm"):
                                    serial_cmd(ser, f"MODE {g} O")
                                elif m == "digital_in":
                                    serial_cmd(ser, f"MODE {g} U")
                        print(f"[Bridge] Synced {len(components)} component(s) (poll={tel_ms}ms)")
                    elif mt == "command":
                        cid = data.get("component_id")
                        val = float(data.get("value", 0.0))
                        setpoints[cid] = val
                        ok = False
                        for c in components:
                            if c["id"] != cid:
                                continue
                            cfg_c = c.get("config", {})
                            mn, mx = float(cfg_c.get("min_value", 0)), float(cfg_c.get("max_value", 100))
                            inv = bool(cfg_c.get("invert", False))
                            frac = max(0.0, min(1.0, (val - mn) / (mx - mn))) if mx > mn else 0.0
                            for p in c.get("pins", []):
                                g = int(p["gpio"])
                                if p["mode"] == "pwm":
                                    duty = int(((1.0 - frac) if inv else frac) * 255)
                                    serial_cmd(ser, f"SET {g} {duty}")
                                    ok = True
                                elif p["mode"] == "digital_out":
                                    bit = 0 if ((val > mn) ^ (not inv)) else 1
                                    serial_cmd(ser, f"DIG {g} {1 if ((val > mn) != inv) else 0}")
                                    ok = True
                        ws.send_text(json.dumps({"type": "ack", "command_id": data.get("command_id", ""), "ok": ok}))
                    elif mt == "scan_i2c":
                        resp = serial_cmd(ser, "SCAN")
                        addrs = [int(x) for x in resp.replace("I2C", "").strip().split(",") if x.strip().isdigit()]
                        ws.send_text(json.dumps({"type": "i2c_scan_result", "request_id": data.get("request_id", ""), "addresses": addrs, "error": None}))
                    elif mt == "ping":
                        ws.send_text('{"type":"pong"}')

                if (time.monotonic() - last_tx) * 1000 >= tel_ms:
                    last_tx = time.monotonic()
                    pstates = {}
                    readings = []
                    for c in components:
                        entry = {"component_id": c["id"]}
                        for p in c.get("pins", []):
                            g = int(p["gpio"])
                            m = p["mode"]
                            if m in ("adc", "adc_4_20ma"):
                                resp = serial_cmd(ser, f"READ {g} A")
                                parts = resp.split()
                                if len(parts) >= 3 and parts[0] == "VAL":
                                    v = float(parts[2])
                                    val_out = round((v / shunt_ohms) * 1000.0, 3) if m == "adc_4_20ma" else round(v, 4)
                                    entry["raw_value"] = val_out
                                    pstates[str(g)] = {"mode": m, "value": val_out}
                            elif m == "digital_in":
                                resp = serial_cmd(ser, f"READ {g} D")
                                parts = resp.split()
                                if len(parts) >= 3 and parts[0] == "VAL":
                                    v = float(parts[2])
                                    entry["raw_value"] = v
                                    pstates[str(g)] = {"mode": m, "value": v}
                            elif m in ("pwm", "digital_out"):
                                sp = setpoints.get(c["id"], 0.0)
                                entry["value"] = sp
                                pstates[str(g)] = {"mode": m, "value": sp}
                        readings.append(entry)
                    ws.send_text(json.dumps({
                        "type": "telemetry",
                        "uptime_s": int(time.monotonic() - start_t),
                        "pin_states": pstates,
                        "components": readings,
                    }))
        except Exception as e:
            print(f"[Bridge] Connection interrupted: {e}")
            if ws:
                ws.close()
            time.sleep(3)


if __name__ == "__main__":
    main()
