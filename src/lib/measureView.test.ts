import { describe, expect, it } from "vitest";
import { bestTimes, byFormat, byHour, byPillar, byWeekday, compareV2, computeKpis, currentFocus, defaultReviewWeek, engagement, inRange, rangeFor, sampleNote, slotState, takeaways, topPosts, v2Label, v2Links, weekReview } from "./measureView";
import { draftFormat, findParent, matchPost, resolvePosts } from "./postMeta";
import { postFromDraft } from "./publish";
import { openV2, rewriteSeed, splitFor, splitSeed, v2Draft } from "./repurpose";
import { draftFromIdea, ideaFromPost } from "./ideas";
import { buildReviewMarkdown } from "./review";
import { defaultDoc, docFromPost } from "./visualsModel";
import type { BatchReview, Draft, GrowthPlan, Idea, PostingSlot, PublishedPost } from "./types";

// Saturday 26 December 2026, 15:00 local.
const NOW = new Date(2026, 11, 26, 15, 0).getTime();
const at = (day: number, h = 9, m = 0, month = 11) => new Date(2026, month, day, h, m).toISOString();
let id = 0;
const post = (day: number, views: number | null, more: Partial<PublishedPost> = {}, h = 9, m = 0): PublishedPost => ({
  id: ++id, profile_id: 1, draft_id: null, x_post_id: null, body: "post " + id, published_at: at(day, h, m), views, likes: null, replies: null, reposts: null, bookmarks: null, is_v2_candidate: 0, pillar: "", format: "", parent_post_id: null, ...more,
});
const draft = (more: Partial<Draft> = {}): Draft => ({
  id: 1, profile_id: 1, idea_id: null, angle: null, body: "text", hook_options: null, preflight_score: null, preflight_flags: null, planned_at: null, status: "draft", visual_path: null, source_url: null, created_at: "x", updated_at: "x", ...more,
});
const plan = (more: Partial<GrowthPlan> = {}): GrowthPlan => ({
  id: 1, name: "100k", handle: "me", start_date: "2026-12-22", target_days: 90, start_followers: 1000, target_followers: 10000, daily_post_target: 2, daily_reply_cap: 80, backstory: "",
  pillars_json: JSON.stringify([{ name: "Build", description: "" }, { name: "Europe", description: "" }, { name: "Dad", description: "Kids" }]),
  bios_json: "[]", pinned_posts_json: "[]", hooks_json: "[]", is_active: 1, created_at: "x", updated_at: "x", ...more,
});
const slot = (weekday: number, time_hhmm: string, enabled = 1): PostingSlot => ({ id: weekday + time_hhmm, weekday, time_hhmm, label: "", pillar: "", enabled, created_at: "x" });

describe("date ranges", () => {
  it("counts whole local days including today, with an equal period before", () => {
    const r = rangeFor("7d", NOW);
    expect(new Date(r.start)).toEqual(new Date(2026, 11, 20));
    expect(new Date(r.prevStart)).toEqual(new Date(2026, 11, 13));
    expect(inRange([post(20, 1, {}, 0), post(19, 1, {}, 23, 59), post(26, 1, {}, 15)], r)).toHaveLength(2);
  });
  it("runs from the plan start, and falls back to 30 days without a started plan", () => {
    expect(rangeFor("plan", NOW, "2026-12-22").days).toBe(5);
    expect(rangeFor("plan", NOW, "2027-01-02").days).toBe(30);
    expect(rangeFor("plan", NOW, null).days).toBe(30);
  });
  it("is not shifted by a clock change", () => {
    const april = new Date(2026, 3, 2, 12).getTime();
    expect(new Date(rangeFor("7d", april).start)).toEqual(new Date(2026, 2, 27));
    expect(rangeFor("plan", april, "2026-03-20").days).toBe(14);
  });
});

describe("KPIs", () => {
  const daily = [{ day: "2026-12-10", followers: 900 }, { day: "2026-12-19", followers: 950 }, { day: "2026-12-26", followers: 1200 }];
  const kpis = (posts: PublishedPost[], rangeId: "7d" | "plan" = "7d", p: GrowthPlan | null = plan()) => computeKpis({ posts, daily, plan: p, range: rangeFor(rangeId, NOW, p?.start_date), rangeId, now: NOW });

  it("measures followers from the last count before the range, or from the plan start", () => {
    expect(kpis([])).toMatchObject({ followers: 1200, followerChange: 250, followersSince: "2026-12-19" });
    expect(kpis([], "plan")).toMatchObject({ followerChange: 200, followersSince: "2026-12-22" });
  });
  it("has no change with a single count", () => {
    const k = computeKpis({ posts: [], daily: daily.slice(2), plan: null, range: rangeFor("7d", NOW), rangeId: "7d", now: NOW });
    expect([k.followers, k.followerChange, k.vsTarget]).toEqual([1200, null, null]);
  });
  it("compares with the linear target curve", () => {
    // Day 5 of 90 at 100 a day: 1,500 expected.
    expect(kpis([])).toMatchObject({ targetToday: 1500, vsTarget: -300 });
    expect(kpis([], "7d", plan({ target_followers: 1900 })).vsTarget).toBe(150);
  });
  it("compares median views and posts with the period before", () => {
    const k = kpis([post(24, 300), post(25, 500), post(26, null), post(15, 200)]);
    expect(k).toMatchObject({ medianViews: 400, medianDelta: 1, posts: 3, postsDelta: 2 });
  });
  it("does not call a first log a jump in posts", () => {
    expect(kpis([post(24, 300)]).postsDelta).toBeNull();
    expect(kpis([post(24, 300), post(1, 5)]).postsDelta).toBe(1);
  });
  it("plans posts only for days the plan covers", () => {
    expect(kpis([]).postsPlanned).toBe(10);
    expect(kpis([], "7d", plan({ start_date: "2026-12-01" })).postsPlanned).toBe(14);
    expect(kpis([], "7d", plan({ start_date: "2027-01-01" })).postsPlanned).toBeNull();
    expect(kpis([], "7d", null).postsPlanned).toBeNull();
  });
  it("divides all four interactions by views and skips posts without data", () => {
    const posts = [post(25, 1000, { likes: 20, replies: 5, reposts: 3, bookmarks: 2 }), post(25, 1000), post(25, null, { likes: 99 }), post(15, 100, { likes: 1 })];
    expect(engagement(posts.slice(0, 3))).toEqual({ rate: 0.03, interactions: 30, views: 1000 });
    expect(kpis(posts).engagementDelta).toBeCloseTo(0.02);
    expect(engagement([]).rate).toBeNull();
  });
});

describe("V2 against the original", () => {
  it("links by Perch id or X post id and badges both posts", () => {
    const original = post(10, 1000, { x_post_id: "1990000000000000001" });
    const v2 = post(20, 1800, { parent_post_id: String(original.id) });
    const weak = post(21, 700, { parent_post_id: "1990000000000000001" });
    const links = v2Links([original, v2, weak, post(22, 5)], NOW);
    expect(links.size).toBe(3);
    expect(v2Label(links.get(v2.id)!)).toBe("V2: 1.8× original");
    expect(links.get(weak.id)).toMatchObject({ beat: false });
    expect(v2Label(links.get(weak.id)!)).toBe("V2: 0.7× original");
    expect(links.get(original.id)?.v2.id).toBe(v2.id);
  });
  it("does not judge a V2 without views or one still settling", () => {
    expect(v2Label(compareV2(post(26, null), post(1, 100), NOW))).toBe("V2: no views yet");
    expect(v2Label(compareV2(post(26, 30), post(1, 100), NOW))).toBe("V2: 0.3× original so far");
    expect(compareV2(post(20, 30), post(1, 0), NOW).ratio).toBeNull();
  });
  it("ignores a missing original and a post that points at itself", () => {
    const self = post(20, 5);
    expect(v2Links([{ ...self, parent_post_id: String(self.id) }, post(20, 5, { parent_post_id: "99999" })], NOW).size).toBe(0);
  });
});

describe("top posts", () => {
  it("keeps every 5x-median post, even past the limit", () => {
    const posts = [post(25, 100), post(25, 100), post(25, 100), post(25, 100), post(25, 900), post(25, 800), post(1, 5000, { published_at: at(1, 9, 0, 9) })];
    const top = topPosts(posts, rangeFor("7d", NOW), 1);
    expect(top.map((w) => [w.post.views, w.v2Candidate, w.multiple])).toEqual([[900, true, 9], [800, true, 8]]);
  });
});

describe("breakdowns", () => {
  const pillars = [{ name: "Build", description: "" }, { name: "Dad", description: "" }];
  it("shows plan pillars without posts and puts untagged posts last", () => {
    const rows = byPillar([post(25, 100, { pillar: "Build" }), post(25, 300, { pillar: "Build" }), post(25, 900), post(25, 50, { pillar: "Old" })], pillars);
    expect(rows.map((r) => [r.label, r.count, r.median, r.best])).toEqual([["Build", 2, 200, true], ["Dad", 0, null, false], ["Old", 1, 50, false], ["No pillar", 1, 900, false]]);
    expect(rows[0].tone).not.toBe(rows[1].tone);
  });
  it("lists the four formats and what is not set", () => {
    const rows = byFormat([post(25, 10, { format: "image" }), post(25, null, { format: "image" }), post(25, 5)]);
    expect(rows.map((r) => r.label + r.count)).toEqual(["Text0", "Image2", "Quote0", "Thread0", "Not set1"]);
    expect(rows[1].median).toBe(10);
    expect(rows.some((r) => r.best)).toBe(false);
  });
  it("groups by local weekday from Monday and by two-hour block", () => {
    const posts = [post(21, 10, {}, 9), post(26, 40, {}, 18, 30), post(26, 60, {}, 19, 59)];
    expect(byWeekday(posts).map((r) => r.count)).toEqual([1, 0, 0, 0, 0, 2, 0]);
    expect(byHour(posts).map((r) => [r.label, r.count, r.median])).toEqual([["08:00 to 10:00", 1, 10], ["18:00 to 20:00", 2, 50]]);
  });
});

describe("best time to post", () => {
  it("suggests well-performing windows with their sample size", () => {
    const morning = [21, 22, 23, 24].map((d, i) => post(d, 900 + i, {}, 8 + (i % 2), i % 2 ? 4 : 56));
    const evening = [21, 22, 23, 24].map((d) => post(d, 100, {}, 18, 33));
    const [best, ...rest] = bestTimes([...morning, ...evening]);
    expect(best).toMatchObject({ time_hhmm: "09:00", weekday: 3, sample: 4, onDay: 1, median: 901.5 });
    expect(rest).toHaveLength(0);
    expect(sampleNote(best.sample)).toBe("Based on 4 posts (small sample)");
    expect(sampleNote(18)).toBe("Based on 18 posts");
    expect(sampleNote(1)).toBe("Based on 1 post (small sample)");
  });
  it("needs two posts and keeps suggestions four hours apart", () => {
    expect(bestTimes([post(21, 5000)])).toEqual([]);
    expect(bestTimes([])).toEqual([]);
    const times = bestTimes([9, 9, 11, 11, 14, 14, 19, 19].map((h, i) => post(20 + (i % 5), 100, {}, h)));
    expect(times.map((t) => t.time_hhmm).sort()).toEqual(["09:00", "14:00", "19:00"]);
  });
  it("handles posts around midnight", () => {
    expect(bestTimes([post(21, 100, {}, 23, 50), post(23, 100, {}, 0, 10)])[0].time_hhmm).toBe("00:00");
  });
  it("knows existing and nearby slots", () => {
    const s = { weekday: 3, time_hhmm: "09:00" };
    expect(slotState(s, [slot(3, "09:00")]).kind).toBe("exists");
    expect(slotState(s, [slot(3, "11:30")])).toEqual({ kind: "near", time: "11:30" });
    expect(slotState(s, [slot(3, "13:00"), slot(2, "09:00"), slot(3, "10:00", 0)]).kind).toBe("free");
  });
});

describe("takeaways", () => {
  const base = { drafts: [] as Draft[], ideas: [], slots: [] as PostingSlot[], now: NOW };
  const week = (n: number, more: Partial<PublishedPost>, views = 100) => Array.from({ length: n }, (_, i) => post(20 + (i % 6), views, more, 7 + i));

  it("finds a V2, a pace gap and the strongest pillar, one per next step", () => {
    const hot = post(24, 2000, { pillar: "Europe", body: "Brussels again\nmore" });
    const posts = [...week(4, { pillar: "Build" }), post(24, 400, { pillar: "Europe" }, 20), hot];
    const out = takeaways({ ...base, posts, plan: plan({ start_date: "2026-12-01" }), slots: [slot(0, "09:00")] });
    expect(out.map((t) => t.id)).toEqual(["v2", "pace", "pillar"]);
    expect(out[0].action).toEqual({ type: "v2", post: hot });
    expect(out[0].detail).toContain("Brussels again");
    expect(out[1].title).toBe("6 of 14 planned originals posted");
    expect(out[1].detail).toContain("1 slot and the plan needs 14");
    // The idea comes from another post than the one already suggested for a V2.
    expect(out[2].action).toMatchObject({ type: "idea", idea: { source: "measure", pillar: "Europe" } });
    expect(out[2].detail).toContain("Based on 2 posts (small sample)");
  });
  it("drops the V2 once a V2 draft or post exists, and old posts", () => {
    const hot = post(24, 2000);
    const posts = [...week(4, {}), hot];
    const ids = (more: Partial<Parameters<typeof takeaways>[0]>) => takeaways({ ...base, posts, plan: null, ...more }).map((t) => t.id);
    expect(ids({})).toContain("v2");
    expect(ids({ drafts: [draft({ parent_post_id: String(hot.id) })] })).not.toContain("v2");
    expect(ids({ posts: [...posts, post(25, 90, { parent_post_id: String(hot.id) })] })).not.toContain("v2");
    expect(ids({ posts: [...week(4, {}), post(1, 2000, { published_at: at(1, 9, 0, 9) })] })).not.toContain("v2");
  });
  it("does not count today or days before the plan as a pace gap", () => {
    const run = (start_date: string, posts: PublishedPost[]) => takeaways({ ...base, posts, plan: plan({ start_date }) }).find((t) => t.id === "pace");
    expect(run("2026-12-26", [])).toBeUndefined();
    expect(run("2026-12-25", [])?.title).toBe("0 of 2 planned originals posted");
    expect(run("2026-12-25", [post(25, 1), post(25, 1, {}, 18)])).toBeUndefined();
  });
  it("offers an unused plan hook for a missing pillar", () => {
    const hooks_json = JSON.stringify([{ pillar: "Dad", text: "Used hook" }, { pillar: "Dad", text: "Fresh hook\nwith a body" }]);
    const posts = [...week(2, { pillar: "Build" }), ...week(2, { pillar: "Europe" }), post(1, 100, { body: "Used hook", pillar: "Dad", published_at: at(1, 9, 0, 9) })];
    const t = takeaways({ ...base, posts, plan: plan({ hooks_json, start_date: "2026-12-26" }) }).find((x) => x.id === "missing");
    expect(t?.action).toMatchObject({ idea: { title: "Fresh hook", notes: "with a body", pillar: "Dad" } });
    // Untagged posts say nothing about pillars.
    expect(takeaways({ ...base, posts: week(6, {}), plan: plan() }).some((x) => x.id === "missing")).toBe(false);
  });
  it("suggests a slot for a strong time that is not one yet", () => {
    const posts = [21, 22, 23].flatMap((d) => [post(d, 300, {}, 19), post(d, 100, {}, 9), post(d, 100, {}, 13)]);
    const find = (slots: PostingSlot[]) => takeaways({ ...base, posts, plan: null, slots }).find((t) => t.id === "time");
    expect(find([])?.action).toEqual({ type: "slots", weekday: 0, time_hhmm: "19:00" });
    expect(find([slot(0, "19:00")])).toBeUndefined();
  });
  it("is empty without posts or a plan", () => {
    expect(takeaways({ ...base, posts: [], plan: null })).toEqual([]);
  });
});

describe("what a published draft hands over", () => {
  it("keeps pillar, format, visual and the V2 link", () => {
    expect(postFromDraft(draft({ id: 4, pillar: "Build", format: "thread", parent_post_id: "7" }), "now")).toMatchObject({ draft_id: 4, pillar: "Build", format: "thread", parent_post_id: "7", published_at: "now" });
    expect(postFromDraft(draft({ angle: "pillar:Dad", visual_path: "visual:stat" }), "now")).toMatchObject({ pillar: "Dad", format: "image", parent_post_id: null, visual_path: "visual:stat" });
  });
  it("works the format out from the draft", () => {
    expect(draftFormat(draft({ angle: "quote" }))).toBe("quote");
    expect(draftFormat(draft({ body: "1/ one\n2/ two" }))).toBe("thread");
    expect(draftFormat(draft({ angle: "quote", format: "text" }))).toBe("text");
    expect(draftFormat(draft())).toBe("text");
  });
  it("fills older posts from their draft and leaves imported ones unset", () => {
    const [old, imported] = resolvePosts([post(20, 1, { draft_id: 3 }), post(20, 1)], [draft({ id: 3, angle: "pillar:Dad" })]);
    expect([old.pillar, old.format]).toEqual(["Dad", "text"]);
    expect([imported.pillar, imported.format]).toEqual(["", ""]);
  });
});

describe("matching synced posts to logged ones", () => {
  const long = "A first line that is long enough to recognise the post, and then a lot more text after it.";
  it("finds a post published in Perch by its text, so its links survive the sync", () => {
    const mine = post(24, null, { body: long, parent_post_id: "3" });
    const incoming = { x_post_id: "555", body: long.slice(0, 60) + "… https://t.co/abc", published_at: at(24, 10) };
    expect(matchPost([mine], incoming)?.id).toBe(mine.id);
    expect(matchPost([mine], incoming, new Set([mine.id]))).toBeNull();
  });
  it("prefers the X id and never merges two different X posts", () => {
    const a = post(24, 1, { x_post_id: "1", body: "same" });
    const b = post(24, 1, { x_post_id: "2", body: "same" });
    expect(matchPost([a, b], { x_post_id: "2", body: "other", published_at: null })?.id).toBe(b.id);
    expect(matchPost([a, b], { x_post_id: "3", body: "same", published_at: at(24) })).toBeNull();
  });
  it("does not match the same text from another week, short beginnings or empty text", () => {
    const p = post(24, 1, { body: "gm" });
    expect(matchPost([p], { x_post_id: "9", body: "gm", published_at: at(10) })).toBeNull();
    expect(matchPost([p], { x_post_id: "9", body: "gm everyone", published_at: at(24) })).toBeNull();
    expect(matchPost([post(24, 1, { body: "" })], { x_post_id: "9", body: "", published_at: at(24) })).toBeNull();
  });
});

describe("repurposing", () => {
  const p = post(20, 12400, { body: "The hook\n\nThe point", pillar: "Build", format: "image", x_post_id: "1990000000000000001", likes: 212, replies: 1, reposts: 0 });
  it("drafts a linked V2 once", () => {
    const d = v2Draft(p, "now");
    expect(d).toMatchObject({ body: p.body, angle: "v2", pillar: "Build", format: "image", parent_post_id: String(p.id) });
    expect(openV2(p, [draft(d)])).toBeDefined();
    expect(openV2(p, [draft({ ...d, status: "published" }), draft({ ...d, angle: "story" })])).toBeUndefined();
  });
  it("seeds a rewrite and a five-way split with the link", () => {
    const r = rewriteSeed(p, 6.2);
    expect(r).toMatchObject({ body: p.body, idea: p.body, parent_post_id: String(p.id) });
    expect(r.context).toContain("12,400 views, 6.2× the median");
    expect(r.hooks).not.toContain("The hook");
    expect(splitFor(splitSeed(p, null))).toHaveLength(5);
    expect(splitFor(null)).toEqual([]);
  });
  it("saves an idea whose draft links back to the post", () => {
    const input = ideaFromPost(p);
    expect(input).toMatchObject({ title: "The hook", notes: "The point", source: "measure", source_url: "https://x.com/i/status/1990000000000000001" });
    const d = draftFromIdea({ ...input, id: "idea-1" } as Idea, "now");
    expect([d.parent_post_id, d.source_url]).toEqual(["1990000000000000001", null]);
    expect(findParent(d.parent_post_id, [p])?.id).toBe(p.id);
  });
  it("fills a visual card with the headline and numbers, and keeps the style", () => {
    const doc = { ...defaultDoc("@me"), preset: "cobalt" as const };
    const seed = { post_id: p.id, body: p.body, pillar: "Build", views: 12400, likes: 212, replies: 1, reposts: 0, bookmarks: null, multiple: 6.2 };
    const out = docFromPost(seed, doc);
    expect(out).toMatchObject({ template: "stat", title: "The hook", preset: "cobalt", stat: { hero: "12.4K", heroCaption: "views on one post, 6.2× my median", points: ["212 likes", "1 reply"] } });
    expect(docFromPost({ ...seed, views: null }, doc)).toMatchObject({ template: "quote", quote: { quote: "The hook The point" } });
    expect(docFromPost({ ...seed, views: 999_999 }, doc).stat.hero).toBe("1M");
  });
});

describe("Sunday Batch Review", () => {
  const review = (r: Partial<BatchReview>): BatchReview => ({ id: ++id, profile_id: 1, week_start: "2026-12-21", post_id: null, verdict: "repeat", note: null, created_at: "x", ...r });
  it("reads the notes and focus perch-cli writes next to the post verdicts", () => {
    const inside = post(23, 10);
    const rows = [review({ note: "Contrast hooks" }), review({ verdict: "focus", note: "Two a day" }), review({ post_id: inside.id, verdict: "stop" }), review({ week_start: "2026-12-14", note: "old" })];
    const v = weekReview("2026-12-21", [inside, post(20, 10), post(28, 10)], rows);
    expect(v.posts.map((p) => p.id)).toEqual([inside.id]);
    expect(v.notes.map((n) => n.note)).toEqual(["Contrast hooks"]);
    expect(v.focus?.note).toBe("Two a day");
    const md = buildReviewMarkdown("2026-12-21", v.posts, rows, 10);
    expect(md).toContain("## Repeat\n\n- Contrast hooks");
    expect(md).toContain("## Focus for next week\n\nTwo a day");
    expect(md).toContain("## Stop\n\n- " + inside.body);
    expect(md).not.toContain("old");
  });
  it("keeps Sunday's review open on Monday and shows its focus that week", () => {
    const monday = new Date(2026, 11, 28, 9).getTime();
    const rows = [review({ verdict: "focus", note: "Two a day" })];
    expect(defaultReviewWeek(rows, NOW)).toBe("2026-12-21");
    expect(defaultReviewWeek(rows, monday)).toBe("2026-12-21");
    expect(defaultReviewWeek([...rows, review({ week_start: "2026-12-28" })], monday)).toBe("2026-12-28");
    expect(defaultReviewWeek([], monday)).toBe("2026-12-28");
    expect(currentFocus(rows, monday)).toBe("Two a day");
    expect(currentFocus(rows, NOW)).toBeNull();
  });
});
