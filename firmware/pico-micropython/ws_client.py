# MCUHive Minimal RFC6455 WebSocket Client for MicroPython (Pico W / Pico 2 W)
# Zero external dependencies — uses only stdlib (socket, binascii, os, struct, ssl, select).
# Uses MicroPython's stream interface (.write/.read/.readline) so both ws:// and wss:// (mbedTLS) work reliably.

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

_TIMEOUT_ERRNOS = (11, 110, 116)  # EAGAIN / ETIMEDOUT across MicroPython ports
_DNS_CACHE = {}  # (host, port) -> (addr_info, ticks_ms)
_DNS_TTL_MS = 600000  # 10 minutes


class WebSocketClosed(Exception):
    pass


def _write_all(stream, data):
    mv = memoryview(data)
    total = len(mv)
    sent = 0
    while sent < total:
        n = stream.write(mv[sent:])
        if n is None or n == 0:
            raise WebSocketClosed("Short write / connection closed")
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
        use_tls = False
        if url.startswith("wss://"):
            use_tls = True
            rest = url[6:]
            default_port = 443
        elif url.startswith("ws://"):
            rest = url[5:]
            default_port = 80
        else:
            raise ValueError("URL must start with ws:// or wss://")

        if "/" in rest:
            host_port, path = rest.split("/", 1)
            path = "/" + path
        else:
            host_port = rest
            path = "/"

        if ":" in host_port:
            host, port_s = host_port.rsplit(":", 1)
            port = int(port_s)
        else:
            host = host_port
            port = default_port

        t0 = time.ticks_ms()
        if feed_fn:
            feed_fn()

        cache_key = (host, port)
        cached = _DNS_CACHE.get(cache_key)
        addr_info = None
        if cached is not None and time.ticks_diff(t0, cached[1]) < _DNS_TTL_MS:
            addr_info = cached[0]
        if addr_info is None:
            addr_info = socket.getaddrinfo(host, port)[0]
            _DNS_CACHE[cache_key] = (addr_info, time.ticks_ms())
        t_dns = time.ticks_diff(time.ticks_ms(), t0)

        raw_sock = socket.socket(addr_info[0], addr_info[1])
        raw_sock.settimeout(timeout)

        redirect_url = None
        try:
            if feed_fn:
                feed_fn()
            try:
                raw_sock.connect(addr_info[-1])
            except Exception:
                _DNS_CACHE.pop(cache_key, None)
                raise
            t_tcp = time.ticks_diff(time.ticks_ms(), t0)

            if use_tls:
                if ssl is None:
                    raise RuntimeError("TLS/wss:// not supported in this MicroPython build")
                if feed_fn:
                    feed_fn()
                gc.collect()
                stream = ssl.wrap_socket(raw_sock, server_hostname=host)
            else:
                stream = raw_sock
            t_tls = time.ticks_diff(time.ticks_ms(), t0)

            if feed_fn:
                feed_fn()
            key = binascii.b2a_base64(os.urandom(16)).strip().decode("utf-8")
            host_header = host if port == default_port else "{}:{}".format(host, port)
            handshake = (
                "GET {} HTTP/1.1\r\n"
                "Host: {}\r\n"
                "Upgrade: websocket\r\n"
                "Connection: Upgrade\r\n"
                "Sec-WebSocket-Key: {}\r\n"
                "Sec-WebSocket-Version: 13\r\n\r\n"
            ).format(path, host_header, key)
            _write_all(stream, handshake.encode("utf-8"))

            if feed_fn:
                feed_fn()
            # Read HTTP upgrade status & headers line-by-line so we never over-read into frame 1
            status_line = stream.readline()
            if not status_line:
                raise WebSocketClosed("Connection closed during handshake")

            status_str = status_line.decode("utf-8", "ignore").strip()
            location = None
            header_lines = 0
            while True:
                if feed_fn:
                    feed_fn()
                line = stream.readline()
                if not line or line == b"\r\n":
                    break
                header_lines += 1
                if header_lines > 64:
                    raise RuntimeError("Handshake headers too large")
                if line.lower().startswith(b"location:"):
                    location = line.split(b":", 1)[1].decode("utf-8", "ignore").strip()

            if " 101" not in status_str:
                if _redirects > 0 and location and (
                    " 301" in status_str or " 302" in status_str or " 307" in status_str or " 308" in status_str
                ):
                    if location.startswith("https://"):
                        redirect_url = "wss://" + location[8:]
                    elif location.startswith("http://"):
                        redirect_url = "ws://" + location[7:]
                    elif location.startswith("wss://") or location.startswith("ws://"):
                        redirect_url = location
                if not redirect_url:
                    raise RuntimeError("WebSocket upgrade failed: " + status_str)
            else:
                t_ws = time.ticks_diff(time.ticks_ms(), t0)
                print("Hub: handshake ok (DNS={}ms, TCP={}ms, TLS={}ms, total={}ms)".format(t_dns, t_tcp, t_tls, t_ws))
                raw_sock.settimeout(0.08)
                return cls(raw_sock, stream)
        except Exception:
            _DNS_CACHE.pop(cache_key, None)
            try:
                raw_sock.close()
            except Exception:
                pass
            raise

        # Cleanly close redirected socket and follow (e.g., ws:// -> wss:// behind Nginx TLS)
        try:
            raw_sock.close()
        except Exception:
            pass
        print("WebSocket: following HTTP redirect ->", redirect_url)
        return cls.connect(redirect_url, timeout=timeout, feed_fn=feed_fn, _redirects=_redirects - 1)

    def _send_frame(self, opcode, payload):
        if self.closed:
            raise WebSocketClosed("Socket closed")
        if isinstance(payload, str):
            payload = payload.encode("utf-8")
        length = len(payload)
        header = bytearray()
        header.append(0x80 | (opcode & 0x0F))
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
        masked = bytearray(length)
        for i in range(length):
            masked[i] = payload[i] ^ mask[i & 3]

        self.raw_sock.settimeout(5.0)
        try:
            _write_all(self.stream, header)
            if length:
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
            clen = len(chunk)
            if clen == 0:
                self.closed = True
                raise WebSocketClosed("EOF")
            mv[got:got + clen] = chunk
            got += clen
        return buf

    def recv_text(self):
        """Non-blocking-ish receive (returns None on timeout, str on text message)."""
        if self.closed:
            raise WebSocketClosed("Socket closed")

        if self._poller is not None:
            events = self._poller.poll(60)
            if not events:
                return None
            # Data is already pending; give mbedTLS/TCP plenty of time to finish decrypting the record
            self.raw_sock.settimeout(5.0)

        try:
            hdr = self.stream.read(2)
        except OSError as e:
            if self._poller is not None:
                try:
                    self.raw_sock.settimeout(0.08)
                except Exception:
                    pass
            if e.args and e.args[0] in _TIMEOUT_ERRNOS:
                return None
            self.closed = True
            raise WebSocketClosed("Read error: " + str(e))

        if hdr is None:
            if self._poller is not None:
                try:
                    self.raw_sock.settimeout(0.08)
                except Exception:
                    pass
            return None
        if len(hdr) == 0:
            self.closed = True
            raise WebSocketClosed("EOF")

        # Give the rest of an in-progress frame a generous 5s timeout (e.g., OTA or sync_config)
        self.raw_sock.settimeout(5.0)
        try:
            if len(hdr) < 2:
                hdr += self._recv_exact(2 - len(hdr))

            b1, b2 = hdr[0], hdr[1]
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]

            mask = self._recv_exact(4) if masked else None
            payload = self._recv_exact(length) if length else b""
        finally:
            try:
                self.raw_sock.settimeout(0.08)
            except Exception:
                pass

        if mask:
            for i in range(length):
                payload[i] ^= mask[i & 3]

        if opcode == 0x8:  # Close
            self.closed = True
            raise WebSocketClosed("Remote close")
        if opcode == 0x9:  # Ping
            self.send_pong(bytes(payload))
            return None
        if opcode == 0xA:  # Pong
            return None
        if opcode == 0x1:  # Text
            if length > 1024:
                gc.collect()
            return payload.decode("utf-8")
        return None

    def close(self):
        self.closed = True
        try:
            self.stream.close()
        except Exception:
            pass
        if self.stream is not self.raw_sock:
            try:
                self.raw_sock.close()
            except Exception:
                pass
