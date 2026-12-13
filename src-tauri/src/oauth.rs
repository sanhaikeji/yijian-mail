//! Google / Microsoft 浏览器登录（PKCE + 本机回环），换 IMAP/SMTP 用的 refresh token。

use crate::config::config_path;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct PendingOauth {
    listener: TcpListener,
    verifier: String,
    client_id: String,
    token_url: String,
    provider_key: String,
    redirect: String,
}

static PENDING_OAUTH: Mutex<Option<PendingOauth>> = Mutex::new(None);

/// 尽量用「不经系统 SOCKS/HTTP 代理」的方式打开 OAuth 页（常见 ERR_SOCKS_CONNECTION_FAILED）。
pub fn open_oauth_in_browser(url: &str) -> Result<(), String> {
    let url = url.trim();
    if url.is_empty() {
        return Err("登录链接为空".into());
    }

    #[cfg(target_os = "linux")]
    {
        for bin in [
            "google-chrome-stable",
            "google-chrome",
            "chromium-browser",
            "chromium",
            "brave-browser",
            "microsoft-edge",
            "microsoft-edge-stable",
        ] {
            if try_chrome_direct(bin, url) {
                return Ok(());
            }
        }
        if Command::new("xdg-open")
            .env("NO_PROXY", "*")
            .env("no_proxy", "*")
            .env_remove("ALL_PROXY")
            .env_remove("all_proxy")
            .env_remove("HTTP_PROXY")
            .env_remove("http_proxy")
            .env_remove("HTTPS_PROXY")
            .env_remove("https_proxy")
            .env_remove("SOCKS_PROXY")
            .env_remove("socks_proxy")
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
    }

    #[cfg(target_os = "macos")]
    {
        for app in ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"] {
            if Command::new("open")
                .args([
                    "-na",
                    app,
                    "--args",
                    "--proxy-server=direct://",
                    "--new-window",
                    url,
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .is_ok()
            {
                return Ok(());
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        for bin in [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        ] {
            if std::path::Path::new(bin).exists() && try_chrome_direct(bin, url) {
                return Ok(());
            }
        }
    }

    open::that(url).map_err(|e| format!("无法打开浏览器（若使用 VPN/代理，请尝试复制登录链接到无代理浏览器）: {e}"))
}

#[cfg(any(unix, windows))]
fn try_chrome_direct(program: &str, url: &str) -> bool {
    Command::new(program)
        .args(["--proxy-server=direct://", "--new-window", url])
        .env("NO_PROXY", "*")
        .env("no_proxy", "*")
        .env_remove("ALL_PROXY")
        .env_remove("all_proxy")
        .env_remove("HTTP_PROXY")
        .env_remove("http_proxy")
        .env_remove("HTTPS_PROXY")
        .env_remove("https_proxy")
        .env_remove("SOCKS_PROXY")
        .env_remove("socks_proxy")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .is_ok()
}

#[derive(Debug, Deserialize)]
struct OauthApps {
    #[serde(default, rename = "googleClientId")]
    google_client_id: String,
    #[serde(default, rename = "microsoftClientId")]
    microsoft_client_id: String,
}

fn apps_file() -> std::path::PathBuf {
    config_path()
        .parent()
        .map(|p| p.join("oauth-apps.json"))
        .unwrap_or_else(|| std::path::PathBuf::from("oauth-apps.json"))
}

/// 桌面/公共客户端 ID（非密钥）。未配置本地文件时全员使用内置值。
const BUILTIN_GOOGLE_CLIENT_ID: &str =
    "670232324069-m61r4ecnvv12p59fjvjjb2pa3akfuf1p.apps.googleusercontent.com";
const BUILTIN_MICROSOFT_CLIENT_ID: &str = "";

fn first_nonempty(parts: &[&str]) -> String {
    parts
        .iter()
        .map(|s| s.trim())
        .find(|s| !s.is_empty())
        .unwrap_or("")
        .to_string()
}

fn load_apps() -> OauthApps {
    let mut from_file = OauthApps {
        google_client_id: String::new(),
        microsoft_client_id: String::new(),
    };
    if let Ok(raw) = std::fs::read_to_string(apps_file()) {
        if let Ok(file) = serde_json::from_str::<OauthApps>(&raw) {
            from_file = file;
        }
    }
    OauthApps {
        google_client_id: first_nonempty(&[
            &std::env::var("YIJIAN_GOOGLE_CLIENT_ID").unwrap_or_default(),
            &from_file.google_client_id,
            BUILTIN_GOOGLE_CLIENT_ID,
        ]),
        microsoft_client_id: first_nonempty(&[
            &std::env::var("YIJIAN_MICROSOFT_CLIENT_ID").unwrap_or_default(),
            &from_file.microsoft_client_id,
            BUILTIN_MICROSOFT_CLIENT_ID,
        ]),
    }
}

fn random_verifier() -> Result<String, String> {
    let mut buf = [0u8; 32];
    getrandom::getrandom(&mut buf).map_err(|e| format!("无法生成登录随机数: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

fn challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

fn form_post(url: &str, body: &str) -> Result<Value, String> {
    let resp = ureq::post(url)
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_string(body)
        .map_err(|e| format!("令牌交换失败: {e}"))?;
    if !(200..300).contains(&resp.status()) {
        let status = resp.status();
        let text = resp.into_string().unwrap_or_default();
        return Err(format!("令牌交换失败 HTTP {status}: {text}"));
    }
    resp.into_json().map_err(|e| e.to_string())
}

fn auth_get(url: &str, token: &str) -> Result<Value, String> {
    let resp = ureq::get(url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format!("读取账号资料失败: {e}"))?;
    if !(200..300).contains(&resp.status()) {
        return Err(format!("读取账号资料失败 HTTP {}", resp.status()));
    }
    resp.into_json().map_err(|e| e.to_string())
}

fn read_http_request(stream: &mut std::net::TcpStream) -> Result<String, String> {
    stream
        .set_read_timeout(Some(Duration::from_secs(20)))
        .ok();
    let mut buf = Vec::new();
    let mut tmp = [0u8; 1024];
    loop {
        let n = stream.read(&mut tmp).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 16_384 {
            break;
        }
    }
    String::from_utf8(buf).map_err(|e| e.to_string())
}

fn query_param(target: &str, key: &str) -> Option<String> {
    let q = target.split('?').nth(1)?;
    for pair in q.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next()?;
        let v = it.next().unwrap_or("");
        if k == key {
            return Some(urlencoding::decode(v).unwrap_or_else(|_| v.into()).into_owned());
        }
    }
    None
}

fn wait_for_code(listener: TcpListener) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let req = read_http_request(&mut stream).unwrap_or_default();
                let first = req.lines().next().unwrap_or("");
                let target = first.split_whitespace().nth(1).unwrap_or("");
                let page = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n<!doctype html><meta charset=utf-8><title>驿简</title><p style=\"font-family:sans-serif\">登录完成，可以关闭这个页面，回到驿简。</p>";
                let _ = stream.write_all(page.as_bytes());
                if target.starts_with("/favicon") {
                    continue;
                }
                if let Some(err) = query_param(target, "error") {
                    return Err(format!("登录被取消或拒绝: {err}"));
                }
                if let Some(code) = query_param(target, "code") {
                    return Ok(code);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() > deadline {
                    return Err("登录超时，请重试".into());
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

struct OauthEndpoints {
    client_id: String,
    auth_url: &'static str,
    token_url: &'static str,
    scope: &'static str,
    provider_key: String,
}

fn oauth_endpoints(provider: &str, apps: &OauthApps) -> Result<OauthEndpoints, String> {
    match provider {
        "gmail" | "google" => {
            if apps.google_client_id.trim().is_empty() {
                return Err(missing_client(
                    "Google",
                    "googleClientId",
                    "https://console.cloud.google.com/apis/credentials",
                ));
            }
            Ok(OauthEndpoints {
                client_id: apps.google_client_id.trim().to_string(),
                auth_url: "https://accounts.google.com/o/oauth2/v2/auth",
                token_url: "https://oauth2.googleapis.com/token",
                scope: "openid email https://mail.google.com/",
                provider_key: "gmail".into(),
            })
        }
        "outlook" | "microsoft" => {
            if apps.microsoft_client_id.trim().is_empty() {
                return Err(missing_client(
                    "Microsoft",
                    "microsoftClientId",
                    "https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
                ));
            }
            Ok(OauthEndpoints {
                client_id: apps.microsoft_client_id.trim().to_string(),
                auth_url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
                token_url: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
                scope: "offline_access openid email https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
                provider_key: "outlook".into(),
            })
        }
        _ => Err("仅支持 Google 与 Outlook".into()),
    }
}

pub fn oauth_prepare(provider: &str) -> Result<Value, String> {
    let apps = load_apps();
    let ep = oauth_endpoints(provider, &apps)?;
    let listener = TcpListener::bind("127.0.0.1:45821")
        .map_err(|e| format!("登录回调端口 45821 被占用: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}/callback");
    let verifier = random_verifier()?;
    let authorize_url = format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt=consent",
        ep.auth_url,
        urlencoding::encode(&ep.client_id),
        urlencoding::encode(&redirect),
        urlencoding::encode(ep.scope),
        urlencoding::encode(&challenge(&verifier)),
    );
    let pending = PendingOauth {
        listener,
        verifier,
        client_id: ep.client_id,
        token_url: ep.token_url.to_string(),
        provider_key: ep.provider_key,
        redirect,
        authorize_url: authorize_url.clone(),
    };
    let mut guard = PENDING_OAUTH
        .lock()
        .map_err(|_| "登录状态锁不可用".to_string())?;
    *guard = Some(pending);
    Ok(json!({
        "authorizeUrl": authorize_url,
        "hint": "若浏览器报 SOCKS/代理错误，请用下方「复制登录链接」在无代理浏览器打开，或暂时关闭系统代理/VPN。",
    }))
}

pub fn oauth_complete(provider: &str) -> Result<Value, String> {
    let mut guard = PENDING_OAUTH
        .lock()
        .map_err(|_| "登录状态锁不可用".to_string())?;
    let pending = guard.take().ok_or("请先点击「使用 Google 账号登录」开始授权")?;
    let expect = if provider.starts_with('o') || provider == "microsoft" {
        "outlook"
    } else {
        "gmail"
    };
    if pending.provider_key != expect {
        return Err("登录会话与邮箱类型不一致，请重新开始".into());
    }
    finish_oauth_exchange(pending, expect)
}

fn finish_oauth_exchange(pending: PendingOauth, provider_label: &str) -> Result<Value, String> {
    let code = wait_for_code(pending.listener)?;
    let body = format!(
        "client_id={}&code={}&redirect_uri={}&grant_type=authorization_code&code_verifier={}",
        urlencoding::encode(&pending.client_id),
        urlencoding::encode(&code),
        urlencoding::encode(&pending.redirect),
        urlencoding::encode(&pending.verifier),
    );
    let token = form_post(&pending.token_url, &body)?;
    let access = token["access_token"]
        .as_str()
        .ok_or("登录响应里没有 access_token")?
        .to_string();
    let refresh = token["refresh_token"].as_str().unwrap_or("").to_string();
    if refresh.is_empty() {
        return Err("没有拿到 refresh_token。请在同意页勾选离线访问后重试。".into());
    }
    let email = if provider_label == "gmail" {
        let profile = auth_get("https://www.googleapis.com/oauth2/v2/userinfo", &access)?;
        profile["email"].as_str().unwrap_or("").to_string()
    } else {
        let me = auth_get("https://graph.microsoft.com/v1.0/me", &access)?;
        me["mail"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| me["userPrincipalName"].as_str())
            .unwrap_or("")
            .to_string()
    };
    if !email.contains('@') {
        return Err("登录成功但没有读到邮箱地址".into());
    }
    Ok(json!({
        "email": email,
        "refreshToken": refresh,
        "provider": provider_label,
    }))
}

pub fn sign_in(provider: &str) -> Result<Value, String> {
    let prep = oauth_prepare(provider)?;
    let url = prep["authorizeUrl"]
        .as_str()
        .ok_or("无法生成登录链接")?;
    open_oauth_in_browser(url)?;
    oauth_complete(provider)
}

fn missing_client(name: &str, field: &str, console: &str) -> String {
    format!(
        "还没有配置{name}登录应用。请创建一个桌面/公共客户端，重定向 URI 填 http://127.0.0.1:45821/callback ，把 Client ID 写入 ~/.config/yijian-mail/oauth-apps.json 的 {field}。控制台：{console}"
    )
}

pub fn refresh_access_token(provider: &str, refresh_token: &str) -> Result<String, String> {
    let apps = load_apps();
    let (client_id, token_url, scope) = if provider == "outlook" {
        (
            apps.microsoft_client_id,
            "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            "offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
        )
    } else {
        (
            apps.google_client_id,
            "https://oauth2.googleapis.com/token",
            "https://mail.google.com/",
        )
    };
    if client_id.trim().is_empty() {
        return Err("OAuth Client ID 未配置，无法刷新登录".into());
    }
    let body = format!(
        "client_id={}&refresh_token={}&grant_type=refresh_token&scope={}",
        urlencoding::encode(client_id.trim()),
        urlencoding::encode(refresh_token),
        urlencoding::encode(scope),
    );
    let token = form_post(token_url, &body)?;
    token["access_token"]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| "刷新登录失败".into())
}
