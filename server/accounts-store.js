import fs from "fs";
import path from "path";
import os from "os";
import crypto from "node:crypto";
import { isDesktopRuntime } from "./runtime.js";
import { keyringAvailable, keyringDelete, keyringGet, keyringSet } from "./secret-store.js";

function baseConfigDir() {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "yijian-mail");
}

function legacyAccountPath(viewerId) {
  if (viewerId === "dev-local") {
    return path.join(baseConfigDir(), "account.json");
  }
  const hash = crypto.createHash("sha256").update(viewerId).digest("hex").slice(0, 32);
  return path.join(baseConfigDir(), "accounts", `${hash}.json`);
}

function accountsPath(viewerId) {
  const hash = crypto.createHash("sha256").update(viewerId).digest("hex").slice(0, 32);
  return path.join(baseConfigDir(), "accounts", `${hash}-multi.json`);
}

function credentialKey() {
  const raw = process.env.YIJIAN_CREDENTIAL_KEY;
  if (!raw) return null;
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

function encryptSecret(plain) {
  const key = credentialKey();
  if (!key || !plain) return { password: plain };
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    passwordEnc: {
      v: 1,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: enc.toString("base64"),
    },
    password: undefined,
  };
}

function decryptSecret(stored) {
  if (stored?.password && typeof stored.password === "string") {
    return stored.password;
  }
  const blob = stored?.passwordEnc;
  const key = credentialKey();
  if (!blob || !key) return null;
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(blob.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(blob.tag, "base64"));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(blob.data, "base64")),
      decipher.final(),
    ]);
    return dec.toString("utf8");
  } catch {
    return null;
  }
}

function emptyStore() {
  return { version: 2, activeId: "", accounts: [] };
}

function secretMarker(entry) {
  return entry?.secretStore || entry?.secret_store || "";
}

function resolvePassword(entry) {
  const fromFile = decryptSecret(entry);
  if (fromFile) return fromFile;
  if (secretMarker(entry) === "keyring" && entry?.id) {
    return keyringGet(entry.id, "password");
  }
  return null;
}

function writePrivateFile(file, contents) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, contents, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function stableLegacyId(data) {
  if (data?.id) return String(data.id);
  const email = String(data?.email || "").trim().toLowerCase();
  const hash = crypto.createHash("sha256").update(email).digest("hex").slice(0, 16);
  return `acc-${hash}`;
}

function rememberLegacyId(viewerId, data, id) {
  if (data?.id === id) return;
  try {
    writePrivateFile(legacyAccountPath(viewerId), JSON.stringify({ ...data, id }, null, 2));
  } catch {
    /* the in-memory id is still stable even if this write fails */
  }
}

function persistLegacyMigration(viewerId, store) {
  try {
    writeStore(viewerId, store);
    const active = activeEntry(store);
    if (!active) return;
    syncLegacyFile(viewerId, active);
  } catch {
    /* keep the in-memory accounts even if rewrite fails */
  }
}

function migrateLegacy(viewerId) {
  const legacy = legacyAccountPath(viewerId);
  try {
    const raw = fs.readFileSync(legacy, "utf8");
    const data = JSON.parse(raw);
    if (!data?.email) return emptyStore();
    const password = resolvePassword(data) || "";
    const id = stableLegacyId(data);
    rememberLegacyId(viewerId, data, id);
    const store = hydrateStoreAccounts({
      version: 2,
      activeId: id,
      accounts: [{ ...data, id, password, secretStore: secretMarker(data) }],
    });
    persistLegacyMigration(viewerId, store);
    return store;
  } catch {
    return emptyStore();
  }
}

function hydrateStoreAccounts(store) {
  store.accounts = store.accounts.map((entry) => {
    const password = resolvePassword(entry) || entry.password || "";
    return { ...entry, password, secretStore: secretMarker(entry) };
  });
  return store;
}

const migrationAttempted = new Set();

function legacyHasFileSecret(viewerId) {
  try {
    const data = JSON.parse(fs.readFileSync(legacyAccountPath(viewerId), "utf8"));
    return Boolean(
      (typeof data.password === "string" && data.password) ||
        data.passwordEnc ||
        (typeof data.refresh_token === "string" && data.refresh_token) ||
        (typeof data.refreshToken === "string" && data.refreshToken),
    );
  } catch {
    return false;
  }
}

function persistMigratedStore(viewerId, store) {
  if (!isDesktopRuntime()) return;
  const attemptKey = accountsPath(viewerId);
  if (migrationAttempted.has(attemptKey)) return;
  const needsMove = store.accounts.some(
    (entry) => entry.password && secretMarker(entry) !== "keyring",
  );
  const needsLegacyScrub =
    legacyHasFileSecret(viewerId) && store.accounts.some((entry) => entry.password);
  if (!needsMove && !needsLegacyScrub) return;
  if (!keyringAvailable()) {
    migrationAttempted.add(attemptKey);
    return;
  }
  migrationAttempted.add(attemptKey);
  try {
    writeStore(viewerId, store);
    const active = activeEntry(store);
    if (active?.id && (active.password || active.passwordEnc)) {
      syncLegacyFile(viewerId, active);
    }
  } catch {
    /* keep the in-memory accounts even if rewrite fails */
  }
}

function unreadableStoreError() {
  return new Error("账户文件无法读取，已停止操作以免覆盖已保存的邮箱。");
}

function readStore(viewerId) {
  const file = accountsPath(viewerId);
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return migrateLegacy(viewerId);
    throw unreadableStoreError();
  }
  let store;
  try {
    store = JSON.parse(raw);
  } catch {
    throw unreadableStoreError();
  }
  if (!Array.isArray(store?.accounts)) throw unreadableStoreError();
  const hydrated = hydrateStoreAccounts(store);
  persistMigratedStore(viewerId, hydrated);
  return hydrated;
}

function storeSecret(accountId, password) {
  if (!isDesktopRuntime() || !password) return null;
  if (keyringSet(accountId, "password", password)) {
    return { secretStore: "keyring" };
  }
  return null;
}

function fileSecret(password) {
  return encryptSecret(password);
}

function diskSecret(entry) {
  if (entry.password) {
    const kept = storeSecret(entry.id, entry.password);
    if (kept) return { ...kept, secret_store: "keyring" };
    return fileSecret(entry.password);
  }
  if (secretMarker(entry) === "keyring") {
    return { secretStore: "keyring", secret_store: "keyring" };
  }
  if (entry.passwordEnc) {
    return { passwordEnc: entry.passwordEnc };
  }
  return fileSecret(entry.password);
}

function writeStore(viewerId, store) {
  const file = accountsPath(viewerId);
  const sanitized = {
    version: 2,
    activeId: store.activeId,
    accounts: store.accounts.map((entry) => {
      const { password, passwordEnc, secretStore, secret_store, ...rest } = entry;
      return { ...rest, id: entry.id, ...diskSecret(entry) };
    }),
  };
  writePrivateFile(file, JSON.stringify(sanitized, null, 2));
}

function activeEntry(store) {
  return store.accounts.find((a) => a.id === store.activeId) || store.accounts[0] || null;
}

function accountFromEntry(entry) {
  if (!entry?.email) return null;
  const password = resolvePassword(entry) || "";
  const { passwordEnc, password: _p, secretStore, secret_store, ...rest } = entry;
  return {
    ...rest,
    password,
    secretStore: secretMarker(entry),
    secretMissing: !password,
  };
}

export function accountById(viewerId, id) {
  const store = readStore(viewerId);
  const entry = store.accounts.find((a) => a.id === id);
  if (!entry) return null;
  return accountFromEntry(entry);
}

export function loadActiveAccount(viewerId) {
  const store = readStore(viewerId);
  return accountFromEntry(activeEntry(store));
}

export function listAccountSummaries(viewerId) {
  const store = readStore(viewerId);
  const active = activeEntry(store)?.id;
  return store.accounts.map((a) => ({
    id: a.id,
    email: a.email,
    displayName: a.displayName || "",
    active: a.id === active,
  }));
}

export function activeAccountId(viewerId) {
  return activeEntry(readStore(viewerId))?.id || null;
}

export function upsertAccount(viewerId, account) {
  const store = readStore(viewerId);
  const email = String(account.email || "").trim().toLowerCase();
  const existing = store.accounts.find(
    (a) => String(a.email || "").trim().toLowerCase() === email,
  );
  let id;
  if (existing) {
    Object.assign(existing, account);
    id = existing.id;
  } else {
    id = `acc-${Date.now().toString(16)}${Math.random().toString(16).slice(2, 6)}`;
    store.accounts.push({ id, ...account });
  }
  store.activeId = id;
  writeStore(viewerId, store);
  syncLegacyFile(viewerId, { ...account, id });
  return id;
}

function syncLegacyFile(viewerId, account) {
  const legacy = legacyAccountPath(viewerId);
  const { password, passwordEnc, secretStore, secret_store, ...rest } = account;
  const payload = { ...rest, id: account.id, ...diskSecret(account) };
  writePrivateFile(legacy, JSON.stringify(payload, null, 2));
}

export function switchActiveAccount(viewerId, id) {
  const store = readStore(viewerId);
  const entry = store.accounts.find((a) => a.id === id);
  if (!entry) throw new Error("找不到该邮箱账户");
  store.activeId = id;
  writeStore(viewerId, store);
  const account = accountFromEntry(entry);
  if (!account) throw new Error("账户数据不完整");
  syncLegacyFile(viewerId, entry);
  return account;
}

export function removeAccount(viewerId, id) {
  const store = readStore(viewerId);
  const before = store.accounts.length;
  store.accounts = store.accounts.filter((a) => a.id !== id);
  if (store.accounts.length === before) throw new Error("找不到该邮箱账户");
  if (store.activeId === id) {
    store.activeId = store.accounts[0]?.id || "";
  }
  writeStore(viewerId, store);
  const active = activeEntry(store);
  if (active) syncLegacyFile(viewerId, active);
  else {
    try {
      fs.unlinkSync(legacyAccountPath(viewerId));
    } catch {
      /* ignore */
    }
  }
  keyringDelete(id, "password");
}

function unlinkIfPresent(file) {
  try {
    fs.unlinkSync(file);
    return true;
  } catch (err) {
    return err?.code === "ENOENT";
  }
}

function legacyAccountId(viewerId) {
  try {
    const data = JSON.parse(fs.readFileSync(legacyAccountPath(viewerId), "utf8"));
    return data?.id ? [String(data.id)] : [];
  } catch {
    return [];
  }
}

export function clearAllAccounts(viewerId) {
  let ids = [];
  try {
    ids = readStore(viewerId).accounts.map((entry) => entry.id);
  } catch {
    ids = legacyAccountId(viewerId);
  }
  const accountsGone = unlinkIfPresent(accountsPath(viewerId));
  const legacyGone = unlinkIfPresent(legacyAccountPath(viewerId));
  if (!accountsGone || !legacyGone) {
    throw new Error("无法删除已保存的账户文件");
  }
  for (const id of ids) {
    keyringDelete(id, "password");
  }
}
