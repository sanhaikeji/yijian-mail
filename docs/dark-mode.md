# 深色模式（必须遵守）

驿简 Mail 以 **`html[data-theme="light"|"dark"]`** 为唯一主题开关，与系统 `prefers-color-scheme` 仅在首次无偏好时对齐。

## 设计 token

- 所有界面颜色、边框、阴影应使用 `:root` / `[data-theme="dark"]` 中的 **`--seed-*` → `--fg` / `--surface` / `--line`** 等变量，禁止在组件里写死 `#fff`、`#191919` 作为面板背景/正文色。
- 强调色用 `--accent`、`--seed-info`、`--seed-danger` 等，深色下对应 `*-dark` 种子已在 `index.html` 映射。

## 新增 UI 检查清单

1. 在 **浅色 + 深色** 各看一遍：侧栏、列表、阅读区、弹层（`popover` / `overlay` / `update-pop` / 命令面板 / 撰写）。
2. 图标描边用现有 `svg.ic` 与 `--fg-*`，不要用固定灰色 hex。
3. **HTML 邮件 iframe** 走 `buildMailHtmlDocument()`，深色时 `data-yijian-theme="dark"` + 反色画布；不要假设邮件正文与外壳同色。
4. 远程内容（邮件 HTML）允许反色等特殊处理，但 **应用 chrome** 必须 token 化。

## 性能与阻塞

- IMAP 同步、大批量列表 JSON、附件拉取等 **不得在 WebView 主线程长时间运行**；Rust 侧用 `spawn_blocking` / 异步 `api_request`，前端更新列表时分块 `requestAnimationFrame`。

## 验证码 AI（设置）

外观设置中的 **验证码提取 → AI** 使用用户自填的 OpenAI 兼容接口；设置项与提示文案须深浅色均可读（`.set-text` / `.set-hint` 使用 token）。

## 相关文件

| 文件 | 说明 |
|------|------|
| `index.html` | 主题变量、`setTheme()`、`refreshOpenMailHtmlFrames()` |
| `docs/mobile-ui.md` | 窄屏布局（同样适用深浅色） |