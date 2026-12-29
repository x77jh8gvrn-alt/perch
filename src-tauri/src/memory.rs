//! Long-Term Learning Memory: post-mortems of single posts, and the playbook rules learned from them.
//! Shared by the Tauri commands and perch-cli. storage.ts mirrors this for the browser preview.

use crate::x_fetch::parse_post_url;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Map, Value};

pub const OUTCOMES: &[&str] = &["flop", "winner", "note"];
pub const POLARITIES: &[&str] = &["avoid", "repeat", "experiment"];
pub const TRIGGERS: &[&str] = &["none", "share_cta", "long_fold", "keywords"];
pub const CONFIDENCES: &[&str] = &["emerging", "proven", "retired"];
pub const GLOBAL: &str = "global";
/// An emerging rule becomes proven at this many posts.
pub const PROVEN_AT: i64 = 2;

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn check(what: &str, value: &str, allowed: &[&str]) -> Result<(), String> {
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(format!("{what} must be one of {}, got '{value}'", allowed.join(", ")))
    }
}

fn given_id(input: &Map<String, Value>) -> Option<String> {
    input.get("id").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// A field from the input, or the stored one, or the default.
fn text(input: &Map<String, Value>, old: Option<&Value>, key: &str, default: &str) -> String {
    match input.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        _ => old.and_then(|o| o[key].as_str()).unwrap_or(default).to_string(),
    }
}

fn count(input: &Map<String, Value>, old: Option<&Value>, key: &str, default: i64) -> Result<i64, String> {
    let n = match input.get(key) {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f.round() as i64)).unwrap_or(default),
        _ => old.and_then(|o| o[key].as_i64()).unwrap_or(default),
    };
    if n < 0 {
        return Err(format!("{key} cannot be negative"));
    }
    Ok(n)
}

/// True when two links or ids mean the same post, whatever the link looks like.
pub fn same_post(a: &str, b: &str) -> bool {
    let key = |v: &str| parse_post_url(v).map(|p| p.id).unwrap_or_else(|| v.trim().to_string());
    !a.trim().is_empty() && key(a) == key(b)
}

// ---- Post-mortems ----

const LEARNING_COLS: &str = "id, post_id, post_url, post_excerpt, pillar, outcome, views, median_views, audience_fit, hook_and_fold, media_and_format, cta_and_tone, timing, summary, next_time, created_at, updated_at";

fn learning_json(r: &Row) -> rusqlite::Result<Value> {
    let mut out = Map::new();
    for (i, key) in LEARNING_COLS.split(", ").enumerate() {
        out.insert(
            key.to_string(),
            match key {
                "views" | "median_views" => json!(r.get::<_, i64>(i)?),
                "post_id" => json!(r.get::<_, Option<String>>(i)?),
                _ => json!(r.get::<_, String>(i)?),
            },
        );
    }
    Ok(Value::Object(out))
}

/// Every post-mortem, newest first.
pub fn list_learnings(conn: &Connection) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {LEARNING_COLS} FROM post_learnings ORDER BY created_at DESC, id ASC"))
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], learning_json).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Creates a post-mortem, or updates only the given fields of an existing one. Without an id, the post-mortem
/// already saved for the same post is updated, so running the same audit twice adds nothing. Notes always stay separate.
pub fn upsert_learning(conn: &Connection, input: &Map<String, Value>) -> Result<Value, String> {
    let id = given_id(input);
    let all = list_learnings(conn)?;
    let post_id: Option<String> = match input.get("post_id") {
        Some(Value::String(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    };
    let url = input.get("post_url").and_then(Value::as_str).unwrap_or("");
    let old = match &id {
        Some(id) => all.iter().find(|l| l["id"] == *id),
        None if input.get("outcome").and_then(Value::as_str) == Some("note") => None,
        None => all.iter().find(|l| {
            l["outcome"] != "note" && ((post_id.is_some() && l["post_id"].as_str() == post_id.as_deref()) || same_post(url, l["post_url"].as_str().unwrap_or("")))
        }),
    };
    let outcome = text(input, old, "outcome", "");
    check("outcome", &outcome, OUTCOMES)?;
    let summary = text(input, old, "summary", "");
    if summary.is_empty() {
        return Err("post-mortem summary is empty".into());
    }
    let post_id = post_id.or_else(|| old.and_then(|o| o["post_id"].as_str()).map(str::to_string));
    let ts = now();
    let id = old.and_then(|o| o["id"].as_str()).map(str::to_string).or(id).unwrap_or_else(|| format!("lesson-{}", uuid::Uuid::new_v4()));
    conn.execute(
        &format!(
            "INSERT INTO post_learnings ({LEARNING_COLS})
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
             ON CONFLICT(id) DO UPDATE SET post_id = excluded.post_id, post_url = excluded.post_url, post_excerpt = excluded.post_excerpt,
               pillar = excluded.pillar, outcome = excluded.outcome, views = excluded.views, median_views = excluded.median_views,
               audience_fit = excluded.audience_fit, hook_and_fold = excluded.hook_and_fold, media_and_format = excluded.media_and_format,
               cta_and_tone = excluded.cta_and_tone, timing = excluded.timing, summary = excluded.summary,
               next_time = excluded.next_time, updated_at = excluded.updated_at"
        ),
        params![
            id,
            post_id,
            text(input, old, "post_url", ""),
            text(input, old, "post_excerpt", ""),
            text(input, old, "pillar", ""),
            outcome,
            count(input, old, "views", 0)?,
            count(input, old, "median_views", 0)?,
            text(input, old, "audience_fit", ""),
            text(input, old, "hook_and_fold", ""),
            text(input, old, "media_and_format", ""),
            text(input, old, "cta_and_tone", ""),
            text(input, old, "timing", ""),
            summary,
            text(input, old, "next_time", ""),
            text(input, old, "created_at", &ts),
            ts
        ],
    )
    .map_err(|e| e.to_string())?;
    list_learnings(conn)?.into_iter().find(|l| l["id"] == id).ok_or_else(|| "post-mortem vanished after write".to_string())
}

pub fn delete_learning(conn: &Connection, id: &str) -> Result<(), String> {
    match conn.execute("DELETE FROM post_learnings WHERE id = ?1", [id]).map_err(|e| e.to_string())? {
        0 => Err(format!("no post-mortem with id '{id}'")),
        _ => Ok(()),
    }
}

// ---- Playbook rules ----

const RULE_COLS: &str = "id, polarity, scope, rule, rationale, trigger_type, trigger_value, confidence, evidence_count, evidence_post_urls, created_at, updated_at, origin";

fn rule_json(r: &Row) -> rusqlite::Result<Value> {
    let mut out = Map::new();
    for (i, key) in RULE_COLS.split(", ").enumerate() {
        out.insert(
            key.to_string(),
            match key {
                "evidence_count" => json!(r.get::<_, i64>(i)?),
                // Stored as JSON text, handed out as a list.
                "evidence_post_urls" => json!(serde_json::from_str::<Vec<String>>(&r.get::<_, String>(i)?).unwrap_or_default()),
                _ => json!(r.get::<_, String>(i)?),
            },
        );
    }
    Ok(Value::Object(out))
}

/// Every rule: proven, then emerging, then retired, each with the best supported first.
pub fn list_rules(conn: &Connection) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {RULE_COLS} FROM learning_rules
             ORDER BY CASE confidence WHEN 'proven' THEN 0 WHEN 'emerging' THEN 1 ELSE 2 END, evidence_count DESC, updated_at DESC, id ASC"
        ))
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], rule_json).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn get_rule(conn: &Connection, id: &str) -> Result<Value, String> {
    conn.query_row(&format!("SELECT {RULE_COLS} FROM learning_rules WHERE id = ?1"), [id], rule_json)
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("no rule with id '{id}'"))
}

/// The same words, whatever the case and punctuation.
fn rule_key(rule: &str) -> String {
    rule.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Accepts a list or its JSON text. Two links to the same post are kept once.
fn evidence(value: Option<&Value>) -> Result<Option<Vec<String>>, String> {
    let list = match value {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) => serde_json::from_str::<Vec<String>>(s).map_err(|_| "evidence_post_urls must be a JSON list of links".to_string())?,
        Some(v) => serde_json::from_value::<Vec<String>>(v.clone()).map_err(|_| "evidence_post_urls must be a list of links".to_string())?,
    };
    let mut out: Vec<String> = Vec::new();
    for e in list.iter().map(|e| e.trim()).filter(|e| !e.is_empty()) {
        if !out.iter().any(|o| same_post(o, e)) {
            out.push(e.to_string());
        }
    }
    Ok(Some(out))
}

/// The rule already saved with the same words, polarity and scope.
pub fn find_duplicate(conn: &Connection, polarity: &str, scope: &str, rule: &str) -> Result<Option<Value>, String> {
    let key = rule_key(rule);
    Ok(list_rules(conn)?.into_iter().find(|r| r["polarity"] == polarity && r["scope"] == scope && rule_key(r["rule"].as_str().unwrap_or("")) == key))
}

/// Creates a rule, or updates only the given fields of an existing one. A new rule that repeats a saved one
/// word for word strengthens that rule instead, so the playbook never holds the same rule twice.
pub fn upsert_rule(conn: &Connection, input: &Map<String, Value>) -> Result<Value, String> {
    let id = given_id(input);
    let old = match &id {
        Some(id) => list_rules(conn)?.into_iter().find(|r| r["id"] == *id),
        None => None,
    };
    let old = old.as_ref();
    let polarity = text(input, old, "polarity", "");
    check("polarity", &polarity, POLARITIES)?;
    let mut scope = text(input, old, "scope", GLOBAL);
    if scope.is_empty() || scope.eq_ignore_ascii_case(GLOBAL) {
        scope = GLOBAL.into();
    }
    let rule = text(input, old, "rule", "");
    if rule_key(&rule).is_empty() {
        return Err("rule text is empty".into());
    }
    let trigger = text(input, old, "trigger_type", "none");
    check("trigger", &trigger, TRIGGERS)?;
    if trigger != "none" && polarity != "avoid" {
        return Err("a Memory Guard trigger only works on an avoid rule".into());
    }
    // Only keywords triggers use the value.
    let words = if trigger == "keywords" { text(input, old, "trigger_value", "") } else { String::new() };
    if trigger == "keywords" && words.split(',').all(|w| w.trim().is_empty()) {
        return Err("a keywords trigger needs at least one phrase".into());
    }
    let links = evidence(input.get("evidence_post_urls"))?;
    if id.is_none() {
        if let Some(same) = find_duplicate(conn, &polarity, &scope, &rule)? {
            let same_id = same["id"].as_str().unwrap_or("").to_string();
            let links = links.unwrap_or_default();
            if links.is_empty() {
                return Ok(same);
            }
            let mut saved = same;
            for link in &links {
                saved = strengthen_rule(conn, &same_id, Some(link))?;
            }
            return Ok(saved);
        }
    }
    let links = links.unwrap_or_else(|| old.and_then(|o| serde_json::from_value(o["evidence_post_urls"].clone()).ok()).unwrap_or_default());
    // A rule is never backed by fewer posts than it links to.
    let evidence_count = count(input, old, "evidence_count", 1)?.max(1).max(links.len() as i64);
    let confidence = text(input, old, "confidence", if evidence_count >= PROVEN_AT { "proven" } else { "emerging" });
    check("confidence", &confidence, CONFIDENCES)?;
    let ts = now();
    let id = id.unwrap_or_else(|| format!("rule-{}", uuid::Uuid::new_v4()));
    conn.execute(
        &format!(
            "INSERT INTO learning_rules ({RULE_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(id) DO UPDATE SET polarity = excluded.polarity, scope = excluded.scope, rule = excluded.rule,
               rationale = excluded.rationale, trigger_type = excluded.trigger_type, trigger_value = excluded.trigger_value,
               confidence = excluded.confidence, evidence_count = excluded.evidence_count,
               evidence_post_urls = excluded.evidence_post_urls, updated_at = excluded.updated_at,
               origin = excluded.origin"
        ),
        params![
            id,
            polarity,
            scope,
            rule,
            text(input, old, "rationale", ""),
            trigger,
            words,
            confidence,
            evidence_count,
            json!(links).to_string(),
            text(input, old, "created_at", &ts),
            ts,
            text(input, old, "origin", "")
        ],
    )
    .map_err(|e| e.to_string())?;
    get_rule(conn, &id)
}

/// One more post confirms the rule. A post that already backs it is not counted twice. An emerging rule
/// becomes proven at 2, and a retired rule stays retired until it is restored.
pub fn strengthen_rule(conn: &Connection, id: &str, link: Option<&str>) -> Result<Value, String> {
    let rule = get_rule(conn, id)?;
    let mut links: Vec<String> = serde_json::from_value(rule["evidence_post_urls"].clone()).unwrap_or_default();
    if let Some(link) = link.map(str::trim).filter(|l| !l.is_empty()) {
        if links.iter().any(|l| same_post(l, link)) {
            return Ok(rule);
        }
        links.push(link.to_string());
    }
    conn.execute(
        "UPDATE learning_rules SET evidence_count = evidence_count + 1, evidence_post_urls = ?2, updated_at = ?3,
           confidence = CASE WHEN confidence = 'emerging' AND evidence_count + 1 >= ?4 THEN 'proven' ELSE confidence END
         WHERE id = ?1",
        params![id, json!(links).to_string(), now(), PROVEN_AT],
    )
    .map_err(|e| e.to_string())?;
    get_rule(conn, id)
}

pub fn set_rule_confidence(conn: &Connection, id: &str, confidence: &str) -> Result<Value, String> {
    check("confidence", confidence, CONFIDENCES)?;
    conn.execute("UPDATE learning_rules SET confidence = ?2, updated_at = ?3 WHERE id = ?1", params![id, confidence, now()])
        .map_err(|e| e.to_string())?;
    get_rule(conn, id)
}

/// Back from retired, at the confidence its evidence supports.
pub fn restore_rule(conn: &Connection, id: &str) -> Result<Value, String> {
    let n = get_rule(conn, id)?["evidence_count"].as_i64().unwrap_or(1);
    set_rule_confidence(conn, id, if n >= PROVEN_AT { "proven" } else { "emerging" })
}

pub fn delete_rule(conn: &Connection, id: &str) -> Result<(), String> {
    match conn.execute("DELETE FROM learning_rules WHERE id = ?1", [id]).map_err(|e| e.to_string())? {
        0 => Err(format!("no rule with id '{id}'")),
        _ => Ok(()),
    }
}

/// Accepts a full id or a unique prefix of one.
pub fn resolve_rule(conn: &Connection, key: &str) -> Result<String, String> {
    crate::rhythm::resolve(list_rules(conn)?, "rule", key)
}

pub fn resolve_learning(conn: &Connection, key: &str) -> Result<String, String> {
    crate::rhythm::resolve(list_learnings(conn)?, "post-mortem", key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        db::init(&conn).unwrap();
        conn
    }

    fn obj(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn a_post_has_one_post_mortem_and_notes_stay_separate() {
        let conn = mem();
        let a = upsert_learning(&conn, &obj(json!({ "post_url": "https://x.com/me/status/2136803580250055087?s=46", "outcome": "flop", "summary": "Wrong audience", "views": 58, "median_views": 400, "timing": "Boxing Day" }))).unwrap();
        assert_eq!((a["views"].as_i64(), a["median_views"].as_i64(), a["post_id"].is_null()), (Some(58), Some(400), true));
        let b = upsert_learning(&conn, &obj(json!({ "post_url": "https://twitter.com/i/status/2136803580250055087", "outcome": "flop", "summary": "Wrong audience and a share CTA" }))).unwrap();
        assert_eq!(b["id"], a["id"], "the same post is updated");
        assert_eq!((b["timing"].as_str(), b["views"].as_i64()), (Some("Boxing Day"), Some(58)), "fields that were not given stay");
        assert_eq!(b["created_at"], a["created_at"]);
        for _ in 0..2 {
            upsert_learning(&conn, &obj(json!({ "post_url": "https://x.com/me/status/2136803580250055087", "outcome": "note", "summary": "A thought" }))).unwrap();
        }
        assert_eq!(list_learnings(&conn).unwrap().len(), 3);
        // Two post-mortems without any post do not count as the same post.
        upsert_learning(&conn, &obj(json!({ "outcome": "flop", "summary": "One" }))).unwrap();
        upsert_learning(&conn, &obj(json!({ "outcome": "flop", "summary": "Two" }))).unwrap();
        assert_eq!(list_learnings(&conn).unwrap().len(), 5);
        let c = upsert_learning(&conn, &obj(json!({ "post_id": 7, "outcome": "winner", "summary": "Hook" }))).unwrap();
        assert_eq!(upsert_learning(&conn, &obj(json!({ "post_id": "7", "outcome": "winner", "summary": "Hook 2" }))).unwrap()["id"], c["id"]);
        delete_learning(&conn, c["id"].as_str().unwrap()).unwrap();
        assert!(delete_learning(&conn, c["id"].as_str().unwrap()).is_err());
    }

    #[test]
    fn post_mortems_reject_bad_values() {
        let conn = mem();
        for bad in [
            json!({ "outcome": "meh", "summary": "s" }),
            json!({ "summary": "s" }),
            json!({ "outcome": "flop", "summary": "  " }),
            json!({ "outcome": "flop", "summary": "s", "views": -1 }),
        ] {
            assert!(upsert_learning(&conn, &obj(bad.clone())).is_err(), "{bad}");
        }
        assert!(list_learnings(&conn).unwrap().is_empty());
    }

    #[test]
    fn rules_strengthen_and_promote_without_counting_a_post_twice() {
        let conn = mem();
        let r = upsert_rule(&conn, &obj(json!({ "polarity": "avoid", "rule": "Never beg for shares.", "trigger_type": "share_cta", "evidence_post_urls": ["https://x.com/me/status/1990000000000000001"] }))).unwrap();
        let id = r["id"].as_str().unwrap();
        assert_eq!((r["scope"].as_str(), r["confidence"].as_str(), r["evidence_count"].as_i64()), (Some("global"), Some("emerging"), Some(1)));
        let same = strengthen_rule(&conn, id, Some("https://twitter.com/me/status/1990000000000000001?s=20")).unwrap();
        assert_eq!((same["evidence_count"].as_i64(), same["confidence"].as_str()), (Some(1), Some("emerging")));
        let up = strengthen_rule(&conn, id, Some("https://x.com/me/status/1990000000000000002")).unwrap();
        assert_eq!((up["evidence_count"].as_i64(), up["confidence"].as_str()), (Some(2), Some("proven")));
        assert_eq!(up["evidence_post_urls"].as_array().unwrap().len(), 2);
        assert_eq!(strengthen_rule(&conn, id, None).unwrap()["evidence_count"], 3);
        assert_eq!(set_rule_confidence(&conn, id, "retired").unwrap()["confidence"], "retired");
        assert_eq!(strengthen_rule(&conn, id, None).unwrap()["confidence"], "retired", "only restoring brings a rule back");
        assert_eq!(restore_rule(&conn, id).unwrap()["confidence"], "proven");
        assert!(set_rule_confidence(&conn, id, "sure").is_err());
        assert!(set_rule_confidence(&conn, "missing", "proven").is_err());
        assert!(strengthen_rule(&conn, "missing", None).is_err());
        delete_rule(&conn, id).unwrap();
        assert!(delete_rule(&conn, id).is_err());
    }

    #[test]
    fn the_same_rule_is_never_saved_twice() {
        let conn = mem();
        let input = |url: &str| obj(json!({ "polarity": "avoid", "rule": "Avoid white-background product photos", "evidence_post_urls": [url] }));
        let a = upsert_rule(&conn, &input("https://x.com/me/status/1990000000000000001")).unwrap();
        let mut again = input("https://x.com/me/status/1990000000000000002");
        again.insert("rule".into(), json!("avoid white background product photos!"));
        let b = upsert_rule(&conn, &again).unwrap();
        assert_eq!((b["id"].clone(), b["evidence_count"].as_i64(), b["confidence"].as_str()), (a["id"].clone(), Some(2), Some("proven")));
        assert_eq!(upsert_rule(&conn, &again).unwrap()["evidence_count"], 2);
        // Another scope or polarity is another rule.
        again.insert("scope".into(), json!("Family"));
        upsert_rule(&conn, &again).unwrap();
        assert_eq!(list_rules(&conn).unwrap().len(), 2);
    }

    #[test]
    fn rules_validate_and_update_partially() {
        let conn = mem();
        for bad in [
            json!({ "polarity": "never", "rule": "r" }),
            json!({ "polarity": "avoid", "rule": " . " }),
            json!({ "polarity": "avoid", "rule": "r", "trigger_type": "magic" }),
            json!({ "polarity": "avoid", "rule": "r", "trigger_type": "keywords", "trigger_value": " , " }),
            json!({ "polarity": "repeat", "rule": "r", "trigger_type": "share_cta" }),
            json!({ "polarity": "avoid", "rule": "r", "confidence": "sure" }),
            json!({ "polarity": "avoid", "rule": "r", "evidence_post_urls": "nope" }),
        ] {
            assert!(upsert_rule(&conn, &obj(bad.clone())).is_err(), "{bad}");
        }
        assert!(list_rules(&conn).unwrap().is_empty());
        let r = upsert_rule(&conn, &obj(json!({ "id": "rule-1", "polarity": "avoid", "scope": "GLOBAL", "rule": "No hype", "trigger_type": "keywords", "trigger_value": "game changer, insane", "evidence_post_urls": "[\"12\"]" }))).unwrap();
        assert_eq!((r["id"].as_str(), r["scope"].as_str(), r["evidence_post_urls"][0].as_str()), (Some("rule-1"), Some("global"), Some("12")));
        let e = upsert_rule(&conn, &obj(json!({ "id": "rule-1", "rationale": "Reads like an ad" }))).unwrap();
        assert_eq!((e["trigger_value"].as_str(), e["rule"].as_str(), e["evidence_count"].as_i64()), (Some("game changer, insane"), Some("No hype"), Some(1)));
        let e = upsert_rule(&conn, &obj(json!({ "id": "rule-1", "polarity": "repeat", "trigger_type": "none" }))).unwrap();
        assert_eq!(e["trigger_value"], "");
        assert_eq!(resolve_rule(&conn, "rule").unwrap(), "rule-1");
    }

    #[test]
    fn memory_is_in_the_backup() {
        let conn = mem();
        upsert_rule(&conn, &obj(json!({ "polarity": "repeat", "rule": "Open on a number" }))).unwrap();
        upsert_learning(&conn, &obj(json!({ "outcome": "note", "summary": "s" }))).unwrap();
        let all = db::export_all(&conn).unwrap();
        assert_eq!(all["learning_rules"].as_array().unwrap().len(), 1);
        assert_eq!(all["post_learnings"].as_array().unwrap().len(), 1);
    }
}
