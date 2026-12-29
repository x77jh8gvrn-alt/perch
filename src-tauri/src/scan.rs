//! "Scan my profile": where the scan stands, which own posts it has judged, and the history of scans
//! with what each one changed. The analysis itself runs in the web layer (profileScan.ts), which mirrors this
//! for the browser preview.

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

pub fn state(conn: &Connection) -> Result<Value, String> {
    let row = conn
        .query_row(
            "SELECT horizon_at, cursor_at, last_scan_at, last_scan_id FROM profile_scan_state WHERE id = 1",
            [],
            |r| {
                Ok(json!({
                    "horizon_at": r.get::<_, String>(0)?,
                    "cursor_at": r.get::<_, String>(1)?,
                    "last_scan_at": r.get::<_, String>(2)?,
                    "last_scan_id": r.get::<_, String>(3)?,
                }))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(row.unwrap_or_else(|| json!({ "horizon_at": "", "cursor_at": "", "last_scan_at": "", "last_scan_id": "" })))
}

/// Replaces the scan state with the given fields; fields left out keep their stored value.
pub fn save_state(conn: &Connection, input: &Map<String, Value>) -> Result<Value, String> {
    let old = state(conn)?;
    let pick = |key: &str| match input.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        _ => text(&old, key),
    };
    conn.execute(
        "INSERT INTO profile_scan_state (id, horizon_at, cursor_at, last_scan_at, last_scan_id) VALUES (1, ?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET horizon_at = excluded.horizon_at, cursor_at = excluded.cursor_at,
           last_scan_at = excluded.last_scan_at, last_scan_id = excluded.last_scan_id",
        params![pick("horizon_at"), pick("cursor_at"), pick("last_scan_at"), pick("last_scan_id")],
    )
    .map_err(|e| e.to_string())?;
    state(conn)
}

pub fn analyzed_keys(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn.prepare("SELECT post_key FROM profile_scan_posts ORDER BY post_key").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Marks posts as judged. A post already marked keeps the scan that first judged it.
pub fn mark_analyzed(conn: &Connection, posts: &[Value], scan_id: &str) -> Result<usize, String> {
    let ts = now();
    let mut n = 0;
    for p in posts {
        let key = text(p, "post_key");
        if key.trim().is_empty() {
            continue;
        }
        n += conn
            .execute(
                "INSERT OR IGNORE INTO profile_scan_posts (post_key, published_at, scan_id, analyzed_at) VALUES (?1, ?2, ?3, ?4)",
                params![key.trim(), text(p, "published_at"), scan_id, ts],
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(n)
}

pub fn unmark_scan(conn: &Connection, scan_id: &str) -> Result<usize, String> {
    conn.execute("DELETE FROM profile_scan_posts WHERE scan_id = ?1", [scan_id]).map_err(|e| e.to_string())
}

fn scan_json(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "started_at": r.get::<_, String>(1)?,
        "finished_at": r.get::<_, String>(2)?,
        "status": r.get::<_, String>(3)?,
        "analyzed_count": r.get::<_, i64>(4)?,
        "summary": r.get::<_, String>(5)?,
        "changes": serde_json::from_str::<Value>(&r.get::<_, String>(6)?).unwrap_or_else(|_| json!([])),
        "undo": serde_json::from_str::<Value>(&r.get::<_, String>(7)?).unwrap_or_else(|_| json!({})),
        "undone_at": r.get::<_, Option<String>>(8)?,
    }))
}

const SCAN_COLS: &str = "id, started_at, finished_at, status, analyzed_count, summary, changes_json, undo_json, undone_at";

/// Scans, newest first.
pub fn list_scans(conn: &Connection, limit: i64) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {SCAN_COLS} FROM profile_scans ORDER BY finished_at DESC, id DESC LIMIT ?1"))
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([limit], scan_json).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn get_scan(conn: &Connection, id: &str) -> Result<Option<Value>, String> {
    conn.query_row(&format!("SELECT {SCAN_COLS} FROM profile_scans WHERE id = ?1"), [id], scan_json)
        .optional()
        .map_err(|e| e.to_string())
}

pub fn save_scan(conn: &Connection, input: &Map<String, Value>) -> Result<Value, String> {
    let v = Value::Object(input.clone());
    let id = text(&v, "id");
    if id.trim().is_empty() {
        return Err("scan id is empty".into());
    }
    let old = get_scan(conn, &id)?;
    let ts = now();
    let field = |key: &str, default: &str| match input.get(key) {
        Some(Value::String(s)) => s.to_string(),
        _ => old.as_ref().map(|o| text(o, key)).filter(|s| !s.is_empty()).unwrap_or_else(|| default.to_string()),
    };
    let json_field = |key: &str, default: Value| match input.get(key) {
        Some(x) if !x.is_null() => x.to_string(),
        _ => old.as_ref().map(|o| o[key].to_string()).unwrap_or_else(|| default.to_string()),
    };
    let analyzed = input
        .get("analyzed_count")
        .and_then(Value::as_i64)
        .or_else(|| old.as_ref().and_then(|o| o["analyzed_count"].as_i64()))
        .unwrap_or(0);
    let undone = match input.get("undone_at") {
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Null) => None,
        _ => old.as_ref().and_then(|o| o["undone_at"].as_str()).map(str::to_string),
    };
    conn.execute(
        "INSERT INTO profile_scans (id, started_at, finished_at, status, analyzed_count, summary, changes_json, undo_json, undone_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET started_at = excluded.started_at, finished_at = excluded.finished_at, status = excluded.status,
           analyzed_count = excluded.analyzed_count, summary = excluded.summary, changes_json = excluded.changes_json,
           undo_json = excluded.undo_json, undone_at = excluded.undone_at",
        params![
            id,
            field("started_at", &ts),
            field("finished_at", &ts),
            field("status", "done"),
            analyzed,
            field("summary", ""),
            json_field("changes", json!([])),
            json_field("undo", json!({})),
            undone
        ],
    )
    .map_err(|e| e.to_string())?;
    get_scan(conn, &id)?.ok_or_else(|| "scan vanished after write".to_string())
}

/// Puts a rule back exactly as a scan found it, id and timestamps included. Used by Undo.
pub fn restore_rule_snapshot(conn: &Connection, rule: &Map<String, Value>) -> Result<(), String> {
    let v = Value::Object(rule.clone());
    let id = text(&v, "id");
    if id.trim().is_empty() {
        return Err("rule id is empty".into());
    }
    let links: Vec<String> = rule
        .get("evidence_post_urls")
        .map(|e| match e {
            Value::String(s) => serde_json::from_str(s).unwrap_or_default(),
            other => serde_json::from_value(other.clone()).unwrap_or_default(),
        })
        .unwrap_or_default();
    let s = |k: &str, d: &str| {
        let t = text(&v, k);
        if t.is_empty() { d.to_string() } else { t }
    };
    conn.execute(
        "INSERT INTO learning_rules (id, polarity, scope, rule, rationale, trigger_type, trigger_value, confidence, evidence_count, evidence_post_urls, created_at, updated_at, origin)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(id) DO UPDATE SET polarity = excluded.polarity, scope = excluded.scope, rule = excluded.rule,
           rationale = excluded.rationale, trigger_type = excluded.trigger_type, trigger_value = excluded.trigger_value,
           confidence = excluded.confidence, evidence_count = excluded.evidence_count, evidence_post_urls = excluded.evidence_post_urls,
           created_at = excluded.created_at, updated_at = excluded.updated_at, origin = excluded.origin",
        params![
            id,
            s("polarity", "avoid"),
            s("scope", "global"),
            text(&v, "rule"),
            text(&v, "rationale"),
            s("trigger_type", "none"),
            text(&v, "trigger_value"),
            s("confidence", "emerging"),
            rule.get("evidence_count").and_then(Value::as_i64).unwrap_or(1),
            json!(links).to_string(),
            s("created_at", &now()),
            s("updated_at", &now()),
            text(&v, "origin")
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn export(conn: &Connection) -> Result<Value, String> {
    let mut stmt = conn.prepare("SELECT post_key, published_at, scan_id, analyzed_at FROM profile_scan_posts ORDER BY post_key").map_err(|e| e.to_string())?;
    let posts = stmt
        .query_map([], |r| {
            Ok(json!({ "post_key": r.get::<_, String>(0)?, "published_at": r.get::<_, String>(1)?, "scan_id": r.get::<_, String>(2)?, "analyzed_at": r.get::<_, String>(3)? }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(json!({ "state": state(conn)?, "analyzed": posts, "scans": list_scans(conn, 1000)? }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        db::init(&conn).unwrap();
        db::init(&conn).unwrap();
        conn
    }

    fn obj(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn scan_state_and_judged_posts_round_trip() {
        let conn = mem();
        assert_eq!(state(&conn).unwrap()["cursor_at"], "");
        save_state(&conn, &obj(json!({ "horizon_at": "2026-11-29T00:00:00Z", "cursor_at": "2026-12-20T00:00:00Z" }))).unwrap();
        let s = save_state(&conn, &obj(json!({ "last_scan_at": "2026-12-29T10:00:00Z", "last_scan_id": "scan-1" }))).unwrap();
        assert_eq!((s["horizon_at"].as_str(), s["cursor_at"].as_str(), s["last_scan_id"].as_str()), (Some("2026-11-29T00:00:00Z"), Some("2026-12-20T00:00:00Z"), Some("scan-1")));
        let posts = vec![json!({ "post_key": "x:1", "published_at": "a" }), json!({ "post_key": "x:2" })];
        assert_eq!(mark_analyzed(&conn, &posts, "scan-1").unwrap(), 2);
        assert_eq!(mark_analyzed(&conn, &posts, "scan-2").unwrap(), 0, "a judged post is never marked again");
        assert_eq!(analyzed_keys(&conn).unwrap(), vec!["x:1", "x:2"]);
        assert_eq!(unmark_scan(&conn, "scan-2").unwrap(), 0);
        assert_eq!(unmark_scan(&conn, "scan-1").unwrap(), 2);
    }

    #[test]
    fn scans_are_saved_listed_and_backed_up() {
        let conn = mem();
        save_scan(&conn, &obj(json!({ "id": "scan-1", "analyzed_count": 3, "summary": "Analyzed 3 posts", "changes": [{ "kind": "new" }], "undo": { "created": ["r1"] } }))).unwrap();
        let s = save_scan(&conn, &obj(json!({ "id": "scan-1", "status": "undone", "undone_at": "2026-12-29T12:00:00Z" }))).unwrap();
        assert_eq!(s["analyzed_count"], 3);
        assert_eq!(s["changes"][0]["kind"], "new");
        assert_eq!(s["undo"]["created"][0], "r1");
        assert_eq!(s["status"], "undone");
        assert_eq!(list_scans(&conn, 5).unwrap().len(), 1);
        assert!(save_scan(&conn, &obj(json!({ "summary": "no id" }))).is_err());
        let backup = db::export_all(&conn).unwrap();
        assert_eq!(backup["profile_scan"]["scans"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn undo_restores_a_rule_snapshot_exactly() {
        let conn = mem();
        let before = crate::memory::upsert_rule(&conn, &obj(json!({ "polarity": "avoid", "rule": "No share begging", "origin": "user", "evidence_post_urls": ["https://x.com/me/status/1990000000000000001"] }))).unwrap();
        let id = before["id"].as_str().unwrap().to_string();
        crate::memory::strengthen_rule(&conn, &id, Some("https://x.com/me/status/1990000000000000002")).unwrap();
        restore_rule_snapshot(&conn, &obj(before.clone())).unwrap();
        let after = crate::memory::list_rules(&conn).unwrap().into_iter().find(|r| r["id"] == id).unwrap();
        assert_eq!(after, before);
        let created = crate::memory::upsert_rule(&conn, &obj(json!({ "polarity": "repeat", "rule": "Scan rule", "origin": "scan" }))).unwrap();
        assert_eq!(created["origin"], "scan");
        restore_rule_snapshot(&conn, &obj(json!({ "id": "rule-gone", "polarity": "repeat", "rule": "Back", "origin": "scan" }))).unwrap();
        assert!(crate::memory::list_rules(&conn).unwrap().iter().any(|r| r["id"] == "rule-gone"));
    }
}
