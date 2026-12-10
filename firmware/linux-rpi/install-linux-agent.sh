#!/usr/bin/env bash
# MCUHive Linux Raspberry Pi Agent systemd installer
set -euo pipefail

echo "Installing MCUHive Linux Raspberry Pi Agent..."
sudo mkdir -p /opt/mcuhive-agent /etc/mcuhive
sudo cp mcuhive_linux_agent.py /opt/mcuhive-agent/mcuhive_linux_agent.py
sudo cp config.json /etc/mcuhive/config.json
sudo chmod 600 /etc/mcuhive/config.json

sudo tee /etc/systemd/system/mcuhive-agent.service >/dev/null <<'EOF'
[Unit]
Description=MCUHive Linux Raspberry Pi Hardware Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/python3 /opt/mcuhive-agent/mcuhive_linux_agent.py --config /etc/mcuhive/config.json
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now mcuhive-agent
sudo systemctl status mcuhive-agent --no-pager
echo "Done! Your Linux Raspberry Pi is now streaming live telemetry to MCUHive."
