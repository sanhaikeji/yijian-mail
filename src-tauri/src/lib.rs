mod config;
mod credentials;
mod mail;
mod oauth;
mod mail_host;
mod otp_ai;
mod update;

use mail::{
    clear_account_state, filter_mails_for_list, get_mail_by_id, get_mail_detail, move_mail,
    parse_email_list,
    account_for_mail, patch_mail, purge_mail, remove_account_state, save_account_from_json,
    save_mail_attachment_to_downloads, send_mail, send_mail_bulk, send_mail_routes,
    switch_account_state, status, sync_all, AppState, MailRoute, OutgoingAttachment, SharedState,
};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

fn emit_update_download_progress(app: &AppHandle, received: u64, total: Option<u64>) {
    update::set_download_progress(received, total);
    let payload = json!({ "received": received, "total": total });
    let mut emitted = false;
    for (_label, win) in app.webview_windows() {
        let _ = win.emit("update-download-progress", &payload);
        emitted = true;
        break;
    }
    if !emitted {
        let _ = app.emit("update-download-progress", payload);
    }
}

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
fn linux_deb_variant() -> String {
    update::linux_deb_variant_suffix().to_string()
}

#[tauri::command]
async fn check_app_update(
    update_channel: Option<String>,
    target_version: Option<String>,
) -> Result<serde_json::Value, String> {
    let channel = update_channel
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or("all")
        .to_string();
    let target = target_version.filter(|s| !s.trim().is_empty());
    let info = tauri::async_runtime::spawn_blocking(move || {
        update::check_for_update_channel(&channel, target.as_deref())
    })
    .await
    .map_err(|e| format!("检查更新任务失败: {e}"))??;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_app_releases() -> Result<serde_json::Value, String> {
    let catalog = tauri::async_runtime::spawn_blocking(update::list_release_catalog)
        .await
        .map_err(|e| format!("加载版本列表失败: {e}"))??;
    Ok(catalog)
}

#[tauri::command]
fn get_staged_update_status() -> Result<serde_json::Value, String> {
    Ok(update::staged_update_status(env!("CARGO_PKG_VERSION")))
}

#[tauri::command]
fn get_update_download_progress() -> Value {
    update::download_progress_json()
}

async fn run_blocking_app_update_download(
    app: AppHandle,
    download_url: String,
    version: String,
    install: bool,
) -> Result<update::StagedUpdate, String> {
    let app_emit = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        update::download_update_package(&download_url, &version, install, |received, total| {
            emit_update_download_progress(&app_emit, received, total);
        })
    })
    .await
    .map_err(|e| format!("下载任务失败: {e}"))?
}

#[tauri::command]
async fn start_app_update_download(
    app: AppHandle,
    download_url: String,
    version: String,
    install_on_launch: Option<bool>,
    download_size: Option<u64>,
) -> Result<(), String> {
    let download_url = update::normalize_download_url(&download_url)?;
    update::try_begin_download_job(download_size)?;
    let install = install_on_launch.unwrap_or(true);
    tauri::async_runtime::spawn(async move {
        let result =
            run_blocking_app_update_download(app.clone(), download_url, version, install).await;
        match result {
            Ok(staged) => {
                update::end_download_job();
                let _ = app.emit(
                    "update-download-complete",
                    json!({ "ok": true, "version": staged.version }),
                );
            }
            Err(err) => {
                update::set_download_job_error(err.clone());
                update::end_download_job();
                let _ = app.emit("update-download-error", json!({ "message": err }));
            }
        }
    });
    Ok(())
}

#[tauri::command]
async fn download_app_update(
    app: AppHandle,
    download_url: String,
    version: String,
    install_on_launch: Option<bool>,
) -> Result<serde_json::Value, String> {
    let download_url = update::normalize_download_url(&download_url)?;
    let install = install_on_launch.unwrap_or(true);
    update::try_begin_download_job(None)?;
    let staged =
        run_blocking_app_update_download(app.clone(), download_url, version, install).await;
    let staged = match staged {
        Ok(s) => {
            update::end_download_job();
            s
        }
        Err(err) => {
            let msg = err.clone();
            update::set_download_job_error(msg.clone());
            update::end_download_job();
            let _ = app.emit("update-download-error", json!({ "message": msg }));
            return Err(err);
        }
    };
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

fn parse_inline_query(path: &str) -> Option<(String, String)> {
    let rest = path.strip_prefix("/mail/")?;
    let (id_part, after) = rest.split_once("/inline")?;
    if !after.is_empty() && after != "?" && !after.starts_with('?') {
        return None;
    }
    let id = decode_mail_id(id_part.trim_end_matches('/'));
    let query = after.strip_prefix('?').unwrap_or(after);
    let cid = query
        .split('&')
        .filter_map(|pair| {
            let mut kv = pair.splitn(2, '=');
            let k = kv.next()?;
            let v = kv.next().unwrap_or("");
            if k == "cid" {
                Some(
                    urlencoding::decode(v)
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| v.to_string()),
                )
            } else {
                None
            }
        })
        .next()?;
    if cid.trim().is_empty() {
        return None;
    }
    Some((id, cid.trim().to_string()))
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
        let mail = guard
            .mails
            .iter()
            .find(|m| m.id == mail_id)
            .cloned()
            .ok_or("邮件不存在")?;
        let account = account_for_mail(&guard, &mail)?;
        (account, mail)
    };
    tauri::async_runtime::spawn_blocking(move || {
        save_mail_attachment_to_downloads(&account, &mail, &filename)
    })
    .await
    .map_err(|e| format!("下载任务失败: {e}"))?
}

#[tauri::command]
async fn otp_ai_extract(
    subject: String,
    body_snippet: String,
    api_base: String,
    api_key: String,
    model: String,
) -> Result<Value, String> {
    let subject = subject;
    let body_snippet = body_snippet;
    let api_base = api_base;
    let api_key = api_key;
    let model = model;
    let codes = tauri::async_runtime::spawn_blocking(move || {
        otp_ai::extract_otp_via_chat_api(&subject, &body_snippet, &api_base, &api_key, &model)
    })
    .await
    .map_err(|e| format!("AI 任务失败: {e}"))??;
    Ok(json!({ "codes": codes }))
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("仅允许打开 https 链接".into());
    }
    if trimmed.contains("accounts.google.com/o/oauth2")
        || trimmed.contains("login.microsoftonline.com")
    {
        return oauth::open_oauth_in_browser(trimmed);
    }
    open::that(trimmed).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_oauth_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("仅允许打开 https 登录链接".into());
    }
    oauth::open_oauth_in_browser(trimmed)
}

#[tauri::command]
fn oauth_prepare(provider: String) -> Result<serde_json::Value, String> {
    oauth::oauth_prepare(provider.trim())
}

#[tauri::command]
fn oauth_complete(provider: String) -> Result<serde_json::Value, String> {
    oauth::oauth_complete(provider.trim())
}

#[tauri::command]
fn oauth_sign_in(provider: String) -> Result<serde_json::Value, String> {
    oauth::sign_in(provider.trim())
}

fn parse_mail_list_query(path: &str) -> (String, Option<String>, String, String) {
    let query: Vec<_> = path
        .split('?')
        .nth(1)
        .unwrap_or("")
        .split('&')
        .filter_map(|pair| {
            let mut s = pair.splitn(2, '=');
            Some((s.next()?, s.next().unwrap_or("")))
        })
        .collect();
    let mut folder = "inbox".to_string();
    let mut filter = "all".to_string();
    let mut query_str = String::new();
    let mut label: Option<String> = None;
    for (k, v) in query {
        match k {
            "folder" => folder = v.to_string(),
            "filter" => filter = v.to_string(),
            "query" => query_str = v.to_string(),
            "label" => label = Some(v.to_string()),
            _ => {}
        }
    }
    (folder, label, filter, query_str)
}

fn recipients_from_json(body: &Value, key: &str) -> String {
    if let Some(s) = body.get(key).and_then(|v| v.as_str()) {
        return s.trim().to_string();
    }
    if let Some(arr) = body.get(key).and_then(|v| v.as_array()) {
        return arr
            .iter()
            .filter_map(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(", ");
    }
    String::new()
}

fn attachments_from_json(body: &Value) -> Vec<OutgoingAttachment> {
    body.get("attachments")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let filename = item["filename"].as_str()?.trim().to_string();
                    let data = item["data"].as_str()?.to_string();
                    if filename.is_empty() || data.is_empty() {
                        return None;
                    }
                    Some(OutgoingAttachment {
                        filename,
                        content_type: item["contentType"]
                            .as_str()
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty()),
                        data_base64: data,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

async fn with_state_blocking<F>(state: SharedState, f: F) -> Result<Value, String>
where
    F: FnOnce(&mut AppState) -> Result<Value, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        f(&mut guard)
    })
    .await
    .map_err(|e| format!("任务失败: {e}"))?
}

#[tauri::command]
async fn api_request(
    path: String,
    method: String,
    body: Option<Value>,
    state: State<'_, SharedState>,
) -> Result<Value, String> {
    let method = method.to_uppercase();
    let shared = state.inner().clone();

    if method == "GET" && (path.starts_with("/mail?") || path.as_str() == "/mail") {
        let (folder, label, filter, query_str) = parse_mail_list_query(&path);
        return with_state_blocking(shared.clone(), move |guard| {
            let mails = filter_mails_for_list(
                guard,
                &folder,
                label.as_deref(),
                &filter,
                &query_str,
            );
            Ok(json!({ "mails": mails, "status": status(guard) }))
        })
        .await;
    }

    if method == "GET" && path.contains("/attachment") && !path.contains("/inline") {
        let (id, name) = parse_attachment_query(&path).ok_or("附件请求格式错误，需要 name 参数")?;
        return with_state_blocking(shared.clone(), move |guard| {
            let mail = get_mail_by_id(guard, &id).ok_or("邮件不存在")?;
            let account = account_for_mail(guard, &mail)?;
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
        })
        .await;
    }

    if method == "GET" && path.contains("/inline") {
        let (id, cid) = parse_inline_query(&path).ok_or("内嵌资源请求格式错误，需要 cid 参数")?;
        return with_state_blocking(shared.clone(), move |guard| {
            let mail = get_mail_by_id(guard, &id).ok_or("邮件不存在")?;
            let account = account_for_mail(guard, &mail)?;
            let (bytes, mime) = mail::fetch_mail_inline_bytes(&account, &mail, &cid)?;
            let size = bytes.len();
            use base64::Engine;
            let data_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
            Ok(json!({
                "ok": true,
                "mime": mime,
                "size": size,
                "dataBase64": data_base64,
            }))
        })
        .await;
    }

    if method == "GET" && path.starts_with("/mail/") && !path.contains('?') {
        let id = decode_mail_id(
            path.trim_start_matches("/mail/")
                .trim_end_matches('/'),
        );
        if id.contains("/attachment") || id.contains("/inline") {
            return Err(format!("未知 API: {method} {path}"));
        }
        return with_state_blocking(shared.clone(), move |guard| {
            let mail = get_mail_detail(guard, &id)?;
            Ok(json!({ "mail": mail }))
        })
        .await;
    }

    if method == "POST" && path == "/sync" {
        return with_state_blocking(shared.clone(), |guard| {
            let sync = sync_all(guard)?;
            Ok(json!({
                "ok": true,
                "status": status(guard),
                "count": sync["count"],
                "syncedAt": sync["syncedAt"],
                "folderStats": sync["folderStats"],
                "syncLimitPerFolder": sync["syncLimitPerFolder"],
                "truncated": sync["truncated"],
                "accountErrors": sync["accountErrors"],
            }))
        })
        .await;
    }

    if method == "POST" && path == "/account" {
        let payload = body.ok_or("缺少请求体")?;
        return with_state_blocking(shared.clone(), move |guard| save_account_from_json(&payload, guard))
            .await;
    }

    if method == "POST" && path == "/mail/send" {
        let b = body.ok_or("缺少请求体")?;
        let to = recipients_from_json(&b, "to");
        let cc = recipients_from_json(&b, "cc");
        let bcc = recipients_from_json(&b, "bcc");
        let subject = b["subject"].as_str().unwrap_or("").trim().to_string();
        let text = b["body"].as_str().unwrap_or("").trim().to_string();
        let attachments = attachments_from_json(&b);
        if parse_email_list(&to).is_empty() || subject.is_empty() || (text.is_empty() && attachments.is_empty())
        {
            return Err("请填写收件人、主题，以及正文或至少一个附件".into());
        }
        return with_state_blocking(shared.clone(), move |guard| {
            send_mail(guard, &to, &cc, &bcc, &subject, &text, &attachments)?;
            Ok(json!({ "ok": true, "status": status(guard) }))
        })
        .await;
    }

    if method == "POST" && path == "/mail/send-routes" {
        let b = body.ok_or("缺少请求体")?;
        let cc = parse_email_list(&recipients_from_json(&b, "cc"));
        let bcc = parse_email_list(&recipients_from_json(&b, "bcc"));
        let subject = b["subject"].as_str().unwrap_or("").trim().to_string();
        let text = b["body"].as_str().unwrap_or("").trim().to_string();
        let attachments = attachments_from_json(&b);
        let routes: Vec<MailRoute> = b["routes"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| {
                        let to = item["to"].as_str()?.trim().to_string();
                        let account_id = item["accountId"]
                            .as_str()
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        if to.is_empty() || !to.contains('@') {
                            return None;
                        }
                        Some(MailRoute { account_id, to })
                    })
                    .collect()
            })
            .unwrap_or_default();
        if routes.is_empty()
            || subject.is_empty()
            || (text.is_empty() && attachments.is_empty())
        {
            return Err("请配置连线、主题，以及正文或附件".into());
        }
        return with_state_blocking(shared.clone(), move |guard| {
            send_mail_routes(guard, &routes, &cc, &bcc, &subject, &text, &attachments)
        })
        .await;
    }

    if method == "POST" && path == "/mail/send-bulk" {
        let b = body.ok_or("缺少请求体")?;
        let to_raw = recipients_from_json(&b, "to");
        let cc_raw = recipients_from_json(&b, "cc");
        let bcc_raw = recipients_from_json(&b, "bcc");
        let to_list = parse_email_list(&to_raw);
        let cc = parse_email_list(&cc_raw);
        let bcc = parse_email_list(&bcc_raw);
        let subject = b["subject"].as_str().unwrap_or("").trim().to_string();
        let text = b["body"].as_str().unwrap_or("").trim().to_string();
        let mode = b["mode"]
            .as_str()
            .unwrap_or("each")
            .to_string();
        let attachments = attachments_from_json(&b);
        let account_ids: Vec<String> = b["accountIds"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .collect()
            })
            .unwrap_or_default();
        if to_list.is_empty() || subject.is_empty() || (text.is_empty() && attachments.is_empty()) {
            return Err("请填写收件人、主题，以及正文或至少一个附件".into());
        }
        return with_state_blocking(shared.clone(), move |guard| {
            send_mail_bulk(
                guard,
                &account_ids,
                &to_list,
                &cc,
                &bcc,
                &mode,
                &subject,
                &text,
                &attachments,
            )
        })
        .await;
    }

    if method == "GET" && path == "/accounts" {
        return with_state_blocking(shared.clone(), |guard| {
            Ok(json!({ "accounts": status(guard)["accounts"].clone() }))
        })
        .await;
    }

    if method == "POST" && path == "/accounts/switch" {
        let id = body
            .as_ref()
            .and_then(|b| b["id"].as_str())
            .ok_or("缺少账户 id")?
            .to_string();
        return with_state_blocking(shared.clone(), move |guard| switch_account_state(guard, &id))
            .await;
    }

    if method == "DELETE" && path.starts_with("/accounts/") {
        let id = decode_mail_id(path.trim_start_matches("/accounts/").trim_end_matches('/'));
        return with_state_blocking(shared.clone(), move |guard| remove_account_state(guard, &id))
            .await;
    }

    if method == "POST" && path.ends_with("/move") {
        let id = decode_mail_id(
            path.trim_start_matches("/mail/")
                .trim_end_matches("/move")
                .trim_end_matches('/'),
        );
        let target = body
            .as_ref()
            .and_then(|b| b["target"].as_str())
            .ok_or("缺少目标文件夹")?
            .to_string();
        return with_state_blocking(shared.clone(), move |guard| {
            move_mail(guard, &id, &target)?;
            Ok(json!({ "ok": true }))
        })
        .await;
    }

    if method == "DELETE" && path == "/account" {
        return with_state_blocking(shared.clone(), |guard| {
            clear_account_state(guard)?;
            Ok(json!({ "ok": true, "configured": false }))
        })
        .await;
    }

    if method == "DELETE" && path.starts_with("/mail/") && !path.contains("/attachment") {
        let id = decode_mail_id(path.trim_start_matches("/mail/").trim_end_matches('/'));
        return with_state_blocking(shared.clone(), move |guard| {
            purge_mail(guard, &id)?;
            Ok(json!({ "ok": true }))
        })
        .await;
    }

    if method == "PATCH" && path.starts_with("/mail/") {
        let id = decode_mail_id(path.trim_start_matches("/mail/").trim_end_matches('/'));
        let starred = body.as_ref().and_then(|b| b.get("starred")).and_then(|v| v.as_bool());
        let unread = body.as_ref().and_then(|b| b.get("unread")).and_then(|v| v.as_bool());
        return with_state_blocking(shared.clone(), move |guard| {
            patch_mail(guard, &id, starred, unread)?;
            Ok(json!({ "ok": true }))
        })
        .await;
    }

    let guard = shared.lock().map_err(|e| e.to_string())?;
    match (method.as_str(), path.as_str()) {
        ("GET", "/account/status") => Ok(status(&guard)),
        ("GET", "/health") => Ok(json!({ "ok": true })),
        _ => Err(format!("未知 API: {method} {path}")),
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
        .manage(std::sync::Arc::new(std::sync::Mutex::new(AppState::default())))
        .invoke_handler(tauri::generate_handler![
            api_request,
            app_version,
            linux_deb_variant,
            check_app_update,
            list_app_releases,
            get_staged_update_status,
            get_update_download_progress,
            start_app_update_download,
            download_app_update,
            apply_staged_update_now,
            discard_staged_update,
            save_mail_attachment,
            otp_ai_extract,
            open_external_url,
            open_oauth_url,
            oauth_prepare,
            oauth_complete,
            oauth_sign_in
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}