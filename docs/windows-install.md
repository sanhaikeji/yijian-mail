# Windows 安装

驿简 Mail 桌面版在 Windows 上使用 **Tauri 2 + WebView2**（Windows 10/11 一般已内置 WebView2 运行时）。

## 下载（GitHub Release）

在 [Releases](https://github.com/sanhaikeji/yijian-mail/releases) 页面下载：

| 文件 | 说明 |
|------|------|
| `yijian-mail_1.2.1_x64-setup.exe` | NSIS 安装程序（推荐，见 [v1.2.1](https://github.com/sanhaikeji/yijian-mail/releases/tag/v1.2.1)） |
| `yijian-mail_1.1.1_amd64.deb` | Linux deb（勿在 Windows 使用） |

若 Release 中尚未出现 `.exe`，说明 Windows 包正在 [Actions](https://github.com/sanhaikeji/yijian-mail/actions) 中构建；构建完成后会挂到对应 tag 的 Release。

## 安装步骤

1. 双击 `*-setup.exe`，按向导安装。
2. 首次启动在「连接邮箱」中填写 IMAP/SMTP（与 Linux 版相同，配置保存在用户目录）。
3. 左下角蓝色 **更新** 入口：启动时自动对照 [GitHub Releases](https://github.com/sanhaikeji/yijian-mail/releases) 检查新版本；有新版本会高亮，点按可下载安装包（在系统浏览器打开）。
4. 若提示缺少 WebView2，按向导安装 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。

## 自行打包（Windows 本机）

```powershell
git clone https://github.com/sanhaikeji/yijian-mail.git
cd yijian-mail
npm ci
npm run build
npm run tauri build -- --bundles nsis
```

产物：`src-tauri\target\release\bundle\nsis\` 下的安装包。

## 开发

```powershell
npm install
npm run tauri:dev
```