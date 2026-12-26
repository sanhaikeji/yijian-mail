import { sanitizeMailHtml } from "./sanitize-mail.js";

function avatarChar(name, email) {
  const src = (name || email || "?").trim();
  return src.slice(0, 1).toUpperCase();
}

function formatTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const pad = (n) => String(n).padStart(2, "0");
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return "昨天";
  }
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function formatDateLabel(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function splitParagraphs(text) {
  if (!text) return [];
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function attachmentsFromBodyStructure(node, out = []) {
  if (!node || typeof node !== "object") return out;
  const filename =
    node.dispositionParameters?.filename ||
    node.parameters?.name ||
    node.parameters?.filename ||
    "";
  const disp = String(node.disposition || "").toLowerCase();
  if (filename && (disp === "attachment" || (node.type && node.type !== "text" && node.type !== "multipart"))) {
    const bytes = Number(node.size) || 0;
    out.push({
      name: filename,
      size: bytes ? `${Math.max(1, Math.round(bytes / 1024))} KB` : "",
      kind: (String(filename).split(".").pop() || "FILE").toUpperCase().slice(0, 4),
      tone: "info",
    });
  }
  for (const child of node.childNodes || []) attachmentsFromBodyStructure(child, out);
  return out;
}

export function mapMessageToUi({
  id,
  folder,
  rank,
  envelope,
  parsed,
  unread,
  starred,
  uid,
  mailbox,
  draft,
  headersOnly = false,
  bodyStructure = null,
}) {
  const from = envelope?.from?.[0] || parsed?.from?.value?.[0] || parsed?.from;
  const name =
    from?.name ||
    from?.address?.split("@")[0] ||
    parsed?.from?.text ||
    "未知发件人";
  const email = from?.address || parsed?.from?.value?.[0]?.address || "";
  const subject = envelope?.subject || parsed?.subject || "(无主题)";
  const date = envelope?.date
    ? new Date(envelope.date)
    : parsed?.date
      ? new Date(parsed.date)
      : new Date();
  const text = parsed?.text || "";
  const html = parsed?.html || null;
  const snippet = (text || subject).replace(/\s+/g, " ").trim().slice(0, 120);
  const toAddr = envelope?.to?.[0]?.address || parsed?.to?.value?.[0]?.address || "";

  const attachments = headersOnly
    ? attachmentsFromBodyStructure(bodyStructure)
    : (parsed?.attachments || [])
        .filter((a) => a.filename)
        .map((a) => ({
          name: a.filename,
          size: a.size ? `${Math.max(1, Math.round(a.size / 1024))} KB` : "",
          kind: (a.filename.split(".").pop() || "FILE").toUpperCase().slice(0, 4),
          tone: "info",
        }));

  const bodyParagraphs = splitParagraphs(text);
  const msg = {
    name,
    email,
    avatar: avatarChar(name, email),
    tone: "system",
    time: formatDateLabel(date),
    to: toAddr.includes("@") ? toAddr.split("@")[0] : toAddr || "我",
    text: headersOnly
      ? null
      : html
        ? null
        : bodyParagraphs.length
          ? bodyParagraphs
          : [snippet || "(空正文)"],
  };
  if (headersOnly) msg.htmlHeld = true;
  else if (html) msg.html = sanitizeMailHtml(html);

  return {
    id,
    thread: parsed?.messageId || envelope?.messageId || id,
    folder,
    rank,
    uid,
    mailbox,
    name,
    email,
    avatar: avatarChar(name, email),
    tone: "info",
    subject,
    snippet,
    time: formatTime(date),
    dateLabel: formatDateLabel(date),
    unread,
    starred,
    tags: [],
    attachments,
    draft: !!draft,
    messages: [msg],
    accountId: "",
    sortTs: date.getTime(),
  };
}