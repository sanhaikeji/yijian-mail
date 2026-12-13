#!/usr/bin/env bash
# After pushing a vX.Y.Z tag: build Linux deb, ensure GitHub Release exists, upload .deb.
# Windows .exe is published by GitHub Actions (windows-release.yml).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
TAG="${1:?用法: publish-github-release.sh v1.2.20}"
VER="${TAG#v}"
DEB="$ROOT/releases/yijian-mail_${VER}_amd64.deb"
NOTES_FILE="$ROOT/releases/notes/${VER}.md"

release_body() {
  if [[ -f "$NOTES_FILE" ]]; then
    cat "$NOTES_FILE"
    return
  fi
  if [[ -f "$ROOT/CHANGELOG.md" ]]; then
    awk -v ver="$VER" '
      $0 ~ "^## \\[" ver "\\]" { grab=1; next }
      grab && /^## \[/ { exit }
      grab { print }
    ' "$ROOT/CHANGELOG.md"
    return
  fi
  echo "详见仓库 CHANGELOG.md。"
}

if [[ ! -f "$DEB" ]]; then
  echo "构建 $DEB …"
  bash "$ROOT/scripts/build-deb-at-tag.sh" "$TAG"
fi

TOKEN=$(git remote get-url github 2>/dev/null | sed -n 's#https://x-access-token:\([^@]*\)@github.com.*#\1#p')
if [[ -z "$TOKEN" ]]; then
  echo "无法从 git remote github 读取 token，跳过 GitHub Release 发布"
  exit 1
fi

BODY_TEXT=$(release_body)
export BODY_TEXT TAG

HTTP=$(curl -sS -o /tmp/yijian-rel.json -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/tags/$TAG")
if [[ "$HTTP" == "404" ]]; then
  echo "创建 GitHub Release $TAG（含中文更新说明）…"
  CREATE_PAYLOAD=$(python3 - <<PY
import json, os
tag = os.environ["TAG"]
body = os.environ.get("BODY_TEXT", "")
print(json.dumps({"tag_name": tag, "name": tag, "body": body, "draft": False}))
PY
  )
  curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/sanhaikeji/yijian-mail/releases" \
    -d "$CREATE_PAYLOAD" >/dev/null
elif [[ "$HTTP" == "200" ]]; then
  REL_ID=$(python3 -c 'import json; print(json.load(open("/tmp/yijian-rel.json"))["id"])')
  echo "更新 Release $TAG 正文…"
  PATCH_PAYLOAD=$(python3 - <<PY
import json, os
body = os.environ.get("BODY_TEXT", "")
print(json.dumps({"body": body, "draft": False}))
PY
  )
  curl -sS -X PATCH -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/${REL_ID}" \
    -d "$PATCH_PAYLOAD" >/dev/null
else
  echo "查询 Release 失败 HTTP $HTTP"; cat /tmp/yijian-rel.json; exit 1
fi

bash "$ROOT/scripts/upload-release-deb.sh" "$VER"
echo "已发布 Linux deb 至 https://github.com/sanhaikeji/yijian-mail/releases/tag/$TAG"
if git remote get-url github >/dev/null 2>&1; then
  echo "提示: Windows exe 需 tag 在 github.com: bash scripts/push-tags-to-github.sh $TAG"
fi
echo "Windows 安装包：git push github $TAG 后 Actions → Windows Release（约 8–15 分钟）"
if [[ -x "$ROOT/scripts/verify-github-release.sh" ]]; then
  bash "$ROOT/scripts/verify-github-release.sh" "$TAG" || echo "警告: Release 校验未完全通过（可能 Windows 包尚在构建）"
fi