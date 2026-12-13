use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;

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
    if DL_JOB_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("已有更新正在下载".into());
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

pub fn parse_version(raw: &str) -> Option<(u32, u32, u32)> {
    parse_version_full(raw).map(|p| (p.major, p.minor, p.patch))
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
    a.cmp(b)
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

fn pick_download_asset(assets: &[Value]) -> Option<(String, Option<u64>)> {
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
        if let Some(hit) = pick(&|name| name.to_ascii_lowercase().ends_with("_amd64.deb")) {
            return Some(hit);
        }
        return pick(&|name| name.to_ascii_lowercase().ends_with(".deb"));
    }
}

fn github_agent(current: &str) -> String {
    format!("yijian-mail/{current}")
}

fn github_get_json(path: &str, agent: &str) -> Result<Value, String> {
    let url = if path.starts_with("https://") {
        path.to_string()
    } else {
        format!("https://api.github.com{path}")
    };
    let response = ureq::get(&url)
        .set("Accept", "application/vnd.github+json")
        .set("User-Agent", agent)
        .call()
        .map_err(|e| format!("无法连接更新服务器: {e}"))?;
    if response.status() != 200 {
        return Err(format!("更新检查失败 (HTTP {})", response.status()));
    }
    response.into_json().map_err(|e| e.to_string())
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
    let (download_url, download_size) = pick_download_asset(assets)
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

pub fn check_for_update() -> Result<UpdateCheck, String> {
    check_for_update_inner("stable")
}

fn check_for_update_inner(channel: &str) -> Result<UpdateCheck, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let agent = github_agent(&current);

    if let Ok(Some(picked)) = newest_release_with_asset(&current, &agent, channel) {
        return Ok(picked);
    }

    let latest_body = match github_get_json(&format!("/repos/{GITHUB_REPO}/releases/latest"), &agent)
    {
        Ok(body) => body,
        Err(_) => {
            return newest_release_with_asset(&current, &agent, channel)?.ok_or_else(|| {
                "未找到符合当前通道的可用更新（需 Release 已发布且含安装包）".into()
            });
        }
    };
    let tag = latest_body
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if !release_matches_channel(tag, channel) {
        if let Some(fallback) = newest_release_with_asset(&current, &agent, channel)? {
            return Ok(fallback);
        }
        return Ok(UpdateCheck {
            current: current.clone(),
            latest: current,
            update_available: false,
            release_url: None,
            download_url: None,
            download_size: None,
            release_notes: Some(format!(
                "当前通道「{channel}」下没有比你更新的版本；可尝试在设置中切换升级通道。"
            )),
        });
    }

    if let Some(check) = update_check_from_release(&latest_body, &current) {
        if check.download_url.is_some() {
            return Ok(check);
        }
        if let Some(fallback) = newest_release_with_asset(&current, &agent, channel)? {
            return Ok(fallback);
        }
        let tag = latest_body
            .get("tag_name")
            .and_then(|v| v.as_str())
            .unwrap_or(&current);
        let latest = tag.trim_start_matches('v').to_string();
        return Ok(UpdateCheck {
            current,
            latest,
            update_available: true,
            release_url: latest_body
                .get("html_url")
                .and_then(|v| v.as_str())
                .map(String::from),
            download_url: None,
            download_size: None,
            release_notes: latest_body
                .get("body")
                .and_then(|v| v.as_str())
                .map(|s| s.chars().take(800).collect()),
        });
    }

    if let Some(fallback) = newest_release_with_asset(&current, &agent, channel)? {
        return Ok(fallback);
    }

    let tag = latest_body
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(&current);
    let latest = tag.trim_start_matches('v').to_string();
    let assets = latest_body
        .get("assets")
        .and_then(|v| v.as_array())
        .map(|a| a.as_slice())
        .unwrap_or(&[]);
    let picked = pick_download_asset(assets);
    Ok(UpdateCheck {
        current,
        latest,
        update_available: false,
        release_url: latest_body
            .get("html_url")
            .and_then(|v| v.as_str())
            .map(String::from),
        download_url: picked.as_ref().map(|(u, _)| u.clone()),
        download_size: picked.and_then(|(_, s)| s),
        release_notes: latest_body
            .get("body")
            .and_then(|v| v.as_str())
            .map(|s| s.chars().take(800).collect()),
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
    if let Ok(path) = manifest_path() {
        let _ = fs::remove_file(path);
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

fn is_allowed_download_url(url: &str) -> bool {
    let u = url.trim();
    (u.starts_with("https://github.com/") && u.contains("/releases/download/"))
        || u.starts_with("https://release-assets.githubusercontent.com/")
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
    if !is_allowed_download_url(download_url) {
        return Err("下载地址不在允许的 GitHub 发布源内".into());
    }
    let ver = version.trim().trim_start_matches('v');
    let dir = updates_dir()?;
    let file_name = format!("yijian-mail-{ver}{}", extension_for_platform());
    let dest = dir.join(&file_name);

    let agent = format!("yijian-mail/{}", env!("CARGO_PKG_VERSION"));
    let response = ureq::get(download_url)
        .set("User-Agent", &agent)
        .call()
        .map_err(|e| format!("下载失败: {e}"))?;
    if !(200..300).contains(&response.status()) {
        return Err(format!("下载失败 (HTTP {})", response.status()));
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
    loop {
        let n = reader.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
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