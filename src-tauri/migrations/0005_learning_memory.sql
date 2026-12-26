-- Perch v1.2: Long-Term Learning Memory. New tables only.

-- One post-mortem per diagnosed post, or a general note.
CREATE TABLE IF NOT EXISTS post_learnings (
  id TEXT PRIMARY KEY,
  -- published_posts.id as text. Not a foreign key: a lesson stays when its post is removed from the log.
  post_id TEXT,
  post_url TEXT NOT NULL DEFAULT '',
  post_excerpt TEXT NOT NULL DEFAULT '',
  pillar TEXT NOT NULL DEFAULT '',
  -- flop, winner or note
  outcome TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  median_views INTEGER NOT NULL DEFAULT 0,
  audience_fit TEXT NOT NULL DEFAULT '',
  hook_and_fold TEXT NOT NULL DEFAULT '',
  media_and_format TEXT NOT NULL DEFAULT '',
  cta_and_tone TEXT NOT NULL DEFAULT '',
  timing TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  next_time TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_learnings_post ON post_learnings(post_id);
CREATE INDEX IF NOT EXISTS idx_post_learnings_created ON post_learnings(created_at);

-- The living playbook. Each rule keeps the posts that proved it.
CREATE TABLE IF NOT EXISTS learning_rules (
  id TEXT PRIMARY KEY,
  -- avoid, repeat or experiment
  polarity TEXT NOT NULL,
  -- 'global' or the exact name of a pillar
  scope TEXT NOT NULL DEFAULT 'global',
  rule TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  -- none, share_cta, long_fold or keywords
  trigger_type TEXT NOT NULL DEFAULT 'none',
  -- Comma-separated phrases when trigger_type is keywords
  trigger_value TEXT NOT NULL DEFAULT '',
  -- emerging, proven or retired
  confidence TEXT NOT NULL DEFAULT 'emerging',
  evidence_count INTEGER NOT NULL DEFAULT 1,
  -- JSON array of post links or ids
  evidence_post_urls TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learning_rules_active ON learning_rules(confidence, scope);
