//! Reads one public X post from its link, without an API key.
//!
//! The handle and time come from the link itself. The text and public counts come from X's embed
//! endpoints: the syndication endpoint first, then the documented oEmbed endpoint. If neither answers,
//! the result still carries what the link says, so pasting a link never fails for a valid link.

use serde::Serialize;
use serde_json::Value;

const SYNDICATION_URL: &str = "https://cdn.syndication.twimg.com/tweet-result";
const OEMBED_URL: &str = "https://publish.twitter.com/oembed";
/// Epoch of X post ids (Snowflake).
const X_EPOCH_MS: i64 = 1_288_834_974_657;

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
pub struct FetchedPost {
    pub id: String,
    pub url: String,
    /// Without the @.
    pub handle: Option<String>,
    pub author_name: String,
    pub text: String,
    /// RFC 3339, UTC.
    pub posted_at: Option<String>,
    /// X's embed endpoints do not report views. Only a Grok lookup fills this.
    pub views: Option<i64>,
    pub likes: Option<i64>,
    pub replies: Option<i64>,
    pub reposts: Option<i64>,
    /// "syndication", "oembed", or "link" when only the link could be read.
    pub source: String,
    /// X cuts long posts in embeds, so the text may be incomplete.
    pub truncated: bool,
    /// Why the text is missing.
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PostRef {
    /// Without the @. None for /i/status links.
    pub handle: Option<String>,
    pub id: String,
}

impl PostRef {
    pub fn url(&self) -> String {
        format!("https://x.com/{}/status/{}", self.handle.as_deref().unwrap_or("i"), self.id)
    }
}

/// Accepts x.com and twitter.com post links, with or without a scheme, query, or /photo/1 suffix.
pub fn parse_post_url(url: &str) -> Option<PostRef> {
    let t = url.trim();
    let lower = t.to_ascii_lowercase();
    let rest = if lower.starts_with("https://") {
        &t[8..]
    } else if lower.starts_with("http://") {
        &t[7..]
    } else {
        t
    };
    let mut parts = rest.split(['?', '#']).next()?.split('/');
    let host = parts.next()?.to_ascii_lowercase();
    let host = host.strip_prefix("www.").or_else(|| host.strip_prefix("mobile.")).unwrap_or(&host);
    if host != "x.com" && host != "twitter.com" {
        return None;
    }
    let first = parts.next()?;
    let mut next = parts.next()?;
    let handle = if first.eq_ignore_ascii_case("i") {
        if next.eq_ignore_ascii_case("web") {
            next = parts.next()?;
        }
        None
    } else if !first.is_empty() && first.len() <= 15 && first.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        Some(first.to_string())
    } else {
        return None;
    };
    if !next.eq_ignore_ascii_case("status") {
        return None;
    }
    let id = parts.next()?;
    let valid = !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) && id.parse::<u64>().is_ok();
    valid.then(|| PostRef { handle, id: id.to_string() })
}

/// Publish time in an X post id. Ids from before November 2010 were sequential and carry no time.
pub fn snowflake_time(id: &str, now_ms: i64) -> Option<String> {
    if id.len() < 15 {
        return None;
    }
    let ms = (id.parse::<u64>().ok()? >> 22) as i64 + X_EPOCH_MS;
    if ms > now_ms + 5 * 60 * 1000 {
        return None;
    }
    chrono::DateTime::from_timestamp_millis(ms).map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}

/// The token X's own embed script sends: (id / 1e15 * PI) in base 36 without zeros and the dot.
/// Follows the digit generation of JavaScript's Number.prototype.toString(36).
pub fn syndication_token(id: &str) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let value = id.parse::<f64>().unwrap_or(0.0) / 1e15 * std::f64::consts::PI;
    let mut whole = value.floor() as u64;
    let mut fraction = value - value.floor();
    let mut delta = (0.5 * (f64::from_bits(value.to_bits() + 1) - value)).max(f64::from_bits(1));
    let mut digits: Vec<u8> = Vec::new();
    if fraction >= delta {
        loop {
            fraction *= 36.0;
            delta *= 36.0;
            let digit = fraction as u8;
            digits.push(digit);
            fraction -= digit as f64;
            if (fraction > 0.5 || (fraction == 0.5 && digit & 1 == 1)) && fraction + delta > 1.0 {
                // Round up and carry.
                loop {
                    match digits.pop() {
                        None => {
                            whole += 1;
                            break;
                        }
                        Some(d) if d + 1 < 36 => {
                            digits.push(d + 1);
                            break;
                        }
                        Some(_) => {}
                    }
                }
                break;
            }
            if fraction < delta {
                break;
            }
        }
    }
    let mut out: Vec<u8> = Vec::new();
    while whole > 0 {
        out.push((whole % 36) as u8);
        whole /= 36;
    }
    out.reverse();
    out.extend(digits);
    let token: String = out.into_iter().filter(|d| *d != 0).map(|d| DIGITS[d as usize] as char).collect();
    if token.is_empty() { "a".into() } else { token }
}

fn decode_entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let decoded = rest.find(';').filter(|end| *end <= 10).and_then(|end| {
            let name = &rest[1..end];
            let c = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                "mdash" => Some('—'),
                "ndash" => Some('–'),
                "hellip" => Some('…'),
                _ => name.strip_prefix('#').and_then(|n| match n.strip_prefix(['x', 'X']) {
                    Some(hex) => u32::from_str_radix(hex, 16).ok(),
                    None => n.parse().ok(),
                }).and_then(char::from_u32),
            };
            c.map(|c| (c, end))
        });
        match decoded {
            Some((c, end)) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Trims every line's end and the whole text.
fn tidy(text: &str) -> String {
    text.lines().map(str::trim_end).collect::<Vec<_>>().join("\n").trim().to_string()
}

fn text_of(v: &Value) -> String {
    v.as_str().unwrap_or("").trim().to_string()
}

/// Reads the answer of the syndication endpoint. Deleted, private and age-restricted posts come back as tombstones.
pub fn parse_syndication(json: &str, post: &PostRef) -> Result<FetchedPost, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("unreadable answer from X: {e}"))?;
    if v["__typename"] == "TweetTombstone" || v.get("tombstone").is_some() {
        return Err("X says this post is deleted or not public".into());
    }
    let mut text = v["text"].as_str().ok_or("X returned no text for this post")?.to_string();
    if let Some(urls) = v["entities"]["urls"].as_array() {
        for u in urls {
            if let (Some(short), Some(full)) = (u["url"].as_str(), u["expanded_url"].as_str()) {
                text = text.replace(short, full);
            }
        }
    }
    for media in [&v["entities"]["media"], &v["mediaDetails"]] {
        for m in media.as_array().into_iter().flatten() {
            if let Some(short) = m["url"].as_str().filter(|u| !u.is_empty()) {
                text = text.replace(short, "");
            }
        }
    }
    let text = tidy(&decode_entities(&text));
    let handle = Some(text_of(&v["user"]["screen_name"])).filter(|h| !h.is_empty()).or_else(|| post.handle.clone());
    let posted_at = v["created_at"]
        .as_str()
        .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok())
        .map(|t| t.with_timezone(&chrono::Utc).to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
    Ok(FetchedPost {
        id: post.id.clone(),
        url: PostRef { handle: handle.clone(), id: post.id.clone() }.url(),
        handle,
        author_name: text_of(&v["user"]["name"]),
        truncated: !v["note_tweet"].is_null() || text.ends_with('…'),
        text,
        posted_at,
        views: None,
        likes: v["favorite_count"].as_i64(),
        replies: v["conversation_count"].as_i64().or_else(|| v["reply_count"].as_i64()),
        reposts: v["retweet_count"].as_i64(),
        source: "syndication".into(),
        note: None,
    })
}

/// Text of the first paragraph in embed HTML: line breaks kept, tags and image links dropped.
fn embed_text(html: &str) -> Option<String> {
    let open = html.find("<p")?;
    let start = open + html[open..].find('>')? + 1;
    let end = start + html[start..].find("</p>")?;
    let mut out = String::new();
    let mut rest = &html[start..end];
    while let Some(lt) = rest.find('<') {
        out.push_str(&rest[..lt]);
        let gt = lt + rest[lt..].find('>')?;
        if rest[lt..gt].to_ascii_lowercase().starts_with("<br") {
            out.push('\n');
        }
        rest = &rest[gt + 1..];
    }
    out.push_str(rest);
    // Images show up as a trailing pic.twitter.com or pic.x.com link.
    let mut text = tidy(&decode_entities(&out));
    while let Some(at) = text.rfind("pic.twitter.com/").or_else(|| text.rfind("pic.x.com/")) {
        if text[at..].contains(char::is_whitespace) {
            break;
        }
        text = text[..at].trim_end().to_string();
    }
    Some(text)
}

/// Reads the answer of the oEmbed endpoint. It has the text and author, but no counts.
pub fn parse_oembed(json: &str, post: &PostRef) -> Result<FetchedPost, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("unreadable answer from X: {e}"))?;
    let text = v["html"].as_str().and_then(embed_text).ok_or("X returned no text for this post")?;
    let handle = v["author_url"]
        .as_str()
        .and_then(|u| u.trim_end_matches('/').rsplit('/').next())
        .filter(|h| !h.is_empty() && h.len() <= 15)
        .map(str::to_string)
        .or_else(|| post.handle.clone());
    Ok(FetchedPost {
        id: post.id.clone(),
        url: PostRef { handle: handle.clone(), id: post.id.clone() }.url(),
        handle,
        author_name: text_of(&v["author_name"]),
        truncated: text.ends_with('…'),
        text,
        source: "oembed".into(),
        ..Default::default()
    })
}

async fn get(client: &reqwest::Client, url: &str, query: &[(&str, &str)]) -> Result<String, String> {
    let resp = client.get(url).query(query).send().await.map_err(|e| if e.is_timeout() { "X took too long to answer".to_string() } else { "could not reach X".to_string() })?;
    let status = resp.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err("X says this post is deleted or not public".into());
    }
    if !status.is_success() {
        return Err(format!("X answered with error {}", status.as_u16()));
    }
    resp.text().await.map_err(|_| "could not read the answer from X".to_string())
}

/// Fails only when the link is not an X post link.
pub async fn fetch(url: &str) -> Result<FetchedPost, String> {
    let post = parse_post_url(url).ok_or("Paste a link to an X post, like https://x.com/name/status/123.")?;
    let client = reqwest::Client::builder()
        .user_agent(concat!("Notegami/", env!("CARGO_PKG_VERSION"), " (+https://github.com/x77jh8gvrn-alt/perch)"))
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;
    let token = syndication_token(&post.id);
    let first = get(&client, SYNDICATION_URL, &[("id", &post.id), ("lang", "en"), ("token", &token)]).await.and_then(|t| parse_syndication(&t, &post));
    let found = match first {
        Ok(p) if !p.text.is_empty() => Ok(p),
        first => {
            let link = post.url();
            let second = get(&client, OEMBED_URL, &[("omit_script", "1"), ("dnt", "true"), ("url", &link)]).await.and_then(|t| parse_oembed(&t, &post));
            // A post with only an image has no text in either answer; keep the one with counts.
            match (second, first) {
                (Ok(b), Ok(a)) if b.text.is_empty() => Ok(a),
                (Ok(b), _) => Ok(b),
                (Err(_), Ok(a)) => Ok(a),
                (Err(e), Err(_)) => Err(e),
            }
        }
    };
    let mut out = found.unwrap_or_else(|note| FetchedPost {
        id: post.id.clone(),
        url: post.url(),
        handle: post.handle.clone(),
        source: "link".into(),
        note: Some(note),
        ..Default::default()
    });
    if let Some(at) = snowflake_time(&post.id, chrono::Utc::now().timestamp_millis()) {
        out.posted_at = Some(at);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn post(handle: Option<&str>, id: &str) -> PostRef {
        PostRef { handle: handle.map(str::to_string), id: id.into() }
    }

    #[test]
    fn reads_handle_and_id_from_post_links() {
        for url in [
            "https://x.com/Misbahtwts/status/2136536504239562773",
            "http://www.twitter.com/Misbahtwts/status/2136536504239562773?s=20",
            "  mobile.twitter.com/Misbahtwts/status/2136536504239562773/photo/1 ",
            "HTTPS://X.com/Misbahtwts/Status/2136536504239562773#m",
        ] {
            assert_eq!(parse_post_url(url), Some(post(Some("Misbahtwts"), "2136536504239562773")), "{url}");
        }
        assert_eq!(parse_post_url("https://x.com/i/status/20"), Some(post(None, "20")));
        assert_eq!(parse_post_url("https://x.com/i/web/status/20"), Some(post(None, "20")));
        assert_eq!(post(None, "20").url(), "https://x.com/i/status/20");
        for bad in [
            "",
            "https://x.com/jack",
            "https://x.com/jack/status/",
            "https://x.com/jack/status/abc",
            "https://x.com/jack/likes/20",
            "https://x.com.evil.com/jack/status/20",
            "https://notx.com/jack/status/20",
            "https://x.com/a_name_that_is_too_long/status/20",
            "https://x.com/jack/status/99999999999999999999999",
            "ftp://x.com/jack/status/20",
        ] {
            assert_eq!(parse_post_url(bad), None, "{bad}");
        }
    }

    #[test]
    fn reads_the_time_from_the_snowflake_id() {
        let now = 1_798_312_199_000; // 26 December 2026
        assert_eq!(snowflake_time("2136536504239562773", now).unwrap().get(..10), Some("2026-12-25"));
        assert_eq!(snowflake_time("1050118621198921728", now).unwrap().get(..19), Some("2018-10-10T20:19:24"));
        assert_eq!(snowflake_time("20", now), None, "sequential ids carry no time");
        assert_eq!(snowflake_time("9000000000000000000", now), None, "a time in the future is not a post");
    }

    #[test]
    fn token_matches_the_javascript_embed_script() {
        assert_eq!(syndication_token("20"), "6dq1a2xwd93");
        assert_eq!(syndication_token("2136536504239562773"), "56g4l3bay6p");
        assert_eq!(syndication_token("2136475992386375856"), "56fxqpu9m2");
    }

    #[test]
    fn parses_a_syndication_answer() {
        let json = r#"{
            "__typename": "Tweet", "lang": "en", "favorite_count": 42, "conversation_count": 7,
            "created_at": "2026-12-25T10:20:30.000Z",
            "text": "Ship it &amp; learn &lt;3\n\nMore: https://t.co/abc https://t.co/pic1",
            "user": { "name": "Jo \"Builder\"", "screen_name": "jobuilds" },
            "entities": {
                "urls": [{ "url": "https://t.co/abc", "expanded_url": "https://example.com/post" }],
                "media": [{ "url": "https://t.co/pic1" }]
            }
        }"#;
        let p = parse_syndication(json, &post(None, "2136536504239562773")).unwrap();
        assert_eq!(p.text, "Ship it & learn <3\n\nMore: https://example.com/post");
        assert_eq!((p.handle.as_deref(), p.author_name.as_str()), (Some("jobuilds"), "Jo \"Builder\""));
        assert_eq!((p.likes, p.replies, p.views), (Some(42), Some(7), None));
        assert_eq!(p.posted_at.as_deref(), Some("2026-12-25T10:20:30.000Z"));
        assert_eq!(p.url, "https://x.com/jobuilds/status/2136536504239562773");
        assert_eq!(p.source, "syndication");
        assert!(!p.truncated);
        let long = parse_syndication(r#"{"text": "Long", "note_tweet": {"id": "x"}, "user": {}}"#, &post(Some("me"), "20")).unwrap();
        assert!(long.truncated);
        assert_eq!(long.handle.as_deref(), Some("me"), "the link's handle fills a missing one");
    }

    #[test]
    fn tombstones_and_broken_answers_are_errors() {
        let p = post(Some("me"), "20");
        assert!(parse_syndication(r#"{"__typename": "TweetTombstone", "tombstone": {}}"#, &p).unwrap_err().contains("not public"));
        for bad in ["", "{}", "<html>", "[]"] {
            assert!(parse_syndication(bad, &p).is_err(), "{bad}");
            assert!(parse_oembed(bad, &p).is_err(), "{bad}");
        }
    }

    #[test]
    fn parses_an_oembed_answer() {
        // Shape of a real answer from publish.twitter.com.
        let json = r#"{"url":"https:\/\/x.com\/Misbahtwts\/status\/2136536504239562773","author_name":"Misbah(agentic arc)","author_url":"https:\/\/x.com\/Misbahtwts",
            "html":"\u003Cblockquote class=\"twitter-tweet\"\u003E\u003Cp lang=\"en\" dir=\"ltr\"\u003Equestion for folks who&#39;ve shipped mac apps\u003Cbr\u003E\u003Cbr\u003Edirect or store? updates &amp; trust… \u003Ca href=\"https:\/\/t.co\/x\"\u003Epic.twitter.com\/AbC\u003C\/a\u003E\u003C\/p\u003E&mdash; Misbah (@Misbahtwts) \u003Ca href=\"https:\/\/x.com\"\u003EDecember 25, 2026\u003C\/a\u003E\u003C\/blockquote\u003E"}"#;
        let p = parse_oembed(json, &post(None, "2136536504239562773")).unwrap();
        assert_eq!(p.text, "question for folks who've shipped mac apps\n\ndirect or store? updates & trust…");
        assert_eq!((p.handle.as_deref(), p.author_name.as_str()), (Some("Misbahtwts"), "Misbah(agentic arc)"));
        assert_eq!((p.likes, p.views, p.source.as_str()), (None, None, "oembed"));
        assert!(p.truncated, "X shortens long posts in embeds");
    }

    #[test]
    fn decodes_entities_once() {
        assert_eq!(decode_entities("&amp;lt; &#x1F680; &#8217; a & b &unknown; &"), "&lt; 🚀 ’ a & b &unknown; &");
    }

    #[tokio::test]
    async fn a_link_that_is_not_a_post_fails_before_any_request() {
        assert!(fetch("https://example.com/jack/status/20").await.unwrap_err().contains("X post"));
    }

    /// Run by hand: cargo test live_fetch -- --ignored --nocapture
    #[tokio::test]
    #[ignore = "needs the network"]
    async fn live_fetch() {
        let p = fetch("https://twitter.com/jack/status/20?s=46").await.unwrap();
        println!("{p:?}");
        assert_eq!((p.handle.as_deref(), p.text.as_str()), (Some("jack"), "just setting up my twttr"));
    }
}
