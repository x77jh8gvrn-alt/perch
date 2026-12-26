import { beforeEach, describe, expect, it, vi } from "vitest";
import { exportPlanBundle, importPlanBundle } from "./plans";
import { listRows, upsertRow, type FetchedPost } from "./storage";
import { EMPTY_CAPTURE, captureRow, fillCapture, findSpotted } from "./scoutCapture";
import type { ScoutItem, VoiceSample } from "./types";
import { samplesOf, saveStyleInspiration, voiceContext, voiceKind } from "./voice";
import { voiceSystemPrompt } from "./writer";

const sample = (id: number, body: string, kind?: VoiceSample["kind"], top = 0) => ({ id, profile_id: 1, body, is_top_post: top, created_at: "", kind }) as VoiceSample;
const OWN = "YOUR OWN VOICE (primary)";
const STYLE = "STYLE INSPIRATIONS (secondary)";

describe("voice buckets in the prompt", () => {
  it("keeps own posts and inspirations in separate sections", () => {
    const p = voiceSystemPrompt(voiceContext([sample(1, "mine low"), sample(2, "theirs", "style_inspiration"), sample(3, "mine top", "own_voice", 1)]));
    const own = p.slice(p.indexOf(OWN), p.indexOf(STYLE));
    const style = p.slice(p.indexOf(STYLE));
    expect(own).toContain("mine low");
    expect(own.indexOf("mine top")).toBeLessThan(own.indexOf("mine low"));
    expect(own).not.toContain("theirs");
    expect(style).toContain("theirs");
    expect(style).not.toContain("mine");
    expect(style).toMatch(/Do NOT copy their opinions/);
  });
  it("leaves the style section out when there are none, and never calls inspirations the author's voice", () => {
    expect(voiceSystemPrompt(voiceContext([sample(1, "mine")]))).not.toContain(STYLE);
    const only = voiceSystemPrompt(voiceContext([sample(1, "theirs", "style_inspiration")]));
    expect(only).not.toContain(OWN);
    expect(only).toContain("No voice samples yet");
  });
  it("reads rows from before v1.1 as your own voice", () => {
    expect(voiceKind(sample(1, "old"))).toBe("own_voice");
    expect(samplesOf([sample(1, "old"), sample(2, "x", "style_inspiration")], "own_voice")).toHaveLength(1);
  });
});

describe("saved inspirations", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  });
  it("saves a text once and skips empty ones", async () => {
    expect(await saveStyleInspiration(" Nice hook ")).toBe(true);
    expect(await saveStyleInspiration("Nice hook")).toBe(false);
    expect(await saveStyleInspiration("  ")).toBe(false);
    expect(await listRows<VoiceSample>("voice_samples")).toMatchObject([{ body: "Nice hook", kind: "style_inspiration", is_top_post: 0 }]);
  });
  it("stays out of plan files, so it can't come back as your own voice", async () => {
    await importPlanBundle({ schema: "perch.plan.v1", plan: { name: "P", handle: "a", target_days: 90, target_followers: 1000 }, milestones: [], voice_samples: [], scout_queries: [] });
    await upsertRow("voice_samples", { profile_id: 1, body: "mine", is_top_post: 1 });
    await saveStyleInspiration("theirs");
    expect((await exportPlanBundle()).voice_samples).toEqual(["mine"]);
  });
});

const NOW = new Date(2026, 11, 26, 15).getTime();
const fetched = (p: Partial<FetchedPost> = {}): FetchedPost => ({ id: "20", url: "https://x.com/jack/status/20", handle: "jack", author_name: "jack", text: "just setting up my twttr", posted_at: "2006-03-21T20:50:14.000Z", views: null, likes: 5, replies: 1, reposts: null, source: "syndication", truncated: false, note: null, ...p });

describe("add a post you spotted", () => {
  it("fills the fields from X and keeps what was typed", () => {
    const f = { ...EMPTY_CAPTURE, url: "https://x.com/jack/status/20" };
    expect(fillCapture(f, fetched())).toMatchObject({ author: "@jack", body: "just setting up my twttr", views: "" });
    expect(fillCapture({ ...f, author: "@me", body: "typed", views: "7" }, fetched({ views: 900 }))).toMatchObject({ author: "@me", body: "typed", views: "7" });
    expect(fillCapture(f, fetched({ views: 900 })).views).toBe("900");
  });
  it("finds the same post again whatever the link looks like", () => {
    const items = [{ id: 4, source: "train", url: "https://twitter.com/jack/status/20?s=46" }, { id: 5, source: "query", url: "https://x.com/jack/status/20" }] as ScoutItem[];
    expect(findSpotted("https://x.com/i/status/20", items)?.id).toBe(4);
    expect(findSpotted("https://x.com/jack/status/21", items)).toBeNull();
    expect(findSpotted("", items)).toBeNull();
  });
  it("builds a new row, and an update that keeps known values", () => {
    const f = fillCapture({ ...EMPTY_CAPTURE, url: "https://x.com/jack/status/20?s=1" }, fetched());
    const row = captureRow(f, fetched(), null, NOW);
    expect(row).toMatchObject({ source: "train", url: "https://x.com/jack/status/20", author: "@jack", posted_at: "2006-03-21T20:50:14.000Z", views: null, lane: null });
    expect(row).not.toHaveProperty("id");
    const old = { id: 4, views: 1200, lane: "Greece", body: "old", posted_at: "2006-03-21T20:50:14.000Z" } as ScoutItem;
    expect(captureRow({ ...f, body: "" }, null, old, NOW)).toMatchObject({ id: 4, views: 1200, lane: "Greece", body: "old" });
  });
  it("falls back to now for a post typed without a link", () => {
    expect(captureRow({ ...EMPTY_CAPTURE, body: "typed" }, null, null, NOW)).toMatchObject({ url: null, body: "typed", posted_at: new Date(NOW).toISOString() });
  });
});
