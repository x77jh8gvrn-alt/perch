import { fmtNum } from "../components/ui";
import { startJob } from "./jobs";
import { matchPost } from "./postMeta";
import { activePlan } from "./plans";
import { localDay } from "./spacing";
import { grokRefreshMetrics, listRows, rowsChanged, upsertRow } from "./storage";
import type { DailyMetric, GrowthPlan, Profile, PublishedPost } from "./types";

type Metrics = Pick<PublishedPost, "views" | "likes" | "replies" | "reposts" | "bookmarks">;

/**
 * Measure's "Sync with Grok", run through the app-level job store so it keeps going when the user leaves
 * Results. Reads and writes storage directly instead of component state.
 */
export async function runMeasureSync(): Promise<string> {
  const [plans, profiles] = await Promise.all([listRows<GrowthPlan>("growth_plans"), listRows<Profile>("profiles")]);
  const plan = activePlan(plans);
  const handle = plan?.handle || profiles[0]?.handle || "";
  if (!handle) throw new Error("Set your X handle in Studio or create a plan first.");
  const res = await grokRefreshMetrics(handle);

  /** Updates the posts already logged and adds the rest. Pillar, format and V2 links are never touched. */
  const rows = await listRows<PublishedPost>("published_posts");
  const taken = new Set<number>();
  let added = 0;
  for (const p of res.posts) {
    const t = p.published_at ? new Date(p.published_at) : null;
    const incoming = { ...p, x_post_id: p.url.match(/status\/(\d+)/)?.[1] ?? null, published_at: t && !Number.isNaN(t.getTime()) ? t.toISOString() : null };
    const metrics: Metrics = { views: p.views, likes: p.likes, replies: p.replies, reposts: p.reposts, bookmarks: p.bookmarks };
    const old = matchPost(rows, incoming, taken);
    if (old) {
      taken.add(old.id);
      const known = Object.fromEntries(Object.entries(metrics).filter(([, v]) => v !== null && v !== undefined));
      await upsertRow("published_posts", { id: old.id, ...known, ...(incoming.x_post_id && !old.x_post_id ? { x_post_id: incoming.x_post_id } : {}) });
    } else {
      const saved = await upsertRow<PublishedPost>("published_posts", { body: p.body, x_post_id: incoming.x_post_id, published_at: incoming.published_at ?? new Date().toISOString(), ...metrics, is_v2_candidate: 0 });
      rows.push(saved);
      added++;
    }
  }

  if (res.followers !== null) {
    const day = localDay();
    const daily = await listRows<DailyMetric>("daily_metrics");
    const row = daily.find((d) => d.day === day);
    if (row) await upsertRow("daily_metrics", { id: row.id, followers: res.followers });
    else await upsertRow("daily_metrics", { profile_id: 1, day, followers: res.followers, replies_sent: 0, originals_posted: 0 });
  }
  rowsChanged();
  return "Grok synced " + added + " new and " + taken.size + " existing posts" + (res.followers !== null ? ", followers " + fmtNum(res.followers) : "") + ". Numbers come from Live X Search, so double-check anything that looks off.";
}

export function startMeasureSync(): boolean {
  return startJob("measure-sync", async () => ({ notice: await runMeasureSync() }), { label: "Syncing with Grok…", blockedBy: ["profile-scan"] });
}
