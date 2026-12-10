# MCUHive Minimal RFC6455 WebSocket Client for MicroPython (Pico W / Pico 2 W)
import gc
import os
import socket
import struct
import time

try:
    import binascii
except ImportError:
    import ubinascii as binascii

try:
    import ssl
except ImportError:
    ssl = None

try:
    import select
except ImportError:
    select = None

_TIMEOUT_ERRNOS = (11, 110, 116)
_DNS_CACHE = {}
_DNS_TTL_MS = 600000


class WebSocketClosed(Exception):
    pass


def _write_all(stream, data):
    mv = memoryview(data)
    total = len(mv)
    sent = 0
    while sent < total:
        n = stream.write(mv[sent:])
        if n is None or n == 0:
            raise WebSocketClosed("Short write")
        sent += n


class WebSocketClient:
    def __init__(self, raw_sock, stream):
        self.raw_sock = raw_sock
        self.stream = stream
        self.closed = False
        self._poller = None
        if select is not None:
            try:
                p = select.poll()
                p.register(stream, select.POLLIN)
                self._poller = p
            except Exception:
                self._poller = None

    @classmethod
    def connect(cls, url, timeout=4.0, feed_fn=None, _redirects=2):
        use_tls = url.startswith("wss://")
        if use_tls:
            rest, default_port = url[6:], 443
        elif url.startswith("ws://"):
            rest, default_port = url[5:], 80
        else:
            raise ValueError("URL must be ws:// or wss://")

        if "/" in rest:
            host_port, path = rest.split("/", 1)
            path = "/" + path
        else:
            host_port, path = rest, "/"

        if ":" in host_port:
            host, port_s = host_port.rsplit(":", 1)
            port = int(port_s)
        else:
            host, port = host_port, default_port

        t0 = time.ticks_ms()
        if feed_fn:
            feed_fn()

        cache_key = (host, port)
        cached = _DNS_CACHE.get(cache_key)
        addr_info = cached[0] if (cached is not None and time.ticks_diff(t0, cached[1]) < _DNS_TTL_MS) else None
        stage = "DNS"
        if addr_info is None:
            addr_info = socket.getaddrinfo(host, port)[0]
            _DNS_CACHE[cache_key] = (addr_info, time.ticks_ms())
        t_dns = time.ticks_diff(time.ticks_ms(), t0)

        raw_sock = socket.socket(addr_info[0], addr_info[1])
        raw_sock.settimeout(timeout)
        redirect_url = None
        try:
            stage = "TCP"
            if feed_fn:
                feed_fn()
            raw_sock.connect(addr_info[-1])
            t_tcp = time.ticks_diff(time.ticks_ms(), t0)

            if use_tls:
                if ssl is None:
                    raise RuntimeError("TLS unsupported")
                stage = "TLS"
                if feed_fn:
                    feed_fn()
                gc.collect()
                stream = ssl.wrap_socket(raw_sock, server_hostname=host)
            else:
                stream = raw_sock
            t_tls = time.ticks_diff(time.ticks_ms(), t0)

            stage = "WS"
            if feed_fn:
                feed_fn()
            key = binascii.b2a_base64(os.urandom(16)).strip().decode("utf-8")
            host_hdr = host if port == default_port else "{}:{}".format(host, port)
            hs = (
                "GET {} HTTP/1.1\r\nHost: {}\r\nUpgrade: websocket\r\n"
                "Connection: Upgrade\r\nSec-WebSocket-Key: {}\r\n"
                "Sec-WebSocket-Version: 13\r\n\r\n"
            ).format(path, host_hdr, key)
            _write_all(stream, hs.encode("utf-8"))
            hs = None

            if feed_fn:
                feed_fn()
            status_line = stream.readline()
            if not status_line:
                raise WebSocketClosed("Closed in handshake")

            status_str = status_line.decode("utf-8", "ignore").strip()
            location = None
            h_lines = 0
            while True:
                if feed_fn:
                    feed_fn()
                line = stream.readline()
                if not line or line == b"\r\n":
                    break
                h_lines += 1
                if h_lines > 64:
                    raise RuntimeError("Headers too large")
                if line.lower().startswith(b"location:"):
                    location = line.split(b":", 1)[1].decode("utf-8", "ignore").strip()

            if " 101" not in status_str:
                if _redirects > 0 and location and any(c in status_str for c in (" 301", " 302", " 307", " 308")):
                    if location.startswith("https://"):
                        redirect_url = "wss://" + location[8:]
                    elif location.startswith("http://"):
                        redirect_url = "ws://" + location[7:]
                    elif location.startswith(("wss://", "ws://")):
                        redirect_url = location
                if not redirect_url:
                    raise RuntimeError("WS upgrade failed: " + status_str)
            else:
                t_ws = time.ticks_diff(time.ticks_ms(), t0)
                print("Hub: handshake ok (DNS={}ms, TCP={}ms, TLS={}ms, total={}ms)".format(t_dns, t_tcp, t_tls, t_ws))
                raw_sock.settimeout(0.08)
                return cls(raw_sock, stream)
        except Exception as exc:
            _DNS_CACHE.pop(cache_key, None)
            try:
                raw_sock.close()
            except Exception:
                pass
            print("Hub: failed at stage={} (free RAM: {} B)".format(stage, gc.mem_free()))
            raise exc

        try:
            raw_sock.close()
        except Exception:
            pass
        return cls.connect(redirect_url, timeout=timeout, feed_fn=feed_fn, _redirects=_redirects - 1)

    def _send_frame(self, opcode, payload):
        if self.closed:
            raise WebSocketClosed("Socket closed")
        if isinstance(payload, str):
            payload = payload.encode("utf-8")
        n = len(payload)
        hdr = bytearray([0x80 | (opcode & 0x0F)])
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
        masked = bytearray(n)
        for i in range(n):
            masked[i] = payload[i] ^ mask[i & 3]
        self.raw_sock.settimeout(5.0)
        try:
            _write_all(self.stream, hdr)
            if n:
                _write_all(self.stream, masked)
        finally:
            try:
                self.raw_sock.settimeout(0.08)
            except Exception:
                pass

    def send_text(self, text):
        self._send_frame(0x1, text)

    def send_pong(self, payload=b""):
        self._send_frame(0xA, payload)

    def _recv_exact(self, n):
        if n > 1024:
            gc.collect()
        buf = bytearray(n)
        mv = memoryview(buf)
        got = 0
        while got < n:
            chunk = self.stream.read(n - got)
            if chunk is None:
                continue
            cl = len(chunk)
            if cl == 0:
                self.closed = True
                raise WebSocketClosed("EOF")
            mv[got : got + cl] = chunk
            got += cl
        return buf

    def recv_text(self):
        if self.closed:
            raise WebSocketClosed("Socket closed")
        if self._poller is not None:
            if not self._poller.poll(60):
                return None
        try:
            hdr = self.stream.read(2)
        except OSError as e:
            if e.args and e.args[0] in _TIMEOUT_ERRNOS:
                return None
            self.closed = True
            raise WebSocketClosed(str(e))
        if hdr is None:
            return None
        if len(hdr) == 0:
            self.closed = True
            raise WebSocketClosed("EOF")
        if len(hdr) == 1:
            hdr = hdr + self._recv_exact(1)
        opcode = hdr[0] & 0x0F
        masked = (hdr[1] & 0x80) != 0
        length = hdr[1] & 0x7F
        self.raw_sock.settimeout(5.0)
        try:
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if masked else None
            payload = self._recv_exact(length) if length else bytearray()
            if masked:
                for i in range(length):
                    payload[i] ^= mask[i & 3]
        finally:
            try:
                self.raw_sock.settimeout(0.08)
            except Exception:
                pass
        if opcode == 0x8:
            self.closed = True
            raise WebSocketClosed("Close frame")
        if opcode == 0x9:
            self.send_pong(payload)
            return None
        if opcode == 0xA:
            return None
        if opcode in (0x1, 0x0):
            return bytes(payload).decode("utf-8", "ignore")
        return None

    def close(self):
        self.closed = True
        for obj in (self.stream, self.raw_sock):
            try:
                obj.close()
            except Exception:
                pass
