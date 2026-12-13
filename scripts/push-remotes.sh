#!/usr/bin/env bash
# Push main (and optional tag) to Origin + GitHub. Release CI only runs on GitHub.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! git remote get-url github &>/dev/null; then
  echo "缺少 remote「github」，请先：git remote add github https://github.com/sanhaikeji/yijian-mail.git"
  exit 1
fi
git push origin main
git push github main
TAG="${1:-}"
if [[ -n "$TAG" ]]; then
  git push origin "$TAG"
  git push github "$TAG"
  echo "已推送 tag $TAG"
  if [[ -x "$ROOT/scripts/publish-github-release.sh" ]]; then
    bash "$ROOT/scripts/publish-github-release.sh" "$TAG" || echo "警告: GitHub Release / deb 发布失败，请手动运行 scripts/publish-github-release.sh $TAG"
  fi
fi