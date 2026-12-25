import sanitizeHtml from "sanitize-html";
import { sanitizeInlineStyle, sanitizeStyleBlock } from "./mail-css-sanitize.js";

const EXTRA_TAGS = [
  "img", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "br", "style", "center", "font",
  "span", "u", "s", "strike", "sub", "sup", "thead", "tbody", "tfoot", "colgroup", "col",
  "picture", "source",
];

const LAYOUT_ATTRS = [
  "align", "valign", "bgcolor", "background", "width", "height", "border",
  "cellpadding", "cellspacing", "colspan", "rowspan", "role",
];

const OPTIONS = {
  allowedTags: sanitizeHtml.defaults.allowedTags.concat(EXTRA_TAGS),
  allowedAttributes: {
    ...sanitizeHtml.defaults.allowedAttributes,
    img: ["src", "alt", "width", "height", "style", "border"],
    a: ["href", "name", "target", "rel", "style"],
    table: LAYOUT_ATTRS.concat(["class", "style"]),
    td: LAYOUT_ATTRS.concat(["class", "style"]),
    th: LAYOUT_ATTRS.concat(["class", "style"]),
    tr: ["align", "valign", "bgcolor", "class", "style"],
    div: ["class", "style", "align", "bgcolor"],
    span: ["class", "style"],
    p: ["class", "style", "align"],
    "*": ["class", "style", "id"],
  },
  allowedSchemes: ["http", "https", "mailto", "data", "cid"],
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  textFilter(text, tagName) {
    if (tagName === "style") return sanitizeStyleBlock(text);
    return text;
  },
  transformTags: {
    "*": (tagName, attribs) => {
      if (attribs.style) {
        const cleaned = sanitizeInlineStyle(attribs.style);
        if (cleaned) attribs.style = cleaned;
        else delete attribs.style;
      }
      if (attribs.width) {
        const w = parseInt(attribs.width, 10);
        if (Number.isFinite(w) && w > 1200) attribs.width = "1200";
      }
      return { tagName, attribs };
    },
  },
};

export function sanitizeMailHtml(html) {
  if (!html) return "";
  return sanitizeHtml(html, OPTIONS);
}