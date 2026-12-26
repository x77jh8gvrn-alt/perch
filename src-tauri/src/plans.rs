//! Growth plan bundles: import/export of a portable JSON plan ("perch.plan.v1").
//! Bundles never contain API keys; any key-like field is rejected on import.

use rusqlite::Connection;
use serde_json::{json, Map, Value};

pub const BUNDLE_SCHEMA: &str = "perch.plan.v1";

const SECRET_KEY_MARKERS: &[&str] = &["api_key", "apikey", "secret", "token", "password", "authorization", "credential"];

fn reject_secrets(v: &Value, path: &str) -> Result<(), String> {
    match v {
        Value::Object(map) => {
            for (k, child) in map {
                let lower = k.to_lowercase();
                if SECRET_KEY_MARKERS.iter().any(|m| lower.contains(m)) {
                    return Err(format!("plan bundle must not contain secrets (found '{k}' at {path})"));
                }
                reject_secrets(child, &format!("{path}.{k}"))?;
            }
            Ok(())
        }
        Value::Array(items) => {
            for (i, child) in items.iter().enumerate() {
                reject_secrets(child, &format!("{path}[{i}]"))?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

fn str_field(obj: &Map<String, Value>, key: &str, default: &str) -> String {
    match obj.get(key) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => default.to_string(),
    }
}

fn int_field(obj: &Map<String, Value>, key: &str, default: i64) -> i64 {
    match obj.get(key) {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f.round() as i64)).unwrap_or(default),
        Some(Value::String(s)) => s.trim().replace(',', "").parse::<i64>().unwrap_or(default),
        _ => default,
    }
}

fn is_iso_day(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
        && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

/// Normalizes pillars to [{name, description}].
fn norm_pillars(v: Option<&Value>) -> Vec<Value> {
    v.and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|p| match p {
                    Value::String(s) if !s.trim().is_empty() => Some(json!({"name": s.trim(), "description": ""})),
                    Value::Object(o) => {
                        let name = str_field(o, "name", "");
                        if name.trim().is_empty() {
                            None
                        } else {
                            Some(json!({"name": name.trim(), "description": str_field(o, "description", "")}))
                        }
                    }
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Normalizes hooks to [{pillar, text, title?}].
fn norm_hooks(v: Option<&Value>) -> Vec<Value> {
    v.and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|h| match h {
                    Value::String(s) if !s.trim().is_empty() => Some(json!({"pillar": "", "text": s.trim()})),
                    Value::Object(o) => {
                        let text = str_field(o, "text", str_field(o, "hook", "").as_str());
                        if text.trim().is_empty() {
                            None
                        } else {
                            let mut m = json!({"pillar": str_field(o, "pillar", ""), "text": text.trim()});
                            let title = str_field(o, "title", "");
                            if !title.is_empty() {
                                m["title"] = Value::String(title);
                            }
                            Some(m)
                        }
                    }
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default()
}

fn norm_strings(v: Option<&Value>) -> Vec<Value> {
    v.and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| match s {
                    Value::String(t) if !t.trim().is_empty() => Some(Value::String(t.trim().to_string())),
                    Value::Object(o) => {
                        let t = str_field(o, "text", "");
                        if t.trim().is_empty() { None } else { Some(Value::String(t.trim().to_string())) }
                    }
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Debug)]
pub struct NormalizedBundle {
    pub plan: Map<String, Value>,
    pub milestones: Vec<Map<String, Value>>,
    pub voice_samples: Vec<String>,
    pub scout_queries: Vec<(String, Option<String>)>,
}

/// Validates and normalizes a bundle. Accepts a JSON string or object.
pub fn validate_bundle(input: &Value) -> Result<NormalizedBundle, String> {
    let root = match input {
        Value::String(s) => serde_json::from_str::<Value>(s).map_err(|e| format!("invalid JSON: {e}"))?,
        other => other.clone(),
    };
    let root = root.as_object().ok_or("plan bundle must be a JSON object")?;
    reject_secrets(&Value::Object(root.clone()), "$")?;
    if let Some(schema) = root.get("schema").and_then(|s| s.as_str()) {
        if schema != BUNDLE_SCHEMA {
            return Err(format!("unsupported plan schema '{schema}' (expected {BUNDLE_SCHEMA})"));
        }
    }
    // Allow either {plan: {...}} or a flat plan object.
    let plan_obj = match root.get("plan") {
        Some(Value::Object(p)) => p.clone(),
        Some(_) => return Err("'plan' must be an object".into()),
        None => root.clone(),
    };

    let handle = str_field(&plan_obj, "handle", "").trim().trim_start_matches('@').to_string();
    let start_date = str_field(&plan_obj, "start_date", "");
    if !start_date.is_empty() && !is_iso_day(&start_date) {
        return Err(format!("start_date must be YYYY-MM-DD (got '{start_date}')"));
    }
    let target_days = int_field(&plan_obj, "target_days", 90);
    if !(1..=3650).contains(&target_days) {
        return Err("target_days must be between 1 and 3650".into());
    }
    let start_followers = int_field(&plan_obj, "start_followers", 0);
    let target_followers = int_field(&plan_obj, "target_followers", 0);
    if start_followers < 0 || target_followers <= 0 {
        return Err("target_followers must be greater than 0 and start_followers cannot be negative".into());
    }
    let name = {
        let n = str_field(&plan_obj, "name", "");
        if n.trim().is_empty() {
            if handle.is_empty() { "Growth plan".to_string() } else { format!("@{handle} → {} followers", target_followers) }
        } else {
            n
        }
    };

    let mut plan = Map::new();
    plan.insert("name".into(), json!(name));
    plan.insert("handle".into(), json!(handle));
    plan.insert(
        "start_date".into(),
        json!(if start_date.is_empty() { chrono::Local::now().format("%Y-%m-%d").to_string() } else { start_date }),
    );
    plan.insert("target_days".into(), json!(target_days));
    plan.insert("start_followers".into(), json!(start_followers));
    plan.insert("target_followers".into(), json!(target_followers));
    plan.insert("daily_post_target".into(), json!(int_field(&plan_obj, "daily_post_target", 2).clamp(1, 50)));
    plan.insert("daily_reply_cap".into(), json!(int_field(&plan_obj, "daily_reply_cap", 80).clamp(1, 1000)));
    plan.insert("backstory".into(), json!(str_field(&plan_obj, "backstory", "")));
    plan.insert("pillars_json".into(), json!(serde_json::to_string(&norm_pillars(plan_obj.get("pillars"))).unwrap()));
    plan.insert("bios_json".into(), json!(serde_json::to_string(&norm_strings(plan_obj.get("bios"))).unwrap()));
    plan.insert("pinned_posts_json".into(), json!(serde_json::to_string(&norm_strings(plan_obj.get("pinned_posts"))).unwrap()));
    plan.insert("hooks_json".into(), json!(serde_json::to_string(&norm_hooks(plan_obj.get("hooks"))).unwrap()));

    let mut milestones = Vec::new();
    if let Some(arr) = root.get("milestones").and_then(|m| m.as_array()) {
        for (i, m) in arr.iter().enumerate() {
            let o = m.as_object().ok_or_else(|| format!("milestones[{i}] must be an object"))?;
            let title = str_field(o, "title", "");
            if title.trim().is_empty() {
                return Err(format!("milestones[{i}].title is required"));
            }
            let week = int_field(o, "week_number", (i as i64) + 1).max(1);
            let phase = {
                let p = str_field(o, "phase", "");
                if p.trim().is_empty() { default_phase(week) } else { p }
            };
            let mut mm = Map::new();
            mm.insert("phase".into(), json!(phase));
            mm.insert("week_number".into(), json!(week));
            mm.insert("title".into(), json!(title.trim()));
            mm.insert("description".into(), json!(str_field(o, "description", "")));
            mm.insert(
                "target_followers".into(),
                match o.get("target_followers") {
                    Some(Value::Null) | None => Value::Null,
                    _ => json!(int_field(o, "target_followers", 0)),
                },
            );
            let done = matches!(o.get("done"), Some(Value::Bool(true))) || int_field(o, "done", 0) == 1;
            mm.insert("done".into(), json!(if done { 1 } else { 0 }));
            mm.insert("sort_order".into(), json!(int_field(o, "sort_order", (i as i64) + 1)));
            milestones.push(mm);
        }
    }

    let voice_samples = norm_strings(root.get("voice_samples"))
        .into_iter()
        .filter_map(|v| v.as_str().map(|s| s.to_string()))
        .collect();

    let scout_queries = root
        .get("scout_queries")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|q| match q {
                    Value::String(s) if !s.trim().is_empty() => Some((s.trim().to_string(), None)),
                    Value::Object(o) => {
                        let body = str_field(o, "body", str_field(o, "query", "").as_str());
                        if body.trim().is_empty() {
                            None
                        } else {
                            let lane = str_field(o, "lane", "");
                            Some((body.trim().to_string(), if lane.is_empty() { None } else { Some(lane) }))
                        }
                    }
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(NormalizedBundle { plan, milestones, voice_samples, scout_queries })
}

pub fn default_phase(week: i64) -> String {
    if week <= 4 {
        "Days 1-30".into()
    } else if week <= 8 {
        "Days 31-60".into()
    } else {
        "Days 61-90".into()
    }
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

/// Imports a bundle as a new active plan. Existing plans are kept but deactivated.
pub fn import_bundle(conn: &Connection, input: &Value) -> Result<Value, String> {
    let b = validate_bundle(input)?;
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("UPDATE growth_plans SET is_active = 0", []).map_err(|e| e.to_string())?;
    let mut row = b.plan.clone();
    let ts = now();
    row.insert("is_active".into(), json!(1));
    row.insert("created_at".into(), json!(ts));
    row.insert("updated_at".into(), json!(ts));
    let saved = crate::db::upsert(&tx, "growth_plans", &row)?;
    let plan_id = saved["id"].as_i64().ok_or("plan id missing")?;
    for mut m in b.milestones.clone() {
        m.insert("plan_id".into(), json!(plan_id));
        crate::db::upsert(&tx, "plan_milestones", &m)?;
    }
    let existing_voice: Vec<String> = crate::db::list(&tx, "voice_samples")?
        .iter()
        .filter(|v| v["kind"] != "style_inspiration")
        .filter_map(|v| v["body"].as_str().map(|s| s.to_string()))
        .collect();
    let mut voice_added = 0;
    for body in &b.voice_samples {
        if existing_voice.contains(body) {
            continue;
        }
        let mut r = Map::new();
        r.insert("profile_id".into(), json!(1));
        r.insert("body".into(), json!(body));
        r.insert("is_top_post".into(), json!(0));
        crate::db::upsert(&tx, "voice_samples", &r)?;
        voice_added += 1;
    }
    let existing_q: Vec<String> = crate::db::list(&tx, "scout_items")?
        .iter()
        .filter(|v| v["source"] == "query")
        .filter_map(|v| v["body"].as_str().map(|s| s.to_string()))
        .collect();
    let mut queries_added = 0;
    for (body, lane) in &b.scout_queries {
        if existing_q.contains(body) {
            continue;
        }
        let mut r = Map::new();
        r.insert("profile_id".into(), json!(1));
        r.insert("source".into(), json!("query"));
        r.insert("body".into(), json!(body));
        r.insert("lane".into(), lane.clone().map(Value::String).unwrap_or(Value::Null));
        r.insert("saved_at".into(), json!(ts));
        crate::db::upsert(&tx, "scout_items", &r)?;
        queries_added += 1;
    }
    if let Some(h) = saved["handle"].as_str() {
        if !h.is_empty() {
            tx.execute("UPDATE profiles SET handle = ?1 WHERE id = 1 AND (handle IS NULL OR handle = '')", [h])
                .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(json!({
        "plan": saved,
        "milestones": b.milestones.len(),
        "voice_samples_added": voice_added,
        "scout_queries_added": queries_added,
    }))
}

fn parse_json_col(v: &Value) -> Value {
    v.as_str().and_then(|s| serde_json::from_str::<Value>(s).ok()).unwrap_or_else(|| json!([]))
}

/// Exports a plan (default: the active one) as a portable bundle. Never includes secrets.
pub fn export_bundle(conn: &Connection, plan_id: Option<i64>) -> Result<Value, String> {
    let plans = crate::db::list(conn, "growth_plans")?;
    let plan = match plan_id {
        Some(id) => plans.iter().find(|p| p["id"].as_i64() == Some(id)),
        None => plans.iter().find(|p| p["is_active"].as_i64() == Some(1)).or_else(|| plans.last()),
    }
    .ok_or("no growth plan to export")?
    .clone();
    let id = plan["id"].as_i64().unwrap_or(0);
    let milestones: Vec<Value> = crate::db::list(conn, "plan_milestones")?
        .into_iter()
        .filter(|m| m["plan_id"].as_i64() == Some(id))
        .map(|m| {
            json!({
                "phase": m["phase"],
                "week_number": m["week_number"],
                "title": m["title"],
                "description": m["description"],
                "target_followers": m["target_followers"],
                "done": m["done"].as_i64() == Some(1),
                "sort_order": m["sort_order"],
            })
        })
        .collect();
    let queries: Vec<Value> = crate::db::list(conn, "scout_items")?
        .into_iter()
        .filter(|q| q["source"] == "query")
        .map(|q| json!({"body": q["body"], "lane": q["lane"]}))
        .collect();
    let voice: Vec<Value> = crate::db::list(conn, "voice_samples")?
        .into_iter()
        // A plan's samples import as the user's own voice, so other people's posts stay out of it.
        .filter(|v| v["kind"] != "style_inspiration")
        .map(|v| json!({"body": v["body"], "is_top_post": v["is_top_post"].as_i64() == Some(1)}))
        .collect();
    Ok(json!({
        "schema": BUNDLE_SCHEMA,
        "app": "perch",
        "exported_at": now(),
        "plan": {
            "name": plan["name"],
            "handle": plan["handle"],
            "start_date": plan["start_date"],
            "target_days": plan["target_days"],
            "start_followers": plan["start_followers"],
            "target_followers": plan["target_followers"],
            "daily_post_target": plan["daily_post_target"],
            "daily_reply_cap": plan["daily_reply_cap"],
            "backstory": plan["backstory"],
            "pillars": parse_json_col(&plan["pillars_json"]),
            "bios": parse_json_col(&plan["bios_json"]),
            "pinned_posts": parse_json_col(&plan["pinned_posts_json"]),
            "hooks": parse_json_col(&plan["hooks_json"]),
        },
        "milestones": milestones,
        "voice_samples": voice,
        "scout_queries": queries,
    }))
}

/// Makes one plan active and deactivates the rest.
pub fn set_active(conn: &Connection, plan_id: i64) -> Result<(), String> {
    conn.execute("UPDATE growth_plans SET is_active = CASE WHEN id = ?1 THEN 1 ELSE 0 END", [plan_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init(&conn).unwrap();
        conn
    }

    fn sample() -> Value {
        json!({
            "schema": "perch.plan.v1",
            "plan": {
                "name": "Test plan",
                "handle": "@tester",
                "start_date": "2026-12-22",
                "target_days": 90,
                "start_followers": 100,
                "target_followers": 10000,
                "daily_post_target": 2,
                "daily_reply_cap": 80,
                "backstory": "story",
                "pillars": ["One", {"name": "Two", "description": "d"}],
                "bios": ["bio"],
                "pinned_posts": [{"text": "pin"}],
                "hooks": ["hook a", {"pillar": "One", "text": "hook b"}]
            },
            "milestones": [
                {"week_number": 1, "title": "Week 1", "target_followers": 200},
                {"week_number": 9, "title": "Week 9", "done": true}
            ],
            "voice_samples": ["sample"],
            "scout_queries": [{"body": "europe min_faves:50", "lane": "Europe"}, "ai"]
        })
    }

    #[test]
    fn validates_and_normalizes_bundle() {
        let b = validate_bundle(&sample()).unwrap();
        assert_eq!(b.plan["handle"], "tester");
        let pillars: Value = serde_json::from_str(b.plan["pillars_json"].as_str().unwrap()).unwrap();
        assert_eq!(pillars.as_array().unwrap().len(), 2);
        assert_eq!(b.milestones[0]["phase"], "Days 1-30");
        assert_eq!(b.milestones[1]["phase"], "Days 61-90");
        assert_eq!(b.milestones[1]["done"], 1);
        assert_eq!(b.scout_queries.len(), 2);
    }

    #[test]
    fn rejects_bad_bundles_and_secrets() {
        let mut bad = sample();
        bad["plan"]["start_date"] = json!("22/12/2026");
        assert!(validate_bundle(&bad).unwrap_err().contains("start_date"));
        let mut secret = sample();
        secret["plan"]["xai_api_key"] = json!("xai-123");
        assert!(validate_bundle(&secret).unwrap_err().contains("secrets"));
        let mut schema = sample();
        schema["schema"] = json!("other.v9");
        assert!(validate_bundle(&schema).is_err());
        assert!(validate_bundle(&json!("not json")).is_err());
        let mut zero = sample();
        zero["plan"]["target_followers"] = json!(0);
        assert!(validate_bundle(&zero).is_err());
    }

    #[test]
    fn import_then_export_roundtrip() {
        let conn = mem();
        let res = import_bundle(&conn, &sample()).unwrap();
        assert_eq!(res["milestones"], 2);
        assert_eq!(res["scout_queries_added"], 2);
        assert_eq!(res["voice_samples_added"], 1);
        let id = res["plan"]["id"].as_i64().unwrap();
        assert_eq!(res["plan"]["is_active"], 1);

        // Importing again deactivates the first plan.
        let res2 = import_bundle(&conn, &Value::String(sample().to_string())).unwrap();
        assert_eq!(res2["scout_queries_added"], 0, "queries are de-duplicated");
        let plans = crate::db::list(&conn, "growth_plans").unwrap();
        assert_eq!(plans.iter().filter(|p| p["is_active"] == 1).count(), 1);
        set_active(&conn, id).unwrap();

        let mut style = Map::new();
        style.insert("body".into(), json!("someone else's post"));
        style.insert("kind".into(), json!("style_inspiration"));
        crate::db::upsert(&conn, "voice_samples", &style).unwrap();
        let out = export_bundle(&conn, Some(id)).unwrap();
        assert_eq!(out["voice_samples"].as_array().unwrap().len(), 1, "style inspirations are not exported as own voice");
        assert_eq!(out["schema"], BUNDLE_SCHEMA);
        assert_eq!(out["plan"]["handle"], "tester");
        assert_eq!(out["milestones"].as_array().unwrap().len(), 2);
        assert_eq!(out["plan"]["hooks"].as_array().unwrap().len(), 2);
        let re = validate_bundle(&out).unwrap();
        assert_eq!(re.milestones.len(), 2);
        let text = out.to_string().to_lowercase();
        assert!(!text.contains("api_key"));
    }

    #[test]
    fn deleting_plan_cascades_milestones() {
        let conn = mem();
        let res = import_bundle(&conn, &sample()).unwrap();
        let id = res["plan"]["id"].as_i64().unwrap();
        crate::db::delete(&conn, "growth_plans", id).unwrap();
        assert!(crate::db::list(&conn, "plan_milestones").unwrap().is_empty());
    }
}

/// Serializes a normalized bundle back into the portable perch.plan.v1 JSON shape.
pub fn bundle_from_normalized(b: &NormalizedBundle) -> Value {
    let col = |k: &str| -> Value {
        b.plan.get(k).and_then(|v| v.as_str()).and_then(|s| serde_json::from_str::<Value>(s).ok()).unwrap_or_else(|| json!([]))
    };
    json!({
        "schema": BUNDLE_SCHEMA,
        "app": "perch",
        "plan": {
            "name": b.plan["name"],
            "handle": b.plan["handle"],
            "start_date": b.plan["start_date"],
            "target_days": b.plan["target_days"],
            "start_followers": b.plan["start_followers"],
            "target_followers": b.plan["target_followers"],
            "daily_post_target": b.plan["daily_post_target"],
            "daily_reply_cap": b.plan["daily_reply_cap"],
            "backstory": b.plan["backstory"],
            "pillars": col("pillars_json"),
            "bios": col("bios_json"),
            "pinned_posts": col("pinned_posts_json"),
            "hooks": col("hooks_json"),
        },
        "milestones": b.milestones.iter().map(|m| {
            let mut m = m.clone();
            m.insert("done".into(), json!(m.get("done").and_then(|d| d.as_i64()) == Some(1)));
            Value::Object(m)
        }).collect::<Vec<_>>(),
        "voice_samples": b.voice_samples,
        "scout_queries": b.scout_queries.iter().map(|(body, lane)| json!({"body": body, "lane": lane})).collect::<Vec<_>>(),
    })
}
