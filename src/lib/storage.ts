import type { FeedItem, Provider, TableName } from "./types";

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

export async function exportBackup(): Promise<Record<string, unknown>> {
  if (isTauri()) return invoke<Record<string, unknown>>("db_export");
  const out: Record<string, unknown> = { app: "perch", exported_at: new Date().toISOString(), mode: "browser-preview" };
  for (const t of TABLES) out[t] = await listRows(t);
  return out;
}

export async function databasePath(): Promise<string> {
  if (isTauri()) return invoke<string>("db_path");
  return "Browser preview: localStorage";
}

export async function secretSet(provider: Provider, value: string): Promise<void> {
  if (isTauri()) return invoke<void>("secret_set", { provider, value });
  memorySecrets.set(provider, value);
}

export async function secretExists(provider: Provider): Promise<boolean> {
  if (isTauri()) return invoke<boolean>("secret_exists", { provider });
  return memorySecrets.has(provider);
}

export async function secretDelete(provider: Provider): Promise<void> {
  if (isTauri()) return invoke<void>("secret_delete", { provider });
  memorySecrets.delete(provider);
}

export async function fetchFeed(url: string): Promise<FeedItem[]> {
  if (isTauri()) return invoke<FeedItem[]>("fetch_feed", { url });
  throw new Error("RSS fetching runs in the native app, where the Rust core fetches feeds without browser CORS limits. Run pnpm tauri dev.");
}

export interface GenerateRequest {
  provider: Provider;
  model?: string | null;
  system: string;
  prompt: string;
  base_url?: string | null;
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

export function xSearchUrl(query: string): string {
  return "https://x.com/search?q=" + encodeURIComponent(query) + "&src=typed_query&f=live";
}

export function xComposerUrl(text: string): string {
  return "https://x.com/intent/post?text=" + encodeURIComponent(text);
}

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
