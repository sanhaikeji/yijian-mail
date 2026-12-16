# 驿简 Mail

Linux 邮件客户端，界面参照 `index.html` 三栏设计，支持 **IMAP 收信** 与 **SMTP 发信**。

## 能力

- 连接 QQ / 163 / Gmail / Outlook 或自定义 IMAP/SMTP
- 同步收件箱、已发送、草稿、归档、垃圾邮件、回收站（默认每文件夹最多 500 封，分块拉取；环境变量 `YIJIAN_SYNC_PER_FOLDER=0` 表示不限制）
- 阅读邮件、星标、归档/删除/垃圾、回复与写信（真实 SMTP）
- **桌面版无感更新**：启动时静默检查 GitHub Release，后台下载安装包；关闭应用后再次打开时自动安装（Windows 静默 NSIS；Linux 通过 `pkexec dpkg`，可能需输入一次系统密码）。可在「外观设置」关闭。
- 命令面板、主题与外观、键盘快捷键（与 UI 稿一致）

账户密码保存在本机 `~/.config/yijian-mail/account.json`（权限 600），不会写入仓库或上传。

版本变更见 [CHANGELOG.md](CHANGELOG.md)；发版说明同步写在 `releases/notes/` 并会作为 GitHub Release 正文发布。

## 仓库镜像

| 位置 | 地址 |
|------|------|
| **GitHub（国内推荐）** | https://github.com/sanhaikeji/yijian-mail |
| Origin / Grok Build | https://cursor.com/codebase/sanhaikeji/yijian-mail |

GitHub 若还是空仓库，请在本机执行一次推送，见 [docs/github-sync.md](docs/github-sync.md)。

### 国内安装 deb（优先走 GitHub）

桌面 deb 依赖 **WebKitGTK 4.1**（`libwebkit2gtk-4.1-0`）。若 `dpkg` 报该包无法安装，见 [docs/debian-install.md](docs/debian-install.md)。

**Ubuntu 20.04** 请使用 Electron 专包（文件名 `*_amd64_focal.deb`，无需 WebKit 4.1）：在 **Actions → Linux Release (Ubuntu 20.04 focal / Electron)** 打出，或于 focal 机器执行 `npm run build:electron:focal`。

```bash
git clone --depth 1 https://github.com/sanhaikeji/yijian-mail.git
cd yijian-mail
bash scripts/install-linux-deps.sh
sudo dpkg -i releases/yijian-mail_1.1.1_amd64.deb
sudo apt-get install -f
```

或只下安装包（需先克隆仓库以运行依赖脚本，或按文档手动 `apt install libwebkit2gtk-4.1-0`）：

```bash
wget https://github.com/sanhaikeji/yijian-mail/raw/main/releases/yijian-mail_1.1.1_amd64.deb
# Ubuntu 22.04+ 示例：
sudo add-apt-repository universe && sudo apt update
sudo apt-get install -y libwebkit2gtk-4.1-0 libjavascriptcoregtk-4.1-0 libgtk-3-0 libayatana-appindicator3-1
sudo dpkg -i yijian-mail_1.1.1_amd64.deb
```

打 deb / CI 编译加速说明见 [docs/build-performance.md](docs/build-performance.md)。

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

同一进程在 `http://127.0.0.1:4317` 提供 API 与静态页面。

## Windows 桌面

从 GitHub [Releases](https://github.com/sanhaikeji/yijian-mail/releases) 下载 `*-setup.exe`（由 CI 构建）。说明见 [docs/windows-install.md](docs/windows-install.md)。

```powershell
npm run build:win   # 在 Windows 本机打包 NSIS
```

## 手机 / 窄屏 UI

同一套界面在宽度 **≤600px** 时切换为底栏导航 + 侧滑抽屉 + 全屏阅读，设计说明见 [docs/mobile-ui.md](docs/mobile-ui.md)。开发时 `npm run dev` 后用浏览器设备模式预览。

## Linux 桌面（Rust / Tauri，推荐）

邮件引擎由 **Rust**（`imap` + `lettre`）实现，打包为原生 **deb**：

```bash
# 构建依赖（Ubuntu/Debian）
sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev libssl-dev pkg-config

npm install
npm run build:deb
```

仓库内已附带当前版本的 deb：`releases/yijian-mail_1.1.1_amd64.deb`

**不要整仓 `origin repo clone`。** 安装包只有约 2.8MB，用浅克隆 + 稀疏检出只拉 `releases/`：

```bash
origin auth login   # 已登录可跳过

# 浅克隆即可（约数 MB）。不要加 --sparse：部分 Git 会把 URL 当成目录而失败。
git clone --depth 1 https://origin.cursor.com/sanhaikeji/yijian-mail.git yijian-mail
cd yijian-mail
sudo dpkg -i releases/yijian-mail_1.1.1_amd64.deb
# 缺依赖时：
sudo apt-get install -f
```

克隆卡在 `Downloading pack: 0%` 时，见 [docs/clone-troubleshooting.md](docs/clone-troubleshooting.md)（先升级 curl，再单连接浅克隆）。

若提示无法访问该地址，改用已登录的 Origin CLI：

```bash
origin repo clone sanhaikeji/yijian-mail
cd yijian-mail
sudo dpkg -i releases/yijian-mail_1.1.1_amd64.deb
```

本地重新打包后，安装包在 `releases/`（构建产物在 `src-tauri/target/release-small/bundle/deb/`）。

开发：

```bash
npm run tauri:dev   # Rust 后端 + Vite 前端
```

## Linux 桌面（Electron，可选）

```bash
npm run electron:dev
npm run electron:pack
```

## 界面与深色模式

所有面板、弹窗（含更新提示、设置、连接邮箱）须在 **浅色 / 深色** 下可用。颜色使用 CSS 变量，不得写死白底黑字。约定见 [docs/dark-mode.md](docs/dark-mode.md)；协作者/Agent 见 [AGENTS.md](AGENTS.md)。

## 架构

| 路径 | 说明 |
|------|------|
| `index.html` | UI 与前端逻辑 |
| `server/` | Express API、`imapflow`、`nodemailer` |
| `vite.config.js` | 开发时把 `/api` 代理到 `127.0.0.1:4319` |

开发模式会同时启动 **API（4319）** 与 **Vite（4317）**；请始终通过 Vite 地址访问，以便前端调用 `/api`。