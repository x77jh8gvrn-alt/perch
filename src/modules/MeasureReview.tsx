import { useState } from "react";
import { ChevronLeft, ChevronRight, ClipboardCheck, Download, Plus, Target, X } from "lucide-react";
import { fmtDate, fmtNum } from "../components/ui";
import { useNow, type useRows } from "../lib/hooks";
import { downloadText } from "../lib/storage";
import { weekStart } from "../lib/analytics";
import { buildReviewMarkdown } from "../lib/review";
import { defaultReviewWeek, quoteLine, shiftWeek, weekReview, type V2Link } from "../lib/measureView";
import { dayFrom } from "../lib/rhythmView";
import type { BatchReview, PublishedPost, Verdict } from "../lib/types";
import { SectionHead, V2Badge } from "./MeasureParts";

const VERDICTS: { id: Verdict; label: string; tone: string; hint: string }[] = [
  { id: "repeat", label: "Repeat", tone: "emerald", hint: "What worked and gets done again" },
  { id: "fix", label: "Fix", tone: "amber", hint: "Good idea, weak execution" },
  { id: "stop", label: "Stop", tone: "slate", hint: "What to drop next week" },
];

const dayLabel = (day: string) => new Date(day + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** Repeat / Fix / Stop. Reads and writes batch_reviews, the same table as perch-cli review. */
export function SundayReview({ posts, reviews, median, links }: { posts: PublishedPost[]; reviews: ReturnType<typeof useRows<BatchReview>>; median: number; links: Map<number, V2Link<PublishedPost>> }) {
  const now = useNow(60_000);
  const [picked, setPicked] = useState<string | null>(null);
  const current = weekStart(new Date(now));
  const week = picked ?? defaultReviewWeek(reviews.rows, now);
  const view = weekReview(week, posts, reviews.rows);
  const verdictOf = (id: number) => reviews.rows.find((r) => r.week_start === week && r.post_id === id);
  const created_at = () => new Date().toISOString();

  const tag = (id: number, verdict: Verdict) => {
    const old = verdictOf(id);
    return reviews.save({ ...(old ? { id: old.id } : { profile_id: 1, week_start: week, post_id: id, note: null }), verdict, created_at: created_at() });
  };
  const addNote = (verdict: BatchReview["verdict"], note: string) => reviews.save({ profile_id: 1, week_start: week, post_id: null, verdict, note, created_at: created_at() });
  /** An emptied note is removed. */
  const editNote = (r: BatchReview, note: string) => (note === (r.note ?? "") ? undefined : note ? reviews.save({ id: r.id, note }) : reviews.remove(r.id));

  return (
    <section className="panel ms-section" aria-label="Sunday Batch Review">
      <SectionHead icon={<ClipboardCheck size={14} />} title="Sunday Batch Review" note={dayLabel(week) + " to " + dayLabel(dayFrom(week, 6))}>
        <button className="icon-btn" onClick={() => setPicked(shiftWeek(week, -1))} aria-label="Previous week"><ChevronLeft size={15} /></button>
        <button className="icon-btn" disabled={week >= current} onClick={() => setPicked(shiftWeek(week, 1))} aria-label="Next week"><ChevronRight size={15} /></button>
        <button className="studio-mini-btn" onClick={() => downloadText("notegami-review-" + week + ".md", buildReviewMarkdown(week, view.posts, reviews.rows, median), "text/markdown")}><Download size={12} /> Export Markdown</button>
      </SectionHead>

      <div className="ms-verdicts" key={week}>
        {VERDICTS.map((v) => (
          <div key={v.id} className={"ms-verdict plan-tone-" + v.tone}>
            <h3><span className="sc-dot" /> {v.label} <span className="muted">{v.hint}</span></h3>
            {view.notes.filter((n) => n.verdict === v.id).map((n) => (
              <div key={n.id} className="ms-note">
                <textarea key={n.note} className="input" rows={Math.min(5, Math.ceil((n.note?.length ?? 0) / 44) || 1)} defaultValue={n.note ?? ""} aria-label={v.label + " note"} onBlur={(e) => void editNote(n, e.target.value.trim())} />
                <button className="icon-btn" onClick={() => void reviews.remove(n.id)} aria-label="Delete note"><X size={13} /></button>
              </div>
            ))}
            <AddLine label={"Add to " + v.label} onAdd={(t) => addNote(v.id, t)} />
          </div>
        ))}
      </div>

      <label className="ms-focus-row" key={"f" + week}>
        <span><Target size={13} /> Focus for next week</span>
        <input key={view.focus?.note ?? ""} className="input" defaultValue={view.focus?.note ?? ""} placeholder="One thing to get right" onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} onBlur={(e) => {
          const t = e.target.value.trim();
          if (view.focus) void editNote(view.focus, t);
          else if (t) void addNote("focus", t);
        }} />
      </label>

      {view.posts.length === 0 ? (
        <p className="muted ms-none">No posts logged for this week.</p>
      ) : (
        <ul className="ms-review-posts">
          {view.posts.map((p) => {
            const r = verdictOf(p.id);
            return (
              <li key={p.id}>
                <div className="ms-review-top">
                  <p>{quoteLine(p.body, 130)} <span className="muted">{fmtDate(p.published_at)}, {fmtNum(p.views)} views</span> <V2Badge link={links.get(p.id)} /></p>
                  <div className="sc-chips" role="group" aria-label="Verdict">
                    {VERDICTS.map((v) => (
                      <button key={v.id} className={"sc-chip plan-tone-" + v.tone + (r?.verdict === v.id ? " sc-chip-on" : "")} aria-pressed={r?.verdict === v.id} onClick={() => void tag(p.id, v.id)}>{v.label}</button>
                    ))}
                  </div>
                </div>
                {r && <input key={r.note} className="input" placeholder="Why? (optional)" aria-label="Verdict note" defaultValue={r.note ?? ""} onBlur={(e) => { const t = e.target.value.trim(); if (t !== (r.note ?? "")) void reviews.save({ id: r.id, note: t || null }); }} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function AddLine({ label, onAdd }: { label: string; onAdd: (text: string) => Promise<unknown> }) {
  const [text, setText] = useState("");
  return (
    <form className="ms-add" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void onAdd(text.trim()).then(() => setText("")); }}>
      <input className="input" value={text} placeholder={label + "…"} aria-label={label} onChange={(e) => setText(e.target.value)} />
      <button className="icon-btn" disabled={!text.trim()} aria-label={label}><Plus size={14} /></button>
    </form>
  );
}
