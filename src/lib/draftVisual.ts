import { readDraftVisual, removeUnusedVisual, rowsChanged, saveDraftVisual, upsertRow } from "./storage";
import type { Draft } from "./types";

/** Drafts from before v1.0 may hold a "visual:<template>…" note instead of a file. */
export function isVisualFile(path: string | null | undefined): path is string {
  return !!path && (path.startsWith("data:image/") || /\.png$/i.test(path));
}

const cache = new Map<string, Promise<string>>();
const MAX_CACHED = 40;

/** Image source for an attached visual. Rejects when the file is gone. */
export function loadVisual(path: string): Promise<string> {
  if (path.startsWith("data:")) return Promise.resolve(path);
  let hit = cache.get(path);
  if (!hit) {
    hit = readDraftVisual(path);
    hit.catch(() => cache.delete(path));
    cache.set(path, hit);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
  }
  return hit;
}

/** Drops the file once nothing points to it. Never fails the action that called it. */
export async function cleanVisual(path: string | null | undefined): Promise<void> {
  if (!isVisualFile(path) || path.startsWith("data:")) return;
  await removeUnusedVisual(path).catch(() => undefined);
}

/** Saves the PNG and points the draft at it. The image it replaces is deleted when nothing else uses it. */
export async function attachVisual(draft: Pick<Draft, "id" | "visual_path">, canvas: HTMLCanvasElement): Promise<Draft> {
  const path = await saveDraftVisual(draft.id, canvas);
  const saved = await upsertRow<Draft>("drafts", { id: draft.id, visual_path: path, updated_at: new Date().toISOString() });
  await cleanVisual(draft.visual_path);
  rowsChanged();
  return saved;
}

export async function detachVisual(draft: Pick<Draft, "id" | "visual_path">): Promise<void> {
  await upsertRow<Draft>("drafts", { id: draft.id, visual_path: null, updated_at: new Date().toISOString() });
  await cleanVisual(draft.visual_path);
  rowsChanged();
}

const VISUAL_DRAFT_KEY = "perch:visuals-draft-id";

/** Visuals opens with this draft selected as the one to attach to. */
export function setVisualTarget(draftId: number): void {
  sessionStorage.setItem(VISUAL_DRAFT_KEY, String(draftId));
}

export function takeVisualTarget(): string {
  const id = sessionStorage.getItem(VISUAL_DRAFT_KEY) ?? "";
  sessionStorage.removeItem(VISUAL_DRAFT_KEY);
  return id;
}
