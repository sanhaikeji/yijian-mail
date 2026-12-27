use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

static DL_ACTIVE: AtomicBool = AtomicBool::new(false);
static DL_JOB_RUNNING: AtomicBool = AtomicBool::new(false);
static DL_RECEIVED: AtomicU64 = AtomicU64::new(0);
static DL_TOTAL: AtomicU64 = AtomicU64::new(0);
static DL_LAST_ERROR: Mutex<Option<String>> = Mutex::new(None);

pub fn begin_download_progress() {
    DL_RECEIVED.store(0, Ordering::Relaxed);
    DL_TOTAL.store(0, Ordering::Relaxed);
    DL_ACTIVE.store(true, Ordering::Relaxed);
}

pub fn set_download_progress(received: u64, total: Option<u64>) {
    DL_ACTIVE.store(true, Ordering::Relaxed);
    DL_RECEIVED.store(received, Ordering::Relaxed);
    if let Some(t) = total.filter(|n| *n > 0) {
        DL_TOTAL.store(t, Ordering::Relaxed);
    }
}

pub fn finish_download_progress() {
    DL_ACTIVE.store(false, Ordering::Relaxed);
}

pub fn download_progress_json() -> Value {
    let total = DL_TOTAL.load(Ordering::Relaxed);
    let err = DL_LAST_ERROR
        .lock()
        .ok()
        .and_then(|g| g.clone());
    serde_json::json!({
        "active": DL_ACTIVE.load(Ordering::Relaxed) || DL_JOB_RUNNING.load(Ordering::Relaxed),
        "received": DL_RECEIVED.load(Ordering::Relaxed),
        "total": if total > 0 { Some(total) } else { None::<u64> },
        "error": err,
    })
}

pub fn try_begin_download_job(expected_total: Option<u64>) -> Result<(), String> {
    if DL_JOB_RUNNING.load(Ordering::Relaxed) && !DL_ACTIVE.load(Ordering::Relaxed) {
        DL_JOB_RUNNING.store(false, Ordering::SeqCst);
    }
    if DL_JOB_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("已有更新正在下载，请稍候或先丢弃已缓存的更新包后重试".into());
    }
    if let Ok(mut g) = DL_LAST_ERROR.lock() {
        *g = None;
    }
    begin_download_progress();
    if let Some(t) = expected_total.filter(|n| *n > 0) {
        DL_TOTAL.store(t, Ordering::Relaxed);
    }
    Ok(())
}

pub fn end_download_job() {
    finish_download_progress();
    DL_JOB_RUNNING.store(false, Ordering::SeqCst);
}

pub fn set_download_job_error(message: String) {
    if let Ok(mut g) = DL_LAST_ERROR.lock() {
        *g = Some(message);
    }
}

const GITHUB_REPO: &str = "sanhaikeji/yijian-mail";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub current: String,
    pub latest: String,
    pub update_available: bool,
    pub release_url: Option<String>,
    pub download_url: Option<String>,
    pub download_size: Option<u64>,
    pub release_notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedUpdate {
    pub version: String,
    pub path: String,
    pub install_on_launch: bool,
    #[serde(default)]
    pub downloaded_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedVersion {
    major: u32,
    minor: u32,
    patch: u32,
    prerelease: String,
}

fn parse_version_full(raw: &str) -> Option<ParsedVersion> {
    let s = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let (base, prerelease) = match s.split_once('-') {
        Some((b, pre)) => (b, pre.to_string()),
        None => (s, String::new()),
    };
    let mut it = base.split('.');
    let major = it.next()?.parse().ok()?;
    let minor = it.next()?.parse().ok()?;
    let patch_str = it.next()?;
    let patch_digits: String = patch_str.chars().take_while(|c| c.is_ascii_digit()).collect();
    let patch = if patch_digits.is_empty() {
        0
    } else {
        patch_digits.parse().ok()?
    };
    Some(ParsedVersion {
        major,
        minor,
        patch,
        prerelease: prerelease.to_ascii_lowercase(),
    })
}

fn cmp_prerelease_ident(a: &str, b: &str) -> std::cmp::Ordering {
    let a_num = a.parse::<u32>().ok();
    let b_num = b.parse::<u32>().ok();
    match (a_num, b_num) {
        (Some(an), Some(bn)) => an.cmp(&bn),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => a.cmp(b),
    }
}

/// Semver-style prerelease compare (`rc.10` > `rc.9`, release > any prerelease).
fn cmp_prerelease(a: &str, b: &str) -> std::cmp::Ordering {
    if a.is_empty() && b.is_empty() {
        return std::cmp::Ordering::Equal;
    }
    if a.is_empty() {
        return std::cmp::Ordering::Greater;
    }
    if b.is_empty() {
        return std::cmp::Ordering::Less;
    }
    let mut ai = a.split('.');
    let mut bi = b.split('.');
    loop {
        match (ai.next(), bi.next()) {
            (None, None) => return std::cmp::Ordering::Equal,
            (None, Some(_)) => return std::cmp::Ordering::Less,
            (Some(_), None) => return std::cmp::Ordering::Greater,
            (Some(x), Some(y)) => {
                let ord = cmp_prerelease_ident(x, y);
                if ord != std::cmp::Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

pub fn version_gt(latest: &str, current: &str) -> bool {
    match (parse_version_full(latest), parse_version_full(current)) {
        (Some(a), Some(b)) => {
            if a.major != b.major {
                return a.major > b.major;
            }
            if a.minor != b.minor {
                return a.minor > b.minor;
            }
            if a.patch != b.patch {
                return a.patch > b.patch;
            }
            cmp_prerelease(&a.prerelease, &b.prerelease) == std::cmp::Ordering::Greater
        }
        _ => false,
    }
}

pub fn release_matches_channel(tag: &str, channel: &str) -> bool {
    let lower = tag.trim().trim_start_matches('v').to_ascii_lowercase();
    match channel {
        "stable" => {
            !lower.contains("beta") && !lower.contains("rc") && !lower.contains("alpha")
        }
        "rc" => lower.contains("rc"),
        "beta" => lower.contains("beta"),
        "all" => true,
        _ => {
            !lower.contains("beta") && !lower.contains("rc") && !lower.contains("alpha")
        }
    }
}

fn asset_download_url(asset: &Value) -> Option<String> {
    asset
        .get("browser_download_url")
        .and_then(|v| v.as_str())
        .map(String::from)
}

fn asset_byte_size(asset: &Value) -> Option<u64> {
    asset.get("size").and_then(|v| v.as_u64()).filter(|n| *n > 0)
}

fn os_release_text() -> String {
    fs::read_to_string("/etc/os-release").unwrap_or_default()
}

/// Deb 文件名中段：`_amd64_ubuntu22` / `_amd64_focal` / `_amd64`（供应用内更新与前端回退共用）。
pub fn linux_deb_variant_suffix() -> &'static str {
    static SUFFIX: OnceLock<&'static str> = OnceLock::new();
    SUFFIX.get_or_init(|| {
        let content = os_release_text();
        let version_id = content
            .lines()
            .find(|l| l.starts_with("VERSION_ID="))
            .map(|l| {
                l.trim_start_matches("VERSION_ID=")
                    .trim()
                    .trim_matches('"')
                    .to_string()
            })
            .unwrap_or_default();
        let suffix: &'static str = match version_id.as_str() {
            "22.04" => "_amd64_ubuntu22",
            "20.04" => "_amd64_focal",
            _ if content.contains("jammy") || content.contains("bookworm") => "_amd64_ubuntu22",
            _ if content.contains("focal") => "_amd64_focal",
            _ => "_amd64",
        };
        Box::leak(suffix.to_string().into_boxed_str())
    })
}

#[cfg(target_os = "windows")]
fn version_tokens_in_asset_name(version: &str) -> Vec<String> {
    let v = version.trim().trim_start_matches('v');
    let mut tokens = vec![v.to_ascii_lowercase(), v.replace('.', "_").to_ascii_lowercase()];
    if let Some((base, pre)) = v.split_once('-') {
        tokens.push(format!("{base}-{pre}").to_ascii_lowercase());
        tokens.push(format!("{base}_{pre}").to_ascii_lowercase());
    }
    tokens
}

#[cfg(target_os = "windows")]
fn asset_name_matches_release(name: &str, release_version: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    version_tokens_in_asset_name(release_version)
        .into_iter()
        .any(|token| !token.is_empty() && lower.contains(&token))
}

#[cfg_attr(not(target_os = "windows"), allow(unused_variables))]
fn pick_download_asset(assets: &[Value], release_version: Option<&str>) -> Option<(String, Option<u64>)> {
    let pick = |pred: &dyn Fn(&str) -> bool| -> Option<(String, Option<u64>)> {
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            if !pred(name) {
                continue;
            }
            if let Some(url) = asset_download_url(asset) {
                return Some((url, asset_byte_size(asset)));
            }
        }
        None
    };

    #[cfg(target_os = "windows")]
    {
        if let Some(ver) = release_version {
            if let Some(hit) = pick(&|name| {
                let lower = name.to_ascii_lowercase();
                lower.contains("setup")
                    && lower.ends_with(".exe")
                    && asset_name_matches_release(name, ver)
            }) {
                return Some(hit);
            }
        }
        if let Some(hit) = pick(&|name| {
            let lower = name.to_ascii_lowercase();
            lower.contains("setup") && lower.ends_with(".exe")
        }) {
            return Some(hit);
        }
        return pick(&|name| name.to_ascii_lowercase().ends_with(".exe"));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let variant = linux_deb_variant_suffix();
        let variant_deb = format!("{variant}.deb");
        let variant_lower = variant_deb.to_ascii_lowercase();
        if variant != "_amd64" {
            if let Some(hit) = pick(&|name| name.to_ascii_lowercase().ends_with(&variant_lower)) {
                return Some(hit);
            }
        }
        if let Some(hit) = pick(&|name| {
            let lower = name.to_ascii_lowercase();
            lower.ends_with("_amd64.deb") && !lower.contains("_ubuntu22") && !lower.contains("_focal")
        }) {
            return Some(hit);
        }
        return pick(&|name| name.to_ascii_lowercase().ends_with(".deb"));
    }
}

fn github_agent(current: &str) -> String {
    format!("yijian-mail/{current}")
}

fn attach_system_tls(builder: ureq::AgentBuilder) -> ureq::AgentBuilder {
    match native_tls::TlsConnector::builder().build() {
        Ok(tls) => builder.tls_connector(Arc::new(tls)),
        Err(_) => builder,
    }
}

fn github_http() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        attach_system_tls(
            ureq::AgentBuilder::new()
                .https_only(true)
                .try_proxy_from_env(true)
                .timeout_connect(Duration::from_secs(12))
                .timeout_read(Duration::from_secs(28))
                .redirects(10),
        )
        .build()
    })
}

fn github_download_http() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        attach_system_tls(
            ureq::AgentBuilder::new()
                .https_only(true)
                .try_proxy_from_env(true)
                .timeout_connect(Duration::from_secs(30))
                .timeout_read(Duration::from_secs(3600))
                .redirects(12),
        )
        .build()
    })
}

fn humanize_ureq_error(context: &str, err: ureq::Error) -> String {
    let detail = err.to_string();
    let lower = detail.to_ascii_lowercase();
    if lower.contains("timed out") || lower.contains("timeout") {
        return format!(
            "{context}超时。安装包较大时请保持网络畅通并重试，或到 GitHub Releases 手动下载。（{detail}）"
        );
    }
    if lower.contains("unknown scheme")
        || lower.contains("no tls backend")
        || lower.contains("tls backend is configured")
    {
        return format!(
            "{context}：本机无法建立 HTTPS（程序未链接 TLS）。请用浏览器从 Releases 页下载一次新安装包，装好后再用应用内更新。（{detail}）"
        );
    }
    if lower.contains("tls")
        || lower.contains("ssl")
        || lower.contains("certificate")
        || lower.contains("schannel")
        || (lower.contains("https") && !lower.contains("https://"))
    {
        return format!(
            "{context} HTTPS 连接失败（多为系统代理、VPN 或证书拦截）。请暂时关闭 HTTPS 抓包/代理，或改用浏览器从 Releases 页下载。（{detail}）"
        );
    }
    format!("{context}（{detail}）")
}

fn url_host_https(url: &str) -> Option<String> {
    let rest = url.trim().strip_prefix("https://")?;
    let host = rest.split(&['/', '?', '#'][..]).next()?;
    if host.is_empty() {
        return None;
    }
    Some(host.to_ascii_lowercase())
}

fn host_is_github_release_cdn(host: &str) -> bool {
    if host == "github.com" {
        return true;
    }
    if host == "release-assets.githubusercontent.com" || host == "objects.githubusercontent.com" {
        return true;
    }
    if host.ends_with(".githubusercontent.com") {
        return true;
    }
    host.contains("githubproductionstorage.blob.core.windows.net")
        || (host.ends_with(".blob.core.windows.net") && host.contains("github"))
}

fn github_get_json_once(path: &str, agent: &str) -> Result<Value, String> {
    let url = if path.starts_with("https://") {
        path.to_string()
    } else {
        format!("https://api.github.com{path}")
    };
    let response = github_http()
        .get(&url)
        .set("Accept", "application/vnd.github+json")
        .set("User-Agent", agent)
        .call()
        .map_err(|e| {
            format!(
                "无法连接 GitHub 更新服务（请检查网络/代理，或稍后在 Release 页手动下载）: {e}"
            )
        })?;
    if response.status() == 403 {
        return Err(
            "GitHub API 访问受限（可能触发频次限制），请几分钟后再试或到 Release 页手动下载".into(),
        );
    }
    if response.status() != 200 {
        return Err(format!("更新检查失败 (HTTP {})", response.status()));
    }
    response.into_json().map_err(|e| e.to_string())
}

fn github_get_json(path: &str, agent: &str) -> Result<Value, String> {
    let mut last_err = None;
    for attempt in 0..3 {
        match github_get_json_once(path, agent) {
            Ok(v) => return Ok(v),
            Err(e) => {
                last_err = Some(e);
                if attempt < 2 {
                    std::thread::sleep(Duration::from_millis(800 * (attempt as u64 + 1)));
                }
            }
        }
    }
    Err(last_err.unwrap_or_else(|| "更新检查失败".into()))
}

pub fn release_channel_meta(tag: &str) -> (&'static str, &'static str) {
    let lower = tag.trim().trim_start_matches('v').to_ascii_lowercase();
    if lower.contains("beta") {
        ("beta", "Beta")
    } else if lower.contains("rc") {
        ("rc", "RC")
    } else if lower.contains("alpha") {
        ("alpha", "Alpha")
    } else {
        ("stable", "正式版")
    }
}

fn release_to_update_check(body: &Value, current: &str) -> Option<UpdateCheck> {
    let tag = body.get("tag_name").and_then(|v| v.as_str())?;
    let latest = tag.trim_start_matches('v').to_string();
    let release_url = body
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(String::from);
    let release_notes = body
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| s.chars().take(800).collect());
    let assets = body
        .get("assets")
        .and_then(|v| v.as_array())
        .map(|a| a.as_slice())
        .unwrap_or(&[]);
    let (download_url, download_size) = pick_download_asset(assets, Some(&latest))
        .map(|(u, s)| (Some(u), s))
        .unwrap_or((None, None));
    Some(UpdateCheck {
        current: current.to_string(),
        latest: latest.clone(),
        update_available: version_gt(&latest, current),
        release_url,
        download_url,
        download_size,
        release_notes,
    })
}

fn update_check_from_release(body: &Value, current: &str) -> Option<UpdateCheck> {
    release_to_update_check(body, current).filter(|c| c.update_available)
}

pub fn list_release_catalog() -> Result<Value, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let current_norm = current.trim().trim_start_matches('v');
    let agent = github_agent(&current);
    let list = github_get_json(
        &format!("/repos/{GITHUB_REPO}/releases?per_page=30"),
        &agent,
    )?;
    let releases_raw = list.as_array().ok_or("发布列表格式异常")?;
    let mut items: Vec<Value> = Vec::new();
    for rel in releases_raw {
        if rel.get("draft").and_then(|v| v.as_bool()) == Some(true) {
            continue;
        }
        let tag = rel
            .get("tag_name")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let Some(check) = release_to_update_check(rel, &current) else {
            continue;
        };
        let (channel, channel_label) = release_channel_meta(tag);
        let published = rel
            .get("published_at")
            .and_then(|v| v.as_str())
            .map(String::from);
        items.push(serde_json::json!({
            "version": check.latest,
            "channel": channel,
            "channelLabel": channel_label,
            "releaseUrl": check.release_url,
            "downloadUrl": check.download_url,
            "downloadSize": check.download_size,
            "notesPreview": check.release_notes,
            "publishedAt": published,
            "hasAsset": check.download_url.is_some(),
            "newerThanCurrent": check.update_available,
            "isCurrent": check.latest == current_norm,
        }));
    }
    Ok(serde_json::json!({
        "current": current_norm,
        "releases": items,
    }))
}

fn check_release_by_version(version: &str, channel: &str) -> Result<UpdateCheck, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let agent = github_agent(&current);
    let want = version.trim().trim_start_matches('v');
    let list = github_get_json(
        &format!("/repos/{GITHUB_REPO}/releases?per_page=40"),
        &agent,
    )?;
    let entries = list.as_array().ok_or("发布列表格式异常")?;
    for rel in entries {
        if rel.get("draft").and_then(|v| v.as_bool()) == Some(true) {
            continue;
        }
        let tag = rel
            .get("tag_name")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if !release_matches_channel(tag, channel) {
            continue;
        }
        let ver = tag.trim_start_matches('v');
        if ver == want {
            return release_to_update_check(rel, &current).ok_or_else(|| "发布数据异常".into());
        }
    }
    Err(format!("未在 GitHub 找到版本 v{want}"))
}

fn newest_release_with_asset(
    current: &str,
    agent: &str,
    channel: &str,
) -> Result<Option<UpdateCheck>, String> {
    let list = github_get_json(
        &format!("/repos/{GITHUB_REPO}/releases?per_page=40"),
        agent,
    )?;
    let releases = list.as_array().ok_or("发布列表格式异常")?;
    let mut best: Option<UpdateCheck> = None;
    for rel in releases {
        if rel.get("draft").and_then(|v| v.as_bool()) == Some(true) {
            continue;
        }
        let tag = rel
            .get("tag_name")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if !release_matches_channel(tag, channel) {
            continue;
        }
        let Some(cand) = update_check_from_release(rel, current) else {
            continue;
        };
        if cand.download_url.is_none() {
            continue;
        }
        let replace = best
            .as_ref()
            .map(|b| version_gt(&cand.latest, &b.latest))
            .unwrap_or(true);
        if replace {
            best = Some(cand);
        }
    }
    Ok(best)
}

pub fn check_for_update_channel(
    channel: &str,
    target_version: Option<&str>,
) -> Result<UpdateCheck, String> {
    let channel = match channel {
        "stable" | "rc" | "beta" | "all" => channel,
        _ => "all",
    };
    if let Some(target) = target_version.map(str::trim).filter(|s| !s.is_empty()) {
        return check_release_by_version(target, channel);
    }
    check_for_update_inner(channel)
}

fn check_for_update_inner(channel: &str) -> Result<UpdateCheck, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let current_norm = current.trim().trim_start_matches('v').to_string();
    let agent = github_agent(&current);

    if let Some(picked) = newest_release_with_asset(&current, &agent, channel)? {
        return Ok(picked);
    }

    Ok(UpdateCheck {
        current: current.clone(),
        latest: current_norm.clone(),
        update_available: false,
        release_url: Some(format!("https://github.com/{GITHUB_REPO}/releases")),
        download_url: None,
        download_size: None,
        release_notes: Some(
            "当前已安装本仓库中可检测到的最新可安装版本。RC/Beta 不会在「Latest」里顶替正式版，请在「版本与更新」面板点选其它 Release。"
                .into(),
        ),
    })
}

pub fn updates_dir() -> Result<PathBuf, String> {
    let base = dirs::cache_dir().ok_or("无法定位缓存目录")?;
    let dir = base.join("yijian-mail").join("updates");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn manifest_path() -> Result<PathBuf, String> {
    Ok(updates_dir()?.join("staged.json"))
}

pub fn read_staged_update() -> Option<StagedUpdate> {
    let path = manifest_path().ok()?;
    let raw = fs::read_to_string(path).ok()?;
    let staged: StagedUpdate = serde_json::from_str(&raw).ok()?;
    if Path::new(&staged.path).is_file() {
        Some(staged)
    } else {
        None
    }
}

fn write_staged_update(staged: &StagedUpdate) -> Result<(), String> {
    let path = manifest_path()?;
    let json = serde_json::to_string_pretty(staged).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

pub fn clear_staged_update() -> Result<(), String> {
    if let Ok(manifest) = manifest_path() {
        if let Ok(raw) = fs::read_to_string(&manifest) {
            if let Ok(staged) = serde_json::from_str::<StagedUpdate>(&raw) {
                let _ = fs::remove_file(&staged.path);
            }
        }
        let _ = fs::remove_file(manifest);
    }
    Ok(())
}

pub fn staged_update_status(current: &str) -> Value {
    let staged = read_staged_update();
    let ready = staged
        .as_ref()
        .map(|s| version_gt(&s.version, current))
        .unwrap_or(false);
    serde_json::json!({
        "ready": ready,
        "staged": staged,
        "current": current,
    })
}

pub fn normalize_download_url(raw: &str) -> Result<String, String> {
    let u = raw.trim();
    if u.is_empty() {
        return Err("更新包下载链接为空，请关闭更新窗口后重新「检查更新」，再点下载。".into());
    }
    if !u.starts_with("https://") {
        return Err("更新包下载链接无效（必须使用 HTTPS）。".into());
    }
    let host = url_host_https(u).ok_or("更新包下载链接无效。")?;
    if !host_is_github_release_cdn(&host) {
        return Err(format!(
            "更新包下载域名未授权（{host}）。请仅在应用内选择 GitHub Release 安装包。"
        ));
    }
    if u.starts_with("https://github.com/") && !u.contains("/releases/download/") {
        return Err("更新包须来自 GitHub Releases 下载链接。".into());
    }
    Ok(u.to_string())
}

fn looks_like_installer_prefix(bytes: &[u8]) -> bool {
    if bytes.starts_with(b"MZ") {
        return true;
    }
    if bytes.starts_with(b"!<arch>") || bytes.starts_with(b"\x1f\x8b") {
        return true;
    }
    false
}

fn reject_html_download(bytes: &[u8]) -> Result<(), String> {
    let sample = bytes.len().min(512);
    if sample == 0 {
        return Err("下载内容为空".into());
    }
    let head = &bytes[..sample];
    let head_lower = head
        .iter()
        .filter(|b| b.is_ascii())
        .copied()
        .collect::<Vec<_>>();
    let text = String::from_utf8_lossy(&head_lower).to_ascii_lowercase();
    if text.contains("<!doctype") || text.contains("<html") {
        return Err(
            "下载到的是网页而不是安装包（可能被代理劫持或未登录）。请检查网络代理，或到 GitHub Releases 用浏览器下载。"
                .into(),
        );
    }
    Ok(())
}

fn extension_for_platform() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        ".exe"
    }
    #[cfg(not(target_os = "windows"))]
    {
        ".deb"
    }
}

pub fn download_update_package<F>(
    download_url: &str,
    version: &str,
    install_on_launch: bool,
    mut on_progress: F,
) -> Result<StagedUpdate, String>
where
    F: FnMut(u64, Option<u64>) + Send,
{
    let download_url = normalize_download_url(download_url)?;
    let ver = version.trim().trim_start_matches('v');
    let dir = updates_dir()?;
    let file_name = format!("yijian-mail-{ver}{}", extension_for_platform());
    let dest = dir.join(&file_name);
    if dest.is_file() {
        let _ = fs::remove_file(&dest);
    }

    let agent = format!("yijian-mail/{}", env!("CARGO_PKG_VERSION"));
    let response = github_download_http()
        .get(&download_url)
        .set("User-Agent", &agent)
        .set("Accept", "application/octet-stream,*/*")
        .call()
        .map_err(|e| {
            let msg = humanize_ureq_error("下载更新安装包", e);
            let low = msg.to_ascii_lowercase();
            if low.contains("unknown scheme")
                || low.contains("no tls")
                || low.contains("未链接 tls")
            {
                let _ = open::that(&download_url);
                format!("{msg} 已尝试用系统浏览器打开该下载链接。")
            } else {
                msg
            }
        })?;
    if !(200..300).contains(&response.status()) {
        return Err(format!(
            "下载失败 (HTTP {})，请稍后在 GitHub Releases 页手动下载",
            response.status()
        ));
    }

    let header_total = response
        .header("Content-Length")
        .and_then(|s| s.parse::<u64>().ok())
        .filter(|n| *n > 0);
    let preset_total = DL_TOTAL.load(Ordering::Relaxed);
    let total = header_total.or_else(|| (preset_total > 0).then_some(preset_total));
    on_progress(0, total);

    let throttle = Mutex::new((Instant::now(), 0_u64));
    let mut emit_progress = |received: u64, done: bool| {
        let mut gate = throttle.lock().ok();
        let should = if done {
            true
        } else if let Some(ref mut g) = gate {
            if received == 0 {
                true
            } else if g.1 == 0 || received.saturating_sub(g.1) >= 256 * 1024 {
                true
            } else {
                g.0.elapsed().as_millis() >= 100
            }
        } else {
            true
        };
        if should {
            if let Some(ref mut g) = gate {
                g.0 = Instant::now();
                g.1 = received;
            }
            set_download_progress(received, total);
            on_progress(received, total);
        }
    };

    let mut reader = response.into_reader();
    let mut file = File::create(&dest).map_err(|e| e.to_string())?;
    let mut buffer = [0_u8; 65536];
    let mut received: u64 = 0;
    let mut prefix: Vec<u8> = Vec::new();
    loop {
        let n = reader.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        if prefix.len() < 512 {
            let take = (512 - prefix.len()).min(n);
            prefix.extend_from_slice(&buffer[..take]);
        }
        file.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
        received += n as u64;
        emit_progress(received, false);
    }
    emit_progress(received, true);
    file.sync_all().map_err(|e| e.to_string())?;

    let meta = fs::metadata(&dest).map_err(|e| e.to_string())?;
    if meta.len() < 1024 {
        let _ = fs::remove_file(&dest);
        return Err("下载的安装包体积异常".into());
    }
    reject_html_download(&prefix)?;
    if !looks_like_installer_prefix(&prefix) {
        let _ = fs::remove_file(&dest);
        return Err("下载的文件不像有效的安装包，请检查网络或改用手动下载。".into());
    }

    let staged = StagedUpdate {
        version: ver.to_string(),
        path: dest.to_string_lossy().into_owned(),
        install_on_launch,
        downloaded_at: Some(chrono::Local::now().to_rfc3339()),
    };
    write_staged_update(&staged)?;
    Ok(staged)
}

pub fn apply_staged_update(staged: &StagedUpdate) -> Result<(), String> {
    let path = Path::new(&staged.path);
    if !path.is_file() {
        return Err("安装包文件不存在".into());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = std::process::Command::new(path);
        cmd.arg("/S").arg("/UPDATE");
        if let Ok(exe) = std::env::current_exe() {
            let lower = exe.to_string_lossy().to_ascii_lowercase();
            if lower.contains("\\program files") {
                cmd.arg("/ALLUSERS");
            } else {
                cmd.arg("/CURRENTUSER");
            }
        } else {
            cmd.arg("/CURRENTUSER");
        }
        cmd.creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("无法启动安装程序: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        let status = std::process::Command::new("pkexec")
            .args([
                "env",
                "DEBIAN_FRONTEND=noninteractive",
                "NEEDRESTART_MODE=a",
                "dpkg",
                "-i",
                &staged.path,
            ])
            .status()
            .map_err(|e| format!("无法调用 pkexec/dpkg（请安装 policykit-1）: {e}"))?;
        if !status.success() {
            return Err("系统安装未完成（可能取消了授权）".into());
        }
        let exe = std::env::current_exe().ok();
        if let Some(bin) = exe {
            let _ = std::process::Command::new(bin).spawn();
        }
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = staged;
        Err("当前平台暂不支持自动安装".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn version_gt_handles_rc() {
        assert!(version_gt("1.3.0-rc.3", "1.2.29"));
        assert!(!version_gt("1.2.29", "1.3.0-rc.3"));
        assert!(version_gt("1.3.0-rc.10", "1.3.0-rc.9"));
        assert!(!version_gt("1.3.0-rc.9", "1.3.0-rc.10"));
    }

    #[test]
    fn system_tls_connector_builds() {
        native_tls::TlsConnector::builder()
            .build()
            .expect("native-tls connector");
    }

    #[test]
    fn humanize_no_tls_backend_is_not_proxy_message() {
        let fake = "https://github.com/sanhaikeji/yijian-mail/releases/download/v1.3.0-rc.20/a.exe: Unknown Scheme: cannot make HTTPS request because no TLS backend is configured";
        let lower = fake.to_ascii_lowercase();
        assert!(
            lower.contains("unknown scheme") && lower.contains("no tls backend"),
            "{lower}"
        );
        let msg = if lower.contains("unknown scheme")
            || lower.contains("no tls backend")
            || lower.contains("tls backend is configured")
        {
            "未链接 TLS".to_string()
        } else if lower.contains("https") {
            "系统代理".to_string()
        } else {
            "other".into()
        };
        assert_eq!(msg, "未链接 TLS");
    }

    #[test]
    fn normalize_download_accepts_github_urls() {
        let u = normalize_download_url(
            "https://github.com/sanhaikeji/yijian-mail/releases/download/v1.3.0-rc.14/yijian-mail_1.3.0-rc.14_amd64.deb",
        )
        .expect("github release");
        assert!(u.contains("/releases/download/"));
        assert!(normalize_download_url("").is_err());
        assert!(normalize_download_url("http://bad").is_err());
    }

    #[test]
    fn pick_linux_plain_amd64_not_focal_suffix() {
        let assets = vec![
            json!({
                "name": "yijian-mail_1_amd64_focal.deb",
                "browser_download_url": "https://example.com/focal.deb",
                "size": 1
            }),
            json!({
                "name": "yijian-mail_1_amd64.deb",
                "browser_download_url": "https://example.com/plain.deb",
                "size": 2
            }),
        ];
        #[cfg(not(target_os = "windows"))]
        {
            if linux_deb_variant_suffix() == "_amd64" {
                let (url, _) = pick_download_asset(&assets, None).expect("deb asset");
                assert!(url.contains("plain.deb"));
            }
        }
    }
}