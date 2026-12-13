#!/usr/bin/env bash
# Create/update GitHub Release with staged deb (version from package.json).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VERSION="$(node -p "require('./package.json').version")"
TAG="v${VERSION}"
DEB="releases/yijian-mail_${VERSION}_amd64.deb"
if [[ ! -f "$DEB" ]]; then
  echo "找不到 $DEB，请先：npm run build:deb"
  exit 1
fi
if ! command -v gh &>/dev/null; then
  echo "需要 GitHub CLI (gh)。也可在网页上传 $DEB 到 Release $TAG"
  exit 1
fi
NOTES_FILE="$(mktemp)"
cat >"$NOTES_FILE" <<EOF
## 驿简 Mail ${TAG}

- Linux: \`yijian-mail_${VERSION}_amd64.deb\`
- Windows: tag 推送后由 [Windows Release](https://github.com/sanhaikeji/yijian-mail/actions/workflows/windows-release.yml) 上传 \`*-setup.exe\`（约 8–10 分钟）

\`\`\`bash
bash scripts/install-linux-deps.sh
sudo dpkg -i yijian-mail_${VERSION}_amd64.deb
\`\`\`
EOF
PRERELEASE_ARGS=()
if [[ "$(bash scripts/release-prerelease-flag.sh "$VERSION")" == "true" ]]; then
  PRERELEASE_ARGS=(--prerelease)
fi
OFFICIAL_NOTES="releases/notes/${VERSION}.md"
if gh release view "$TAG" --repo sanhaikeji/yijian-mail &>/dev/null; then
  gh release upload "$TAG" "$DEB" --repo sanhaikeji/yijian-mail --clobber
  if ((${#PRERELEASE_ARGS[@]})); then
    gh release edit "$TAG" --repo sanhaikeji/yijian-mail --prerelease
  fi
  echo "已向已有 Release $TAG 上传 deb"
else
  CREATE_ARGS=(release create "$TAG" "$DEB" --repo sanhaikeji/yijian-mail --title "$TAG")
  if [[ -f "$OFFICIAL_NOTES" ]]; then
    CREATE_ARGS+=(--notes-file "$OFFICIAL_NOTES")
  else
    CREATE_ARGS+=(--notes-file "$NOTES_FILE")
  fi
  CREATE_ARGS+=("${PRERELEASE_ARGS[@]}")
  gh "${CREATE_ARGS[@]}"
  echo "已创建 Release $TAG"
fi
rm -f "$NOTES_FILE"