import { X_AUDITION_HOURS, X_SPACING_HOURS } from "./channels/xRules";

export const HOUR_MS = 60 * 60 * 1000;
export const SPACING_HOURS = X_SPACING_HOURS;
export const AUDITION_HOURS = X_AUDITION_HOURS;
export const REPLY_CAP = 80;
export const EXPIRY_HOURS = 48;
export const MOVING_TRAIN_HOURS = X_AUDITION_HOURS;

function toMs(value: string | number | Date): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

/** Most recent publish time among posts, or null when nothing is published. */
export function latestPublishedAt(publishedAt: (string | null | undefined)[]): number | null {
  const times = publishedAt
    .filter((v): v is string => Boolean(v))
    .map((v) => toMs(v))
    .filter((t) => Number.isFinite(t));
  return times.length ? Math.max(...times) : null;
}

export interface SpacingStatus {
  safe: boolean;
  lastPublishedAt: number | null;
  nextSafeAt: number | null;
  remainingMs: number;
}

/** 4-hour author-diversity spacing guard. */
export function spacingStatus(publishedAt: (string | null | undefined)[], now: number = Date.now()): SpacingStatus {
  const last = latestPublishedAt(publishedAt.filter((v) => v && toMs(v) <= now));
  if (last === null) return { safe: true, lastPublishedAt: null, nextSafeAt: null, remainingMs: 0 };
  const nextSafeAt = last + SPACING_HOURS * HOUR_MS;
  const remainingMs = Math.max(0, nextSafeAt - now);
  return { safe: remainingMs === 0, lastPublishedAt: last, nextSafeAt, remainingMs };
}

/** True when a candidate time sits less than 4 hours from any published post. */
export function collidesWithSpacing(
  candidate: string | number | Date,
  publishedAt: (string | null | undefined)[],
  ignoreWithinMs = 0,
): boolean {
  const c = toMs(candidate);
  return publishedAt.some((p) => {
    if (!p) return false;
    const t = toMs(p);
    if (!Number.isFinite(t)) return false;
    const diff = Math.abs(c - t);
    return diff > ignoreWithinMs && diff < SPACING_HOURS * HOUR_MS;
  });
}

export interface AuditionStatus {
  active: boolean;
  endsAt: number;
  remainingMs: number;
  progress: number;
}

/** 2-hour small-account audition window that starts when a post is published. */
export function auditionStatus(publishedAt: string | number | Date, now: number = Date.now()): AuditionStatus {
  const start = toMs(publishedAt);
  const endsAt = start + AUDITION_HOURS * HOUR_MS;
  const remainingMs = Math.max(0, endsAt - now);
  const elapsed = Math.min(AUDITION_HOURS * HOUR_MS, Math.max(0, now - start));
  return {
    active: now >= start && remainingMs > 0,
    endsAt,
    remainingMs,
    progress: elapsed / (AUDITION_HOURS * HOUR_MS),
  };
}

export function hoursSince(iso: string | null | undefined, now: number = Date.now()): number | null {
  if (!iso) return null;
  const t = toMs(iso);
  if (!Number.isFinite(t)) return null;
  return (now - t) / HOUR_MS;
}

/** A moving-train post is under 2 hours old. */
export function isMovingTrain(postedAt: string | null | undefined, now: number = Date.now()): boolean {
  const h = hoursSince(postedAt, now);
  return h !== null && h >= 0 && h < MOVING_TRAIN_HOURS;
}

/** Posts older than 48 hours have expired from the feed. */
export function isExpired(postedAt: string | null | undefined, now: number = Date.now()): boolean {
  const h = hoursSince(postedAt, now);
  return h !== null && h >= EXPIRY_HOURS;
}

export function viewsPerHour(views: number | null | undefined, postedAt: string | null | undefined, now: number = Date.now()): number | null {
  if (views === null || views === undefined) return null;
  const h = hoursSince(postedAt, now);
  if (h === null) return null;
  return views / Math.max(h, 1 / 60);
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
}

export function localDay(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

export function replyCapStatus(repliesSent: number, cap: number = REPLY_CAP): { remaining: number; ratio: number; overCap: boolean; nearCap: boolean } {
  const limit = cap > 0 ? cap : REPLY_CAP;
  const remaining = Math.max(0, limit - repliesSent);
  return {
    remaining,
    ratio: Math.min(1, repliesSent / limit),
    overCap: repliesSent >= limit,
    nearCap: repliesSent >= limit * 0.8 && repliesSent < limit,
  };
}
