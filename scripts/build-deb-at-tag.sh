#!/usr/bin/env bash
# Build Linux deb for a git tag (vX.Y.Z) into releases/ without switching main checkout permanently.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TAG="${1:?用法: build-deb-at-tag.sh v1.2.7}"
VER="${TAG#v}"
WT="${ROOT}/.deb-build-${VER}"
cleanup() { git -C "$ROOT" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"; }
trap cleanup EXIT
git -C "$ROOT" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"
git -C "$ROOT" worktree add --detach "$WT" "$TAG"
cd "$WT"
npm ci --ignore-scripts 2>/dev/null || npm ci
npm run build:deb
mkdir -p "$ROOT/releases"
cp -f "releases/yijian-mail_${VER}_amd64.deb" "$ROOT/releases/"
echo "OK -> $ROOT/releases/yijian-mail_${VER}_amd64.deb"