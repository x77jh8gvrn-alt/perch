//! Sunday Batch Review rows, written by perch-cli and shown in 05 Measure.
//!
//! Everything lives in batch_reviews. A row with a post_id is the verdict for that post, exactly as the
//! app writes it. A row without a post_id is a general note for the week: a Repeat, Fix or Stop line, or
//! the focus for the next week (verdict "focus").

use crate::db;
use rusqlite::{params, Connection};
use serde_json::{json, Map, Value};

pub const VERDICTS: &[&str] = &["repeat", "fix", "stop"];
pub const FOCUS: &str = "focus";

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

/// Monday of the week holding `day` (YYYY-MM-DD), the same as weekStart() in analytics.ts.
pub fn week_start(day: &str) -> Result<String, String> {
    use chrono::Datelike;
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| format!("bad date '{day}'"))?;
    Ok((d - chrono::Duration::days(d.weekday().num_days_from_monday() as i64)).format("%Y-%m-%d").to_string())
}

/// Adds the lines that are not there yet, so running the same audit twice changes nothing.
/// A focus replaces the week's earlier focus. Returns how many rows were added or changed.
pub fn add_notes(conn: &Connection, week: &str, notes: &[(String, String)]) -> Result<usize, String> {
    let mut changed = 0;
    for (verdict, note) in notes {
        let note = note.trim();
        if note.is_empty() {
            return Err(format!("{verdict} text is empty"));
        }
        let existing = db::list(conn, "batch_reviews")?.into_iter().find(|r| {
            r["week_start"] == week && r["post_id"].is_null() && r["verdict"] == *verdict && (verdict == FOCUS || r["note"] == note)
        });
        match existing {
            Some(r) if r["note"] == note => continue,
            Some(r) => {
                conn.execute("UPDATE batch_reviews SET note = ?1, created_at = ?2 WHERE id = ?3", params![note, now(), r["id"].as_i64()])
            }
            None => conn.execute(
                "INSERT INTO batch_reviews (week_start, verdict, note, created_at) VALUES (?1, ?2, ?3, ?4)",
                params![week, verdict, note, now()],
            ),
        }
        .map_err(|e| e.to_string())?;
        changed += 1;
    }
    Ok(changed)
}

/// Finds a post by its Notegami id or by its X post id.
pub fn find_post(conn: &Connection, key: &str) -> Result<Value, String> {
    let key = key.trim().trim_start_matches('#');
    db::list(conn, "published_posts")?
        .into_iter()
        .find(|p| p["id"].as_i64().map(|id| id.to_string()).as_deref() == Some(key) || p["x_post_id"].as_str() == Some(key))
        .ok_or_else(|| format!("no published post with id '{key}'"))
}

/// Sets the verdict of one post for a week. Without a note, the note already there is kept.
pub fn tag_post(conn: &Connection, week: &str, post_id: i64, verdict: &str, note: Option<&str>) -> Result<Value, String> {
    if !VERDICTS.contains(&verdict) {
        return Err(format!("--verdict must be one of {}, got '{verdict}'", VERDICTS.join(", ")));
    }
    let mut row = Map::new();
    if let Some(old) = db::list(conn, "batch_reviews")?.into_iter().find(|r| r["week_start"] == week && r["post_id"].as_i64() == Some(post_id)) {
        row.insert("id".into(), old["id"].clone());
    }
    row.insert("week_start".into(), json!(week));
    row.insert("post_id".into(), json!(post_id));
    row.insert("verdict".into(), json!(verdict));
    if let Some(n) = note {
        row.insert("note".into(), json!(n.trim()));
    }
    row.insert("created_at".into(), json!(now()));
    db::upsert(conn, "batch_reviews", &row)
}

/// One week's review: the general notes, the focus, and every post of that week with its verdict.
/// `day_of` turns a stored timestamp into a local day.
pub fn week_view(conn: &Connection, week: &str, day_of: impl Fn(&str) -> Option<String>) -> Result<Value, String> {
    let rows: Vec<Value> = db::list(conn, "batch_reviews")?.into_iter().filter(|r| r["week_start"] == week).collect();
    let general = |verdict: &str| -> Vec<Value> {
        rows.iter()
            .filter(|r| r["post_id"].is_null() && r["verdict"] == verdict)
            .map(|r| json!({ "id": r["id"], "note": r["note"] }))
            .collect()
    };
    let mut posts: Vec<Value> = Vec::new();
    for p in db::list(conn, "published_posts")? {
        let tag = rows.iter().find(|r| !r["post_id"].is_null() && r["post_id"] == p["id"]);
        let in_week = p["published_at"].as_str().and_then(&day_of).and_then(|d| week_start(&d).ok()).as_deref() == Some(week);
        if tag.is_some() || in_week {
            posts.push(json!({
                "id": p["id"], "x_post_id": p["x_post_id"], "published_at": p["published_at"], "body": p["body"],
                "views": p["views"], "pillar": p["pillar"], "format": p["format"], "parent_post_id": p["parent_post_id"],
                "review_id": tag.map(|t| t["id"].clone()), "verdict": tag.map(|t| t["verdict"].clone()), "note": tag.map(|t| t["note"].clone()),
            }));
        }
    }
    Ok(json!({
        "week_start": week,
        "repeat": general("repeat"),
        "fix": general("fix"),
        "stop": general("stop"),
        "focus": general(FOCUS).last().cloned(),
        "posts": posts,
    }))
}
