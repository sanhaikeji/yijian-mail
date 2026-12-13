#!/usr/bin/env bash
# Build Linux deb for a git tag (vX.Y.Z) into releases/ without switching main checkout permanently.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TAG="${1:?用法: build-deb-at-tag.sh v1.2.7}"
VER="${TAG#v}"
WT="${ROOT}/.deb-build-${VER}"

# shellcheck source=/dev/null
source "$ROOT/scripts/apply-fast-rust-linker.sh"

# 复用主仓库 target / node_modules，避免每个 tag worktree 冷启动全量编依赖（约节省数分钟）
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$ROOT/src-tauri/target}"
mkdir -p "$CARGO_TARGET_DIR"

cleanup() { git -C "$ROOT" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"; }
trap cleanup EXIT
git -C "$ROOT" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"
git -C "$ROOT" worktree add --detach "$WT" "$TAG"
cd "$WT"

if cmp -s "$ROOT/package-lock.json" package-lock.json 2>/dev/null && [[ -d "$ROOT/node_modules" ]]; then
  rm -rf node_modules
  ln -sfn "$ROOT/node_modules" node_modules
  echo "复用 $ROOT/node_modules（lockfile 一致，跳过 npm ci）"
else
  npm ci --ignore-scripts 2>/dev/null || npm ci
fi

npm run build:deb
mkdir -p "$ROOT/releases"
cp -f "releases/yijian-mail_${VER}_amd64.deb" "$ROOT/releases/"
echo "OK -> $ROOT/releases/yijian-mail_${VER}_amd64.deb"