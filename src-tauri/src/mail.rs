use crate::config::{account_by_id, active_account_id, list_all_account_entries, load_account, Account};
use chrono::{Datelike, Local, TimeZone, Timelike};
use imap::types::Flag;
use imap::Session;
use lettre::transport::smtp::authentication::{Credentials, Mechanism};
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::message::Mailbox;
use lettre::{Message, SmtpTransport, Transport};
use mailparse::{DispositionType, MailHeaderMap};
use native_tls::TlsConnector;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::TcpStream;
use std::sync::{Arc, Mutex};

#[derive(Clone, Serialize)]
pub struct UiMessage {
    pub name: String,
    pub email: String,
    pub avatar: String,
    pub tone: String,
    pub time: String,
    pub to: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
    #[serde(rename = "htmlHeld", default, skip_serializing_if = "std::ops::Not::not")]
    pub html_held: bool,
}

#[derive(Clone, Serialize)]
pub struct UiAttachment {
    pub name: String,
    pub size: String,
    pub kind: String,
    pub tone: String,
    #[serde(rename = "sizeBytes", skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
}

#[derive(Clone, Serialize)]
pub struct UiMail {
    pub id: String,
    pub thread: String,
    pub folder: String,
    pub rank: u32,
    pub uid: u32,
    pub mailbox: String,
    pub name: String,
    pub email: String,
    pub avatar: String,
    pub tone: String,
    pub subject: String,
    pub snippet: String,
    pub time: String,
    #[serde(rename = "dateLabel")]
    pub date_label: String,
    pub unread: bool,
    pub starred: bool,
    pub tags: Vec<String>,
    pub attachments: Vec<UiAttachment>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub draft: bool,
    pub messages: Vec<UiMessage>,
    #[serde(rename = "accountId", default, skip_serializing_if = "String::is_empty")]
    pub account_id: String,
    #[serde(rename = "sortTs", default)]
    pub sort_ts: i64,
}

pub struct AppState {
    pub account: Option<Account>,
    pub mails: Vec<UiMail>,
    pub mailbox_maps: HashMap<String, HashMap<String, String>>,
    pub synced_at: Option<String>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            account: load_account(),
            mails: Vec::new(),
            mailbox_maps: HashMap::new(),
            synced_at: None,
        }
    }
}

pub fn account_for_mail(state: &AppState, mail: &UiMail) -> Result<Account, String> {
    if !mail.account_id.is_empty() {
        if let Ok(account) = account_by_id(&mail.account_id) {
            return Ok(account);
        }
    }
    if let Some(id) = active_account_id() {
        return account_by_id(&id);
    }
    state.account.clone().ok_or_else(|| "尚未配置邮箱".into())
}

pub type SharedState = Arc<Mutex<AppState>>;

const FOLDER_CANDIDATES: &[(&str, &[&str])] = &[
    ("inbox", &["INBOX"]),
    (
        "sent",
        &["Sent", "Sent Items", "Sent Messages", "[Gmail]/Sent Mail", "已发送"],
    ),
    ("drafts", &["Drafts", "[Gmail]/Drafts", "草稿箱"]),
    ("trash", &["Trash", "Deleted", "[Gmail]/Trash", "已删除邮件"]),
    ("archive", &["Archive", "[Gmail]/All Mail", "归档"]),
    ("spam", &["Spam", "Junk", "[Gmail]/Spam", "垃圾邮件"]),
];

fn avatar_char(name: &str, email: &str) -> String {
    let src = if !name.is_empty() {
        name
    } else if !email.is_empty() {
        email
    } else {
        "?"
    };
    src.chars().next().unwrap_or('?').to_uppercase().to_string()
}

fn format_time(date: chrono::DateTime<Local>) -> String {
    let now = Local::now();
    if date.date_naive() == now.date_naive() {
        return date.format("%H:%M").to_string();
    }
    let yesterday = now.date_naive() - chrono::Days::new(1);
    if date.date_naive() == yesterday {
        return "昨天".into();
    }
    format!("{}月{}日", date.month(), date.day())
}

fn format_date_label(date: chrono::DateTime<Local>) -> String {
    format!(
        "{}年{}月{}日 {:02}:{:02}",
        date.year(),
        date.month(),
        date.day(),
        date.hour(),
        date.minute()
    )
}

fn split_paragraphs(text: &str) -> Vec<String> {
    text.split("\n\n")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(|p| p.to_string())
        .collect()
}

struct Xoauth2(String);

impl imap::Authenticator for Xoauth2 {
    type Response = String;
    fn process(&self, _: &[u8]) -> Self::Response {
        self.0.clone()
    }
}

fn mailbox_secret(account: &Account) -> Result<(String, bool), String> {
    if account.auth_kind == "oauth" {
        if account.refresh_token.trim().is_empty() {
            return Err("OAuth 登录已失效，请重新用浏览器登录".into());
        }
        let token = crate::oauth::refresh_access_token(&account.preset, &account.refresh_token)?;
        return Ok((token, true));
    }
    if account.password.trim().is_empty() {
        return Err("无法读取已保存的邮箱密码。请重新填写授权码；若系统密钥环已锁定，请先解锁后再打开应用。".into());
    }
    Ok((account.password.clone(), false))
}

fn connect_imap(account: &Account) -> Result<Session<native_tls::TlsStream<TcpStream>>, String> {
    let tls = TlsConnector::builder()
        .build()
        .map_err(|e| e.to_string())?;
    let domain = account.imap.host.as_str();
    let client = imap::connect(
        (domain, account.imap.port),
        domain,
        &tls,
    )
    .map_err(|e| format!("IMAP 连接失败: {e}"))?;
    let (secret, oauth) = mailbox_secret(account)?;
    if oauth {
        let sasl = format!("user={}\x01auth=Bearer {}\x01\x01", account.email, secret);
        return client
            .authenticate("XOAUTH2", &Xoauth2(sasl))
            .map_err(|e| format!("IMAP 登录失败: {}", e.0));
    }
    client
        .login(&account.email, &secret)
        .map_err(|e| format!("IMAP 登录失败: {}", e.0))
}

fn list_mailboxes(session: &mut Session<native_tls::TlsStream<TcpStream>>) -> Vec<String> {
    session
        .list(None, Some("*"))
        .map(|names| names.iter().map(|n| n.name().to_string()).collect())
        .unwrap_or_default()
}

fn resolve_mailbox(paths: &[String], folder_key: &str, cache: &mut HashMap<String, String>) -> Option<String> {
    if let Some(p) = cache.get(folder_key) {
        return Some(p.clone());
    }
    let candidates = FOLDER_CANDIDATES
        .iter()
        .find(|(k, _)| *k == folder_key)
        .map(|(_, c)| *c)
        .unwrap_or(&[]);
    for c in candidates {
        if paths.iter().any(|p| p == c) {
            cache.insert(folder_key.to_string(), c.to_string());
            return Some(c.to_string());
        }
    }
    for c in candidates {
        let cl = c.to_lowercase();
        if let Some(hit) = paths
            .iter()
            .find(|p| p.to_lowercase() == cl || p.to_lowercase().ends_with(&cl))
        {
            cache.insert(folder_key.to_string(), hit.clone());
            return Some(hit.clone());
        }
    }
    let keywords: &[&str] = match folder_key {
        "sent" => &["sent", "已发送", "发件"],
        "drafts" => &["draft", "草稿"],
        "trash" => &["trash", "deleted", "已删除", "删除"],
        "archive" => &["archive", "归档", "all mail"],
        "spam" => &["spam", "junk", "垃圾"],
        "inbox" => &["inbox", "收件"],
        _ => &[],
    };
    if !keywords.is_empty() {
        for p in paths {
            let low = p.to_lowercase();
            if keywords.iter().any(|k| low.contains(k)) {
                cache.insert(folder_key.to_string(), p.clone());
                return Some(p.clone());
            }
        }
    }
    None
}

fn format_size_human(bytes: u64) -> String {
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    if bytes < 1024 * 1024 {
        return format!("{} KB", (bytes as f64 / 1024.).round().max(1.));
    }
    format!("{:.1} MB", bytes as f64 / (1024. * 1024.))
}

fn attachment_kind(filename: &str) -> (String, String) {
    let ext = filename
        .rsplit('.')
        .next()
        .unwrap_or("file")
        .to_uppercase();
    let kind = ext.chars().take(4).collect::<String>();
    let tone = match ext.as_str() {
        "PDF" => "danger",
        "ZIP" | "RAR" | "7Z" => "warning",
        "PNG" | "JPG" | "JPEG" | "GIF" | "WEBP" => "info",
        _ => "info",
    };
    (kind, tone.into())
}

fn clean_filename(raw: &str) -> String {
    raw.trim().trim_matches('"').trim_matches('\'').to_string()
}

fn part_filename(part: &mailparse::ParsedMail<'_>) -> Option<String> {
    let cd = part.get_content_disposition();
    cd.params
        .get("filename")
        .or_else(|| part.ctype.params.get("name"))
        .map(|s| clean_filename(s))
        .filter(|n| !n.is_empty())
}

fn part_is_attachment_part(part: &mailparse::ParsedMail<'_>) -> bool {
    let Some(_name) = part_filename(part) else {
        return false;
    };
    let cd = part.get_content_disposition();
    if cd.disposition == DispositionType::Attachment {
        return true;
    }
    let mime = part.ctype.mimetype.as_str();
    mime != "text/plain" && mime != "text/html"
}

fn collect_attachment_meta(part: &mailparse::ParsedMail<'_>, out: &mut Vec<UiAttachment>) {
    if part_is_attachment_part(part) {
        if let Some(name) = part_filename(part) {
            let size_bytes = part
                .headers
                .get_first_header("Content-Length")
                .and_then(|h| h.get_value().trim().parse::<u64>().ok());
            let size = size_bytes
                .map(format_size_human)
                .unwrap_or_else(|| "—".into());
            let (kind, tone) = attachment_kind(&name);
            if !out.iter().any(|a| a.name == name) {
                out.push(UiAttachment {
                    name,
                    size,
                    kind,
                    tone,
                    size_bytes,
                });
            }
        }
    }
    for sub in &part.subparts {
        collect_attachment_meta(sub, out);
    }
}

fn normalize_filename_token(raw: &str) -> String {
    let s = raw.trim();
    if s.is_empty() {
        return String::new();
    }
    urlencoding::decode(s)
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| s.to_string())
}

fn filenames_equivalent(a: &str, b: &str) -> bool {
    let a = normalize_filename_token(a);
    let b = normalize_filename_token(b);
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b || a.eq_ignore_ascii_case(&b) {
        return true;
    }
    let decode = |s: &str| {
        urlencoding::decode(s)
            .map(|c| c.into_owned())
            .unwrap_or_else(|_| s.to_string())
    };
    let da = decode(&a);
    let db = decode(&b);
    da == b || db == a || da == db || da.eq_ignore_ascii_case(&b) || db.eq_ignore_ascii_case(&a)
}

fn filename_matches(want: &str, part: &mailparse::ParsedMail<'_>) -> bool {
    part_filename(part)
        .map(|n| filenames_equivalent(want, &n))
        .unwrap_or(false)
}

fn part_content_id(part: &mailparse::ParsedMail<'_>) -> Option<String> {
    part.headers
        .get_first_header("Content-ID")
        .map(|h| {
            h.get_value()
                .trim()
                .trim_matches('<')
                .trim_matches('>')
                .to_string()
        })
        .filter(|s| !s.is_empty())
}

fn content_ids_equivalent(want: &str, part_cid: &str) -> bool {
    let w = want.trim().trim_matches('<').trim_matches('>').to_lowercase();
    let p = part_cid.trim().trim_matches('<').trim_matches('>').to_lowercase();
  !w.is_empty() && !p.is_empty() && (w == p || p.ends_with(&w) || w.ends_with(&p))
}

fn extract_part_bytes_by_filename(
    part: &mailparse::ParsedMail<'_>,
    want: &str,
) -> Option<(Vec<u8>, String)> {
    if filename_matches(want, part) {
        let data = part.get_body_raw().ok()?;
        return Some((data, part.ctype.mimetype.clone()));
    }
    for sub in &part.subparts {
        if let Some(found) = extract_part_bytes_by_filename(sub, want) {
            return Some(found);
        }
    }
    None
}

fn extract_inline_by_cid(
    part: &mailparse::ParsedMail<'_>,
    want_cid: &str,
) -> Option<(Vec<u8>, String)> {
    if let Some(cid) = part_content_id(part) {
        if content_ids_equivalent(want_cid, &cid) {
            if let Ok(data) = part.get_body_raw() {
                return Some((data, part.ctype.mimetype.clone()));
            }
        }
    }
    for sub in &part.subparts {
        if let Some(found) = extract_inline_by_cid(sub, want_cid) {
            return Some(found);
        }
    }
    None
}

fn extract_attachment_bytes(
    part: &mailparse::ParsedMail<'_>,
    want: &str,
) -> Result<(Vec<u8>, String), String> {
    if filename_matches(want, part) && part_is_attachment_part(part) {
        let data = part
            .get_body_raw()
            .map_err(|e| format!("解码附件失败: {e}"))?;
        return Ok((data, part.ctype.mimetype.clone()));
    }
    for sub in &part.subparts {
        if let Ok(found) = extract_attachment_bytes(sub, want) {
            return Ok(found);
        }
    }
    if let Some((data, mime)) = extract_part_bytes_by_filename(part, want) {
        return Ok((data, mime));
    }
    Err(format!("找不到附件「{want}」"))
}

pub fn fetch_mail_inline_bytes(
    account: &Account,
    mail: &UiMail,
    content_id: &str,
) -> Result<(Vec<u8>, String), String> {
    let want = content_id.trim();
    if want.is_empty() {
        return Err("请指定 Content-ID".into());
    }
    with_imap(account, |session| {
        session
            .select(&mail.mailbox)
            .map_err(|e| format!("无法打开邮箱: {e}"))?;
        let uid_set = mail.uid.to_string();
        let fetches = session
            .uid_fetch(&uid_set, "(BODY.PEEK[])")
            .map_err(|e| format!("读取邮件失败: {e}"))?;
        let raw = fetches
            .iter()
            .next()
            .and_then(|m| m.body())
            .ok_or("无法读取邮件正文")?;
        let parsed = mailparse::parse_mail(raw).map_err(|e| format!("解析邮件失败: {e}"))?;
        extract_inline_by_cid(&parsed, want).ok_or_else(|| format!("找不到内嵌资源「{want}」"))
    })
}

fn safe_path_filename(name: &str) -> String {
    let base = std::path::Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("attachment");
    base.chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '\0' | '\r' | '\n'))
        .collect()
}

pub fn fetch_mail_attachment_bytes(
    account: &Account,
    mail: &UiMail,
    filename: &str,
) -> Result<(Vec<u8>, String), String> {
    let want = filename.trim();
    if want.is_empty() {
        return Err("请指定附件文件名".into());
    }
    with_imap(account, |session| {
        session
            .select(&mail.mailbox)
            .map_err(|e| format!("无法打开邮箱: {e}"))?;
        let uid_set = mail.uid.to_string();
        let fetches = session
            .uid_fetch(&uid_set, "(BODY.PEEK[])")
            .map_err(|e| format!("读取邮件失败: {e}"))?;
        let raw = fetches
            .iter()
            .next()
            .and_then(|m| m.body())
            .ok_or("无法读取邮件正文")?;
        let parsed = mailparse::parse_mail(raw).map_err(|e| format!("解析邮件失败: {e}"))?;
        extract_attachment_bytes(&parsed, want)
    })
}

pub fn save_mail_attachment_to_downloads(
    account: &Account,
    mail: &UiMail,
    filename: &str,
) -> Result<Value, String> {
    let (bytes, mime) = fetch_mail_attachment_bytes(account, mail, filename)?;
    let path = write_attachment_file(filename, &bytes)?;
    Ok(json!({
        "ok": true,
        "path": path,
        "size": bytes.len(),
        "mime": mime,
        "filename": safe_path_filename(filename),
    }))
}

fn write_attachment_file(filename: &str, bytes: &[u8]) -> Result<String, String> {
    use std::fs::{self, File};
    use std::io::Write;
    let safe = safe_path_filename(filename);
    if safe.is_empty() {
        return Err("附件文件名无效".into());
    }
    const MAX_BYTES: usize = 80 * 1024 * 1024;
    if bytes.len() > MAX_BYTES {
        return Err(format!(
            "附件过大（{}），当前上限 80 MB",
            format_size_human(bytes.len() as u64)
        ));
    }
    let dir = dirs::download_dir()
        .or_else(dirs::home_dir)
        .ok_or("无法定位用户下载目录")?
        .join("yijian-mail");
    fs::create_dir_all(&dir).map_err(|e| format!("创建目录失败: {e}"))?;
    let mut path = dir.join(&safe);
    if path.exists() {
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("attachment");
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|e| format!(".{e}"))
            .unwrap_or_default();
        let mut picked = None;
        for i in 1..999u32 {
            let candidate = dir.join(format!("{stem} ({i}){ext}"));
            if !candidate.exists() {
                picked = Some(candidate);
                break;
            }
        }
        path = picked.ok_or("下载目录中同名文件过多")?;
    }
    let mut file = File::create(&path).map_err(|e| format!("写入文件失败: {e}"))?;
    file.write_all(bytes)
        .map_err(|e| format!("写入文件失败: {e}"))?;
    path.to_str()
        .map(|s| s.to_string())
        .ok_or_else(|| "保存路径无效".into())
}

fn parse_mail(
    folder_key: &str,
    mailbox: &str,
    uid: u32,
    rank: u32,
    raw: &[u8],
    flags: &[Flag],
) -> UiMail {
    let parsed = mailparse::parse_mail(raw).unwrap_or_else(|_| mailparse::parse_mail(b"").unwrap());
    let subject = parsed
        .headers
        .get_first_header("Subject")
        .map(|h| h.get_value())
        .unwrap_or_else(|| "(无主题)".into());
    let from_raw = parsed
        .headers
        .get_first_header("From")
        .map(|h| h.get_value())
        .unwrap_or_default();
    let (name, email) = parse_address(&from_raw);
    let to_raw = parsed
        .headers
        .get_first_header("To")
        .map(|h| h.get_value())
        .unwrap_or_default();
    let date_raw = parsed
        .headers
        .get_first_header("Date")
        .map(|h| h.get_value())
        .unwrap_or_default();
    let date = mailparse::dateparse(&date_raw)
        .ok()
        .and_then(|ts| Local.timestamp_opt(ts, 0).single())
        .unwrap_or_else(Local::now);

    let text = extract_text(&parsed);
    let html = extract_html(&parsed);
    let snippet = text
        .lines()
        .next()
        .unwrap_or(&subject)
        .chars()
        .take(120)
        .collect::<String>();
    let unread = !flags.iter().any(|f| matches!(f, Flag::Seen));
    let starred = flags.iter().any(|f| matches!(f, Flag::Flagged));
    let draft = flags.iter().any(|f| matches!(f, Flag::Draft));
    let id = format!("{folder_key}:{uid}");
    let msg_id = parsed
        .headers
        .get_first_header("Message-ID")
        .map(|h| h.get_value())
        .unwrap_or_else(|| id.clone());

    let body = if !text.is_empty() {
        split_paragraphs(&text)
    } else if html.is_some() {
        vec!["(HTML 邮件)".into()]
    } else {
        vec![snippet.clone()]
    };

    let ui_msg = UiMessage {
        name: name.clone(),
        email: email.clone(),
        avatar: avatar_char(&name, &email),
        tone: "system".into(),
        time: format_date_label(date),
        to: parse_address(&to_raw).0,
        text: if html.is_none() { Some(body) } else { None },
        html,
        html_held: false,
    };

    let mut attachments = Vec::new();
    collect_attachment_meta(&parsed, &mut attachments);

    UiMail {
        id,
        thread: msg_id,
        folder: folder_key.into(),
        rank,
        uid,
        mailbox: mailbox.into(),
        name: name.clone(),
        email: email.clone(),
        avatar: avatar_char(&name, &email),
        tone: "info".into(),
        subject,
        snippet,
        time: format_time(date),
        date_label: format_date_label(date),
        unread,
        starred,
        tags: vec![],
        attachments,
        draft,
        messages: vec![ui_msg],
        account_id: String::new(),
        sort_ts: date.timestamp(),
    }
}

fn parse_address(raw: &str) -> (String, String) {
    if let Ok(addrs) = mailparse::addrparse(raw) {
        for addr in addrs.iter() {
            if let mailparse::MailAddr::Single(s) = addr {
                let email = s.addr.clone();
                if let Some(name) = &s.display_name {
                    if !name.is_empty() {
                        return (name.clone(), email);
                    }
                }
                let local = email.split('@').next().unwrap_or("未知").to_string();
                return (local, email);
            }
        }
    }
    ("未知发件人".into(), String::new())
}

fn extract_text(mail: &mailparse::ParsedMail<'_>) -> String {
    if mail.ctype.mimetype == "text/plain" {
        return mail.get_body().unwrap_or_default();
    }
    for part in &mail.subparts {
        let t = extract_text(part);
        if !t.is_empty() {
            return t;
        }
    }
    String::new()
}

fn extract_html(mail: &mailparse::ParsedMail<'_>) -> Option<String> {
    if mail.ctype.mimetype == "text/html" {
        return mail.get_body().ok();
    }
    for part in &mail.subparts {
        if let Some(h) = extract_html(part) {
            return Some(h);
        }
    }
    None
}

const DEFAULT_SYNC_PER_FOLDER: u32 = 500;
const IMAP_FETCH_CHUNK: u32 = 80;

fn sync_per_folder_limit() -> u32 {
    std::env::var("YIJIAN_SYNC_PER_FOLDER")
        .ok()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(DEFAULT_SYNC_PER_FOLDER)
}

fn imap_fetch_ranges(exists: u32, limit: u32, chunk: u32) -> Vec<(u32, u32)> {
    if exists == 0 {
        return vec![];
    }
    let cap = if limit > 0 { exists.min(limit) } else { exists };
    let oldest = exists.saturating_sub(cap).saturating_add(1);
    let mut ranges = Vec::new();
    let mut end = exists;
    while end >= oldest {
        let start = oldest.max(end.saturating_sub(chunk).saturating_add(1));
        ranges.push((start, end));
        if start == 0 {
            break;
        }
        end = start - 1;
    }
    ranges
}

struct FolderFetch {
    mails: Vec<UiMail>,
    total: u32,
    synced: u32,
}

fn mail_body_loaded(mail: &UiMail) -> bool {
    mail.messages.iter().any(|msg| {
        if msg.html.as_ref().map(|h| !h.trim().is_empty()).unwrap_or(false) {
            return true;
        }
        if msg.html_held {
            return false;
        }
        msg.text
            .as_ref()
            .map(|t| !t.is_empty())
            .unwrap_or(false)
    })
}

fn fetch_folder(
    session: &mut Session<native_tls::TlsStream<TcpStream>>,
    folder_key: &str,
    mailbox: &str,
    account_id: &str,
    previous: &HashMap<String, UiMail>,
) -> Result<FolderFetch, String> {
    let mb = session
        .select(mailbox)
        .map_err(|e| format!("无法打开 {mailbox}: {e}"))?;
    let exists = mb.exists;
    if exists == 0 {
        return Ok(FolderFetch {
            mails: vec![],
            total: 0,
            synced: 0,
        });
    }
    let limit = sync_per_folder_limit();
    let ranges = imap_fetch_ranges(exists, limit, IMAP_FETCH_CHUNK);
    let mut out = Vec::new();
    let mut rank = 0;
    for (start, end) in ranges {
        let seq = format!("{start}:{end}");
        let fetches = session
            .fetch(&seq, "(UID FLAGS BODY.PEEK[HEADER])")
            .map_err(|e| e.to_string())?;
        for msg in fetches.iter() {
            let uid = msg.uid.ok_or("缺少 UID")?;
            rank += 1;
            let flags: Vec<Flag> = msg.flags().iter().cloned().collect();
            let unread = !flags.iter().any(|f| matches!(f, Flag::Seen));
            let starred = flags.iter().any(|f| matches!(f, Flag::Flagged));
            let draft = flags.iter().any(|f| matches!(f, Flag::Draft));
            let local_id = format!("{folder_key}:{uid}");
            let full_id = format!("{account_id}|{local_id}");
            if let Some(cached) = previous.get(&full_id).or_else(|| previous.get(&local_id)) {
                if mail_body_loaded(cached) {
                    let mut kept = cached.clone();
                    kept.rank = rank;
                    kept.unread = unread;
                    kept.starred = starred;
                    kept.draft = draft;
                    kept.mailbox = mailbox.to_string();
                    kept.folder = folder_key.to_string();
                    kept.uid = uid;
                    out.push(kept);
                    continue;
                }
            }
            let header = msg.header().ok_or("无法读取邮件信头")?;
            let mut mapped = parse_mail(folder_key, mailbox, uid, rank, header, &flags);
            for item in mapped.messages.iter_mut() {
                item.html = None;
                item.text = None;
                item.html_held = true;
            }
            mapped.attachments.clear();
            out.push(mapped);
        }
    }
    out.reverse();
    let synced = out.len() as u32;
    Ok(FolderFetch {
        mails: out,
        total: exists,
        synced,
    })
}

fn sync_one_account(
    account_id: &str,
    account: &Account,
    mailbox_cache: &mut HashMap<String, String>,
    previous: &HashMap<String, UiMail>,
) -> Result<(Vec<UiMail>, serde_json::Map<String, Value>, bool), String> {
    let mut session = connect_imap(account)?;
    let paths = list_mailboxes(&mut session);
    let keys = ["inbox", "sent", "drafts", "archive", "spam", "trash"];
    let mut merged = Vec::new();
    let mut folder_stats = serde_json::Map::new();
    let mut any_truncated = false;
    for key in keys {
        let Some(mb) = resolve_mailbox(&paths, key, mailbox_cache) else {
            continue;
        };
        let batch = fetch_folder(&mut session, key, &mb, account_id, previous)?;
        let truncated = batch.total > batch.synced;
        any_truncated |= truncated;
        folder_stats.insert(
            key.to_string(),
            json!({
                "total": batch.total,
                "synced": batch.synced,
                "truncated": truncated,
            }),
        );
        for mut m in batch.mails {
            let local_id = if m.uid > 0 && !m.folder.is_empty() {
                format!("{}:{}", m.folder, m.uid)
            } else {
                m.id.rsplit('|').next().unwrap_or(&m.id).to_string()
            };
            m.account_id = account_id.to_string();
            m.id = format!("{account_id}|{local_id}");
            merged.push(m);
        }
    }
    let _ = session.logout();
    Ok((merged, folder_stats, any_truncated))
}

pub fn sync_all(state: &mut AppState) -> Result<Value, String> {
    let entries = list_all_account_entries();
    if entries.is_empty() {
        return Err("尚未配置邮箱账户".into());
    }
    let previous_mails = state.mails.clone();
    let mut previous_by_id: HashMap<String, UiMail> = HashMap::new();
    for mail in &previous_mails {
        previous_by_id.insert(mail.id.clone(), mail.clone());
        if mail.uid > 0 && !mail.folder.is_empty() {
            let local = format!("{}:{}", mail.folder, mail.uid);
            previous_by_id.insert(local.clone(), mail.clone());
            if !mail.account_id.is_empty() {
                previous_by_id.insert(format!("{}|{local}", mail.account_id), mail.clone());
            }
        }
    }
    state.mailbox_maps.clear();
    let mut merged = Vec::new();
    let mut per_account_stats = serde_json::Map::new();
    let mut account_errors = Vec::new();
    let mut any_truncated = false;
    for (account_id, account) in entries {
        let cache = state.mailbox_maps.entry(account_id.clone()).or_default();
        match sync_one_account(&account_id, &account, cache, &previous_by_id) {
            Ok((mails, folder_stats, truncated)) => {
                any_truncated |= truncated;
                per_account_stats.insert(
                    account_id,
                    json!({
                        "email": account.email,
                        "folders": folder_stats,
                    }),
                );
                merged.extend(mails);
            }
            Err(e) => {
                account_errors.push(json!({
                    "accountId": account_id,
                    "email": account.email,
                    "error": e,
                }));
                for mail in &previous_mails {
                    if mail.account_id == account_id
                        || mail.id.starts_with(&format!("{account_id}|"))
                    {
                        merged.push(mail.clone());
                    }
                }
            }
        }
    }
    merged.sort_by(|a, b| b.sort_ts.cmp(&a.sort_ts));
    for (i, m) in merged.iter_mut().enumerate() {
        m.rank = (i + 1) as u32;
    }
    state.mails = merged;
    state.account = load_account();
    state.synced_at = Some(Local::now().to_rfc3339());
    let sync_cap = sync_per_folder_limit();
    Ok(json!({
        "count": state.mails.len(),
        "syncedAt": state.synced_at,
        "folderStats": per_account_stats,
        "syncLimitPerFolder": sync_cap,
        "truncated": any_truncated,
        "accountErrors": account_errors,
    }))
}

pub fn status(state: &AppState) -> Value {
    use crate::config::{active_account_id, list_account_summaries};
    json!({
        "configured": state.account.is_some(),
        "email": state.account.as_ref().map(|a| a.email.clone()),
        "displayName": state.account.as_ref().map(|a| a.display_name.clone()).filter(|s| !s.is_empty()),
        "syncedAt": state.synced_at,
        "mailCount": state.mails.len(),
        "activeAccountId": active_account_id(),
        "accounts": list_account_summaries(),
    })
}

fn slim_mail_for_list(mail: &UiMail) -> UiMail {
    let mut slim = mail.clone();
    for msg in slim.messages.iter_mut() {
        if msg.html.is_some() {
            msg.html_held = true;
            msg.html = None;
        }
    }
    slim
}

pub fn get_mail_by_id(state: &AppState, id: &str) -> Option<UiMail> {
    state.mails.iter().find(|m| m.id == id).cloned()
}

fn message_needs_body_fetch(mail: &UiMail) -> bool {
    mail.messages.iter().any(|msg| {
        if msg.html_held {
            return true;
        }
        let html_empty = msg
            .html
            .as_ref()
            .map(|h| h.trim().is_empty())
            .unwrap_or(true);
        if !html_empty {
            return false;
        }
        msg.text
            .as_ref()
            .map(|t| t.is_empty() || (t.len() == 1 && t[0].contains("HTML")))
            .unwrap_or(true)
    })
}

pub fn refetch_mail_from_imap(state: &AppState, mail: &UiMail) -> Result<UiMail, String> {
    let account = account_for_mail(state, mail)?;
    let folder_key = mail.folder.clone();
    let mailbox = mail.mailbox.clone();
    let uid = mail.uid;
    let rank = mail.rank;
    let refreshed = with_imap(&account, |session| {
        session
            .select(&mailbox)
            .map_err(|e| format!("无法打开邮箱: {e}"))?;
        let uid_set = uid.to_string();
        let fetches = session
            .uid_fetch(&uid_set, "(FLAGS BODY.PEEK[])")
            .map_err(|e| format!("读取邮件失败: {e}"))?;
        let raw = fetches
            .iter()
            .next()
            .and_then(|m| m.body())
            .ok_or("无法读取邮件正文")?;
        let flags: Vec<Flag> = fetches
            .iter()
            .next()
            .map(|m| m.flags().iter().cloned().collect())
            .unwrap_or_default();
        Ok(parse_mail(&folder_key, &mailbox, uid, rank, raw, &flags))
    })?;
    let mut merged = mail.clone();
    merged.messages = refreshed.messages;
    merged.attachments = refreshed.attachments;
    merged.snippet = refreshed.snippet;
    for msg in merged.messages.iter_mut() {
        msg.html_held = false;
    }
    Ok(merged)
}

pub fn get_mail_detail(state: &mut AppState, id: &str) -> Result<UiMail, String> {
    let idx = state
        .mails
        .iter()
        .position(|m| m.id == id)
        .ok_or_else(|| "邮件不存在".to_string())?;
    let mail = state.mails[idx].clone();
    if !message_needs_body_fetch(&mail) {
        return Ok(mail);
    }
    let updated = refetch_mail_from_imap(state, &mail)?;
    state.mails[idx] = updated.clone();
    Ok(updated)
}

fn mail_matches_query(mail: &UiMail, q: &str) -> bool {
    let q = q.trim().to_lowercase();
    if q.is_empty() {
        return true;
    }
    let mut hay = format!(
        "{} {} {} {} {}",
        mail.name, mail.email, mail.subject, mail.snippet, mail.tags.join(" ")
    );
    for msg in &mail.messages {
        hay.push(' ');
        if let Some(paragraphs) = &msg.text {
            hay.push_str(&paragraphs.join(" "));
        }
        if let Some(html) = &msg.html {
            hay.push(' ');
            hay.push_str(html);
        }
    }
    for att in &mail.attachments {
        hay.push(' ');
        hay.push_str(&att.name);
    }
    hay.to_lowercase().contains(&q)
}

pub fn filter_mails(
    state: &AppState,
    folder: &str,
    label: Option<&str>,
    filter: &str,
    query: &str,
) -> Vec<UiMail> {
    let q = query.trim();
    let global_search = !q.is_empty() && label.is_none() && folder != "starred";
    let mut list: Vec<UiMail> = state.mails.clone();
    if global_search {
        list.retain(|m| m.folder != "trash" && m.folder != "spam");
    } else if let Some(l) = label {
        list.retain(|m| m.tags.iter().any(|t| t == l) && m.folder != "trash");
    } else if folder == "starred" {
        list.retain(|m| m.starred && m.folder != "trash" && m.folder != "spam");
    } else if folder != "all" {
        list.retain(|m| m.folder == folder);
    }
    if filter == "unread" {
        list.retain(|m| m.unread);
    } else if filter == "starred" {
        list.retain(|m| m.starred);
    } else if filter == "attach" {
        list.retain(|m| !m.attachments.is_empty());
    }
    if !q.is_empty() {
        list.retain(|m| mail_matches_query(m, q));
    }
    list.sort_by_key(|m| m.rank);
    list
}

pub fn filter_mails_for_list(
    state: &AppState,
    folder: &str,
    label: Option<&str>,
    filter: &str,
    query: &str,
) -> Vec<UiMail> {
    filter_mails(state, folder, label, filter, query)
        .iter()
        .map(slim_mail_for_list)
        .collect()
}

fn find_mail_mut<'a>(state: &'a mut AppState, id: &str) -> Option<&'a mut UiMail> {
    state.mails.iter_mut().find(|m| m.id == id)
}

fn imap_pool() -> &'static Mutex<HashMap<String, Session<native_tls::TlsStream<TcpStream>>>> {
    static POOL: std::sync::OnceLock<Mutex<HashMap<String, Session<native_tls::TlsStream<TcpStream>>>>> =
        std::sync::OnceLock::new();
    POOL.get_or_init(|| Mutex::new(HashMap::new()))
}

fn with_imap<F, T>(account: &Account, f: F) -> Result<T, String>
where
    F: FnOnce(&mut Session<native_tls::TlsStream<TcpStream>>) -> Result<T, String>,
{
    let key = account.email.clone();
    let mut pool = imap_pool().lock().map_err(|e| e.to_string())?;
    if !pool.contains_key(&key) {
        pool.insert(key.clone(), connect_imap(account)?);
    }
    let session = pool.get_mut(&key).ok_or("IMAP 连接丢失")?;
    match f(session) {
        Ok(out) => Ok(out),
        Err(err) => {
            if let Some(mut dead) = pool.remove(&key) {
                let _ = dead.logout();
            }
            Err(err)
        }
    }
}

pub fn purge_mail(state: &mut AppState, id: &str) -> Result<(), String> {
    let mail = state
        .mails
        .iter()
        .find(|m| m.id == id)
        .cloned()
        .ok_or("邮件不存在")?;
    let account = account_for_mail(state, &mail)?;
    with_imap(&account, |session| {
        session.select(&mail.mailbox).map_err(|e| e.to_string())?;
        let uid_set = mail.uid.to_string();
        session
            .uid_store(&uid_set, "+FLAGS (\\Deleted)")
            .map_err(|e| format!("标记删除失败: {e}"))?;
        session.expunge().map_err(|e| format!("清除失败: {e}"))?;
        Ok(())
    })?;
    state.mails.retain(|m| m.id != id);
    Ok(())
}

pub fn move_mail(state: &mut AppState, id: &str, target: &str) -> Result<(), String> {
    let mail = state.mails.iter().find(|m| m.id == id).cloned().ok_or("邮件不存在")?;
    let account = account_for_mail(state, &mail)?;
    let account_id = if mail.account_id.is_empty() {
        active_account_id().unwrap_or_default()
    } else {
        mail.account_id.clone()
    };
    let map = state
        .mailbox_maps
        .entry(account_id)
        .or_default();
    let mut session = connect_imap(&account)?;
    let paths = list_mailboxes(&mut session);
    let dest = resolve_mailbox(&paths, target, map).ok_or("找不到目标文件夹")?;
    drop(session);

    with_imap(&account, |session| {
        session.select(&mail.mailbox).map_err(|e| e.to_string())?;
        let uid_set = mail.uid.to_string();
        session
            .uid_mv(&uid_set, &dest)
            .map_err(|e| format!("移动失败: {e}"))?;
        Ok(())
    })?;

    if let Some(m) = find_mail_mut(state, id) {
        m.folder = target.into();
    }
    if target == "trash" {
        state.mails.retain(|m| m.id != id);
    }
    Ok(())
}

pub fn patch_mail(state: &mut AppState, id: &str, starred: Option<bool>, unread: Option<bool>) -> Result<(), String> {
    let mail = state.mails.iter().find(|m| m.id == id).cloned().ok_or("邮件不存在")?;
    let account = account_for_mail(state, &mail)?;
    with_imap(&account, |session| {
        session.select(&mail.mailbox).map_err(|e| e.to_string())?;
        let uid_set = mail.uid.to_string();
        if let Some(s) = starred {
            if s {
                session.uid_store(&uid_set, "+FLAGS (\\Flagged)").map_err(|e| e.to_string())?;
            } else {
                session.uid_store(&uid_set, "-FLAGS (\\Flagged)").map_err(|e| e.to_string())?;
            }
        }
        if let Some(u) = unread {
            if u {
                session.uid_store(&uid_set, "-FLAGS (\\Seen)").map_err(|e| e.to_string())?;
            } else {
                session.uid_store(&uid_set, "+FLAGS (\\Seen)").map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })?;
    if let Some(m) = find_mail_mut(state, id) {
        if let Some(s) = starred {
            m.starred = s;
        }
        if let Some(u) = unread {
            m.unread = u;
        }
    }
    Ok(())
}

#[derive(Clone, Debug)]
pub struct OutgoingAttachment {
    pub filename: String,
    pub content_type: Option<String>,
    pub data_base64: String,
}

pub fn parse_email_list(raw: &str) -> Vec<String> {
    raw
        .split(|c: char| c == ',' || c == ';' || c == '\n' || c == '\r' || c == ' ' || c == '\t')
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.contains('@'))
        .map(|s| s.to_string())
        .collect()
}

fn parse_smtp_address(addr: &str) -> Result<Mailbox, String> {
    addr.trim()
        .parse()
        .map_err(|e: lettre::address::AddressError| format!("地址格式无效「{addr}」: {e}"))
}

fn build_outgoing_message(
    account: &Account,
    to: &[String],
    cc: &[String],
    bcc: &[String],
    subject: &str,
    body: &str,
    attachments: &[OutgoingAttachment],
) -> Result<Message, String> {
    if to.is_empty() {
        return Err("至少需要一个收件人".into());
    }
    let from = if account.display_name.is_empty() {
        account.email.clone()
    } else {
        format!("{} <{}>", account.display_name, account.email)
    };
    use base64::Engine;
    use lettre::message::header::ContentType;
    use lettre::message::{Attachment, Body, MultiPart, SinglePart};
    let mut message_builder = Message::builder()
        .from(parse_smtp_address(&from)?)
        .subject(subject);
    for t in to {
        message_builder = message_builder.to(parse_smtp_address(t)?);
    }
    for c in cc {
        message_builder = message_builder.cc(parse_smtp_address(c)?);
    }
    for b in bcc {
        message_builder = message_builder.bcc(parse_smtp_address(b)?);
    }
    let email = if attachments.is_empty() {
        message_builder
            .singlepart(SinglePart::plain(body.to_string()))
            .map_err(|e| e.to_string())?
    } else {
        let mut multipart = MultiPart::mixed().singlepart(SinglePart::plain(body.to_string()));
        for att in attachments {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(att.data_base64.trim())
                .map_err(|e| format!("附件解码失败: {e}"))?;
            if bytes.is_empty() {
                return Err(format!("附件「{}」内容为空", att.filename));
            }
            if bytes.len() > 25 * 1024 * 1024 {
                return Err(format!("附件「{}」超过 25MB 上限", att.filename));
            }
            let mime = att
                .content_type
                .as_deref()
                .unwrap_or("application/octet-stream");
            let ctype = ContentType::parse(mime).unwrap_or(ContentType::TEXT_PLAIN);
            multipart = multipart.singlepart(
                Attachment::new(att.filename.clone()).body(Body::new(bytes), ctype),
            );
        }
        message_builder
            .multipart(multipart)
            .map_err(|e| e.to_string())?
    };
    Ok(email)
}

fn smtp_send(account: &Account, email: &Message) -> Result<(), String> {
    let (secret, oauth) = mailbox_secret(account)?;
    let creds = Credentials::new(account.email.clone(), secret);
    let host = account.smtp.host.clone();
    let port = account.smtp.port;
    let mut builder = if account.smtp.secure && port == 465 {
        let tls = TlsParameters::new(host.clone()).map_err(|e| e.to_string())?;
        SmtpTransport::relay(&host)
            .map_err(|e| e.to_string())?
            .port(port)
            .tls(Tls::Wrapper(tls))
            .credentials(creds)
    } else if account.smtp.secure {
        SmtpTransport::relay(&host)
            .map_err(|e| e.to_string())?
            .credentials(creds)
            .port(port)
    } else {
        SmtpTransport::starttls_relay(&host)
            .map_err(|e| e.to_string())?
            .credentials(creds)
            .port(port)
    };
    if oauth {
        builder = builder.authentication(vec![Mechanism::Xoauth2]);
    }
    let mailer = builder.build();
    mailer
        .send(email)
        .map_err(|e| format!("发送失败 ({}) : {e}", account.email))?;
    Ok(())
}

pub fn send_mail_with_account(
    account: &Account,
    to: &[String],
    cc: &[String],
    bcc: &[String],
    subject: &str,
    body: &str,
    attachments: &[OutgoingAttachment],
) -> Result<(), String> {
    let email = build_outgoing_message(account, to, cc, bcc, subject, body, attachments)?;
    smtp_send(account, &email)
}

pub fn send_mail(
    state: &mut AppState,
    to_raw: &str,
    cc_raw: &str,
    bcc_raw: &str,
    subject: &str,
    body: &str,
    attachments: &[OutgoingAttachment],
) -> Result<(), String> {
    let account = state.account.clone().ok_or("尚未配置邮箱")?;
    let to = parse_email_list(to_raw);
    let cc = parse_email_list(cc_raw);
    let bcc = parse_email_list(bcc_raw);
    send_mail_with_account(&account, &to, &cc, &bcc, subject, body, attachments)?;
    sync_all(state)?;
    Ok(())
}

#[derive(Clone, Debug)]
pub struct MailRoute {
    pub account_id: String,
    pub to: String,
}

pub fn send_mail_routes(
    state: &mut AppState,
    routes: &[MailRoute],
    cc: &[String],
    bcc: &[String],
    subject: &str,
    body: &str,
    attachments: &[OutgoingAttachment],
) -> Result<Value, String> {
    use crate::config::account_by_id;
    if routes.is_empty() {
        return Err("请先连接发信邮箱与送达邮箱".into());
    }
    let mut sent = 0u32;
    let mut errors: Vec<String> = Vec::new();
    for route in routes {
        let to = route.to.trim();
        if to.is_empty() || !to.contains('@') {
            errors.push("存在无效的送达地址".into());
            continue;
        }
        let account = if route.account_id.is_empty() {
            state.account.clone().ok_or("尚未配置邮箱")?
        } else {
            account_by_id(&route.account_id)?
        };
        match send_mail_with_account(
            &account,
            std::slice::from_ref(&to.to_string()),
            cc,
            bcc,
            subject,
            body,
            attachments,
        ) {
            Ok(()) => sent += 1,
            Err(e) => errors.push(format!("{} → {}: {e}", account.email, to)),
        }
    }
    if sent == 0 {
        return Err(if errors.is_empty() {
            "未能发送任何邮件".into()
        } else {
            errors.join("；")
        });
    }
    let sync = sync_all(state).unwrap_or(json!({}));
    Ok(json!({
        "ok": true,
        "sent": sent,
        "failed": errors.len(),
        "errors": errors,
        "status": status(state),
        "sync": sync,
    }))
}

pub fn send_mail_bulk(
    state: &mut AppState,
    account_ids: &[String],
    to_list: &[String],
    cc: &[String],
    bcc: &[String],
    mode: &str,
    subject: &str,
    body: &str,
    attachments: &[OutgoingAttachment],
) -> Result<Value, String> {
    use crate::config::account_by_id;
    if to_list.is_empty() {
        return Err("至少填写一个收件人".into());
    }
    let accounts: Vec<Account> = if account_ids.is_empty() {
        vec![state.account.clone().ok_or("尚未配置邮箱")?]
    } else {
        account_ids
            .iter()
            .map(|id| account_by_id(id))
            .collect::<Result<Vec<_>, _>>()?
    };
    let mut sent = 0u32;
    let mut errors: Vec<String> = Vec::new();
    for account in &accounts {
        if mode == "each" {
            for to_one in to_list {
                match send_mail_with_account(
                    &account,
                    std::slice::from_ref(to_one),
                    cc,
                    bcc,
                    subject,
                    body,
                    attachments,
                ) {
                    Ok(()) => sent += 1,
                    Err(e) => errors.push(format!("{} → {}: {e}", account.email, to_one)),
                }
            }
        } else {
            match send_mail_with_account(&account, to_list, cc, bcc, subject, body, attachments) {
                Ok(()) => sent += 1,
                Err(e) => errors.push(format!("{}: {e}", account.email)),
            }
        }
    }
    if sent == 0 {
        return Err(if errors.is_empty() {
            "未能发送任何邮件".into()
        } else {
            errors.join("；")
        });
    }
  let sync = sync_all(state).unwrap_or(json!({}));
    Ok(json!({
        "ok": true,
        "sent": sent,
        "failed": errors.len(),
        "errors": errors,
        "status": status(state),
        "sync": sync,
    }))
}

pub fn test_connection(account: &Account) -> Result<(), String> {
    crate::mail_host::validate_mail_host(&account.imap.host)?;
    crate::mail_host::validate_mail_host(&account.smtp.host)?;
    crate::mail_host::validate_mail_port(account.imap.port)?;
    crate::mail_host::validate_mail_port(account.smtp.port)?;
    let mut session = connect_imap(account)?;
    session.logout().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn switch_account_state(state: &mut AppState, id: &str) -> Result<Value, String> {
    use crate::config::switch_active_account;
    let account = switch_active_account(id)?;
    state.account = Some(account);
    Ok(json!({
        "ok": true,
        "status": status(state),
    }))
}

pub fn save_account_from_json(body: &Value, state: &mut AppState) -> Result<Value, String> {
    use crate::config::{preset_servers, upsert_account, Account};
    let preset = body["preset"].as_str().unwrap_or("custom");
    let (mut imap, mut smtp) = preset_servers(preset);
    if let Some(h) = body["imap"]["host"].as_str() {
        imap.host = h.into();
    }
    if let Some(p) = body["imap"]["port"].as_u64() {
        imap.port = p as u16;
    }
    if let Some(h) = body["smtp"]["host"].as_str() {
        smtp.host = h.into();
    }
    if let Some(p) = body["smtp"]["port"].as_u64() {
        smtp.port = p as u16;
    }
    let auth_kind = body["authKind"].as_str().unwrap_or("password").to_string();
    let refresh_token = body["refreshToken"].as_str().unwrap_or("").to_string();
    let account = Account {
        preset: preset.into(),
        email: body["email"].as_str().unwrap_or("").trim().to_string(),
        password: body["password"].as_str().unwrap_or("").to_string(),
        display_name: body["displayName"].as_str().unwrap_or("").trim().to_string(),
        auth_kind,
        refresh_token,
        secret_store: String::new(),
        imap,
        smtp,
    };
    let oauth = account.auth_kind == "oauth";
    if account.email.is_empty() || (!oauth && account.password.is_empty()) || (oauth && account.refresh_token.is_empty()) {
        return Err(if oauth {
            "请先用浏览器完成 Google 或 Microsoft 登录".into()
        } else {
            "请填写邮箱与密码（授权码）".into()
        });
    }
    if account.imap.host.is_empty() || account.smtp.host.is_empty() {
        return Err("请填写 IMAP 与 SMTP 服务器".into());
    }
    test_connection(&account)?;
    upsert_account(account.clone())?;
    state.account = Some(account);
    let sync = sync_all(state)?;
    Ok(json!({
        "ok": true,
        "configured": true,
        "email": state.account.as_ref().map(|a| a.email.clone()),
        "displayName": state.account.as_ref().map(|a| a.display_name.clone()),
        "status": status(state),
        "sync": sync
    }))
}

pub fn remove_account_state(state: &mut AppState, id: &str) -> Result<Value, String> {
    use crate::config::{load_account, remove_account};
    remove_account(id)?;
    state.account = load_account();
    state.mails.retain(|m| m.account_id != id);
    state.mailbox_maps.remove(id);
    let sync = if state.account.is_some() {
        Some(sync_all(state)?)
    } else {
        state.mails.clear();
        state.mailbox_maps.clear();
        state.synced_at = None;
        None
    };
    Ok(json!({
        "ok": true,
        "configured": state.account.is_some(),
        "status": status(state),
        "sync": sync,
    }))
}

pub fn clear_account_state(state: &mut AppState) -> Result<(), String> {
    crate::config::clear_account()?;
    state.account = None;
    state.mails.clear();
    state.mailbox_maps.clear();
    state.synced_at = None;
    Ok(())
}