const ALLOWED = new Set(["same-origin", "none"]);

export function rejectUntrustedWrite(req, res, next) {
  const method = (req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    next();
    return;
  }
  const site = req.get("sec-fetch-site");
  if (site && !ALLOWED.has(site)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
}