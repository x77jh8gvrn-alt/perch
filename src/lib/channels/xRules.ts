/** X rules as plain values and pure helpers. Imports nothing, so spacing.ts and scorer.ts can share it. */

export const X_CHAR_LIMIT = 280;
export const X_PREMIUM_CHAR_LIMIT = 25000;
export const X_LINK_LENGTH = 23;
export const X_SPACING_HOURS = 4;
export const X_AUDITION_HOURS = 2;

export function xSearchUrl(query: string): string {
  return "https://x.com/search?q=" + encodeURIComponent(query) + "&src=typed_query&f=live";
}

export function xComposerUrl(text: string, options: { quoteUrl?: string | null } = {}): string {
  const quote = options.quoteUrl?.trim();
  return "https://x.com/intent/post?text=" + encodeURIComponent(text) + (quote ? "&url=" + encodeURIComponent(quote) : "");
}

export interface XPostRef {
  /** Without the @. Null for /i/status links. */
  handle: string | null;
  id: string;
}

export function parseXPostUrl(url: string | null | undefined): XPostRef | null {
  const m = (url ?? "").trim().match(/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:i\/(?:web\/)?|(\w{1,15})\/)status\/(\d+)/i);
  return m ? { handle: m[1] ?? null, id: m[2] } : null;
}

/** Epoch of X post ids (Snowflake). */
const X_EPOCH_MS = 1288834974657;

/** Publish time encoded in an X post id, or null when the id is not a plausible one. */
export function xPostTime(url: string | null | undefined, now: number = Date.now()): number | null {
  const ref = parseXPostUrl(url);
  if (!ref) return null;
  const ms = Number(BigInt(ref.id) >> 22n) + X_EPOCH_MS;
  // Ids from before November 2010 were sequential and carry no time.
  return ref.id.length >= 15 && ms <= now + 5 * 60 * 1000 ? ms : null;
}

/** "@Name", "name" or a profile link, normalized to "@name". Empty when it is not a handle. */
export function normalizeXHandle(value: string | null | undefined): string {
  const raw = (value ?? "").trim().replace(/^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "");
  return /^\w{1,15}$/.test(raw) ? "@" + raw.toLowerCase() : "";
}
