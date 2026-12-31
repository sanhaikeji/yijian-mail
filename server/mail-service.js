import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { getAccountById, getActiveAccountId, listAccounts, loadAccount } from "./config.js";
import { parseEmailList } from "./email-address.js";
import { mapMessageToUi } from "./mapper.js";
import { humanizeMailError } from "./mail-errors.js";

function imapClient(account) {
  return new ImapFlow({
    host: account.imap.host,
    port: account.imap.port,
    secure: account.imap.secure !== false,
    auth: { user: account.email, pass: account.password },
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
}

function mailBodyLoaded(mail) {
  return (mail?.messages || []).some(
    (m) => m.html || (Array.isArray(m.text) && m.text.length && !m.htmlHeld),
  );
}

function localMailKey(mail) {
  if (mail?.folder && mail?.uid) return `${mail.folder}:${mail.uid}`;
  const id = String(mail?.id || "");
  const cut = id.lastIndexOf("|");
  return cut >= 0 ? id.slice(cut + 1) : id;
}

function assignAccountMailId(mail, accountId) {
  mail.accountId = accountId;
  mail.id = `${accountId}|${localMailKey(mail)}`;
  return mail;
}

function indexPreviousMails(mails) {
  const map = new Map();
  for (const mail of mails || []) {
    if (mail?.id) map.set(mail.id, mail);
    const local = localMailKey(mail);
    if (local) map.set(local, mail);
    if (mail?.accountId && local) map.set(`${mail.accountId}|${local}`, mail);
  }
  return map;
}
import { getViewerId } from "./viewer-context.js";
import { matchMailbox, imapFetchRanges } from "./folder-match.js";
import { syncPerFolderLimit, IMAP_FETCH_CHUNK } from "./sync-limit.js";

const caches = new Map();

function mailCache() {
  const id = getViewerId();
  if (!caches.has(id)) {
    caches.set(id, { syncedAt: null, mailboxesByAccount: {}, mails: [] });
  }
  return caches.get(id);
}

export function resetMailCache() {
  const id = getViewerId();
  caches.set(id, { syncedAt: null, mailboxesByAccount: {}, mails: [] });
  for (const [key, entry] of liveClients) {
    if (!key.startsWith(id + "|")) continue;
    liveClients.delete(key);
    entry.client.logout().catch(() => {});
  }
}

function accountOrThrow() {
  const account = loadAccount();
  if (!account) {
    const err = new Error("尚未配置邮箱账户");
    err.code = "NO_ACCOUNT";
    throw err;
  }
  return account;
}

async function withClient(fn) {
  const account = accountOrThrow();
  return withClientForAccount(account, fn);
}

const liveClients = new Map();

function liveClientKey(account) {
  return `${getViewerId()}|${account.id || account.email}`;
}

async function borrowClient(account) {
  const key = liveClientKey(account);
  let entry = liveClients.get(key);
  if (entry?.client?.usable) return entry;
  if (entry) {
    try {
      await entry.client.logout();
    } catch {
      /* ignore */
    }
    liveClients.delete(key);
  }
  if (!account?.password) {
    const err = new Error("无法读取已保存的邮箱密码。请重新填写授权码；若系统密钥环已锁定，请先解锁后再打开应用。");
    throw err;
  }
  const client = imapClient(account);
  await client.connect();
  entry = { client, chain: Promise.resolve() };
  liveClients.set(key, entry);
  return entry;
}

async function dropClient(account) {
  const key = liveClientKey(account);
  const entry = liveClients.get(key);
  liveClients.delete(key);
  if (!entry) return;
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  try {
    await entry.client.logout();
  } catch {
    /* ignore */
  }
}

function scheduleIdleLogout(account, entry) {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => {
    dropClient(account).catch(() => {});
  }, 45_000);
  if (typeof entry.idleTimer.unref === "function") entry.idleTimer.unref();
}

export async function closeMailClients() {
  const accounts = [...liveClients.keys()];
  for (const key of accounts) {
    const entry = liveClients.get(key);
    liveClients.delete(key);
    if (!entry) continue;
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    try {
      await entry.client.logout();
    } catch {
      /* ignore */
    }
  }
}

async function withClientForAccount(account, fn) {
  const entry = await borrowClient(account);
  const run = entry.chain.then(() => fn(entry.client, account));
  entry.chain = run.then(
    () => undefined,
    () => undefined,
  );
  try {
    const out = await run;
    scheduleIdleLogout(account, entry);
    return out;
  } catch (err) {
    await dropClient(account);
    throw err;
  }
}

function accountForMail(mail) {
  if (mail?.accountId) {
    const ac = getAccountById(mail.accountId);
    if (ac) return ac;
  }
  return accountOrThrow();
}

async function withClientForMail(mail, fn) {
  return withClientForAccount(accountForMail(mail), fn);
}

async function resolveMailbox(client, folderKey, accountId) {
  const state = mailCache();
  if (!state.mailboxesByAccount[accountId]) state.mailboxesByAccount[accountId] = {};
  const map = state.mailboxesByAccount[accountId];
  if (map[folderKey]) return map[folderKey];
  const list = await client.list();
  const path = matchMailbox(folderKey, list);
  if (path) map[folderKey] = path;
  return path;
}

async function fetchFolder(client, folderKey, accountId, previousById, limit = syncPerFolderLimit()) {
  const path = await resolveMailbox(client, folderKey, accountId);
  if (!path) return { mails: [], total: 0, synced: 0 };
  const lock = await client.getMailboxLock(path);
  try {
    const total = client.mailbox?.exists || 0;
    const ranges = imapFetchRanges(total, limit, IMAP_FETCH_CHUNK);
    if (!ranges.length) return { mails: [], total, synced: 0 };
    const out = [];
    let rank = 0;
    for (const range of ranges) {
      for await (const msg of client.fetch(range, {
        uid: true,
        envelope: true,
        flags: true,
        headers: true,
        bodyStructure: true,
      })) {
        rank += 1;
        const id = `${folderKey}:${msg.uid}`;
        const fullId = `${accountId}|${id}`;
        const cached = previousById.get(fullId) || previousById.get(id);
        const flagSet = msg.flags instanceof Set ? msg.flags : new Set(msg.flags || []);
        const starred = flagSet.has("\\Flagged");
        const unread = !flagSet.has("\\Seen");
        const draft = flagSet.has("\\Draft");
        if (cached && mailBodyLoaded(cached)) {
          out.push({
            ...cached,
            rank,
            unread,
            starred,
            draft,
            mailbox: path,
            folder: folderKey,
            uid: msg.uid,
          });
          continue;
        }
        let parsed = null;
        if (msg.headers) {
          try {
            parsed = await simpleParser(msg.headers);
          } catch {
            parsed = null;
          }
        }
        out.push(
          mapMessageToUi({
            id,
            folder: folderKey,
            rank,
            envelope: msg.envelope,
            parsed,
            unread,
            starred,
            uid: msg.uid,
            mailbox: path,
            draft,
            headersOnly: true,
            bodyStructure: msg.bodyStructure,
          }),
        );
      }
    }
    return { mails: out.reverse(), total, synced: out.length };
  } finally {
    lock.release();
  }
}

export async function testConnection(account) {
  if (!account?.password) {
    throw new Error("无法读取已保存的邮箱密码。请重新填写授权码；若系统密钥环已锁定，请先解锁后再打开应用。");
  }
  const client = imapClient(account);
  try {
    await client.connect();
    await client.logout();
  } catch (err) {
    throw new Error(humanizeMailError(err));
  }
}

export async function syncAll() {
  const summaries = listAccounts();
  if (!summaries.length) {
    const err = new Error("尚未配置邮箱账户");
    err.code = "NO_ACCOUNT";
    throw err;
  }
  const state = mailCache();
  const previousMails = state.mails.slice();
  const previousById = indexPreviousMails(previousMails);
  state.mailboxesByAccount = {};
  const keys = ["inbox", "sent", "drafts", "archive", "spam", "trash"];
  const folderStats = {};
  const accountErrors = [];
  const merged = [];
  let anyTruncated = false;
  for (const summary of summaries) {
    const account = getAccountById(summary.id);
    if (!account) continue;
    if (!account.password) {
      accountErrors.push({
        accountId: summary.id,
        email: summary.email,
        error: "无法读取已保存的邮箱密码。请重新填写授权码；若系统密钥环已锁定，请先解锁后再打开应用。",
      });
      continue;
    }
    const client = imapClient(account);
    try {
      await client.connect();
      const acFolders = {};
      for (const k of keys) {
        const { mails, total, synced } = await fetchFolder(client, k, summary.id, previousById);
        acFolders[k] = { total, synced, truncated: total > synced };
        if (total > synced) anyTruncated = true;
        for (const mail of mails) {
          merged.push(assignAccountMailId(mail, summary.id));
        }
      }
      folderStats[summary.id] = { email: account.email, folders: acFolders };
      await client.logout();
    } catch (e) {
      accountErrors.push({
        accountId: summary.id,
        email: summary.email,
        error: humanizeMailError(e),
      });
      for (const mail of previousMails) {
        if ((mail.accountId || "") === summary.id || String(mail.id || "").startsWith(summary.id + "|")) {
          merged.push(mail);
        }
      }
      try {
        await client.logout();
      } catch {
        /* ignore */
      }
    }
  }
  merged.sort((a, b) => (b.sortTs || 0) - (a.sortTs || 0));
  merged.forEach((m, i) => {
    m.rank = i + 1;
  });
  state.mails = merged;
  state.syncedAt = new Date().toISOString();
  return {
    count: merged.length,
    syncedAt: state.syncedAt,
    folderStats,
    syncLimitPerFolder: syncPerFolderLimit(),
    truncated: anyTruncated,
    accountErrors,
  };
}

function slimMailForList(mail) {
  return {
    ...mail,
    messages: (mail.messages || []).map((msg) => {
      if (msg.htmlHeld) return { ...msg, html: undefined };
      if (!msg.html) return msg;
      const { html, ...rest } = msg;
      return { ...rest, htmlHeld: true };
    }),
  };
}

function mailMatchesQuery(mail, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  const parts = [mail.name, mail.email, mail.subject, mail.snippet, (mail.tags || []).join(" ")];
  for (const msg of mail.messages || []) {
    parts.push(msg.text || "");
    if (msg.html) parts.push(msg.html);
  }
  for (const att of mail.attachments || []) {
    parts.push(att.name || "");
  }
  return parts.join(" ").toLowerCase().includes(q);
}

export function getMails({ folder, label, filter, query, view }) {
  const state = mailCache();
  let list = state.mails.slice();
  const qRaw = (query || "").trim();
  const globalSearch = qRaw && !label && folder !== "starred";
  if (globalSearch) {
    list = list.filter((m) => m.folder !== "trash" && m.folder !== "spam");
  } else if (label) {
    list = list.filter((m) => m.tags.includes(label) && m.folder !== "trash");
  } else if (folder === "starred") {
    list = list.filter((m) => m.starred && m.folder !== "trash" && m.folder !== "spam");
  } else if (folder && folder !== "all") {
    list = list.filter((m) => m.folder === folder);
  }
  if (filter === "unread") list = list.filter((m) => m.unread);
  if (filter === "starred") list = list.filter((m) => m.starred);
  if (filter === "attach") list = list.filter((m) => m.attachments?.length);
  if (qRaw) {
    list = list.filter((m) => mailMatchesQuery(m, qRaw));
  }
  list.sort((a, b) => a.rank - b.rank);
  if (view === "thread") {
    /* UI handles thread labels from messages */
  }
  return list.map(slimMailForList);
}

export function getMailById(id) {
  return mailCache().mails.find((m) => m.id === id) || null;
}

export async function getMailDetail(id) {
  const mail = getMailById(id);
  if (!mail) return null;
  if (!mailNeedsBodyFetch(mail)) return mail;
  return refetchMailFromImap(mail);
}

export async function fetchMailInline(id, cid) {
  const mail = getMailById(id);
  if (!mail) throw new Error("邮件不存在");
  return withClientForMail(mail, async (client) => {
    const lock = await client.getMailboxLock(mail.mailbox);
    try {
      const msg = await client.fetchOne(mail.uid, { source: true, uid: true }, { uid: true });
      if (!msg?.source) throw new Error("无法读取邮件原文");
      const parsed = await simpleParser(msg.source);
      return inlineFromParsed(parsed, cid);
    } finally {
      lock.release();
    }
  });
}

function targetFolderForAction(target) {
  return target;
}

function normName(name) {
  return decodeURIComponent(String(name || "").trim());
}

function namesMatch(a, b) {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return false;
  return x === y || x.toLowerCase() === y.toLowerCase();
}

function attachmentFromParsed(parsed, filename) {
  const want = String(filename || "").trim();
  if (!want) throw new Error("请指定附件文件名");
  const list = parsed?.attachments || [];
  for (const att of list) {
    if (!att.filename) continue;
    if (namesMatch(att.filename, want)) {
      const data = att.content;
      if (!data || !data.length) throw new Error("附件内容为空");
      return {
        data: Buffer.from(data),
        contentType: att.contentType || "application/octet-stream",
        filename: att.filename,
      };
    }
  }
  throw new Error(`找不到附件「${want}」`);
}

function inlineFromParsed(parsed, cid) {
  const want = String(cid || "").trim().replace(/^<|>$/g, "").toLowerCase();
  if (!want) throw new Error("请指定 Content-ID");
  for (const att of parsed?.attachments || []) {
    const rawId = String(att.cid || att.contentId || "").replace(/^<|>$/g, "");
    const id = rawId.toLowerCase();
    if (!id) continue;
    if (id === want || id.endsWith(want) || want.endsWith(id)) {
      const data = att.content;
      if (!data || !data.length) throw new Error("内嵌资源为空");
      return {
        data: Buffer.from(data),
        contentType: att.contentType || "application/octet-stream",
      };
    }
  }
  throw new Error(`找不到内嵌资源「${cid}」`);
}

function mailNeedsBodyFetch(mail) {
  return (mail?.messages || []).some(
    (m) =>
      m.htmlHeld ||
      (!m.html && !(m.text && m.text.length)),
  );
}

async function refetchMailFromImap(mail) {
  return withClientForMail(mail, async (client) => {
    const lock = await client.getMailboxLock(mail.mailbox);
    try {
      const msg = await client.fetchOne(mail.uid, { source: true, uid: true, flags: true }, { uid: true });
      if (!msg?.source) throw new Error("无法读取邮件原文");
      const parsed = await simpleParser(msg.source);
      const envelope = msg.envelope;
      const refreshed = mapMessageToUi({
        id: mail.id,
        folder: mail.folder,
        rank: mail.rank,
        envelope,
        parsed,
        unread: !msg.flags?.has("\\Seen"),
        starred: !!msg.flags?.has("\\Flagged"),
        uid: mail.uid,
        mailbox: mail.mailbox,
        draft: !!msg.flags?.has("\\Draft"),
      });
      refreshed.accountId = mail.accountId || "";
      refreshed.tags = mail.tags || [];
      refreshed.starred = mail.starred;
      refreshed.unread = mail.unread;
      const state = mailCache();
      const idx = state.mails.findIndex((m) => m.id === mail.id);
      if (idx >= 0) state.mails[idx] = { ...mail, ...refreshed, id: mail.id };
      return state.mails[idx] || refreshed;
    } finally {
      lock.release();
    }
  });
}

export async function fetchMailAttachment(id, filename) {
  const mail = getMailById(id);
  if (!mail) throw new Error("邮件不存在");
  return withClientForMail(mail, async (client) => {
    const lock = await client.getMailboxLock(mail.mailbox);
    try {
      const msg = await client.fetchOne(mail.uid, { source: true, uid: true }, { uid: true });
      if (!msg?.source) throw new Error("无法读取邮件原文");
      const parsed = await simpleParser(msg.source);
      return attachmentFromParsed(parsed, filename);
    } finally {
      lock.release();
    }
  });
}

export async function purgeMail(id) {
  const mail = getMailById(id);
  if (!mail) throw new Error("邮件不存在");
  return withClientForMail(mail, async (client) => {
    const lock = await client.getMailboxLock(mail.mailbox);
    try {
      await client.messageDelete(mail.uid, { uid: true });
    } finally {
      lock.release();
    }
    const state = mailCache();
    state.mails = state.mails.filter((m) => m.id !== id);
    return { ok: true };
  });
}

export async function moveMail(id, target) {
  const mail = getMailById(id);
  if (!mail) throw new Error("邮件不存在");
  return withClientForMail(mail, async (client) => {
    const destKey = targetFolderForAction(target);
    const destPath = await resolveMailbox(client, destKey, mail.accountId || getActiveAccountId());
    if (!destPath) throw new Error("服务器上找不到目标文件夹");
    const lock = await client.getMailboxLock(mail.mailbox);
    try {
      await client.messageMove(mail.uid, destPath, { uid: true });
    } finally {
      lock.release();
    }
    mail.folder = destKey;
    if (target === "trash") {
      const state = mailCache();
      state.mails = state.mails.filter((m) => m.id !== id);
    }
    return mail;
  });
}

export async function setStarred(id, starred) {
  const mail = getMailById(id);
  if (!mail) throw new Error("邮件不存在");
  return withClientForMail(mail, async (client) => {
    const lock = await client.getMailboxLock(mail.mailbox);
    try {
      if (starred) await client.messageFlagsAdd(mail.uid, ["\\Flagged"], { uid: true });
      else await client.messageFlagsRemove(mail.uid, ["\\Flagged"], { uid: true });
    } finally {
      lock.release();
    }
    mail.starred = starred;
    return mail;
  });
}

export async function setUnread(id, unread) {
  const mail = getMailById(id);
  if (!mail) throw new Error("邮件不存在");
  return withClientForMail(mail, async (client) => {
    const lock = await client.getMailboxLock(mail.mailbox);
    try {
      if (unread) await client.messageFlagsRemove(mail.uid, ["\\Seen"], { uid: true });
      else await client.messageFlagsAdd(mail.uid, ["\\Seen"], { uid: true });
    } finally {
      lock.release();
    }
    mail.unread = unread;
    return mail;
  });
}

function mapNodemailerAttachments(attachments) {
  return (attachments || [])
    .map((att) => {
      const filename = String(att.filename || "").trim();
      const data = String(att.data || "").trim();
      if (!filename || !data) return null;
      const buf = Buffer.from(data, "base64");
      if (!buf.length) return null;
      if (buf.length > 25 * 1024 * 1024) {
        throw new Error(`附件「${filename}」超过 25MB 上限`);
      }
      return {
        filename,
        content: buf,
        contentType: att.contentType || undefined,
      };
    })
    .filter(Boolean);
}

function smtpTransportFor(account) {
  const smtpPort = Number(account.smtp.port);
  const smtpSecure = account.smtp.secure !== false;
  return nodemailer.createTransport({
    host: account.smtp.host,
    port: smtpPort,
    secure: smtpSecure,
    auth: { user: account.email, pass: account.password },
    ignoreTLS: !smtpSecure && smtpPort !== 587,
    requireTLS: !smtpSecure && smtpPort === 587,
  });
}

async function sendWithAccount(account, { to, cc, bcc, subject, body, attachments }) {
  if (!account?.password) {
    throw new Error("无法读取已保存的邮箱密码。请重新填写授权码；若系统密钥环已锁定，请先解锁后再打开应用。");
  }
  const transporter = smtpTransportFor(account);
  const nodemailerAttachments = mapNodemailerAttachments(attachments);
  const toList = parseEmailList(to);
  if (!toList.length) throw new Error("至少需要一个收件人");
  const ccList = parseEmailList(cc);
  const bccList = parseEmailList(bcc);
  await transporter.sendMail({
    from: account.displayName ? `"${account.displayName}" <${account.email}>` : account.email,
    to: toList,
    cc: ccList.length ? ccList : undefined,
    bcc: bccList.length ? bccList : undefined,
    subject,
    text: body || "",
    attachments: nodemailerAttachments,
  });
}

export async function sendMail({ to, subject, body, cc, bcc, attachments }) {
  const account = accountOrThrow();
  await sendWithAccount(account, { to, cc, bcc, subject, body, attachments });
  await syncAll();
}

export async function sendMailRoutes({
  routes,
  cc,
  bcc,
  subject,
  body,
  attachments,
}) {
  const ccList = parseEmailList(cc);
  const bccList = parseEmailList(bcc);
  const list = Array.isArray(routes) ? routes : [];
  if (!list.length) throw new Error("请先连接发信邮箱与送达邮箱");
  let sent = 0;
  const errors = [];
  for (const route of list) {
    const to = String(route?.to || "").trim();
    const accountId = String(route?.accountId || "").trim();
    if (!to.includes("@")) {
      errors.push("存在无效的送达地址");
      continue;
    }
    let account;
    try {
      account = accountId ? getAccountById(accountId) : accountOrThrow();
      if (!account) throw new Error("找不到发件账户");
    } catch (err) {
      errors.push(err.message || String(err));
      continue;
    }
    try {
      await sendWithAccount(account, {
        to: [to],
        cc: ccList,
        bcc: bccList,
        subject,
        body,
        attachments,
      });
      sent += 1;
    } catch (err) {
      errors.push(`${account.email} → ${to}: ${err.message || err}`);
    }
  }
  if (!sent) {
    throw new Error(errors.length ? errors.join("；") : "未能发送任何邮件");
  }
  await syncAll();
  return { sent, failed: errors.length, errors };
}

export async function sendMailBulk({
  accountIds,
  to,
  cc,
  bcc,
  subject,
  body,
  attachments,
  mode = "each",
}) {
  const toList = parseEmailList(to);
  if (!toList.length) throw new Error("至少填写一个收件人");
  const ccList = parseEmailList(cc);
  const bccList = parseEmailList(bcc);
  let accounts;
  if (accountIds?.length) {
    accounts = accountIds.map((id) => {
      const ac = getAccountById(id);
      if (!ac) throw new Error("找不到账户 " + id);
      return ac;
    });
  } else {
    accounts = [accountOrThrow()];
  }
  let sent = 0;
  const errors = [];
  for (const account of accounts) {
    try {
      if (mode === "each") {
        for (const one of toList) {
          try {
            await sendWithAccount(account, {
              to: [one],
              cc: ccList,
              bcc: bccList,
              subject,
              body,
              attachments,
            });
            sent += 1;
          } catch (err) {
            errors.push(`${account.email} → ${one}: ${err.message || err}`);
          }
        }
      } else {
        await sendWithAccount(account, {
          to: toList,
          cc: ccList,
          bcc: bccList,
          subject,
          body,
          attachments,
        });
        sent += 1;
      }
    } catch (err) {
      errors.push(`${account.email}: ${err.message || err}`);
    }
  }
  if (!sent) {
    throw new Error(errors.length ? errors.join("；") : "未能发送任何邮件");
  }
  await syncAll();
  return { sent, failed: errors.length, errors };
}

export function status() {
  const account = loadAccount();
  const state = mailCache();
  return {
    configured: !!account,
    email: account?.email || null,
    displayName: account?.displayName || null,
    syncedAt: state.syncedAt,
    mailCount: state.mails.length,
    activeAccountId: account ? getActiveAccountId() : null,
    accounts: listAccounts(),
  };
}