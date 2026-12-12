#!/usr/bin/env bash
# One-time Ubuntu 22.04 / 24.04 bootstrapper for self-hosting MCUHive behind Nginx HTTPS/WSS.
#
# Usage 1 — Self-hosting on YOUR own domain (recommended for everyone):
#   sudo HUB_DOMAIN="hub.yourdomain.com" CERTBOT_EMAIL="you@yourdomain.com" bash deploy/setup-ubuntu.sh
#   (Community Hub sync & submissions automatically point to https://mcuhive.net.)
#
# Usage 2 — Dual-domain hosting (public landing + community API on PUBLIC_DOMAIN, personal hub on HUB_DOMAIN):
#   sudo --preserve-env=PUBLIC_DOMAIN,HUB_DOMAIN,CERTBOT_EMAIL bash deploy/setup-ubuntu.sh --dual-domain
#   (e.g. PUBLIC_DOMAIN="mcuhive.net" HUB_DOMAIN="xy.mcuhive.net")

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: Please run this script with sudo or as root."
  exit 1
fi

DUAL_DOMAIN=false
for arg in "$@"; do
  if [[ "$arg" == "--dual-domain" ]]; then
    DUAL_DOMAIN=true
  fi
done

MCUHIVE_USER="${MCUHIVE_USER:-mcuhive}"
MCUHIVE_REPO="${MCUHIVE_REPO:-https://github.com/Xy-Projects/MCUHive.git}"
APP_DIR="/opt/mcuhive"
DATA_DIR="/var/lib/mcuhive"
WEB_PUBLIC_DIR="/var/www/mcuhive-web"
ENV_FILE="/etc/mcuhive/mcuhive.env"
COMMUNITY_HUB_URL="${MCUHIVE_COMMUNITY_HUB_URL:-https://mcuhive.net}"
CERTBOT_EMAIL="${CERTBOT_EMAIL:-}"

if [[ "${DUAL_DOMAIN}" == "true" ]]; then
  PUBLIC_DOMAIN="${PUBLIC_DOMAIN:-mcuhive.net}"
  HUB_DOMAIN="${HUB_DOMAIN:-xy.mcuhive.net}"
  ACCEPT_PUBLIC_INTAKE="${MCUHIVE_COMMUNITY_ACCEPT_INTAKE:-true}"
else
  PUBLIC_DOMAIN="${PUBLIC_DOMAIN:-}"
  HUB_DOMAIN="${HUB_DOMAIN:-}"
  ACCEPT_PUBLIC_INTAKE="${MCUHIVE_COMMUNITY_ACCEPT_INTAKE:-false}"
  if [[ -z "${HUB_DOMAIN}" ]]; then
    echo "ERROR: Please specify your domain with HUB_DOMAIN."
    echo ""
    echo "Self-hosting example:"
    echo "  sudo HUB_DOMAIN=\"hub.yourdomain.com\" CERTBOT_EMAIL=\"you@yourdomain.com\" bash deploy/setup-ubuntu.sh"
    echo ""
    echo "Or for dual-domain hosting (public site + central community API + personal hub):"
    echo "  sudo PUBLIC_DOMAIN=\"mcuhive.net\" HUB_DOMAIN=\"xy.mcuhive.net\" bash deploy/setup-ubuntu.sh --dual-domain"
    exit 1
  fi
fi

echo "==> [1/7] Installing system packages (Nginx, Certbot, UFW, build tools)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y \
  ca-certificates curl git rsync ufw \
  build-essential pkg-config \
  nginx certbot python3-certbot-nginx

echo "==> [2/7] Installing Node.js 22 LTS..."
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "==> [3/7] Creating system user '${MCUHIVE_USER}' and directories..."
if ! id -u "${MCUHIVE_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash "${MCUHIVE_USER}"
  # Disable password login while keeping SSH key auth permitted under all PAM configs
  usermod -p '*' "${MCUHIVE_USER}"
fi

mkdir -p "${DATA_DIR}" "${WEB_PUBLIC_DIR}" /etc/mcuhive
mkdir -p "/home/${MCUHIVE_USER}/.ssh"
chmod 700 "/home/${MCUHIVE_USER}/.ssh"
touch "/home/${MCUHIVE_USER}/.ssh/authorized_keys"
chmod 600 "/home/${MCUHIVE_USER}/.ssh/authorized_keys"
chown -R "${MCUHIVE_USER}:${MCUHIVE_USER}" "${DATA_DIR}" "${WEB_PUBLIC_DIR}" "/home/${MCUHIVE_USER}/.ssh"

echo "==> [4/7] Installing Rust toolchain for '${MCUHIVE_USER}'..."
if ! sudo -Hu "${MCUHIVE_USER}" bash -lc 'command -v cargo >/dev/null 2>&1'; then
  sudo -Hu "${MCUHIVE_USER}" bash -lc 'curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal'
fi

echo "==> [5/7] Cloning & building MCUHive..."
if [[ ! -d "${APP_DIR}/.git" ]]; then
  rm -rf "${APP_DIR}"
  install -d -o "${MCUHIVE_USER}" -g "${MCUHIVE_USER}" "${APP_DIR}"
  sudo -Hu "${MCUHIVE_USER}" git clone "${MCUHIVE_REPO}" "${APP_DIR}"
else
  sudo -Hu "${MCUHIVE_USER}" git -C "${APP_DIR}" fetch origin main
  sudo -Hu "${MCUHIVE_USER}" git -C "${APP_DIR}" pull --ff-only origin main
fi
mkdir -p "${APP_DIR}/bin"
chown -R "${MCUHIVE_USER}:${MCUHIVE_USER}" "${APP_DIR}/bin"

if [[ ! -f "${ENV_FILE}" ]]; then
  SECRET_KEY="$(openssl rand -base64 32)"
  cat > "${ENV_FILE}" <<EOF
MCUHIVE_ADDR=127.0.0.1:8080
MCUHIVE_DB=${DATA_DIR}/mcuhive.db
MCUHIVE_WEB_DIST=${APP_DIR}/web/dist
MCUHIVE_SECRET_KEY=${SECRET_KEY}
MCUHIVE_COMMUNITY_HUB_URL=${COMMUNITY_HUB_URL}
MCUHIVE_COMMUNITY_ACCEPT_INTAKE=${ACCEPT_PUBLIC_INTAKE}
RUST_LOG=mcuhive_server=info,tower_http=info
EOF
  chmod 640 "${ENV_FILE}"
  chown root:"${MCUHIVE_USER}" "${ENV_FILE}"
  echo "    Generated ${ENV_FILE} with fresh 32-byte encryption key."
fi

# Grant narrow passwordless sudo for automated CI/CD restarts only
cat > "/etc/sudoers.d/mcuhive-deploy" <<EOF
${MCUHIVE_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl restart mcuhive, /usr/bin/systemctl status mcuhive, /usr/bin/systemctl status mcuhive --no-pager, /usr/sbin/nginx -t, /usr/bin/systemctl reload nginx
EOF
chmod 440 "/etc/sudoers.d/mcuhive-deploy"
visudo -cf "/etc/sudoers.d/mcuhive-deploy"

# Install systemd service
cp "${APP_DIR}/deploy/mcuhive.service" /etc/systemd/system/mcuhive.service
systemctl daemon-reload
systemctl enable mcuhive

# Run initial build & start
sudo -Hu "${MCUHIVE_USER}" bash "${APP_DIR}/deploy/deploy.sh" --skip-pull

if [[ "${DUAL_DOMAIN}" == "true" ]]; then
  echo "==> [6/7] Configuring Nginx virtual hosts for ${PUBLIC_DOMAIN} and ${HUB_DOMAIN}..."
  cp "${APP_DIR}/deploy/nginx-mcuhive.net.conf" "/etc/nginx/sites-available/${PUBLIC_DOMAIN}"
  cp "${APP_DIR}/deploy/nginx-xy.mcuhive.net.conf" "/etc/nginx/sites-available/${HUB_DOMAIN}"

  if [[ "${PUBLIC_DOMAIN}" != "mcuhive.net" ]]; then
    sed -i "s/mcuhive\.net/${PUBLIC_DOMAIN}/g" "/etc/nginx/sites-available/${PUBLIC_DOMAIN}"
  fi
  if [[ "${HUB_DOMAIN}" != "xy.mcuhive.net" ]]; then
    sed -i "s/xy\.mcuhive\.net/${HUB_DOMAIN}/g" "/etc/nginx/sites-available/${HUB_DOMAIN}"
  fi

  ln -sf "/etc/nginx/sites-available/${PUBLIC_DOMAIN}" "/etc/nginx/sites-enabled/${PUBLIC_DOMAIN}"
  ln -sf "/etc/nginx/sites-available/${HUB_DOMAIN}" "/etc/nginx/sites-enabled/${HUB_DOMAIN}"

  # Place a placeholder index if MCUHive-Web hasn't deployed yet
  if [[ ! -f "${WEB_PUBLIC_DIR}/index.html" ]]; then
    echo "<!doctype html><html><body><h1>MCUHive</h1><p>Awaiting first deploy of MCUHive-Web.</p></body></html>" > "${WEB_PUBLIC_DIR}/index.html"
    chown "${MCUHIVE_USER}:${MCUHIVE_USER}" "${WEB_PUBLIC_DIR}/index.html"
  fi
else
  echo "==> [6/7] Configuring Nginx virtual host for self-hosted hub ${HUB_DOMAIN}..."
  cp "${APP_DIR}/deploy/nginx-selfhost.conf" "/etc/nginx/sites-available/${HUB_DOMAIN}"
  sed -i "s/hub\.example\.com/${HUB_DOMAIN}/g" "/etc/nginx/sites-available/${HUB_DOMAIN}"
  ln -sf "/etc/nginx/sites-available/${HUB_DOMAIN}" "/etc/nginx/sites-enabled/${HUB_DOMAIN}"
fi
rm -f /etc/nginx/sites-enabled/default

nginx -t
systemctl enable nginx
systemctl reload-or-restart nginx

echo "==> [7/7] Configuring UFW firewall (OpenSSH + Nginx Full)..."
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

if [[ -n "${CERTBOT_EMAIL}" ]]; then
  if [[ "${DUAL_DOMAIN}" == "true" ]]; then
    echo "==> Issuing Let's Encrypt HTTPS certificates for ${PUBLIC_DOMAIN}, www.${PUBLIC_DOMAIN}, and ${HUB_DOMAIN}..."
    certbot --nginx --non-interactive --agree-tos --redirect \
      -m "${CERTBOT_EMAIL}" \
      -d "${PUBLIC_DOMAIN}" -d "www.${PUBLIC_DOMAIN}" -d "${HUB_DOMAIN}"
  else
    echo "==> Issuing Let's Encrypt HTTPS certificate for ${HUB_DOMAIN}..."
    certbot --nginx --non-interactive --agree-tos --redirect \
      -m "${CERTBOT_EMAIL}" \
      -d "${HUB_DOMAIN}"
  fi
else
  echo ""
  echo "==========================================================================="
  echo " Bootstrap complete! Next steps:"
  if [[ "${DUAL_DOMAIN}" == "true" ]]; then
    echo " 1. Point DNS A records for ${PUBLIC_DOMAIN}, www.${PUBLIC_DOMAIN}, and ${HUB_DOMAIN}"
    echo "    to this server's public IP."
    echo " 2. Issue free Let's Encrypt HTTPS + WSS certificates:"
    echo "      sudo certbot --nginx --redirect -d ${PUBLIC_DOMAIN} -d www.${PUBLIC_DOMAIN} -d ${HUB_DOMAIN}"
  else
    echo " 1. Point a DNS A record for ${HUB_DOMAIN} to this server's public IP."
    echo " 2. Issue a free Let's Encrypt HTTPS + WSS certificate:"
    echo "      sudo certbot --nginx --redirect -d ${HUB_DOMAIN}"
  fi
  echo " 3. Community Hub sync/submissions point to: ${COMMUNITY_HUB_URL}"
  echo "==========================================================================="
fi
