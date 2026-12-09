# MCUHive MicroPython Agent (Pico W / Pico 2 W)

This directory contains the base MicroPython runtime agent deployed to Raspberry Pi Pico W (RP2040) and Pico 2 W (RP2350) boards.

## Automatic Deployment (Recommended)

Open the MCUHive web UI and click **Adopt New Pico**. The browser wizard will:
1. Help you flash the official MicroPython `.uf2` onto your Pico in `BOOTSEL` mode.
2. Push `config.json`, `ws_client.py`, and `main.py` directly into the Pico's flash over **WebSerial** (Chrome / Edge), then reboot the board so it connects to your MCUHive server automatically.

## Manual Deployment (`mpremote`)

```bash
cp config.example.json config.json
# Edit config.json with your Wi-Fi credentials, server_url, device_id, and token
mpremote fs cp ws_client.py :ws_client.py
mpremote fs cp main.py :main.py
mpremote fs cp config.json :config.json
mpremote reset
```
