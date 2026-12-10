# MCUHive Roadmap

> **MCUHive** ([mcuhive.net](https://mcuhive.net)) is a self-hosted central web application for provisioning, mapping, monitoring, and automating fleets of Raspberry Pi and microcontroller devices — starting with Wi-Fi-enabled **Raspberry Pi Pico W** and **Pico 2 W** microcontrollers, and expanding to full Linux Raspberry Pis and tethered Picos over time.

---

## Vision & Core Workflow

1. **Multi-Site Workspaces**: Log in and switch seamlessly between separate physical locations (e.g., *"Home"*, *"John's House"*, *"Work"*), each with its own Wi-Fi credentials, server endpoint, spatial device map, and access permissions.
2. **Plug-and-Adopt Provisioning**: Select a site, plug an unconfigured Pico W / Pico 2 W into your computer, and let MCUHive deploy the base MicroPython agent pre-configured with that site's Wi-Fi, server URL, and site/device credentials.
3. **Deploy Anywhere**: Power the Pico anywhere at that site; it connects over Wi-Fi to the MCUHive hub, identifies its linked site, and reports live pin states and telemetry.
4. **Interactive Site Map**: View all connected devices for the active site on a simplified spatial map with live online/offline indicators, quick readbacks, and status badges.
5. **Purpose-Driven Control Panels**: Assign purposes and hardware modules to pins directly from the UI (e.g., *"Pins GP2, GP4, GP5 → Noctua NF-P12 12V PWM Fan + STEMMA Mini Relay; Pins GP6, GP7 → Adafruit MCP9808 I2C Temp Sensor"*). MCUHive automatically renders tailored controls (fan sliders, switches, gauges) plus an expandable hardware & GPIO pinout drawer.
6. **Recognized Hardware Catalog**: Select from a built-in library of real sensors, fan controllers, relay boards, and MOSFET drivers so MCUHive recommends valid GPIO pins, lists required secondary power/relay boards with buy links, guards against pin conflicts, and applies calibration/scaling factors (e.g., raw ADC → °F).
7. **Historical Trends**: Continuously collect and plot pin readbacks and control setpoints over time.
8. **Granular Access Control & Custom Themes**: Server owners manage users with per-site and per-device permissions (view, change setpoints, or modify/add hardware), and every user can customize Light/Dark/High-Contrast modes and accent color themes.

---

## Architecture Decision Log (ADRs)

| ID | Decision | Choice | Rationale |
|----|----------|--------|-----------|
| ADR-001 | Initial Target Hardware | **Raspberry Pi Pico W / Pico 2 W** (Wi-Fi) | Primary fleet goal; Linux Raspberry Pis and USB/Ethernet non-Wi-Fi Picos deferred to Phase 8 while sharing the same device protocol. |
| ADR-002 | Backend Server | **Rust (`axum` + `tokio` + `rusqlite` SQLite)** | Single lightweight binary suitable for running on a Raspberry Pi or home server, low RAM footprint, native async WebSockets, zero external DB setup via embedded WAL-mode SQLite. |
| ADR-003 | Web Frontend | **TypeScript (`React` + `Vite`)** | Instant page loads on desktop & mobile, first-class browser access to **WebSerial**, **WebUSB**, and **File System Access API** for flashing Picos directly from the browser. |
| ADR-004 | Pico Firmware Runtime | **MicroPython Base Image** | First-class support for both RP2040 (Pico W) and RP2350 (Pico 2 W), allows dynamic driver/config updates over Wi-Fi without recompiling firmware, and integrates cleanly with browser WebSerial provisioning. |
| ADR-005 | Device Transport Protocol | **JSON over WebSockets (`/ws/device`)** | Full-duplex real-time telemetry, immediate setpoint/command dispatch, human-inspectable payloads, and identical protocol across real Picos, virtual simulators, and future Linux Pi agents. |
| ADR-006 | Multi-Site & Access Control | **Site-Scoped Tenancy + Per-Device RBAC** | Every device belongs to a Site (carrying its own provisioning Wi-Fi/server IP config and validated in the `hello` handshake); server owners assign users to sites with granular `View`, `Control` (setpoints), and `Configure` (hardware/pins) permissions. |
| ADR-007 | UI Theming & Accessibility | **CSS Custom Property Theme Matrix** | Supports surface modes (**Dark**, **Light**, **High-Contrast Black/White**) combined with user-selectable accent themes (**Red**, **Orange**, **Yellow**, **Green**, **Blue**, **Purple**), persisted per user profile. |
| ADR-008 | Portable Device & Site Blueprints | **Versioned Secret-Free JSON Export/Import** | Device and site exports capture full hardware/pin/calibration configs, room layout, and map placement while omitting device tokens and plaintext Wi-Fi passwords so replacements and server migrations mint fresh credentials cleanly. |

---

## Planned Features & Milestones

### Phase 1 — Core Hub, Live Map UI, Hardware Mapping & Provisioning MVP *(Completed)*
- [x] Architecture & project layout finalized
- [x] **Rust Backend (`server/`)**
  - [x] SQLite persistence (`devices`, `components`, `telemetry`)
  - [x] WebSocket device gateway (`/ws/device`) with token auth, presence tracking, live pin state ingestion, and command/config push
  - [x] WebSocket browser broadcast hub (`/ws/ui`) for zero-refresh real-time UI updates
  - [x] REST API for devices, map positions, hardware components, recognized catalog, telemetry history, and provisioning bundles
  - [x] Built-in Recognized Hardware Catalog (23 entries across Cooling/Fans, Climate/CO2, Relays, MOSFET/PWM/Motors, Greenhouse/Power, and Security — with companion/secondary board dependencies like relay boards, power supplies, & level shifters, plus verified vendor purchase links)
  - [x] Pin conflict detection & board-aware GPIO capability validation (ADC GP26–GP28, valid Pico W / Pico 2 W GPIOs)
- [x] **Web Frontend (`web/`)**
  - [x] Interactive spatial **Device Map** with drag-and-drop node positioning, live status dots, hub links, and quick metric badges
  - [x] **Device Control Panel** dynamically rendering fan speed sliders, toggles, numeric setpoints, and live sensor readbacks
  - [x] **Expandable Hardware & Pin Drawer** listing active pin groups, hardware names (e.g., `Pins 2, 4, 5 — Noctua NF-P12 redux-1700 PWM`), required companion relay/power boards, and direct buy links alongside an interactive **40-pin Pico GPIO Pinout Diagram**
  - [x] **Guided Hardware Setup Wizard** with Recognized Hardware Catalog search, automatic conflict-free pin recommendations, wiring guidance, and unit/scale-factor configuration
  - [x] **Trends & History View** plotting pin readbacks and control setpoints over selectable time windows (`5m`, `15m`, `1h`, `6h`, `24h`, `7d`) with live streaming updates
  - [x] **Pico Provisioning Wizard** supporting MicroPython UF2 flashing guide (with File System Access API copy to `RPI-RP2` / `RP2350`) + live browser **WebSerial** deployment of `config.json`, `ws_client.py`, and `main.py` directly onto the Pico *(implemented — pending real physical Pico W / Pico 2 W flashing test)*
- [x] **Pico Firmware & Simulator (`firmware/`)**
  - [x] Base MicroPython Pico W / Pico 2 W agent (`main.py` + `ws_client.py`) supporting Wi-Fi reconnect, dynamic pin config sync, PWM/ADC/digital/tachometer I/O, and live telemetry reporting *(pending physical board verification)*
  - [x] Zero-dependency Python **Virtual Pico Simulator** (`sim_pico.py`) with interactive thermal/fan physics so the full system can be developed and demonstrated without physical hardware

### Phase 2 — Multi-Site Management, User Permissions & UI Themes *(Completed)*
- [x] **Multi-Site Architecture & Site Settings**
  - [x] Add `sites` persistence table (`id`, `name`, `description`, `default_wifi_ssid`, ChaCha20-Poly1305 encrypted `default_wifi_password_enc`, `server_ws_url`, `timezone`, `telemetry_interval_ms`, `created_at`) and bind every device to a `site_id` (with automatic migration for Phase 1 databases)
  - [x] Top-bar **Site Switcher** allowing logged-in users to switch between authorized sites (e.g., *"Home"*, *"John's House"*, *"Work"*) with per-site maps, device lists, and trend views
  - [x] **Site Settings Panel** for managing each site's name, Wi-Fi credentials, target server IP/URL, timezone, and default telemetry interval
  - [x] Site-aware **Pico Provisioning Wizard**: automatically populates Wi-Fi SSID/password, server endpoint, and `site_id` from the selected site's settings *(pending physical Pico flashing test)*
  - [x] Protocol & firmware update: include `site_id` in Pico `config.json` and `/ws/device` `hello` handshake; server verifies `(device_id, site_id, token)` and scopes telemetry & commands strictly to that site
- [x] **Authentication, User Management & Granular Permissions (RBAC)**
  - [x] First-run Server Owner setup & Login / Logout flow (Argon2id password hashing + `HttpOnly` session cookies & Bearer token support)
  - [x] **Owner Admin Panel** to create, edit, reset passwords, disable, and delete user accounts
  - [x] Per-site user membership management (grant/revoke access to specific sites)
  - [x] Granular per-device (and site-default) capability permissions:
    - [x] **View**: see device on map, read live pin states/sensors, and view historical trend charts
    - [x] **Change Setpoints (`Control`)**: move fan sliders, toggle relays, adjust PWM/setpoint outputs
    - [x] **Modify / Add Hardware (`Configure`)**: attach/edit/remove hardware components, remap GPIO pins, change calibration formulas, rename/move devices, and provision new Picos for the site
  - [x] Full backend authorization enforcement across REST endpoints and `/ws/ui` real-time broadcasts (users only receive updates for permitted sites & devices; UI hides/disables controls lacking permission)
- [x] **UI Themes & High-Contrast Accessibility**
  - [x] Per-user theme preference storage (synced to backend user profile + `localStorage` fallback)
  - [x] Surface mode switcher: **Dark Mode**, **Light Mode**, and **High-Contrast Mode** (**Black-on-White** & **White-on-Black**) with high-visibility borders and focus indicators
  - [x] Accent color presets: **Red**, **Orange**, **Yellow**, **Green**, **Blue**, and **Purple** applied cleanly across controls, topology map lines, active pin highlights, badges, and chart highlights

### Phase 3 — Config Export/Import, Replacement Flashing & Full Bus Drivers *(Core Completed)*
- [x] **Device Config Export & Import-on-Flash (Faulty Device Replacement)**
  - [x] Export any individual device's full configuration to a portable versioned JSON blueprint (`schema_version`, name, board type, room, map coordinates, notes, and all attached hardware components with GPIO pin bindings, calibration scale/offset, units, and default setpoints — stripping auth tokens)
  - [x] Import a device blueprint directly inside the **Adopt / Provision Pico Wizard** and provide a **Replace / Re-Flash Device** action in the Device Panel so flashing a replacement Pico mints a fresh token, binds to the target site's Wi-Fi & server URL, and automatically restores all pin/hardware settings on first connect
- [x] **Full Site Export & Import (Server Migration & Backup)**
  - [x] Export an entire site to a portable JSON archive containing site metadata (name, description, timezone, telemetry interval, Wi-Fi SSID) plus **all child device configs** (pins, hardware components, calibration formulas, rooms, map positions) without leaking secrets
  - [x] **Import Site** flow in Site Settings: upload a site export onto a new (or existing) MCUHive server, prompt the owner for the new server's WebSocket URL and Wi-Fi credentials, and create the site plus every child device with fresh device tokens
  - [x] Guided **"Re-Flash Devices" Queue** showing each imported/site Pico's live status (`Pending Flash` → `Flashed — Waiting for Wi-Fi` → `Online`) so users can plug in each board sequentially and deploy updated server/Wi-Fi settings while preserving all original hardware configurations
- [x] **Zero-Touch UF2 Patching & Local USB Detection**
  - [x] Server-side Microsoft UF2 config-sector generator & base `.uf2` patcher (`0x101FF000` RP2040 / `0x103FF000` RP2350) embedding site-specific Wi-Fi + Server URL + `site_id` + Token into a single `.uf2` *(implemented — pending real physical Pico W / Pico 2 W flash verification)*
  - [ ] Direct browser **WebUSB PICOBOOT** raw USB flashing *(deferred until physical Pico W / Pico 2 W hardware testing; File System Access API direct `RPI-RP2` copy + WebSerial 4-file deploy active now)*
  - [x] Server-local USB BOOTSEL auto-detection (`INFO_UF2.TXT` scanner across removable USB volumes on Windows, Linux, and macOS)
- [x] **OTA Updates & Hardware Bus Driver Suite on Pico**
  - [x] OTA MicroPython agent & driver self-update (`main.py`, `ws_client.py`, `drivers.py`) pushed over WebSockets from the server (`Tools & Backup` tab)
  - [x] Live **I2C Bus Scanner & Auto-Detection** (scans any SDA/SCL GPIO pair and automatically identifies matching catalog hardware like `0x4C` EMC2101, `0x76` BME280, `0x18` MCP9808, `0x44` SHT40, `0x62` SCD-40)
  - [x] Built-in MicroPython hardware drivers (`drivers.py`) for I2C (`EMC2101`, `MCP9808`, `BME280`, `SHT40`, `AHT20`, `INA219`, `Qwiic Relay`), 1-Wire (`DS18B20`), NeoPixel/WS2812B PIO, and tachometer RPM pulse counting *(pending physical board verification)*
  - [ ] SPI hardware driver bindings (for SPI sensors/displays)
  - [x] Interactive **Wiring / Pin-Test Mode** (drive HIGH, LOW, 500 ms PULSE, PWM %, or READ digital/ADC voltage on any GPIO pin live from the UI)

### Phase 4 — Rich Hardware Catalog, Per-Site Floorplans & Advanced Telemetry *(Completed)*
- [x] User-extensible Hardware Catalog (add/delete custom hardware definitions in SQLite, import/export shareable JSON hardware packs with companion boards & buy links)
- [x] Non-linear sensor calibration curves (Steinhart-Hart NTC thermistors including real Adafruit 10K NTC `ADA-372`, piecewise-linear lookup tables, polynomial expressions, plus live calibration preview tester)
- [x] Per-site custom floorplan image / SVG upload and editable room zones rendered on the Device Map (and preserved in Site Blueprint export/import)
- [x] Multi-device overlay charts (compare temperatures, duty cycles, or any metric across multiple Pis at a site on one interactive graph)
- [x] Telemetry rollup & retention engine (automatic downsampling of raw samples into `1m` / `5m` / `15m` / `1h` / `auto` aggregates, configurable retention & pruning, and one-click CSV/JSON telemetry export)
- [x] Device groups & bulk actions (create per-site groups like *"All Home Fans"* and send simultaneous Quiet / 50% / Max / Off or relay toggle commands across permitted devices)

### Phase 5 — Automation, Alerts & Autonomous Edge Safety *(Completed)*
- [x] Visual rule builder & closed-loop control (map sensor readbacks to piecewise-linear fan PWM curves like `20% @ 70°F → 100% @ 85°F` or hysteresis threshold triggers, including cross-device rules across different Pis at a site)
- [x] Safe disconnected fallback states stored locally on the Pico (`failsafe.json` synced via `sync_config`: `hold_last`, `fixed_setpoint` e.g. hold fan at 50%, or autonomous `local_thermostat` curve when Wi-Fi / server drops — *pending physical Pico W / Pico 2 W flash testing*)
- [x] Hardware watchdog timer (`machine.WDT` clamped safely to RP2040's 8300 ms limit) & crash/reboot telemetry diagnostics (`uptime_s`, `boot_count`, `reset_reason`, `free_mem_bytes`, auto-flagging `watchdog` resets)
- [x] Notifications & alerts (background offline grace-period monitor, high/low sensor threshold rules, watchdog reboot alerts, in-app live alert feed with Ack/Ack-All, and outbound **Webhook**, **Discord**, **ntfy**, and **Email SMTP** channels with encrypted secrets & live test button)
- [x] Event & audit log (persistent filterable history of user setpoint changes, bulk actions, hardware/safety edits, automation triggers, alerts, device connect/disconnect/reboots, and OTA updates)

### Phase 6 — Rebrand to MCUHive, Public Landing Site & Automated Ubuntu Cloud Deployment *(Completed)*
- [x] **Rebrand SpiderPi → MCUHive**
  - [x] Renamed all references across backend (`mcuhive-server`, `MCUHIVE_*` env vars, `mcuhive_session` cookie, `mcuhive.db` default path, `MCUHIVE_CFG1\0` UF2 flash header, `mcuhive_*` blueprint/pack exports), web frontend (new hexagonal **MCUHive** honeycomb emblem & favicon), MicroPython firmware (`0.6.0-mpy` + RFC-clean TLS `Host` header), simulator (`0.6.0-sim`), docs, and `MCUHive.code-workspace`
  - [x] Renamed GitHub repository (`Xy-Projects/SpiderPi` → `Xy-Projects/MCUHive`), set homepage to `https://mcuhive.net`, and updated git `origin` remote URL
- [x] **Separate Private Repo: `MCUHive-Web` (Public Landing Page for `mcuhive.net`)**
  - [x] Created private repository `Xy-Projects/MCUHive-Web` (`C:\Git\Xy-Projects\MCUHive-Web`) hosting the public landing page for **MCUHive**
  - [x] Explains the project's purpose, architecture (inline SVG diagram), interactive closed-loop fan curve preview, verified hardware catalog highlights, self-hosting quickstart, roadmap milestones, and prominent links to `https://github.com/Xy-Projects/MCUHive`
- [x] **Automated Deployment Scripts & Dual-Domain Ubuntu Cloud Hosting**
  - [x] One-time Ubuntu cloud bootstrap (`deploy/setup-ubuntu.sh`) + **Nginx + Certbot (Let's Encrypt HTTPS/WSS)** + hardened `systemd` unit (`deploy/mcuhive.service`) serving both:
    - `https://mcuhive.net` (and `www.mcuhive.net`) → public landing site (`/var/www/mcuhive-web`)
    - `https://xy.mcuhive.net` (including `wss://xy.mcuhive.net/ws/device` and `/ws/ui` with WebSocket upgrade headers & 3600s timeouts) → personal **MCUHive** hub
  - [x] Automated build & deploy scripts (`deploy/deploy.sh`) and **GitHub Actions SSH CI/CD** workflows (`.github/workflows/deploy.yml`) in both **MCUHive** and **MCUHive-Web** (with LF `.gitattributes` protection)

### Phase 7 — Catalog Quality, Trust Tiers, Automated Validation & Expanded Native Drivers *(Completed)*
- [x] **Storefront Noise Pruning & Canonical Chip Cross-Enrichment**
  - [x] Filter non-attachable storefront merchandise (RFID cards/tags/rings/blocking sleeves, USB hubs, cables, cases, watches, standalone dev boards/SBCs) out of `scripts/build_catalog.py` (153 noise items pruned)
  - [x] Add a 60+ chip **Canonical Chip Knowledge Table** in `scripts/pin_intelligence.py` to upgrade scraped vendor breakouts (Adafruit, Pimoroni, M5Stack, The Pi Hut) with exact I2C addresses, bus modes, units, and strap pins instead of generic guesses
  - [x] Fix unit/scale edge cases (`XGZP6897D`/`XGZP6899D` pressure sensors, `SparkFun Load Sensor Combinator`), fix KiCad v8/v9 `V_{OUT}`/`+V_{S}` LaTeX subscript parsing (eliminating 1,286 broken KiCad pin guides), and enforce 5V→3.3V safety notes on every 5V-only active signal module
- [x] **Transparent Verification Tiers, Form Factors & Driver Capability Metadata**
  - [x] Tag every built-in and custom catalog entry with `verification` (`verified` / `schematic` / `inferred`), `form_factor` (`breakout` / `module` / `bare_ic` / `passive`), and `driver_support` (`native` / `generic_io` / `wiring_only`)
  - [x] Trust-ranked catalog search (`verified` + `native` breakouts ranked first) with **`Ready for Pico`** and **`Hide Bare ICs`** filter toggles in `CatalogView` and `ComponentWizard`
  - [x] Clear inline silkscreen-check & bare-IC notices plus Owner local override/refinement of any built-in part's pinout
- [x] **Automated Electrical & Schema Validation Gate + Gold-Standard User Import Template**
  - [x] Build `scripts/validate_catalog.py` enforcing Pico GPIO bounds, ADC pin constraints, zero duplicate GPIOs, 5V→3.3V safety checks, unit sanity, 1:1 `pin_guide` coverage, and noise regression checks in CI (`.github/workflows/deploy.yml`)
  - [x] Server-side `POST /api/catalog/validate` electrical validator enforced on custom part creation & JSON pack imports, plus `GET /api/catalog/template` downloadable gold-standard catalog pack template with UI validation preview
- [x] **Expanded Native MicroPython Driver Suite (`0.7.0-mpy`) & Live I2C Wiring Probe**
  - [x] Add compact, watchdog-safe native drivers in `drivers.py` / `main.py` for `TMP102/TMP117/LM75`, `HTU21D/Si7021`, `MLX90614`, `VEML7700`, `TSL2591`, `TCS34725`, `INA260/INA3221`, `HMC5883L/QMC5883L`, `DS3231`, `MCP4725`, `PCA9685`, `DHT11/DHT22`, `HX711`, and `MAX6675`
  - [x] Add a generic watchdog-safe I2C address ACK probe for `wiring_only` I2C parts so users can still verify live wiring even before writing a custom driver
- [x] **Consumer Appliance Control Boards, Simple Appliance Retrofits & Timers / Cycle-Complete Alerts**
  - [x] Scrape & decode consumer appliance control boards from **Blakadder Device Templates** (`templates.blakadder.com/templates.json` + `_data/esp8266.yaml` / `esp32.yaml` — 1,704 boards) and **OpenBeken Consumer PCB & Teardown DB** (`OpenBekenIOT/webapp/devices.json` — 537 PCBs), surfacing internal relay/button/LED/power-monitor pinouts, Elektroda/Blakadder teardown links, and explicit **⚡ Mains Isolation** safety warnings
  - [x] Add 12 curated **Home Appliances & Retrofits** blueprints (Drip Coffee Maker Timer + Brew-Complete Current Monitor, Isolated `PC817` Optocoupler Pushbutton Tapper, Washer/Dryer Cycle-Done Monitor, Optical "Ready LED" Tap, Garage Door Relay + Reed Switch, 24VAC Furnace/Thermostat, Sprinkler Valve, Sump Pump, Crock-Pot, Space Heater, Kettle, Humidifier) plus 3 new appliance interfacing recipes
  - [x] Add **Scheduled Daily Timers** (`rule_type: "schedule"` with start/end time, weekday pills & site-timezone background runner) in Automation Rules and **Cycle-Complete Edge Alerts** (`condition_type: "cycle_complete"` — fires once when active brew/wash current drops back to idle) in Alert Rules

### Phase 8 — Multi-Platform Fleet, Transport Security & Deployment
- [ ] **Full Linux Raspberry Pi Agent** (Pi Zero 2 W, Pi 3 / 4 / 5) supporting GPIO (`gpiod`), I2C/SPI, CPU temp/load/disk metrics, and systemd service control
- [ ] **Non-Wi-Fi Pico / Pico 2 Bridge** (USB-serial tether to host/Pi hub or W5500 Ethernet HAT support)
- [ ] Personal API keys, TLS (`wss://` / `https://`), and per-device client certificate / mTLS support for remote sites over WAN/VPN
- [ ] Production packaging: multi-arch Docker image (`linux/amd64`, `linux/arm64`), `docker-compose.yml`, and Raspberry Pi `systemd` installer
- [ ] Responsive mobile-first PWA view for walking around each site while wiring Picos

---

## Known Bugs

> Track active bugs here. Move resolved items to **Fixes & Changelog** once verified.

| ID | Severity | Component | Description | Status | Reported |
|----|----------|-----------|-------------|--------|----------|
| — | — | — | *No open bugs recorded yet.* | — | — |

---

## In-Progress Fixes

> Track bug fixes currently being implemented or tested.

- *None currently in progress.*

---

## Fixes & Changelog

### v0.7.7 — 3-Stage Multi-Pin Schematic Engine with Real Ground/Rail Bridges & Isolated Target Wiring (2026-12-10)
- **Feature (`web/src/schematicModel.ts` + `VisualWiringDiagram.tsx`)**: Upgraded the visual wiring diagram to a generalizable 3-stage netlist schematic engine (`Raspberry Pi Pico W` → **Generalizable Multi-Pin Intermediate Module / IC Boxes** → **Target Appliance / Hardware**):
  - **Generalizable multi-pin boxes**: Intermediate ICs, optocouplers (`PC817`), transistors (`2N2222A`), MOSFETs (`IRLZ44N`), level shifters (`BSS138` / `74AHCT125`), relay boards (`HW-803` / `IoT Power Relay`), servos (`SG90`), current sensors (`ACS712` / `SCT-013`), optical LDRs, float/reed switches, and ultrasonic modules render as labeled multi-pin boxes (including 2-stage chains like `2N2222A` → `5V Relay`, Pin-1 orientation dots, and internal dashed red galvanic isolation barriers) placed directly between the Pico and the Target rather than floating at the bottom.
  - **Real two-terminal rail bridges**: Every shunt/decoupling capacitor (`100 nF`, `100 µF`, `10 µF`), lower voltage-divider resistor (`3.3 kΩ`, `10 kΩ`), and pull-up resistor (`4.7 kΩ`) renders as a genuine electrical capacitor/resistor symbol physically wired with solder junction dots between both nets (including auto-routed `AGND`/`GND`/`3V3` return traces back to the Pico pin).
  - **Wired isolated target connections & shared Pico trunks**: Red isolated wires (with inline appliance-side parts like `470 Ω` drawn right on the red trace) connect directly from each intermediate box's isolated right-side pins straight into the Target machine's terminals, while shared Pico pins (`GND` Pin 38, `AGND` Pin 33, `3V3`, `5V`) consolidate onto one clean shared vertical bus trunk.

### v0.7.6 — Inline-On-Wire Schematic Redesign & Responsive Full-Width Trend Charts (2026-12-10)
- **Fix (`BUG-012`)**: Fixed Trend plots (`web/src/components/MultiDeviceTrendChart.tsx` and `web/src/components/TrendChart.tsx`) rendering at half screen width with misaligned mouse-over crosshairs caused by a fixed SVG `viewBox` (`860×290` / `620×240`) letterboxing horizontally inside a `100%`-wide container. Both charts now measure their true pixel width dynamically via `ResizeObserver` (`1:1` viewBox), map hover pointers accurately through the inverse SVG screen transform (`getScreenCTM()`), display a clean edge-clamped hover timestamp pill, add intermediate time ticks on wide monitors, and include multi-axis metric names (e.g., `(X)`, `(Y)`, `(Z)`, `(Angle X)`) in legend pills.
- **Fix (`BUG-013`)**: Redesigned `web/src/components/VisualWiringDiagram.tsx` so inline components (`220 Ω`, `470 Ω`, `330 Ω`, `1 kΩ`, `2.2 kΩ / 3.3 kΩ` dividers, `100 nF` / `100 µF` shunt caps, `4.7 kΩ` pull-ups, `2N2222A` BJTs) render **directly on the exact wires** they belong to instead of a disconnected floating center column. Left-side Pico pins (e.g., `GP14` Pin 19) now route cleanly down an outer-left gutter and under the Pico PCB (never crossing the RP2040/Wi-Fi shield or pin labels), target contacts expand to full untruncated width (`860px` canvas) separated cleanly into **Pico-Side** vs. **Isolated Appliance-Side** sections across the `⚡ ISOLATION BARRIER` (with appliance-side inline parts like `470 Ω` shown on the external side), safety callouts lift into a clean banner, and reference pictograms (`PC817`, `2N2222A`, `SG90`, `SCT-013`, `ACS712`) sit in a dedicated bottom strip with zero wire crossings.

### v0.7.5 — Phase 7 Part 6: Universal Appliance Options (All 4,899 Boards), Visual Contact Wiring Maps, Collapsible Catalog & Sidebar, Public README Cleanup (2026-12-10)
- **Feature (Domain-Aware Multi-Select Options Across ALL 4,899 Appliances & Control Boards)**: Extended `web/src/applianceRetrofit.ts` and `ApplianceOptionGroups.tsx` beyond coffee makers to cover **all** curated blueprints, iFixit appliances, and decoded consumer control boards (`Blakadder`, `OpenBeken`, `ESPHome Devices`), with tailored option groups for **Sump Pumps / Water Level** (AC/Dry Relay + Float Switch / Ultrasonic Pit Depth / `SCT-013` / `ACS712`), **Garage Doors** (Dry-Contact Relay / Servo / Remote Opto + Magnetic Reed / Ultrasonic / LED Tap), **24VAC HVAC & Sprinklers** (Isolated 24VAC Relay / Servo / AC Relay + LED / Current Sensors), **Decoded Wi-Fi Smart PCBs** (Native Decoded PCB Map + Isolated Retrofit & Monitoring), and **General Consumer Appliances**.
- **Feature (Interactive Visual Pin & Contact Wiring Map)**: Added `web/src/components/VisualWiringDiagram.tsx` — a live vector SVG illustration of the 40-pin Raspberry Pi Pico W with glowing highlighted physical pins, inline intermediate circuits, dashed **⚡ Isolation Barriers**, PC817/SG90/SCT-013 contact pictograms, highlighted target board solder/terminal pads, and reference product/teardown photos across `ComponentWizard`, `CatalogView`, and `DevicePanel`.
- **Feature (Decluttered Collapsed-by-Default Catalog Cards & Collapsible Map Sidebar)**: Catalog search cards in `CatalogView.tsx` now start compact/collapsed by default (hiding options, visual wiring, and pin tables until expanded), and the main Device Map right-hand sidebar (`DevicePanel.tsx` / `App.tsx`) can now be collapsed to give full viewport width to the floorplan and reopened via a floating tab or by clicking any device node.
- **Docs**: Scrubbed personal hosting instructions (`xy.mcuhive.net`) from the public [README.md](README.md) in favor of generic self-hosting docs and introduced the tagline **"Crowd source your automation."**.

### v0.7.4 — Phase 7 Part 5: Direct PCB LED Tap (PC817) & Invasive Inline Current Monitor (ACS712) Options (2026-12-10)
- **Feature (4 Cycle Monitoring Options — Non-Invasive & Invasive)**: Expanded Group 2 (**Cycle Monitoring**) in `web/src/applianceRetrofit.ts`, `ComponentWizard.tsx`, and `CatalogView.tsx` to offer all 4 real-world sensing methods: **Option A (Optical Ready-LED LDR — non-invasive)**, **Option B (Direct PCB Status-LED Tap via 5 kV `PC817` + `470 Ω` + `100 nF` into digital GPIO pull-up with `scale=-1, offset=1` → `1=ON / 0=OFF`)**, **Option C (`SCT-013-030` AC Current Clamp — non-invasive split-cord)**, and **Option D (`ACS712-20A/30A` Inline Hall-Effect AC Current Sensor — invasive series with mandatory `2.2 kΩ + 3.3 kΩ` 5V→3.0V Pico ADC divider, `scale=16.67` in `adc_ac_rms`)**, plus 2 new interfacing recipes (`pcb_led_optocoupler_tap`, `acs712_inline_ac_current` — 19 total recipes).
- **Feature (Digital & ADC Channel 2 Support)**: Channel 2 Monitoring in `ComponentWizard.tsx` now automatically adapts its GPIO picker, conflict validation, and live `PinWiringGuide` role binding between ADC pins (`GP26–GP28`) for analog/current monitors and any free digital GPIO (`GP16`, etc.) for direct isolated PCB LED taps.

### v0.7.3 — Phase 7 Part 4: Grouped Multi-Select Appliance Configurator, Live Pin/Parts Sync & Multi-Channel Attach (2026-12-10)
- **Feature (Grouped, Non-Interfering Appliance Retrofit Configurator)**: Replaced the flat mutually exclusive retrofit switcher with a shared grouped configurator (`web/src/applianceRetrofit.ts`, `ApplianceOptionGroups.tsx`) split into **1. Start Button / Power Control** (`None`, `Option A: PC817 Button Tap`, `Option B: SG90 Servo Pusher`, `Option C: Enclosed AC Relay`) and **2. Cycle Monitoring ("Ready!" Alert)** (`None`, `Option A: Optical Ready-LED`, `Option B: SCT-013 Current Clamp`) so users can freely combine non-interfering control + monitoring options.
- **Feature (Live Pin Guide, Parts List & Inline BOM Sync + Multi-Channel Attach)**: Toggling any option in either **CatalogView** or **ComponentWizard** immediately updates the **Pin-by-Pin Wiring Guide** (showing only active selected pins & instructions), **Required Parts & Modules** (dynamically adding/removing `PC817`, `SG90`, `IoT Power Relay`, `GL5528 LDR`, `SCT-013` with buy links), **Inline Electronic Parts**, and **GPIO Pin Assignments**. Selections made in the Catalog carry seamlessly into the Wizard, and selecting both Start Control + Monitoring exposes a Channel 2 ADC pin card and saves **both channels** to the Pico in one click.

### v0.7.2 — Phase 7 Part 3: iFixit Appliances (Ninja, Keurig, Breville, Whirlpool), ESPHome Devices, Dual-Path Retrofits & Momentary Servo/Opto Tap Firmware (`0.7.2-mpy`) (2026-12-09)
- **Feature (13,992-Part 16-Source Catalog — 4,899 Home Appliances & Control Boards)**: Added **iFixit Consumer Appliance Teardown Catalog** (`2,195` household appliances via single-request `/api/2.0/categories` hierarchy + priority teardown guide & photo enrichment covering **Ninja, Keurig, Breville, Cuisinart, Mr. Coffee, DeLonghi, KitchenAid, Whirlpool, LG, Samsung, GE, Bosch, HVAC** — both brand-series umbrellas and specific models with real Control Panel / Power Module iFixit guide links) and **ESPHome Devices Community YAML Catalog** (`449` decoded smart-appliance/fan/kettle/heater/garage-door control boards), plus **2 new curated verified blueprints** (*Zero-Opening SG90 Micro-Servo Button Pusher* and *Digital Coffee Maker Dual-Path Retrofit*) and a 17th interfacing recipe (`servo_button_pusher`) — all passing `validate_catalog.py` with **0 errors / 0 warnings**.
- **Feature (Universal Dual-Path Appliance Retrofit Switcher)**: Added an in-wizard **Appliance Retrofit Path Switcher** in `ComponentWizard.tsx` allowing any appliance in the catalog to switch with one click between **Option A (5 kV Isolated `PC817` Tactile Button Tap w/ multimeter bench checklist)**, **Option B (Zero-Opening `SG90` Micro-Servo Pusher — works on tactile & capacitive touch panels)**, **Option C1 (`GL5528` Optical Ready-LED Sensor)**, **Option C2 (`SCT-013` AC Current Clamp)**, and **Option D (Enclosed AC Relay Cutoff)**.
- **Feature (Momentary Button-Tap `pulse_ms` & Native 50 Hz `servo_pusher` Firmware — `0.7.2-mpy`)**: Added `ComponentConfig.pulse_ms` end-to-end (server, SQLite, UI, simulator, and Pico MicroPython `0.7.2-mpy`) with hardware-timed local auto-release on the Pico, native 50 Hz `SG90/MG90S` angle-to-pulse mapping (`500–2400 µs`) with automatic return & silent coil relax (`duty_u16(0)`), reboot-safe non-replay protection (reboots never accidentally tap a coffee maker!), **Tap Button / Press Servo** UI cards in `DevicePanel.tsx`, and fixed one-shot daily timers in `automation.rs` so daily button-press schedules fire cleanly once every scheduled day.

### v0.7.1 — Phase 7 Part 2: Consumer Appliance Control Boards, Safe Retrofits, Daily Timers & Cycle-Complete Alerts (2026-12-09)
- **Feature (11,346-Part 14-Source Catalog — 2,253 Home Appliances & Control Boards)**: Added harvesters for **Blakadder Device Templates** (`1,704` decoded consumer switches, relays, plugs, fans, kettles, heaters, thermostats, air purifiers, valves, garage doors, and curtain modules) and **OpenBeken Consumer PCB Teardowns** (`537` PCBs with Elektroda teardown links), plus **12 curated verified Home Appliances & Retrofits blueprints** (Drip Coffee Maker Timer + Brew-Complete Monitor, `PC817` Optocoupler Button Tapper, Washer/Dryer Monitor, Optical Ready-LED Tap, Garage Door, 24VAC HVAC Thermostat, Sprinkler Valve, Sump Pump, Crock-Pot, Space Heater, Kettle, Humidifier) and **3 new appliance interfacing recipes** — all passing `validate_catalog.py` with **0 errors / 0 warnings** and explicit **⚡ Mains Isolation** guidance.
- **Feature (Scheduled Daily Timers)**: Added `rule_type: "schedule"` (`schedule_start`, `schedule_end`, `schedule_days`, SQLite migrations, site-timezone-aware 15 s background runner `spawn_schedule_runner`, and **Daily Timer** UI in `AutomationView.tsx`).
- **Feature (Cycle-Complete Edge Alerts)**: Added `condition_type: "cycle_complete"` (`active_threshold`, `min_active_s`, in-memory cycle tracker in `AppState`, and **Appliance Cycle Finished (Active → Idle)** UI in `AlertsAuditView.tsx`) so appliances fire one crisp alert when a real brew/wash cycle finishes without spamming while idle.

### v0.7.0 — Phase 7: Catalog Quality, Trust Tiers, Automated Validation & Expanded Native Drivers (2026-12-09)
- **Feature (Catalog Audit, Noise Pruning & KiCad Subscript Fix)**: Pruned 153 non-attachable storefront items (RFID cards/sleeves/rings, USB hubs, watches, standalone dev kits), added a 60+ chip **Canonical Chip Knowledge Table** in `scripts/pin_intelligence.py`, fixed KiCad v8/v9 `V_{OUT}`/`+V_{S}` LaTeX subscript parsing (resolving 1,286 broken KiCad pin guides down to **0 warnings / 0 errors** across all 9,093 parts), fixed remaining non-temp `°F` edge cases, and enforced 5V→3.3V safety guidance.
- **Feature (Trust Tiers, Form Factors & Validation APIs)**: Added `verification` (`verified` / `schematic` / `inferred`), `form_factor` (`breakout` / `module` / `bare_ic` / `passive`), and `driver_support` (`native` / `generic_io` / `wiring_only`) across backend & UI, trust-first search ranking, `Ready for Pico` & `Hide Bare ICs` filters, local pinout override of built-in parts, `scripts/validate_catalog.py` CI gate, `POST /api/catalog/validate` live pre-import electrical validator, and `GET /api/catalog/template` gold-standard JSON pack template.
- **Feature (Expanded Native MicroPython Driver Suite — `0.7.0-mpy`)**: Added compact watchdog-safe drivers in `drivers.py`/`main.py` for `TMP102/TMP117/LM75`, `HTU21D/Si7021`, `MLX90614`, `VEML7700`, `TSL2591`, `TCS34725`, `INA260/INA3221`, `HMC5883L/QMC5883L`, `DS3231`, `MCP4725`, `PCA9685`, `DHT11/DHT22`, `HX711`, and `MAX6675` (**413** native-driver catalog parts) plus a live `probe_i2c_wiring()` ACK detector for `wiring_only` I2C parts.

### v0.6.7 — Watchdog-Safe Boot & TLS Handshake Hardening (2026-12-09)
- **Fix (`BUG-011`)**: Fixed RP2040 hardware watchdog boot loop during `Hub: connecting to wss://...` (`reset=watchdog` at ~8.1 s when DNS/mbedTLS stalled on weak Wi-Fi) by deferring `machine.WDT` arming until after initial Wi-Fi + Hub connection (with offline failsafe fallback), lowering `WebSocketClient.connect()` timeout from `8.0 s` to `4.0 s`, caching DNS lookups across reconnects, disabling CYW43439 Wi-Fi power-saving (`PM_NONE`), freeing boot dicts (`gc.collect()`) before TLS, wrapping reconnect handshakes in a bounded `Timer` WDT guard, and printing `DNS/TCP/TLS` handshake timings.

### v0.6.6 — Live Over-Wi-Fi Polling Rate Control (`200 ms`–`60 s`) (2026-12-09)
- **Feature (End-to-End Live Polling Rate Sync — `0.6.6-mpy`)**: Added per-device `telemetry_interval_ms` persistence (`devices.telemetry_interval_ms`), `SyncConfig.telemetry_interval_ms` live WebSocket push (resolving `device.telemetry_interval_ms` → fastest component `poll_interval_ms` → `site.telemetry_interval_ms`, clamped `200..=60000 ms`), and `DeviceBlueprint` export/import preservation across `provision.rs` and `transfer.rs`.
- **Feature (MicroPython Seamless Live Rate Switching)**: Updated `firmware/pico-micropython/main.py` (`0.6.6-mpy`), `ws_client.py` (`60 ms` poll wakeups), and `sim_pico.py` (`0.6.6-sim`) to apply live `telemetry_interval_ms` updates immediately without re-flashing, persist them in `failsafe.json`, and preserve active I2C buses & gyroscope angle integrators when hardware wiring hasn't changed.
- **Feature (1-Click UI Polling Rate Controls)**: Added a compact **Live Polling Rate** bar (`250ms` / `500ms` / `1s` / `2s` / `5s` / `10s` / `Auto` + custom ms) to `DevicePanel.tsx`, per-component **Telemetry Poll Interval (ms)** controls in `ComponentWizard.tsx`, and lowered the Site Settings floor to `200 ms` in `SiteSettingsModal.tsx`.

### v0.6.5 — Watchdog-Safe Fast I2C Probing (2026-12-09)
- **Fix (`BUG-010`)**: Fixed WebSerial re-flashing (`ProvisionModal.tsx`) dropping the USB serial connection at ~82% of `main.py` (~8 s) when re-flashing a Pico whose RP2040 hardware watchdog was already armed by acquiring `_w = machine.WDT(timeout=8300)` in Raw REPL and calling `_w.feed()` on every chunk and right before soft-reboot.
- **Fix (`BUG-009`)**: Fixed RP2040 hardware watchdog reboot loop when an attached I2C sensor (e.g. `L3G4200D`) isn't yet responding on the bus (`scan=[]`) by lowering `SoftI2C` timeout from `50 ms` to `5 ms`, probing only each chip's 2–4 candidate addresses (`_probe_addrs`, `< 20 ms` worst-case) instead of scanning all 112 addresses, throttling missing-sensor re-probes to 5 seconds, skipping `tick_fast()` until initialized, and feeding `wdt` after every sensor read.

### v0.6.4 — Multi-Axis IMU / L3G4200D Native I2C Drivers, Multi-Channel Telemetry & Side-Panel Scroll Fix (2026-12-09)
- **Feature (Native MicroPython I2C Sensor Driver Suite `0.6.4-mpy`)**: Expanded `firmware/pico-micropython/drivers.py` and `main.py` to match I2C sensors across **all 9,270 catalog parts** by chip family and added native zero-dependency drivers for **L3G4200D / L3GD20 / L3GD20H** (3-axis angular rate in `°/s` with auto-increment `0xA8`, startup zero-bias calibration, continuous ~7 Hz 3-axis angle integration in `°`, and one-click **Zero Angles** reset), **MPU-6050/6500/9250**, **ADXL345**, **LIS3DH**, **BH1750**, **SHT30/31**, and **ADS1115/1015**.
- **Feature (Multi-Axis / Multi-Channel Telemetry & UI Grid)**: Added `channels: Vec<ChannelReading>` to `ComponentState`, `ComponentTelemetryReading`, SQLite telemetry persistence (plotting individual axes on Trends), and a 3-column `.channel-grid` readout in `DevicePanel.tsx`.
- **Fix (`BUG-007`)**: Fixed `scripts/pin_intelligence.py` `_pick_unit()` assigning `°F` (`scale: 1.8, offset: 32`) to gyroscopes/IMUs whose descriptions mentioned operating temperature (now category-first: `L3G4200D` defaults to `°/s`, `scale: 1.0, offset: 0.0`).
- **Fix (`BUG-008`)**: Fixed right-hand Hardware Side Panel (`.side-panel` / `.panel-body` / `.drawer-box`) and `.modal-body` vertical overflow/clipping in `web/src/styles/app.css` by enforcing `min-height: 0`, `height: 100dvh`, and `flex-shrink: 0` on scrollable children.

### v0.6.3 — Bulletproof Low-RAM 2 KB Chunked OTA, Stage-1 0.6.0 Bridge & Live Firmware Version UI (2026-12-09)
- **Fix (`BUG-006`)**: Fixed Pico W OTA updates silently failing on RP2040 due to ~56 KB monolithic JSON `ota_update` frames overflowing MicroPython RAM (`MemoryError`), replaced hardcoded `0.6.0-mpy` version text in `DevicePanel.tsx` / `ProvisionModal.tsx` with live `GET /api/firmware/info` (`0.6.3-mpy`), and added inline OTA status/error feedback directly inside the OTA card.
- **Feature (2 KB Chunked OTA + Automatic Stage-1 Bridge)**: Added `ota_chunk` + `ota_commit` WebSocket streaming (`server/src/routes/hw_tools.rs`, `firmware/pico-micropython/main.py` `0.6.3-mpy`), pre-allocated zero-copy WebSocket frame decoding in `ws_client.py`, and a tiny 2.2 KB anti-brick `ota_stage1.py` bridge so existing `<= 0.6.2-mpy` Picos upgrade smoothly over Wi-Fi without needing USB re-flashing.

### v0.6.2 — 9,270-Part 12-Source Catalog, Pin-by-Pin Wiring Intelligence Engine & Ultrasonic Drivers (2026-12-09)
- **Feature (Pin-by-Pin Electronics Wiring Intelligence Engine)**: Built `scripts/pin_intelligence.py` + `ModulePinGuide` (`pin_guide` across backend, catalog index, and interactive `PinWiringGuide.tsx` table in `ComponentWizard`, `CatalogView`, and `DevicePanel`) that analyzes actual scraped module/IC pinouts FIRST before keyword heuristics — correctly mapping dual-mode I2C/SPI breakouts like **L3G4200D** (`VCC → Pico 3V3 Pin 36`, `GND → Pin 38`, `SDA/SCL → live GP4/GP5`, **`CS → Tie to 3V3 for I2C mode`**, **`SDO → Tie to GND (0x68) or 3V3 (0x69)`**, `INT1/INT2 → Optional`), external power/motor/relay contacts (`VMOT`, `COM/NO/NC`, `OUT1/OUT2`, `T+/T-`), and `NC`/`RSVD` pins across **9,097+ catalog parts** with live physical 40-pin Pico header tracking.
- **Feature (9,270-Part 12-Source Catalog Expansion)**: Added harvesters for **RadioShackCorp** legacy GitHub repos (17 modules + curated **RadioShack Ultrasonic Range Sensor `276-0342` / date code `02A14`**, Parallax `PING)))`, and Seeed `Grove Ultrasonic`), vendor Fritzing `.fzp`/`.fzpz`/`.fzbz` libraries (**SparkFun**, **Seeed Studio**, **DFRobot**, **Waveshare**, **Johnny-Five**), and official public JSON feeds for **Pimoroni (1,225)**, **M5Stack (531)**, and **The Pi Hut (1,502)** — bringing total coverage to **9,270 parts** (`1,247` inline passives, `461` verified I2C-addressed parts) in a 1.45 MB embedded gzipped index.
- **Feature (Bidirectional 5V Single-Wire Recipe & Native Ultrasonic Firmware `0.6.2-mpy`)**: Added the 13th interfacing circuit recipe (**5V Bidirectional Single-Wire Sensor ↔ 3.3V Pico via BSS138 Level Shifter**) and native `ultrasonic_1pin` (3-pin `SIG`: RadioShack `276-0342` / `02A14`, Parallax `PING)))`, Grove) and `ultrasonic_echo` (4-pin `TRIG`/`ECHO`: `HC-SR04`) `machine.time_pulse_us()` drivers in `firmware/pico-micropython/main.py` and `sim_pico.py`.

### v0.6.1 — Expanded 5,786-Part Hardware Catalog, Interfacing Circuit Recipes & Inline Components (2026-12-09)
- **Feature (5,786-Part 7-Source Hardware Catalog)**: Added reproducible catalog harvester (`scripts/build_catalog.py`) generating a 429 KB embedded gzipped index (`server/data/catalog_index.json.gz`) combining **149 Curated flagship, standard passive & commodity maker modules** (E12/E24 resistors, ceramic & electrolytic capacitors, diodes, MOSFETs, BJTs, optocouplers, level shifters, regulators, plus **34 white-label / commodity boards** with pre-filled intermediate interfacing circuits including **YHDC SCT-013-000/030/050/100** AC current transformers, **HW-803 / JQC-3F(T73)** & **SRD-05VDC** 1/2/4/8-ch relay boards, **HC-SR04**, **ACS712**, **ZMPT101B**, **PZEM-004T**, **L298N**, **BTS7960**, **HX711**, **MAX6675**, **MQ-2/4/7/135**, **DHT22/11**, **HC-SR501**, **RCWL-0516**, and **MFRC522**), **2,925 official KiCad** sensor/driver/ADC/DAC/relay/FET/BJT/regulator ICs (with PDF datasheets & parsed pinouts), **1,484 Adafruit** modules/sensors, **710 Fritzing** community maker parts (`fritzing/fritzing-parts`), **307 ESPHome** supported hardware components (`esphome/esphome-docs`), and **211 SparkFun** parts — enriched with **233 verified I2C hex address mappings** (`adafruit/I2C_Addresses`) and **1,080 inline/passive parts**.
- **Feature (Interfacing Circuit Recipe Engine & Inline Electronic Components)**: Added `inline_components` (`InlineComponent`) to `DeviceComponent`, SQLite persistence (`inline_components_json`), Blueprint exports/imports, and a 12-recipe **Pico 3.3V Interfacing Circuit Engine** (`GET /api/catalog/recipes` + categorized selector with ASCII schematics in `ComponentWizard.tsx`) that auto-populates real intermediate resistors, capacitors, diodes, NPN BJTs, MOSFETs, and level shifters from the catalog for AC CT clamps (`SCT-013`), 5V optocoupled relay modules (`HW-803 / JQC-3F`), bare relay coils, 5V→3.3V sensor dividers, 12V MOSFET loads, I2C/1-Wire pull-ups, NTC dividers, and NeoPixel strips, alongside visual pin-to-inline wiring badges in `DevicePanel.tsx`.
- **Feature (`adc_ac_rms` AC RMS Firmware Sampling — `0.6.1-mpy`)**: Added true AC RMS ADC sampling mode (`adc_ac_rms`, 240 samples across ~3 full 60 Hz cycles with dynamic 1.65V mid-rail DC subtraction and 6 mV noise floor) to `firmware/pico-micropython/main.py` and `sim_pico.py`, allowing mid-rail-biased CT clamps (`SCT-013`) and AC voltage transformers (`ZMPT101B`) to read live `V_rms` / Amps directly on Pico `GP26–GP28`.
- **Feature (Server-Side Catalog Search & Pagination)**: Upgraded `GET /api/catalog` with tokenized full-text search, category/source/inline-passive facets, pagination (`limit`/`offset`), `GET /api/catalog/item/{id}`, `GET /api/catalog/lookup`, and the new `CatalogView.tsx` browser.

### v0.6.0 — Phase 6: Rebrand to MCUHive, Private MCUHive-Web Site & Ubuntu Cloud CI/CD (2026-12-09)
- **Fix (`BUG-004`)**: Fixed browser WebSerial Pico provisioning (`web/src/components/ProvisionModal.tsx`) hanging indefinitely while writing `main.py` (25.8 KB) on real Raspberry Pi Pico hardware by continuously draining `port.readable`, enforcing MicroPython Raw REPL `OK\x04\x04>` handshakes with timeouts, streaming files in 1,536-byte verified chunks (`os.stat` size check + live % progress), and recovering cleanly from interrupted Raw REPL sessions.
- **Fix (`BUG-005`)**: Fixed MicroPython `wss://` TLS WebSocket client (`firmware/pico-micropython/ws_client.py`) to use stream `.write()`/`.read()`/`.readline()` + `select.poll()` + pre-handshake `gc.collect()` + HTTP `301`/`302` `ws://` → `wss://` redirect following instead of raw `.send()`/`.recv()`/`.settimeout()`, added detailed CYW43439 Wi-Fi status logging (`NO_AP_FOUND` with 2.4 GHz case-mismatch scan hints, `WRONG_PASSWORD`, `CONNECT_FAIL`) + 2.5 s startup USB/REPL grace window in `main.py`, and added a **Live Pico USB Serial Logs** monitor directly inside `ProvisionModal.tsx` (auto-attached after flashing + standalone connect/soft-reboot).
- **Rebrand**: Renamed the project from *SpiderPi* to **MCUHive** across the entire stack (`mcuhive-server`, `MCUHIVE_*` env vars, `mcuhive_session`, `MCUHIVE_CFG1\0` UF2 header, `mcuhive_*` exports, hexagonal honeycomb emblem/favicon, MicroPython `0.6.0-mpy`, simulator `0.6.0-sim`, docs, and `MCUHive.code-workspace`) and renamed the GitHub repository to `https://github.com/Xy-Projects/MCUHive`.
- **Feature (`MCUHive-Web`)**: Created separate private repository `Xy-Projects/MCUHive-Web` containing the zero-dependency public landing site for **`https://mcuhive.net`** (interactive closed-loop curve preview, system architecture diagram, capabilities, self-hosting quickstart, roadmap timeline, light/dark toggle, and direct GitHub links).
- **Feature (Ubuntu Deployment & CI/CD)**: Added `deploy/setup-ubuntu.sh`, hardened `deploy/mcuhive.service`, dual-domain Nginx vhosts (`mcuhive.net` + `xy.mcuhive.net` with WebSocket upgrade & Certbot HTTPS), atomic `deploy/deploy.sh` scripts, and `.github/workflows/deploy.yml` SSH CI/CD workflows in both repositories.
- **Improvement**: Fixed MicroPython `ws_client.py` WebSocket handshake `Host` header to omit default `:443`/`:80` ports for strict RFC compliance behind Nginx TLS proxies (`wss://xy.mcuhive.net/ws/device`).

### v0.5.0 — Phase 5: Automation, Alerts, Edge Failsafes, Watchdog & Audit Log (2026-12-09)
- **Feature**: Added **Closed-Loop Automation & Visual Rule Builder** (`server/src/automation.rs`, `server/src/routes/automation.rs`, `AutomationView.tsx`) supporting piecewise-linear response curves (e.g., `20% @ 70°F → 100% @ 85°F`) and hysteresis threshold rules with live SVG curve previews, cooldowns, min-delta anti-chatter, and **cross-device** execution across any Pis at a site.
- **Feature**: Added **Autonomous Disconnected Edge Failsafes & Hardware Watchdog** (`PATCH /api/devices/{id}/safety`, `firmware/pico-micropython/main.py` `0.5.0-mpy`, `sim_pico.py` `0.5.0-sim`), syncing per-actuator fallback policies (`hold_last`, `fixed_setpoint`, `local_thermostat`) and RP2040-safe `machine.WDT` settings (`1000..=8300 ms`) to Pico flash (`failsafe.json`) while reporting live `uptime_s`, `boot_count`, `reset_reason`, and `free_mem_bytes`.
- **Feature**: Added **Alerts & Multi-Provider Notifications** (`server/src/alerts.rs`, `server/src/routes/alerts.rs`, `AlertsAuditView.tsx`) with a background offline-grace monitor, `sensor_high`/`sensor_low`/`device_offline`/`watchdog_reboot` rules, real-time `/ws/ui` alert badges, Acknowledge / Ack-All controls, and outbound **Webhook**, **Discord**, **ntfy**, and **Email (SMTP)** channels with encrypted secrets and one-click delivery testing.
- **Feature**: Added **Event & Audit Log** (`audit_logs` table, `GET /api/sites/{id}/audit`) automatically capturing user setpoint/bulk commands, hardware & safety edits, automation triggers, alerts, device connects/disconnects/reboots, and OTA pushes with category filters and real-time streaming.

### v0.4.0 — Phase 4: Extensible Catalog, Non-Linear Calibration, Floorplans & Advanced Telemetry (2026-12-09)
- **Feature**: Added **User-Extensible Hardware Catalog** (`custom_catalog` SQLite table, `POST /api/catalog/custom`, `DELETE /api/catalog/custom/{id}`, and JSON pack export/import via `GET /api/catalog/custom/export` and `POST /api/catalog/custom/import`), plus added real **Adafruit 10K NTC Thermistor (ADA-372)** to the built-in catalog (now 24 verified parts).
- **Feature**: Added **Non-Linear Sensor Calibration Engine** (`server/src/calibration.rs`) supporting **Linear**, **Polynomial**, **Lookup Table** (piecewise-linear interpolation), and **Steinhart-Hart** (3-coefficient NTC thermistor divider) curves with live preview (`POST /api/calibration/preview`) inside the Component Setup Wizard and real-time conversion on `/ws/device` telemetry.
- **Feature**: Added **Per-Site Custom Floorplan & Room Zones** (`PATCH /api/sites/{id}/floorplan`, `FloorplanEditorModal`), supporting PNG/JPG/WebP/SVG uploads, editable color-coded room zone overlays on the Device Map, and full preservation inside **Site Blueprint Export & Import**.
- **Feature**: Added **Multi-Device Overlay Telemetry Charts** (`GET /api/sites/{id}/telemetry`, `MultiDeviceTrendChart`) with per-series toggles, metric filtering, and **Rollup Aggregation** (`raw`, `1m`, `5m`, `15m`, `1h`, `auto`), alongside **CSV / JSON Telemetry Export** (`GET /api/telemetry/{id}/export`) and owner-managed **Retention Policy & Pruning** (`GET/POST /api/admin/telemetry/retention`).
- **Feature**: Added **Device Groups & Live Bulk Actions** (`device_groups` table, `GET/POST /api/sites/{id}/groups`, `DELETE /api/groups/{id}`, `POST /api/groups/{id}/action`, `DeviceGroupsModal`, and quick-action groups dock on the Device Map) enforcing per-device `can_control` RBAC across simultaneous WebSocket fan/relay commands.

### v0.3.0 — Phase 3: Export/Import, Replacement Flashing, UF2 Patcher & Hardware Tools (2026-12-09)
- **Feature**: Added secret-free **Device Blueprint Export** (`GET /api/devices/{id}/export`), **Import Blueprint on Flash**, and **Replace / Re-Flash Existing Device** (token rotation preserving all pins, hardware configs, and telemetry history).
- **Feature**: Added full **Site Export & Import** (`GET /api/sites/{id}/export`, `POST /api/sites/import`) for server migrations and backups, complete with a guided **Re-Flash Devices Queue** showing live `Pending Flash` → `Flashed` → `Online` status.
- **Feature**: Added server-side Microsoft UF2 config-sector builder & base `.uf2` patcher (`server/src/uf2.rs`), host BOOTSEL USB drive detection (`GET /api/provision/local-usb`), MicroPython `drivers.py` (I2C, 1-Wire DS18B20, NeoPixel, Pin Test), live **I2C Bus Scanner** with catalog auto-detection, **Interactive Pin-Test Mode**, and **One-Click OTA Push** over WebSocket (`Tools & Backup` tab).
- **Fix (`BUG-003`)**: Fixed Windows local USB BOOTSEL drive scanner (`GET /api/provision/local-usb`) timing out when offline mapped network drives exist by querying only `DRIVE_REMOVABLE` volumes via Win32 `GetLogicalDrives` + `GetDriveTypeW` (~15 ms scan time).

### v0.2.0 — Phase 2: Multi-Site, User RBAC & Themes (2026-12-09)
- **Feature**: Added multi-site architecture (`sites` table, automatic Phase 1 DB migration, top-bar **Site Switcher**, and **Site Settings** panel with ChaCha20-Poly1305 encrypted Wi-Fi passwords and per-site server WebSocket URLs).
- **Feature**: Added site-aware Pico provisioning (auto-populates site Wi-Fi/server settings and embeds `site_id` in `config.json`) and strict `(device_id, site_id, token)` validation on `/ws/device` handshakes.
- **Feature**: Added Server Owner bootstrap, Argon2id user authentication (`HttpOnly` sessions + Bearer tokens), **Users & Permissions Admin Panel**, per-site access grants, and granular per-device `View` / `Change Setpoints` / `Modify & Add Hardware` RBAC enforced on both REST APIs and `/ws/ui` live streams.
- **Feature**: Added per-user persisted UI themes supporting **Dark**, **Light**, **High-Contrast Black (White-on-Black)**, and **High-Contrast White (Black-on-White)** surface modes plus **Red**, **Orange**, **Yellow**, **Green**, **Blue**, and **Purple** accent palettes.
- **Fix (`BUG-002`)**: Fixed `/ws/device` handshake rejection race where `send_task.abort()` could terminate the WebSocket writer before flushing the `Error` JSON frame (now drops `out_tx` and awaits graceful flush with a 500 ms timeout).

### v0.1.1 — Real Hardware Catalog, Companion Boards & Purchase Links (2026-12-09)
- **Catalog Upgrade**: Removed all placeholder/fictional part IDs and expanded `server/src/catalog.rs` to 23 entries (22 real, verified parts + 1 custom ADC option: Noctua NF-P12 12V & NF-A12x25 5V PWM fans, Adafruit EMC2101 I2C fan controller, Adafruit MOSFET Driver, BME280, MCP9808, SHT40, AHT20, SCD-40 CO2, TMP36, Waterproof DS18B20, Digital Loggers IoT Power Relay, Adafruit STEMMA Mini Relay, Waveshare Pico-Relay-B 8-CH HAT, SparkFun Qwiic Single Relay, NeoPixel WS2812B, DRV8833 motor driver, STEMMA Soil Moisture, INA219 current/voltage sensor, AM312 PIR, and magnetic reed switch).
- **Secondary / Companion Hardware**: Added structured `companion_hardware` metadata (required vs optional relay boards, MOSFET drivers, external 12V/5V supplies, 74AHCT125 level shifters, and 4.7 kΩ pull-up resistors) with explicit wiring instructions to both Pico pins and external power.
- **Purchase Links**: Added verified vendor buy links (Adafruit, Noctua, SparkFun, Waveshare) for every main part and companion board across the Catalog page, Hardware Setup Wizard, and Device Panel pin drawer.

### v0.1.0 — Phase 1 MVP (2026-12-09)
- **Feature**: Created `ROADMAP.md` and established full-stack SpiderPi architecture (Rust Axum + SQLite server, React + TypeScript UI, MicroPython Pico W / Pico 2 W firmware, and Python Virtual Pico Simulator).
- **Feature**: Implemented `/ws/device` and `/ws/ui` real-time WebSocket hubs, SQLite persistence + telemetry time-series queries, Recognized Hardware Catalog with pin recommendations & linear calibration, pin conflict detection, and browser WebSerial Pico provisioning.
- **Fix (`BUG-001`)**: Fixed `serde_json` internally tagged enum deserialization error on `/ws/device` telemetry frames (`invalid type: string "2", expected u8`) by typing `pin_states` map keys as `String` across `server/src/{models,protocol,state,routes/ws}.rs` to match JSON object keys natively.
