import { V2_MULTIPLIER, detectV2Candidates, followerSeries, median, medianViews, weekStart } from "./analytics";
import { ideaFromPost, type IdeaInput } from "./ideas";
import { planHooks, planPace, planPillars, type Pillar } from "./plans";
import { POST_FORMATS, findParent, formatLabel } from "./postMeta";
import { WEEKDAYS, addDays, weekdayOf } from "./rhythmView";
import { firstLine } from "./scorer";
import { HOUR_MS, localDay } from "./spacing";
import { pillarTone, type StudioTone } from "./studioView";
import type { BatchReview, DailyMetric, Draft, GrowthPlan, PostingSlot, PublishedPost } from "./types";

/** Pure numbers behind 05 Measure. Days and hours are local, and weekday 0 is Monday, as in Rhythm. */

export type RangeId = "7d" | "30d" | "plan";
export const RANGES: { id: RangeId; label: string }[] = [
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "plan", label: "Since plan start" },
];

export interface Range {
  /** Midnight of the first day. */
  start: number;
  end: number;
  /** Calendar days, today included. */
  days: number;
  /** Start of the equally long period before this one. */
  prevStart: number;
}

const DAY_MS = 24 * HOUR_MS;
const midnight = (day: string) => new Date(day + "T00:00:00");
const time = (p: Pick<PublishedPost, "published_at">) => new Date(p.published_at).getTime();
const daysBetween = (a: Date, b: Date) => Math.round((addDays(b, 0).getTime() - addDays(a, 0).getTime()) / DAY_MS);

/** Without a started plan, "Since plan start" falls back to 30 days. */
export function rangeFor(id: RangeId, now: number, planStart?: string | null): Range {
  const today = addDays(new Date(now), 0);
  const start = id === "plan" && planStart ? midnight(planStart) : null;
  const days = start && start <= today ? daysBetween(start, today) + 1 : id === "7d" ? 7 : 30;
  const first = addDays(today, 1 - days);
  return { start: first.getTime(), end: now, days, prevStart: addDays(first, -days).getTime() };
}

export function postsBetween<T extends Pick<PublishedPost, "published_at">>(posts: T[], start: number, end: number): T[] {
  return posts.filter((p) => time(p) >= start && time(p) < end);
}

export const inRange = <T extends Pick<PublishedPost, "published_at">>(posts: T[], r: Range) => postsBetween(posts, r.start, r.end + 1);

// ---------- KPIs ----------

export interface Engagement {
  /** Interactions divided by views, 0 to 1. Null when no post has both. */
  rate: number | null;
  interactions: number;
  views: number;
}

/** (likes + replies + reposts + bookmarks) / views, over posts that have views and at least one of the four. */
export function engagement(posts: PublishedPost[]): Engagement {
  let interactions = 0;
  let views = 0;
  for (const p of posts) {
    const parts = [p.likes, p.replies, p.reposts, p.bookmarks].filter((v): v is number => typeof v === "number");
    if (!p.views || !parts.length) continue;
    interactions += parts.reduce((a, b) => a + b, 0);
    views += p.views;
  }
  return { rate: views ? interactions / views : null, interactions, views };
}

export interface Kpis {
  followers: number | null;
  /** Net change since `followersSince`, or null with fewer than two readings. */
  followerChange: number | null;
  followersSince: string | null;
  /** Followers minus today's point on the linear target curve. */
  vsTarget: number | null;
  targetToday: number | null;
  medianViews: number | null;
  /** Fraction, 0.25 for +25%. */
  medianDelta: number | null;
  posts: number;
  /** Null when nothing was posted before the range, so a new log does not look like a jump. */
  postsDelta: number | null;
  /** Originals the plan asks for in the days of the range that the plan covers. */
  postsPlanned: number | null;
  engagement: Engagement;
  /** Difference of the two rates, 0.004 for +0.4 percentage points. */
  engagementDelta: number | null;
}

type PlanNumbers = Pick<GrowthPlan, "start_date" | "target_days" | "start_followers" | "target_followers" | "daily_post_target">;

const viewsOf = (posts: PublishedPost[]) => posts.filter((p) => typeof p.views === "number");

export function computeKpis(input: { posts: PublishedPost[]; daily: Pick<DailyMetric, "day" | "followers">[]; plan: PlanNumbers | null; range: Range; rangeId: RangeId; now: number }): Kpis {
  const { posts, plan, range, rangeId, now } = input;
  const today = localDay(new Date(now));
  const series = followerSeries(input.daily).filter((p) => p.day <= today);
  const last = series.at(-1) ?? null;
  const startDay = localDay(new Date(range.start));
  const fromPlan = rangeId === "plan" && plan !== null && plan.start_date <= today;
  const base = fromPlan ? { day: plan.start_date, followers: plan.start_followers } : series.filter((p) => p.day <= startDay).at(-1) ?? series[0] ?? null;
  const measurable = last !== null && base !== null && (fromPlan || base.day !== last.day);

  const current = inRange(posts, range);
  const before = postsBetween(posts, range.prevStart, range.start);
  const med = viewsOf(current).length ? medianViews(current) : null;
  const prevMed = viewsOf(before).length ? medianViews(before) : null;
  const eng = engagement(current);
  const prevEng = engagement(before);

  let postsPlanned: number | null = null;
  if (plan) {
    const planFirst = midnight(plan.start_date).getTime();
    const from = new Date(Math.max(range.start, planFirst));
    const to = Math.min(now, addDays(new Date(planFirst), plan.target_days - 1).getTime());
    postsPlanned = to >= from.getTime() ? (daysBetween(from, new Date(to)) + 1) * plan.daily_post_target : null;
  }
  const pace = plan && last && plan.start_date <= today ? planPace(plan, last.followers, now) : null;
  return {
    followers: last?.followers ?? null,
    followerChange: measurable ? last.followers - base.followers : null,
    followersSince: measurable ? base.day : null,
    vsTarget: pace ? pace.currentFollowers - pace.expectedToday : null,
    targetToday: pace?.expectedToday ?? null,
    medianViews: med,
    medianDelta: med !== null && prevMed ? med / prevMed - 1 : null,
    posts: current.length,
    postsDelta: posts.some((p) => new Date(p.published_at).getTime() < range.start) ? current.length - before.length : null,
    postsPlanned,
    engagement: eng,
    engagementDelta: eng.rate !== null && prevEng.rate !== null ? eng.rate - prevEng.rate : null,
  };
}

// ---------- V2 against its original ----------

/** Views are still climbing this long after publishing. */
export const SETTLING_MS = DAY_MS;

export interface V2Result {
  /** V2 views divided by the original's views. Null until both have views. */
  ratio: number | null;
  beat: boolean;
  /** The V2 is less than a day old, so the ratio will still rise. */
  settling: boolean;
}

export interface V2Link<T> extends V2Result {
  original: T;
  v2: T;
}

export function compareV2(v2: Pick<PublishedPost, "views" | "published_at">, original: Pick<PublishedPost, "views">, now: number): V2Result {
  const ratio = original.views && v2.views !== null && v2.views !== undefined ? v2.views / original.views : null;
  return { ratio, beat: ratio !== null && ratio > 1, settling: now - time(v2) < SETTLING_MS };
}

/** The comparison to show on each post, by post id. An original with several V2s shows the best one. */
export function v2Links<T extends PublishedPost>(posts: T[], now: number): Map<number, V2Link<T>> {
  const out = new Map<number, V2Link<T>>();
  const best = new Map<number, V2Link<T>>();
  for (const v2 of posts) {
    const original = findParent(v2.parent_post_id, posts);
    if (!original || original.id === v2.id) continue;
    const link = { original, v2, ...compareV2(v2, original, now) };
    out.set(v2.id, link);
    const seen = best.get(original.id);
    if (!seen || (link.ratio ?? -1) > (seen.ratio ?? -1)) best.set(original.id, link);
  }
  for (const [id, link] of best) if (!out.has(id)) out.set(id, link);
  return out;
}

export function v2Label(r: V2Result): string {
  if (r.ratio === null) return "V2: no views yet";
  return "V2: " + (r.ratio >= 10 ? Math.round(r.ratio) : r.ratio.toFixed(1)) + "× original" + (r.settling && !r.beat ? " so far" : "");
}

// ---------- Winners ----------

export interface Winner {
  post: PublishedPost;
  /** Views divided by the median of every logged post. */
  multiple: number | null;
  v2Candidate: boolean;
}

/** Most viewed posts of the range. Every 5x-median post is included, even beyond the limit. */
export function topPosts(posts: PublishedPost[], range: Range, limit = 5): Winner[] {
  const all = medianViews(posts);
  const candidates = new Set(detectV2Candidates(posts).map((c) => c.post.id));
  return viewsOf(inRange(posts, range))
    .sort((a, b) => (b.views as number) - (a.views as number))
    .map((post) => ({ post, multiple: all > 0 ? (post.views as number) / all : null, v2Candidate: candidates.has(post.id) }))
    .filter((w, i) => i < limit || w.v2Candidate);
}

// ---------- Breakdowns ----------

export interface BreakdownRow {
  key: string;
  label: string;
  tone: StudioTone;
  count: number;
  /** Null when no post in the group has views. */
  median: number | null;
  best: boolean;
}

function rows(groups: { key: string; label: string; tone: StudioTone; posts: PublishedPost[] }[]): BreakdownRow[] {
  const out = groups.map(({ posts, ...g }) => ({ ...g, count: posts.length, median: viewsOf(posts).length ? medianViews(posts) : null, best: false }));
  const top = Math.max(0, ...out.filter((r) => r.key).map((r) => r.median ?? 0));
  const leaders = out.filter((r) => r.key && r.median === top && top > 0);
  // A leader needs another named group to lead; posts without a tag are not one.
  if (leaders.length === 1 && out.filter((r) => r.key && r.median !== null).length > 1) leaders[0].best = true;
  return out;
}

/** Plan pillars in plan order, even with no posts, then other pillars, then posts without one. */
export function byPillar(posts: PublishedPost[], pillars: Pillar[]): BreakdownRow[] {
  const names = [...new Set([...pillars.map((p) => p.name), ...posts.map((p) => p.pillar ?? "").filter(Boolean)])];
  const groups = names.map((n) => ({ key: n, label: n, tone: pillars.some((p) => p.name === n) ? pillarTone(n, pillars) : ("slate" as const), posts: posts.filter((p) => p.pillar === n) }));
  const none = posts.filter((p) => !p.pillar);
  return rows(none.length ? [...groups, { key: "", label: "No pillar", tone: "slate", posts: none }] : groups);
}

const FORMAT_TONES: StudioTone[] = ["indigo", "cyan", "violet", "emerald"];

export function byFormat(posts: PublishedPost[]): BreakdownRow[] {
  const groups = POST_FORMATS.map((f, i) => ({ key: f.id as string, label: f.label, tone: FORMAT_TONES[i], posts: posts.filter((p) => p.format === f.id) }));
  const none = posts.filter((p) => !p.format);
  return rows(none.length ? [...groups, { key: "", label: formatLabel(""), tone: "slate", posts: none }] : groups);
}

export function byWeekday(posts: PublishedPost[]): BreakdownRow[] {
  return rows(WEEKDAYS.map((label, i) => ({ key: String(i), label, tone: "indigo", posts: posts.filter((p) => weekdayOf(new Date(p.published_at)) === i) })));
}

/** Two-hour blocks that have at least one post. */
export function byHour(posts: PublishedPost[]): BreakdownRow[] {
  const pad = (n: number) => String(n).padStart(2, "0");
  const blocks = Array.from({ length: 12 }, (_, i) => i * 2).map((h) => ({
    key: String(h),
    label: pad(h) + ":00 to " + pad(h + 2) + ":00",
    tone: "cyan" as const,
    posts: posts.filter((p) => Math.floor(new Date(p.published_at).getHours() / 2) * 2 === h),
  }));
  return rows(blocks.filter((b) => b.posts.length));
}

// ---------- Best time to post ----------

/** Below this many posts a suggestion is called a small sample. */
export const SMALL_SAMPLE = 10;

export interface TimeSuggestion {
  weekday: number;
  time_hhmm: string;
  /** Posts published around this time of day, on any weekday. */
  sample: number;
  /** How many of them were on the suggested weekday. */
  onDay: number;
  median: number;
  /** Median of the window divided by the median of every post. */
  lift: number;
}

export function sampleNote(n: number): string {
  return "Based on " + n + (n === 1 ? " post" : " posts") + (n < SMALL_SAMPLE ? " (small sample)" : "");
}

const minutesOf = (p: PublishedPost) => new Date(p.published_at).getHours() * 60 + new Date(p.published_at).getMinutes();
const hhmm = (mins: number) => String(Math.floor(mins / 60)).padStart(2, "0") + ":" + String(mins % 60).padStart(2, "0");

/**
 * Up to three times of day from your own posts that did at least as well as your overall median, each at
 * least four hours apart so all of them fit in one day. Two posts are the minimum, and small groups are
 * pulled toward the overall median, so one lucky post does not win.
 */
export function bestTimes(posts: PublishedPost[], limit = 3): TimeSuggestion[] {
  const measured = viewsOf(posts);
  const overall = medianViews(measured);
  if (overall <= 0) return [];
  const hours = new Map<number, PublishedPost[]>();
  for (const p of measured) {
    // Nearest hour, so 08:55 and 09:05 are the same window.
    const h = Math.round(minutesOf(p) / 60) % 24;
    hours.set(h, [...(hours.get(h) ?? []), p]);
  }
  const windows = [...hours.entries()]
    .filter(([, list]) => list.length >= 2 && medianViews(list) >= overall)
    .map(([h, list]) => {
      const med = medianViews(list);
      const offsets = list.map((p) => ((minutesOf(p) - h * 60 + 720 + 1440) % 1440) - 720);
      const mins = (Math.round((h * 60 + median(offsets)) / 15) * 15 + 1440) % 1440;
      const days = WEEKDAYS.map((_, weekday) => ({ weekday, on: list.filter((p) => weekdayOf(new Date(p.published_at)) === weekday) })).filter((d) => d.on.length);
      const day = days.sort((a, b) => medianViews(b.on) - medianViews(a.on) || b.on.length - a.on.length)[0];
      return { mins, score: (list.length * med + 2 * overall) / (list.length + 2), s: { weekday: day.weekday, time_hhmm: hhmm(mins), sample: list.length, onDay: day.on.length, median: med, lift: med / overall } };
    })
    .sort((a, b) => b.score - a.score || b.s.sample - a.s.sample);
  const picked: typeof windows = [];
  for (const w of windows) {
    const clear = picked.every((p) => {
      const gap = Math.abs(p.mins - w.mins);
      return Math.min(gap, 1440 - gap) >= 240;
    });
    if (clear) picked.push(w);
    if (picked.length === limit) break;
  }
  return picked.map((w) => w.s);
}

export type SlotState = { kind: "free" } | { kind: "exists" } | { kind: "near"; time: string };

/** Whether a suggested time is already a slot that day, or sits under four hours from one. */
export function slotState(s: Pick<TimeSuggestion, "weekday" | "time_hhmm">, slots: PostingSlot[]): SlotState {
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const same = slots.filter((x) => x.weekday === s.weekday);
  if (same.some((x) => x.time_hhmm === s.time_hhmm)) return { kind: "exists" };
  const near = same.find((x) => x.enabled && Math.abs(mins(x.time_hhmm) - mins(s.time_hhmm)) < 240);
  return near ? { kind: "near", time: near.time_hhmm } : { kind: "free" };
}

// ---------- Takeaways ----------

export type TakeawayAction = { type: "v2"; post: PublishedPost } | { type: "idea"; idea: IdeaInput } | { type: "slots"; weekday?: number; time_hhmm?: string };

export interface Takeaway {
  id: "v2" | "pace" | "pillar" | "missing" | "time";
  tone: StudioTone;
  title: string;
  detail: string;
  action: TakeawayAction;
}

const num = (n: number) => Math.round(n).toLocaleString("en-US");
const plural = (n: number, one: string) => num(n) + " " + one + (n === 1 ? "" : "s");

export function quoteLine(body: string, max = 64): string {
  const line = firstLine(body) || "Post without text";
  return line.length > max ? line.slice(0, max - 1).trimEnd() + "…" : line;
}

/** Up to three findings from your posts and plan, each with one next step. */
export function takeaways(input: { posts: PublishedPost[]; drafts: Pick<Draft, "body" | "status" | "parent_post_id">[]; ideas: { title: string }[]; slots: PostingSlot[]; plan: GrowthPlan | null; now: number }): Takeaway[] {
  const { posts, drafts, ideas, slots, plan, now } = input;
  const found: Takeaway[] = [];
  const week = rangeFor("7d", now);
  const month = inRange(posts, rangeFor("30d", now));
  const today = addDays(new Date(now), 0);

  // 1. A post at 5x the median from the last 30 days that has no V2, published or in the works.
  const repeated = new Set([...posts, ...drafts].map((x) => findParent(x.parent_post_id, posts)?.id).filter(Boolean));
  const v2 = detectV2Candidates(posts).find((c) => month.includes(c.post) && !repeated.has(c.post.id));
  if (v2) {
    found.push({
      id: "v2",
      tone: "emerald",
      title: "One post reached " + v2.multiple.toFixed(1) + "× your median",
      detail: "“" + quoteLine(v2.post.body) + "” got " + num(v2.post.views ?? 0) + " views, past the " + V2_MULTIPLIER + "× line for a V2.",
      action: { type: "v2", post: v2.post },
    });
  }

  // 2. Fewer originals than planned over the last seven full days. Today is not over, so it does not count.
  if (plan) {
    const from = new Date(Math.max(addDays(today, -7).getTime(), midnight(plan.start_date).getTime()));
    const days = daysBetween(from, today);
    const planned = days * plan.daily_post_target;
    const posted = postsBetween(posts, from.getTime(), today.getTime()).length;
    if (days > 0 && posted < planned) {
      const weekly = plan.daily_post_target * 7;
      const active = slots.filter((s) => s.enabled).length;
      found.push({
        id: "pace",
        tone: "amber",
        title: posted + " of " + planned + " planned originals posted",
        detail:
          "You are " + (planned - posted) + " short over the last " + plural(days, "full day") + ". " +
          (active < weekly ? "Your week has " + plural(active, "slot") + " and the plan needs " + weekly + "." : "Your " + plural(active, "slot") + " a week cover the plan, so move the ones you keep missing."),
        action: { type: "slots" },
      });
    }
  }

  // 3. The pillar that beats the rest by 1.3x or more this month.
  const pillars = planPillars(plan);
  const overall = medianViews(month);
  const lead = byPillar(month, pillars)
    .map((r) => ({ ...r, measured: viewsOf(month.filter((p) => p.pillar === r.key)) }))
    .filter((r) => r.key && r.measured.length >= 2 && overall > 0 && (r.median ?? 0) >= 1.3 * overall)
    .sort((a, b) => (b.median ?? 0) - (a.median ?? 0))[0];
  if (lead) {
    const top = lead.measured.sort((a, b) => (b.views ?? 0) - (a.views ?? 0)).find((p) => p !== v2?.post) ?? lead.measured[0];
    found.push({
      id: "pillar",
      tone: lead.tone,
      title: lead.label + " is your strongest pillar",
      detail: "Median " + num(lead.median ?? 0) + " views, " + ((lead.median ?? 0) / overall).toFixed(1) + "× your 30-day median. " + sampleNote(lead.measured.length) + ".",
      action: { type: "idea", idea: ideaFromPost(top) },
    });
  }

  // 4. A plan pillar without a post this week. Needs a few tagged posts, or every pillar would look missing.
  const tagged = inRange(posts, week).filter((p) => p.pillar);
  const missing = tagged.length >= 3 ? pillars.find((p) => !tagged.some((t) => t.pillar === p.name)) : undefined;
  if (missing) {
    const used = new Set([...posts.map((p) => quoteLine(p.body, 999)), ...drafts.map((d) => quoteLine(d.body, 999)), ...ideas.map((i) => i.title)]);
    const hook = planHooks(plan).find((h) => h.pillar === missing.name && !used.has(quoteLine(h.text, 999)) && !used.has(ideaFromPost({ body: h.text, x_post_id: null }).title));
    found.push({
      id: "missing",
      tone: "violet",
      title: "No " + missing.name + " post in 7 days",
      detail: hook ? "Your plan has an unused hook for it: “" + quoteLine(hook.text) + "”" : "The other pillars got all " + plural(tagged.length, "tagged post") + ".",
      action: { type: "idea", idea: hook ? ideaFromPost({ body: hook.text, pillar: missing.name, x_post_id: null }) : { title: "Next post for " + missing.name, notes: missing.description, pillar: missing.name, source: "measure", status: "idea" } },
    });
  }

  // 5. A time of day that does clearly better and is not a slot yet.
  const window = bestTimes(posts).find((t) => t.lift >= 1.3 && slotState(t, slots).kind !== "exists");
  if (window) {
    found.push({
      id: "time",
      tone: "cyan",
      title: "Posts around " + window.time_hhmm + " do " + window.lift.toFixed(1) + "× your median",
      detail: sampleNote(window.sample) + ". " + WEEKDAYS[window.weekday] + " did best, and " + WEEKDAYS[window.weekday] + " " + window.time_hhmm + " is not a slot yet.",
      action: { type: "slots", weekday: window.weekday, time_hhmm: window.time_hhmm },
    });
  }

  // One finding per kind of next step first, then the rest, always in the order above.
  const kinds = new Set<string>();
  const first = found.filter((t) => !kinds.has(t.action.type) && kinds.add(t.action.type));
  const chosen = [...new Set([...first, ...found])].slice(0, 3);
  return found.filter((t) => chosen.includes(t));
}

// ---------- Sunday Batch Review ----------

export interface WeekReview {
  week: string;
  posts: PublishedPost[];
  notes: BatchReview[];
  focus: BatchReview | null;
}

export function shiftWeek(week: string, weeks: number): string {
  return localDay(addDays(midnight(week), weeks * 7));
}

export function weekReview(week: string, posts: PublishedPost[], reviews: BatchReview[]): WeekReview {
  const general = reviews.filter((r) => r.week_start === week && r.post_id === null);
  return {
    week,
    posts: postsBetween(posts, midnight(week).getTime(), midnight(shiftWeek(week, 1)).getTime()).sort((a, b) => b.published_at.localeCompare(a.published_at)),
    notes: general.filter((r) => r.verdict !== "focus"),
    focus: general.filter((r) => r.verdict === "focus").at(-1) ?? null,
  };
}

/** This week, or last week while only last week has a review. Sunday's audit stays in view on Monday. */
export function defaultReviewWeek(reviews: Pick<BatchReview, "week_start">[], now: number): string {
  const current = weekStart(new Date(now));
  const last = shiftWeek(current, -1);
  const has = (w: string) => reviews.some((r) => r.week_start === w);
  return !has(current) && has(last) ? last : current;
}

/** The focus set in last week's review. It applies to the week after the one reviewed. */
export function currentFocus(reviews: BatchReview[], now: number): string | null {
  return weekReview(shiftWeek(weekStart(new Date(now)), -1), [], reviews).focus?.note?.trim() || null;
}
