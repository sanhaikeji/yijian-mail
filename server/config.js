import fs from "fs";
import path from "path";
import os from "os";
import crypto from "node:crypto";
import { getViewerId } from "./viewer-context.js";
import {
  loadActiveAccount,
  upsertAccount as upsertStoredAccount,
  clearAllAccounts,
  listAccountSummaries,
  activeAccountId,
  switchActiveAccount,
  removeAccount as removeStoredAccount,
  accountById,
} from "./accounts-store.js";

function configDir() {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "yijian-mail");
}

function accountPath() {
  const viewerId = getViewerId();
  if (viewerId === "dev-local") {
    return path.join(configDir(), "account.json");
  }
  const hash = crypto.createHash("sha256").update(viewerId).digest("hex").slice(0, 32);
  return path.join(configDir(), "accounts", `${hash}.json`);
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

export function loadAccount() {
  const viewerId = getViewerId();
  return loadActiveAccount(viewerId);
}

export function saveAccount(account) {
  upsertStoredAccount(getViewerId(), account);
}

export function clearAccount() {
  clearAllAccounts(getViewerId());
}

export function listAccounts() {
  return listAccountSummaries(getViewerId());
}

export function switchAccount(id) {
  return switchActiveAccount(getViewerId(), id);
}

export function removeAccount(id) {
  return removeStoredAccount(getViewerId(), id);
}

export function getActiveAccountId() {
  return activeAccountId(getViewerId());
}

export function getAccountById(id) {
  return accountById(getViewerId(), id);
}

export const PRESETS = {
  qq: {
    label: "QQ 邮箱",
    imap: { host: "imap.qq.com", port: 993, secure: true },
    smtp: { host: "smtp.qq.com", port: 465, secure: true },
    hint: "需在 QQ 邮箱设置中开启 IMAP/SMTP，并使用授权码作为密码。",
  },
  netease163: {
    label: "网易 163",
    imap: { host: "imap.163.com", port: 993, secure: true },
    smtp: { host: "smtp.163.com", port: 465, secure: true },
    hint: "请使用客户端授权密码，不是登录密码。",
  },
  gmail: {
    label: "Gmail",
    imap: { host: "imap.gmail.com", port: 993, secure: true },
    smtp: { host: "smtp.gmail.com", port: 465, secure: true },
    hint: "需开启两步验证并使用应用专用密码。",
  },
  outlook: {
    label: "Outlook / Microsoft 365",
    imap: { host: "outlook.office365.com", port: 993, secure: true },
    smtp: { host: "smtp.office365.com", port: 587, secure: false },
    hint: "若启用安全默认值，可能需在账户安全中允许 SMTP。",
  },
  custom: {
    label: "自定义",
    imap: { host: "", port: 993, secure: true },
    smtp: { host: "", port: 465, secure: true },
    hint: "填写你的 IMAP/SMTP 服务器地址（桌面版 / 本地开发）。",
  },
};