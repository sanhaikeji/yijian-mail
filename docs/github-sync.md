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

当前发布：**[v1.2.3](https://github.com/sanhaikeji/yijian-mail/releases/tag/v1.2.3)**（Linux deb：`releases/yijian-mail_1.2.3_amd64.deb`；Windows 安装包由 tag 触发 CI 上传）

直链下载 deb（推送到 GitHub 后）：

```bash
wget https://github.com/sanhaikeji/yijian-mail/releases/download/v1.2.3/yijian-mail_1.2.3_amd64.deb
bash -c 'curl -fsSL https://raw.githubusercontent.com/sanhaikeji/yijian-mail/main/scripts/install-linux-deps.sh | bash'
sudo dpkg -i yijian-mail_1.2.3_amd64.deb
```

## 发版（维护者必看）

**只推 Origin 不会触发 GitHub Release / Windows CI。** 打 tag 或发版时要同时推到 `github`：

```bash
npm run test:mail
bash scripts/push-remotes.sh vX.Y.Z    # 同时推 origin + github 的 main 与 tag
bash scripts/release-linux-from-agent.sh   # Linux：本地 ~1min 打 deb 并 gh 上传（推荐）
# 或：npm run build:deb && bash scripts/create-github-release.sh
```

在 **Cloud Agent / 本机 Linux** 上发版可先打 tag 推送，再执行 `release-linux-from-agent.sh`，无需等 GitHub Linux CI。Windows `Setup.exe` 仍由 tag 触发 [Windows Release](https://github.com/sanhaikeji/yijian-mail/actions/workflows/windows-release.yml) 上传。

或手动：`git push github main` 与 `git push github vX.Y.Z`。

当前：**[Releases](https://github.com/sanhaikeji/yijian-mail/releases)** · 最新见 `package.json` 版本号。