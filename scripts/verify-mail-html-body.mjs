/**
 * Linux / Tauri HTML 正文路径：服务端消毒、前端选择器、blob iframe、内联挂载。
 * Run: node scripts/verify-mail-html-body.mjs
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sanitizeMailHtml } from "../server/sanitize-mail.js";
import { listenMockMail, createMailboxStore } from "./mock-mail-server.mjs";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

const sanitizerSrc = fs.readFileSync(
  path.join(repoRoot, "public", "mail-html-sanitize.js"),
  "utf8",
);
assert(
  sanitizerSrc.includes("[...REMOVE_TAGS].join(',')"),
  "client sanitizer must join tag names, not pass a Set to querySelectorAll",
);
assert(
  !/querySelectorAll\(\s*REMOVE_TAGS\s*\)/.test(sanitizerSrc),
  "client sanitizer must not querySelectorAll(Set)",
);

const tauriCsp = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "src-tauri", "tauri.conf.json"), "utf8"),
).app.security.csp;
assert(/img-src[^;]*\bhttp:/.test(tauriCsp), "Linux Tauri inline HTML needs img-src http:");
assert(/img-src[^;]*\bblob:/.test(tauriCsp), "Linux Tauri inline HTML needs img-src blob:");
assert(/frame-src[^;]*\bblob:/.test(tauriCsp), "Linux iframe fallback needs frame-src blob:");

const tableHtml = `<html><body>
  <h1>发票金额 ¥128.00</h1>
  <table width="640" cellpadding="8"><tr><td bgcolor="#faf9f5">账单明细</td></tr></table>
  <p><img src="cid:pixel@local" alt="pixel"> cid 图</p>
  <script>document.write('pwn')<\/script>
</body></html>`;
const cleaned = sanitizeMailHtml(tableHtml);
assert(cleaned.includes("发票金额"), `server sanitize keeps heading: ${cleaned.slice(0, 180)}`);
assert(cleaned.includes("账单明细"), "server sanitize keeps table cell");
assert(/<table/i.test(cleaned) && /<td/i.test(cleaned), "server sanitize keeps table tags");
assert(!/<script/i.test(cleaned), "server sanitize drops script");
assert(/cid:pixel@local/i.test(cleaned), `server sanitize keeps cid: ${cleaned.slice(0, 240)}`);

function listenStatic(root) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const rel = urlPath === "/" ? "/index.html" : urlPath;
      const file = path.normalize(path.join(root, rel.replace(/^\/+/, "")));
      if (!file.startsWith(root)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const mapped = (() => {
        if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
        const pub = path.join(root, "public", path.basename(rel));
        if (fs.existsSync(pub)) return pub;
        const harness = path.join(root, "scripts", "mail-html-body-harness.html");
        if (rel === "/harness.html" || rel.endsWith("mail-html-body-harness.html")) return harness;
        return null;
      })();
      if (!mapped) {
        res.writeHead(404);
        res.end("missing");
        return;
      }
      const ext = path.extname(mapped);
      const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css" };
      res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
      fs.createReadStream(mapped).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ port: server.address().port, close: () => server.close() });
    });
  });
}

function chromeBin() {
  return process.env.CHROME_BIN || "/usr/local/bin/google-chrome";
}

async function chromeEvalDump(url) {
  const puppeteer = await import("puppeteer-core");
  const browser = await puppeteer.default.launch({
    executablePath: chromeBin(),
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
    ],
  });
  try {
    const page = await browser.newPage();
    await page.setUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
    );
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForFunction(() => {
      const el = document.getElementById("out");
      return el && el.textContent && el.textContent !== "running";
    }, { timeout: 10000 });
    const text = await page.$eval("#out", (el) => el.textContent);
    return JSON.parse(text);
  } finally {
    await browser.close();
  }
}

const staticSrv = await listenStatic(repoRoot);
let harness;
try {
  harness = await chromeEvalDump(`http://127.0.0.1:${staticSrv.port}/harness.html`, 4000);
} finally {
  staticSrv.close();
}
assert(harness && harness.ok, `linux harness ${JSON.stringify(harness)}`);
if (harness && harness.results) {
  for (const row of harness.results) {
    assert(row.ok, `harness ${row.name}: ${row.detail}`);
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-html-body-"));
process.env.XDG_CONFIG_HOME = tmp;
process.env.NODE_ENV = "development";
const store = createMailboxStore();
const now = new Date().toUTCString();
store.boxes.INBOX.messages.push({
  uid: 3,
  flags: ["\\Recent"],
  raw: [
    "From: Billing <bill@example.com>",
    "To: you@local.test",
    "Subject: 十二月账单",
    `Date: ${now}`,
    "Message-ID: <inbox-3@local.test>",
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=utf-8",
    "",
    tableHtml,
  ].join("\r\n"),
});
const mock = await listenMockMail(store);
const apiPort = 4591;
const child = spawn(process.execPath, [path.join(repoRoot, "server", "index.js")], {
  cwd: repoRoot,
  env: { ...process.env, PORT: String(apiPort), NODE_ENV: "development", XDG_CONFIG_HOME: tmp },
  stdio: ["ignore", "pipe", "pipe"],
});
let childLog = "";
child.stderr.on("data", (b) => { childLog += b; });
child.stdout.on("data", (b) => { childLog += b; });
const health = `http://127.0.0.1:${apiPort}/api/health`;
const started = Date.now();
while (Date.now() - started < 8000) {
  try {
    const r = await fetch(health);
    if (r.ok) break;
  } catch { /* wait */ }
  await new Promise((r) => setTimeout(r, 80));
}
try {
  const ping = await fetch(health).catch(() => null);
  assert(ping && ping.ok, `api health ${childLog.slice(0, 300)}`);
  const bind = await fetch(`http://127.0.0.1:${apiPort}/api/account`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
    body: JSON.stringify({
      preset: "custom",
      email: "you@local.test",
      password: "secret",
      displayName: "检验账户",
      imap: { host: "127.0.0.1", port: mock.imapPort, secure: false },
      smtp: { host: "127.0.0.1", port: mock.smtpPort, secure: false },
    }),
  });
  const bindJson = await bind.json();
  assert(bind.ok, `bind ${bind.status} ${JSON.stringify(bindJson)}`);
  const list = await fetch(`http://127.0.0.1:${apiPort}/api/mail?folder=inbox`, {
    headers: { "Sec-Fetch-Site": "same-origin" },
  });
  const listJson = await list.json();
  const listed = listJson.mails || [];
  assert(listed.length >= 2, `inbox mails ${listed.length}`);
  let htmlCount = 0;
  for (const mail of listed) {
    const detail = await fetch(
      `http://127.0.0.1:${apiPort}/api/mail/${encodeURIComponent(mail.id)}`,
      { headers: { "Sec-Fetch-Site": "same-origin" } },
    );
    const detailJson = await detail.json();
    const html = detailJson.mail?.messages?.[0]?.html || "";
    const text = (detailJson.mail?.messages?.[0]?.text || []).join(" ");
    if (!html) {
      assert(text.length > 8, `plain detail empty for ${mail.subject}`);
      continue;
    }
    htmlCount += 1;
    assert(html.length > 20, `detail html empty for ${mail.subject}`);
    assert(!/<script/i.test(html), `detail still has script ${mail.subject}`);
    if (/账单|newsletter|Rich HTML|发票/i.test(mail.subject + html)) {
      assert(
        /发票|账单明细|Rich HTML|newsletter/i.test(html),
        `readable body missing ${mail.subject} ${html.slice(0, 120)}`,
      );
    }
  }
  assert(htmlCount >= 2, `inbox html mails ${htmlCount}`);
} finally {
  child.kill("SIGTERM");
  mock.close();
}

if (failures.length) {
  console.error("FAIL");
  for (const f of failures) console.error(" -", f);
  process.exit(1);
}
console.log("ok linux html body");
