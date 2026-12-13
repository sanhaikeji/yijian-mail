# 发行包

预编译的 Linux **deb** 安装包（Tauri / Rust 邮件引擎，与当前 `package.json` 版本一致）。

| 文件 | 说明 |
|------|------|
| `yijian-mail_1.2.9_amd64.deb` | **当前推荐**（删除修复、无感更新、全量同步） |
| `yijian-mail_1.2.8_amd64.deb` | 无感更新（下次启动安装） |
| `yijian-mail_1.2.7_amd64.deb` | 全量 IMAP 同步 + HTML 正文 |
| `yijian-mail_1.2.4_amd64.deb` | 更早版本 |

完整 Windows `.exe` 与各版本 deb 见 [GitHub Releases](https://github.com/sanhaikeji/yijian-mail/releases)。

安装（只拉本目录，不要整仓克隆）：

```bash
origin auth login   # 已登录可跳过

git clone --depth 1 https://origin.cursor.com/sanhaikeji/yijian-mail.git yijian-mail
cd yijian-mail
bash scripts/install-linux-deps.sh   # WebKitGTK 4.1 等运行库
sudo dpkg -i releases/yijian-mail_1.2.9_amd64.deb
sudo apt-get install -f   # 仅当仍有缺包
```

`libwebkit2gtk-4.1-0` 装不上时见 [docs/debian-install.md](../docs/debian-install.md)。

HTTPS 拉不下来时：

```bash
origin repo clone sanhaikeji/yijian-mail
cd yijian-mail
sudo dpkg -i releases/yijian-mail_1.2.9_amd64.deb
```

自行从源码打包：

```bash
npm run build:deb
# 输出：releases/yijian-mail_<version>_amd64.deb
```
