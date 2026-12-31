# 驿简 Mail

Linux 与 Windows 邮件客户端，界面参照 `index.html` 三栏设计，支持 **IMAP 收信** 与 **SMTP 发信**。

![连接邮箱](docs/screenshots/connect-mailbox.png)

## 能力

- 连接 QQ / 163 / Gmail / Outlook 或自定义 IMAP/SMTP
- 同步收件箱、已发送、草稿、归档、垃圾邮件、回收站（默认每文件夹最多 500 封，分块拉取；环境变量 `YIJIAN_SYNC_PER_FOLDER=0` 表示不限制）
- 阅读邮件、星标、归档/删除/垃圾、回复与写信（真实 SMTP）
- **桌面版无感更新**：启动时静默检查 GitHub Release，后台下载安装包；关闭应用后再次打开时自动安装（Windows 静默 NSIS；Linux 通过 `pkexec dpkg`，可能需输入一次系统密码）。可在「外观设置」关闭。
- 命令面板、主题与外观、键盘快捷键（与 UI 稿一致）

桌面版把邮箱密码和登录令牌放进系统密钥环（Linux Secret Service、Windows 凭据管理器）。密钥环不可用时，账户仍保存在本机配置目录，权限 600，不会写入仓库或上传。在线托管版继续按访问者隔离，不使用本机密钥环。

版本变更见 [CHANGELOG.md](CHANGELOG.md)；发版说明同步写在 `releases/notes/` 并会作为 GitHub Release 正文发布。

## 下载安装

按系统选择安装包，完整对照见 [docs/install.md](docs/install.md)。

| 系统 | 安装包 |
|------|--------|
| Ubuntu 24.04 及更新 | `yijian-mail_<版本>_amd64.deb` |
| Ubuntu 22.04 / Debian 12 | `yijian-mail_<版本>_amd64_ubuntu22.deb` |
| Ubuntu 20.04 | `yijian-mail_<版本>_amd64_focal.deb` |
| Windows 10/11 | `yijian-mail_<版本>_x64-setup.exe` |

请到 [GitHub Releases](https://github.com/sanhaikeji/yijian-mail/releases) 打开对应版本页面下载。`/releases/latest` 只指向最新正式版，预发布不会出现在那里。

Ubuntu 20.04 请使用 `_focal.deb`。已发布的 `v1.2.29` focal 包无法启动邮件服务；可用的 20.04 包会随下一次 tag 发布出现。Linux 安装细节见 [docs/debian-install.md](docs/debian-install.md)，Windows 见 [docs/windows-install.md](docs/windows-install.md)。

```bash
# Ubuntu 22.04+ 示例：先装运行依赖，再安装对应版本的 deb
sudo apt-get install -y libwebkit2gtk-4.1-0 libjavascriptcoregtk-4.1-0 libgtk-3-0 libayatana-appindicator3-1
sudo apt install ./yijian-mail_<版本>_amd64_ubuntu22.deb
```

## 仓库镜像

| 位置 | 地址 |
|------|------|
| **GitHub（国内推荐）** | https://github.com/sanhaikeji/yijian-mail |
| Origin / Grok Build | https://cursor.com/codebase/sanhaikeji/yijian-mail |

## 快速开始（开发）

```bash
npm install
npm run test:mail   # 本地 mock IMAP/SMTP：绑定 → 收件 → 发送 → 已发送
npm run dev
```

浏览器打开 **http://127.0.0.1:4317**，首次启动按引导填写邮箱与**客户端授权码**（多数服务商不能用网页登录密码）。

### SVG 图标双模式动画（实验室）

开发时可打开 [http://127.0.0.1:4317/icon-stroke-showcase.html](http://127.0.0.1:4317/icon-stroke-showcase.html)：默认静止线稿，每个图标可选 **循环** 或 **一次** 描边动画。清单与说明见 [docs/svg-icon-catalog.md](docs/svg-icon-catalog.md)。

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

同一进程在 `http://127.0.0.1:4317` 提供 API 与静态页面。这是在线服务模式，自定义 IMAP 仍受托管策略限制。桌面安装包不受这条限制。

## Windows 桌面

从对应版本的 GitHub Release 下载 `*-setup.exe`。说明见 [docs/windows-install.md](docs/windows-install.md)。

```powershell
npm run build:win   # 在 Windows 本机打包 NSIS
```

## 手机 / 窄屏 UI

同一套界面在宽度 **≤600px** 时切换为底栏导航 + 侧滑抽屉 + 全屏阅读，设计说明见 [docs/mobile-ui.md](docs/mobile-ui.md)。开发时 `npm run dev` 后用浏览器设备模式预览。

## Linux 桌面（Rust / Tauri，22.04 及更新）

邮件引擎由 **Rust**（`imap` + `lettre`）实现，打包为原生 **deb**：

```bash
sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev libssl-dev pkg-config

npm install
npm run build:deb
```

安装包发布在 GitHub Release，不再放进 git 仓库。

开发：

```bash
npm run tauri:dev   # Rust 后端 + Vite 前端
```

## Linux 桌面（Electron，Ubuntu 20.04）

```bash
npm run electron:dev
npm run build:electron:focal
```

## 界面与深色模式

所有面板、弹窗（含更新提示、设置、连接邮箱）须在 **浅色 / 深色** 下可用。颜色使用 CSS 变量，不得写死白底黑字。约定见 [docs/dark-mode.md](docs/dark-mode.md)；协作者/Agent 见 [AGENTS.md](AGENTS.md)。

## 架构

| 路径 | 说明 |
|------|------|
| `index.html` | UI 与前端逻辑 |
| `src-tauri/` | 22.04+ 与 Windows 桌面后端 |
| `server/` | 开发、在线服务与 Ubuntu 20.04 Electron 后端 |
| `vite.config.js` | 开发时把 `/api` 代理到 `127.0.0.1:4319` |

开发模式会同时启动 **API（4319）** 与 **Vite（4317）**；请始终通过 Vite 地址访问，以便前端调用 `/api`。
