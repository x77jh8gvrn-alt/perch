import { withMemory } from "./learningMemory";
import { firstLine } from "./scorer";
import { activeChannel } from "./channels/xAdapter";

/** One-click rewrites in the Studio composer. Each one returns a full post and never changes facts. */

export type RewriteId = "shorten" | "hook" | "personal" | "voice";

export interface RewriteAction {
  id: RewriteId;
  label: string;
  hint: string;
  busy: string;
}

export const REWRITES: RewriteAction[] = [
  { id: "shorten", label: "Shorten", hint: "Cut it down and keep the point", busy: "Shortening…" },
  { id: "hook", label: "Sharpen hook", hint: "Rewrite only the first line", busy: "Sharpening…" },
  { id: "personal", label: "More personal", hint: "Write it as your own experience, using only what you already told Notegami", busy: "Rewriting…" },
  { id: "voice", label: "Match my voice", hint: "Match the posts in your Voice Profile", busy: "Matching…" },
];

const KEEP = "Keep every fact, name and number. Do not invent events, people or statistics. Keep any [bracketed] placeholders. No hashtags and no links that are not already there.";

export interface RewriteContext {
  /** From the active plan, used by More personal. */
  backstory?: string;
  limit?: number;
  /** The account's playbook rules, from memoryBlock(). */
  memory?: string;
}

export function rewritePrompt(id: RewriteId, body: string, ctx: RewriteContext = {}): string {
  return withMemory(rewriteTask(id, body, ctx), ctx.memory);
}

function rewriteTask(id: RewriteId, body: string, ctx: RewriteContext): string {
  const post = "Post:\n" + body.trim();
  if (id === "hook") {
    return "Write one stronger first line for this post. Make it specific and under 110 characters, and make sure the rest of the post still follows from it. " + KEEP + " Return only the new first line.\n\n" + post;
  }
  if (id === "shorten") {
    const limit = ctx.limit ?? activeChannel.limits.standard;
    const long = activeChannel.countChars(body) > limit;
    return (
      "Shorten this post " + (long ? "to at most " + limit + " characters" : "by about a third") + ". Keep the first line's idea, cut filler and repetition, and keep short lines with blank lines between beats. " + KEEP + " Return only the post.\n\n" + post
    );
  }
  if (id === "personal") {
    const background = ctx.backstory?.trim();
    return (
      "Rewrite this post in the first person, as the author's own experience. " +
      (background ? "Use a detail from the author's background only when it fits. " : "") +
      "Keep about the same length. " + KEEP + " Return only the post.\n\n" +
      (background ? "Author's background:\n" + background.slice(0, 1500) + "\n\n" : "") + post
    );
  }
  return "Rewrite this post so it sounds like the author's own example posts: the same rhythm, line length, word choice and punctuation. Keep the point and about the same length. " + KEEP + " Return only the post.\n\n" + post;
}

/** Removes code fences, a "Here is the post:" line and quotes around the whole answer. */
export function cleanRewrite(text: string): string {
  let t = text.replace(/\r/g, "").trim();
  t = t.replace(/^```\w*\n([\s\S]*?)\n?```$/, "$1").trim();
  t = t.replace(/^(?:sure[,!.]?\s*)?(?:here(?:'|’)?s|here is)\b[^\n]{0,80}:\s*\n+/i, "").trim();
  const quoted = t.match(/^["“]([\s\S]*)["”]$/);
  if (quoted && !/["“”]/.test(quoted[1])) t = quoted[1].trim();
  return t;
}

/** The new body. Sharpen hook swaps only the first line, whatever else the AI sent back. */
export function applyRewrite(id: RewriteId, body: string, answer: string): string {
  const clean = cleanRewrite(answer);
  if (!clean) return body;
  if (id !== "hook") return clean;
  const hook = cleanRewrite(firstLine(clean)).replace(/^\s*(?:[-*•]|1[.)])\s+/, "").trim();
  if (!hook) return body;
  const lines = body.split("\n");
  const at = lines.findIndex((l) => l.trim());
  if (at < 0) return hook;
  lines[at] = hook;
  return lines.join("\n");
}

/** Text versions around rewrites and templates, so no change is final. */
export interface TextHistory {
  undo: { text: string; label: string }[];
  redo: { text: string; label: string }[];
}

export const EMPTY_HISTORY: TextHistory = { undo: [], redo: [] };
const MAX_UNDO = 20;

export function recordChange(h: TextHistory, before: string, label: string): TextHistory {
  return { undo: [...h.undo, { text: before, label }].slice(-MAX_UNDO), redo: [] };
}

/** Goes back one version. The current text, including edits made since, moves to redo. */
export function undoChange(h: TextHistory, current: string): { history: TextHistory; text: string } | null {
  const last = h.undo.at(-1);
  if (!last) return null;
  return { text: last.text, history: { undo: h.undo.slice(0, -1), redo: [...h.redo, { text: current, label: last.label }] } };
}

export function redoChange(h: TextHistory, current: string): { history: TextHistory; text: string } | null {
  const last = h.redo.at(-1);
  if (!last) return null;
  return { text: last.text, history: { undo: [...h.undo, { text: current, label: last.label }], redo: h.redo.slice(0, -1) } };
}
