#!/usr/bin/env bash
# 将当前分支推送到 sanhaikeji/yijian-mail（需已配置 GitHub 凭据）。
set -euo pipefail

GITHUB_URL="${GITHUB_URL:-https://github.com/sanhaikeji/yijian-mail.git}"
REMOTE_NAME="${REMOTE_NAME:-github}"

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "请在 yijian-mail 仓库根目录运行" >&2
  exit 1
fi

if git remote get-url "$REMOTE_NAME" >/dev/null 2>&1; then
  git remote set-url "$REMOTE_NAME" "$GITHUB_URL"
else
  git remote add "$REMOTE_NAME" "$GITHUB_URL"
fi

git push -u "$REMOTE_NAME" "$(git branch --show-current)"
echo "已推送到 $GITHUB_URL"