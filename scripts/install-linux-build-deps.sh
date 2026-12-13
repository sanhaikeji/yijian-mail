#!/usr/bin/env bash
# Tauri Linux 打包用开发库 + 可选加速工具（mold 链接器）。CI 与本地打 deb 前执行。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
bash "$ROOT/scripts/install-linux-deps.sh"

if ! command -v apt-get >/dev/null 2>&1; then
  exit 0
fi

sudo apt-get install -y \
  build-essential \
  pkg-config \
  libwebkit2gtk-4.1-dev \
  libgtk-3-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  mold \
  || sudo apt-get install -y build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev \
       libayatana-appindicator3-dev librsvg2-dev

echo "Linux 构建依赖已就绪（含 WebKitGTK 开发头文件；若可用则已安装 mold）。"