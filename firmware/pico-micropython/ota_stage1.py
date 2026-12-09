# MCUHive Stage-1 Chunked OTA Updater (RP2040/RP2350 low-RAM safe bridge)
import gc
import json
import os
import time
import machine
import network
from ws_client import WebSocketClient


def _make_led():
    try:
        return machine.Pin("LED", machine.Pin.OUT)
    except Exception:
        return None


def _blink(led, n=1):
    if not led:
        return
    for _ in range(n):
        led.on()
        time.sleep_ms(60)
        led.off()
        time.sleep_ms(60)


def run():
    led = _make_led()
    print("MCUHive OTA Stage-1 booting (2s REPL grace)...")
    _blink(led, 3)
    time.sleep(2.0)

    with open("config.json", "r") as f:
        cfg = json.load(f)

    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)

    while True:
        ws = None
        try:
            if not wlan.isconnected():
                print("OTA-S1 WiFi connecting:", cfg["wifi_ssid"])
                wlan.connect(cfg["wifi_ssid"], cfg["wifi_password"])
                for _ in range(40):
                    if wlan.isconnected():
                        break
                    _blink(led, 1)
                    time.sleep(0.5)
            if not wlan.isconnected():
                time.sleep(3)
                continue

            gc.collect()
            ws = WebSocketClient.connect(cfg["server_url"])
            ws.send_text(json.dumps({
                "type": "hello",
                "device_id": cfg["device_id"],
                "site_id": cfg.get("site_id", "site-home"),
                "token": cfg["token"],
                "board_type": cfg.get("board_type", "pico_w"),
                "firmware_version": "0.6.3-ota-stage1",
                "ip_address": wlan.ifconfig()[0],
                "free_mem_bytes": gc.mem_free(),
            }))
            if led:
                led.on()
            print("OTA-S1 connected; awaiting chunked firmware stream...")

            while True:
                msg = ws.recv_text()
                if msg is None:
                    continue
                data = json.loads(msg)
                del msg
                mt = data.get("type")
                if mt == "ota_chunk":
                    cid = data.get("command_id", "")
                    fn = data.get("filename", "")
                    if fn not in ("main.py", "ws_client.py", "drivers.py"):
                        ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": False, "error": "invalid file"}))
                        continue
                    mode = "a" if data.get("append") else "w"
                    with open(fn + ".ota", mode) as out:
                        out.write(data.get("data", ""))
                    del data
                    gc.collect()
                    ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
                elif mt == "ota_commit":
                    cid = data.get("command_id", "")
                    files = data.get("files", [])
                    for fn in files:
                        if fn not in ("main.py", "ws_client.py", "drivers.py"):
                            continue
                        tmp = fn + ".ota"
                        if os.stat(tmp)[6] <= 0:
                            raise OSError("Empty OTA file: " + tmp)
                    for fn in files:
                        if fn not in ("main.py", "ws_client.py", "drivers.py"):
                            continue
                        tmp = fn + ".ota"
                        try:
                            os.remove(fn)
                        except OSError:
                            pass
                        os.rename(tmp, fn)
                    ws.send_text(json.dumps({"type": "ack", "command_id": cid, "ok": True}))
                    ws.close()
                    print("OTA-S1 committed; rebooting into new agent!")
                    time.sleep(0.5)
                    machine.reset()
                elif mt == "ping":
                    ws.send_text('{"type":"pong"}')
        except Exception as e:
            print("OTA-S1 error:", e)
            if led:
                led.off()
            if ws:
                ws.close()
            gc.collect()
            time.sleep(3)


if __name__ == "__main__":
    run()
