import { describe, expect, it } from "vitest";
import {
  activeMilestoneIndex,
  barPosition,
  fallbackDaysLabel,
  milestoneFocusLabel,
  milestoneWeekPill,
  parseMilestoneTitle,
  planWeek,
  progressPercentLabel,
  progressSegments,
  splitMilestoneKpis,
} from "./planView";

describe("milestone titles", () => {
  it("splits week, day range and clean title", () => {
    const l = parseMilestoneTitle("Week 1 (Days 1–7): Get a Face & Stop the Leak", 1);
    expect(l).toEqual({ weekLabel: "Week 1", daysLabel: "Days 1–7", title: "Get a Face & Stop the Leak" });
    expect(milestoneWeekPill(l)).toBe("Week 1 · Days 1–7");
    expect(milestoneFocusLabel("Week 1 (Days 1–7): Get a Face & Stop the Leak", 1)).toBe("Week 1 — Get a Face & Stop the Leak");
  });

  it("handles hyphen day ranges and multi-week labels", () => {
    expect(parseMilestoneTitle("Week 2 (Days 8-14): Volume & 10-Shape Audit", 2)).toEqual({
      weekLabel: "Week 2",
      daysLabel: "Days 8–14",
      title: "Volume & 10-Shape Audit",
    });
    expect(parseMilestoneTitle("Week 12–13 (Days 82–90): Final Push & 90-Day Transparency Milestone", 12)).toEqual({
      weekLabel: "Week 12–13",
      daysLabel: "Days 82–90",
      title: "Final Push & 90-Day Transparency Milestone",
    });
  });

  it("removes duplicated week prefixes", () => {
    expect(parseMilestoneTitle("Week 1: Week 1: Get a Face", 1).title).toBe("Get a Face");
    expect(milestoneFocusLabel("Week 1: Week 1", 1)).toBe("Week 1");
    expect(parseMilestoneTitle("Week 3: reach 6,800 followers", 3)).toEqual({ weekLabel: "Week 3", daysLabel: null, title: "reach 6,800 followers" });
  });

  it("leaves titles without a prefix alone", () => {
    expect(parseMilestoneTitle("Pin the 4-liner", 2)).toEqual({ weekLabel: "Week 2", daysLabel: null, title: "Pin the 4-liner" });
    expect(parseMilestoneTitle("Weekend push", 2).title).toBe("Weekend push");
  });
});

describe("KPI chips", () => {
  it("splits the KPI line on semicolons and keeps the body", () => {
    const r = splitMilestoneKpis(
      "Publish & pin your 4-line intro.\n\nKPI: Pinned 4-liner live; 10+ standalone original posts; <80 thoughtful replies/day; 4,100+ followers",
    );
    expect(r.body).toBe("Publish & pin your 4-line intro.");
    expect(r.kpis).toEqual(["Pinned 4-liner live", "10+ standalone original posts", "<80 thoughtful replies/day", "4,100+ followers"]);
  });

  it("falls back to commas but not thousands separators", () => {
    expect(splitMilestoneKpis("Body\nKPIs: 14,000+ followers, 25+ originals").kpis).toEqual(["14,000+ followers", "25+ originals"]);
  });

  it("returns no chips when there is no KPI line", () => {
    expect(splitMilestoneKpis("Just a description")).toEqual({ body: "Just a description", kpis: [] });
    expect(splitMilestoneKpis("")).toEqual({ body: "", kpis: [] });
  });
});

describe("progress", () => {
  it("shows one decimal instead of rounding to zero", () => {
    expect(progressPercentLabel(3328, 100000)).toBe("3.3%");
    expect(progressPercentLabel(0, 100000)).toBe("0.0%");
    expect(progressPercentLabel(100000, 100000)).toBe("100.0%");
    expect(progressPercentLabel(5, 0)).toBe("0.0%");
  });

  it("places the fill, striped gap and tick on a 0-to-target scale", () => {
    const s = progressSegments(3328, 7625, 100000);
    expect(s.fill).toBeCloseTo(3.328, 3);
    expect(s.tick).toBeCloseTo(7.625, 3);
    expect(s.behind).toBe(true);
    expect(s.gapStart).toBeCloseTo(3.328, 3);
    expect(s.gapEnd).toBeCloseTo(7.625, 3);
    const ahead = progressSegments(9000, 7625, 100000);
    expect(ahead.behind).toBe(false);
    expect(barPosition(200000, 100000)).toBe(100);
  });
});

describe("roadmap placement", () => {
  it("picks the current week when incomplete, else the first incomplete milestone", () => {
    const ms = [
      { week_number: 1, done: 1 },
      { week_number: 2, done: 0 },
      { week_number: 3, done: 0 },
    ];
    expect(activeMilestoneIndex(ms, 1)).toBe(1);
    expect(activeMilestoneIndex(ms, 3)).toBe(2);
    expect(activeMilestoneIndex(ms.map((m) => ({ ...m, done: 1 })), 2)).toBe(-1);
  });

  it("maps days to weeks and builds fallback day ranges", () => {
    expect(planWeek(0)).toBe(1);
    expect(planWeek(4)).toBe(1);
    expect(planWeek(8)).toBe(2);
    expect(fallbackDaysLabel(4, 90)).toBe("Days 22–30");
    expect(fallbackDaysLabel(1, 90)).toBe("Days 1–7");
  });
});
