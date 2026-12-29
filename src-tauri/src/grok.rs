//! Grok Live X Search via the xAI Responses API.
//!
//! Verified against https://docs.x.ai/developers/tools/x-search (Dec 2026):
//! POST /v1/responses with `tools: [{ "type": "x_search", "from_date": "YYYY-MM-DD", ... }]`.
//! The answer text lives in `output[]` items of `type: "message"`, inside
//! `content[]` parts of `type: "output_text"`. Citations are a top-level `citations` array.
//! The xAI key is read from the macOS Keychain by the command layer and never returned.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const RESPONSES_URL: &str = "https://api.x.ai/v1/responses";
/// Current flagship model used in the xAI X Search docs examples.
pub const DEFAULT_GROK_MODEL: &str = "grok-4.7";

pub const MISSING_KEY_MESSAGE: &str =
    "No xAI (Grok) API key saved yet. Open Settings and add your xAI API key; it is stored in the macOS Keychain.";

#[derive(Debug, Deserialize)]
pub struct ScoutInput {
    #[serde(default)]
    pub pillars: Vec<String>,
    #[serde(default)]
    pub queries: Vec<String>,
    #[serde(default)]
    pub hours_back: Option<i64>,
    #[serde(default)]
    pub handle: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct EngageInput {
    /// "audition_reply" or "high_leverage".
    pub kind: String,
    #[serde(default)]
    pub handle: String,
    #[serde(default)]
    pub pillars: Vec<String>,
    /// Text or links of the owner's posts whose replies are wanted.
    #[serde(default)]
    pub posts: Vec<String>,
    #[serde(default)]
    pub hours_back: Option<i64>,
    /// The owner's follower count, so targets are larger accounts.
    #[serde(default)]
    pub followers: Option<i64>,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct EngageItem {
    pub handle: String,
    pub followers: Option<i64>,
    pub url: String,
    pub text: String,
    pub posted_at: Option<String>,
    pub suggested_angle: String,
}

#[derive(Debug, Serialize)]
pub struct EngageResult {
    pub items: Vec<EngageItem>,
    pub model: String,
}

#[derive(Debug, Deserialize)]
pub struct PlanGenInput {
    pub handle: String,
    #[serde(default)]
    pub start_followers: Option<i64>,
    #[serde(default)]
    pub target_followers: Option<i64>,
    #[serde(default)]
    pub target_days: Option<i64>,
    #[serde(default)]
    pub backstory: Option<String>,
    #[serde(default)]
    pub pillars: Vec<String>,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Serialize, Default, PartialEq)]
pub struct ScoutTopic {
    pub title: String,
    pub summary: String,
    pub why_it_matters: String,
}

#[derive(Debug, Serialize, Default, PartialEq)]
pub struct ScoutPost {
    pub author: String,
    pub handle: String,
    pub url: String,
    pub summary: String,
    pub posted_at: Option<String>,
    pub views: Option<i64>,
    pub why_it_matters: String,
    pub suggested_quote_angle: String,
    pub suggested_original_angle: String,
    pub lane: String,
}

#[derive(Debug, Serialize, Default)]
pub struct ScoutResult {
    pub topics: Vec<ScoutTopic>,
    pub posts: Vec<ScoutPost>,
    pub citations: Vec<String>,
    pub model: String,
    pub x_posts_fetched: Option<i64>,
}

#[derive(Debug, Serialize, Default)]
pub struct AuditResult {
    pub handle: String,
    pub display_name: String,
    pub followers: Option<i64>,
    pub bio: String,
    pub recent_themes: Vec<String>,
    pub top_post: String,
    pub top_post_url: String,
    pub bottlenecks: Vec<String>,
    pub strengths: Vec<String>,
    pub summary: String,
    pub citations: Vec<String>,
    pub model: String,
}

#[derive(Debug, Serialize, Default)]
pub struct MetricPost {
    pub body: String,
    pub url: String,
    pub published_at: Option<String>,
    pub views: Option<i64>,
    pub likes: Option<i64>,
    pub replies: Option<i64>,
    pub reposts: Option<i64>,
    pub bookmarks: Option<i64>,
}


#[derive(Debug, Deserialize)]
pub struct ViralDiscoverInput {
    #[serde(default)]
    pub pillars: Vec<String>,
    #[serde(default)]
    pub watched_handles: Vec<String>,
    #[serde(default)]
    pub queries: Vec<String>,
    #[serde(default)]
    pub hours_back: Option<i64>,
    #[serde(default)]
    pub handle: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Serialize, Default, PartialEq)]
pub struct ViralPost {
    pub author: String,
    pub handle: String,
    pub author_followers: Option<i64>,
    pub url: String,
    pub text: String,
    pub posted_at: Option<String>,
    pub views: Option<i64>,
    pub likes: Option<i64>,
    pub replies: Option<i64>,
    pub reposts: Option<i64>,
    pub pillar: String,
    pub why_trending: String,
}

#[derive(Debug, Serialize, Default)]
pub struct ViralDiscoverResult {
    pub posts: Vec<ViralPost>,
    pub citations: Vec<String>,
    pub model: String,
    pub x_posts_fetched: Option<i64>,
}

#[derive(Debug, Serialize, Default)]
pub struct MetricsResult {
    pub handle: String,
    pub followers: Option<i64>,
    pub posts: Vec<MetricPost>,
    pub citations: Vec<String>,
    pub model: String,
}

fn s(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(t)) => t.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn n(v: &Value, key: &str) -> Option<i64> {
    match v.get(key) {
        Some(Value::Number(x)) => x.as_i64().or_else(|| x.as_f64().map(|f| f.round() as i64)),
        Some(Value::String(t)) => parse_count(t),
        _ => None,
    }
}

/// Parses "12.3K", "1,204", "2M" style counts that models sometimes return as strings.
pub fn parse_count(t: &str) -> Option<i64> {
    let t = t.trim().replace(',', "").to_lowercase();
    if t.is_empty() {
        return None;
    }
    let (num, mult) = if let Some(p) = t.strip_suffix('k') {
        (p, 1_000.0)
    } else if let Some(p) = t.strip_suffix('m') {
        (p, 1_000_000.0)
    } else {
        (t.as_str(), 1.0)
    };
    num.trim().parse::<f64>().ok().map(|f| (f * mult).round() as i64)
}

fn strings(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| match x {
                    Value::String(t) => Some(t.trim().to_string()),
                    Value::Object(_) => {
                        let t = s(x, "text");
                        if t.is_empty() { None } else { Some(t) }
                    }
                    _ => None,
                })
                .filter(|t| !t.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn opt_str(t: String) -> Option<String> {
    if t.is_empty() { None } else { Some(t) }
}

/// Collects assistant output text from a Responses API payload.
pub fn extract_output_text(resp: &Value) -> Result<String, String> {
    if let Some(t) = resp.get("output_text").and_then(|v| v.as_str()) {
        if !t.trim().is_empty() {
            return Ok(t.to_string());
        }
    }
    let mut out = String::new();
    if let Some(items) = resp.get("output").and_then(|v| v.as_array()) {
        for item in items {
            if item.get("type").and_then(|t| t.as_str()) != Some("message") {
                continue;
            }
            if let Some(parts) = item.get("content").and_then(|c| c.as_array()) {
                for p in parts {
                    if p.get("type").and_then(|t| t.as_str()) == Some("output_text") {
                        if let Some(t) = p.get("text").and_then(|t| t.as_str()) {
                            out.push_str(t);
                        }
                    }
                }
            }
        }
    }
    if out.trim().is_empty() {
        if let Some(err) = resp.get("error").filter(|e| !e.is_null()) {
            return Err(format!("xAI returned an error: {}", err.to_string().chars().take(300).collect::<String>()));
        }
        return Err("xAI response contained no output text".into());
    }
    Ok(out)
}

pub fn extract_citations(resp: &Value) -> Vec<String> {
    resp.get("citations")
        .and_then(|c| c.as_array())
        .map(|a| a.iter().filter_map(|c| c.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default()
}

/// Finds the first JSON object in model text, tolerating ```json fences and prose.
pub fn extract_json_object(text: &str) -> Result<Value, String> {
    let trimmed = text.trim();
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        if v.is_object() {
            return Ok(v);
        }
    }
    let start = trimmed.find('{').ok_or("Grok did not return JSON")?;
    let bytes = trimmed.as_bytes();
    let mut depth = 0i32;
    let mut in_str = false;
    let mut esc = false;
    for i in start..bytes.len() {
        let c = bytes[i];
        if in_str {
            if esc {
                esc = false;
            } else if c == b'\\' {
                esc = true;
            } else if c == b'"' {
                in_str = false;
            }
            continue;
        }
        match c {
            b'"' => in_str = true,
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    let slice = &trimmed[start..=i];
                    return serde_json::from_str::<Value>(slice).map_err(|e| format!("could not parse Grok JSON: {e}"));
                }
            }
            _ => {}
        }
    }
    Err("Grok returned incomplete JSON".into())
}

pub fn parse_scout(text: &str) -> Result<(Vec<ScoutTopic>, Vec<ScoutPost>), String> {
    let v = extract_json_object(text)?;
    let topics = v
        .get("topics")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .map(|t| ScoutTopic { title: s(t, "title"), summary: s(t, "summary"), why_it_matters: s(t, "why_it_matters") })
                .filter(|t| !t.title.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let posts = v
        .get("posts")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .map(|p| {
                    let mut handle = s(p, "handle");
                    if !handle.is_empty() && !handle.starts_with('@') {
                        handle = format!("@{handle}");
                    }
                    let sm = s(p, "summary");
                    ScoutPost {
                        author: s(p, "author"),
                        handle,
                        url: s(p, "url"),
                        summary: if sm.is_empty() { s(p, "text") } else { sm },
                        posted_at: opt_str(s(p, "posted_at")),
                        views: n(p, "views"),
                        why_it_matters: s(p, "why_it_matters"),
                        suggested_quote_angle: s(p, "suggested_quote_angle"),
                        suggested_original_angle: s(p, "suggested_original_angle"),
                        lane: s(p, "lane"),
                    }
                })
                .filter(|p| !p.summary.is_empty() || !p.url.is_empty())
                .collect()
        })
        .unwrap_or_default();
    Ok((topics, posts))
}

/// Reads radar items. Rows without text or a link to a specific X post are dropped, and so are the owner's own posts.
pub fn parse_engage(text: &str, own_handle: &str) -> Result<Vec<EngageItem>, String> {
    let v = extract_json_object(text)?;
    let rows = v.get("items").and_then(|a| a.as_array()).cloned().unwrap_or_default();
    Ok(rows
        .iter()
        .map(|p| EngageItem {
            handle: clean_handle(&s(p, "handle")),
            followers: n(p, "followers"),
            url: s(p, "url"),
            text: s(p, "text"),
            posted_at: opt_str(s(p, "posted_at")),
            suggested_angle: s(p, "suggested_angle"),
        })
        .filter(|i| {
            let link = i.url.starts_with("https://x.com/") || i.url.starts_with("https://twitter.com/");
            link && i.url.contains("/status/") && !i.text.is_empty() && !i.handle.is_empty() && !i.handle.eq_ignore_ascii_case(own_handle)
        })
        .collect())
}

pub fn parse_audit(text: &str, handle: &str) -> Result<AuditResult, String> {
    let v = extract_json_object(text)?;
    let top = v.get("top_post").cloned().unwrap_or(Value::Null);
    let (top_post, top_post_url) = match &top {
        Value::Object(_) => (s(&top, "text"), s(&top, "url")),
        Value::String(t) => (t.clone(), s(&v, "top_post_url")),
        _ => (String::new(), String::new()),
    };
    let h = s(&v, "handle");
    Ok(AuditResult {
        handle: if h.is_empty() { handle.to_string() } else { h },
        display_name: s(&v, "display_name"),
        followers: n(&v, "followers"),
        bio: s(&v, "bio"),
        recent_themes: strings(&v, "recent_themes"),
        top_post,
        top_post_url,
        bottlenecks: strings(&v, "bottlenecks"),
        strengths: strings(&v, "strengths"),
        summary: s(&v, "summary"),
        ..Default::default()
    })
}

pub fn parse_metrics(text: &str, handle: &str) -> Result<MetricsResult, String> {
    let v = extract_json_object(text)?;
    let posts = v
        .get("posts")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .map(|p| MetricPost {
                    body: s(p, "body"),
                    url: s(p, "url"),
                    published_at: opt_str(s(p, "published_at")),
                    views: n(p, "views"),
                    likes: n(p, "likes"),
                    replies: n(p, "replies"),
                    reposts: n(p, "reposts"),
                    bookmarks: n(p, "bookmarks"),
                })
                .filter(|p| !p.body.is_empty() || !p.url.is_empty())
                .collect()
        })
        .unwrap_or_default();
    Ok(MetricsResult { handle: handle.to_string(), followers: n(&v, "followers"), posts, ..Default::default() })
}

fn clean_handle(h: &str) -> String {
    h.trim().trim_start_matches('@').chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(15).collect()
}

fn day(offset_days: i64) -> String {
    (chrono::Utc::now() + chrono::Duration::days(offset_days)).format("%Y-%m-%d").to_string()
}

/// Builds the Responses API request body for an X Search call.
pub fn build_request(model: &str, system: &str, prompt: &str, from_date: Option<&str>, allowed_handles: &[String], max_turns: i64) -> Value {
    let mut tool = json!({ "type": "x_search" });
    if let Some(f) = from_date {
        tool["from_date"] = json!(f);
        // to_date is exclusive (00:00 UTC), so use tomorrow to include today.
        tool["to_date"] = json!(day(1));
    }
    if !allowed_handles.is_empty() {
        tool["allowed_x_handles"] = json!(allowed_handles.iter().take(20).collect::<Vec<_>>());
    }
    json!({
        "model": model,
        "store": false,
        "input": [
            { "role": "system", "content": system },
            { "role": "user", "content": prompt }
        ],
        "tools": [tool],
        "max_turns": max_turns
    })
}

async fn call(key: &str, body: &Value) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(240))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.post(RESPONSES_URL).bearer_auth(key).json(body).send().await.map_err(|e| format!("could not reach xAI: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let short: String = text.chars().take(300).collect();
        return Err(match status.as_u16() {
            401 | 403 => format!("xAI rejected the API key ({status}). Check the xAI key in Settings."),
            429 => "xAI rate limit or quota reached (429). Try again in a minute.".to_string(),
            _ => format!("xAI returned {status}: {short}"),
        });
    }
    serde_json::from_str(&text).map_err(|e| format!("invalid JSON from xAI: {e}"))
}

fn model_of(m: &Option<String>) -> String {
    m.clone().filter(|m| !m.trim().is_empty()).unwrap_or_else(|| DEFAULT_GROK_MODEL.to_string())
}

const JSON_RULE: &str = "Reply with ONE JSON object only, no markdown fences, no commentary. Never invent posts, URLs, or numbers: only report what X Search actually returned, and use null when a number is unknown.";

pub async fn scout(key: &str, input: ScoutInput) -> Result<ScoutResult, String> {
    let hours = input.hours_back.unwrap_or(24).clamp(1, 24 * 14);
    let from = day(-((hours + 23) / 24));
    let model = model_of(&input.model);
    let pillars = if input.pillars.is_empty() { "(none given; use the saved searches)".to_string() } else { input.pillars.join("; ") };
    let queries = if input.queries.is_empty() { "(none)".to_string() } else { input.queries.join(" | ") };
    let me = input
        .handle
        .as_deref()
        .map(|h| format!("The creator is @{}, so suggest angles that fit their lived experience.", clean_handle(h)))
        .unwrap_or_default();
    let prompt = format!(
        "Use X Search to find what is trending and climbing on X in the last {hours} hours for a creator in these content pillars: {pillars}.\n\
         Helpful saved searches: {queries}.\n{me}\n\
         Return JSON: {{\"topics\": [{{\"title\", \"summary\", \"why_it_matters\"}}] (3-6 items), \"posts\": [{{\"author\", \"handle\", \"url\" (https://x.com/<handle>/status/<id>), \"summary\" (what the post says), \"posted_at\" (ISO 8601 or null), \"views\" (number or null), \"why_it_matters\", \"suggested_quote_angle\" (a quote-tweet angle in the creator's voice), \"suggested_original_angle\", \"lane\" (pillar name)}}] (5-12 posts, prefer posts gaining traction fast and ideally only a few hours old)}}."
    );
    let body = build_request(&model, JSON_RULE, &prompt, Some(&from), &[], 4);
    let resp = call(key, &body).await?;
    let text = extract_output_text(&resp)?;
    let (topics, posts) = parse_scout(&text)?;
    Ok(ScoutResult {
        topics,
        posts,
        citations: extract_citations(&resp),
        model,
        x_posts_fetched: resp["usage"]["server_side_tool_usage_details"]["x_posts_fetched"].as_i64(),
    })
}

/// Finds replies on the owner's fresh posts, or fresh posts from larger accounts worth replying to.
pub async fn engage(key: &str, input: EngageInput) -> Result<EngageResult, String> {
    let me = clean_handle(&input.handle);
    let hours = input.hours_back.unwrap_or(6).clamp(1, 48);
    let model = model_of(&input.model);
    let task = match input.kind.as_str() {
        "audition_reply" => {
            if me.is_empty() {
                return Err("Add your X handle to your plan or Settings first.".into());
            }
            let posts: Vec<String> = input.posts.iter().take(5).map(|p| format!("- {}", p.chars().take(200).collect::<String>().replace('\n', " "))).collect();
            format!(
                "Use X Search to find replies that other people wrote to posts by @{me} in the last {hours} hours (search to:{me} and the threads of these posts).\nPosts:\n{}\n\
                 Skip replies by @{me} and spam. suggested_angle is one short idea for how @{me} could answer.",
                posts.join("\n")
            )
        }
        "high_leverage" => {
            let pillars = if input.pillars.is_empty() { "the creator's usual topics".to_string() } else { input.pillars.join("; ") };
            let floor = input.followers.map(|f| format!(" with more than {f} followers")).unwrap_or_else(|| " with a large following".into());
            format!(
                "Use X Search to find posts from the last {hours} hours by accounts{floor}, on these topics: {pillars}. Pick posts where an early, thoughtful reply would be seen, and prefer the newest ones.\n\
                 suggested_angle is one short, specific idea for the reply, not a finished reply."
            )
        }
        other => return Err(format!("unknown radar kind '{other}'")),
    };
    let prompt = format!(
        "{task}\nReturn JSON: {{\"items\": [{{\"handle\", \"followers\" (number or null), \"url\" (https://x.com/<handle>/status/<id>), \"text\" (what the post says), \"posted_at\" (ISO 8601 or null), \"suggested_angle\"}}] (up to 15)}}. Return an empty list when there is nothing."
    );
    let body = build_request(&model, JSON_RULE, &prompt, Some(&day(-((hours + 23) / 24))), &[], 4);
    let resp = call(key, &body).await?;
    Ok(EngageResult { items: parse_engage(&extract_output_text(&resp)?, &me)?, model })
}

pub async fn audit(key: &str, handle: &str, model: Option<String>) -> Result<AuditResult, String> {
    let h = clean_handle(handle);
    if h.is_empty() {
        return Err("enter an X handle to audit".into());
    }
    let model = model_of(&model);
    let prompt = format!(
        "Use X Search to audit the X account @{h}: its profile (display name, bio, follower count), the themes of its recent posts, its best-performing recent post, strengths, and the biggest bottlenecks holding back follower growth.\n\
         Return JSON: {{\"handle\", \"display_name\", \"followers\" (number or null), \"bio\", \"recent_themes\": [string], \"top_post\": {{\"text\", \"url\"}}, \"strengths\": [string], \"bottlenecks\": [string], \"summary\"}}."
    );
    let body = build_request(&model, JSON_RULE, &prompt, Some(&day(-30)), &[], 4);
    let resp = call(key, &body).await?;
    let mut out = parse_audit(&extract_output_text(&resp)?, &h)?;
    out.citations = extract_citations(&resp);
    out.model = model;
    Ok(out)
}

pub async fn refresh_metrics(key: &str, handle: &str, model: Option<String>) -> Result<MetricsResult, String> {
    let h = clean_handle(handle);
    if h.is_empty() {
        return Err("enter an X handle to sync".into());
    }
    let model = model_of(&model);
    let prompt = format!(
        "Use X Search to list the most recent posts by @{h} from the last 14 days (original posts and quote posts), with their engagement, plus the account's current follower count.\n\
         Return JSON: {{\"followers\" (number or null), \"posts\": [{{\"body\", \"url\", \"published_at\" (ISO 8601 or null), \"views\", \"likes\", \"replies\", \"reposts\", \"bookmarks\"}}]}}."
    );
    let body = build_request(&model, JSON_RULE, &prompt, Some(&day(-14)), std::slice::from_ref(&h), 4);
    let resp = call(key, &body).await?;
    let mut out = parse_metrics(&extract_output_text(&resp)?, &h)?;
    out.citations = extract_citations(&resp);
    out.model = model;
    Ok(out)
}


/// Splits [since, until] into windows of at most `days` days, oldest first, as YYYY-MM-DD pairs.
/// X Search takes whole days, and a short window makes it list more of the posts in it.
pub fn date_windows(since: &str, until: &str, days: i64) -> Vec<(String, String)> {
    let parse = |d: &str| chrono::NaiveDate::parse_from_str(d.get(..10).unwrap_or(d), "%Y-%m-%d").ok();
    let (Some(start), Some(end)) = (parse(since), parse(until)) else {
        return vec![(since.to_string(), until.to_string())];
    };
    let mut out = Vec::new();
    let mut from = start;
    while from <= end {
        let to = (from + chrono::Duration::days(days.max(1))).min(end + chrono::Duration::days(1));
        out.push((from.format("%Y-%m-%d").to_string(), to.format("%Y-%m-%d").to_string()));
        from = to;
    }
    if out.is_empty() {
        out.push((start.format("%Y-%m-%d").to_string(), (end + chrono::Duration::days(1)).format("%Y-%m-%d").to_string()));
    }
    out
}

/// The owner's own original and quote posts between two dates, read week by week through X Search so fewer
/// posts are missed than in one long request. Replies and reposts are left out. Numbers still come from Grok.
pub async fn profile_posts(key: &str, handle: &str, since: &str, until: Option<&str>, model: Option<String>) -> Result<MetricsResult, String> {
    let h = clean_handle(handle);
    if h.is_empty() {
        return Err("Set your X handle in Plan or Studio first.".into());
    }
    let model = model_of(&model);
    let until = until.map(str::to_string).unwrap_or_else(|| day(0));
    let windows = date_windows(since, &until, 7);
    let mut posts: Vec<MetricPost> = Vec::new();
    let mut citations: Vec<String> = Vec::new();
    let mut followers = None;
    for (from, to) in windows {
        let prompt = format!(
            "Use X Search to list EVERY post by @{h} published from {from} up to {to}: original posts and quote posts only.              Do NOT include replies (posts that answer someone, including replies in @{h}'s own threads) and do NOT include reposts.              Search several times with different queries if needed (for example from:{h} -filter:replies, and from:{h} filter:quote) so no original or quote post is missed.              Give each post's full text and engagement, plus the account's current follower count.
             Return JSON: {{\"followers\" (number or null), \"posts\": [{{\"body\", \"url\" (https://x.com/{h}/status/<id>), \"published_at\" (ISO 8601 or null), \"views\", \"likes\", \"replies\", \"reposts\", \"bookmarks\"}}]}}."
        );
        let mut body = build_request(&model, JSON_RULE, &prompt, None, std::slice::from_ref(&h), 6);
        body["tools"][0]["from_date"] = json!(from);
        body["tools"][0]["to_date"] = json!(to);
        let parsed = match call(key, &body).await {
            Ok(resp) => {
                citations.extend(extract_citations(&resp));
                if resp["status"].as_str() == Some("incomplete") || resp["status"].as_str() == Some("failed") {
                    Err("xAI returned an incomplete response".to_string())
                } else {
                    extract_output_text(&resp).and_then(|t| {
                        let v = extract_json_object(&t)?;
                        if !v.get("posts").is_some_and(|p| p.is_array()) {
                            return Err("xAI response did not contain a list of posts".to_string());
                        }
                        parse_metrics(&t, &h)
                    })
                }
            }
            Err(e) => Err(e),
        };
        match parsed {
            Ok(res) => {
                if res.followers.is_some() {
                    followers = res.followers;
                }
                for p in res.posts {
                    let own = url_could_be_own(&p.url, &h);
                    if !own || is_reply_or_repost(&p.body) {
                        continue;
                    }
                    let dup = posts.iter().any(|q| crate::memory::same_post(&q.url, &p.url));
                    if !dup {
                        posts.push(p);
                    }
                }
            }
            Err(e) => {
                // Never report a partial fetch as complete, or the scan would skip this week's posts.
                return Err(format!("Could not read posts from {from} to {to}: {e}"));
            }
        }
    }
    let posts = verify_own_posts(posts, &citations, &h).await;
    Ok(MetricsResult { handle: h, followers, posts, citations, model })
}

/// A status URL whose handle is the owner's, or an /i/status link with no handle (checked against X later).
pub fn url_could_be_own(url: &str, handle: &str) -> bool {
    match crate::x_fetch::parse_post_url(url) {
        Some(r) => r.handle.map(|x| x.eq_ignore_ascii_case(handle)).unwrap_or(true),
        None => false,
    }
}

/// Keeps only posts X's public embed endpoints confirm were written by the owner, the same way
/// grok_viral_discover checks discovered posts. When X cannot answer, a post stays only if its URL names the
/// owner or X Search cited that exact status. Posts X says are missing, or that belong to someone else, go.
pub fn apply_own_post_checks(posts: Vec<MetricPost>, checks: Vec<PostCheck>, citations: &[String], handle: &str) -> Vec<MetricPost> {
    let cited = status_ids_in(citations);
    let mut out = Vec::new();
    for (mut post, check) in posts.into_iter().zip(checks) {
        let parsed = crate::x_fetch::parse_post_url(&post.url);
        let id = parsed.as_ref().map(|r| r.id.clone()).unwrap_or_default();
        let url_handle = parsed.as_ref().and_then(|r| r.handle.clone()).map(|x| clean_handle(&x)).unwrap_or_default();
        match check {
            PostCheck::Found(f) => {
                match f.handle.as_deref().map(clean_handle).filter(|x| !x.is_empty()) {
                    Some(real) if !real.eq_ignore_ascii_case(handle) => continue,
                    Some(real) => post.url = crate::x_fetch::PostRef { handle: Some(real), id: id.clone() }.url(),
                    None if url_handle.is_empty() && !cited.contains(&id) => continue,
                    None => {}
                }
                if f.posted_at.is_some() && post.published_at.is_none() {
                    post.published_at = f.posted_at.clone();
                }
                out.push(post);
            }
            PostCheck::Missing => {}
            PostCheck::Unknown => {
                if url_handle.eq_ignore_ascii_case(handle) || (!id.is_empty() && cited.contains(&id)) {
                    out.push(post);
                }
            }
        }
    }
    out
}

async fn verify_own_posts(posts: Vec<MetricPost>, citations: &[String], handle: &str) -> Vec<MetricPost> {
    let mut checks = Vec::with_capacity(posts.len());
    for chunk in posts.chunks(5) {
        let results = futures_util_join(chunk.iter().map(|p| async move {
            match crate::x_fetch::fetch(&p.url).await {
                Ok(f) if f.source == "syndication" || f.source == "oembed" => PostCheck::Found(f),
                Ok(f) if f.note.as_deref().is_some_and(|n| n.contains("deleted or not public")) => PostCheck::Missing,
                Ok(_) => PostCheck::Unknown,
                Err(_) => PostCheck::Unknown,
            }
        }))
        .await;
        checks.extend(results);
    }
    apply_own_post_checks(posts, checks, citations, handle)
}

/// Replies start with @someone, reposts with "RT @".
pub fn is_reply_or_repost(body: &str) -> bool {
    let b = body.trim_start();
    b.starts_with('@') || b.starts_with("RT @") || b.starts_with("RT@")
}

/// The post with this id in a metrics answer. Any other post is ignored, so numbers never come from a different one.
pub fn pick_post(posts: Vec<MetricPost>, id: &str) -> Option<MetricPost> {
    posts.into_iter().find(|p| crate::x_fetch::parse_post_url(&p.url).is_some_and(|r| r.id == id))
}

/// Current counts of one post, for posts whose views X's public endpoints do not show.
pub async fn post_stats(key: &str, post: &crate::x_fetch::PostRef, model: Option<String>) -> Result<MetricPost, String> {
    let model = model_of(&model);
    let url = post.url();
    let prompt = format!(
        "Use X Search to open this one X post and report its full text and current engagement: {url}\n\
         Return JSON: {{\"posts\": [{{\"body\" (the full text), \"url\" (the same link), \"published_at\" (ISO 8601 or null), \"views\", \"likes\", \"replies\", \"reposts\", \"bookmarks\"}}]}}. Return an empty list if you cannot find that exact post."
    );
    let handles: Vec<String> = post.handle.iter().cloned().collect();
    let resp = call(key, &build_request(&model, JSON_RULE, &prompt, None, &handles, 3)).await?;
    let found = parse_metrics(&extract_output_text(&resp)?, post.handle.as_deref().unwrap_or(""))?;
    pick_post(found.posts, &post.id).ok_or_else(|| "Grok could not find this post.".to_string())
}

/// Generates a structured growth plan bundle (perch.plan.v1 shape) from a live X audit.
pub async fn generate_plan(key: &str, input: PlanGenInput) -> Result<Value, String> {
    let h = clean_handle(&input.handle);
    if h.is_empty() {
        return Err("enter an X handle to build a plan for".into());
    }
    let days = input.target_days.unwrap_or(90).clamp(7, 3650);
    let target = input.target_followers.unwrap_or(100_000);
    let model = model_of(&input.model);
    let weeks = ((days + 6) / 7).clamp(1, 52);
    let start = input.start_followers.map(|f| format!(" (starting from {f} followers)")).unwrap_or_default();
    let backstory = input.backstory.clone().filter(|b| !b.trim().is_empty()).unwrap_or_else(|| "(not provided; infer from the profile)".into());
    let pillars = if input.pillars.is_empty() { "(not provided; propose them from the audit)".to_string() } else { input.pillars.join("; ") };
    let prompt = format!(
        "Use X Search to audit @{h} (profile, bio, recent posts, what performs best). Then build a {days}-day X growth plan to reach {target} followers{start}.\n\
         Creator backstory: {backstory}\nPreferred content pillars: {pillars}\n\
         Base the plan on proven X growth practice: standalone original posts over quote-tweets, strong first lines, no external links or hashtags in the main post (links go in the first reply), space posts about 4 hours apart, reply thoughtfully under bigger accounts, and double down on posts that beat the median by 5x.\n\
         Return JSON exactly like: {{\"schema\": \"perch.plan.v1\", \"plan\": {{\"name\", \"handle\", \"start_date\" (YYYY-MM-DD, today), \"target_days\": {days}, \"start_followers\", \"target_followers\": {target}, \"daily_post_target\", \"daily_reply_cap\", \"backstory\", \"pillars\": [{{\"name\", \"description\"}}] (3-4), \"bios\": [string] (3 options, each <= 160 characters), \"pinned_posts\": [string] (3 pinned intro options, 4 short lines each), \"hooks\": [{{\"pillar\", \"text\"}}] (12 or more)}}, \"milestones\": [{{\"phase\", \"week_number\", \"title\", \"description\", \"target_followers\", \"done\": false, \"sort_order\"}}] ({weeks} weekly milestones across phases), \"voice_samples\": [], \"scout_queries\": [{{\"body\", \"lane\"}}] (4-6 X search queries)}}.\n\
         Also include an \"audit\" object: {{\"summary\", \"bottlenecks\": [string]}}."
    );
    let body = build_request(&model, JSON_RULE, &prompt, Some(&day(-30)), &[], 5);
    let resp = call(key, &body).await?;
    let mut v = extract_json_object(&extract_output_text(&resp)?)?;
    if v.get("plan").is_none() {
        return Err("Grok did not return a plan object".into());
    }
    if v["plan"].get("handle").and_then(|x| x.as_str()).map(|x| x.trim().is_empty()).unwrap_or(true) {
        v["plan"]["handle"] = json!(h);
    }
    if let Some(f) = input.start_followers {
        v["plan"]["start_followers"] = json!(f);
    }
    v["plan"]["target_days"] = json!(days);
    v["plan"]["target_followers"] = json!(target);
    v["schema"] = json!(crate::plans::BUNDLE_SCHEMA);
    let normalized = crate::plans::validate_bundle(&v)?;
    let mut bundle = crate::plans::bundle_from_normalized(&normalized);
    bundle["audit"] = v.get("audit").cloned().unwrap_or(Value::Null);
    bundle["citations"] = json!(extract_citations(&resp));
    bundle["model"] = json!(model);
    Ok(bundle)
}


/// Parses viral discovery results. Drops any item without a real X status URL or text,
/// and skips the creator's own handle. Never invents metrics.
pub fn parse_viral_discover(text: &str, own_handle: &str) -> Result<Vec<ViralPost>, String> {
    let v = extract_json_object(text)?;
    let rows = v.get("posts").and_then(|a| a.as_array()).cloned().unwrap_or_default();
    let own = clean_handle(own_handle);
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for p in rows {
        let url = s(&p, "url");
        let Some(parsed) = crate::x_fetch::parse_post_url(&url) else {
            continue;
        };
        let handle = {
            let h = clean_handle(&s(&p, "handle"));
            if !h.is_empty() {
                h
            } else {
                parsed.handle.as_deref().map(clean_handle).unwrap_or_default()
            }
        };
        if !own.is_empty() && handle.eq_ignore_ascii_case(&own) {
            continue;
        }
        let body = {
            let t = s(&p, "text");
            if !t.is_empty() { t } else { s(&p, "summary") }
        };
        if body.is_empty() {
            continue;
        }
        if !seen.insert(parsed.id.clone()) {
            continue;
        }
        let author = s(&p, "author");
        out.push(ViralPost {
            author: if author.is_empty() { handle.clone() } else { author },
            handle,
            author_followers: n(&p, "author_followers").or_else(|| n(&p, "followers")),
            url: parsed.url(),
            text: body,
            posted_at: opt_str(s(&p, "posted_at")),
            views: n(&p, "views"),
            likes: n(&p, "likes"),
            replies: n(&p, "replies"),
            reposts: n(&p, "reposts"),
            pillar: {
                let pl = s(&p, "pillar");
                if !pl.is_empty() { pl } else { s(&p, "lane") }
            },
            why_trending: s(&p, "why_trending"),
        });
    }
    Ok(out)
}

/// What X's public embed endpoints said about a discovered post.
#[derive(Debug, Clone, PartialEq)]
pub enum PostCheck {
    /// The post exists and is public. Carries the real text and author.
    Found(crate::x_fetch::FetchedPost),
    /// X says the post is deleted, private, or does not exist.
    Missing,
    /// X could not be reached or answered with an error, so nothing is known.
    Unknown,
}

fn status_ids_in(urls: &[String]) -> std::collections::HashSet<String> {
    urls.iter().filter_map(|u| crate::x_fetch::parse_post_url(u).map(|r| r.id)).collect()
}

/// Decides which discovered posts may reach the feed, and replaces model text with the real post text.
///
/// A post stays only if X's embed endpoints confirmed it, or (when those endpoints could not answer)
/// if X Search cited that exact status URL. Posts X says are missing are always dropped.
pub fn apply_post_checks(posts: Vec<ViralPost>, checks: Vec<PostCheck>, citations: &[String], own_handle: &str) -> Vec<ViralPost> {
    let cited = status_ids_in(citations);
    let own = clean_handle(own_handle);
    let mut out = Vec::new();
    for (mut post, check) in posts.into_iter().zip(checks) {
        let id = crate::x_fetch::parse_post_url(&post.url).map(|r| r.id).unwrap_or_default();
        match check {
            PostCheck::Found(f) => {
                if let Some(h) = f.handle.as_deref().map(clean_handle).filter(|h| !h.is_empty()) {
                    if !own.is_empty() && h.eq_ignore_ascii_case(&own) {
                        continue;
                    }
                    if !h.eq_ignore_ascii_case(&post.handle) {
                        post.handle = h.clone();
                        post.url = crate::x_fetch::PostRef { handle: Some(h), id: id.clone() }.url();
                    }
                }
                if !f.author_name.trim().is_empty() {
                    post.author = f.author_name.trim().to_string();
                }
                let real = f.text.trim();
                if !real.is_empty() {
                    // Long posts are cut in embeds; keep the model's fuller copy only if it starts with the real text.
                    let claimed = post.text.trim();
                    let prefix: String = real.trim_end_matches('…').trim_end().chars().take(60).collect();
                    let keep_claimed = f.truncated && !prefix.is_empty() && claimed.starts_with(prefix.as_str());
                    if !keep_claimed {
                        post.text = real.to_string();
                    }
                }
                if f.posted_at.is_some() {
                    post.posted_at = f.posted_at.clone();
                }
                if f.likes.is_some() {
                    post.likes = f.likes;
                }
                if f.replies.is_some() {
                    post.replies = f.replies;
                }
                if f.reposts.is_some() {
                    post.reposts = f.reposts;
                }
                out.push(post);
            }
            PostCheck::Missing => {}
            PostCheck::Unknown => {
                if !id.is_empty() && cited.contains(&id) {
                    out.push(post);
                }
            }
        }
    }
    out
}

async fn verify_viral_posts(posts: Vec<ViralPost>, citations: &[String], own_handle: &str) -> Vec<ViralPost> {
    let checks = futures_checks(&posts).await;
    apply_post_checks(posts, checks, citations, own_handle)
}

/// Checks every discovered post against X's public embed endpoints, a few at a time.
async fn futures_checks(posts: &[ViralPost]) -> Vec<PostCheck> {
    let mut checks = Vec::with_capacity(posts.len());
    for chunk in posts.chunks(5) {
        let results = futures_util_join(chunk.iter().map(|p| async move {
            match crate::x_fetch::fetch(&p.url).await {
                Ok(f) if f.source == "syndication" || f.source == "oembed" => PostCheck::Found(f),
                Ok(f) if f.note.as_deref().is_some_and(|n| n.contains("deleted or not public")) => PostCheck::Missing,
                Ok(_) => PostCheck::Unknown,
                Err(_) => PostCheck::Unknown,
            }
        }))
        .await;
        checks.extend(results);
    }
    checks
}

async fn futures_util_join<F: std::future::Future>(fs: impl Iterator<Item = F>) -> Vec<F::Output> {
    // Small dependency-free join: polls the futures together.
    let mut pending: Vec<std::pin::Pin<Box<F>>> = fs.map(Box::pin).collect();
    let mut done: Vec<Option<F::Output>> = pending.iter().map(|_| None).collect();
    std::future::poll_fn(|cx| {
        let mut all = true;
        for (i, f) in pending.iter_mut().enumerate() {
            if done[i].is_none() {
                match f.as_mut().poll(cx) {
                    std::task::Poll::Ready(v) => done[i] = Some(v),
                    std::task::Poll::Pending => all = false,
                }
            }
        }
        if all { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
    })
    .await;
    done.into_iter().map(|d| d.expect("joined")).collect()
}

pub async fn viral_discover(key: &str, input: ViralDiscoverInput) -> Result<ViralDiscoverResult, String> {
    let hours = input.hours_back.unwrap_or(24).clamp(1, 24 * 7);
    let from = day(-((hours + 23) / 24));
    let model = model_of(&input.model);
    let own = input.handle.as_deref().map(clean_handle).unwrap_or_default();
    let pillars = if input.pillars.is_empty() {
        "(general high-signal creator, tech, business, culture posts)".to_string()
    } else {
        input.pillars.join("; ")
    };
    let watched: Vec<String> = input
        .watched_handles
        .iter()
        .map(|h| clean_handle(h))
        .filter(|h| !h.is_empty())
        .take(20)
        .map(|h| format!("@{h}"))
        .collect();
    let watched_line = if watched.is_empty() {
        String::new()
    } else {
        format!("Also check watched accounts when active: {}.
", watched.join(", "))
    };
    let queries_line = if input.queries.is_empty() {
        String::new()
    } else {
        format!("Helpful searches: {}.
", input.queries.iter().take(10).cloned().collect::<Vec<_>>().join(" | "))
    };
    let prompt = format!(
        "Use X Search to find 8 to 15 recent X posts from the last {hours} hours that are taking off (high views or engagement relative to age and author size) in these topics/pillars: {pillars}.
         {watched_line}{queries_line}         Prefer standalone text posts with a clear, punchy, repeatable structure (strong hook, crisp rhythm, contrast or list or 3-beat punchline) rather than bare links or news headlines.
         Return JSON: {{\"posts\": [{{\"author\", \"handle\", \"author_followers\" (number or null), \"url\" (exact https://x.com/<handle>/status/<id> returned by X Search), \"text\" (the actual post text or accurate excerpt), \"posted_at\" (ISO 8601 or null), \"views\" (number or null), \"likes\" (number or null), \"replies\" (number or null), \"reposts\" (number or null), \"pillar\" (matching pillar name or empty string), \"why_trending\" (short reason)}}]}}.\n\
         Only include posts with a real status URL returned by X Search. Use null for any metric you cannot verify."
    );
    let body = build_request(&model, JSON_RULE, &prompt, Some(&from), &[], 4);
    let resp = call(key, &body).await?;
    let text = extract_output_text(&resp)?;
    let posts = parse_viral_discover(&text, &own)?;
    let citations = extract_citations(&resp);
    let posts = verify_viral_posts(posts, &citations, &own).await;
    Ok(ViralDiscoverResult {
        posts,
        citations,
        model,
        x_posts_fetched: resp["usage"]["server_side_tool_usage_details"]["x_posts_fetched"].as_i64(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn post_stats_only_accept_the_requested_post() {
        let r = parse_metrics(r#"{"posts": [{"url": "https://x.com/a/status/11", "views": 5}, {"url": "https://twitter.com/b/status/22?s=20", "views": "1.2K"}]}"#, "b").unwrap();
        assert_eq!(pick_post(r.posts, "22").unwrap().views, Some(1200));
        let r = parse_metrics(r#"{"posts": [{"url": "https://x.com/a/status/11", "views": 5}]}"#, "b").unwrap();
        assert!(pick_post(r.posts, "22").is_none());
    }

    #[test]
    fn extracts_output_text_from_message_items() {
        let resp = json!({
            "output": [
                {"type": "reasoning", "summary": []},
                {"type": "custom_tool_call", "name": "x_keyword_search"},
                {"type": "message", "role": "assistant", "content": [
                    {"type": "output_text", "text": "{\"topics\": [],"},
                    {"type": "output_text", "text": " \"posts\": []}"}
                ]}
            ],
            "citations": ["https://x.com/a/status/1"]
        });
        assert_eq!(extract_output_text(&resp).unwrap(), "{\"topics\": [], \"posts\": []}");
        assert_eq!(extract_citations(&resp), vec!["https://x.com/a/status/1"]);
        assert!(extract_output_text(&json!({"output": []})).is_err());
    }

    #[test]
    fn finds_json_inside_fences_and_prose() {
        let v = extract_json_object("Here you go:\n```json\n{\"a\": \"brace } inside\", \"b\": {\"c\": 1}}\n```\nthanks").unwrap();
        assert_eq!(v["b"]["c"], 1);
        assert!(extract_json_object("no json here").is_err());
        assert!(extract_json_object("{\"a\": ").is_err());
    }

    #[test]
    fn parses_scout_posts_and_counts() {
        let (topics, posts) = parse_scout(
            "```json\n{\"topics\":[{\"title\":\"AI limits\",\"summary\":\"s\",\"why_it_matters\":\"w\"}],\"posts\":[{\"author\":\"A\",\"handle\":\"alice\",\"url\":\"https://x.com/alice/status/1\",\"summary\":\"post\",\"views\":\"12.3K\",\"suggested_quote_angle\":\"q\"},{\"author\":\"empty\"}]}\n```",
        )
        .unwrap();
        assert_eq!(topics.len(), 1);
        assert_eq!(posts.len(), 1);
        assert_eq!(posts[0].handle, "@alice");
        assert_eq!(posts[0].views, Some(12300));
    }

    #[test]
    fn parses_engage_items_and_drops_unusable_ones() {
        let items = parse_engage(
            r#"{"items":[
                {"handle":"@big","followers":"1.2M","url":"https://x.com/big/status/9","text":"hello","suggested_angle":"a"},
                {"handle":"me","url":"https://x.com/me/status/8","text":"my own post"},
                {"handle":"nolink","url":"https://x.com/nolink","text":"no post id"},
                {"handle":"evil","url":"https://x.com.evil.com/a/status/1","text":"wrong site"},
                {"handle":"empty","url":"https://x.com/empty/status/7"}
            ]}"#,
            "Me",
        )
        .unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!((items[0].handle.as_str(), items[0].followers), ("big", Some(1_200_000)));
        assert!(parse_engage(r#"{"items":[]}"#, "").unwrap().is_empty());
    }

    #[test]
    fn parses_audit_and_metrics() {
        let a = parse_audit(r#"{"followers":"3,328","recent_themes":["a","b"],"top_post":{"text":"hi","url":"u"},"bottlenecks":["x"]}"#, "bob").unwrap();
        assert_eq!(a.handle, "bob");
        assert_eq!(a.followers, Some(3328));
        assert_eq!(a.top_post, "hi");
        let m = parse_metrics(r#"{"followers": 3400, "posts": [{"body": "p", "views": 10, "published_at": "2026-12-24T10:00:00Z"}]}"#, "bob").unwrap();
        assert_eq!(m.posts.len(), 1);
        assert_eq!(m.posts[0].views, Some(10));
    }

    #[test]
    fn request_uses_documented_x_search_shape() {
        let b = build_request("grok-4.7", "sys", "hello", Some("2026-12-24"), &["JSDevlife".into()], 3);
        assert_eq!(b["tools"][0]["type"], "x_search");
        assert_eq!(b["tools"][0]["from_date"], "2026-12-24");
        assert_eq!(b["tools"][0]["allowed_x_handles"][0], "JSDevlife");
        assert_eq!(b["store"], false);
        assert_eq!(b["input"][1]["content"], "hello");
        let to = b["tools"][0]["to_date"].as_str().unwrap();
        assert_eq!(to.len(), 10);
    }


    #[test]
    fn parses_viral_discover_and_filters_invalid_or_own() {
        let posts = parse_viral_discover(
            r#"{"posts":[
                {"author":"Jane","handle":"@jane","author_followers":"25K","url":"https://x.com/jane/status/1900000000000000010?s=20","text":"Beat one.\nBeat two.\nVerdict.","views":"1.2M","likes":14000,"replies":null,"reposts":"2.1K","pillar":"Builders","why_trending":"fast velocity"},
                {"author":"Dup","handle":"jane","url":"https://twitter.com/jane/status/1900000000000000010","text":"Duplicate id"},
                {"author":"Me","handle":"@owner","url":"https://x.com/owner/status/1900000000000000011","text":"My own post"},
                {"author":"NoUrl","handle":"bob","url":"https://x.com/bob","text":"Not a status url"},
                {"author":"Empty","handle":"sam","url":"https://x.com/sam/status/1900000000000000012","text":""}
            ]}"#,
            "owner",
        )
        .unwrap();
        assert_eq!(posts.len(), 1);
        assert_eq!(posts[0].handle, "jane");
        assert_eq!(posts[0].url, "https://x.com/jane/status/1900000000000000010");
        assert_eq!(posts[0].author_followers, Some(25_000));
        assert_eq!(posts[0].views, Some(1_200_000));
        assert_eq!(posts[0].likes, Some(14_000));
        assert_eq!(posts[0].replies, None);
        assert_eq!(posts[0].reposts, Some(2_100));
    }

    #[test]
    fn verified_posts_use_real_text_and_unverified_ones_need_a_citation() {
        let mk = |handle: &str, id: &str, text: &str| ViralPost {
            author: "Claimed".into(),
            handle: handle.into(),
            url: format!("https://x.com/{handle}/status/{id}"),
            text: text.into(),
            likes: Some(5),
            ..Default::default()
        };
        let posts = vec![
            mk("jane", "1900000000000000021", "Invented text"),
            mk("bob", "1900000000000000022", "Hallucinated post"),
            mk("kim", "1900000000000000023", "Cited post"),
            mk("lee", "1900000000000000024", "Uncited and unreachable"),
        ];
        let found = crate::x_fetch::FetchedPost {
            id: "1900000000000000021".into(),
            handle: Some("jane".into()),
            author_name: "Jane Real".into(),
            text: "Real text from X".into(),
            likes: Some(900),
            source: "syndication".into(),
            ..Default::default()
        };
        let checks = vec![PostCheck::Found(found), PostCheck::Missing, PostCheck::Unknown, PostCheck::Unknown];
        let citations = vec!["https://x.com/kim/status/1900000000000000023".to_string()];
        let out = apply_post_checks(posts, checks, &citations, "");
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].text, "Real text from X");
        assert_eq!(out[0].author, "Jane Real");
        assert_eq!(out[0].likes, Some(900));
        assert_eq!(out[1].handle, "kim");
    }

    #[test]
    fn date_windows_cover_the_range_in_weeks() {
        let w = date_windows("2026-12-01T10:00:00Z", "2026-12-20", 7);
        assert_eq!(w, vec![("2026-12-01".into(), "2026-12-08".into()), ("2026-12-08".into(), "2026-12-15".into()), ("2026-12-15".into(), "2026-12-21".into())]);
        assert_eq!(date_windows("2026-12-20", "2026-12-20", 7).len(), 1);
        assert!(is_reply_or_repost("@bob thanks"));
        assert!(is_reply_or_repost("RT @bob: hi"));
        assert!(!is_reply_or_repost("I've lived on 3 continents"));
    }

    fn cleans_handles() {
        assert_eq!(clean_handle(" @JSDevlife! "), "JSDevlife");
    }
}
