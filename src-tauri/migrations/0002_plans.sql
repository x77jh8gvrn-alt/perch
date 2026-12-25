-- Perch v0.2: goal-driven growth plans. Safe to run on existing v0.1 databases.
CREATE TABLE IF NOT EXISTS growth_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT 'Growth plan',
  handle TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,
  target_days INTEGER NOT NULL DEFAULT 90,
  start_followers INTEGER NOT NULL DEFAULT 0,
  target_followers INTEGER NOT NULL DEFAULT 100000,
  daily_post_target INTEGER NOT NULL DEFAULT 2,
  daily_reply_cap INTEGER NOT NULL DEFAULT 80,
  backstory TEXT NOT NULL DEFAULT '',
  pillars_json TEXT NOT NULL DEFAULT '[]',
  bios_json TEXT NOT NULL DEFAULT '[]',
  pinned_posts_json TEXT NOT NULL DEFAULT '[]',
  hooks_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES growth_plans(id) ON DELETE CASCADE,
  phase TEXT NOT NULL DEFAULT 'Days 1-30',
  week_number INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  target_followers INTEGER,
  done INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_milestones_plan ON plan_milestones(plan_id);
