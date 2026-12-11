#!/usr/bin/env bash
# 安装驿简 Mail deb 所需的系统库（Ubuntu / Debian）。
set -euo pipefail

if ! command -v apt-get >/dev/null 2>&1; then
  echo "本脚本仅适用于使用 apt 的 Debian/Ubuntu 系发行版。"
  echo "请阅读 docs/debian-install.md"
  exit 1
fi

echo "==> 更新软件源..."
sudo apt-get update

if [ -f /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  if [ "${ID:-}" = "ubuntu" ] || [ "${ID_LIKE:-}" = "ubuntu" ]; then
    if command -v add-apt-repository >/dev/null 2>&1; then
      echo "==> 确保 Ubuntu universe 组件已启用..."
      sudo add-apt-repository -y universe >/dev/null 2>&1 || true
      sudo apt-get update
    fi
  fi
fi

PKGS=(
  libwebkit2gtk-4.1-0
  libjavascriptcoregtk-4.1-0
  libgtk-3-0
  libayatana-appindicator3-1
)

echo "==> 安装: ${PKGS[*]}"
if ! sudo apt-get install -y "${PKGS[@]}"; then
  echo ""
  echo "无法安装 libwebkit2gtk-4.1-0。"
  echo "请运行: apt-cache policy libwebkit2gtk-4.1-0"
  echo "若 Candidate 为 (none)，说明当前系统过旧或未提供该包，请阅 docs/debian-install.md"
  exit 1
fi

echo "依赖已就绪，可执行: sudo dpkg -i releases/yijian-mail_*_amd64.deb"