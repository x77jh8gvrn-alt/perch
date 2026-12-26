import type { Draft, FeedItem, Idea, IdeaSource, IdeaStatus, PublishedPost, RadarItem, ScoutItem } from "./types";
import { parseXPostUrl } from "./channels/xRules";
import { listIdeas, updateIdeaStatus, upsertIdea, upsertRow } from "./storage";

export const IDEA_STATUSES: { id: IdeaStatus; label: string; tone: "slate" | "amber" | "emerald" | "cyan" }[] = [
  { id: "idea", label: "Idea", tone: "slate" },
  { id: "drafting", label: "Drafting", tone: "amber" },
  { id: "ready", label: "Ready", tone: "emerald" },
  { id: "posted", label: "Posted", tone: "cyan" },
];

export const IDEA_SOURCES: { id: IdeaSource; label: string }[] = [
  { id: "scout", label: "Scout" },
  { id: "rss", label: "RSS" },
  { id: "reply", label: "Reply" },
  { id: "measure", label: "Measure" },
  { id: "quick-capture", label: "Quick Capture" },
  { id: "manual", label: "Manual" },
];

export function sourceLabel(source: IdeaSource): string {
  return IDEA_SOURCES.find((s) => s.id === source)?.label ?? source;
}

export type IdeaInput = Partial<Omit<Idea, "id" | "created_at" | "updated_at">> & { title: string };

const TITLE_MAX = 140;

function clip(text: string, max = TITLE_MAX): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd() + "…";
}

/** First line becomes the title. Whatever does not fit in the title is kept in the notes. */
function splitTitle(text: string): { title: string; rest: string } {
  const trimmed = text.trim();
  const [first, ...others] = trimmed.split("\n");
  const title = clip(first);
  return { title, rest: title.endsWith("…") && !first.trim().endsWith("…") ? trimmed : others.join("\n").trim() };
}

function joinNotes(...parts: (string | null | undefined)[]): string {
  return parts.map((p) => (p ?? "").trim()).filter(Boolean).join("\n\n");
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"]+/i;

/** Readable title for a bare link. */
export function titleFromUrl(url: string): string {
  const post = parseXPostUrl(url);
  if (post) return post.handle ? "Post by @" + post.handle : "Post on X";
  try {
    const u = new URL(url);
    const slug = u.pathname.split("/").filter(Boolean).pop() ?? "";
    const words = decodeURIComponent(slug).replace(/\.\w{2,5}$/, "").replace(/[-_]+/g, " ").trim();
    const host = u.hostname.replace(/^www\./, "");
    return /[a-z]{3}/i.test(words) ? clip(words.charAt(0).toUpperCase() + words.slice(1)) : host;
  } catch {
    return clip(url);
  }
}

/** Turns pasted text into an idea. A link moves to source_url and the rest becomes title and notes. */
export function ideaFromCapture(input: { text: string; notes?: string; pillar?: string }): IdeaInput | null {
  const raw = input.text.trim();
  if (!raw) return null;
  const url = (raw.match(URL_IN_TEXT)?.[0] ?? "").replace(/[.,;:!?)\]]+$/, "");
  const text = url ? raw.replace(url, "").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([.,;:!?])/g, "$1").trim() : raw;
  const { title, rest } = /[\p{L}\p{N}]/u.test(text) ? splitTitle(text) : { title: titleFromUrl(url), rest: "" };
  return { title, notes: joinNotes(rest, input.notes), pillar: input.pillar ?? "", source: "quick-capture", source_url: url, status: "idea" };
}

/** The headline stays exactly as published; the article link goes to source_url. */
export function ideaFromFeed(item: FeedItem, pillar = ""): IdeaInput {
  return { title: item.title.trim() || titleFromUrl(item.link), notes: item.summary?.trim() ?? "", pillar, source: "rss", source_url: item.link, status: "idea" };
}

export function ideaFromScout(item: Pick<ScoutItem, "body" | "author" | "url" | "why" | "quote_angle">, pillar = ""): IdeaInput {
  const { title, rest } = splitTitle(item.body || titleFromUrl(item.url ?? ""));
  return {
    title,
    notes: joinNotes(rest, item.author ? "From " + item.author : "", item.quote_angle ? "Angle: " + item.quote_angle : "", item.why ? "Why: " + item.why : ""),
    pillar,
    source: "scout",
    source_url: item.url ?? "",
    status: "idea",
  };
}

export function ideaFromRadar(item: Pick<RadarItem, "excerpt" | "author_handle" | "post_url" | "suggested_angle">, pillar = ""): IdeaInput {
  const { title, rest } = splitTitle(item.excerpt);
  return {
    title,
    notes: joinNotes(rest, item.author_handle ? "Reply to " + item.author_handle : "", item.suggested_angle ? "Angle: " + item.suggested_angle : ""),
    pillar,
    source: "reply",
    source_url: item.post_url,
    status: "idea",
  };
}

/** A post worth repeating. The link lets a draft made from the idea be compared with the original. */
export function ideaFromPost(p: Pick<PublishedPost, "body" | "pillar" | "x_post_id">): IdeaInput {
  const { title, rest } = splitTitle(p.body.trim() || "Post without text");
  return { title, notes: rest, pillar: p.pillar ?? "", source: "measure", source_url: p.x_post_id ? "https://x.com/i/status/" + p.x_post_id : "", status: "idea" };
}

export interface IdeaFilter {
  pillar: string;
  source: IdeaSource | "all";
  query: string;
}

export function filterIdeas(ideas: Idea[], f: IdeaFilter): Idea[] {
  const words = f.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return ideas.filter((i) => {
    if (f.pillar && i.pillar !== f.pillar) return false;
    if (f.source !== "all" && i.source !== f.source) return false;
    const hay = [i.title, i.notes, i.pillar, i.source_url].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function groupIdeas(ideas: Idea[]): Record<IdeaStatus, Idea[]> {
  const out: Record<IdeaStatus, Idea[]> = { idea: [], drafting: [], ready: [], posted: [] };
  for (const i of ideas) (out[i.status] ?? out.idea).push(i);
  return out;
}

/** Ideas still to be written: untouched ones and those being drafted, newest first. */
export function openIdeas(ideas: Idea[]): Idea[] {
  return ideas.filter((i) => i.status === "idea" || i.status === "drafting").sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

/** Already saved from this link, so the same headline or post is not saved twice. */
export function savedSourceUrls(ideas: Idea[]): Set<string> {
  return new Set(ideas.map((i) => i.source_url).filter(Boolean));
}

/** The draft an idea points to, or null when there is none or it was deleted. */
export function linkedDraft<T extends { id: number }>(idea: Idea, drafts: T[]): T | null {
  return idea.linked_draft_id ? drafts.find((d) => String(d.id) === idea.linked_draft_id) ?? null : null;
}

/**
 * Opening text for a draft. Your own ideas start with title and notes. For Scout, RSS and Reply ideas the
 * notes hold research about someone else's post or article, so they stay out of the post itself.
 */
function draftBody(idea: Idea): string {
  if (idea.source === "scout" || idea.source === "rss" || idea.source === "reply") return idea.title;
  const clipped = idea.title.endsWith("…") && idea.notes.replace(/\s+/g, " ").startsWith(idea.title.slice(0, -1));
  return clipped ? idea.notes : joinNotes(idea.title, idea.notes);
}

/** Draft row for an idea. Studio shows source_url in the first-reply field, so links stay out of the post. */
export function draftFromIdea(idea: Idea, nowIso: string): Partial<Draft> {
  // An idea saved in Measure repeats one of your own posts, so it links to that post instead of quoting it.
  const original = idea.source === "measure" ? parseXPostUrl(idea.source_url)?.id ?? null : null;
  return {
    parent_post_id: original,
    body: draftBody(idea),
    status: "draft",
    channel: "x",
    pillar: idea.pillar,
    angle: idea.pillar ? "pillar:" + idea.pillar : null,
    idea_id: idea.id,
    source_url: original ? null : idea.source_url || null,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

/** Creates the Studio draft, links it, and moves the idea to Drafting. Returns the draft id. */
export async function turnIdeaIntoDraft(idea: Idea): Promise<number> {
  const draft = await upsertRow<Draft>("drafts", { ...draftFromIdea(idea, new Date().toISOString()) });
  await upsertIdea({ id: idea.id, title: idea.title, linked_draft_id: String(draft.id), status: "drafting" });
  return draft.id;
}

/** Text for Studio's idea field. */
export function ideaSeedText(idea: Pick<Idea, "title" | "notes">): string {
  return joinNotes(idea.title, idea.notes);
}

/** The idea Start Post opens: the one touched last, so an unfinished one is resumed. Null when none is open. */
export function topIdea(ideas: Idea[]): Idea | null {
  return openIdeas(ideas)[0] ?? null;
}

/** The idea's draft, created the first time. A published draft is not reopened: the idea gets a new one. */
export async function openIdeaDraft(idea: Idea, drafts: Draft[]): Promise<{ id: number; created: boolean }> {
  const linked = linkedDraft(idea, drafts);
  if (linked && linked.status !== "published") return { id: linked.id, created: false };
  return { id: await turnIdeaIntoDraft(idea), created: true };
}

export function ideaStatusForDraft(status: Draft["status"]): IdeaStatus {
  return status === "published" ? "posted" : status === "ready" ? "ready" : "drafting";
}

/** Keeps the board truthful when a linked draft changes status in Studio or Rhythm. */
export async function syncIdeaForDraft(draftId: number, status: Draft["status"]): Promise<void> {
  const next = ideaStatusForDraft(status);
  const idea = (await listIdeas()).find((i) => i.linked_draft_id === String(draftId));
  if (idea && idea.status !== next) await updateIdeaStatus(idea.id, next);
}
