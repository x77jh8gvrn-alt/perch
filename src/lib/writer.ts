export const ANGLES = ["standalone", "story", "contrast", "question", "quote"] as const;
export type Angle = (typeof ANGLES)[number];

export const ANGLE_LABEL: Record<Angle, string> = {
  standalone: "Standalone take",
  story: "Lived story",
  contrast: "Contrast",
  question: "Question",
  quote: "Quote-tweet angle",
};

export interface VoiceContext {
  handle?: string;
  samples: string[];
}

export function voiceSystemPrompt(voice: VoiceContext): string {
  const samples = voice.samples.filter((s) => s.trim()).slice(0, 12);
  return [
    "You write posts for X (Twitter) in the author's own voice.",
    "Rules: no hashtags, no links in the main post, no emojis unless the samples use them, short lines with blank lines between beats, a specific first line.",
    "Return plain text only, with no numbering, labels, or commentary unless asked for a list.",
    samples.length ? "Author's top posts, as voice examples:\n" + samples.map((s) => "---\n" + s.trim()).join("\n") : "No voice samples yet; write in a clear, direct, personal voice.",
  ].join("\n\n");
}

export function hooksPrompt(idea: string): string {
  return "Write 5 different opening hooks (first lines) for a post about this idea. One per line, no numbering.\n\nIdea:\n" + idea;
}

export function expandPrompt(idea: string): string {
  return (
    "Turn this one idea into 5 different posts, one per angle, in this order: standalone take, lived story, contrast, question to the reader, quote-tweet angle. Separate the posts with a line containing only ===.\n\nIdea:\n" +
    idea
  );
}

export function draftPrompt(idea: string, hook: string): string {
  return "Write one post that opens with exactly this hook:\n" + hook + "\n\nIdea:\n" + idea;
}

/** Manual fallback: five hook patterns built from the idea, no AI needed. */
export function manualHooks(idea: string): string[] {
  const core = idea.trim().replace(/\s+/g, " ");
  const short = core.length > 90 ? core.slice(0, 87).trimEnd() + "…" : core;
  return [
    short,
    "Nobody tells you this: " + short.charAt(0).toLowerCase() + short.slice(1),
    "I used to think the opposite. Then " + short.charAt(0).toLowerCase() + short.slice(1),
    "Unpopular opinion: " + short.charAt(0).toLowerCase() + short.slice(1),
    "Here's what changed my mind about this:",
  ];
}

export interface AngleDraft {
  angle: Angle;
  body: string;
}

/** Manual fallback for 1 Idea = 5 Posts. */
export function manualExpand(idea: string): AngleDraft[] {
  const core = idea.trim();
  return [
    { angle: "standalone", body: core },
    { angle: "story", body: "A few years ago, I saw this up close.\n\n" + core + "\n\nHere's what happened:" },
    { angle: "contrast", body: core + "\n\nMost people assume the opposite.\n\nThe difference:" },
    { angle: "question", body: core + "\n\nBe honest: do you agree?" },
    { angle: "quote", body: core + "\n\n(Quote-tweet a climbing post under 2 hours old and add this as your lived take.)" },
  ];
}

function stripListMarker(line: string): string {
  return line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/^["“]|["”]$/g, "").trim();
}

export function parseHooks(text: string): string[] {
  return text
    .split("\n")
    .map(stripListMarker)
    .filter((l) => l.length > 0)
    .slice(0, 5);
}

export function parseExpansion(text: string): AngleDraft[] {
  let parts = text.split(/^\s*={3,}\s*$/m).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) parts = text.split(/\n\s*\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return parts.slice(0, 5).map((body, i) => ({
    angle: ANGLES[i],
    body: body.replace(/^(standalone take|lived story|contrast|question( to the reader)?|quote(-tweet)? angle)\s*[:\-–]\s*/i, ""),
  }));
}

export function newIdeaId(): string {
  return "idea-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}
