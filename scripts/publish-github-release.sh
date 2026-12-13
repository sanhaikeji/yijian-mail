#!/usr/bin/env bash
# After pushing a vX.Y.Z tag: build Linux deb, ensure GitHub Release exists, upload .deb.
# Windows .exe is published by GitHub Actions (windows-release.yml).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
TAG="${1:?用法: publish-github-release.sh v1.2.20}"
VER="${TAG#v}"
DEB="$ROOT/releases/yijian-mail_${VER}_amd64.deb"

if [[ ! -f "$DEB" ]]; then
  echo "构建 $DEB …"
  bash "$ROOT/scripts/build-deb-at-tag.sh" "$TAG"
fi

TOKEN=$(git remote get-url github 2>/dev/null | sed -n 's#https://x-access-token:\([^@]*\)@github.com.*#\1#p')
if [[ -z "$TOKEN" ]]; then
  echo "无法从 git remote github 读取 token，跳过 GitHub Release 发布"
  exit 1
fi

HTTP=$(curl -sS -o /tmp/yijian-rel.json -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/tags/$TAG")
if [[ "$HTTP" == "404" ]]; then
  echo "创建 GitHub Release $TAG …"
  curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/sanhaikeji/yijian-mail/releases" \
    -d "{\"tag_name\":\"$TAG\",\"name\":\"$TAG\",\"generate_release_notes\":true}" >/dev/null
elif [[ "$HTTP" != "200" ]]; then
  echo "查询 Release 失败 HTTP $HTTP"; cat /tmp/yijian-rel.json; exit 1
fi

bash "$ROOT/scripts/upload-release-deb.sh" "$VER"
echo "已发布 Linux deb 至 https://github.com/sanhaikeji/yijian-mail/releases/tag/$TAG"
echo "Windows 安装包：Actions → Windows Release（tag 推送后约 8–10 分钟）"