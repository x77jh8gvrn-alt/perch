import { useMemo, useState } from "react";
import { ListOrdered, Pencil, Save } from "lucide-react";
import { Empty, fmtDate, fmtNum } from "../components/ui";
import { POST_FORMATS, findParent } from "../lib/postMeta";
import { engagement, inRange, quoteLine, type Range, type V2Link } from "../lib/measureView";
import { toLocalInput } from "../lib/studioView";
import type { Pillar } from "../lib/plans";
import type { PostFormat, PublishedPost } from "../lib/types";
import { ConfirmDelete, Dialog } from "./RhythmDialogs";
import { RepurposeMenu, SectionHead, V2Badge, type RepurposeAction } from "./MeasureParts";

type Save = (row: Partial<PublishedPost>) => Promise<unknown>;

const PAGE = 15;
const METRICS = ["views", "likes", "replies", "reposts", "bookmarks"] as const;

export function PillarOptions({ pillars, value }: { pillars: Pillar[]; value: string }) {
  return (
    <>
      <option value="">No pillar</option>
      {[...new Set([...pillars.map((p) => p.name), value])].filter(Boolean).map((p) => <option key={p} value={p}>{p}</option>)}
    </>
  );
}

function FormatOptions() {
  return (
    <>
      <option value="">Not set</option>
      {POST_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
    </>
  );
}

export function PostLog({ posts, range, rangeLabel, pillars, median, links, save, remove, onEdit, onRepurpose }: {
  posts: PublishedPost[];
  range: Range;
  rangeLabel: string;
  pillars: Pillar[];
  median: number;
  links: Map<number, V2Link<PublishedPost>>;
  save: Save;
  remove: (id: number) => Promise<void>;
  onEdit: (p: PublishedPost) => void;
  onRepurpose: (p: PublishedPost, a: RepurposeAction) => void;
}) {
  const [every, setEvery] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const rows = useMemo(() => (every ? posts : inRange(posts, range)).slice().sort((a, b) => b.published_at.localeCompare(a.published_at)), [posts, range, every]);
  return (
    <section className="panel ms-section" aria-label="Post log">
      <SectionHead icon={<ListOrdered size={14} />} title="Post log" note={rows.length + (every ? " posts in total" : " of " + posts.length + " posts, " + rangeLabel)}>
        <button className="studio-mini-btn" aria-pressed={every} onClick={() => setEvery(!every)}>{every ? "Only this range" : "Show all posts"}</button>
      </SectionHead>
      {rows.length === 0 ? (
        <Empty>{posts.length ? "No posts in this range." : "No posts logged yet. Mark a draft published in Rhythm, sync with Grok, import a CSV, or log one by hand."}</Empty>
      ) : (
        <div className="ms-table-wrap">
          <table className="ms-table">
            <thead>
              <tr><th>Published</th><th>Post</th><th>Pillar</th><th>Format</th><th className="ms-r">Views</th><th className="ms-r">Eng.</th><th className="ms-r">× median</th><th /></tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((p) => {
                const rate = engagement([p]).rate;
                return (
                  <tr key={p.id}>
                    <td className="ms-date">{fmtDate(p.published_at)}</td>
                    <td className="ms-body">
                      <button className="ms-text" onClick={() => onEdit(p)} title="Edit this post">{quoteLine(p.body, 110)}</button>
                      <V2Badge link={links.get(p.id)} />
                    </td>
                    <td><select className="input" value={p.pillar ?? ""} aria-label="Pillar" onChange={(e) => void save({ id: p.id, pillar: e.target.value })}><PillarOptions pillars={pillars} value={p.pillar ?? ""} /></select></td>
                    <td><select className="input ms-format" value={p.format ?? ""} aria-label="Format" onChange={(e) => void save({ id: p.id, format: e.target.value as PostFormat | "" })}><FormatOptions /></select></td>
                    <td className="ms-r">
                      <input key={p.views} className="input ms-views" type="number" min={0} aria-label="Views" defaultValue={p.views ?? ""} onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== p.views) void save({ id: p.id, views: v }); }} />
                    </td>
                    <td className="ms-r">{rate === null ? "—" : (rate * 100).toFixed(1) + "%"}</td>
                    <td className="ms-r">{median > 0 && p.views !== null ? (p.views / median).toFixed(1) + "×" : "—"}</td>
                    <td>
                      <span className="ms-row-actions">
                        <RepurposeMenu onPick={(a) => onRepurpose(p, a)} />
                        <button className="icon-btn" onClick={() => onEdit(p)} aria-label="Edit post" title="Edit post"><Pencil size={13} /></button>
                        <ConfirmDelete label="Delete post from the log" onDelete={() => void remove(p.id)} />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > limit && <button className="btn ms-more" onClick={() => setLimit(limit + 50)}>Show more ({fmtNum(rows.length - limit)})</button>}
    </section>
  );
}

/** Adds a post, or edits every field of a logged one. */
export function PostDialog({ post, posts, pillars, save, onClose }: { post: PublishedPost | null; posts: PublishedPost[]; pillars: Pillar[]; save: Save; onClose: () => void }) {
  const [body, setBody] = useState(post?.body ?? "");
  const [at, setAt] = useState(() => toLocalInput(post?.published_at ?? new Date().toISOString()));
  const [pillar, setPillar] = useState(post?.pillar ?? "");
  const [format, setFormat] = useState<PostFormat | "">(post ? post.format ?? "" : "text");
  const [parent, setParent] = useState(() => String(findParent(post?.parent_post_id, posts)?.id ?? ""));
  const [nums, setNums] = useState<Record<string, string>>(() => Object.fromEntries(METRICS.map((m) => [m, post?.[m]?.toString() ?? ""])));
  const [error, setError] = useState<string | null>(null);
  const others = posts.filter((p) => p.id !== post?.id).sort((a, b) => (b.views ?? 0) - (a.views ?? 0));

  const submit = async () => {
    if (!body.trim() && !nums.views) return setError("Add the post text or its views.");
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return setError("Pick when it was published.");
    try {
      await save({
        ...(post ? { id: post.id } : { is_v2_candidate: 0 }),
        body: body.trim(),
        // The field has no seconds, so an unchanged time keeps the stored one.
        ...(post && toLocalInput(post.published_at) === at ? {} : { published_at: date.toISOString() }),
        pillar,
        format,
        parent_post_id: parent || null,
        ...Object.fromEntries(METRICS.map((m) => [m, nums[m] === "" ? null : Math.max(0, Math.round(Number(nums[m])))])),
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog title={post ? "Edit post" : "Log a post"} onClose={onClose} wide>
      <form className="ms-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label><span className="label">Post text</span><textarea className="input" rows={4} value={body} onChange={(e) => setBody(e.target.value)} autoFocus /></label>
        <div className="ms-form-row">
          <label><span className="label">Published</span><input className="input" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
          <label><span className="label">Pillar</span><select className="input" value={pillar} onChange={(e) => setPillar(e.target.value)}><PillarOptions pillars={pillars} value={pillar} /></select></label>
          <label><span className="label">Format</span><select className="input" value={format} onChange={(e) => setFormat(e.target.value as PostFormat | "")}><FormatOptions /></select></label>
        </div>
        <div className="ms-form-metrics">
          {METRICS.map((m) => (
            <label key={m}><span className="label">{m[0].toUpperCase() + m.slice(1)}</span><input className="input" type="number" min={0} value={nums[m]} onChange={(e) => setNums({ ...nums, [m]: e.target.value })} /></label>
          ))}
        </div>
        <label>
          <span className="label">V2 of</span>
          <select className="input" value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">Not a V2</option>
            {others.map((p) => <option key={p.id} value={p.id}>{quoteLine(p.body, 70)} ({fmtNum(p.views)} views)</option>)}
          </select>
        </label>
        {error && <p className="ms-error" role="alert">{error}</p>}
        <div className="rh-dialog-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary"><Save size={14} /> {post ? "Save changes" : "Log post"}</button>
        </div>
      </form>
    </Dialog>
  );
}
