# 驿简 Mail

Linux 邮件客户端，界面与交互**完全参照**仓库根目录的 `index.html`（驿简 Mail 三栏 UI 框架）。

## 功能概览

- **三栏布局**：功能栏（文件夹 / 标签）、邮件与对话列表、阅读线程
- **双视图**：邮件列表 / 对话视图切换
- **阅读**：线程展开、历史邮件、引用原文、附件下载提示
- **写信**：浮动写信窗（最小化、草稿、附件与链接占位）
- **命令面板**：`Ctrl+K` 搜索操作、文件夹与邮件
- **外观**：深浅主题、强调色、密度 / 圆角 / 动效 / 列表宽度（`localStorage` 持久化）
- **快捷键**：`/` 搜索、`J`/`K` 切换、`Enter` 打开、`C` 写信、`Esc` 关闭浮层

当前版本使用内置演示邮件数据（与 `index.html` 一致），便于本地体验完整 UI；接入真实邮箱时可替换数据层为 IMAP/SMTP 或后端 API。

## 浏览器开发

```bash
npm install
npm run dev
```

在浏览器打开开发服务器地址即可。

## Linux 桌面（Electron）

开发模式（Vite + Electron 窗口）：

```bash
npm install
npm run electron:dev
```

打包 Linux 安装包（AppImage / deb）：

```bash
npm run electron:pack
```

产物在 `release/` 目录。

## 项目结构

| 路径 | 说明 |
|------|------|
| `index.html` | 单页应用：样式、结构与全部前端逻辑 |
| `vite.config.js` | 开发与静态构建 |
| `electron/main.cjs` | Electron 主进程 |

## 参考设计

原始设计稿即 `index.html` 单文件，包含完整 CSS 与设计令牌、图标 sprite 与 `MailUI` 调试接口（浏览器控制台可访问 `window.MailUI`）。