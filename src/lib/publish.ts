import { syncIdeaForDraft } from "./ideas";
import { listRows, notify, openExternal, rowsChanged, upsertRow } from "./storage";
import { activeChannel } from "./channels/xAdapter";
import { draftPillar } from "./studioView";
import { draftFormat } from "./postMeta";
import type { Draft, PublishedPost } from "./types";

/** Copies the draft and opens the channel's composer prefilled. Perch never posts by itself. */
export async function copyAndOpenComposer(d: Pick<Draft, "body">): Promise<void> {
  await navigator.clipboard.writeText(d.body).catch(() => undefined);
  await openExternal(activeChannel.composerUrl(d.body));
}

/** What a published draft hands over to its post: text, pillar, format, visual and the link to the original of a V2. */
export function postFromDraft(d: Draft, at: string): Partial<PublishedPost> {
  return {
    draft_id: d.id,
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
export async function publishDraft(id: number): Promise<void> {
  const d = (await listRows<Draft>("drafts")).find((x) => x.id === id);
  if (!d || d.status === "published") return;
  const at = new Date().toISOString();
  await upsertRow<PublishedPost>("published_posts", postFromDraft(d, at));
  await upsertRow<Draft>("drafts", { id: d.id, status: "published", updated_at: at });
  await syncIdeaForDraft(d.id, "published");
  rowsChanged();
  void notify("Posted. 2-hour audition window started", "Reply to early comments over the next 2 hours while the post is being tested.").catch(() => undefined);
}
