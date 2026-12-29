import { useRef, useState } from "react";
import { ArrowRight, ChevronDown, Heart, Link2, MessageCircle, Mic2, Plus, Sparkles, TrendingUp, X, Zap } from "lucide-react";
import { Notice, errorMessage, fmtDate, fmtNum } from "../components/ui";
import { fetchXPost, grokPostStats, secretExists, type FetchedPost } from "../lib/storage";
import { parseXPostUrl, xPostTime } from "../lib/channels/xRules";
import { EMPTY_CAPTURE, captureRow, fillCapture, findSpotted, type CaptureFields } from "../lib/scoutCapture";
import { toLocalInput } from "../lib/studioView";
import { saveStyleInspiration } from "../lib/voice";
import type { Pillar } from "../lib/plans";
import type { ScoutItem } from "../lib/types";

/** Wait for the rest of a link that is typed rather than pasted. */
const TYPING_MS = 350;

interface Props {
  items: ScoutItem[];
  pillars: Pillar[];
  save: (row: Partial<ScoutItem> & Record<string, unknown>) => Promise<ScoutItem>;
  onSend: (item: ScoutItem) => Promise<void>;
}

/** Paste a link and the rest is read from X. The other fields are under Edit details. */
export function AddPost({ items, pillars, save, onSend }: Props) {
  const [f, setF] = useState<CaptureFields>(EMPTY_CAPTURE);
  const [post, setPost] = useState<FetchedPost | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [views, setViews] = useState<"idle" | "loading">("idle");
  const [hasKey, setHasKey] = useState(false);
  const [style, setStyle] = useState(false);
  const [details, setDetails] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  /** Goes up with every new link, so a slow answer for an old one is dropped. */
  const request = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const set = (patch: Partial<CaptureFields>) => setF((x) => ({ ...x, ...patch }));
  const ref = parseXPostUrl(f.url);
  const existing = findSpotted(f.url, items);
  const linkTime = xPostTime(f.url);
  const postedAt = f.postedAt || post?.posted_at || (linkTime ? new Date(linkTime).toISOString() : null);
  const name = post?.author_name || f.author || (ref?.handle ? "@" + ref.handle : "Post on X");
  const handle = f.author || (ref?.handle ? "@" + ref.handle : "");

  const read = async (url: string, id: number) => {
    try {
      const found = await fetchXPost(url);
      if (request.current !== id) return;
      setPost(found);
      setF((x) => fillCapture(x, found));
      if (!found.text) {
        setDetails(true);
        setNote({ tone: "warn", text: (found.note ? found.note + ". " : "This post has no text. ") + "The author and time come from the link. You can add the text below." });
      } else if (found.truncated) setNote({ tone: "warn", text: "X may have cut this post short. Open Edit details to add the rest." });
      if (found.views === null) void secretExists("xai").then((ok) => request.current === id && setHasKey(ok), () => undefined);
    } catch (e) {
      if (request.current !== id) return;
      setDetails(true);
      setNote({ tone: "warn", text: errorMessage(e) + " You can fill in the details below." });
    } finally {
      if (request.current === id) setLoading(false);
    }
  };

  const changeUrl = (url: string) => {
    const next = parseXPostUrl(url);
    const same = next !== null && next.id === ref?.id;
    // What was read from the last link does not belong to a new one. Text typed without a link stays.
    setF((x) => (same || !post ? { ...x, url } : { ...EMPTY_CAPTURE, url, lane: x.lane }));
    if (same) return;
    const id = ++request.current;
    clearTimeout(timer.current);
    setPost(null);
    setNote(null);
    setHasKey(false);
    setViews("idle");
    setLoading(next !== null);
    if (next) timer.current = setTimeout(() => void read(url.trim(), id), TYPING_MS);
  };

  const clear = () => {
    request.current++;
    clearTimeout(timer.current);
    setF(EMPTY_CAPTURE);
    setPost(null);
    setLoading(false);
    setHasKey(false);
    setViews("idle");
    setStyle(false);
    setDetails(false);
    setNote(null);
  };

  const lookUpViews = async () => {
    const id = request.current;
    setViews("loading");
    try {
      const stats = await grokPostStats(post?.url ?? f.url);
      if (request.current !== id) return;
      if (stats.views === null) setNote({ tone: "warn", text: "Grok found the post, but not its views." });
      else set({ views: String(stats.views) });
      // Grok reads the whole post, so it also completes a text that X cut short.
      if (post?.truncated && stats.body.length > post.text.length) setF((x) => (x.body === post.text ? { ...x, body: stats.body } : x));
    } catch (e) {
      if (request.current === id) setNote({ tone: "warn", text: errorMessage(e) });
    } finally {
      if (request.current === id) setViews("idle");
    }
  };

  const canAdd = !loading && !saving && (ref !== null || f.body.trim() !== "");
  const add = async (send: boolean) => {
    if (!canAdd) return;
    setSaving(true);
    try {
      const item = await save({ ...captureRow(f, post, existing, Date.now()) });
      const styled = style && item.body.trim() ? await saveStyleInspiration(item.body) : null;
      clear();
      setNote({
        tone: "ok",
        text: (existing ? "Updated on your radar." : "Added to your radar.") + (styled === null ? "" : styled ? " Its style is now in your AI Voice." : " Its style was already in your AI Voice."),
      });
      if (send) await onSend(item);
    } catch (e) {
      setNote({ tone: "bad", text: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  const showPreview = ref !== null && (loading || post !== null || f.body.trim() !== "");

  return (
    <section className="panel sc-section spot">
      <h2 className="sc-title"><Zap size={14} className="plan-tone-emerald sc-tone-text" /> Add a post you spotted</h2>
      <div className="spot-url">
        <Link2 size={14} />
        <input
          className="input"
          placeholder="Paste an X post link"
          aria-label="Post link"
          value={f.url}
          onChange={(e) => changeUrl(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add(false)}
        />
        {f.url && <button className="icon-btn" onClick={clear} aria-label="Clear" title="Clear"><X size={13} /></button>}
      </div>
      {!ref && f.url.trim() !== "" && <p className="spot-hint">That is not a link to an X post. It looks like x.com/name/status/123.</p>}
      {f.url === "" && !note && <p className="spot-hint">Notegami reads the text, author, time and public counts on its own. No API key needed.</p>}

      {showPreview && (
        <article className="spot-card" aria-busy={loading} aria-label="Post preview">
          <header>
            <span className="spot-avatar" aria-hidden>{name.replace("@", "").slice(0, 1).toUpperCase()}</span>
            <span className="spot-who">
              <strong className="truncate">{name}</strong>
              <span className="muted truncate">{[handle !== name ? handle : "", postedAt ? fmtDate(postedAt) : ""].filter(Boolean).join(" · ")}</span>
            </span>
          </header>
          {loading ? (
            <div className="lab-skeleton" aria-hidden><span /><span /><span /></div>
          ) : (
            <p className="spot-text">{f.body || <span className="muted">No text yet.</span>}</p>
          )}
          {!loading && (
            <footer>
              {f.views !== "" && <span title="Views"><TrendingUp size={12} /> {fmtNum(Number(f.views))} views</span>}
              {post?.likes != null && <span title="Likes"><Heart size={12} /> {fmtNum(post.likes)}</span>}
              {post?.replies != null && <span title="Replies"><MessageCircle size={12} /> {fmtNum(post.replies)}</span>}
              {f.views === "" && hasKey && (
                <button className="studio-mini-btn" disabled={views === "loading"} onClick={() => void lookUpViews()} title="X's public data has no view counts. This asks Grok, using your xAI key.">
                  <Sparkles size={12} /> {views === "loading" ? "Looking up…" : "Get views with Grok"}
                </button>
              )}
            </footer>
          )}
        </article>
      )}

      <label className={"spot-style " + (style ? "spot-style-on" : "")}>
        <span className="spot-style-icon" aria-hidden><Mic2 size={14} /></span>
        <span className="spot-style-text">
          <strong>Save style to AI Voice</strong>
          <span className="muted">Borrow its structure and pacing, not its opinions</span>
        </span>
        <button type="button" role="switch" aria-checked={style} aria-label="Save style to AI Voice" className="switch" onClick={() => setStyle((s) => !s)} />
      </label>

      {note && <Notice tone={note.tone}>{note.text}</Notice>}

      <div className="spot-actions">
        <button className="btn btn-primary" disabled={!canAdd} onClick={() => void add(false)}><Plus size={14} /> {existing ? "Update on radar" : "Add to radar"}</button>
        <button className="btn" disabled={!canAdd} onClick={() => void add(true)} title="Adds it to the radar and opens it in 02 Studio as the seed">Send to Studio <ArrowRight size={13} /></button>
      </div>

      <button className="spot-details-btn" aria-expanded={details} onClick={() => setDetails((d) => !d)}>
        Edit details <ChevronDown size={13} className={details ? "spot-flip" : ""} />
      </button>
      {details && (
        <div className="sc-form spot-details">
          <input className="input" placeholder="@author" aria-label="Author" value={f.author} onChange={(e) => set({ author: e.target.value })} />
          <textarea className="input" rows={4} placeholder="Post text" aria-label="Post text" value={f.body} onChange={(e) => set({ body: e.target.value })} />
          <div className="sc-form-row">
            <input className="input" type="number" min={0} placeholder="Views so far" aria-label="Views so far" value={f.views} onChange={(e) => set({ views: e.target.value })} />
            <select className="input" value={f.lane} onChange={(e) => set({ lane: e.target.value })} aria-label="Lane">
              <option value="">Auto lane</option>
              {pillars.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
            </select>
          </div>
          <label>
            <span className="label">{postedAt ? "Posted at" : "Posted at (defaults to now)"}</span>
            <input className="input" type="datetime-local" value={f.postedAt || (postedAt ? toLocalInput(postedAt) : "")} onChange={(e) => set({ postedAt: e.target.value })} />
          </label>
        </div>
      )}
    </section>
  );
}
