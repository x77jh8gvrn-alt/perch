import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAY_MS,
  EMPTY_SCAN_STATE,
  FRESH_MS,
  MAX_BATCH,
  isHandWritten,
  nextCursor,
  parseScanAnalysis,
  planScanChanges,
  scanFetchSince,
  scanWindow,
  selectScanPosts,
  type ScanPost,
} from "./profileScan";
import type { LearningRule } from "./types";

const NOW = new Date("2026-12-29T12:00:00Z").getTime();
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const HOUR = 3_600_000;

const post = (id: number, ago: number, more: Partial<ScanPost> = {}): ScanPost => ({
  id, x_post_id: "x" + id, body: "Original post " + id, published_at: iso(ago), views: 100 * id, likes: 1, replies: 0, reposts: 0, bookmarks: 0, ...more,
});
const rule = (id: string, more: Partial<LearningRule> = {}): LearningRule => ({
  id, polarity: "repeat", scope: "global", rule: "Rule " + id, rationale: "", trigger_type: "none", trigger_value: "", confidence: "emerging",
  evidence_count: 1, evidence_post_urls: [], created_at: "2026-12-01", updated_at: "2026-12-01", ...more,
});

describe("scan cursor", () => {
  it("starts the first scan 30 days back", () => {
    const w = scanWindow(EMPTY_SCAN_STATE, NOW);
    expect(w.firstScan).toBe(true);
    expect(new Date(w.since).getTime()).toBe(NOW - 30 * DAY_MS);
  });

  it("later scans still look back to the horizon, so late-logged older posts are picked up", () => {
    const horizon = iso(40 * DAY_MS);
    const w = scanWindow({ ...EMPTY_SCAN_STATE, horizon_at: horizon, cursor_at: iso(2 * DAY_MS) }, NOW);
    expect(w.firstScan).toBe(false);
    expect(w.since).toBe(horizon);
  });

  it("skips analyzed posts, replies and reposts, and holds posts under 24 hours", () => {
    const posts = [post(1, 5 * DAY_MS), post(2, 4 * DAY_MS), post(3, 3 * DAY_MS, { body: "@bob thanks" }), post(4, 2 * DAY_MS, { body: "RT @bob: hi" }), post(5, 2 * HOUR)];
    const sel = selectScanPosts(posts, ["x:x1"], EMPTY_SCAN_STATE, NOW);
    expect(sel.batch.map((p) => p.id)).toEqual([2]);
    expect(sel.fresh.map((p) => p.id)).toEqual([5]);
    expect(sel.skipped).toBe(2);
  });

  it("moves the cursor to the oldest fresh post so it is judged next time", () => {
    const sel = selectScanPosts([post(1, 3 * DAY_MS), post(2, 10 * HOUR), post(3, 2 * HOUR)], [], EMPTY_SCAN_STATE, NOW);
    // The cursor never passes the 24h line, and selection relies on the analyzed list, so the fresh posts stay eligible.
    expect(new Date(nextCursor(sel, EMPTY_SCAN_STATE, NOW)).getTime()).toBe(NOW - FRESH_MS);
    expect(sel.fresh.map((p) => p.id)).toEqual([2, 3]);
  });

  it("moves the cursor to the 24h line when nothing is waiting, and never before the horizon", () => {
    const sel = selectScanPosts([post(1, 3 * DAY_MS)], [], EMPTY_SCAN_STATE, NOW);
    expect(new Date(nextCursor(sel, EMPTY_SCAN_STATE, NOW)).getTime()).toBe(NOW - FRESH_MS);
    const state = { ...EMPTY_SCAN_STATE, horizon_at: iso(1 * HOUR) };
    expect(nextCursor({ batch: [], fresh: [], deferred: [], skipped: 0 }, state, NOW)).toBe(state.horizon_at);
  });

  it("caps the batch and keeps the cursor at the oldest deferred post", () => {
    const posts = Array.from({ length: MAX_BATCH + 3 }, (_, i) => post(i + 1, (MAX_BATCH + 5 - i) * DAY_MS / 2));
    const sel = selectScanPosts(posts, [], EMPTY_SCAN_STATE, NOW);
    expect(sel.batch).toHaveLength(MAX_BATCH);
    expect(sel.deferred).toHaveLength(3);
    expect(nextCursor(sel, EMPTY_SCAN_STATE, NOW)).toBe(sel.deferred[0].published_at);
  });

  it("a fresh post judged later is not analyzed twice", () => {
    const p = post(7, 30 * HOUR);
    const first = selectScanPosts([p], [], EMPTY_SCAN_STATE, NOW - DAY_MS);
    expect(first.fresh.map((x) => x.id)).toEqual([7]);
    const state = { ...EMPTY_SCAN_STATE, horizon_at: scanWindow(EMPTY_SCAN_STATE, NOW - DAY_MS).since, cursor_at: nextCursor(first, EMPTY_SCAN_STATE, NOW - DAY_MS) };
    const second = selectScanPosts([p], [], state, NOW);
    expect(second.batch.map((x) => x.id)).toEqual([7]);
    const third = selectScanPosts([p], ["x:x7"], { ...state, cursor_at: nextCursor(second, state, NOW) }, NOW + DAY_MS);
    expect(third.batch).toHaveLength(0);
  });
});

describe("planning rule changes", () => {
  const batch = [post(1, 3 * DAY_MS), post(2, 2 * DAY_MS)];
  const change = (more: Record<string, unknown>) => ({ action: "add", rule_id: "", polarity: "repeat", scope: "global", rule: "", rationale: "", trigger_type: "none", trigger_value: "", evidence: ["#1"], reason: "", ...more });
  const plan = (changes: Record<string, unknown>[], rules: LearningRule[]) =>
    planScanChanges(parseScanAnalysis(JSON.stringify({ summary: "s", changes: changes.map(change) })), rules, batch, "jsdevlife");

  it("adds a new evidenced rule with origin scan", () => {
    const p = plan([{ rule: "Open with a lived detail" }], []);
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0].kind).toBe("new");
    expect(p.changes[0].fields.origin).toBe("scan");
    expect(p.changes[0].evidence[0]).toContain("/status/x1");
  });

  it("drops proposals whose evidence is not a post this scan analyzed", () => {
    const p = plan([{ rule: "Something", evidence: ["#9"] }], []);
    expect(p.changes).toHaveLength(0);
    expect(p.dropped[0]).toContain("no analyzed post");
  });

  it("strengthens a similar existing rule instead of adding a duplicate", () => {
    const p = plan([{ rule: "Rule a" }], [rule("a")]);
    expect(p.changes.map((c) => c.kind)).toEqual(["strengthened"]);
    expect(p.changes[0].fields.evidence_count).toBe(2);
  });

  it("rewords rules with no recorded origin and rules from the AI or a scan", () => {
    for (const origin of [undefined, "", "ai", "scan"]) {
      const p = plan([{ action: "update", rule_id: "a", rule: "Rule a, but sharper" }], [rule("a", { origin })]);
      expect(p.changes.map((c) => c.kind), String(origin)).toEqual(["updated"]);
      expect(p.changes[0].text).toBe("Rule a, but sharper");
    }
  });

  it("never rewords a hand-written rule, only strengthens it", () => {
    const r = rule("a", { origin: "user" });
    expect(isHandWritten(r)).toBe(true);
    expect(isHandWritten(rule("b"))).toBe(false);
    const p = plan([{ action: "update", rule_id: "a", rule: "Changed by scan" }], [r]);
    expect(p.changes.map((c) => c.kind)).toEqual(["strengthened"]);
    expect(p.changes[0].fields.rule).toBeUndefined();
  });

  it("retires only with at least two contradicting posts", () => {
    expect(plan([{ action: "retire", rule_id: "a", evidence: ["#1"] }], [rule("a")]).changes).toHaveLength(0);
    const p = plan([{ action: "retire", rule_id: "a", evidence: ["#1", "#2"] }], [rule("a")]);
    expect(p.changes.map((c) => c.kind)).toEqual(["retired"]);
    expect(p.changes[0].fields.confidence).toBe("retired");
  });
});

describe("running and undoing a scan", () => {
  let data: Map<string, string>;
  beforeEach(() => {
    data = new Map();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    vi.stubGlobal("window", { dispatchEvent: () => true });
    vi.resetModules();
  });

  it("applies changes, advances the cursor, and undo restores the playbook", async () => {
    const storage = await import("./storage");
    const runner = await import("./profileScanRunner");
    await storage.upsertRow("profiles", { id: 1, handle: "jsdevlife" });
    await storage.upsertRow("published_posts", { body: "Old legacy rule post", x_post_id: "111", published_at: iso(3 * DAY_MS), views: 500 });
    await storage.upsertRow("published_posts", { body: "Second post", x_post_id: "222", published_at: iso(2 * DAY_MS), views: 50 });
    const legacy = await storage.upsertLearningRule({ polarity: "repeat", scope: "global", rule: "Legacy rule wording" });
    expect(legacy.origin ?? "").toBe("");

    vi.spyOn(storage, "aiGenerate").mockResolvedValue({
      text: JSON.stringify({
        summary: "Worked.",
        changes: [
          { action: "update", rule_id: legacy.id, rule: "Legacy rule, sharpened", evidence: ["#1"], polarity: "repeat", scope: "global" },
          { action: "add", rule: "End on a question", evidence: ["#2"], polarity: "repeat", scope: "global" },
        ],
      }),
    } as never);

    const res = await runner.runProfileScan();
    expect(res.analyzed).toBe(2);
    let rules = await storage.listLearningRules();
    expect(rules.find((r) => r.id === legacy.id)?.rule).toBe("Legacy rule, sharpened");
    expect(rules.some((r) => r.rule === "End on a question")).toBe(true);
    expect(await storage.listAnalyzedScanPosts()).toHaveLength(2);
    const state = await storage.getProfileScanState();
    expect(state.last_scan_id).toBe(res.scanId);
    expect(state.horizon_at).not.toBe("");

    // Nothing new: the next scan does not analyze the same posts again.
    const again = await runner.runProfileScan();
    expect(again.analyzed).toBe(0);

    const msg = await runner.undoProfileScan(res.scanId!);
    expect(msg).toContain("undone");
    rules = await storage.listLearningRules();
    expect(rules.find((r) => r.id === legacy.id)?.rule).toBe("Legacy rule wording");
    expect(rules.some((r) => r.rule === "End on a question")).toBe(false);
    expect(await storage.listAnalyzedScanPosts()).toHaveLength(0);
    expect((await storage.getProfileScanState()).last_scan_id).toBe("");
    expect(await runner.undoProfileScan(res.scanId!)).toContain("already undone");
  });

  it("undo keeps a rule the user edited after the scan", async () => {
    const storage = await import("./storage");
    const runner = await import("./profileScanRunner");
    await storage.upsertRow("profiles", { id: 1, handle: "jsdevlife" });
    await storage.upsertRow("published_posts", { body: "A post", x_post_id: "333", published_at: iso(3 * DAY_MS), views: 500 });
    vi.spyOn(storage, "aiGenerate").mockResolvedValue({ text: JSON.stringify({ summary: "", changes: [{ action: "add", rule: "Scan rule", evidence: ["#1"], polarity: "repeat", scope: "global" }] }) } as never);
    const res = await runner.runProfileScan();
    const created = (await storage.listLearningRules()).find((r) => r.rule === "Scan rule")!;
    await new Promise((r) => setTimeout(r, 5));
    await storage.upsertLearningRule({ id: created.id, rule: "Scan rule, edited by me", origin: "user" });
    const msg = await runner.undoProfileScan(res.scanId!);
    expect(msg).toContain("kept");
    expect((await storage.listLearningRules()).some((r) => r.rule === "Scan rule, edited by me")).toBe(true);
  });
});

describe("scan review regressions", () => {
  it("fetches later scans from the saved cursor", () => {
    const cursor = iso(2 * DAY_MS);
    const state = { ...EMPTY_SCAN_STATE, horizon_at: iso(40 * DAY_MS), cursor_at: cursor };
    expect(scanFetchSince(state, NOW)).toBe(cursor);
  });

  it("does not reanalyze a local post after it gains an X id", () => {
    expect(selectScanPosts([post(1, 3 * DAY_MS)], ["local:1"], EMPTY_SCAN_STATE, NOW).batch).toHaveLength(0);
  });
});

describe("scan failure regressions", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    vi.stubGlobal("window", { dispatchEvent: () => true });
    vi.resetModules();
  });

  it("leaves posts unanalyzed and keeps the cursor when the AI answer is invalid", async () => {
    const storage = await import("./storage");
    const runner = await import("./profileScanRunner");
    await storage.upsertRow("profiles", { id: 1, handle: "jsdevlife" });
    await storage.upsertRow("published_posts", { body: "A logged post", x_post_id: "111", published_at: iso(3 * DAY_MS), views: 500 });
    const state = { horizon_at: iso(30 * DAY_MS), cursor_at: iso(4 * DAY_MS), last_scan_at: iso(2 * DAY_MS), last_scan_id: "" };
    await storage.saveProfileScanState(state);
    for (const text of ["not json", "{}", '{"summary":"ok"}', '{"changes":[{"action":"unknown"}]}']) {
      vi.spyOn(storage, "aiGenerate").mockResolvedValue({ text } as never);
      await expect(runner.runProfileScan()).rejects.toThrow();
      expect(await storage.listAnalyzedScanPosts()).toEqual([]);
      expect(await storage.getProfileScanState()).toEqual(state);
      expect(await storage.listLearningRules()).toEqual([]);
    }
    expect(parseScanAnalysis('{"summary":"No changes","changes":[]}').changes).toEqual([]);
  });

  it("stops without advancing when fetching from X fails", async () => {
    const storage = await import("./storage");
    const runner = await import("./profileScanRunner");
    await storage.upsertRow("profiles", { id: 1, handle: "jsdevlife" });
    const rows = await storage.listRows("profiles");
    const state = { horizon_at: iso(30 * DAY_MS), cursor_at: iso(4 * DAY_MS), last_scan_at: iso(2 * DAY_MS), last_scan_id: "" };
    vi.spyOn(storage, "listRows").mockImplementation((async (table: string) => table === "profiles" ? rows : []) as never);
    vi.spyOn(storage, "getProfileScanState").mockResolvedValue(state);
    const save = vi.spyOn(storage, "saveProfileScanState");
    const mark = vi.spyOn(storage, "markScanPostsAnalyzed");
    const fetch = vi.spyOn(storage, "grokProfilePosts").mockRejectedValue(new Error("Could not read posts from one week"));
    vi.spyOn(storage, "isTauri").mockReturnValue(true);
    await expect(runner.runProfileScan()).rejects.toThrow("scan position was not changed");
    expect(fetch).toHaveBeenCalledWith("jsdevlife", state.cursor_at.slice(0, 10));
    expect(save).not.toHaveBeenCalled();
    expect(mark).not.toHaveBeenCalled();
  });
});
