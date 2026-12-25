import { describe, expect, it } from "vitest";
import { scoreDraft } from "./scorer";
import {
  charCount,
  checkViews,
  counterTone,
  draftCounts,
  draftPillar,
  draftPreview,
  filterDrafts,
  formatSlot,
  lineCount,
  normalizeHandle,
  pillarTone,
  preflightVerdict,
  selectedHookIndex,
  shortSlot,
  statusLabel,
} from "./studioView";
import type { Draft } from "./types";

const POST = "Stealth mode is where good side projects go to die.\n\nI shipped a small native Mac tool every month this year.\nEach launch taught me more about distribution.\n\nBuild in public. Ship now.";

function draft(p: Partial<Draft>): Draft {
  return {
    id: 1,
    profile_id: 1,
    idea_id: null,
    angle: null,
    body: "",
    hook_options: null,
    preflight_score: null,
    preflight_flags: null,
    planned_at: null,
    status: "draft",
    visual_path: null,
    source_url: null,
    created_at: "2026-12-20T10:00:00.000Z",
    updated_at: "2026-12-20T10:00:00.000Z",
    ...p,
  };
}

describe("studio view helpers", () => {
  it("counts characters and lines including blank separators", () => {
    expect(charCount(POST)).toBe(POST.length);
    expect(lineCount(POST)).toBe(6);
    expect(lineCount("")).toBe(0);
    expect(lineCount("one line")).toBe(1);
  });

  it("colors the counter by length", () => {
    expect(counterTone(0)).toBe("empty");
    expect(counterTone(184)).toBe("ok");
    expect(counterTone(300)).toBe("warn");
    expect(counterTone(26000)).toBe("bad");
  });

  it("finds the hook used as the first line", () => {
    const hooks = ["Other hook", "Stealth mode is where good side projects go to die.", "", "", ""];
    expect(selectedHookIndex(hooks, POST)).toBe(1);
    expect(selectedHookIndex(hooks, "Nothing here")).toBe(-1);
    expect(selectedHookIndex(["", ""], "")).toBe(-1);
  });

  it("builds compact pre-flight values", () => {
    const r = scoreDraft(POST, { publishedAt: [], plannedAt: null });
    const views = checkViews(r, POST, { firstReply: "https://the-world-now.com" });
    const by = Object.fromEntries(views.map((v) => [v.id, v]));
    expect(by.length.value).toBe(POST.length + " / 280");
    expect(by.rhythm.value).toBe("6 lines");
    expect(by.hashtags.value).toBe("Clean");
    expect(by.links.value).toBe("In 1st reply");
    expect(by.spacing.value).toBe("4h+ clear");
    expect(checkViews(r, POST)[3].value).toBe("Clean");
  });

  it("shows calm idle values for an empty draft", () => {
    const r = scoreDraft("", {});
    const views = checkViews(r, "");
    expect(views.find((v) => v.id === "length")?.value).toBe("0 / 280");
    expect(views.find((v) => v.id === "hook")?.status).toBe("idle");
    expect(preflightVerdict(r, "").ring).toBe("empty");
    expect(preflightVerdict(r, "").label).toBe("Start writing to score");
  });

  it("flags a link left in the main post", () => {
    const body = "Read the launch notes at https://example.com today please";
    const views = checkViews(scoreDraft(body, {}), body);
    expect(views.find((v) => v.id === "links")?.value).toBe("Move to reply");
  });

  it("summarizes a strong draft", () => {
    const r = scoreDraft(POST, { publishedAt: [] });
    const v = preflightVerdict(r, POST);
    expect(v.ring).toBe("good");
    expect(v.summary).toMatch(/of 6 checks pass/);
  });

  it("filters, sorts and counts drafts", () => {
    const list = [
      draft({ id: 1, status: "draft", updated_at: "2026-12-21T00:00:00Z" }),
      draft({ id: 2, status: "ready", updated_at: "2026-12-23T00:00:00Z" }),
      draft({ id: 3, status: "ready", updated_at: "2026-12-22T00:00:00Z" }),
      draft({ id: 4, status: "published", updated_at: "2026-12-19T00:00:00Z" }),
    ];
    expect(draftCounts(list)).toEqual({ all: 4, draft: 2, ready: 2 });
    expect(filterDrafts(list, "all").map((d) => d.id)).toEqual([2, 3, 1, 4]);
    expect(filterDrafts(list, "ready").map((d) => d.id)).toEqual([2, 3]);
    expect(filterDrafts(list, "draft").map((d) => d.id)).toEqual([1, 4]);
  });

  it("reads pillar and preview from a draft", () => {
    expect(draftPillar({ angle: "pillar:Outlier Builder & AI" })).toBe("Outlier Builder & AI");
    expect(draftPillar({ angle: "story" })).toBeNull();
    expect(draftPreview({ body: "\n\nFirst line here\nsecond" })).toBe("First line here");
    expect(statusLabel("ready")).toBe("Ready");
    expect(statusLabel(undefined)).toBe("Draft");
  });

  it("assigns stable pillar tones", () => {
    const pillars = [{ name: "A" }, { name: "B" }, { name: "C" }];
    expect(pillarTone("A", pillars)).toBe("violet");
    expect(pillarTone("B", pillars)).toBe("cyan");
    expect(pillarTone(null, pillars)).toBe("slate");
  });

  it("formats planned slots", () => {
    expect(formatSlot("")).toBe("Pick a slot");
    expect(formatSlot("2026-12-25T18:30")).toMatch(/^25 Dec 2026 · 18:30/);
    const now = new Date(2026, 11, 25, 9, 0).getTime();
    expect(shortSlot(new Date(2026, 11, 25, 18, 30).toISOString(), now)).toBe("Today 18:30");
    expect(shortSlot(new Date(2026, 11, 26, 19, 0).toISOString(), now)).toBe("Tomorrow 19:00");
    expect(shortSlot(null, now)).toBe("No slot");
    expect(normalizeHandle("JSDevlife")).toBe("@JSDevlife");
    expect(normalizeHandle("@JSDevlife")).toBe("@JSDevlife");
  });
});
