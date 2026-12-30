mod ai;
pub mod db;
pub mod defaults;
mod feeds;
mod grok;
pub mod ideas;
pub mod memory;
pub mod today;
pub mod scan;
pub mod plans;
pub mod cli;
pub mod reviews;
pub mod rhythm;
mod secrets;
pub mod visuals;
pub mod x_fetch;
pub mod xpost;

use db::Db;
use serde_json::{Map, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{Manager, State};

fn lock<'a>(state: &'a State<'_, Db>) -> Result<std::sync::MutexGuard<'a, rusqlite::Connection>, String> {
    state.0.lock().map_err(|_| "database lock poisoned".to_string())
}

#[tauri::command]
fn db_list(state: State<'_, Db>, table: String) -> Result<Vec<Value>, String> {
    let conn = lock(&state)?;
    db::list(&conn, &table)
}

#[tauri::command]
fn db_upsert(state: State<'_, Db>, table: String, row: Map<String, Value>) -> Result<Value, String> {
    let conn = lock(&state)?;
    db::upsert(&conn, &table, &row)
}

#[tauri::command]
fn db_delete(state: State<'_, Db>, table: String, id: i64) -> Result<(), String> {
    let conn = lock(&state)?;
    db::delete(&conn, &table, id)
}

/// Prepares user data for an in-app update: checkpoints the SQLite WAL so every
/// committed write is in perch.db before the updater replaces the bundle and relaunches.
/// Only touches files in the app data directory, never the app bundle.
#[tauri::command]
fn prepare_for_update(state: State<'_, Db>) -> Result<(), String> {
    let conn = lock(&state)?;
    db::checkpoint(&conn).map(|_| ())
}

#[tauri::command]
fn db_export(state: State<'_, Db>) -> Result<Value, String> {
    let conn = lock(&state)?;
    db::export_all(&conn)
}

#[tauri::command]
fn db_path(app: tauri::AppHandle) -> Result<String, String> {
    app.path()
        .app_data_dir()
        .map(|p| p.join("perch.db").to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_set(provider: String, value: String) -> Result<(), String> {
    secrets::set(&provider, &value)
}

/// Returns whether a key is stored. The key itself is never sent to the web layer.
#[tauri::command]
fn secret_exists(provider: String) -> Result<bool, String> {
    secrets::exists(&provider)
}

#[tauri::command]
fn secret_delete(provider: String) -> Result<(), String> {
    secrets::delete(&provider)
}

#[tauri::command]
async fn fetch_feed(url: String) -> Result<Vec<feeds::FeedItem>, String> {
    feeds::fetch(&url).await
}

/// Text, author, time and public counts of an X post, read from its link without an API key.
#[tauri::command]
async fn fetch_x_post(url: String) -> Result<x_fetch::FetchedPost, String> {
    x_fetch::fetch(&url).await
}

/// Views and other counts of one post through Grok Live X Search. Uses the xAI key, so it only runs when asked.
#[tauri::command]
async fn grok_post_stats(url: String, model: Option<String>) -> Result<grok::MetricPost, String> {
    let post = x_fetch::parse_post_url(&url).ok_or("that is not a link to an X post")?;
    grok::post_stats(&xai_key()?, &post, model).await
}

#[tauri::command]
async fn ai_generate(request: ai::GenerateRequest) -> Result<ai::GenerateResponse, String> {
    let key = if request.provider == "ollama" { None } else { secrets::get(&request.provider)? };
    ai::generate(request, key).await
}


fn xai_key() -> Result<String, String> {
    match secrets::get("xai")? {
        Some(k) if !k.trim().is_empty() => Ok(k),
        _ => Err(grok::MISSING_KEY_MESSAGE.to_string()),
    }
}


#[tauri::command]
async fn grok_viral_discover(input: grok::ViralDiscoverInput) -> Result<grok::ViralDiscoverResult, String> {
    grok::viral_discover(&xai_key()?, input).await
}

#[tauri::command]
fn list_today_feed(state: State<'_, Db>) -> Result<Vec<Value>, String> {
    let conn = lock(&state)?;
    today::list(&conn)
}

#[tauri::command]
fn upsert_today_feed(state: State<'_, Db>, item: Map<String, Value>) -> Result<Value, String> {
    let conn = lock(&state)?;
    today::upsert(&conn, &item)
}

#[tauri::command]
fn set_today_feed_status(state: State<'_, Db>, id: String, status: String) -> Result<Value, String> {
    let conn = lock(&state)?;
    today::set_status(&conn, &id, &status)
}

#[tauri::command]
fn delete_today_feed(state: State<'_, Db>, id: String) -> Result<(), String> {
    let conn = lock(&state)?;
    today::delete(&conn, &id)
}

#[tauri::command]
async fn grok_scout_x(input: grok::ScoutInput) -> Result<grok::ScoutResult, String> {
    grok::scout(&xai_key()?, input).await
}

#[tauri::command]
async fn grok_audit_handle(handle: String, model: Option<String>) -> Result<grok::AuditResult, String> {
    grok::audit(&xai_key()?, &handle, model).await
}

#[tauri::command]
async fn grok_engage_radar(input: grok::EngageInput) -> Result<grok::EngageResult, String> {
    grok::engage(&xai_key()?, input).await
}

#[tauri::command]
async fn grok_generate_plan(input: grok::PlanGenInput) -> Result<Value, String> {
    grok::generate_plan(&xai_key()?, input).await
}

#[tauri::command]
async fn grok_refresh_metrics(handle: String, model: Option<String>) -> Result<grok::MetricsResult, String> {
    grok::refresh_metrics(&xai_key()?, &handle, model).await
}

// ---- Growth plan CRUD (growth_plans, plan_milestones) ----


// ---- Profile scan ("Scan my profile" in Account Playbook Memory) ----

#[tauri::command]
fn profile_scan_state(state: State<'_, Db>) -> Result<Value, String> {
    scan::state(&*lock(&state)?)
}

#[tauri::command]
fn profile_scan_save_state(state: State<'_, Db>, input: Map<String, Value>) -> Result<Value, String> {
    scan::save_state(&*lock(&state)?, &input)
}

#[tauri::command]
fn profile_scan_analyzed(state: State<'_, Db>) -> Result<Vec<String>, String> {
    scan::analyzed_keys(&*lock(&state)?)
}

#[tauri::command]
fn profile_scan_mark(state: State<'_, Db>, posts: Vec<Value>, scan_id: String) -> Result<usize, String> {
    scan::mark_analyzed(&*lock(&state)?, &posts, &scan_id)
}

#[tauri::command]
fn profile_scan_unmark(state: State<'_, Db>, scan_id: String) -> Result<usize, String> {
    scan::unmark_scan(&*lock(&state)?, &scan_id)
}

#[tauri::command]
fn profile_scan_list(state: State<'_, Db>, limit: Option<i64>) -> Result<Vec<Value>, String> {
    scan::list_scans(&*lock(&state)?, limit.unwrap_or(20))
}

#[tauri::command]
fn profile_scan_save(state: State<'_, Db>, scan: Map<String, Value>) -> Result<Value, String> {
    scan::save_scan(&*lock(&state)?, &scan)
}

#[tauri::command]
fn restore_learning_rule_snapshot(state: State<'_, Db>, rule: Map<String, Value>) -> Result<(), String> {
    scan::restore_rule_snapshot(&*lock(&state)?, &rule)
}

#[tauri::command]
async fn grok_profile_posts(handle: String, since: String, until: Option<String>, model: Option<String>) -> Result<grok::MetricsResult, String> {
    grok::profile_posts(&xai_key()?, &handle, &since, until.as_deref(), model).await
}

#[tauri::command]
fn plan_list(state: State<'_, Db>) -> Result<Vec<Value>, String> {
    db::list(&*lock(&state)?, "growth_plans")
}

#[tauri::command]
fn plan_get(state: State<'_, Db>, id: i64) -> Result<Option<Value>, String> {
    db::get(&*lock(&state)?, "growth_plans", id)
}

/// Creates or updates a plan. When `is_active` is truthy, all other plans are deactivated.
#[tauri::command]
fn plan_save(state: State<'_, Db>, plan: Map<String, Value>) -> Result<Value, String> {
    let conn = lock(&state)?;
    let mut row = plan;
    let ts = chrono::Utc::now().to_rfc3339();
    let is_new = row.get("id").and_then(|v| v.as_i64()).filter(|i| *i > 0).is_none();
    if is_new {
        row.entry("created_at").or_insert(Value::String(ts.clone()));
        row.entry("start_date").or_insert(Value::String(chrono::Local::now().format("%Y-%m-%d").to_string()));
    }
    row.insert("updated_at".into(), Value::String(ts));
    let activate = matches!(row.get("is_active"), Some(Value::Bool(true))) || row.get("is_active").and_then(|v| v.as_i64()) == Some(1);
    let saved = db::upsert(&conn, "growth_plans", &row)?;
    if activate {
        if let Some(id) = saved["id"].as_i64() {
            plans::set_active(&conn, id)?;
        }
        return db::get(&conn, "growth_plans", saved["id"].as_i64().unwrap_or(0))?.ok_or("plan vanished".into());
    }
    Ok(saved)
}

#[tauri::command]
fn plan_delete(state: State<'_, Db>, id: i64) -> Result<(), String> {
    db::delete(&*lock(&state)?, "growth_plans", id)
}

#[tauri::command]
fn plan_set_active(state: State<'_, Db>, id: i64) -> Result<(), String> {
    plans::set_active(&*lock(&state)?, id)
}

#[tauri::command]
fn milestone_list(state: State<'_, Db>, plan_id: Option<i64>) -> Result<Vec<Value>, String> {
    let rows = db::list(&*lock(&state)?, "plan_milestones")?;
    Ok(match plan_id {
        Some(pid) => rows.into_iter().filter(|m| m["plan_id"].as_i64() == Some(pid)).collect(),
        None => rows,
    })
}

#[tauri::command]
fn milestone_save(state: State<'_, Db>, milestone: Map<String, Value>) -> Result<Value, String> {
    db::upsert(&*lock(&state)?, "plan_milestones", &milestone)
}

#[tauri::command]
fn milestone_delete(state: State<'_, Db>, id: i64) -> Result<(), String> {
    db::delete(&*lock(&state)?, "plan_milestones", id)
}

/// Imports a perch.plan.v1 bundle (JSON string or object) as the new active plan.
#[tauri::command]
fn import_plan_bundle(state: State<'_, Db>, bundle: Value) -> Result<Value, String> {
    plans::import_bundle(&*lock(&state)?, &bundle)
}

/// Validates a bundle without saving it.
#[tauri::command]
fn validate_plan_bundle(bundle: Value) -> Result<Value, String> {
    let b = plans::validate_bundle(&bundle)?;
    Ok(plans::bundle_from_normalized(&b))
}

#[tauri::command]
fn export_plan_bundle(state: State<'_, Db>, plan_id: Option<i64>) -> Result<Value, String> {
    plans::export_bundle(&*lock(&state)?, plan_id)
}

// ---- Idea Bank ----

#[tauri::command]
fn list_ideas(state: State<'_, Db>) -> Result<Vec<Value>, String> {
    ideas::list(&*lock(&state)?)
}

#[tauri::command]
fn upsert_idea(state: State<'_, Db>, idea: Map<String, Value>) -> Result<Value, String> {
    ideas::upsert(&*lock(&state)?, &idea)
}

#[tauri::command]
fn update_idea_status(state: State<'_, Db>, id: String, status: String) -> Result<Value, String> {
    ideas::set_status(&*lock(&state)?, &id, &status)
}

#[tauri::command]
fn delete_idea(state: State<'_, Db>, id: String) -> Result<(), String> {
    ideas::delete(&*lock(&state)?, &id)
}

// ---- Rhythm: posting slots, reply radar and streak pauses ----

#[tauri::command]
fn list_posting_slots(state: State<'_, Db>) -> Result<Vec<Value>, String> {
    rhythm::list_slots(&*lock(&state)?)
}

#[tauri::command]
fn upsert_posting_slot(state: State<'_, Db>, slot: Map<String, Value>) -> Result<Value, String> {
    rhythm::upsert_slot(&*lock(&state)?, &slot)
}

#[tauri::command]
fn delete_posting_slot(state: State<'_, Db>, id: String) -> Result<(), String> {
    rhythm::delete_slot(&*lock(&state)?, &id)
}

#[tauri::command]
fn list_reply_radar(state: State<'_, Db>) -> Result<Vec<Value>, String> {
    rhythm::list_radar(&*lock(&state)?)
}

#[tauri::command]
fn upsert_reply_radar(state: State<'_, Db>, item: Map<String, Value>) -> Result<Value, String> {
    rhythm::upsert_radar(&*lock(&state)?, &item)
}

#[tauri::command]
fn update_reply_radar_status(state: State<'_, Db>, id: String, status: String) -> Result<Value, String> {
    rhythm::set_radar_status(&*lock(&state)?, &id, &status)
}

#[tauri::command]
fn delete_reply_radar(state: State<'_, Db>, id: String) -> Result<(), String> {
    rhythm::delete_radar(&*lock(&state)?, &id)
}

#[tauri::command]
fn get_streak_pauses(state: State<'_, Db>) -> Result<Value, String> {
    rhythm::streak_pauses(&*lock(&state)?)
}

#[tauri::command]
fn set_streak_pauses(state: State<'_, Db>, pauses: Value) -> Result<Value, String> {
    rhythm::set_streak_pauses(&*lock(&state)?, &pauses)
}

// ---- Learning memory: post-mortems and playbook rules ----

#[tauri::command]
fn list_post_learnings(state: State<'_, Db>) -> Result<Vec<Value>, String> {
    memory::list_learnings(&*lock(&state)?)
}

#[tauri::command]
fn upsert_post_learning(state: State<'_, Db>, learning: Map<String, Value>) -> Result<Value, String> {
    memory::upsert_learning(&*lock(&state)?, &learning)
}

#[tauri::command]
fn delete_post_learning(state: State<'_, Db>, id: String) -> Result<(), String> {
    memory::delete_learning(&*lock(&state)?, &id)
}

#[tauri::command]
fn default_rules_state(state: State<'_, Db>) -> Result<Value, String> {
    defaults::state(&*lock(&state)?)
}

#[tauri::command]
fn set_default_rules_enabled(state: State<'_, Db>, enabled: bool) -> Result<Value, String> {
    defaults::set_enabled(&*lock(&state)?, enabled)
}

#[tauri::command]
fn set_default_rule_enabled(state: State<'_, Db>, rule_id: String, enabled: bool) -> Result<Value, String> {
    defaults::set_rule_enabled(&*lock(&state)?, &rule_id, enabled)
}

#[tauri::command]
fn list_learning_rules(state: State<'_, Db>) -> Result<Vec<Value>, String> {
    memory::list_rules(&*lock(&state)?)
}

#[tauri::command]
fn upsert_learning_rule(state: State<'_, Db>, rule: Map<String, Value>) -> Result<Value, String> {
    memory::upsert_rule(&*lock(&state)?, &rule)
}

#[tauri::command]
fn strengthen_learning_rule(state: State<'_, Db>, id: String, evidence_url: Option<String>) -> Result<Value, String> {
    memory::strengthen_rule(&*lock(&state)?, &id, evidence_url.as_deref())
}

#[tauri::command]
fn set_learning_rule_confidence(state: State<'_, Db>, id: String, confidence: String) -> Result<Value, String> {
    memory::set_rule_confidence(&*lock(&state)?, &id, &confidence)
}

#[tauri::command]
fn delete_learning_rule(state: State<'_, Db>, id: String) -> Result<(), String> {
    memory::delete_rule(&*lock(&state)?, &id)
}

// ---- Visuals attached to drafts ----

fn app_data(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_draft_visual(app: tauri::AppHandle, draft_id: i64, png_base64: String) -> Result<String, String> {
    visuals::save(&app_data(&app)?, draft_id, &png_base64, chrono::Utc::now().timestamp_millis())
}

#[tauri::command]
async fn read_draft_visual(app: tauri::AppHandle, path: String) -> Result<String, String> {
    visuals::read(&app_data(&app)?, &path)
}

#[tauri::command]
fn remove_unused_visual(app: tauri::AppHandle, state: State<'_, Db>, path: String) -> Result<bool, String> {
    visuals::remove_unused(&*lock(&state)?, &app_data(&app)?, &path)
}

// ---- Optional direct publishing to X ----

#[derive(serde::Serialize)]
struct XPublishStatus {
    enabled: bool,
    /// "oauth1", "bearer", or null while credentials are incomplete.
    auth: Option<&'static str>,
    /// Names of the saved credentials. The values never leave the Rust core.
    saved: Vec<&'static str>,
}

fn publish_status(enabled: bool) -> Result<XPublishStatus, String> {
    // While the switch is off the Keychain is not read at all.
    if !enabled {
        return Ok(XPublishStatus { enabled, auth: None, saved: vec![] });
    }
    let mut saved = Vec::new();
    for name in secrets::X_SECRETS {
        if secrets::exists(name)? {
            saved.push(*name);
        }
    }
    let auth = xpost::pick_auth(|n| Ok(saved.contains(&n).then(|| "saved".to_string())))?;
    let auth = auth.map(|a| if matches!(a, xpost::Auth::OAuth1(_)) { "oauth1" } else { "bearer" });
    Ok(XPublishStatus { enabled, auth, saved })
}

#[tauri::command]
fn x_publish_status(state: State<'_, Db>) -> Result<XPublishStatus, String> {
    let on = xpost::enabled(&*lock(&state)?)?;
    publish_status(on)
}

#[tauri::command]
fn x_publish_set_enabled(state: State<'_, Db>, enabled: bool) -> Result<XPublishStatus, String> {
    xpost::set_enabled(&*lock(&state)?, enabled)?;
    publish_status(enabled)
}

/// Posts once to X. Refuses unless the user switched direct publishing on in Settings.
#[tauri::command]
async fn publish_to_x(state: State<'_, Db>, input: xpost::PostInput) -> Result<xpost::Posted, String> {
    let on = xpost::enabled(&*lock(&state)?)?;
    if !on {
        return Err("Direct X publishing is off. Nothing was posted.".into());
    }
    let auth = xpost::pick_auth(secrets::get)?.ok_or("Add your X API credentials in Settings first. Nothing was posted.")?;
    xpost::send(&auth, &input).await
}

// ---- Quick capture global shortcut ----

pub const QUICK_CAPTURE_EVENT: &str = "perch://open-quick-capture";

/// Whether the system-wide shortcut was registered.
struct QuickCaptureShortcut(AtomicBool);

#[tauri::command]
fn quick_capture_shortcut_active(state: State<'_, QuickCaptureShortcut>) -> bool {
    state.0.load(Ordering::Relaxed)
}

/// Registers Option+Shift+P system-wide. Pressing it brings Notegami forward and opens Quick capture.
/// The caller treats an error as "not available": the in-app shortcut keeps working.
#[cfg(desktop)]
fn register_quick_capture_shortcut(app: &tauri::AppHandle) -> Result<(), String> {
    use tauri::Emitter;
    use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
    app.plugin(tauri_plugin_global_shortcut::Builder::new().build()).map_err(|e| e.to_string())?;
    let shortcut = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyP);
    app.global_shortcut()
        .on_shortcut(shortcut, |app, _, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
            let _ = app.emit(QUICK_CAPTURE_EVENT, ());
        })
        .map_err(|e| e.to_string())
}

#[cfg(not(desktop))]
fn register_quick_capture_shortcut(_app: &tauri::AppHandle) -> Result<(), String> {
    Err("global shortcuts are only available on desktop".into())
}

pub const DB_CHANGED_EVENT: &str = "perch://db-changed";
const DB_WATCH_INTERVAL: std::time::Duration = std::time::Duration::from_millis(1500);

/// Polls PRAGMA data_version on a dedicated connection and emits
/// perch://db-changed whenever another connection (for example perch-cli) commits.
fn spawn_db_watcher(app: tauri::AppHandle, path: std::path::PathBuf) {
    use tauri::Emitter;
    std::thread::spawn(move || {
        let mut watcher: Option<rusqlite::Connection> = None;
        let mut last: Option<i64> = None;
        loop {
            std::thread::sleep(DB_WATCH_INTERVAL);
            if watcher.is_none() {
                watcher = db::open_watcher(&path).ok();
                last = None;
            }
            let Some(conn) = watcher.as_ref() else { continue };
            match db::data_version(conn) {
                Ok(v) => {
                    if let Some(prev) = last {
                        if prev != v {
                            let _ = app.emit(DB_CHANGED_EVENT, v);
                        }
                    }
                    last = Some(v);
                }
                Err(_) => {
                    watcher = None;
                    last = None;
                }
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("perch.db")).map_err(std::io::Error::other)?;
            app.manage(Db(Mutex::new(conn)));
            spawn_db_watcher(app.handle().clone(), dir.join("perch.db"));
            // Another app may own the shortcut, or the session may not allow one. Notegami still starts.
            let shortcut_active = match register_quick_capture_shortcut(app.handle()) {
                Ok(()) => true,
                Err(e) => {
                    eprintln!("Quick capture global shortcut is unavailable: {e}");
                    false
                }
            };
            app.manage(QuickCaptureShortcut(AtomicBool::new(shortcut_active)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_list,
            db_upsert,
            db_delete,
            db_export,
            db_path,
            prepare_for_update,
            secret_set,
            secret_exists,
            secret_delete,
            fetch_feed,
            fetch_x_post,
            grok_post_stats,
            ai_generate,
            grok_scout_x,
            grok_viral_discover,
            list_today_feed,
            upsert_today_feed,
            set_today_feed_status,
            delete_today_feed,
            grok_audit_handle,
            grok_engage_radar,
            grok_generate_plan,
            grok_refresh_metrics,
            plan_list,
            plan_get,
            plan_save,
            plan_delete,
            plan_set_active,
            milestone_list,
            milestone_save,
            milestone_delete,
            import_plan_bundle,
            validate_plan_bundle,
            export_plan_bundle,
            list_ideas,
            upsert_idea,
            update_idea_status,
            delete_idea,
            list_posting_slots,
            upsert_posting_slot,
            delete_posting_slot,
            list_reply_radar,
            upsert_reply_radar,
            update_reply_radar_status,
            delete_reply_radar,
            get_streak_pauses,
            set_streak_pauses,
            list_post_learnings,
            upsert_post_learning,
            delete_post_learning,
            list_learning_rules,
            default_rules_state,
            set_default_rules_enabled,
            set_default_rule_enabled,
            upsert_learning_rule,
            strengthen_learning_rule,
            set_learning_rule_confidence,
            delete_learning_rule,
            save_draft_visual,
            read_draft_visual,
            remove_unused_visual,
            x_publish_status,
            x_publish_set_enabled,
            publish_to_x,
            quick_capture_shortcut_active,
            profile_scan_state,
            profile_scan_save_state,
            profile_scan_analyzed,
            profile_scan_mark,
            profile_scan_unmark,
            profile_scan_list,
            profile_scan_save,
            restore_learning_rule_snapshot,
            grok_profile_posts
        ])
        .run(tauri::generate_context!())
        .expect("error while running Notegami");
}
