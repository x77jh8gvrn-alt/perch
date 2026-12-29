import { draftPillar } from "./studioView";
import { numberedThread } from "./thread";
import type { Draft, PostFormat, PublishedPost } from "./types";

export const POST_FORMATS: { id: PostFormat; label: string }[] = [
  { id: "text", label: "Text" },
  { id: "image", label: "Image" },
  { id: "quote", label: "Quote" },
  { id: "thread", label: "Thread" },
];

export function formatLabel(f: PostFormat | "" | undefined): string {
  return POST_FORMATS.find((x) => x.id === f)?.label ?? "Not set";
}

/** A draft's format: the chosen one, otherwise what the draft itself shows. */
export function draftFormat(d: Pick<Draft, "body" | "angle" | "visual_path" | "format">): PostFormat {
  if (d.format) return d.format;
  if (d.angle === "quote") return "quote";
  if (d.visual_path || d.angle?.startsWith("visual:")) return "image";
  return numberedThread(d.body) ? "thread" : "text";
}

/**
 * Posts with pillar and format filled in from the draft they came from, for posts published before those
 * columns existed. An imported post without a draft keeps an empty format: its text cannot tell whether
 * it had an image.
 */
export function resolvePosts(posts: PublishedPost[], drafts: Draft[]): PublishedPost[] {
  const byId = new Map(drafts.map((d) => [d.id, d]));
  return posts.map((p) => {
    const d = p.draft_id ? byId.get(p.draft_id) : undefined;
    const format = p.format || (d ? draftFormat(d) : p.visual_path ? "image" : numberedThread(p.body) ? "thread" : "");
    return { ...p, pillar: p.pillar || (d && draftPillar(d)) || "", format };
  });
}

/** The original of a V2, by Notegami id or X post id. */
export function findParent<T extends Pick<PublishedPost, "id" | "x_post_id">>(ref: string | null | undefined, posts: T[]): T | null {
  if (!ref) return null;
  return posts.find((p) => String(p.id) === ref) ?? posts.find((p) => p.x_post_id === ref) ?? null;
}

export interface IncomingPost {
  x_post_id: string | null;
  body: string;
  published_at: string | null;
}

const flat = (text: string) => text.replace(/https?:\/\/t\.co\/\w+/g, "").replace(/…\s*$/, "").replace(/\s+/g, " ").trim().toLowerCase();
const DAY = 86_400_000;

/**
 * The logged post an imported or synced one belongs to. A post marked published in Notegami has no X id yet,
 * so it is matched by its text and date. Without this a sync would add a second row and leave the pillar,
 * format and V2 link on the row without numbers.
 */
export function matchPost<T extends Pick<PublishedPost, "id" | "x_post_id" | "body" | "published_at">>(rows: T[], incoming: IncomingPost, taken: Set<number> = new Set()): T | null {
  const free = rows.filter((r) => !taken.has(r.id));
  const exact = incoming.x_post_id ? free.find((r) => r.x_post_id === incoming.x_post_id) : undefined;
  if (exact) return exact;
  const body = flat(incoming.body);
  if (!body) return null;
  const at = incoming.published_at ? new Date(incoming.published_at).getTime() : NaN;
  const same = free.filter((r) => {
    if (r.x_post_id && incoming.x_post_id) return false;
    const other = flat(r.body);
    // X and Grok cut long posts, so a long shared beginning counts as the same text.
    const short = Math.min(body.length, other.length);
    if (body !== other && !(short >= 40 && body.slice(0, short) === other.slice(0, short))) return false;
    const gap = Math.abs(new Date(r.published_at).getTime() - at);
    return Number.isNaN(gap) || gap <= 2 * DAY;
  });
  return same.sort((a, b) => Math.abs(new Date(a.published_at).getTime() - at) - Math.abs(new Date(b.published_at).getTime() - at))[0] ?? null;
}
