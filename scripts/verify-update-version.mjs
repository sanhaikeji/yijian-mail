/**
 * Prerelease compare regression (must match Rust update.rs).
 * Run: node scripts/verify-update-version.mjs
 */
const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

function cmpPrereleaseIdent(x, y) {
  const xn = /^\d+$/.test(x) ? Number(x) : NaN;
  const yn = /^\d+$/.test(y) ? Number(y) : NaN;
  if (!Number.isNaN(xn) && !Number.isNaN(yn)) return xn > yn ? 1 : xn < yn ? -1 : 0;
  if (!Number.isNaN(xn)) return -1;
  if (!Number.isNaN(yn)) return 1;
  return x > y ? 1 : x < y ? -1 : 0;
}

function cmpPrerelease(a, b) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const as = a.split(".");
  const bs = b.split(".");
  const n = Math.max(as.length, bs.length);
  for (let i = 0; i < n; i += 1) {
    const x = as[i];
    const y = bs[i];
    if (x == null) return -1;
    if (y == null) return 1;
    const c = cmpPrereleaseIdent(x, y);
    if (c !== 0) return c;
  }
  return 0;
}

function parseSemverFull(raw) {
  const s = String(raw || "").trim().replace(/^[vV]/, "");
  const dash = s.indexOf("-");
  const base = dash >= 0 ? s.slice(0, dash) : s;
  const pre = dash >= 0 ? s.slice(dash + 1).toLowerCase() : "";
  const parts = base.split(".");
  return {
    major: Number(parts[0]) || 0,
    minor: Number(parts[1]) || 0,
    patch: Number(String(parts[2] || "0").replace(/\D.*/, "")) || 0,
    pre,
  };
}

function versionGreater(latest, current) {
  const a = parseSemverFull(latest);
  const b = parseSemverFull(current);
  if (a.major !== b.major) return a.major > b.major;
  if (a.minor !== b.minor) return a.minor > b.minor;
  if (a.patch !== b.patch) return a.patch > b.patch;
  return cmpPrerelease(a.pre, b.pre) > 0;
}

assert(versionGreater("1.3.0-rc.10", "1.3.0-rc.9"), "rc.10 > rc.9");
assert(!versionGreater("1.3.0-rc.9", "1.3.0-rc.10"), "rc.9 !> rc.10");
assert(versionGreater("1.3.0", "1.3.0-rc.9"), "release > rc");
assert(!versionGreater("1.3.0-rc.1", "1.3.0"), "rc < release");

if (failures.length) {
  console.error("FAIL");
  failures.forEach((f) => console.error(" -", f));
  process.exit(1);
}
console.log("OK: update version compare");