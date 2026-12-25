import { existsSync, readFileSync } from "node:fs"; // @types/node
import { describe, expect, it } from "vitest";
import { BUNDLE_SCHEMA, planDay, planPace, targetCurve, validatePlanBundle } from "./plans";
import { flattenThread, looksLikeThread } from "./thread";

const sample = {
  schema: BUNDLE_SCHEMA,
  plan: {
    name: "Test",
    handle: "@tester",
    start_date: "2026-12-22",
    target_days: 90,
    start_followers: 1000,
    target_followers: 10000,
    pillars: ["A", { name: "B", description: "d" }],
    bios: ["bio"],
    pinned_posts: [{ text: "pin" }],
    hooks: ["h1", { pillar: "A", text: "h2" }],
  },
  milestones: [{ week_number: 1, title: "Week 1" }, { week_number: 10, title: "Week 10", done: true }],
  scout_queries: ["europe", { body: "ai", lane: "AI" }],
};

describe("plan bundle validation", () => {
  it("normalizes a valid bundle", () => {
    const b = validatePlanBundle(JSON.stringify(sample));
    expect(b.plan.handle).toBe("tester");
    expect(b.plan.pillars).toHaveLength(2);
    expect(b.plan.hooks[1]).toEqual({ pillar: "A", text: "h2" });
    expect(b.plan.daily_post_target).toBe(2);
    expect(b.plan.daily_reply_cap).toBe(80);
    expect(b.milestones[0].phase).toBe("Days 1-30");
    expect(b.milestones[1].phase).toBe("Days 61-90");
    expect(b.milestones[1].done).toBe(true);
    expect(b.scout_queries).toHaveLength(2);
  });

  it("round-trips through export JSON", () => {
    const b = validatePlanBundle(sample);
    const again = validatePlanBundle(JSON.stringify(b));
    expect(again).toEqual(b);
  });

  it("rejects invalid JSON, bad dates, zero targets, and secrets", () => {
    expect(() => validatePlanBundle("nope")).toThrow(/invalid JSON/);
    expect(() => validatePlanBundle({ ...sample, plan: { ...sample.plan, start_date: "22/12/2026" } })).toThrow(/start_date/);
    expect(() => validatePlanBundle({ ...sample, plan: { ...sample.plan, target_followers: 0 } })).toThrow(/target_followers/);
    expect(() => validatePlanBundle({ ...sample, xai_api_key: "x" })).toThrow(/secrets/);
    expect(() => validatePlanBundle({ ...sample, schema: "other" })).toThrow(/schema/);
    expect(() => validatePlanBundle({ ...sample, milestones: [{ week_number: 1 }] })).toThrow(/title/);
  });
});

describe("plan pace math", () => {
  const plan = { start_date: "2026-12-22", target_days: 90, start_followers: 3000, target_followers: 93000 };
  const at = (day: string) => new Date(day + "T12:00:00").getTime();

  it("counts Day 1 on the start date", () => {
    expect(planDay("2026-12-22", 90, at("2026-12-22"))).toBe(1);
    expect(planDay("2026-12-22", 90, at("2026-12-25"))).toBe(4);
    expect(planDay("2026-12-22", 90, at("2026-12-20"))).toBe(0);
    expect(planDay("2026-12-22", 90, at("2027-12-25"))).toBe(90);
  });

  it("computes required and actual pace", () => {
    const p = planPace(plan, 3400, at("2026-12-25"));
    expect(p.day).toBe(4);
    expect(p.requiredDailyPace).toBe(1000);
    expect(p.gained).toBe(400);
    expect(p.actualDailyPace).toBe(100);
    expect(p.expectedToday).toBe(7000);
    expect(p.onTrack).toBe(false);
    expect(p.daysLeft).toBe(86);
  });

  it("builds a linear target curve", () => {
    const c = targetCurve(plan);
    expect(c).toHaveLength(91);
    expect(c[0]).toEqual({ day: "2026-12-22", followers: 3000 });
    expect(c[90]).toEqual({ day: "2027-03-22", followers: 93000 });
  });
});

describe("thread flattener", () => {
  it("flattens blank-line separated numbered thread posts", () => {
    const r = flattenThread("1/ First point\n\n2/ Second point\n\n3/ Third point 🧵");
    expect(r.parts).toBe(3);
    expect(r.text).toBe("First point\n\nSecond point\n\nThird point");
  });

  it("flattens single-newline numbered threads", () => {
    const r = flattenThread("1/7 Hook line\n2/7 Body line\ncontinued\n3/7 End");
    expect(r.parts).toBe(3);
    expect(r.text).toBe("Hook line\n\nBody line\ncontinued\n\nEnd");
  });

  it("leaves standalone posts alone", () => {
    const r = flattenThread("Just one post.\nSecond line.");
    expect(r.parts).toBe(1);
    expect(r.text).toBe("Just one post.\nSecond line.");
    expect(looksLikeThread("Just one post.")).toBe(false);
    expect(looksLikeThread("1/ thread")).toBe(true);
  });
});

// The private @JSDevlife plan lives outside the repo; validate it only when present.
const privatePlan = new URL("../../../jsdevlife-perch-plan.json", import.meta.url);
describe("private plan file (outside repo)", () => {
  it.skipIf(!existsSync(privatePlan))("validates against the import schema", () => {
    const b = validatePlanBundle(readFileSync(privatePlan, "utf8"));
    expect(b.plan.handle).toBe("JSDevlife");
    expect(b.milestones.length).toBeGreaterThanOrEqual(12);
    expect(b.plan.hooks.length).toBeGreaterThanOrEqual(18);
    expect(b.scout_queries.length).toBeGreaterThanOrEqual(6);
    for (const bio of b.plan.bios) expect(Array.from(bio).length).toBeLessThanOrEqual(160);
  });
});
