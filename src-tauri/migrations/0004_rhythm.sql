-- Perch v0.8: posting slots, reply radar and app settings. Additive and safe to re-run.

-- Recurring weekly posting slots in the owner's local time.
-- weekday: 0 = Monday ... 6 = Sunday (ISO week order). Used the same way in rhythm.rs, perch-cli and rhythmView.ts.
CREATE TABLE IF NOT EXISTS posting_slots (
  id TEXT PRIMARY KEY,
  weekday INTEGER NOT NULL,
  time_hhmm TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  pillar TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posting_slots_time ON posting_slots(weekday, time_hhmm);

CREATE TABLE IF NOT EXISTS reply_radar (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  author_handle TEXT NOT NULL,
  author_followers INTEGER NOT NULL DEFAULT 0,
  post_url TEXT NOT NULL DEFAULT '',
  post_id TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL,
  suggested_angle TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reply_radar_status ON reply_radar(status, kind);
CREATE INDEX IF NOT EXISTS idx_reply_radar_post ON reply_radar(post_id);

-- Small app state that has to be in backups, such as streak pauses.
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
