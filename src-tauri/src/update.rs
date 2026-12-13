use serde::Serialize;
use serde_json::Value;

const GITHUB_REPO: &str = "sanhaikeji/yijian-mail";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub current: String,
    pub latest: String,
    pub update_available: bool,
    pub release_url: Option<String>,
    pub download_url: Option<String>,
    pub release_notes: Option<String>,
}

fn parse_version(raw: &str) -> Option<(u32, u32, u32)> {
    let s = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let mut it = s.split('.');
    let major = it.next()?.parse().ok()?;
    let minor = it.next()?.parse().ok()?;
    let patch = it.next()?.parse().ok()?;
    Some((major, minor, patch))
}

fn version_gt(latest: &str, current: &str) -> bool {
    match (parse_version(latest), parse_version(current)) {
        (Some(a), Some(b)) => a > b,
        _ => false,
    }
}

fn pick_download_url(assets: &[Value]) -> Option<String> {
    #[cfg(target_os = "windows")]
    let want = |name: &str| name.contains("setup.exe") || name.ends_with(".exe");

    #[cfg(not(target_os = "windows"))]
    let want = |name: &str| name.ends_with("_amd64.deb") || name.ends_with(".deb");

    for asset in assets {
        let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
        if want(name) {
            if let Some(url) = asset.get("browser_download_url").and_then(|v| v.as_str()) {
                return Some(url.to_string());
            }
        }
    }
    None
}

pub fn check_for_update() -> Result<UpdateCheck, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let agent = format!("yijian-mail/{}", current);
    let response = ureq::get(&url)
        .set("Accept", "application/vnd.github+json")
        .set("User-Agent", &agent)
        .call()
        .map_err(|e| format!("无法连接更新服务器: {e}"))?;
    if response.status() != 200 {
        return Err(format!("更新检查失败 (HTTP {})", response.status()));
    }
    let body: Value = response.into_json().map_err(|e| e.to_string())?;
    let tag = body
        .get("tag_name")
        .and_then(|v| v.as_str())
        .ok_or("发布信息格式异常")?;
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
    let download_url = pick_download_url(assets);
    let update_available = version_gt(&latest, &current);
    Ok(UpdateCheck {
        current,
        latest,
        update_available,
        release_url,
        download_url,
        release_notes,
    })
}