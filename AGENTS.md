# 驿简 Mail — Agent 说明

## 深色模式（硬性要求）

任何 UI、弹窗、设置项、toast、更新提示、账户向导 **都必须** 在浅色与深色下可读。实现规则见 **[docs/dark-mode.md](docs/dark-mode.md)**。改 `index.html` 样式时禁止新增未经 token 化的背景/文字 hex。

## 性能

- 邮件同步、列表拉取、账户连接、附件下载：后端走阻塞线程，前端避免一次性塞入超大数组（列表 API 不带 HTML 正文，打开邮件再 `GET /mail/{id}`）。
- 用户感知卡顿优先查：是否在主线程解析巨大 JSON、是否同步时重绘整列表动画。

## 发布

版本号：`package.json`、`src-tauri/Cargo.toml`、`tauri.conf.json`、`public/app-version.json`。用户期望修好后自动 tag + GitHub Release（见用户 memory）。

## 架构速览

- 桌面：`src-tauri` + `index.html`（`api_request` / `save_mail_attachment`）
- 开发：`server/` + Vite `4317`