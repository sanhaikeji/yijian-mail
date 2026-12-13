/**
 * 从邮件正文提取可能的验证码（4 位 / 6 位为主），按置信度排序。
 * 暴露为 window.MailOtp.extractFromMail(mail)
 */
(function (global) {
  const OTP_KEYWORD =
    /验证码|校验码|动态码|确认码|安全码|登录码|一次性|有效期限|分钟内|请勿告知|verification\s*code|one[-\s]?time|(?:auth(?:entication)?|security)\s*code|passcode|otp|your\s+code|code\s+is|enter\s+(?:the\s+)?code|确认号码/i;

  const CODE_RE = /(?<![0-9])(\d{4}|\d{6})(?![0-9])/g;

  function isWeakCode(code) {
    if (code === '0000' || code === '000000' || code === '1234' || code === '123456') return true;
    if (code.length === 4 && /^20[12]\d$/.test(code)) return true;
    if (code.length === 6 && /^20[12]\d{2}$/.test(code)) return true;
    return false;
  }

  function pushCandidate(bucket, code, score, reason) {
    if (!code || isWeakCode(code)) return;
    bucket.push({ code, score, reason });
  }

  function scoreFromContext(code, context, extras) {
    let score = code.length === 6 ? 28 : 18;
    const ctx = context || '';
    if (OTP_KEYWORD.test(ctx)) score += 42;
    if (extras.bold) score += 26;
    if (extras.large) score += 18;
    if (extras.isolated) score += 22;
    if (extras.ownLine) score += 16;
    if (extras.subjectHint) score += 12;
    if (/[:：]\s*$/.test(ctx.slice(-6))) score += 10;
    return score;
  }

  function contextAround(text, index, radius) {
    const r = radius || 72;
    const start = Math.max(0, index - r);
    const end = Math.min(text.length, index + r);
    return text.slice(start, end);
  }

  function extractFromPlainText(text, subjectHint) {
    const out = [];
    if (!text) return out;
    const lines = String(text).split(/\r?\n/);
    lines.forEach((line, li) => {
      const trimmed = line.trim();
      const ownLine = trimmed.length < 48;
      let m;
      CODE_RE.lastIndex = 0;
      while ((m = CODE_RE.exec(line)) !== null) {
        const code = m[1];
        const isolated = new RegExp(`^\\s*${code}\\s*$`).test(trimmed);
        const score = scoreFromContext(code, contextAround(text, m.index) + line, {
          isolated,
          ownLine: ownLine && isolated,
          subjectHint,
        });
        pushCandidate(out, code, score, 'text');
      }
    });
    return out;
  }

  function parseFontSizePx(style) {
    if (!style) return 0;
    const m = style.match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/i);
    return m ? parseFloat(m[1]) : 0;
  }

  function extractFromHtml(html, subjectHint) {
    const out = [];
    if (!html) return out;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const root = tpl.content;

    root.querySelectorAll('script,style,noscript').forEach((n) => n.remove());

    const fullText = root.textContent || '';

    function walk(node, inStrong) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || '';
        let m;
        CODE_RE.lastIndex = 0;
        while ((m = CODE_RE.exec(text)) !== null) {
          const code = m[1];
          const idx = fullText.indexOf(code);
          const ctx = idx >= 0 ? contextAround(fullText, idx) : text;
          const score = scoreFromContext(code, ctx, {
            bold: inStrong,
            subjectHint,
          });
          pushCandidate(out, code, score, 'html-text');
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();
      const strong =
        inStrong ||
        tag === 'strong' ||
        tag === 'b' ||
        parseFontSizePx(node.getAttribute('style')) >= 20;
      const text = (node.textContent || '').trim();
      if (/^(strong|b|td|span|p|div|font|center)$/i.test(tag)) {
        const only = text.replace(/\s+/g, '');
        if (/^\d{4}$/.test(only) || /^\d{6}$/.test(only)) {
          const idx = fullText.indexOf(text);
          const ctx = idx >= 0 ? contextAround(fullText, idx) : text;
          const score = scoreFromContext(only, ctx, {
            bold: strong || tag === 'strong' || tag === 'b',
            large: parseFontSizePx(node.getAttribute('style')) >= 18,
            isolated: true,
            ownLine: text.length < 40,
            subjectHint,
          });
          pushCandidate(out, only, score + 15, 'html-node');
        }
      }
      node.childNodes.forEach((ch) => walk(ch, strong));
    }

    root.childNodes.forEach((ch) => walk(ch, false));

    return out;
  }

  function rankCandidates(list) {
    const best = new Map();
    list.forEach((item) => {
      const prev = best.get(item.code);
      if (!prev || item.score > prev.score) best.set(item.code, item);
    });
    return [...best.values()].sort((a, b) => b.score - a.score);
  }

  function subjectHints(subject) {
    if (!subject) return false;
    return OTP_KEYWORD.test(subject) || /验证码|code/i.test(subject);
  }

  function extractFromMail(mail) {
    if (!mail) return [];
    const subjectHint = subjectHints(mail.subject);
    const collected = [];
    (mail.messages || []).forEach((msg) => {
      if (msg.html) collected.push(...extractFromHtml(msg.html, subjectHint));
      const textParts = msg.text || [];
      if (textParts.length) {
        collected.push(...extractFromPlainText(textParts.join('\n'), subjectHint));
      }
    });
    return rankCandidates(collected).filter((c) => c.score >= 35).slice(0, 4);
  }

  global.MailOtp = {
    extractFromMail,
    extractFromHtml,
    extractFromPlainText,
  };
})(typeof window !== 'undefined' ? window : globalThis);