#!/usr/bin/env bash
# 将已有 GitHub Release 标为预发布（beta/rc/alpha tag 用）。
set -euo pipefail
TAG="${1:?用法: mark-release-prerelease.sh v1.3.0-rc.2}"
gh release edit "$TAG" --repo sanhaikeji/yijian-mail --prerelease
echo "已将 $TAG 标为 Pre-release"