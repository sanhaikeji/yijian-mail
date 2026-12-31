# 安装 deb（依赖与排错）

驿简 Mail 桌面版基于 **Tauri 2**，运行时需要系统里的 **WebKitGTK 4.1**（包名 `libwebkit2gtk-4.1-0`）。  
安装包本身不包含 WebKit，需用系统包管理器安装。

## 推荐顺序（Ubuntu / Debian）

```bash
# 1. 先装运行依赖（会尝试开启 Ubuntu universe 源）
bash scripts/install-linux-deps.sh

# 2. 再装 deb
sudo dpkg -i yijian-mail_<版本>_amd64.deb
# 若仍有缺包提示：
sudo apt-get install -f
```

## 错误：`依赖: libwebkit2gtk-4.1-0 但无法安装它`

常见原因：

| 情况 | 处理 |
|------|------|
| **未开启 universe**（Ubuntu 22.04+） | `sudo add-apt-repository universe && sudo apt update`，再执行 `scripts/install-linux-deps.sh` |
| **发行版过旧**（如 Ubuntu 20.04、Debian 11 及更早） | 官方源**没有** 4.1，无法用本 deb，见下文「旧系统」 |
| **仅 main 源 / 镜像未同步** | `sudo apt update` 后重试；或换官方/清华等镜像 |

手动安装依赖（22.04 / 24.04 等）：

```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-0 libjavascriptcoregtk-4.1-0 \
  libgtk-3-0 libayatana-appindicator3-1
```

然后：

```bash
sudo dpkg -i ~/下载/yijian-mail_<版本>_amd64.deb
```

## `GLIBC_2.39 not found` / 较旧 Ubuntu（22.04）

在 **Ubuntu 24.04** 或更新 CI 上打的 `yijian-mail_*_amd64.deb` 可能依赖 **GLIBC 2.39+**，在 **Ubuntu 22.04** 上会无法启动。

请到同一版本的 [GitHub Release](https://github.com/sanhaikeji/yijian-mail/releases) 下载带 **`_ubuntu22`** 后缀的 deb，例如：

- `yijian-mail_1.2.29_amd64_ubuntu22.deb`

该包在 `ubuntu-22.04` 上构建，一般可在 **22.04 / Debian 12** 上使用（仍需 WebKitGTK **4.1**）。

本地复现（需 Docker 或 ubuntu-22.04 机器）：

```bash
git checkout v1.2.29
DEB_LEGACY_SUFFIX=_ubuntu22 npm run build:deb
```

也可在仓库 Actions 里手动运行 **Linux Release (Ubuntu 22.04 legacy)** 工作流。

## Ubuntu 20.04（focal）桌面 deb

20.04 官方源**没有** WebKitGTK 4.1，**不能**安装 Tauri 版 `yijian-mail_*_amd64.deb`。

请使用 **Electron focal 专包**（文件名含 **`_focal`**）：

```bash
sudo apt-get install -y libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0
sudo apt install ./yijian-mail_<版本>_amd64_focal.deb
```

该包在仍受支持的 GitHub runner 上构建，并在 Ubuntu 20.04 容器里做启动检查。包内自带 Chromium，从应用菜单打开「驿简 Mail」即可。

已发布的 `v1.2.29` focal 包无法启动邮件服务。请使用包含本次修复之后的 Release 所附 `_focal.deb`。各系统该下哪个文件，见 [install.md](install.md)。

说明：

- 与 Tauri 版共用 `~/.config/yijian-mail` 账户配置；**Gmail 请用应用专用密码**（focal 包不走 Rust OAuth 一键登录）。
- 在仓库 **Actions → Linux Release (Ubuntu 20.04 focal / Electron)** 可重新打出指定版本的 `_focal.deb`。

## 旧系统（没有 libwebkit2gtk-4.1-0、也不用 deb）

Tauri v2 **不能**链接到 WebKit 4.0。若 `apt-cache policy libwebkit2gtk-4.1-0` 显示无候选版本，且暂不安装 focal deb，请任选其一：

1. **浏览器 + Node 后端**（功能完整，不依赖 WebKit 系统库）  
   ```bash
   git clone --depth 1 https://github.com/sanhaikeji/yijian-mail.git
   cd yijian-mail
   npm install
   npm run dev
   ```  
   打开 http://127.0.0.1:4317

2. **升级系统**到 Ubuntu 22.04+ 或 Debian 12+，再按上文安装 deb。

3. **自行打包**（在目标系统上 `npm run build:deb`），见 [README](../README.md#linux-桌面rust--tauri推荐)。

## 验证依赖是否可用

```bash
apt-cache policy libwebkit2gtk-4.1-0
```

应看到 **Candidate** 非 `(none)`。

## 升级（不必先卸载）

```bash
sudo apt install ./yijian-mail_<新版本>_amd64.deb
# 或
sudo dpkg -i yijian-mail_<新版本>_amd64.deb && sudo apt-get install -f
```

会**就地覆盖**旧包，配置在 `~/.config` 等用户目录，无需 `apt remove`。请只下载**与 Release 标题同版本号**的 deb（例如 v1.2.27 页只下 `yijian-mail_1.2.27_amd64.deb`）。

## 安装后点菜单没反应 / 无法打开（Ubuntu 22.04 最常见）

1. **在终端运行**（能看到具体报错）：
   ```bash
   yijian-mail
   ```
2. 若出现 **`version 'GLIBC_2.39' not found`**（或类似 GLIBC 版本错误）  
   说明你装的是为 **Ubuntu 24.04+** 打的 `yijian-mail_*_amd64.deb`。在 **22.04** 上请改装：
   ```bash
   sudo apt remove yijian-mail
   sudo apt install ./yijian-mail_<版本>_amd64_ubuntu22.deb
   ```
   到 [GitHub Releases](https://github.com/sanhaikeji/yijian-mail/releases) 下载带 **`_ubuntu22`** 后缀的包（与版本号一致）。
3. 若报 **WebKit / libwebkit2gtk-4.1-0**，先执行上文 `scripts/install-linux-deps.sh` 或手动 `apt install libwebkit2gtk-4.1-0`，再重装 deb。
4. 若你本意使用 **20.04 的 Electron 包**（`*_focal.deb`）却在 22.04 上异常，可改用 **`_ubuntu22`** 的 Tauri 版（功能更全，含 Gmail 浏览器登录）。

## 其他提示

- `dpkg` 提示「选中 yijian-mail 而非 '…/yijian-mail_….deb'」是正常的：你已装过同名包，会走升级逻辑。
- 安装后从菜单找 **驿简 Mail**，或终端执行 `yijian-mail`（具体以 deb 内 desktop 文件为准）。