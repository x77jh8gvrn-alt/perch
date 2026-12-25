import type { PlanHook } from "./plans";

/** X post scaffolds for Studio. When the plan's hook bank has a matching hook, its first line opens the draft. */

export type TemplateId = "contrast" | "story" | "list" | "contrarian";

export interface PostTemplate {
  id: TemplateId;
  label: string;
  when: string;
  /** First line when no hook in the plan fits. */
  opener: string;
  rest: string;
  matches: RegExp;
}

export const POST_TEMPLATES: PostTemplate[] = [
  {
    id: "contrast",
    label: "Contrast",
    when: "Two places, tools or habits side by side",
    opener: "[A] and [B] solve the same problem in opposite ways.",
    rest: "[A]: [one concrete detail]\n\n[B]: [the same detail, the other way]\n\n[What the difference taught you]",
    matches: /\bvs\.?(?=\s|$)|\bversus\b|\bcompared\b|\bcontrast\b|\bbeats\b|\binstead of\b|\bboth\b.*\bdifferent/i,
  },
  {
    id: "story",
    label: "Story",
    when: "One moment you lived, then what it changed",
    opener: "[When and where it happened].",
    rest: "[What you saw or did]\n\n[The moment it changed]\n\n[What you know now]",
    matches: /\b(?:I|we)\b[^.!?]*\b(?:moved|lived|built|grew|watched|left|quit|spent|learned|started|shipped|launched)\b|\bmy (?:daughter|son|wife|husband|kids?|older|younger|father|mother|grandfather|grandmother)\b|\breality check\b|\byears? ago\b|\btaught me\b/i,
  },
  {
    id: "list",
    label: "List",
    when: "Three to five short points people save",
    opener: "[Number] things [your experience] taught me:",
    rest: "1. [Point]\n2. [Point]\n3. [Point]\n\n[The one that matters most, and why]",
    matches: /\b(?:\d+|three|four|five|six|seven)\s+(?:\w+\s+){0,2}(?:things|rules|signs|lessons|places|reasons|ways|mistakes|countries|habits|tools|steps)\b/i,
  },
  {
    id: "contrarian",
    label: "Contrarian take",
    when: "A common belief, and why you disagree",
    opener: "Most people think [common belief].",
    rest: "It's the opposite: [your claim].\n\n[The proof you have seen yourself]\n\n[What to do instead]",
    matches: /\bunpopular\b|\bnobody\b|\bmost people\b|\bpeople (?:assume|say|think|who say)\b|\beveryone\b|\bevery week\b|\bmyth\b|\bwrong\b|\bwill not\b|\bwon't\b|\bcontrarian\b|\bexcuse\b|\bnot what you think\b/i,
  },
];

const LIST = POST_TEMPLATES.find((t) => t.id === "list")!.matches;

function opening(h: PlanHook): string {
  return h.text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

/** Hooks from the plan that suit a template, the draft's pillar first. Hooks for quoting a live post are left out. */
export function hooksFor(t: PostTemplate, hooks: PlanHook[], pillar = ""): PlanHook[] {
  const fits = hooks.filter((h) => {
    const first = opening(h);
    const both = (h.title ?? "") + "\n" + first;
    if (first === "" || first.startsWith("[") || !t.matches.test(both)) return false;
    if (t.id === "list") return first.endsWith(":");
    // "7 rules I learned" opens a list, even though it is told in the first person.
    return t.id !== "story" || !LIST.test(both);
  });
  return pillar ? [...fits.filter((h) => h.pillar === pillar), ...fits.filter((h) => h.pillar !== pillar)] : fits;
}

export interface Scaffold {
  template: PostTemplate;
  /** The hook that opens it, or null for the generic opener. */
  hook: PlanHook | null;
  opener: string;
  body: string;
}

/** One scaffold per template, each opening with a different hook. */
export function scaffolds(hooks: PlanHook[], pillar = ""): Scaffold[] {
  const used = new Set<PlanHook>();
  return POST_TEMPLATES.map((template) => {
    const hook = hooksFor(template, hooks, pillar).find((h) => !used.has(h)) ?? null;
    if (hook) used.add(hook);
    const opener = hook ? opening(hook) : template.opener;
    return { template, hook, opener, body: opener + "\n\n" + template.rest };
  });
}

/** Unfilled [brackets] from a template. */
export function placeholders(body: string): string[] {
  return body.match(/\[[^\]\n]{1,80}\](?!\()/g) ?? [];
}
