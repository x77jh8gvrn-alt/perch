import { syncIdeaForDraft } from "./ideas";
import { listRows, notify, openExternal, publishToX, rowsChanged, upsertRow, type XPostInput } from "./storage";
import { activeChannel } from "./channels/xAdapter";
import { parseXPostUrl } from "./channels/xRules";
import { draftPillar } from "./studioView";
import { draftFormat } from "./postMeta";
import type { Draft, PublishedPost } from "./types";

/** Copies the draft and opens the channel's composer prefilled. This never posts anything. */
export async function copyAndOpenComposer(d: Pick<Draft, "body">): Promise<void> {
  await navigator.clipboard.writeText(d.body).catch(() => undefined);
  await openExternal(activeChannel.composerUrl(d.body));
}

/** What a published draft hands over to its post: text, pillar, format, visual and the link to the original of a V2. */
export function postFromDraft(d: Draft, at: string, xPostId: string | null = null): Partial<PublishedPost> {
  return {
    draft_id: d.id,
    ...(xPostId ? { x_post_id: xPostId } : {}),
    body: d.body,
    published_at: at,
    is_v2_candidate: 0,
    channel: d.channel || activeChannel.id,
    pillar: draftPillar(d) ?? "",
    format: draftFormat(d),
    parent_post_id: d.parent_post_id ?? null,
    visual_path: d.visual_path ?? null,
  };
}

/** Records the post, closes the draft and starts the audition window. Does nothing when it was already published. */
export async function publishDraft(id: number, xPostId: string | null = null): Promise<void> {
  const d = (await listRows<Draft>("drafts")).find((x) => x.id === id);
  if (!d || d.status === "published") return;
  const at = new Date().toISOString();
  await upsertRow<PublishedPost>("published_posts", postFromDraft(d, at, xPostId));
  await upsertRow<Draft>("drafts", { id: d.id, status: "published", updated_at: at });
  await syncIdeaForDraft(d.id, "published");
  rowsChanged();
  void notify("Posted. 2-hour audition window started", "Reply to early comments over the next 2 hours while the post is being tested.").catch(() => undefined);
}

// ---------- Optional direct publishing ----------

export interface DirectPlan {
  post: XPostInput;
  /** Text of the first reply, from the first-reply companion field. Empty on quote drafts. */
  firstReply: string;
  /** The draft is a quote, but no X post is linked to it. */
  quoteMissing: boolean;
}

/** Exactly what direct publishing would send for a draft. The confirmation shows this and nothing else is sent. */
export function directPlan(d: Pick<Draft, "body" | "angle" | "source_url">): DirectPlan {
  const quote = d.angle === "quote";
  const quoteId = quote ? parseXPostUrl(d.source_url)?.id ?? null : null;
  return {
    post: { text: d.body.trim(), reply_to_tweet_id: null, quote_tweet_id: quoteId },
    firstReply: quote ? "" : d.source_url?.trim() ?? "",
    quoteMissing: quote && !quoteId,
  };
}

export function xPostUrl(id: string): string {
  return "https://x.com/i/status/" + id;
}

export interface DirectResult {
  id: string;
  url: string;
  /** Things that went wrong after the post was already live. */
  warnings: string[];
}

const sending = new Set<number>();
/** Posts that went out but may not be recorded yet, so a second attempt never posts twice. */
const sent = new Map<number, string>();

/** Posts a saved draft to X once, then records it. Only call this from the confirmation dialog. */
export async function publishDraftToX(id: number, options: { firstReply: boolean }): Promise<DirectResult> {
  if (sending.has(id)) throw new Error("This draft is already being published.");
  sending.add(id);
  try {
    const d = (await listRows<Draft>("drafts")).find((x) => x.id === id);
    if (!d) throw new Error("This draft was deleted. Nothing was posted.");
    if (d.status === "published") throw new Error("This draft is already published. Nothing was posted.");
    const plan = directPlan(d);
    const warnings: string[] = [];
    const again = sent.get(id);
    const xId = again ?? (await publishToX(plan.post)).id;
    sent.set(id, xId);
    try {
      await publishDraft(id, xId);
    } catch (e) {
      warnings.push("The post is live, but Notegami could not record it: " + message(e) + " Use Mark published on this draft.");
    }
    if (!again && options.firstReply && plan.firstReply) {
      try {
        await publishToX({ text: plan.firstReply, reply_to_tweet_id: xId, quote_tweet_id: null });
      } catch (e) {
        warnings.push("The post is live, but the first reply was not confirmed: " + message(e));
      }
    }
    return { id: xId, url: xPostUrl(xId), warnings };
  } finally {
    sending.delete(id);
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
