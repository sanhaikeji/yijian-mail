#!/usr/bin/env bash
# 将 releases/notes/<ver>.md 写入已存在的 GitHub Release 正文（不构建、不传附件）。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VER="${1:?用法: patch-github-release-body.sh 1.2.21}"
TAG="v${VER}"
NOTES_FILE="$ROOT/releases/notes/${VER}.md"
test -f "$NOTES_FILE" || { echo "缺少 $NOTES_FILE"; exit 1; }

TOKEN=$(git -C "$ROOT" remote get-url github 2>/dev/null | sed -n 's#https://x-access-token:\([^@]*\)@github.com.*#\1#p')
test -n "$TOKEN" || { echo "无法从 git remote github 读取 token"; exit 1; }

HTTP=$(curl -sS -o /tmp/yijian-rel-patch.json -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/tags/$TAG")
if [[ "$HTTP" != "200" ]]; then
  echo "未找到 Release $TAG (HTTP $HTTP)"; cat /tmp/yijian-rel-patch.json; exit 1
fi

REL_ID=$(python3 -c 'import json; print(json.load(open("/tmp/yijian-rel-patch.json"))["id"])')
export BODY_TEXT TAG
BODY_TEXT=$(cat "$NOTES_FILE")
PAYLOAD=$(python3 - <<'PY'
import json, os
print(json.dumps({"body": os.environ.get("BODY_TEXT", "")}))
PY
)
curl -sS -X PATCH -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/${REL_ID}" \
  -d "$PAYLOAD" >/dev/null
echo "已更新 Release $TAG 正文 ← releases/notes/${VER}.md"