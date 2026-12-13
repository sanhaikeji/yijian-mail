mod config;
mod mail;
mod mail_host;
mod update;

use mail::{
    clear_account_state, filter_mails, move_mail, patch_mail, purge_mail, save_account_from_json,
    save_mail_attachment_to_downloads, send_mail, status, sync_all, SharedState,
};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

fn decode_mail_id(raw: &str) -> String {
    urlencoding::decode(raw)
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| raw.to_string())
}

#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
async fn check_app_update() -> Result<serde_json::Value, String> {
    let info = tauri::async_runtime::spawn_blocking(update::check_for_update)
        .await
        .map_err(|e| format!("检查更新任务失败: {e}"))??;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_staged_update_status() -> Result<serde_json::Value, String> {
    Ok(update::staged_update_status(env!("CARGO_PKG_VERSION")))
}

#[tauri::command]
async fn download_app_update(
    app: AppHandle,
    download_url: String,
    version: String,
    install_on_launch: Option<bool>,
) -> Result<serde_json::Value, String> {
    let install = install_on_launch.unwrap_or(true);
    let app_emit = app.clone();
    let staged = tauri::async_runtime::spawn_blocking(move || {
        update::download_update_package(&download_url, &version, install, |received, total| {
            let payload = json!({ "received": received, "total": total });
            let app = app_emit.clone();
            let emit_on = app.clone();
            let _ = app.run_on_main_thread(move || {
                let _ = emit_on.emit("update-download-progress", payload);
            });
        })
    })
    .await
    .map_err(|e| format!("下载任务失败: {e}"))??;
    let _ = app.emit(
        "update-download-complete",
        json!({ "ok": true, "version": staged.version }),
    );
    serde_json::to_value(staged).map_err(|e| e.to_string())
}

#[tauri::command]
async fn apply_staged_update_now() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<(), String> {
        let current = env!("CARGO_PKG_VERSION");
        let staged = update::read_staged_update().ok_or("暂无已下载的安装包")?;
        if !update::version_gt(&staged.version, current) {
            update::clear_staged_update()?;
            return Err("已是最新版本".into());
        }
        update::apply_staged_update(&staged)?;
        update::clear_staged_update()?;
        Ok(())
    })
    .await
    .map_err(|e| format!("安装任务失败: {e}"))??;
    Ok(())
}

#[tauri::command]
fn discard_staged_update() -> Result<(), String> {
    update::clear_staged_update()
}

fn parse_attachment_query(path: &str) -> Option<(String, String)> {
    let rest = path.strip_prefix("/mail/")?;
    let (id_part, after) = rest.split_once("/attachment")?;
    if !after.is_empty() && after != "?" && !after.starts_with('?') {
        return None;
    }
    let id = decode_mail_id(id_part.trim_end_matches('/'));
    let query = after.strip_prefix('?').unwrap_or(after);
    let name = query
        .split('&')
        .filter_map(|pair| {
            let mut kv = pair.splitn(2, '=');
            let k = kv.next()?;
            let v = kv.next().unwrap_or("");
            if k == "name" {
                Some(urlencoding::decode(v).map(|c| c.into_owned()).unwrap_or_else(|_| v.to_string()))
            } else {
                None
            }
        })
        .next()?;
    if name.trim().is_empty() {
        return None;
    }
    Some((id, name))
}

#[tauri::command]
async fn save_mail_attachment(
    mail_id: String,
    filename: String,
    state: State<'_, SharedState>,
) -> Result<Value, String> {
    let mail_id = decode_mail_id(&mail_id);
    let filename = filename.trim().to_string();
    let (account, mail) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        let account = guard.account.clone().ok_or("尚未配置邮箱")?;
        let mail = guard
            .mails
            .iter()
            .find(|m| m.id == mail_id)
            .cloned()
            .ok_or("邮件不存在")?;
        (account, mail)
    };
    tauri::async_runtime::spawn_blocking(move || {
        save_mail_attachment_to_downloads(&account, &mail, &filename)
    })
    .await
    .map_err(|e| format!("下载任务失败: {e}"))?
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
        ("GET", p) if p.contains("/attachment") => {
            let (id, name) =
                parse_attachment_query(p).ok_or("附件请求格式错误，需要 name 参数")?;
            let account = guard.account.clone().ok_or("尚未配置邮箱")?;
            let mail = guard
                .mails
                .iter()
                .find(|m| m.id == id)
                .cloned()
                .ok_or("邮件不存在")?;
            let (bytes, mime) = mail::fetch_mail_attachment_bytes(&account, &mail, &name)?;
            let size = bytes.len();
            use base64::Engine;
            let data_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
            Ok(json!({
                "ok": true,
                "filename": name,
                "mime": mime,
                "size": size,
                "dataBase64": data_base64,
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
                let id = decode_mail_id(
                    path.trim_start_matches("/mail/")
                        .trim_end_matches("/move")
                        .trim_end_matches('/'),
                );
                let target = body
                    .as_ref()
                    .and_then(|b| b["target"].as_str())
                    .ok_or("缺少目标文件夹")?;
                move_mail(&mut guard, &id, target)?;
                return Ok(json!({ "ok": true }));
            }
            if method == "DELETE" && path.starts_with("/mail/") {
                let id = decode_mail_id(path.trim_start_matches("/mail/"));
                purge_mail(&mut guard, &id)?;
                return Ok(json!({ "ok": true }));
            }
            if method == "PATCH" && path.starts_with("/mail/") {
                let id = decode_mail_id(path.trim_start_matches("/mail/"));
                let b = body.ok_or("缺少请求体")?;
                let starred = b.get("starred").and_then(|v| v.as_bool());
                let unread = b.get("unread").and_then(|v| v.as_bool());
                patch_mail(&mut guard, &id, starred, unread)?;
                return Ok(json!({ "ok": true }));
            }
            Err(format!("未知 API: {method} {path}"))
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    if let Some(staged) = update::read_staged_update() {
        if staged.install_on_launch && update::version_gt(&staged.version, &current_version) {
            match update::apply_staged_update(&staged) {
                Ok(()) => {
                    let _ = update::clear_staged_update();
                    std::process::exit(0);
                }
                Err(err) => eprintln!("yijian-mail 自动更新未执行: {err}"),
            }
        }
    }

    tauri::Builder::default()
        .manage(SharedState::default())
        .invoke_handler(tauri::generate_handler![
            api_request,
            app_version,
            check_app_update,
            get_staged_update_status,
            download_app_update,
            apply_staged_update_now,
            discard_staged_update,
            save_mail_attachment,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}