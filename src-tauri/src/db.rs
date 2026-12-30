use rusqlite::{params_from_iter, types::Value as SqlValue, Connection};
use serde_json::{Map, Value};
use std::sync::Mutex;

pub struct Db(pub Mutex<Connection>);

const MIGRATION: &str = include_str!("../migrations/0001_init.sql");
const MIGRATION_PLANS: &str = include_str!("../migrations/0002_plans.sql");
const MIGRATION_IDEAS: &str = include_str!("../migrations/0003_ideas.sql");
const MIGRATION_RHYTHM: &str = include_str!("../migrations/0004_rhythm.sql");
const MIGRATION_MEMORY: &str = include_str!("../migrations/0005_learning_memory.sql");
const MIGRATION_TODAY: &str = include_str!("../migrations/0006_today_feed.sql");
const MIGRATION_SCAN: &str = include_str!("../migrations/0007_profile_scan.sql");
const MIGRATION_DEFAULT_RULES: &str = include_str!("../migrations/0008_default_rules.sql");

/// Columns added to existing tables after their first release: (table, column, definition).
/// Every definition is nullable or has a constant default, so existing rows stay valid.
const ADDED_COLUMNS: &[(&str, &str, &str)] = &[
    // v0.7: channel is always 'x' today; it lets other channels plug in after v1.0.
    ("drafts", "channel", "TEXT NOT NULL DEFAULT 'x'"),
    ("drafts", "pillar", "TEXT NOT NULL DEFAULT ''"),
    ("drafts", "parent_post_id", "TEXT"),
    ("drafts", "visual_path", "TEXT"),
    ("published_posts", "channel", "TEXT NOT NULL DEFAULT 'x'"),
    ("published_posts", "pillar", "TEXT NOT NULL DEFAULT ''"),
    ("published_posts", "parent_post_id", "TEXT"),
    ("published_posts", "visual_path", "TEXT"),
    // v0.9: text, image, quote or thread. Empty when nobody has said which.
    ("drafts", "format", "TEXT NOT NULL DEFAULT ''"),
    ("published_posts", "format", "TEXT NOT NULL DEFAULT ''"),
    // v0.7: what Grok said about a scouted post, kept with the post.
    ("scout_items", "why", "TEXT NOT NULL DEFAULT ''"),
    ("scout_items", "quote_angle", "TEXT NOT NULL DEFAULT ''"),
    ("scout_items", "original_angle", "TEXT NOT NULL DEFAULT ''"),
    // v1.1: 'own_voice' or 'style_inspiration'. Samples from before v1.1 are all the user's own posts.
    ("voice_samples", "kind", "TEXT NOT NULL DEFAULT 'own_voice'"),
];

/// Tables and the columns the frontend may read or write. Acts as a whitelist so
/// table and column names interpolated into SQL can never come from user input.
const SCHEMA: &[(&str, &[&str])] = &[
    ("profiles", &["handle", "display_name", "timezone", "created_at"]),
    ("voice_samples", &["profile_id", "body", "views", "likes", "posted_at", "is_top_post", "kind"]),
    (
        "scout_items",
        &["profile_id", "source", "url", "author", "body", "posted_at", "views", "views_per_hour", "lane", "saved_at", "why", "quote_angle", "original_angle"],
    ),
    (
        "drafts",
        &[
            "profile_id", "idea_id", "angle", "body", "hook_options", "preflight_score", "preflight_flags",
            "planned_at", "status", "visual_path", "source_url", "created_at", "updated_at", "channel", "pillar",
            "parent_post_id", "format",
        ],
    ),
    (
        "published_posts",
        &[
            "profile_id", "draft_id", "x_post_id", "body", "published_at", "views", "likes", "replies",
            "reposts", "bookmarks", "is_v2_candidate", "channel", "pillar", "parent_post_id", "visual_path",
            "format",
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

pub fn has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})")).map_err(|e| e.to_string())?;
    let names = stmt.query_map([], |r| r.get::<_, String>(1)).map_err(|e| e.to_string())?;
    for name in names {
        if name.map_err(|e| e.to_string())? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Adds a column only when it is missing. Returns true when it was added.
fn add_column_if_missing(conn: &Connection, table: &str, column: &str, definition: &str) -> Result<bool, String> {
    if has_column(conn, table, column)? {
        return Ok(false);
    }
    match conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition}")) {
        Ok(()) => Ok(true),
        // The app and perch-cli can migrate the same file at once; losing that race is fine.
        Err(_) if has_column(conn, table, column)? => Ok(false),
        Err(e) => Err(e.to_string()),
    }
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
    // v0.7 migration: the ideas table plus missing columns. Existing rows are never rewritten.
    conn.execute_batch(MIGRATION_IDEAS).map_err(|e| e.to_string())?;
    for (table, column, definition) in ADDED_COLUMNS {
        add_column_if_missing(conn, table, column, definition)?;
    }
    // v0.8 migration: posting slots, reply radar and app settings, all new tables.
    conn.execute_batch(MIGRATION_RHYTHM).map_err(|e| e.to_string())?;
    // v1.2 migration: post-mortems and playbook rules, both new tables.
    conn.execute_batch(MIGRATION_MEMORY).map_err(|e| e.to_string())?;
    // v1.4 migration: Today feed of viral-inspired drafts, new table.
    conn.execute_batch(MIGRATION_TODAY).map_err(|e| e.to_string())?;
    // v1.5 migration: profile scan state, judged posts and scan history, all new tables.
    conn.execute_batch(MIGRATION_SCAN).map_err(|e| e.to_string())?;
    // v1.5: who wrote a rule ('user', 'ai', 'scan'); empty for rules saved before.
    add_column_if_missing(conn, "learning_rules", "origin", "TEXT NOT NULL DEFAULT ''")?;
    // v1.6 migration: switches for the built-in default rule set, new tables. Missing rows mean "on".
    conn.execute_batch(MIGRATION_DEFAULT_RULES).map_err(|e| e.to_string())?;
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
    map.insert("ideas".into(), Value::Array(crate::ideas::list(conn)?));
    map.insert("posting_slots".into(), Value::Array(crate::rhythm::list_slots(conn)?));
    map.insert("reply_radar".into(), Value::Array(crate::rhythm::list_radar(conn)?));
    map.insert("streak_pauses".into(), crate::rhythm::streak_pauses(conn)?);
    map.insert("post_learnings".into(), Value::Array(crate::memory::list_learnings(conn)?));
    map.insert("learning_rules".into(), Value::Array(crate::memory::list_rules(conn)?));
    map.insert("today_feed".into(), Value::Array(crate::today::list(conn)?));
    map.insert("profile_scan".into(), crate::scan::export(conn)?);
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
        assert!(all["ideas"].is_array());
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
        for sql in [MIGRATION, MIGRATION_PLANS, MIGRATION_IDEAS, MIGRATION_RHYTHM, MIGRATION_MEMORY] {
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
        crate::memory::upsert_rule(&conn, &obj(json!({ "polarity": "avoid", "rule": "kept" }))).unwrap();
        init(&conn).unwrap();
        assert_eq!(crate::memory::list_rules(&conn).unwrap().len(), 1, "opening Notegami again keeps the playbook");
        for (table, column, definition) in ADDED_COLUMNS {
            assert!(has_column(&conn, table, column).unwrap(), "{table}.{column}");
            assert!(!add_column_if_missing(&conn, table, column, definition).unwrap(), "{table}.{column} is added once");
            assert!(!definition.contains("NOT NULL") || definition.contains("DEFAULT"), "{table}.{column} must keep old rows valid");
        }
    }

    #[test]
    fn v07_database_gains_rhythm_tables_and_exports_them() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in [MIGRATION, MIGRATION_PLANS, MIGRATION_IDEAS] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute("INSERT INTO ideas (id, title, created_at, updated_at) VALUES ('idea-1', 'kept', 'x', 'x')", []).unwrap();
        init(&conn).unwrap();
        crate::rhythm::upsert_slot(&conn, &obj(json!({"weekday": 0, "time_hhmm": "09:00"}))).unwrap();
        crate::rhythm::upsert_radar(&conn, &obj(json!({"excerpt": "Why?"}))).unwrap();
        init(&conn).unwrap();
        let out = export_all(&conn).unwrap();
        for table in ["ideas", "posting_slots", "reply_radar"] {
            assert_eq!(out[table].as_array().unwrap().len(), 1, "{table}");
        }
        assert_eq!(out["streak_pauses"], json!([]));
    }

    #[test]
    fn v08_database_gains_format_and_keeps_posts_and_reviews() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in [MIGRATION, MIGRATION_PLANS, MIGRATION_IDEAS, MIGRATION_RHYTHM] {
            conn.execute_batch(sql).unwrap();
        }
        for (table, column, definition) in ADDED_COLUMNS.iter().filter(|(_, c, _)| *c != "format") {
            add_column_if_missing(&conn, table, column, definition).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO profiles (id, created_at) VALUES (1, 'x');
             INSERT INTO published_posts (id, body, published_at, views, pillar, parent_post_id) VALUES (9, 'v2', '2026-12-01T10:00:00Z', 1200, 'Build', '4');
             INSERT INTO batch_reviews (id, week_start, post_id, verdict, note, created_at) VALUES (2, '2026-11-30', 9, 'repeat', 'why', 'x');",
        )
        .unwrap();
        init(&conn).unwrap();
        init(&conn).unwrap();
        let p = get(&conn, "published_posts", 9).unwrap().unwrap();
        assert_eq!((p["views"].as_i64(), p["pillar"].as_str(), p["parent_post_id"].as_str(), p["format"].as_str()), (Some(1200), Some("Build"), Some("4"), Some("")));
        assert_eq!(get(&conn, "batch_reviews", 2).unwrap().unwrap()["note"], "why");
        let saved = upsert(&conn, "published_posts", &obj(json!({"id": 9, "format": "image"}))).unwrap();
        assert_eq!((saved["format"].as_str(), saved["body"].as_str()), (Some("image"), Some("v2")));
    }

    #[test]
    fn v06_database_gains_v07_columns_and_keeps_every_value() {
        let conn = Connection::open_in_memory().unwrap();
        // Simulate a v0.6 database: only the first two migrations have run.
        conn.execute_batch(MIGRATION).unwrap();
        conn.execute_batch(MIGRATION_PLANS).unwrap();
        conn.execute_batch(
            "INSERT INTO profiles (id, handle, display_name, timezone, created_at) VALUES (1, 'me', '', 'UTC', 'x');
             INSERT INTO drafts (id, body, angle, status, visual_path, created_at, updated_at) VALUES (5, 'draft body', 'pillar:Build', 'ready', '/a.png', 'x', 'x');
             INSERT INTO published_posts (id, draft_id, body, published_at, views) VALUES (9, 5, 'post body', '2026-12-01T10:00:00Z', 1200);
             INSERT INTO scout_items (id, source, body, saved_at) VALUES (3, 'query', 'q', 'x');
             INSERT INTO voice_samples (id, body, views, is_top_post) VALUES (4, 'my post', 900, 1);",
        )
        .unwrap();
        assert!(!has_column(&conn, "drafts", "channel").unwrap());
        init(&conn).unwrap();
        init(&conn).unwrap();
        let d = get(&conn, "drafts", 5).unwrap().unwrap();
        assert_eq!((d["body"].as_str(), d["angle"].as_str(), d["status"].as_str()), (Some("draft body"), Some("pillar:Build"), Some("ready")));
        assert_eq!(d["visual_path"], "/a.png");
        assert_eq!(d["channel"], "x");
        assert_eq!(d["pillar"], "");
        assert!(d["parent_post_id"].is_null());
        let p = get(&conn, "published_posts", 9).unwrap().unwrap();
        assert_eq!(p["views"], 1200);
        assert_eq!(p["channel"], "x");
        assert_eq!(get(&conn, "scout_items", 3).unwrap().unwrap()["why"], "");
        let v = get(&conn, "voice_samples", 4).unwrap().unwrap();
        assert_eq!((v["body"].as_str(), v["views"].as_i64(), v["is_top_post"].as_i64()), (Some("my post"), Some(900), Some(1)));
        assert_eq!(v["kind"], "own_voice", "older samples are the user's own");
        let s = upsert(&conn, "voice_samples", &obj(json!({"body": "theirs", "kind": "style_inspiration"}))).unwrap();
        init(&conn).unwrap();
        assert_eq!(get(&conn, "voice_samples", s["id"].as_i64().unwrap()).unwrap().unwrap()["kind"], "style_inspiration");
        assert!(crate::ideas::list(&conn).unwrap().is_empty());
    }
}
