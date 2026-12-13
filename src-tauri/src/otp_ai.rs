use serde_json::{json, Value};
use std::time::Duration;

fn is_allowed_api_base(url: &str) -> bool {
    let u = url.trim().trim_end_matches('/');
    u.starts_with("https://") && !u.contains('\n') && u.len() < 256
}

fn trim_snippet(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

fn parse_codes_from_content(content: &str) -> Vec<String> {
    let trimmed = content.trim();
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        if let Some(arr) = v.get("codes").and_then(|c| c.as_array()) {
            return arr
                .iter()
                .filter_map(|x| x.as_str().map(str::trim).filter(|s| !s.is_empty()))
                .map(|s| s.to_string())
                .take(5)
                .collect();
        }
    }
    let mut codes = Vec::new();
    if let Some(start) = trimmed.find('{') {
        if let Some(end) = trimmed.rfind('}') {
            if end > start {
                let slice = &trimmed[start..=end];
                if let Ok(v) = serde_json::from_str::<Value>(slice) {
                    if let Some(arr) = v.get("codes").and_then(|c| c.as_array()) {
                        return arr
                            .iter()
                            .filter_map(|x| x.as_str().map(str::trim).filter(|s| !s.is_empty()))
                            .map(|s| s.to_string())
                            .take(5)
                            .collect();
                    }
                }
            }
        }
    }
    let re_like = trimmed
        .lines()
        .flat_map(|line| line.split([',', '，', ';']))
        .map(str::trim)
        .filter(|s| s.len() >= 4 && s.len() <= 16 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .take(3);
    for s in re_like {
        codes.push(s.to_string());
    }
    codes
}

pub fn extract_otp_via_chat_api(
    subject: &str,
    body_snippet: &str,
    api_base: &str,
    api_key: &str,
    model: &str,
) -> Result<Vec<String>, String> {
    let api_base = api_base.trim().trim_end_matches('/');
    if !is_allowed_api_base(api_base) {
        return Err("API 地址须为 https:// 开头".into());
    }
    let api_key = api_key.trim();
    if api_key.is_empty() {
        return Err("请填写 API Key".into());
    }
    let model = if model.trim().is_empty() {
        "gpt-4o-mini"
    } else {
        model.trim()
    };

    let user_body = trim_snippet(body_snippet, 6000);
    let user_msg = format!(
        "邮件主题：{}\n\n正文摘要：\n{}\n\n只提取验证码/动态码/OTP（最多 3 个）。回复必须是单行 JSON：{{\"codes\":[\"...\"]}}，不要其它文字。",
        trim_snippet(subject, 500),
        user_body
    );

    let payload = json!({
        "model": model,
        "temperature": 0.0,
        "messages": [
            {
                "role": "system",
                "content": "You extract verification codes from email text. Output JSON only."
            },
            { "role": "user", "content": user_msg }
        ],
        "response_format": { "type": "json_object" }
    });

    let url = format!("{api_base}/chat/completions");
    let response = ureq::post(&url)
        .timeout(Duration::from_secs(45))
        .set("Authorization", &format!("Bearer {api_key}"))
        .set("Content-Type", "application/json")
        .send_json(payload)
        .map_err(|e| format!("AI 请求失败: {e}"))?;

    let status = response.status();
    if !(200..300).contains(&status) {
        let text = response.into_string().unwrap_or_default();
        return Err(if text.is_empty() {
            format!("AI 服务返回 HTTP {status}")
        } else {
            format!("AI 服务错误: {}", text.chars().take(240).collect::<String>())
        });
    }

    let body: Value = response.into_json().map_err(|e| format!("解析响应失败: {e}"))?;
    let content = body
        .pointer("/choices/0/message/content")
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string();
    let codes = parse_codes_from_content(&content);
    if codes.is_empty() {
        return Err("AI 未识别到验证码".into());
    }
    Ok(codes)
}