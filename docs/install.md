# 下载哪个安装包

从 [GitHub Releases](https://github.com/sanhaikeji/yijian-mail/releases) 下载与系统匹配的文件。不要只看 `/releases/latest`：预发布版本不会成为 Latest，而当前 Latest 仍可能是较旧的正式版。

| 系统 | 下载文件 | 说明 |
|------|----------|------|
| Ubuntu 24.04 / 较新的 Linux | `yijian-mail_<版本>_amd64.deb` | Tauri 桌面版，需要 WebKitGTK 4.1 |
| Ubuntu 22.04 / Debian 12 | `yijian-mail_<版本>_amd64_ubuntu22.deb` | 同样是 Tauri，但在 22.04 上构建，避免 GLIBC 2.39 |
| Ubuntu 20.04 | `yijian-mail_<版本>_amd64_focal.deb` | Electron 桌面版，内置 Chromium，不需要 WebKitGTK 4.1 |
| Windows 10/11 | `yijian-mail_<版本>_x64-setup.exe` | Tauri + WebView2 |

把上表里的 `<版本>` 换成该 Release 标题中的版本号，例如 `1.3.0-rc.26`。

## 20.04 包什么时候能用

Ubuntu 20.04 不能安装 Tauri 包：系统源没有 `libwebkit2gtk-4.1-0`。

已经发布的 `v1.2.29` 带有 `_focal.deb`，但那个包没有打进邮件服务需要的文件，启动后邮件服务不会起来。修好后的 20.04 包要等**下一次打 tag 的 Release** 才会自动构建并挂上去。在那之前，20.04 用户还没有可用的当前版本安装包。

安装步骤见 [debian-install.md](debian-install.md) 和 [windows-install.md](windows-install.md)。
