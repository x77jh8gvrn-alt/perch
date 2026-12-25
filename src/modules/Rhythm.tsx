import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Copy, ExternalLink, HelpCircle, PenLine, Plus, Trash2 } from "lucide-react";
import { Card, Empty, Notice, fmtDate } from "../components/ui";
import { useNow, useRows } from "../lib/hooks";
import { notify, openExternal, xComposerUrl } from "../lib/storage";
import { REPLY_CAP, auditionStatus, formatDuration, localDay, replyCapStatus, spacingStatus } from "../lib/spacing";
import { activePlan } from "../lib/plans";
import { syncIdeaForDraft } from "../lib/ideas";
import { draftPillar } from "../lib/studioView";
import type { DailyMetric, Draft, DraftStatus, GrowthPlan, PublishedPost } from "../lib/types";

type Filter = "all" | DraftStatus;

interface WhyReply {
  id: string;
  text: string;
  done: boolean;
}

function loadWhy(): WhyReply[] {
  try {
    return JSON.parse(localStorage.getItem("perch:why-replies") ?? "[]") as WhyReply[];
  } catch {
    return [];
  }
}

export function Rhythm({ onEditDraft }: { onEditDraft: (id: number) => void }) {
  const drafts = useRows<Draft>("drafts");
  const posts = useRows<PublishedPost>("published_posts");
  const daily = useRows<DailyMetric>("daily_metrics");
  const plans = useRows<GrowthPlan>("growth_plans");
  const plan = activePlan(plans.rows);
  const now = useNow(1000);
  const [filter, setFilter] = useState<Filter>("all");
  const [copied, setCopied] = useState<number | null>(null);
  const [why, setWhy] = useState<WhyReply[]>(loadWhy);
  const [whyText, setWhyText] = useState("");

  const spacing = spacingStatus(posts.rows.map((p) => p.published_at), now);

  const activeAuditions = useMemo(
    () => posts.rows.map((p) => ({ post: p, a: auditionStatus(p.published_at, now) })).filter((x) => x.a.active),
    [posts.rows, now],
  );

  // Fire the end-of-audition reminder once per post.
  useEffect(() => {
    const key = "perch:audition-notified";
    const sent = new Set<number>(JSON.parse(localStorage.getItem(key) ?? "[]") as number[]);
    let changed = false;
    for (const p of posts.rows) {
      const a = auditionStatus(p.published_at, now);
      const endedRecently = !a.active && now >= a.endsAt && now - a.endsAt < 10 * 60 * 1000;
      if (endedRecently && !sent.has(p.id)) {
        sent.add(p.id);
        changed = true;
        void notify("Audition window closed", "The 2-hour audition window for your post has ended. Check replies and keep engaging.");
      }
    }
    if (changed) localStorage.setItem(key, JSON.stringify([...sent]));
  }, [posts.rows, now]);

  const today = localDay(new Date(now));
  const todayRow = daily.rows.find((d) => d.day === today);
  const replies = todayRow?.replies_sent ?? 0;
  const replyCap = plan?.daily_reply_cap ?? REPLY_CAP;
  const postTarget = plan?.daily_post_target ?? 2;
  const cap = replyCapStatus(replies, replyCap);
  const originalsToday = posts.rows.filter((p) => localDay(new Date(p.published_at)) === today).length;
  const planProgress = Math.min(1, originalsToday / Math.max(1, postTarget));

  const setReplies = async (n: number) => {
    const value = Math.max(0, n);
    if (todayRow) await daily.save({ id: todayRow.id, replies_sent: value });
    else await daily.save({ profile_id: 1, day: today, replies_sent: value, originals_posted: 0, followers: null });
  };

  const copy = async (d: Draft) => {
    await navigator.clipboard.writeText(d.body);
    setCopied(d.id);
    setTimeout(() => setCopied(null), 1500);
  };

  const markPublished = async (d: Draft) => {
    const publishedAt = new Date().toISOString();
    await posts.save({ draft_id: d.id, body: d.body, published_at: publishedAt, is_v2_candidate: 0, channel: "x", pillar: draftPillar(d) ?? "" });
    await drafts.save({ id: d.id, status: "published", updated_at: publishedAt });
    await syncIdeaForDraft(d.id, "published");
    void notify("Posted. 2-hour audition window started", "Reply to early comments over the next 2 hours while the post is being tested.");
  };

  const visible = drafts.rows.filter((d) => filter === "all" || d.status === filter).slice().reverse();

  const saveWhy = (next: WhyReply[]) => {
    setWhy(next);
    localStorage.setItem("perch:why-replies", JSON.stringify(next));
  };

  return (
    <div className="space-y-4">
      <Card
        title="Today's Plan Progress"
        actions={<span className="muted text-[12px]">{plan ? `From plan: ${plan.name}` : "No active plan: default 2 originals/day, 80 replies"}</span>}
      >
        <div className="mb-1 flex justify-between text-[13px]">
          <span>{originalsToday} / {postTarget} standalone originals today</span>
          <span className="muted">{replies} / {replyCap} replies</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: "var(--border)" }}>
          <div className="h-full rounded-full" style={{ width: `${Math.round(planProgress * 100)}%`, background: planProgress >= 1 ? "var(--ok)" : "var(--accent)" }} />
        </div>
        <p className="muted mt-2 text-[12px]">
          {originalsToday >= postTarget ? "Daily post target hit. " : `${postTarget - originalsToday} more to hit today's target. `}
          {spacing.safe ? "Spacing is clear for the next post." : "Wait for the 4-hour spacing window before posting again."}
        </p>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="4-hour Spacing Guard">
          {spacing.safe ? (
            <Notice tone="ok">Safe to post now.{spacing.lastPublishedAt ? " Your last post was more than 4 hours ago." : ""}</Notice>
          ) : (
            <Notice tone="warn">
              Wait {formatDuration(spacing.remainingMs)} before your next post. Next safe window: {new Date(spacing.nextSafeAt as number).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}.
            </Notice>
          )}
          <p className="muted mt-2 text-[12px]">Back-to-back posts less than 4 hours apart compete with each other in the same feeds.</p>
        </Card>

        <Card title="2-hour Audition Window">
          {activeAuditions.length === 0 ? (
            <p className="muted text-[13px]">No active audition window. Mark a draft as published to start a 2-hour countdown.</p>
          ) : (
            <ul className="space-y-3">
              {activeAuditions.map(({ post, a }) => (
                <li key={post.id}>
                  <div className="flex items-baseline justify-between">
                    <span className="truncate text-[13px]">{(post.body || "(no text)").slice(0, 48)}</span>
                    <span className="text-xl font-semibold tabular-nums">{formatDuration(a.remainingMs)}</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full" style={{ background: "var(--border)" }}>
                    <div className="h-full" style={{ width: a.progress * 100 + "%", background: "var(--accent)" }} />
                  </div>
                  <p className="muted mt-1 text-[12px]">Reply to early comments before {new Date(a.endsAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}.</p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={"Daily Reply Cap (<" + replyCap + "/day)"}>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-semibold tabular-nums" style={{ color: cap.overCap ? "var(--bad)" : cap.nearCap ? "var(--warn)" : undefined }}>{replies}</span>
            <span className="muted text-[13px]">{cap.remaining} left today</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full" style={{ background: "var(--border)" }}>
            <div className="h-full" style={{ width: cap.ratio * 100 + "%", background: cap.overCap ? "var(--bad)" : cap.nearCap ? "var(--warn)" : "var(--accent)" }} />
          </div>
          <div className="mt-3 flex gap-2">
            <button className="btn btn-primary" onClick={() => void setReplies(replies + 1)}>
              <Plus size={14} /> 1 Reply
            </button>
            <button className="btn" disabled={replies === 0} onClick={() => void setReplies(replies - 1)}>Undo</button>
          </div>
          {cap.overCap && <div className="mt-2"><Notice tone="bad">You reached the {replyCap}-reply daily cap.</Notice></div>}
        </Card>
      </div>

      <Card
        title="Draft Queue"
        actions={(["all", "draft", "ready", "published"] as Filter[]).map((f) => (
          <button key={f} className={"chip " + (filter === f ? "chip-active" : "")} onClick={() => setFilter(f)}>
            {f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
      >
        <p className="muted mb-2 text-[13px]">Perch never posts for you. Copy a draft or open the X composer, post it yourself, then mark it published.</p>
        {visible.length === 0 ? (
          <Empty>No drafts in this view.</Empty>
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {visible.map((d) => (
              <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 py-3" style={{ borderColor: "var(--border)" }}>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="chip">{d.status}</span>
                    {d.preflight_score !== null && <span className="muted">Pre-flight {d.preflight_score}/100</span>}
                    {d.planned_at && <span className="muted">Planned {fmtDate(d.planned_at)}</span>}
                    {d.source_url && <span className="muted">{d.angle === "quote" ? "Quote of" : "First reply:"} {d.source_url}</span>}
                  </div>
                  <p className="whitespace-pre-wrap">{d.body}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="btn" onClick={() => onEditDraft(d.id)}>
                    <PenLine size={14} /> Edit
                  </button>
                  <button className="btn" onClick={() => void copy(d)}>
                    <Copy size={14} /> {copied === d.id ? "Copied" : "Copy"}
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      void navigator.clipboard.writeText(d.body).catch(() => undefined);
                      void openExternal(xComposerUrl(d.body));
                    }}
                  >
                    <ExternalLink size={14} /> Open X Composer
                  </button>
                  {d.status !== "published" && (
                    <>
                      {d.status === "draft" && (
                        <button className="btn" onClick={() => void drafts.save({ id: d.id, status: "ready", updated_at: new Date().toISOString() })}>Ready</button>
                      )}
                      <button className="btn btn-primary" onClick={() => void markPublished(d)}>
                        <CheckCircle2 size={14} /> Mark published
                      </button>
                    </>
                  )}
                  <button className="btn btn-danger" aria-label="Delete draft" onClick={() => void drafts.remove(d.id)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="“Why?” reply queue">
        <p className="muted mb-2 text-[13px]">Queue question-led replies you want to write. Each one you finish counts toward today's reply cap.</p>
        <div className="mb-3 flex flex-wrap gap-2">
          <input className="input flex-1 min-w-[220px]" placeholder="e.g. Reply to @someone: Why did that change after 2020?" value={whyText} onChange={(e) => setWhyText(e.target.value)} onKeyDown={(e) => {
            if (e.key === "Enter" && whyText.trim()) {
              saveWhy([...why, { id: String(Date.now()), text: whyText.trim(), done: false }]);
              setWhyText("");
            }
          }} />
          <button className="btn btn-primary" onClick={() => {
            if (!whyText.trim()) return;
            saveWhy([...why, { id: String(Date.now()), text: whyText.trim(), done: false }]);
            setWhyText("");
          }}>
            <HelpCircle size={14} /> Add
          </button>
        </div>
        {why.length === 0 ? (
          <Empty>No queued replies.</Empty>
        ) : (
          <ul className="space-y-2">
            {why.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-[13px]" style={{ borderColor: "var(--border)" }}>
                <span className={w.done ? "muted line-through" : ""}>{w.text}</span>
                <span className="flex gap-2">
                  {!w.done && (
                    <button className="btn" onClick={() => { saveWhy(why.map((x) => (x.id === w.id ? { ...x, done: true } : x))); void setReplies(replies + 1); }}>Done (+1 reply)</button>
                  )}
                  <button className="btn btn-danger" aria-label="Remove" onClick={() => saveWhy(why.filter((x) => x.id !== w.id))}>
                    <Trash2 size={14} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
