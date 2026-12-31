import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import {
  clearAccount,
  loadAccount,
  saveAccount,
  switchAccount,
  removeAccount,
  listAccounts,
  PRESETS,
} from "./config.js";
import { rejectUntrustedWrite } from "./security.js";
import { requireApiViewer } from "./auth.js";
import { applyHostedMailPolicy, validateMailEndpoints } from "./mail-host-policy.js";
import { humanizeMailError } from "./mail-errors.js";
import { allowSync } from "./rate-limit.js";
import { getViewerId, runWithViewer } from "./viewer-context.js";
import * as mail from "./mail-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");
const PORT = Number(
  process.env.PORT || (process.env.NODE_ENV === "production" ? 4317 : 4319),
);

const app = express();
app.use(express.json({ limit: "32mb" }));
app.use(rejectUntrustedWrite);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/presets", (_req, res) => {
  res.json(PRESETS);
});

const api = express.Router();
api.use(requireApiViewer);

function asViewer(handler) {
  return (req, res, next) => {
    const id = req.yijianViewerId || "dev-local";
    runWithViewer(id, () => {
      try {
        Promise.resolve(handler(req, res, next)).catch(next);
      } catch (err) {
        next(err);
      }
    });
  };
}

api.get("/account/status", asViewer((_req, res) => {
  try {
    res.json(mail.status());
  } catch (err) {
    res.status(500).json({ error: err.message || "无法读取账户" });
  }
}));

api.post("/account", asViewer(async (req, res) => {
  try {
    const body = req.body || {};
    const preset = body.preset || "custom";
    const base = PRESETS[preset] || PRESETS.custom;
    let account = {
      preset,
      email: String(body.email || "").trim(),
      password: String(body.password || ""),
      displayName: String(body.displayName || "").trim(),
      imap: {
        host: body.imap?.host || base.imap.host,
        port: Number(body.imap?.port || base.imap.port),
        secure: body.imap?.secure ?? base.imap.secure,
      },
      smtp: {
        host: body.smtp?.host || base.smtp.host,
        port: Number(body.smtp?.port || base.smtp.port),
        secure: body.smtp?.secure ?? base.smtp.secure,
      },
    };
    account = applyHostedMailPolicy(account);
    if (!account.email || !account.password) {
      res.status(400).json({ error: "请填写邮箱与密码（或授权码）" });
      return;
    }
    if (!account.imap.host || !account.smtp.host) {
      res.status(400).json({ error: "请填写 IMAP 与 SMTP 服务器" });
      return;
    }
    await validateMailEndpoints(account);
    await mail.testConnection(account);
    saveAccount(account);
    const sync = await mail.syncAll();
    res.json({ ok: true, ...mail.status(), sync });
  } catch (err) {
    res.status(400).json({ error: humanizeMailError(err) || "连接失败" });
  }
}));

api.delete("/account", asViewer((_req, res) => {
  try {
    clearAccount();
    mail.resetMailCache();
    res.json({ ok: true, configured: false });
  } catch (err) {
    res.status(500).json({ error: err.message || "断开失败" });
  }
}));

api.get("/accounts", asViewer((_req, res) => {
  try {
    res.json({ accounts: listAccounts() });
  } catch (err) {
    res.status(500).json({ error: err.message || "无法读取账户" });
  }
}));

api.post("/accounts/switch", asViewer(async (req, res) => {
  try {
    const id = String(req.body?.id || "").trim();
    if (!id) {
      res.status(400).json({ error: "缺少账户 id" });
      return;
    }
    switchAccount(id);
    res.json({ ok: true, status: mail.status() });
  } catch (err) {
    res.status(400).json({ error: err.message || "切换失败" });
  }
}));

api.delete("/accounts/:id", asViewer(async (req, res) => {
  try {
    removeAccount(req.params.id);
    mail.resetMailCache();
    let sync = null;
    if (loadAccount()) {
      sync = await mail.syncAll();
    }
    res.json({ ok: true, configured: !!loadAccount(), status: mail.status(), sync });
  } catch (err) {
    res.status(400).json({ error: err.message || "移除失败" });
  }
}));

api.post("/sync", asViewer(async (_req, res) => {
  if (!allowSync(getViewerId())) {
    res.status(429).json({ error: "同步过于频繁，请稍后再试" });
    return;
  }
  try {
    const sync = await mail.syncAll();
    res.json({ ok: true, ...sync, status: mail.status() });
  } catch (err) {
    const code = err.code === "NO_ACCOUNT" ? 401 : 502;
    res.status(code).json({ error: humanizeMailError(err) || "同步失败" });
  }
}));

api.get("/mail", asViewer((req, res) => {
  try {
    if (!loadAccount()) {
      res.status(401).json({ error: "尚未配置邮箱", mails: [] });
      return;
    }
  } catch (err) {
    res.status(500).json({ error: err.message || "无法读取账户", mails: [] });
    return;
  }
  const list = mail.getMails({
    folder: req.query.folder || "inbox",
    label: req.query.label || null,
    filter: req.query.filter || "all",
    query: req.query.query || "",
    view: req.query.view || "mail",
  });
  res.json({ mails: list, status: mail.status() });
}));

api.get("/mail/:id", asViewer(async (req, res) => {
  try {
    const item = await mail.getMailDetail(req.params.id);
    if (!item) {
      res.status(404).json({ error: "邮件不存在" });
      return;
    }
    res.json({ mail: item });
  } catch (err) {
    res.status(502).json({ error: err.message || "加载失败" });
  }
}));

api.get("/mail/:id/inline", asViewer(async (req, res) => {
  try {
    const cid = String(req.query.cid || "").trim();
    if (!cid) {
      res.status(400).json({ error: "缺少 cid 参数" });
      return;
    }
    const { data, contentType } = await mail.fetchMailInline(req.params.id, cid);
    res.json({
      ok: true,
      mime: contentType,
      size: data.length,
      dataBase64: data.toString("base64"),
    });
  } catch (err) {
    const code = err.message?.includes("不存在") ? 404 : 502;
    res.status(code).json({ error: err.message || "加载失败" });
  }
}));

api.get("/mail/:id/attachment", asViewer(async (req, res) => {
  try {
    const name = String(req.query.name || "").trim();
    if (!name) {
      res.status(400).json({ error: "缺少 name 参数" });
      return;
    }
    const { data, contentType, filename } = await mail.fetchMailAttachment(req.params.id, name);
    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(filename || name)}`,
    );
    res.send(data);
  } catch (err) {
    const code = err.message?.includes("不存在") ? 404 : 502;
    res.status(code).json({ error: err.message || "下载失败" });
  }
}));

api.post("/mail/send", asViewer(async (req, res) => {
  try {
    const { to, subject, body, cc, bcc, attachments } = req.body || {};
    const hasAttach = Array.isArray(attachments) && attachments.length > 0;
    if (!to || !subject || (!(body && String(body).trim()) && !hasAttach)) {
      res.status(400).json({ error: "请填写收件人、主题，以及正文或至少一个附件" });
      return;
    }
    await mail.sendMail({
      to,
      cc,
      bcc,
      subject,
      body: body || "",
      attachments,
    });
    res.json({ ok: true, status: mail.status() });
  } catch (err) {
    res.status(502).json({ error: err.message || "发送失败" });
  }
}));

api.post("/mail/send-routes", asViewer(async (req, res) => {
  try {
    const { routes, cc, bcc, subject, body, attachments } = req.body || {};
    const hasAttach = Array.isArray(attachments) && attachments.length > 0;
    if (!routes?.length || !subject || (!(body && String(body).trim()) && !hasAttach)) {
      res.status(400).json({ error: "请配置连线、主题，以及正文或附件" });
      return;
    }
    const result = await mail.sendMailRoutes({
      routes,
      cc,
      bcc,
      subject,
      body: body || "",
      attachments,
    });
    res.json({ ok: true, ...result, status: mail.status() });
  } catch (err) {
    res.status(502).json({ error: err.message || "投递失败" });
  }
}));

api.post("/mail/send-bulk", asViewer(async (req, res) => {
  try {
    const { accountIds, to, cc, bcc, subject, body, attachments, mode } = req.body || {};
    const hasAttach = Array.isArray(attachments) && attachments.length > 0;
    if (!to || !subject || (!(body && String(body).trim()) && !hasAttach)) {
      res.status(400).json({ error: "请填写收件人、主题，以及正文或至少一个附件" });
      return;
    }
    const result = await mail.sendMailBulk({
      accountIds,
      to,
      cc,
      bcc,
      subject,
      body: body || "",
      attachments,
      mode: mode === "merged" ? "merged" : "each",
    });
    res.json({ ok: true, ...result, status: mail.status() });
  } catch (err) {
    res.status(502).json({ error: err.message || "群发失败" });
  }
}));

api.delete("/mail/:id", asViewer(async (req, res) => {
  try {
    await mail.purgeMail(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: err.message || "删除失败" });
  }
}));

api.post("/mail/:id/move", asViewer(async (req, res) => {
  try {
    const target = req.body?.target;
    if (!target) {
      res.status(400).json({ error: "缺少目标文件夹" });
      return;
    }
    const updated = await mail.moveMail(req.params.id, target);
    res.json({ ok: true, mail: updated });
  } catch (err) {
    res.status(502).json({ error: err.message || "移动失败" });
  }
}));

api.patch("/mail/:id", asViewer(async (req, res) => {
  try {
    const { starred, unread } = req.body || {};
    let updated = null;
    if (typeof starred === "boolean") updated = await mail.setStarred(req.params.id, starred);
    if (typeof unread === "boolean") updated = await mail.setUnread(req.params.id, unread);
    if (!updated) {
      res.status(400).json({ error: "没有可更新的字段" });
      return;
    }
    res.json({ ok: true, mail: updated });
  } catch (err) {
    res.status(502).json({ error: err.message || "更新失败" });
  }
}));

app.use("/api", api);
app.use("/api", (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const rawStatus = Number(err?.status || err?.statusCode);
  const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  const message = err?.message || "请求失败";
  res.status(status).json({ error: message });
});

const isProd = process.env.NODE_ENV === "production";
if (isProd) {
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(path.join(dist, "index.html"));
  });
}

const HOST =
  process.env.HOST || (isProd ? "0.0.0.0" : "127.0.0.1");

app.listen(PORT, HOST, () => {
  console.log(`驿简 Mail 运行于 http://${HOST}:${PORT}`);
  if (!isProd) console.log("开发模式：请同时运行 Vite，或将 NODE_ENV=production 以托管 dist");
});