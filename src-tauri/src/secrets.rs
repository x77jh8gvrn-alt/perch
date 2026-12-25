//! BYOK API keys live in the OS credential store (macOS Keychain).
//! They are never written to SQLite, files, or browser storage.

const SERVICE: &str = "com.perch.app";
const PROVIDERS: &[&str] = &["xai", "openai", "anthropic", "ollama"];

fn check_provider(provider: &str) -> Result<(), String> {
    if PROVIDERS.contains(&provider) {
        Ok(())
    } else {
        Err(format!("unknown provider: {provider}"))
    }
}

fn entry(provider: &str) -> Result<keyring::Entry, String> {
    check_provider(provider)?;
    keyring::Entry::new(SERVICE, &format!("ai:{provider}")).map_err(|e| e.to_string())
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
        assert!(check_provider("xai").is_ok());
        assert!(check_provider("../../etc").is_err());
    }
}
