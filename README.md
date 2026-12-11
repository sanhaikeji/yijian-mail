# 驿简 Mail

Linux 邮件客户端，界面参照 `index.html` 三栏设计，支持 **IMAP 收信** 与 **SMTP 发信**。

## 能力

- 连接 QQ / 163 / Gmail / Outlook 或自定义 IMAP/SMTP
- 同步收件箱、已发送、草稿、归档、垃圾邮件、回收站
- 阅读邮件、星标、归档/删除/垃圾、回复与写信（真实 SMTP）
- 命令面板、主题与外观、键盘快捷键（与 UI 稿一致）

账户密码保存在本机 `~/.config/yijian-mail/account.json`（权限 600），不会写入仓库或上传。

## 快速开始

```bash
npm install
npm run dev
```

浏览器打开 **http://127.0.0.1:4317**，首次启动按引导填写邮箱与**客户端授权码**（多数服务商不能用网页登录密码）。

### 常见邮箱

| 类型 | 说明 |
|------|------|
| QQ 邮箱 | 设置 → 账户 → 开启 IMAP/SMTP，使用授权码 |
| 网易 163 | 开启客户端授权密码 |
| Gmail | 应用专用密码 |
| Outlook | 确认 SMTP 已启用 |

## 生产 / 单机运行

```bash
npm run build
npm start
```

同一进程在 `http://127.0.0.1:4317` 提供 API 与静态页面。

## Linux 桌面（Electron）

```bash
npm run electron:dev    # 开发：API + Vite + 窗口
npm run electron:pack   # 打包 AppImage / deb
```

## 架构

| 路径 | 说明 |
|------|------|
| `index.html` | UI 与前端逻辑 |
| `server/` | Express API、`imapflow`、`nodemailer` |
| `vite.config.js` | 开发时把 `/api` 代理到 `127.0.0.1:4319` |

开发模式会同时启动 **API（4319）** 与 **Vite（4317）**；请始终通过 Vite 地址访问，以便前端调用 `/api`。