import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Draft, PublishedPost } from "./types";

const db = vi.hoisted(() => ({ drafts: [] as Record<string, unknown>[], posts: [] as Record<string, unknown>[], sent: [] as Record<string, unknown>[], fail: null as null | ((n: number) => string | null), failSave: false }));

vi.mock("./storage", async (original) => ({
  ...(await original<typeof import("./storage")>()),
  listRows: async (t: string) => (t === "drafts" ? db.drafts : t === "published_posts" ? db.posts : []),
  listIdeas: async () => [],
  notify: async () => undefined,
  removeUnusedVisual: async () => undefined,
  upsertRow: async (t: string, row: Record<string, unknown>) => {
    if (t === "published_posts") {
      if (db.failSave) throw new Error("disk full");
      db.posts.push(row);
      return row;
    }
    const d = db.drafts.find((x) => x.id === row.id);
    return Object.assign(d ?? {}, row);
  },
  publishToX: async (input: Record<string, unknown>) => {
    const err = db.fail?.(db.sent.length);
    if (err) throw new Error(err);
    db.sent.push(input);
    return { id: String(1000 + db.sent.length) };
  },
}));

import { directPlan, postFromDraft, publishDraftToX } from "./publish";
import { isVisualFile } from "./draftVisual";

const draft = (id: number, extra: Partial<Draft> = {}) => ({ id, body: "Hello ", status: "ready", angle: null, source_url: null, visual_path: null, pillar: "Build", ...extra }) as Draft;
const add = (d: Draft) => db.drafts.push(d as unknown as Record<string, unknown>);

beforeEach(() => Object.assign(db, { drafts: [], posts: [], sent: [], fail: null, failSave: false }));

describe("directPlan", () => {
  it("sends the first-reply companion as a reply and a quoted post as a quote", () => {
    expect(directPlan(draft(1, { source_url: "https://example.com/a" }))).toEqual({ post: { text: "Hello", reply_to_tweet_id: null, quote_tweet_id: null }, firstReply: "https://example.com/a", quoteMissing: false });
    expect(directPlan(draft(1, { angle: "quote", source_url: "https://x.com/a/status/20" }))).toMatchObject({ post: { quote_tweet_id: "20" }, firstReply: "", quoteMissing: false });
    expect(directPlan(draft(1, { angle: "quote" })).quoteMissing).toBe(true);
  });
});

describe("publishDraftToX", () => {
  it("posts, records the X id, closes the draft and adds the first reply", async () => {
    add(draft(1, { source_url: "https://example.com/a", visual_path: "/v/1-2.png" }));
    const r = await publishDraftToX(1, { firstReply: true });
    expect(r).toEqual({ id: "1001", url: "https://x.com/i/status/1001", warnings: [] });
    expect(db.posts).toHaveLength(1);
    expect(db.posts[0]).toMatchObject({ x_post_id: "1001", draft_id: 1, visual_path: "/v/1-2.png", pillar: "Build" });
    expect(db.drafts[0].status).toBe("published");
    expect(db.sent[1]).toEqual({ text: "https://example.com/a", reply_to_tweet_id: "1001", quote_tweet_id: null });
    await expect(publishDraftToX(1, { firstReply: true })).rejects.toThrow("already published");
    expect(db.sent).toHaveLength(2);
  });
  it("leaves the reply out when it is not wanted, and never runs twice at once", async () => {
    add(draft(2, { source_url: "https://example.com/a" }));
    const first = publishDraftToX(2, { firstReply: false });
    await expect(publishDraftToX(2, { firstReply: false })).rejects.toThrow("already being published");
    await first;
    expect(db.sent).toHaveLength(1);
  });
  it("records nothing when X refuses", async () => {
    add(draft(3));
    db.fail = () => "refused";
    await expect(publishDraftToX(3, { firstReply: true })).rejects.toThrow("refused");
    expect(db.posts).toHaveLength(0);
    expect(db.drafts[0].status).toBe("ready");
  });
  it("reports a failed reply without hiding that the post is live", async () => {
    add(draft(4, { source_url: "https://example.com/a" }));
    db.fail = (n) => (n === 1 ? "rate limit" : null);
    const r = await publishDraftToX(4, { firstReply: true });
    expect(r.warnings[0]).toContain("rate limit");
    expect(db.drafts[0].status).toBe("published");
  });
  it("does not post again when only the recording failed", async () => {
    add(draft(5));
    db.failSave = true;
    const r = await publishDraftToX(5, { firstReply: true });
    expect(r.warnings[0]).toContain("disk full");
    db.failSave = false;
    const again = await publishDraftToX(5, { firstReply: true });
    expect(again.id).toBe(r.id);
    expect(db.sent).toHaveLength(1);
    expect(db.posts).toHaveLength(1);
  });
});

describe("attached visuals", () => {
  it("tells image files from the notes older versions saved", () => {
    expect(isVisualFile("/Users/a/Library/Application Support/com.perch.app/visuals/7-1.png")).toBe(true);
    expect(isVisualFile("data:image/png;base64,AAAA")).toBe(true);
    expect(isVisualFile("visual:stat:obsidian:16:9")).toBe(false);
    expect(isVisualFile(null)).toBe(false);
  });
  it("moves to the published post", () => {
    const p: Partial<PublishedPost> = postFromDraft(draft(1, { visual_path: "/v/1.png" }), "2026-12-26T10:00:00Z");
    expect(p.visual_path).toBe("/v/1.png");
    expect(p).not.toHaveProperty("x_post_id");
  });
});
