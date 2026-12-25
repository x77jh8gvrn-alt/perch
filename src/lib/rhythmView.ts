import { activeChannel } from "./channels/xAdapter";
import { parseXPostUrl, xPostTime } from "./channels/xRules";
import { HOUR_MS, auditionStatus, localDay } from "./spacing";
import type { GrokEngageItem } from "./storage";
import type { Draft, PostingSlot, PublishedPost, RadarItem, RadarKind, RadarStatus, StreakPause } from "./types";

/**
 * Pure helpers for 04 Rhythm & Queue: slots, spacing, the day timeline, the posting streak and the
 * reply radar. Weeks start on Monday, and weekday 0 is Monday, as in SQLite and perch-cli.
 */

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const PRESET_TIMES = ["09:00", "18:30"];

const MINUTE_MS = 60 * 1000;

export function weekdayOf(d: Date): number {
  return (d.getDay() + 6) % 7;
}

/** Midnight of the day that is `days` away. Calendar arithmetic, so clock changes do not shift it. */
export function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

/** Monday 00:00 of the week holding `now`, moved by whole weeks. */
export function weekStart(now: number, offset = 0): Date {
  const d = new Date(now);
  return addDays(d, offset * 7 - weekdayOf(d));
}

export function weekDays(start: Date): Date[] {
  return WEEKDAYS.map((_, i) => addDays(start, i));
}

export function atTime(day: Date, hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
}

export function clock(ms: number): string {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

/** "2h 30m", "45m" or "less than a minute". */
export function gapLabel(ms: number): string {
  const mins = Math.floor(Math.abs(ms) / MINUTE_MS);
  if (mins < 1) return "less than a minute";
  const h = Math.floor(mins / 60);
  return [h ? h + "h" : "", mins % 60 ? (mins % 60) + "m" : ""].filter(Boolean).join(" ");
}

function plannedMs(d: Pick<Draft, "planned_at">): number | null {
  const t = d.planned_at ? new Date(d.planned_at).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
}

// ---------- Slots ----------

export interface SlotOccurrence {
  key: string;
  slot: PostingSlot;
  at: number;
}

/** Enabled slots laid out over `days` days from `start`, in time order. */
export function expandSlots(slots: PostingSlot[], start: Date, days = 7): SlotOccurrence[] {
  const out: SlotOccurrence[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(start, i);
    for (const slot of slots) {
      if (slot.enabled && slot.weekday === weekdayOf(day)) out.push({ key: slot.id + "@" + localDay(day), slot, at: atTime(day, slot.time_hhmm) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Slots at the preset times that are not there yet. */
export function presetSlots(existing: PostingSlot[]): Pick<PostingSlot, "weekday" | "time_hhmm" | "label">[] {
  return WEEKDAYS.flatMap((_, weekday) => PRESET_TIMES.map((time_hhmm, i) => ({ weekday, time_hhmm, label: i ? "Evening" : "Morning" }))).filter(
    (p) => !existing.some((s) => s.weekday === p.weekday && s.time_hhmm === p.time_hhmm),
  );
}

export type RhythmEntry = { key: string; at: number; past: boolean; slot: PostingSlot | null } & (
  | { kind: "slot" }
  | { kind: "draft"; draft: Draft }
  | { kind: "post"; post: PublishedPost }
);

/** A post this close to a slot counts as that slot's post. */
const SLOT_MATCH_MS = HOUR_MS;

export interface RhythmData {
  slots: PostingSlot[];
  drafts: Draft[];
  posts: PublishedPost[];
}

/** Everything on one day in time order: planned drafts, published posts and the slots still empty. */
export function dayEntries({ slots, drafts, posts }: RhythmData, day: Date, now: number): RhythmEntry[] {
  const key = localDay(day);
  const free = expandSlots(slots, day, 1);
  const claim = (match: (o: SlotOccurrence) => boolean): PostingSlot | null => {
    const i = free.findIndex(match);
    return i < 0 ? null : free.splice(i, 1)[0].slot;
  };
  const out: RhythmEntry[] = [];
  for (const draft of drafts) {
    const at = plannedMs(draft);
    if (at === null || draft.status === "published" || localDay(new Date(at)) !== key) continue;
    out.push({ kind: "draft", key: "draft-" + draft.id, at, past: at < now, draft, slot: claim((o) => Math.abs(o.at - at) < MINUTE_MS) });
  }
  const published = posts.map((post) => ({ post, at: new Date(post.published_at).getTime() })).filter((p) => Number.isFinite(p.at) && localDay(new Date(p.at)) === key);
  for (const { post, at } of published.sort((a, b) => a.at - b.at)) {
    const nearest = Math.min(...free.map((o) => Math.abs(o.at - at)));
    out.push({ kind: "post", key: "post-" + post.id, at, past: true, post, slot: claim((o) => Math.abs(o.at - at) === nearest && nearest <= SLOT_MATCH_MS) });
  }
  for (const o of free) out.push({ kind: "slot", key: o.key, at: o.at, past: o.at <= now, slot: o.slot });
  return out.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

/** Position of the "now" line in a day's entries. */
export function nowIndex(entries: RhythmEntry[], now: number): number {
  const i = entries.findIndex((e) => e.at > now);
  return i < 0 ? entries.length : i;
}

/** Drafts not on the calendar, ready ones first, then the most recently edited. */
export function unscheduledDrafts(drafts: Draft[]): Draft[] {
  return drafts
    .filter((d) => d.status !== "published" && plannedMs(d) === null)
    .sort((a, b) => Number(b.status === "ready") - Number(a.status === "ready") || b.updated_at.localeCompare(a.updated_at));
}

export type QueueFilter = "all" | "scheduled" | "ready" | "draft" | "published";

/** Scheduled drafts by time, then unscheduled ones, then published ones. */
export function queueDrafts(drafts: Draft[], filter: QueueFilter): Draft[] {
  const scheduled = drafts.filter((d) => d.status !== "published" && plannedMs(d) !== null).sort((a, b) => (plannedMs(a) ?? 0) - (plannedMs(b) ?? 0));
  const published = drafts.filter((d) => d.status === "published").sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  if (filter === "scheduled") return scheduled;
  const all = [...scheduled, ...unscheduledDrafts(drafts), ...published];
  return filter === "all" ? all : all.filter((d) => d.status === filter);
}

// ---------- Spacing ----------

export interface SpacingConflict {
  kind: "scheduled" | "published";
  at: number;
  gapMs: number;
  text: string;
}

/** The closest scheduled or published post inside the channel's spacing window, or null when the time is clear. */
export function spacingConflict(at: number, data: Pick<RhythmData, "drafts" | "posts">, ignoreDraftId: number | null = null, spacingHours = activeChannel.spacingHours): SpacingConflict | null {
  const near: SpacingConflict[] = [];
  const check = (kind: SpacingConflict["kind"], time: number | null, text: string) => {
    if (time === null || !Number.isFinite(time)) return;
    const gapMs = Math.abs(time - at);
    if (gapMs < spacingHours * HOUR_MS) near.push({ kind, at: time, gapMs, text });
  };
  for (const d of data.drafts) if (d.id !== ignoreDraftId && d.status !== "published") check("scheduled", plannedMs(d), d.body);
  for (const p of data.posts) check("published", new Date(p.published_at).getTime(), p.body);
  return near.sort((a, b) => a.gapMs - b.gapMs)[0] ?? null;
}

/** First future slot at or after `from` that keeps the spacing rule, within four weeks. */
export function nextClearSlot(data: RhythmData, now: number, opts: { from?: number; ignoreDraftId?: number | null } = {}): SlotOccurrence | null {
  const from = Math.max(now, opts.from ?? now);
  return expandSlots(data.slots, addDays(new Date(from), 0), 29).find((o) => o.at > now && o.at >= from && !spacingConflict(o.at, data, opts.ignoreDraftId ?? null)) ?? null;
}

// ---------- Posting streak and weekly goal ----------

export type StreakState = "on-track" | "at-risk" | "grown" | "paused";
export type DotStatus = "hit" | "missed" | "paused" | "today" | "upcoming" | "off";

export interface StreakDot {
  day: string;
  label: string;
  status: DotStatus;
  originals: number;
}

export interface PostingStreak {
  /** Days in a row that reached the daily original target. Paused days are skipped, and today only counts once it is reached. */
  days: number;
  state: StreakState;
  target: number;
  today: number;
  /** This week, Monday to Sunday. */
  dots: StreakDot[];
  /** Days on target this week, out of the days that are not paused or before the plan started. */
  weekHits: number;
  weekGoal: number;
  weekOriginals: number;
  weekOriginalsGoal: number;
  /** Last paused day while paused. */
  pausedUntil: string | null;
}

export const STREAK_STATES: Record<StreakState, { label: string; tone: "emerald" | "amber" | "cyan" | "violet" }> = {
  "on-track": { label: "On track", tone: "cyan" },
  "at-risk": { label: "At risk", tone: "amber" },
  grown: { label: "Grown", tone: "emerald" },
  paused: { label: "Paused", tone: "violet" },
};

/** From this local hour on, a day short of its target puts the streak at risk. */
export const AT_RISK_HOUR = 18;

export function dayFrom(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + days));
}

export function activePause(pauses: StreakPause[], day: string): StreakPause | null {
  return pauses.find((p) => p.start <= day && day <= p.end) ?? null;
}

/** Pauses from today for 1 to 4 weeks. */
export function startPause(pauses: StreakPause[], today: string, weeks: number): StreakPause[] {
  const n = Math.min(4, Math.max(1, Math.round(weeks)));
  return [...endPause(pauses, today), { start: today, end: dayFrom(today, n * 7 - 1) }];
}

/** Resumes today. Days already paused stay excused. */
export function endPause(pauses: StreakPause[], today: string): StreakPause[] {
  return pauses.flatMap((p) => (activePause([p], today) ? (p.start === today ? [] : [{ start: p.start, end: dayFrom(today, -1) }]) : [p]));
}

export function postingStreak(input: { posts: Pick<PublishedPost, "published_at">[]; target: number; pauses?: StreakPause[]; planStart?: string | null; now: number }): PostingStreak {
  const { posts, now, planStart } = input;
  const pauses = input.pauses ?? [];
  const target = Math.max(1, Math.round(input.target) || 1);
  const counts = new Map<string, number>();
  let last = -Infinity;
  for (const p of posts) {
    const t = new Date(p.published_at).getTime();
    if (!Number.isFinite(t) || t > now) continue;
    last = Math.max(last, t);
    const day = localDay(new Date(t));
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const hit = (day: string) => (counts.get(day) ?? 0) >= target;
  const today = localDay(new Date(now));
  const first = [...counts.keys()].sort()[0] ?? today;

  let days = 0;
  for (let day = today; day >= first; day = dayFrom(day, -1)) {
    if (hit(day)) days++;
    else if (day !== today && !activePause(pauses, day)) break;
  }

  const dots = weekDays(weekStart(now)).map((d, i): StreakDot => {
    const day = localDay(d);
    const status: DotStatus = hit(day) ? "hit" : activePause(pauses, day) ? "paused" : planStart && day < planStart ? "off" : day === today ? "today" : day > today ? "upcoming" : "missed";
    return { day, label: WEEKDAYS[i], status, originals: counts.get(day) ?? 0 };
  });
  const weekGoal = dots.filter((d) => d.status !== "paused" && d.status !== "off").length;

  const todayCount = counts.get(today) ?? 0;
  const pause = activePause(pauses, today);
  // The rest of today's posts, one spacing window apart, starting as soon as spacing allows.
  const spacing = activeChannel.spacingHours * HOUR_MS;
  const finishAt = Math.max(now, last + spacing) + Math.max(0, target - todayCount - 1) * spacing;
  const late = new Date(now).getHours() >= AT_RISK_HOUR || finishAt >= addDays(new Date(now), 1).getTime();
  const state: StreakState = pause ? "paused" : hit(today) ? "grown" : late && days > 0 ? "at-risk" : "on-track";

  return {
    days,
    state,
    target,
    today: todayCount,
    dots,
    weekHits: dots.filter((d) => d.status === "hit").length,
    weekGoal,
    weekOriginals: dots.reduce((n, d) => n + d.originals, 0),
    weekOriginalsGoal: weekGoal * target,
    pausedUntil: pause?.end ?? null,
  };
}

/** One line on what the streak needs next. */
export function streakHint(s: PostingStreak): string {
  const left = s.target - s.today;
  const posts = left + " more original" + (left === 1 ? "" : "s") + " today";
  if (s.state === "paused") return "Your " + s.days + "-day streak is safe through " + s.pausedUntil + ".";
  if (s.state === "grown") return "Today's target is done.";
  if (s.state === "at-risk") return posts + " to keep your streak.";
  return posts + (s.days ? " to grow your streak." : " to start a streak.");
}

// ---------- Reminders ----------

/** A slot is still worth a reminder this long after its time, for example when the Mac was asleep. */
export const REMINDER_GRACE_MS = HOUR_MS;

/** Moving a draft to another time gives it a new key, so it gets a new reminder. */
export function reminderKey(d: Pick<Draft, "id" | "planned_at">): string {
  return d.id + "@" + d.planned_at;
}

export function dueDrafts(drafts: Draft[], now: number): Draft[] {
  return drafts
    .filter((d) => {
      const at = plannedMs(d);
      return d.status !== "published" && at !== null && at <= now && now - at < REMINDER_GRACE_MS;
    })
    .sort((a, b) => (plannedMs(a) ?? 0) - (plannedMs(b) ?? 0));
}

export function openAuditions(posts: PublishedPost[], now: number): PublishedPost[] {
  return posts.filter((p) => auditionStatus(p.published_at, now).active).sort((a, b) => b.published_at.localeCompare(a.published_at));
}

/** Posts whose audition window closed in the last 10 minutes. */
export function endedAuditions(posts: PublishedPost[], now: number): PublishedPost[] {
  return posts.filter((p) => {
    const a = auditionStatus(p.published_at, now);
    return !a.active && now >= a.endsAt && now - a.endsAt < 10 * MINUTE_MS;
  });
}

// ---------- Reply & Engage Radar ----------

export const RADAR_KINDS: { id: RadarKind; label: string; tone: "cyan" | "indigo" | "violet"; empty: string }[] = [
  { id: "audition_reply", label: "Audition replies", tone: "cyan", empty: "No replies here yet. Check with Grok while a post is in its 2-hour window." },
  { id: "high_leverage", label: "High-leverage targets", tone: "indigo", empty: "No targets here yet. Find fresh posts from larger accounts with Grok, or add a link." },
  { id: "why_queue", label: "Why? queue", tone: "violet", empty: "No queued replies. Add a question-led reply you want to write." },
];

/** When the post went out, read from its X id, or when the item was added. */
export function radarTime(item: Pick<RadarItem, "post_url" | "created_at">, now: number): number {
  return xPostTime(item.post_url, now) ?? (new Date(item.created_at).getTime() || 0);
}

/** 0-100. Up to 55 points for author size on a log scale and 45 for freshness, which halves every 4 hours. */
export function radarScore(item: Pick<RadarItem, "author_followers" | "post_url" | "created_at">, now: number): number {
  const size = Math.min(1, Math.log10(Math.max(0, item.author_followers) + 1) / 6) * 55;
  const age = Math.max(0, now - radarTime(item, now)) / HOUR_MS;
  return Math.round(size + 45 * Math.pow(0.5, age / 4));
}

export function rankRadar(items: RadarItem[], filter: { kind: RadarKind; status: RadarStatus }, now: number): RadarItem[] {
  return items
    .filter((i) => i.kind === filter.kind && i.status === filter.status)
    .map((item) => ({ item, score: radarScore(item, now), at: radarTime(item, now) }))
    .sort((a, b) => b.score - a.score || b.at - a.at)
    .map((x) => x.item);
}

/** Radar rows for Grok results. Targets that are known to be no larger than the owner are left out. */
export function radarFromGrok(kind: "audition_reply" | "high_leverage", items: GrokEngageItem[], myFollowers: number | null): Partial<RadarItem>[] {
  const seen = new Set<string>();
  return items.flatMap((i) => {
    const post = parseXPostUrl(i.url);
    if (!post || !i.text.trim() || seen.has(post.id)) return [];
    if (kind === "high_leverage" && i.followers !== null && myFollowers !== null && i.followers <= myFollowers) return [];
    seen.add(post.id);
    return [{ kind, author_handle: "@" + i.handle.replace(/^@/, ""), author_followers: i.followers ?? undefined, post_url: i.url, post_id: post.id, excerpt: i.text.trim(), suggested_angle: i.suggested_angle }];
  });
}

/** Radar item from typed text: an X link moves to post_url, and the author comes from the link or the first @mention. */
export function radarFromText(text: string, kind: RadarKind): Partial<RadarItem> | null {
  const raw = text.trim();
  if (!raw) return null;
  const url = (raw.match(/https?:\/\/[^\s<>"]+/i)?.[0] ?? "").replace(/[.,;:!?)\]]+$/, "");
  const post = parseXPostUrl(url);
  const rest = post ? raw.replace(url, "").replace(/[ \t]{2,}/g, " ").trim() : raw;
  const handle = post?.handle ?? rest.match(/(?:^|[^\w@.])@(\w{1,15})\b/)?.[1] ?? "";
  return {
    kind,
    author_handle: handle ? "@" + handle : "",
    post_url: post ? url : "",
    post_id: post?.id ?? "",
    excerpt: rest || (handle ? "Post by @" + handle : "Post on X"),
  };
}

/** Item of the old localStorage "Why?" queue. */
export interface WhyReply {
  id: string;
  text: string;
  done: boolean;
}

/** The id is derived from the old one, so moving the same item twice cannot duplicate it. */
export function radarFromWhy(w: WhyReply): Partial<RadarItem> | null {
  const item = radarFromText(String(w?.text ?? ""), "why_queue");
  if (!item) return null;
  // Old ids were Date.now() values.
  const t = Number(w.id);
  return { ...item, id: "why-" + w.id, status: w.done ? "resolved" : "open", created_at: t > 1.6e12 && t < 4e12 ? new Date(t).toISOString() : undefined };
}
