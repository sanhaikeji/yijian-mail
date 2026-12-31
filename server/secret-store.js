import { createRequire } from "node:module";
import { isDesktopRuntime } from "./runtime.js";

const require = createRequire(import.meta.url);
const SERVICE = "yijian-mail";

/** In-memory stand-in for tests: YIJIAN_KEYRING_BACKEND=memory */
const memory = new Map();

function memoryKey(accountId, field) {
  return `${accountId}\0${field}`;
}

function useMemory() {
  return process.env.YIJIAN_KEYRING_BACKEND === "memory";
}

function keyringDisabled() {
  return process.env.YIJIAN_KEYRING === "off";
}

let EntryCtor = null;
let entryLoadFailed = false;

function loadEntry() {
  if (EntryCtor || entryLoadFailed) return EntryCtor;
  try {
    EntryCtor = require("@napi-rs/keyring").Entry;
  } catch {
    entryLoadFailed = true;
    EntryCtor = null;
  }
  return EntryCtor;
}

function entryName(accountId, field) {
  return `${accountId}:${field}`;
}

function openEntry(accountId, field) {
  const Entry = loadEntry();
  if (!Entry) return null;
  return new Entry(SERVICE, entryName(accountId, field), {
    linux: { store: "secret-service" },
  });
}

/**
 * Persist one secret in the OS keyring.
 * Returns true only when the secret can be read back.
 * Linux uses Secret Service only — kernel keyutils does not survive reboot.
 */
export function keyringSet(accountId, field, secret) {
  if (!isDesktopRuntime() || keyringDisabled() || !accountId || !secret) return false;
  if (useMemory()) {
    memory.set(memoryKey(accountId, field), String(secret));
    return true;
  }
  try {
    const entry = openEntry(accountId, field);
    if (!entry) return false;
    entry.setPassword(String(secret));
    return entry.getPassword() === String(secret);
  } catch {
    return false;
  }
}

export function keyringGet(accountId, field) {
  if (!isDesktopRuntime() || keyringDisabled() || !accountId) return null;
  if (useMemory()) {
    return memory.get(memoryKey(accountId, field)) || null;
  }
  try {
    const entry = openEntry(accountId, field);
    if (!entry) return null;
    const value = entry.getPassword();
    return value ? String(value) : null;
  } catch {
    return null;
  }
}

export function keyringDelete(accountId, field) {
  if (!accountId) return;
  if (useMemory()) {
    memory.delete(memoryKey(accountId, field));
    return;
  }
  if (!isDesktopRuntime() || keyringDisabled()) return;
  try {
    const entry = openEntry(accountId, field);
    entry?.deletePassword();
  } catch {
    /* missing entry or no keyring */
  }
}

export function keyringAvailable() {
  if (!isDesktopRuntime() || keyringDisabled()) return false;
  if (useMemory()) return true;
  try {
    return Boolean(openEntry("__probe__", "password"));
  } catch {
    return false;
  }
}

export function clearMemoryKeyring() {
  memory.clear();
}
