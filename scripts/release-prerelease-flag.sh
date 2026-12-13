#!/usr/bin/env bash
# 根据 package.json 版本号判断是否应作为 GitHub 预发布（beta/rc/alpha）。
set -euo pipefail
ver="${1:-}"
if [[ -z "$ver" ]]; then
  ver="$(node -p "require('./package.json').version")"
fi
if [[ "$ver" =~ -(beta|rc|alpha)(\.|[0-9]|$) ]]; then
  echo "true"
else
  echo "false"
fi