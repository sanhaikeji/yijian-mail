#!/usr/bin/env bash
# Upload releases/yijian-mail_<ver>_amd64.deb to the matching GitHub Release (needs git remote github token).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VER="${1:?用法: upload-release-deb.sh 1.2.9}"
TAG="v${VER}"
DEB="$ROOT/releases/yijian-mail_${VER}_amd64.deb"
test -f "$DEB" || { echo "缺少 $DEB"; exit 1; }
TOKEN=$(git -C "$ROOT" remote get-url github 2>/dev/null | sed -n 's#https://x-access-token:\([^@]*\)@github.com.*#\1#p')
test -n "$TOKEN" || { echo "无法从 git remote github 读取 token"; exit 1; }
REL_ID=$(curl -sS -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/tags/$TAG" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).id")
test -n "$REL_ID" && test "$REL_ID" != "undefined" || { echo "未找到 Release $TAG"; exit 1; }
CODE=$(curl -sS -o /tmp/yijian-upload.json -w "%{http_code}" -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/octet-stream" \
  --data-binary "@$DEB" \
  "https://uploads.github.com/repos/sanhaikeji/yijian-mail/releases/$REL_ID/assets?name=$(basename "$DEB")")
echo "HTTP $CODE → https://github.com/sanhaikeji/yijian-mail/releases/tag/$TAG"
test "$CODE" = "201" || { cat /tmp/yijian-upload.json; exit 1; }