import { parseXPostUrl } from "./channels/xRules";
import { GLOBAL_SCOPE, PROVEN_AT, isGlobal, ruleKey, samePost, sortRules } from "./learningMemory";
import { normalizeDefaultRulesState, DEFAULT_RULES, type DefaultRulesState } from "./defaultRules";
import type { FeedItem, Idea, IdeaStatus, LearningRule, PostLearning, PostingSlot, Provider, RadarItem, RadarStatus, RuleConfidence, StreakPause, TableName, TodayFeedItem, TodayFeedStatus } from "./types";

/**
 * Storage bridge. Inside the Tauri Mac app every call goes to the Rust core
 * (SQLite in the app data directory, keys in the macOS Keychain). In a plain
 * browser preview (pnpm dev) it falls back to localStorage, and API keys are
 * kept in memory only for that tab.
 */

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const api = await import("@tauri-apps/api/core");
  return api.invoke<T>(cmd, args);
}

type Row = Record<string, unknown> & { id: number };

const LS_PREFIX = "perch:";
const memorySecrets = new Map<string, string>();

function lsRead(table: TableName): Row[] {
  try {
    const raw = localStorage.getItem(LS_PREFIX + table);
    return raw ? (JSON.parse(raw) as Row[]) : [];
  } catch {
    return [];
  }
}

function lsWrite(table: TableName, rows: Row[]) {
  localStorage.setItem(LS_PREFIX + table, JSON.stringify(rows));
}

export const TABLES: TableName[] = [
  "profiles",
  "voice_samples",
  "scout_items",
  "drafts",
  "published_posts",
  "daily_metrics",
  "batch_reviews",
  "growth_plans",
  "plan_milestones",
];

export async function listRows<T>(table: TableName): Promise<T[]> {
  if (isTauri()) return invoke<T[]>("db_list", { table });
  const rows = lsRead(table);
  if (table === "profiles" && rows.length === 0) {
    const seed = { id: 1, handle: "", display_name: "", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", created_at: new Date().toISOString() };
    lsWrite(table, [seed]);
    return [seed as unknown as T];
  }
  return rows as unknown as T[];
}

export async function upsertRow<T extends { id?: number }>(table: TableName, row: Partial<T> & Record<string, unknown>): Promise<T> {
  if (isTauri()) return invoke<T>("db_upsert", { table, row });
  const rows = await listRows<Row>(table);
  const id = typeof row.id === "number" && row.id > 0 ? row.id : 0;
  const idx = id ? rows.findIndex((r) => r.id === id) : -1;
  if (idx >= 0) {
    rows[idx] = { ...rows[idx], ...row, id } as Row;
    lsWrite(table, rows);
    return rows[idx] as unknown as T;
  }
  const nextId = id || rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  const created = { ...row, id: nextId } as Row;
  rows.push(created);
  lsWrite(table, rows);
  return created as unknown as T;
}

export async function deleteRow(table: TableName, id: number): Promise<void> {
  if (isTauri()) return invoke<void>("db_delete", { table, id });
  lsWrite(
    table,
    lsRead(table).filter((r) => r.id !== id),
  );
}

// ---------- Idea Bank ----------

/** Fired in this window after any idea changes, so open lists refresh without waiting for the database watcher. */
export const IDEAS_CHANGED_EVENT = "perch:ideas-changed";

function ideasChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(IDEAS_CHANGED_EVENT));
}

function lsIdeas(): Idea[] {
  try {
    return JSON.parse(localStorage.getItem(LS_PREFIX + "ideas") ?? "[]") as Idea[];
  } catch {
    return [];
  }
}

function lsSaveIdeas(rows: Idea[]) {
  localStorage.setItem(LS_PREFIX + "ideas", JSON.stringify(rows));
}

export async function listIdeas(): Promise<Idea[]> {
  if (isTauri()) return invoke<Idea[]>("list_ideas");
  return lsIdeas().sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

/** Creates an idea, or updates only the given fields when the id exists. */
export async function upsertIdea(idea: Partial<Idea>): Promise<Idea> {
  let saved: Idea;
  if (isTauri()) saved = await invoke<Idea>("upsert_idea", { idea });
  else {
    const rows = lsIdeas();
    const old = rows.find((i) => i.id === idea.id);
    const now = new Date().toISOString();
    const base: Idea = old ?? { id: "idea-" + crypto.randomUUID(), title: "", notes: "", pillar: "", source: "manual", source_url: "", status: "idea", linked_draft_id: null, created_at: now, updated_at: now };
    const given = Object.fromEntries(Object.entries(idea).filter(([, v]) => v !== undefined)) as Partial<Idea>;
    saved = { ...base, ...given, created_at: base.created_at, updated_at: now };
    saved.title = saved.title.trim();
    if (!saved.title) throw new Error("idea title is empty");
    lsSaveIdeas([...rows.filter((i) => i.id !== saved.id), saved]);
  }
  ideasChanged();
  return saved;
}

export async function updateIdeaStatus(id: string, status: IdeaStatus): Promise<Idea> {
  let saved: Idea;
  if (isTauri()) saved = await invoke<Idea>("update_idea_status", { id, status });
  else {
    const rows = lsIdeas();
    const old = rows.find((i) => i.id === id);
    if (!old) throw new Error("no idea with id '" + id + "'");
    saved = { ...old, status, updated_at: new Date().toISOString() };
    lsSaveIdeas(rows.map((i) => (i.id === id ? saved : i)));
  }
  ideasChanged();
  return saved;
}

export async function deleteIdea(id: string): Promise<void> {
  if (isTauri()) await invoke<void>("delete_idea", { id });
  else lsSaveIdeas(lsIdeas().filter((i) => i.id !== id));
  ideasChanged();
}

// ---------- Rhythm: posting slots, reply radar and streak pauses ----------

/** Fired in this window after a slot, radar item or streak pause changes. */
export const RHYTHM_CHANGED_EVENT = "perch:rhythm-changed";

function rhythmChanged<T>(value: T): T {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(RHYTHM_CHANGED_EVENT));
  return value;
}

function lsList<T>(name: string): T[] {
  try {
    return JSON.parse(localStorage.getItem(LS_PREFIX + name) ?? "[]") as T[];
  } catch {
    return [];
  }
}

function lsPut(name: string, rows: unknown[]) {
  localStorage.setItem(LS_PREFIX + name, JSON.stringify(rows));
}

const defined = <T extends object>(row: T) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T;

export async function listPostingSlots(): Promise<PostingSlot[]> {
  if (isTauri()) return invoke<PostingSlot[]>("list_posting_slots");
  return lsList<PostingSlot>("posting_slots").sort((a, b) => a.weekday - b.weekday || a.time_hhmm.localeCompare(b.time_hhmm));
}

/** Creates a slot, or updates only the given fields when the id exists. */
export async function upsertPostingSlot(slot: Partial<PostingSlot>): Promise<PostingSlot> {
  if (isTauri()) return rhythmChanged(await invoke<PostingSlot>("upsert_posting_slot", { slot }));
  const rows = lsList<PostingSlot>("posting_slots");
  const old = rows.find((s) => s.id === slot.id);
  const base: PostingSlot = old ?? { id: "slot-" + crypto.randomUUID(), weekday: 0, time_hhmm: "", label: "", pillar: "", enabled: 1, created_at: new Date().toISOString() };
  const saved = { ...base, ...defined(slot) };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(saved.time_hhmm)) throw new Error("time must be HH:MM in 24-hour time, got '" + saved.time_hhmm + "'");
  if (rows.some((s) => s.id !== saved.id && s.weekday === saved.weekday && s.time_hhmm === saved.time_hhmm)) throw new Error("there is already a slot at " + saved.time_hhmm + " on that day");
  lsPut("posting_slots", [...rows.filter((s) => s.id !== saved.id), saved]);
  return rhythmChanged(saved);
}

/** Drafts planned at the slot's time keep their planned time. */
export async function deletePostingSlot(id: string): Promise<void> {
  if (isTauri()) await invoke<void>("delete_posting_slot", { id });
  else lsPut("posting_slots", lsList<PostingSlot>("posting_slots").filter((s) => s.id !== id));
  rhythmChanged(undefined);
}

export async function listReplyRadar(): Promise<RadarItem[]> {
  if (isTauri()) return invoke<RadarItem[]>("list_reply_radar");
  return lsList<RadarItem>("reply_radar").sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/**
 * Creates a radar item, or updates only the given fields of an existing one. Without an id, the
 * same X post in the same kind is updated and keeps its status, so a new search never reopens it.
 */
export async function upsertReplyRadar(item: Partial<RadarItem>): Promise<RadarItem> {
  if (isTauri()) return rhythmChanged(await invoke<RadarItem>("upsert_reply_radar", { item }));
  const rows = lsList<RadarItem>("reply_radar");
  const postId = item.post_id || parseXPostUrl(item.post_url)?.id || "";
  const kind = item.kind ?? "why_queue";
  const old = item.id ? rows.find((r) => r.id === item.id) : postId ? rows.find((r) => r.kind === kind && r.post_id === postId) : undefined;
  const now = new Date().toISOString();
  const base: RadarItem = old ?? {
    id: "reply-" + crypto.randomUUID(), kind, author_handle: "", author_followers: 0, post_url: "", post_id: postId,
    excerpt: "", suggested_angle: "", status: "open", created_at: now, updated_at: now,
  };
  const saved: RadarItem = { ...base, ...defined(item), created_at: old?.created_at ?? item.created_at ?? now, updated_at: now };
  saved.excerpt = saved.excerpt.trim();
  if (!saved.excerpt) throw new Error("reply text is empty");
  lsPut("reply_radar", [...rows.filter((r) => r.id !== saved.id), saved]);
  return rhythmChanged(saved);
}

export async function updateReplyRadarStatus(id: string, status: RadarStatus): Promise<RadarItem> {
  if (isTauri()) return rhythmChanged(await invoke<RadarItem>("update_reply_radar_status", { id, status }));
  const old = lsList<RadarItem>("reply_radar").find((r) => r.id === id);
  if (!old) throw new Error("no reply with id '" + id + "'");
  return upsertReplyRadar({ id, status });
}

export async function deleteReplyRadar(id: string): Promise<void> {
  if (isTauri()) await invoke<void>("delete_reply_radar", { id });
  else lsPut("reply_radar", lsList<RadarItem>("reply_radar").filter((r) => r.id !== id));
  rhythmChanged(undefined);
}

export async function getStreakPauses(): Promise<StreakPause[]> {
  if (isTauri()) return invoke<StreakPause[]>("get_streak_pauses");
  return lsList<StreakPause>("streak_pauses");
}

export async function setStreakPauses(pauses: StreakPause[]): Promise<StreakPause[]> {
  if (isTauri()) return rhythmChanged(await invoke<StreakPause[]>("set_streak_pauses", { pauses }));
  lsPut("streak_pauses", pauses);
  return rhythmChanged(pauses);
}

// ---------- Learning memory: post-mortems and playbook rules. The fallback follows memory.rs. ----------

/** Fired in this window after a post-mortem or a rule changes. */
export const MEMORY_CHANGED_EVENT = "perch:memory-changed";

function memoryChanged<T>(value: T): T {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MEMORY_CHANGED_EVENT));
  return value;
}

export async function listPostLearnings(): Promise<PostLearning[]> {
  if (isTauri()) return invoke<PostLearning[]>("list_post_learnings");
  return lsList<PostLearning>("post_learnings").sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Creates a post-mortem or updates the given fields. Without an id, the one already saved for the same post is updated. */
export async function upsertPostLearning(learning: Partial<PostLearning>): Promise<PostLearning> {
  if (isTauri()) return memoryChanged(await invoke<PostLearning>("upsert_post_learning", { learning }));
  const rows = lsList<PostLearning>("post_learnings");
  const old = learning.id
    ? rows.find((l) => l.id === learning.id)
    : learning.outcome === "note"
      ? undefined
      : rows.find((l) => l.outcome !== "note" && ((learning.post_id && l.post_id === learning.post_id) || samePost(l.post_url, learning.post_url)));
  const now = new Date().toISOString();
  const base: PostLearning = old ?? {
    id: "lesson-" + crypto.randomUUID(), post_id: null, post_url: "", post_excerpt: "", pillar: "", outcome: "note", views: 0, median_views: 0,
    audience_fit: "", hook_and_fold: "", media_and_format: "", cta_and_tone: "", timing: "", summary: "", next_time: "", created_at: now, updated_at: now,
  };
  const saved: PostLearning = { ...base, ...defined(learning), id: old?.id ?? learning.id ?? base.id, updated_at: now };
  saved.summary = saved.summary.trim();
  if (!saved.summary) throw new Error("post-mortem summary is empty");
  lsPut("post_learnings", [...rows.filter((l) => l.id !== saved.id), saved]);
  return memoryChanged(saved);
}

export async function deletePostLearning(id: string): Promise<void> {
  if (isTauri()) await invoke<void>("delete_post_learning", { id });
  else lsPut("post_learnings", lsList<PostLearning>("post_learnings").filter((l) => l.id !== id));
  memoryChanged(undefined);
}

export async function listLearningRules(): Promise<LearningRule[]> {
  if (isTauri()) return invoke<LearningRule[]>("list_learning_rules");
  return sortRules(lsList<LearningRule>("learning_rules"));
}

function saveRule(rule: LearningRule): LearningRule {
  lsPut("learning_rules", [...lsList<LearningRule>("learning_rules").filter((r) => r.id !== rule.id), rule]);
  return memoryChanged(rule);
}

/** Creates a rule or updates the given fields. A new rule that repeats a saved one word for word strengthens that one. */
export async function upsertLearningRule(rule: Partial<LearningRule>): Promise<LearningRule> {
  if (isTauri()) return memoryChanged(await invoke<LearningRule>("upsert_learning_rule", { rule }));
  const rows = lsList<LearningRule>("learning_rules");
  const old = rows.find((r) => r.id === rule.id);
  const now = new Date().toISOString();
  const base: LearningRule = old ?? {
    id: "rule-" + crypto.randomUUID(), polarity: "avoid", scope: GLOBAL_SCOPE, rule: "", rationale: "", trigger_type: "none", trigger_value: "",
    confidence: "emerging", evidence_count: 1, evidence_post_urls: [], created_at: now, updated_at: now,
  };
  const next: LearningRule = { ...base, ...defined(rule), updated_at: now };
  next.rule = next.rule.trim();
  if (!ruleKey(next.rule)) throw new Error("rule text is empty");
  if (isGlobal(next.scope)) next.scope = GLOBAL_SCOPE;
  if (next.trigger_type !== "none" && next.polarity !== "avoid") throw new Error("a Memory Guard trigger only works on an avoid rule");
  if (next.trigger_type !== "keywords") next.trigger_value = "";
  else if (!next.trigger_value.split(",").some((w) => w.trim())) throw new Error("a keywords trigger needs at least one phrase");
  next.evidence_post_urls = next.evidence_post_urls.filter((e, i, all) => e.trim() && all.findIndex((x) => samePost(x, e)) === i);
  if (!rule.id) {
    const same = rows.find((r) => r.polarity === next.polarity && r.scope === next.scope && ruleKey(r.rule) === ruleKey(next.rule));
    if (same) {
      let saved = same;
      for (const link of next.evidence_post_urls) saved = await strengthenLearningRule(same.id, link);
      return saved;
    }
  }
  next.evidence_count = Math.max(1, next.evidence_count, next.evidence_post_urls.length);
  if (!old && !rule.confidence && next.evidence_count >= PROVEN_AT) next.confidence = "proven";
  return saveRule(next);
}

/** One more post confirms the rule. The same post never counts twice, and an emerging rule becomes proven at 2. */
export async function strengthenLearningRule(id: string, evidenceUrl: string | null = null): Promise<LearningRule> {
  if (isTauri()) return memoryChanged(await invoke<LearningRule>("strengthen_learning_rule", { id, evidenceUrl }));
  const old = lsList<LearningRule>("learning_rules").find((r) => r.id === id);
  if (!old) throw new Error("no rule with id '" + id + "'");
  const link = evidenceUrl?.trim();
  if (link && old.evidence_post_urls.some((e) => samePost(e, link))) return old;
  const evidence_count = old.evidence_count + 1;
  return saveRule({
    ...old,
    evidence_count,
    evidence_post_urls: link ? [...old.evidence_post_urls, link] : old.evidence_post_urls,
    confidence: old.confidence === "emerging" && evidence_count >= PROVEN_AT ? "proven" : old.confidence,
    updated_at: new Date().toISOString(),
  });
}

export async function setLearningRuleConfidence(id: string, confidence: RuleConfidence): Promise<LearningRule> {
  if (isTauri()) return memoryChanged(await invoke<LearningRule>("set_learning_rule_confidence", { id, confidence }));
  const old = lsList<LearningRule>("learning_rules").find((r) => r.id === id);
  if (!old) throw new Error("no rule with id '" + id + "'");
  return saveRule({ ...old, confidence, updated_at: new Date().toISOString() });
}

/** Back from retired, at the confidence its evidence supports. */
export function restoreLearningRule(rule: Pick<LearningRule, "id" | "evidence_count">): Promise<LearningRule> {
  return setLearningRuleConfidence(rule.id, rule.evidence_count >= PROVEN_AT ? "proven" : "emerging");
}

export async function deleteLearningRule(id: string): Promise<void> {
  if (isTauri()) await invoke<void>("delete_learning_rule", { id });
  else lsPut("learning_rules", lsList<LearningRule>("learning_rules").filter((r) => r.id !== id));
  memoryChanged(undefined);
}

// ---------- Built-in default rule set (v1.6). Only the switches are stored; missing means on. ----------

const DEFAULT_RULES_LS = "default_rules";

function lsDefaultRules(): DefaultRulesState {
  try {
    return normalizeDefaultRulesState(JSON.parse(localStorage.getItem(LS_PREFIX + DEFAULT_RULES_LS) ?? "null"));
  } catch {
    return normalizeDefaultRulesState(null);
  }
}

export async function getDefaultRulesState(): Promise<DefaultRulesState> {
  if (isTauri()) return normalizeDefaultRulesState(await invoke("default_rules_state"));
  return lsDefaultRules();
}

export async function setDefaultRulesEnabled(enabled: boolean): Promise<DefaultRulesState> {
  if (isTauri()) return memoryChanged(normalizeDefaultRulesState(await invoke("set_default_rules_enabled", { enabled })));
  const next = { ...lsDefaultRules(), enabled };
  localStorage.setItem(LS_PREFIX + DEFAULT_RULES_LS, JSON.stringify(next));
  return memoryChanged(next);
}

export async function setDefaultRuleEnabled(ruleId: string, enabled: boolean): Promise<DefaultRulesState> {
  if (isTauri()) return memoryChanged(normalizeDefaultRulesState(await invoke("set_default_rule_enabled", { ruleId, enabled })));
  if (!DEFAULT_RULES.some((r) => r.id === ruleId)) throw new Error("no default rule with id '" + ruleId + "'");
  const old = lsDefaultRules();
  const next = { ...old, rules: { ...old.rules, [ruleId]: enabled } };
  localStorage.setItem(LS_PREFIX + DEFAULT_RULES_LS, JSON.stringify(next));
  return memoryChanged(next);
}

/** Fired after code outside a module's own useRows changed drafts or posts, so open lists reload. */
export const ROWS_CHANGED_EVENT = "perch:rows-changed";

export function rowsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ROWS_CHANGED_EVENT));
}

/** Whether the system-wide Quick capture shortcut could be registered. */
export async function quickCaptureShortcutActive(): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>("quick_capture_shortcut_active").catch(() => false);
}

export async function exportBackup(): Promise<Record<string, unknown>> {
  if (isTauri()) return invoke<Record<string, unknown>>("db_export");
  const out: Record<string, unknown> = { app: "perch", exported_at: new Date().toISOString(), mode: "browser-preview" };
  for (const t of TABLES) out[t] = await listRows(t);
  out.ideas = await listIdeas();
  out.posting_slots = await listPostingSlots();
  out.reply_radar = await listReplyRadar();
  out.streak_pauses = await getStreakPauses();
  out.post_learnings = await listPostLearnings();
  out.learning_rules = await listLearningRules();
  out.default_rules = await getDefaultRulesState();
  out.today_feed = await listTodayFeed();
  out.profile_scan = {
    state: await getProfileScanState(),
    analyzed: await listAnalyzedScanPosts(),
    scans: await listProfileScans(1000),
  };
  return out;
}

export async function databasePath(): Promise<string> {
  if (isTauri()) return invoke<string>("db_path");
  return "Browser preview: localStorage";
}

/** The user's own X API credentials, kept in the Keychain next to the AI keys. */
export type XSecret = "x_api_key" | "x_api_secret" | "x_access_token" | "x_access_secret" | "x_bearer";
export type SecretName = Provider | XSecret;

export async function secretSet(provider: SecretName, value: string): Promise<void> {
  if (isTauri()) return invoke<void>("secret_set", { provider, value });
  memorySecrets.set(provider, value);
}

export async function secretExists(provider: SecretName): Promise<boolean> {
  if (isTauri()) return invoke<boolean>("secret_exists", { provider });
  return memorySecrets.has(provider);
}

export async function secretDelete(provider: SecretName): Promise<void> {
  if (isTauri()) return invoke<void>("secret_delete", { provider });
  memorySecrets.delete(provider);
}

// ---------- Optional direct publishing to X ----------

export interface XPublishStatus {
  enabled: boolean;
  /** Null while credentials are missing or incomplete. */
  auth: "oauth1" | "bearer" | null;
  saved: XSecret[];
}

export const X_SECRETS: XSecret[] = ["x_api_key", "x_api_secret", "x_access_token", "x_access_secret", "x_bearer"];
/** Fired in this window after the switch or a credential changes. */
export const X_PUBLISH_CHANGED_EVENT = "perch:x-publish-changed";
const X_PUBLISH_KEY = LS_PREFIX + "xDirectPublishing";

/** Off unless switched on. The Mac app keeps the switch in SQLite, and the Rust core checks it again before every post. */
export async function xPublishStatus(): Promise<XPublishStatus> {
  if (isTauri()) return invoke<XPublishStatus>("x_publish_status");
  if (localStorage.getItem(X_PUBLISH_KEY) !== "1") return { enabled: false, auth: null, saved: [] };
  const saved = X_SECRETS.filter((n) => memorySecrets.has(n));
  const auth = X_SECRETS.slice(0, 4).every((n) => saved.includes(n)) ? "oauth1" : saved.includes("x_bearer") ? "bearer" : null;
  return { enabled: true, auth, saved };
}

export async function setXPublishEnabled(enabled: boolean): Promise<void> {
  if (isTauri()) await invoke("x_publish_set_enabled", { enabled });
  else localStorage.setItem(X_PUBLISH_KEY, enabled ? "1" : "0");
  window.dispatchEvent(new Event(X_PUBLISH_CHANGED_EVENT));
}

export interface XPostInput {
  text: string;
  reply_to_tweet_id: string | null;
  quote_tweet_id: string | null;
}

export async function publishToX(input: XPostInput): Promise<{ id: string }> {
  if (isTauri()) return invoke<{ id: string }>("publish_to_x", { input });
  throw new Error("Direct publishing runs only in the Mac app, where your credentials stay in the Keychain. Nothing was posted.");
}

// ---------- Visuals attached to drafts ----------

/** Width of the image kept in localStorage by the browser preview, where space is limited. */
const PREVIEW_WIDTH = 900;

/** Saves the canvas as visuals/<draft id>-<time>.png and returns the path. The browser preview returns a data URL. */
export async function saveDraftVisual(draftId: number, canvas: HTMLCanvasElement): Promise<string> {
  if (isTauri()) return invoke<string>("save_draft_visual", { draftId, pngBase64: canvas.toDataURL("image/png") });
  if (canvas.width <= PREVIEW_WIDTH) return canvas.toDataURL("image/png");
  const small = document.createElement("canvas");
  small.width = PREVIEW_WIDTH;
  small.height = Math.round((canvas.height * PREVIEW_WIDTH) / canvas.width);
  small.getContext("2d")?.drawImage(canvas, 0, 0, small.width, small.height);
  return small.toDataURL("image/png");
}

export async function readDraftVisual(path: string): Promise<string> {
  if (isTauri()) return invoke<string>("read_draft_visual", { path });
  throw new Error("the image file is only available in the Mac app");
}

export async function removeUnusedVisual(path: string): Promise<void> {
  if (isTauri()) await invoke("remove_unused_visual", { path });
}

export async function fetchFeed(url: string): Promise<FeedItem[]> {
  if (isTauri()) return invoke<FeedItem[]>("fetch_feed", { url });
  throw new Error("RSS fetching runs in the native app, where the Rust core fetches feeds without browser CORS limits. Run pnpm tauri dev.");
}

/** What could be read about an X post from its link. Mirrors FetchedPost in x_fetch.rs. */
export interface FetchedPost {
  id: string;
  url: string;
  /** Without the @. */
  handle: string | null;
  author_name: string;
  text: string;
  posted_at: string | null;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  source: "syndication" | "oembed" | "link";
  /** X cuts long posts, so the text may be incomplete. */
  truncated: boolean;
  /** Why the text is missing. */
  note: string | null;
}

/** Reads a post's text, author, time and public counts. No API key needed. */
export async function fetchXPost(url: string): Promise<FetchedPost> {
  if (isTauri()) return invoke<FetchedPost>("fetch_x_post", { url });
  throw new Error("Reading posts from X runs in the Mac app.");
}

/** Views and other counts of one post through Grok. Uses your xAI key. */
export async function grokPostStats(url: string): Promise<GrokMetricPost> {
  if (isTauri()) return invoke<GrokMetricPost>("grok_post_stats", { url });
  throw new Error(NATIVE_ONLY);
}

export interface GenerateRequest {
  provider: Provider;
  model?: string | null;
  system: string;
  prompt: string;
  base_url?: string | null;
  deep_analysis?: boolean;
}

export async function aiGenerate(request: GenerateRequest): Promise<{ provider: string; model: string; text: string }> {
  if (isTauri()) return invoke("ai_generate", { request });
  throw new Error("AI generation runs in the native app so keys stay in the macOS Keychain. Manual tools still work in the browser preview.");
}

export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const shell = await import("@tauri-apps/plugin-shell");
    await shell.open(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/** Listens for an event from the Rust core. No-op in the browser preview. */
export function listenNative(event: string, handler: () => void): () => void {
  if (!isTauri()) return () => undefined;
  let stopped = false;
  let unlisten: (() => void) | null = null;
  void import("@tauri-apps/api/event")
    .then((api) => api.listen(event, () => !stopped && handler()))
    .then((u) => {
      if (stopped) u();
      else unlisten = u;
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    unlisten?.();
  };
}

export async function notify(title: string, body: string): Promise<void> {
  if (isTauri()) {
    const n = await import("@tauri-apps/plugin-notification");
    let granted = await n.isPermissionGranted();
    if (!granted) granted = (await n.requestPermission()) === "granted";
    if (granted) n.sendNotification({ title, body });
    return;
  }
  if (typeof Notification !== "undefined") {
    if (Notification.permission === "granted") new Notification(title, { body });
    else if (Notification.permission !== "denied") {
      const p = await Notification.requestPermission();
      if (p === "granted") new Notification(title, { body });
    }
  }
}

export function downloadText(filename: string, text: string, mime = "text/plain") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export { xComposerUrl, xSearchUrl } from "./channels/xRules";

// ---------- Grok Live X Search (native app only; key stays in the macOS Keychain) ----------

export interface GrokScoutTopic {
  title: string;
  summary: string;
  why_it_matters: string;
}

export interface GrokScoutPost {
  author: string;
  handle: string;
  url: string;
  summary: string;
  posted_at: string | null;
  views: number | null;
  why_it_matters: string;
  suggested_quote_angle: string;
  suggested_original_angle: string;
  lane: string;
}

export interface GrokScoutResult {
  topics: GrokScoutTopic[];
  posts: GrokScoutPost[];
  citations: string[];
  model: string;
  x_posts_fetched: number | null;
}

export interface GrokAuditResult {
  handle: string;
  display_name: string;
  followers: number | null;
  bio: string;
  recent_themes: string[];
  top_post: string;
  top_post_url: string;
  bottlenecks: string[];
  strengths: string[];
  summary: string;
  citations: string[];
  model: string;
}

export interface GrokMetricPost {
  body: string;
  url: string;
  published_at: string | null;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  bookmarks: number | null;
}

export interface GrokMetricsResult {
  handle: string;
  followers: number | null;
  posts: GrokMetricPost[];
  citations: string[];
  model: string;
}

export interface GrokPlanInput {
  handle: string;
  start_followers?: number | null;
  target_followers?: number | null;
  target_days?: number | null;
  backstory?: string | null;
  pillars?: string[];
}

const NATIVE_ONLY = "Grok Live X Search runs in the native Mac app so your xAI key stays in the macOS Keychain. Run pnpm tauri dev.";

export async function grokScoutX(input: { pillars: string[]; queries: string[]; hours_back?: number; handle?: string | null }): Promise<GrokScoutResult> {
  if (isTauri()) return invoke<GrokScoutResult>("grok_scout_x", { input });
  throw new Error(NATIVE_ONLY);
}

export interface GrokEngageItem {
  handle: string;
  followers: number | null;
  url: string;
  text: string;
  posted_at: string | null;
  suggested_angle: string;
}

export async function grokEngageRadar(input: {
  kind: "audition_reply" | "high_leverage";
  handle: string;
  pillars: string[];
  posts: string[];
  hours_back: number;
  followers: number | null;
}): Promise<{ items: GrokEngageItem[]; model: string }> {
  if (isTauri()) return invoke("grok_engage_radar", { input });
  throw new Error(NATIVE_ONLY);
}

export async function grokAuditHandle(handle: string): Promise<GrokAuditResult> {
  if (isTauri()) return invoke<GrokAuditResult>("grok_audit_handle", { handle });
  throw new Error(NATIVE_ONLY);
}

export async function grokGeneratePlan(input: GrokPlanInput): Promise<Record<string, unknown>> {
  if (isTauri()) return invoke<Record<string, unknown>>("grok_generate_plan", { input });
  throw new Error(NATIVE_ONLY);
}

export async function grokRefreshMetrics(handle: string): Promise<GrokMetricsResult> {
  if (isTauri()) return invoke<GrokMetricsResult>("grok_refresh_metrics", { handle });
  throw new Error(NATIVE_ONLY);
}

// ---------- Today feed (SQLite in native app, localStorage in browser preview) ----------

export const TODAY_CHANGED_EVENT = "perch:today-changed";

function todayChanged<T>(value: T): T {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(TODAY_CHANGED_EVENT));
  return value;
}

export async function listTodayFeed(): Promise<TodayFeedItem[]> {
  if (isTauri()) return invoke<TodayFeedItem[]>("list_today_feed");
  return lsList<TodayFeedItem>("today_feed").sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));
}

export async function upsertTodayFeed(item: Partial<TodayFeedItem>): Promise<TodayFeedItem> {
  if (isTauri()) return todayChanged(await invoke<TodayFeedItem>("upsert_today_feed", { item }));
  const rows = lsList<TodayFeedItem>("today_feed");
  const old = item.id ? rows.find((r) => r.id === item.id) : undefined;
  const now = new Date().toISOString();
  const source_url = (item.source_url ?? old?.source_url ?? "").trim();
  const source_post_id = (item.source_post_id ?? old?.source_post_id ?? "").trim() || parseXPostUrl(source_url)?.id || "";
  const status: TodayFeedStatus = item.status ?? old?.status ?? "active";
  const copied_at =
    item.copied_at !== undefined
      ? item.copied_at
      : status === "copied"
        ? old?.copied_at ?? now
        : old?.copied_at ?? null;
  const row: TodayFeedItem = {
    id: old?.id ?? item.id ?? "today-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7),
    source_url,
    source_post_id,
    source_author: (item.source_author ?? old?.source_author ?? "").trim(),
    source_handle: (item.source_handle ?? old?.source_handle ?? "").trim().replace(/^@/, ""),
    source_author_followers: item.source_author_followers !== undefined ? item.source_author_followers : old?.source_author_followers ?? null,
    source_excerpt: item.source_excerpt ?? old?.source_excerpt ?? "",
    source_posted_at: item.source_posted_at !== undefined ? item.source_posted_at : old?.source_posted_at ?? null,
    source_views: item.source_views !== undefined ? item.source_views : old?.source_views ?? null,
    source_likes: item.source_likes !== undefined ? item.source_likes : old?.source_likes ?? null,
    source_replies: item.source_replies !== undefined ? item.source_replies : old?.source_replies ?? null,
    source_reposts: item.source_reposts !== undefined ? item.source_reposts : old?.source_reposts ?? null,
    source_score: item.source_score !== undefined ? item.source_score : old?.source_score ?? null,
    pillar: (item.pillar ?? old?.pillar ?? "").trim(),
    structure_note: (item.structure_note ?? old?.structure_note ?? "").trim(),
    draft_body: item.draft_body ?? old?.draft_body ?? "",
    status,
    copied_at,
    created_at: old?.created_at ?? item.created_at ?? now,
    updated_at: now,
  };
  lsPut("today_feed", old ? rows.map((r) => (r.id === row.id ? row : r)) : [row, ...rows]);
  return todayChanged(row);
}

export async function setTodayFeedStatus(id: string, status: TodayFeedStatus): Promise<TodayFeedItem> {
  if (isTauri()) return todayChanged(await invoke<TodayFeedItem>("set_today_feed_status", { id, status }));
  const rows = lsList<TodayFeedItem>("today_feed");
  const old = rows.find((r) => r.id === id);
  if (!old) throw new Error("no today_feed item with id '" + id + "'");
  const now = new Date().toISOString();
  const next: TodayFeedItem = {
    ...old,
    status,
    copied_at: status === "copied" ? now : old.copied_at,
    updated_at: now,
  };
  lsPut("today_feed", rows.map((r) => (r.id === id ? next : r)));
  return todayChanged(next);
}

export async function deleteTodayFeed(id: string): Promise<void> {
  if (isTauri()) await invoke<void>("delete_today_feed", { id });
  else lsPut("today_feed", lsList<TodayFeedItem>("today_feed").filter((r) => r.id !== id));
  todayChanged(undefined);
}

export interface GrokViralPost {
  author: string;
  handle: string;
  author_followers: number | null;
  url: string;
  text: string;
  posted_at: string | null;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  pillar: string;
  why_trending: string;
}

export interface GrokViralDiscoverResult {
  posts: GrokViralPost[];
  citations: string[];
  model: string;
  x_posts_fetched: number | null;
}

export async function grokViralDiscover(input: {
  pillars: string[];
  watched_handles?: string[];
  queries?: string[];
  hours_back?: number;
  handle?: string | null;
}): Promise<GrokViralDiscoverResult> {
  if (isTauri()) return invoke<GrokViralDiscoverResult>("grok_viral_discover", { input });
  throw new Error(NATIVE_ONLY);
}

// ---------- Profile scan ("Scan my profile"). SQLite in the native app, localStorage in the browser preview. ----------

export const SCAN_CHANGED_EVENT = "perch:scan-changed";

function scanChanged<T>(value: T): T {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SCAN_CHANGED_EVENT));
  return value;
}

export interface ProfileScanState {
  horizon_at: string;
  cursor_at: string;
  last_scan_at: string;
  last_scan_id: string;
}

export interface ProfileScanRecord {
  id: string;
  started_at: string;
  finished_at: string;
  status: string;
  analyzed_count: number;
  summary: string;
  changes: unknown[];
  undo: Record<string, unknown>;
  undone_at: string | null;
}

const lsObj = <T,>(name: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(LS_PREFIX + name);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

export async function getProfileScanState(): Promise<ProfileScanState> {
  if (isTauri()) return invoke<ProfileScanState>("profile_scan_state");
  return lsObj<ProfileScanState>("profile_scan_state", { horizon_at: "", cursor_at: "", last_scan_at: "", last_scan_id: "" });
}

export async function saveProfileScanState(input: Partial<ProfileScanState>): Promise<ProfileScanState> {
  if (isTauri()) return scanChanged(await invoke<ProfileScanState>("profile_scan_save_state", { input }));
  const next = { ...(await getProfileScanState()), ...defined(input) };
  localStorage.setItem(LS_PREFIX + "profile_scan_state", JSON.stringify(next));
  return scanChanged(next);
}

export async function listAnalyzedScanPosts(): Promise<string[]> {
  if (isTauri()) return invoke<string[]>("profile_scan_analyzed");
  return lsList<{ post_key: string }>("profile_scan_posts").map((p) => p.post_key);
}

export async function markScanPostsAnalyzed(posts: { post_key: string; published_at: string }[], scanId: string): Promise<void> {
  if (isTauri()) {
    await invoke("profile_scan_mark", { posts, scanId });
  } else {
    const rows = lsList<{ post_key: string; published_at: string; scan_id: string; analyzed_at: string }>("profile_scan_posts");
    for (const p of posts) if (!rows.some((r) => r.post_key === p.post_key)) rows.push({ ...p, scan_id: scanId, analyzed_at: new Date().toISOString() });
    lsPut("profile_scan_posts", rows);
  }
  scanChanged(undefined);
}

export async function unmarkScanPosts(scanId: string): Promise<void> {
  if (isTauri()) await invoke("profile_scan_unmark", { scanId });
  else lsPut("profile_scan_posts", lsList<{ scan_id: string }>("profile_scan_posts").filter((r) => r.scan_id !== scanId));
  scanChanged(undefined);
}

export async function listProfileScans(limit = 20): Promise<ProfileScanRecord[]> {
  if (isTauri()) return invoke<ProfileScanRecord[]>("profile_scan_list", { limit });
  return lsList<ProfileScanRecord>("profile_scans").sort((a, b) => b.finished_at.localeCompare(a.finished_at)).slice(0, limit);
}

export async function saveProfileScan(scan: Partial<ProfileScanRecord> & { id: string }): Promise<ProfileScanRecord> {
  if (isTauri()) return scanChanged(await invoke<ProfileScanRecord>("profile_scan_save", { scan }));
  const rows = lsList<ProfileScanRecord>("profile_scans");
  const old = rows.find((r) => r.id === scan.id);
  const now = new Date().toISOString();
  const next: ProfileScanRecord = { started_at: now, finished_at: now, status: "done", analyzed_count: 0, summary: "", changes: [], undo: {}, undone_at: null, ...old, ...defined(scan) };
  lsPut("profile_scans", [...rows.filter((r) => r.id !== scan.id), next]);
  return scanChanged(next);
}

/** Puts a rule back exactly as a scan found it. Used by Undo. */
export async function restoreLearningRuleSnapshot(rule: LearningRule): Promise<void> {
  if (isTauri()) await invoke("restore_learning_rule_snapshot", { rule });
  else saveRule(rule);
  memoryChanged(undefined);
}

/** The owner's own original and quote posts since a date, read week by week through X Search. */
export async function grokProfilePosts(handle: string, since: string): Promise<GrokMetricsResult> {
  if (isTauri()) return invoke<GrokMetricsResult>("grok_profile_posts", { handle, since });
  throw new Error(NATIVE_ONLY);
}
