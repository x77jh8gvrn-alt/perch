import { useSyncExternalStore } from "react";
import { activePlan, latestFollowers, planPillars } from "./plans";
import { openAuditions, radarFromGrok, radarFromWhy, type WhyReply } from "./rhythmView";
import { ideaFromRadar } from "./ideas";
import { grokEngageRadar, listReplyRadar, listRows, updateReplyRadarStatus, upsertIdea, upsertReplyRadar } from "./storage";
import type { DailyMetric, GrowthPlan, Profile, PublishedPost, RadarItem } from "./types";

const WHY_KEY = "perch:why-replies";
/** The untouched original, kept after the move. */
const WHY_BACKUP_KEY = "perch:why-replies:moved-to-sqlite";

let moving: Promise<number> | null = null;

/**
 * Moves the old localStorage "Why?" queue into SQLite once. Items already moved are skipped, so a
 * run that was cut short finishes on the next launch. Returns how many items were moved.
 */
export function migrateWhyQueue(): Promise<number> {
  moving ??= moveWhyQueue().finally(() => {
    moving = null;
  });
  return moving;
}

async function moveWhyQueue(): Promise<number> {
  const raw = localStorage.getItem(WHY_KEY);
  if (raw === null) return 0;
  let old: WhyReply[] = [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) old = parsed as WhyReply[];
  } catch {
    /* unreadable: the raw text is still kept in the backup key */
  }
  const known = new Set((await listReplyRadar()).map((r) => r.id));
  let moved = 0;
  for (const w of old) {
    const item = radarFromWhy(w);
    if (!item || known.has(item.id as string)) continue;
    await upsertReplyRadar(item);
    moved++;
  }
  localStorage.setItem(WHY_BACKUP_KEY, raw);
  localStorage.removeItem(WHY_KEY);
  return moved;
}

/** Saves the item in the Idea Bank and marks it converted. */
export async function convertRadarToIdea(item: RadarItem): Promise<void> {
  await upsertIdea(ideaFromRadar(item));
  await updateReplyRadarStatus(item.id, "converted");
}

// ---------- Grok pulls ----------

type PullKind = "audition_reply" | "high_leverage";

export interface PullState {
  busy: PullKind | null;
  error: string | null;
  message: string | null;
}

/** Kept outside the component, so a search that takes minutes survives switching tabs. */
let state: PullState = { busy: null, error: null, message: null };
const listeners = new Set<() => void>();

function setState(next: PullState) {
  state = next;
  listeners.forEach((l) => l());
}

export function usePullState(): PullState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Pulls radar items through Grok Live X Search. Only runs when the owner clicks, because it uses their xAI key. */
export async function pullRadar(kind: PullKind): Promise<void> {
  if (state.busy) return;
  setState({ busy: kind, error: null, message: null });
  try {
    const [plans, profiles, posts, daily, before] = await Promise.all([
      listRows<GrowthPlan>("growth_plans"),
      listRows<Profile>("profiles"),
      listRows<PublishedPost>("published_posts"),
      listRows<DailyMetric>("daily_metrics"),
      listReplyRadar(),
    ]);
    const plan = activePlan(plans);
    const followers = plan ? latestFollowers(daily, plan.start_followers) : null;
    const open = openAuditions(posts, Date.now());
    if (kind === "audition_reply" && open.length === 0) throw new Error("No post is in its 2-hour audition window right now.");
    const result = await grokEngageRadar({
      kind,
      handle: plan?.handle || profiles[0]?.handle || "",
      pillars: planPillars(plan).map((p) => p.name),
      posts: open.map((p) => (p.x_post_id ? "Post id " + p.x_post_id + ": " : "") + p.body),
      hours_back: kind === "audition_reply" ? 3 : 6,
      followers,
    });
    const rows = radarFromGrok(kind, result.items, followers);
    const known = new Set(before.filter((r) => r.kind === kind).map((r) => r.post_id));
    for (const row of rows) await upsertReplyRadar(row);
    const added = rows.filter((r) => !known.has(r.post_id as string)).length;
    setState({ busy: null, error: null, message: added ? "Added " + added + (added === 1 ? " item." : " items.") : "Nothing new this time." });
  } catch (e) {
    setState({ busy: null, error: e instanceof Error ? e.message : String(e), message: null });
  }
}
