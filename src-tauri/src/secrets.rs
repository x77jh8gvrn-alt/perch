//! BYOK API keys and X publishing credentials live in the OS credential store (macOS Keychain).
//! They are never written to SQLite, files, or browser storage.

const SERVICE: &str = "com.perch.app";
const PROVIDERS: &[&str] = &["xai", "openai", "anthropic", "ollama"];
/// The user's own X API credentials for optional direct publishing.
pub const X_SECRETS: &[&str] = &["x_api_key", "x_api_secret", "x_access_token", "x_access_secret", "x_bearer"];

/// Keychain account name. Only known names are accepted.
fn account(provider: &str) -> Result<String, String> {
    if PROVIDERS.contains(&provider) {
        Ok(format!("ai:{provider}"))
    } else if X_SECRETS.contains(&provider) {
        Ok(provider.replacen("x_", "x:", 1))
    } else {
        Err(format!("unknown provider: {provider}"))
    }
}

fn entry(provider: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, &account(provider)?).map_err(|e| e.to_string())
}

pub fn set(provider: &str, value: &str) -> Result<(), String> {
    let value = value.trim();
    if value.is_empty() {
        return Err("empty key".into());
    }
    entry(provider)?.set_password(value).map_err(|e| e.to_string())
}

pub fn get(provider: &str) -> Result<Option<String>, String> {
    match entry(provider)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub fn delete(provider: &str) -> Result<(), String> {
    match entry(provider)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn exists(provider: &str) -> Result<bool, String> {
    Ok(get(provider)?.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unknown_providers() {
        assert_eq!(account("xai").unwrap(), "ai:xai");
        assert_eq!(account("x_api_key").unwrap(), "x:api_key");
        assert!(account("../../etc").is_err());
        assert!(account("x_other").is_err());
    }
}
