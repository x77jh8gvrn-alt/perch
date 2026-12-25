/** What another tab hands to Studio when it opens it. Read once, when Studio mounts. */
export interface StudioSeed {
  body?: string;
  source_url?: string | null;
  context?: string;
  /** Where the context came from, shown above the lab. */
  label?: string;
  /** Text for the Idea field. Defaults to the context. */
  idea?: string;
  /** Hook options to start from. */
  hooks?: string[];
  /** Opens 1 Idea = 5 Posts with the idea already split. */
  split?: boolean;
  angle?: string;
  pillar?: string;
  /** The published post this draft repeats. */
  parent_post_id?: string;
  /** ISO time of the posting slot this draft is for. */
  planned_at?: string;
}

const SEED_KEY = "perch:studio-seed";
const DRAFT_KEY = "perch:studio-draft-id";

export function takeStudioSeed(): StudioSeed | null {
  const raw = sessionStorage.getItem(SEED_KEY);
  if (!raw) return null;
  sessionStorage.removeItem(SEED_KEY);
  try {
    return JSON.parse(raw) as StudioSeed;
  } catch {
    return null;
  }
}

/** Studio opens with this seed, and with this draft when an id is given. */
export function setStudioSeed(seed: StudioSeed | null, draftId?: number): void {
  if (seed) sessionStorage.setItem(SEED_KEY, JSON.stringify(seed));
  else sessionStorage.removeItem(SEED_KEY);
  if (draftId === undefined) sessionStorage.removeItem(DRAFT_KEY);
  else sessionStorage.setItem(DRAFT_KEY, String(draftId));
}
