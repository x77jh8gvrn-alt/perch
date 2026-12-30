import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RULES, DEFAULT_RULES_SOURCE, PRE_PUBLISH_CHECK, activeDefaultRules, defaultRulesBlock, normalizeDefaultRulesState, prePublishCheck, withDefaultRules } from "./defaultRules";
import { memoryBlock, promptRules } from "./learningMemory";
import { viralDraftPrompt } from "./todayFeed";
import { rewritePrompt } from "./rewrite";
import { hooksPrompt, bodiesPrompt } from "./writer";
import type { LearningRule } from "./types";

const own: LearningRule = {
  id: "rule-1", polarity: "repeat", scope: "global", rule: "Open with a personal detail.", rationale: "", trigger_type: "none", trigger_value: "",
  confidence: "proven", evidence_count: 2, evidence_post_urls: [], created_at: "x", updated_at: "x", origin: "user",
};

describe("default rule set", () => {
  it("ships the ten rules, the archetype rotation and the cut list, on by default", () => {
    expect(DEFAULT_RULES).toHaveLength(12);
    expect(DEFAULT_RULES.filter((r) => r.group === "rule")).toHaveLength(10);
    expect(DEFAULT_RULES.map((r) => r.id)).toContain("viral-archetypes");
    expect(DEFAULT_RULES.map((r) => r.id)).toContain("viral-cut-list");
    expect(new Set(DEFAULT_RULES.map((r) => r.id)).size).toBe(12);
    const fresh = normalizeDefaultRulesState(null);
    expect(fresh.enabled).toBe(true);
    expect(activeDefaultRules(fresh)).toHaveLength(12);
    expect(DEFAULT_RULES_SOURCE.label).toBe("Based on Vlad Svitanko's viral mechanics guide");
    expect(DEFAULT_RULES_SOURCE.url).toBe("https://x.com/vladsvitanko/status/2137172933818876190");
  });

  it("leaves individual rules out when they are switched off", () => {
    const s = { enabled: true, rules: { "viral-cut-list": false } };
    expect(activeDefaultRules(s).map((r) => r.id)).not.toContain("viral-cut-list");
    expect(defaultRulesBlock(s)).not.toContain("Cut list:");
    expect(defaultRulesBlock(s)).toContain("First-hour gate");
    expect(activeDefaultRules({ enabled: true, rules: Object.fromEntries(DEFAULT_RULES.map((r) => [r.id, false])) })).toHaveLength(0);
  });
});

describe("prompt injection", () => {
  const memory = memoryBlock(promptRules([own], ""));
  const source = { author: "A", handle: "a", text: "A viral source post with a structure.", pillar: "" };
  const base = { pillar: "", pillars: [], rules: [own] };

  it("adds the default rules to Today drafts, composer and refine prompts when on", () => {
    const on = normalizeDefaultRulesState(null);
    const today = viralDraftPrompt(source, { ...base, defaultRules: on });
    const studio = withDefaultRules(memory, on);
    for (const p of [today, rewritePrompt("shorter" as never, "Draft text", { memory: studio }), hooksPrompt("idea", studio), bodiesPrompt("idea", "Hook", { memory: studio })]) {
      expect(p).toContain("DEFAULT RULES");
      expect(p).toContain("First-hour gate");
      expect(p).toContain("Archetype rotation");
      expect(p).toContain("Cut list");
      for (const q of PRE_PUBLISH_CHECK) expect(p).toContain(q);
    }
    expect(today).toContain("Open with a personal detail.");
  });

  it("changes nothing when the set is off or left out", () => {
    const off = { enabled: false, rules: {} };
    expect(withDefaultRules(memory, off)).toBe(memory);
    expect(withDefaultRules("", off)).toBe("");
    expect(withDefaultRules(undefined, off)).toBe("");
    expect(viralDraftPrompt(source, { ...base, defaultRules: off })).toBe(viralDraftPrompt(source, base));
    expect(viralDraftPrompt(source, base)).not.toContain("DEFAULT RULES");
    const allOff = { enabled: true, rules: Object.fromEntries(DEFAULT_RULES.map((r) => [r.id, false])) };
    expect(withDefaultRules(memory, allOff)).toBe(memory);
  });

  it("works with no playbook rules at all", () => {
    const p = withDefaultRules("", normalizeDefaultRulesState(null));
    expect(p.startsWith("DEFAULT RULES")).toBe(true);
  });
});

describe("pre-publish check", () => {
  it("answers the four questions", () => {
    const good = prePublishCheck("I shipped 3 apps in 30 days.\n\nHere is the framework I used: scope, build, ship.");
    expect(good.map((i) => i.question)).toEqual([...PRE_PUBLISH_CHECK]);
    expect(good.every((i) => i.status === "pass")).toBe(true);
    const bad = prePublishCheck("So, you won't believe this.\n\nLike if you agree. More at https://example.com");
    expect(bad.find((i) => i.id === "clear")?.status).toBe("warn");
    expect(bad.find((i) => i.id === "bait")?.status).toBe("fail");
    expect(bad.find((i) => i.id === "outside")?.status).toBe("warn");
  });
});

describe("saving the switches in the browser preview", () => {
  let storage: typeof import("./storage");
  let data: Map<string, string>;
  beforeEach(async () => {
    data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    vi.resetModules();
    storage = await import("./storage");
  });

  it("starts on and remembers the set switch and each rule switch", async () => {
    expect((await storage.getDefaultRulesState()).enabled).toBe(true);
    await storage.setDefaultRuleEnabled("viral-dwell-time", false);
    await storage.setDefaultRulesEnabled(false);
    storage = await import("./storage");
    let s = await storage.getDefaultRulesState();
    expect(s.enabled).toBe(false);
    expect(s.rules["viral-dwell-time"]).toBe(false);
    s = await storage.setDefaultRulesEnabled(true);
    expect(s.enabled).toBe(true);
    expect(s.rules["viral-dwell-time"]).toBe(false);
    await expect(storage.setDefaultRuleEnabled("nope", false)).rejects.toThrow(/no default rule/);
    expect(data.has("perch:default_rules")).toBe(true);
  });

  it("a profile scan's rule writes never change the default rules", async () => {
    await storage.setDefaultRuleEnabled("viral-cut-list", false);
    const before = await storage.getDefaultRulesState();
    const scan = await storage.upsertLearningRule({ polarity: "repeat", rule: "Scan rule", origin: "scan" });
    await storage.upsertLearningRule({ id: scan.id, rule: "Scan rule reworded", origin: "scan" });
    await storage.strengthenLearningRule(scan.id, "https://x.com/me/status/1990000000000000001");
    await storage.setLearningRuleConfidence(scan.id, "retired");
    await storage.restoreLearningRuleSnapshot({ ...scan, rule: "Scan rule" });
    await storage.deleteLearningRule(scan.id);
    await storage.deleteLearningRule("viral-cut-list");
    expect(await storage.getDefaultRulesState()).toEqual(before);
    expect(await storage.listLearningRules()).toEqual([]);
  });
});
