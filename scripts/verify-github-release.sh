#!/usr/bin/env bash
# 检查 GitHub Release：是否存在、是否有中文说明、是否含 deb / Windows 安装包。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TAG="${1:?用法: verify-github-release.sh v1.2.25}"
VER="${TAG#v}"

TOKEN=$(git -C "$ROOT" remote get-url github 2>/dev/null | sed -n 's#https://x-access-token:\([^@]*\)@github.com.*#\1#p')
test -n "$TOKEN" || { echo "无法从 git remote github 读取 token"; exit 1; }

HTTP=$(curl -sS -o /tmp/yijian-rel-verify.json -w "%{http_code}" \
  -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/sanhaikeji/yijian-mail/releases/tags/$TAG")
if [[ "$HTTP" != "200" ]]; then
  echo "FAIL: 无 Release $TAG (HTTP $HTTP)"
  exit 1
fi

python3 - "$VER" <<'PY'
import json, sys
ver = sys.argv[1]
rel = json.load(open("/tmp/yijian-rel-verify.json"))
body = rel.get("body") or ""
assets = [a["name"] for a in rel.get("assets", [])]
expect_deb = f"yijian-mail_{ver}_amd64.deb"
deb = [n for n in assets if n.endswith("_amd64.deb")]
exe = [n for n in assets if n.lower().endswith(".exe")]
extras = [n for n in deb if n != expect_deb]
notes_ok = "驿简" in body or body.strip().startswith("##")
warn = 0
print(f"OK Release {rel.get('tag_name')}: {len(assets)} 个附件")
print(f"  deb: {expect_deb if expect_deb in deb else (deb[0] if deb else '缺失')}")
print(f"  exe: {exe[0] if exe else '缺失'}")
if extras:
    print(f"  WARN: 多余 deb {len(extras)} 个（应仅有 {expect_deb}）")
    warn = 1
if expect_deb not in deb:
    print(f"  WARN: 缺少 {expect_deb}")
    warn = 1
if not notes_ok:
    print("  WARN: 正文缺少中文说明（可能仍是 Full Changelog）")
    warn = 1
if not deb:
    print("  WARN: 缺少 Linux deb")
    warn = 1
if not exe:
    print("  WARN: 缺少 Windows setup.exe（可能 Actions 仍在跑）")
    warn = 1
if warn:
    sys.exit(2)
PY