import { findParent } from "./postMeta";
import { listRows, rowsChanged, upsertRow } from "./storage";
import type { StudioSeed } from "./studioSeed";
import type { Draft, PublishedPost } from "./types";
import { firstLine } from "./scorer";
import { manualExpand, manualHooks } from "./writer";

/** Ways to use a published post again. Each one keeps parent_post_id, so Measure can compare the result. */

function results(p: PublishedPost, multiple: number | null): string {
  if (p.views === null || p.views === undefined) return "";
  return p.views.toLocaleString("en-US") + " views" + (multiple !== null && multiple >= 1.5 ? ", " + multiple.toFixed(1) + "× the median" : "");
}

/** The unpublished V2 of a post, so pressing Draft V2 twice opens the same draft. */
export function openV2<T extends Pick<Draft, "angle" | "status" | "parent_post_id">>(p: PublishedPost, drafts: T[]): T | undefined {
  return drafts.find((d) => d.angle === "v2" && d.status !== "published" && findParent(d.parent_post_id, [p]) !== null);
}

export function v2Draft(p: PublishedPost, nowIso: string): Partial<Draft> {
  return { body: p.body, angle: "v2", status: "draft", channel: p.channel || "x", pillar: p.pillar ?? "", format: p.format ?? "", parent_post_id: String(p.id), created_at: nowIso, updated_at: nowIso };
}

/** Creates the linked V2 draft, or finds the one already started. Returns its id. */
export async function draftV2(p: PublishedPost): Promise<number> {
  const existing = openV2(p, await listRows<Draft>("drafts"));
  if (existing) return existing.id;
  const d = await upsertRow<Draft>("drafts", { ...v2Draft(p, new Date().toISOString()) });
  await upsertRow<PublishedPost>("published_posts", { id: p.id, is_v2_candidate: 1 });
  rowsChanged();
  return d.id;
}

/** Same post, new first line. Nothing is saved until you save it in Studio. */
export function rewriteSeed(p: PublishedPost, multiple: number | null): StudioSeed {
  const hook = firstLine(p.body);
  const got = results(p, multiple);
  return {
    label: "Rewrite with a new hook",
    context: "The original opened with “" + hook + "”" + (got ? " and got " + got : "") + ". Keep the point and replace the first line. Pick a hook below, write your own, or brainstorm five with AI.",
    idea: p.body,
    // The first pattern is the old hook itself.
    hooks: manualHooks(hook).slice(1),
    body: p.body,
    pillar: p.pillar ?? "",
    parent_post_id: String(p.id),
  };
}

/** Opens the post in 1 Idea = 5 Posts. All five drafts keep the link when they are saved. */
export function splitSeed(p: PublishedPost, multiple: number | null): StudioSeed {
  const got = results(p, multiple);
  return {
    label: "Split into 5 posts",
    context: "Five angles on a post" + (got ? " that got " + got : "") + ". Edit them below or press Split with AI, then save them all to the queue.",
    idea: p.body,
    split: true,
    pillar: p.pillar ?? "",
    parent_post_id: String(p.id),
  };
}

export const splitFor = (seed: StudioSeed | null) => (seed?.split && seed.idea ? manualExpand(seed.idea) : []);
