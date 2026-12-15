#!/usr/bin/env bash
# 在本机打 Ubuntu 22.04 可用的 deb（不依赖 GitHub Actions）。
# - 若当前是 22.04 / jammy：直接 npm run build:deb 并改名为 *_ubuntu22.deb
# - 否则提示用 debootstrap（见 docs/debian-install.md）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VER="$(node -p "require('./package.json').version")"
OUT="$ROOT/releases/yijian-mail_${VER}_amd64_ubuntu22.deb"

if [ -f /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
fi

build_here() {
  npm ci
  # shellcheck source=/dev/null
  source scripts/apply-fast-rust-linker.sh
  npm run build:deb
  SRC="$ROOT/releases/yijian-mail_${VER}_amd64.deb"
  test -f "$SRC" || { echo "缺少 $SRC"; exit 1; }
  mv -f "$SRC" "$OUT"
  echo "完成: $OUT"
  strings "$ROOT/releases/yijian-mail_${VER}_amd64_ubuntu22.deb" 2>/dev/null | head -1 || true
  dpkg-deb -x "$OUT" /tmp/ym-local-inspect 2>/dev/null || true
  if [ -f /tmp/ym-local-inspect/usr/bin/yijian-mail ]; then
    echo "Max GLIBC:"
    strings /tmp/ym-local-inspect/usr/bin/yijian-mail | grep -o 'GLIBC_[0-9.]*' | sort -Vu | tail -3
  fi
}

if [ "${VERSION_ID:-}" = "22.04" ] || [ "${UBUNTU_CODENAME:-}" = "jammy" ]; then
  build_here
  exit 0
fi

echo "当前系统不是 Ubuntu 22.04（VERSION_ID=${VERSION_ID:-unknown}）。"
echo "在 22.04 真机上运行本脚本，或使用 debootstrap："
echo "  sudo debootstrap jammy /tmp/jammy-build http://archive.ubuntu.com/ubuntu"
echo "然后在 chroot 内挂载本仓库并执行 npm run build:deb。"
echo ""
echo "已构建的 deb 可放到 releases/ 后用 scripts/upload-release-asset.sh 上传（走 git remote token，不必开浏览器下 GitHub）。"
exit 1