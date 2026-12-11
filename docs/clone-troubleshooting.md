# 克隆太慢或卡在 Downloading pack 0%

**优先改用 GitHub**（同步完成后）：

```bash
git clone --depth 1 https://github.com/sanhaikeji/yijian-mail.git
cd yijian-mail
sudo dpkg -i releases/yijian-mail_1.1.1_amd64.deb
```

尚未推到 GitHub 时，维护者在本机执行 [github-sync.md](./github-sync.md) 里的 `git push github main`。

---

Origin 在国外，国内 `origin repo clone` 常因 **curl 过旧** 或 **多线程 git 协议** 表现为长期 `0 B/s`。

## 1. 只装客户端：下载 deb（推荐，约 2.8MB）

克隆成功后（或已有仓库）：

```bash
cd yijian-mail
origin auth login
bash scripts/download-deb.sh
sudo dpkg -i yijian-mail_1.1.1_amd64.deb
sudo apt-get install -f
```

`download-deb.sh` 走 Origin API 只拉 deb，不依赖完整 clone 进度条。

## 2. 升级 curl 后再克隆

警告里要求 **curl ≥ 7.75**（Ubuntu 20.04 自带 7.68 易卡死）：

```bash
sudo apt update
sudo apt install --only-upgrade curl
curl --version
```

## 3. 单连接浅克隆

```bash
origin auth login
origin auth setup-git

export GIT_HTTP_MAX_PARALLEL_REQUESTS=1
git -c http.version=HTTP/1.1 clone --depth 1 --progress \
  https://origin.cursor.com/sanhaikeji/yijian-mail.git yijian-mail
```

仍慢时换网络（手机热点 / 代理）再试。

## 4. 校验 deb（可选）

```bash
sha256sum -c <<'EOF'
e20d4c6a26762ef1d04fc82f37a44ca6dca4580527071fa71bd456c818a14d37  yijian-mail_1.1.1_amd64.deb
EOF
```

（若版本更新，以 `releases/README.md` 为准。）