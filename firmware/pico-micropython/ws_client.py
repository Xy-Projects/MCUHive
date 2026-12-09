# MCUHive Minimal RFC6455 WebSocket Client for MicroPython (Pico W / Pico 2 W)
# Zero external dependencies — uses only stdlib (socket, ubinascii, uos, struct, hashlib).

import socket
import struct
import ubinascii
import os

try:
    import ssl
except ImportError:
    ssl = None


class WebSocketClosed(Exception):
    pass


class WebSocketClient:
    def __init__(self, sock):
        self.sock = sock
        self.closed = False

    @classmethod
    def connect(cls, url, timeout=5.0):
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

        addr_info = socket.getaddrinfo(host, port)[0]
        sock = socket.socket(addr_info[0], addr_info[1])
        sock.settimeout(timeout)
        sock.connect(addr_info[-1])

        if use_tls:
            if ssl is None:
                sock.close()
                raise RuntimeError("TLS/wss:// not supported in this MicroPython build")
            sock = ssl.wrap_socket(sock, server_hostname=host)

        key = ubinascii.b2a_base64(os.urandom(16)).strip().decode("utf-8")
        host_header = host if port == default_port else "{}:{}".format(host, port)
        handshake = (
            "GET {} HTTP/1.1\r\n"
            "Host: {}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            "Sec-WebSocket-Key: {}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        ).format(path, host_header, key)
        sock.send(handshake.encode("utf-8"))

        # Read HTTP upgrade response headers
        resp = b""
        while b"\r\n\r\n" not in resp:
            chunk = sock.recv(256)
            if not chunk:
                sock.close()
                raise WebSocketClosed("Connection closed during handshake")
            resp += chunk
            if len(resp) > 4096:
                sock.close()
                raise RuntimeError("Handshake header too large")

        status_line = resp.split(b"\r\n", 1)[0]
        if b"101" not in status_line:
            sock.close()
            raise RuntimeError("WebSocket upgrade failed: " + status_line.decode("utf-8", "ignore"))

        sock.settimeout(0.15)
        return cls(sock)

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

        self.sock.send(header)
        if length:
            self.sock.send(masked)

    def send_text(self, text):
        self._send_frame(0x1, text)

    def send_pong(self, payload=b""):
        self._send_frame(0xA, payload)

    def _recv_exact(self, n):
        buf = bytearray()
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                self.closed = True
                raise WebSocketClosed("EOF")
            buf.extend(chunk)
        return bytes(buf)

    def recv_text(self):
        """Non-blocking-ish receive (returns None on timeout, str on text message)."""
        if self.closed:
            raise WebSocketClosed("Socket closed")
        try:
            hdr = self.sock.recv(2)
        except OSError:
            return None
        if not hdr:
            self.closed = True
            raise WebSocketClosed("EOF")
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
        if mask:
            unmasked = bytearray(length)
            for i in range(length):
                unmasked[i] = payload[i] ^ mask[i & 3]
            payload = bytes(unmasked)

        if opcode == 0x8:  # Close
            self.closed = True
            raise WebSocketClosed("Remote close")
        if opcode == 0x9:  # Ping
            self.send_pong(payload)
            return None
        if opcode == 0xA:  # Pong
            return None
        if opcode == 0x1:  # Text
            return payload.decode("utf-8")
        return None

    def close(self):
        self.closed = True
        try:
            self.sock.close()
        except Exception:
            pass
