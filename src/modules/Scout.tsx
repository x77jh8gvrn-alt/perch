import { useMemo, useState } from "react";
import { ExternalLink, PenLine, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { Card, Empty, Notice, errorMessage, fmtDate, fmtNum } from "../components/ui";
import { useNow, useRows } from "../lib/hooks";
import { fetchFeed, openExternal, upsertRow, xSearchUrl } from "../lib/storage";
import { hoursSince, isExpired, isMovingTrain, viewsPerHour } from "../lib/spacing";
import type { Draft, FeedItem, ScoutItem } from "../lib/types";

type Tab = "queries" | "feeds" | "train";

export function Scout({ onOpenStudio }: { onOpenStudio: () => void }) {
  const [tab, setTab] = useState<Tab>("queries");
  const scout = useRows<ScoutItem>("scout_items");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["queries", "Saved X queries"],
            ["feeds", "RSS feeds"],
            ["train", "Moving-Train inbox"],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button key={id} className={"chip " + (tab === id ? "chip-active" : "")} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {scout.error && <Notice tone="bad">{scout.error}</Notice>}
      {tab === "queries" && <Queries items={scout.rows.filter((r) => r.source === "query")} save={scout.save} remove={scout.remove} />}
      {tab === "feeds" && <Feeds items={scout.rows.filter((r) => r.source === "feed")} save={scout.save} remove={scout.remove} />}
      {tab === "train" && <MovingTrain items={scout.rows.filter((r) => r.source === "train")} save={scout.save} remove={scout.remove} onOpenStudio={onOpenStudio} />}
    </div>
  );
}

type Save = (row: Partial<ScoutItem> & Record<string, unknown>) => Promise<ScoutItem>;

function Queries({ items, save, remove }: { items: ScoutItem[]; save: Save; remove: (id: number) => Promise<void> }) {
  const [q, setQ] = useState("");
  const [lane, setLane] = useState("");
  const add = async () => {
    if (!q.trim()) return;
    await save({ source: "query", body: q.trim(), lane: lane.trim() || null, saved_at: new Date().toISOString() });
    setQ("");
  };
  return (
    <Card title="Saved X search queries">
      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input flex-1 min-w-[220px]" placeholder='e.g. "Christmas market" Europe min_faves:100' value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <input className="input w-40" placeholder="Lane (optional)" value={lane} onChange={(e) => setLane(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <button className="btn btn-primary" onClick={() => void add()}>
          <Plus size={14} /> Save query
        </button>
      </div>
      {items.length === 0 ? (
        <Empty>No saved queries yet. Save the searches you check every day, then open them in X with one click.</Empty>
      ) : (
        <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
          {items.map((it) => (
            <li key={it.id} className="flex flex-wrap items-center justify-between gap-2 py-2" style={{ borderColor: "var(--border)" }}>
              <div>
                <div className="font-medium">{it.body}</div>
                {it.lane && <div className="muted text-[12px]">{it.lane}</div>}
              </div>
              <div className="flex gap-2">
                <button className="btn" onClick={() => void openExternal(xSearchUrl(it.body))}>
                  <Search size={14} /> Open in X
                </button>
                <button className="btn btn-danger" aria-label="Delete query" onClick={() => void remove(it.id)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Feeds({ items, save, remove }: { items: ScoutItem[]; save: Save; remove: (id: number) => Promise<void> }) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [results, setResults] = useState<Record<number, FeedItem[]>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    if (!/^https?:\/\//.test(url.trim())) {
      setError("Feed URL must start with http:// or https://");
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
    <div className="space-y-4">
      <Card title="RSS & Atom feeds">
        <div className="mb-3 flex flex-wrap gap-2">
          <input className="input flex-1 min-w-[240px]" placeholder="https://example.com/feed.xml" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
          <input className="input w-44" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-primary" onClick={() => void add()}>
            <Plus size={14} /> Add feed
          </button>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        {items.length === 0 && <Empty>No feeds yet. Add the news sources you watch for post ideas.</Empty>}
      </Card>
      {items.map((feed) => (
        <Card
          key={feed.id}
          title={feed.body}
          actions={
            <>
              <button className="btn" disabled={busy === feed.id} onClick={() => void refresh(feed)}>
                <RefreshCw size={14} /> {busy === feed.id ? "Fetching…" : "Fetch headlines"}
              </button>
              <button className="btn btn-danger" aria-label="Delete feed" onClick={() => void remove(feed.id)}>
                <Trash2 size={14} />
              </button>
            </>
          }
        >
          <div className="muted mb-2 text-[12px]">{feed.url}</div>
          {results[feed.id] ? (
            results[feed.id].length === 0 ? (
              <Empty>The feed returned no items.</Empty>
            ) : (
              <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
                {results[feed.id].map((f, i) => (
                  <li key={i} className="py-2" style={{ borderColor: "var(--border)" }}>
                    <button className="text-left font-medium hover:underline" onClick={() => f.link && void openExternal(f.link)}>
                      {f.title || "(untitled)"} <ExternalLink size={12} className="inline" />
                    </button>
                    {f.published && <span className="muted ml-2 text-[12px]">{f.published}</span>}
                    {f.summary && <p className="muted mt-1 text-[13px]">{f.summary}</p>}
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="muted text-[13px]">Click “Fetch headlines” to load the latest items.</p>
          )}
        </Card>
      ))}
    </div>
  );
}

function MovingTrain({ items, save, remove, onOpenStudio }: { items: ScoutItem[]; save: Save; remove: (id: number) => Promise<void>; onOpenStudio: () => void }) {
  const now = useNow(30000);
  const [url, setUrl] = useState("");
  const [author, setAuthor] = useState("");
  const [body, setBody] = useState("");
  const [postedAt, setPostedAt] = useState("");
  const [views, setViews] = useState("");
  const [showExpired, setShowExpired] = useState(false);

  const add = async () => {
    if (!body.trim() && !url.trim()) return;
    const posted = postedAt ? new Date(postedAt).toISOString() : new Date().toISOString();
    const v = views ? Number(views) : null;
    await save({
      source: "train",
      url: url.trim() || null,
      author: author.trim() || null,
      body: body.trim(),
      posted_at: posted,
      views: v,
      views_per_hour: viewsPerHour(v, posted),
      saved_at: new Date().toISOString(),
    });
    setUrl("");
    setAuthor("");
    setBody("");
    setPostedAt("");
    setViews("");
  };

  const ranked = useMemo(() => {
    return items
      .map((it) => ({ ...it, vph: viewsPerHour(it.views, it.posted_at, now) ?? it.views_per_hour ?? 0 }))
      .filter((it) => showExpired || !isExpired(it.posted_at, now))
      .sort((a, b) => {
        const at = isMovingTrain(a.posted_at, now) ? 1 : 0;
        const bt = isMovingTrain(b.posted_at, now) ? 1 : 0;
        if (at !== bt) return bt - at;
        return (b.vph ?? 0) - (a.vph ?? 0);
      });
  }, [items, now, showExpired]);

  const draftQuote = async (it: ScoutItem) => {
    const nowIso = new Date().toISOString();
    await upsertRow<Draft>("drafts", {
      body: "",
      angle: "quote",
      status: "draft",
      source_url: it.url,
      hook_options: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    sessionStorage.setItem("perch:studio-seed", JSON.stringify({ source_url: it.url, context: (it.author ? it.author + ": " : "") + it.body, angle: "quote" }));
    onOpenStudio();
  };

  return (
    <div className="space-y-4">
      <Card title="Capture a climbing post">
        <div className="grid gap-2 md:grid-cols-2">
          <input className="input" placeholder="Post URL (https://x.com/…/status/…)" value={url} onChange={(e) => setUrl(e.target.value)} />
          <input className="input" placeholder="Author (@handle)" value={author} onChange={(e) => setAuthor(e.target.value)} />
          <textarea className="input md:col-span-2" rows={2} placeholder="Post text" value={body} onChange={(e) => setBody(e.target.value)} />
          <label>
            <span className="label">Posted at (defaults to now)</span>
            <input className="input" type="datetime-local" value={postedAt} onChange={(e) => setPostedAt(e.target.value)} />
          </label>
          <label>
            <span className="label">Views so far</span>
            <input className="input" type="number" min={0} value={views} onChange={(e) => setViews(e.target.value)} />
          </label>
        </div>
        <div className="mt-3">
          <button className="btn btn-primary" onClick={() => void add()}>
            <Plus size={14} /> Add to inbox
          </button>
        </div>
      </Card>
      <Card
        title="Moving-Train feed"
        actions={
          <label className="muted flex items-center gap-2 text-[12px]">
            <input type="checkbox" checked={showExpired} onChange={(e) => setShowExpired(e.target.checked)} /> Show posts older than 48h
          </label>
        }
      >
        <p className="muted mb-2 text-[13px]">Posts under 2 hours old rank first, then by views per hour. Quote-tweet a moving train while it is still climbing.</p>
        {ranked.length === 0 ? (
          <Empty>Nothing captured yet.</Empty>
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {ranked.map((it) => {
              const age = hoursSince(it.posted_at, now);
              const train = isMovingTrain(it.posted_at, now);
              return (
                <li key={it.id} className="flex flex-wrap items-start justify-between gap-2 py-3" style={{ borderColor: "var(--border)" }}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {train && <span className="chip chip-active">Moving train · under 2h</span>}
                      {it.author && <span className="font-medium">{it.author}</span>}
                      <span className="muted text-[12px]">
                        {age !== null ? age.toFixed(1) + "h old" : "age unknown"} · {fmtNum(it.views)} views · {it.vph ? Math.round(it.vph).toLocaleString() : "—"} views/h · saved {fmtDate(it.saved_at)}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap">{it.body}</p>
                  </div>
                  <div className="flex gap-2">
                    {it.url && (
                      <button className="btn" onClick={() => void openExternal(it.url as string)}>
                        <ExternalLink size={14} /> Open
                      </button>
                    )}
                    <button className="btn btn-primary" onClick={() => void draftQuote(it)}>
                      <PenLine size={14} /> Draft Quote-Tweet in Studio
                    </button>
                    <button className="btn btn-danger" aria-label="Delete capture" onClick={() => void remove(it.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
