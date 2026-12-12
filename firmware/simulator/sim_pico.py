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
        self.sim_pins: dict[str, int] = {}
        self.sim_adc_v: dict[str, float] = {}
        self.sim_hs_per: dict[str, float] = {}

    @staticmethod
    def _parse_hs_bytes(s) -> bytes:
        if not s:
            return b""
        st = str(s).strip()
        if st.lower().startswith("hex:"):
            return bytes(int(t, 16) & 0xFF for t in st[4:].replace(",", " ").split() if t)
        toks = st.replace(",", " ").split()
        if toks and all(t.lower().startswith("0x") for t in toks):
            return bytes(int(t, 16) & 0xFF for t in toks)
        out = bytearray()
        i, n = 0, len(s)
        esc = {"n": 10, "r": 13, "t": 9, "0": 0, "\\": 92}
        while i < n:
            c = s[i]
            if c == "\\" and i + 1 < n:
                nx = s[i + 1]
                if nx in esc:
                    out.append(esc[nx]); i += 2
                elif nx == "x" and i + 3 < n:
                    try:
                        out.append(int(s[i + 2 : i + 4], 16) & 0xFF); i += 4
                    except Exception:
                        out.append(ord(c)); i += 1
                else:
                    out.extend(nx.encode("utf-8")); i += 2
            else:
                out.extend(c.encode("utf-8")); i += 1
        return bytes(out)

    @staticmethod
    def _hs_hex(b: bytes) -> str:
        return " ".join(f"{x:02X}" for x in b[:64]) if b else ""

    @staticmethod
    def _hs_asc(b: bytes) -> str:
        m = {13: "\\r", 10: "\\n", 9: "\\t"}
        return "".join(m[x] if x in m else (chr(x) if 32 <= x <= 126 else f"\\x{x:02X}") for x in b[:64])

    @staticmethod
    def _parse_spi_hex(s) -> bytes:
        if not s:
            return b""
        st = str(s).strip()
        if st.lower().startswith("hex:"):
            st = st[4:]
        for ch in ("{", "}", "[", "]", ";", "\n", "\r", "\t", ","):
            st = st.replace(ch, " ")
        out = bytearray()
        for t in st.split():
            tl = t.lower()
            if tl.startswith("0x") or len(tl) <= 2:
                out.append(int(tl, 16) & 0xFF)
            else:
                for k in range(0, len(tl), 2):
                    out.append(int(tl[k : k + 2], 16) & 0xFF)
        return bytes(out)

    def _build_sim_lut_resp(self, r: dict) -> bytes:
        tlen = min(1024, max(1, int(r.get("total_length") or 128)))
        buf = bytearray(tlen)
        try:
            seed = int(str(r.get("rng_seed_hex") or "0xA53C91E7").strip(), 0) & 0xFFFFFFFF
        except Exception:
            seed = 0xA53C91E7
        if r.get("rng_mix_time", True):
            seed = (seed ^ (int(time.monotonic() * 1_000_000) & 0xFFFFFFFF)) & 0xFFFFFFFF
        rng = seed or 0xA53C91E7
        rs = max(0, min(tlen, int(r.get("random_start") if r.get("random_start") is not None else 64)))
        re = max(rs, min(tlen, int(r.get("random_end") if r.get("random_end") is not None else tlen)))
        for i in range(rs, re):
            rng = (rng ^ ((rng << 13) & 0xFFFFFFFF)) & 0xFFFFFFFF
            rng = (rng ^ (rng >> 17)) & 0xFFFFFFFF
            rng = (rng ^ ((rng << 5) & 0xFFFFFFFF)) & 0xFFFFFFFF
            buf[i] = rng & 0xFF
        lut = self._parse_spi_hex(r.get("lut_hex"))
        if lut:
            ll = len(lut)
            cs = max(0, min(tlen, int(r.get("calc_start") if r.get("calc_start") is not None else 3)))
            ce = max(cs, min(tlen, int(r.get("calc_end") if r.get("calc_end") is not None else rs)))
            soff = int(r.get("calc_source_offset") if r.get("calc_source_offset") is not None else 64)
            op = (r.get("calc_index_op") or "add_i").lower()
            for i in range(cs, ce):
                si = i + soff
                sv = buf[si] if 0 <= si < tlen else 0
                if op == "xor_i":
                    idx = (sv ^ i) & 0xFF
                elif op == "sub_i":
                    idx = (sv - i) & 0xFF
                elif op == "direct":
                    idx = sv & 0xFF
                else:
                    idx = (sv + i) & 0xFF
                buf[i] = lut[idx % ll]
        hdr = self._parse_spi_hex(r.get("header_hex"))
        hoff = max(0, min(tlen, int(r.get("header_offset") or 0)))
        for k, hb in enumerate(hdr):
            if hoff + k < tlen:
                buf[hoff + k] = hb
        return bytes(buf)

    def _run_sim_spi_slave(self, slv_cfg: dict, pins: list[dict]) -> dict:
        t0 = time.monotonic()
        pm = {p.get("mode"): int(p["gpio"]) for p in (pins or [])}
        missing = [m for m in ("spi_sck", "spi_mosi", "spi_miso", "spi_cs") if m not in pm]
        if missing:
            err = f"Bind missing SPI slave pins: {', '.join(missing)}"
            return {"ok": False, "aborted": True, "skip_poll": False, "total_ms": 0, "steps": [{"step_id": "spi-slave", "index": 0, "action": "spi_slave_responder", "status": "error", "duration_ms": 0, "attempts": 1, "detail": err}], "error": err}
        idle_b = (self._parse_spi_hex(slv_cfg.get("idle_byte_hex") or "0x00") or b"\x00")[0]
        steps_out = []
        for idx, r in enumerate(slv_cfg.get("rules") or []):
            if r.get("enabled") is False:
                steps_out.append({"step_id": r.get("id") or f"r-{idx}", "index": idx, "action": "spi_slave_rule", "status": "skipped", "duration_ms": 0, "attempts": 0, "detail": "rule disabled"})
                continue
            cb = self._parse_spi_hex(r.get("command_hex"))
            is_lut = (r.get("response_mode") or "static").lower() == "lut_random"
            rb = self._build_sim_lut_resp(r) if is_lut else self._parse_spi_hex(r.get("response_hex"))
            dum = max(0, int(r.get("dummy_bytes") or 0))
            df = (self._parse_spi_hex(r.get("dummy_fill_hex")) or bytes([idle_b]))[0]
            if not cb:
                steps_out.append({"step_id": r.get("id") or f"r-{idx}", "index": idx, "action": "spi_slave_rule", "status": "error", "duration_ms": 0, "attempts": 1, "detail": "empty command_hex"})
                continue
            out_bytes = bytes([df] * dum) + rb
            steps_out.append({
                "step_id": r.get("id") or f"r-{idx}",
                "index": idx,
                "action": f"spi_slave[{r.get('name') or f'0x{cb[0]:02X}'}]",
                "status": "ok",
                "duration_ms": 1,
                "attempts": 1,
                "detail": f"CMD 0x{cb[0]:02X} -> {dum} dummy (0x{df:02X}) + {len(rb)}B {'LUT+PRNG' if is_lut else 'static'} ({len(out_bytes)}B MISO total, sim)",
                "rx_hex": self._hs_hex(out_bytes),
                "rx_ascii": self._hs_asc(out_bytes),
            })
        return {"ok": True, "aborted": False, "skip_poll": False, "total_ms": int((time.monotonic() - t0) * 1000), "steps": steps_out}

    def _run_sim_handshake(self, steps: list[dict], pins: list[dict], trigger: str = "all", group: str | None = None, serial: dict | None = None, trace: bool = False) -> dict:
        t0 = time.monotonic()
        pin_map = {p.get("role", ""): p for p in (pins or [])}
        for p in pins or []:
            r = p.get("role", "")
            if r not in self.sim_pins:
                self.sim_pins[r] = 1 if (p.get("pull") in (None, "", "pull_up") and p.get("mode") == "digital_in") else 0
            if r not in self.sim_adc_v:
                self.sim_adc_v[r] = 1.65

        sel = []
        now = time.monotonic()
        for idx, st in enumerate(steps or []):
            if st.get("enabled") is False:
                continue
            if group and (st.get("group") or "") != group:
                continue
            tr = st.get("trigger") or "on_init"
            if trigger != "all" and tr != trigger:
                continue
            if trigger == "periodic" and not trace:
                sid = st.get("id") or str(idx)
                iv = max(0.2, float(st.get("interval_ms") or 5000) / 1000.0)
                if sid in self.sim_hs_per and (now - self.sim_hs_per[sid]) < iv:
                    continue
                self.sim_hs_per[sid] = now
            sel.append((idx, st))

        has_uart = any(p.get("mode") in ("uart_tx", "uart_rx") for p in (pins or []))
        has_i2c = any(p.get("mode") == "i2c_sda" for p in (pins or [])) and any(p.get("mode") == "i2c_scl" for p in (pins or []))
        has_spi = any(p.get("mode") == "spi_sck" for p in (pins or []))
        res, i, prev_ok, all_ok, aborted, skip_poll, g_tries, budget = [], 0, True, True, False, False, {}, 64
        while i < len(sel) and budget > 0:
            oi, st = sel[i]
            sid, act = st.get("id") or str(oi), st.get("action") or ""
            cond = (st.get("condition") or "always").lower()
            cond_ok = True
            if cond == "if_prev_ok":
                cond_ok = prev_ok
            elif cond == "if_prev_failed":
                cond_ok = not prev_ok
            elif cond in ("if_pin_high", "if_pin_low"):
                cr = st.get("condition_pin_role") or st.get("pin_role") or ""
                cond_ok = (self.sim_pins.get(cr, 0) == (1 if cond == "if_pin_high" else 0)) if cr in pin_map else False
            elif cond in ("if_adc_above", "if_adc_below"):
                cr = st.get("condition_pin_role") or st.get("pin_role") or ""
                thr = float(st.get("condition_threshold") or 0.0)
                v = self.sim_adc_v.get(cr, 1.65)
                cond_ok = (v >= thr if cond == "if_adc_above" else v <= thr) if cr in pin_map else False
            if not cond_ok:
                if trace:
                    res.append({"step_id": sid, "index": oi, "action": act, "status": "skipped", "duration_ms": 0, "attempts": 0, "detail": "condition false"})
                i += 1
                continue

            on_fail = (st.get("on_fail") or "continue").lower()
            retries = min(10, max(0, int(st.get("retry_count") or 0)))
            max_att = 1 if on_fail == "retry_group" else (retries + 1)
            role = st.get("pin_role") or ""
            dur = min(10000, max(1, int(st.get("duration_ms") or 50)))
            dur_us = int(st.get("duration_us") or 0)
            st_t0 = time.monotonic()
            ok, status, detail, rx, att = False, "error", "", b"", 0
            while att < max_att and budget > 0:
                att += 1
                budget -= 1
                if act in ("pin_high", "pin_low", "pin_toggle", "pin_high_z", "pin_open_drain_low", "pin_pulse_high", "pin_pulse_low", "pin_clock_pulses", "wait_pin_high", "wait_pin_low"):
                    if role not in pin_map:
                        ok, status, detail = False, "error", f"unbound pin: {role}"
                    elif act == "pin_high":
                        self.sim_pins[role] = 1; ok, status, detail = True, "ok", f"{role}=HIGH"
                    elif act == "pin_low":
                        self.sim_pins[role] = 0; ok, status, detail = True, "ok", f"{role}=LOW"
                    elif act == "pin_toggle":
                        self.sim_pins[role] = 0 if self.sim_pins.get(role, 0) else 1
                        ok, status, detail = True, "ok", f"{role}={'HIGH' if self.sim_pins[role] else 'LOW'}"
                    elif act == "pin_high_z":
                        self.sim_pins[role] = 1 if (st.get("pin_pull") == "pull_up") else 0
                        ok, status, detail = True, "ok", f"{role}=HiZ({st.get('pin_pull') or 'none'})"
                    elif act == "pin_open_drain_low":
                        self.sim_pins[role] = 0; ok, status, detail = True, "ok", f"{role}=OD_LOW"
                    elif act in ("pin_pulse_high", "pin_pulse_low"):
                        if trace: time.sleep(min(0.05, (dur_us / 1e6) if dur_us else (dur / 1000.0)))
                        self.sim_pins[role] = 0 if act == "pin_pulse_high" else 1
                        ok, status, detail = True, "ok", f"pulsed {role}"
                    elif act == "pin_clock_pulses":
                        cnt = min(256, max(1, int(st.get("repeat_count") or 8)))
                        ok, status, detail = True, "ok", f"{cnt}x clk"
                    else:
                        tgt = 1 if act == "wait_pin_high" else 0
                        self.sim_pins[role] = tgt
                        ok, status, detail = True, "ok", f"{role}=={'HIGH' if tgt else 'LOW'} (sim)"
                elif act in ("wait_adc_above", "wait_adc_below"):
                    if role not in pin_map:
                        ok, status, detail = False, "error", f"unbound adc: {role}"
                    else:
                        thr = float(st.get("condition_threshold") or 0.0)
                        v = round(thr + 0.15 if act == "wait_adc_above" else max(0.0, thr - 0.15), 3)
                        self.sim_adc_v[role] = v
                        ok, status, detail = True, "ok", f"ADC={v:.3f}V (sim)"
                elif act == "delay_ms":
                    if trace: time.sleep(min(0.15, dur / 1000.0))
                    ok, status, detail = True, "ok", f"{dur}ms"
                elif act == "delay_us":
                    us = min(50000, max(1, dur_us if dur_us > 0 else dur))
                    ok, status, detail = True, "ok", f"{us}us"
                elif act in ("uart_flush", "uart_send", "uart_expect", "uart_break"):
                    if not has_uart:
                        ok, status, detail = False, "error", "no UART bound"
                    elif act == "uart_flush":
                        ok, status, detail = True, "ok", "flushed 0B (sim)"
                    elif act == "uart_send":
                        tx = self._parse_hs_bytes(st.get("payload"))
                        ok, status, detail = True, "ok", f"TX {len(tx)}B (sim)"
                    elif act == "uart_expect":
                        exp = self._parse_hs_bytes(st.get("payload")) or b"OK\r\n"
                        rx = exp
                        ok, status, detail = True, "ok", f"RX {len(rx)}B matched (sim)"
                    else:
                        ok, status, detail = True, "ok", "UART break (sim)"
                elif act in ("i2c_write", "i2c_read_expect"):
                    if not has_i2c:
                        ok, status, detail = False, "error", "no I2C bound"
                    elif act == "i2c_write":
                        tx = self._parse_hs_bytes(st.get("payload"))
                        ok, status, detail = True, "ok", f"I2C W {st.get('bus_addr') or '0x00'} ({len(tx)}B sim)"
                    else:
                        exp = self._parse_hs_bytes(st.get("payload")) or bytes([0x80])
                        n = max(1, min(64, int(st.get("read_len") or len(exp))))
                        rx = (exp + bytes(n))[:n]
                        ok, status, detail = True, "ok", f"I2C R {st.get('bus_addr') or '0x00'} ({len(rx)}B sim)"
                elif act == "spi_transfer":
                    if not has_spi:
                        ok, status, detail = False, "error", "no SPI pins bound"
                    else:
                        tx = self._parse_hs_bytes(st.get("payload"))
                        exp = self._parse_hs_bytes(st.get("expect_payload"))
                        n = max(len(tx), min(64, int(st.get("read_len") or len(exp) or len(tx) or 1)))
                        rx = (exp if exp else bytes([0xA5] * n))[:n]
                        ok, status, detail = True, "ok", f"SPI {len(rx)}B (sim)"
                else:
                    ok, status, detail = False, "error", f"unknown action: {act}"
                if ok:
                    break
            el = int((time.monotonic() - st_t0) * 1000)
            if trace:
                ent = {"step_id": sid, "index": oi, "action": act, "status": status, "duration_ms": el, "attempts": att, "detail": detail}
                if rx:
                    ent["rx_hex"] = self._hs_hex(rx)
                    ent["rx_ascii"] = self._hs_asc(rx)
                res.append(ent)
            prev_ok = ok
            if not ok:
                if on_fail == "retry_group":
                    used = g_tries.get(i, 0)
                    if used < retries and budget > 0:
                        g_tries[i] = used + 1
                        gn = st.get("group") or ""
                        gs = 0
                        for j in range(i, -1, -1):
                            if (sel[j][1].get("group") or "") != gn:
                                gs = j + 1; break
                        prev_ok = True; i = gs; continue
                    all_ok, aborted = False, True
                    if trigger == "before_poll": skip_poll = True
                    break
                all_ok = False
                if on_fail == "abort": aborted = True; break
                if on_fail == "skip_poll": aborted = True; skip_poll = True; break
            i += 1
        return {"ok": all_ok and not aborted, "aborted": aborted, "skip_poll": skip_poll, "total_ms": int((time.monotonic() - t0) * 1000), "steps": res}

    def _sync_config(self, components: list[dict]):
        self.components = components
        for c in components:
            cid = c["id"]
            st = c.get("state") or {}
            if cid not in self.setpoints and st.get("setpoint") is not None:
                self.setpoints[cid] = float(st["setpoint"])
            cfg = c.get("config") or {}
            hsteps = cfg.get("handshake_steps") or []
            if hsteps:
                self._run_sim_handshake(hsteps, c.get("pins") or [], "on_init", serial=cfg.get("handshake_serial"))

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
            hsteps = cfg.get("handshake_steps") or []
            if hsteps:
                pre_r = self._run_sim_handshake(hsteps, pins, "before_poll", serial=cfg.get("handshake_serial"))
                if pre_r.get("skip_poll"):
                    continue
                self._run_sim_handshake(hsteps, pins, "periodic", serial=cfg.get("handshake_serial"))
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
            if hsteps:
                self._run_sim_handshake(hsteps, pins, "after_poll", serial=cfg.get("handshake_serial"))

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
                    "firmware_version": "0.9.5-sim",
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
                                cfg_c = (comp or {}).get("config") or {}
                                hsteps_c = cfg_c.get("handshake_steps") or []
                                if hsteps_c:
                                    self._run_sim_handshake(hsteps_c, (comp or {}).get("pins") or [], "before_command", serial=cfg_c.get("handshake_serial"))
                                pms = int(cfg_c.get("pulse_ms") or 0)
                                if pms > 0 and val > float(cfg_c.get("min_value", 0.0)):
                                    print(f"[sim] {self.device_id} -> {cid} momentary tap ({val} for {pms}ms)")
                                    self.setpoints[cid] = float(cfg_c.get("min_value", 0.0))
                                else:
                                    self.setpoints[cid] = val
                                    print(f"[sim] {self.device_id} -> {cid} setpoint = {val}")
                                if hsteps_c:
                                    self._run_sim_handshake(hsteps_c, (comp or {}).get("pins") or [], "after_command", serial=cfg_c.get("handshake_serial"))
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
                        elif mtype == "run_handshake":
                            req_id = msg.get("request_id", "")
                            try:
                                slv_cfg = msg.get("spi_slave")
                                trig = msg.get("trigger") or "all"
                                if trig == "spi_slave" or (slv_cfg and slv_cfg.get("enabled") and not (msg.get("steps") or [])):
                                    res = self._run_sim_spi_slave(slv_cfg or {}, msg.get("pins") or [])
                                else:
                                    res = self._run_sim_handshake(
                                        msg.get("steps") or [],
                                        msg.get("pins") or [],
                                        trigger=trig,
                                        group=msg.get("group") or None,
                                        serial=msg.get("serial"),
                                        trace=True,
                                    )
                                ws.send_json({
                                    "type": "handshake_result",
                                    "request_id": req_id,
                                    "ok": bool(res.get("ok")),
                                    "aborted": bool(res.get("aborted")),
                                    "skip_poll": bool(res.get("skip_poll")),
                                    "total_ms": int(res.get("total_ms") or 0),
                                    "steps": res.get("steps") or [],
                                    "error": res.get("error"),
                                })
                            except Exception as e:
                                ws.send_json({
                                    "type": "handshake_result",
                                    "request_id": req_id,
                                    "ok": False,
                                    "aborted": True,
                                    "skip_poll": False,
                                    "total_ms": 0,
                                    "steps": [],
                                    "error": str(e),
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
