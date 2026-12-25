import { describe, expect, it } from "vitest";
import { POST_TEMPLATES, hooksFor, placeholders, scaffolds } from "./templates";

const hooks = [
  { pillar: "A", title: "Moving-Train Quote #1 (US vs. Europe)", text: "[Quote a climbing post]\n\nLived in both" },
  { pillar: "A", title: "Barcelona vs. Sevilla", text: "Unpopular opinion after living in both:\n\nSevilla wins." },
  { pillar: "B", title: "Texas vs. Norway", text: "In Norway the room goes quiet.\n\nMore" },
  { pillar: "B", title: "Rules", text: "Here are 7 rules I learned:\n\n1. Sleep" },
  { pillar: "B", title: "Island", text: "I lived on Zakynthos for 8 months." },
];
const byId = (id: string) => POST_TEMPLATES.find((t) => t.id === id)!;

describe("templates", () => {
  it("offers the four X templates with an opener and blanks to fill in", () => {
    const s = scaffolds([]);
    expect(s.map((x) => x.template.label)).toEqual(["Contrast", "Story", "List", "Contrarian take"]);
    for (const x of s) {
      expect(x.hook).toBeNull();
      expect(x.body.startsWith(x.opener + "\n\n")).toBe(true);
      expect(placeholders(x.body).length).toBeGreaterThan(1);
    }
  });
  it("opens with a matching hook from the plan and never with a quote instruction", () => {
    const s = scaffolds(hooks);
    expect(s.map((x) => x.opener)).toEqual(["Unpopular opinion after living in both:", "I lived on Zakynthos for 8 months.", "Here are 7 rules I learned:", "Most people think [common belief]."]);
  });
  it("prefers the draft's pillar", () => {
    expect(hooksFor(byId("contrast"), hooks, "B").map((h) => h.title)).toEqual(["Texas vs. Norway", "Barcelona vs. Sevilla"]);
  });
  it("finds unfilled blanks but not links or empty brackets", () => {
    expect(placeholders("[Point] and [another one]")).toEqual(["[Point]", "[another one]"]);
    expect(placeholders("done [] [text](https://x.com)")).toEqual([]);
  });
});
