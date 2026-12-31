use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::collections::HashSet;
use std::sync::Mutex;

static SECRET_MIGRATION_TRIED: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

fn secret_migration_already_tried(path: &PathBuf) -> bool {
    let mut guard = SECRET_MIGRATION_TRIED
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let tried = guard.get_or_insert_with(HashSet::new);
    !tried.insert(path.clone())
}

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
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub display_name: String,
    /// `password` 或 `oauth`（Google / Microsoft 浏览器登录）。
    #[serde(default)]
    pub auth_kind: String,
    #[serde(default)]
    pub refresh_token: String,
    /// `keyring` when password / refresh token live in the OS keyring.
    /// Electron writes `secretStore`; accept that name so the shared account file stays readable.
    #[serde(default, alias = "secretStore")]
    pub secret_store: String,
    pub imap: ServerConfig,
    pub smtp: ServerConfig,
}

fn config_dir() -> PathBuf {
    let base = std::env::var("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| dirs::home_dir().unwrap_or_default().join(".config"));
    base.join("yijian-mail")
}

pub fn config_path() -> PathBuf {
    config_dir().join("account.json")
}

fn accounts_store_path() -> PathBuf {
    config_dir().join("accounts.json")
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AccountEntry {
    pub id: String,
    #[serde(flatten)]
    pub account: Account,
}

#[derive(Debug, Serialize, Deserialize)]
struct AccountsStore {
    #[serde(default = "accounts_store_version")]
    version: u32,
    #[serde(rename = "activeId")]
    active_id: String,
    accounts: Vec<AccountEntry>,
}

fn accounts_store_version() -> u32 {
    2
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSummary {
    pub id: String,
    pub email: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub display_name: String,
    pub active: bool,
}

fn ensure_private_dir(dir: &PathBuf) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

fn write_private_json(path: &PathBuf, value: &impl Serialize) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        ensure_private_dir(&parent.to_path_buf())?;
    }
    let json = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    replace_private_file(&tmp, path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn backup_path(path: &PathBuf) -> PathBuf {
    path.with_extension("json.bak")
}

fn recover_private_json(path: &PathBuf) {
    if path.exists() {
        return;
    }
    let backup = backup_path(path);
    if backup.exists() {
        let _ = fs::rename(&backup, path);
    }
}

fn replace_private_file(tmp: &PathBuf, path: &PathBuf) -> Result<(), String> {
    #[cfg(unix)]
    {
        fs::rename(tmp, path).map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(unix))]
    {
        let backup = backup_path(path);
        if path.exists() {
            if backup.exists() {
                let _ = fs::remove_file(&backup);
            }
            fs::rename(path, &backup).map_err(|e| e.to_string())?;
        }
        match fs::rename(tmp, path) {
            Ok(()) => {
                let _ = fs::remove_file(&backup);
                Ok(())
            }
            Err(err) => {
                if backup.exists() {
                    let _ = fs::rename(&backup, path);
                }
                Err(err.to_string())
            }
        }
    }
}

fn stable_legacy_id(email: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(email.trim().to_lowercase().as_bytes());
    format!("acc-{}", hex_prefix(&digest))
}

fn hex_prefix(bytes: &[u8]) -> String {
    bytes.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

#[derive(Debug, Deserialize)]
struct LegacyAccountFile {
    #[serde(default)]
    id: String,
    #[serde(flatten)]
    account: Account,
}

#[derive(Serialize)]
struct LegacyAccountOut<'a> {
    id: &'a str,
    #[serde(flatten)]
    account: &'a Account,
}

fn new_account_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let n = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("acc-{n:x}")
}

fn migrate_legacy_account_store() -> AccountsStore {
    let legacy = config_path();
    if let Ok(raw) = fs::read_to_string(&legacy) {
        if let Ok(file) = parse_account_json::<LegacyAccountFile>(&raw) {
            let id = if file.id.is_empty() {
                stable_legacy_id(&file.account.email)
            } else {
                file.id
            };
            let mut account = file.account;
            hydrate_account(&id, &mut account);
            let store = AccountsStore {
                version: 2,
                active_id: id.clone(),
                accounts: vec![AccountEntry { id, account }],
            };
            // Persist immediately. A fresh id on every load made sync succeed
            // and the next body fetch fail with 「找不到该邮箱账户」.
            let _ = save_accounts_store(&store);
            if let Some(active) = active_entry(&store) {
                let _ = write_legacy_account_file(&store.active_id, &active.account);
            }
            return store;
        }
    }
    AccountsStore {
        version: 2,
        active_id: String::new(),
        accounts: Vec::new(),
    }
}

fn hydrate_account(account_id: &str, account: &mut Account) {
    if account.password.is_empty() && account.secret_store == "keyring" {
        if let Some(secret) = crate::credentials::get_secret(account_id, "password") {
            account.password = secret;
        }
    }
    if account.refresh_token.is_empty() && account.secret_store == "keyring" {
        if let Some(secret) = crate::credentials::get_secret(account_id, "refresh_token") {
            account.refresh_token = secret;
        }
    }
}

fn store_account_secrets(account_id: &str, account: &Account) -> bool {
    let mut stored_any = false;
    if !account.password.is_empty() {
        if !crate::credentials::set_secret(account_id, "password", &account.password) {
            return false;
        }
        stored_any = true;
    }
    if !account.refresh_token.is_empty() {
        if !crate::credentials::set_secret(account_id, "refresh_token", &account.refresh_token) {
            return false;
        }
        stored_any = true;
    }
    stored_any
}

fn disk_account(account_id: &str, account: &Account) -> Account {
    let mut disk = account.clone();
    if store_account_secrets(account_id, account) {
        disk.password.clear();
        disk.refresh_token.clear();
        disk.secret_store = "keyring".into();
    } else if account.secret_store == "keyring"
        && account.password.is_empty()
        && account.refresh_token.is_empty()
    {
        // Keyring is locked or unreadable. Keep the marker so a later unlock
        // can still recover the secret instead of rewriting an empty password.
        disk.password.clear();
        disk.refresh_token.clear();
        disk.secret_store = "keyring".into();
    } else {
        disk.secret_store.clear();
    }
    disk
}

fn hydrate_store(store: &mut AccountsStore) {
    for entry in &mut store.accounts {
        hydrate_account(&entry.id, &mut entry.account);
    }
}

fn disk_store(store: &AccountsStore) -> AccountsStore {
    AccountsStore {
        version: store.version,
        active_id: store.active_id.clone(),
        accounts: store
            .accounts
            .iter()
            .map(|entry| AccountEntry {
                id: entry.id.clone(),
                account: disk_account(&entry.id, &entry.account),
            })
            .collect(),
    }
}

fn needs_secret_migration(store: &AccountsStore) -> bool {
    store.accounts.iter().any(|entry| {
        entry.account.secret_store != "keyring"
            && (!entry.account.password.is_empty() || !entry.account.refresh_token.is_empty())
    })
}

fn accounts_store_unreadable() -> bool {
    let path = accounts_store_path();
    if !path.exists() {
        return false;
    }
    match fs::read_to_string(&path) {
        Ok(raw) => parse_account_json::<AccountsStore>(&raw).is_err(),
        Err(_) => true,
    }
}

fn ensure_accounts_store_readable() -> Result<(), String> {
    if accounts_store_unreadable() {
        return Err("账户文件无法读取，已停止操作以免覆盖已保存的邮箱。".into());
    }
    Ok(())
}

fn remove_private_json(path: &PathBuf) {
    let _ = fs::remove_file(path);
    let _ = fs::remove_file(backup_path(path));
    let _ = fs::remove_file(path.with_extension("json.tmp"));
}

fn private_json_leftover(path: &PathBuf) -> bool {
    path.exists() || backup_path(path).exists() || path.with_extension("json.tmp").exists()
}

fn dedupe_secret_markers(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Object(map) => {
            if map.contains_key("secret_store") && map.contains_key("secretStore") {
                map.remove("secretStore");
            } else if let Some(marker) = map.remove("secretStore") {
                map.insert("secret_store".into(), marker);
            }
            for child in map.values_mut() {
                dedupe_secret_markers(child);
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                dedupe_secret_markers(item);
            }
        }
        _ => {}
    }
}

fn parse_account_json<T: serde::de::DeserializeOwned>(raw: &str) -> Result<T, serde_json::Error> {
    let mut value: serde_json::Value = serde_json::from_str(raw)?;
    dedupe_secret_markers(&mut value);
    serde_json::from_value(value)
}

fn load_accounts_store_raw() -> AccountsStore {
    let path = accounts_store_path();
    recover_private_json(&path);
    recover_private_json(&config_path());
    if path.exists() {
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(mut store) = parse_account_json::<AccountsStore>(&raw) {
                if store.version == 0 {
                    store.version = 2;
                }
                hydrate_store(&mut store);
                if needs_secret_migration(&store)
                    && crate::credentials::available()
                    && !secret_migration_already_tried(&path)
                {
                    let _ = save_accounts_store(&store);
                    if let Some(active) = active_entry(&store) {
                        let _ = write_legacy_account_file(&store.active_id, &active.account);
                    }
                }
                return store;
            }
        }
        // The multi-account file is present but unreadable. Do not replace it
        // with the single legacy account.json entry.
        return AccountsStore {
            version: 2,
            active_id: String::new(),
            accounts: Vec::new(),
        };
    }
    migrate_legacy_account_store()
}

fn save_accounts_store(store: &AccountsStore) -> Result<(), String> {
    write_private_json(&accounts_store_path(), &disk_store(store))
}

fn active_entry(store: &AccountsStore) -> Option<&AccountEntry> {
    store
        .accounts
        .iter()
        .find(|e| e.id == store.active_id)
        .or_else(|| store.accounts.first())
}

pub fn load_account() -> Option<Account> {
    let store = load_accounts_store_raw();
    active_entry(&store).map(|e| e.account.clone())
}

pub fn list_account_summaries() -> Vec<AccountSummary> {
    let store = load_accounts_store_raw();
    let active = active_entry(&store).map(|e| e.id.as_str()).unwrap_or("");
    store
        .accounts
        .iter()
        .map(|e| AccountSummary {
            id: e.id.clone(),
            email: e.account.email.clone(),
            display_name: e.account.display_name.clone(),
            active: e.id == active,
        })
        .collect()
}

pub fn active_account_id() -> Option<String> {
    let store = load_accounts_store_raw();
    active_entry(&store).map(|e| e.id.clone())
}

pub fn list_all_account_entries() -> Vec<(String, Account)> {
    let store = load_accounts_store_raw();
    store
        .accounts
        .iter()
        .map(|e| (e.id.clone(), e.account.clone()))
        .collect()
}

pub fn account_by_id(id: &str) -> Result<Account, String> {
    let store = load_accounts_store_raw();
    store
        .accounts
        .iter()
        .find(|e| e.id == id)
        .map(|e| e.account.clone())
        .ok_or_else(|| "找不到该邮箱账户".into())
}

pub fn upsert_account(account: Account) -> Result<String, String> {
    ensure_accounts_store_readable()?;
    let mut store = load_accounts_store_raw();
    let email_key = account.email.trim().to_lowercase();
    if let Some(existing) = store
        .accounts
        .iter_mut()
        .find(|e| e.account.email.eq_ignore_ascii_case(&email_key))
    {
        existing.account = account.clone();
        let id = existing.id.clone();
        store.active_id = id.clone();
        save_accounts_store(&store)?;
        let _ = sync_legacy_account_file(&account);
        return Ok(id);
    }
    let id = new_account_id();
    store.accounts.push(AccountEntry {
        id: id.clone(),
        account: account.clone(),
    });
    store.active_id = id.clone();
    save_accounts_store(&store)?;
    let _ = sync_legacy_account_file(&account);
    Ok(id)
}

fn write_legacy_account_file(id: &str, account: &Account) -> Result<(), String> {
    let disk = disk_account(id, account);
    let payload = LegacyAccountOut { id, account: &disk };
    write_private_json(&config_path(), &payload)
}

fn sync_legacy_account_file(account: &Account) -> Result<(), String> {
    let id = active_account_id().unwrap_or_else(|| "legacy".into());
    write_legacy_account_file(&id, account)
}

pub fn switch_active_account(id: &str) -> Result<Account, String> {
    ensure_accounts_store_readable()?;
    let mut store = load_accounts_store_raw();
    let entry = store
        .accounts
        .iter()
        .find(|e| e.id == id)
        .ok_or("找不到该邮箱账户")?;
    store.active_id = entry.id.clone();
    let account = entry.account.clone();
    save_accounts_store(&store)?;
    sync_legacy_account_file(&account)?;
    Ok(account)
}

pub fn remove_account(id: &str) -> Result<(), String> {
    ensure_accounts_store_readable()?;
    let mut store = load_accounts_store_raw();
    let before = store.accounts.len();
    store.accounts.retain(|e| e.id != id);
    if store.accounts.len() == before {
        return Err("找不到该邮箱账户".into());
    }
    if store.active_id == id {
        store.active_id = store
            .accounts
            .first()
            .map(|e| e.id.clone())
            .unwrap_or_default();
    }
    save_accounts_store(&store)?;
    let leftover = if let Some(active) = active_entry(&store) {
        write_legacy_account_file(&active.id, &active.account)?;
        false
    } else {
        remove_private_json(&config_path());
        private_json_leftover(&config_path())
    };
    crate::credentials::delete_secret(id, "password");
    crate::credentials::delete_secret(id, "refresh_token");
    if leftover {
        return Err("无法删除已保存的账户文件".into());
    }
    Ok(())
}

fn legacy_account_id() -> Option<String> {
    let raw = fs::read_to_string(config_path()).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    value
        .get("id")
        .and_then(|id| id.as_str())
        .filter(|id| !id.is_empty())
        .map(|id| id.to_string())
}

pub fn clear_account() -> Result<(), String> {
    let mut ids: Vec<String> = list_all_account_entries()
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    if ids.is_empty() {
        if let Some(id) = legacy_account_id() {
            ids.push(id);
        }
    }
    remove_private_json(&accounts_store_path());
    remove_private_json(&config_path());
    if private_json_leftover(&accounts_store_path()) || private_json_leftover(&config_path()) {
        return Err("无法删除已保存的账户文件".into());
    }
    for id in ids {
        crate::credentials::delete_secret(&id, "password");
        crate::credentials::delete_secret(&id, "refresh_token");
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn sample_account(password: &str) -> Account {
        Account {
            preset: "custom".into(),
            email: "desk@example.com".into(),
            password: password.into(),
            display_name: "桌面".into(),
            auth_kind: String::new(),
            refresh_token: String::new(),
            secret_store: String::new(),
            imap: ServerConfig {
                host: "imap.example.com".into(),
                port: 993,
                secure: true,
            },
            smtp: ServerConfig {
                host: "smtp.example.com".into(),
                port: 465,
                secure: true,
            },
        }
    }

    fn isolate() -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("yijian-config-{nanos}"));
        let _ = fs::create_dir_all(&dir);
        std::env::set_var("XDG_CONFIG_HOME", &dir);
        std::env::set_var("YIJIAN_KEYRING_BACKEND", "memory");
        std::env::remove_var("YIJIAN_KEYRING");
        dir
    }

    #[test]
    fn legacy_recovery_keeps_keyring_secret() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        let id = upsert_account(sample_account("legacy-secret")).unwrap();
        let _ = fs::remove_file(accounts_store_path());
        let loaded = load_account().expect("legacy account");
        assert_eq!(loaded.password, "legacy-secret");
        let raw = fs::read_to_string(config_path()).unwrap();
        assert!(raw.contains(&id));
        assert!(!raw.contains("legacy-secret"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn locked_keyring_does_not_erase_marker() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        let id = upsert_account(sample_account("keep-secret")).unwrap();
        std::env::set_var("YIJIAN_KEYRING", "off");
        let loaded = load_account().expect("account still listed");
        assert!(loaded.password.is_empty());
        switch_active_account(&id).unwrap();
        let raw = fs::read_to_string(accounts_store_path()).unwrap();
        assert!(raw.contains("keyring"));
        assert!(!raw.contains("keep-secret"));
        std::env::remove_var("YIJIAN_KEYRING");
        let restored = load_account().expect("account");
        assert_eq!(restored.password, "keep-secret");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn migration_scrubs_legacy_plaintext() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        ensure_private_dir(&config_dir()).unwrap();
        let account = sample_account("plain-secret");
        write_private_json(
            &accounts_store_path(),
            &AccountsStore {
                version: 2,
                active_id: "acc-plain".into(),
                accounts: vec![AccountEntry {
                    id: "acc-plain".into(),
                    account: account.clone(),
                }],
            },
        )
        .unwrap();
        write_private_json(&config_path(), &account).unwrap();
        let loaded = load_account().expect("migrated");
        assert_eq!(loaded.password, "plain-secret");
        let legacy = fs::read_to_string(config_path()).unwrap();
        let store = fs::read_to_string(accounts_store_path()).unwrap();
        assert!(!legacy.contains("plain-secret"));
        assert!(!store.contains("plain-secret"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn unavailable_keyring_does_not_rewrite_every_load() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        std::env::set_var("YIJIAN_KEYRING", "off");
        upsert_account(sample_account("file-secret")).unwrap();
        let before = fs::metadata(accounts_store_path()).unwrap().modified().unwrap();
        let _ = load_account();
        let _ = list_account_summaries();
        let after = fs::metadata(accounts_store_path()).unwrap().modified().unwrap();
        assert_eq!(before, after);
        let raw = fs::read_to_string(accounts_store_path()).unwrap();
        assert!(raw.contains("file-secret"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn electron_secret_store_marker_is_readable() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        ensure_private_dir(&config_dir()).unwrap();
        crate::credentials::set_secret("acc-electron", "password", "from-electron");
        fs::write(
            config_path(),
            r#"{
              "id": "acc-electron",
              "preset": "custom",
              "email": "desk@example.com",
              "secretStore": "keyring",
              "secret_store": "keyring",
              "imap": { "host": "imap.example.com", "port": 993, "secure": true },
              "smtp": { "host": "smtp.example.com", "port": 465, "secure": true }
            }"#,
        )
        .unwrap();
        let loaded = load_account().expect("shared account");
        assert_eq!(loaded.password, "from-electron");
        fs::write(accounts_store_path(), "{not-json").unwrap();
        assert_eq!(legacy_account_id().as_deref(), Some("acc-electron"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rewrite_keeps_existing_account_file() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        upsert_account(sample_account("rewrite-secret")).unwrap();
        upsert_account(sample_account("rewrite-secret-2")).unwrap();
        assert!(accounts_store_path().exists());
        assert!(config_path().exists());
        let raw = fs::read_to_string(accounts_store_path()).unwrap();
        assert!(raw.contains("keyring"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn missing_legacy_id_stays_stable() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        ensure_private_dir(&config_dir()).unwrap();
        std::env::set_var("YIJIAN_KEYRING", "off");
        write_private_json(&config_path(), &sample_account("legacy-pass")).unwrap();
        let first = active_account_id().expect("first id");
        let _ = fs::remove_file(accounts_store_path());
        let second = active_account_id().expect("second id");
        assert_eq!(first, second);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn corrupt_store_is_not_replaced_by_legacy_account() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        ensure_private_dir(&config_dir()).unwrap();
        write_private_json(&config_path(), &sample_account("legacy-pass")).unwrap();
        fs::write(accounts_store_path(), "{not-json").unwrap();
        assert!(load_account().is_none());
        assert_eq!(fs::read_to_string(accounts_store_path()).unwrap(), "{not-json");
        assert!(upsert_account(sample_account("new-pass")).is_err());
        assert_eq!(fs::read_to_string(accounts_store_path()).unwrap(), "{not-json");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn clear_account_removes_backup_files() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        upsert_account(sample_account("backup-secret")).unwrap();
        fs::write(backup_path(&accounts_store_path()), "{\"stale\":true}").unwrap();
        fs::write(backup_path(&config_path()), "{\"stale\":true}").unwrap();
        clear_account().unwrap();
        assert!(!accounts_store_path().exists());
        assert!(!config_path().exists());
        assert!(!backup_path(&accounts_store_path()).exists());
        assert!(!backup_path(&config_path()).exists());
        assert!(load_account().is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn remove_account_deletes_secret_after_save() {
        let _guard = crate::credentials::test_lock();
        let dir = isolate();
        let id = upsert_account(sample_account("gone-secret")).unwrap();
        remove_account(&id).unwrap();
        assert!(crate::credentials::get_secret(&id, "password").is_none());
        assert!(load_account().is_none());
        let _ = fs::remove_dir_all(dir);
    }
}