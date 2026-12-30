/**
 * Desktop keyring migration and hosted mail policy.
 * Run: node scripts/verify-desktop-secrets.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-secret-"));
process.env.XDG_CONFIG_HOME = tmp;
process.env.YIJIAN_DESKTOP = "1";
process.env.YIJIAN_KEYRING_BACKEND = "memory";
delete process.env.YIJIAN_KEYRING;
delete process.env.YIJIAN_CREDENTIAL_KEY;

const { saveAccount, loadAccount, clearAccount } = await import("../server/config.js");
const { applyHostedMailPolicy } = await import("../server/mail-host-policy.js");
const { clearMemoryKeyring } = await import("../server/secret-store.js");

const account = {
  preset: "custom",
  email: "desk@example.com",
  password: "keyring-secret",
  displayName: "桌面",
  imap: { host: "imap.example.com", port: 993, secure: true },
  smtp: { host: "smtp.example.com", port: 465, secure: true },
};

saveAccount(account);
const loaded = loadAccount();
assert(loaded?.password === "keyring-secret", "desktop load returns keyring password");

const accountFile = path.join(tmp, "yijian-mail", "account.json");
const stored = fs.readFileSync(accountFile, "utf8");
assert(!stored.includes("keyring-secret"), "desktop account file does not keep plaintext password");
assert(stored.includes("keyring"), "desktop account file marks keyring storage");

clearAccount();
clearMemoryKeyring();

process.env.YIJIAN_KEYRING = "off";
saveAccount({ ...account, password: "file-secret" });
const fallback = loadAccount();
assert(fallback?.password === "file-secret", "missing keyring keeps the account usable");
const fallbackRaw = fs.readFileSync(accountFile, "utf8");
assert(fallbackRaw.includes("file-secret"), "missing keyring falls back to local file");
clearAccount();

process.env.NODE_ENV = "production";
delete process.env.YIJIAN_DESKTOP;
let hostedBlocked = false;
try {
  applyHostedMailPolicy({
    preset: "custom",
    email: "a@example.com",
    imap: { host: "imap.example.com", port: 993 },
    smtp: { host: "smtp.example.com", port: 465 },
  });
} catch (err) {
  hostedBlocked = /在线版/.test(String(err.message || err));
}
assert(hostedBlocked, "hosted production still rejects custom IMAP");

process.env.YIJIAN_DESKTOP = "1";
const desktop = applyHostedMailPolicy({
  preset: "custom",
  email: "a@example.com",
  imap: { host: "imap.example.com", port: 993 },
  smtp: { host: "smtp.example.com", port: 465 },
});
assert(desktop.imap.host === "imap.example.com", "desktop production keeps custom IMAP host");

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("OK: desktop keyring fallback and hosted mail policy");
