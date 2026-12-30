import dns from "node:dns/promises";
import net from "node:net";
import { PRESETS } from "./config.js";
import { isDesktopRuntime } from "./runtime.js";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
]);

const ALLOWED_PORTS = new Set([993, 143, 465, 587, 2525]);

function isBlockedIp(ip) {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 0) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const n = ip.toLowerCase();
    return n === "::1" || n.startsWith("fe80:") || n.startsWith("fc") || n.startsWith("fd");
  }
  return false;
}

function hostedProduction() {
  return process.env.NODE_ENV === "production" && !isDesktopRuntime();
}

async function assertHostResolvable(host) {
  const h = String(host || "").trim().toLowerCase();
  if (!h || h.length > 253) throw new Error("无效的服务器地址");
  if (h === "metadata.google.internal" || h === "metadata.goog") {
    throw new Error("不允许使用该服务器地址");
  }
  if (!hostedProduction()) {
    if (h === "localhost" || h === "127.0.0.1" || h === "::1") return;
  } else if (BLOCKED_HOSTNAMES.has(h) || h.endsWith(".local") || h.endsWith(".internal")) {
    throw new Error("不允许使用该服务器地址");
  }
  if (net.isIP(h) && isBlockedIp(h)) {
    if (!hostedProduction() && (h === "127.0.0.1" || h === "::1")) return;
    if (hostedProduction()) throw new Error("不允许连接内网或本地地址");
  }
  if (!hostedProduction() && (h === "127.0.0.1" || h === "localhost" || h === "::1")) {
    return;
  }
  const records = await dns.lookup(h, { all: true, verbatim: true });
  for (const rec of records) {
    if (hostedProduction() && isBlockedIp(rec.address)) {
      throw new Error("邮件服务器解析到了不允许的地址");
    }
  }
}

function assertPort(port) {
  if (!hostedProduction()) return;
  const p = Number(port);
  if (!ALLOWED_PORTS.has(p)) {
    throw new Error("不支持的邮件端口");
  }
}

/** 生产托管：仅允许预设邮箱，忽略客户端改 host。桌面版保留自定义 IMAP/SMTP。 */
export function applyHostedMailPolicy(account) {
  if (!hostedProduction()) return account;
  if (account.preset === "custom" || !PRESETS[account.preset]) {
    throw new Error("在线版请选用 QQ、163、Gmail 或 Outlook 预设类型");
  }
  const base = PRESETS[account.preset];
  return {
    ...account,
    imap: { ...base.imap },
    smtp: { ...base.smtp },
  };
}

export async function validateMailEndpoints(account) {
  const imapHost = account.imap?.host;
  const smtpHost = account.smtp?.host;
  assertPort(account.imap?.port);
  assertPort(account.smtp?.port);
  await assertHostResolvable(imapHost);
  await assertHostResolvable(smtpHost);
}
