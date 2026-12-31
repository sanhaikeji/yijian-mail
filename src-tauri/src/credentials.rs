//! OS keyring for mailbox passwords and OAuth refresh tokens.
//! Linux talks to Secret Service (GNOME Keyring / KWallet). If the keyring is
//! missing or locked, callers keep the previous file copy so accounts are not lost.

use std::collections::HashMap;
use std::sync::Mutex;

const SERVICE: &str = "yijian-mail";

static MEMORY: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

fn memory_enabled() -> bool {
    std::env::var("YIJIAN_KEYRING_BACKEND").ok().as_deref() == Some("memory")
}

#[cfg(test)]
pub(crate) fn test_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

fn keyring_disabled() -> bool {
    std::env::var("YIJIAN_KEYRING").ok().as_deref() == Some("off")
}

fn slot(account_id: &str, field: &str) -> String {
    format!("{account_id}:{field}")
}

fn memory_map() -> std::sync::MutexGuard<'static, Option<HashMap<String, String>>> {
    let mut guard = MEMORY.lock().unwrap_or_else(|e| e.into_inner());
    if guard.is_none() {
        *guard = Some(HashMap::new());
    }
    guard
}

pub fn set_secret(account_id: &str, field: &str, secret: &str) -> bool {
    if account_id.is_empty() || secret.is_empty() || keyring_disabled() {
        return false;
    }
    if memory_enabled() {
        memory_map()
            .as_mut()
            .unwrap()
            .insert(slot(account_id, field), secret.to_string());
        return true;
    }
    let entry = match keyring::Entry::new(SERVICE, &slot(account_id, field)) {
        Ok(entry) => entry,
        Err(_) => return false,
    };
    if entry.set_password(secret).is_err() {
        return false;
    }
    matches!(entry.get_password(), Ok(saved) if saved == secret)
}

pub fn get_secret(account_id: &str, field: &str) -> Option<String> {
    if account_id.is_empty() || keyring_disabled() {
        return None;
    }
    if memory_enabled() {
        return memory_map()
            .as_ref()
            .and_then(|map| map.get(&slot(account_id, field)).cloned());
    }
    let entry = keyring::Entry::new(SERVICE, &slot(account_id, field)).ok()?;
    entry.get_password().ok().filter(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_backend_roundtrip() {
        let _guard = test_lock();
        std::env::set_var("YIJIAN_KEYRING_BACKEND", "memory");
        std::env::remove_var("YIJIAN_KEYRING");
        assert!(set_secret("acc-test", "password", "s3cret"));
        assert_eq!(get_secret("acc-test", "password").as_deref(), Some("s3cret"));
        delete_secret("acc-test", "password");
        assert_eq!(get_secret("acc-test", "password"), None);
    }
}

pub fn available() -> bool {
    if keyring_disabled() {
        return false;
    }
    if memory_enabled() {
        return true;
    }
    keyring::Entry::new(SERVICE, "probe").is_ok()
}

pub fn delete_secret(account_id: &str, field: &str) {
    if account_id.is_empty() {
        return;
    }
    if memory_enabled() {
        if let Some(map) = memory_map().as_mut() {
            map.remove(&slot(account_id, field));
        }
        return;
    }
    if keyring_disabled() {
        return;
    }
    if let Ok(entry) = keyring::Entry::new(SERVICE, &slot(account_id, field)) {
        let _ = entry.delete_credential();
    }
}
