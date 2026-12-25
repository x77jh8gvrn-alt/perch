import type { GrokScoutPost } from "./storage";
import type { ScoutItem } from "./types";
import type { Pillar } from "./plans";
import { AUDITION_HOURS, HOUR_MS, MOVING_TRAIN_HOURS, hoursSince, isExpired } from "./spacing";
import { normalizeXHandle, parseXPostUrl, xPostTime } from "./channels/xRules";

export const AUTO_REFRESH_MS = 15 * 60 * 1000;
/** Views per hour that count as climbing fast. Watched accounts use the lower bar. */
export const ALERT_VPH = 5000;
export const ALERT_VPH_WATCHED = 2000;
export const ALERT_MIN_FIT = 60;

/** Very new posts are measured as if they were 15 minutes old, so a handful of early views is not "50K/h". */
const MIN_AGE_HOURS = 0.25;

/** Average views per hour at the moment the views were counted. */
export function velocityAt(views: number | null | undefined, postedAt: string | null | undefined, checkedAt: string | number): number | null {
  if (views === null || views === undefined) return null;
  const h = hoursSince(postedAt, new Date(checkedAt).getTime());
  return h === null || !Number.isFinite(h) ? null : Math.round(views / Math.max(h, MIN_AGE_HOURS));
}

/** Stored views do not grow with the clock, so velocity is taken at the last check rather than now. */
export function itemVelocity(item: Pick<ScoutItem, "views" | "posted_at" | "saved_at" | "views_per_hour">): number | null {
  return velocityAt(item.views, item.posted_at, item.saved_at) ?? item.views_per_hour ?? null;
}

export function compactNumber(n: number): string {
  const short = (v: number, unit: string) => (v >= 100 ? Math.round(v) : Math.round(v * 10) / 10) + unit;
  if (n >= 999_500) return short(n / 1_000_000, "M");
  if (n >= 1000) return short(n / 1000, "K");
  return String(Math.round(n));
}

export function velocityLabel(vph: number | null): string {
  return vph === null ? "Views unknown" : compactNumber(vph) + " views/h";
}

export interface Countdown {
  label: string;
  tone: "emerald" | "amber" | "slate";
  open: boolean;
}

/** Time left until a post's 2-hour audition mark. */
export function auditionCountdown(postedAt: string | null | undefined, now: number): Countdown {
  const age = hoursSince(postedAt, now);
  if (age === null) return { label: "Age unknown", tone: "slate", open: false };
  const left = Math.min(AUDITION_HOURS * HOUR_MS, AUDITION_HOURS * HOUR_MS - age * HOUR_MS);
  if (left <= 0) return { label: "Past " + AUDITION_HOURS + "h", tone: "slate", open: false };
  const mins = Math.max(1, Math.ceil(left / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const text = h > 0 ? h + "h" + (m ? " " + m + "m" : "") : m + "m";
  return { label: text + " left", tone: mins > 45 ? "emerald" : "amber", open: true };
}

/** "14:32" until the next automatic refresh. */
export function refreshCountdown(nextRunAt: number | null, now: number): string {
  if (nextRunAt === null) return "";
  const s = Math.max(0, Math.ceil((nextRunAt - now) / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

// ---------- Lane fit ----------

const STOP = new Set(
  "about across after also because been being comes could each every from have having here into just life like lived lives made make makes more most much only other over plus plain real same some such than that their them then there these they this those through turn very were what when where which while will with without your years".split(" "),
);

interface Term {
  text: string;
  /** Acronyms such as AI or EU match only in capitals. */
  exact: boolean;
}

function words(text: string): string[] {
  return text.match(/[\p{L}\p{N}]+/gu) ?? [];
}

function terms(text: string): Term[] {
  const out = new Map<string, Term>();
  for (const w of words(text)) {
    if (/^[A-Z]{2,3}$/.test(w)) out.set(w, { text: w, exact: true });
    else if (w.length >= 4 && !/^\d+$/.test(w) && !STOP.has(w.toLowerCase())) out.set(w.toLowerCase(), { text: w.toLowerCase(), exact: false });
  }
  return [...out.values()];
}

function hasTerm(t: Term, raw: Set<string>, lower: string[]): boolean {
  if (t.exact) return raw.has(t.text);
  // "Europe" and "European" match; words under 5 letters must match fully.
  return lower.some((w) => w === t.text || (Math.min(w.length, t.text.length) >= 5 && (w.startsWith(t.text) || t.text.startsWith(w))));
}

export interface PillarMatch {
  pillar: string;
  points: number;
  hits: string[];
  byLane: boolean;
}

/** Best pillar for a text. A lane named after a pillar wins over keywords. */
export function matchPillar(text: string, lane: string | null | undefined, pillars: Pillar[]): PillarMatch | null {
  const l = (lane ?? "").trim().toLowerCase();
  if (l) {
    const named = pillars.find((p) => p.name.toLowerCase() === l) ?? pillars.find((p) => l.length >= 4 && (p.name.toLowerCase().includes(l) || l.includes(p.name.toLowerCase())));
    if (named) return { pillar: named.name, points: 45, hits: [], byLane: true };
  }
  const list = words(text);
  const raw = new Set(list);
  const lower = list.map((w) => w.toLowerCase());
  let best: PillarMatch | null = null;
  for (const p of pillars) {
    const nameTerms = terms(p.name);
    const inName = nameTerms.filter((t) => hasTerm(t, raw, lower));
    const inDesc = terms(p.description).filter((t) => !nameTerms.some((n) => n.text === t.text) && hasTerm(t, raw, lower));
    const points = Math.min(40, inName.length * 14 + inDesc.length * 8);
    if (points > (best?.points ?? 0)) best = { pillar: p.name, points, hits: [...inName, ...inDesc].map((t) => t.text), byLane: false };
  }
  return best;
}

/** Search words and quoted phrases from saved X queries, without operators such as min_faves:100. */
export function queryKeywords(queries: string[]): string[] {
  const out = new Set<string>();
  for (const q of queries) {
    const rest = q
      .replace(/"([^"]+)"/g, (_, phrase: string) => {
        out.add(phrase.trim().toLowerCase());
        return " ";
      })
      .replace(/-?\b\w+:\S+/g, " ")
      .replace(/\b(?:OR|AND|NOT)\b/g, " ");
    for (const w of words(rest)) if (w.length >= 3) out.add(w.toLowerCase());
  }
  out.delete("");
  return [...out];
}

export interface LaneFitContext {
  pillars: Pillar[];
  keywords: string[];
  watched: Set<string>;
  now: number;
}

export interface LaneFit {
  score: number;
  pillar: string | null;
  watched: boolean;
  reason: string;
}

type FitItem = Pick<ScoutItem, "body" | "author" | "lane" | "views" | "posted_at" | "saved_at" | "views_per_hour">;

/** 0-100: pillar match 45, saved-query keywords 10, velocity 25, freshness 10, watched account 10. */
export function laneFit(item: FitItem, ctx: LaneFitContext): LaneFit {
  const match = matchPillar(item.body, item.lane, ctx.pillars);
  const hay = " " + words(item.body).join(" ").toLowerCase() + " ";
  const keywords = ctx.keywords.filter((k) => hay.includes(" " + words(k).join(" ") + " "));
  const vph = itemVelocity(item);
  const speed = vph && vph > 100 ? Math.min(25, 12.5 * Math.log10(vph / 100)) : 0;
  const age = hoursSince(item.posted_at, ctx.now);
  const fresh = age === null ? 0 : age < MOVING_TRAIN_HOURS ? 10 : age < 6 ? 6 : age < 24 ? 3 : 0;
  const watched = ctx.watched.has(normalizeXHandle(item.author));
  const score = Math.round((match?.points ?? 0) + Math.min(10, keywords.length * 5) + speed + fresh + (watched ? 10 : 0));

  const parts: string[] = [];
  if (match?.byLane) parts.push("fits " + match.pillar);
  else if (match) parts.push("mentions " + match.hits.slice(0, 3).join(", ") + " (" + match.pillar + ")");
  else if (keywords.length) parts.push("matches your saved search for " + keywords.slice(0, 2).join(", "));
  if (watched) parts.push("from an account you watch");
  if (vph !== null && vph >= 1000) parts.push("gaining " + velocityLabel(vph));
  if (age !== null && age < MOVING_TRAIN_HOURS) parts.push("still in its first " + MOVING_TRAIN_HOURS + " hours");
  const text = parts.join(", ");
  const reason = text ? text.charAt(0).toUpperCase() + text.slice(1) + "." : "No match with your pillars or saved searches.";
  return { score, pillar: match?.pillar ?? null, watched, reason };
}

export function fitTone(score: number): "emerald" | "cyan" | "amber" | "slate" {
  return score >= 75 ? "emerald" : score >= 50 ? "cyan" : score >= 25 ? "amber" : "slate";
}

export type RadarSort = "fit" | "velocity" | "newest";

export interface RadarPost {
  item: ScoutItem;
  fit: LaneFit;
  vph: number | null;
}

export function radarPosts(items: ScoutItem[], ctx: LaneFitContext, opts: { sort: RadarSort; showExpired: boolean }): RadarPost[] {
  const time = (i: ScoutItem) => new Date(i.posted_at ?? i.saved_at).getTime() || 0;
  return items
    .filter((i) => opts.showExpired || !isExpired(i.posted_at ?? i.saved_at, ctx.now))
    .map((item) => ({ item, fit: laneFit(item, ctx), vph: itemVelocity(item) }))
    .sort((a, b) => {
      if (opts.sort === "newest") return time(b.item) - time(a.item);
      // Posts still inside the 2-hour window always come first.
      const open = Number(auditionCountdown(b.item.posted_at, ctx.now).open) - Number(auditionCountdown(a.item.posted_at, ctx.now).open);
      if (open) return open;
      const byFit = b.fit.score - a.fit.score;
      const byVph = (b.vph ?? 0) - (a.vph ?? 0);
      return opts.sort === "fit" ? byFit || byVph : byVph || byFit;
    });
}

// ---------- Importing Grok results ----------

export interface ScoutImport {
  inserts: Omit<ScoutItem, "id">[];
  updates: (Partial<ScoutItem> & { id: number })[];
}

function sameKey(url: string | null | undefined): string {
  const post = parseXPostUrl(url);
  return post ? "x:" + post.id : (url ?? "").trim();
}

/** Splits Grok results into new inbox rows and fresh view counts for posts already in the inbox. */
export function planScoutImport(existing: ScoutItem[], posts: GrokScoutPost[], now: number, fallbackLane: string | null = null): ScoutImport {
  const nowIso = new Date(now).toISOString();
  const known = new Map(existing.filter((e) => e.source === "train" && e.url).map((e) => [sameKey(e.url), e]));
  const seen = new Set<string>();
  const out: ScoutImport = { inserts: [], updates: [] };
  for (const p of posts) {
    const key = sameKey(p.url);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    // The post id carries the exact publish time. Without one, an unknown time stays unknown.
    const claimed = p.posted_at ? new Date(p.posted_at).getTime() : NaN;
    const time = xPostTime(p.url, now) ?? (Number.isFinite(claimed) && claimed <= now + 5 * 60 * 1000 ? claimed : null);
    const posted = time === null ? null : new Date(time).toISOString();
    const old = key ? known.get(key) : undefined;
    if (old) {
      if (p.views !== null) out.updates.push({ id: old.id, views: p.views, views_per_hour: velocityAt(p.views, old.posted_at ?? posted, nowIso), posted_at: old.posted_at ?? posted, saved_at: nowIso });
      continue;
    }
    const urlHandle = parseXPostUrl(p.url)?.handle;
    const handle = p.handle ? "@" + p.handle.replace(/^@/, "") : urlHandle ? "@" + urlHandle : p.author;
    out.inserts.push({
      profile_id: 1,
      source: "train",
      url: p.url || null,
      author: handle || null,
      body: p.summary,
      posted_at: posted,
      views: p.views,
      views_per_hour: velocityAt(p.views, posted, nowIso),
      lane: p.lane || fallbackLane,
      saved_at: nowIso,
      why: p.why_it_matters ?? "",
      quote_angle: p.suggested_quote_angle ?? "",
      original_angle: p.suggested_original_angle ?? "",
    });
  }
  return out;
}

/** Stable key used to alert only once per post. */
export function alertKey(item: Pick<ScoutItem, "id" | "url">): string {
  return sameKey(item.url) || "id:" + item.id;
}

/** Posts worth a notification: under 2 hours old, climbing fast, and watched or a strong lane match. */
export function climbingAlerts(items: ScoutItem[], ctx: LaneFitContext, alreadyAlerted: Set<string>): RadarPost[] {
  return radarPosts(items, ctx, { sort: "velocity", showExpired: false }).filter(({ item, fit, vph }) => {
    if (!auditionCountdown(item.posted_at, ctx.now).open || vph === null || alreadyAlerted.has(alertKey(item))) return false;
    return fit.watched ? vph >= ALERT_VPH_WATCHED : vph >= ALERT_VPH && fit.pillar !== null && fit.score >= ALERT_MIN_FIT;
  });
}

export function alertMessage(posts: RadarPost[], now: number): { title: string; body: string } | null {
  const top = posts[0];
  if (!top) return null;
  const more = posts.length > 1 ? " Plus " + (posts.length - 1) + " more in Scout." : "";
  return {
    title: (top.item.author ?? "A post in your lane") + " is climbing: " + velocityLabel(top.vph),
    body: auditionCountdown(top.item.posted_at, now).label + ". " + top.fit.reason + more,
  };
}

export function watchedHandles(items: ScoutItem[]): string[] {
  return [...new Set(items.filter((i) => i.source === "watchlist").map((i) => normalizeXHandle(i.author ?? i.body)).filter(Boolean))];
}
