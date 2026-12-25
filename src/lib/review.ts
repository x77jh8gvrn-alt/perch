import type { BatchReview, PublishedPost, Verdict } from "./types";

export function buildReviewMarkdown(
  week: string,
  posts: PublishedPost[],
  reviews: BatchReview[],
  median: number,
): string {
  const byPost = new Map<number, BatchReview>();
  reviews.filter((r) => r.week_start === week).forEach((r) => {
    if (r.post_id !== null) byPost.set(r.post_id, r);
  });
  const groups: Record<Verdict, string[]> = { repeat: [], fix: [], stop: [] };
  // General notes for the week come first, from the app or from perch-cli review.
  let focus = "";
  for (const r of reviews) {
    if (r.week_start !== week || r.post_id !== null || !r.note?.trim()) continue;
    const text = r.note.trim().replace(/\s+/g, " ");
    if (r.verdict === "focus") focus = text;
    else groups[r.verdict].push("- " + text);
  }
  const untagged: string[] = [];
  for (const p of posts) {
    const preview = (p.body || "(no text)").replace(/\s+/g, " ").slice(0, 120);
    const line = "- " + preview + " (" + (p.views ?? 0).toLocaleString() + " views)";
    const r = byPost.get(p.id);
    if (r && r.verdict !== "focus") groups[r.verdict].push(r.note ? line + " — " + r.note : line);
    else untagged.push(line);
  }
  const section = (title: string, lines: string[]) => "## " + title + "\n\n" + (lines.length ? lines.join("\n") : "- None") + "\n";
  return [
    "# Sunday Batch Review — week of " + week,
    "",
    "Median views: " + median.toLocaleString() + " · Posts reviewed: " + posts.length,
    "",
    section("Repeat", groups.repeat),
    section("Fix", groups.fix),
    section("Stop", groups.stop),
    focus ? "## Focus for next week\n\n" + focus + "\n" : "",
    untagged.length ? section("Not tagged", untagged) : "",
  ].join("\n");
}
