import fs from "fs";
import path from "path";
import os from "os";

function configDir() {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "yijian-mail");
}

function configPath() {
  return path.join(configDir(), "account.json");
}

export function loadAccount() {
  try {
    const raw = fs.readFileSync(configPath(), "utf8");
    const data = JSON.parse(raw);
    if (!data?.email || !data?.password) return null;
    return data;
  } catch {
    return null;
  }
}

export function saveAccount(account) {
  const dir = configDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = configPath();
  fs.writeFileSync(file, JSON.stringify(account, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(dir, 0o700);
    fs.chmodSync(file, 0o600);
  } catch {
    /* best effort on Windows */
  }
}

export function clearAccount() {
  try {
    fs.unlinkSync(configPath());
  } catch {
    /* ignore */
  }
}

export const PRESETS = {
  qq: {
    label: "QQ 邮箱",
    imap: { host: "imap.qq.com", port: 993, secure: true },
    smtp: { host: "smtp.qq.com", port: 465, secure: true },
    hint: "需在 QQ 邮箱设置中开启 IMAP/SMTP，并使用授权码作为密码。",
  },
  netease163: {
    label: "网易 163",
    imap: { host: "imap.163.com", port: 993, secure: true },
    smtp: { host: "smtp.163.com", port: 465, secure: true },
    hint: "请使用客户端授权密码，不是登录密码。",
  },
  gmail: {
    label: "Gmail",
    imap: { host: "imap.gmail.com", port: 993, secure: true },
    smtp: { host: "smtp.gmail.com", port: 465, secure: true },
    hint: "需开启两步验证并使用应用专用密码。",
  },
  outlook: {
    label: "Outlook / Microsoft 365",
    imap: { host: "outlook.office365.com", port: 993, secure: true },
    smtp: { host: "smtp.office365.com", port: 587, secure: false },
    hint: "若启用安全默认值，可能需在账户安全中允许 SMTP。",
  },
  custom: {
    label: "自定义",
    imap: { host: "", port: 993, secure: true },
    smtp: { host: "", port: 465, secure: true },
    hint: "填写你的 IMAP/SMTP 服务器地址。",
  },
};