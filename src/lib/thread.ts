/**
 * Thread helpers. Maxim's rule: standalone posts beat threads for reach, so this
 * flattens a numbered thread into one standalone post.
 */

const MARKER = /^\s*(?:\(?\d{1,2}\s*\/\s*(?:\d{1,2})?\)?[.):]?|\d{1,2}[.)]|🧵)\s*/u;

/** Splits thread text into posts: blank-line separated blocks, or lines starting with 1/, 2/, 1. markers. */
export function splitThread(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length > 1) return blocks;
  const lines = normalized.split("\n");
  const markerLines = lines.filter((l) => /^\s*(?:\(?\d{1,2}\s*\/|\d{1,2}[.)]\s)/.test(l)).length;
  if (markerLines >= 2) {
    const parts: string[] = [];
    for (const line of lines) {
      if (/^\s*(?:\(?\d{1,2}\s*\/|\d{1,2}[.)]\s)/.test(line) || parts.length === 0) parts.push(line.trim());
      else parts[parts.length - 1] += "\n" + line.trim();
    }
    return parts.filter(Boolean);
  }
  return [normalized];
}

function stripMarker(part: string): string {
  return part.replace(MARKER, "").replace(/\s*🧵\s*$/u, "").trim();
}

export interface FlattenResult {
  text: string;
  parts: number;
}

/**
 * Flattens a thread into a standalone post: removes 1/, 2/7, 🧵 markers and
 * joins the parts with blank lines, keeping the first post as the hook.
 */
export function flattenThread(text: string): FlattenResult {
  const parts = splitThread(text).map(stripMarker).filter(Boolean);
  return { text: parts.join("\n\n"), parts: parts.length };
}

/** Numbered thread markers (1/, 2/, 🧵). Blank-line paragraphs alone are normal standalone rhythm. */
export function numberedThread(text: string): boolean {
  const markers = text.split("\n").filter((l) => /^\s*(?:\(?\d{1,2}\s*\/|\d{1,2}[.)]\s)/.test(l)).length;
  return markers >= 2 || /🧵/u.test(text);
}

export function looksLikeThread(text: string): boolean {
  return splitThread(text).length > 1 || /🧵/u.test(text) || /^\s*\(?1\s*\//.test(text);
}
