import { useMemo, useState } from "react";
import { Bookmark, Check, ExternalLink, Lightbulb, MessageCircleReply, Plus, RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import { Empty, Notice, errorMessage } from "../components/ui";
import { useNow, useReplyRadar } from "../lib/hooks";
import { convertRadarToIdea, pullRadar, usePullState } from "../lib/engage";
import { deleteReplyRadar, openExternal, updateReplyRadarStatus, upsertReplyRadar } from "../lib/storage";
import { RADAR_KINDS, gapLabel, radarFromText, radarScore, radarTime, rankRadar } from "../lib/rhythmView";
import { compactNumber, fitTone } from "../lib/scoutView";
import type { RadarItem, RadarKind, RadarStatus } from "../lib/types";
import { ConfirmDelete } from "./RhythmDialogs";

const STATUSES: { id: RadarStatus; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "saved", label: "Saved" },
  { id: "resolved", label: "Resolved" },
  { id: "converted", label: "Ideas" },
];

export function EngageRadar({ kind, onKind, onReplied }: { kind: RadarKind; onKind: (k: RadarKind) => void; onReplied: () => Promise<unknown> }) {
  const radar = useReplyRadar();
  const pull = usePullState();
  const now = useNow(30_000);
  const [status, setStatus] = useState<RadarStatus>("open");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const meta = RADAR_KINDS.find((k) => k.id === kind) ?? RADAR_KINDS[0];
  const items = useMemo(() => rankRadar(radar.rows, { kind, status }, now), [radar.rows, kind, status, now]);
  const count = (k: RadarKind, s: RadarStatus) => radar.rows.filter((r) => r.kind === k && r.status === s).length;

  const guard = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const add = () =>
    guard(async () => {
      const item = radarFromText(text, kind);
      if (!item) return;
      const saved = await upsertReplyRadar(item);
      setText("");
      if (saved.status !== status) setStatus(saved.status);
    });

  return (
    <div className="rh-engage">
      <section className="panel sc-bar">
        <div className="sc-bar-controls">
          <div className="sc-chips" role="tablist" aria-label="Radar">
            {RADAR_KINDS.map((k) => (
              <button key={k.id} role="tab" aria-selected={kind === k.id} className={"sc-chip plan-tone-" + k.tone + (kind === k.id ? " sc-chip-on" : "")} onClick={() => onKind(k.id)}>
                {k.label} <span className="sc-chip-count">{count(k.id, "open")}</span>
              </button>
            ))}
          </div>
          <div className="seg rh-push" role="group" aria-label="Status">
            {STATUSES.map((s) => (
              <button key={s.id} aria-pressed={status === s.id} className={"seg-btn " + (status === s.id ? "seg-btn-active" : "")} onClick={() => setStatus(s.id)}>{s.label}</button>
            ))}
          </div>
        </div>
        <div className="rh-add">
          <input
            className="input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void add()}
            placeholder={kind === "why_queue" ? "Reply to @someone: Why did that change after 2020?" : "Paste an X link and what the post says"}
            aria-label={"Add to " + meta.label}
          />
          <button className="btn" disabled={!text.trim()} onClick={() => void add()}><Plus size={14} /> Add</button>
          {kind !== "why_queue" && (
            <button className="btn btn-primary" disabled={pull.busy !== null} onClick={() => void pullRadar(kind)} title="Uses Grok Live X Search with your xAI key">
              {pull.busy === kind ? <RefreshCw size={14} className="animate-spin" /> : <Sparkles size={14} />} {pull.busy === kind ? "Searching X…" : kind === "audition_reply" ? "Check replies with Grok" : "Find targets with Grok"}
            </button>
          )}
        </div>
      </section>
      {(error || radar.error) && <Notice tone="bad">{error ?? radar.error}</Notice>}
      {pull.error && <Notice tone="warn">{pull.error}</Notice>}
      {pull.message && <Notice tone="ok">{pull.message}</Notice>}
      {items.length === 0 ? (
        <section className="panel"><Empty>{radar.loading ? "Loading…" : status === "open" ? meta.empty : "Nothing here yet."}</Empty></section>
      ) : (
        <ul className="rh-radar">
          {items.map((item) => <RadarCard key={item.id} item={item} now={now} guard={guard} onReplied={onReplied} />)}
        </ul>
      )}
    </div>
  );
}

function RadarCard({ item, now, guard, onReplied }: { item: RadarItem; now: number; guard: (work: () => Promise<unknown>) => Promise<void>; onReplied: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const score = radarScore(item, now);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    await guard(work);
    setBusy(false);
  };
  const to = (status: RadarStatus) => () => void run(() => updateReplyRadarStatus(item.id, status));
  const age = Math.max(0, now - radarTime(item, now));
  const active = item.status === "open" || item.status === "saved";
  return (
    <li className="panel rh-radar-card">
      {item.kind !== "why_queue" && (
        <div className={"sc-fit plan-tone-" + fitTone(score)} title="Ranked by author size and how fresh the post is">
          <strong>{score}</strong>
          <span>rank</span>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="sc-card-head">
          {item.author_handle && <strong className="sc-author">{item.author_handle}</strong>}
          {item.author_followers > 0 && <span className="plan-pill plan-pill-indigo">{compactNumber(item.author_followers)} followers</span>}
          <span className="muted text-[12px] tabular-nums">{age >= 48 * 3600_000 ? Math.floor(age / 86400_000) + " days" : gapLabel(age)} {item.post_id ? "old" : "in queue"}</span>
        </div>
        <p className="sc-body">{item.excerpt}</p>
        {item.suggested_angle && <p className="sc-why"><strong>Angle:</strong> {item.suggested_angle}</p>}
        <div className="rh-actions">
          {item.post_url && <button className="studio-mini-btn rh-primary" onClick={() => void run(() => openExternal(item.post_url))}><ExternalLink size={12} /> Open on X</button>}
          {active ? (
            <>
              <button className="studio-mini-btn" disabled={busy} onClick={() => void run(async () => { await updateReplyRadarStatus(item.id, "resolved"); await onReplied(); })} title="Resolves this and adds 1 to today's reply count"><MessageCircleReply size={12} /> Replied, +1</button>
              <button className="studio-mini-btn" disabled={busy} onClick={to("resolved")} title="Resolve without counting a reply"><Check size={12} /> Resolve</button>
              {item.status === "open" && <button className="studio-mini-btn" disabled={busy} onClick={to("saved")}><Bookmark size={12} /> Save</button>}
              <button className="studio-mini-btn" disabled={busy} onClick={() => void run(() => convertRadarToIdea(item))}><Lightbulb size={12} /> Turn into Idea</button>
            </>
          ) : (
            <button className="studio-mini-btn" disabled={busy} onClick={to("open")}><RotateCcw size={12} /> Reopen</button>
          )}
          <span className="rh-push" />
          <ConfirmDelete label="Delete from radar" onDelete={() => void run(() => deleteReplyRadar(item.id))} />
        </div>
      </div>
    </li>
  );
}
