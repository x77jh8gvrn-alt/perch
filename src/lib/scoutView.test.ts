import { describe, expect, it } from "vitest";
import {
  AUTO_REFRESH_MS,
  alertKey,
  alertMessage,
  auditionCountdown,
  climbingAlerts,
  compactNumber,
  fitTone,
  itemVelocity,
  laneFit,
  matchPillar,
  planScoutImport,
  queryKeywords,
  radarPosts,
  refreshCountdown,
  velocityAt,
  velocityLabel,
  watchedHandles,
  type LaneFitContext,
} from "./scoutView";
import { nextRunTime } from "./scoutRunner";
import type { GrokScoutPost } from "./storage";
import type { ScoutItem } from "./types";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60000).toISOString();
const statusUrl = (min: number, handle = "someone") => "https://x.com/" + handle + "/status/" + (BigInt(NOW - min * 60000 - 1288834974657) << 22n).toString();

const PILLARS = [
  { name: "3-Continent Contrasts & Fatherhood", description: "Lived contrasts across Norway, Bangkok and Greece, plus raising two daughters." },
  { name: "Europe, Free Speech & Christian Civilization", description: "Commentary on European free speech and borders." },
  { name: "Outlier Builder & AI", description: "Frontend engineer and solo builder. Lessons from shipping." },
];

let nextId = 1;
function item(p: Partial<ScoutItem> = {}): ScoutItem {
  return { id: nextId++, profile_id: 1, source: "train", url: null, author: "@someone", body: "text", posted_at: ago(60), views: null, views_per_hour: null, lane: null, saved_at: ago(0), ...p };
}
const ctx = (p: Partial<LaneFitContext> = {}): LaneFitContext => ({ pillars: PILLARS, keywords: [], watched: new Set(), now: NOW, ...p });

describe("velocity", () => {
  it("averages views up to the moment they were counted", () => {
    expect(velocityAt(6000, ago(120), NOW)).toBe(3000);
    expect(velocityAt(null, ago(120), NOW)).toBeNull();
    expect(velocityAt(6000, null, NOW)).toBeNull();
  });
  it("does not inflate brand-new posts", () => {
    expect(velocityAt(100, ago(0), NOW)).toBe(400);
  });
  it("does not decay while the view count is stale", () => {
    expect(itemVelocity(item({ views: 6000, posted_at: ago(600), saved_at: ago(480) }))).toBe(3000);
    expect(itemVelocity(item({ views: null, views_per_hour: 50 }))).toBe(50);
  });
  it("formats compactly", () => {
    expect([950, 1250, 12400, 125000, 999_700, 2_500_000].map(compactNumber)).toEqual(["950", "1.3K", "12.4K", "125K", "1M", "2.5M"]);
    expect(velocityLabel(null)).toBe("Views unknown");
  });
});

describe("auditionCountdown", () => {
  it("counts down to the 2-hour mark", () => {
    expect(auditionCountdown(ago(48), NOW)).toEqual({ label: "1h 12m left", tone: "emerald", open: true });
    expect(auditionCountdown(ago(60), NOW).label).toBe("1h left");
    expect(auditionCountdown(ago(90), NOW)).toEqual({ label: "30m left", tone: "amber", open: true });
    expect(auditionCountdown(ago(120), NOW)).toEqual({ label: "Past 2h", tone: "slate", open: false });
    expect(auditionCountdown(null, NOW)).toEqual({ label: "Age unknown", tone: "slate", open: false });
  });
  it("never shows more than 2 hours for a slightly future time", () => {
    expect(auditionCountdown(ago(-3), NOW).label).toBe("2h left");
  });
});

describe("auto-refresh", () => {
  it("shows minutes and seconds", () => {
    expect(refreshCountdown(NOW + 872_000, NOW)).toBe("14:32");
    expect(refreshCountdown(NOW - 1000, NOW)).toBe("0:00");
    expect(refreshCountdown(null, NOW)).toBe("");
  });
  it("runs 15 minutes after the last run and catches up once after a long sleep", () => {
    expect(nextRunTime(NOW, NOW)).toBe(NOW + AUTO_REFRESH_MS);
    expect(nextRunTime(NOW - 10 * AUTO_REFRESH_MS, NOW)).toBe(NOW + 5000);
    expect(nextRunTime(null, NOW)).toBe(NOW + 5000);
  });
});

describe("lane fit", () => {
  it("prefers a named lane over keywords", () => {
    expect(matchPillar("European borders", "outlier builder & ai", PILLARS)).toMatchObject({ pillar: "Outlier Builder & AI", points: 45, byLane: true });
  });
  it("falls back to keywords, including word forms", () => {
    expect(matchPillar("New European speech law", null, PILLARS)?.pillar).toBe("Europe, Free Speech & Christian Civilization");
    expect(matchPillar("My daughters love Greece", "Unknown lane", PILLARS)?.pillar).toBe("3-Continent Contrasts & Fatherhood");
    expect(matchPillar("Pasta recipe", null, PILLARS)).toBeNull();
  });
  it("matches acronyms only in capitals", () => {
    expect(matchPillar("AI writes this", null, PILLARS)?.pillar).toBe("Outlier Builder & AI");
    expect(matchPillar("j'ai faim", null, PILLARS)).toBeNull();
  });
  it("extracts keywords from X queries without operators", () => {
    expect(queryKeywords(['("AI coding" OR Codex) min_faves:100 -from:bot lang:en']).sort()).toEqual(["ai coding", "codex"]);
  });
  it("scores 0 to 100 and explains itself", () => {
    const best = laneFit(item({ body: "Codex rate limits again", lane: PILLARS[2].name, views: 40000, posted_at: ago(60), author: "@Watched" }), ctx({ keywords: ["codex", "rate limits"], watched: new Set(["@watched"]) }));
    expect(best).toMatchObject({ score: 100, pillar: PILLARS[2].name, watched: true });
    expect(best.reason).toBe("Fits Outlier Builder & AI, from an account you watch, gaining 40K views/h, still in its first 2 hours.");
    const none = laneFit(item({ body: "Pasta recipe", posted_at: ago(3000) }), ctx());
    expect(none.score).toBe(0);
    expect(none.reason).toBe("No match with your pillars or saved searches.");
  });
  it("matches saved searches as whole words", () => {
    expect(laneFit(item({ body: "The dad joke" }), ctx({ keywords: ["dad"] })).reason).toContain("saved search for dad");
    expect(laneFit(item({ body: "dadaism" }), ctx({ keywords: ["dad"] })).reason).not.toContain("saved search");
  });
  it("maps scores to tones", () => {
    expect([80, 60, 30, 10].map(fitTone)).toEqual(["emerald", "cyan", "amber", "slate"]);
  });
});

describe("radarPosts", () => {
  const old = item({ body: "old", posted_at: ago(300), views: 900000, lane: PILLARS[0].name });
  const slowFit = item({ body: "fit", posted_at: ago(60), views: 200, lane: PILLARS[0].name });
  const fast = item({ body: "fast", posted_at: ago(90), views: 60000 });
  const expired = item({ body: "expired", posted_at: ago(60 * 50) });
  const undated = item({ body: "undated", posted_at: null, saved_at: ago(60 * 72) });
  const all = [old, slowFit, fast, expired, undated];
  const order = (sort: "fit" | "velocity" | "newest", showExpired = false) => radarPosts(all, ctx(), { sort, showExpired }).map((p) => p.item.body);

  it("puts posts in the 2-hour window first, then sorts", () => {
    expect(order("fit")).toEqual(["fit", "fast", "old"]);
    expect(order("velocity")).toEqual(["fast", "fit", "old"]);
    expect(order("newest")).toEqual(["fit", "fast", "old"]);
  });
  it("hides posts past 48 hours, dating unknown ones by when they were saved", () => {
    expect(order("newest", true)).toEqual(["fit", "fast", "old", "expired", "undated"]);
  });
});

describe("planScoutImport", () => {
  const grok = (p: Partial<GrokScoutPost>): GrokScoutPost => ({ author: "Some One", handle: "someone", url: statusUrl(30), summary: "s", posted_at: null, views: 5000, why_it_matters: "w", suggested_quote_angle: "q", suggested_original_angle: "o", lane: "", ...p });

  it("takes the publish time from the post id", () => {
    const { inserts } = planScoutImport([], [grok({ posted_at: ago(600) })], NOW, "My lane");
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ posted_at: ago(30), views_per_hour: 10000, author: "@someone", lane: "My lane", why: "w", quote_angle: "q", original_angle: "o" });
  });
  it("keeps an unknown time unknown instead of treating the post as new", () => {
    const { inserts } = planScoutImport([], [grok({ url: "", posted_at: "yesterday-ish" })], NOW);
    expect(inserts[0]).toMatchObject({ url: null, posted_at: null, views_per_hour: null });
  });
  it("refreshes views on known posts and skips duplicates", () => {
    const known = item({ url: statusUrl(60) + "?s=46", posted_at: ago(60), views: 100 });
    const plan = planScoutImport([known], [grok({ url: statusUrl(60), views: 9000 }), grok({ url: statusUrl(60), views: 1 })], NOW);
    expect(plan.inserts).toEqual([]);
    expect(plan.updates).toEqual([{ id: known.id, views: 9000, views_per_hour: 9000, posted_at: ago(60), saved_at: ago(0) }]);
  });
  it("does not erase a known view count", () => {
    const known = item({ url: statusUrl(60), views: 100 });
    expect(planScoutImport([known], [grok({ url: statusUrl(60), views: null })], NOW).updates).toEqual([]);
  });
});

describe("climbing alerts", () => {
  const lane = PILLARS[2].name;
  const hot = item({ author: "@builder", url: statusUrl(30, "builder"), posted_at: ago(30), views: 10000, lane });
  const watched = item({ author: "@Friend", posted_at: ago(60), views: 2500 });
  const slow = item({ posted_at: ago(60), views: 2500, lane });
  const late = item({ posted_at: ago(180), views: 900000, lane });
  const offLane = item({ posted_at: ago(60), views: 90000 });
  const c = ctx({ watched: new Set(["@friend"]) });

  it("alerts on watched accounts and strong lanes only, fastest first", () => {
    expect(climbingAlerts([slow, watched, late, offLane, hot], c, new Set()).map((p) => p.item.id)).toEqual([hot.id, watched.id]);
  });
  it("alerts once per post", () => {
    expect(climbingAlerts([hot], c, new Set([alertKey(hot)]))).toEqual([]);
  });
  it("sums up several posts in one notification", () => {
    const posts = climbingAlerts([hot, watched], c, new Set());
    expect(alertMessage(posts, NOW)).toEqual({
      title: "@builder is climbing: 20K views/h",
      body: "1h 30m left. Fits Outlier Builder & AI, gaining 20K views/h, still in its first 2 hours. Plus 1 more in Scout.",
    });
    expect(alertMessage([], NOW)).toBeNull();
  });
});

it("collects watched handles once each", () => {
  expect(watchedHandles([item({ source: "watchlist", author: "@A" }), item({ source: "watchlist", author: "a" }), item({ author: "@b" })])).toEqual(["@a"]);
});
