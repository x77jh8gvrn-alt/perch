/**
 * Data model for 03 Visuals ("Card & Chart Studio").
 * Pure functions only (no DOM), so the model, presets and auto-fit parser are unit-testable.
 */

export type TemplateId = "contrast" | "timeline" | "bars" | "stat" | "quote" | "ranked";
export type Aspect = "16:9" | "4:5" | "1:1";
export type PresetId = "obsidian" | "editorial" | "terminal" | "nordic" | "cobalt" | "ivory";
export type FontPairId = "inter-geist" | "system-mono" | "editorial-serif";
export type Texture = "none" | "dots" | "grid" | "glow";

export interface TemplateInfo {
  id: TemplateId;
  name: string;
  bestFor: string;
}

export const TEMPLATES: TemplateInfo[] = [
  { id: "contrast", name: "Side-by-Side Contrast", bestFor: "Before/after stories and myths vs facts. Two cards, the new way highlighted, one arrow between them." },
  { id: "timeline", name: "Timeline / Journey", bestFor: "Build-in-public journeys and lessons over time. Dated milestones read top to bottom." },
  { id: "bars", name: "Bar Comparison Chart", bestFor: "Showing a gap between options with real numbers. Label + value rows, auto-sorted, leader highlighted." },
  { id: "stat", name: "Punchy Stat / Big Number", bestFor: "One number that stops the scroll. A huge figure, a short headline, and a few lines of context." },
  { id: "quote", name: "Quote / Take Card", bestFor: "A strong opinion or quotable line. Big type, minimal chrome, easy to screenshot and repost." },
  { id: "ranked", name: "Ranked List / Framework", bestFor: "Frameworks, checklists and ranked advice. Numbered rows people bookmark to come back to." },
];

export const ASPECTS: { id: Aspect; label: string; w: number; h: number }[] = [
  { id: "16:9", label: "16:9 Landscape", w: 2400, h: 1350 },
  { id: "4:5", label: "4:5 Mobile", w: 1800, h: 2250 },
  { id: "1:1", label: "1:1 Square", w: 2000, h: 2000 },
];

export function aspectSize(a: Aspect): { w: number; h: number } {
  const found = ASPECTS.find((x) => x.id === a) ?? ASPECTS[0];
  return { w: found.w, h: found.h };
}

export interface ThemePreset {
  id: PresetId;
  name: string;
  dark: boolean;
  bg: string;
  bg2: string;
  fg: string;
  muted: string;
  faint: string;
  accent: string;
  accent2: string;
  card: string;
  cardBorder: string;
  highlightCard: string;
  highlightBorder: string;
  track: string;
  swatchBg: string;
}

export const PRESETS: ThemePreset[] = [
  {
    id: "obsidian", name: "Obsidian", dark: true,
    bg: "#0b0c17", bg2: "#12142a", fg: "#f4f4fa", muted: "#9a9cb8", faint: "#666987",
    accent: "#8b8cff", accent2: "#b4b6ff",
    card: "#111324", cardBorder: "rgba(150,152,230,0.14)",
    highlightCard: "#161833", highlightBorder: "rgba(139,140,255,0.55)",
    track: "rgba(150,152,230,0.10)", swatchBg: "#0d0e1a",
  },
  {
    id: "editorial", name: "Editorial Paper", dark: false,
    bg: "#f6f1e7", bg2: "#efe7d8", fg: "#1d1a16", muted: "#6d655a", faint: "#9a9184",
    accent: "#d9603b", accent2: "#ef8a62",
    card: "#fbf8f1", cardBorder: "rgba(60,45,30,0.12)",
    highlightCard: "#fffdf8", highlightBorder: "rgba(217,96,59,0.55)",
    track: "rgba(60,45,30,0.08)", swatchBg: "#f6f1e7",
  },
  {
    id: "terminal", name: "Terminal Amber", dark: true,
    bg: "#0c0b08", bg2: "#16130c", fg: "#f3ead6", muted: "#a89a7c", faint: "#6f654f",
    accent: "#f0a93a", accent2: "#ffd08a",
    card: "#13110b", cardBorder: "rgba(240,169,58,0.16)",
    highlightCard: "#1a160d", highlightBorder: "rgba(240,169,58,0.55)",
    track: "rgba(240,169,58,0.10)", swatchBg: "#0e0c08",
  },
  {
    id: "nordic", name: "Nordic Slate", dark: true,
    bg: "#1a212b", bg2: "#222b38", fg: "#e9eef4", muted: "#9aa8b8", faint: "#6b7a8c",
    accent: "#9fb6cc", accent2: "#d3e0ec",
    card: "#1f2834", cardBorder: "rgba(180,200,220,0.14)",
    highlightCard: "#26313f", highlightBorder: "rgba(180,205,228,0.5)",
    track: "rgba(180,200,220,0.10)", swatchBg: "#1c232d",
  },
  {
    id: "cobalt", name: "Cobalt Grid", dark: true,
    bg: "#06122b", bg2: "#0a1d45", fg: "#eef3ff", muted: "#93a6cf", faint: "#5f74a3",
    accent: "#4f8cff", accent2: "#8db4ff",
    card: "#0a1836", cardBorder: "rgba(110,150,255,0.18)",
    highlightCard: "#0e2149", highlightBorder: "rgba(79,140,255,0.6)",
    track: "rgba(110,150,255,0.12)", swatchBg: "#071530",
  },
  {
    id: "ivory", name: "Warm Ivory", dark: false,
    bg: "#faf6ee", bg2: "#f2ebdd", fg: "#26221c", muted: "#756c5f", faint: "#a2988a",
    accent: "#c2703e", accent2: "#e09a6a",
    card: "#fffdf8", cardBorder: "rgba(80,60,30,0.12)",
    highlightCard: "#ffffff", highlightBorder: "rgba(194,112,62,0.5)",
    track: "rgba(80,60,30,0.08)", swatchBg: "#faf6ee",
  },
];

export function getPreset(id: PresetId): ThemePreset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

export const FONT_PAIRS: { id: FontPairId; label: string; sans: string; mono: string; display: string }[] = [
  {
    id: "inter-geist",
    label: "Inter + Geist Mono",
    sans: 'Inter, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif',
    mono: '"Geist Mono", "SF Mono", ui-monospace, Menlo, monospace',
    display: 'Inter, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif',
  },
  {
    id: "system-mono",
    label: "System Sans + Mono",
    sans: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif',
    mono: '"SF Mono", ui-monospace, Menlo, monospace',
    display: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif',
  },
  {
    id: "editorial-serif",
    label: "Editorial Serif + Sans",
    sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif',
    mono: '"SF Mono", ui-monospace, Menlo, monospace',
    display: '"New York", "Iowan Old Style", Georgia, "Times New Roman", serif',
  },
];

export function getFontPair(id: FontPairId) {
  return FONT_PAIRS.find((f) => f.id === id) ?? FONT_PAIRS[0];
}

export interface ContrastColumn {
  tag: string;
  badge: string;
  heading: string;
  points: string[];
  metric: string;
  metricLabel: string;
}

export interface BarRow {
  label: string;
  caption: string;
  value: number;
  suffix: string;
}

export interface TimelineRow {
  when: string;
  title: string;
  detail: string;
}

export interface RankedRow {
  title: string;
  subtitle: string;
}

export interface VisualDoc {
  template: TemplateId;
  aspect: Aspect;
  preset: PresetId;
  accentOverride: string | null;
  fontPair: FontPairId;
  texture: Texture;
  eyebrow: string;
  title: string;
  /** Highlight the second sentence / line of the title in the accent color. */
  highlightSecond: boolean;
  handle: string;
  showHandle: boolean;
  tagline: string;
  footerNote: string;
  contrast: { left: ContrastColumn; right: ContrastColumn };
  bars: { hero: string; heroCaption: string; rows: BarRow[]; autoSort: boolean; highlightLeader: boolean };
  timeline: { rows: TimelineRow[] };
  stat: { hero: string; heroCaption: string; points: string[] };
  quote: { quote: string; author: string; tag: string };
  ranked: { rows: RankedRow[] };
  feedPreview: boolean;
  feedText: string;
}

export const TITLE_MAX = 90;

let uid = 0;
export function nextKey(): string {
  uid += 1;
  return "k" + uid;
}

function contrastDoc(): VisualDoc["contrast"] {
  return {
    left: {
      tag: "Before",
      badge: "Days 1-14",
      heading: "Volume without a system",
      points: ["5 posts a day, written in a rush", "Hooks added after the draft was done", "89% quote-posts, no originals", "Checked analytics once a month"],
      metric: "84",
      metricLabel: "median views per post",
    },
    right: {
      tag: "After",
      badge: "Days 15-30",
      heading: "Fewer posts, sharper ideas",
      points: ["2 standalone originals a day", "Hook locked before writing", "One idea per post, made specific", "Weekly review of what got saved"],
      metric: "1,240",
      metricLabel: "median views per post",
    },
  };
}

export function defaultDoc(handle = "@JSDevlife"): VisualDoc {
  return {
    template: "contrast",
    aspect: "16:9",
    preset: "obsidian",
    accentOverride: null,
    fontPair: "inter-geist",
    texture: "glow",
    eyebrow: "Building in public / Lessons from 30 days",
    title: "Posting more didn't grow my account. Posting with intent did.",
    highlightSecond: true,
    handle,
    showHandle: true,
    tagline: "Notes on building & shipping",
    footerNote: "Save this for your next post",
    contrast: contrastDoc(),
    bars: {
      hero: "14.8×",
      heroCaption: "more bookmarks per 1K impressions",
      autoSort: true,
      highlightLeader: true,
      rows: [
        { label: "Standalone originals", caption: "with true screenshots", value: 14.8, suffix: "×" },
        { label: "Threads (3-5 posts)", caption: "with true screenshots", value: 6.2, suffix: "×" },
        { label: "Image + one-liner", caption: "with true screenshots", value: 4.1, suffix: "×" },
        { label: "Quote-posts", caption: "quote-posting someone else's post", value: 1.9, suffix: "×" },
        { label: "Link posts", caption: "links in the body", value: 1.0, suffix: "×" },
      ],
    },
    timeline: {
      rows: [
        { when: "Week 1", title: "Audited 212 posts", detail: "Sorted every post by bookmarks per 1K impressions." },
        { when: "Week 2", title: "Cut quote-posts to near zero", detail: "Replaced them with standalone originals." },
        { when: "Week 3", title: "Locked the hook first", detail: "Wrote the first line before the rest of the draft." },
        { when: "Week 4", title: "Median views up 14×", detail: "Same niche, same hours, a sharper system." },
      ],
    },
    stat: {
      hero: "14.8×",
      heroCaption: "more bookmarks per 1K impressions",
      points: ["Standalone originals beat link posts", "Format mattered more than volume", "Measured across 212 posts in 30 days"],
    },
    quote: {
      quote: "Format beats volume. The post that gets saved is the one written with intent.",
      author: handle,
      tag: "Lesson from 30 days",
    },
    ranked: {
      rows: [
        { title: "Write the hook first", subtitle: "The first line decides whether the rest gets read." },
        { title: "One idea per post", subtitle: "Specific beats broad every time." },
        { title: "Prefer standalone originals", subtitle: "They earn the most bookmarks per impression." },
        { title: "Review what got saved", subtitle: "Bookmarks tell you what people want more of." },
        { title: "Post less, on purpose", subtitle: "Two sharp posts beat five rushed ones." },
      ],
    },
    feedPreview: false,
    feedText: "I audited 212 of my posts from the last 30 days.\nStandalone originals earned 14.8× more bookmarks per 1K impressions than link posts. Format beats volume.",
  };
}

export interface ExamplePreset {
  id: string;
  label: string;
  templates: TemplateId[];
  apply: (doc: VisualDoc) => VisualDoc;
}

export const EXAMPLES: ExamplePreset[] = [
  {
    id: "before-after",
    label: "Before / After",
    templates: ["contrast"],
    apply: (d) => ({
      ...d,
      template: "contrast",
      eyebrow: "Building in public / Lessons from 30 days",
      title: "Posting more didn't grow my account. Posting with intent did.",
      contrast: contrastDoc(),
    }),
  },
  {
    id: "myths-facts",
    label: "Myths vs Facts",
    templates: ["contrast"],
    apply: (d) => ({
      ...d,
      template: "contrast",
      eyebrow: "Growth myths / What the data says",
      title: "Most growth advice sounds right. The numbers say otherwise.",
      contrast: {
        left: { tag: "Myth", badge: "Common advice", heading: "Post as much as you can", points: ["More posts means more reach", "Hashtags boost distribution", "Links are fine in the body", "Reply guys never grow"], metric: "5×", metricLabel: "posts a day, rushed" },
        right: { tag: "Fact", badge: "From 212 posts", heading: "Fewer posts, built to be saved", points: ["Saves per impression beat raw volume", "Format decides distribution", "Links in the body get buried", "Thoughtful replies compound"], metric: "2×", metricLabel: "originals a day, on purpose" },
      },
    }),
  },
  {
    id: "tool-a-b",
    label: "Tool A vs B",
    templates: ["contrast"],
    apply: (d) => ({
      ...d,
      template: "contrast",
      eyebrow: "Tooling / Honest comparison",
      title: "I moved my workflow off the heavy stack. Here's what changed.",
      contrast: {
        left: { tag: "Tool A", badge: "Electron app", heading: "Convenient, but heavy", points: ["180 MB download", "Slow cold start", "Memory climbs all day", "Updates feel risky"], metric: "420 MB", metricLabel: "RAM at idle" },
        right: { tag: "Tool B", badge: "Native app", heading: "Small, fast, local-first", points: ["Under 15 MB download", "Opens instantly", "Stays light in the background", "Signed and notarized updates"], metric: "38 MB", metricLabel: "RAM at idle" },
      },
    }),
  },
  {
    id: "journey",
    label: "30-day journey",
    templates: ["timeline"],
    apply: (d) => ({ ...d, template: "timeline", eyebrow: "Build in public / 30 days", title: "What changed when I stopped chasing volume.", timeline: defaultDoc().timeline }),
  },
  {
    id: "from-to",
    label: "From zero to shipped",
    templates: ["timeline"],
    apply: (d) => ({
      ...d,
      template: "timeline",
      eyebrow: "Shipping log / Side project",
      title: "From idea to notarized release in four steps.",
      timeline: { rows: [
        { when: "Day 1", title: "Wrote the problem down", detail: "One sentence: what should this save people?" },
        { when: "Day 6", title: "Shipped a rough MVP", detail: "Ugly, but real people could open it." },
        { when: "Day 14", title: "Fixed what users tripped on", detail: "Watched three people use it and took notes." },
        { when: "Day 21", title: "Signed, notarized, released", detail: "No Gatekeeper warning on first launch." },
      ] },
    }),
  },
  {
    id: "formats",
    label: "Format audit",
    templates: ["bars"],
    apply: (d) => ({
      ...d,
      template: "bars",
      eyebrow: "30-day format audit / 212 posts",
      title: "Which post formats actually earn bookmarks on X",
      bars: defaultDoc().bars,
      feedText: defaultDoc().feedText,
    }),
  },
  {
    id: "hours",
    label: "Time spent",
    templates: ["bars"],
    apply: (d) => ({
      ...d,
      template: "bars",
      eyebrow: "Where the week went / Solo builder",
      title: "Most of my week went to things users never saw.",
      bars: { hero: "46%", heroCaption: "of the week spent polishing unseen details", autoSort: true, highlightLeader: true, rows: [
        { label: "Polish & refactors", caption: "invisible to users", value: 46, suffix: "%" },
        { label: "Shipping features", caption: "what users asked for", value: 24, suffix: "%" },
        { label: "Writing & posting", caption: "distribution", value: 18, suffix: "%" },
        { label: "Support & replies", caption: "talking to users", value: 12, suffix: "%" },
      ] },
    }),
  },
  {
    id: "big-stat",
    label: "Big number",
    templates: ["stat"],
    apply: (d) => ({ ...d, template: "stat", eyebrow: "30-day format audit / 212 posts", title: "The format you pick matters more than how often you post.", stat: defaultDoc().stat }),
  },
  {
    id: "stat-growth",
    label: "Growth stat",
    templates: ["stat"],
    apply: (d) => ({
      ...d, template: "stat", eyebrow: "Build in public / Month one", title: "Consistency only worked once the posts were worth saving.",
      stat: { hero: "3.2×", heroCaption: "follower growth vs the previous month", points: ["Same posting schedule", "Sharper hooks", "More saves per post"] },
    }),
  },
  {
    id: "take",
    label: "Strong take",
    templates: ["quote"],
    apply: (d) => ({ ...d, template: "quote", eyebrow: "Notes on building & shipping", title: d.title, quote: { ...defaultDoc().quote, author: d.handle } }),
  },
  {
    id: "lesson",
    label: "Lesson learned",
    templates: ["quote"],
    apply: (d) => ({
      ...d, template: "quote", eyebrow: "Lesson learned", title: d.title,
      quote: { quote: "Nobody bookmarks a post because you posted it quickly. They bookmark it because it saved them time.", author: d.handle, tag: "On writing for saves" },
    }),
  },
  {
    id: "framework",
    label: "5-step framework",
    templates: ["ranked"],
    apply: (d) => ({ ...d, template: "ranked", eyebrow: "Framework / Writing posts that get saved", title: "The five checks I run before every post.", ranked: defaultDoc().ranked }),
  },
  {
    id: "rules",
    label: "Rules I follow",
    templates: ["ranked"],
    apply: (d) => ({
      ...d, template: "ranked", eyebrow: "Solo builder / Rules I follow", title: "Rules that kept a side project moving.",
      ranked: { rows: [
        { title: "Ship before it's pretty", subtitle: "Real feedback beats imagined polish." },
        { title: "Keep the app small", subtitle: "Every megabyte is a reason not to try it." },
        { title: "Write down what broke", subtitle: "Tomorrow's post is often today's bug." },
        { title: "Talk to users weekly", subtitle: "One conversation beats ten guesses." },
      ] },
    }),
  },
];

export function examplesFor(template: TemplateId): ExamplePreset[] {
  return EXAMPLES.filter((e) => e.templates.includes(template));
}

/** Split a title into a normal lead and an accent-highlighted tail (second sentence or second line). */
export function splitTitleHighlight(title: string, enabled: boolean): { lead: string; tail: string } {
  const t = title.replace(/\r/g, "");
  if (!enabled) return { lead: t, tail: "" };
  const nl = t.indexOf("\n");
  if (nl >= 0) return { lead: t.slice(0, nl).trim(), tail: t.slice(nl + 1).trim() };
  const m = /^(.+?[.!?])\s+(\S[\s\S]*)$/.exec(t.trim());
  if (m) return { lead: m[1], tail: m[2] };
  return { lead: t, tail: "" };
}

export function normalizeHandle(handle: string | null | undefined): string {
  const h = (handle ?? "").trim();
  if (!h) return "";
  return h.startsWith("@") ? h : "@" + h;
}

export function initialsFor(handle: string, displayName?: string | null): string {
  const src = (displayName ?? "").trim() || handle.replace(/^@/, "");
  const parts = src.split(/[\s_.-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase() || "P";
}

function cleanLines(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clip(s: string, max: number): string {
  const t = s.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[,;:]$/, "") + "…";
}

/** Guess which template fits a piece of text. */
export function suggestTemplate(text: string): TemplateId {
  const lines = cleanLines(text);
  const numbered = lines.filter((l) => /\d+(?:[.,]\d+)?\s*(?:×|x|%)\b/i.test(l));
  if (numbered.length >= 3) return "bars";
  if (/\b(before|after|vs\.?|versus|myth|instead)\b/i.test(text) && lines.length >= 3) return "contrast";
  if (lines.length >= 3 && /^\s*\d+[.)]/m.test(text)) return "ranked";
  if (/\b(week|day|month|year)\s*\d+/i.test(text) && lines.length >= 3) return "timeline";
  const stat = /\b\d+(?:[.,]\d+)?\s*(?:×|x|%|k)\b/i.exec(text);
  if (stat && text.length < 220) return "stat";
  if (text.trim().length < 200 && lines.length <= 2) return "quote";
  return "contrast";
}

/**
 * Deterministic local auto-fit: turns a draft or rough idea into fields for the active template.
 * Always works offline.
 */
export function autoFitLocal(text: string, doc: VisualDoc, template: TemplateId = doc.template): VisualDoc {
  const raw = text.trim();
  if (!raw) return doc;
  const lines = cleanLines(raw);
  const sents = sentences(raw.replace(/\n+/g, " "));
  const next: VisualDoc = { ...doc, template };

  // Title: first line if short and there are more lines, otherwise the first one or two sentences.
  let title: string;
  let rest: string[];
  if (lines.length >= 2 && lines[0].length <= TITLE_MAX) {
    title = lines[0];
    rest = lines.slice(1);
  } else {
    const take = sents.length > 2 && (sents[0] + " " + sents[1]).length <= TITLE_MAX ? 2 : 1;
    title = sents.slice(0, take).join(" ");
    rest = sents.slice(take);
  }
  next.title = clip(title, TITLE_MAX);
  next.highlightSecond = true;
  const points = (rest.length ? rest : lines).map((p) => clip(p, 70));

  if (template === "contrast") {
    const half = Math.ceil(points.length / 2);
    const leftPts = points.slice(0, half);
    const rightPts = points.slice(half);
    const myth = /myth/i.test(raw);
    next.contrast = {
      left: { ...doc.contrast.left, tag: myth ? "Myth" : "Before", heading: clip(leftPts[0] ?? doc.contrast.left.heading, 40), points: (leftPts.length > 1 ? leftPts.slice(1) : leftPts).slice(0, 5) },
      right: { ...doc.contrast.right, tag: myth ? "Fact" : "After", heading: clip(rightPts[0] ?? doc.contrast.right.heading, 40), points: (rightPts.length > 1 ? rightPts.slice(1) : rightPts).slice(0, 5) },
    };
    if (!next.contrast.left.points.length) next.contrast.left.points = doc.contrast.left.points;
    if (!next.contrast.right.points.length) next.contrast.right.points = doc.contrast.right.points;
  } else if (template === "bars") {
    const rows: BarRow[] = [];
    for (const l of lines) {
      const m = /^(.*?)[\s:—–-]+(\d+(?:[.,]\d+)?)\s*(×|x|%)?\s*$/i.exec(l) ?? /(\d+(?:[.,]\d+)?)\s*(×|x|%)/i.exec(l);
      if (!m) continue;
      if (m.length === 4 && m[2] && /^\d/.test(m[2])) {
        const label = m[1].replace(/[:\-–—]+$/, "").trim();
        if (!label) continue;
        rows.push({ label: clip(label, 36), caption: "", value: Number(m[2].replace(",", ".")), suffix: m[3] ? (m[3].toLowerCase() === "x" || m[3] === "×" ? "×" : m[3]) : "" });
      }
    }
    if (rows.length >= 2) {
      next.bars = { ...doc.bars, rows: rows.slice(0, 6) };
      const top = [...rows].sort((a, b) => b.value - a.value)[0];
      next.bars.hero = formatValue(top.value) + top.suffix;
    }
  } else if (template === "timeline") {
    const rows = points.slice(0, 6).map((p, i) => {
      const m = /^((?:week|day|month|year|q)\s*\d+|\d{4})\s*[:\-–—|]?\s*(.*)$/i.exec(p);
      return { when: m ? m[1] : "Step " + (i + 1), title: clip(m ? m[2] || p : p, 48), detail: "" };
    });
    if (rows.length) next.timeline = { rows };
  } else if (template === "stat") {
    const m = /\b(\d+(?:[.,]\d+)?\s*(?:×|x|%|k|K|M)?)\b/.exec(raw);
    next.stat = {
      hero: m ? m[1].replace(/x$/i, "×").replace(/\s+/g, "") : doc.stat.hero,
      heroCaption: clip(points[0] ?? doc.stat.heroCaption, 60),
      points: points.slice(1, 4),
    };
  } else if (template === "quote") {
    next.quote = { ...doc.quote, quote: clip(raw.replace(/\s+/g, " "), 220) };
  } else if (template === "ranked") {
    const rows = points.slice(0, 6).map((p) => {
      const [t, sub] = p.split(/\s+[:–—-]\s+/);
      return { title: clip(t, 48), subtitle: sub ? clip(sub, 80) : "" };
    });
    if (rows.length) next.ranked = { rows };
  }
  next.feedText = raw.length > 280 ? raw.slice(0, 277) + "…" : raw;
  return next;
}

export function formatValue(v: number): string {
  if (!Number.isFinite(v)) return "0";
  return Number.isInteger(v) ? v.toLocaleString("en-US") : String(Math.round(v * 10) / 10);
}

/** Bars in display order (sorted descending when autoSort is on). */
export function orderedBars(bars: VisualDoc["bars"]): BarRow[] {
  const rows = [...bars.rows];
  if (bars.autoSort) rows.sort((a, b) => b.value - a.value);
  return rows;
}

export const STORAGE_KEY = "perch:visuals-studio:v2";

/** Merge persisted JSON onto defaults so older/partial saves never crash the studio. */
export function reviveDoc(raw: unknown, handle = "@JSDevlife"): VisualDoc {
  const base = defaultDoc(handle);
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<VisualDoc>;
  const doc: VisualDoc = { ...base, ...r };
  doc.contrast = { left: { ...base.contrast.left, ...(r.contrast?.left ?? {}) }, right: { ...base.contrast.right, ...(r.contrast?.right ?? {}) } };
  doc.bars = { ...base.bars, ...(r.bars ?? {}), rows: Array.isArray(r.bars?.rows) ? r.bars!.rows : base.bars.rows };
  doc.timeline = { rows: Array.isArray(r.timeline?.rows) ? r.timeline!.rows : base.timeline.rows };
  doc.stat = { ...base.stat, ...(r.stat ?? {}), points: Array.isArray(r.stat?.points) ? r.stat!.points : base.stat.points };
  doc.quote = { ...base.quote, ...(r.quote ?? {}) };
  doc.ranked = { rows: Array.isArray(r.ranked?.rows) ? r.ranked!.rows : base.ranked.rows };
  if (!TEMPLATES.some((t) => t.id === doc.template)) doc.template = base.template;
  if (!ASPECTS.some((a) => a.id === doc.aspect)) doc.aspect = base.aspect;
  if (!PRESETS.some((p) => p.id === doc.preset)) doc.preset = base.preset;
  if (!FONT_PAIRS.some((f) => f.id === doc.fontPair)) doc.fontPair = base.fontPair;
  if (!["none", "dots", "grid", "glow"].includes(doc.texture)) doc.texture = base.texture;
  return doc;
}

/** Another tab leaves a post here, and Visuals reads it once when it opens. */
export const VISUAL_SEED_KEY = "perch:visuals-seed";

export interface VisualSeed {
  post_id: number;
  body: string;
  pillar: string;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  bookmarks: number | null;
  /** Views divided by the median. */
  multiple: number | null;
}

function compact(n: number): string {
  const short = (v: number) => String(v >= 100 ? Math.round(v) : Math.round(v * 10) / 10);
  // 999,950 and up would round to "1000K".
  return n >= 999_500 ? short(n / 1e6) + "M" : n >= 10_000 ? short(n / 1000) + "K" : n.toLocaleString("en-US");
}

/** Fills the card from a published post: its first line as the title and its numbers as the big stat. Colors, size and footer stay. */
export function docFromPost(seed: VisualSeed, doc: VisualDoc): VisualDoc {
  const raw = seed.body.trim();
  const lines = cleanLines(raw);
  const counts: [string, string, number | null][] = [["like", "likes", seed.likes], ["reply", "replies", seed.replies], ["repost", "reposts", seed.reposts], ["bookmark", "bookmarks", seed.bookmarks]];
  const points = counts.flatMap(([one, many, n]) => (n ? [compact(n) + " " + (n === 1 ? one : many)] : []));
  return {
    ...doc,
    template: seed.views ? "stat" : "quote",
    eyebrow: seed.pillar,
    title: clip(lines[0] ?? "Untitled post", TITLE_MAX),
    stat: {
      hero: seed.views ? compact(seed.views) : doc.stat.hero,
      heroCaption: "views on one post" + (seed.multiple !== null && seed.multiple >= 1.5 ? ", " + seed.multiple.toFixed(1) + "× my median" : ""),
      points,
    },
    quote: { ...doc.quote, quote: clip(raw.replace(/\s+/g, " "), 220), tag: seed.pillar },
    feedText: raw.length > 280 ? raw.slice(0, 277) + "…" : raw,
  };
}

/** Short text summary stored with a draft saved from the studio. */
export function draftBodyFor(doc: VisualDoc): string {
  if (doc.feedText.trim() && doc.feedPreview) return doc.feedText.trim();
  return doc.title.trim() || "Visual card";
}
