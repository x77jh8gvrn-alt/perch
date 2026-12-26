import type { Draft, GrowthPlan, PlanMilestone, PublishedPost } from "./types";
import { fallbackDaysLabel, parseMilestoneTitle } from "./planView";
import { dayEntries, unscheduledDrafts, type RhythmData } from "./rhythmView";
import { localDay } from "./spacing";

/** Links between 00 Plan and 04 Rhythm & Queue: what completes today's target, and which milestone a day belongs to. */

export type OriginalStep =
  | { kind: "post"; at: number; post: PublishedPost }
  | { kind: "draft"; at: number; past: boolean; draft: Draft }
  | { kind: "slot"; at: number; label: string }
  | { kind: "studio"; draft: Draft }
  | { kind: "write" };

/**
 * One step per original in today's target: posts already out, then drafts planned today, then today's
 * open slots, then unscheduled drafts, then a blank draft. Every step knows where it opens.
 */
export function originalSteps(data: RhythmData, target: number, now: number): OriginalStep[] {
  const steps: OriginalStep[] = [];
  const entries = dayEntries(data, new Date(now), now);
  for (const e of entries) if (e.kind === "post") steps.push({ kind: "post", at: e.at, post: e.post });
  for (const e of entries) if (e.kind === "draft") steps.push({ kind: "draft", at: e.at, past: e.past, draft: e.draft });
  for (const e of entries) if (e.kind === "slot" && !e.past) steps.push({ kind: "slot", at: e.at, label: e.slot?.label ?? "" });
  for (const draft of unscheduledDrafts(data.drafts)) steps.push({ kind: "studio", draft });
  const n = Math.max(1, Math.round(target) || 1);
  while (steps.length < n) steps.push({ kind: "write" });
  return steps.slice(0, n);
}

/**
 * Which of today's originals to start next. Posts that are out and drafts that already have a slot today are
 * taken care of. `extra` is true when that covers the whole target.
 */
export function nextOriginal(steps: OriginalStep[], target: number): { n: number; total: number; extra: boolean } {
  const total = Math.max(1, Math.round(target) || 1);
  const covered = steps.filter((s) => s.kind === "post" || s.kind === "draft").length;
  return { n: Math.min(covered + 1, total), total, extra: covered >= total };
}

/** First and last plan day of a milestone, from its title or its week number. */
export function milestoneDays(m: Pick<PlanMilestone, "title" | "week_number">, targetDays: number): { from: number; to: number } | null {
  const label = parseMilestoneTitle(m.title, m.week_number).daysLabel ?? fallbackDaysLabel(m.week_number, targetDays);
  const n = label?.match(/\d+/g)?.map(Number);
  if (!n?.length) return null;
  return { from: n[0], to: Math.max(n[0], n[1] ?? n[0]) };
}

export interface MilestoneBand {
  milestone: PlanMilestone;
  /** Position in the plan, for a steady colour. */
  index: number;
  /** 0-based column of the first day and the number of days, inside the given week. */
  start: number;
  span: number;
  weekLabel: string;
  title: string;
  current: boolean;
}

/** The milestones a calendar week falls into. Days before the start and after the end of the plan have none. */
export function milestoneBands(days: Date[], plan: Pick<GrowthPlan, "id" | "start_date" | "target_days"> | null, milestones: PlanMilestone[], now: number): MilestoneBand[] {
  if (!plan) return [];
  const [y, m, d] = plan.start_date.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d);
  if (!Number.isFinite(start)) return [];
  const own = milestones
    .filter((x) => x.plan_id === plan.id)
    .sort((a, b) => a.sort_order - b.sort_order || a.week_number - b.week_number)
    .map((milestone, index) => ({ milestone, index, range: milestoneDays(milestone, plan.target_days) }));
  const today = localDay(new Date(now));
  const out: MilestoneBand[] = [];
  days.forEach((day, col) => {
    const n = Math.round((Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - start) / 86_400_000) + 1;
    if (n < 1 || n > plan.target_days) return;
    const hit = own.find((x) => x.range && n >= x.range.from && n <= x.range.to);
    if (!hit) return;
    const last = out.at(-1);
    const isToday = localDay(day) === today;
    if (last && last.milestone.id === hit.milestone.id && last.start + last.span === col) {
      last.span++;
      last.current ||= isToday;
      return;
    }
    const label = parseMilestoneTitle(hit.milestone.title, hit.milestone.week_number);
    out.push({ milestone: hit.milestone, index: hit.index, start: col, span: 1, weekLabel: label.weekLabel, title: label.title, current: isToday });
  });
  return out;
}
