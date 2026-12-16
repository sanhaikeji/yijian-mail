# 编译与打包速度

## Release 配置（默认）

`npm run build:deb` / `build:win` 使用 **`release-small`**：`opt-level = "z"`、thin LTO、`codegen-units = 1`、`panic = "abort"`、strip。安装包比默认 `release` 小，编译更慢。

只想快速编译、不打安装包时仍用默认 `profile.release`（thin LTO、`codegen-units = 16`）：

```bash
cd src-tauri && cargo build --release
```

## 本地打 deb

1. 一次性安装构建依赖（含 mold，若 apt 可用）：

   ```bash
   bash scripts/install-linux-build-deps.sh
   ```

2. 打 deb 前启用快速链接器（`build:deb` 已自动 `source`）：

   ```bash
   source scripts/apply-fast-rust-linker.sh
   npm run build:deb
   ```

3. **按 tag 打 deb**（`build-deb-at-tag.sh`）会：
   - 复用仓库根目录的 `src-tauri/target`（不每个 worktree 冷启动）
   - 若 `package-lock.json` 与主仓库一致，复用 `node_modules`，跳过 `npm ci`

## CI

- Linux / Windows workflow 使用 `swatinem/rust-cache` 与固定 `shared-key`，tag 之间复用依赖编译缓存。
- Linux 额外安装 **mold** 并设置 `RUSTFLAGS` 缩短链接阶段。

## 关闭快速链接器

```bash
export YIJIAN_SKIP_FAST_LINKER=1
npm run build:deb
```