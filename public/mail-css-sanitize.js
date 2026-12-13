/**
 * Strip dangerous CSS while keeping typical newsletter / HTML-email styling.
 */
(function (root) {
  'use strict';

  const STYLE_URL_BAD = /url\s*\(\s*(['"]?)\s*(?:javascript:|data:text\/html)/gi;
  const STYLE_BAD_TOKENS = [
    /@import/gi,
    /expression\s*\(/gi,
    /javascript:/gi,
    /behavior\s*:/gi,
    /-moz-binding/gi,
    /binding\s*:/gi,
  ];

  function stripBadCss(css) {
    if (!css) return '';
    let out = String(css);
    STYLE_BAD_TOKENS.forEach((re) => {
      out = out.replace(re, '');
    });
    out = out.replace(STYLE_URL_BAD, 'url($1');
    return out;
  }

  function sanitizeStyleBlock(css) {
    return stripBadCss(css).trim();
  }

  function sanitizeInlineStyle(style) {
    return stripBadCss(style).trim();
  }

  root.MailCssSanitize = {
    sanitizeStyleBlock,
    sanitizeInlineStyle,
    stripBadCss,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);