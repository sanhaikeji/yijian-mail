/** Turn IMAP/SMTP library errors into a short Chinese sentence. */
export function humanizeMailError(err) {
  if (!err) return "连接失败";
  const parts = [
    err.message,
    err.response,
    err.responseText,
    err.code,
    err.serverResponseCode,
    err.authenticationFailed ? "authentication failed" : "",
  ]
    .filter(Boolean)
    .map(String);
  const raw = parts.join(" ").trim();
  if (!raw) return "连接失败";

  if (/auth|login|password|credential|535|authentication|AUTHORIZATIONFAILED|授权|密码/i.test(raw)) {
    return "登录失败：请确认邮箱地址正确，并使用邮箱服务商提供的客户端授权码（不是网页登录密码）。";
  }
  if (/ClosedAfterConnectTLS|ECONNRESET|socket hang up|connection closed|disconnected/i.test(raw)) {
    return "邮件服务器断开了连接，请稍后重试。";
  }
  if (/certificate|handshake|unable to verify|self[- ]signed|\bssl\b|\btls\b/i.test(raw)) {
    return "安全连接失败：请检查 IMAP/SMTP 主机名与端口（QQ/163 需开启 SSL）。";
  }
  if (/timeout|timed out|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(raw)) {
    return "无法连接邮件服务器：请检查网络，或 IMAP/SMTP 地址是否填写正确。";
  }
  if (/^command failed$/i.test(String(err.message || "").trim())) {
    const detail = String(err.response || err.responseText || "").trim();
    if (detail) return `邮件服务器拒绝了请求：${detail}`;
    return "邮件服务器拒绝了连接或登录，请检查授权码和 IMAP/SMTP 设置。";
  }
  return String(err.message || raw);
}
