#!/usr/bin/env bash
# 若系统有 mold 或 lld，则为当前 shell 设置 RUSTFLAGS，加快 release 链接阶段。
# 用法: source scripts/apply-fast-rust-linker.sh
set -eu
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  echo "请使用: source scripts/apply-fast-rust-linker.sh" >&2
  exit 1
fi
if [[ -n "${YIJIAN_SKIP_FAST_LINKER:-}" ]]; then
  return 0
fi
if command -v mold >/dev/null 2>&1; then
  export RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=-fuse-ld=mold"
  export RUSTDOCFLAGS="${RUSTDOCFLAGS:-} -C link-arg=-fuse-ld=mold"
elif command -v ld.lld >/dev/null 2>&1; then
  export RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=-fuse-ld=lld"
  export RUSTDOCFLAGS="${RUSTDOCFLAGS:-} -C link-arg=-fuse-ld=lld"
fi