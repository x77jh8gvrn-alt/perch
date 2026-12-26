import { beforeEach, describe, expect, it, vi } from "vitest";
import { draftFromIdea, filterIdeas, groupIdeas, ideaFromCapture, ideaFromFeed, ideaFromScout, ideaSeedText, ideaStatusForDraft, linkedDraft, openIdeaDraft, savedSourceUrls, syncIdeaForDraft, titleFromUrl, topIdea, turnIdeaIntoDraft } from "./ideas";
import { isQuickCaptureKey } from "./quickCapture";
import { deleteIdea, exportBackup, listIdeas, listRows, updateIdeaStatus, upsertIdea } from "./storage";
import type { Draft, Idea } from "./types";

function idea(p: Partial<Idea> = {}): Idea {
  return { id: "i1", title: "Title", notes: "", pillar: "", source: "manual", source_url: "", status: "idea", linked_draft_id: null, created_at: "2026-12-01", updated_at: "2026-12-01", ...p };
}

describe("quick capture parsing", () => {
  it("splits a thought from its link", () => {
    expect(ideaFromCapture({ text: "Greek buses beat Oslo's https://x.com/a/status/1?s=46.", notes: "check prices", pillar: "Contrasts" })).toEqual({
      title: "Greek buses beat Oslo's.",
      notes: "check prices",
      pillar: "Contrasts",
      source: "quick-capture",
      source_url: "https://x.com/a/status/1?s=46",
      status: "idea",
    });
  });
  it("names a bare link", () => {
    expect(ideaFromCapture({ text: "https://x.com/jack/status/20" })?.title).toBe("Post by @jack");
    expect(titleFromUrl("https://www.example.com/news/why-europe-is-tired.html")).toBe("Why europe is tired");
    expect(titleFromUrl("https://www.example.com/")).toBe("example.com");
    expect(titleFromUrl("https://x.com/i/status/20")).toBe("Post on X");
  });
  it("keeps extra lines, and the full text when the title is cut", () => {
    expect(ideaFromCapture({ text: "First\nsecond\nthird" })).toMatchObject({ title: "First", notes: "second\nthird" });
    const long = "word ".repeat(60).trim();
    const cut = ideaFromCapture({ text: long });
    expect(cut?.title.length).toBeLessThanOrEqual(140);
    expect(cut?.title.endsWith("…")).toBe(true);
    expect(cut?.notes).toBe(long);
  });
  it("ignores empty input", () => {
    expect(ideaFromCapture({ text: "  \n " })).toBeNull();
  });
  it("opens on Option+Shift+P or Command+Shift+P only", () => {
    const key = (k: Partial<KeyboardEvent>) => isQuickCaptureKey({ code: "KeyP", altKey: false, shiftKey: false, metaKey: false, ctrlKey: false, ...k });
    expect(key({ altKey: true, shiftKey: true })).toBe(true);
    expect(key({ metaKey: true, shiftKey: true })).toBe(true);
    expect(key({ metaKey: true })).toBe(false);
    expect(key({ shiftKey: true })).toBe(false);
    expect(key({ altKey: true, metaKey: true, shiftKey: true })).toBe(false);
    expect(key({ altKey: true, shiftKey: true, code: "KeyK" })).toBe(false);
  });
});

describe("ideas from Scout and RSS", () => {
  it("keeps the headline and the article link", () => {
    expect(ideaFromFeed({ title: " EU passes law ", link: "https://e.com/a", published: null, summary: "sum" }, "Europe")).toMatchObject({ title: "EU passes law", source: "rss", source_url: "https://e.com/a", notes: "sum", pillar: "Europe" });
  });
  it("keeps the author, angle and reason from a scouted post", () => {
    const i = ideaFromScout({ body: "Post text", author: "@a", url: "https://x.com/a/status/1", why: "timely", quote_angle: "my take" }, "AI");
    expect(i).toMatchObject({ title: "Post text", source: "scout", source_url: "https://x.com/a/status/1", pillar: "AI" });
    expect(i.notes).toBe("From @a\n\nAngle: my take\n\nWhy: timely");
  });
});

describe("filters and board", () => {
  const list = [idea({ id: "a", pillar: "AI", source: "rss", title: "Codex limits" }), idea({ id: "b", pillar: "AI", status: "ready", notes: "codex notes" }), idea({ id: "c", status: "posted", source_url: "https://e.com/a" })];
  const ids = (f: Partial<Parameters<typeof filterIdeas>[1]>) => filterIdeas(list, { pillar: "", source: "all", query: "", ...f }).map((i) => i.id);
  it("combines pillar, source and search", () => {
    expect(ids({})).toEqual(["a", "b", "c"]);
    expect(ids({ pillar: "AI" })).toEqual(["a", "b"]);
    expect(ids({ pillar: "AI", source: "rss" })).toEqual(["a"]);
    expect(ids({ query: "CODEX" })).toEqual(["a", "b"]);
    expect(ids({ query: "codex notes" })).toEqual(["b"]);
  });
  it("groups by column", () => {
    const g = groupIdeas(list);
    expect([g.idea.length, g.drafting.length, g.ready.length, g.posted.length]).toEqual([1, 0, 1, 1]);
  });
  it("knows which links are saved", () => {
    expect([...savedSourceUrls(list)]).toEqual(["https://e.com/a"]);
  });
});

describe("turning an idea into a draft", () => {
  it("prefills title, notes, pillar and the first-reply link", () => {
    expect(draftFromIdea(idea({ notes: "n", pillar: "AI", source_url: "https://e.com/a" }), "now")).toMatchObject({ body: "Title\n\nn", pillar: "AI", angle: "pillar:AI", source_url: "https://e.com/a", idea_id: "i1", status: "draft", channel: "x" });
  });
  it("keeps research notes out of the post", () => {
    expect(draftFromIdea(idea({ source: "scout", notes: "Why: x" }), "now").body).toBe("Title");
  });
  it("does not repeat a title that was cut from the notes", () => {
    expect(draftFromIdea(idea({ title: "A long…", notes: "A long thought in full" }), "now").body).toBe("A long thought in full");
  });
});

describe("browser storage", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  });

  it("Start Post opens the idea touched last, and resumes its draft", async () => {
    expect(topIdea([])).toBeNull();
    expect(topIdea([idea({ id: "p", status: "posted", updated_at: "2026-12-09" })])).toBeNull();
    expect(topIdea([idea({ id: "a" }), idea({ id: "b", updated_at: "2026-12-05" })])?.id).toBe("b");
    expect(ideaSeedText({ title: "T", notes: "N" })).toContain("T");

    const saved = await upsertIdea({ title: "Honey", notes: "for a boiler" });
    const first = await openIdeaDraft(saved, []);
    expect(first.created).toBe(true);
    const linked = (await listIdeas())[0];
    const drafts = await listRows<Draft>("drafts");
    expect(await openIdeaDraft(linked, drafts)).toEqual({ id: first.id, created: false });
    expect((await openIdeaDraft(linked, drafts.map((d) => ({ ...d, status: "published" as const })))).created).toBe(true);
  });

  it("creates, partially updates, moves and deletes ideas", async () => {
    const a = await upsertIdea({ title: " A ", pillar: "AI" });
    expect(a).toMatchObject({ title: "A", source: "manual", status: "idea", linked_draft_id: null });
    expect(await upsertIdea({ id: a.id, notes: "n" })).toMatchObject({ title: "A", notes: "n", pillar: "AI", created_at: a.created_at });
    expect((await updateIdeaStatus(a.id, "ready")).status).toBe("ready");
    expect(await listIdeas()).toHaveLength(1);
    await expect(upsertIdea({ title: " " })).rejects.toThrow("empty");
    await expect(updateIdeaStatus("nope", "ready")).rejects.toThrow("nope");
    expect((await exportBackup()).ideas).toHaveLength(1);
    await deleteIdea(a.id);
    expect(await listIdeas()).toEqual([]);
  });

  it("links the new draft and follows its status", async () => {
    const a = await upsertIdea({ title: "A", source_url: "https://e.com/a" });
    const draftId = await turnIdeaIntoDraft(a);
    const drafts = await listRows<Draft>("drafts");
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ id: draftId, source_url: "https://e.com/a", idea_id: a.id });
    const linked = (await listIdeas())[0];
    expect(linked).toMatchObject({ status: "drafting", linked_draft_id: String(draftId), source_url: "https://e.com/a" });
    expect(linkedDraft(linked, drafts)?.id).toBe(draftId);
    expect(linkedDraft(linked, [])).toBeNull();
    await syncIdeaForDraft(draftId, "ready");
    expect((await listIdeas())[0].status).toBe("ready");
    await syncIdeaForDraft(draftId, "published");
    expect((await listIdeas())[0].status).toBe("posted");
    await syncIdeaForDraft(999, "ready");
    expect((await listIdeas())[0].status).toBe("posted");
  });

  it("maps draft status to a column", () => {
    expect((["draft", "ready", "published"] as const).map(ideaStatusForDraft)).toEqual(["drafting", "ready", "posted"]);
  });
});
