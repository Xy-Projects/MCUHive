#!/usr/bin/env bash
# Automated build & zero-downtime restart script for MCUHive Hub (https://xy.mcuhive.net)
#
# Usage Mode 1 (on the Ubuntu server itself, or triggered by GitHub Actions over SSH):
#   /opt/mcuhive/deploy/deploy.sh
#
# Usage Mode 2 (trigger remote server deploy from your workstation):
#   DEPLOY_HOST=xy.mcuhive.net DEPLOY_USER=mcuhive ./deploy/deploy.sh

set -euo pipefail

SKIP_PULL=false
for arg in "$@"; do
  if [[ "$arg" == "--skip-pull" ]]; then
    SKIP_PULL=true
  fi
done

if [[ -n "${DEPLOY_HOST:-}" ]]; then
  DEPLOY_USER="${DEPLOY_USER:-mcuhive}"
  DEPLOY_PORT="${DEPLOY_PORT:-22}"
  echo "==> Triggering remote MCUHive deploy on ${DEPLOY_USER}@${DEPLOY_HOST}..."
  ssh -p "${DEPLOY_PORT}" "${DEPLOY_USER}@${DEPLOY_HOST}" "bash /opt/mcuhive/deploy/deploy.sh"
  exit 0
fi

[[ -f "$HOME/.cargo/env" ]] && source "$HOME/.cargo/env"
export PATH="$HOME/.cargo/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

cd "${APP_DIR}"

if [[ "${SKIP_PULL}" == "false" ]]; then
  echo "==> [1/4] Pulling latest MCUHive code from origin/main..."
  git fetch origin main
  git pull --ff-only origin main
fi

echo "==> [2/4] Building React web frontend..."
cd "${APP_DIR}/web"
npm ci --no-audit --no-fund
npm run build

echo "==> [3/4] Building Rust mcuhive-server (--release)..."
cd "${APP_DIR}/server"
cargo build --release

mkdir -p "${APP_DIR}/bin"
# Atomic replacement avoids 'Text file busy' while old server is running
cp "${APP_DIR}/server/target/release/mcuhive-server" "${APP_DIR}/bin/mcuhive-server.new"
chmod +x "${APP_DIR}/bin/mcuhive-server.new"
mv -f "${APP_DIR}/bin/mcuhive-server.new" "${APP_DIR}/bin/mcuhive-server"

echo "==> [4/4] Restarting mcuhive systemd service & verifying health..."
sudo -n systemctl restart mcuhive

for i in $(seq 1 15); do
  if HEALTH_JSON="$(curl -fsS http://127.0.0.1:8080/api/health 2>/dev/null)"; then
    echo "==> Healthy! ${HEALTH_JSON}"
    exit 0
  fi
  sleep 1
done

echo "ERROR: mcuhive-server failed health check after restart!"
sudo -n systemctl status mcuhive --no-pager || true
exit 1
