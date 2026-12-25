CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  handle TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS voice_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  posted_at TEXT,
  is_top_post INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS scout_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  url TEXT,
  author TEXT,
  body TEXT NOT NULL DEFAULT '',
  posted_at TEXT,
  views INTEGER,
  views_per_hour REAL,
  lane TEXT,
  saved_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
  idea_id TEXT,
  angle TEXT,
  body TEXT NOT NULL DEFAULT '',
  hook_options TEXT,
  preflight_score INTEGER,
  preflight_flags TEXT,
  planned_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  visual_path TEXT,
  source_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS published_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
  draft_id INTEGER REFERENCES drafts(id) ON DELETE SET NULL,
  x_post_id TEXT,
  body TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  replies INTEGER,
  reposts INTEGER,
  bookmarks INTEGER,
  is_v2_candidate INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS daily_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  followers INTEGER,
  replies_sent INTEGER NOT NULL DEFAULT 0,
  originals_posted INTEGER NOT NULL DEFAULT 0,
  UNIQUE (profile_id, day)
);

CREATE TABLE IF NOT EXISTS batch_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  post_id INTEGER REFERENCES published_posts(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scout_source ON scout_items(source);
CREATE INDEX IF NOT EXISTS idx_published_at ON published_posts(published_at);
CREATE INDEX IF NOT EXISTS idx_reviews_week ON batch_reviews(week_start);
