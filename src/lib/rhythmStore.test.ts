import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Draft } from "./types";

const grokEngageRadar = vi.fn();
const notify = vi.fn(async (_title: string, _body: string) => undefined);
vi.mock("./storage", async (original) => ({ ...(await original<typeof import("./storage")>()), grokEngageRadar, notify }));

let data: Map<string, string>;
let storage: typeof import("./storage");
let engage: typeof import("./engage");

beforeEach(async () => {
  data = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  vi.resetModules();
  notify.mockClear();
  grokEngageRadar.mockReset();
  storage = await import("./storage");
  engage = await import("./engage");
});

describe("Why? queue move", () => {
  const old = JSON.stringify([{ id: "1766000000000", text: "Reply to @a: Why?", done: false }, { id: "1766000000001", text: "Why not?", done: true }]);

  it("moves every item once, keeps a backup, and never brings deleted items back", async () => {
    data.set("perch:why-replies", old);
    expect(await Promise.all([engage.migrateWhyQueue(), engage.migrateWhyQueue()])).toEqual([2, 2]);
    const rows = await storage.listReplyRadar();
    expect(rows.map((r) => [r.id, r.kind, r.status, r.author_handle])).toEqual([["why-1766000000001", "why_queue", "resolved", ""], ["why-1766000000000", "why_queue", "open", "@a"]]);
    expect(data.get("perch:why-replies")).toBeUndefined();
    expect(data.get("perch:why-replies:moved-to-sqlite")).toBe(old);
    await storage.deleteReplyRadar("why-1766000000000");
    expect(await engage.migrateWhyQueue()).toBe(0);
    expect(await storage.listReplyRadar()).toHaveLength(1);
  });
  it("finishes an interrupted move without touching items already moved", async () => {
    data.set("perch:why-replies", old);
    await storage.upsertReplyRadar({ id: "why-1766000000000", kind: "why_queue", excerpt: "Reply to @a: Why?", status: "saved" });
    expect(await engage.migrateWhyQueue()).toBe(1);
    expect((await storage.listReplyRadar()).find((r) => r.id === "why-1766000000000")?.status).toBe("saved");
  });
  it("keeps unreadable data as a backup", async () => {
    data.set("perch:why-replies", "{broken");
    expect(await engage.migrateWhyQueue()).toBe(0);
    expect(data.get("perch:why-replies:moved-to-sqlite")).toBe("{broken");
  });
});

describe("radar actions", () => {
  it("turns a reply into an idea", async () => {
    const item = await storage.upsertReplyRadar({ kind: "high_leverage", author_handle: "@big", post_url: "https://x.com/big/status/9", excerpt: "Hot take", suggested_angle: "Disagree politely" });
    await engage.convertRadarToIdea(item);
    expect((await storage.listIdeas())[0]).toMatchObject({ title: "Hot take", source: "reply", source_url: "https://x.com/big/status/9", notes: "Reply to @big\n\nAngle: Disagree politely" });
    expect((await storage.listReplyRadar())[0].status).toBe("converted");
  });
  it("does not reopen a resolved item when Grok returns it again", async () => {
    grokEngageRadar.mockResolvedValue({ model: "grok", items: [{ handle: "big", followers: 90000, url: "https://x.com/big/status/9", text: "Hot take", posted_at: null, suggested_angle: "" }] });
    await engage.pullRadar("high_leverage");
    const [row] = await storage.listReplyRadar();
    await storage.updateReplyRadarStatus(row.id, "resolved");
    await engage.pullRadar("high_leverage");
    expect((await storage.listReplyRadar()).map((r) => r.status)).toEqual(["resolved"]);
  });
  it("does not spend a Grok call when no audition window is open", async () => {
    await engage.pullRadar("audition_reply");
    expect(grokEngageRadar).not.toHaveBeenCalled();
  });
});

describe("slots, backup and reminders", () => {
  it("rejects bad and duplicate slots, and backs everything up", async () => {
    await storage.upsertPostingSlot({ weekday: 0, time_hhmm: "09:00" });
    await expect(storage.upsertPostingSlot({ weekday: 0, time_hhmm: "09:00" })).rejects.toThrow();
    await expect(storage.upsertPostingSlot({ weekday: 0, time_hhmm: "25:00" })).rejects.toThrow();
    await storage.setStreakPauses([{ start: "2026-12-01", end: "2026-12-07" }]);
    const b = await storage.exportBackup();
    expect([b.posting_slots, b.reply_radar, b.streak_pauses].map((x) => (x as unknown[]).length)).toEqual([1, 0, 1]);
  });
  it("notifies once per slot, also after a restart, and again when the draft moves", async () => {
    const now = Date.now();
    const d = await storage.upsertRow<Draft>("drafts", { body: "Hello", status: "ready", planned_at: new Date(now - 1000).toISOString() });
    await (await import("./reminders")).checkReminders(now);
    vi.resetModules();
    await (await import("./reminders")).checkReminders(now + 15_000);
    expect(notify).toHaveBeenCalledTimes(1);
    await storage.upsertRow<Draft>("drafts", { id: d.id, planned_at: new Date(now + 10_000).toISOString() });
    await (await import("./reminders")).checkReminders(now + 20_000);
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it("publishes a draft once", async () => {
    const d = await storage.upsertRow<Draft>("drafts", { body: "Hello", status: "ready", planned_at: null });
    const { publishDraft } = await import("./publish");
    await publishDraft(d.id);
    await publishDraft(d.id);
    expect(await storage.listRows("published_posts")).toHaveLength(1);
  });
});
