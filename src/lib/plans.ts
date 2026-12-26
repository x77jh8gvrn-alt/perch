/**
 * Growth plan model, bundle import/export (schema "perch.plan.v1"), and pace math.
 * Mirrors the Rust validator in src-tauri/src/plans.rs so the browser preview behaves the same.
 */
import { deleteRow, isTauri, listRows, upsertRow } from "./storage";
import type { GrowthPlan, PlanMilestone, ScoutItem, VoiceSample } from "./types";

export const BUNDLE_SCHEMA = "perch.plan.v1";

export interface Pillar {
  name: string;
  description: string;
}

export interface PlanHook {
  pillar: string;
  text: string;
  title?: string;
}

export interface BundleMilestone {
  phase: string;
  week_number: number;
  title: string;
  description: string;
  target_followers: number | null;
  done: boolean;
  sort_order: number;
}

export interface PlanBundle {
  schema: typeof BUNDLE_SCHEMA;
  app?: string;
  plan: {
    name: string;
    handle: string;
    start_date: string;
    target_days: number;
    start_followers: number;
    target_followers: number;
    daily_post_target: number;
    daily_reply_cap: number;
    backstory: string;
    pillars: Pillar[];
    bios: string[];
    pinned_posts: string[];
    hooks: PlanHook[];
  };
  milestones: BundleMilestone[];
  voice_samples: string[];
  scout_queries: { body: string; lane: string | null }[];
}

const SECRET_KEY_MARKERS = ["api_key", "apikey", "secret", "token", "password", "authorization", "credential"];

function rejectSecrets(v: unknown, path: string): void {
  if (Array.isArray(v)) {
    v.forEach((c, i) => rejectSecrets(c, `${path}[${i}]`));
  } else if (v && typeof v === "object") {
    for (const [k, c] of Object.entries(v as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (SECRET_KEY_MARKERS.some((m) => lower.includes(m))) {
        throw new Error(`plan bundle must not contain secrets (found '${k}' at ${path})`);
      }
      rejectSecrets(c, `${path}.${k}`);
    }
  }
}

type Obj = Record<string, unknown>;

function str(o: Obj, key: string, fallback = ""): string {
  const v = o[key];
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return fallback;
}

function int(o: Obj, key: string, fallback: number): number {
  const v = o[key];
  if (typeof v === "number" && Number.isFinite(v)) return Math.round(v);
  if (typeof v === "string") {
    const n = Number(v.trim().replace(/,/g, ""));
    if (Number.isFinite(n)) return Math.round(n);
  }
  return fallback;
}

export function isIsoDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function defaultPhase(week: number): string {
  if (week <= 4) return "Days 1-30";
  if (week <= 8) return "Days 31-60";
  return "Days 61-90";
}

function normPillars(v: unknown): Pillar[] {
  if (!Array.isArray(v)) return [];
  const out: Pillar[] = [];
  for (const p of v) {
    if (typeof p === "string" && p.trim()) out.push({ name: p.trim(), description: "" });
    else if (p && typeof p === "object") {
      const name = str(p as Obj, "name").trim();
      if (name) out.push({ name, description: str(p as Obj, "description") });
    }
  }
  return out;
}

function normHooks(v: unknown): PlanHook[] {
  if (!Array.isArray(v)) return [];
  const out: PlanHook[] = [];
  for (const h of v) {
    if (typeof h === "string" && h.trim()) out.push({ pillar: "", text: h.trim() });
    else if (h && typeof h === "object") {
      const o = h as Obj;
      const text = (str(o, "text") || str(o, "hook")).trim();
      if (!text) continue;
      const hook: PlanHook = { pillar: str(o, "pillar"), text };
      const title = str(o, "title");
      if (title) hook.title = title;
      out.push(hook);
    }
  }
  return out;
}

function normStrings(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const s of v) {
    if (typeof s === "string" && s.trim()) out.push(s.trim());
    else if (s && typeof s === "object") {
      const t = str(s as Obj, "text").trim();
      if (t) out.push(t);
    }
  }
  return out;
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Validates and normalizes a bundle given as a JSON string or object. Throws with a readable message. */
export function validatePlanBundle(input: unknown): PlanBundle {
  let root: unknown = input;
  if (typeof input === "string") {
    try {
      root = JSON.parse(input);
    } catch (e) {
      throw new Error("invalid JSON: " + (e instanceof Error ? e.message : String(e)));
    }
  }
  if (!root || typeof root !== "object" || Array.isArray(root)) throw new Error("plan bundle must be a JSON object");
  const r = root as Obj;
  rejectSecrets(r, "$");
  if (typeof r.schema === "string" && r.schema !== BUNDLE_SCHEMA) {
    throw new Error(`unsupported plan schema '${r.schema}' (expected ${BUNDLE_SCHEMA})`);
  }
  let p: Obj;
  if (r.plan !== undefined) {
    if (!r.plan || typeof r.plan !== "object" || Array.isArray(r.plan)) throw new Error("'plan' must be an object");
    p = r.plan as Obj;
  } else p = r;

  const handle = str(p, "handle").trim().replace(/^@+/, "");
  const startDate = str(p, "start_date");
  if (startDate && !isIsoDay(startDate)) throw new Error(`start_date must be YYYY-MM-DD (got '${startDate}')`);
  const targetDays = int(p, "target_days", 90);
  if (targetDays < 1 || targetDays > 3650) throw new Error("target_days must be between 1 and 3650");
  const startFollowers = int(p, "start_followers", 0);
  const targetFollowers = int(p, "target_followers", 0);
  if (startFollowers < 0 || targetFollowers <= 0) {
    throw new Error("target_followers must be greater than 0 and start_followers cannot be negative");
  }
  const rawName = str(p, "name");
  const name = rawName.trim() ? rawName : handle ? `@${handle} → ${targetFollowers} followers` : "Growth plan";

  const milestones: BundleMilestone[] = [];
  if (r.milestones !== undefined) {
    if (!Array.isArray(r.milestones)) throw new Error("'milestones' must be an array");
    r.milestones.forEach((m, i) => {
      if (!m || typeof m !== "object") throw new Error(`milestones[${i}] must be an object`);
      const o = m as Obj;
      const title = str(o, "title").trim();
      if (!title) throw new Error(`milestones[${i}].title is required`);
      const week = Math.max(1, int(o, "week_number", i + 1));
      const phase = str(o, "phase").trim() || defaultPhase(week);
      const tf = o.target_followers === null || o.target_followers === undefined ? null : int(o, "target_followers", 0);
      milestones.push({
        phase,
        week_number: week,
        title,
        description: str(o, "description"),
        target_followers: tf,
        done: o.done === true || int(o, "done", 0) === 1,
        sort_order: int(o, "sort_order", i + 1),
      });
    });
  }

  const scoutQueries: { body: string; lane: string | null }[] = [];
  if (Array.isArray(r.scout_queries)) {
    for (const q of r.scout_queries) {
      if (typeof q === "string" && q.trim()) scoutQueries.push({ body: q.trim(), lane: null });
      else if (q && typeof q === "object") {
        const o = q as Obj;
        const body = (str(o, "body") || str(o, "query")).trim();
        if (body) scoutQueries.push({ body, lane: str(o, "lane") || null });
      }
    }
  }

  return {
    schema: BUNDLE_SCHEMA,
    app: "perch",
    plan: {
      name,
      handle,
      start_date: startDate || localToday(),
      target_days: targetDays,
      start_followers: startFollowers,
      target_followers: targetFollowers,
      daily_post_target: Math.min(50, Math.max(1, int(p, "daily_post_target", 2))),
      daily_reply_cap: Math.min(1000, Math.max(1, int(p, "daily_reply_cap", 80))),
      backstory: str(p, "backstory"),
      pillars: normPillars(p.pillars),
      bios: normStrings(p.bios),
      pinned_posts: normStrings(p.pinned_posts),
      hooks: normHooks(p.hooks),
    },
    milestones,
    voice_samples: normStrings(r.voice_samples),
    scout_queries: scoutQueries,
  };
}

// ---------- Row <-> model helpers ----------

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function planPillars(plan: GrowthPlan | null | undefined): Pillar[] {
  return plan ? normPillars(parseJson<unknown>(plan.pillars_json, [])) : [];
}
export function planBios(plan: GrowthPlan | null | undefined): string[] {
  return plan ? normStrings(parseJson<unknown>(plan.bios_json, [])) : [];
}
export function planPinned(plan: GrowthPlan | null | undefined): string[] {
  return plan ? normStrings(parseJson<unknown>(plan.pinned_posts_json, [])) : [];
}
export function planHooks(plan: GrowthPlan | null | undefined): PlanHook[] {
  return plan ? normHooks(parseJson<unknown>(plan.hooks_json, [])) : [];
}

export function activePlan(plans: GrowthPlan[]): GrowthPlan | null {
  return plans.find((p) => Number(p.is_active) === 1) ?? null;
}

export function bundleToRow(b: PlanBundle): Record<string, unknown> {
  return {
    name: b.plan.name,
    handle: b.plan.handle,
    start_date: b.plan.start_date,
    target_days: b.plan.target_days,
    start_followers: b.plan.start_followers,
    target_followers: b.plan.target_followers,
    daily_post_target: b.plan.daily_post_target,
    daily_reply_cap: b.plan.daily_reply_cap,
    backstory: b.plan.backstory,
    pillars_json: JSON.stringify(b.plan.pillars),
    bios_json: JSON.stringify(b.plan.bios),
    pinned_posts_json: JSON.stringify(b.plan.pinned_posts),
    hooks_json: JSON.stringify(b.plan.hooks),
  };
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const api = await import("@tauri-apps/api/core");
  return api.invoke<T>(cmd, args);
}

export interface ImportResult {
  plan: GrowthPlan;
  milestones: number;
  voice_samples_added: number;
  scout_queries_added: number;
}

/** Imports a bundle as the new active plan (native: Rust transaction; browser: localStorage). */
export async function importPlanBundle(input: unknown): Promise<ImportResult> {
  const bundle = validatePlanBundle(input);
  if (isTauri()) return invoke<ImportResult>("import_plan_bundle", { bundle });

  const nowIso = new Date().toISOString();
  const plans = await listRows<GrowthPlan>("growth_plans");
  for (const p of plans) if (Number(p.is_active) === 1) await upsertRow("growth_plans", { id: p.id, is_active: 0 });
  const plan = await upsertRow<GrowthPlan>("growth_plans", { ...bundleToRow(bundle), is_active: 1, created_at: nowIso, updated_at: nowIso });
  for (const m of bundle.milestones) {
    await upsertRow("plan_milestones", { ...m, done: m.done ? 1 : 0, plan_id: plan.id });
  }
  const voice = (await listRows<VoiceSample>("voice_samples")).filter((v) => v.kind !== "style_inspiration");
  let voiceAdded = 0;
  for (const body of bundle.voice_samples) {
    if (voice.some((v) => v.body === body)) continue;
    await upsertRow("voice_samples", { profile_id: 1, body, is_top_post: 0 });
    voiceAdded++;
  }
  const scout = await listRows<ScoutItem>("scout_items");
  let queriesAdded = 0;
  for (const q of bundle.scout_queries) {
    if (scout.some((s) => s.source === "query" && s.body === q.body)) continue;
    await upsertRow("scout_items", { profile_id: 1, source: "query", body: q.body, lane: q.lane, saved_at: nowIso });
    queriesAdded++;
  }
  return { plan, milestones: bundle.milestones.length, voice_samples_added: voiceAdded, scout_queries_added: queriesAdded };
}

export async function exportPlanBundle(planId?: number): Promise<PlanBundle & { exported_at: string }> {
  if (isTauri()) return invoke("export_plan_bundle", { planId: planId ?? null });
  const plans = await listRows<GrowthPlan>("growth_plans");
  const plan = planId ? plans.find((p) => p.id === planId) : (activePlan(plans) ?? plans[plans.length - 1]);
  if (!plan) throw new Error("no growth plan to export");
  const milestones = (await listRows<PlanMilestone>("plan_milestones"))
    .filter((m) => m.plan_id === plan.id)
    .map((m) => ({
      phase: m.phase,
      week_number: m.week_number,
      title: m.title,
      description: m.description,
      target_followers: m.target_followers,
      done: Number(m.done) === 1,
      sort_order: m.sort_order,
    }));
  const queries = (await listRows<ScoutItem>("scout_items")).filter((q) => q.source === "query").map((q) => ({ body: q.body, lane: q.lane }));
  // A plan's samples import as the user's own voice, so other people's posts stay out of it.
  const voice = (await listRows<VoiceSample>("voice_samples")).filter((v) => v.kind !== "style_inspiration").map((v) => v.body);
  return {
    schema: BUNDLE_SCHEMA,
    app: "perch",
    exported_at: new Date().toISOString(),
    plan: {
      name: plan.name,
      handle: plan.handle,
      start_date: plan.start_date,
      target_days: plan.target_days,
      start_followers: plan.start_followers,
      target_followers: plan.target_followers,
      daily_post_target: plan.daily_post_target,
      daily_reply_cap: plan.daily_reply_cap,
      backstory: plan.backstory,
      pillars: planPillars(plan),
      bios: planBios(plan),
      pinned_posts: planPinned(plan),
      hooks: planHooks(plan),
    },
    milestones,
    voice_samples: voice,
    scout_queries: queries,
  };
}

export async function setActivePlan(id: number): Promise<void> {
  if (isTauri()) return invoke<void>("plan_set_active", { id });
  const plans = await listRows<GrowthPlan>("growth_plans");
  for (const p of plans) await upsertRow("growth_plans", { id: p.id, is_active: p.id === id ? 1 : 0 });
}

export async function deletePlan(id: number): Promise<void> {
  await deleteRow("growth_plans", id);
  if (!isTauri()) {
    const ms = await listRows<PlanMilestone>("plan_milestones");
    for (const m of ms) if (m.plan_id === id) await deleteRow("plan_milestones", m.id);
  }
}

// ---------- Pace math ----------

const DAY_MS = 86_400_000;

function dayStart(day: string): number {
  return new Date(day + "T00:00:00").getTime();
}

/** 1-based day of the plan (Day 1 on the start date), clamped to [1, target_days] once started; 0 before start. */
export function planDay(startDate: string, targetDays: number, now: number = Date.now()): number {
  const start = dayStart(startDate);
  if (Number.isNaN(start)) return 1;
  const today = new Date(now);
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const diff = Math.round((todayStart - start) / DAY_MS);
  if (diff < 0) return 0;
  return Math.min(targetDays, diff + 1);
}

export interface PaceResult {
  day: number;
  daysLeft: number;
  currentFollowers: number;
  gained: number;
  remaining: number;
  /** Net followers per day needed on average across the whole plan. */
  requiredDailyPace: number;
  /** Net followers per day needed from today to hit the target on time. */
  requiredPaceFromNow: number;
  /** Average net followers per day achieved so far. */
  actualDailyPace: number;
  /** Followers the linear target curve expects today. */
  expectedToday: number;
  onTrack: boolean;
  progressRatio: number;
}

export function planPace(
  plan: Pick<GrowthPlan, "start_date" | "target_days" | "start_followers" | "target_followers">,
  currentFollowers: number | null | undefined,
  now: number = Date.now(),
): PaceResult {
  const days = Math.max(1, plan.target_days);
  const day = planDay(plan.start_date, days, now);
  const current = currentFollowers ?? plan.start_followers;
  const totalNeeded = plan.target_followers - plan.start_followers;
  const gained = current - plan.start_followers;
  const remaining = Math.max(0, plan.target_followers - current);
  const elapsed = Math.max(1, day);
  const daysLeft = Math.max(0, days - day);
  const expectedToday = Math.round(plan.start_followers + (totalNeeded * Math.min(day, days)) / days);
  return {
    day,
    daysLeft,
    currentFollowers: current,
    gained,
    remaining,
    requiredDailyPace: totalNeeded / days,
    requiredPaceFromNow: daysLeft > 0 ? remaining / daysLeft : remaining,
    actualDailyPace: day > 0 ? gained / elapsed : 0,
    expectedToday,
    onTrack: current >= expectedToday,
    progressRatio: totalNeeded > 0 ? Math.max(0, Math.min(1, gained / totalNeeded)) : 1,
  };
}

/** Linear target curve from start to target across the plan, one point per day (day 0 = start). */
export function targetCurve(
  plan: Pick<GrowthPlan, "start_date" | "target_days" | "start_followers" | "target_followers">,
): { day: string; followers: number }[] {
  const start = dayStart(plan.start_date);
  const days = Math.max(1, plan.target_days);
  const out: { day: string; followers: number }[] = [];
  for (let i = 0; i <= days; i++) {
    const d = new Date(start + i * DAY_MS);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push({ day: key, followers: Math.round(plan.start_followers + ((plan.target_followers - plan.start_followers) * i) / days) });
  }
  return out;
}

/** Latest follower count from daily metrics, falling back to the plan's starting count. */
export function latestFollowers(daily: { day: string; followers: number | null }[], fallback: number): number {
  const rows = daily.filter((d) => d.followers !== null && d.followers !== undefined).sort((a, b) => a.day.localeCompare(b.day));
  return rows.length ? (rows[rows.length - 1].followers as number) : fallback;
}

export const BIO_LIMIT = 160;

/** X counts most characters as 1; good enough for a live bio counter. */
export function bioLength(text: string): number {
  return Array.from(text).length;
}
