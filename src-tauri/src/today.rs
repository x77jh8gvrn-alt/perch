//! Today feed: viral-inspired ready-to-post drafts persisted in SQLite.
//! storage.ts mirrors this for the browser preview.

use crate::x_fetch::parse_post_url;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Map, Value};

pub const STATUSES: &[&str] = &["active", "saved", "copied", "skipped"];

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn check_status(status: &str) -> Result<(), String> {
    if STATUSES.contains(&status) {
        Ok(())
    } else {
        Err(format!("status must be one of {}, got '{status}'", STATUSES.join(", ")))
    }
}

fn given_id(input: &Map<String, Value>) -> Option<String> {
    input
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn text_field(input: &Map<String, Value>, old: Option<&Value>, key: &str, default: &str) -> String {
    match input.get(key) {
        Some(Value::String(s)) => s.clone(),
        _ => old.and_then(|o| o[key].as_str()).unwrap_or(default).to_string(),
    }
}

fn opt_text_field(input: &Map<String, Value>, old: Option<&Value>, key: &str) -> Option<String> {
    match input.get(key) {
        Some(Value::Null) => None,
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() { None } else { Some(t.to_string()) }
        }
        _ => old.and_then(|o| o[key].as_str()).filter(|s| !s.trim().is_empty()).map(str::to_string),
    }
}

fn opt_i64_field(input: &Map<String, Value>, old: Option<&Value>, key: &str) -> Option<i64> {
    match input.get(key) {
        Some(Value::Null) => None,
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f.round() as i64)),
        _ => old.and_then(|o| o[key].as_i64()),
    }
}

fn opt_f64_field(input: &Map<String, Value>, old: Option<&Value>, key: &str) -> Option<f64> {
    match input.get(key) {
        Some(Value::Null) => None,
        Some(Value::Number(n)) => n.as_f64(),
        _ => old.and_then(|o| o[key].as_f64()),
    }
}

const COLS: &str = "id, source_url, source_post_id, source_author, source_handle, source_author_followers,     source_excerpt, source_posted_at, source_views, source_likes, source_replies, source_reposts,     source_score, pillar, structure_note, draft_body, status, copied_at, created_at, updated_at";

fn row_to_json(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "source_url": r.get::<_, String>(1)?,
        "source_post_id": r.get::<_, String>(2)?,
        "source_author": r.get::<_, String>(3)?,
        "source_handle": r.get::<_, String>(4)?,
        "source_author_followers": r.get::<_, Option<i64>>(5)?,
        "source_excerpt": r.get::<_, String>(6)?,
        "source_posted_at": r.get::<_, Option<String>>(7)?,
        "source_views": r.get::<_, Option<i64>>(8)?,
        "source_likes": r.get::<_, Option<i64>>(9)?,
        "source_replies": r.get::<_, Option<i64>>(10)?,
        "source_reposts": r.get::<_, Option<i64>>(11)?,
        "source_score": r.get::<_, Option<f64>>(12)?,
        "pillar": r.get::<_, String>(13)?,
        "structure_note": r.get::<_, String>(14)?,
        "draft_body": r.get::<_, String>(15)?,
        "status": r.get::<_, String>(16)?,
        "copied_at": r.get::<_, Option<String>>(17)?,
        "created_at": r.get::<_, String>(18)?,
        "updated_at": r.get::<_, String>(19)?,
    }))
}

pub fn list(conn: &Connection) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {COLS} FROM today_feed ORDER BY created_at DESC, id ASC"))
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], row_to_json).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn get(conn: &Connection, id: &str) -> Result<Option<Value>, String> {
    conn.query_row(&format!("SELECT {COLS} FROM today_feed WHERE id = ?1"), [id], row_to_json)
        .optional()
        .map_err(|e| e.to_string())
}

pub fn upsert(conn: &Connection, input: &Map<String, Value>) -> Result<Value, String> {
    let id_given = given_id(input);
    let old = match &id_given {
        Some(id) => get(conn, id)?,
        None => None,
    };
    let old_ref = old.as_ref();

    let status = text_field(input, old_ref, "status", "active");
    check_status(&status)?;

    let source_url = text_field(input, old_ref, "source_url", "").trim().to_string();
    let raw_post_id = text_field(input, old_ref, "source_post_id", "").trim().to_string();
    let source_post_id = if !raw_post_id.is_empty() {
        raw_post_id
    } else {
        parse_post_url(&source_url).map(|p| p.id).unwrap_or_default()
    };

    let source_author = text_field(input, old_ref, "source_author", "").trim().to_string();
    let source_handle = text_field(input, old_ref, "source_handle", "")
        .trim()
        .trim_start_matches('@')
        .to_string();
    let source_author_followers = opt_i64_field(input, old_ref, "source_author_followers");
    let source_excerpt = text_field(input, old_ref, "source_excerpt", "");
    let source_posted_at = opt_text_field(input, old_ref, "source_posted_at");
    let source_views = opt_i64_field(input, old_ref, "source_views");
    let source_likes = opt_i64_field(input, old_ref, "source_likes");
    let source_replies = opt_i64_field(input, old_ref, "source_replies");
    let source_reposts = opt_i64_field(input, old_ref, "source_reposts");
    let source_score = opt_f64_field(input, old_ref, "source_score");
    let pillar = text_field(input, old_ref, "pillar", "").trim().to_string();
    let structure_note = text_field(input, old_ref, "structure_note", "").trim().to_string();
    let draft_body = text_field(input, old_ref, "draft_body", "");

    let ts = now();
    let mut copied_at = opt_text_field(input, old_ref, "copied_at");
    if status == "copied" && copied_at.is_none() {
        copied_at = Some(ts.clone());
    }

    let id = id_given.unwrap_or_else(|| format!("today-{}", uuid::Uuid::new_v4()));
    let created_at = old_ref
        .and_then(|o| o["created_at"].as_str())
        .map(str::to_string)
        .or_else(|| opt_text_field(input, None, "created_at"))
        .unwrap_or_else(|| ts.clone());

    if old_ref.is_some() {
        conn.execute(
            "UPDATE today_feed SET
                source_url = ?1, source_post_id = ?2, source_author = ?3, source_handle = ?4,
                source_author_followers = ?5, source_excerpt = ?6, source_posted_at = ?7,
                source_views = ?8, source_likes = ?9, source_replies = ?10, source_reposts = ?11,
                source_score = ?12, pillar = ?13, structure_note = ?14, draft_body = ?15,
                status = ?16, copied_at = ?17, updated_at = ?18
             WHERE id = ?19",
            params![
                source_url, source_post_id, source_author, source_handle,
                source_author_followers, source_excerpt, source_posted_at,
                source_views, source_likes, source_replies, source_reposts,
                source_score, pillar, structure_note, draft_body,
                status, copied_at, ts, id
            ],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO today_feed (
                id, source_url, source_post_id, source_author, source_handle,
                source_author_followers, source_excerpt, source_posted_at,
                source_views, source_likes, source_replies, source_reposts,
                source_score, pillar, structure_note, draft_body,
                status, copied_at, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
            params![
                id, source_url, source_post_id, source_author, source_handle,
                source_author_followers, source_excerpt, source_posted_at,
                source_views, source_likes, source_replies, source_reposts,
                source_score, pillar, structure_note, draft_body,
                status, copied_at, created_at, ts
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    get(conn, &id)?.ok_or_else(|| "today_feed row vanished after write".to_string())
}

pub fn set_status(conn: &Connection, id: &str, status: &str) -> Result<Value, String> {
    check_status(status)?;
    let old = get(conn, id)?.ok_or_else(|| format!("no today_feed item with id '{id}'"))?;
    let ts = now();
    let copied_at = if status == "copied" {
        Some(ts.clone())
    } else {
        old["copied_at"].as_str().map(str::to_string)
    };
    conn.execute(
        "UPDATE today_feed SET status = ?1, copied_at = ?2, updated_at = ?3 WHERE id = ?4",
        params![status, copied_at, ts, id],
    )
    .map_err(|e| e.to_string())?;
    get(conn, id)?.ok_or_else(|| "today_feed row vanished after status update".to_string())
}

pub fn delete(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM today_feed WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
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
    fn upsert_status_delete_roundtrip() {
        let conn = mem();
        let row = upsert(
            &conn,
            &obj(json!({
                "source_url": "https://x.com/example/status/1900000000000000001",
                "source_author": "Example Author",
                "source_handle": "@example",
                "source_excerpt": "Three short beats and a verdict.",
                "source_views": 1200000,
                "pillar": "Builders",
                "structure_note": "3 beats -> twist -> verdict",
                "draft_body": "My original take."
            })),
        )
        .unwrap();
        let id = row["id"].as_str().unwrap().to_string();
        assert_eq!(row["source_post_id"], "1900000000000000001");
        assert_eq!(row["source_handle"], "example");
        assert_eq!(row["status"], "active");
        assert!(row["copied_at"].is_null());

        let edited = upsert(&conn, &obj(json!({ "id": id, "draft_body": "Edited take." }))).unwrap();
        assert_eq!(edited["draft_body"], "Edited take.");
        assert_eq!(edited["source_views"], 1200000);

        let copied = set_status(&conn, &id, "copied").unwrap();
        assert_eq!(copied["status"], "copied");
        assert!(copied["copied_at"].as_str().is_some());

        assert_eq!(list(&conn).unwrap().len(), 1);
        delete(&conn, &id).unwrap();
        assert!(list(&conn).unwrap().is_empty());
    }

    #[test]
    fn rejects_invalid_status() {
        let conn = mem();
        let err = upsert(&conn, &obj(json!({ "status": "bogus", "draft_body": "hi" }))).unwrap_err();
        assert!(err.contains("status must be one of"));
    }

    #[test]
    fn migration_is_idempotent_and_included_in_export() {
        let conn = mem();
        db::init(&conn).unwrap();
        upsert(&conn, &obj(json!({ "draft_body": "Keep me" }))).unwrap();
        db::init(&conn).unwrap();
        let exported = db::export_all(&conn).unwrap();
        let rows = exported["today_feed"].as_array().unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["draft_body"], "Keep me");
    }
}
