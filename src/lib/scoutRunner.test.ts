import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GrokScoutPost } from "./storage";
import type { ScoutItem } from "./types";

const grokScoutX = vi.fn();
const notify = vi.fn(async () => undefined);
vi.mock("./storage", async (original) => ({ ...(await original<typeof import("./storage")>()), grokScoutX, notify }));

const post = (minutes: number, p: Partial<GrokScoutPost> = {}): GrokScoutPost => ({
  author: "", handle: "friend", summary: "hello", posted_at: null, views: 50000, why_it_matters: "", suggested_quote_angle: "", suggested_original_angle: "", lane: "",
  url: "https://x.com/friend/status/" + (BigInt(Date.now() - minutes * 60000 - 1288834974657) << 22n).toString(), ...p,
});
const reply = (posts: GrokScoutPost[]) => ({ topics: [], posts, citations: [], model: "grok", x_posts_fetched: null });

describe("runScout", () => {
  let runner: typeof import("./scoutRunner");
  let storage: typeof import("./storage");

  beforeEach(async () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
    vi.stubGlobal("document", { hasFocus: () => true });
    vi.resetModules();
    vi.clearAllMocks();
    runner = await import("./scoutRunner");
    storage = await import("./storage");
    await storage.upsertRow<ScoutItem>("scout_items", { source: "query", body: "dad min_faves:50", lane: "Family" });
    await storage.upsertRow<ScoutItem>("scout_items", { source: "watchlist", author: "@friend", body: "@friend" });
  });

  const train = async () => (await storage.listRows<ScoutItem>("scout_items")).filter((r) => r.source === "train");

  it("searches saved queries and watched accounts, then refreshes instead of duplicating", async () => {
    const p = post(30);
    grokScoutX.mockResolvedValueOnce(reply([p])).mockResolvedValueOnce(reply([{ ...p, views: 90000 }]));
    await runner.runScout();
    expect(grokScoutX.mock.calls[0][0]).toMatchObject({ queries: ["dad min_faves:50", "from:friend"], hours_back: 24 });
    expect(runner.getScoutRun()).toMatchObject({ busy: false, error: null, message: "Added 1 post." });
    await runner.runScout();
    expect((await train()).map((r) => r.views)).toEqual([90000]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("notifies once per climbing post on automatic runs", async () => {
    const p = post(30);
    grokScoutX.mockResolvedValue(reply([p]));
    await runner.runScout({ auto: true });
    await runner.runScout({ auto: true });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]).toEqual([expect.stringContaining("@friend is climbing"), expect.stringContaining("an account you watch")]);
  });

  it("runs one saved query with its lane and leaves the refresh clock alone", async () => {
    grokScoutX.mockResolvedValue(reply([post(30)]));
    await runner.runScout({ query: "dad min_faves:50", lane: "Family" });
    expect(grokScoutX.mock.calls[0][0]).toMatchObject({ pillars: [], queries: ["dad min_faves:50"] });
    expect((await train())[0].lane).toBe("Family");
    expect(runner.getScoutRun().lastRunAt).toBeNull();
  });

  it("reports a failure and waits for the next slot", async () => {
    runner.setScoutAuto(true);
    grokScoutX.mockRejectedValue(new Error("No xAI key"));
    await runner.runScout({ auto: true });
    const s = runner.getScoutRun();
    expect(s).toMatchObject({ busy: false, error: "No xAI key", auto: true });
    expect(s.nextRunAt! - s.lastRunAt!).toBe(15 * 60 * 1000);
    runner.setScoutAuto(false);
    expect(runner.getScoutRun().nextRunAt).toBeNull();
  });
});
