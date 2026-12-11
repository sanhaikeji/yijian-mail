#!/usr/bin/env bash
# 只下载 releases/*.deb（约 2.8MB），不走完整 git clone，适合 Origin 克隆卡在 0% 的环境。
set -euo pipefail

OWNER="${OWNER:-sanhaikeji}"
REPO="${REPO:-yijian-mail}"
REF="${REF:-main}"
PATH_IN_REPO="releases/yijian-mail_1.1.1_amd64.deb"
OUT="${1:-yijian-mail_1.1.1_amd64.deb}"

if ! command -v origin >/dev/null 2>&1; then
  echo "请先安装 Origin CLI："
  echo "  curl -fsSL https://downloads.cursor.com/origin/install.sh | sh"
  exit 1
fi

if ! origin auth status >/dev/null 2>&1; then
  origin auth login
fi
origin auth setup-git >/dev/null 2>&1 || true

API_PATH="/repos/${OWNER}/${REPO}/contents/${PATH_IN_REPO}"
TMP_JSON="$(mktemp)"
trap 'rm -f "$TMP_JSON"' EXIT

if ! origin api "$API_PATH" -R "${OWNER}/${REPO}" -F "ref=${REF}" >"$TMP_JSON" 2>/dev/null; then
  echo "API 下载失败。请先升级 curl 后重试浅克隆："
  echo "  sudo apt update && sudo apt install --only-upgrade curl"
  echo "  export GIT_HTTP_MAX_PARALLEL_REQUESTS=1"
  echo "  git clone --depth 1 https://origin.cursor.com/${OWNER}/${REPO}.git ${REPO}"
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  python3 - "$TMP_JSON" "$OUT" <<'PY'
import base64, json, sys, urllib.request

data = json.load(open(sys.argv[1], encoding="utf-8"))
if isinstance(data, list):
    data = data[0]
url = data.get("download_url")
if url:
    urllib.request.urlretrieve(url, sys.argv[2])
else:
    raw = data.get("content", "")
    open(sys.argv[2], "wb").write(base64.b64decode(raw))
PY
else
  echo "需要 python3 解析 API 响应" >&2
  exit 1
fi

ls -lh "$OUT"
echo
echo "安装： sudo dpkg -i $OUT && sudo apt-get install -f"