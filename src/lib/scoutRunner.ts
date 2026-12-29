import { useSyncExternalStore } from "react";
import { activePlan, planPillars } from "./plans";
import { grokScoutX, listRows, notify, upsertRow, type GrokScoutResult } from "./storage";
import { AUTO_REFRESH_MS, alertKey, alertMessage, climbingAlerts, planScoutImport, queryKeywords, watchedHandles } from "./scoutView";
import type { GrowthPlan, ScoutItem } from "./types";

/**
 * Runs Live Grok X Scout for the whole app, so auto-refresh and its notifications keep
 * working on every tab. Each run uses the owner's xAI key, so auto-refresh starts off.
 */
export interface ScoutRunState {
  busy: boolean;
  /** Saved query being searched, or null for a full run. */
  query: string | null;
  error: string | null;
  message: string | null;
  result: GrokScoutResult | null;
  auto: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
}

const KEY_AUTO = "perch:setting:scoutAuto";
const KEY_LAST = "perch:setting:scoutLastRun";
const KEY_HOURS = "perch:setting:scoutHours";
const KEY_ALERTED = "perch:scout-alerted";
const TICK_MS = 5000;
const FIRST_RUN_DELAY_MS = 5000;

export const DEFAULT_HOURS = 24;

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable */
  }
}

/** 15 minutes after the last run, but never in the past, so waking from sleep runs once. */
export function nextRunTime(lastRunAt: number | null, now: number): number {
  return Math.max((lastRunAt ?? 0) + AUTO_REFRESH_MS, now + FIRST_RUN_DELAY_MS);
}

let state: ScoutRunState = { busy: false, query: null, error: null, message: null, result: null, auto: false, lastRunAt: null, nextRunAt: null };
const listeners = new Set<() => void>();

function setState(patch: Partial<ScoutRunState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function getScoutRun(): ScoutRunState {
  return state;
}

export function useScoutRun(): ScoutRunState {
  return useSyncExternalStore(subscribe, getScoutRun, getScoutRun);
}

export async function runScout(opts: { query?: string; lane?: string | null; auto?: boolean } = {}): Promise<void> {
  if (state.busy) return;
  setState({ busy: true, query: opts.query ?? null, error: null, message: null });
  try {
    const [plans, before] = await Promise.all([listRows<GrowthPlan>("growth_plans"), listRows<ScoutItem>("scout_items")]);
    const plan = activePlan(plans);
    const pillars = planPillars(plan);
    const queries = before.filter((r) => r.source === "query").map((r) => r.body);
    const watched = watchedHandles(before);
    const result = await grokScoutX(
      opts.query
        ? { pillars: [], queries: [opts.query], hours_back: load(KEY_HOURS, DEFAULT_HOURS), handle: plan?.handle || null }
        : {
            pillars: pillars.map((p) => p.name),
            queries: [...queries, ...watched.slice(0, 20).map((h) => "from:" + h.slice(1))],
            hours_back: load(KEY_HOURS, DEFAULT_HOURS),
            handle: plan?.handle || null,
          },
    );
    const now = Date.now();
    // Read again: the search can take minutes and rows may have changed meanwhile.
    const change = planScoutImport(await listRows<ScoutItem>("scout_items"), result.posts, now, opts.lane ?? null);
    for (const row of change.updates) await upsertRow<ScoutItem>("scout_items", { ...row });
    for (const row of change.inserts) await upsertRow<ScoutItem>("scout_items", { ...row });

    const added = change.inserts.length;
    const updated = change.updates.length;
    const message = added || updated ? "Added " + added + " post" + (added === 1 ? "" : "s") + (updated ? " and refreshed views on " + updated : "") + "." : "No new posts this time.";
    setState({ result, message });

    // Someone looking at Notegami sees the results already.
    if (opts.auto || !document.hasFocus()) {
      const alerted = new Set(load<string[]>(KEY_ALERTED, []));
      const rows = (await listRows<ScoutItem>("scout_items")).filter((r) => r.source === "train");
      const hot = climbingAlerts(rows, { pillars, keywords: queryKeywords(queries), watched: new Set(watched), now }, alerted);
      const text = alertMessage(hot, now);
      if (text) {
        store(KEY_ALERTED, [...alerted, ...hot.map((h) => alertKey(h.item))].slice(-300));
        await notify(text.title, text.body);
      }
    }
  } catch (e) {
    setState({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    const now = Date.now();
    // Searching one saved query does not count as a full refresh.
    if (opts.query) setState({ busy: false, query: null });
    else {
      store(KEY_LAST, now);
      setState({ busy: false, query: null, lastRunAt: now, nextRunAt: state.auto ? nextRunTime(now, now) : null });
    }
  }
}

export function setScoutAuto(auto: boolean) {
  store(KEY_AUTO, auto);
  setState({ auto, nextRunAt: auto ? nextRunTime(state.lastRunAt, Date.now()) : null });
}

/** Call once from the app shell. Returns a stop function. */
export function startScoutAutoRefresh(): () => void {
  const auto = load(KEY_AUTO, false);
  const lastRunAt = load<number | null>(KEY_LAST, null);
  setState({ auto, lastRunAt, nextRunAt: auto ? nextRunTime(lastRunAt, Date.now()) : null });
  const timer = setInterval(() => {
    if (state.auto && !state.busy && state.nextRunAt !== null && Date.now() >= state.nextRunAt) void runScout({ auto: true });
  }, TICK_MS);
  return () => clearInterval(timer);
}
