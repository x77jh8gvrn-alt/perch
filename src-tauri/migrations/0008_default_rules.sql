-- v1.6 additive migration: the built-in default rule set (viral mechanics). New tables only.
-- The rule texts live in the app (defaults.rs); these tables only remember which ones are switched on.

-- One row per built-in set. No row means the set is on, so new and upgraded installs start with it on.
CREATE TABLE IF NOT EXISTS default_rule_sets (
  set_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT ''
);

-- One row per built-in rule the user switched off or back on. No row means the rule is on.
CREATE TABLE IF NOT EXISTS default_rule_toggles (
  rule_id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL DEFAULT 'viral',
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT ''
);
