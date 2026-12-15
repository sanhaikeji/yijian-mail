#!/usr/bin/env bash
# Electron 桌面包构建依赖（无需 WebKitGTK 4.1，适用于 Ubuntu 20.04 focal）。
set -euo pipefail

if ! command -v apt-get >/dev/null 2>&1; then
  echo "本脚本仅适用于 Debian/Ubuntu。"
  exit 1
fi

sudo apt-get update
sudo apt-get install -y \
  build-essential \
  rpm \
  fakeroot \
  dpkg \
  libgtk-3-0 \
  libgtk-3-dev \
  libnotify4 \
  libnss3 \
  libxss1 \
  libxtst6 \
  libatspi2.0-0 \
  libdrm2 \
  libgbm1 \
  libasound2

echo "Electron 打包依赖已就绪（focal / 旧 Ubuntu 可用）。"