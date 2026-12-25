import { useMemo, useState } from "react";
import { Bell, Check, ExternalLink, Eye, Lightbulb, PenLine, Plus, Quote, Radar, RefreshCw, Rss, Search, Sparkles, Trash2, TrendingUp, X, Zap } from "lucide-react";
import { Empty, Notice, errorMessage, fmtNum } from "../components/ui";
import { PillarChips, PillarTag } from "../components/PillarChips";
import { useIdeas, useLocalSetting, useNow, useRows } from "../lib/hooks";
import { fetchFeed, openExternal, upsertIdea, upsertRow, xSearchUrl } from "../lib/storage";
import { activePlan, planPillars, type Pillar } from "../lib/plans";
import { ideaFromFeed, ideaFromScout, savedSourceUrls, type IdeaInput } from "../lib/ideas";
import { normalizeXHandle, parseXPostUrl, xPostTime } from "../lib/channels/xRules";
import { DEFAULT_HOURS, runScout, setScoutAuto, useScoutRun } from "../lib/scoutRunner";
import {
  auditionCountdown,
  fitTone,
  matchPillar,
  queryKeywords,
  radarPosts,
  refreshCountdown,
  velocityAt,
  velocityLabel,
  watchedHandles,
  type RadarPost,
  type RadarSort,
} from "../lib/scoutView";
import type { Draft, FeedItem, GrowthPlan, ScoutItem } from "../lib/types";
import { IdeaBank } from "./IdeaBank";

export type ScoutTab = "radar" | "ideas";

interface Props {
  tab: ScoutTab;
  onTab: (tab: ScoutTab) => void;
  onQuickCapture: () => void;
  /** Opens a saved draft in Studio. Context fills Studio's idea field. */
  onOpenDraft: (id: number, seed?: { context?: string; label?: string }) => void;
}

type Save = (row: Partial<ScoutItem> & Record<string, unknown>) => Promise<ScoutItem>;
type Remove = (id: number) => Promise<void>;

export function Scout({ tab, onTab, onQuickCapture, onOpenDraft }: Props) {
  const plans = useRows<GrowthPlan>("growth_plans");
  const bank = useIdeas();
  const run = useScoutRun();
  const [hours, setHours] = useLocalSetting<number>("scoutHours", DEFAULT_HOURS);
  const pillars = useMemo(() => planPillars(activePlan(plans.rows)), [plans.rows]);
  const openIdeas = bank.ideas.filter((i) => i.status !== "posted").length;

  return (
    <div className="sc-page">
      <header className="studio-topbar" data-tauri-drag-region>
        <div className="studio-topbar-left">
          <h1 className="studio-topbar-title">
            <span className="muted tabular-nums">01</span> Scout
            <span className="sc-crumb"><span className="sc-slash">/</span> Discovery &amp; Idea Bank</span>
          </h1>
          <div className="seg" role="tablist" aria-label="Scout view">
            <button role="tab" aria-selected={tab === "radar"} className={"seg-btn " + (tab === "radar" ? "seg-btn-active" : "")} onClick={() => onTab("radar")}>
              <Radar size={13} /> Radar<span className="sc-wide"> &amp; Discovery</span>
            </button>
            <button role="tab" aria-selected={tab === "ideas"} className={"seg-btn " + (tab === "ideas" ? "seg-btn-active" : "")} onClick={() => onTab("ideas")}>
              <Lightbulb size={13} /> Idea Bank {openIdeas > 0 && <span className="sc-chip-count">{openIdeas}</span>}
            </button>
          </div>
        </div>
        <div className="studio-topbar-right">
          {tab === "radar" && (
            <>
              <select className="input sc-hours" value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Look back">
                <option value={6}>Last 6h</option>
                <option value={24}>Last 24h</option>
                <option value={72}>Last 3 days</option>
              </select>
              <button className="btn btn-primary" disabled={run.busy} onClick={() => void runScout()} title="Searches X with Grok, using your xAI key">
                <Sparkles size={14} /> {run.busy ? "Searching X…" : "Run Live Grok X Scout"}
              </button>
            </>
          )}
          <button className="btn" onClick={onQuickCapture} title="Quick capture (⌥⇧P)" aria-label="Quick capture">
            <Plus size={14} /> <span className="sc-wide">Quick capture</span>
          </button>
        </div>
      </header>
      <div className="sc-scroll">
        {tab === "ideas" ? (
          <IdeaBank bank={bank} pillars={pillars} onOpenDraft={onOpenDraft} />
        ) : (
          <RadarView pillars={pillars} savedUrls={savedSourceUrls(bank.ideas)} onOpenDraft={onOpenDraft} />
        )}
      </div>
    </div>
  );
}

function RadarView({ pillars, savedUrls, onOpenDraft }: { pillars: Pillar[]; savedUrls: Set<string>; onOpenDraft: Props["onOpenDraft"] }) {
  const scout = useRows<ScoutItem>("scout_items");
  const run = useScoutRun();
  const now = useNow(30000);
  const [lane, setLane] = useState("");
  const [sort, setSort] = useLocalSetting<RadarSort>("scoutSort", "fit");
  const [showExpired, setShowExpired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Posts and topics without a link cannot be recognized by URL, so remember them for this visit.
  const [savedHere, setSavedHere] = useState<Set<string>>(new Set());

  const posts = useMemo(() => {
    const ctx = {
      pillars,
      keywords: queryKeywords(scout.rows.filter((r) => r.source === "query").map((r) => r.body)),
      watched: new Set(watchedHandles(scout.rows)),
      now,
    };
    return radarPosts(scout.rows.filter((r) => r.source === "train"), ctx, { sort, showExpired });
  }, [scout.rows, pillars, now, sort, showExpired]);

  const counts: Record<string, number> = {};
  for (const p of posts) if (p.fit.pillar) counts[p.fit.pillar] = (counts[p.fit.pillar] ?? 0) + 1;
  const visible = lane ? posts.filter((p) => p.fit.pillar === lane) : posts;

  const guard = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const saveIdea = (key: string, idea: IdeaInput) =>
    guard(async () => {
      await upsertIdea(idea);
      setSavedHere((s) => new Set(s).add(key));
    });

  const toStudio = (p: RadarPost, mode: "quote" | "original") =>
    guard(async () => {
      const { item, fit } = p;
      const nowIso = new Date().toISOString();
      const pillar = fit.pillar ?? "";
      const quote = mode === "quote";
      const draft = await upsertRow<Draft>("drafts", {
        body: quote ? "" : item.original_angle ?? "",
        angle: quote ? "quote" : pillar ? "pillar:" + pillar : null,
        pillar,
        channel: "x",
        status: "draft",
        source_url: quote ? item.url : null,
        created_at: nowIso,
        updated_at: nowIso,
      });
      const angle = quote && item.quote_angle ? "\n\nAngle: " + item.quote_angle : "";
      onOpenDraft(draft.id, { context: (item.author ? item.author + ": " : "") + item.body + angle, label: quote ? "Quoting" + (item.url ? " " + item.url : " a post from Scout") : "Inspired by a post in Scout" });
    });

  return (
    <div className="sc-grid">
      <div className="sc-main">
        <section className="panel sc-bar">
          <PillarChips pillars={pillars} value={lane} onChange={setLane} all={<>All lanes <span className="sc-chip-count">{posts.length}</span></>} counts={counts} />
          <div className="sc-bar-controls">
            <AutoRefresh />
            <select className="input sc-sort" value={sort} onChange={(e) => setSort(e.target.value as RadarSort)} aria-label="Sort posts">
              <option value="fit">Best fit first</option>
              <option value="velocity">Fastest first</option>
              <option value="newest">Newest first</option>
            </select>
            <label className="sc-check"><input type="checkbox" checked={showExpired} onChange={(e) => setShowExpired(e.target.checked)} /> Older than 48h</label>
          </div>
        </section>

        {(scout.error || error || run.error) && <Notice tone="bad">{scout.error || error || run.error}</Notice>}
        {run.busy && <Notice>{run.query ? "Searching X for: " + run.query : "Searching X across your pillars, saved queries and watched accounts…"}</Notice>}
        {!run.busy && run.message && <Notice tone="ok">{run.message}</Notice>}

        {run.result && run.result.topics.length > 0 && (
          <section className="panel sc-section">
            <h2 className="sc-title"><TrendingUp size={14} className="plan-tone-violet sc-tone-text" /> Trending in your lanes</h2>
            <ul className="sc-topics">
              {run.result.topics.map((t, i) => {
                const key = "topic:" + t.title;
                return (
                  <li key={i} className="sc-topic">
                    <div className="min-w-0 flex-1">
                      <strong>{t.title}</strong>
                      <p className="muted">{t.summary}</p>
                    </div>
                    <SaveButton
                      saved={savedHere.has(key)}
                      onSave={() => void saveIdea(key, { title: t.title, notes: [t.summary, t.why_it_matters].filter(Boolean).join("\n\n"), source: "scout", pillar: matchPillar(t.title + " " + t.summary, null, pillars)?.pillar ?? "" })}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="sc-section">
          <div className="sc-section-head">
            <h2 className="sc-title"><Radar size={14} className="plan-tone-cyan sc-tone-text" /> Moving-Train Radar</h2>
            <span className="muted">Posts under 2 hours old come first</span>
          </div>
          {visible.length === 0 ? (
            <div className="panel sc-empty">
              <Empty>
                {scout.loading ? "Loading…" : lane ? "No posts in this lane right now." : "No posts yet. Run Live Grok X Scout, or add a post you spotted yourself."}
              </Empty>
            </div>
          ) : (
            <ul className="sc-cards">
              {visible.map((p) => (
                <PostCard
                  key={p.item.id}
                  post={p}
                  pillars={pillars}
                  now={now}
                  saved={savedHere.has("post:" + p.item.id) || Boolean(p.item.url && savedUrls.has(p.item.url))}
                  onSave={() => void saveIdea("post:" + p.item.id, ideaFromScout(p.item, p.fit.pillar ?? ""))}
                  onQuote={() => void toStudio(p, "quote")}
                  onOriginal={() => void toStudio(p, "original")}
                  onRemove={() => void guard(() => scout.remove(p.item.id))}
                />
              ))}
            </ul>
          )}
        </section>

        <Feeds items={scout.rows.filter((r) => r.source === "feed")} save={scout.save} remove={scout.remove} pillars={pillars} savedUrls={savedUrls} saved={savedHere} onSave={saveIdea} />
      </div>

      <aside className="sc-rail">
        <Queries items={scout.rows.filter((r) => r.source === "query")} save={scout.save} remove={scout.remove} pillars={pillars} />
        <Watchlist items={scout.rows.filter((r) => r.source === "watchlist")} save={scout.save} remove={scout.remove} />
        <AddPost save={scout.save} pillars={pillars} />
      </aside>
    </div>
  );
}

function AutoRefresh() {
  const run = useScoutRun();
  return (
    <div className="sc-auto" title="Runs Live Grok X Scout every 15 minutes while Perch is open, using your xAI key. You get a notification when a post in your lanes climbs fast.">
      <button type="button" role="switch" aria-checked={run.auto} aria-label="Auto-refresh every 15 minutes" className="switch" onClick={() => setScoutAuto(!run.auto)} />
      <span>Auto-refresh</span>
      <span className="muted tabular-nums">{!run.auto ? "every 15 min" : run.busy ? "running…" : <NextRefresh at={run.nextRunAt} />}</span>
    </div>
  );
}

/** Separate component so the one-second tick does not re-render the radar. */
function NextRefresh({ at }: { at: number | null }) {
  const now = useNow(1000);
  return <>next in {refreshCountdown(at, now)}</>;
}

function SaveButton({ saved, onSave, label = "Save idea" }: { saved: boolean; onSave: () => void; label?: string }) {
  return (
    <button className={"studio-mini-btn " + (saved ? "sc-saved" : "")} disabled={saved} onClick={onSave}>
      {saved ? <><Check size={12} /> Saved</> : <><Lightbulb size={12} /> {label}</>}
    </button>
  );
}

function PostCard({
  post,
  pillars,
  now,
  saved,
  onSave,
  onQuote,
  onOriginal,
  onRemove,
}: {
  post: RadarPost;
  pillars: Pillar[];
  now: number;
  saved: boolean;
  onSave: () => void;
  onQuote: () => void;
  onOriginal: () => void;
  onRemove: () => void;
}) {
  const { item, fit, vph } = post;
  const clock = auditionCountdown(item.posted_at, now);
  return (
    <li className={"panel sc-card " + (clock.open ? "sc-card-open" : "")}>
      <div className={"sc-fit plan-tone-" + fitTone(fit.score)} title="Lane fit: pillar match, saved searches, speed, freshness and watched accounts">
        <strong className="tabular-nums">{fit.score}</strong>
        <span>fit</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="sc-card-head">
          <span className="sc-author">{item.author || "Unknown author"}</span>
          {fit.watched && <span className="sc-badge plan-tone-indigo"><Eye size={11} /> Watched</span>}
          <span className={"sc-badge plan-tone-" + (vph !== null && vph >= 1000 ? "cyan" : "slate")} title={fmtNum(item.views) + " views when last checked"}>
            <TrendingUp size={11} /> {velocityLabel(vph)}
          </span>
          <span className={"sc-badge tabular-nums plan-tone-" + clock.tone} title="Time left until the 2-hour audition mark">{clock.label}</span>
          {fit.pillar && <PillarTag name={fit.pillar} pillars={pillars} />}
        </div>
        <p className="sc-body">{item.body || <span className="muted">No text saved for this post.</span>}</p>
        <p className="sc-why"><strong>Why quote it:</strong> {fit.reason}{item.why ? " " + item.why : ""}</p>
        <div className="sc-actions">
          <SaveButton saved={saved} onSave={onSave} label="Save to Idea Bank" />
          <button className="studio-mini-btn sc-primary" onClick={onQuote}><Quote size={12} /> Quote in Studio</button>
          <button className="studio-mini-btn" onClick={onOriginal}><PenLine size={12} /> Original in Studio</button>
          {item.url && <button className="icon-btn" onClick={() => void openExternal(item.url as string)} aria-label="Open post on X" title="Open post on X"><ExternalLink size={13} /></button>}
          <button className="icon-btn" onClick={onRemove} aria-label="Remove post" title="Remove post"><Trash2 size={13} /></button>
        </div>
      </div>
    </li>
  );
}

function Queries({ items, save, remove, pillars }: { items: ScoutItem[]; save: Save; remove: Remove; pillars: Pillar[] }) {
  const run = useScoutRun();
  const [q, setQ] = useState("");
  const [lane, setLane] = useState("");
  const add = async () => {
    if (!q.trim()) return;
    await save({ source: "query", body: q.trim(), lane: lane || null, saved_at: new Date().toISOString() });
    setQ("");
  };
  return (
    <section className="panel sc-section">
      <h2 className="sc-title"><Search size={14} className="plan-tone-indigo sc-tone-text" /> Saved X queries</h2>
      {items.length === 0 ? (
        <Empty>Save the searches you check every day, then run them with one click.</Empty>
      ) : (
        <ul className="sc-list">
          {items.map((it) => (
            <li key={it.id} className="sc-row">
              <div className="min-w-0 flex-1">
                <div className="sc-query" title={it.body}>{it.body}</div>
                {it.lane && <PillarTag name={it.lane} pillars={pillars} />}
              </div>
              <button className="studio-mini-btn sc-primary" disabled={run.busy} onClick={() => void runScout({ query: it.body, lane: it.lane })} title="Search this on X with Grok">
                <Sparkles size={12} /> {run.query === it.body ? "Running…" : "Run"}
              </button>
              <button className="icon-btn" onClick={() => void openExternal(xSearchUrl(it.body))} aria-label={"Open on X: " + it.body} title="Open this search on X"><ExternalLink size={13} /></button>
              <button className="icon-btn" onClick={() => void remove(it.id)} aria-label={"Delete query: " + it.body} title="Delete query"><Trash2 size={13} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="sc-form">
        <input className="input" placeholder='"Christmas market" min_faves:100' aria-label="New X query" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <div className="sc-form-row">
          <select className="input" value={lane} onChange={(e) => setLane(e.target.value)} aria-label="Lane for the new query">
            <option value="">No lane</option>
            {pillars.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
          <button className="btn" disabled={!q.trim()} onClick={() => void add()}><Plus size={14} /> Save</button>
        </div>
      </div>
    </section>
  );
}

function Watchlist({ items, save, remove }: { items: ScoutItem[]; save: Save; remove: Remove }) {
  const [value, setValue] = useState("");
  const handle = normalizeXHandle(value);
  const add = async () => {
    if (!handle) return;
    if (!items.some((i) => normalizeXHandle(i.author ?? i.body) === handle)) await save({ source: "watchlist", author: handle, body: handle, saved_at: new Date().toISOString() });
    setValue("");
  };
  return (
    <section className="panel sc-section">
      <h2 className="sc-title"><Bell size={14} className="plan-tone-amber sc-tone-text" /> Watched accounts</h2>
      <p className="muted sc-note">Scout searches these accounts too, and alerts you sooner when they climb.</p>
      {items.length > 0 && (
        <ul className="sc-handles">
          {items.map((i) => (
            <li key={i.id} className="sc-tag plan-tone-amber">
              {i.author ?? i.body}
              <button onClick={() => void remove(i.id)} aria-label={"Stop watching " + (i.author ?? i.body)}><X size={11} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="sc-form-row">
        <input className="input" placeholder="@handle" aria-label="Account to watch" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <button className="btn" disabled={!handle} onClick={() => void add()}><Plus size={14} /> Watch</button>
      </div>
    </section>
  );
}

function AddPost({ save, pillars }: { save: Save; pillars: Pillar[] }) {
  const empty = { url: "", author: "", body: "", postedAt: "", views: "", lane: "" };
  const [f, setF] = useState(empty);
  const set = (patch: Partial<typeof empty>) => setF((x) => ({ ...x, ...patch }));
  const linkTime = xPostTime(f.url);
  const add = async () => {
    if (!f.body.trim() && !f.url.trim()) return;
    const nowIso = new Date().toISOString();
    const posted = f.postedAt ? new Date(f.postedAt).toISOString() : linkTime ? new Date(linkTime).toISOString() : nowIso;
    const views = f.views ? Number(f.views) : null;
    const handle = parseXPostUrl(f.url)?.handle;
    await save({
      source: "train",
      url: f.url.trim() || null,
      author: f.author.trim() || (handle ? "@" + handle : null),
      body: f.body.trim(),
      posted_at: posted,
      views,
      views_per_hour: velocityAt(views, posted, nowIso),
      lane: f.lane || null,
      saved_at: nowIso,
    });
    setF(empty);
  };
  return (
    <details className="panel sc-section sc-add">
      <summary className="sc-title"><Zap size={14} className="plan-tone-emerald sc-tone-text" /> Add a post you spotted</summary>
      <div className="sc-form">
        <input className="input" placeholder="https://x.com/…/status/…" aria-label="Post link" value={f.url} onChange={(e) => set({ url: e.target.value })} />
        <input className="input" placeholder="@author" aria-label="Author" value={f.author} onChange={(e) => set({ author: e.target.value })} />
        <textarea className="input" rows={2} placeholder="Post text" aria-label="Post text" value={f.body} onChange={(e) => set({ body: e.target.value })} />
        <div className="sc-form-row">
          <input className="input" type="number" min={0} placeholder="Views so far" aria-label="Views so far" value={f.views} onChange={(e) => set({ views: e.target.value })} />
          <select className="input" value={f.lane} onChange={(e) => set({ lane: e.target.value })} aria-label="Lane">
            <option value="">Auto lane</option>
            {pillars.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        </div>
        <label>
          <span className="label">{linkTime ? "Posted at (read from the link)" : "Posted at (defaults to now)"}</span>
          <input className="input" type="datetime-local" value={f.postedAt} onChange={(e) => set({ postedAt: e.target.value })} />
        </label>
        <button className="btn" disabled={!f.url.trim() && !f.body.trim()} onClick={() => void add()}><Plus size={14} /> Add to radar</button>
      </div>
    </details>
  );
}

function Feeds({
  items,
  save,
  remove,
  pillars,
  savedUrls,
  saved,
  onSave,
}: {
  items: ScoutItem[];
  save: Save;
  remove: Remove;
  pillars: Pillar[];
  savedUrls: Set<string>;
  saved: Set<string>;
  onSave: (key: string, idea: IdeaInput) => Promise<void>;
}) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [results, setResults] = useState<Record<number, FeedItem[]>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    if (!/^https?:\/\//.test(url.trim())) {
      setError("The feed link must start with http:// or https://");
      return;
    }
    setError(null);
    await save({ source: "feed", url: url.trim(), body: name.trim() || url.trim(), saved_at: new Date().toISOString() });
    setUrl("");
    setName("");
  };

  const refresh = async (feed: ScoutItem) => {
    if (!feed.url) return;
    setBusy(feed.id);
    setError(null);
    try {
      const got = await fetchFeed(feed.url);
      setResults((r) => ({ ...r, [feed.id]: got.slice(0, 25) }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="panel sc-section">
      <h2 className="sc-title"><Rss size={14} className="plan-tone-amber sc-tone-text" /> RSS to idea</h2>
      {error && <Notice tone="bad">{error}</Notice>}
      {items.map((feed) => (
        <div key={feed.id} className="sc-feed">
          <div className="sc-feed-head">
            <strong className="truncate" title={feed.url ?? ""}>{feed.body}</strong>
            <button className="studio-mini-btn" disabled={busy !== null} onClick={() => void refresh(feed)}>
              <RefreshCw size={12} /> {busy === feed.id ? "Fetching…" : results[feed.id] ? "Refresh" : "Fetch headlines"}
            </button>
            <button className="icon-btn" onClick={() => void remove(feed.id)} aria-label={"Delete feed " + feed.body} title="Delete feed"><Trash2 size={13} /></button>
          </div>
          {results[feed.id]?.length === 0 && <Empty>The feed returned no items.</Empty>}
          {results[feed.id] && results[feed.id].length > 0 && (
            <ul className="sc-headlines">
              {results[feed.id].map((f, i) => {
                const key = "feed:" + (f.link || f.title);
                const guess = matchPillar(f.title + " " + f.summary, null, pillars)?.pillar ?? "";
                return (
                  <li key={i} className="sc-headline">
                    <div className="min-w-0 flex-1">
                      <button className="sc-headline-link" onClick={() => f.link && void openExternal(f.link)}>{f.title || "(untitled)"}</button>
                      <div className="sc-headline-meta">
                        {guess && <PillarTag name={guess} pillars={pillars} />}
                        {f.published && <span className="muted">{f.published}</span>}
                      </div>
                    </div>
                    <SaveButton saved={saved.has(key) || Boolean(f.link && savedUrls.has(f.link))} onSave={() => void onSave(key, ideaFromFeed(f, guess))} label="Save as idea" />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ))}
      <div className="sc-form-row">
        <input className="input" placeholder="https://example.com/feed.xml" aria-label="Feed link" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <input className="input sc-feed-name" placeholder="Name (optional)" aria-label="Feed name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <button className="btn" disabled={!url.trim()} onClick={() => void add()}><Plus size={14} /> Add feed</button>
      </div>
    </section>
  );
}
