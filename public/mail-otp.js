/**
 * 从邮件正文提取验证码：纯数字、字母数字、带 - 空格 分隔等，按置信度排序。
 * window.MailOtp.extractFromMail(mail)
 */
(function (global) {
  const OTP_KEYWORD =
    /验证码|校验码|动态码|确认码|安全码|登录码|激活码|一次性|有效期限|分钟内|请勿告知|verification\s*code|one[-\s]?time|(?:auth(?:entication)?|security)\s*code|passcode|pin\b|otp\b|your\s+code|code\s+is|enter\s+(?:the\s+)?code|确认号码|授权码|口令/i;

  const ENGLISH_NOISE =
    /^(please|thanks|thank|verify|click|email|login|secure|button|microsoft|google|apple|account|support|service|hello|dear|unsubscribe|copyright|privacy|policy|address|mobile|phone|www|http|href|style|class|span|table|tbody|width|height|center|strong|ffffff|mail|html|rich)$/i;

  /** @type {RegExp[]} */
  const TOKEN_PATTERNS = [
    /(?<![A-Za-z0-9])([A-Za-z0-9]{2,5}(?:[-\s_.][A-Za-z0-9]{2,5}){1,4})(?![A-Za-z0-9])/g,
    /(?<![A-Za-z0-9])([A-Za-z0-9]{4,12})(?![A-Za-z0-9])/g,
    /(?<![0-9])(\d{4,8})(?![0-9])/g,
  ];

  function coreOf(raw) {
    return String(raw).replace(/[\s\-_.]+/g, '');
  }

  function displayOf(raw) {
    return String(raw).trim().replace(/\s+/g, ' ');
  }

  function isWeakCore(core) {
    if (!core || core.length < 4 || core.length > 24) return true;
    if (!/^[A-Za-z0-9]+$/.test(core)) return true;
    if (ENGLISH_NOISE.test(core)) return true;
    if (core === '0000' || core === '000000' || core === '1234' || core === '123456') return true;
    if (core.length === 4 && /^20[12]\d$/.test(core)) return true;
    if (core.length >= 4 && /^20[12]\d{2,}$/.test(core)) return true;
    return false;
  }

  function isPlausibleToken(raw, extras) {
    const core = coreOf(raw);
    if (isWeakCore(core)) return false;

    const hasLetter = /[A-Za-z]/.test(core);
    const hasDigit = /\d/.test(core);
    const keyword = extras.keyword || extras.subjectHint;
    const isolated = extras.isolated || extras.bold || extras.ownLine;

    if (hasLetter && hasDigit) return core.length >= 4 && core.length <= 16;

    if (hasDigit && !hasLetter) return core.length >= 4 && core.length <= 8;

    if (hasLetter && !hasDigit) {
      if (!keyword) return false;
      if (core.length > 8) return false;
      if (/^[a-z]+$/i.test(core) && core.length >= 5 && !extras.isolated) return false;
      return true;
    }
    return keyword || isolated;
  }

  function pushCandidate(bucket, raw, score, reason, extras) {
    const display = displayOf(raw);
    const core = coreOf(raw);
    const hint = Object.assign({ keyword: score > 48 }, extras || {});
    if (!isPlausibleToken(raw, hint)) return;
    const code = display.includes('-') || display.includes(' ')
      ? display.replace(/\s+/g, ' ')
      : core.length <= 12
        ? display.replace(/\s/g, '')
        : core;
    if (isWeakCore(coreOf(code))) return;
    bucket.push({ code, core: coreOf(code), score, reason });
  }

  function scoreToken(core, context, extras) {
    let score = 20;
    const len = core.length;
    if (len === 6 || len === 8) score += 10;
    else if (len === 4 || len === 5) score += 6;
    const hasLetter = /[A-Za-z]/.test(core);
    const hasDigit = /\d/.test(core);
    if (hasLetter && hasDigit) score += 14;
    const ctx = context || '';
    if (OTP_KEYWORD.test(ctx)) score += 42;
    if (extras.subjectHint) score += 12;
    if (extras.bold) score += 26;
    if (extras.large) score += 18;
    if (extras.isolated) score += 22;
    if (extras.ownLine) score += 16;
    if (/[:：]\s*$/.test(ctx.slice(-8))) score += 10;
    if (/^[A-Z0-9]{4,10}$/.test(core) && hasLetter) score += 8;
    return score;
  }

  function contextAround(text, index, radius) {
    const r = radius || 80;
    const start = Math.max(0, index - r);
    const end = Math.min(text.length, index + r);
    return text.slice(start, end);
  }

  function scanTextForTokens(text, subjectHint, bucket, source) {
    if (!text) return;
    TOKEN_PATTERNS.forEach((re) => {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        const raw = m[1];
        const idx = m.index;
        const lineStart = text.lastIndexOf('\n', idx) + 1;
        const lineEnd = text.indexOf('\n', idx);
        const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd).trim();
        const isolated = new RegExp(
          `^\\s*${raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`
        ).test(line);
        const score = scoreToken(coreOf(raw), contextAround(text, idx), {
          isolated,
          ownLine: isolated && line.length < 56,
          subjectHint,
        });
        pushCandidate(bucket, raw, score, source, {
          isolated,
          ownLine: isolated && line.length < 56,
          subjectHint,
        });
      }
    });
  }

  function extractFromPlainText(text, subjectHint) {
    const out = [];
    scanTextForTokens(String(text), subjectHint, out, 'text');
    return out;
  }

  function parseFontSizePx(style) {
    if (!style) return 0;
    const m = style.match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/i);
    return m ? parseFloat(m[1]) : 0;
  }

  function looksLikeOtpNodeText(text) {
    const t = text.trim();
    if (t.length < 4 || t.length > 40) return false;
  const compact = coreOf(t);
    if (compact.length < 4 || compact.length > 16) return false;
    if (!/^[A-Za-z0-9][A-Za-z0-9\s\-_.]*[A-Za-z0-9]$/.test(t) && !/^[A-Za-z0-9]{4,16}$/.test(compact)) {
      return false;
    }
    return isPlausibleToken(t, { isolated: true, bold: true });
  }

  function extractFromHtml(html, subjectHint) {
    const out = [];
    if (!html) return out;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const root = tpl.content;
    root.querySelectorAll('script,style,noscript').forEach((n) => n.remove());
    const fullText = root.textContent || '';

    scanTextForTokens(fullText, subjectHint, out, 'html-scan');

    function walk(node, inStrong) {
      if (node.nodeType === Node.TEXT_NODE) return;
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();
      const strong =
        inStrong ||
        tag === 'strong' ||
        tag === 'b' ||
        parseFontSizePx(node.getAttribute('style')) >= 20;
      const text = (node.textContent || '').trim();
      if (/^(strong|b|td|span|p|div|font|center|h1|h2|h3|em)$/i.test(tag) && looksLikeOtpNodeText(text)) {
        const idx = fullText.indexOf(text);
        const ctx = idx >= 0 ? contextAround(fullText, idx) : text;
        const score = scoreToken(coreOf(text), ctx, {
          bold: strong || tag === 'strong' || tag === 'b',
          large: parseFontSizePx(node.getAttribute('style')) >= 18,
          isolated: true,
          ownLine: text.length < 48,
          subjectHint,
        });
        pushCandidate(out, text, score + 18, 'html-node', {
          bold: strong || tag === 'strong' || tag === 'b',
          large: parseFontSizePx(node.getAttribute('style')) >= 18,
          isolated: true,
          ownLine: text.length < 48,
          subjectHint,
        });
      }
      node.childNodes.forEach((ch) => walk(ch, strong));
    }

    root.childNodes.forEach((ch) => walk(ch, false));
    return out;
  }

  function rankCandidates(list) {
    const best = new Map();
    list.forEach((item) => {
      const key = item.core.toLowerCase();
      const prev = best.get(key);
      if (!prev || item.score > prev.score) best.set(key, item);
    });
    const ranked = [...best.values()]
      .map(({ code, core, score, reason }) => ({ code, core, score, reason }))
      .sort((a, b) => b.score - a.score);
    return ranked
      .filter((item) => !ranked.some((other) => other.core.length > item.core.length && other.core.toLowerCase().startsWith(item.core.toLowerCase())))
      .map(({ code, score, reason }) => ({ code, score, reason }));
  }

  function subjectHints(subject) {
    if (!subject) return false;
    return OTP_KEYWORD.test(subject) || /验证码|code|otp/i.test(subject);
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
    return rankCandidates(collected).filter((c) => c.score >= 38).slice(0, 5);
  }

  global.MailOtp = {
    extractFromMail,
    extractFromHtml,
    extractFromPlainText,
  };
})(typeof window !== 'undefined' ? window : globalThis);