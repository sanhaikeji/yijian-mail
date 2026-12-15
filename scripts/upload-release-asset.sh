#!/usr/bin/env bash
# Upload any file to an existing GitHub Release (tag vX.Y.Z).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TAG="${1:?用法: upload-release-asset.sh v1.2.29 /path/to/file.deb}"
FILE="${2:?missing file path}"
test -f "$FILE" || { echo "缺少 $FILE"; exit 1; }
ASSET_NAME="$(basename "$FILE")"

TOKEN=$(git -C "$ROOT" remote get-url github 2>/dev/null | sed -n 's#https://x-access-token:\([^@]*\)@github.com.*#\1#p')
test -n "$TOKEN" || { echo "无法从 git remote github 读取 token"; exit 1; }

REL_JSON=/tmp/yijian-rel-asset.json
curl -sS -o "$REL_JSON" -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/tags/$TAG"
REL_ID=$(node -p "JSON.parse(require('fs').readFileSync('$REL_JSON','utf8')).id")
test -n "$REL_ID" && test "$REL_ID" != "undefined" || { echo "未找到 Release $TAG"; exit 1; }

LOCAL_SIZE=$(wc -c <"$FILE" | tr -d ' ')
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
    echo "Release $TAG 已有 $ASSET_NAME（${LOCAL_SIZE} 字节），跳过"
    exit 0
  fi
  echo "替换 $ASSET_NAME（远端 ${REMOTE_SIZE} → 本地 ${LOCAL_SIZE}）"
  curl -sS -X DELETE -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/assets/${REMOTE_ID}" >/dev/null
fi

CODE=$(curl -sS -o /tmp/yijian-asset-up.json -w "%{http_code}" -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/octet-stream" \
  --data-binary "@$FILE" \
  "https://uploads.github.com/repos/sanhaikeji/yijian-mail/releases/${REL_ID}/assets?name=${ASSET_NAME}")
echo "HTTP $CODE → $ASSET_NAME @ $TAG"
test "$CODE" = "201" || { cat /tmp/yijian-asset-up.json; exit 1; }