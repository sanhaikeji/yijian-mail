# 驿简 Mail — Agent 说明

## 深色模式（硬性要求）

任何 UI、弹窗、设置项、toast、更新提示、账户向导 **都必须** 在浅色与深色下可读。实现规则见 **[docs/dark-mode.md](docs/dark-mode.md)**。改 `index.html` 样式时禁止新增未经 token 化的背景/文字 hex。

## 性能

- 邮件同步、列表拉取、账户连接、附件下载：后端走阻塞线程，前端避免一次性塞入超大数组（列表 API 不带 HTML 正文，打开邮件再 `GET /mail/{id}`）。
- 用户感知卡顿优先查：是否在主线程解析巨大 JSON、是否同步时重绘整列表动画。

## 发布

版本号：`package.json`、`src-tauri/Cargo.toml`、`tauri.conf.json`、`public/app-version.json`。

**打 tag 后必须发布可安装包**（仅 push tag 不够，应用内更新读 GitHub Releases 资源）：

1. `bash scripts/push-remotes.sh vX.Y.Z` — 会推送 tag 并运行 `scripts/publish-github-release.sh`（构建 deb + 创建/上传到 Release）。
2. Windows `*-setup.exe` 由 CI [Windows Release](https://github.com/sanhaikeji/yijian-mail/actions/workflows/windows-release.yml) 在 tag 推送后上传。
3. 可将 `releases/yijian-mail_*_amd64.deb` 提交进仓库，便于 `raw` 直链安装。

## 架构速览

- 桌面：`src-tauri` + `index.html`（`api_request` / `save_mail_attachment`）
- 开发：`server/` + Vite `4317`