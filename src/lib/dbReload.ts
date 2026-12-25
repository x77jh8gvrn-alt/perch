import { isTauri } from "./storage";

/** Tauri event emitted by the Rust core when another connection (e.g. perch-cli) commits to perch.db. */
export const DB_CHANGED_EVENT = "perch://db-changed";

export type Unlisten = () => void;

export interface DbChangeDeps {
  isTauri: () => boolean;
  listen: (event: string, handler: () => void) => Promise<Unlisten>;
}

const defaultDeps: DbChangeDeps = {
  isTauri,
  listen: async (event, handler) => {
    const api = await import("@tauri-apps/api/event");
    return api.listen(event, () => handler());
  },
};

/**
 * Calls onChange (debounced) whenever the database changes outside the web view.
 * Returns an unsubscribe function. No-op in the browser preview.
 */
export function subscribeDbChanges(onChange: () => void, debounceMs = 250, deps: DbChangeDeps = defaultDeps): Unlisten {
  if (!deps.isTauri()) return () => undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unlisten: Unlisten | null = null;
  let cancelled = false;
  deps
    .listen(DB_CHANGED_EVENT, () => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!cancelled) onChange();
      }, debounceMs);
    })
    .then((u) => {
      if (cancelled) u();
      else unlisten = u;
    })
    .catch(() => undefined);
  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
    timer = null;
    unlisten?.();
    unlisten = null;
  };
}
