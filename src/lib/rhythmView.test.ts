import { describe, expect, it } from "vitest";
import {
  addDays, atTime, dayEntries, dueDrafts, endPause, endedAuditions, expandSlots, gapLabel, nextClearSlot, nowIndex, openAuditions, postingStreak, presetSlots, queueDrafts,
  radarFromGrok, radarFromText, radarFromWhy, radarScore, rankRadar, reminderKey, spacingConflict, startPause, streakHint, unscheduledDrafts, weekStart, weekdayOf,
} from "./rhythmView";
import { localDay } from "./spacing";
import type { Draft, PostingSlot, PublishedPost, RadarItem } from "./types";

// Wednesday 16 December 2026, 12:00 local time.
const NOW = new Date(2026, 11, 16, 12, 0).getTime();
const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();
const iso = (day: number, h: number, m = 0) => new Date(at(day, h, m)).toISOString();

const slot = (weekday: number, time_hhmm: string, p: Partial<PostingSlot> = {}): PostingSlot => ({ id: weekday + "-" + time_hhmm, weekday, time_hhmm, label: "", pillar: "", enabled: 1, created_at: "", ...p });
const everyDay = [0, 1, 2, 3, 4, 5, 6].flatMap((d) => [slot(d, "09:00"), slot(d, "18:30")]);
const draft = (id: number, planned_at: string | null, p: Partial<Draft> = {}): Draft => ({
  id, profile_id: 1, idea_id: null, angle: null, body: "draft " + id, hook_options: null, preflight_score: null, preflight_flags: null, planned_at, status: "ready", visual_path: null, source_url: null,
  created_at: "2026-12-01", updated_at: "2026-12-01", ...p,
});
const post = (id: number, published_at: string): PublishedPost => ({ id, profile_id: 1, draft_id: null, x_post_id: null, body: "post " + id, published_at, views: null, likes: null, replies: null, reposts: null, bookmarks: null, is_v2_candidate: 0 });
const xUrl = (ms: number, handle = "a") => "https://x.com/" + handle + "/status/" + (BigInt(ms - 1288834974657) << 22n).toString();
const radar = (id: string, p: Partial<RadarItem> = {}): RadarItem => ({ id, kind: "high_leverage", author_handle: "@a", author_followers: 0, post_url: "", post_id: "", excerpt: "x", suggested_angle: "", status: "open", created_at: new Date(NOW).toISOString(), updated_at: "", ...p });

describe("slot expansion", () => {
  it("starts weeks on Monday and uses 0 for Monday", () => {
    expect(weekdayOf(new Date(2026, 11, 14))).toBe(0);
    expect(weekdayOf(new Date(2026, 11, 20))).toBe(6);
    expect(localDay(weekStart(NOW))).toBe("2026-12-14");
    expect(localDay(weekStart(at(20, 23, 59)))).toBe("2026-12-14");
    expect(localDay(weekStart(NOW, 1))).toBe("2026-12-21");
  });
  it("lays enabled slots over the week in time order", () => {
    const got = expandSlots([slot(6, "18:30"), slot(0, "09:00"), slot(2, "10:00", { enabled: 0 })], weekStart(NOW));
    expect(got.map((o) => o.at)).toEqual([at(14, 9), at(20, 18, 30)]);
    expect(expandSlots(everyDay, weekStart(NOW))).toHaveLength(14);
  });
  it("keeps wall-clock time across a clock change", () => {
    for (const day of [new Date(2026, 9, 25), new Date(2026, 2, 29)]) {
      expect(new Date(atTime(day, "18:30")).getHours()).toBe(18);
      expect(addDays(day, 1).getHours()).toBe(0);
    }
  });
  it("offers only presets that are missing", () => {
    expect(presetSlots([])).toHaveLength(14);
    expect(presetSlots(everyDay)).toHaveLength(0);
    expect(presetSlots([slot(0, "09:00")])).toHaveLength(13);
  });
});

describe("day timeline", () => {
  const data = {
    slots: everyDay,
    drafts: [draft(1, iso(16, 18, 30)), draft(2, iso(16, 14)), draft(3, iso(16, 9), { status: "published" }), draft(4, null), draft(5, iso(17, 9))],
    posts: [post(1, iso(16, 9, 12)), post(2, iso(15, 9))],
  };
  it("orders posts, drafts and slots by time, and fills the slot each belongs to", () => {
    const got = dayEntries(data, new Date(NOW), NOW);
    expect(got.map((e) => [e.key, e.past, e.slot?.time_hhmm ?? null])).toEqual([
      ["post-1", true, "09:00"],
      ["draft-2", false, null],
      ["draft-1", false, "18:30"],
    ]);
    expect(nowIndex(got, NOW)).toBe(1);
    expect(nowIndex(got, at(16, 23))).toBe(3);
  });
  it("shows empty slots, and leaves a slot open when a post was far from it", () => {
    const got = dayEntries({ slots: everyDay, drafts: [], posts: [post(1, iso(16, 11))] }, new Date(NOW), NOW);
    expect(got.map((e) => [e.kind, e.past])).toEqual([["slot", true], ["post", true], ["slot", false]]);
  });
  it("puts one post in one slot", () => {
    const got = dayEntries({ slots: [slot(2, "09:00")], drafts: [], posts: [post(1, iso(16, 9, 5)), post(2, iso(16, 9, 20))] }, new Date(NOW), NOW);
    expect(got.map((e) => e.slot?.time_hhmm ?? null)).toEqual(["09:00", null]);
  });
  it("sorts the tray and the queue", () => {
    const list = [draft(1, null, { status: "draft", updated_at: "2026-12-09" }), draft(2, null), draft(3, iso(18, 9)), draft(4, iso(17, 9)), draft(5, null, { status: "published" })];
    expect(unscheduledDrafts(list).map((d) => d.id)).toEqual([2, 1]);
    expect(queueDrafts(list, "all").map((d) => d.id)).toEqual([4, 3, 2, 1, 5]);
    expect(queueDrafts(list, "scheduled").map((d) => d.id)).toEqual([4, 3]);
    expect(queueDrafts(list, "ready").map((d) => d.id)).toEqual([4, 3, 2]);
    expect(queueDrafts(list, "published").map((d) => d.id)).toEqual([5]);
  });
});

describe("4-hour spacing", () => {
  const data = { slots: everyDay, drafts: [draft(1, iso(17, 9))], posts: [post(1, iso(16, 11))] };
  it("reports the closest scheduled or published post", () => {
    expect(spacingConflict(at(17, 11, 30), data)).toMatchObject({ kind: "scheduled", gapMs: 2.5 * 3600_000, text: "draft 1" });
    expect(spacingConflict(at(16, 13), data)).toMatchObject({ kind: "published", at: at(16, 11) });
    expect(spacingConflict(at(17, 9), data)?.gapMs).toBe(0);
  });
  it("allows exactly four hours, the draft being moved, and published drafts", () => {
    expect(spacingConflict(at(17, 13), data)).toBeNull();
    expect(spacingConflict(at(17, 12, 59), data)).not.toBeNull();
    expect(spacingConflict(at(17, 9), data, 1)).toBeNull();
    expect(spacingConflict(at(18, 9), { drafts: [draft(2, iso(18, 9), { status: "published" })], posts: [] })).toBeNull();
  });
  it("finds the next clear slot", () => {
    expect(nextClearSlot(data, NOW)?.at).toBe(at(16, 18, 30));
    expect(nextClearSlot(data, NOW, { from: at(17, 0) })?.at).toBe(at(17, 18, 30));
    expect(nextClearSlot(data, at(16, 18, 30))?.at).toBe(at(17, 18, 30));
    expect(nextClearSlot({ ...data, slots: [] }, NOW)).toBeNull();
    expect(nextClearSlot({ ...data, slots: [slot(3, "09:00")] }, NOW)?.at).toBe(at(24, 9));
  });
  it("words gaps", () => {
    expect([gapLabel(2.5 * 3600_000), gapLabel(-3600_000), gapLabel(45 * 60_000), gapLabel(5)]).toEqual(["2h 30m", "1h", "45m", "less than a minute"]);
  });
});

describe("posting streak", () => {
  const two = (day: number, base = day * 10) => [post(base, iso(day, 9)), post(base + 1, iso(day, 18))];
  const full = [...two(12), ...two(13), ...two(14), ...two(15)];
  const run = (posts: PublishedPost[], extra: Partial<Parameters<typeof postingStreak>[0]> = {}) => postingStreak({ posts, target: 2, now: NOW, ...extra });

  it("counts days that met the target and does not break on an unfinished today", () => {
    const s = run(full);
    expect([s.days, s.state, s.weekHits, s.weekGoal, s.weekOriginals, s.weekOriginalsGoal]).toEqual([4, "on-track", 2, 7, 4, 14]);
    expect(s.dots.map((d) => d.status)).toEqual(["hit", "hit", "today", "upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(streakHint(s)).toBe("2 more originals today to grow your streak.");
  });
  it("grows once today's target is met", () => {
    const s = run([...full, post(1, iso(16, 7)), post(2, iso(16, 11))]);
    expect([s.days, s.state]).toEqual([5, "grown"]);
  });
  it("breaks on a day below target", () => {
    const s = run([...two(13), post(1, iso(14, 9)), ...two(15)]);
    expect(s.days).toBe(1);
    expect(s.dots[0].status).toBe("missed");
  });
  it("is at risk in the evening, or when spacing leaves no room today", () => {
    expect(run(full, { now: at(16, 18) }).state).toBe("at-risk");
    expect(run([...full, post(1, iso(16, 14))], { target: 4, now: at(16, 14, 30) }).state).toBe("on-track"); // no streak at a target of 4
    const four = [15].flatMap((d) => [1, 6, 11, 16].map((h, i) => post(d * 10 + i, iso(d, h))));
    expect(run([...four, post(1, iso(16, 14))], { target: 4, now: at(16, 14, 30) }).state).toBe("at-risk");
    expect(run([], { now: at(16, 20) }).state).toBe("on-track");
  });
  it("skips paused days without losing the streak", () => {
    const pauses = [{ start: "2026-12-14", end: "2026-12-15" }];
    const s = run([...two(12), ...two(13)], { pauses });
    expect([s.days, s.weekGoal, s.state]).toEqual([2, 5, "on-track"]);
    expect(run([...two(12), ...two(13)]).days).toBe(0);
    const paused = run(full, { pauses: startPause([], "2026-12-16", 2) });
    expect([paused.days, paused.state, paused.pausedUntil]).toEqual([4, "paused", "2026-12-29"]);
  });
  it("still counts a paused day that met the target", () => {
    expect(run(full, { pauses: [{ start: "2026-12-14", end: "2026-12-14" }] }).days).toBe(4);
  });
  it("leaves days before the plan out of the weekly goal", () => {
    const s = run([], { planStart: "2026-12-16" });
    expect(s.dots.slice(0, 3).map((d) => d.status)).toEqual(["off", "off", "today"]);
    expect([s.weekGoal, s.weekOriginalsGoal]).toEqual([5, 10]);
  });
  it("starts, limits and ends pauses", () => {
    expect(startPause([], "2026-12-16", 1)).toEqual([{ start: "2026-12-16", end: "2026-12-22" }]);
    expect(startPause([], "2026-12-16", 9)[0].end).toBe("2027-01-12");
    const old = { start: "2026-11-01", end: "2026-11-07" };
    expect(endPause([old, { start: "2026-12-10", end: "2026-12-20" }], "2026-12-16")).toEqual([old, { start: "2026-12-10", end: "2026-12-15" }]);
    expect(endPause(startPause([old], "2026-12-16", 4), "2026-12-16")).toEqual([old]);
  });
});

describe("reminders", () => {
  it("is due from the slot time for an hour, and again after a move", () => {
    const d = draft(1, iso(16, 12));
    expect(dueDrafts([d], NOW - 1)).toEqual([]);
    expect(dueDrafts([d], NOW)).toEqual([d]);
    expect(dueDrafts([d], at(16, 13))).toEqual([]);
    expect(dueDrafts([{ ...d, status: "published" }, draft(2, null)], NOW)).toEqual([]);
    expect(reminderKey(d)).not.toBe(reminderKey({ ...d, planned_at: iso(16, 14) }));
  });
  it("tracks open and just-closed audition windows", () => {
    const posts = [post(1, iso(16, 9, 55)), post(2, iso(16, 10, 30)), post(3, iso(16, 11, 30)), post(4, iso(15, 9))];
    expect(openAuditions(posts, NOW).map((p) => p.id)).toEqual([3, 2]);
    expect(endedAuditions(posts, NOW).map((p) => p.id)).toEqual([1]);
  });
});

describe("reply radar", () => {
  it("ranks by author size and freshness", () => {
    const fresh = NOW - 20 * 60_000;
    const items = [
      radar("small-fresh", { author_followers: 500, post_url: xUrl(fresh) }),
      radar("big-fresh", { author_followers: 600_000, post_url: xUrl(fresh) }),
      radar("big-old", { author_followers: 600_000, post_url: xUrl(NOW - 40 * 3600_000) }),
      radar("done", { author_followers: 9e6, status: "resolved" }),
      radar("other", { kind: "audition_reply" }),
    ];
    expect(rankRadar(items, { kind: "high_leverage", status: "open" }, NOW).map((i) => i.id)).toEqual(["big-fresh", "small-fresh", "big-old"]);
    expect(radarScore(radar("max", { author_followers: 5e7 }), NOW)).toBe(100);
    expect(radarScore(radar("old", { created_at: "2020-01-01" }), NOW)).toBe(0);
  });
  it("keeps usable Grok results and larger accounts only", () => {
    const item = (handle: string, followers: number | null, ms = NOW) => ({ handle, followers, url: xUrl(ms, handle), text: "hi", posted_at: null, suggested_angle: "" });
    const rows = [item("big", 90_000), item("big", 90_000), item("tiny", 100, NOW - 1000), item("unknown", null, NOW - 2000), { ...item("bad", 1e6), url: "https://x.com/bad" }];
    expect(radarFromGrok("high_leverage", rows, 3000).map((r) => r.author_handle)).toEqual(["@big", "@unknown"]);
    expect(radarFromGrok("audition_reply", rows, 3000).map((r) => r.author_handle)).toEqual(["@big", "@tiny", "@unknown"]);
    expect(radarFromGrok("high_leverage", rows, 3000)[1].author_followers).toBeUndefined();
  });
  it("reads links and handles from typed text", () => {
    expect(radarFromText("https://x.com/levelsio/status/123 ship it", "high_leverage")).toEqual({ kind: "high_leverage", author_handle: "@levelsio", post_url: "https://x.com/levelsio/status/123", post_id: "123", excerpt: "ship it" });
    expect(radarFromText("https://x.com/levelsio/status/123", "high_leverage")?.excerpt).toBe("Post by @levelsio");
    expect(radarFromText("Reply to @someone: Why?", "why_queue")).toMatchObject({ author_handle: "@someone", post_url: "" });
    expect(radarFromText("mail me@example.com", "why_queue")?.author_handle).toBe("");
    expect(radarFromText("  ", "why_queue")).toBeNull();
  });
  it("converts old Why? items with a stable id", () => {
    expect(radarFromWhy({ id: "1766000000000", text: "Why?", done: true })).toMatchObject({ id: "why-1766000000000", kind: "why_queue", status: "resolved", created_at: new Date(1766000000000).toISOString() });
    expect(radarFromWhy({ id: "abc", text: "Why?", done: false })?.created_at).toBeUndefined();
    expect(radarFromWhy({ id: "1", text: " ", done: false })).toBeNull();
  });
});
