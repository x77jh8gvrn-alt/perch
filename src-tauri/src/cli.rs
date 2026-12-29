//! Local perch-cli agent bridge. Reads and writes the same SQLite database as the
//! Notegami GUI, reusing the app's migrations (db) and perch.plan.v1 import (plans).

use crate::{db, ideas, memory, plans, reviews, rhythm, x_fetch};
use rusqlite::Connection;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

pub const HELP: &str = "perch-cli - agent bridge for the Notegami macOS app

USAGE:
  perch-cli [--db <path>] [--json] <command> [args]

GLOBAL OPTIONS:
  --db <path>     Database file (default: ~/Library/Application Support/com.perch.app/perch.db,
                  or NOTEGAMI_DB_PATH / PERCH_DB_PATH)
  --json          Print machine-readable JSON

COMMANDS:
  status                                   Active plan, followers, milestones, today's checklist, drafts
  db-path                                  Print the resolved perch.db path
  plan import <file.json>                  Import a perch.plan.v1 bundle as the active plan
  plan show                                Show the active plan and its milestones
  milestone list                           List milestones of the active plan
  milestone add <title> [--target-followers N] [--target-date YYYY-MM-DD] [--week N] [--phase P] [--description D]
  milestone done <id>                      Mark a milestone done
  milestone undone <id>                    Mark a milestone not done
  checklist list [--date YYYY-MM-DD]       Today's Plan checklist (originals, spacing, reply cap, week milestone)
  checklist check <key|id>                 Mark a checklist item done (milestone:<id>, week, or a milestone id)
  checklist uncheck <key|id>               Mark a checklist item not done
  draft list [--status draft|ready|published]
  draft add --text \"...\" [--pillar P] [--kind K] [--status S] [--planned-at ISO]
            [--format text|image|quote|thread] [--parent-post ID]
            [--idea-id ID] [--first-reply TEXT_OR_URL]
                                           --parent-post links a V2 to the post it repeats
                                           --idea-id links the draft and its Idea Bank card (a unique id prefix
                                           works). The idea's pillar and source link are used unless you give others.
                                           --first-reply is the link or text for the first reply under the post
  idea list [--status idea|drafting|ready|posted] [--pillar P] [--source S]
  idea add --title \"...\" [--notes N] [--pillar P] [--source-url URL] [--status S]
           [--source manual|scout|rss|reply|measure|quick-capture]
  idea status <id> <idea|drafting|ready|posted>
                                           Move an idea (a unique id prefix works)
  idea delete <id>                         Delete an idea
  slot list                                List recurring posting slots (local time, week starts Monday)
  slot add --day <mon..sun|0-6> --time HH:MM [--label L] [--pillar P]
                                           Add a weekly slot (0 = Monday, 6 = Sunday)
  slot delete <id>                         Delete a slot; planned drafts keep their time
  reply list [--kind audition_reply|high_leverage|why_queue] [--status open|resolved|saved|converted]
  reply add --text \"...\" [--kind K] [--author @handle] [--followers N] [--url URL] [--angle A]
                                           Add a reply to the Engage Radar (default kind: why_queue)
  reply resolve <id>                       Mark a reply resolved (a unique id prefix works)
  reply delete <id>                        Delete a reply from the radar
  review list [--week YYYY-MM-DD] [--all]  Sunday Batch Review: notes, focus, and the week's posts with verdicts
  review add [--week YYYY-MM-DD] [--repeat \"...\"] [--fix \"...\"] [--stop \"...\"] [--focus \"...\"] [--followers N]
                                           Repeat, Fix and Stop can each be given more than once. Running the same
                                           review again adds nothing twice. --focus is next week's focus.
  review add --post <id> --verdict <repeat|fix|stop> [--note N] [--week YYYY-MM-DD]
                                           Tag one post, by its Notegami id or X post id
  review delete <id>                       Delete a review note or tag
  audit ...                                Alias for review
  memory rules [--status active|emerging|proven|retired] [--polarity avoid|repeat|experiment]
                                           List the Account Playbook rules
  memory add-rule --polarity avoid|repeat|experiment --rule \"...\" [--scope global|<pillar>] [--rationale \"...\"]
                  [--trigger none|share_cta|long_fold|keywords] [--trigger-value \"phrase, phrase\"]
                  [--confidence emerging|proven] [--evidence-url URL]
                                           A trigger makes Memory Guard warn in Studio (avoid rules only). A rule that is
                                           already saved is strengthened by a new --evidence-url instead of added twice.
  memory confirm-rule <id> [--evidence-url URL]
                                           One more post proves the rule. An emerging rule becomes proven at 2
  memory retire-rule <id>                  Stop using a rule, but keep it (a unique id prefix works)
  memory restore-rule <id>                 Use a retired rule again
  memory delete-rule <id>                  Delete a rule
  memory postmortems [--outcome flop|winner|note]
                                           List post-mortems
  memory add-postmortem --outcome flop|winner|note --summary \"...\" [--post-url URL] [--excerpt \"...\"] [--pillar P]
                        [--views N] [--median N] [--audience-fit \"...\"] [--hook-and-fold \"...\"]
                        [--media-and-format \"...\"] [--cta-and-tone \"...\"] [--timing \"...\"] [--next-time \"...\"]
                                           Text, pillar and views come from the post log when the post is in it.
                                           A second flop or winner entry for the same post updates the first.
  memory delete-postmortem <id>            Delete a post-mortem
  metrics log [--date YYYY-MM-DD] [--followers N] [--replies N] [--originals N]
  metrics list                             List logged daily metrics
  snapshot ...                             Alias for metrics log
  help                                     Show this help. Every command also takes --help, for example: draft --help
";

struct Args {
    db: Option<String>,
    json: bool,
    rest: Vec<String>,
}

fn split_args(argv: &[String]) -> Result<Args, String> {
    let mut out = Args { db: None, json: false, rest: Vec::new() };
    let mut i = 0;
    while i < argv.len() {
        let a = &argv[i];
        if a == "--json" {
            out.json = true;
        } else if a == "--db" {
            i += 1;
            out.db = Some(argv.get(i).ok_or("--db needs a path")?.clone());
        } else if let Some(p) = a.strip_prefix("--db=") {
            out.db = Some(p.to_string());
        } else {
            out.rest.push(a.clone());
        }
        i += 1;
    }
    Ok(out)
}

/// Pulls --flag value (or --flag=value) out of args. Returns the value if present.
fn take_opt(args: &mut Vec<String>, flag: &str) -> Result<Option<String>, String> {
    let mut found = None;
    let mut i = 0;
    while i < args.len() {
        if args[i] == flag {
            if i + 1 >= args.len() {
                return Err(format!("{flag} needs a value"));
            }
            found = Some(args.remove(i + 1));
            args.remove(i);
            continue;
        }
        if let Some(v) = args[i].strip_prefix(&format!("{flag}=")) {
            found = Some(v.to_string());
            args.remove(i);
            continue;
        }
        i += 1;
    }
    Ok(found)
}

/// Every value of a flag that may be given more than once.
fn take_all(args: &mut Vec<String>, flag: &str) -> Result<Vec<String>, String> {
    let prefix = format!("{flag}=");
    let mut out = Vec::new();
    let mut i = 0;
    while i < args.len() {
        if args[i] == flag {
            if i + 1 >= args.len() {
                return Err(format!("{flag} needs a value"));
            }
            out.push(args.remove(i + 1));
            args.remove(i);
        } else if let Some(v) = args[i].strip_prefix(&prefix) {
            out.push(v.to_string());
            args.remove(i);
        } else {
            i += 1;
        }
    }
    Ok(out)
}

fn take_int(args: &mut Vec<String>, flag: &str) -> Result<Option<i64>, String> {
    match take_opt(args, flag)? {
        Some(v) => v.trim().replace(',', "").parse::<i64>().map(Some).map_err(|_| format!("{flag} must be a whole number, got '{v}'")),
        None => Ok(None),
    }
}

fn is_day(s: &str) -> bool {
    chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok() && s.len() == 10
}

fn take_day(args: &mut Vec<String>, flag: &str) -> Result<Option<String>, String> {
    match take_opt(args, flag)? {
        Some(v) if is_day(&v) => Ok(Some(v)),
        Some(v) => Err(format!("{flag} must be YYYY-MM-DD, got '{v}'")),
        None => Ok(None),
    }
}

fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

/// Default database path, matching Tauri's app_data_dir() for identifier com.perch.app.
pub fn default_db_path() -> PathBuf {
    // The new name wins when both are set; the old one keeps working.
    for var in ["NOTEGAMI_DB_PATH", "PERCH_DB_PATH"] {
        if let Ok(p) = std::env::var(var) {
            if !p.trim().is_empty() {
                return PathBuf::from(p);
            }
        }
    }
    let home = std::env::var("HOME").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("."));
    if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support").join("com.perch.app").join("perch.db")
    } else if cfg!(target_os = "windows") {
        std::env::var("APPDATA").map(PathBuf::from).unwrap_or(home).join("com.perch.app").join("perch.db")
    } else {
        std::env::var("XDG_DATA_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home.join(".local").join("share"))
            .join("com.perch.app")
            .join("perch.db")
    }
}

fn active_plan(conn: &Connection) -> Result<Option<Value>, String> {
    let plans = db::list(conn, "growth_plans")?;
    Ok(plans.iter().find(|p| p["is_active"].as_i64() == Some(1)).cloned().or_else(|| plans.last().cloned()))
}

fn plan_milestones(conn: &Connection, plan_id: i64) -> Result<Vec<Value>, String> {
    let mut rows: Vec<Value> = db::list(conn, "plan_milestones")?
        .into_iter()
        .filter(|m| m["plan_id"].as_i64() == Some(plan_id))
        .collect();
    rows.sort_by_key(|m| (m["sort_order"].as_i64().unwrap_or(0), m["week_number"].as_i64().unwrap_or(0), m["id"].as_i64().unwrap_or(0)));
    Ok(rows)
}

fn latest_followers(conn: &Connection, fallback: i64) -> Result<i64, String> {
    let mut rows: Vec<(String, i64)> = db::list(conn, "daily_metrics")?
        .into_iter()
        .filter_map(|d| Some((d["day"].as_str()?.to_string(), d["followers"].as_i64()?)))
        .collect();
    rows.sort();
    Ok(rows.last().map(|r| r.1).unwrap_or(fallback))
}

/// Local calendar day of an RFC3339 / ISO timestamp, matching the GUI's localDay().
fn local_day_of(ts: &str) -> Option<String> {
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(ts) {
        return Some(dt.with_timezone(&chrono::Local).format("%Y-%m-%d").to_string());
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(ts, "%Y-%m-%dT%H:%M:%S") {
        return Some(dt.format("%Y-%m-%d").to_string());
    }
    ts.get(0..10).filter(|d| is_day(d)).map(|d| d.to_string())
}

fn plan_day(plan: &Value, day: &str) -> i64 {
    let start = plan["start_date"].as_str().and_then(|s| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok());
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok();
    match (start, d) {
        (Some(s), Some(d)) => ((d - s).num_days() + 1).max(0),
        _ => 1,
    }
}

fn s(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Null => "-".into(),
        other => other.to_string(),
    }
}

fn mark(done: bool) -> &'static str {
    if done { "[x]" } else { "[ ]" }
}

struct Out {
    json: Value,
    text: String,
}

fn milestones_text(ms: &[Value]) -> String {
    if ms.is_empty() {
        return "  (no milestones)\n".into();
    }
    ms.iter()
        .map(|m| {
            let tf = m["target_followers"].as_i64().map(|n| format!(" (target {n})")).unwrap_or_default();
            format!(
                "  {} #{:<3} W{:<2} {:<12} {}{}\n",
                mark(m["done"].as_i64() == Some(1)),
                m["id"].as_i64().unwrap_or(0),
                m["week_number"].as_i64().unwrap_or(0),
                s(&m["phase"]),
                s(&m["title"]),
                tf
            )
        })
        .collect()
}

fn status(conn: &Connection, path: &str) -> Result<Out, String> {
    let plan = active_plan(conn)?;
    let drafts = db::list(conn, "drafts")?;
    let day = today();
    let mut by_status = Map::new();
    for d in &drafts {
        let k = s(&d["status"]);
        let n = by_status.get(&k).and_then(|v| v.as_i64()).unwrap_or(0) + 1;
        by_status.insert(k, json!(n));
    }
    let (plan_json, ms_done, ms_total, followers) = match &plan {
        Some(p) => {
            let id = p["id"].as_i64().unwrap_or(0);
            let ms = plan_milestones(conn, id)?;
            let done = ms.iter().filter(|m| m["done"].as_i64() == Some(1)).count();
            let f = latest_followers(conn, p["start_followers"].as_i64().unwrap_or(0))?;
            (json!(p), done, ms.len(), Some(f))
        }
        None => (Value::Null, 0, 0, latest_followers(conn, 0).ok().filter(|f| *f > 0)),
    };
    let checklist = checklist_items(conn, &day)?;
    let c_done = checklist.iter().filter(|c| c["done"].as_bool() == Some(true)).count();
    let text = {
        let mut t = String::new();
        match &plan {
            Some(p) => {
                t.push_str(&format!("Active plan: {} (@{})\n", s(&p["name"]), s(&p["handle"])));
                t.push_str(&format!(
                    "Followers:   {} / {} (start {})\n",
                    followers.unwrap_or(0),
                    p["target_followers"].as_i64().unwrap_or(0),
                    p["start_followers"].as_i64().unwrap_or(0)
                ));
                t.push_str(&format!("Day:         {} of {}\n", plan_day(p, &day), p["target_days"].as_i64().unwrap_or(0)));
            }
            None => {
                t.push_str("Active plan: (none - import one with: perch-cli plan import <file.json>)\n");
                if let Some(f) = followers {
                    t.push_str(&format!("Followers:   {f}\n"));
                }
            }
        }
        t.push_str(&format!("Milestones:  {ms_done}/{ms_total} done\n"));
        t.push_str(&format!("Checklist:   {c_done}/{} done today ({day})\n", checklist.len()));
        t.push_str(&format!("Drafts:      {} total {}\n", drafts.len(), Value::Object(by_status.clone())));
        t.push_str(&format!("Database:    {path}\n"));
        t
    };
    Ok(Out {
        json: json!({
            "db_path": path,
            "date": day,
            "active_plan": plan_json,
            "followers_current": followers,
            "followers_target": plan.as_ref().map(|p| p["target_followers"].clone()),
            "milestones": { "done": ms_done, "total": ms_total },
            "checklist": { "done": c_done, "total": checklist.len(), "items": checklist },
            "drafts": { "total": drafts.len(), "by_status": by_status },
        }),
        text,
    })
}

fn plan_show(conn: &Connection) -> Result<Out, String> {
    let plan = active_plan(conn)?.ok_or("no growth plan yet - run: perch-cli plan import <file.json>")?;
    let id = plan["id"].as_i64().unwrap_or(0);
    let ms = plan_milestones(conn, id)?;
    let followers = latest_followers(conn, plan["start_followers"].as_i64().unwrap_or(0))?;
    let pillars: Vec<String> = plan["pillars_json"]
        .as_str()
        .and_then(|p| serde_json::from_str::<Value>(p).ok())
        .and_then(|v| v.as_array().map(|a| a.iter().map(|p| s(&p["name"])).collect()))
        .unwrap_or_default();
    let text = format!(
        "{} (@{}){}\nGoal: {} -> {} followers in {} days (start {})\nDaily: {} originals, reply cap {}\nFollowers now: {}\nPillars: {}\nMilestones:\n{}",
        s(&plan["name"]),
        s(&plan["handle"]),
        if plan["is_active"].as_i64() == Some(1) { " [active]" } else { "" },
        plan["start_followers"].as_i64().unwrap_or(0),
        plan["target_followers"].as_i64().unwrap_or(0),
        plan["target_days"].as_i64().unwrap_or(0),
        s(&plan["start_date"]),
        plan["daily_post_target"].as_i64().unwrap_or(0),
        plan["daily_reply_cap"].as_i64().unwrap_or(0),
        followers,
        if pillars.is_empty() { "-".to_string() } else { pillars.join(", ") },
        milestones_text(&ms)
    );
    Ok(Out { json: json!({ "plan": plan, "followers_current": followers, "milestones": ms }), text })
}

fn plan_import(conn: &Connection, args: &[String]) -> Result<Out, String> {
    let file = args.first().ok_or("usage: perch-cli plan import <file.json>")?;
    let raw = if file == "-" {
        use std::io::Read;
        let mut buf = String::new();
        std::io::stdin().read_to_string(&mut buf).map_err(|e| e.to_string())?;
        buf
    } else {
        std::fs::read_to_string(file).map_err(|e| format!("cannot read {file}: {e}"))?
    };
    let bundle: Value = serde_json::from_str(&raw).map_err(|e| format!("invalid JSON in {file}: {e}"))?;
    let res = plans::import_bundle(conn, &bundle)?;
    let text = format!(
        "Imported '{}' as the active plan (id {}). Milestones: {}, voice samples added: {}, scout queries added: {}.\n",
        s(&res["plan"]["name"]),
        res["plan"]["id"],
        res["milestones"],
        res["voice_samples_added"],
        res["scout_queries_added"]
    );
    Ok(Out { json: res, text })
}

fn milestone_cmd(conn: &Connection, sub: &str, mut args: Vec<String>) -> Result<Out, String> {
    match sub {
        "list" => {
            let plan = active_plan(conn)?.ok_or("no growth plan yet")?;
            let ms = plan_milestones(conn, plan["id"].as_i64().unwrap_or(0))?;
            let text = format!("Milestones for {}:\n{}", s(&plan["name"]), milestones_text(&ms));
            Ok(Out { json: json!(ms), text })
        }
        "add" => {
            let target_followers = take_int(&mut args, "--target-followers")?;
            let target_date = take_day(&mut args, "--target-date")?;
            let week = take_int(&mut args, "--week")?;
            let phase = take_opt(&mut args, "--phase")?;
            let description = take_opt(&mut args, "--description")?;
            let title = args.join(" ").trim().to_string();
            if title.is_empty() {
                return Err("usage: perch-cli milestone add <title> [--target-followers N] [--target-date YYYY-MM-DD]".into());
            }
            let plan = active_plan(conn)?.ok_or("no active growth plan - import or create a plan first")?;
            let plan_id = plan["id"].as_i64().unwrap_or(0);
            let existing = plan_milestones(conn, plan_id)?;
            let week = week.unwrap_or_else(|| existing.iter().filter_map(|m| m["week_number"].as_i64()).max().unwrap_or(0) + 1);
            let sort = existing.iter().filter_map(|m| m["sort_order"].as_i64()).max().map(|n| n + 1).unwrap_or(0);
            let phase = phase.unwrap_or_else(|| plans::default_phase(week));
            // plan_milestones has no date column, so a target date is kept in the description.
            let mut desc = description.unwrap_or_default();
            if let Some(d) = &target_date {
                if !desc.is_empty() {
                    desc.push(' ');
                }
                desc.push_str(&format!("(Target date: {d})"));
            }
            let mut row = Map::new();
            row.insert("plan_id".into(), json!(plan_id));
            row.insert("phase".into(), json!(phase));
            row.insert("week_number".into(), json!(week));
            row.insert("title".into(), json!(title));
            row.insert("description".into(), json!(desc));
            row.insert("target_followers".into(), target_followers.map(|n| json!(n)).unwrap_or(Value::Null));
            row.insert("done".into(), json!(0));
            row.insert("sort_order".into(), json!(sort));
            let saved = db::upsert(conn, "plan_milestones", &row)?;
            let text = format!("Added milestone #{}: {}\n", saved["id"], s(&saved["title"]));
            Ok(Out { json: saved, text })
        }
        "done" | "undone" => {
            let id: i64 = args.first().ok_or_else(|| format!("usage: perch-cli milestone {sub} <id>"))?.trim_start_matches('#').parse().map_err(|_| "milestone id must be a number".to_string())?;
            set_milestone_done(conn, id, sub == "done")
        }
        other => Err(format!("unknown milestone command '{other}' (list, add, done, undone)")),
    }
}

fn set_milestone_done(conn: &Connection, id: i64, done: bool) -> Result<Out, String> {
    if db::get(conn, "plan_milestones", id)?.is_none() {
        return Err(format!("milestone #{id} not found"));
    }
    let mut row = Map::new();
    row.insert("id".into(), json!(id));
    row.insert("done".into(), json!(if done { 1 } else { 0 }));
    let saved = db::upsert(conn, "plan_milestones", &row)?;
    let text = format!("{} milestone #{}: {}\n", if done { "Checked" } else { "Unchecked" }, id, s(&saved["title"]));
    Ok(Out { json: saved, text })
}

/// Today's Plan checklist, computed exactly like the GUI's 00 Plan dashboard.
fn checklist_items(conn: &Connection, day: &str) -> Result<Vec<Value>, String> {
    let plan = active_plan(conn)?;
    let posts = db::list(conn, "published_posts")?;
    let daily = db::list(conn, "daily_metrics")?;
    let post_target = plan.as_ref().and_then(|p| p["daily_post_target"].as_i64()).unwrap_or(2);
    let reply_cap = plan.as_ref().and_then(|p| p["daily_reply_cap"].as_i64()).unwrap_or(80);
    let originals = posts.iter().filter(|p| p["published_at"].as_str().and_then(local_day_of).as_deref() == Some(day)).count() as i64;
    let replies = daily.iter().find(|d| d["day"].as_str() == Some(day)).and_then(|d| d["replies_sent"].as_i64()).unwrap_or(0);

    // Spacing: safe when the most recent post is at least 4 hours before the end of the
    // requested day (for today, before now).
    let is_today = day == today();
    let reference = if is_today {
        chrono::Utc::now().timestamp_millis()
    } else {
        chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
            .ok()
            .and_then(|d| d.succ_opt())
            .and_then(|d| d.and_hms_opt(0, 0, 0))
            .and_then(|dt| dt.and_local_timezone(chrono::Local).single())
            .map(|dt| dt.timestamp_millis())
            .unwrap_or_else(|| chrono::Utc::now().timestamp_millis())
    };
    let last = posts
        .iter()
        .filter_map(|p| p["published_at"].as_str())
        .filter_map(|ts| chrono::DateTime::parse_from_rfc3339(ts).ok().map(|d| d.timestamp_millis()))
        .filter(|t| *t <= reference)
        .max();
    let spacing_safe = last.map(|t| reference - t >= 4 * 3_600_000).unwrap_or(true);

    let mut items = vec![
        json!({ "key": "originals", "label": format!("Publish {post_target} standalone original{}", if post_target == 1 { "" } else { "s" }), "done": originals >= post_target, "detail": format!("{originals} / {post_target} posted"), "checkable": false }),
        json!({ "key": "spacing", "label": "Keep 4+ hours between posts", "done": spacing_safe, "detail": if spacing_safe { "Spacing is clear" } else { "Wait for the 4-hour spacing window" }, "checkable": false }),
        json!({ "key": "replies", "label": format!("Stay under {reply_cap} replies"), "done": replies < reply_cap, "detail": format!("{replies} / {reply_cap} replies"), "checkable": false }),
    ];
    if let Some(p) = &plan {
        let week = (plan_day(p, day).max(1) + 6) / 7;
        let ms = plan_milestones(conn, p["id"].as_i64().unwrap_or(0))?;
        if let Some(m) = ms.iter().find(|m| m["week_number"].as_i64() == Some(week)) {
            let id = m["id"].as_i64().unwrap_or(0);
            items.push(json!({ "key": format!("milestone:{id}"), "milestone_id": id, "label": format!("Week {week}: {}", s(&m["title"])), "done": m["done"].as_i64() == Some(1), "detail": s(&m["description"]), "checkable": true }));
        }
    }
    Ok(items)
}

fn checklist_cmd(conn: &Connection, sub: &str, mut args: Vec<String>) -> Result<Out, String> {
    match sub {
        "list" => {
            let day = take_day(&mut args, "--date")?.unwrap_or_else(today);
            let items = checklist_items(conn, &day)?;
            let mut text = format!("Today's Plan checklist for {day}:\n");
            for it in &items {
                text.push_str(&format!("  {} {:<14} {} - {}\n", mark(it["done"].as_bool() == Some(true)), s(&it["key"]), s(&it["label"]), s(&it["detail"])));
            }
            Ok(Out { json: json!({ "date": day, "items": items }), text })
        }
        "check" | "uncheck" => {
            let key = args.first().ok_or_else(|| format!("usage: perch-cli checklist {sub} <milestone:ID|week|ID>"))?.clone();
            let done = sub == "check";
            let id: i64 = if key == "week" {
                let day = today();
                let items = checklist_items(conn, &day)?;
                items.iter().find_map(|i| i["milestone_id"].as_i64()).ok_or("no milestone for this week")?
            } else if let Some(rest) = key.strip_prefix("milestone:") {
                rest.parse().map_err(|_| format!("bad milestone key '{key}'"))?
            } else if let Ok(n) = key.trim_start_matches('#').parse::<i64>() {
                n
            } else if ["originals", "spacing", "replies"].contains(&key.as_str()) {
                return Err(format!(
                    "'{key}' is computed by Notegami (from published posts and daily metrics) and cannot be checked directly. Log data with: perch-cli metrics log --replies N"
                ));
            } else {
                return Err(format!("unknown checklist item '{key}'"));
            };
            set_milestone_done(conn, id, done)
        }
        other => Err(format!("unknown checklist command '{other}' (list, check, uncheck)")),
    }
}

fn draft_cmd(conn: &Connection, sub: &str, mut args: Vec<String>) -> Result<Out, String> {
    match sub {
        "list" => {
            let status = take_opt(&mut args, "--status")?;
            let rows: Vec<Value> = db::list(conn, "drafts")?
                .into_iter()
                .filter(|d| status.as_deref().map(|st| d["status"].as_str() == Some(st)).unwrap_or(true))
                .collect();
            let mut text = format!("{} draft{}\n", rows.len(), if rows.len() == 1 { "" } else { "s" });
            for d in &rows {
                let body = s(&d["body"]).replace('\n', " ");
                let short: String = body.chars().take(80).collect();
                text.push_str(&format!("  #{:<4} {:<9} {:<18} {}\n", d["id"].as_i64().unwrap_or(0), s(&d["status"]), d["angle"].as_str().unwrap_or(""), short));
            }
            Ok(Out { json: json!(rows), text })
        }
        "add" => {
            let text_flag = take_opt(&mut args, "--text")?;
            let idea = match take_opt(&mut args, "--idea-id")? {
                Some(id) => {
                    let id = ideas::resolve_id(conn, &id)?;
                    ideas::list(conn)?.into_iter().find(|i| i["id"].as_str() == Some(id.as_str()))
                }
                None => None,
            };
            let idea_text = |key: &str| idea.as_ref().and_then(|i| i[key].as_str()).map(str::trim).filter(|t| !t.is_empty()).map(str::to_string);
            let first_reply = take_opt(&mut args, "--first-reply")?.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
            let pillar = take_opt(&mut args, "--pillar")?.or_else(|| idea_text("pillar"));
            let kind = take_opt(&mut args, "--kind")?;
            let status = take_opt(&mut args, "--status")?.unwrap_or_else(|| "draft".into());
            let planned = take_opt(&mut args, "--planned-at")?;
            let format = take_opt(&mut args, "--format")?.unwrap_or_default();
            if !["", "text", "image", "quote", "thread"].contains(&format.as_str()) {
                return Err(format!("--format must be text, image, quote, or thread, got '{format}'"));
            }
            let parent = match take_opt(&mut args, "--parent-post")? {
                Some(p) => json!(s(&reviews::find_post(conn, &p)?["id"])),
                None => Value::Null,
            };
            let body = match text_flag {
                Some(t) => {
                    no_extra(&args)?;
                    t
                }
                None if args.is_empty() => return Err("usage: perch-cli draft add --text \"...\" [--pillar P] [--kind K] [--status S] [--idea-id ID] [--first-reply T]".into()),
                None => match args.iter().find(|a| a.starts_with("--")) {
                    Some(flag) => return Err(format!("unexpected argument '{flag}'")),
                    None => args.join(" "),
                },
            };
            if body.trim().is_empty() {
                return Err("draft text is empty".into());
            }
            if !["draft", "ready", "published"].contains(&status.as_str()) {
                return Err(format!("--status must be draft, ready, or published, got '{status}'"));
            }
            let quote = kind.as_deref().map(str::trim) == Some("quote") || format == "quote";
            if quote && first_reply.is_some() {
                return Err("a quote draft keeps the link of the post it quotes, so it cannot take --first-reply. Use --idea-id to quote the idea's source post".into());
            }
            // An idea saved in Measure repeats one of the user's own posts: link it as the original, as Studio does.
            let repeats = idea.as_ref().filter(|i| i["source"] == "measure").and_then(|i| x_fetch::parse_post_url(i["source_url"].as_str()?)).map(|p| p.id);
            let parent = if parent.is_null() { json!(repeats) } else { parent };
            // source_url is the quoted post on quote drafts, and Studio's first-reply field on every other draft.
            let source_url = first_reply.or_else(|| if repeats.is_some() { None } else { idea_text("source_url") });
            // Studio stores a pillar selection as angle "pillar:<name>"; otherwise angle is the post kind.
            // A quote keeps its kind, because Studio needs it to know what source_url means.
            let angle = match (&pillar, &kind) {
                _ if quote => Some("quote".to_string()),
                (Some(p), _) => Some(format!("pillar:{}", p.trim())),
                (None, Some(k)) => Some(k.trim().to_string()),
                _ => None,
            };
            let ts = now();
            let mut row = Map::new();
            row.insert("profile_id".into(), json!(1));
            row.insert("body".into(), json!(body));
            row.insert("pillar".into(), json!(pillar.as_deref().unwrap_or("").trim()));
            row.insert("angle".into(), angle.map(Value::String).unwrap_or(Value::Null));
            row.insert("format".into(), json!(format));
            row.insert("parent_post_id".into(), parent);
            row.insert("status".into(), json!(status));
            row.insert("planned_at".into(), planned.map(Value::String).unwrap_or(Value::Null));
            row.insert("created_at".into(), json!(ts));
            row.insert("updated_at".into(), json!(ts));
            row.insert("source_url".into(), json!(source_url));
            let idea_id = idea_text("id");
            row.insert("idea_id".into(), json!(idea_id));
            // The draft and the card's link are written together or not at all.
            let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
            let mut saved = db::upsert(&tx, "drafts", &row)?;
            let mut text = format!("Added draft #{} ({})\n", saved["id"], s(&saved["status"]));
            if let Some(id) = &idea_id {
                let card = match status.as_str() {
                    "published" => "posted",
                    "ready" => "ready",
                    _ => "drafting",
                };
                let mut link = Map::new();
                link.insert("id".into(), json!(id));
                link.insert("linked_draft_id".into(), json!(s(&saved["id"])));
                link.insert("status".into(), json!(card));
                ideas::upsert(&tx, &link)?;
                text.push_str(&format!("Linked to idea {id} ({card})\n"));
            }
            tx.commit().map_err(|e| e.to_string())?;
            if !quote {
                saved["first_reply"] = saved["source_url"].clone();
            }
            Ok(Out { json: saved, text })
        }
        other => Err(format!("unknown draft command '{other}' (list, add)")),
    }
}

fn idea_cmd(conn: &Connection, sub: &str, mut args: Vec<String>) -> Result<Out, String> {
    let no_extra = |args: &[String]| match args.first() {
        Some(a) => Err(format!("unexpected argument '{a}'")),
        None => Ok(()),
    };
    match sub {
        "list" => {
            let status = take_opt(&mut args, "--status")?;
            let pillar = take_opt(&mut args, "--pillar")?;
            let source = take_opt(&mut args, "--source")?;
            no_extra(&args)?;
            let is = |i: &Value, key: &str, want: &Option<String>| want.as_deref().map(|w| i[key].as_str().unwrap_or("").eq_ignore_ascii_case(w.trim())).unwrap_or(true);
            let rows: Vec<Value> = ideas::list(conn)?
                .into_iter()
                .filter(|i| is(i, "status", &status) && is(i, "pillar", &pillar) && is(i, "source", &source))
                .collect();
            let mut text = format!("{} idea{}\n", rows.len(), if rows.len() == 1 { "" } else { "s" });
            for i in &rows {
                let short: String = s(&i["title"]).replace('\n', " ").chars().take(80).collect();
                text.push_str(&format!("  {}  {:<8} {:<13} {}\n", s(&i["id"]), s(&i["status"]), s(&i["source"]), short));
            }
            Ok(Out { json: json!(rows), text })
        }
        "add" => {
            let mut row = Map::new();
            for (flag, key) in [("--notes", "notes"), ("--pillar", "pillar"), ("--source-url", "source_url"), ("--source", "source"), ("--status", "status")] {
                if let Some(v) = take_opt(&mut args, flag)? {
                    row.insert(key.into(), json!(v));
                }
            }
            let title = match take_opt(&mut args, "--title")? {
                Some(t) => {
                    no_extra(&args)?;
                    t
                }
                None if args.is_empty() => return Err("usage: perch-cli idea add --title \"...\" [--notes N] [--pillar P] [--source S] [--source-url URL]".into()),
                None => match args.iter().find(|a| a.starts_with("--")) {
                    Some(flag) => return Err(format!("unexpected argument '{flag}'")),
                    None => args.join(" "),
                },
            };
            row.insert("title".into(), json!(title));
            let saved = ideas::upsert(conn, &row)?;
            let text = format!("Added idea {} ({})\n", s(&saved["id"]), s(&saved["status"]));
            Ok(Out { json: saved, text })
        }
        "status" => {
            let [id, status] = args.as_slice() else {
                return Err("usage: perch-cli idea status <id> <idea|drafting|ready|posted>".into());
            };
            let id = ideas::resolve_id(conn, id)?;
            let saved = ideas::set_status(conn, &id, status)?;
            let text = format!("Idea {id} is now {}\n", s(&saved["status"]));
            Ok(Out { json: saved, text })
        }
        "delete" => {
            let [id] = args.as_slice() else {
                return Err("usage: perch-cli idea delete <id>".into());
            };
            let id = ideas::resolve_id(conn, id)?;
            ideas::delete(conn, &id)?;
            Ok(Out { json: json!({ "deleted": id }), text: format!("Deleted idea {id}\n") })
        }
        other => Err(format!("unknown idea command '{other}' (list, add, status, delete)")),
    }
}

/// Rejects leftover arguments, so a mistyped flag is not silently ignored.
fn no_extra(args: &[String]) -> Result<(), String> {
    match args.first() {
        Some(a) => Err(format!("unexpected argument '{a}'")),
        None => Ok(()),
    }
}

fn slot_line(slot: &Value) -> String {
    let day = rhythm::WEEKDAYS.get(slot["weekday"].as_i64().unwrap_or(0) as usize).copied().unwrap_or("?");
    let off = if slot["enabled"].as_i64() == Some(0) { " (off)" } else { "" };
    let extra: Vec<&str> = ["label", "pillar"].iter().filter_map(|k| slot[*k].as_str()).filter(|t| !t.is_empty()).collect();
    format!("{}  {day} {}{off} {}", s(&slot["id"]), s(&slot["time_hhmm"]), extra.join(" · ")).trim_end().to_string()
}

fn slot_cmd(conn: &Connection, sub: &str, mut args: Vec<String>) -> Result<Out, String> {
    match sub {
        "list" => {
            no_extra(&args)?;
            let rows = rhythm::list_slots(conn)?;
            let mut text = format!("{} posting slot{}\n", rows.len(), if rows.len() == 1 { "" } else { "s" });
            for r in &rows {
                text.push_str(&format!("  {}\n", slot_line(r)));
            }
            Ok(Out { json: json!(rows), text })
        }
        "add" => {
            let usage = "usage: perch-cli slot add --day <mon..sun> --time HH:MM [--label L] [--pillar P]";
            let day = take_opt(&mut args, "--day")?.ok_or(usage)?;
            let time = take_opt(&mut args, "--time")?.ok_or(usage)?;
            let mut row = Map::new();
            for (flag, key) in [("--label", "label"), ("--pillar", "pillar")] {
                if let Some(v) = take_opt(&mut args, flag)? {
                    row.insert(key.into(), json!(v));
                }
            }
            no_extra(&args)?;
            row.insert("weekday".into(), json!(rhythm::parse_weekday(&day)?));
            row.insert("time_hhmm".into(), json!(time));
            let saved = rhythm::upsert_slot(conn, &row)?;
            let text = format!("Added slot {}\n", slot_line(&saved));
            Ok(Out { json: saved, text })
        }
        "delete" => {
            let [id] = args.as_slice() else {
                return Err("usage: perch-cli slot delete <id>".into());
            };
            let id = rhythm::resolve_slot(conn, id)?;
            rhythm::delete_slot(conn, &id)?;
            Ok(Out { json: json!({ "deleted": id }), text: format!("Deleted slot {id}\n") })
        }
        other => Err(format!("unknown slot command '{other}' (list, add, delete)")),
    }
}

fn reply_cmd(conn: &Connection, sub: &str, mut args: Vec<String>) -> Result<Out, String> {
    match sub {
        "list" => {
            let kind = take_opt(&mut args, "--kind")?;
            let status = take_opt(&mut args, "--status")?;
            no_extra(&args)?;
            for (value, allowed, what) in [(&kind, rhythm::RADAR_KINDS, "--kind"), (&status, rhythm::RADAR_STATUSES, "--status")] {
                if let Some(v) = value.as_deref().filter(|v| !allowed.contains(v)) {
                    return Err(format!("{what} must be one of {}, got '{v}'", allowed.join(", ")));
                }
            }
            let is = |r: &Value, key: &str, want: &Option<String>| want.as_deref().map(|w| r[key] == w).unwrap_or(true);
            let rows: Vec<Value> = rhythm::list_radar(conn)?.into_iter().filter(|r| is(r, "kind", &kind) && is(r, "status", &status)).collect();
            let mut text = format!("{} repl{}\n", rows.len(), if rows.len() == 1 { "y" } else { "ies" });
            for r in &rows {
                let short: String = s(&r["excerpt"]).replace('\n', " ").chars().take(80).collect();
                text.push_str(&format!("  {}  {:<9} {:<14} {} {}\n", s(&r["id"]), s(&r["status"]), s(&r["kind"]), s(&r["author_handle"]), short));
            }
            Ok(Out { json: json!(rows), text })
        }
        "add" => {
            let mut row = Map::new();
            for (flag, key) in [("--text", "excerpt"), ("--kind", "kind"), ("--author", "author_handle"), ("--url", "post_url"), ("--angle", "suggested_angle")] {
                if let Some(v) = take_opt(&mut args, flag)? {
                    row.insert(key.into(), json!(v));
                }
            }
            if let Some(n) = take_int(&mut args, "--followers")? {
                row.insert("author_followers".into(), json!(n));
            }
            no_extra(&args)?;
            if !row.contains_key("excerpt") {
                return Err("usage: perch-cli reply add --text \"...\" [--kind K] [--author @handle] [--followers N] [--url URL] [--angle A]".into());
            }
            let saved = rhythm::upsert_radar(conn, &row)?;
            let text = format!("Saved reply {} ({}, {})\n", s(&saved["id"]), s(&saved["kind"]), s(&saved["status"]));
            Ok(Out { json: saved, text })
        }
        "resolve" => {
            let [id] = args.as_slice() else {
                return Err("usage: perch-cli reply resolve <id>".into());
            };
            let saved = rhythm::set_radar_status(conn, &rhythm::resolve_radar(conn, id)?, "resolved")?;
            let text = format!("Resolved reply {}\n", s(&saved["id"]));
            Ok(Out { json: saved, text })
        }
        "delete" => {
            let [id] = args.as_slice() else {
                return Err("usage: perch-cli reply delete <id>".into());
            };
            let id = rhythm::resolve_radar(conn, id)?;
            rhythm::delete_radar(conn, &id)?;
            Ok(Out { json: json!({ "deleted": id }), text: format!("Deleted reply {id}\n") })
        }
        other => Err(format!("unknown reply command '{other}' (list, add, resolve, delete)")),
    }
}

fn review_text(view: &Value) -> String {
    let mut t = format!("Sunday Batch Review, week of {}\n", s(&view["week_start"]));
    for (key, title) in [("repeat", "Repeat"), ("fix", "Fix"), ("stop", "Stop")] {
        for r in view[key].as_array().into_iter().flatten() {
            t.push_str(&format!("  #{:<4} {title:<7} {}\n", s(&r["id"]), s(&r["note"])));
        }
    }
    if !view["focus"].is_null() {
        t.push_str(&format!("  #{:<4} Focus   {}\n", s(&view["focus"]["id"]), s(&view["focus"]["note"])));
    }
    let posts = view["posts"].as_array().cloned().unwrap_or_default();
    t.push_str(&format!("{} post{}\n", posts.len(), if posts.len() == 1 { "" } else { "s" }));
    for p in &posts {
        let short: String = s(&p["body"]).replace('\n', " ").chars().take(70).collect();
        t.push_str(&format!("  post {:<5} {:<7} {:>8} views  {}\n", s(&p["id"]), s(&p["verdict"]), s(&p["views"]), short));
    }
    t
}

fn review_cmd(conn: &Connection, sub: &str, mut args: Vec<String>) -> Result<Out, String> {
    let week_of = |day: Option<String>| reviews::week_start(&day.unwrap_or_else(today));
    match sub {
        "list" | "show" => {
            let all = args.iter().position(|a| a == "--all").map(|i| args.remove(i)).is_some();
            let day = take_day(&mut args, "--week")?;
            no_extra(&args)?;
            if !all {
                let view = reviews::week_view(conn, &week_of(day)?, local_day_of)?;
                return Ok(Out { text: review_text(&view), json: view });
            }
            if day.is_some() {
                return Err("use --week or --all, not both".into());
            }
            let mut weeks: Vec<String> = db::list(conn, "batch_reviews")?.iter().filter_map(|r| r["week_start"].as_str().map(str::to_string)).collect();
            weeks.sort();
            weeks.dedup();
            let views = weeks.iter().rev().map(|w| reviews::week_view(conn, w, local_day_of)).collect::<Result<Vec<_>, _>>()?;
            let text = if views.is_empty() { "No reviews yet\n".to_string() } else { views.iter().map(review_text).collect::<Vec<_>>().join("\n") };
            Ok(Out { json: json!(views), text })
        }
        "add" => {
            let usage = "usage: perch-cli review add [--week YYYY-MM-DD] [--repeat T] [--fix T] [--stop T] [--focus T] [--followers N], or review add --post <id> --verdict <repeat|fix|stop> [--note N]";
            let week = week_of(take_day(&mut args, "--week")?)?;
            let post = take_opt(&mut args, "--post")?;
            let verdict = take_opt(&mut args, "--verdict")?;
            let note = take_opt(&mut args, "--note")?;
            let followers = take_int(&mut args, "--followers")?;
            let focus = take_opt(&mut args, "--focus")?;
            let mut notes: Vec<(String, String)> = Vec::new();
            for key in reviews::VERDICTS {
                notes.extend(take_all(&mut args, &format!("--{key}"))?.into_iter().map(|v| (key.to_string(), v)));
            }
            notes.extend(focus.map(|f| (reviews::FOCUS.to_string(), f)));
            no_extra(&args)?;
            if post.is_some() != verdict.is_some() || (note.is_some() && post.is_none()) || (post.is_none() && notes.is_empty()) {
                return Err(usage.into());
            }
            // All or nothing, so a mistake in one flag never leaves half a review behind.
            let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
            if let (Some(p), Some(v)) = (&post, &verdict) {
                let id = reviews::find_post(conn, p)?["id"].as_i64().unwrap_or(0);
                reviews::tag_post(conn, &week, id, v, note.as_deref())?;
            }
            let changed = reviews::add_notes(conn, &week, &notes)? + usize::from(post.is_some());
            if let Some(f) = followers {
                metrics_log(conn, vec!["--followers".into(), f.to_string()])?;
            }
            tx.commit().map_err(|e| e.to_string())?;
            let view = reviews::week_view(conn, &week, local_day_of)?;
            let text = format!("Saved {changed} review {}\n{}", if changed == 1 { "entry" } else { "entries" }, review_text(&view));
            Ok(Out { json: view, text })
        }
        "delete" => {
            let [id] = args.as_slice() else {
                return Err("usage: perch-cli review delete <id>".into());
            };
            let id: i64 = id.trim_start_matches('#').parse().map_err(|_| "review id must be a number".to_string())?;
            if db::get(conn, "batch_reviews", id)?.is_none() {
                return Err(format!("review #{id} not found"));
            }
            db::delete(conn, "batch_reviews", id)?;
            Ok(Out { json: json!({ "deleted": id }), text: format!("Deleted review #{id}\n") })
        }
        other => Err(format!("unknown review command '{other}' (list, add, delete)")),
    }
}

/// The active plan's exact pillar name. A scope that matches no pillar would never reach Studio, so it is an error.
fn pillar_name(conn: &Connection, flag: &str, name: &str) -> Result<String, String> {
    let name = name.trim();
    let pillars: Vec<String> = active_plan(conn)?
        .and_then(|p| serde_json::from_str::<Vec<Value>>(p["pillars_json"].as_str()?).ok())
        .unwrap_or_default()
        .iter()
        .filter_map(|p| p["name"].as_str().or_else(|| p.as_str()).map(str::to_string))
        .collect();
    if pillars.is_empty() || name.is_empty() {
        return Ok(name.to_string());
    }
    pillars
        .iter()
        .find(|p| p.trim().to_lowercase() == name.to_lowercase())
        .cloned()
        .ok_or_else(|| format!("{flag} '{name}' is not a pillar of the active plan ({})", pillars.join("; ")))
}

fn rule_text(r: &Value) -> String {
    let guard = match r["trigger_type"].as_str() {
        Some("keywords") => format!(" [guard: {}]", s(&r["trigger_value"])),
        Some("none") | None => String::new(),
        Some(t) => format!(" [guard: {t}]"),
    };
    format!("  {}  {:<10} {:<8} {:>3}x  {}: {}{guard}\n", s(&r["id"]), s(&r["polarity"]), s(&r["confidence"]), s(&r["evidence_count"]), s(&r["scope"]), s(&r["rule"]))
}

fn memory_cmd(conn: &Connection, sub: &str, mut args: Vec<String>) -> Result<Out, String> {
    let one_id = |args: &[String]| match args {
        [id] => Ok(id.clone()),
        _ => Err(format!("usage: perch-cli memory {sub} <id>")),
    };
    let one_of = |flag: &str, value: &Option<String>, allowed: &[&str]| match value {
        Some(v) if !allowed.contains(&v.as_str()) => Err(format!("{flag} must be one of {}, got '{v}'", allowed.join(", "))),
        _ => Ok(()),
    };
    match sub {
        "rules" => {
            let status = take_opt(&mut args, "--status")?;
            let polarity = take_opt(&mut args, "--polarity")?;
            no_extra(&args)?;
            one_of("--status", &status, &["active", "emerging", "proven", "retired"])?;
            one_of("--polarity", &polarity, memory::POLARITIES)?;
            let rows: Vec<Value> = memory::list_rules(conn)?
                .into_iter()
                .filter(|r| match status.as_deref() {
                    Some("active") => r["confidence"] != "retired",
                    Some(st) => r["confidence"] == st,
                    None => true,
                })
                .filter(|r| polarity.as_deref().map(|p| r["polarity"] == p).unwrap_or(true))
                .collect();
            let text = format!("{} rule{}\n{}", rows.len(), if rows.len() == 1 { "" } else { "s" }, rows.iter().map(rule_text).collect::<String>());
            Ok(Out { json: json!(rows), text })
        }
        "add-rule" => {
            let mut row = Map::new();
            for (flag, key) in [("--polarity", "polarity"), ("--rule", "rule"), ("--rationale", "rationale"), ("--trigger", "trigger_type"), ("--trigger-value", "trigger_value"), ("--confidence", "confidence")] {
                if let Some(v) = take_opt(&mut args, flag)? {
                    row.insert(key.into(), json!(v));
                }
            }
            let scope = take_opt(&mut args, "--scope")?.unwrap_or_else(|| memory::GLOBAL.into());
            let evidence = take_opt(&mut args, "--evidence-url")?;
            no_extra(&args)?;
            if !row.contains_key("polarity") || !row.contains_key("rule") {
                return Err("usage: perch-cli memory add-rule --polarity avoid|repeat|experiment --rule \"...\" [--scope global|<pillar>] [--rationale T] [--trigger T] [--trigger-value T] [--confidence C] [--evidence-url URL]".into());
            }
            if row.get("confidence").is_some_and(|c| c == "retired") {
                return Err("--confidence must be emerging or proven. Use memory retire-rule to retire a rule".into());
            }
            if row.contains_key("trigger_value") && row.get("trigger_type").map(|t| t != "keywords").unwrap_or(true) {
                return Err("--trigger-value needs --trigger keywords".into());
            }
            let scope = if scope.trim().eq_ignore_ascii_case(memory::GLOBAL) { memory::GLOBAL.to_string() } else { pillar_name(conn, "--scope", &scope)? };
            row.insert("scope".into(), json!(scope));
            row.insert("evidence_post_urls".into(), json!(evidence.into_iter().collect::<Vec<_>>()));
            let known = memory::find_duplicate(conn, &s(&row["polarity"]), &scope, &s(&row["rule"]))?;
            let saved = memory::upsert_rule(conn, &row)?;
            let head = match &known {
                None => "Added",
                Some(old) if old["evidence_count"] != saved["evidence_count"] => "Strengthened",
                Some(_) => "Already saved, unchanged:",
            };
            let mut text = format!("{head} rule\n{}", rule_text(&saved));
            if saved["confidence"] == "retired" {
                text.push_str("This rule is retired. Use memory restore-rule to use it again.\n");
            }
            Ok(Out { json: saved, text })
        }
        "confirm-rule" => {
            let evidence = take_opt(&mut args, "--evidence-url")?;
            let id = memory::resolve_rule(conn, &one_id(&args)?)?;
            let saved = memory::strengthen_rule(conn, &id, evidence.as_deref())?;
            Ok(Out { text: format!("Rule is now\n{}", rule_text(&saved)), json: saved })
        }
        "retire-rule" | "restore-rule" => {
            let id = memory::resolve_rule(conn, &one_id(&args)?)?;
            let saved = if sub == "retire-rule" { memory::set_rule_confidence(conn, &id, "retired")? } else { memory::restore_rule(conn, &id)? };
            Ok(Out { text: format!("Rule {id} is now {}\n", s(&saved["confidence"])), json: saved })
        }
        "delete-rule" => {
            let id = memory::resolve_rule(conn, &one_id(&args)?)?;
            memory::delete_rule(conn, &id)?;
            Ok(Out { json: json!({ "deleted": id }), text: format!("Deleted rule {id}\n") })
        }
        "postmortems" => {
            let outcome = take_opt(&mut args, "--outcome")?;
            no_extra(&args)?;
            one_of("--outcome", &outcome, memory::OUTCOMES)?;
            let rows: Vec<Value> = memory::list_learnings(conn)?.into_iter().filter(|l| outcome.as_deref().map(|o| l["outcome"] == o).unwrap_or(true)).collect();
            let mut text = format!("{} post-mortem{}\n", rows.len(), if rows.len() == 1 { "" } else { "s" });
            for l in &rows {
                text.push_str(&format!("  {}  {:<6} {:>8} views  {}\n", s(&l["id"]), s(&l["outcome"]), s(&l["views"]), s(&l["summary"]).replace('\n', " ")));
            }
            Ok(Out { json: json!(rows), text })
        }
        "add-postmortem" => {
            let mut row = Map::new();
            for (flag, key) in [
                ("--outcome", "outcome"),
                ("--summary", "summary"),
                ("--post-url", "post_url"),
                ("--excerpt", "post_excerpt"),
                ("--audience-fit", "audience_fit"),
                ("--hook-and-fold", "hook_and_fold"),
                ("--media-and-format", "media_and_format"),
                ("--cta-and-tone", "cta_and_tone"),
                ("--timing", "timing"),
                ("--next-time", "next_time"),
            ] {
                if let Some(v) = take_opt(&mut args, flag)? {
                    row.insert(key.into(), json!(v));
                }
            }
            if let Some(p) = take_opt(&mut args, "--pillar")? {
                row.insert("pillar".into(), json!(pillar_name(conn, "--pillar", &p)?));
            }
            for (flag, key) in [("--views", "views"), ("--median", "median_views")] {
                if let Some(n) = take_int(&mut args, flag)? {
                    row.insert(key.into(), json!(n));
                }
            }
            no_extra(&args)?;
            if !row.contains_key("outcome") || !row.contains_key("summary") {
                return Err("usage: perch-cli memory add-postmortem --outcome flop|winner|note --summary \"...\" [--post-url URL] [--excerpt T] [--pillar P] [--views N] [--median N] [--audience-fit T] [--hook-and-fold T] [--media-and-format T] [--cta-and-tone T] [--timing T] [--next-time T]".into());
            }
            if let Some(url) = row.get("post_url").and_then(Value::as_str) {
                let post = x_fetch::parse_post_url(url).ok_or_else(|| format!("--post-url is not a link to an X post: '{url}'"))?;
                // A post in the log fills in what was not given.
                if let Some(p) = db::list(conn, "published_posts")?.into_iter().find(|p| p["x_post_id"].as_str() == Some(post.id.as_str())) {
                    row.insert("post_id".into(), json!(s(&p["id"])));
                    for (key, from) in [("post_excerpt", "body"), ("pillar", "pillar"), ("views", "views")] {
                        if !row.contains_key(key) && !p[from].is_null() {
                            row.insert(key.into(), p[from].clone());
                        }
                    }
                }
            }
            let saved = memory::upsert_learning(conn, &row)?;
            let text = format!("Saved post-mortem {} ({})\n", s(&saved["id"]), s(&saved["outcome"]));
            Ok(Out { json: saved, text })
        }
        "delete-postmortem" => {
            let id = memory::resolve_learning(conn, &one_id(&args)?)?;
            memory::delete_learning(conn, &id)?;
            Ok(Out { json: json!({ "deleted": id }), text: format!("Deleted post-mortem {id}\n") })
        }
        other => Err(format!("unknown memory command '{other}' (rules, add-rule, confirm-rule, retire-rule, restore-rule, delete-rule, postmortems, add-postmortem, delete-postmortem)")),
    }
}

fn metrics_log(conn: &Connection, mut args: Vec<String>) -> Result<Out, String> {
    let day = take_day(&mut args, "--date")?.unwrap_or_else(today);
    let followers = take_int(&mut args, "--followers")?;
    let replies = take_int(&mut args, "--replies")?;
    let originals = take_int(&mut args, "--originals")?;
    if followers.is_none() && replies.is_none() && originals.is_none() {
        return Err("usage: perch-cli metrics log [--date YYYY-MM-DD] [--followers N] [--replies N] [--originals N]".into());
    }
    if !args.is_empty() {
        return Err(format!("unexpected argument '{}'", args[0]));
    }
    let existing = db::list(conn, "daily_metrics")?.into_iter().find(|d| d["day"].as_str() == Some(day.as_str()));
    let mut row = Map::new();
    match &existing {
        Some(e) => {
            row.insert("id".into(), e["id"].clone());
        }
        None => {
            row.insert("profile_id".into(), json!(1));
            row.insert("day".into(), json!(day));
            row.insert("replies_sent".into(), json!(0));
            row.insert("originals_posted".into(), json!(0));
        }
    }
    if let Some(f) = followers {
        row.insert("followers".into(), json!(f));
    }
    if let Some(r) = replies {
        row.insert("replies_sent".into(), json!(r.max(0)));
    }
    if let Some(o) = originals {
        row.insert("originals_posted".into(), json!(o.max(0)));
    }
    let saved = db::upsert(conn, "daily_metrics", &row)?;
    let text = format!(
        "Logged {}: followers {}, replies {}, originals {}\n",
        day,
        s(&saved["followers"]),
        s(&saved["replies_sent"]),
        s(&saved["originals_posted"])
    );
    Ok(Out { json: saved, text })
}

fn metrics_cmd(conn: &Connection, sub: &str, args: Vec<String>) -> Result<Out, String> {
    match sub {
        "log" | "snapshot" | "add" => metrics_log(conn, args),
        "list" => {
            let rows = db::list(conn, "daily_metrics")?;
            let mut text = String::from("Daily metrics:\n");
            for d in &rows {
                text.push_str(&format!("  {}  followers {:<8} replies {:<4} originals {}\n", s(&d["day"]), s(&d["followers"]), s(&d["replies_sent"]), s(&d["originals_posted"])));
            }
            Ok(Out { json: json!(rows), text })
        }
        other => Err(format!("unknown metrics command '{other}' (log, list)")),
    }
}

/// True for "draft --help", "draft add -h", "draft help" and the like. It is checked before anything is read or
/// written, so asking for help never adds a row. Text that really is "--help" can be given as --text=--help.
fn wants_help(rest: &[String]) -> bool {
    let tail = rest.get(1..).unwrap_or_default();
    tail.iter().any(|a| a == "--help" || a == "-h") || (tail.len() <= 2 && tail.last().is_some_and(|a| a == "help"))
}

/// The lines of HELP about one command, or all of HELP when it has no lines of its own.
fn help_for(cmd: &str) -> String {
    let name = match cmd {
        "milestones" | "drafts" | "ideas" | "slots" | "reviews" => cmd.trim_end_matches('s'),
        "replies" => "reply",
        "audit" => "review",
        "snapshot" => "metrics",
        other => other,
    };
    let mut own = false;
    let mut out = String::new();
    for line in HELP.lines().skip_while(|l| *l != "COMMANDS:").skip(1) {
        // Commands are indented by two spaces and their details by more.
        if !line.starts_with("   ") {
            own = line.split_whitespace().next() == Some(name);
        }
        if own {
            out.push_str(line);
            out.push('\n');
        }
    }
    if out.is_empty() {
        return HELP.to_string();
    }
    format!("USAGE:\n  perch-cli [--db <path>] [--json] {name} ...\n\nCOMMANDS:\n{out}\nRun perch-cli help for every command.\n")
}

/// Runs one CLI invocation. Returns (stdout, exit_code).
pub fn run_cli(argv: &[String]) -> (String, i32) {
    run_cli_as("perch-cli", argv)
}

/// Same as run_cli, but help and messages name the program as it was started
/// (notegami-cli, or the older perch-cli, which keeps working).
pub fn run_cli_as(program: &str, argv: &[String]) -> (String, i32) {
    let (out, code) = run_cli_named(argv);
    let name = if program.trim_end_matches(".exe") == "perch-cli" { "perch-cli" } else { "notegami-cli" };
    (out.replace("perch-cli", name), code)
}

fn run_cli_named(argv: &[String]) -> (String, i32) {
    let args = match split_args(argv) {
        Ok(a) => a,
        Err(e) => return (format!("error: {e}\n"), 2),
    };
    let path = args.db.clone().map(PathBuf::from).unwrap_or_else(default_db_path);
    let path_str = path.to_string_lossy().into_owned();
    let rest = args.rest;
    let cmd = rest.first().map(|s| s.as_str()).unwrap_or("help");
    if matches!(cmd, "help" | "--help" | "-h") {
        return (HELP.to_string(), 0);
    }
    if wants_help(&rest) {
        return (help_for(cmd), 0);
    }
    if cmd == "--version" || cmd == "version" {
        return (format!("perch-cli {}\n", env!("CARGO_PKG_VERSION")), 0);
    }
    if cmd == "db-path" {
        let out = if args.json { json!({ "db_path": path_str }).to_string() + "\n" } else { path_str + "\n" };
        return (out, 0);
    }
    let result = (|| -> Result<Out, String> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
            }
        }
        let conn = db::open(&path).map_err(|e| format!("cannot open {path_str}: {e}"))?;
        let tail: Vec<String> = rest.iter().skip(1).cloned().collect();
        match cmd {
            "status" => status(&conn, &path_str),
            "plan" => match tail.first().map(|s| s.as_str()) {
                Some("import") => plan_import(&conn, &tail[1..]),
                Some("show") | None => plan_show(&conn),
                Some(o) => Err(format!("unknown plan command '{o}' (import, show)")),
            },
            "milestone" | "milestones" => milestone_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("list"), tail.iter().skip(1).cloned().collect()),
            "checklist" => checklist_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("list"), tail.iter().skip(1).cloned().collect()),
            "draft" | "drafts" => draft_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("list"), tail.iter().skip(1).cloned().collect()),
            "idea" | "ideas" => idea_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("list"), tail.iter().skip(1).cloned().collect()),
            "slot" | "slots" => slot_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("list"), tail.iter().skip(1).cloned().collect()),
            "reply" | "replies" => reply_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("list"), tail.iter().skip(1).cloned().collect()),
            "review" | "reviews" | "audit" => review_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("list"), tail.iter().skip(1).cloned().collect()),
            "memory" => memory_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("rules"), tail.iter().skip(1).cloned().collect()),
            "metrics" => metrics_cmd(&conn, tail.first().map(|s| s.as_str()).unwrap_or("list"), tail.iter().skip(1).cloned().collect()),
            "snapshot" => metrics_log(&conn, tail),
            other => Err(format!("unknown command '{other}'. Run perch-cli help.")),
        }
    })();
    match result {
        Ok(out) => {
            if args.json {
                (serde_json::to_string_pretty(&out.json).unwrap_or_default() + "\n", 0)
            } else {
                (out.text, 0)
            }
        }
        Err(e) => {
            if args.json {
                (json!({ "error": e }).to_string() + "\n", 1)
            } else {
                (format!("error: {e}\n"), 1)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("perch-cli-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("perch.db");
        let _ = std::fs::remove_file(&p);
        p
    }

    fn run(db: &PathBuf, args: &[&str]) -> (Value, i32) {
        let mut argv: Vec<String> = vec!["--db".into(), db.to_string_lossy().into_owned(), "--json".into()];
        argv.extend(args.iter().map(|a| a.to_string()));
        let (out, code) = run_cli(&argv);
        (serde_json::from_str(&out).unwrap_or(Value::String(out)), code)
    }

    fn bundle_file(db: &PathBuf) -> PathBuf {
        let p = db.with_file_name("plan.json");
        std::fs::write(
            &p,
            json!({
                "schema": "perch.plan.v1",
                "plan": { "name": "CLI plan", "handle": "@cli", "start_date": "2026-12-01", "target_days": 90, "start_followers": 100, "target_followers": 10000, "daily_post_target": 2, "daily_reply_cap": 80 },
                "milestones": [ { "week_number": 1, "title": "Week 1" }, { "week_number": 4, "title": "Week 4", "done": true } ],
                "voice_samples": ["voice"],
                "scout_queries": ["ai"]
            })
            .to_string(),
        )
        .unwrap();
        p
    }

    #[test]
    fn plan_import_status_and_show() {
        let dbp = temp_db("import");
        let f = bundle_file(&dbp);
        let (r, c) = run(&dbp, &["plan", "import", f.to_str().unwrap()]);
        assert_eq!(c, 0, "{r}");
        assert_eq!(r["plan"]["is_active"], 1);
        assert_eq!(r["milestones"], 2);
        let (r2, _) = run(&dbp, &["plan", "import", f.to_str().unwrap()]);
        assert_eq!(r2["plan"]["is_active"], 1);
        let conn = db::open(&dbp).unwrap();
        let active = db::list(&conn, "growth_plans").unwrap().iter().filter(|p| p["is_active"] == 1).count();
        assert_eq!(active, 1, "older plans are deactivated");
        drop(conn);

        let (st, c) = run(&dbp, &["status"]);
        assert_eq!(c, 0, "{st}");
        assert_eq!(st["active_plan"]["name"], "CLI plan");
        assert_eq!(st["followers_current"], 100);
        assert_eq!(st["milestones"]["done"], 1);
        assert_eq!(st["milestones"]["total"], 2);
        assert_eq!(st["db_path"], dbp.to_string_lossy().into_owned());

        let (show, c) = run(&dbp, &["plan", "show"]);
        assert_eq!(c, 0);
        assert_eq!(show["milestones"].as_array().unwrap().len(), 2);

        let (bad, c) = run(&dbp, &["plan", "import", "/nonexistent/plan.json"]);
        assert_eq!(c, 1);
        assert!(bad["error"].as_str().unwrap().contains("cannot read"));
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn milestones_and_checklist() {
        let dbp = temp_db("milestone");
        let f = bundle_file(&dbp);
        run(&dbp, &["plan", "import", f.to_str().unwrap()]);
        let (m, c) = run(&dbp, &["milestone", "add", "Hit", "2k", "--target-followers", "2000", "--target-date", "2027-01-15", "--week", "6"]);
        assert_eq!(c, 0, "{m}");
        assert_eq!(m["title"], "Hit 2k");
        assert_eq!(m["target_followers"], 2000);
        assert_eq!(m["week_number"], 6);
        assert!(m["description"].as_str().unwrap().contains("2027-01-15"));
        let id = m["id"].as_i64().unwrap();

        let (d, c) = run(&dbp, &["milestone", "done", &id.to_string()]);
        assert_eq!(c, 0);
        assert_eq!(d["done"], 1);
        let (u, _) = run(&dbp, &["checklist", "uncheck", &format!("milestone:{id}")]);
        assert_eq!(u["done"], 0);
        let (k, _) = run(&dbp, &["checklist", "check", &id.to_string()]);
        assert_eq!(k["done"], 1);
        let (_, c) = run(&dbp, &["milestone", "done", "9999"]);
        assert_eq!(c, 1);

        let (list, c) = run(&dbp, &["milestone", "list"]);
        assert_eq!(c, 0);
        assert_eq!(list.as_array().unwrap().len(), 3);

        let (cl, c) = run(&dbp, &["checklist", "list", "--date", "2026-12-02"]);
        assert_eq!(c, 0, "{cl}");
        let items = cl["items"].as_array().unwrap();
        assert_eq!(items.len(), 4);
        assert_eq!(items[3]["label"], "Week 1: Week 1");
        let (e, c) = run(&dbp, &["checklist", "check", "originals"]);
        assert_eq!(c, 1);
        assert!(e["error"].as_str().unwrap().contains("computed"));
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn drafts_and_metrics() {
        let dbp = temp_db("drafts");
        let (d, c) = run(&dbp, &["draft", "add", "--text", "Hello from the CLI", "--pillar", "Build", "--status", "ready"]);
        assert_eq!(c, 0, "{d}");
        assert_eq!(d["angle"], "pillar:Build");
        assert_eq!(d["status"], "ready");
        let (d2, c) = run(&dbp, &["draft", "add", "--text", "Quote idea", "--kind", "quote"]);
        assert_eq!(c, 0);
        assert_eq!(d2["angle"], "quote");
        assert_eq!(d2["status"], "draft");
        let (_, c) = run(&dbp, &["draft", "add", "--text", "x", "--status", "bogus"]);
        assert_eq!(c, 1);
        let (l, _) = run(&dbp, &["draft", "list", "--status", "ready"]);
        assert_eq!(l.as_array().unwrap().len(), 1);
        let (l, _) = run(&dbp, &["draft", "list"]);
        assert_eq!(l.as_array().unwrap().len(), 2);

        let (m, c) = run(&dbp, &["metrics", "log", "--date", "2026-12-20", "--followers", "1,250", "--replies", "12"]);
        assert_eq!(c, 0, "{m}");
        assert_eq!(m["followers"], 1250);
        let (m, c) = run(&dbp, &["snapshot", "--date", "2026-12-20", "--originals", "2"]);
        assert_eq!(c, 0);
        assert_eq!(m["followers"], 1250, "partial log keeps earlier values");
        assert_eq!(m["originals_posted"], 2);
        let (l, _) = run(&dbp, &["metrics", "list"]);
        assert_eq!(l.as_array().unwrap().len(), 1);
        let (st, _) = run(&dbp, &["status"]);
        assert_eq!(st["followers_current"], 1250);
        assert_eq!(st["drafts"]["total"], 2);

        let (out, code) = run_cli(&["--db".into(), dbp.to_string_lossy().into_owned(), "status".into()]);
        assert_eq!(code, 0);
        assert!(out.contains("Followers:   1250"));
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn idea_add_list_status_delete() {
        let dbp = temp_db("ideas");
        let (a, c) = run(&dbp, &["idea", "add", "--title", "Bangkok vs Oslo", "--pillar", "Contrasts", "--source", "scout", "--source-url", "https://x.com/a/status/1"]);
        assert_eq!(c, 0, "{a}");
        assert_eq!(a["status"], "idea");
        assert_eq!(a["source_url"], "https://x.com/a/status/1");
        let (b, c) = run(&dbp, &["idea", "add", "plain", "words"]);
        assert_eq!(c, 0);
        assert_eq!(b["title"], "plain words");
        assert_eq!(b["source"], "manual");
        assert_eq!(run(&dbp, &["idea", "add"]).1, 1);
        assert_eq!(run(&dbp, &["idea", "add", "--title", "x", "--source", "fax"]).1, 1);
        assert_eq!(run(&dbp, &["idea", "add", "x", "--bogus"]).1, 1);

        let id = a["id"].as_str().unwrap();
        let (m, c) = run(&dbp, &["idea", "status", &id[..20], "ready"]);
        assert_eq!(c, 0, "{m}");
        assert_eq!(m["status"], "ready");
        assert_eq!(run(&dbp, &["idea", "status", id, "bogus"]).1, 1);
        let (l, _) = run(&dbp, &["idea", "list", "--status", "ready", "--pillar", "contrasts"]);
        assert_eq!(l.as_array().unwrap().len(), 1);
        assert_eq!(run(&dbp, &["idea", "list"]).0.as_array().unwrap().len(), 2);
        assert_eq!(run(&dbp, &["idea", "delete", id]).1, 0);
        assert_eq!(run(&dbp, &["idea", "delete", id]).1, 1);
        assert_eq!(run(&dbp, &["idea", "list"]).0.as_array().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn slot_add_list_delete() {
        let dbp = temp_db("slots");
        assert_eq!(run(&dbp, &["slot", "list"]).0, json!([]));
        let (a, c) = run(&dbp, &["slot", "add", "--day", "fri", "--time", "18:30", "--label", "Evening", "--pillar", "Build"]);
        assert_eq!(c, 0, "{a}");
        assert_eq!((a["weekday"].as_i64(), a["time_hhmm"].as_str(), a["enabled"].as_i64()), (Some(4), Some("18:30"), Some(1)));
        assert_eq!(run(&dbp, &["slot", "add", "--day", "0", "--time", "9:00"]).0["time_hhmm"], "09:00");
        assert_eq!(run(&dbp, &["slot", "add", "--day", "fri", "--time", "18:30"]).1, 1);
        assert_eq!(run(&dbp, &["slot", "add", "--day", "fri"]).1, 1);
        assert_eq!(run(&dbp, &["slot", "add", "--day", "fri", "--time", "25:00"]).1, 1);
        assert_eq!(run(&dbp, &["slot", "add", "--day", "fri", "--time", "10:00", "--bogus"]).1, 1);
        assert_eq!(run(&dbp, &["slot", "list"]).0.as_array().unwrap().len(), 2);
        let id = a["id"].as_str().unwrap();
        assert_eq!(run(&dbp, &["slot", "delete", &id[..18]]).1, 0);
        assert_eq!(run(&dbp, &["slot", "delete", id]).1, 1);
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn reply_add_list_resolve_delete() {
        let dbp = temp_db("replies");
        let (a, c) = run(&dbp, &["reply", "add", "--text", "Ship it", "--kind", "high_leverage", "--author", "levelsio", "--followers", "600,000", "--url", "https://x.com/levelsio/status/77"]);
        assert_eq!(c, 0, "{a}");
        assert_eq!((a["author_handle"].as_str(), a["post_id"].as_str(), a["author_followers"].as_i64()), (Some("@levelsio"), Some("77"), Some(600000)));
        assert_eq!(run(&dbp, &["reply", "add", "--text", "Why did that change?"]).0["kind"], "why_queue");
        assert_eq!(run(&dbp, &["reply", "add"]).1, 1);
        assert_eq!(run(&dbp, &["reply", "add", "--text", "x", "--kind", "spam"]).1, 1);
        assert_eq!(run(&dbp, &["reply", "list", "--status", "maybe"]).1, 1);
        let id = a["id"].as_str().unwrap();
        assert_eq!(run(&dbp, &["reply", "resolve", &id[..20]]).0["status"], "resolved");
        assert_eq!(run(&dbp, &["reply", "list", "--status", "open"]).0.as_array().unwrap().len(), 1);
        assert_eq!(run(&dbp, &["reply", "list", "--kind", "high_leverage"]).0.as_array().unwrap().len(), 1);
        assert_eq!(run(&dbp, &["reply", "delete", id]).1, 0);
        assert_eq!(run(&dbp, &["reply", "delete", id]).1, 1);
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn review_add_is_repeatable_and_shares_the_app_table() {
        let dbp = temp_db("review");
        // 2026-12-20 is a Sunday, so its week starts on Monday 2026-12-14.
        let audit = ["review", "add", "--week", "2026-12-20", "--repeat", "Contrast hooks", "--repeat", "Numbers first", "--fix", "Post at 18:30", "--stop", "Links in the post", "--focus", "Ship 14 originals", "--followers", "3,400"];
        let (a, c) = run(&dbp, &audit);
        assert_eq!(c, 0, "{a}");
        assert_eq!(a["week_start"], "2026-12-14");
        assert_eq!((a["repeat"].as_array().unwrap().len(), a["focus"]["note"].as_str()), (2, Some("Ship 14 originals")));
        run(&dbp, &audit);
        assert_eq!(run(&dbp, &["audit", "add", "--week", "2026-12-14", "--focus", "Two a day"]).1, 0);
        let conn = db::open(&dbp).unwrap();
        let rows = db::list(&conn, "batch_reviews").unwrap();
        assert_eq!(rows.len(), 5, "same lines are not added twice and the focus is replaced");
        assert_eq!(rows.iter().filter(|r| r["verdict"] == "focus").map(|r| s(&r["note"])).collect::<Vec<_>>(), ["Two a day"]);
        assert_eq!(db::list(&conn, "daily_metrics").unwrap()[0]["followers"], 3400);

        // A post tagged in the app is updated in place, and its note survives.
        conn.execute("INSERT INTO published_posts (id, x_post_id, body, published_at, views) VALUES (7, '1990', 'hook', '2026-12-16T10:00:00Z', 900)", []).unwrap();
        conn.execute("INSERT INTO batch_reviews (week_start, post_id, verdict, note, created_at) VALUES ('2026-12-14', 7, 'fix', 'from the app', 'x')", []).unwrap();
        let (t, c) = run(&dbp, &["review", "add", "--week", "2026-12-14", "--post", "1990", "--verdict", "repeat"]);
        assert_eq!(c, 0, "{t}");
        assert_eq!(t["posts"].as_array().unwrap().len(), 1);
        assert_eq!((t["posts"][0]["verdict"].as_str(), t["posts"][0]["note"].as_str()), (Some("repeat"), Some("from the app")));

        // A bad flag writes nothing.
        let before = db::list(&conn, "batch_reviews").unwrap().len();
        for bad in [vec!["review", "add"], vec!["review", "add", "--post", "7"], vec!["review", "add", "--stop", "x", "--post", "404", "--verdict", "fix"], vec!["review", "add", "--post", "7", "--verdict", "meh"], vec!["review", "add", "--stop", "x", "--typo"], vec!["review", "add", "--fix", " "]] {
            assert_eq!(run(&dbp, &bad).1, 1, "{bad:?}");
        }
        assert_eq!(db::list(&conn, "batch_reviews").unwrap().len(), before);
        assert_eq!(run(&dbp, &["review", "list", "--all"]).0.as_array().unwrap().len(), 1);
        let id = s(&t["repeat"][0]["id"]);
        assert_eq!(run(&dbp, &["review", "delete", &id]).1, 0);
        assert_eq!(run(&dbp, &["review", "delete", &id]).1, 1);

        // A V2 draft carries its link and format.
        let (d, c) = run(&dbp, &["draft", "add", "--text", "again", "--parent-post", "1990", "--format", "image"]);
        assert_eq!((c, d["parent_post_id"].as_str(), d["format"].as_str()), (0, Some("7"), Some("image")));
        assert_eq!(run(&dbp, &["draft", "add", "--text", "again", "--parent-post", "404"]).1, 1);
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn asking_for_help_never_writes() {
        let dbp = temp_db("help");
        for args in [
            vec!["draft", "--help"],
            vec!["draft", "-h"],
            vec!["draft", "help"],
            vec!["draft", "add", "--help"],
            vec!["draft", "add", "-h"],
            vec!["draft", "add", "help"],
            vec!["draft", "add", "--text", "--help"],
            vec!["drafts", "add", "--pillar", "Build", "--help"],
        ] {
            let mut argv = vec!["--db".to_string(), dbp.to_string_lossy().into_owned()];
            argv.extend(args.iter().map(|a| a.to_string()));
            let (out, code) = run_cli(&argv);
            assert_eq!(code, 0, "{args:?}");
            assert!(out.contains("draft add --text") && out.contains("--idea-id"), "{args:?}: {out}");
            assert!(!out.contains("idea delete"), "only the command's own lines: {out}");
        }
        assert!(!dbp.exists(), "help does not even create the database");
        for cmd in ["status", "plan", "milestone", "checklist", "draft", "idea", "slot", "reply", "review", "audit", "memory", "metrics", "snapshot", "ideas", "replies"] {
            let (out, code) = run_cli(&[cmd.into(), "--help".into()]);
            assert_eq!(code, 0, "{cmd}");
            assert!(out.starts_with("USAGE:"), "{cmd}: {out}");
        }
        // The word can still be used inside a real draft.
        let (d, c) = run(&dbp, &["draft", "add", "--text", "I needed help"]);
        assert_eq!((c, d["body"].as_str()), (0, Some("I needed help")));
        let (d, c) = run(&dbp, &["draft", "add", "--text=--help"]);
        assert_eq!((c, d["body"].as_str()), (0, Some("--help")));
        assert_eq!(run(&dbp, &["draft", "list"]).0.as_array().unwrap().len(), 2);
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn draft_add_links_the_idea_and_fills_the_first_reply() {
        let dbp = temp_db("idea-link");
        let link = "https://x.com/someone/status/2136536504239562773";
        let (i, c) = run(&dbp, &["idea", "add", "--title", "Notarize or not", "--pillar", "Build", "--source", "scout", "--source-url", link]);
        assert_eq!(c, 0, "{i}");
        let id = s(&i["id"]);
        let card = |id: &str| run(&dbp, &["idea", "list"]).0.as_array().unwrap().iter().find(|x| x["id"] == id).unwrap().clone();

        // The idea fills what is not given.
        let (d, c) = run(&dbp, &["draft", "add", "--text", "Body", "--idea-id", &id]);
        assert_eq!(c, 0, "{d}");
        assert_eq!((d["idea_id"].as_str(), d["pillar"].as_str(), d["angle"].as_str()), (Some(id.as_str()), Some("Build"), Some("pillar:Build")));
        assert_eq!((d["source_url"].as_str(), d["first_reply"].as_str()), (Some(link), Some(link)));
        assert_eq!((card(&id)["linked_draft_id"].as_str(), card(&id)["status"].as_str()), (Some(s(&d["id"]).as_str()), Some("drafting")));

        // Given values win, and the card follows the newest draft and its status.
        let (d, c) = run(&dbp, &["draft", "add", "--text", "Body 2", "--idea-id", &id[..id.len() - 2], "--first-reply", "Source: https://example.com", "--pillar", "Other", "--status", "ready"]);
        assert_eq!(c, 0, "{d}");
        assert_eq!((d["first_reply"].as_str(), d["pillar"].as_str()), (Some("Source: https://example.com"), Some("Other")));
        assert_eq!((card(&id)["linked_draft_id"].as_str(), card(&id)["status"].as_str()), (Some(s(&d["id"]).as_str()), Some("ready")));
        assert_eq!(card(&id)["title"], "Notarize or not");

        // A quote points at the idea's post and stays a quote with a pillar.
        let (d, c) = run(&dbp, &["draft", "add", "--text", "Q", "--kind", "quote", "--idea-id", &id]);
        assert_eq!((c, d["angle"].as_str(), d["source_url"].as_str(), d["pillar"].as_str()), (0, Some("quote"), Some(link), Some("Build")));
        assert!(d.get("first_reply").is_none());

        // An idea from Measure links the original post instead of putting it in the first reply.
        let (m, _) = run(&dbp, &["idea", "add", "--title", "Again", "--source", "measure", "--source-url", "https://x.com/i/status/1990"]);
        let (d, _) = run(&dbp, &["draft", "add", "--text", "V2", "--idea-id", &s(&m["id"])]);
        assert_eq!((d["parent_post_id"].as_str(), d["source_url"].is_null()), (Some("1990"), true));

        // --first-reply works on its own, and mistakes write nothing.
        let (d, c) = run(&dbp, &["draft", "add", "--text", "Solo", "--first-reply=https://example.com/a"]);
        assert_eq!((c, d["source_url"].as_str(), d["idea_id"].is_null()), (0, Some("https://example.com/a"), true));
        let before = run(&dbp, &["draft", "list"]).0.as_array().unwrap().len();
        for bad in [
            vec!["draft", "add", "--text", "x", "--idea-id", "missing"],
            vec!["draft", "add", "--text", "x", "--first-reply"],
            vec!["draft", "add", "--text", "x", "--first-repply", "y"],
            vec!["draft", "add", "--text", "x", "--kind", "quote", "--first-reply", "y"],
        ] {
            assert_eq!(run(&dbp, &bad).1, 1, "{bad:?}");
        }
        assert_eq!(run(&dbp, &["draft", "list"]).0.as_array().unwrap().len(), before);
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn memory_rules_from_the_cli() {
        let dbp = temp_db("memory-rules");
        assert_eq!(run(&dbp, &["memory"]), (json!([]), 0));
        let add = |url: &str| run(&dbp, &["memory", "add-rule", "--polarity", "avoid", "--rule", "Never use share-begging closers", "--trigger", "share_cta", "--rationale", "Reads like Facebook", "--evidence-url", url]);
        let (r, c) = add("https://x.com/jsdevlife/status/2136803580250055087?s=46");
        assert_eq!((c, r["scope"].as_str(), r["confidence"].as_str(), r["trigger_type"].as_str()), (0, Some("global"), Some("emerging"), Some("share_cta")), "{r}");
        let id = s(&r["id"]);
        assert_eq!(add("https://x.com/jsdevlife/status/2136803580250055087").0["evidence_count"], 1, "running it again changes nothing");
        let (r, _) = add("https://x.com/jsdevlife/status/2136803580250055099");
        assert_eq!((r["id"].as_str(), r["evidence_count"].as_i64(), r["confidence"].as_str()), (Some(id.as_str()), Some(2), Some("proven")));
        assert_eq!(run(&dbp, &["memory", "confirm-rule", &id[..12]]).0["evidence_count"], 3);
        assert_eq!(run(&dbp, &["memory", "retire-rule", &id]).0["confidence"], "retired");
        assert_eq!(run(&dbp, &["memory", "rules", "--status", "active"]).0, json!([]));
        assert_eq!(run(&dbp, &["memory", "restore-rule", &id]).0["confidence"], "proven");
        for bad in [
            vec!["memory", "add-rule", "--polarity", "avoid"],
            vec!["memory", "add-rule", "--polarity", "never", "--rule", "x"],
            vec!["memory", "add-rule", "--polarity", "avoid", "--rule", "x", "--rational", "typo"],
            vec!["memory", "add-rule", "--polarity", "avoid", "--rule", "x", "--trigger", "keywords"],
            vec!["memory", "add-rule", "--polarity", "avoid", "--rule", "x", "--trigger-value", "a, b"],
            vec!["memory", "add-rule", "--polarity", "avoid", "--rule", "x", "--confidence", "retired"],
            vec!["memory", "add-rule", "--polarity", "repeat", "--rule", "x", "--trigger", "share_cta"],
            vec!["memory", "rules", "--status", "old"],
            vec!["memory", "rules", "--nope"],
            vec!["memory", "retire-rule"],
            vec!["memory", "delete-rule", "missing"],
            vec!["memory", "forget"],
        ] {
            assert_eq!(run(&dbp, &bad).1, 1, "{bad:?}");
        }
        assert_eq!(run(&dbp, &["memory", "rules"]).0.as_array().unwrap().len(), 1);
        for args in [vec!["memory", "--help"], vec!["memory", "add-rule", "--help"], vec!["memory", "add-postmortem", "--summary", "--help"]] {
            let argv: Vec<String> = ["--db", dbp.to_str().unwrap()].iter().chain(args.iter()).map(|a| a.to_string()).collect();
            let (out, code) = run_cli(&argv);
            assert!(code == 0 && out.contains("memory add-rule") && out.contains("--hook-and-fold") && !out.contains("review add"), "{out}");
        }
        assert_eq!(run(&dbp, &["memory", "delete-rule", &id]).1, 0);
        assert_eq!(run(&dbp, &["memory", "postmortems"]).0, json!([]));
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn memory_scope_must_be_a_pillar_of_the_plan() {
        let dbp = temp_db("memory-scope");
        let f = bundle_file(&dbp);
        let mut plan: Value = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
        plan["plan"]["pillars"] = json!([{ "name": "Contrasts & Fatherhood", "description": "d" }]);
        std::fs::write(&f, plan.to_string()).unwrap();
        assert_eq!(run(&dbp, &["plan", "import", f.to_str().unwrap()]).1, 0);
        let (r, c) = run(&dbp, &["memory", "add-rule", "--polarity", "repeat", "--scope", "contrasts & fatherhood", "--rule", "Lead with a scene"]);
        assert_eq!((c, r["scope"].as_str()), (0, Some("Contrasts & Fatherhood")), "{r}");
        let (r, c) = run(&dbp, &["memory", "add-rule", "--polarity", "repeat", "--scope", "Parenting", "--rule", "x"]);
        assert!(c == 1 && s(&r["error"]).contains("Contrasts & Fatherhood"), "{r}");
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn memory_post_mortems_from_the_cli() {
        let dbp = temp_db("memory-post");
        let conn = db::open(&dbp).unwrap();
        conn.execute("INSERT INTO published_posts (id, x_post_id, body, published_at, views, pillar) VALUES (4, '2136803580250055087', 'DONT buy nasal wash syringes', '2026-12-26T12:37:00Z', 58, 'Fatherhood')", []).unwrap();
        let url = "https://x.com/jsdevlife/status/2136803580250055087?s=46";
        let (p, c) = run(&dbp, &["memory", "add-postmortem", "--outcome", "flop", "--summary", "Product PSA, wrong audience", "--post-url", url, "--median", "1,200", "--audience-fit", "Followers are builders", "--hook-and-fold", "Cut mid-sentence", "--media-and-format", "White product photo", "--cta-and-tone", "Share begging", "--timing", "Boxing Day", "--next-time", "Tell the story"]);
        assert_eq!((c, p["post_id"].as_str(), p["views"].as_i64(), p["median_views"].as_i64()), (0, Some("4"), Some(58), Some(1200)), "{p}");
        assert_eq!((p["pillar"].as_str(), p["post_excerpt"].as_str(), p["next_time"].as_str()), (Some("Fatherhood"), Some("DONT buy nasal wash syringes"), Some("Tell the story")));
        let (again, _) = run(&dbp, &["memory", "add-postmortem", "--outcome", "flop", "--summary", "Better summary", "--post-url", url]);
        assert_eq!((again["id"].clone(), again["timing"].as_str()), (p["id"].clone(), Some("Boxing Day")));
        assert_eq!(run(&dbp, &["memory", "postmortems", "--outcome", "winner"]).0, json!([]));
        for bad in [
            vec!["memory", "add-postmortem", "--outcome", "flop"],
            vec!["memory", "add-postmortem", "--outcome", "bad", "--summary", "x"],
            vec!["memory", "add-postmortem", "--outcome", "flop", "--summary", "x", "--post-url", "https://example.com"],
            vec!["memory", "add-postmortem", "--outcome", "flop", "--summary", "x", "--veiws", "3"],
            vec!["memory", "add-postmortem", "--outcome", "flop", "--summary", "x", "--views", "many"],
        ] {
            assert_eq!(run(&dbp, &bad).1, 1, "{bad:?}");
        }
        assert_eq!(run(&dbp, &["memory", "postmortems"]).0.as_array().unwrap().len(), 1);
        assert_eq!(run(&dbp, &["memory", "delete-postmortem", &s(&p["id"])]).1, 0);
        let _ = std::fs::remove_dir_all(dbp.parent().unwrap());
    }

    #[test]
    fn db_path_and_help() {
        let (out, code) = run_cli(&["--db".into(), "/tmp/custom.db".into(), "db-path".into()]);
        assert_eq!(code, 0);
        assert_eq!(out.trim(), "/tmp/custom.db");
        let (out, code) = run_cli(&["help".into()]);
        assert_eq!(code, 0);
        assert!(out.contains("plan import"));
        let (_, code) = run_cli(&["nope".into(), "--db".into(), temp_db("nope").to_string_lossy().into_owned()]);
        assert_eq!(code, 1);
    }
}
