# MCUHive

> **Crowd source your automation.**
> Website: **[mcuhive.net](https://mcuhive.net)** · Source: **[github.com/Xy-Projects/MCUHive](https://github.com/Xy-Projects/MCUHive)**

A self-hosted central control suite for provisioning, mapping, monitoring, and automating fleets of Raspberry Pi and microcontroller devices — starting with **Raspberry Pi Pico W** and **Pico 2 W**.

See [ROADMAP.md](ROADMAP.md) for planned features, architecture decisions, known bugs, and release notes.

## Architecture

- **`server/`** — Single-binary Rust (`axum` + `tokio` + embedded WAL-mode `rusqlite` SQLite) hub serving REST APIs, real-time device WebSockets (`/ws/device`), live browser UI WebSockets (`/ws/ui`), a **20,076-part Hardware, Consumer Appliance, Industrial Process & Scientific Catalog** indexed across 29 open community sources (with trust tiers, electrical validation API, custom JSON catalog packs, and 31 interfacing circuit recipes), non-linear calibration curves, closed-loop automation & daily scheduled timers, cycle-complete & threshold alerts (Webhook / Discord / ntfy / SMTP), Audit Log, and the compiled web UI.
- **`web/`** — TypeScript (`React 19` + `Vite`) web control suite featuring custom floorplan & room-zone Device Maps with a collapsible inspector sidebar, dynamic Control Panels, 3-stage interactive **Visual Circuit Schematics** (with multi-pin intermediate modules, inline passives, and explicit **External Power Supply** tied-vs-isolated ground blocks), grouped multi-select Retrofit options (Control + Monitoring), Guided Hardware Setup Wizard, multi-device Trend Charts with CSV/JSON export, Visual Automation Rule Builder, Alerts & Audit views, and browser **WebSerial / UF2 Provisioning**.
- **`firmware/pico-micropython/`** — MicroPython base agent (`0.8.0-mpy`: `main.py`, `ws_client.py`, `drivers.py`) for Raspberry Pi Pico W (RP2040) and Pico 2 W (RP2350) with native drivers covering **2,521 catalog parts** (I2C, 1-Wire, Ultrasonic, AC-RMS, 50 Hz Servo, momentary `pulse_ms`, `pulse_counter`, `Modbus RTU`, `MAX31855`/`MAX31856` thermocouples, `MAX31865` RTD, `4–20 mA` NAMUR NE43, `RS-422` quadrature, and `SCPI/RS-232`), chunked over-Wi-Fi OTA updates, hardware watchdog (`machine.WDT`), crash diagnostics, and on-flash disconnected failsafes (`failsafe.json`).
- **`firmware/simulator/`** — Zero-dependency Python 3 virtual Pico fleet simulator (`sim_pico.py`) with coupled fan/temperature physics for testing without physical boards.
- **`scripts/`** — Reproducible multi-source hardware catalog builder (`build_catalog.py`), pin-first wiring intelligence (`pin_intelligence.py`), and automated electrical validation gate (`validate_catalog.py`).
- **`deploy/`** — Reference self-hosting templates for running MCUHive on an Ubuntu Linux server or Raspberry Pi behind Nginx HTTPS/WSS and `systemd`.

## Local Quickstart

### 1. Build the Web Frontend
```bash
cd web
npm install
npm run build
```
*(For live HMR frontend development, run `npm run dev` on port `5173` — API and WebSocket requests proxy automatically to port `8080`.)*

### 2. Run the MCUHive Rust Server
```bash
cd server
cargo run --release
```
The hub starts at **`http://localhost:8080`** and stores its SQLite database in `server/mcuhive.db` (override via `MCUHIVE_DB`, `MCUHIVE_ADDR`, `MCUHIVE_WEB_DIST`, and `MCUHIVE_SECRET_KEY`). On first visit, create your **Server Owner** account.

### 3. (Optional) Run the Multi-Site Virtual Pico Fleet Simulator
After creating your owner account, click **Load Multi-Site Demo Fleet** in the web UI (or pass owner credentials directly):
```bash
python firmware/simulator/sim_pico.py --username owner --password yourpassword
```

### 4. Provision a Real Raspberry Pi Pico W / Pico 2 W
1. Open your MCUHive hub in Chrome or Edge and click **Adopt Pico**.
2. Enter your device name, room, 2.4 GHz Wi-Fi credentials, and your hub's WebSocket URL (e.g., `ws://<your-lan-ip>:8080/ws/device` or `wss://hub.example.com/ws/device`).
3. Flash the official MicroPython `.uf2` (or patch a single zero-touch `.uf2`), then click **Connect Pico via WebSerial & Deploy** to push `config.json`, `ws_client.py`, `drivers.py`, and `main.py` over USB and reboot.
4. Power the Pico anywhere on Wi-Fi — it appears online on your site map automatically, and you can inspect live USB serial logs or push future firmware updates over Wi-Fi (OTA).

## Self-Hosting on Your Own Domain (HTTPS / WSS)

MCUHive compiles to a single Rust binary with embedded SQLite and static assets, making it easy to self-host on your own domain (`hub.yourdomain.com`), home server, Raspberry Pi, or cloud VPS behind any reverse proxy (Nginx, Caddy, Traefik) with WebSocket upgrade headers for `/ws/device` and `/ws/ui`.

All device traffic, accounts, and locally saved projects stay 100% on your own domain, while optional Community Hub syncing and crowdsourced submissions default to **`https://mcuhive.net`** (configurable via `MCUHIVE_COMMUNITY_HUB_URL`).

### Option A — Docker Compose (Fastest)
```bash
git clone https://github.com/Xy-Projects/MCUHive.git
cd MCUHive
docker compose up -d
```
Then reverse-proxy `https://hub.yourdomain.com` to `http://127.0.0.1:8080` (reference template in [`deploy/nginx-selfhost.conf`](deploy/nginx-selfhost.conf)).

### Option B — Ubuntu Automated Installer
```bash
git clone https://github.com/Xy-Projects/MCUHive.git
cd MCUHive
sudo HUB_DOMAIN="hub.yourdomain.com" CERTBOT_EMAIL="you@yourdomain.com" bash deploy/setup-ubuntu.sh
```

### Option C — Manual Linux Build
1. **Build the release binary and frontend:**
   ```bash
   cd web && npm ci && npm run build
   cd ../server && cargo build --release
   ```
2. **Run with persistent storage and a secret key:**
   ```bash
   export MCUHIVE_ADDR="127.0.0.1:8080"
   export MCUHIVE_DB="/var/lib/mcuhive/mcuhive.db"
   export MCUHIVE_WEB_DIST="/opt/mcuhive/web/dist"
   export MCUHIVE_SECRET_KEY="$(openssl rand -hex 32)"
   export MCUHIVE_COMMUNITY_HUB_URL="https://mcuhive.net"
   export MCUHIVE_COMMUNITY_ACCEPT_INTAKE="false"
   /opt/mcuhive/server/target/release/mcuhive-server
   ```
3. **Terminate TLS at your reverse proxy** (`https://hub.yourdomain.com`) and forward `/ws/device` and `/ws/ui` with `Upgrade` and `Connection: upgrade` headers (see [`deploy/nginx-selfhost.conf`](deploy/nginx-selfhost.conf) and [`deploy/mcuhive.service`](deploy/mcuhive.service)).

## Community Hardware Catalog Packs

MCUHive ships with **20,076 parts** aggregated from 29 open community libraries (KiCad, Fritzing, IODDfinder, MikroE Click, iFixit, Blakadder, OpenBeken, ESPHome, mbmap/evcc Modbus, PyMeasure, QCoDeS, pyLabLib, EPICS, Zephyr, Adafruit, SparkFun, Pimoroni, M5Stack, The Pi Hut, and more). Owners can also export/import validated JSON catalog packs (`GET /api/catalog/template`, `POST /api/catalog/validate`, `POST /api/catalog/custom/import`) to share verified pinouts, inline circuits, and retrofits with others.
