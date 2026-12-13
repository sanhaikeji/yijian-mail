#!/usr/bin/env bash
# 只保留与 tag 版本号一致的 deb，删除 Release 上误挂的历史包（CI 曾用 releases/*.deb 全量上传）。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TAG="${1:?用法: prune-release-deb-assets.sh v1.2.27}"
VER="${TAG#v}"
KEEP="yijian-mail_${VER}_amd64.deb"

TOKEN=$(git -C "$ROOT" remote get-url github 2>/dev/null | sed -n 's#https://x-access-token:\([^@]*\)@github.com.*#\1#p')
test -n "$TOKEN" || { echo "无法从 git remote github 读取 token"; exit 1; }

REL_JSON=/tmp/yijian-rel-prune.json
curl -sS -o "$REL_JSON" -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/tags/$TAG"

node - "$KEEP" "$REL_JSON" <<'NODE' | while read -r id name; do
const keep = process.argv[2];
const rel = JSON.parse(require("fs").readFileSync(process.argv[3], "utf8"));
for (const a of rel.assets || []) {
  if (!a.name.endsWith("_amd64.deb")) continue;
  if (a.name === keep) continue;
  console.log(a.id + "\t" + a.name);
}
NODE
  echo "删除多余附件: $name (id $id)"
  curl -sS -X DELETE -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/assets/${id}" >/dev/null
done

echo "Release $TAG：保留 $KEEP"