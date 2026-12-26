import { parseXPostUrl, xPostTime } from "./channels/xRules";
import { velocityAt } from "./scoutView";
import type { FetchedPost } from "./storage";
import type { ScoutItem } from "./types";

/** Fields of the "Add a post you spotted" card. postedAt is a datetime-local value. */
export interface CaptureFields {
  url: string;
  author: string;
  body: string;
  postedAt: string;
  views: string;
  lane: string;
}

export const EMPTY_CAPTURE: CaptureFields = { url: "", author: "", body: "", postedAt: "", views: "", lane: "" };

/** Puts what was read from X into the fields. Anything typed by hand is kept. */
export function fillCapture(f: CaptureFields, post: FetchedPost): CaptureFields {
  return {
    ...f,
    author: f.author.trim() || (post.handle ? "@" + post.handle : ""),
    body: f.body.trim() ? f.body : post.text,
    views: f.views || (post.views !== null ? String(post.views) : ""),
  };
}

/** The saved post with the same X id, so pasting a link twice updates it instead of adding it again. */
export function findSpotted(url: string, items: ScoutItem[]): ScoutItem | null {
  const id = parseXPostUrl(url)?.id;
  return id ? items.find((i) => i.source === "train" && parseXPostUrl(i.url)?.id === id) ?? null : null;
}

/** Row for the radar. The time comes from the edited field, then X, then the link, then now. */
export function captureRow(f: CaptureFields, post: FetchedPost | null, existing: ScoutItem | null, now: number): Partial<ScoutItem> {
  const nowIso = new Date(now).toISOString();
  const ref = parseXPostUrl(f.url);
  const linkTime = xPostTime(f.url, now);
  const posted = f.postedAt ? new Date(f.postedAt).toISOString() : post?.posted_at ?? (linkTime ? new Date(linkTime).toISOString() : existing?.posted_at ?? nowIso);
  const typed = f.views.trim() ? Number(f.views) : NaN;
  const views = Number.isFinite(typed) && typed >= 0 ? Math.round(typed) : existing?.views ?? null;
  const author = f.author.trim() || (ref?.handle ? "@" + ref.handle : "");
  return {
    ...(existing ? { id: existing.id } : {}),
    source: "train",
    url: post?.url || f.url.trim() || null,
    author: author || existing?.author || null,
    body: f.body.trim() || existing?.body || "",
    posted_at: posted,
    views,
    views_per_hour: velocityAt(views, posted, nowIso),
    lane: f.lane || existing?.lane || null,
    saved_at: nowIso,
  };
}
