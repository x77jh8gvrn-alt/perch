import { firstLine, weightedLength, type PreflightCheck, type PreflightResult } from "./scorer";
import { activeChannel } from "./channels/xAdapter";
import type { Draft, DraftStatus } from "./types";

export type StudioTone = "emerald" | "amber" | "cyan" | "violet" | "indigo" | "slate" | "bad";

export const PILLAR_TONES: StudioTone[] = ["violet", "cyan", "indigo", "emerald", "amber"];

export function pillarTone(name: string | null | undefined, pillars: { name: string }[]): StudioTone {
  if (!name) return "slate";
  const idx = pillars.findIndex((p) => p.name === name);
  return PILLAR_TONES[(idx < 0 ? 0 : idx) % PILLAR_TONES.length];
}

/** Pillar stored on a draft: the pillar column, or the older "pillar:<name>" angle. */
export function draftPillar(d: Pick<Draft, "angle" | "pillar">): string | null {
  if (d.pillar) return d.pillar;
  if (!d.angle) return null;
  if (d.angle.startsWith("pillar:")) return d.angle.slice(7) || null;
  return null;
}

/** Total lines in the composer, counting blank separator lines (matches the "6 lines" rhythm readout). */
export function lineCount(text: string): number {
  if (!text.trim()) return 0;
  return text.replace(/\s+$/, "").split("\n").length;
}

export function charCount(text: string): number {
  return weightedLength(text.trim());
}

export type CounterTone = "ok" | "warn" | "bad" | "empty";

export function counterTone(chars: number, limit = activeChannel.limits.standard): CounterTone {
  if (chars === 0) return "empty";
  if (chars > activeChannel.limits.extended) return "bad";
  if (chars > limit) return "warn";
  return "ok";
}

/** Which hook row is currently the first line of the post, or -1. */
export function selectedHookIndex(hooks: string[], body: string): number {
  const first = firstLine(body).trim();
  if (!first) return -1;
  return hooks.findIndex((h) => h.trim().length > 0 && h.trim() === first);
}

export interface CheckView {
  id: PreflightCheck["id"];
  label: string;
  status: PreflightCheck["status"] | "idle";
  value: string;
  detail: string;
}

function hookValue(check: PreflightCheck, body: string): string {
  const line = firstLine(body);
  if (!line) return "Missing";
  if (check.status === "pass") return "Strong";
  if (line.length > 120) {
    const words = line.split(/\s+/).filter(Boolean);
    let len = line.length;
    let cut = 0;
    for (let i = words.length - 1; i >= 0 && len > 110; i--) {
      len -= words[i].length + 1;
      cut++;
    }
    return "Tighten " + cut + (cut === 1 ? " word" : " words");
  }
  if (line.length < 12) return "Too short";
  return "Weak opener";
}

/** Right-aligned compact status values for the Maxim Pre-Flight rows. */
export function checkViews(result: PreflightResult, body: string, opts: { firstReply?: string; limit?: number } = {}): CheckView[] {
  const limit = opts.limit ?? activeChannel.limits.standard;
  const empty = !body.trim();
  const chars = charCount(body);
  return result.checks.map((c) => {
    let value = "";
    switch (c.id) {
      case "length":
        value = chars + " / " + limit;
        break;
      case "rhythm": {
        const n = lineCount(body);
        value = c.status === "pass" ? n + (n === 1 ? " line" : " lines") : "Break it up";
        break;
      }
      case "hashtags":
        value = c.status === "pass" ? "Clean" : "Remove #";
        break;
      case "links":
        value = c.status !== "pass" ? "Move to reply" : opts.firstReply?.trim() ? "In 1st reply" : "Clean";
        break;
      case "spacing":
        value = c.status === "pass" ? "4h+ clear" : "Under 4h";
        break;
      case "hook":
        value = hookValue(c, body);
        break;
    }
    if (empty && c.id !== "spacing") value = c.id === "length" ? "0 / " + limit : "—";
    return { id: c.id, label: c.label, status: empty && c.id !== "spacing" ? "idle" : c.status, value, detail: c.detail };
  });
}

export interface Verdict {
  label: string;
  tone: StudioTone;
  summary: string;
  ring: "good" | "mid" | "low" | "empty";
}

export function preflightVerdict(result: PreflightResult, body: string): Verdict {
  if (!body.trim()) return { label: "Start writing to score", tone: "slate", summary: "6 checks run as you write", ring: "empty" };
  const pass = result.checks.filter((c) => c.status === "pass").length;
  const total = result.checks.length;
  const polish = total - pass;
  const summary = pass + " of " + total + " checks pass" + (polish ? " · " + polish + " to polish" : "");
  const hook = result.checks.find((c) => c.id === "hook");
  const broken = result.checks.some((c) => c.status === "fail");
  if (result.score >= 80) {
    const label = broken ? "Fix before shipping" : hook?.status === "pass" ? "Strong hook · Ready to ship" : "Good draft · Tighten the hook";
    return { label, tone: broken ? "amber" : "emerald", summary, ring: "good" };
  }
  if (result.score >= 50) return { label: broken ? "Needs fixes" : "Almost there · Polish it", tone: "amber", summary, ring: "mid" };
  return { label: "Keep drafting", tone: "slate", summary, ring: "low" };
}

export type DraftFilter = "all" | "draft" | "ready";

export function sortDrafts(drafts: Draft[]): Draft[] {
  return drafts.slice().sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || "") || b.id - a.id);
}

export function filterDrafts(drafts: Draft[], filter: DraftFilter): Draft[] {
  const sorted = sortDrafts(drafts);
  if (filter === "all") return sorted;
  if (filter === "ready") return sorted.filter((d) => d.status === "ready");
  return sorted.filter((d) => d.status !== "ready");
}

export function draftCounts(drafts: Draft[]): { all: number; draft: number; ready: number } {
  return {
    all: drafts.length,
    ready: drafts.filter((d) => d.status === "ready").length,
    draft: drafts.filter((d) => d.status !== "ready").length,
  };
}

export function draftPreview(d: Pick<Draft, "body">): string {
  const line = firstLine(d.body);
  return line || "(empty draft)";
}

export function statusLabel(status: DraftStatus | null | undefined): "Draft" | "Ready" | "Published" {
  if (status === "ready") return "Ready";
  if (status === "published") return "Published";
  return "Draft";
}

/** "25 Dec 2026 · 18:30 EET" from a datetime-local value or ISO string. */
export function formatSlot(value: string | null | undefined): string {
  if (!value) return "Pick a slot";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Pick a slot";
  const day = String(d.getDate()).padStart(2, "0");
  const month = d.toLocaleString("en-GB", { month: "short" });
  const time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  let tz = "";
  try {
    tz = new Intl.DateTimeFormat("en-GB", { timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    tz = "";
  }
  return day + " " + month + " " + d.getFullYear() + " · " + time + (tz ? " " + tz : "");
}

/** Value for a datetime-local input. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

/** Short planned time for draft cards: "Today 18:30", "Tomorrow 19:00", "Sun 18:30", or "12 Jan". */
export function shortSlot(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "No slot";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "No slot";
  const time = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const startOf = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const days = Math.round((startOf(d) - startOf(new Date(now))) / 86400000);
  if (days === 0) return "Today " + time;
  if (days === 1) return "Tomorrow " + time;
  if (days > 1 && days < 7) return d.toLocaleString("en-GB", { weekday: "short" }) + " " + time;
  return d.toLocaleString("en-GB", { day: "numeric", month: "short" }) + " " + time;
}

export function normalizeHandle(handle: string | null | undefined): string {
  const h = (handle ?? "").trim().replace(/^@/, "");
  return h ? "@" + h : "@yourhandle";
}
