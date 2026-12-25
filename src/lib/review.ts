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
  const untagged: string[] = [];
  for (const p of posts) {
    const preview = (p.body || "(no text)").replace(/\s+/g, " ").slice(0, 120);
    const line = "- " + preview + " (" + (p.views ?? 0).toLocaleString() + " views)";
    const r = byPost.get(p.id);
    if (r) groups[r.verdict].push(r.note ? line + " — " + r.note : line);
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
    untagged.length ? section("Not tagged", untagged) : "",
  ].join("\n");
}
