import { describe, expect, it } from "vitest";
import {
  dedupeViralSources,
  filterActiveFeed,
  filterSavedFeed,
  findPlaceholders,
  formatCompactCount,
  formatPostAge,
  generateDraftForSource,
  isMissingKeyError,
  isTooSimilar,
  knownMetricsSummary,
  measureSimilarity,
  normalizeGrokViralPost,
  parseViralDraftResponse,
  rankViralSources,
  scoreViralSource,
  usedSourceIds,
  viralDraftPrompt,
  type ViralSource,
} from "./todayFeed";
import type { TodayFeedItem } from "./types";

const NOW = Date.parse("2026-12-29T16:00:00Z");

function makeSource(over: Partial<ViralSource> = {}): ViralSource {
  return {
    url: "https://x.com/alice/status/1900000000000000001",
    postId: "1900000000000000001",
    author: "Alice",
    handle: "alice",
    authorFollowers: 10_000,
    text: "Builders ship daily.\nMost people only talk.\nThat is the whole game.",
    postedAt: "2026-12-29T14:00:00Z",
    views: 250_000,
    likes: 4_000,
    replies: 220,
    reposts: 500,
    pillar: "Builders",
    ...over,
  };
}

function makeFeedItem(over: Partial<TodayFeedItem> = {}): TodayFeedItem {
  return {
    id: "today-1",
    source_url: "https://x.com/alice/status/1900000000000000001",
    source_post_id: "1900000000000000001",
    source_author: "Alice",
    source_handle: "alice",
    source_author_followers: 10_000,
    source_excerpt: "Source text",
    source_posted_at: "2026-12-29T14:00:00Z",
    source_views: 250_000,
    source_likes: 4_000,
    source_replies: null,
    source_reposts: null,
    source_score: 50,
    pillar: "Builders",
    structure_note: "3 beats -> verdict",
    draft_body: "My original draft.",
    status: "active",
    copied_at: null,
    created_at: "2026-12-29T15:00:00Z",
    updated_at: "2026-12-29T15:00:00Z",
    ...over,
  };
}

describe("viral discovery parsing, deduping, and ranking", () => {
  it("rejects posts without a real X status URL or text", () => {
    expect(
      normalizeGrokViralPost({
        author: "NoLink",
        handle: "nolink",
        author_followers: null,
        url: "https://x.com/nolink",
        text: "Hello",
        posted_at: null,
        views: 1000,
        likes: null,
        replies: null,
        reposts: null,
        pillar: "",
        why_trending: "",
      }),
    ).toBeNull();

    const ok = normalizeGrokViralPost({
      author: "Jane",
      handle: "@Jane",
      author_followers: 5000,
      url: "https://twitter.com/Jane/status/1900000000000000099?s=20",
      text: "Real post text",
      posted_at: "2026-12-29T15:00:00Z",
      views: null,
      likes: 120,
      replies: null,
      reposts: null,
      pillar: "Tech",
      why_trending: "climbing",
    });
    expect(ok).not.toBeNull();
    expect(ok!.postId).toBe("1900000000000000099");
    expect(ok!.url).toBe("https://x.com/jane/status/1900000000000000099");
    expect(ok!.views).toBeNull();
    expect(ok!.likes).toBe(120);
  });

  it("dedupes already used/skipped posts, own handle, and batch duplicates", () => {
    const existing = [
      makeFeedItem({ id: "t1", source_post_id: "111", status: "skipped" }),
      makeFeedItem({ id: "t2", source_post_id: "222", status: "copied" }),
    ];
    const candidates = [
      makeSource({ postId: "111", url: "https://x.com/a/status/111" }),
      makeSource({ postId: "222", url: "https://x.com/b/status/222" }),
      makeSource({ postId: "333", url: "https://x.com/me/status/333", handle: "Me" }),
      makeSource({ postId: "444", url: "https://x.com/c/status/444", handle: "c" }),
      makeSource({ postId: "444", url: "https://twitter.com/c/status/444?s=20", handle: "c" }),
    ];
    const res = dedupeViralSources(candidates, existing, "@me");
    expect(res.map((r) => r.postId)).toEqual(["444"]);
    expect(usedSourceIds(existing).has("111")).toBe(true);
    expect(usedSourceIds(existing).has("222")).toBe(true);
  });

  it("ranks faster breakout posts from smaller accounts above slower mega-account posts", () => {
    const pillars = [{ name: "Builders", description: "shipping software" }];
    const watched = new Set(["smallbuilder"]);
    const breakout = makeSource({
      postId: "1",
      handle: "smallbuilder",
      authorFollowers: 3_000,
      views: 300_000,
      likes: 6_000,
      postedAt: "2026-12-29T14:00:00Z",
      pillar: "Builders",
    });
    const slowMega = makeSource({
      postId: "2",
      handle: "mega",
      authorFollowers: 2_000_000,
      views: 120_000,
      likes: 900,
      postedAt: "2026-12-28T10:00:00Z",
      pillar: "Other",
    });
    const noMetrics = makeSource({
      postId: "3",
      handle: "unknown",
      authorFollowers: null,
      views: null,
      likes: null,
      replies: null,
      reposts: null,
      postedAt: null,
      pillar: "",
    });
    const ranked = rankViralSources([noMetrics, slowMega, breakout], { pillars, watched, now: NOW });
    expect(ranked.map((r) => r.source.postId)).toEqual(["1", "2", "3"]);
    expect(scoreViralSource(breakout, { pillars, watched, now: NOW })).toBeGreaterThan(
      scoreViralSource(slowMega, { pillars, watched, now: NOW }),
    );
  });
});

describe("response parsing, similarity check, and placeholders", () => {
  it("parses STRUCTURE + separator + draft cleanly", () => {
    const parsed = parseViralDraftResponse(
      "STRUCTURE: 3 repeated beats -> twist -> verdict\n---\nSmall teams ship on Monday.\nBig teams meet on Monday.\nBy Friday only one has users.\n\nProcess rarely beats speed.",
    );
    expect(parsed.structureNote).toBe("3 repeated beats -> twist -> verdict");
    expect(parsed.draftBody).toContain("Process rarely beats speed.");
  });

  it("handles fenced output and missing separator", () => {
    const parsed = parseViralDraftResponse("```text\nSTRUCTURE: Punchy contrast\n\"Short original take.\"\n```");
    expect(parsed.structureNote).toBe("Punchy contrast");
    expect(parsed.draftBody).toBe("Short original take.");
  });

  it("rejects near-verbatim copies while allowing same-structure original posts", () => {
    const source =
      "Cubans fled to Miami. They built businesses. Vietnamese fled to Houston. They built businesses. The only people selling socialism never had to escape it.";
    const copy =
      "Cubans fled to Miami. They built businesses. Vietnamese fled to Houston. They built businesses. The only people selling socialism never escaped it.";
    const original =
      "Small shops write specs on one page.\n\nGiant orgs write decks for six weeks.\n\nThe slowest teams always have the nicest slides.";

    expect(isTooSimilar(copy, source)).toBe(true);
    expect(measureSimilarity(copy, source).reason).toBeTruthy();
    expect(isTooSimilar(original, source)).toBe(false);
  });

  it("does not reject an original draft that only shares topic words with the source", () => {
    const source = "Cubans fled communism and built businesses in Miami.";
    const draft = "In Miami, Cuban businesses were built by people who fled communism.";
    const report = measureSimilarity(draft, source);
    expect(report.jaccard).toBeGreaterThanOrEqual(0.5);
    expect(report.tooSimilar).toBe(false);
  });

  it("retries automatically when first generation is too similar", async () => {
    const source = makeSource({
      text: "Most founders spend six months picking a logo instead of talking to ten real customers who will pay them.",
    });
    let calls = 0;
    const res = await generateDraftForSource(source, {
      voice: { samples: ["Ship small, measure fast."] },
      pillar: "Builders",
      pillars: [{ name: "Builders" }],
      rules: [],
      generate: async () => {
        calls++;
        if (calls === 1) {
          return "STRUCTURE: Contrast\n---\nMost founders spend six months picking a logo instead of talking to ten real customers who pay.";
        }
        return "STRUCTURE: Contrast\n---\nSpend one week shipping a rough tool to five paying users before you spend an hour on branding.";
      },
    });
    expect(calls).toBe(2);
    expect(res.attempts).toBe(2);
    expect(res.similarity.tooSimilar).toBe(false);
    expect(res.draftBody).toContain("five paying users");
  });

  it("detects bracket placeholders while ignoring markdown links and footnote numbers", () => {
    expect(findPlaceholders("I moved to [city] in [year] and built [product].")).toEqual(["[city]", "[year]", "[product]"]);
    expect(findPlaceholders("See [this link](https://example.com) and note [1].")).toEqual([]);
  });

  it("injects active memory rules into the prompt", () => {
    const prompt = viralDraftPrompt(makeSource(), {
      pillar: "Builders",
      pillars: [{ name: "Builders" }],
      rules: [
        {
          id: "r1",
          polarity: "avoid",
          scope: "global",
          rule: "Never beg for reposts at the end",
          rationale: "Lower reach",
          trigger_type: "share_cta",
          trigger_value: "",
          confidence: "proven",
          evidence_count: 2,
          evidence_post_urls: [],
          created_at: "",
          updated_at: "",
        },
      ],
    });
    expect(prompt).toContain("Never beg for reposts at the end");
  });
});

describe("feed state & display helpers", () => {
  it("filters active and saved/copied feed items in order", () => {
    const items = [
      makeFeedItem({ id: "a1", status: "active", created_at: "2026-12-29T10:00:00Z" }),
      makeFeedItem({ id: "a2", status: "active", created_at: "2026-12-29T12:00:00Z" }),
      makeFeedItem({ id: "s1", status: "saved", updated_at: "2026-12-29T11:00:00Z" }),
      makeFeedItem({ id: "c1", status: "copied", copied_at: "2026-12-29T13:00:00Z", updated_at: "2026-12-29T13:00:00Z" }),
      makeFeedItem({ id: "k1", status: "skipped" }),
    ];
    expect(filterActiveFeed(items).map((i) => i.id)).toEqual(["a2", "a1"]);
    expect(filterSavedFeed(items, "all").map((i) => i.id)).toEqual(["c1", "s1"]);
    expect(filterSavedFeed(items, "saved").map((i) => i.id)).toEqual(["s1"]);
    expect(filterSavedFeed(items, "copied").map((i) => i.id)).toEqual(["c1"]);
  });

  it("only returns known metrics and formats age/counts safely", () => {
    expect(formatCompactCount(1_250_000)).toBe("1.3M");
    expect(formatCompactCount(14_200)).toBe("14.2K");
    expect(formatCompactCount(null)).toBeNull();
    expect(formatPostAge("2026-12-29T14:00:00Z", NOW)).toBe("2h ago");
    expect(formatPostAge(null, NOW)).toBeNull();
    const summary = knownMetricsSummary(makeFeedItem({ source_views: 1200, source_likes: null, source_replies: 5, source_reposts: null }));
    expect(summary).toEqual([
      { label: "views", value: "1.2K" },
      { label: "replies", value: "5" },
    ]);
    expect(isMissingKeyError("No xAI (Grok) API key saved yet.")).toBe(true);
    expect(isMissingKeyError("Network timeout")).toBe(false);
  });
});
