import { useMemo, useRef, useState } from "react";
import { Download, Plus, Trash2, Wand2 } from "lucide-react";
import { Card, Empty, Notice, fmtDate, fmtNum } from "../components/ui";
import { useRows } from "../lib/hooks";
import { downloadText, upsertRow } from "../lib/storage";
import { detectV2Candidates, followerChange, followerSeries, medianViews, parseAnalyticsCsv, weekStart } from "../lib/analytics";
import { localDay } from "../lib/spacing";
import { buildReviewMarkdown } from "../lib/review";
import type { BatchReview, DailyMetric, Draft, PublishedPost, Verdict } from "../lib/types";

export function Measure({ onOpenStudio }: { onOpenStudio: () => void }) {
  const posts = useRows<PublishedPost>("published_posts");
  const daily = useRows<DailyMetric>("daily_metrics");
  const reviews = useRows<BatchReview>("batch_reviews");
  const fileRef = useRef<HTMLInputElement>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);

  const [day, setDay] = useState(localDay());
  const [followers, setFollowers] = useState("");
  const [postBody, setPostBody] = useState("");
  const [postDate, setPostDate] = useState("");
  const [postViews, setPostViews] = useState("");
  const [postLikes, setPostLikes] = useState("");

  const median = useMemo(() => medianViews(posts.rows), [posts.rows]);
  const v2 = useMemo(() => detectV2Candidates(posts.rows), [posts.rows]);
  const series = useMemo(() => followerSeries(daily.rows), [daily.rows]);

  const saveFollowers = async () => {
    const n = Number(followers);
    if (!followers || !Number.isFinite(n)) return;
    const existing = daily.rows.find((d) => d.day === day);
    if (existing) await daily.save({ id: existing.id, followers: n });
    else await daily.save({ profile_id: 1, day, followers: n, replies_sent: 0, originals_posted: 0 });
    setFollowers("");
  };

  const addPost = async () => {
    if (!postBody.trim() && !postViews) return;
    await posts.save({
      body: postBody.trim(),
      published_at: postDate ? new Date(postDate).toISOString() : new Date().toISOString(),
      views: postViews ? Number(postViews) : null,
      likes: postLikes ? Number(postLikes) : null,
      is_v2_candidate: 0,
    });
    setPostBody("");
    setPostViews("");
    setPostLikes("");
    setPostDate("");
  };

  const importCsv = async (file: File) => {
    const text = await file.text();
    const { posts: imported, skipped } = parseAnalyticsCsv(text);
    let added = 0;
    let updated = 0;
    for (const p of imported) {
      const existing = posts.rows.find(
        (x) => (p.x_post_id && x.x_post_id === p.x_post_id) || (!p.x_post_id && x.body === p.body && x.published_at === p.published_at),
      );
      if (existing) {
        await posts.save({ id: existing.id, views: p.views, likes: p.likes, replies: p.replies, reposts: p.reposts, bookmarks: p.bookmarks });
        updated++;
      } else {
        await posts.save({ ...p, is_v2_candidate: 0 });
        added++;
      }
    }
    setImportMsg("Imported " + added + " new posts, updated " + updated + (skipped ? ", skipped " + skipped + " rows without a date" : "") + ".");
  };

  const createV2 = async (p: PublishedPost) => {
    const nowIso = new Date().toISOString();
    const d = await upsertRow<Draft>("drafts", { body: p.body, angle: "v2", status: "draft", created_at: nowIso, updated_at: nowIso });
    await posts.save({ id: p.id, is_v2_candidate: 1 });
    sessionStorage.setItem("perch:studio-draft-id", String(d.id));
    onOpenStudio();
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card title="Follower growth">
          <FollowerChart points={series} />
        </Card>
        <div className="space-y-4">
          <Card title="Snapshot">
            <dl className="grid grid-cols-2 gap-3 text-[13px]">
              <div><dt className="muted">Followers</dt><dd className="text-2xl font-semibold tabular-nums">{fmtNum(series.at(-1)?.followers)}</dd></div>
              <div><dt className="muted">Change logged</dt><dd className="text-2xl font-semibold tabular-nums">{followerChange(series) > 0 ? "+" : ""}{followerChange(series)}</dd></div>
              <div><dt className="muted">Median views</dt><dd className="text-2xl font-semibold tabular-nums">{fmtNum(median)}</dd></div>
              <div><dt className="muted">Posts logged</dt><dd className="text-2xl font-semibold tabular-nums">{posts.rows.length}</dd></div>
            </dl>
          </Card>
          <Card title="Log followers">
            <div className="flex flex-wrap gap-2">
              <input className="input w-40" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
              <input className="input w-28" type="number" placeholder="Followers" value={followers} onChange={(e) => setFollowers(e.target.value)} />
              <button className="btn btn-primary" onClick={() => void saveFollowers()}><Plus size={14} /> Save</button>
            </div>
          </Card>
        </div>
      </div>

      <Card
        title="5x-Median V2 Rule"
        actions={<span className="muted text-[12px]">Threshold: {fmtNum(median * 5)} views (5 × median)</span>}
      >
        {v2.length === 0 ? (
          <Empty>No post has reached 5x your median views yet.</Empty>
        ) : (
          <ul className="space-y-2">
            {v2.map(({ post, multiple }) => (
              <li key={post.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3" style={{ borderColor: "var(--accent)" }}>
                <div className="min-w-0 flex-1">
                  <span className="chip chip-active">{multiple.toFixed(1)}x median</span>
                  <p className="mt-1 whitespace-pre-wrap text-[13px]">{post.body || "(no text)"}</p>
                </div>
                <button className="btn btn-primary" onClick={() => void createV2(post)}>
                  <Wand2 size={14} /> Create Same-Day V2
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title="Post performance log"
        actions={
          <>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = ""; }} />
            <button className="btn" onClick={() => fileRef.current?.click()}>Import X analytics CSV</button>
          </>
        }
      >
        {importMsg && <div className="mb-3"><Notice tone="ok">{importMsg}</Notice></div>}
        <div className="mb-3 grid gap-2 md:grid-cols-[minmax(0,1fr)_200px_110px_110px_auto]">
          <input className="input" placeholder="Post text" value={postBody} onChange={(e) => setPostBody(e.target.value)} />
          <input className="input" type="datetime-local" value={postDate} onChange={(e) => setPostDate(e.target.value)} />
          <input className="input" type="number" placeholder="Views" value={postViews} onChange={(e) => setPostViews(e.target.value)} />
          <input className="input" type="number" placeholder="Likes" value={postLikes} onChange={(e) => setPostLikes(e.target.value)} />
          <button className="btn btn-primary" onClick={() => void addPost()}><Plus size={14} /> Add</button>
        </div>
        {posts.rows.length === 0 ? (
          <Empty>No posts logged yet. Mark drafts published in Rhythm, add posts manually, or import a CSV.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="muted">
                <tr>
                  <th className="py-1 pr-3 font-medium">Published</th>
                  <th className="py-1 pr-3 font-medium">Post</th>
                  <th className="py-1 pr-3 text-right font-medium">Views</th>
                  <th className="py-1 pr-3 text-right font-medium">Likes</th>
                  <th className="py-1 pr-3 text-right font-medium">Replies</th>
                  <th className="py-1 pr-3 text-right font-medium">× median</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {posts.rows.slice().sort((a, b) => b.published_at.localeCompare(a.published_at)).map((p) => (
                  <tr key={p.id} className="border-t align-top" style={{ borderColor: "var(--border)" }}>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(p.published_at)}</td>
                    <td className="py-2 pr-3">
                      <input className="input" defaultValue={p.body} onBlur={(e) => e.target.value !== p.body && void posts.save({ id: p.id, body: e.target.value })} />
                    </td>
                    <td className="py-2 pr-3 text-right">
                      <input className="input w-24 text-right" type="number" defaultValue={p.views ?? ""} onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== p.views) void posts.save({ id: p.id, views: v }); }} />
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(p.likes)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(p.replies)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{median > 0 && p.views !== null ? (p.views / median).toFixed(1) + "x" : "—"}</td>
                    <td className="py-2 text-right">
                      <button className="btn btn-danger" aria-label="Delete post" onClick={() => void posts.remove(p.id)}><Trash2 size={14} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <SundayReview posts={posts.rows} reviews={reviews} median={median} />
    </div>
  );
}

function FollowerChart({ points }: { points: { day: string; followers: number }[] }) {
  if (points.length === 0) return <Empty>Log follower counts to see your growth curve.</Empty>;
  const W = 640;
  const H = 220;
  const pad = 36;
  const xs = points.map((_, i) => pad + (points.length === 1 ? (W - 2 * pad) / 2 : (i * (W - 2 * pad)) / (points.length - 1)));
  const min = Math.min(...points.map((p) => p.followers));
  const max = Math.max(...points.map((p) => p.followers));
  const span = Math.max(1, max - min);
  const ys = points.map((p) => H - pad - ((p.followers - min) / span) * (H - 2 * pad));
  const path = xs.map((x, i) => (i ? "L" : "M") + x.toFixed(1) + " " + ys[i].toFixed(1)).join(" ");
  return (
    <svg viewBox={"0 0 " + W + " " + H} className="w-full" role="img" aria-label="Follower growth curve">
      <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke="var(--border)" />
      <text x={4} y={pad} fontSize={11} fill="var(--muted)">{max.toLocaleString()}</text>
      <text x={4} y={H - pad} fontSize={11} fill="var(--muted)">{min.toLocaleString()}</text>
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2.5} />
      {xs.map((x, i) => (
        <g key={points[i].day}>
          <circle cx={x} cy={ys[i]} r={4} fill="var(--accent)" />
          {(points.length <= 10 || i === 0 || i === points.length - 1) && (
            <text x={x} y={H - pad + 16} fontSize={10} textAnchor="middle" fill="var(--muted)">{points[i].day.slice(5)}</text>
          )}
        </g>
      ))}
    </svg>
  );
}

function SundayReview({ posts, reviews, median }: { posts: PublishedPost[]; reviews: ReturnType<typeof useRows<BatchReview>>; median: number }) {
  const week = weekStart();
  const weekPosts = useMemo(() => {
    const start = new Date(week + "T00:00:00").getTime();
    return posts.filter((p) => new Date(p.published_at).getTime() >= start).sort((a, b) => b.published_at.localeCompare(a.published_at));
  }, [posts, week]);
  const verdictOf = (id: number) => reviews.rows.find((r) => r.week_start === week && r.post_id === id);

  const tag = async (postId: number, verdict: Verdict) => {
    const existing = verdictOf(postId);
    await reviews.save({ ...(existing ? { id: existing.id } : {}), profile_id: 1, week_start: week, post_id: postId, verdict, note: existing?.note ?? null, created_at: new Date().toISOString() });
  };
  const note = async (postId: number, text: string) => {
    const existing = verdictOf(postId);
    if (!existing) return;
    await reviews.save({ id: existing.id, note: text });
  };

  const exportMd = () => downloadText("perch-review-" + week + ".md", buildReviewMarkdown(week, weekPosts, reviews.rows, median), "text/markdown");

  return (
    <Card
      title={"Sunday Batch Review · week of " + week}
      actions={<button className="btn" onClick={exportMd}><Download size={14} /> Export Markdown</button>}
    >
      {weekPosts.length === 0 ? (
        <Empty>No posts logged this week yet.</Empty>
      ) : (
        <ul className="space-y-2">
          {weekPosts.map((p) => {
            const r = verdictOf(p.id);
            return (
              <li key={p.id} className="rounded-lg border p-3" style={{ borderColor: "var(--border)" }}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 whitespace-pre-wrap text-[13px]">{p.body || "(no text)"} <span className="muted">· {fmtNum(p.views)} views</span></p>
                  <div className="flex gap-1">
                    {(["repeat", "fix", "stop"] as Verdict[]).map((v) => (
                      <button key={v} className={"chip " + (r?.verdict === v ? "chip-active" : "")} onClick={() => void tag(p.id, v)}>
                        {v[0].toUpperCase() + v.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                {r && <input className="input mt-2" placeholder="Note (optional)" defaultValue={r.note ?? ""} onBlur={(e) => void note(p.id, e.target.value)} />}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
