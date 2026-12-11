use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ServerConfig {
    pub host: String,
    pub port: u16,
    #[serde(default = "default_true")]
    pub secure: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Account {
    pub preset: String,
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub display_name: String,
    pub imap: ServerConfig,
    pub smtp: ServerConfig,
}

pub fn config_path() -> PathBuf {
    let base = std::env::var("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| dirs::home_dir().unwrap_or_default().join(".config"));
    base.join("yijian-mail").join("account.json")
}

pub fn load_account() -> Option<Account> {
    let path = config_path();
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_account(account: &Account) -> Result<(), String> {
    let path = config_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
        }
    }
    let json = serde_json::to_string_pretty(account).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

pub fn clear_account() -> Result<(), String> {
    let path = config_path();
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn preset_servers(preset: &str) -> (ServerConfig, ServerConfig) {
    match preset {
        "qq" => (
            ServerConfig {
                host: "imap.qq.com".into(),
                port: 993,
                secure: true,
            },
            ServerConfig {
                host: "smtp.qq.com".into(),
                port: 465,
                secure: true,
            },
        ),
        "netease163" => (
            ServerConfig {
                host: "imap.163.com".into(),
                port: 993,
                secure: true,
            },
            ServerConfig {
                host: "smtp.163.com".into(),
                port: 465,
                secure: true,
            },
        ),
        "gmail" => (
            ServerConfig {
                host: "imap.gmail.com".into(),
                port: 993,
                secure: true,
            },
            ServerConfig {
                host: "smtp.gmail.com".into(),
                port: 465,
                secure: true,
            },
        ),
        "outlook" => (
            ServerConfig {
                host: "outlook.office365.com".into(),
                port: 993,
                secure: true,
            },
            ServerConfig {
                host: "smtp.office365.com".into(),
                port: 587,
                secure: false,
            },
        ),
        _ => (
            ServerConfig {
                host: String::new(),
                port: 993,
                secure: true,
            },
            ServerConfig {
                host: String::new(),
                port: 465,
                secure: true,
            },
        ),
    }
}