import { describe, expect, it } from "vitest";
import { firstLine, scoreDraft, weightedLength } from "./scorer";

const NOW = Date.parse("2026-12-25T18:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();

const good = "I lived in 5 countries on 3 continents.\n\nThe ones proud of their roots still feel like home.\n\nWhich one felt most like Christmas to you?";

function status(text: string, id: string, opts = {}) {
  return scoreDraft(text, { now: NOW, ...opts }).checks.find((c) => c.id === id)?.status;
}

describe("Maxim Pre-Flight Scorer", () => {
  it("gives a clean post a perfect score", () => {
    const r = scoreDraft(good, { now: NOW, publishedAt: [hoursAgo(6)] });
    expect(r.score).toBe(100);
    expect(r.flags).toEqual([]);
  });

  it("scores an empty post as 0", () => {
    expect(scoreDraft("   ", { now: NOW }).score).toBe(0);
  });

  it("flags hashtags", () => {
    expect(status(good + " #christmas", "hashtags")).toBe("fail");
    expect(status("C# developers and F# fans", "hashtags")).toBe("pass");
  });

  it("flags links in the main post and suggests the first reply", () => {
    const r = scoreDraft(good + "\n\nhttps://example.com/post", { now: NOW });
    const link = r.checks.find((c) => c.id === "links");
    expect(link?.status).toBe("fail");
    expect(link?.detail).toContain("first reply");
    expect(status(good + "\n\nusageowl.com", "links")).toBe("fail");
    expect(status(good, "links")).toBe("pass");
  });

  it("flags a spacing collision under 4 hours", () => {
    expect(status(good, "spacing", { publishedAt: [hoursAgo(2)] })).toBe("fail");
    expect(status(good, "spacing", { publishedAt: [hoursAgo(4.5)] })).toBe("pass");
  });

  it("checks spacing against the planned time, not only now", () => {
    const planned = new Date(NOW + 2 * 3600_000);
    expect(status(good, "spacing", { publishedAt: [hoursAgo(0.5)], plannedAt: planned })).toBe("fail");
    const later = new Date(NOW + 5 * 3600_000);
    expect(status(good, "spacing", { publishedAt: [hoursAgo(0.5)], plannedAt: later })).toBe("pass");
  });

  it("warns on weak opening lines", () => {
    expect(status("Just a thought about Christmas markets this year.", "hook")).toBe("warn");
    expect(status("So, here is my take on the holiday season.", "hook")).toBe("warn");
    expect(status(good, "hook")).toBe("pass");
  });

  it("warns on long unbroken blocks", () => {
    const block = "A".repeat(10) + " " + "word ".repeat(40);
    expect(status(block.trim(), "rhythm")).toBe("warn");
  });

  it("warns above 280 characters and fails above 25,000", () => {
    expect(status("Strong opening line here.\n\n" + "More text. ".repeat(30), "length")).toBe("warn");
    expect(status("x".repeat(25001), "length")).toBe("fail");
  });

  it("counts URLs as 23 characters", () => {
    expect(weightedLength("see https://example.com/a/very/long/path/that/goes/on")).toBe(4 + 23);
  });

  it("finds the first non-empty line", () => {
    expect(firstLine("\n\n  Hello there\nNext")).toBe("Hello there");
  });
});
