//! PNG files attached to drafts, kept in the app data directory next to perch.db.

use base64::Engine;
use rusqlite::Connection;
use std::path::{Path, PathBuf};

const PNG_MAGIC: &[u8] = b"\x89PNG\r\n\x1a\n";
const MAX_BYTES: usize = 20 * 1024 * 1024;

pub fn dir(app_data: &Path) -> PathBuf {
    app_data.join("visuals")
}

/// Writes visuals/<draft_id>-<ts>.png and returns its full path.
pub fn save(app_data: &Path, draft_id: i64, png_base64: &str, ts: i64) -> Result<String, String> {
    if draft_id <= 0 {
        return Err("save the draft before attaching a visual".into());
    }
    let data = png_base64.strip_prefix("data:image/png;base64,").unwrap_or(png_base64);
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|_| "the image data is damaged".to_string())?;
    if !bytes.starts_with(PNG_MAGIC) {
        return Err("only PNG images can be attached".into());
    }
    if bytes.len() > MAX_BYTES {
        return Err("the image is larger than 20 MB".into());
    }
    let folder = dir(app_data);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = folder.join(format!("{draft_id}-{ts}.png"));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Accepts only PNG files directly inside the visuals folder, so the web layer cannot reach other files.
fn checked(app_data: &Path, path: &str) -> Result<PathBuf, String> {
    let p = Path::new(path);
    let name = p.file_name().ok_or("not a visual file")?;
    if p.parent() != Some(dir(app_data).as_path()) || p.extension().and_then(|e| e.to_str()) != Some("png") {
        return Err("not a visual file".into());
    }
    Ok(dir(app_data).join(name))
}

/// The image as a data URL for thumbnails.
pub fn read(app_data: &Path, path: &str) -> Result<String, String> {
    let bytes = std::fs::read(checked(app_data, path)?).map_err(|_| "the image file is missing".to_string())?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Deletes the file once no draft or published post points to it. Returns whether it was deleted.
pub fn remove_unused(conn: &Connection, app_data: &Path, path: &str) -> Result<bool, String> {
    let file = checked(app_data, path)?;
    let used: i64 = conn
        .query_row(
            "SELECT (SELECT COUNT(*) FROM drafts WHERE visual_path = ?1) + (SELECT COUNT(*) FROM published_posts WHERE visual_path = ?1)",
            [path],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if used > 0 || !file.exists() {
        return Ok(false);
    }
    std::fs::remove_file(file).map(|_| true).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("perch-visuals-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn png() -> String {
        base64::engine::general_purpose::STANDARD.encode([PNG_MAGIC, b"rest"].concat())
    }

    #[test]
    fn saves_reads_and_removes_only_unused_files() {
        let root = temp();
        let path = save(&root, 7, &format!("data:image/png;base64,{}", png()), 1700).unwrap();
        assert!(path.ends_with("visuals/7-1700.png"));
        assert_eq!(read(&root, &path).unwrap(), format!("data:image/png;base64,{}", png()));

        let conn = Connection::open_in_memory().unwrap();
        crate::db::init(&conn).unwrap();
        conn.execute("INSERT INTO drafts (profile_id, body, status, created_at, updated_at, visual_path) VALUES (1, 'a', 'draft', '', '', ?1)", [&path]).unwrap();
        assert!(!remove_unused(&conn, &root, &path).unwrap(), "a draft still uses it");
        conn.execute("UPDATE drafts SET visual_path = NULL", []).unwrap();
        assert!(remove_unused(&conn, &root, &path).unwrap());
        assert!(read(&root, &path).is_err());
        assert!(!remove_unused(&conn, &root, &path).unwrap(), "removing twice is harmless");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rejects_other_files_and_other_folders() {
        let root = temp();
        assert!(save(&root, 0, &png(), 1).is_err());
        assert!(save(&root, 1, "bm90IGEgcG5n", 1).is_err());
        assert!(save(&root, 1, "%%%", 1).is_err());
        let up = root.join("visuals/../perch.db");
        for p in ["/etc/passwd", "", "visual:contrast:obsidian:16:9", up.to_str().unwrap()] {
            assert!(read(&root, p).is_err(), "{p}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
