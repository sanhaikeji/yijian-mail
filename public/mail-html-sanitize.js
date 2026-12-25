/**
 * DOM-based HTML email sanitization (Tauri / static UI). Keeps <style> and layout attrs.
 */
(function (root) {
  'use strict';

  const Css = root.MailCssSanitize;
  if (!Css) return;

  const REMOVE_TAGS = new Set([
    'script', 'iframe', 'object', 'embed', 'meta', 'base', 'form', 'link', 'applet',
  ]);

  const UNSAFE_ATTR_RE = /^(on\w+|srcdoc|xlink:href|formaction)$/i;

  function scrubUrlAttr(value) {
    return /^\s*javascript:/i.test(value || '') ? '' : value;
  }

  function sanitizeMailHtml(raw) {
    if (!raw) return '';
    const tpl = document.createElement('template');
    tpl.innerHTML = raw;
    tpl.content.querySelectorAll([...REMOVE_TAGS].join(',')).forEach((n) => n.remove());
    tpl.content.querySelectorAll('style').forEach((el) => {
      el.textContent = Css.sanitizeStyleBlock(el.textContent || '');
    });
    tpl.content.querySelectorAll('*').forEach((el) => {
      [...el.attributes].forEach((attr) => {
        const n = attr.name.toLowerCase();
        const v = attr.value || '';
        if (UNSAFE_ATTR_RE.test(n)) {
          el.removeAttribute(attr.name);
          return;
        }
        if ((n === 'href' || n === 'src') && scrubUrlAttr(v) === '') {
          el.removeAttribute(attr.name);
          return;
        }
        if (n === 'style') {
          const next = Css.sanitizeInlineStyle(v);
          if (next) el.setAttribute('style', next);
          else el.removeAttribute('style');
        }
      });
    });
    return tpl.innerHTML;
  }

  /** Preserve vendor table layouts; only cap oversized fixed widths. */
  function normalizeMailHtmlLayout(html) {
    if (!html) return '';
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    tpl.content.querySelectorAll('[width]').forEach((el) => {
      const w = parseInt(el.getAttribute('width'), 10);
      if (Number.isFinite(w) && w > 1200) el.setAttribute('width', '1200');
    });
    return tpl.innerHTML;
  }

  root.MailHtml = {
    sanitizeMailHtml,
    normalizeMailHtmlLayout,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);