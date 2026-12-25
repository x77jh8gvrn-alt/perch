import { describe, expect, it } from "vitest";
import { EMPTY_HISTORY, REWRITES, applyRewrite, cleanRewrite, recordChange, redoChange, rewritePrompt, undoChange } from "./rewrite";

const POST = "Rent in Oslo is high.\n\nIn Athens I pay half.";

describe("rewrite prompts", () => {
  it("sends the post and forbids invented facts for every action", () => {
    expect(REWRITES.map((r) => r.id)).toEqual(["shorten", "hook", "personal", "voice"]);
    for (const r of REWRITES) {
      const p = rewritePrompt(r.id, POST);
      expect(p).toContain(POST);
      expect(p).toContain("Do not invent");
    }
  });
  it("shortens to the limit only when the post is over it", () => {
    expect(rewritePrompt("shorten", "a ".repeat(200))).toContain("at most 280 characters");
    expect(rewritePrompt("shorten", POST)).toContain("about a third");
  });
  it("uses the plan's backstory only for More personal", () => {
    expect(rewritePrompt("personal", POST, { backstory: "Lived in Katy" })).toContain("Lived in Katy");
    expect(rewritePrompt("personal", POST)).not.toContain("background");
    expect(rewritePrompt("voice", POST, { backstory: "Lived in Katy" })).not.toContain("Katy");
  });
});

describe("cleanRewrite", () => {
  it("removes fences, lead-ins and wrapping quotes", () => {
    expect(cleanRewrite("```text\nHello\n\nworld\n```")).toBe("Hello\n\nworld");
    expect(cleanRewrite("Here's a shorter version:\n\nHello")).toBe("Hello");
    expect(cleanRewrite("“Hello there”")).toBe("Hello there");
  });
  it("keeps the author's own quotes and first lines", () => {
    expect(cleanRewrite('"Yes" is easy. "No" is hard.')).toBe('"Yes" is easy. "No" is hard.');
    expect(cleanRewrite("Here is what I learned: rent wins.\nMore.")).toBe("Here is what I learned: rent wins.\nMore.");
  });
});

describe("applyRewrite", () => {
  it("replaces only the first line for Sharpen hook", () => {
    expect(applyRewrite("hook", "\n" + POST, "Oslo rent broke me.\n\nSomething else entirely")).toBe("\nOslo rent broke me.\n\nIn Athens I pay half.");
    expect(applyRewrite("hook", POST, '1. "Oslo rent broke me."')).toContain("Oslo rent broke me.");
  });
  it("replaces the whole post for the others and ignores an empty answer", () => {
    expect(applyRewrite("shorten", POST, " Half the rent. ")).toBe("Half the rent.");
    expect(applyRewrite("shorten", POST, "  ")).toBe(POST);
    expect(applyRewrite("hook", POST, "")).toBe(POST);
  });
});

describe("history", () => {
  it("undoes and redoes without losing edits made after a rewrite", () => {
    let h = recordChange(EMPTY_HISTORY, "one", "Shorten");
    h = recordChange(h, "two", "Sharpen hook");
    const u1 = undoChange(h, "three, edited")!;
    expect(u1.text).toBe("two");
    const u2 = undoChange(u1.history, u1.text)!;
    expect(u2.text).toBe("one");
    expect(undoChange(u2.history, u2.text)).toBeNull();
    const r1 = redoChange(u2.history, u2.text)!;
    expect(r1.text).toBe("two");
    expect(redoChange(r1.history, r1.text)!.text).toBe("three, edited");
  });
  it("drops redo after a new change", () => {
    const u = undoChange(recordChange(EMPTY_HISTORY, "a", "x"), "b")!;
    expect(redoChange(recordChange(u.history, "a", "y"), "c")).toBeNull();
  });
});
