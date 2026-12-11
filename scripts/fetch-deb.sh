#!/usr/bin/env bash
# 只拉取 releases/*.deb，避免 origin repo clone 整仓过慢。
set -euo pipefail

REPO="${REPO:-https://origin.cursor.com/sanhaikeji/yijian-mail.git}"
DIR="${1:-yijian-mail-deb}"

# 显式目标目录；不要用 clone --sparse（旧 Git 会把 URL 当成路径）。
git clone --depth 1 "$REPO" "$DIR"
cd "$DIR"
ls -lh releases/*.deb
echo
echo "安装："
echo "  sudo dpkg -i $DIR/releases/yijian-mail_1.1.1_amd64.deb"
