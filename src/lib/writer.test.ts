import { describe, expect, it } from "vitest";
import { manualExpand, manualHooks, parseExpansion, parseHooks, voiceSystemPrompt } from "./writer";
import { buildReviewMarkdown } from "./review";

describe("writer helpers", () => {
  it("builds five manual hooks and five manual angles", () => {
    expect(manualHooks("Borders matter")).toHaveLength(5);
    expect(manualExpand("Borders matter").map((d) => d.angle)).toEqual(["standalone", "story", "contrast", "question", "quote"]);
  });

  it("parses AI hook lists", () => {
    expect(parseHooks("1. First hook\n- Second hook\n\n3) Third hook")).toEqual(["First hook", "Second hook", "Third hook"]);
  });

  it("parses AI expansions separated by ===", () => {
    const out = parseExpansion("Standalone take: A\n===\nB\n===\nC\n===\nD\n===\nE");
    expect(out).toHaveLength(5);
    expect(out[0].body).toBe("A");
    expect(out[4].angle).toBe("quote");
  });

  it("includes voice samples in the system prompt", () => {
    expect(voiceSystemPrompt({ samples: ["My top post"] })).toContain("My top post");
  });
});

describe("Sunday review markdown", () => {
  it("groups posts by verdict", () => {
    const md = buildReviewMarkdown(
      "2026-12-21",
      [
        { id: 1, profile_id: 1, draft_id: null, x_post_id: null, body: "Winner", published_at: "2026-12-22T10:00:00Z", views: 2000, likes: null, replies: null, reposts: null, bookmarks: null, is_v2_candidate: 0 },
        { id: 2, profile_id: 1, draft_id: null, x_post_id: null, body: "Flop", published_at: "2026-12-23T10:00:00Z", views: 20, likes: null, replies: null, reposts: null, bookmarks: null, is_v2_candidate: 0 },
      ],
      [{ id: 1, profile_id: 1, week_start: "2026-12-21", post_id: 1, verdict: "repeat", note: "story angle", created_at: "" }],
      100,
    );
    expect(md).toContain("## Repeat\n\n- Winner (2,000 views) — story angle");
    expect(md).toContain("## Not tagged\n\n- Flop (20 views)");
  });
});
