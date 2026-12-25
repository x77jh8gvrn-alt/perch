export const V2_MULTIPLIER = 5;

export function median(values: number[]): number {
  const nums = values.filter((v) => Number.isFinite(v)).slice().sort((a, b) => a - b);
  if (!nums.length) return 0;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

export interface ViewPost {
  id: number;
  views: number | null;
}

export function medianViews(posts: ViewPost[]): number {
  return median(posts.map((p) => p.views).filter((v): v is number => v !== null && v !== undefined));
}

export interface V2Candidate<T extends ViewPost> {
  post: T;
  multiple: number;
}

/** 5x-Median V2 Rule: posts with views at or above 5x the median views. */
export function detectV2Candidates<T extends ViewPost>(posts: T[], multiplier = V2_MULTIPLIER): V2Candidate<T>[] {
  const med = medianViews(posts);
  if (med <= 0) return [];
  return posts
    .filter((p) => p.views !== null && p.views !== undefined && p.views >= multiplier * med)
    .map((p) => ({ post: p, multiple: (p.views as number) / med }))
    .sort((a, b) => b.multiple - a.multiple);
}

/** Splits one CSV line, honoring quoted fields and escaped quotes. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function splitCsvRecords(text: string): string[] {
  const records: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      quoted = !quoted;
      cur += ch;
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      if (cur.trim()) records.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) records.push(cur);
  return records;
}

export interface ImportedPost {
  x_post_id: string | null;
  body: string;
  published_at: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  bookmarks: number | null;
}

const ALIASES: Record<keyof Omit<ImportedPost, never>, string[]> = {
  x_post_id: ["post id", "tweet id", "id", "post_id", "tweet_id"],
  body: ["post text", "tweet text", "text", "post", "content"],
  published_at: ["time", "date", "posted", "created at", "published", "timestamp"],
  views: ["impressions", "views", "impression"],
  likes: ["likes", "like", "favorites"],
  replies: ["replies", "reply", "comments"],
  reposts: ["reposts", "retweets", "repost", "shares"],
  bookmarks: ["bookmarks", "bookmark", "saves"],
};

function toNumber(v: string | undefined): number | null {
  if (v === undefined) return null;
  const cleaned = v.replace(/[,\s]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function toIso(v: string | undefined): string | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Parses an X analytics post export (content CSV). Unknown columns are ignored. */
export function parseAnalyticsCsv(text: string): { posts: ImportedPost[]; skipped: number } {
  const clean = text.replace(/^\uFEFF/, "");
  const records = splitCsvRecords(clean);
  if (records.length < 2) return { posts: [], skipped: 0 };
  const headers = splitCsvLine(records[0]).map((h) => h.toLowerCase());
  const index: Partial<Record<keyof ImportedPost, number>> = {};
  (Object.keys(ALIASES) as (keyof ImportedPost)[]).forEach((key) => {
    // Prefer aliases in priority order, so "Reposts" wins over "Shares".
    for (const alias of ALIASES[key]) {
      const i = headers.indexOf(alias);
      if (i >= 0) {
        index[key] = i;
        break;
      }
    }
  });
  const posts: ImportedPost[] = [];
  let skipped = 0;
  for (const rec of records.slice(1)) {
    const cells = splitCsvLine(rec);
    const get = (k: keyof ImportedPost) => (index[k] === undefined ? undefined : cells[index[k] as number]);
    const published = toIso(get("published_at"));
    if (!published) {
      skipped++;
      continue;
    }
    const link = cells.find((c) => /\/status\/\d+/.test(c));
    const idFromLink = link?.match(/\/status\/(\d+)/)?.[1] ?? null;
    posts.push({
      x_post_id: get("x_post_id") || idFromLink,
      body: get("body") ?? "",
      published_at: published,
      views: toNumber(get("views")),
      likes: toNumber(get("likes")),
      replies: toNumber(get("replies")),
      reposts: toNumber(get("reposts")),
      bookmarks: toNumber(get("bookmarks")),
    });
  }
  return { posts, skipped };
}

export interface FollowerPoint {
  day: string;
  followers: number;
}

export function followerSeries(rows: { day: string; followers: number | null }[]): FollowerPoint[] {
  return rows
    .filter((r): r is { day: string; followers: number } => r.followers !== null && r.followers !== undefined)
    .map((r) => ({ day: r.day, followers: r.followers }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

export function followerChange(series: FollowerPoint[]): number {
  if (series.length < 2) return 0;
  return series[series.length - 1].followers - series[0].followers;
}

/** Monday of the week containing the date, as YYYY-MM-DD. */
export function weekStart(d: Date = new Date()): string {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (copy.getDay() + 6) % 7;
  copy.setDate(copy.getDate() - dow);
  const m = String(copy.getMonth() + 1).padStart(2, "0");
  return copy.getFullYear() + "-" + m + "-" + String(copy.getDate()).padStart(2, "0");
}
