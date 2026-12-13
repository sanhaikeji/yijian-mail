/** Map IMAP LIST paths / special-use flags onto UI folder keys. */

export const FOLDER_CANDIDATES = {
  inbox: ["INBOX"],
  sent: ["Sent", "Sent Items", "Sent Messages", "[Gmail]/Sent Mail", "已发送"],
  drafts: ["Drafts", "[Gmail]/Drafts", "草稿箱"],
  trash: ["Trash", "Deleted", "[Gmail]/Trash", "已删除邮件"],
  archive: ["Archive", "[Gmail]/All Mail", "归档"],
  spam: ["Spam", "Junk", "[Gmail]/Spam", "垃圾邮件"],
};

const SPECIAL_USE = {
  inbox: ["\\inbox"],
  sent: ["\\sent"],
  drafts: ["\\drafts"],
  trash: ["\\trash"],
  archive: ["\\archive", "\\all"],
  spam: ["\\junk"],
};

const FUZZY = {
  sent: ["sent", "已发送", "发件"],
  drafts: ["draft", "草稿"],
  trash: ["trash", "deleted", "已删除", "删除"],
  archive: ["archive", "归档", "all mail"],
  spam: ["spam", "junk", "垃圾"],
  inbox: ["inbox", "收件"],
};

/**
 * @param {string} folderKey
 * @param {Array<{ path: string, specialUse?: string }>} listed
 */
export function matchMailbox(folderKey, listed) {
  const boxes = (listed || []).filter((m) => m && m.path);
  const specials = SPECIAL_USE[folderKey] || [];
  if (specials.length) {
    const hit = boxes.find((m) => {
      const flag = String(m.specialUse || "").toLowerCase();
      return specials.includes(flag);
    });
    if (hit) return hit.path;
  }
  const paths = boxes.map((m) => m.path);
  const candidates = FOLDER_CANDIDATES[folderKey] || [];
  for (const c of candidates) {
    if (paths.includes(c)) return c;
  }
  const lowered = paths.map((p) => [p, p.toLowerCase()]);
  for (const c of candidates) {
    const cl = c.toLowerCase();
    const hit = lowered.find(([, low]) => low === cl || low.endsWith(cl));
    if (hit) return hit[0];
  }
  const fuzzy = FUZZY[folderKey];
  if (fuzzy) {
    for (const [p, low] of lowered) {
      if (fuzzy.some((k) => low.includes(k))) return p;
    }
  }
  return null;
}

export function imapFetchRange(total, limit = 60) {
  const n = Number(total) || 0;
  if (n < 1) return null;
  const start = Math.max(1, n - limit + 1);
  return `${start}:${n}`;
}

/**
 * IMAP sequence ranges newest-first, in chunks (avoids huge single FETCH).
 * @param {number} total messages in mailbox
 * @param {number} limit max messages to pull (0 = all)
 * @param {number} chunkSize max messages per FETCH
 */
export function imapFetchRanges(total, limit = 500, chunkSize = 80) {
  const n = Number(total) || 0;
  if (n < 1) return [];
  const cap = limit > 0 ? Math.min(n, limit) : n;
  const oldest = n - cap + 1;
  const ranges = [];
  let end = n;
  while (end >= oldest) {
    const start = Math.max(oldest, end - chunkSize + 1);
    ranges.push(`${start}:${end}`);
    end = start - 1;
  }
  return ranges;
}
