-- v1.4 additive migration: Today feed of viral-inspired drafts.
-- Safe to run on every startup; never alters existing tables or data.

CREATE TABLE IF NOT EXISTS today_feed (
  id TEXT PRIMARY KEY,
  source_url TEXT NOT NULL DEFAULT '',
  source_post_id TEXT NOT NULL DEFAULT '',
  source_author TEXT NOT NULL DEFAULT '',
  source_handle TEXT NOT NULL DEFAULT '',
  source_author_followers INTEGER,
  source_excerpt TEXT NOT NULL DEFAULT '',
  source_posted_at TEXT,
  source_views INTEGER,
  source_likes INTEGER,
  source_replies INTEGER,
  source_reposts INTEGER,
  source_score REAL,
  pillar TEXT NOT NULL DEFAULT '',
  structure_note TEXT NOT NULL DEFAULT '',
  draft_body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  copied_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_today_feed_status ON today_feed (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_today_feed_source_post_id ON today_feed (source_post_id);
