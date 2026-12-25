/**
 * Client-side mirrors of the Rust parsers for xAI Responses API payloads
 * (output[].content[] parts of type "output_text"), used for tests and previews.
 */
export function extractResponsesOutputText(resp: unknown): string {
  const r = resp as { output_text?: unknown; output?: unknown };
  if (typeof r?.output_text === "string" && r.output_text.trim()) return r.output_text;
  let out = "";
  if (Array.isArray(r?.output)) {
    for (const item of r.output as { type?: string; content?: { type?: string; text?: string }[] }[]) {
      if (item?.type !== "message" || !Array.isArray(item.content)) continue;
      for (const part of item.content) if (part?.type === "output_text" && typeof part.text === "string") out += part.text;
    }
  }
  if (!out.trim()) throw new Error("xAI response contained no output text");
  return out;
}

export function extractJsonFromModelText(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    /* fall through */
  }
  const start = t.indexOf("{");
  if (start === -1) throw new Error("Grok did not return JSON");
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return JSON.parse(t.slice(start, i + 1));
    }
  }
  throw new Error("Grok returned incomplete JSON");
}
