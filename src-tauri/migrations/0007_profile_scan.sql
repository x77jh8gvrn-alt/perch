-- v1.5 additive migration: "Scan my profile" in Account Playbook Memory. New tables and one new column only.

-- Where the profile scan stands: the oldest post it ever looks at, how far it has judged, and when it last ran.
CREATE TABLE IF NOT EXISTS profile_scan_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  horizon_at TEXT NOT NULL DEFAULT '',
  cursor_at TEXT NOT NULL DEFAULT '',
  last_scan_at TEXT NOT NULL DEFAULT '',
  last_scan_id TEXT NOT NULL DEFAULT ''
);

-- Every own post a scan has judged, so no post is analyzed twice.
CREATE TABLE IF NOT EXISTS profile_scan_posts (
  post_key TEXT PRIMARY KEY,
  published_at TEXT NOT NULL DEFAULT '',
  scan_id TEXT NOT NULL DEFAULT '',
  analyzed_at TEXT NOT NULL
);

-- One row per scan, with what it changed and what is needed to undo it.
CREATE TABLE IF NOT EXISTS profile_scans (
  id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'done',
  analyzed_count INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  changes_json TEXT NOT NULL DEFAULT '[]',
  undo_json TEXT NOT NULL DEFAULT '{}',
  undone_at TEXT
);
