#!/usr/bin/env bash
# GitHub Actions 只认 github.com 上的 tag 推送；发版后请同步 remote github（不要只推 origin）。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
git remote get-url github >/dev/null 2>&1 || { echo "缺少 git remote github"; exit 1; }
echo "推送 main → github …"
git push github main
if [[ $# -gt 0 ]]; then
  echo "推送 tag(s): $*"
  git push github "$@"
else
  echo "推送本分支全部 tag …"
  git push github --tags
fi
echo "OK — Windows/Linux Release workflow 将随 tag 在 GitHub Actions 触发。"