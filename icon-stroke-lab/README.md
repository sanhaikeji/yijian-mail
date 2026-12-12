# SVG 图标动画实验室

仅展示页，不依赖邮件 API。

## 本机打开（解决 localhost:4317 连接被拒绝）

在**你自己的电脑**上执行（先安装 Node.js）：

```bash
git clone https://github.com/sanhaikeji/yijian-mail.git
cd yijian-mail/icon-stroke-lab
PORT=4317 node server.js
```

浏览器打开：**http://localhost:4317/**（根路径就是实验室，无需 `/icon-stroke-showcase.html`）。

若 4317 已被占用，可改用 `PORT=4320 node server.js`，然后访问对应端口。

## 在完整驿简 Mail 仓库里

```bash
npm run dev
```

打开 http://localhost:4317/icon-stroke-showcase.html