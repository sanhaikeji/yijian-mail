/** @param {string | string[] | undefined} raw */
export function parseEmailList(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s).trim()).filter((s) => s.includes("@"));
  }
  return String(raw || "")
    .split(/[,;\s\n\r]+/)
    .map((s) => s.trim())
    .filter((s) => s.includes("@"));
}