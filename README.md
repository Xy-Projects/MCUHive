# MCUHive

> Website: **[mcuhive.net](https://mcuhive.net)** · Source: **[github.com/Xy-Projects/MCUHive](https://github.com/Xy-Projects/MCUHive)**

A self-hosted central control suite for provisioning, mapping, monitoring, and automating fleets of Raspberry Pi and microcontroller devices — starting with **Raspberry Pi Pico W** and **Pico 2 W**.

See [ROADMAP.md](ROADMAP.md) for planned features, architecture decisions, known bugs, and fixes.

## Architecture

- **`server/`** — Single-binary Rust (`axum` + `tokio` + embedded WAL-mode `rusqlite` SQLite) hub serving REST APIs, real-time device WebSockets (`/ws/device`), live browser UI WebSockets (`/ws/ui`), the verified Hardware Catalog (24 built-in parts + custom JSON packs), non-linear calibration curves, closed-loop automation, alerts (Webhook / Discord / ntfy / SMTP), Audit Log, and the compiled web UI.
- **`web/`** — TypeScript (`React 19` + `Vite`) web control suite featuring custom floorplan & room-zone Device Maps, dynamic Control Panels, expandable Hardware & GPIO Pinout drawers, Guided Hardware Setup Wizard, multi-device Trend Charts with CSV/JSON export, Visual Automation Rule Builder, Alerts & Audit views, and browser **WebSerial / UF2 Provisioning**.
- **`firmware/pico-micropython/`** — MicroPython base agent (`main.py`, `ws_client.py`, `drivers.py`) for Raspberry Pi Pico W (RP2040) and Pico 2 W (RP2350) with hardware watchdog (`machine.WDT`), crash diagnostics, and on-flash disconnected failsafes (`failsafe.json`).
- **`firmware/simulator/`** — Zero-dependency Python 3 virtual Pico fleet simulator (`sim_pico.py`) with coupled fan/temperature physics for testing without physical boards.
- **`deploy/`** — Production Ubuntu bootstrap (`setup-ubuntu.sh`), Nginx + Certbot HTTPS/WSS virtual hosts, hardened `systemd` unit, and automated `deploy.sh` + GitHub Actions CI/CD.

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
2. Enter your device name, room, 2.4 GHz Wi-Fi credentials, and hub WebSocket URL (`ws://<lan-ip>:8080/ws/device` or `wss://xy.mcuhive.net/ws/device`).
3. Flash the official MicroPython `.uf2` (or patch a single zero-touch `.uf2`), then click **Connect Pico via WebSerial & Deploy** to push `config.json`, `ws_client.py`, `drivers.py`, and `main.py` over USB and reboot.
4. Power the Pico anywhere on Wi-Fi — it will appear online on your site map automatically.

## Automated Ubuntu Cloud Hosting (`mcuhive.net` + `xy.mcuhive.net`)

Both the public landing site (**`mcuhive.net`** from the separate private `Xy-Projects/MCUHive-Web` repo) and your personal MCUHive hub (**`xy.mcuhive.net`**) can run together on a single Ubuntu 22.04/24.04 cloud server behind **Nginx + Certbot (HTTPS/WSS) + systemd**:

1. **Point DNS A Records** for `mcuhive.net`, `www.mcuhive.net`, and `xy.mcuhive.net` to your Ubuntu server's public IP.
2. **Run the One-Time Bootstrap Script** on the Ubuntu machine:
   ```bash
   git clone https://github.com/Xy-Projects/MCUHive.git /tmp/mcuhive-boot
   sudo CERTBOT_EMAIL="you@example.com" bash /tmp/mcuhive-boot/deploy/setup-ubuntu.sh
   rm -rf /tmp/mcuhive-boot
   ```
3. **Enable Automatic GitHub Actions CI/CD Deploys**:
   - Generate a dedicated SSH deploy key (`ssh-keygen -t ed25519 -f mcuhive_deploy -N ""`) and append `mcuhive_deploy.pub` to `/home/mcuhive/.ssh/authorized_keys` on the Ubuntu server.
   - Add these GitHub Actions Secrets to **both** `Xy-Projects/MCUHive` and `Xy-Projects/MCUHive-Web`:
     - `DEPLOY_HOST` — your Ubuntu server IP or `mcuhive.net`
     - `DEPLOY_USER` — `mcuhive`
     - `DEPLOY_SSH_KEY` — contents of private key `mcuhive_deploy`
   - Every push to `main` on `MCUHive` automatically runs tests, builds, restarts `mcuhive.service`, and verifies `/api/health`.
   - Every push to `main` on `MCUHive-Web` automatically syncs `public/` straight to `/var/www/mcuhive-web`.
