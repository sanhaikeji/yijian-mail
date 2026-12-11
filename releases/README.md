# 发行包

预编译的 Linux **deb** 安装包（Tauri / Rust 邮件引擎，与当前 `package.json` 版本一致）。

| 文件 | 说明 |
|------|------|
| `yijian-mail_1.1.1_amd64.deb` | Ubuntu/Debian 64 位（包名 `yijian-mail`，SHA256 见下） |

SHA256：

```
e20d4c6a26762ef1d04fc82f37a44ca6dca4580527071fa71bd456c818a14d37
```

安装（只拉本目录，不要整仓克隆）：

```bash
origin auth login   # 已登录可跳过

git clone --depth 1 https://origin.cursor.com/sanhaikeji/yijian-mail.git yijian-mail
cd yijian-mail
bash scripts/install-linux-deps.sh   # WebKitGTK 4.1 等运行库
sudo dpkg -i releases/yijian-mail_1.1.1_amd64.deb
sudo apt-get install -f   # 仅当仍有缺包
```

`libwebkit2gtk-4.1-0` 装不上时见 [docs/debian-install.md](../docs/debian-install.md)。

HTTPS 拉不下来时：

```bash
origin repo clone sanhaikeji/yijian-mail
cd yijian-mail
sudo dpkg -i releases/yijian-mail_1.1.1_amd64.deb
```

自行从源码打包：

```bash
npm run build:deb
cp src-tauri/target/release/bundle/deb/*.deb releases/   # 建议重命名为 ASCII 文件名后再提交
```