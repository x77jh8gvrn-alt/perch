use rusqlite::{params_from_iter, types::Value as SqlValue, Connection};
use serde_json::{Map, Value};
use std::sync::Mutex;

pub struct Db(pub Mutex<Connection>);

const MIGRATION: &str = include_str!("../migrations/0001_init.sql");
const MIGRATION_PLANS: &str = include_str!("../migrations/0002_plans.sql");

/// Tables and the columns the frontend may read or write. Acts as a whitelist so
/// table and column names interpolated into SQL can never come from user input.
const SCHEMA: &[(&str, &[&str])] = &[
    ("profiles", &["handle", "display_name", "timezone", "created_at"]),
    ("voice_samples", &["profile_id", "body", "views", "likes", "posted_at", "is_top_post"]),
    (
        "scout_items",
        &["profile_id", "source", "url", "author", "body", "posted_at", "views", "views_per_hour", "lane", "saved_at"],
    ),
    (
        "drafts",
        &[
            "profile_id", "idea_id", "angle", "body", "hook_options", "preflight_score", "preflight_flags",
            "planned_at", "status", "visual_path", "source_url", "created_at", "updated_at",
        ],
    ),
    (
        "published_posts",
        &[
            "profile_id", "draft_id", "x_post_id", "body", "published_at", "views", "likes", "replies",
            "reposts", "bookmarks", "is_v2_candidate",
        ],
    ),
    ("daily_metrics", &["profile_id", "day", "followers", "replies_sent", "originals_posted"]),
    ("batch_reviews", &["profile_id", "week_start", "post_id", "verdict", "note", "created_at"]),
    (
        "growth_plans",
        &[
            "name", "handle", "start_date", "target_days", "start_followers", "target_followers", "daily_post_target",
            "daily_reply_cap", "backstory", "pillars_json", "bios_json", "pinned_posts_json", "hooks_json", "is_active",
            "created_at", "updated_at",
        ],
    ),
    (
        "plan_milestones",
        &["plan_id", "phase", "week_number", "title", "description", "target_followers", "done", "sort_order"],
    ),
];

pub const TABLE_NAMES: &[&str] = &[
    "profiles",
    "voice_samples",
    "scout_items",
    "drafts",
    "published_posts",
    "daily_metrics",
    "batch_reviews",
    "growth_plans",
    "plan_milestones",
];

fn columns(table: &str) -> Result<&'static [&'static str], String> {
    SCHEMA
        .iter()
        .find(|(name, _)| *name == table)
        .map(|(_, cols)| *cols)
        .ok_or_else(|| format!("unknown table: {table}"))
}

/// Flushes the write-ahead log into perch.db and truncates it.
///
/// Called right before an in-app update replaces the app bundle and restarts the
/// process, so every committed write is in the main database file and nothing is
/// left pending in the -wal file. Returns the number of WAL frames checkpointed.
pub fn checkpoint(conn: &Connection) -> Result<i64, String> {
    let (busy, log_frames): (i64, i64) = conn
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| e.to_string())?;
    if busy != 0 {
        return Err("database is busy; checkpoint did not complete".to_string());
    }
    Ok(log_frames)
}

/// PRAGMA data_version changes on a connection whenever a *different* connection
/// (including another process such as perch-cli) commits a write.
pub fn data_version(conn: &Connection) -> Result<i64, String> {
    conn.query_row("PRAGMA data_version", [], |r| r.get(0)).map_err(|e| e.to_string())
}

/// Opens a connection used only to watch for external commits.
pub fn open_watcher(path: &std::path::Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_millis(5000)).map_err(|e| e.to_string())?;
    Ok(conn)
}

pub fn open(path: &std::path::Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    init(&conn)?;
    Ok(conn)
}

pub fn init(conn: &Connection) -> Result<(), String> {
    // WAL lets the GUI and the perch-cli agent bridge read and write the same file
    // concurrently; busy_timeout makes a writer wait instead of failing with SQLITE_BUSY.
    conn.busy_timeout(std::time::Duration::from_millis(5000)).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;")
        .map_err(|e| e.to_string())?;
    conn.execute_batch(MIGRATION).map_err(|e| e.to_string())?;
    // v0.2 migration: additive only (CREATE TABLE IF NOT EXISTS), so v0.1 databases keep their data.
    conn.execute_batch(MIGRATION_PLANS).map_err(|e| e.to_string())?;
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM profiles", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if count == 0 {
        conn.execute(
            "INSERT INTO profiles (id, handle, display_name, timezone, created_at) VALUES (1, '', '', 'UTC', ?1)",
            [chrono::Utc::now().to_rfc3339()],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn json_to_sql(v: &Value) -> SqlValue {
    match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(if *b { 1 } else { 0 }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else {
                SqlValue::Real(n.as_f64().unwrap_or(0.0))
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        other => SqlValue::Text(other.to_string()),
    }
}

fn row_to_json(row: &rusqlite::Row, names: &[String]) -> rusqlite::Result<Value> {
    let mut map = Map::new();
    for (i, name) in names.iter().enumerate() {
        let v = match row.get_ref(i)? {
            rusqlite::types::ValueRef::Null => Value::Null,
            rusqlite::types::ValueRef::Integer(n) => Value::from(n),
            rusqlite::types::ValueRef::Real(f) => serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
            rusqlite::types::ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
            rusqlite::types::ValueRef::Blob(_) => Value::Null,
        };
        map.insert(name.clone(), v);
    }
    Ok(Value::Object(map))
}

pub fn list(conn: &Connection, table: &str) -> Result<Vec<Value>, String> {
    columns(table)?;
    let mut stmt = conn
        .prepare(&format!("SELECT * FROM {table} ORDER BY id ASC"))
        .map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let rows = stmt
        .query_map([], |row| row_to_json(row, &names))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn get(conn: &Connection, table: &str, id: i64) -> Result<Option<Value>, String> {
    columns(table)?;
    let mut stmt = conn
        .prepare(&format!("SELECT * FROM {table} WHERE id = ?1"))
        .map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt
        .query_map([id], |row| row_to_json(row, &names))
        .map_err(|e| e.to_string())?;
    match rows.next() {
        Some(r) => Ok(Some(r.map_err(|e| e.to_string())?)),
        None => Ok(None),
    }
}

/// Insert when id is missing or unknown, otherwise update the provided columns.
pub fn upsert(conn: &Connection, table: &str, row: &Map<String, Value>) -> Result<Value, String> {
    let allowed = columns(table)?;
    let id = row.get("id").and_then(|v| v.as_i64()).filter(|id| *id > 0);
    let fields: Vec<(&str, SqlValue)> = allowed
        .iter()
        .filter(|c| row.contains_key(**c))
        .map(|c| (*c, json_to_sql(&row[*c])))
        .collect();

    let exists = match id {
        Some(id) => get(conn, table, id)?.is_some(),
        None => false,
    };

    let target_id = if exists {
        let id = id.unwrap();
        if !fields.is_empty() {
            let sets = fields.iter().map(|(c, _)| format!("{c} = ?")).collect::<Vec<_>>().join(", ");
            let mut values: Vec<SqlValue> = fields.into_iter().map(|(_, v)| v).collect();
            values.push(SqlValue::Integer(id));
            conn.execute(&format!("UPDATE {table} SET {sets} WHERE id = ?"), params_from_iter(values))
                .map_err(|e| e.to_string())?;
        }
        id
    } else {
        let cols = fields.iter().map(|(c, _)| *c).collect::<Vec<_>>().join(", ");
        let marks = fields.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
        let values: Vec<SqlValue> = fields.into_iter().map(|(_, v)| v).collect();
        match id {
            Some(id) => {
                let sql = if cols.is_empty() {
                    format!("INSERT INTO {table} (id) VALUES ({id})")
                } else {
                    format!("INSERT INTO {table} (id, {cols}) VALUES ({id}, {marks})")
                };
                conn.execute(&sql, params_from_iter(values)).map_err(|e| e.to_string())?;
                id
            }
            None => {
                let sql = if cols.is_empty() {
                    format!("INSERT INTO {table} DEFAULT VALUES")
                } else {
                    format!("INSERT INTO {table} ({cols}) VALUES ({marks})")
                };
                conn.execute(&sql, params_from_iter(values)).map_err(|e| e.to_string())?;
                conn.last_insert_rowid()
            }
        }
    };
    get(conn, table, target_id)?.ok_or_else(|| "row vanished after write".to_string())
}

pub fn delete(conn: &Connection, table: &str, id: i64) -> Result<(), String> {
    columns(table)?;
    conn.execute(&format!("DELETE FROM {table} WHERE id = ?1"), [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn export_all(conn: &Connection) -> Result<Value, String> {
    let mut map = Map::new();
    for t in TABLE_NAMES {
        map.insert((*t).to_string(), Value::Array(list(conn, t)?));
    }
    map.insert("exported_at".into(), Value::String(chrono::Utc::now().to_rfc3339()));
    map.insert("app".into(), Value::String("perch".into()));
    map.insert("version".into(), Value::String(env!("CARGO_PKG_VERSION").into()));
    Ok(Value::Object(map))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init(&conn).unwrap();
        conn
    }

    fn obj(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn creates_all_tables_and_default_profile() {
        let conn = mem();
        for t in TABLE_NAMES {
            assert!(list(&conn, t).is_ok(), "{t}");
        }
        assert_eq!(TABLE_NAMES.len(), 9);
        assert_eq!(list(&conn, "profiles").unwrap().len(), 1);
    }

    #[test]
    fn insert_update_delete_roundtrip() {
        let conn = mem();
        let inserted = upsert(&conn, "drafts", &obj(json!({"body": "hello", "status": "draft", "created_at": "x", "updated_at": "x"}))).unwrap();
        let id = inserted["id"].as_i64().unwrap();
        assert_eq!(inserted["body"], "hello");
        let updated = upsert(&conn, "drafts", &obj(json!({"id": id, "status": "ready", "preflight_score": 88}))).unwrap();
        assert_eq!(updated["status"], "ready");
        assert_eq!(updated["preflight_score"], 88);
        assert_eq!(updated["body"], "hello");
        delete(&conn, "drafts", id).unwrap();
        assert!(list(&conn, "drafts").unwrap().is_empty());
    }

    #[test]
    fn rejects_unknown_tables_and_ignores_unknown_columns() {
        let conn = mem();
        assert!(list(&conn, "drafts; DROP TABLE drafts").is_err());
        let row = upsert(&conn, "voice_samples", &obj(json!({"body": "sample", "is_top_post": true, "evil": 1}))).unwrap();
        assert_eq!(row["is_top_post"], 1);
        assert!(row.get("evil").is_none());
    }

    #[test]
    fn v01_database_migrates_without_losing_rows() {
        let conn = Connection::open_in_memory().unwrap();
        // Simulate a v0.1 database: only the original migration has run.
        conn.execute_batch(MIGRATION).unwrap();
        conn.execute("INSERT INTO profiles (id, handle, display_name, timezone, created_at) VALUES (1, 'me', '', 'UTC', 'x')", []).unwrap();
        conn.execute(
            "INSERT INTO drafts (body, status, created_at, updated_at) VALUES ('kept', 'draft', 'x', 'x')",
            [],
        )
        .unwrap();
        init(&conn).unwrap();
        init(&conn).unwrap(); // idempotent
        assert_eq!(list(&conn, "drafts").unwrap().len(), 1);
        assert!(list(&conn, "growth_plans").unwrap().is_empty());
        assert!(list(&conn, "plan_milestones").unwrap().is_empty());
    }

    fn temp_db(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("perch-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("perch.db");
        let _ = std::fs::remove_file(&path);
        path
    }

    #[test]
    fn file_database_uses_wal_and_busy_timeout() {
        let path = temp_db("wal-test");
        let conn = open(&path).unwrap();
        let mode: String = conn.query_row("PRAGMA journal_mode", [], |r| r.get(0)).unwrap();
        assert_eq!(mode.to_lowercase(), "wal");
        let timeout: i64 = conn.query_row("PRAGMA busy_timeout", [], |r| r.get(0)).unwrap();
        assert_eq!(timeout, 5000);
        let fk: i64 = conn.query_row("PRAGMA foreign_keys", [], |r| r.get(0)).unwrap();
        assert_eq!(fk, 1);
        drop(conn);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn data_version_changes_only_for_other_connections() {
        let path = temp_db("dv-test");
        let app = open(&path).unwrap();
        let watcher = open_watcher(&path).unwrap();
        let before = data_version(&watcher).unwrap();
        app.execute("INSERT INTO drafts (body, created_at, updated_at) VALUES ('from app', 'x', 'x')", []).unwrap();
        let after_app = data_version(&watcher).unwrap();
        assert_ne!(before, after_app, "a commit from the app connection is visible to the watcher");
        let cli = open(&path).unwrap();
        cli.execute("INSERT INTO drafts (body, created_at, updated_at) VALUES ('from cli', 'x', 'x')", []).unwrap();
        assert_ne!(after_app, data_version(&watcher).unwrap(), "a commit from another connection is detected");
        let stable = data_version(&watcher).unwrap();
        assert_eq!(stable, data_version(&watcher).unwrap(), "no change without a commit");
        drop(app);
        drop(cli);
        drop(watcher);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn export_contains_every_table() {
        let conn = mem();
        let all = export_all(&conn).unwrap();
        for t in TABLE_NAMES {
            assert!(all.get(*t).is_some());
        }
    }

    #[test]
    fn checkpoint_persists_wal_writes_into_main_database_file() {
        let path = temp_db("checkpoint-test");
        let conn = open(&path).unwrap();
        conn.execute("INSERT INTO drafts (body, created_at, updated_at) VALUES ('before update', 'x', 'x')", []).unwrap();
        let wal = path.with_file_name("perch.db-wal");
        assert!(wal.exists() && std::fs::metadata(&wal).unwrap().len() > 0, "writes land in the WAL first");
        checkpoint(&conn).unwrap();
        assert_eq!(std::fs::metadata(&wal).map(|m| m.len()).unwrap_or(0), 0, "WAL is truncated after checkpoint");
        // Reopening (as the updated app does) sees the committed row.
        drop(conn);
        let reopened = open(&path).unwrap();
        assert_eq!(list(&reopened, "drafts").unwrap().len(), 1);
        drop(reopened);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn migrations_are_additive_and_idempotent() {
        for sql in [MIGRATION, MIGRATION_PLANS] {
            let upper = sql.to_uppercase();
            // Strip foreign-key clauses ("ON DELETE CASCADE"), which do not delete anything at migration time.
            let upper = upper.replace("ON DELETE CASCADE", "").replace("ON DELETE SET NULL", "");
            for forbidden in ["DROP ", "DELETE ", "UPDATE ", "INSERT ", "ALTER TABLE"] {
                assert!(!upper.contains(forbidden), "migration must stay additive, found {forbidden}");
            }
        }
        let conn = mem();
        conn.execute("INSERT INTO drafts (body, created_at, updated_at) VALUES ('kept', 'x', 'x')", []).unwrap();
        init(&conn).unwrap();
        init(&conn).unwrap();
        assert_eq!(list(&conn, "drafts").unwrap().len(), 1);
    }
}
