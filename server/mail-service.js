import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { loadAccount } from "./config.js";
import { mapMessageToUi } from "./mapper.js";
import { getViewerId } from "./viewer-context.js";

const FOLDER_CANDIDATES = {
  inbox: ["INBOX"],
  sent: ["Sent", "Sent Items", "Sent Messages", "[Gmail]/Sent Mail", "已发送"],
  drafts: ["Drafts", "[Gmail]/Drafts", "草稿箱"],
  trash: ["Trash", "Deleted", "[Gmail]/Trash", "已删除邮件"],
  archive: ["Archive", "[Gmail]/All Mail", "归档"],
  spam: ["Spam", "Junk", "[Gmail]/Spam", "垃圾邮件"],
};

const caches = new Map();

function mailCache() {
  const id = getViewerId();
  if (!caches.has(id)) {
    caches.set(id, { syncedAt: null, mailboxes: {}, mails: [] });
  }
  return caches.get(id);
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
  const client = new ImapFlow({
    host: account.imap.host,
    port: account.imap.port,
    secure: account.imap.secure !== false,
    auth: { user: account.email, pass: account.password },
    logger: false,
  });
  await client.connect();
  try {
    return await fn(client, account);
  } finally {
    await client.logout();
  }
}

async function resolveMailbox(client, folderKey) {
  const state = mailCache();
  if (state.mailboxes[folderKey]) return state.mailboxes[folderKey];
  const list = await client.list();
  const paths = list.map((m) => m.path);
  const candidates = FOLDER_CANDIDATES[folderKey] || [];
  for (const c of candidates) {
    if (paths.includes(c)) {
      state.mailboxes[folderKey] = c;
      return c;
    }
  }
  const lowered = paths.map((p) => [p, p.toLowerCase()]);
  for (const c of candidates) {
    const hit = lowered.find(([, low]) => low === c.toLowerCase() || low.endsWith(c.toLowerCase()));
    if (hit) {
      state.mailboxes[folderKey] = hit[0];
      return hit[0];
    }
  }
  return null;
}

async function fetchFolder(client, folderKey, limit = 60) {
  const path = await resolveMailbox(client, folderKey);
  if (!path) return [];
  const lock = await client.getMailboxLock(path);
  try {
    const status = await client.status(path, { messages: true, unseen: true });
    const total = status.messages || 0;
    if (!total) return [];
    const start = Math.max(1, total - limit + 1);
    const range = `${start}:${total}`;
    const out = [];
    let rank = 0;
    for await (const msg of client.fetch(range, {
      uid: true,
      envelope: true,
      source: true,
      flags: true,
    })) {
      rank += 1;
      const parsed = await simpleParser(msg.source);
      const id = `${folderKey}:${msg.uid}`;
      const starred = (msg.flags || []).includes("\\Flagged");
      const unread = !(msg.flags || []).includes("\\Seen");
      const draft = (msg.flags || []).includes("\\Draft");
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
        }),
      );
    }
    return out.reverse();
  } finally {
    lock.release();
  }
}

export async function testConnection(account) {
  const client = new ImapFlow({
    host: account.imap.host,
    port: account.imap.port,
    secure: account.imap.secure !== false,
    auth: { user: account.email, pass: account.password },
    logger: false,
  });
  await client.connect();
  await client.logout();
}

export async function syncAll() {
  return withClient(async (client) => {
    const state = mailCache();
    state.mailboxes = {};
    const keys = ["inbox", "sent", "drafts", "archive", "spam", "trash"];
    const batches = await Promise.all(keys.map((k) => fetchFolder(client, k)));
    const merged = [];
    let rank = 0;
    for (const batch of batches) {
      for (const mail of batch) {
        rank += 1;
        mail.rank = rank;
        merged.push(mail);
      }
    }
    const starred = merged.filter((m) => m.starred && m.folder !== "trash" && m.folder !== "spam");
    for (const m of starred) {
      if (!merged.find((x) => x.id === m.id)) merged.push(m);
    }
    state.mails = merged;
    state.syncedAt = new Date().toISOString();
    return { count: merged.length, syncedAt: state.syncedAt };
  });
}

export function getMails({ folder, label, filter, query, view }) {
  const state = mailCache();
  let list = state.mails.slice();
  if (label) {
    list = list.filter((m) => m.tags.includes(label) && m.folder !== "trash");
  } else if (folder === "starred") {
    list = list.filter((m) => m.starred && m.folder !== "trash" && m.folder !== "spam");
  } else if (folder) {
    list = list.filter((m) => m.folder === folder);
  }
  if (filter === "unread") list = list.filter((m) => m.unread);
  if (filter === "starred") list = list.filter((m) => m.starred);
  if (filter === "attach") list = list.filter((m) => m.attachments?.length);
  const q = (query || "").trim().toLowerCase();
  if (q) {
    list = list.filter((m) => {
      const hay = [m.name, m.email, m.subject, m.snippet, (m.tags || []).join(" ")].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }
  list.sort((a, b) => a.rank - b.rank);
  if (view === "thread") {
    /* UI handles thread labels from messages */
  }
  return list;
}

export function getMailById(id) {
  return mailCache().mails.find((m) => m.id === id) || null;
}

function targetFolderForAction(target) {
  return target;
}

export async function moveMail(id, target) {
  const mail = getMailById(id);
  if (!mail) throw new Error("邮件不存在");
  return withClient(async (client) => {
    const destKey = targetFolderForAction(target);
    const destPath = await resolveMailbox(client, destKey);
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
  return withClient(async (client) => {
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
  return withClient(async (client) => {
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

export async function sendMail({ to, subject, body }) {
  const account = accountOrThrow();
  const transporter = nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure !== false,
    auth: { user: account.email, pass: account.password },
  });
  await transporter.sendMail({
    from: account.displayName ? `"${account.displayName}" <${account.email}>` : account.email,
    to,
    subject,
    text: body,
  });
  await syncAll();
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
  };
}