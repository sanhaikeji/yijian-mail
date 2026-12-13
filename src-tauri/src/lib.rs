mod config;
mod mail;
mod mail_host;
mod update;

use mail::{clear_account_state, filter_mails, save_account_from_json, send_mail, status, sync_all, patch_mail, move_mail, SharedState};
use serde_json::{json, Value};
use tauri::State;

#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
fn check_app_update() -> Result<serde_json::Value, String> {
    let info = update::check_for_update()?;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("仅允许打开 https 链接".into());
    }
    open::that(trimmed).map_err(|e| e.to_string())
}

#[tauri::command]
fn api_request(
    path: String,
    method: String,
    body: Option<Value>,
    state: State<'_, SharedState>,
) -> Result<Value, String> {
    let method = method.to_uppercase();
    let mut guard = state.lock().map_err(|e| e.to_string())?;

    match (method.as_str(), path.as_str()) {
        ("GET", "/account/status") => Ok(status(&guard)),
        ("GET", "/health") => Ok(json!({ "ok": true })),
        ("POST", "/account") => {
            let payload = body.ok_or("缺少请求体")?;
            save_account_from_json(&payload, &mut guard)
        }
        ("DELETE", "/account") => {
            clear_account_state(&mut guard)?;
            Ok(json!({ "ok": true, "configured": false }))
        }
        ("POST", "/sync") => {
            let sync = sync_all(&mut guard)?;
            Ok(json!({
                "ok": true,
                "status": status(&guard),
                "count": sync["count"],
                "syncedAt": sync["syncedAt"],
                "folderStats": sync["folderStats"],
                "syncLimitPerFolder": sync["syncLimitPerFolder"],
                "truncated": sync["truncated"],
            }))
        }
        ("GET", p) if p.starts_with("/mail?") || p == "/mail" => {
            let query: Vec<_> = p
                .split('?')
                .nth(1)
                .unwrap_or("")
                .split('&')
                .filter_map(|pair| {
                    let mut s = pair.splitn(2, '=');
                    Some((s.next()?, s.next().unwrap_or("")))
                })
                .collect();
            let mut folder = "inbox";
            let mut filter = "all";
            let mut query_str = "";
            let mut label: Option<String> = None;
            for (k, v) in query {
                match k {
                    "folder" => folder = v,
                    "filter" => filter = v,
                    "query" => query_str = v,
                    "label" => label = Some(v.to_string()),
                    _ => {}
                }
            }
            let mails = filter_mails(
                &guard,
                folder,
                label.as_deref(),
                filter,
                query_str,
            );
            Ok(json!({ "mails": mails, "status": status(&guard) }))
        }
        ("POST", "/mail/send") => {
            let b = body.ok_or("缺少请求体")?;
            let to = b["to"].as_str().unwrap_or("").trim();
            let subject = b["subject"].as_str().unwrap_or("").trim();
            let text = b["body"].as_str().unwrap_or("").trim();
            if to.is_empty() || subject.is_empty() || text.is_empty() {
                return Err("收件人、主题与正文不能为空".into());
            }
            send_mail(&mut guard, to, subject, text)?;
            Ok(json!({ "ok": true, "status": status(&guard) }))
        }
        _ => {
            if method == "POST" && path.ends_with("/move") {
                let id = path
                    .trim_start_matches("/mail/")
                    .trim_end_matches("/move");
                let target = body
                    .as_ref()
                    .and_then(|b| b["target"].as_str())
                    .ok_or("缺少目标文件夹")?;
                move_mail(&mut guard, id, target)?;
                return Ok(json!({ "ok": true }));
            }
            if method == "PATCH" && path.starts_with("/mail/") {
                let id = path.trim_start_matches("/mail/");
                let b = body.ok_or("缺少请求体")?;
                let starred = b.get("starred").and_then(|v| v.as_bool());
                let unread = b.get("unread").and_then(|v| v.as_bool());
                patch_mail(&mut guard, id, starred, unread)?;
                return Ok(json!({ "ok": true }));
            }
            Err(format!("未知 API: {method} {path}"))
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(SharedState::default())
        .invoke_handler(tauri::generate_handler![
            api_request,
            app_version,
            check_app_update,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}