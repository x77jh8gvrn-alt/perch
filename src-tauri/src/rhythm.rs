//! Posting slots, the reply radar and streak pauses. Shared by the Tauri commands and perch-cli.
//!
//! Weekdays are 0 = Monday to 6 = Sunday everywhere in Notegami. Slot times are local wall-clock times.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{json, Map, Value};

pub const WEEKDAYS: &[&str] = &["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
pub const RADAR_KINDS: &[&str] = &["audition_reply", "high_leverage", "why_queue"];
pub const RADAR_STATUSES: &[&str] = &["open", "resolved", "saved", "converted"];

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn one_of(what: &str, value: &str, allowed: &[&str]) -> Result<(), String> {
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(format!("{what} must be one of {}, got '{value}'", allowed.join(", ")))
    }
}

fn given_id(input: &Map<String, Value>) -> Option<String> {
    input.get("id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// Value of a text field: the input when given, otherwise the stored one, otherwise empty.
fn text(input: &Map<String, Value>, existing: &Option<Value>, key: &str) -> String {
    match input.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        _ => existing.as_ref().and_then(|e| e[key].as_str()).unwrap_or("").to_string(),
    }
}

fn delete_row(conn: &Connection, table: &str, what: &str, id: &str) -> Result<(), String> {
    match conn.execute(&format!("DELETE FROM {table} WHERE id = ?1"), [id]).map_err(|e| e.to_string())? {
        0 => Err(format!("no {what} with id '{id}'")),
        _ => Ok(()),
    }
}

/// Accepts a full id or a unique prefix of one, so the CLI can use the ids it prints.
pub(crate) fn resolve(rows: Vec<Value>, what: &str, key: &str) -> Result<String, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err(format!("{what} id is empty"));
    }
    let ids: Vec<&str> = rows.iter().filter_map(|r| r["id"].as_str()).collect();
    if ids.contains(&key) {
        return Ok(key.to_string());
    }
    let hits: Vec<&&str> = ids.iter().filter(|i| i.starts_with(key)).collect();
    match hits.as_slice() {
        [one] => Ok(one.to_string()),
        [] => Err(format!("no {what} with id '{key}'")),
        many => Err(format!("'{key}' matches {} {what}s; use a longer id", many.len())),
    }
}

// ---- Posting slots ----

const SLOT_COLS: &str = "id, weekday, time_hhmm, label, pillar, enabled, created_at";

fn slot_json(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "weekday": r.get::<_, i64>(1)?,
        "time_hhmm": r.get::<_, String>(2)?,
        "label": r.get::<_, String>(3)?,
        "pillar": r.get::<_, String>(4)?,
        "enabled": r.get::<_, i64>(5)?,
        "created_at": r.get::<_, String>(6)?,
    }))
}

/// "9:00" and "09:00" become "09:00". Anything that is not a 24-hour time is an error.
pub fn normalize_hhmm(value: &str) -> Result<String, String> {
    let bad = || format!("time must be HH:MM in 24-hour time, got '{value}'");
    let (h, m) = value.trim().split_once(':').ok_or_else(bad)?;
    let digits = |s: &str| !s.is_empty() && s.len() <= 2 && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(h) || !digits(m) || m.len() != 2 {
        return Err(bad());
    }
    let (h, m): (u32, u32) = (h.parse().map_err(|_| bad())?, m.parse().map_err(|_| bad())?);
    if h > 23 || m > 59 {
        return Err(bad());
    }
    Ok(format!("{h:02}:{m:02}"))
}

/// "mon", "Monday" or "0" to 0..6, where 0 is Monday.
pub fn parse_weekday(value: &str) -> Result<i64, String> {
    let v = value.trim().to_lowercase();
    const FULL: &[&str] = &["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    if let Ok(n) = v.parse::<i64>() {
        if (0..=6).contains(&n) {
            return Ok(n);
        }
    } else if let Some(i) = WEEKDAYS.iter().position(|d| *d == v).or_else(|| FULL.iter().position(|d| *d == v)) {
        return Ok(i as i64);
    }
    Err(format!("weekday must be mon, tue, wed, thu, fri, sat, sun or 0-6 (0 = Monday), got '{value}'"))
}

/// Every slot, Monday first, then by time.
pub fn list_slots(conn: &Connection) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {SLOT_COLS} FROM posting_slots ORDER BY weekday, time_hhmm, id"))
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], slot_json).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn get_slot(conn: &Connection, id: &str) -> Result<Option<Value>, String> {
    conn.query_row(&format!("SELECT {SLOT_COLS} FROM posting_slots WHERE id = ?1"), [id], slot_json)
        .optional()
        .map_err(|e| e.to_string())
}

/// Creates a slot when the id is missing or unknown, otherwise updates only the provided fields.
pub fn upsert_slot(conn: &Connection, input: &Map<String, Value>) -> Result<Value, String> {
    let id = given_id(input);
    let existing = match &id {
        Some(id) => get_slot(conn, id)?,
        None => None,
    };
    let weekday = match input.get("weekday") {
        Some(v) => v.as_i64().filter(|d| (0..=6).contains(d)).ok_or("weekday must be 0 (Monday) to 6 (Sunday)")?,
        None => existing.as_ref().and_then(|e| e["weekday"].as_i64()).ok_or("slot weekday is missing")?,
    };
    let time = normalize_hhmm(&text(input, &existing, "time_hhmm"))?;
    let enabled = match input.get("enabled") {
        Some(Value::Bool(b)) => i64::from(*b),
        Some(v) => i64::from(v.as_i64().ok_or("enabled must be 0 or 1")? != 0),
        None => existing.as_ref().and_then(|e| e["enabled"].as_i64()).unwrap_or(1),
    };
    let id = id.unwrap_or_else(|| format!("slot-{}", uuid::Uuid::new_v4()));
    let taken: Option<String> = conn
        .query_row("SELECT id FROM posting_slots WHERE weekday = ?1 AND time_hhmm = ?2 AND id <> ?3", params![weekday, time, id], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if taken.is_some() {
        return Err(format!("there is already a slot on {} at {time}", WEEKDAYS[weekday as usize]));
    }
    conn.execute(
        "INSERT INTO posting_slots (id, weekday, time_hhmm, label, pillar, enabled, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET weekday = excluded.weekday, time_hhmm = excluded.time_hhmm, label = excluded.label,
           pillar = excluded.pillar, enabled = excluded.enabled",
        params![id, weekday, time, text(input, &existing, "label"), text(input, &existing, "pillar"), enabled, now()],
    )
    .map_err(|e| e.to_string())?;
    get_slot(conn, &id)?.ok_or_else(|| "slot vanished after write".to_string())
}

/// Deletes a slot. Drafts planned at that time keep their planned time.
pub fn delete_slot(conn: &Connection, id: &str) -> Result<(), String> {
    delete_row(conn, "posting_slots", "slot", id)
}

pub fn resolve_slot(conn: &Connection, key: &str) -> Result<String, String> {
    resolve(list_slots(conn)?, "slot", key)
}

// ---- Reply radar ----

const RADAR_COLS: &str =
    "id, kind, author_handle, author_followers, post_url, post_id, excerpt, suggested_angle, status, created_at, updated_at";

fn radar_json(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "kind": r.get::<_, String>(1)?,
        "author_handle": r.get::<_, String>(2)?,
        "author_followers": r.get::<_, i64>(3)?,
        "post_url": r.get::<_, String>(4)?,
        "post_id": r.get::<_, String>(5)?,
        "excerpt": r.get::<_, String>(6)?,
        "suggested_angle": r.get::<_, String>(7)?,
        "status": r.get::<_, String>(8)?,
        "created_at": r.get::<_, String>(9)?,
        "updated_at": r.get::<_, String>(10)?,
    }))
}

/// Digits after "/status/" in an X link, or an empty string.
fn post_id_of(url: &str) -> String {
    url.split_once("/status/").map(|(_, rest)| rest.chars().take_while(|c| c.is_ascii_digit()).collect()).unwrap_or_default()
}

/// Every radar item, newest first. The app ranks them by author size and freshness.
pub fn list_radar(conn: &Connection) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {RADAR_COLS} FROM reply_radar ORDER BY created_at DESC, id ASC"))
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], radar_json).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn get_radar(conn: &Connection, id: &str) -> Result<Option<Value>, String> {
    conn.query_row(&format!("SELECT {RADAR_COLS} FROM reply_radar WHERE id = ?1"), [id], radar_json)
        .optional()
        .map_err(|e| e.to_string())
}

/// Creates a radar item, or updates only the provided fields of an existing one.
///
/// Without an id, an item of the same kind for the same X post is updated instead of
/// duplicated, and its status stays as it was. A repeated search never reopens a resolved item.
pub fn upsert_radar(conn: &Connection, input: &Map<String, Value>) -> Result<Value, String> {
    let mut id = given_id(input);
    if id.is_none() {
        let url = input.get("post_url").and_then(|v| v.as_str()).unwrap_or("");
        let post_id = input.get("post_id").and_then(|v| v.as_str()).map(str::to_string).filter(|p| !p.is_empty()).unwrap_or_else(|| post_id_of(url));
        let kind = input.get("kind").and_then(|v| v.as_str()).unwrap_or("why_queue");
        if !post_id.is_empty() {
            id = conn
                .query_row("SELECT id FROM reply_radar WHERE kind = ?1 AND post_id = ?2 LIMIT 1", params![kind, post_id], |r| r.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
        }
    }
    let existing = match &id {
        Some(id) => get_radar(conn, id)?,
        None => None,
    };
    let field = |key: &str| text(input, &existing, key);
    let kind = Some(field("kind")).filter(|k| !k.is_empty()).unwrap_or_else(|| "why_queue".into());
    one_of("reply kind", &kind, RADAR_KINDS)?;
    let status = Some(field("status")).filter(|s| !s.is_empty()).unwrap_or_else(|| "open".into());
    one_of("reply status", &status, RADAR_STATUSES)?;
    let excerpt = field("excerpt");
    if excerpt.is_empty() {
        return Err("reply text is empty".into());
    }
    let url = field("post_url");
    if !url.is_empty() && !url.starts_with("https://") && !url.starts_with("http://") {
        return Err(format!("post url must start with https://, got '{url}'"));
    }
    let post_id = Some(field("post_id")).filter(|p| !p.is_empty()).unwrap_or_else(|| post_id_of(&url));
    let handle = match field("author_handle").trim_start_matches('@') {
        "" => String::new(),
        h => format!("@{h}"),
    };
    let followers = match input.get("author_followers") {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0).max(0),
        _ => existing.as_ref().and_then(|e| e["author_followers"].as_i64()).unwrap_or(0),
    };
    let ts = now();
    let created = Some(field("created_at")).filter(|c| !c.is_empty()).unwrap_or_else(|| ts.clone());
    let id = id.unwrap_or_else(|| format!("reply-{}", uuid::Uuid::new_v4()));
    conn.execute(
        "INSERT INTO reply_radar (id, kind, author_handle, author_followers, post_url, post_id, excerpt, suggested_angle, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, author_handle = excluded.author_handle,
           author_followers = excluded.author_followers, post_url = excluded.post_url, post_id = excluded.post_id,
           excerpt = excluded.excerpt, suggested_angle = excluded.suggested_angle, status = excluded.status,
           updated_at = excluded.updated_at",
        params![id, kind, handle, followers, url, post_id, excerpt, field("suggested_angle"), status, created, ts],
    )
    .map_err(|e| e.to_string())?;
    get_radar(conn, &id)?.ok_or_else(|| "reply vanished after write".to_string())
}

pub fn set_radar_status(conn: &Connection, id: &str, status: &str) -> Result<Value, String> {
    one_of("reply status", status, RADAR_STATUSES)?;
    conn.execute("UPDATE reply_radar SET status = ?1, updated_at = ?2 WHERE id = ?3", params![status, now(), id])
        .map_err(|e| e.to_string())?;
    get_radar(conn, id)?.ok_or_else(|| format!("no reply with id '{id}'"))
}

pub fn delete_radar(conn: &Connection, id: &str) -> Result<(), String> {
    delete_row(conn, "reply_radar", "reply", id)
}

pub fn resolve_radar(conn: &Connection, key: &str) -> Result<String, String> {
    resolve(list_radar(conn)?, "reply", key)
}

// ---- Streak pauses ----

const PAUSES_KEY: &str = "streak_pauses";

/// Paused day ranges, oldest first: [{ "start": "YYYY-MM-DD", "end": "YYYY-MM-DD" }], both days included.
/// Past pauses are kept because those days must never break the streak later.
pub fn streak_pauses(conn: &Connection) -> Result<Value, String> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM app_settings WHERE key = ?1", [PAUSES_KEY], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(r) => serde_json::from_str(&r).map_err(|e| format!("stored streak pauses are not valid: {e}")),
        None => Ok(json!([])),
    }
}

pub fn set_streak_pauses(conn: &Connection, pauses: &Value) -> Result<Value, String> {
    let list = pauses.as_array().ok_or("streak pauses must be a list")?;
    let mut clean = Vec::new();
    for p in list {
        let day = |key: &str| {
            p[key]
                .as_str()
                .filter(|d| d.len() == 10)
                .and_then(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
                .ok_or(format!("streak pause {key} must be YYYY-MM-DD"))
        };
        let (start, end) = (day("start")?, day("end")?);
        let days = (end - start).num_days() + 1;
        if !(1..=28).contains(&days) {
            return Err("a streak pause lasts between 1 day and 4 weeks".into());
        }
        clean.push(json!({ "start": start.to_string(), "end": end.to_string() }));
    }
    let value = Value::Array(clean);
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![PAUSES_KEY, value.to_string(), now()],
    )
    .map_err(|e| e.to_string())?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init(&conn).unwrap();
        conn
    }

    fn obj(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn slots_roundtrip_in_week_order() {
        let conn = mem();
        let sun = upsert_slot(&conn, &obj(json!({ "weekday": 6, "time_hhmm": "18:30" }))).unwrap();
        let mon = upsert_slot(&conn, &obj(json!({ "weekday": 0, "time_hhmm": "9:00", "label": "Morning", "pillar": "Build" }))).unwrap();
        assert_eq!((mon["time_hhmm"].as_str(), mon["enabled"].as_i64()), (Some("09:00"), Some(1)));
        let ids: Vec<Value> = list_slots(&conn).unwrap().iter().map(|s| s["id"].clone()).collect();
        assert_eq!(ids, vec![mon["id"].clone(), sun["id"].clone()]);

        let off = upsert_slot(&conn, &obj(json!({ "id": mon["id"], "enabled": false }))).unwrap();
        assert_eq!(off["enabled"], 0);
        assert_eq!((off["label"].as_str(), off["time_hhmm"].as_str()), (Some("Morning"), Some("09:00")));
        assert_eq!(off["created_at"], mon["created_at"]);

        delete_slot(&conn, mon["id"].as_str().unwrap()).unwrap();
        assert!(delete_slot(&conn, mon["id"].as_str().unwrap()).is_err());
        assert_eq!(list_slots(&conn).unwrap().len(), 1);
    }

    #[test]
    fn slots_reject_bad_and_duplicate_times() {
        let conn = mem();
        for bad in ["24:00", "9", "09:60", "9:5", "+9:00", "aa:bb", ""] {
            assert!(upsert_slot(&conn, &obj(json!({ "weekday": 0, "time_hhmm": bad }))).is_err(), "{bad}");
        }
        assert!(upsert_slot(&conn, &obj(json!({ "weekday": 7, "time_hhmm": "09:00" }))).is_err());
        assert!(upsert_slot(&conn, &obj(json!({ "time_hhmm": "09:00" }))).is_err());
        upsert_slot(&conn, &obj(json!({ "weekday": 0, "time_hhmm": "09:00" }))).unwrap();
        assert!(upsert_slot(&conn, &obj(json!({ "weekday": 0, "time_hhmm": "9:00" }))).is_err());
        assert_eq!(list_slots(&conn).unwrap().len(), 1);
        assert_eq!((parse_weekday("Mon"), parse_weekday("sunday"), parse_weekday("6")), (Ok(0), Ok(6), Ok(6)));
        assert!(parse_weekday("7").is_err() && parse_weekday("funday").is_err());
    }

    #[test]
    fn radar_dedupes_posts_and_never_reopens_them() {
        let conn = mem();
        let hit = json!({ "kind": "high_leverage", "author_handle": "levelsio", "author_followers": 600000, "post_url": "https://x.com/levelsio/status/123?s=20", "excerpt": "Ship it" });
        let a = upsert_radar(&conn, &obj(hit.clone())).unwrap();
        assert_eq!((a["author_handle"].as_str(), a["post_id"].as_str(), a["status"].as_str()), (Some("@levelsio"), Some("123"), Some("open")));
        set_radar_status(&conn, a["id"].as_str().unwrap(), "resolved").unwrap();
        let mut again = obj(hit);
        again.insert("author_followers".into(), json!(610000));
        let b = upsert_radar(&conn, &again).unwrap();
        assert_eq!(b["id"], a["id"]);
        assert_eq!((b["status"].as_str(), b["author_followers"].as_i64()), (Some("resolved"), Some(610000)));
        // The same post can still be a different kind of item.
        again.insert("kind".into(), json!("why_queue"));
        upsert_radar(&conn, &again).unwrap();
        assert_eq!(list_radar(&conn).unwrap().len(), 2);
    }

    #[test]
    fn radar_rejects_bad_values() {
        let conn = mem();
        assert!(upsert_radar(&conn, &obj(json!({ "excerpt": " " }))).is_err());
        assert!(upsert_radar(&conn, &obj(json!({ "excerpt": "x", "kind": "spam" }))).is_err());
        assert!(upsert_radar(&conn, &obj(json!({ "excerpt": "x", "status": "maybe" }))).is_err());
        assert!(upsert_radar(&conn, &obj(json!({ "excerpt": "x", "post_url": "file:///etc/passwd" }))).is_err());
        assert!(set_radar_status(&conn, "missing", "resolved").is_err());
        let why = upsert_radar(&conn, &obj(json!({ "id": "why-1", "excerpt": "Why did that change?", "created_at": "2026-12-01T10:00:00Z" }))).unwrap();
        assert_eq!((why["kind"].as_str(), why["created_at"].as_str()), (Some("why_queue"), Some("2026-12-01T10:00:00Z")));
        assert_eq!(resolve_radar(&conn, "why").unwrap(), "why-1");
        delete_radar(&conn, "why-1").unwrap();
        assert!(delete_radar(&conn, "why-1").is_err());
    }

    #[test]
    fn streak_pauses_persist_and_are_limited_to_four_weeks() {
        let conn = mem();
        assert_eq!(streak_pauses(&conn).unwrap(), json!([]));
        let p = json!([{ "start": "2026-12-01", "end": "2026-12-28" }]);
        set_streak_pauses(&conn, &p).unwrap();
        crate::db::init(&conn).unwrap();
        assert_eq!(streak_pauses(&conn).unwrap(), p);
        assert!(set_streak_pauses(&conn, &json!([{ "start": "2026-12-01", "end": "2026-12-29" }])).is_err());
        assert!(set_streak_pauses(&conn, &json!([{ "start": "2026-12-02", "end": "2026-12-01" }])).is_err());
        assert!(set_streak_pauses(&conn, &json!([{ "start": "soon", "end": "2026-12-01" }])).is_err());
        assert_eq!(streak_pauses(&conn).unwrap(), p);
    }
}
