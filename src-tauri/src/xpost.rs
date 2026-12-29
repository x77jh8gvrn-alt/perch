//! Optional direct publishing to X with the user's own API credentials.
//!
//! Off by default. Nothing here runs unless the user switches it on in Settings and
//! confirms a post. Credentials are read from the Keychain by the caller and only leave
//! the process as the Authorization header of the request to api.x.com.

use base64::Engine;
use hmac::{Hmac, Mac};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha1::Sha1;

pub const TWEETS_URL: &str = "https://api.x.com/2/tweets";
const ENABLED_KEY: &str = "x_direct_publishing";

/// Whether the user switched direct publishing on. Anything but a stored "1" means off.
pub fn enabled(conn: &Connection) -> Result<bool, String> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM app_settings WHERE key = ?1", [ENABLED_KEY], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(raw.as_deref() == Some("1"))
}

pub fn set_enabled(conn: &Connection, on: bool) -> Result<(), String> {
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        [ENABLED_KEY, if on { "1" } else { "0" }, &chrono::Utc::now().to_rfc3339()],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

#[derive(Clone)]
pub struct OAuth1 {
    pub api_key: String,
    pub api_secret: String,
    pub access_token: String,
    pub access_secret: String,
}

#[derive(Clone)]
pub enum Auth {
    OAuth1(OAuth1),
    /// OAuth 2.0 user access token with tweet.write. App-only bearer tokens cannot post.
    Bearer(String),
}

/// OAuth 1.0a needs all four values. The OAuth 2.0 token is used only when they are not all there.
pub fn pick_auth(get: impl Fn(&str) -> Result<Option<String>, String>) -> Result<Option<Auth>, String> {
    let read = |name: &str| get(name).map(|v| v.filter(|s| !s.trim().is_empty()));
    if let (Some(api_key), Some(api_secret), Some(access_token), Some(access_secret)) =
        (read("x_api_key")?, read("x_api_secret")?, read("x_access_token")?, read("x_access_secret")?)
    {
        return Ok(Some(Auth::OAuth1(OAuth1 { api_key, api_secret, access_token, access_secret })));
    }
    Ok(read("x_bearer")?.map(Auth::Bearer))
}

#[derive(Debug, Default, Deserialize)]
pub struct PostInput {
    pub text: String,
    pub reply_to_tweet_id: Option<String>,
    pub quote_tweet_id: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Posted {
    pub id: String,
}

fn tweet_id(value: &Option<String>, what: &str) -> Result<Option<String>, String> {
    match value.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(v) if v.len() <= 19 && v.bytes().all(|b| b.is_ascii_digit()) => Ok(Some(v.to_string())),
        Some(_) => Err(format!("{what} is not a valid X post id")),
    }
}

/// JSON body for POST /2/tweets.
pub fn build_body(input: &PostInput) -> Result<Value, String> {
    let text = input.text.trim();
    if text.is_empty() {
        return Err("the post is empty".into());
    }
    let mut body = json!({ "text": text });
    if let Some(id) = tweet_id(&input.reply_to_tweet_id, "the reply target")? {
        body["reply"] = json!({ "in_reply_to_tweet_id": id });
    }
    if let Some(id) = tweet_id(&input.quote_tweet_id, "the quoted post")? {
        body["quote_tweet_id"] = json!(id);
    }
    Ok(body)
}

/// RFC 3986 percent-encoding, as OAuth 1.0a requires.
pub fn percent_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// HMAC-SHA1 signature over the method, URL and sorted parameters.
pub fn oauth1_signature(method: &str, url: &str, params: &[(&str, &str)], consumer_secret: &str, token_secret: &str) -> String {
    let mut pairs: Vec<(String, String)> = params.iter().map(|(k, v)| (percent_encode(k), percent_encode(v))).collect();
    pairs.sort();
    let joined = pairs.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");
    let base = format!("{}&{}&{}", method.to_uppercase(), percent_encode(url), percent_encode(&joined));
    let key = format!("{}&{}", percent_encode(consumer_secret), percent_encode(token_secret));
    let mut mac = Hmac::<Sha1>::new_from_slice(key.as_bytes()).expect("HMAC accepts keys of any length");
    mac.update(base.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes())
}

/// Authorization header. The JSON body is not part of an OAuth 1.0a signature, so only oauth_* values are signed.
pub fn oauth1_header(method: &str, url: &str, c: &OAuth1, nonce: &str, timestamp: &str) -> String {
    let mut params = vec![
        ("oauth_consumer_key", c.api_key.as_str()),
        ("oauth_nonce", nonce),
        ("oauth_signature_method", "HMAC-SHA1"),
        ("oauth_timestamp", timestamp),
        ("oauth_token", c.access_token.as_str()),
        ("oauth_version", "1.0"),
    ];
    let signature = oauth1_signature(method, url, &params, &c.api_secret, &c.access_secret);
    params.push(("oauth_signature", &signature));
    params.sort();
    let fields = params.iter().map(|(k, v)| format!("{}=\"{}\"", percent_encode(k), percent_encode(v))).collect::<Vec<_>>();
    format!("OAuth {}", fields.join(", "))
}

pub fn authorization(auth: &Auth) -> String {
    match auth {
        Auth::Bearer(token) => format!("Bearer {}", token.trim()),
        Auth::OAuth1(c) => oauth1_header("POST", TWEETS_URL, c, &uuid::Uuid::new_v4().simple().to_string(), &chrono::Utc::now().timestamp().to_string()),
    }
}

/// Reads X's answer. The id is what Notegami records on the published post.
pub fn parse_response(status: u16, body: &str) -> Result<Posted, String> {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    if (200..300).contains(&status) {
        return match v["data"]["id"].as_str() {
            Some(id) => Ok(Posted { id: id.to_string() }),
            None => Err("X accepted the request but sent no post id. Check your profile before you try again.".into()),
        };
    }
    let detail = v["detail"].as_str().or(v["errors"][0]["message"].as_str()).or(v["title"].as_str()).unwrap_or("").trim();
    let hint = match status {
        401 => "X rejected the credentials. Check them in Settings. OAuth 2.0 user tokens expire after about 2 hours.",
        402 => "Your X API account has no credits left.",
        403 => "X refused the post. Check that the app has Read and Write permission, that the access token was made after you turned that on, and that the text is not a duplicate or over your account's length limit.",
        429 => "X rate limit reached. Try again later.",
        500.. => "X had a server error, so the post may or may not be live. Check your profile before you try again.",
        _ => "X did not accept the post.",
    };
    Err(if detail.is_empty() { format!("{hint} (HTTP {status})") } else { format!("{hint} (HTTP {status}: {detail})") })
}

/// Sends one post. Never retries, because a retry after a lost answer could post twice.
pub async fn send(auth: &Auth, input: &PostInput) -> Result<Posted, String> {
    let body = build_body(input)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let sent = client.post(TWEETS_URL).header("Authorization", authorization(auth)).json(&body).send().await;
    let unsure = "No answer from X, so the post may or may not be live. Check your profile before you try again.";
    let resp = sent.map_err(|e| if e.is_connect() { "Could not reach X. Nothing was posted.".to_string() } else { unsure.to_string() })?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|_| unsure.to_string())?;
    parse_response(status, &text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn creds() -> OAuth1 {
        OAuth1 {
            api_key: "xvz1evFS4wEEPTGEFPHBog".into(),
            api_secret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw".into(),
            access_token: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb".into(),
            access_secret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE".into(),
        }
    }

    /// The worked example in X's "Creating a signature" guide.
    #[test]
    fn oauth1_signature_matches_the_documented_example() {
        let c = creds();
        let sig = oauth1_signature(
            "post",
            "https://api.twitter.com/1.1/statuses/update.json",
            &[
                ("status", "Hello Ladies + Gentlemen, a signed OAuth request!"),
                ("include_entities", "true"),
                ("oauth_consumer_key", &c.api_key),
                ("oauth_nonce", "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg"),
                ("oauth_signature_method", "HMAC-SHA1"),
                ("oauth_timestamp", "1318622958"),
                ("oauth_token", &c.access_token),
                ("oauth_version", "1.0"),
            ],
            &c.api_secret,
            &c.access_secret,
        );
        assert_eq!(sig, "hCtSmYh+iHYCEqBWrE7C7hYmtUk=");
    }

    #[test]
    fn oauth1_header_signs_the_v2_endpoint_and_never_contains_secrets() {
        let h = oauth1_header("POST", TWEETS_URL, &creds(), "abc123", "1767225600");
        assert!(h.starts_with("OAuth oauth_consumer_key=\"xvz1evFS4wEEPTGEFPHBog\", oauth_nonce=\"abc123\", oauth_signature=\""));
        assert!(h.contains("oauth_signature_method=\"HMAC-SHA1\", oauth_timestamp=\"1767225600\", oauth_token=\"370773112-"));
        assert!(!h.contains("kAcSOqF21Fu85") && !h.contains("LswwdoUaIvS8"));
        // Same input, same signature; a new nonce changes it.
        assert_eq!(h, oauth1_header("POST", TWEETS_URL, &creds(), "abc123", "1767225600"));
        assert_ne!(h, oauth1_header("POST", TWEETS_URL, &creds(), "abc124", "1767225600"));
        assert_eq!(authorization(&Auth::Bearer(" tok ".into())), "Bearer tok");
    }

    #[test]
    fn percent_encoding_follows_rfc3986() {
        assert_eq!(percent_encode("Ladies + Gentlemen"), "Ladies%20%2B%20Gentlemen");
        assert_eq!(percent_encode("An encoded string!"), "An%20encoded%20string%21");
        assert_eq!(percent_encode("☃-._~"), "%E2%98%83-._~");
    }

    #[test]
    fn body_carries_reply_and_quote_targets_only_when_given() {
        let plain = PostInput { text: "  Hello\n\nworld ".into(), ..Default::default() };
        assert_eq!(build_body(&plain).unwrap(), json!({ "text": "Hello\n\nworld" }));
        let reply = PostInput { text: "x".into(), reply_to_tweet_id: Some("1346889436626259968".into()), quote_tweet_id: Some(" ".into()) };
        assert_eq!(build_body(&reply).unwrap(), json!({ "text": "x", "reply": { "in_reply_to_tweet_id": "1346889436626259968" } }));
        let quote = PostInput { text: "x".into(), quote_tweet_id: Some("20".into()), ..Default::default() };
        assert_eq!(build_body(&quote).unwrap(), json!({ "text": "x", "quote_tweet_id": "20" }));
        assert!(build_body(&PostInput { text: " \n".into(), ..Default::default() }).is_err());
        assert!(build_body(&PostInput { text: "x".into(), quote_tweet_id: Some("20/../".into()), ..Default::default() }).is_err());
    }

    #[test]
    fn auth_prefers_complete_oauth1_and_falls_back_to_the_user_token() {
        let from = |names: &'static [&'static str]| move |n: &str| Ok(names.contains(&n).then(|| format!("v-{n}")));
        assert!(matches!(pick_auth(from(&["x_api_key", "x_api_secret", "x_access_token", "x_access_secret", "x_bearer"])).unwrap(), Some(Auth::OAuth1(_))));
        assert!(matches!(pick_auth(from(&["x_api_key", "x_bearer"])).unwrap(), Some(Auth::Bearer(_))));
        assert!(pick_auth(from(&["x_api_key", "x_api_secret", "x_access_token"])).unwrap().is_none());
    }

    #[test]
    fn response_gives_the_post_id_or_a_readable_error() {
        assert_eq!(parse_response(201, r#"{"data":{"id":"1346889436626259968","text":"x"}}"#).unwrap().id, "1346889436626259968");
        assert!(parse_response(200, "{}").unwrap_err().contains("Check your profile"));
        let e = parse_response(403, r#"{"title":"Forbidden","detail":"You are not permitted to perform this action.","status":403}"#).unwrap_err();
        assert!(e.contains("Read and Write") && e.contains("not permitted"));
        assert!(parse_response(401, "").unwrap_err().contains("HTTP 401"));
        assert!(parse_response(503, "<html>").unwrap_err().contains("may or may not be live"));
    }

    #[test]
    fn direct_publishing_is_off_until_switched_on() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init(&conn).unwrap();
        assert!(!enabled(&conn).unwrap());
        set_enabled(&conn, true).unwrap();
        assert!(enabled(&conn).unwrap());
        // Running migrations again keeps the choice.
        crate::db::init(&conn).unwrap();
        assert!(enabled(&conn).unwrap());
        set_enabled(&conn, false).unwrap();
        assert!(!enabled(&conn).unwrap());
    }
}
