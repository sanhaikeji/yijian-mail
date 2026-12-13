#!/usr/bin/env bash
# 在 Linux（含 Cloud Agent）本地打 deb 并上传到 GitHub Release。
# 需要本机 gh 已登录：gh auth login
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="$(node -p "require('./package.json').version")"
TAG="v${VERSION}"
DEB="releases/yijian-mail_${VERSION}_amd64.deb"
NOTES="releases/notes/${VERSION}.md"

echo "==> 构建 ${DEB}"
# shellcheck source=/dev/null
source scripts/apply-fast-rust-linker.sh
npm run build:deb

if [[ ! -f "$DEB" ]]; then
  echo "构建失败：找不到 $DEB" >&2
  exit 1
fi

if ! command -v gh &>/dev/null; then
  echo "未安装 gh。deb 已在 $DEB，请手动上传到 Release ${TAG}" >&2
  exit 1
fi

if ! gh auth status &>/dev/null; then
  echo "gh 未登录。deb 已在 $DEB，请执行 gh auth login 后重试" >&2
  exit 1
fi

PRERELEASE=false
if [[ "$(bash scripts/release-prerelease-flag.sh "$VERSION")" == "true" ]]; then
  PRERELEASE=true
fi

if gh release view "$TAG" --repo sanhaikeji/yijian-mail &>/dev/null; then
  gh release upload "$TAG" "$DEB" --repo sanhaikeji/yijian-mail --clobber
  if $PRERELEASE; then
    gh release edit "$TAG" --repo sanhaikeji/yijian-mail --prerelease
  fi
  echo "已向已有 Release ${TAG} 上传 deb"
else
  ARGS=(release create "$TAG" "$DEB" --repo sanhaikeji/yijian-mail --title "$TAG")
  if [[ -f "$NOTES" ]]; then
    ARGS+=(--notes-file "$NOTES")
  else
    ARGS+=(--notes "驿简 Mail ${TAG}")
  fi
  if $PRERELEASE; then
    ARGS+=(--prerelease)
  fi
  gh "${ARGS[@]}"
  echo "已创建 Release ${TAG} 并上传 deb"
fi

echo "完成。Windows exe 仍由 tag 触发的 CI 上传。"