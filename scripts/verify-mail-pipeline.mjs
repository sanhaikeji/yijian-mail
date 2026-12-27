/**
 * End-to-end check: bind mock IMAP → list inbox → SMTP send → sent folder.
 * Run: node scripts/verify-mail-pipeline.mjs
 */
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
import { listenMockMail } from "./mock-mail-server.mjs";
import { matchMailbox, imapFetchRange, imapFetchRanges } from "../server/folder-match.js";

const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

assert(imapFetchRange(0) === null, "empty mailbox has no fetch range");
assert(imapFetchRange(1) === "1:1", "single message range starts at 1, not 0");
assert(imapFetchRange(70) === "11:70", "cap last 60 messages");
assert(
  imapFetchRanges(200, 500, 80).join("|") === "121:200|41:120|1:40",
  "chunk full mailbox within cap",
);
assert(imapFetchRanges(50, 0, 80).join("|") === "1:50", "limit 0 fetches all in one chunk");
assert(
  matchMailbox("sent", [{ path: "已发送", specialUse: "\\Sent" }]) === "已发送",
  "special-use Sent matches 已发送",
);
assert(
  matchMailbox("sent", [{ path: "INBOX.Sent Messages" }]) === "INBOX.Sent Messages",
  "fuzzy sent path",
);
assert(matchMailbox("inbox", [{ path: "INBOX" }]) === "INBOX", "INBOX candidate");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-mail-"));
process.env.XDG_CONFIG_HOME = tmp;
process.env.NODE_ENV = "development";

const mock = await listenMockMail();
const { saveAccount } = await import("../server/config.js");
const mail = await import("../server/mail-service.js");

const account = {
  preset: "custom",
  email: "you@local.test",
  password: "secret",
  displayName: "检验账户",
  imap: { host: "127.0.0.1", port: mock.imapPort, secure: false },
  smtp: { host: "127.0.0.1", port: mock.smtpPort, secure: false },
};

try {
  await mail.testConnection(account);
  saveAccount(account);
  const st = mail.status();
  assert(st.configured === true, "status.configured after save");
  assert(st.email === "you@local.test", "status.email is bound account, not demo");
  assert(st.displayName === "检验账户", "status.displayName is bound name");

  const sync = await mail.syncAll();
  assert(sync.count >= 1, `syncAll count>=1, got ${sync.count}`);
  const inbox = mail.getMails({ folder: "inbox" });
  assert(inbox.length >= 1, `inbox list length>=1, got ${inbox.length}`);
  assert(
    inbox.some((m) => m.subject.includes("Hello from mock IMAP")),
    `inbox has plain mail, got ${inbox.map((m) => m.subject).join(" | ")}`,
  );
  const plain = inbox.find((m) => m.subject.includes("Hello from mock IMAP"));
  assert(plain?.messages?.[0]?.htmlHeld, "list sync keeps headers only until open");
  const plainDetail = await mail.getMailDetail(plain.id);
  assert(
    (plainDetail?.messages?.[0]?.text || []).join(" ").includes("mock inbox"),
    "inbox plain body parsed on open",
  );

  await mail.sendMail({
    to: "bob@example.com",
    subject: "Pipeline send",
    body: "Sent through mock SMTP.",
  });
  assert(mock.store.smtpOutbox.length === 1, "SMTP accepted one message");
  const sent = mail.getMails({ folder: "sent" });
  assert(sent.length >= 1, `sent folder after send >=1, got ${sent.length}`);
  assert(
    sent.some((m) => m.subject.includes("Pipeline send")),
    `sent contains outgoing subject, got ${sent.map((m) => m.subject).join(" | ")}`,
  );

  const apiPort = 18080 + Math.floor(Math.random() * 400);
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(apiPort),
      HOST: "127.0.0.1",
      NODE_ENV: "development",
      XDG_CONFIG_HOME: tmp,
    },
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
    } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 80));
  }
  const ping = await fetch(health).catch(() => null);
  if (!ping || !ping.ok) {
    child.kill("SIGTERM");
    throw new Error("api start timeout " + childLog);
  }
  try {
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
    assert(bind.ok, `HTTP bind ${bind.status} ${JSON.stringify(bindJson)}`);
    assert(bindJson.email === "you@local.test", "HTTP status email");
    assert((bindJson.sync?.count || 0) >= 1, `HTTP sync count ${bindJson.sync?.count}`);
    const list = await fetch(
      `http://127.0.0.1:${apiPort}/api/mail?folder=inbox`,
      { headers: { "Sec-Fetch-Site": "same-origin" } },
    );
    const listJson = await list.json();
    assert(
      (listJson.mails || []).length >= 1,
      `HTTP inbox ${(listJson.mails || []).length}`,
    );
    const mailId = listJson.mails[0].id;
    const slim = listJson.mails.find((m) => (m.subject || "").includes("HTML newsletter"));
    if (slim) {
      const detail = await fetch(
        `http://127.0.0.1:${apiPort}/api/mail/${encodeURIComponent(slim.id)}`,
        { headers: { "Sec-Fetch-Site": "same-origin" } },
      );
      const detailJson = await detail.json();
      assert(detail.ok, `HTTP mail detail ${detail.status}`);
      const html = detailJson.mail?.messages?.[0]?.html || "";
      assert(html.includes("Rich HTML"), "HTML body loaded on detail fetch");
    }
    const withAttach = listJson.mails.find((m) => (m.attachments || []).length);
    if (withAttach) {
      const name = withAttach.attachments[0].name;
      const att = await fetch(
        `http://127.0.0.1:${apiPort}/api/mail/${encodeURIComponent(withAttach.id)}/attachment?name=${encodeURIComponent(name)}`,
        { headers: { "Sec-Fetch-Site": "same-origin" } },
      );
      assert(att.ok, `HTTP attachment download ${att.status}`);
      const buf = Buffer.from(await att.arrayBuffer());
      assert(buf.length > 10, `attachment bytes ${buf.length}`);
    }
    const moved = await fetch(`http://127.0.0.1:${apiPort}/api/mail/${encodeURIComponent(mailId)}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
      body: JSON.stringify({ target: "trash" }),
    });
    const movedJson = await moved.json();
    assert(moved.ok, `HTTP move to trash ${moved.status} ${JSON.stringify(movedJson)}`);
    const html = fs.readFileSync(path.join(import.meta.dirname, "..", "index.html"), "utf8");
    assert(html.includes("applyAccountChrome"), "UI updates rail from status");
    assert(html.includes("toastAfterMailboxSync"), "UI reports empty sync instead of fake success");
  } finally {
    child.kill("SIGTERM");
  }
} catch (err) {
  failures.push(
    [err.message, err.response, err.responseText, err.executedCommand, err.stack]
      .filter(Boolean)
      .join("\n"),
  );
} finally {
  mock.close();
  await mail.closeMailClients();
}

if (failures.length) {
  console.error("MAIL PIPELINE FAILED:");
  for (const f of failures) console.error(" -", f);
  process.exit(1);
}
console.log("MAIL PIPELINE OK: bind → inbox fetch → SMTP send → sent folder");
console.log(`  imap:${mock.imapPort} smtp:${mock.smtpPort} account:${account.email}`);
