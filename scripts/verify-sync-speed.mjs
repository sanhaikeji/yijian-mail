/**
 * Sync should list a bulky mailbox from headers, then load a body on open.
 * Run: node scripts/verify-sync-speed.mjs
 */
import os from "node:os";
import fs from "node:fs";
import { listenMockMail, createMailboxStore } from "./mock-mail-server.mjs";

const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

const tmp = fs.mkdtempSync(`${os.tmpdir()}/yijian-sync-`);
process.env.XDG_CONFIG_HOME = tmp;
process.env.NODE_ENV = "development";

const store = createMailboxStore();
const now = new Date().toUTCString();
const blob = "X".repeat(48 * 1024);
for (let i = 3; i <= 82; i += 1) {
  store.boxes.INBOX.messages.push({
    uid: i,
    flags: ["\\Recent"],
    raw: [
      "From: Bulk <bulk@example.com>",
      "To: you@local.test",
      `Subject: 大附件 ${i}`,
      `Date: ${now}`,
      `Message-ID: <bulk-${i}@local.test>`,
      "MIME-Version: 1.0",
      "Content-Type: multipart/mixed; boundary=--bulk",
      "",
      "----bulk",
      "Content-Type: text/plain; charset=utf-8",
      "",
      `正文 ${i}`,
      "----bulk",
      "Content-Type: application/octet-stream; name=blob.bin",
      "Content-Disposition: attachment; filename=blob.bin",
      "Content-Transfer-Encoding: 8bit",
      "",
      blob,
      "----bulk--",
    ].join("\r\n"),
  });
}
store.nextUid = 82;

const mock = await listenMockMail(store);
const { saveAccount } = await import("../server/config.js");
const mail = await import("../server/mail-service.js");

saveAccount({
  preset: "custom",
  email: "you@local.test",
  password: "secret",
  displayName: "检验账户",
  imap: { host: "127.0.0.1", port: mock.imapPort, secure: false },
  smtp: { host: "127.0.0.1", port: mock.smtpPort, secure: false },
});

const t0 = Date.now();
const sync = await mail.syncAll();
const firstMs = Date.now() - t0;
assert(sync.count >= 80, `sync count ${sync.count}`);
assert(firstMs < 8000, `header sync too slow: ${firstMs}ms`);

const inbox = mail.getMails({ folder: "inbox" });
const bulky = inbox.find((m) => (m.subject || "").includes("大附件 82"));
assert(bulky, "bulky mail listed");
assert(bulky?.messages?.[0]?.htmlHeld, "list omits bulky body");
assert((bulky?.attachments || []).some((a) => a.name === "blob.bin"), "attachment name from structure");

const t1 = Date.now();
const again = await mail.syncAll();
const secondMs = Date.now() - t1;
assert(again.count >= 80, `second sync count ${again.count}`);
assert(secondMs < 8000, `incremental sync too slow: ${secondMs}ms`);

const opened = await mail.getMailDetail(bulky.id);
assert(
  (opened?.messages?.[0]?.text || []).join(" ").includes("正文 82"),
  "open fetches bulky body",
);
const idBefore = bulky.id;
await mail.syncAll();
const after = mail.getMails({ folder: "inbox" }).find((m) => m.uid === bulky.uid);
assert(after && after.id === idBefore, `mail id stable after resync ${after && after.id}`);
const reopened = await mail.getMailDetail(idBefore);
assert(reopened, "detail still found after resync");
assert(
  (reopened?.messages?.[0]?.text || []).join(" ").includes("正文 82"),
  "cached body kept after resync",
);

mock.close();
await mail.closeMailClients();

if (failures.length) {
  console.error("FAIL");
  for (const f of failures) console.error(" -", f);
  process.exit(1);
}
console.log(`ok sync speed first=${firstMs}ms second=${secondMs}ms count=${sync.count}`);
