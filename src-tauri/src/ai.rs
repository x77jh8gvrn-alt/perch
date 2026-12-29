use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Deserialize)]
pub struct GenerateRequest {
    pub provider: String,
    pub model: Option<String>,
    pub system: String,
    pub prompt: String,
    /// Only used for local Ollama; defaults to http://localhost:11434.
    pub base_url: Option<String>,
    /// Longer analysis across many posts, used by "Scan my profile".
    #[serde(default)]
    pub deep_analysis: bool,
}

#[derive(Debug, Serialize)]
pub struct GenerateResponse {
    pub provider: String,
    pub model: String,
    pub text: String,
}

pub fn default_model(provider: &str) -> &'static str {
    match provider {
        "xai" => "grok-3-mini",
        "openai" => "gpt-4o-mini",
        "anthropic" => "claude-3-5-haiku-latest",
        "ollama" => "llama3.2",
        _ => "",
    }
}

fn client(deep: bool) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(if deep { 240 } else { 90 }))
        .build()
        .map_err(|e| e.to_string())
}

async fn error_text(resp: reqwest::Response) -> String {
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    let short: String = body.chars().take(300).collect();
    format!("provider returned {status}: {short}")
}

async fn openai_compatible(url: &str, key: Option<&str>, model: &str, req: &GenerateRequest) -> Result<String, String> {
    let mut builder = client(req.deep_analysis)?.post(url).json(&json!({
        "model": model,
        "messages": [
            { "role": "system", "content": req.system },
            { "role": "user", "content": req.prompt }
        ],
        "temperature": 0.8
    }));
    if let Some(k) = key {
        builder = builder.bearer_auth(k);
    }
    let resp = builder.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(error_text(resp).await);
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    if req.deep_analysis && v["choices"][0]["finish_reason"].as_str() == Some("length") {
        return Err("The AI answer was cut off. Try the scan again.".into());
    }
    v["choices"][0]["message"]["content"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| "unexpected response shape from provider".to_string())
}

async fn anthropic(key: &str, model: &str, req: &GenerateRequest) -> Result<String, String> {
    let resp = client(req.deep_analysis)?
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .json(&json!({
            "model": model,
            "max_tokens": if req.deep_analysis { 4096 } else { 1500 },
            "system": req.system,
            "messages": [{ "role": "user", "content": req.prompt }]
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(error_text(resp).await);
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    if req.deep_analysis && v["stop_reason"].as_str() == Some("max_tokens") {
        return Err("The AI answer was cut off. Try the scan again.".into());
    }
    v["content"][0]["text"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| "unexpected response shape from Anthropic".to_string())
}

async fn ollama(base: &str, model: &str, req: &GenerateRequest) -> Result<String, String> {
    let url = format!("{}/api/chat", base.trim_end_matches('/'));
    let mut body = json!({
            "model": model,
            "stream": false,
            "messages": [
                { "role": "system", "content": req.system },
                { "role": "user", "content": req.prompt }
            ]
        });
    if req.deep_analysis {
        // Ollama otherwise silently drops the beginning of prompts longer than its default context.
        body["options"] = json!({ "num_ctx": 32768, "num_predict": 4096 });
    }
    let resp = client(req.deep_analysis)?
        .post(url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("could not reach Ollama: {e}"))?;
    if !resp.status().is_success() {
        return Err(error_text(resp).await);
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    if req.deep_analysis && v["done_reason"].as_str() == Some("length") {
        return Err("The AI answer was cut off. Try the scan again.".into());
    }
    v["message"]["content"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| "unexpected response shape from Ollama".to_string())
}

/// Calls the selected provider. API keys are read from the Keychain by the caller
/// and never leave the Rust process except as the provider's auth header.
pub async fn generate(req: GenerateRequest, key: Option<String>) -> Result<GenerateResponse, String> {
    let model = req
        .model
        .clone()
        .filter(|m| !m.trim().is_empty())
        .unwrap_or_else(|| default_model(&req.provider).to_string());

    let needs_key = matches!(req.provider.as_str(), "xai" | "openai" | "anthropic");
    if needs_key && key.as_deref().map(|k| k.is_empty()).unwrap_or(true) {
        return Err(format!("no API key saved for {}. Add one in Settings.", req.provider));
    }

    let text = match req.provider.as_str() {
        "xai" => openai_compatible("https://api.x.ai/v1/chat/completions", key.as_deref(), &model, &req).await?,
        "openai" => openai_compatible("https://api.openai.com/v1/chat/completions", key.as_deref(), &model, &req).await?,
        "anthropic" => anthropic(key.as_deref().unwrap_or(""), &model, &req).await?,
        "ollama" => {
            let base = req.base_url.clone().unwrap_or_else(|| "http://localhost:11434".into());
            ollama(&base, &model, &req).await?
        }
        other => return Err(format!("unknown provider: {other}")),
    };

    Ok(GenerateResponse { provider: req.provider.clone(), model, text })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_models_exist_for_every_provider() {
        for p in ["xai", "openai", "anthropic", "ollama"] {
            assert!(!default_model(p).is_empty());
        }
    }

    #[tokio::test]
    async fn missing_key_is_reported_before_any_network_call() {
        let req = GenerateRequest { provider: "openai".into(), model: None, system: "s".into(), prompt: "p".into(), base_url: None, deep_analysis: false };
        let err = generate(req, None).await.unwrap_err();
        assert!(err.contains("no API key"));
    }
}
