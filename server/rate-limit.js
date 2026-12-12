const buckets = new Map();

export function allowSync(viewerId, intervalMs = 30_000) {
  const key = viewerId || "anon";
  const now = Date.now();
  const last = buckets.get(key) || 0;
  if (now - last < intervalMs) return false;
  buckets.set(key, now);
  return true;
}