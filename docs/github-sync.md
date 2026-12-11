# 与 GitHub 仓库同步

GitHub（国内一般更快）：**https://github.com/sanhaikeji/yijian-mail**

Origin（Cursor 源码）：**https://cursor.com/codebase/sanhaikeji/yijian-mail**

## 首次：把 Origin 上的代码推到 GitHub

在已能访问 Origin 的机器上（本机已 `origin auth login`）：

```bash
# 任选一种方式拿到代码
origin repo clone sanhaikeji/yijian-mail
# 或浅克隆：
# git clone --depth 1 https://origin.cursor.com/sanhaikeji/yijian-mail.git yijian-mail

cd yijian-mail
git remote add github https://github.com/sanhaikeji/yijian-mail.git
git push -u github main
```

使用 SSH：

```bash
git remote add github git@github.com:sanhaikeji/yijian-mail.git
git push -u github main
```

推送成功后，GitHub 上会有完整源码和 `releases/yijian-mail_1.1.1_amd64.deb`。

## 日常：从 GitHub 拉取 / 安装（推荐给国内用户）

```bash
git clone --depth 1 https://github.com/sanhaikeji/yijian-mail.git
cd yijian-mail
sudo dpkg -i releases/yijian-mail_1.1.1_amd64.deb
sudo apt-get install -f
```

只下载 deb（浏览器或 wget，需先完成上面的推送）：

```bash
wget https://github.com/sanhaikeji/yijian-mail/raw/main/releases/yijian-mail_1.1.1_amd64.deb
sudo dpkg -i yijian-mail_1.1.1_amd64.deb
```

## GitHub Release

当前发布：**[v1.2.1](https://github.com/sanhaikeji/yijian-mail/releases/tag/v1.2.1)**（含 **Windows `*-setup.exe`**；Linux deb 仍为 `releases/yijian-mail_1.1.1_amd64.deb`，可本地 `npm run build:deb` 打 1.2.1）

直链下载 deb（无需整仓克隆）：

```bash
wget https://github.com/sanhaikeji/yijian-mail/releases/download/v1.1.1/yijian-mail_1.1.1_amd64.deb
bash -c 'curl -fsSL https://raw.githubusercontent.com/sanhaikeji/yijian-mail/main/scripts/install-linux-deps.sh | bash'
sudo dpkg -i yijian-mail_1.1.1_amd64.deb
```

维护者在本地打新 Release：`gh release create vX.Y.Z releases/yijian-mail_X.Y.Z_amd64.deb --title "…" --notes "…"`