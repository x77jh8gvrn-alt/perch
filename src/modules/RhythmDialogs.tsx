import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarPlus, CheckCircle2, ExternalLink, PenLine, Plus, Save, Send, Trash2, TriangleAlert, X } from "lucide-react";
import { Notice, errorMessage } from "../components/ui";
import { PillarTag } from "../components/PillarChips";
import { VisualThumb } from "../components/VisualThumb";
import { activeChannel } from "../lib/channels/xAdapter";
import { deletePostingSlot, upsertPostingSlot } from "../lib/storage";
import { WEEKDAYS, clock, gapLabel, presetSlots, type SlotOccurrence, type SpacingConflict } from "../lib/rhythmView";
import { draftPillar, toLocalInput } from "../lib/studioView";
import type { Pillar } from "../lib/plans";
import type { Draft, PostingSlot } from "../lib/types";

export function whenLabel(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) + " " + clock(ms);
}

export function Dialog({ title, onClose, children, wide = false }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="qc-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={"qc-modal rh-modal " + (wide ? "rh-modal-wide" : "")} role="dialog" aria-modal="true" aria-labelledby="rh-dialog-title" tabIndex={-1}>
        <header className="qc-head">
          <h2 id="rh-dialog-title">{title}</h2>
          <button className="icon-btn rh-close" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </header>
        {children}
      </div>
    </div>
  );
}

/** Asks once more before deleting. */
export function ConfirmDelete({ label, onDelete }: { label: string; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  return sure ? (
    <button className="studio-mini-btn rh-danger" onClick={onDelete} onBlur={() => setSure(false)} autoFocus>Delete?</button>
  ) : (
    <button className="icon-btn" onClick={() => setSure(true)} aria-label={label} title={label}><Trash2 size={13} /></button>
  );
}

export interface PendingPlace {
  draft: Draft;
  at: number;
  conflict: SpacingConflict;
  next: SlotOccurrence | null;
}

export function SpacingWarning({ pending, onPlace, onClose }: { pending: PendingPlace; onPlace: (at: number) => void; onClose: () => void }) {
  const { at, conflict, next } = pending;
  const hours = activeChannel.spacingHours;
  return (
    <Dialog title={<span className="rh-warn-title"><TriangleAlert size={16} /> {hours}-hour spacing warning</span>} onClose={onClose}>
      <p>
        <strong>{whenLabel(at)}</strong> is {conflict.gapMs < 60_000 ? "the same time as" : gapLabel(conflict.gapMs) + (conflict.at < at ? " after" : " before")} your {conflict.kind} post at {whenLabel(conflict.at)}.
        Posts less than {hours} hours apart compete in the same feeds.
      </p>
      <blockquote className="rh-quote">{conflict.text}</blockquote>
      <div className="rh-dialog-foot">
        <button className="btn" onClick={() => onPlace(at)}>Schedule anyway</button>
        {next ? (
          <button className="btn btn-primary" onClick={() => onPlace(next.at)}><CalendarPlus size={14} /> Use next clear slot, {whenLabel(next.at)}</button>
        ) : (
          <span className="muted text-[12px]">No clear slot in the next four weeks.</span>
        )}
      </div>
    </Dialog>
  );
}

export function SlotPicker({ at, drafts, pillars, onPick, onWrite, onClose }: { at: number; drafts: Draft[]; pillars: Pillar[]; onPick: (d: Draft) => void; onWrite: () => void; onClose: () => void }) {
  return (
    <Dialog title={"Schedule for " + whenLabel(at)} onClose={onClose}>
      {drafts.length === 0 ? (
        <p className="muted">No unscheduled drafts. Write one for this slot in Studio.</p>
      ) : (
        <ul className="rh-picker">
          {drafts.map((d) => (
            <li key={d.id}>
              <button onClick={() => onPick(d)}>
                <span className="rh-clamp">{d.body}</span>
                <span className="rh-meta"><DraftStatusPill draft={d} />{draftPillar(d) && <PillarTag name={draftPillar(d) as string} pillars={pillars} />}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="rh-dialog-foot">
        <button className="btn btn-primary" onClick={onWrite}><PenLine size={14} /> Write in Studio</button>
      </div>
    </Dialog>
  );
}

export function DraftStatusPill({ draft }: { draft: Pick<Draft, "status"> }) {
  const [label, tone] = draft.status === "ready" ? ["Ready", "emerald"] : draft.status === "published" ? ["Published", "cyan"] : ["Draft", "amber"];
  return <span className={"plan-pill plan-pill-" + tone}>{label}</span>;
}

export interface DraftActions {
  /** Saves the text and status. Resolves to the saved draft. */
  save: (d: Draft, patch: Partial<Draft>) => Promise<Draft>;
  place: (d: Draft, at: number) => void;
  nextClear: (d: Draft) => void;
  unschedule: (d: Draft) => Promise<unknown>;
  compose: (d: Draft) => Promise<unknown>;
  /** Opens the confirmation for direct publishing. Missing unless it is switched on and set up. */
  direct?: (d: Draft) => void;
  publish: (d: Draft) => Promise<unknown>;
  remove: (d: Draft) => Promise<unknown>;
  edit: (d: Draft) => void;
}

export function DraftDialog({ draft, times, actions, onClose }: { draft: Draft; times: (string | null)[]; actions: DraftActions; onClose: () => void }) {
  const [body, setBody] = useState(draft.body);
  const [when, setWhen] = useState(draft.planned_at ? toLocalInput(draft.planned_at) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const planned = when ? new Date(when) : null;
  const check = activeChannel.preflight(body, { publishedAt: times, plannedAt: planned });
  const chars = activeChannel.countChars(body);
  const initialWhen = draft.planned_at ? toLocalInput(draft.planned_at) : "";

  /** Every exit saves the edited text first, so nothing typed here is lost. */
  const exit = async (then: (d: Draft) => unknown, status?: Draft["status"]) => {
    if (!body.trim()) return setError("The draft is empty.");
    setBusy(true);
    setError(null);
    try {
      const patch: Partial<Draft> = { ...(status ? { status } : {}) };
      if (body !== draft.body) Object.assign(patch, { body, preflight_score: check.score, preflight_flags: JSON.stringify(check.flags) });
      const saved = Object.keys(patch).length ? await actions.save(draft, patch) : draft;
      await then(saved);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const saveTime = (d: Draft) => {
    if (when === initialWhen) return;
    if (!planned || Number.isNaN(planned.getTime())) return actions.unschedule(d);
    if (planned.getTime() <= Date.now()) throw new Error("Pick a time in the future.");
    actions.place(d, planned.getTime());
  };

  return (
    <Dialog title={<>Draft <DraftStatusPill draft={draft} /></>} onClose={onClose} wide>
      <VisualThumb path={draft.visual_path} className="vis-thumb-lg" />
      <textarea className="input rh-draft-text" value={body} onChange={(e) => setBody(e.target.value)} aria-label="Draft text" autoFocus />
      <div className="rh-draft-row">
        <label className="rh-when">Planned <input type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        {when && <button className="studio-mini-btn" onClick={() => setWhen("")}>Clear time</button>}
        <span className="muted tabular-nums rh-push">{chars} / {activeChannel.limits.standard} · Pre-flight {check.score}</span>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="rh-dialog-foot">
        <button className="btn" disabled={busy} onClick={() => void exit(saveTime)}><Save size={14} /> Save draft</button>
        <button className="btn" disabled={busy} onClick={() => void exit(actions.nextClear)}><CalendarPlus size={14} /> Add to next clear slot</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => void exit(actions.compose)}><ExternalLink size={14} /> Copy &amp; Open X Composer</button>
        {actions.direct && <button className="btn px-btn" disabled={busy} onClick={() => void exit((d) => actions.direct?.(d))}><Send size={14} /> Publish directly to X</button>}
        <button className="btn" disabled={busy} onClick={() => void exit(actions.publish)}><CheckCircle2 size={14} /> Mark published</button>
      </div>
      <div className="rh-dialog-sub">
        {draft.status === "draft" && <button className="studio-mini-btn" disabled={busy} onClick={() => void exit(saveTime, "ready")}>Mark ready</button>}
        <button className="studio-mini-btn" disabled={busy} onClick={() => void exit(actions.edit)}><PenLine size={12} /> Open in Studio</button>
        <span className="rh-push" />
        <ConfirmDelete label="Delete draft" onDelete={() => void actions.remove(draft).then(onClose, (e: unknown) => setError(errorMessage(e)))} />
      </div>
    </Dialog>
  );
}

export function PauseDialog({ days, onPause, onClose }: { days: number; onPause: (weeks: number) => void; onClose: () => void }) {
  return (
    <Dialog title="Pause your streak" onClose={onClose}>
      <p className="muted">{days ? "Your " + days + "-day streak stays as it is" : "Paused days do not count against you"}, starting today. You can resume at any time.</p>
      <div className="rh-weeks">
        {[1, 2, 3, 4].map((w) => <button key={w} className="btn" onClick={() => onPause(w)}>{w} week{w > 1 ? "s" : ""}</button>)}
      </div>
    </Dialog>
  );
}

/** Day and time filled in when another tab opens the slot manager. */
export interface SlotSeed {
  weekday?: number;
  time_hhmm?: string;
}

export function SlotManager({ slots, pillars, adding, initial, onClose }: { slots: PostingSlot[]; pillars: Pillar[]; adding: boolean; initial?: SlotSeed | null; onClose: () => void }) {
  const [days, setDays] = useState<number[]>(initial?.weekday === undefined ? [] : [initial.weekday]);
  const [time, setTime] = useState(initial?.time_hhmm ?? "09:00");
  const [label, setLabel] = useState("");
  const [pillar, setPillar] = useState("");
  const [error, setError] = useState<string | null>(null);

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
      if (!days.length) throw new Error("Pick at least one day.");
      const fresh = days.filter((d) => !slots.some((s) => s.weekday === d && s.time_hhmm === time));
      if (!fresh.length) throw new Error("There is already a slot at " + time + (days.length > 1 ? " on those days." : " on that day."));
      for (const weekday of fresh) await upsertPostingSlot({ weekday, time_hhmm: time, label: label.trim(), pillar });
      setDays([]);
      setLabel("");
    });
  const presets = presetSlots(slots);
  const applyPresets = () =>
    guard(async () => {
      for (const p of presets) await upsertPostingSlot(p);
    });
  const change = (s: PostingSlot, patch: Partial<PostingSlot>) => void guard(() => upsertPostingSlot({ id: s.id, ...patch }));
  const PillarSelect = ({ value, onChange, name }: { value: string; onChange: (v: string) => void; name: string }) => (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label={name}>
      <option value="">Any pillar</option>
      {[...new Set([...pillars.map((p) => p.name), value])].filter(Boolean).map((p) => <option key={p} value={p}>{p}</option>)}
    </select>
  );

  return (
    <Dialog title="Posting slots" onClose={onClose} wide>
      <p className="muted text-[12.5px]">Slots repeat every week in your Mac's local time. Keep them at least {activeChannel.spacingHours} hours apart.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      <form className="rh-slot-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <div className="sc-chips" role="group" aria-label="Days">
          {WEEKDAYS.map((d, i) => (
            <button type="button" key={d} className={"sc-chip plan-tone-indigo " + (days.includes(i) ? "sc-chip-on" : "")} aria-pressed={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>{d}</button>
          ))}
          <button type="button" className="sc-chip plan-tone-slate" onClick={() => setDays(days.length === 7 ? [] : WEEKDAYS.map((_, i) => i))}>{days.length === 7 ? "Clear" : "Every day"}</button>
        </div>
        <div className="rh-slot-fields">
          <input type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" required autoFocus={adding} />
          <input className="input" placeholder="Label (optional)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Label" />
          {PillarSelect({ value: pillar, onChange: setPillar, name: "Pillar" })}
          <button className="btn btn-primary"><Plus size={14} /> Add slot</button>
        </div>
      </form>
      {slots.length === 0 ? (
        <div className="rh-preset">
          <span>No slots yet. A common start is 09:00 and 18:30 every day.</span>
          <button className="btn" onClick={() => void applyPresets()}>Use 09:00 and 18:30</button>
        </div>
      ) : (
        <ul className="rh-slot-list">
          {slots.map((s) => (
            <li key={s.id} className={s.enabled ? "" : "rh-slot-off"}>
              <button type="button" role="switch" aria-checked={Boolean(s.enabled)} aria-label={WEEKDAYS[s.weekday] + " " + s.time_hhmm + " enabled"} className="switch" onClick={() => change(s, { enabled: s.enabled ? 0 : 1 })} />
              <strong>{WEEKDAYS[s.weekday]}</strong>
              <input key={s.time_hhmm} type="time" className="input" defaultValue={s.time_hhmm} aria-label={WEEKDAYS[s.weekday] + " time"} onBlur={(e) => { if (e.target.value && e.target.value !== s.time_hhmm) change(s, { time_hhmm: e.target.value }); }} />
              <input key={"l" + s.label} className="input" defaultValue={s.label} placeholder="Label" aria-label={WEEKDAYS[s.weekday] + " " + s.time_hhmm + " label"} onBlur={(e) => { if (e.target.value.trim() !== s.label) change(s, { label: e.target.value.trim() }); }} />
              {PillarSelect({ value: s.pillar, onChange: (v) => change(s, { pillar: v }), name: WEEKDAYS[s.weekday] + " " + s.time_hhmm + " pillar" })}
              <button className="icon-btn" onClick={() => void guard(() => deletePostingSlot(s.id))} aria-label={"Delete " + WEEKDAYS[s.weekday] + " " + s.time_hhmm} title="Delete slot. Planned drafts keep their time."><Trash2 size={13} /></button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
