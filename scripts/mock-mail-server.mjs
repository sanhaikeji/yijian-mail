import net from "node:net";

function fromModifiedUtf7(input) {
  return String(input).replace(/&([^-]*)-/g, (_, b64) => {
    if (!b64) return "&";
    const buf = Buffer.from(b64.replace(/,/g, "/"), "base64");
    let s = "";
    for (let i = 0; i < buf.length; i += 2) s += String.fromCharCode(buf.readUInt16BE(i));
    return s;
  });
}

function headerValue(raw, name) {
  const re = new RegExp(`^${name}:\\s*(.*)$`, "im");
  const m = String(raw).match(re);
  return m ? m[1].trim() : "";
}

function imapQuote(value) {
  return `"${String(value || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function mockEnvelope(raw) {
  const date = headerValue(raw, "Date") || new Date().toUTCString();
  const subject = headerValue(raw, "Subject") || "";
  const from = headerValue(raw, "From");
  const to = headerValue(raw, "To");
  const mid = headerValue(raw, "Message-ID") || "";
  const addr = (line) => {
    const m = String(line).match(/^(?:"?([^"<]*)"?\s*)?<?([^@\s>]+)@([^>\s]+)>?/);
    if (!m) return "NIL";
    const name = (m[1] || "").trim();
    return `((${name ? imapQuote(name) : "NIL"} NIL ${imapQuote(m[2])} ${imapQuote(m[3])}))`;
  };
  return `(${imapQuote(date)} ${imapQuote(subject)} ${addr(from)} ${addr(from)} ${addr(from)} ${addr(to)} NIL NIL NIL ${mid ? imapQuote(mid) : "NIL"})`;
}

function mockBodyStructure(raw) {
  const attach = String(raw).match(/filename="?([^"\r\n;]+)"?/i);
  if (attach) {
    const name = attach[1];
    return `(("TEXT" "HTML" ("CHARSET" "utf-8") NIL NIL "7BIT" 32 1 NIL NIL NIL NIL)("APPLICATION" "OCTET-STREAM" ("NAME" ${imapQuote(name)}) NIL NIL "BASE64" 16 NIL ("ATTACHMENT" ("FILENAME" ${imapQuote(name)})) NIL NIL) "MIXED" NIL NIL NIL NIL)`;
  }
  if (/Content-Type:\s*text\/html/i.test(raw)) {
    return `("TEXT" "HTML" ("CHARSET" "utf-8") NIL NIL "7BIT" 32 1 NIL NIL NIL NIL)`;
  }
  return `("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" 32 1 NIL NIL NIL NIL)`;
}

function quoteImap(path) {
  if (/^[A-Za-z0-9]+$/.test(path)) return path;
  return `"${path.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function parseCommand(line) {
  const trimmed = line.replace(/\r$/, "");
  const sp = trimmed.indexOf(" ");
  if (sp < 0) return { tag: trimmed, name: "", rest: "" };
  const tag = trimmed.slice(0, sp);
  const restAll = trimmed.slice(sp + 1);
  const sp2 = restAll.indexOf(" ");
  if (sp2 < 0) return { tag, name: restAll.toUpperCase(), rest: "" };
  return { tag, name: restAll.slice(0, sp2).toUpperCase(), rest: restAll.slice(sp2 + 1) };
}

export function createMailboxStore() {
  const now = new Date().toUTCString();
  const inboxRaw = [
    "From: Alice <alice@example.com>",
    "To: you@local.test",
    "Subject: Hello from mock IMAP",
    `Date: ${now}`,
    "Message-ID: <inbox-1@local.test>",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "This is a real fetched body from the mock inbox.",
  ].join("\r\n");
  const htmlRaw = [
    "From: Designer <design@example.com>",
    "To: you@local.test",
    "Subject: HTML newsletter",
    `Date: ${now}`,
    "Message-ID: <inbox-2@local.test>",
    "MIME-Version: 1.0",
    "Content-Type: multipart/mixed; boundary=--mock-mixed",
    "",
    "----mock-mixed",
    "Content-Type: text/html; charset=utf-8",
    "",
    "<html><body><h1>Rich HTML</h1><p>Mock <strong>newsletter</strong> body.</p></body></html>",
    "----mock-mixed",
    "Content-Type: image/png; name=pixel.png",
    "Content-Disposition: attachment; filename=pixel.png",
    "Content-Transfer-Encoding: base64",
    "",
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO6ZP1kAAAAASUVORK5CYII=",
    "----mock-mixed--",
  ].join("\r\n");
  return {
    boxes: {
      INBOX: {
        specialUse: "\\Inbox",
        messages: [
          { uid: 1, flags: ["\\Recent"], raw: inboxRaw },
          { uid: 2, flags: ["\\Recent"], raw: htmlRaw },
        ],
      },
      "已发送": {
        specialUse: "\\Sent",
        messages: [],
      },
      Drafts: { specialUse: "\\Drafts", messages: [] },
      Trash: { specialUse: "\\Trash", messages: [] },
      Junk: { specialUse: "\\Junk", messages: [] },
      Archive: { specialUse: "\\Archive", messages: [] },
    },
    nextUid: 2,
    smtpOutbox: [],
  };
}

function handleImap(socket, store) {
  let authed = false;
  let selected = null;
  let buf = "";
  let authPlain = false;
  const write = (s) => socket.write(s.endsWith("\r\n") ? s : `${s}\r\n`);
  write("* OK mock IMAP ready");

  const flushLine = (line) => {
    const { tag, name, rest } = parseCommand(line);
    if (!name) {
      write(`${tag} BAD empty`);
      return;
    }
    if (name === "CAPABILITY") {
      write("* CAPABILITY IMAP4rev1 AUTH=PLAIN LOGIN UIDPLUS IDLE");
      write(`${tag} OK CAPABILITY`);
      return;
    }
    if (name === "NOOP" || name === "ID") {
      write(`${tag} OK`);
      return;
    }
    if (name === "LOGOUT") {
      write("* BYE");
      write(`${tag} OK LOGOUT`);
      socket.end();
      return;
    }
    if (name === "LOGIN") {
      authed = true;
      write(`${tag} OK LOGIN`);
      return;
    }
    if (name === "AUTHENTICATE") {
      authPlain = tag;
      write("+ ");
      return;
    }
    if (!authed) {
      write(`${tag} NO not authenticated`);
      return;
    }
    if (name === "NAMESPACE") {
      write('* NAMESPACE (("" "/")) NIL NIL');
      write(`${tag} OK`);
      return;
    }
    if (name === "LIST" || name === "LSUB") {
      const args = rest.trim();
      if (args === '"" ""' || args === "\"\" \"\"") {
        write('* LIST (\\Noselect) "/" ""');
        write(`${tag} OK LIST`);
        return;
      }
      for (const [path, box] of Object.entries(store.boxes)) {
        const attrs = box.specialUse ? `(\\HasNoChildren ${box.specialUse})` : "(\\HasNoChildren)";
        write(`* ${name} ${attrs} "/" ${quoteImap(path)}`);
      }
      write(`${tag} OK ${name}`);
      return;
    }
    if (name === "STATUS") {
      let path;
      const r = rest.trim();
      if (r.startsWith('"')) {
        const end = r.indexOf('"', 1);
        path = r.slice(1, end);
      } else {
        path = r.split(" ")[0];
      }
      path = fromModifiedUtf7(path);
      const box = store.boxes[path];
      const n = box ? box.messages.length : 0;
      write(`* STATUS ${quoteImap(path)} (MESSAGES ${n} UNSEEN ${n} UIDNEXT ${store.nextUid})`);
      write(`${tag} OK STATUS`);
      return;
    }
    if (name === "SELECT" || name === "EXAMINE") {
      const path = fromModifiedUtf7(rest.replace(/^"/, "").replace(/"$/, ""));
      const box = store.boxes[path];
      if (!box) {
        write(`${tag} NO no such mailbox`);
        return;
      }
      selected = path;
      write(`* ${box.messages.length} EXISTS`);
      write("* 0 RECENT");
      write(`* OK [UIDVALIDITY 1]`);
      write(`* OK [UIDNEXT ${store.nextUid}]`);
      write(`* FLAGS (\\Seen \\Flagged \\Deleted \\Draft)`);
      write(`${tag} OK [READ-WRITE] SELECT`);
      return;
    }
    if (name === "IDLE") {
      write("+ idling");
      return;
    }
    if (name === "DONE") {
      write(`${tag} OK IDLE`);
      return;
    }
    if (name === "FETCH" || name === "UID") {
      const isUid = name === "UID";
      let fetchRest = rest;
      if (isUid) {
        const inner = parseCommand(`x ${rest}`);
        if (inner.name !== "FETCH") {
          write(`${tag} BAD`);
          return;
        }
        fetchRest = inner.rest;
      }
      const box = store.boxes[selected];
      if (!box) {
        write(`${tag} NO no mailbox`);
        return;
      }
      const seqPart = fetchRest.split(" ")[0];
      const [a, b] = seqPart.split(":").map((n) => Number(n));
      const start = Number.isFinite(a) ? a : 1;
      const end = Number.isFinite(b) ? b : start;
      const items = box.messages
        .map((msg, i) => ({ msg, seq: i + 1 }))
        .filter(({ msg, seq }) => {
          const key = isUid ? msg.uid : seq;
          return key >= Math.min(start, end) && key <= Math.max(start, end);
        });
      const wantsFull = /BODY(?:\.PEEK)?\[\]|\bRFC822\b(?!\.)/i.test(fetchRest);
      const wantsHeader = /BODY(?:\.PEEK)?\[HEADER/i.test(fetchRest);
      for (const { msg, seq } of items) {
        const raw = String(msg.raw).replace(/\r?\n/g, "\r\n");
        const flags = msg.flags.join(" ");
        if (wantsFull || (!wantsHeader && !/ENVELOPE/i.test(fetchRest))) {
          const body = Buffer.from(raw, "utf8");
          socket.write(
            `* ${seq} FETCH (UID ${msg.uid} FLAGS (${flags}) BODY[] {${body.length}}\r\n`,
          );
          socket.write(body);
          socket.write(`)\r\n`);
          continue;
        }
        const headerEnd = raw.search(/\r\n\r\n/);
        const headers = headerEnd >= 0 ? raw.slice(0, headerEnd + 2) : raw;
        const headerBuf = Buffer.from(headers, "utf8");
        const env = mockEnvelope(raw);
        const structure = mockBodyStructure(raw);
        socket.write(
          `* ${seq} FETCH (UID ${msg.uid} FLAGS (${flags}) ENVELOPE ${env} BODYSTRUCTURE ${structure} BODY[HEADER] {${headerBuf.length}}\r\n`,
        );
        socket.write(headerBuf);
        socket.write(`)\r\n`);
      }
      write(`${tag} OK FETCH`);
      return;
    }
    write(`${tag} OK ignored ${name}`);
  };

  socket.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      const trimmed = line.replace(/\r$/, "");
      if (authPlain) {
        const tag = authPlain;
        authPlain = false;
        authed = true;
        write(`${tag} OK AUTHENTICATE`);
        continue;
      }
      if (trimmed.trim() === "DONE") {
        write("* OK");
        continue;
      }
      flushLine(line);
    }
  });
}

export function listenMockMail(store = createMailboxStore()) {
  return new Promise((resolve, reject) => {
    const imapServer = net.createServer((socket) => handleImap(socket, store));
    imapServer.listen(0, "127.0.0.1", () => {
      const imapPort = imapServer.address().port;
      const smtpServer = net.createServer((socket) => {
        let buf = "";
        let dataMode = false;
        let chunks = "";
        const send = (s) => socket.write(`${s}\r\n`);
        send("220 mock SMTP");
        socket.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          if (dataMode) {
            if (buf.includes("\r\n.\r\n")) {
              const raw = buf.replace(/\r\n\.\r\n[\s\S]*$/, "").replace(/^\r\n/, "");
              store.smtpOutbox.push({ raw });
              const uid = store.nextUid++;
              const normalized = raw.includes("\r\n") ? raw : raw.replace(/\n/g, "\r\n");
              store.boxes["已发送"].messages.push({
                uid,
                flags: ["\\Seen"],
                raw: normalized,
              });
              dataMode = false;
              buf = "";
              send("250 OK");
            }
            return;
          }
          let idx;
          while ((idx = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, idx).replace(/\r$/, "");
            buf = buf.slice(idx + 1);
            const cmd = line.split(" ")[0].toUpperCase();
            if (cmd === "EHLO" || cmd === "HELO") {
              send("250-mock");
              send("250 AUTH PLAIN LOGIN");
            } else if (cmd === "MAIL" || cmd === "RCPT" || cmd === "AUTH") send("250 OK");
            else if (cmd === "DATA") {
              dataMode = true;
              chunks = "";
              send("354 go");
            } else if (cmd === "QUIT") {
              send("221 bye");
              socket.end();
            } else send("250 OK");
          }
        });
      });
      smtpServer.listen(0, "127.0.0.1", () => {
        const smtpPort = smtpServer.address().port;
        resolve({
          store,
          imapPort,
          smtpPort,
          close() {
            imapServer.close();
            smtpServer.close();
          },
        });
      });
    });
    imapServer.on("error", reject);
  });
}
