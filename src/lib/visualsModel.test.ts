import { describe, expect, it } from "vitest";
import {
  ASPECTS,
  EXAMPLES,
  PRESETS,
  TEMPLATES,
  aspectSize,
  autoFitLocal,
  defaultDoc,
  examplesFor,
  normalizeHandle,
  orderedBars,
  reviveDoc,
  splitTitleHighlight,
  suggestTemplate,
} from "./visualsModel";

describe("visuals model", () => {
  it("defines six templates, six presets and three export sizes", () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(["contrast", "timeline", "bars", "stat", "quote", "ranked"]);
    expect(PRESETS.map((p) => p.name)).toEqual(["Obsidian", "Editorial Paper", "Terminal Amber", "Nordic Slate", "Cobalt Grid", "Warm Ivory"]);
    expect(ASPECTS.map((a) => [a.id, a.w, a.h])).toEqual([
      ["16:9", 2400, 1350],
      ["4:5", 1800, 2250],
      ["1:1", 2000, 2000],
    ]);
    expect(aspectSize("1:1")).toEqual({ w: 2000, h: 2000 });
  });

  it("has at least one example for every template", () => {
    for (const t of TEMPLATES) expect(examplesFor(t.id).length).toBeGreaterThan(0);
    const myths = EXAMPLES.find((e) => e.id === "myths-facts")!;
    const next = myths.apply(defaultDoc());
    expect(next.contrast.left.tag).toBe("Myth");
    expect(next.contrast.right.tag).toBe("Fact");
  });

  it("highlights the second sentence or line of a title", () => {
    expect(splitTitleHighlight("Posting more didn't grow my account. Posting with intent did.", true)).toEqual({
      lead: "Posting more didn't grow my account.",
      tail: "Posting with intent did.",
    });
    expect(splitTitleHighlight("Line one\nLine two", true)).toEqual({ lead: "Line one", tail: "Line two" });
    expect(splitTitleHighlight("Only one sentence", true)).toEqual({ lead: "Only one sentence", tail: "" });
    expect(splitTitleHighlight("A. B.", false)).toEqual({ lead: "A. B.", tail: "" });
  });

  it("normalizes handles", () => {
    expect(normalizeHandle("JSdevlife")).toBe("@JSdevlife");
    expect(normalizeHandle("@JSdevlife")).toBe("@JSdevlife");
    expect(normalizeHandle("")).toBe("");
  });

  it("auto-fits a draft into contrast columns", () => {
    const text = "Posting more didn't grow my account.\n5 posts a day\nHooks added late\n2 originals a day\nHook locked first";
    const next = autoFitLocal(text, defaultDoc(), "contrast");
    expect(next.title).toBe("Posting more didn't grow my account.");
    expect(next.contrast.left.points.length).toBeGreaterThan(0);
    expect(next.contrast.right.points.length).toBeGreaterThan(0);
    expect(next.feedText).toContain("5 posts a day");
  });

  it("auto-fits numeric lines into bar rows", () => {
    const text = "Which formats earn bookmarks\nStandalone originals 14.8x\nThreads 6.2x\nLink posts 1.0x";
    const next = autoFitLocal(text, defaultDoc(), "bars");
    expect(next.template).toBe("bars");
    expect(next.bars.rows.map((r) => r.value)).toEqual([14.8, 6.2, 1]);
    expect(next.bars.rows[0].label).toBe("Standalone originals");
    expect(next.bars.hero).toBe("14.8×");
  });

  it("suggests a template from the text", () => {
    expect(suggestTemplate("A 14.8x\nB 6x\nC 1x")).toBe("bars");
    expect(suggestTemplate("Short take.")).toBe("quote");
  });

  it("sorts bars when auto-sort is on", () => {
    const doc = defaultDoc();
    const rows = orderedBars({ ...doc.bars, autoSort: true, rows: [
      { label: "b", caption: "", value: 2, suffix: "×" },
      { label: "a", caption: "", value: 9, suffix: "×" },
    ] });
    expect(rows[0].label).toBe("a");
  });

  it("revives partial saved state without losing defaults", () => {
    const revived = reviveDoc({ title: "Hello", template: "nope", bars: { hero: "2×" } });
    expect(revived.title).toBe("Hello");
    expect(revived.template).toBe("contrast");
    expect(revived.bars.hero).toBe("2×");
    expect(revived.bars.rows.length).toBeGreaterThan(0);
    expect(revived.contrast.left.points.length).toBeGreaterThan(0);
  });
});
