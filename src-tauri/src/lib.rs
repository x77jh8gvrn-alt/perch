mod ai;
mod db;
mod feeds;
mod secrets;

use db::Db;
use serde_json::{Map, Value};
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

#[tauri::command]
async fn ai_generate(request: ai::GenerateRequest) -> Result<ai::GenerateResponse, String> {
    let key = if request.provider == "ollama" { None } else { secrets::get(&request.provider)? };
    ai::generate(request, key).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("perch.db")).map_err(std::io::Error::other)?;
            app.manage(Db(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_list,
            db_upsert,
            db_delete,
            db_export,
            db_path,
            secret_set,
            secret_exists,
            secret_delete,
            fetch_feed,
            ai_generate
        ])
        .run(tauri::generate_context!())
        .expect("error while running Perch");
}
