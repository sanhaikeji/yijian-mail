# 发行包

Linux **deb** 与 Windows **setup.exe** 挂在 [GitHub Releases](https://github.com/sanhaikeji/yijian-mail/releases)。每个 tag 应同时有：

- `yijian-mail_<版本>_amd64.deb`（Ubuntu 24.04 及更新）
- `yijian-mail_<版本>_amd64_ubuntu22.deb`（Ubuntu 22.04 / Debian 12）
- `yijian-mail_<版本>_amd64_focal.deb`（Ubuntu 20.04）
- `yijian-mail_<版本>_x64-setup.exe`（Windows）

对照表见 [docs/install.md](../docs/install.md)。

本地 `npm run build:deb` 会生成 `releases/yijian-mail_<package.json版本>_amd64.deb`（已加入 `.gitignore`，不再提交进 git，避免发版时把历史包一并上传）。

## 安装 / 升级

```bash
# 从 Release 下载对应版本的 deb 后：
bash scripts/install-linux-deps.sh   # 首次：WebKitGTK 4.1 等
sudo apt install ./yijian-mail_<版本>_amd64.deb
```

**不必先卸载旧版** — 同名 deb 会就地升级。详见 [docs/debian-install.md](../docs/debian-install.md)。

## 浅克隆只拉 deb（可选）

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/sanhaikeji/yijian-mail.git
cd yijian-mail
git sparse-checkout set releases
```

更推荐直接用 Release 页的 `releases/download/vX.Y.Z/...` 链接。