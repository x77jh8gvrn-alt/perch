import type { LearningRule } from "./types";

/**
 * Built-in default rule set (v1.6): viral mechanics, based on Vlad Svitanko's guide
 * "How Algorithms Decide What Goes Viral". The texts ship with the app; only the on/off
 * switches are saved (defaults.rs, or localStorage in the browser preview). The rules are
 * never rows in learning_rules, so a profile scan can never delete or rewrite them.
 */

export const DEFAULT_RULES_SOURCE = {
  label: "Based on Vlad Svitanko's viral mechanics guide",
  url: "https://x.com/vladsvitanko/status/2137172933818876190",
} as const;

export type DefaultRuleGroup = "rule" | "rotation" | "cut";

export interface DefaultRule {
  id: string;
  title: string;
  text: string;
  group: DefaultRuleGroup;
}

export const DEFAULT_RULES: DefaultRule[] = [
  { id: "viral-first-hour", title: "First-hour gate", group: "rule", text: "Front-load the sharpest tension or payoff in line one, readable by a stranger in under 2 seconds, with no slow warm-up." },
  { id: "viral-signal-hierarchy", title: "Signal hierarchy", group: "rule", text: "Optimize for bookmarks, replies, back-and-forth and DM shares over passive likes. Build for utility or real debate." },
  { id: "viral-negative-signal", title: "Negative-signal trap", group: "rule", text: "No cheap bait, click-lies, rage-bait or insults; they drive mutes and hides. Attack ideas or a broken consensus, never a person." },
  { id: "viral-cluster-clarity", title: "Cluster clarity", group: "rule", text: "Stay in 1–2 core topic lanes." },
  { id: "viral-cross-cluster", title: "Cross-cluster bridge", group: "rule", text: "Write from niche expertise, framed so an outsider gets it at a glance." },
  { id: "viral-dwell-time", title: "Dwell time", group: "rule", text: "Make the first frame readable in 2 seconds and the full piece worth pausing on. Real depth, multi-image sets and sharp breakdowns beat one-line platitudes." },
  { id: "viral-bookmark-ratio", title: "Bookmark ratio", group: "rule", text: "Aim for reference-grade density: frameworks, mental models, data. Test: would a stranger regret losing this post?" },
  { id: "viral-quote-post", title: "Quote-post loop", group: "rule", text: "Take clear, specific stances on live shifts happening now." },
  { id: "viral-dark-social", title: "Dark-social currency", group: "rule", text: "Make the sharer look smart or helpful; self-promo doesn't get shared. Group-chat test: what two-word caption would a friend write when sharing it?" },
  { id: "viral-format-half-life", title: "Format half-life", group: "rule", text: "Borrow a viral post's structural mechanic early, but change the topic, angle and visuals. Never clone it." },
  { id: "viral-archetypes", title: "Archetype rotation", group: "rotation", text: "Rotate three formats. A, reference monograph: a 5–7 word caption plus 6–8 dense images. B, live debate stance. C, insider receipt: first-hand data or a screenshot. Weekly mix: 1 A, 2–3 B, 1 C." },
  { id: "viral-cut-list", title: "Cut list", group: "cut", text: "Cut generic tips, recycled quotes, polite summaries, share asks, and links in the main post." },
];

export const PRE_PUBLISH_CHECK = [
  "Clear in 2 seconds?",
  "Worth saving or quoting?",
  "Zero cheap bait?",
  "Readable outside your bubble?",
] as const;

/** What is saved about the set: the set switch and each rule's own switch. Missing means on. */
export interface DefaultRulesState {
  enabled: boolean;
  rules: Record<string, boolean>;
}

export const DEFAULT_RULES_ON: DefaultRulesState = { enabled: true, rules: {} };

export function normalizeDefaultRulesState(raw: unknown): DefaultRulesState {
  const v = (raw ?? {}) as { enabled?: unknown; rules?: unknown };
  const rules: Record<string, boolean> = {};
  if (v.rules && typeof v.rules === "object") {
    for (const r of DEFAULT_RULES) {
      const x = (v.rules as Record<string, unknown>)[r.id];
      if (typeof x === "boolean") rules[r.id] = x;
    }
  }
  return { enabled: typeof v.enabled === "boolean" ? v.enabled : true, rules };
}

export const isDefaultRuleOn = (state: DefaultRulesState, id: string) => state.rules[id] !== false;

/** The built-in rules that apply right now: none when the set is off, otherwise each rule left on. */
export function activeDefaultRules(state: DefaultRulesState | null | undefined): DefaultRule[] {
  if (!state || !state.enabled) return [];
  return DEFAULT_RULES.filter((r) => isDefaultRuleOn(state, r.id));
}

export const defaultRulesActive = (state: DefaultRulesState | null | undefined) => activeDefaultRules(state).length > 0;

const GROUP_HEADING: Record<DefaultRuleGroup, string> = {
  rule: "Rules:",
  rotation: "Archetype rotation:",
  cut: "Cut list:",
};

/** The default rules as a prompt block. Empty when the set is off or every rule is off. */
export function defaultRulesBlock(state: DefaultRulesState | null | undefined): string {
  const active = activeDefaultRules(state);
  if (active.length === 0) return "";
  const parts = (["rule", "rotation", "cut"] as DefaultRuleGroup[]).flatMap((g) => {
    const own = active.filter((r) => r.group === g);
    return own.length ? [GROUP_HEADING[g] + "\n" + own.map((r) => "- " + r.title + ": " + r.text).join("\n")] : [];
  });
  return [
    "DEFAULT RULES (built-in viral mechanics" + (active.length < DEFAULT_RULES.length ? ", " + active.length + " of " + DEFAULT_RULES.length + " on" : "") + ")",
    "Apply these to the task below, alongside any playbook rules. The task's own format and length limits come first. Never mention these rules in the post.",
    ...parts,
    "Before finishing, check the draft: " + PRE_PUBLISH_CHECK.join(" "),
  ].join("\n");
}

/**
 * The playbook memory for a prompt plus the default rules. With the set off, or every default rule off,
 * the result is exactly the playbook memory, so prompts are unchanged.
 */
export function withDefaultRules(memory: string | undefined, state: DefaultRulesState | null | undefined): string {
  const block = defaultRulesBlock(state);
  if (!block) return memory ?? "";
  return memory?.trim() ? memory.trim() + "\n\n" + block : block;
}

/** Playbook rules that are not built-in defaults. Default rules are never stored there; this guards odd imports. */
export const withoutDefaultRules = (rules: LearningRule[]) => rules.filter((r) => r.origin !== "default" && !r.id.startsWith("viral-"));

// ---------- Pre-publish check (draft feedback) ----------

export type PrePublishStatus = "pass" | "warn" | "fail";

export interface PrePublishItem {
  id: "clear" | "worth" | "bait" | "outside";
  question: string;
  status: PrePublishStatus;
  detail: string;
}

const firstLine = (text: string) => text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";

const SLOW_OPENERS = /^(just|so|hey|hi|hello|gm|good morning|happy \w+day|i think|i feel|in my opinion|imo|some thoughts|random thought|thread|a thread|okay so|ok so|well)\b/i;
const BAIT = [
  /\byou won'?t believe\b/i,
  /\b(like|rt|repost|retweet|share|comment)\s+(if|for|this if)\b/i,
  /\bwait (for it|until the end)\b/i,
  /\b(read|watch) (this|till|until) the end\b/i,
  /\bthis (changed|will change) everything\b/i,
  /\bnobody is talking about\b/i,
  /\b(idiot|idiots|moron|morons|stupid|scum|loser|losers|clown|clowns|pathetic|dumb)\b/i,
  /\bdrop a\b.*\b(below|comment)/i,
];
const SHARE_ASK = /\b(share|repost|retweet|follow me|follow for more|like and)\b/i;
const LINK = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|net|org|io|app|dev|co|ai|xyz|me)\b/i;
const GENERIC = /\b(work hard|believe in yourself|stay consistent|never give up|be yourself|success is|good vibes|keep going)\b/i;
const DEPTH = /\d|\b(because|instead|framework|step|steps|rule|rules|data|tested|built|learned|why|how)\b|[:→]/i;

/** Heuristic answers to the 4-point pre-publish check. Feedback only; the writer decides. */
export function prePublishCheck(text: string): PrePublishItem[] {
  const body = text.trim();
  const line = firstLine(body);
  const words = body.split(/\s+/).filter(Boolean).length;

  let clear: PrePublishItem = { id: "clear", question: PRE_PUBLISH_CHECK[0], status: "pass", detail: "The first line is short and specific." };
  if (!line) clear = { ...clear, status: "fail", detail: "No opening line yet." };
  else if (SLOW_OPENERS.test(line)) clear = { ...clear, status: "warn", detail: 'Opens with "' + (line.match(SLOW_OPENERS)?.[0] ?? "") + '". Lead with the tension or payoff.' };
  else if (line.length > 110) clear = { ...clear, status: "warn", detail: "The first line is " + line.length + " characters. Tighten it so a stranger gets it in 2 seconds." };

  let worth: PrePublishItem = { id: "worth", question: PRE_PUBLISH_CHECK[1], status: "pass", detail: "Has enough substance to be worth saving or quoting." };
  if (GENERIC.test(body)) worth = { ...worth, status: "warn", detail: "Reads like a generic tip. Add a framework, data or a first-hand detail." };
  else if (words < 12) worth = { ...worth, status: "warn", detail: "Very short. Give readers something to save: a stance, a breakdown or a receipt." };
  else if (!DEPTH.test(body)) worth = { ...worth, status: "warn", detail: "No specifics yet. Add numbers, a mechanism, or a clear stance." };

  const baitHit = BAIT.map((re) => body.match(re)?.[0]).find(Boolean);
  const shareHit = SHARE_ASK.test(body);
  const bait: PrePublishItem = baitHit
    ? { id: "bait", question: PRE_PUBLISH_CHECK[2], status: "fail", detail: 'Possible bait or insult: "' + baitHit + '". Attack ideas, not people, and skip engagement bait.' }
    : shareHit
      ? { id: "bait", question: PRE_PUBLISH_CHECK[2], status: "warn", detail: "Asks for shares or follows. Make it worth sharing instead." }
      : { id: "bait", question: PRE_PUBLISH_CHECK[2], status: "pass", detail: "No bait, share asks or insults found." };

  const link = body.match(LINK)?.[0];
  const outside: PrePublishItem = link
    ? { id: "outside", question: PRE_PUBLISH_CHECK[3], status: "warn", detail: "Links in the main post cost reach. Move " + link + " to the first reply." }
    : { id: "outside", question: PRE_PUBLISH_CHECK[3], status: "pass", detail: "Nothing ties this to a link or an inside reference." };

  return [clear, worth, bait, outside];
}
