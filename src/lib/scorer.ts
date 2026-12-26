import { X_CHAR_LIMIT, X_LINK_LENGTH, X_PREMIUM_CHAR_LIMIT } from "./channels/xRules";
import { collidesWithSpacing } from "./spacing";

export type CheckStatus = "pass" | "warn" | "fail";

export interface PreflightCheck {
  id: "length" | "rhythm" | "hashtags" | "links" | "spacing" | "hook";
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface PreflightResult {
  score: number;
  checks: PreflightCheck[];
  flags: string[];
}

export interface PreflightOptions {
  /** ISO timestamps of already published posts. */
  publishedAt?: (string | null | undefined)[];
  /** When the draft is planned to go out. Defaults to now. */
  plannedAt?: string | Date | null;
  now?: number;
  /** Standard post limit. Premium accounts can post longer. */
  limit?: number;
}

const URL_RE = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|net|org|io|app|dev|co|ai|xyz|me)\b(\/\S*)?/i;
const HASHTAG_RE = /(^|\s)#[\p{L}\p{N}_]+/u;
const WEAK_OPENERS = [
  "just",
  "so",
  "hey",
  "hi",
  "hello",
  "i think",
  "i feel",
  "in my opinion",
  "imo",
  "thread",
  "a thread",
  "some thoughts",
  "random thought",
  "happy",
  "good morning",
  "gm",
];

/** Curly quotes, dashes and thin spaces. X counts these as 1 although they are outside the basic scripts. */
const LIGHT_PUNCTUATION = [[0x2000, 0x200d], [0x2010, 0x201f], [0x2032, 0x2037]];

export function weightedLength(text: string): number {
  // X counts most URLs as 23 characters and non-Latin wide characters as 2.
  let n = 0;
  const withoutUrls = text.replace(/https?:\/\/\S+/g, () => {
    n += X_LINK_LENGTH;
    return "";
  });
  for (const ch of withoutUrls) {
    const code = ch.codePointAt(0) ?? 0;
    n += code <= 0x10ff || LIGHT_PUNCTUATION.some(([a, b]) => code >= a && code <= b) ? 1 : 2;
  }
  return n;
}

export function firstLine(text: string): string {
  return text.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
}

function checkLength(text: string, limit: number): PreflightCheck {
  const n = weightedLength(text.trim());
  if (n === 0) return { id: "length", label: "Character count", status: "fail", detail: "The post is empty." };
  if (n > X_PREMIUM_CHAR_LIMIT) return { id: "length", label: "Character count", status: "fail", detail: n + " characters exceeds the 25,000 limit." };
  if (n > limit)
    return { id: "length", label: "Character count", status: "warn", detail: n + " characters. Over " + limit + " needs a Premium long post." };
  return { id: "length", label: "Character count", status: "pass", detail: n + " / " + limit + " characters." };
}

function checkRhythm(text: string): PreflightCheck {
  const lines = text.split("\n");
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const longest = Math.max(0, ...lines.map((l) => l.trim().length));
  if (text.trim().length > 160 && nonEmpty.length < 3)
    return { id: "rhythm", label: "Line-break rhythm", status: "warn", detail: "Long block of text. Break it into short lines with blank lines between beats." };
  if (longest > 140)
    return { id: "rhythm", label: "Line-break rhythm", status: "warn", detail: "One line runs " + longest + " characters. Split it for easier scanning." };
  return { id: "rhythm", label: "Line-break rhythm", status: "pass", detail: nonEmpty.length + " lines, easy to scan." };
}

function checkHashtags(text: string): PreflightCheck {
  const found = text.match(new RegExp(HASHTAG_RE.source, "gu")) ?? [];
  if (found.length)
    return { id: "hashtags", label: "No hashtags", status: "fail", detail: "Remove " + found.map((h) => h.trim()).join(", ") + ". Hashtags read as spam in the feed." };
  return { id: "hashtags", label: "No hashtags", status: "pass", detail: "No hashtags." };
}

function checkLinks(text: string): PreflightCheck {
  const m = text.match(URL_RE);
  if (m) return { id: "links", label: "No links in main post", status: "fail", detail: "Move " + m[0] + " to the first reply so the main post keeps its reach." };
  return { id: "links", label: "No links in main post", status: "pass", detail: "No external links." };
}

function checkSpacing(opts: PreflightOptions): PreflightCheck {
  const published = opts.publishedAt ?? [];
  const now = opts.now ?? Date.now();
  const planned = opts.plannedAt ? new Date(opts.plannedAt) : new Date(now);
  if (collidesWithSpacing(planned, published))
    return { id: "spacing", label: "4-hour spacing", status: "fail", detail: "Another post is less than 4 hours from this slot. Space posts at least 4 hours apart." };
  return { id: "spacing", label: "4-hour spacing", status: "pass", detail: "No post within 4 hours of this slot." };
}

function checkHook(text: string): PreflightCheck {
  const line = firstLine(text);
  if (!line) return { id: "hook", label: "Opening hook", status: "fail", detail: "No opening line." };
  const lower = line.toLowerCase();
  const weak = WEAK_OPENERS.find((w) => lower === w || lower.startsWith(w + " ") || lower.startsWith(w + ",") || lower.startsWith(w + ":"));
  if (weak) return { id: "hook", label: "Opening hook", status: "warn", detail: 'Opens with "' + weak + '". Lead with the specific claim, number, or contrast instead.' };
  if (line.length > 120) return { id: "hook", label: "Opening hook", status: "warn", detail: "The first line is " + line.length + " characters. A shorter first line stops the scroll." };
  if (line.length < 12) return { id: "hook", label: "Opening hook", status: "warn", detail: "The first line is very short. Give readers a reason to keep reading." };
  return { id: "hook", label: "Opening hook", status: "pass", detail: "The opening line is specific and tight." };
}

const WEIGHT: Record<CheckStatus, number> = { pass: 1, warn: 0.5, fail: 0 };

/** Maxim Pre-Flight Scorer: 0-100 plus one result per check. */
export function scoreDraft(text: string, opts: PreflightOptions = {}): PreflightResult {
  const checks = [
    checkLength(text, opts.limit ?? X_CHAR_LIMIT),
    checkRhythm(text),
    checkHashtags(text),
    checkLinks(text),
    checkSpacing(opts),
    checkHook(text),
  ];
  const score = Math.round((checks.reduce((s, c) => s + WEIGHT[c.status], 0) / checks.length) * 100);
  const flags = checks.filter((c) => c.status !== "pass").map((c) => c.label + ": " + c.detail);
  return { score: text.trim() ? score : 0, checks, flags };
}
