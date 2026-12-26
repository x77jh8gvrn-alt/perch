import type { VoiceKind, VoiceSample } from "./types";
import type { VoiceContext } from "./writer";
import { listRows, upsertRow } from "./storage";

export const VOICE_KINDS: { id: VoiceKind; label: string; hint: string; placeholder: string; add: string; empty: string }[] = [
  {
    id: "own_voice",
    label: "Your voice",
    hint: "Your own top posts. They set the tone, worldview and phrasing of everything the AI writes for you.",
    placeholder: "Paste one of your top posts…",
    add: "Add voice sample",
    empty: "No voice samples yet.",
  },
  {
    id: "style_inspiration",
    label: "Style inspirations",
    hint: "Posts by others that you admire. The AI borrows only their structure, hook rhythm and pacing, never their opinions.",
    placeholder: "Paste a post whose structure you like…",
    add: "Add inspiration",
    empty: "No style inspirations yet. Add one here, or turn on Save style to AI Voice when you add a post in 01 Scout.",
  },
];

export function voiceKind(s: Pick<VoiceSample, "kind">): VoiceKind {
  return s.kind === "style_inspiration" ? "style_inspiration" : "own_voice";
}

export function samplesOf(rows: VoiceSample[], kind: VoiceKind): VoiceSample[] {
  return rows.filter((s) => voiceKind(s) === kind);
}

/** Both buckets for the prompt, top posts first. */
export function voiceContext(rows: VoiceSample[], handle?: string): VoiceContext {
  const texts = (kind: VoiceKind) => {
    const own = samplesOf(rows, kind);
    return [...own.filter((s) => s.is_top_post), ...own.filter((s) => !s.is_top_post)].map((s) => s.body);
  };
  return { handle, samples: texts("own_voice"), inspirations: texts("style_inspiration") };
}

/** Saves someone else's post as a style reference. Returns false when that text is already there. */
export async function saveStyleInspiration(body: string): Promise<boolean> {
  const text = body.trim();
  if (!text) return false;
  const rows = samplesOf(await listRows<VoiceSample>("voice_samples"), "style_inspiration");
  if (rows.some((s) => s.body.trim() === text)) return false;
  await upsertRow<VoiceSample>("voice_samples", { profile_id: 1, body: text, is_top_post: 0, kind: "style_inspiration" });
  return true;
}
