#!/usr/bin/env bash
# 在 Ubuntu 20.04 里安装 focal deb，确认邮件服务起来且首页能打开。
set -euo pipefail

DEB="${1:?用法: smoke-focal-deb.sh /path/to/yijian-mail_*_amd64_focal.deb}"

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq \
  libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 \
  libuuid1 libsecret-1-0 libgbm1 libasound2 libdrm2 xvfb dbus-x11 curl ca-certificates \
  >/tmp/smoke-apt.log

dpkg -i "$DEB"
apt-get install -f -y -qq

# 打包必须带上 cursor 身份模块，否则桌面服务起不来。
ASAR="$(find /opt -name app.asar | head -1)"
if [ -z "$ASAR" ]; then
  echo "FAIL: 找不到 app.asar"
  exit 1
fi
if ! grep -a -q "identity.js" "$ASAR"; then
  echo "FAIL: app.asar 缺少 cursor/identity.js"
  exit 1
fi

mkdir -p /tmp/runtime-root
export XDG_RUNTIME_DIR=/tmp/runtime-root
Xvfb :99 -screen 0 1280x840x24 -ac >/tmp/xvfb.log 2>&1 &
sleep 1
export DISPLAY=:99

yijian-mail --no-sandbox --disable-gpu --disable-dev-shm-usage >/tmp/yijian-smoke.log 2>&1 &
APP_PID=$!

ok=0
for _ in $(seq 1 40); do
  if curl -fsS -m 2 http://127.0.0.1:4317/api/health | grep -q '"ok":true'; then
    ok=1
    break
  fi
  sleep 0.5
done

if [ "$ok" != 1 ]; then
  echo "FAIL: /api/health 未就绪"
  cat /tmp/yijian-smoke.log || true
  exit 1
fi

status="$(curl -fsS -m 3 http://127.0.0.1:4317/api/account/status)"
echo "status: $status"
case "$status" in
  *'"configured"'*) ;;
  *) echo "FAIL: account status missing configured"; exit 1 ;;
esac

html="$(curl -fsS -m 3 http://127.0.0.1:4317/)"
case "$html" in
  *连接邮箱*) ;;
  *) echo "FAIL: home page missing 连接邮箱"; exit 1 ;;
esac
case "$html" in
  *驿简*) ;;
  *) echo "FAIL: home page missing 驿简"; exit 1 ;;
esac

# Desktop production must accept custom IMAP instead of the hosted-only rejection.
custom_code="$(curl -sS -m 8 -o /tmp/custom.json -w '%{http_code}' \
  -H 'Content-Type: application/json' \
  -d '{"preset":"custom","email":"nobody@example.com","password":"x","imap":{"host":"imap.example.com","port":993},"smtp":{"host":"smtp.example.com","port":465}}' \
  http://127.0.0.1:4317/api/account || true)"
custom_body="$(cat /tmp/custom.json 2>/dev/null || true)"
echo "custom bind: $custom_code $custom_body"
case "$custom_body" in
  *在线版*) echo "FAIL: desktop app still applies hosted custom-IMAP ban"; exit 1 ;;
esac

kill "$APP_PID" >/dev/null 2>&1 || true
echo "OK: Ubuntu 20.04 focal deb 启动且界面可访问"
