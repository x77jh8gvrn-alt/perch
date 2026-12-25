//! Idea Bank storage. Shared by the Tauri commands and perch-cli.
//!
//! Ideas use text ids, so they have their own functions instead of the generic
//! integer-id table helpers in db.rs.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Map, Value};

pub const STATUSES: &[&str] = &["idea", "drafting", "ready", "posted"];
pub const SOURCES: &[&str] = &["manual", "scout", "rss", "reply", "measure", "quick-capture"];

const COLS: &str = "id, title, notes, pillar, source, source_url, status, linked_draft_id, created_at, updated_at";

fn to_json(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "title": r.get::<_, String>(1)?,
        "notes": r.get::<_, String>(2)?,
        "pillar": r.get::<_, String>(3)?,
        "source": r.get::<_, String>(4)?,
        "source_url": r.get::<_, String>(5)?,
        "status": r.get::<_, String>(6)?,
        "linked_draft_id": r.get::<_, Option<String>>(7)?,
        "created_at": r.get::<_, String>(8)?,
        "updated_at": r.get::<_, String>(9)?,
    }))
}

fn check(kind: &str, value: &str, allowed: &[&str]) -> Result<(), String> {
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(format!("idea {kind} must be one of {}, got '{value}'", allowed.join(", ")))
    }
}

/// Every idea, most recently updated first.
pub fn list(conn: &Connection) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {COLS} FROM ideas ORDER BY updated_at DESC, id ASC"))
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], to_json).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn get(conn: &Connection, id: &str) -> Result<Option<Value>, String> {
    conn.query_row(&format!("SELECT {COLS} FROM ideas WHERE id = ?1"), [id], to_json)
        .optional()
        .map_err(|e| e.to_string())
}

/// Creates an idea when the id is missing or unknown, otherwise updates only the provided fields.
pub fn upsert(conn: &Connection, input: &Map<String, Value>) -> Result<Value, String> {
    let id = input.get("id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let existing = match &id {
        Some(id) => get(conn, id)?,
        None => None,
    };
    let text = |key: &str, default: &str| -> String {
        match input.get(key) {
            Some(Value::String(s)) => s.trim().to_string(),
            _ => existing.as_ref().and_then(|e| e[key].as_str()).unwrap_or(default).to_string(),
        }
    };
    let title = text("title", "");
    if title.is_empty() {
        return Err("idea title is empty".into());
    }
    let source = text("source", "manual");
    check("source", &source, SOURCES)?;
    let status = text("status", "idea");
    check("status", &status, STATUSES)?;
    // An explicit null unlinks the draft; a missing key keeps the current link.
    let linked: Option<String> = match input.get("linked_draft_id") {
        Some(Value::String(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Some(Value::Number(n)) => Some(n.to_string()),
        Some(_) => None,
        None => existing.as_ref().and_then(|e| e["linked_draft_id"].as_str()).map(str::to_string),
    };
    let ts = chrono::Utc::now().to_rfc3339();
    let created = text("created_at", &ts);
    let id = id.unwrap_or_else(|| format!("idea-{}", uuid::Uuid::new_v4()));
    conn.execute(
        "INSERT INTO ideas (id, title, notes, pillar, source, source_url, status, linked_draft_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, notes = excluded.notes, pillar = excluded.pillar,
           source = excluded.source, source_url = excluded.source_url, status = excluded.status,
           linked_draft_id = excluded.linked_draft_id, updated_at = excluded.updated_at",
        params![id, title, text("notes", ""), text("pillar", ""), source, text("source_url", ""), status, linked, created, ts],
    )
    .map_err(|e| e.to_string())?;
    get(conn, &id)?.ok_or_else(|| "idea vanished after write".to_string())
}

pub fn set_status(conn: &Connection, id: &str, status: &str) -> Result<Value, String> {
    check("status", status, STATUSES)?;
    let n = conn
        .execute("UPDATE ideas SET status = ?1, updated_at = ?2 WHERE id = ?3", params![status, chrono::Utc::now().to_rfc3339(), id])
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err(format!("no idea with id '{id}'"));
    }
    get(conn, id)?.ok_or_else(|| "idea vanished after write".to_string())
}

pub fn delete(conn: &Connection, id: &str) -> Result<(), String> {
    let n = conn.execute("DELETE FROM ideas WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
    if n == 0 {
        return Err(format!("no idea with id '{id}'"));
    }
    Ok(())
}

/// Accepts a full id or a unique prefix of one, so the CLI can use the short ids it prints.
pub fn resolve_id(conn: &Connection, key: &str) -> Result<String, String> {
    let key = key.trim().trim_start_matches('#');
    if key.is_empty() {
        return Err("idea id is empty".into());
    }
    let ids: Vec<String> = list(conn)?.iter().filter_map(|i| i["id"].as_str().map(str::to_string)).collect();
    if ids.iter().any(|i| i == key) {
        return Ok(key.to_string());
    }
    let hits: Vec<&String> = ids.iter().filter(|i| i.starts_with(key)).collect();
    match hits.as_slice() {
        [one] => Ok((*one).clone()),
        [] => Err(format!("no idea with id '{key}'")),
        many => Err(format!("'{key}' matches {} ideas; use more of the id", many.len())),
    }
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
    fn create_update_status_delete() {
        let conn = mem();
        let a = upsert(&conn, &obj(json!({ "title": " Greek buses ", "pillar": "Contrasts" }))).unwrap();
        let id = a["id"].as_str().unwrap().to_string();
        assert_eq!(a["title"], "Greek buses");
        assert_eq!(a["source"], "manual");
        assert_eq!(a["status"], "idea");
        assert_eq!(a["source_url"], "");
        assert!(a["linked_draft_id"].is_null());

        let b = upsert(&conn, &obj(json!({ "id": id, "notes": "n", "linked_draft_id": 7, "status": "drafting" }))).unwrap();
        assert_eq!(b["title"], "Greek buses", "a partial update keeps other fields");
        assert_eq!(b["pillar"], "Contrasts");
        assert_eq!(b["linked_draft_id"], "7");
        assert_eq!(b["created_at"], a["created_at"]);
        let c = upsert(&conn, &obj(json!({ "id": id, "linked_draft_id": null }))).unwrap();
        assert!(c["linked_draft_id"].is_null());

        assert_eq!(set_status(&conn, &id, "posted").unwrap()["status"], "posted");
        assert_eq!(list(&conn).unwrap().len(), 1);
        delete(&conn, &id).unwrap();
        assert!(list(&conn).unwrap().is_empty());
        assert!(delete(&conn, &id).is_err());
    }

    #[test]
    fn keeps_client_ids_and_rejects_bad_values() {
        let conn = mem();
        let a = upsert(&conn, &obj(json!({ "id": "idea-abc", "title": "t", "source": "rss", "source_url": "https://e.com/a" }))).unwrap();
        assert_eq!(a["id"], "idea-abc");
        assert_eq!(a["source"], "rss");
        assert!(upsert(&conn, &obj(json!({ "title": "  " }))).is_err());
        assert!(upsert(&conn, &obj(json!({ "title": "x", "source": "fax" }))).is_err());
        assert!(upsert(&conn, &obj(json!({ "title": "x", "status": "maybe" }))).is_err());
        assert!(set_status(&conn, "idea-abc", "bogus").is_err());
        assert!(set_status(&conn, "missing", "ready").is_err());
        assert_eq!(list(&conn).unwrap().len(), 1);
    }

    #[test]
    fn resolves_unique_prefixes() {
        let conn = mem();
        upsert(&conn, &obj(json!({ "id": "idea-aa1", "title": "a" }))).unwrap();
        upsert(&conn, &obj(json!({ "id": "idea-ab2", "title": "b" }))).unwrap();
        assert_eq!(resolve_id(&conn, "idea-ab").unwrap(), "idea-ab2");
        assert!(resolve_id(&conn, "idea-a").is_err());
        assert!(resolve_id(&conn, "zzz").is_err());
    }
}
