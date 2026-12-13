/** CSS scrubbers — keep in sync with public/mail-css-sanitize.js */

const STYLE_URL_BAD = /url\s*\(\s*(['"]?)\s*(?:javascript:|data:text\/html)/gi;
const STYLE_BAD_TOKENS = [
  /@import/gi,
  /expression\s*\(/gi,
  /javascript:/gi,
  /behavior\s*:/gi,
  /-moz-binding/gi,
  /binding\s*:/gi,
];

export function stripBadCss(css) {
  if (!css) return "";
  let out = String(css);
  for (const re of STYLE_BAD_TOKENS) {
    out = out.replace(re, "");
  }
  out = out.replace(STYLE_URL_BAD, "url($1");
  return out;
}

export function sanitizeStyleBlock(css) {
  return stripBadCss(css).trim();
}

export function sanitizeInlineStyle(style) {
  return stripBadCss(style).trim();
}