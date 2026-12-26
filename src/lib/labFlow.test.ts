import { describe, expect, it } from "vitest";
import { CLOSERS, applyCloser, closerPrompt, isClosingLine, parseCloser } from "./closers";
import { LAB_STEPS, aiNotSetUp, labStep, labStepState } from "./labFlow";
import { BODY_ANGLES, bodiesPrompt, joinHook, manualBodies, parseBodies } from "./writer";

const HOOK = "Nobody in this village pays the plumber.";

describe("3 bodies prompt", () => {
  const prompt = bodiesPrompt("The neighbour fixed our boiler for honey", HOOK, { backstory: "Lived in Oslo", limit: 280 });
  it("asks for the three angles in order, continuing from the chosen hook", () => {
    expect(prompt).toContain("Opening line:\n" + HOOK);
    const at = ["FIRST-HAND STORY", "TACTICAL LIST", "SHARP CONTRARIAN"].map((s) => prompt.indexOf(s));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(prompt).toMatch(/do NOT repeat/);
  });
  it("forbids invented facts and leaves room for the hook", () => {
    expect(prompt).toContain("Never invent facts");
    expect(prompt).toContain("[placeholder in brackets]");
    expect(prompt).toContain("under " + (280 - HOOK.length - 2) + " characters");
    expect(prompt).toContain("Lived in Oslo");
    expect(bodiesPrompt("x", HOOK, { limit: 280 })).not.toContain("Author's background:");
  });
});

describe("parseBodies", () => {
  const angles = BODY_ANGLES.map((a) => a.id);
  it("splits on === and names the angles by position", () => {
    const out = parseBodies("Story one\n\nline two\n===\n1. a\n2. b\n===\nThey're wrong.", HOOK);
    expect(out.map((b) => b.angle)).toEqual(angles);
    expect(out[0].body).toBe("Story one\n\nline two");
    expect(out[1].body).toBe("1. a\n2. b");
  });
  it("removes labels and a repeated hook", () => {
    const out = parseBodies("**First-hand story:**\n" + HOOK + "\n\nHe took honey.\n===\nTactical list:\n1. a\n===\nSharp: Pay in honey.", HOOK);
    expect(out.map((b) => b.body)).toEqual(["He took honey.", "1. a", "Pay in honey."]);
  });
  it("still splits when the model used headings or rules instead of ===", () => {
    expect(parseBodies("First-hand:\nA\n\nTactical:\nB\n\nSharp:\nC", HOOK).map((b) => b.body)).toEqual(["A", "B", "C"]);
    expect(parseBodies("A\n---\nB\n---\nC", HOOK).map((b) => b.body)).toEqual(["A", "B", "C"]);
  });
  it("keeps ordinary text that only starts like a label, caps at three and handles nothing", () => {
    expect(parseBodies("Story time at the bakery.\n===\nB\n===\nC\n===\nD", HOOK).map((b) => b.body)).toEqual(["Story time at the bakery.", "B", "C"]);
    expect(parseBodies("", HOOK)).toEqual([]);
  });
});

describe("manual bodies and joining", () => {
  it("gives one structure per angle without repeating the hook", () => {
    const out = manualBodies("Honey beats invoices", "Honey beats invoices");
    expect(out.map((b) => b.angle)).toEqual(["story", "tactical", "sharp"]);
    expect(out.every((b) => !b.body.includes("Honey beats invoices") && /\[[^\]]+\]/.test(b.body))).toBe(true);
    expect(manualBodies("Honey beats invoices", HOOK)[0].body).toContain("Honey beats invoices");
  });
  it("joins hook and body with a blank line", () => {
    expect(joinHook(" H ", " B ")).toBe("H\n\nB");
    expect(joinHook("", "B")).toBe("B");
  });
});

describe("closers", () => {
  it("has a prompt with the post for each closer", () => {
    for (const c of CLOSERS) expect(closerPrompt(c.id, "My post")).toMatch(/Do not invent facts[\s\S]*Post:\nMy post$/);
  });
  it("adds a closer, then swaps it for the next one", () => {
    const one = applyCloser("Hook\n\nBody.", CLOSERS[0].manual);
    expect(one).toBe("Hook\n\nBody.\n\n" + CLOSERS[0].manual);
    expect(applyCloser(one, CLOSERS[1].manual)).toBe("Hook\n\nBody.\n\n" + CLOSERS[1].manual);
    expect(applyCloser("Hook\n\nBody.\n\nHoney won.", "New end.", "Honey won.")).toBe("Hook\n\nBody.\n\nNew end.");
  });
  it("never replaces the first paragraph or a normal last one", () => {
    expect(applyCloser("Why do we pay?", "Honey won.")).toBe("Why do we pay?\n\nHoney won.");
    expect(applyCloser("Hook\n\nHe fixed it.", "Honey won.")).toBe("Hook\n\nHe fixed it.\n\nHoney won.");
    expect(applyCloser("Hook", "  ")).toBe("Hook");
    expect(isClosingLine("Two\nlines?")).toBe(false);
  });
  it("takes one clean line from the answer", () => {
    expect(parseCloser("- What would you pay with?\n\nextra")).toBe("What would you pay with?");
    expect(parseCloser("")).toBe("");
  });
});

describe("lab steps", () => {
  const s = (hooks: boolean, bodies: boolean, used: boolean) => ({ hooks, bodies, used });
  it("moves from seed to hooks to bodies", () => {
    expect(LAB_STEPS.map((x) => x.label)).toEqual(["Seed", "Pick 1 of 5 Hooks", "Pick 1 of 3 Bodies"]);
    expect([s(false, false, false), s(true, false, false), s(true, true, false)].map(labStep)).toEqual([1, 2, 3]);
    expect(LAB_STEPS.map((x) => labStepState(x.n, s(true, false, false)))).toEqual(["done", "current", "todo"]);
    expect(LAB_STEPS.map((x) => labStepState(x.n, s(true, true, true)))).toEqual(["done", "done", "done"]);
  });
  it("tells a missing AI setup from a real error", () => {
    expect(aiNotSetUp("No API key saved for xai")).toBe(true);
    expect(aiNotSetUp("AI generation runs in the native app so keys stay in the macOS Keychain.")).toBe(true);
    expect(aiNotSetUp("xAI answered 429")).toBe(false);
  });
});
