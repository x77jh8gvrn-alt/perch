import { describe, expect, it } from "vitest";
import { milestoneBands, milestoneDays, nextOriginal, originalSteps } from "./planLinks";
import { weekDays, weekStart } from "./rhythmView";
import type { Draft, PlanMilestone, PostingSlot, PublishedPost } from "./types";

// Saturday 26 December 2026, 15:00 local.
const NOW = new Date(2026, 11, 26, 15).getTime();
const at = (h: number, m = 0, day = 26) => new Date(2026, 11, day, h, m).toISOString();
const slot = (time_hhmm: string): PostingSlot => ({ id: time_hhmm, weekday: 5, time_hhmm, label: "", pillar: "", enabled: 1, created_at: "" });
const draft = (id: number, planned_at: string | null, status = "draft") => ({ id, body: "d" + id, planned_at, status, updated_at: at(id) }) as Draft;
const post = (id: number, published_at: string) => ({ id, body: "p" + id, published_at }) as PublishedPost;

describe("originalSteps", () => {
  it("takes posts, then planned drafts, then open slots, then loose drafts", () => {
    const data = { slots: [slot("18:30"), slot("22:30")], drafts: [draft(1, null, "ready"), draft(2, at(18, 30))], posts: [post(1, at(9))] };
    const all = originalSteps(data, 4, NOW);
    expect(all.map((s) => s.kind)).toEqual(["post", "draft", "slot", "studio"]);
    expect(all[1]).toMatchObject({ draft: { id: 2 }, past: false });
    expect(all[2]).toMatchObject({ at: new Date(at(22, 30)).getTime() });
    expect(originalSteps(data, 2, NOW).map((s) => s.kind)).toEqual(["post", "draft"]);
  });
  it("skips passed slots and other days, and falls back to a new draft", () => {
    const data = { slots: [slot("09:00")], drafts: [draft(1, at(9, 0, 27)), draft(2, null, "published")], posts: [post(1, at(9, 0, 25))] };
    expect(originalSteps(data, 2, NOW)).toEqual([{ kind: "write" }, { kind: "write" }]);
  });
  it("marks a planned draft whose time has passed", () => {
    expect(originalSteps({ slots: [], drafts: [draft(1, at(9))], posts: [] }, 1, NOW)[0]).toMatchObject({ kind: "draft", past: true });
  });
});

describe("nextOriginal", () => {
  const steps = (...kinds: string[]) => kinds.map((kind) => ({ kind })) as Parameters<typeof nextOriginal>[0];
  it("counts published and scheduled originals as covered", () => {
    expect(nextOriginal(steps("slot", "slot", "write"), 3)).toEqual({ n: 1, total: 3, extra: false });
    expect(nextOriginal(steps("post", "draft", "slot"), 3)).toEqual({ n: 3, total: 3, extra: false });
  });
  it("marks an extra post once the target is covered, and survives a target of 0", () => {
    expect(nextOriginal(steps("post", "draft"), 2)).toEqual({ n: 2, total: 2, extra: true });
    expect(nextOriginal([], 0)).toEqual({ n: 1, total: 1, extra: false });
  });
});

const ms = (id: number, week_number: number, title: string, plan_id = 1) => ({ id, plan_id, week_number, title, sort_order: week_number, done: 0 }) as PlanMilestone;
const plan = { id: 1, start_date: "2026-12-24", target_days: 90 };

describe("milestoneDays", () => {
  it("reads the title first, then the week number", () => {
    expect(milestoneDays(ms(1, 4, "Week 4 (Days 22–30): Number the Series"), 90)).toEqual({ from: 22, to: 30 });
    expect(milestoneDays(ms(1, 2, "Volume"), 90)).toEqual({ from: 8, to: 14 });
    expect(milestoneDays(ms(1, 20, "Too late"), 90)).toBeNull();
  });
});

describe("milestoneBands", () => {
  const list = [ms(1, 1, "Week 1 (Days 1–7): Get a Face"), ms(2, 2, "Week 2 (Days 8–14): Volume"), ms(3, 1, "Other plan", 2)];
  const week = (offset: number) => milestoneBands(weekDays(weekStart(NOW, offset)), plan, list, NOW).map((b) => [b.weekLabel, b.title, b.start, b.span, b.current]);
  it("starts on the plan's first day and splits a calendar week between milestones", () => {
    expect(week(0)).toEqual([["Week 1", "Get a Face", 3, 4, true]]);
    expect(week(1)).toEqual([["Week 1", "Get a Face", 0, 3, false], ["Week 2", "Volume", 3, 4, false]]);
  });
  it("shows nothing before the plan, after it, or without one", () => {
    expect(week(-1)).toEqual([]);
    expect(week(20)).toEqual([]);
    expect(milestoneBands(weekDays(weekStart(NOW)), null, list, NOW)).toEqual([]);
  });
});
