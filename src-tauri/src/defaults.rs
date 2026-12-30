//! Built-in default rule set (v1.6): the on/off switches for the viral mechanics rules.
//! The rule texts live in the web layer (defaultRules.ts). These tables are separate from
//! learning_rules, so a profile scan, which only reads and writes learning_rules, never touches them.
//! A missing row means "on", so new installs and upgrades start with the set switched on.

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub const VIRAL_SET: &str = "viral";

/// The ids of the built-in rules, same as DEFAULT_RULES in defaultRules.ts.
pub const VIRAL_RULE_IDS: &[&str] = &[
    "viral-first-hour",
    "viral-signal-hierarchy",
    "viral-negative-signal",
    "viral-cluster-clarity",
    "viral-cross-cluster",
    "viral-dwell-time",
    "viral-bookmark-ratio",
    "viral-quote-post",
    "viral-dark-social",
    "viral-format-half-life",
    "viral-archetypes",
    "viral-cut-list",
];

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn flag(conn: &Connection, sql: &str, key: &str) -> Result<bool, String> {
    let v: Option<i64> = conn.query_row(sql, [key], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    Ok(v.map(|n| n != 0).unwrap_or(true))
}

/// The set switch and every built-in rule's own switch.
pub fn state(conn: &Connection) -> Result<Value, String> {
    let enabled = flag(conn, "SELECT enabled FROM default_rule_sets WHERE set_id = ?1", VIRAL_SET)?;
    let mut rules = serde_json::Map::new();
    for id in VIRAL_RULE_IDS {
        rules.insert((*id).to_string(), json!(flag(conn, "SELECT enabled FROM default_rule_toggles WHERE rule_id = ?1", id)?));
    }
    Ok(json!({ "set_id": VIRAL_SET, "enabled": enabled, "rules": rules }))
}

pub fn set_enabled(conn: &Connection, enabled: bool) -> Result<Value, String> {
    conn.execute(
        "INSERT INTO default_rule_sets (set_id, enabled, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(set_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at",
        params![VIRAL_SET, enabled as i64, now()],
    )
    .map_err(|e| e.to_string())?;
    state(conn)
}

pub fn set_rule_enabled(conn: &Connection, rule_id: &str, enabled: bool) -> Result<Value, String> {
    let rule_id = rule_id.trim();
    if !VIRAL_RULE_IDS.contains(&rule_id) {
        return Err(format!("no default rule with id '{rule_id}'"));
    }
    conn.execute(
        "INSERT INTO default_rule_toggles (rule_id, set_id, enabled, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(rule_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at",
        params![rule_id, VIRAL_SET, enabled as i64, now()],
    )
    .map_err(|e| e.to_string())?;
    state(conn)
}

pub fn export(conn: &Connection) -> Result<Value, String> {
    state(conn)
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

    #[test]
    fn default_rules_are_on_for_new_and_upgraded_installs() {
        // An upgraded v1.5 database: everything up to the profile scan, plus a saved rule.
        let conn = Connection::open_in_memory().unwrap();
        for sql in [
            include_str!("../migrations/0001_init.sql"),
            include_str!("../migrations/0002_plans.sql"),
            include_str!("../migrations/0003_ideas.sql"),
            include_str!("../migrations/0004_rhythm.sql"),
            include_str!("../migrations/0005_learning_memory.sql"),
            include_str!("../migrations/0006_today_feed.sql"),
            include_str!("../migrations/0007_profile_scan.sql"),
        ] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute("ALTER TABLE learning_rules ADD COLUMN origin TEXT NOT NULL DEFAULT ''", []).unwrap();
        crate::memory::upsert_rule(&conn, json!({ "polarity": "repeat", "rule": "Kept rule", "origin": "user" }).as_object().unwrap()).unwrap();
        db::init(&conn).unwrap();
        let s = state(&conn).unwrap();
        assert_eq!(s["enabled"], true);
        for id in VIRAL_RULE_IDS {
            assert_eq!(s["rules"][id], true, "{id}");
        }
        assert_eq!(crate::memory::list_rules(&conn).unwrap().len(), 1, "seeding never adds rows to the playbook");
    }

    #[test]
    fn toggles_persist_across_reopening_and_migrations_stay_idempotent() {
        let dir = std::env::temp_dir().join(format!("perch-defaults-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("perch.db");
        let _ = std::fs::remove_file(&path);
        {
            let conn = db::open(&path).unwrap();
            set_rule_enabled(&conn, "viral-cut-list", false).unwrap();
            set_enabled(&conn, false).unwrap();
        }
        {
            let conn = db::open(&path).unwrap();
            db::init(&conn).unwrap();
            db::init(&conn).unwrap();
            let s = state(&conn).unwrap();
            assert_eq!(s["enabled"], false, "the set switch survives a restart and re-running migrations");
            assert_eq!(s["rules"]["viral-cut-list"], false);
            assert_eq!(s["rules"]["viral-first-hour"], true);
            let s = set_enabled(&conn, true).unwrap();
            assert_eq!(s["enabled"], true);
            assert_eq!(s["rules"]["viral-cut-list"], false, "turning the set back on keeps each rule's own switch");
            assert_eq!(set_rule_enabled(&conn, "viral-cut-list", true).unwrap()["rules"]["viral-cut-list"], true);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_default_rule_is_rejected() {
        let conn = mem();
        assert!(set_rule_enabled(&conn, "viral-nope", false).is_err());
        assert!(set_rule_enabled(&conn, "", false).is_err());
    }

    #[test]
    fn profile_scan_writes_never_touch_default_rules() {
        let conn = mem();
        set_rule_enabled(&conn, "viral-dwell-time", false).unwrap();
        let before = state(&conn).unwrap();
        let user = crate::memory::upsert_rule(&conn, json!({ "polarity": "avoid", "rule": "No share begging", "origin": "user" }).as_object().unwrap()).unwrap();
        let scan = crate::memory::upsert_rule(&conn, json!({ "polarity": "repeat", "rule": "Scan rule", "origin": "scan" }).as_object().unwrap()).unwrap();
        let scan_id = scan["id"].as_str().unwrap().to_string();
        crate::memory::upsert_rule(&conn, json!({ "id": scan_id, "rule": "Scan rule, reworded" }).as_object().unwrap()).unwrap();
        crate::memory::strengthen_rule(&conn, scan["id"].as_str().unwrap(), Some("https://x.com/me/status/1990000000000000001")).unwrap();
        crate::memory::set_rule_confidence(&conn, &scan_id, "retired").unwrap();
        crate::scan::restore_rule_snapshot(&conn, json!({ "id": scan_id, "polarity": "repeat", "rule": "Scan rule", "origin": "scan" }).as_object().unwrap()).unwrap();
        crate::memory::delete_rule(&conn, &scan_id).unwrap();
        crate::memory::delete_rule(&conn, user["id"].as_str().unwrap()).unwrap();
        crate::scan::save_scan(&conn, json!({ "id": "scan-1", "summary": "done" }).as_object().unwrap()).unwrap();
        assert_eq!(state(&conn).unwrap(), before);
        // Even a delete aimed straight at a default rule id cannot remove a playbook rule or a switch.
        let _ = crate::memory::delete_rule(&conn, "viral-dwell-time");
        assert_eq!(state(&conn).unwrap(), before);
    }

    #[test]
    fn migration_0008_is_additive_and_idempotent() {
        let sql = include_str!("../migrations/0008_default_rules.sql").to_uppercase().replace("ON DELETE CASCADE", "");
        for forbidden in ["DROP ", "DELETE ", "UPDATE ", "INSERT ", "ALTER TABLE"] {
            assert!(!sql.contains(forbidden), "found {forbidden}");
        }
        let conn = mem();
        set_enabled(&conn, false).unwrap();
        conn.execute_batch(include_str!("../migrations/0008_default_rules.sql")).unwrap();
        db::init(&conn).unwrap();
        assert_eq!(state(&conn).unwrap()["enabled"], false);
    }
}
