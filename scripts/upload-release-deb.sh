#!/usr/bin/env bash
# Upload releases/yijian-mail_<ver>_amd64.deb to the matching GitHub Release (needs git remote github token).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VER="${1:?用法: upload-release-deb.sh 1.2.9}"
TAG="v${VER}"
DEB="$ROOT/releases/yijian-mail_${VER}_amd64.deb"
ASSET_NAME="$(basename "$DEB")"
test -f "$DEB" || { echo "缺少 $DEB"; exit 1; }
TOKEN=$(git -C "$ROOT" remote get-url github 2>/dev/null | sed -n 's#https://x-access-token:\([^@]*\)@github.com.*#\1#p')
test -n "$TOKEN" || { echo "无法从 git remote github 读取 token"; exit 1; }

REL_JSON=/tmp/yijian-rel-upload.json
curl -sS -o "$REL_JSON" -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/tags/$TAG"
REL_ID=$(node -p "JSON.parse(require('fs').readFileSync('$REL_JSON','utf8')).id")
test -n "$REL_ID" && test "$REL_ID" != "undefined" || { echo "未找到 Release $TAG"; exit 1; }

LOCAL_SIZE=$(wc -c <"$DEB" | tr -d ' ')
EXISTING=$(node - <<NODE
const rel = JSON.parse(require("fs").readFileSync("$REL_JSON", "utf8"));
const name = "$ASSET_NAME";
const hit = (rel.assets || []).find((a) => a.name === name);
if (!hit) process.exit(0);
console.log(JSON.stringify({ id: hit.id, size: hit.size }));
NODE
)

if [[ -n "$EXISTING" ]]; then
  REMOTE_ID=$(node -p "JSON.parse(process.argv[1]).id" "$EXISTING")
  REMOTE_SIZE=$(node -p "JSON.parse(process.argv[1]).size" "$EXISTING")
  if [[ "$REMOTE_SIZE" == "$LOCAL_SIZE" ]]; then
    echo "Release $TAG 已存在同名 deb（${LOCAL_SIZE} 字节），跳过上传"
    exit 0
  fi
  echo "替换 Release $TAG 上的旧 deb（远端 ${REMOTE_SIZE} → 本地 ${LOCAL_SIZE}）…"
  curl -sS -X DELETE -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/assets/${REMOTE_ID}" >/dev/null
fi

CODE=$(curl -sS -o /tmp/yijian-upload.json -w "%{http_code}" -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/octet-stream" \
  --data-binary "@$DEB" \
  "https://uploads.github.com/repos/sanhaikeji/yijian-mail/releases/${REL_ID}/assets?name=${ASSET_NAME}")
echo "HTTP $CODE → https://github.com/sanhaikeji/yijian-mail/releases/tag/$TAG"
if [[ "$CODE" == "201" ]]; then
  if [[ -x "$ROOT/scripts/prune-release-deb-assets.sh" ]]; then
    bash "$ROOT/scripts/prune-release-deb-assets.sh" "$TAG" || true
  fi
  exit 0
fi
if [[ "$CODE" == "422" ]] && grep -q already_exists /tmp/yijian-upload.json 2>/dev/null; then
  echo "附件已存在（并发上传），视为成功"
  exit 0
fi
cat /tmp/yijian-upload.json
exit 1