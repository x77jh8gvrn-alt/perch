import { beforeEach, describe, expect, it, vi } from "vitest";
import { closerPrompt } from "./closers";
import {
  cleanRule, evidenceUrl, findKeywords, findShareCta, findSimilarRule, flagPosts, foldIndex, guardRules, memoryBlock, memoryGuard, midSentenceFold,
  parsePostMortem, postMortemPrompt, promptRules, rulesFor, rulesInTab, samePost, similarity, withMemory,
} from "./learningMemory";
import { rewritePrompt } from "./rewrite";
import { weightedLength } from "./scorer";
import type { LearningRule, PostLearning, PublishedPost } from "./types";
import { bodiesPrompt, expandPrompt, hooksPrompt } from "./writer";

const NOW = new Date("2026-12-27T10:00:00Z").getTime();
const HOUR = 3_600_000;
const FAMILY = "Contrasts & Fatherhood";
const PILLARS = [{ name: FAMILY }, { name: "Builder & AI" }];
const URL1 = "https://x.com/jsdevlife/status/2136803580250055087";

const post = (id: number, views: number | null, hoursAgo: number, more: Partial<PublishedPost> = {}): PublishedPost => ({
  id, profile_id: 1, draft_id: null, x_post_id: null, body: "Post " + id, published_at: new Date(NOW - hoursAgo * HOUR).toISOString(),
  views, likes: null, replies: null, reposts: null, bookmarks: null, is_v2_candidate: 0, ...more,
});
const rule = (id: string, more: Partial<LearningRule> = {}): LearningRule => ({
  id, polarity: "avoid", scope: "global", rule: "Rule " + id, rationale: "", trigger_type: "none", trigger_value: "", confidence: "emerging",
  evidence_count: 1, evidence_post_urls: [], created_at: "2026-12-01", updated_at: "2026-12-01", ...more,
});
const learning = (more: Partial<PostLearning>): PostLearning => ({
  id: "l", post_id: null, post_url: "", post_excerpt: "", pillar: "", outcome: "flop", views: 0, median_views: 0, audience_fit: "", hook_and_fold: "",
  media_and_format: "", cta_and_tone: "", timing: "", summary: "s", next_time: "", created_at: "", updated_at: "", ...more,
});

describe("flagging flops and winners", () => {
  it("flags posts under 0.3x once they are 4 hours old, and winners from 3x at any age", () => {
    const posts = [post(1, 299, 5), post(2, 300, 5), post(3, 10, 3), post(4, 3000, 1), post(5, 2999, 9), post(6, null, 9)];
    expect(flagPosts(posts, [], 1000, NOW).map((f) => [f.post.id, f.outcome])).toEqual([[4, "winner"], [1, "flop"]]);
    expect(flagPosts([post(1, 10, 4)], [], 1000, NOW)).toEqual([]);
  });
  it("flags nothing without a median", () => {
    expect(flagPosts([post(1, 0, 9)], [], 0, NOW)).toEqual([]);
  });
  it("skips posts that already have a post-mortem, by Perch id or by X link", () => {
    const posts = [post(1, 10, 9), post(2, 10, 9, { x_post_id: "2136803580250055087" }), post(3, 10, 9)];
    const done = [learning({ post_id: "1" }), learning({ post_url: URL1 + "?s=46" })];
    expect(flagPosts(posts, done, 1000, NOW).map((f) => f.post.id)).toEqual([3]);
  });
});

describe("AI post-mortem", () => {
  const input = { text: "Rent in Oslo is high.", outcome: "flop" as const, views: 58, median: 400, pillar: FAMILY, published_at: "2026-12-26T12:37:00Z" };
  it("asks with the account's numbers, pillars and existing rules", () => {
    const p = postMortemPrompt(input, { plan: { handle: "@JSDevlife", backstory: "Lived in Katy", target_followers: 100000 }, pillars: PILLARS, rules: [rule("rule-7", { rule: "No product photos" }), rule("rule-8", { scope: "Builder & AI", rule: "Other pillar" })] });
    for (const part of ["FLOPPED", "Views: 58", "Account median views: 400", "0.14× the median", "Pillar: " + FAMILY, "@JSDevlife", "Lived in Katy", "rule-7 | avoid | global | No product photos", "Rent in Oslo is high.", "merge_with"]) expect(p).toContain(part);
    expect(p).not.toContain("Other pillar");
  });
  it("treats someone else's post as an experiment", () => {
    expect(postMortemPrompt({ ...input, author: "@levelsio" }, { pillars: [], rules: [] })).toContain("by @levelsio, not by the account owner");
  });
  it("reads fenced JSON, keeps 2 rules, and repairs bad fields", () => {
    const answer = "Here you go:\n```json\n" + JSON.stringify({
      audience_fit: "Builders, not parents", timing: 7, summary: " Wrong audience ", next_time: "Tell the story",
      rules: [
        { polarity: "AVOID", scope: "contrasts & fatherhood", rule: "Avoid product PSAs", trigger_type: "keywords", trigger_value: ["don't buy", "must-have"], merge_with: "rule-1" },
        { polarity: "repeat", scope: "Cooking", rule: "Open on a scene", trigger_type: "share_cta" },
        { polarity: "avoid", rule: "Third" },
      ],
    }) + "\n```";
    const r = parsePostMortem(answer, PILLARS);
    expect([r.summary, r.audience_fit, r.timing, r.hook_and_fold, r.next_time]).toEqual(["Wrong audience", "Builders, not parents", "7", "", "Tell the story"]);
    expect(r.rules).toEqual([
      { polarity: "avoid", scope: FAMILY, rule: "Avoid product PSAs", rationale: "", trigger_type: "keywords", trigger_value: "don't buy, must-have", merge_with: "rule-1" },
      { polarity: "repeat", scope: "global", rule: "Open on a scene", rationale: "", trigger_type: "none", trigger_value: "", merge_with: null },
    ]);
  });
  it("throws a readable error for anything else", () => {
    for (const bad of ["", "I cannot help", "{broken", "{}", '{"summary":""}']) expect(() => parsePostMortem(bad, PILLARS)).toThrow(/yourself/);
    expect(parsePostMortem('{"summary":"s","rules":"none"}', []).rules).toEqual([]);
  });
  it("drops a keywords trigger without phrases", () => {
    expect(cleanRule({ polarity: "avoid", rule: "r", trigger_type: "keywords", trigger_value: " , " }, []).trigger_type).toBe("none");
  });
});

describe("finding the rule a new one repeats", () => {
  const draft = { polarity: "avoid" as const, scope: "global", rule: "Avoid white-background product photos", rationale: "", trigger_type: "none" as const, trigger_value: "" };
  it("matches reworded rules but not different ones", () => {
    expect(similarity("Never use white background product images", "Avoid product images on a white background")).toBe(1);
    expect(findSimilarRule(draft, [rule("a", { rule: "Post at 9am" }), rule("b", { rule: "Never post product photos with a white background" })])?.id).toBe("b");
    expect(findSimilarRule(draft, [rule("a", { rule: "Never open with a question" })])).toBeNull();
  });
  it("never matches the opposite polarity or another pillar", () => {
    const same = { rule: draft.rule };
    expect(findSimilarRule({ ...draft, merge_with: "a" }, [rule("a", { ...same, polarity: "repeat" })])).toBeNull();
    expect(findSimilarRule({ ...draft, scope: FAMILY }, [rule("a", { ...same, scope: "Builder & AI" })])).toBeNull();
    expect(findSimilarRule({ ...draft, scope: FAMILY }, [rule("a", same)])?.id).toBe("a");
  });
  it("trusts the AI's id, the same built-in check, and active rules before retired ones", () => {
    expect(findSimilarRule({ ...draft, merge_with: "z" }, [rule("z", { rule: "Clean visuals only" })])?.id).toBe("z");
    expect(findSimilarRule({ ...draft, rule: "No begging", trigger_type: "share_cta" }, [rule("s", { rule: "Drop share requests", trigger_type: "share_cta" })])?.id).toBe("s");
    const retired = rule("old", { rule: draft.rule, confidence: "retired", evidence_count: 9 });
    expect(findSimilarRule(draft, [retired, rule("new", { rule: draft.rule })])?.id).toBe("new");
    expect(findSimilarRule(draft, [retired])?.id).toBe("old");
  });
});

describe("memory in the Studio prompts", () => {
  const rules = [
    rule("e", { rule: "Emerging global" }),
    rule("p", { rule: "Proven family", confidence: "proven", scope: FAMILY, evidence_count: 2, polarity: "repeat", rationale: "3x median" }),
    rule("x", { rule: "Other pillar", scope: "Builder & AI", confidence: "proven" }),
    rule("r", { rule: "Retired", confidence: "retired" }),
  ];
  it("takes active global rules and those of the pillar, proven first, with a cap", () => {
    expect(rulesFor(rules, FAMILY).map((r) => r.id)).toEqual(["p", "e"]);
    expect(rulesFor(rules, "").map((r) => r.id)).toEqual(["e"]);
    expect(promptRules(Array.from({ length: 30 }, (_, i) => rule("n" + i)), "")).toHaveLength(12);
  });
  it("goes into hooks, bodies, splits, rewrites and closers", () => {
    const memory = memoryBlock(promptRules(rules, FAMILY));
    const prompts = [
      hooksPrompt("idea", memory), bodiesPrompt("idea", "hook", { memory }), expandPrompt("idea", memory), closerPrompt("stop", "body", memory),
      ...(["shorten", "hook", "personal", "voice"] as const).map((id) => rewritePrompt(id, "body", { memory })),
    ];
    for (const p of prompts) {
      expect(p.startsWith("ACCOUNT LEARNING MEMORY (learned from your real X post history)")).toBe(true);
      expect(p).toContain("AVOID (these hurt past posts):\n- Emerging global");
      expect(p).toContain("- [proven] Proven family (Why: 3x median)");
      expect(p).not.toContain("Other pillar");
      expect(p).not.toContain("Retired");
    }
  });
  it("lists banned phrases and leaves prompts alone without rules", () => {
    expect(memoryBlock([rule("k", { trigger_type: "keywords", trigger_value: "game changer, insane" })])).toContain("Banned phrases: game changer, insane.");
    expect(memoryBlock([])).toBe("");
    expect(hooksPrompt("idea", "")).toBe(hooksPrompt("idea"));
    expect(withMemory("p")).toBe("p");
  });
});

describe("Memory Guard", () => {
  it("catches share-begging and leaves normal sentences alone", () => {
    for (const t of ["Story.\n\nPlease share this", "Share this with a parent who needs to hear it.", "If it helped, share this with a friend", "Retweet this if you agree", "RT if you agree", "Tag a friend who codes", "Pls repost", "Like and retweet"]) expect(findShareCta(t), t).not.toBeNull();
    for (const t of ["I share this flat with my girls", "We cook and share it with neighbours", "Please share your story", "How to share this file", "Tag a release and push it", "Market share is up", "What do you share with your kids?"]) expect(findShareCta(t), t).toBeNull();
  });
  it("finds the feed cut only when it lands inside a sentence", () => {
    expect(midSentenceFold("a".repeat(280))).toBeNull();
    expect(midSentenceFold("word ".repeat(80))).toContain("word");
    expect(midSentenceFold("x".repeat(279) + ".\n\nMore text here")).toBeNull();
    expect(midSentenceFold("x".repeat(278) + ". More text here")).toBeNull();
    expect(midSentenceFold("x".repeat(280) + "\nMore text here")).toBeNull();
    expect(foldIndex("é".repeat(281))).toBe(280);
    // Wide characters count twice on X, and curly quotes count once.
    expect(foldIndex("日".repeat(150))).toBe(140);
    expect(weightedLength("don’t “x” – y")).toBe(13);
  });
  it("matches banned phrases as whole words, whatever the case, quotes or spacing", () => {
    expect(findKeywords("A Game  Changer. Don’t buy it", "game changer, don't buy, rain, ")).toEqual(["game changer", "don't buy"]);
    expect(findKeywords("Training said fair", "ai, rain")).toEqual([]);
    expect(findKeywords("c++ (new)", "c++, (new)")).toEqual(["c++", "(new)"]);
  });
  it("reports the rule, what set it off, and the newest post that taught it", () => {
    const rules = [
      rule("s", { trigger_type: "share_cta", confidence: "proven", evidence_count: 2, evidence_post_urls: ["https://x.com/a/status/1", URL1] }),
      rule("k", { trigger_type: "keywords", trigger_value: "syringes" }),
      rule("f", { trigger_type: "long_fold" }),
    ];
    const alerts = memoryGuard("DON'T buy nasal wash syringes.\n\nShare this with a parent.", rules, "");
    expect(alerts.map((a) => [a.rule.id, a.tone, a.evidence])).toEqual([["s", "bad", URL1], ["k", "warn", null]]);
    expect(alerts[0].detail).toContain("Share this with a parent");
    expect(memoryGuard("  ", rules, "")).toEqual([]);
  });
  it("ignores retired rules, other pillars and rules that are not Avoid", () => {
    const t = { trigger_type: "share_cta" as const };
    const rules = [rule("r", { ...t, confidence: "retired" }), rule("o", { ...t, scope: "Builder & AI" }), rule("p", { ...t, polarity: "repeat" }), rule("n")];
    expect(memoryGuard("Please share this", rules, FAMILY)).toEqual([]);
    expect(guardRules(rules, "builder & ai").map((r) => r.id)).toEqual(["o"]);
  });
});

describe("evidence and tabs", () => {
  it("opens X links and logged posts, and nothing that is not a link", () => {
    const posts = [post(12, 1, 1, { x_post_id: "2136803580250055087" }), post(13, 1, 1)];
    expect(evidenceUrl(URL1 + "?s=46", posts)).toBe(URL1);
    expect(evidenceUrl("12", posts)).toBe("https://x.com/i/status/2136803580250055087");
    expect(evidenceUrl("13", posts)).toBeNull();
    expect(evidenceUrl("2136803580250055099", posts)).toBe("https://x.com/i/status/2136803580250055099");
    expect(evidenceUrl("javascript:alert(1)", posts)).toBeNull();
    expect(samePost(URL1, "https://twitter.com/i/status/2136803580250055087")).toBe(true);
    expect(samePost("", "")).toBe(false);
  });
  it("keeps retired rules out of every other tab", () => {
    const rules = [rule("a"), rule("b", { polarity: "repeat" }), rule("c", { polarity: "experiment" }), rule("d", { confidence: "retired" })];
    expect((["active", "avoid", "repeat", "retired"] as const).map((t) => rulesInTab(rules, t).map((r) => r.id))).toEqual([["a", "b", "c"], ["a"], ["b"], ["d"]]);
  });
});

describe("saving memory in the browser preview", () => {
  let storage: typeof import("./storage");
  beforeEach(async () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    vi.resetModules();
    storage = await import("./storage");
  });
  it("strengthens a rule once per post and proves it at 2", async () => {
    const a = await storage.upsertLearningRule({ polarity: "avoid", rule: "No share begging", trigger_type: "share_cta", evidence_post_urls: [URL1] });
    expect([a.scope, a.confidence, a.evidence_count]).toEqual(["global", "emerging", 1]);
    expect((await storage.strengthenLearningRule(a.id, URL1 + "?s=20")).evidence_count).toBe(1);
    const again = await storage.upsertLearningRule({ polarity: "avoid", rule: "no share-begging!", evidence_post_urls: ["https://x.com/a/status/2136803580250055099"] });
    expect([again.id, again.evidence_count, again.confidence]).toEqual([a.id, 2, "proven"]);
    await storage.setLearningRuleConfidence(a.id, "retired");
    expect((await storage.strengthenLearningRule(a.id)).confidence).toBe("retired");
    expect((await storage.restoreLearningRule({ id: a.id, evidence_count: 3 })).confidence).toBe("proven");
    await expect(storage.upsertLearningRule({ polarity: "repeat", rule: "x", trigger_type: "share_cta" })).rejects.toThrow(/avoid/);
    await expect(storage.upsertLearningRule({ polarity: "avoid", rule: "x", trigger_type: "keywords" })).rejects.toThrow(/phrase/);
    await expect(storage.strengthenLearningRule("missing")).rejects.toThrow(/no rule/);
    expect(await storage.listLearningRules()).toHaveLength(1);
  });
  it("keeps one post-mortem per post and exports everything", async () => {
    const a = await storage.upsertPostLearning({ outcome: "flop", summary: "One", post_url: URL1, timing: "Boxing Day" });
    const b = await storage.upsertPostLearning({ outcome: "flop", summary: "Two", post_url: URL1 + "?s=46" });
    expect([b.id, b.summary, b.timing]).toEqual([a.id, "Two", "Boxing Day"]);
    await expect(storage.upsertPostLearning({ outcome: "flop", summary: " " })).rejects.toThrow(/summary/);
    await storage.upsertLearningRule({ polarity: "repeat", rule: "Open on a scene" });
    const backup = await storage.exportBackup();
    expect([(backup.post_learnings as unknown[]).length, (backup.learning_rules as unknown[]).length]).toEqual([1, 1]);
    await storage.deletePostLearning(a.id);
    expect(await storage.listPostLearnings()).toEqual([]);
  });
});
