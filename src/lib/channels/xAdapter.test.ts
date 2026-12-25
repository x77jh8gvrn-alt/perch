import { describe, expect, it } from "vitest";
import { AUDITION_HOURS, SPACING_HOURS } from "../spacing";
import { activeChannel, xAdapter } from "./xAdapter";
import { normalizeXHandle, parseXPostUrl, xPostTime } from "./xRules";

describe("xAdapter", () => {
  it("is the active channel and owns the X rules", () => {
    expect(activeChannel).toBe(xAdapter);
    expect(xAdapter.id).toBe("x");
    expect(xAdapter.limits).toEqual({ standard: 280, extended: 25000, link: 23 });
    expect(xAdapter.spacingHours).toBe(4);
    expect(xAdapter.auditionHours).toBe(2);
    expect(SPACING_HOURS).toBe(xAdapter.spacingHours);
    expect(AUDITION_HOURS).toBe(xAdapter.auditionHours);
  });

  it("counts every link as 23 characters", () => {
    expect(xAdapter.countChars("  hello  ")).toBe(5);
    expect(xAdapter.countChars("see https://example.com/a/very/long/path/that/keeps/going")).toBe(4 + 23);
  });

  it("builds composer and search links", () => {
    expect(xAdapter.composerUrl("a & b\nc")).toBe("https://x.com/intent/post?text=a%20%26%20b%0Ac");
    expect(xAdapter.composerUrl("take", { quoteUrl: "https://x.com/a/status/1" })).toBe("https://x.com/intent/post?text=take&url=https%3A%2F%2Fx.com%2Fa%2Fstatus%2F1");
    expect(xAdapter.composerUrl("take", { quoteUrl: " " })).toBe("https://x.com/intent/post?text=take");
    expect(xAdapter.searchUrl("dad min_faves:100")).toContain("q=dad%20min_faves%3A100");
  });

  it("runs the pre-flight with the X limit and spacing rule", () => {
    const now = Date.parse("2026-12-26T12:00:00Z");
    const text = "I moved my family across three continents.\n\nHere is what nobody warns you about.";
    expect(xAdapter.preflight(text, { now }).score).toBe(100);
    const close = xAdapter.preflight(text, { now, publishedAt: ["2026-12-26T10:00:00Z"] });
    expect(close.checks.find((c) => c.id === "spacing")?.status).toBe("fail");
    expect(xAdapter.preflight("word ".repeat(70)).checks.find((c) => c.id === "length")?.status).toBe("warn");
  });
});

describe("X links", () => {
  it("parses post links in every common form", () => {
    expect(parseXPostUrl("https://x.com/jack/status/20?s=46")).toEqual({ handle: "jack", id: "20" });
    expect(parseXPostUrl("https://mobile.twitter.com/jack/status/20/photo/1")).toEqual({ handle: "jack", id: "20" });
    expect(parseXPostUrl("https://x.com/i/web/status/99")).toEqual({ handle: null, id: "99" });
    expect(parseXPostUrl("https://x.com/i/status/99")).toEqual({ handle: null, id: "99" });
    expect(parseXPostUrl("https://example.com/x.com/jack/status/20")).toBeNull();
    expect(parseXPostUrl(null)).toBeNull();
  });

  it("reads the publish time out of a post id", () => {
    const posted = Date.parse("2026-12-26T10:00:00.000Z");
    const id = (BigInt(posted - 1288834974657) << 22n).toString();
    expect(xPostTime("https://x.com/a/status/" + id, posted + 1000)).toBe(posted);
    expect(xPostTime("https://x.com/a/status/" + id, posted - 3600_000)).toBeNull();
    expect(xPostTime("https://x.com/jack/status/20")).toBeNull();
  });

  it("normalizes handles", () => {
    expect(normalizeXHandle(" @JSdevlife ")).toBe("@jsdevlife");
    expect(normalizeXHandle("https://x.com/JSdevlife/status/1")).toBe("@jsdevlife");
    expect(normalizeXHandle("not a handle")).toBe("");
    expect(normalizeXHandle(null)).toBe("");
  });
});
