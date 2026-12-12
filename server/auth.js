import { getIdentity } from "../cursor/identity.js";
import { runWithViewer } from "./viewer-context.js";

/** Cursor 登录态：每位访问者独立的邮箱配置与缓存 */
export async function requireApiViewer(req, res, next) {
  try {
    const identity = await getIdentity(req);
    let viewerId;
    if (identity.verified) {
      viewerId = identity.sub;
    } else if (process.env.NODE_ENV !== "production") {
      viewerId = "dev-local";
    } else {
      res.status(401).json({ error: "请使用 Cursor 登录后打开本应用" });
      return;
    }
    req.yijianViewerId = viewerId;
    runWithViewer(viewerId, () => next());
  } catch (err) {
    res.status(401).json({ error: "无法验证访问身份" });
  }
}