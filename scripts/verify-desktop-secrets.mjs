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

const { saveAccount, loadAccount, clearAccount, switchAccount, getActiveAccountId, listAccounts } =
  await import("../server/config.js");
const { applyHostedMailPolicy } = await import("../server/mail-host-policy.js");
const { clearMemoryKeyring, keyringGet, keyringSet } = await import("../server/secret-store.js");
const { humanizeMailError } = await import("../server/mail-errors.js");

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

delete process.env.NODE_ENV;
process.env.YIJIAN_DESKTOP = "1";
delete process.env.YIJIAN_KEYRING;
process.env.YIJIAN_KEYRING_BACKEND = "memory";

const lockedDir = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-locked-"));
process.env.XDG_CONFIG_HOME = lockedDir;
saveAccount(account);
const lockedId = getActiveAccountId();
process.env.YIJIAN_KEYRING = "off";
const lockedLoad = loadAccount();
assert(!lockedLoad?.password, "locked keyring does not invent a password");
switchAccount(lockedId);
const lockedRaw = fs.readFileSync(path.join(lockedDir, "yijian-mail", "account.json"), "utf8");
assert(lockedRaw.includes("keyring"), "locked keyring keeps the keyring marker after switch");
assert(!lockedRaw.includes("keyring-secret"), "locked keyring does not write the secret back in plaintext");
delete process.env.YIJIAN_KEYRING;
const unlocked = loadAccount();
assert(unlocked?.password === "keyring-secret", "unlocking the keyring restores the password");
clearAccount();

const shareDir = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-share-"));
process.env.XDG_CONFIG_HOME = shareDir;
const shareId = "acc-shared";
keyringSet(shareId, "password", "shared-secret");
fs.mkdirSync(path.join(shareDir, "yijian-mail"), { recursive: true });
fs.writeFileSync(
  path.join(shareDir, "yijian-mail", "account.json"),
  JSON.stringify({
    id: shareId,
    preset: "custom",
    email: "share@example.com",
    secret_store: "keyring",
    imap: { host: "imap.example.com", port: 993, secure: true },
    smtp: { host: "smtp.example.com", port: 465, secure: true },
  }),
);
const shared = loadAccount();
assert(shared?.password === "shared-secret", "snake_case keyring marker still loads the shared secret");
assert(listAccounts().some((item) => item.email === "share@example.com"), "legacy keyring account stays listed");

const hiddenDir = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-hidden-"));
process.env.XDG_CONFIG_HOME = hiddenDir;
fs.mkdirSync(path.join(hiddenDir, "yijian-mail"), { recursive: true });
fs.writeFileSync(
  path.join(hiddenDir, "yijian-mail", "account.json"),
  JSON.stringify({
    id: "acc-hidden",
    email: "hidden@example.com",
    secretStore: "keyring",
    imap: { host: "imap.example.com", port: 993, secure: true },
    smtp: { host: "smtp.example.com", port: 465, secure: true },
  }),
);
process.env.YIJIAN_KEYRING = "off";
assert(
  listAccounts().some((item) => item.email === "hidden@example.com"),
  "locked keyring still lists the legacy desktop account",
);
delete process.env.YIJIAN_KEYRING;

const rewriteDir = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-rewrite-"));
process.env.XDG_CONFIG_HOME = rewriteDir;
process.env.YIJIAN_KEYRING = "off";
saveAccount({ ...account, password: "file-secret" });
const rewriteFile = path.join(rewriteDir, "yijian-mail", "account.json");
const rewriteBefore = fs.statSync(rewriteFile).mtimeMs;
loadAccount();
listAccounts();
const rewriteAfter = fs.statSync(rewriteFile).mtimeMs;
assert(rewriteBefore === rewriteAfter, "unavailable keyring does not rewrite the account file on every load");
delete process.env.YIJIAN_KEYRING;

const idDir = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-legacy-id-"));
process.env.XDG_CONFIG_HOME = idDir;
process.env.YIJIAN_KEYRING = "off";
fs.mkdirSync(path.join(idDir, "yijian-mail"), { recursive: true });
fs.writeFileSync(
  path.join(idDir, "yijian-mail", "account.json"),
  JSON.stringify({
    email: "legacy-id@example.com",
    password: "legacy-pass",
    preset: "custom",
    imap: { host: "imap.example.com", port: 993, secure: true },
    smtp: { host: "smtp.example.com", port: 465, secure: true },
  }),
);
const firstId = listAccounts()[0]?.id;
const secondId = listAccounts()[0]?.id;
assert(firstId && firstId === secondId, "legacy account id stays the same across loads");
assert(loadAccount()?.password === "legacy-pass", "legacy account without id still loads its password");
delete process.env.YIJIAN_KEYRING;

const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-corrupt-"));
process.env.XDG_CONFIG_HOME = corruptDir;
process.env.YIJIAN_DESKTOP = "1";
const corruptAccountsDir = path.join(corruptDir, "yijian-mail", "accounts");
fs.mkdirSync(corruptAccountsDir, { recursive: true });
const viewerHash = (await import("node:crypto")).createHash("sha256").update("dev-local").digest("hex").slice(0, 32);
const corruptMulti = path.join(corruptAccountsDir, `${viewerHash}-multi.json`);
fs.writeFileSync(
  corruptMulti,
  JSON.stringify({
    version: 2,
    activeId: "acc-keep",
    accounts: [
      { id: "acc-keep", email: "keep@example.com", password: "keep-pass" },
      { id: "acc-other", email: "other@example.com", password: "other-pass" },
    ],
  }),
);
fs.writeFileSync(path.join(corruptDir, "yijian-mail", "account.json"), JSON.stringify({ email: "legacy@example.com", password: "legacy-pass" }));
fs.writeFileSync(corruptMulti, "{not-json");
let corruptBlocked = false;
try {
  listAccounts();
} catch (err) {
  corruptBlocked = /无法读取/.test(String(err.message || err));
}
assert(corruptBlocked, "corrupt multi-account file is not treated as a legacy migration");
assert(fs.readFileSync(corruptMulti, "utf8") === "{not-json", "corrupt multi-account file is left unchanged");
const corruptLegacyId = "acc-corrupt-legacy";
keyringSet(corruptLegacyId, "password", "corrupt-secret");
fs.writeFileSync(
  path.join(corruptDir, "yijian-mail", "account.json"),
  JSON.stringify({ id: corruptLegacyId, email: "legacy@example.com", secretStore: "keyring" }),
);
clearAccount();
assert(!fs.existsSync(corruptMulti), "disconnect can delete an unreadable multi-account file");
assert(!fs.existsSync(path.join(corruptDir, "yijian-mail", "account.json")), "disconnect also deletes the legacy account file");
assert(!keyringGet(corruptLegacyId, "password"), "disconnect removes the keyring secret named by account.json");

const encDir = fs.mkdtempSync(path.join(os.tmpdir(), "yijian-enc-"));
process.env.XDG_CONFIG_HOME = encDir;
process.env.YIJIAN_KEYRING = "off";
const credKey = "unit-test-credential-key";
const encIv = (await import("node:crypto")).randomBytes(12);
const encCipher = (await import("node:crypto")).createCipheriv(
  "aes-256-gcm",
  (await import("node:crypto")).createHash("sha256").update(credKey, "utf8").digest(),
  encIv,
);
const encData = Buffer.concat([encCipher.update("enc-secret", "utf8"), encCipher.final()]);
fs.mkdirSync(path.join(encDir, "yijian-mail"), { recursive: true });
const encAccount = {
  email: "enc@example.com",
  preset: "custom",
  passwordEnc: {
    v: 1,
    iv: encIv.toString("base64"),
    tag: encCipher.getAuthTag().toString("base64"),
    data: encData.toString("base64"),
  },
  imap: { host: "imap.example.com", port: 993, secure: true },
  smtp: { host: "smtp.example.com", port: 465, secure: true },
};
fs.writeFileSync(path.join(encDir, "yijian-mail", "account.json"), JSON.stringify(encAccount, null, 2));
delete process.env.YIJIAN_CREDENTIAL_KEY;
assert(!loadAccount()?.password, "missing credential key does not invent a password");
const encAfter = fs.readFileSync(path.join(encDir, "yijian-mail", "account.json"), "utf8");
assert(encAfter.includes("passwordEnc"), "unreadable encrypted password stays in the account file");
process.env.YIJIAN_CREDENTIAL_KEY = credKey;
assert(loadAccount()?.password === "enc-secret", "restoring the credential key recovers the encrypted password");
delete process.env.YIJIAN_CREDENTIAL_KEY;
delete process.env.YIJIAN_KEYRING;

const closed = humanizeMailError({ code: "ClosedAfterConnectTLS", message: "Connection closed" });
assert(!/安全连接失败/.test(closed), "post-TLS disconnect is not reported as a certificate failure");
const cert = humanizeMailError({ message: "certificate has expired" });
assert(/安全连接失败/.test(cert), "certificate errors stay classified as TLS failures");

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("OK: desktop keyring fallback and hosted mail policy");
