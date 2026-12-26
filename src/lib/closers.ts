import { withMemory } from "./learningMemory";
import { cleanRewrite } from "./rewrite";

/** One-click last lines for the post in the Studio composer. */

export type CloserId = "question" | "bookmark" | "stop";

export interface CloserAction {
  id: CloserId;
  label: string;
  hint: string;
  busy: string;
  /** Used when no AI key is set. */
  manual: string;
}

export const CLOSERS: CloserAction[] = [
  { id: "question", label: "Reply question", hint: "End on a specific question that is easy to answer", busy: "Asking…", manual: "What has your experience been?" },
  { id: "bookmark", label: "Bookmark takeaway", hint: "End on one line worth saving", busy: "Summing up…", manual: "Save this for the next time you need it." },
  { id: "stop", label: "Hard stop", hint: "End on a short, final statement", busy: "Closing…", manual: "That's the whole point." },
];

const BRIEF: Record<CloserId, string> = {
  question: "one specific question about this post's topic that a reader can answer from their own life in a few words. Not \"thoughts?\" or \"agree?\".",
  bookmark: "one line that sums up the practical takeaway of the post so people want to bookmark it. Do not add new facts.",
  stop: "one short, final, declarative sentence that lands the point. No question and no call to action.",
};

export function closerPrompt(id: CloserId, body: string, memory?: string): string {
  return withMemory("Write a new last line for this post: " + BRIEF[id] + " Keep it under 110 characters, and do not repeat a line that is already there. Do not invent facts, numbers or people. No hashtags, links or emojis. Return only the new last line.\n\nPost:\n" + body.trim(), memory);
}

const CALL_TO_ACTION = /^(?:save|bookmark|share|repost|follow|reply)\b/i;

/** True when the last paragraph only closes the post, so a new closer takes its place instead of piling up. */
export function isClosingLine(paragraph: string, previous: string | null = null): boolean {
  const t = paragraph.trim();
  if (!t || t.includes("\n") || t.length > 140) return false;
  return t === previous?.trim() || t.endsWith("?") || CALL_TO_ACTION.test(t) || CLOSERS.some((c) => c.manual === t);
}

/** The closing line in the AI's answer, or an empty string. */
export function parseCloser(answer: string): string {
  const line = cleanRewrite(answer).split("\n").find((l) => l.trim()) ?? "";
  return cleanRewrite(line.replace(/^\s*(?:[-*•]|1[.)])\s+/, "")).trim();
}

/** Puts the closer at the end. A closing line that is already there is replaced, and the first paragraph never is. */
export function applyCloser(body: string, closer: string, previous: string | null = null): string {
  const text = body.trimEnd();
  const line = closer.trim();
  if (!line) return body;
  if (!text) return line;
  const gap = [...text.matchAll(/\n[ \t]*\n\s*/g)].at(-1);
  if (gap && isClosingLine(text.slice(gap.index + gap[0].length), previous)) return text.slice(0, gap.index).trimEnd() + "\n\n" + line;
  return text + "\n\n" + line;
}
