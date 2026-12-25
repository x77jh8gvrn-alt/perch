/**
 * Pure formatting helpers for the redesigned 00 Plan tab:
 * milestone title cleanup, KPI chip parsing, progress percentages, and roadmap placement.
 */

export interface MilestoneLabel {
  /** e.g. "Week 1" or "Week 12–13" (from the title when present, otherwise the week number). */
  weekLabel: string;
  /** e.g. "Days 1–7" when the title carries a day range, otherwise null. */
  daysLabel: string | null;
  /** Title with any redundant "Week N (Days …):" prefix removed. */
  title: string;
}

const DASH = "–";

function normDash(s: string): string {
  return s.replace(/\s*[-–—]\s*/g, DASH);
}

const PREFIX = /^\s*week\s*(\d+(?:\s*[-–—]\s*\d+)?)\s*(?:\(\s*(days?\s*\d+(?:\s*[-–—]\s*\d+)?)\s*\))?\s*(?:[:：\-–—]\s*|$)/i;

/**
 * "Week 1 (Days 1–7): Get a Face & Stop the Leak" → { weekLabel: "Week 1", daysLabel: "Days 1–7", title: "Get a Face & Stop the Leak" }.
 * Also strips a duplicated prefix ("Week 1: Week 1: …") and a bare leading "Week N" with no separator only when followed by a colon.
 */
export function parseMilestoneTitle(raw: string, weekNumber?: number): MilestoneLabel {
  let rest = (raw ?? "").trim();
  let weekLabel: string | null = null;
  let daysLabel: string | null = null;
  for (let guard = 0; guard < 4; guard++) {
    const m = PREFIX.exec(rest);
    if (!m) break;
    const candidate = rest.slice(m[0].length).trim();
    // Don't swallow a title that is only "Week 3" style text with nothing after it.
    if (!candidate && guard > 0) break;
    if (!weekLabel) weekLabel = "Week " + normDash(m[1]);
    if (!daysLabel && m[2]) {
      const d = normDash(m[2].replace(/^days?/i, "").trim());
      daysLabel = "Days " + d;
    }
    if (!candidate) {
      rest = "";
      break;
    }
    rest = candidate;
  }
  if (!weekLabel) weekLabel = weekNumber ? "Week " + weekNumber : "";
  if (!rest) rest = (raw ?? "").trim();
  // "Week 1: Week 1" leaves a bare "Week 1" behind; do not repeat it as the title.
  if (weekLabel && rest.toLowerCase().replace(/\s+/g, " ") === weekLabel.toLowerCase()) rest = "";
  return { weekLabel, daysLabel, title: rest };
}

/** "Week 1 · Days 1–7" or just "Week 1". */
export function milestoneWeekPill(label: MilestoneLabel): string {
  return label.daysLabel ? `${label.weekLabel} · ${label.daysLabel}` : label.weekLabel;
}

/** Focus-strip label: "Week 1 — Get a Face & Stop the Leak" (no duplicated week). */
export function milestoneFocusLabel(raw: string, weekNumber?: number): string {
  const l = parseMilestoneTitle(raw, weekNumber);
  if (!l.title) return l.weekLabel;
  return l.weekLabel ? `${l.weekLabel} — ${l.title}` : l.title;
}

export interface MilestoneBody {
  body: string;
  kpis: string[];
}

/**
 * Splits a milestone description into body copy and KPI chips.
 * KPIs come from a "KPI:" / "KPIs:" line (usually the last line) and are split on ";"
 * (or on "," / "·" when there are no semicolons).
 */
export function splitMilestoneKpis(description: string | null | undefined): MilestoneBody {
  const text = (description ?? "").replace(/\r/g, "");
  if (!text.trim()) return { body: "", kpis: [] };
  const lines = text.split("\n");
  const idx = lines.findIndex((l) => /^\s*kpis?\s*[:：]/i.test(l));
  if (idx < 0) return { body: text.trim(), kpis: [] };
  const kpiText = [
    lines[idx].replace(/^\s*kpis?\s*[:：]/i, ""),
    ...lines.slice(idx + 1),
  ].join(" ");
  const body = lines.slice(0, idx).join("\n").trim();
  let parts: string[];
  if (kpiText.includes(";")) parts = kpiText.split(";");
  else if (kpiText.includes("·")) parts = kpiText.split("·");
  else parts = kpiText.split(/,(?!\d)/);
  const kpis = parts.map((p) => p.trim().replace(/[.;]+$/, "").trim()).filter(Boolean);
  return { body, kpis };
}

/** Follower progress toward the target as a percentage with one decimal, e.g. 3328/100000 → "3.3%". */
export function progressPercentLabel(current: number, target: number): string {
  if (!Number.isFinite(current) || !Number.isFinite(target) || target <= 0) return "0.0%";
  const pct = Math.max(0, (current / target) * 100);
  return pct.toFixed(1) + "%";
}

/** Position (0–100) of a follower count on a bar scaled from 0 to the target. */
export function barPosition(value: number, target: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(target) || target <= 0) return 0;
  return Math.max(0, Math.min(100, (value / target) * 100));
}

export interface ProgressSegments {
  /** Width of the filled (current followers) segment, 0–100. */
  fill: number;
  /** Start of the striped gap segment (behind the line), 0–100. */
  gapStart: number;
  /** End of the striped gap segment, 0–100. */
  gapEnd: number;
  /** Position of the linear-target tick, 0–100. */
  tick: number;
  behind: boolean;
}

export function progressSegments(current: number, linearTarget: number, target: number): ProgressSegments {
  const fill = barPosition(current, target);
  const tick = barPosition(linearTarget, target);
  const behind = current < linearTarget;
  return { fill, gapStart: behind ? fill : tick, gapEnd: behind ? tick : fill, tick, behind };
}

/** Index of the active milestone: the current week's milestone if incomplete, otherwise the first incomplete one. */
export function activeMilestoneIndex<T extends { week_number: number; done: number | boolean }>(milestones: T[], currentWeek: number): number {
  const incomplete = (m: T) => Number(m.done) !== 1;
  const current = milestones.findIndex((m) => m.week_number === currentWeek && incomplete(m));
  if (current >= 0) return current;
  return milestones.findIndex(incomplete);
}

/** Which 0-based week of the plan a day falls in (day 1–7 → week 1). */
export function planWeek(day: number): number {
  return Math.max(1, Math.ceil(Math.max(1, day) / 7));
}

/** Day range covered by a milestone week, used when the title has no "(Days …)" part. */
export function fallbackDaysLabel(week: number, targetDays: number): string | null {
  if (!week || week < 1) return null;
  const start = (week - 1) * 7 + 1;
  if (start > targetDays) return null;
  // Weeks 4, 8 and 12 close a 30-day phase, so they run longer (Days 22-30, 52-60, 82-90).
  const phaseEnd = week % 4 === 0 ? (week / 4) * 30 : week * 7;
  const end = Math.min(targetDays, Math.max(week * 7, phaseEnd));
  return start === end ? `Day ${start}` : `Days ${start}${DASH}${end}`;
}
