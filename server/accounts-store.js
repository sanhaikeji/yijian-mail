import fs from "fs";
import path from "path";
import os from "os";
import crypto from "node:crypto";
import { isDesktopRuntime } from "./runtime.js";
import { keyringDelete, keyringGet, keyringSet } from "./secret-store.js";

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

function resolvePassword(entry) {
  const fromFile = decryptSecret(entry);
  if (fromFile) return fromFile;
  if (entry?.secretStore === "keyring" && entry?.id) {
    return keyringGet(entry.id, "password");
  }
  return null;
}

function migrateLegacy(viewerId) {
  const legacy = legacyAccountPath(viewerId);
  try {
    const raw = fs.readFileSync(legacy, "utf8");
    const data = JSON.parse(raw);
    const password = resolvePassword(data);
    if (!data?.email || !password) return emptyStore();
    const id = data.id || `acc-${Date.now().toString(16)}`;
    const store = hydrateStoreAccounts({
      version: 2,
      activeId: id,
      accounts: [{ id, ...data, password }],
    });
    persistMigratedStore(viewerId, store);
    return store;
  } catch {
    return emptyStore();
  }
}

function hydrateStoreAccounts(store) {
  store.accounts = store.accounts.map((entry) => {
    const password = resolvePassword(entry) || entry.password;
    return { ...entry, password };
  });
  return store;
}

function persistMigratedStore(viewerId, store) {
  if (!isDesktopRuntime()) return;
  const needsMove = store.accounts.some(
    (entry) => entry.password && entry.secretStore !== "keyring",
  );
  if (!needsMove) return;
  try {
    writeStore(viewerId, store);
  } catch {
    /* keep the in-memory accounts even if rewrite fails */
  }
}

function readStore(viewerId) {
  const file = accountsPath(viewerId);
  try {
    const raw = fs.readFileSync(file, "utf8");
    const store = JSON.parse(raw);
    if (!Array.isArray(store?.accounts)) return migrateLegacy(viewerId);
    const hydrated = hydrateStoreAccounts(store);
    persistMigratedStore(viewerId, hydrated);
    return hydrated;
  } catch {
    return migrateLegacy(viewerId);
  }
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

function writeStore(viewerId, store) {
  const file = accountsPath(viewerId);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sanitized = {
    version: 2,
    activeId: store.activeId,
    accounts: store.accounts.map((entry) => {
      const { password, passwordEnc, secretStore, ...rest } = entry;
      const kept = storeSecret(entry.id, password);
      if (kept) return { ...rest, id: entry.id, ...kept };
      return { ...rest, id: entry.id, ...fileSecret(password) };
    }),
  };
  fs.writeFileSync(file, JSON.stringify(sanitized, null, 2), { mode: 0o600 });
}

function activeEntry(store) {
  return store.accounts.find((a) => a.id === store.activeId) || store.accounts[0] || null;
}

function accountFromEntry(entry) {
  if (!entry?.email) return null;
  const password = resolvePassword(entry) || "";
  const { passwordEnc, password: _p, secretStore, ...rest } = entry;
  return { ...rest, password, secretMissing: !password };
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
  const dir = path.dirname(legacy);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { password, passwordEnc, secretStore, ...rest } = account;
  const kept = storeSecret(account.id, password);
  const payload = kept
    ? { ...rest, id: account.id, ...kept }
    : { ...rest, id: account.id, ...fileSecret(password) };
  fs.writeFileSync(legacy, JSON.stringify(payload, null, 2), { mode: 0o600 });
}

export function switchActiveAccount(viewerId, id) {
  const store = readStore(viewerId);
  const entry = store.accounts.find((a) => a.id === id);
  if (!entry) throw new Error("找不到该邮箱账户");
  store.activeId = id;
  writeStore(viewerId, store);
  const account = accountFromEntry(entry);
  if (!account) throw new Error("账户数据不完整");
  syncLegacyFile(viewerId, { ...account, id });
  return account;
}

export function removeAccount(viewerId, id) {
  const store = readStore(viewerId);
  const before = store.accounts.length;
  store.accounts = store.accounts.filter((a) => a.id !== id);
  if (store.accounts.length === before) throw new Error("找不到该邮箱账户");
  keyringDelete(id, "password");
  if (store.activeId === id) {
    store.activeId = store.accounts[0]?.id || "";
  }
  writeStore(viewerId, store);
  const active = accountFromEntry(activeEntry(store));
  if (active) syncLegacyFile(viewerId, active);
  else {
    try {
      fs.unlinkSync(legacyAccountPath(viewerId));
    } catch {
      /* ignore */
    }
  }
}

export function clearAllAccounts(viewerId) {
  const store = readStore(viewerId);
  for (const entry of store.accounts) {
    keyringDelete(entry.id, "password");
  }
  try {
    fs.unlinkSync(accountsPath(viewerId));
  } catch {
    /* ignore */
  }
  try {
    fs.unlinkSync(legacyAccountPath(viewerId));
  } catch {
    /* ignore */
  }
}
