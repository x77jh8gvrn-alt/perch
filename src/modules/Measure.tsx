import { useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarClock, Eye, Info, Lightbulb, MessagesSquare, PenLine, Plus, Sparkles, Target, TrendingUp, Trophy, Upload, Users, Wand2 } from "lucide-react";
import { Empty, Notice, errorMessage, fmtDate, fmtNum } from "../components/ui";
import { PillarTag } from "../components/PillarChips";
import { useIdeas, useLocalSetting, useNow, usePostingSlots, useRows } from "../lib/hooks";
import { grokRefreshMetrics, upsertIdea } from "../lib/storage";
import { V2_MULTIPLIER, followerSeries, medianViews, parseAnalyticsCsv } from "../lib/analytics";
import { localDay } from "../lib/spacing";
import { activePlan, planPillars, targetCurve } from "../lib/plans";
import { formatLabel, matchPost, resolvePosts, type IncomingPost } from "../lib/postMeta";
import { draftV2, openV2, rewriteSeed, splitSeed } from "../lib/repurpose";
import { ideaFromPost, type IdeaInput } from "../lib/ideas";
import { RANGES, computeKpis, inRange, rangeFor, takeaways, topPosts, v2Links, type Kpis, type Range, type RangeId, type Takeaway } from "../lib/measureView";
import type { StudioSeed } from "../lib/studioSeed";
import type { VisualSeed } from "../lib/visualsModel";
import type { BatchReview, DailyMetric, Draft, GrowthPlan, Profile, PublishedPost } from "../lib/types";
import type { SlotSeed } from "./RhythmDialogs";
import { RepurposeMenu, SectionHead, V2Badge, type RepurposeAction } from "./MeasureParts";
import { BestTimes, Breakdowns } from "./MeasureInsights";
import { PostDialog, PostLog } from "./MeasureLog";
import { SundayReview } from "./MeasureReview";
import { AccountMemory } from "./MeasureMemory";

interface Props {
  onOpenDraft: (id: number) => void;
  onOpenStudio: (seed: StudioSeed) => void;
  onOpenVisuals: (seed: VisualSeed) => void;
  onOpenIdeas: () => void;
  onOpenSlots: (seed: SlotSeed) => void;
}

type Metrics = Pick<PublishedPost, "views" | "likes" | "replies" | "reposts" | "bookmarks">;

export function Measure({ onOpenDraft, onOpenStudio, onOpenVisuals, onOpenIdeas, onOpenSlots }: Props) {
  const posts = useRows<PublishedPost>("published_posts");
  const drafts = useRows<Draft>("drafts");
  const daily = useRows<DailyMetric>("daily_metrics");
  const reviews = useRows<BatchReview>("batch_reviews");
  const plans = useRows<GrowthPlan>("growth_plans");
  const profiles = useRows<Profile>("profiles");
  const slots = usePostingSlots();
  const { ideas } = useIdeas();
  const now = useNow(60_000);
  const plan = activePlan(plans.rows) ?? null;
  const pillars = useMemo(() => planPillars(plan), [plan]);
  const planStarted = plan !== null && plan.start_date <= localDay(new Date(now));

  const [savedRange, setRange] = useLocalSetting<RangeId>("measureRange", "30d");
  const rangeId: RangeId = savedRange === "plan" && !planStarted ? "30d" : savedRange;
  const range = useMemo(() => rangeFor(rangeId, now, plan?.start_date), [rangeId, now, plan]);
  const rangeLabel = rangeId === "plan" ? "since plan start" : "last " + range.days + " days";

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string; ideas?: boolean } | null>(null);
  const [editing, setEditing] = useState<PublishedPost | "new" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const all = useMemo(() => resolvePosts(posts.rows, drafts.rows), [posts.rows, drafts.rows]);
  const ranged = useMemo(() => inRange(all, range), [all, range]);
  const median = useMemo(() => medianViews(all), [all]);
  const links = useMemo(() => v2Links(all, now), [all, now]);
  const kpis = useMemo(() => computeKpis({ posts: all, daily: daily.rows, plan, range, rangeId, now }), [all, daily.rows, plan, range, rangeId, now]);
  const winners = useMemo(() => topPosts(all, range), [all, range]);
  const findings = useMemo(() => takeaways({ posts: all, drafts: drafts.rows, ideas, slots: slots.rows, plan, now }), [all, drafts.rows, ideas, slots.rows, plan, now]);

  const run = async (work: () => Promise<unknown>) => {
    setMsg(null);
    try {
      await work();
    } catch (e) {
      setMsg({ tone: "bad", text: errorMessage(e) });
    }
  };

  /** Updates the posts already logged and adds the rest. Pillar, format and V2 links are never touched. */
  const mergePosts = async (incoming: (IncomingPost & Metrics)[]) => {
    const taken = new Set<number>();
    let added = 0;
    for (const p of incoming) {
      const metrics: Metrics = { views: p.views, likes: p.likes, replies: p.replies, reposts: p.reposts, bookmarks: p.bookmarks };
      const old = matchPost(posts.rows, p, taken);
      if (old) {
        taken.add(old.id);
        // A number the source left out keeps the one already logged.
        const known = Object.fromEntries(Object.entries(metrics).filter(([, v]) => v !== null && v !== undefined));
        await posts.save({ id: old.id, ...known, ...(p.x_post_id && !old.x_post_id ? { x_post_id: p.x_post_id } : {}) });
      } else {
        await posts.save({ body: p.body, x_post_id: p.x_post_id, published_at: p.published_at ?? new Date().toISOString(), ...metrics, is_v2_candidate: 0 });
        added++;
      }
    }
    return { added, updated: taken.size };
  };

  const saveFollowers = async (day: string, followers: number) => {
    const row = daily.rows.find((d) => d.day === day);
    if (row) await daily.save({ id: row.id, followers });
    else await daily.save({ profile_id: 1, day, followers, replies_sent: 0, originals_posted: 0 });
  };

  const sync = () =>
    run(async () => {
      const handle = plan?.handle || profiles.rows[0]?.handle || "";
      if (!handle) throw new Error("Set your X handle in Studio or create a plan first.");
      setBusy(true);
      try {
        const res = await grokRefreshMetrics(handle);
        const { added, updated } = await mergePosts(
          res.posts.map((p) => {
            const t = p.published_at ? new Date(p.published_at) : null;
            return { ...p, x_post_id: p.url.match(/status\/(\d+)/)?.[1] ?? null, published_at: t && !Number.isNaN(t.getTime()) ? t.toISOString() : null };
          }),
        );
        if (res.followers !== null) await saveFollowers(localDay(), res.followers);
        setMsg({ tone: "ok", text: "Grok synced " + added + " new and " + updated + " existing posts" + (res.followers !== null ? ", followers " + fmtNum(res.followers) : "") + ". Numbers come from Live X Search, so double-check anything that looks off." });
      } finally {
        setBusy(false);
      }
    });

  const importCsv = (file: File) =>
    run(async () => {
      const { posts: imported, skipped } = parseAnalyticsCsv(await file.text());
      if (!imported.length) throw new Error("No posts found in " + file.name + ". Export the content CSV from X Analytics.");
      const { added, updated } = await mergePosts(imported);
      setMsg({ tone: "ok", text: "Imported " + added + " new posts, updated " + updated + (skipped ? ", skipped " + skipped + " rows without a date" : "") + "." });
    });

  const saveIdea = async (idea: IdeaInput) => {
    const known = ideas.some((i) => i.title === idea.title && i.source === idea.source);
    if (!known) await upsertIdea(idea);
    setMsg({ tone: "ok", text: (known ? "Already in the Idea Bank: " : "Saved to the Idea Bank: ") + idea.title, ideas: true });
  };

  const repurpose = (p: PublishedPost, action: RepurposeAction) =>
    run(async () => {
      const multiple = median > 0 && p.views !== null ? p.views / median : null;
      if (action === "v2") onOpenDraft(await draftV2(p));
      else if (action === "rewrite") onOpenStudio(rewriteSeed(p, multiple));
      else if (action === "split") onOpenStudio(splitSeed(p, multiple));
      else if (action === "idea") await saveIdea(ideaFromPost(p));
      else onOpenVisuals({ post_id: p.id, body: p.body, pillar: p.pillar ?? "", views: p.views, likes: p.likes, replies: p.replies, reposts: p.reposts, bookmarks: p.bookmarks, multiple });
    });

  const act = (t: Takeaway) => {
    const a = t.action;
    if (a.type === "v2") return repurpose(a.post, "v2");
    if (a.type === "slots") return onOpenSlots({ weekday: a.weekday, time_hhmm: a.time_hhmm });
    return run(async () => {
      await saveIdea(a.idea);
      onOpenIdeas();
    });
  };

  const loadError = posts.error ?? daily.error ?? reviews.error;

  return (
    <div className="sc-page ms-page">
      <header className="studio-topbar" data-tauri-drag-region>
        <div className="studio-topbar-left">
          <h1 className="studio-topbar-title">
            <span className="muted tabular-nums">05</span> Measure
            <span className="sc-crumb"><span className="sc-slash">/</span> Performance &amp; Learning</span>
          </h1>
          <div className="seg" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button key={r.id} aria-pressed={rangeId === r.id} disabled={r.id === "plan" && !planStarted} title={r.id === "plan" ? (planStarted ? "Since " + plan?.start_date : "Needs a plan that has started") : undefined} className={"seg-btn " + (rangeId === r.id ? "seg-btn-active" : "")} onClick={() => setRange(r.id)}>{r.label}</button>
            ))}
          </div>
        </div>
        <div className="studio-topbar-right">
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = ""; }} />
          <button className="btn" onClick={() => fileRef.current?.click()} title="Import the content CSV from X Analytics"><Upload size={14} /> <span>Import<span className="sc-wide"> CSV</span></span></button>
          <button className="btn" onClick={() => setEditing("new")}><Plus size={14} /> <span>Log<span className="sc-wide"> post</span></span></button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void sync()}><Sparkles size={14} /> {busy ? "Syncing…" : <span>Sync<span className="sc-wide"> with Grok</span></span>}</button>
        </div>
      </header>

      <div className="sc-scroll">
        {loadError && <Notice tone="bad">{loadError}</Notice>}
        {msg && (
          <Notice tone={msg.tone}>
            {msg.text} {msg.ideas && <button className="rh-link" onClick={onOpenIdeas}>Open Idea Bank</button>}
          </Notice>
        )}
        <KpiStrip k={kpis} range={range} rangeId={rangeId} />

        <Takeaways items={findings} hasPosts={all.length > 0} v2Started={(p) => openV2(p, drafts.rows) !== undefined} onAct={(t) => void act(t)} />

        <div className="ms-two">
          <Growth daily={daily.rows} plan={plan} range={range} rangeId={rangeId} now={now} onSave={(day, n) => run(() => saveFollowers(day, n))} />
          <section className="panel ms-section" aria-label="Top posts">
            <SectionHead icon={<Trophy size={14} />} title="Top posts" note={median > 0 ? "V2 line: " + fmtNum(Math.round(median * V2_MULTIPLIER)) + " views (" + V2_MULTIPLIER + "× median)" : rangeLabel} />
            {winners.length === 0 ? (
              <Empty>No posts with views in this range.</Empty>
            ) : (
              <ul className="ms-winners">
                {winners.map(({ post, multiple, v2Candidate }) => (
                  <li key={post.id} className={v2Candidate ? "ms-winner-hot" : ""}>
                    <p className="ms-winner-text">{post.body || "Post without text"}</p>
                    <div className="ms-winner-meta">
                      <strong>{fmtNum(post.views)} views</strong>
                      {multiple !== null && <span className={"sc-badge plan-tone-" + (v2Candidate ? "emerald" : multiple >= 1 ? "cyan" : "slate")}>{multiple.toFixed(1)}× median</span>}
                      <V2Badge link={links.get(post.id)} />
                      {post.pillar && <PillarTag name={post.pillar} pillars={pillars} />}
                      <span className="muted">{post.format ? formatLabel(post.format) + ", " : ""}{fmtDate(post.published_at)}</span>
                    </div>
                    <div className="ms-winner-actions">
                      <button className={"studio-mini-btn " + (v2Candidate ? "ms-go" : "")} onClick={() => void repurpose(post, "v2")}><Wand2 size={12} /> {openV2(post, drafts.rows) ? "Open V2 draft" : "Draft V2"}</button>
                      <RepurposeMenu label="More ways" skip="v2" onPick={(a) => void repurpose(post, a)} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {!posts.loading && <AccountMemory posts={all} median={median} pillars={pillars} plan={plan} handle={plan?.handle || profiles.rows[0]?.handle || ""} now={now} />}

        <Breakdowns posts={ranged} pillars={pillars} rangeLabel={rangeLabel} />
        <BestTimes posts={all} />
        <SundayReview posts={all} reviews={reviews} median={median} links={links} />
        <PostLog posts={all} range={range} rangeLabel={rangeLabel} pillars={pillars} median={median} links={links} save={(row) => run(() => posts.save({ ...row }))} remove={(id) => run(() => posts.remove(id))} onEdit={setEditing} onRepurpose={(p, a) => void repurpose(p, a)} />
      </div>
      {editing && <PostDialog post={editing === "new" ? null : editing} posts={all} pillars={pillars} save={(row) => posts.save({ ...row })} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ---------- KPI strip ----------

const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + fmtNum(Math.abs(n));
const shortDay = (day: string) => new Date(day + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function Delta({ value, text }: { value: number | null; text: string }) {
  if (value === null) return null;
  return <span className={"ms-delta plan-tone-" + (value > 0 ? "emerald" : value < 0 ? "amber" : "slate")}>{text}</span>;
}

function Kpi({ tone, icon, label, info, value, children }: { tone: string; icon: ReactNode; label: string; info?: string; value: ReactNode; children: ReactNode }) {
  return (
    <div className={"plan-kpi plan-tone-" + tone}>
      <div className="plan-kpi-head">
        <span className="plan-kpi-label">
          {label}
          {info && <button type="button" className="ms-info" aria-label={label + ": " + info}><Info size={12} /><span className="ms-tip" role="tooltip">{info}</span></button>}
        </span>
        <span className="plan-kpi-icon">{icon}</span>
      </div>
      <div className="plan-kpi-value">{value}</div>
      <div className="plan-kpi-sub">{children}</div>
    </div>
  );
}

function KpiStrip({ k, range, rangeId }: { k: Kpis; range: Range; rangeId: RangeId }) {
  const before = "vs " + (rangeId === "plan" ? "the " + range.days + " days before" : "prior " + range.days + " days");
  const pct = k.medianDelta === null ? null : Math.round(k.medianDelta * 100);
  const points = k.engagementDelta === null ? null : Math.round(k.engagementDelta * 1000) / 10;
  const behind = k.vsTarget !== null && k.vsTarget < 0;
  return (
    <div className="ms-kpis">
      <Kpi tone="cyan" icon={<Users size={14} />} label="Followers" value={fmtNum(k.followers)}>
        {k.followers === null ? "Log your count below" : k.followerChange === null ? "Log a second count to see the change" : <><Delta value={k.followerChange} text={signed(k.followerChange)} /> since {shortDay(k.followersSince ?? "")}</>}
      </Kpi>
      <Kpi tone={k.vsTarget === null ? "slate" : behind ? "amber" : "emerald"} icon={<Target size={14} />} label="Net change vs target" info="Your followers minus where the plan's straight line from start to target puts you today." value={k.vsTarget === null ? "—" : <span className="ms-tone">{signed(k.vsTarget)}</span>}>
        {k.targetToday === null ? "Needs an active plan and a follower count" : (behind ? "Behind" : k.vsTarget === 0 ? "Exactly on" : "Ahead of") + " today's target of " + fmtNum(k.targetToday)}
      </Kpi>
      <Kpi tone="violet" icon={<Eye size={14} />} label="Median views" value={fmtNum(k.medianViews === null ? null : Math.round(k.medianViews))}>
        {k.medianViews === null ? "No posts with views yet" : pct === null ? "No earlier posts to compare" : <><Delta value={pct} text={signed(pct) + "%"} /> {before}</>}
      </Kpi>
      <Kpi tone={k.postsPlanned !== null && k.posts < k.postsPlanned ? "amber" : "indigo"} icon={<PenLine size={14} />} label="Posts" value={<>{fmtNum(k.posts)}{k.postsPlanned !== null && <span className="plan-kpi-unit"> / {fmtNum(k.postsPlanned)} planned</span>}</>}>
        {k.postsDelta === null ? (k.posts ? "No earlier posts to compare" : "None logged yet") : <><Delta value={k.postsDelta} text={k.postsDelta === 0 ? "Same" : signed(k.postsDelta)} /> {k.postsDelta === 0 ? before.replace("vs", "as") : before}</>}
      </Kpi>
      <Kpi tone="emerald" icon={<MessagesSquare size={14} />} label="Engagement rate" info="Likes, replies, reposts and bookmarks added up, divided by views. Posts without views are left out." value={k.engagement.rate === null ? "—" : (k.engagement.rate * 100).toFixed(1) + "%"}>
        {points === null ? (k.engagement.rate === null ? "Needs views and engagement numbers" : fmtNum(k.engagement.interactions) + " on " + fmtNum(k.engagement.views) + " views") : <><Delta value={points} text={signed(points) + " pts"} /> {before}</>}
      </Kpi>
    </div>
  );
}

// ---------- Takeaways ----------

function Takeaways({ items, hasPosts, v2Started, onAct }: { items: Takeaway[]; hasPosts: boolean; v2Started: (p: PublishedPost) => boolean; onAct: (t: Takeaway) => void }) {
  const label = (t: Takeaway) => (t.action.type === "v2" ? (v2Started(t.action.post) ? "Open V2 draft" : "Draft V2 in Studio") : t.action.type === "idea" ? "Add to Idea Bank" : "Adjust slots in Rhythm");
  const icon = { v2: <Wand2 size={13} />, idea: <Lightbulb size={13} />, slots: <CalendarClock size={13} /> };
  return (
    <section aria-label="Takeaways" className="ms-takeaways-wrap">
      <SectionHead icon={<Lightbulb size={14} />} title="Takeaways" note="From your posts and plan, last 7 to 30 days" />
      {items.length === 0 ? (
        <div className="panel"><Empty>{hasPosts ? "Nothing stands out right now. Keep the numbers up to date and check back after a few more posts." : "Sync, import or log a few posts, and the findings show up here."}</Empty></div>
      ) : (
        <div className="ms-takeaways">
          {items.map((t) => (
            <article key={t.id} className={"panel ms-takeaway plan-tone-" + t.tone}>
              <h3>{t.title}</h3>
              <p>{t.detail}</p>
              <button className="btn" onClick={() => onAct(t)}>{icon[t.action.type]} {label(t)}</button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------- Follower growth ----------

function Growth({ daily, plan, range, rangeId, now, onSave }: { daily: DailyMetric[]; plan: GrowthPlan | null; range: Range; rangeId: RangeId; now: number; onSave: (day: string, followers: number) => Promise<void> }) {
  const [day, setDay] = useState(() => localDay());
  const [count, setCount] = useState("");
  const from = localDay(new Date(range.start));
  const to = rangeId === "plan" ? "9999" : localDay(new Date(now));
  const inside = (p: { day: string }) => p.day >= from && p.day <= to;
  const points = followerSeries(daily).filter(inside);
  const target = plan ? targetCurve(plan).filter(inside) : [];
  return (
    <section className="panel ms-section" aria-label="Follower growth">
      <SectionHead icon={<TrendingUp size={14} />} title="Follower growth">
        <span className="rh-legend">
          <span className="plan-tone-indigo"><span className="sc-dot" /> Actual</span>
          {target.length > 1 && <span className="plan-tone-amber"><span className="ms-dash" /> Plan target</span>}
        </span>
      </SectionHead>
      <FollowerChart points={points} target={target} />
      <form className="ms-followers" onSubmit={(e) => { e.preventDefault(); const n = Number(count); if (count && Number.isFinite(n) && n >= 0) void onSave(day, Math.round(n)).then(() => setCount("")); }}>
        <span className="muted">Log followers</span>
        <input className="input" type="date" aria-label="Day" value={day} onChange={(e) => setDay(e.target.value)} />
        <input className="input" type="number" min={0} aria-label="Followers" placeholder="Followers" value={count} onChange={(e) => setCount(e.target.value)} />
        <button className="btn" disabled={!count || !day}>Save</button>
      </form>
    </section>
  );
}

type Point = { day: string; followers: number };

function FollowerChart({ points, target }: { points: Point[]; target: Point[] }) {
  if (!points.length && target.length < 2) return <Empty>Log follower counts to see your growth curve.</Empty>;
  const [W, H, left, right, top, bottom] = [640, 250, 52, 14, 14, 26];
  const t = (d: string) => new Date(d + "T00:00:00").getTime();
  const every = [...points, ...target];
  const minT = Math.min(...every.map((p) => t(p.day)));
  const maxT = Math.max(...every.map((p) => t(p.day)));
  const lo = Math.min(...every.map((p) => p.followers));
  const hi = Math.max(...every.map((p) => p.followers));
  const pad = Math.max(1, (hi - lo) * 0.06);
  const [min, max] = [Math.max(0, lo - pad), hi + pad];
  const x = (d: string) => (maxT === minT ? (left + W - right) / 2 : left + ((t(d) - minT) / (maxT - minT)) * (W - left - right));
  const y = (f: number) => H - bottom - ((f - min) / (max - min)) * (H - top - bottom);
  const line = (pts: Point[]) => pts.map((p, i) => (i ? "L" : "M") + x(p.day).toFixed(1) + " " + y(p.followers).toFixed(1)).join(" ");
  const ticks = [0, 1, 2, 3].map((i) => min + ((max - min) * i) / 3);
  const label = (n: number) => (max - min > 20_000 ? Math.round(n / 1000) + "K" : fmtNum(Math.round(n)));
  const days = target.length > 1 ? [target[0].day, target[Math.floor(target.length / 2)].day, target[target.length - 1].day] : [...new Set([points[0].day, points[points.length - 1].day])];
  const last = points.at(-1);
  return (
    <svg viewBox={"0 0 " + W + " " + H} className="ms-chart" role="img" aria-label={"Follower growth" + (last ? ", latest " + fmtNum(last.followers) + " on " + shortDay(last.day) : "")}>
      <defs>
        <linearGradient id="ms-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--plan-indigo)" stopOpacity="0.28" />
          <stop offset="1" stopColor="var(--plan-indigo)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={left} x2={W - right} y1={y(v)} y2={y(v)} stroke="var(--border)" />
          <text x={left - 8} y={y(v) + 3.5} fontSize={10.5} textAnchor="end" fill="var(--muted)">{label(v)}</text>
        </g>
      ))}
      {days.map((d, i) => (
        <text key={d} x={x(d)} y={H - 8} fontSize={10.5} textAnchor={days.length === 1 ? "middle" : i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"} fill="var(--muted)">{shortDay(d)}</text>
      ))}
      {points.length > 1 && <path d={line(points) + " L" + x(points[points.length - 1].day).toFixed(1) + " " + (H - bottom) + " L" + x(points[0].day).toFixed(1) + " " + (H - bottom) + " Z"} fill="url(#ms-area)" />}
      {target.length > 1 && <path d={line(target)} fill="none" stroke="var(--plan-amber)" strokeWidth={1.75} strokeDasharray="5 5" />}
      {points.length > 1 && <path d={line(points)} fill="none" stroke="var(--plan-indigo)" strokeWidth={2.5} strokeLinejoin="round" />}
      {points.map((p) => (
        <circle key={p.day} cx={x(p.day)} cy={y(p.followers)} r={p === last ? 4.5 : 3} fill="var(--plan-indigo)">
          <title>{shortDay(p.day) + ": " + fmtNum(p.followers)}</title>
        </circle>
      ))}
    </svg>
  );
}
