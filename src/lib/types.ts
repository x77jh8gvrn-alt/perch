export type TableName =
  | "profiles"
  | "voice_samples"
  | "scout_items"
  | "drafts"
  | "published_posts"
  | "daily_metrics"
  | "batch_reviews"
  | "growth_plans"
  | "plan_milestones";

export interface Profile {
  id: number;
  handle: string;
  display_name: string;
  timezone: string;
  created_at: string;
}

export interface VoiceSample {
  id: number;
  profile_id: number;
  body: string;
  views: number | null;
  likes: number | null;
  posted_at: string | null;
  is_top_post: number;
  /** Missing on rows saved by the browser preview before v1.1, which are all your own posts. */
  kind?: VoiceKind;
}

/** own_voice: your posts. style_inspiration: posts by others whose structure and pacing you want to borrow. */
export type VoiceKind = "own_voice" | "style_inspiration";

export type ScoutSource = "query" | "feed" | "watchlist" | "train";

export interface ScoutItem {
  id: number;
  profile_id: number;
  source: ScoutSource;
  url: string | null;
  author: string | null;
  body: string;
  posted_at: string | null;
  views: number | null;
  views_per_hour: number | null;
  lane: string | null;
  /** When the post was captured or its views were last checked. */
  saved_at: string;
  why?: string;
  quote_angle?: string;
  original_angle?: string;
}

/** Recurring weekly slot in local time. weekday: 0 = Monday ... 6 = Sunday, the same as in SQLite and perch-cli. */
export interface PostingSlot {
  id: string;
  weekday: number;
  time_hhmm: string;
  label: string;
  pillar: string;
  enabled: number;
  created_at: string;
}

export type RadarKind = "audition_reply" | "high_leverage" | "why_queue";
export type RadarStatus = "open" | "resolved" | "saved" | "converted";

/** Something to reply to. post_url and post_id are empty for free-form "Why?" replies. */
export interface RadarItem {
  id: string;
  kind: RadarKind;
  author_handle: string;
  /** 0 when unknown. */
  author_followers: number;
  post_url: string;
  post_id: string;
  excerpt: string;
  suggested_angle: string;
  status: RadarStatus;
  created_at: string;
  updated_at: string;
}

/** Days that never break the posting streak, as YYYY-MM-DD, both included. */
export interface StreakPause {
  start: string;
  end: string;
}

export type IdeaStatus = "idea" | "drafting" | "ready" | "posted";
export type IdeaSource = "manual" | "scout" | "rss" | "reply" | "measure" | "quick-capture";

/** Channel-neutral idea. The id is text; linked_draft_id holds a draft id as text. */
export interface Idea {
  id: string;
  title: string;
  notes: string;
  pillar: string;
  source: IdeaSource;
  source_url: string;
  status: IdeaStatus;
  linked_draft_id: string | null;
  created_at: string;
  updated_at: string;
}

export type DraftStatus = "draft" | "ready" | "published";

export type PostFormat = "text" | "image" | "quote" | "thread";

export interface Draft {
  id: number;
  profile_id: number;
  idea_id: string | null;
  angle: string | null;
  body: string;
  hook_options: string | null;
  preflight_score: number | null;
  preflight_flags: string | null;
  planned_at: string | null;
  status: DraftStatus;
  visual_path: string | null;
  source_url: string | null;
  created_at: string;
  updated_at: string;
  channel?: string;
  pillar?: string;
  /** Empty means Studio works it out from the draft when it is published. */
  format?: PostFormat | "";
  /** The published post this draft repeats: its Notegami id as text, or its X post id. */
  parent_post_id?: string | null;
}

export interface PublishedPost {
  id: number;
  profile_id: number;
  draft_id: number | null;
  x_post_id: string | null;
  body: string;
  published_at: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  bookmarks: number | null;
  is_v2_candidate: number;
  channel?: string;
  pillar?: string;
  /** Empty when nobody has said which, as with imported posts. */
  format?: PostFormat | "";
  /** Set on a V2: the original's Notegami id as text, or its X post id. */
  parent_post_id?: string | null;
  visual_path?: string | null;
}

export interface DailyMetric {
  id: number;
  profile_id: number;
  day: string;
  followers: number | null;
  replies_sent: number;
  originals_posted: number;
}

export type Verdict = "repeat" | "fix" | "stop";

/** With a post_id: that post's verdict. Without one: a general note for the week, or next week's focus. */
export interface BatchReview {
  id: number;
  profile_id: number;
  week_start: string;
  post_id: number | null;
  verdict: Verdict | "focus";
  note: string | null;
  created_at: string;
}

export type LearningOutcome = "flop" | "winner" | "note";

/** A post-mortem of one post. Mirrors post_learnings in memory.rs. */
export interface PostLearning {
  id: string;
  /** published_posts.id as text. */
  post_id: string | null;
  post_url: string;
  post_excerpt: string;
  pillar: string;
  outcome: LearningOutcome;
  views: number;
  median_views: number;
  audience_fit: string;
  hook_and_fold: string;
  media_and_format: string;
  cta_and_tone: string;
  timing: string;
  summary: string;
  next_time: string;
  created_at: string;
  updated_at: string;
}

export type RulePolarity = "avoid" | "repeat" | "experiment";
export type RuleTrigger = "none" | "share_cta" | "long_fold" | "keywords";
export type RuleConfidence = "emerging" | "proven" | "retired";

/** One rule of the Account Playbook. Mirrors learning_rules in memory.rs. */
export interface LearningRule {
  id: string;
  polarity: RulePolarity;
  /** "global" or the exact name of a pillar. */
  scope: string;
  rule: string;
  rationale: string;
  trigger_type: RuleTrigger;
  /** Comma-separated phrases when trigger_type is "keywords". */
  trigger_value: string;
  confidence: RuleConfidence;
  evidence_count: number;
  /** Links to the posts behind the rule, or their Notegami or X ids. */
  evidence_post_urls: string[];
  created_at: string;
  updated_at: string;
  /** Who wrote it: "user", "ai" (post-mortem), "scan" (profile scan). Empty for rules saved before v1.5. */
  origin?: string;
}

export type Provider = "xai" | "openai" | "anthropic" | "ollama";

export interface FeedItem {
  title: string;
  link: string;
  published: string | null;
  summary: string;
}

export interface GrowthPlan {
  id: number;
  name: string;
  handle: string;
  start_date: string;
  target_days: number;
  start_followers: number;
  target_followers: number;
  daily_post_target: number;
  daily_reply_cap: number;
  backstory: string;
  pillars_json: string;
  bios_json: string;
  pinned_posts_json: string;
  hooks_json: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface PlanMilestone {
  id: number;
  plan_id: number;
  phase: string;
  week_number: number;
  title: string;
  description: string;
  target_followers: number | null;
  done: number;
  sort_order: number;
}

export type TodayFeedStatus = "active" | "saved" | "copied" | "skipped";

/** One viral-inspired draft in the Today feed. Mirrors today_feed in today.rs. */
export interface TodayFeedItem {
  id: string;
  source_url: string;
  source_post_id: string;
  source_author: string;
  source_handle: string;
  source_author_followers: number | null;
  source_excerpt: string;
  source_posted_at: string | null;
  source_views: number | null;
  source_likes: number | null;
  source_replies: number | null;
  source_reposts: number | null;
  source_score: number | null;
  pillar: string;
  structure_note: string;
  draft_body: string;
  status: TodayFeedStatus;
  copied_at: string | null;
  created_at: string;
  updated_at: string;
}
