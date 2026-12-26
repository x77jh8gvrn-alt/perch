import { useState } from "react";
import { Check, CornerDownLeft, Pencil, RefreshCw, Sparkles } from "lucide-react";
import { LAB_STEPS, labStepState, type LabState } from "../lib/labFlow";
import { activeChannel } from "../lib/channels/xAdapter";
import { charCount } from "../lib/studioView";
import { placeholders } from "../lib/templates";
import { BODY_ANGLES, joinHook, type BodyDraft } from "../lib/writer";

/** Parts of the Idea & Hook Lab in 02 Studio: the step rail, the hook rows and the body cards. */

export function LabRail({ state }: { state: LabState }) {
  return (
    <ol className="lab-rail" aria-label="Steps">
      {LAB_STEPS.map((s) => {
        const at = labStepState(s.n, state);
        return (
          <li key={s.n} className={"lab-step lab-step-" + at} aria-current={at === "current" ? "step" : undefined}>
            <span className="lab-step-n">{at === "done" ? <Check size={11} aria-label="Done" /> : s.n}</span>
            <span className="lab-step-label">{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function HookRow({
  hook,
  n,
  selected,
  busy,
  writing,
  onChange,
  onPick,
  onFirstLine,
}: {
  hook: string;
  n: number;
  selected: boolean;
  /** Some AI answer is on its way. */
  busy: boolean;
  /** The bodies for this hook are being written. */
  writing: boolean;
  onChange: (text: string) => void;
  onPick: () => void;
  onFirstLine: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const empty = !hook.trim();
  return (
    <li className={"studio-hook " + (selected ? "studio-hook-selected" : "")}>
      <span className="studio-hook-num">{n}</span>
      {editing || empty ? (
        <input
          className="studio-hook-input"
          autoFocus={editing}
          value={hook}
          placeholder={"Hook " + n + ", or write your own"}
          aria-label={"Hook " + n}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            if (e.key === "Enter" && !empty && !busy) onPick();
          }}
        />
      ) : (
        <button className="studio-hook-text" disabled={busy} aria-pressed={selected} onClick={onPick} title="Pick this hook and write 3 bodies for it">
          {hook}
        </button>
      )}
      {selected && <span className="studio-selected-pill"><Check size={11} /> Selected</span>}
      {!empty && (
        <>
          <button className="studio-icon-btn" onClick={() => setEditing(true)} aria-label={"Edit hook " + n} title="Edit this hook"><Pencil size={13} /></button>
          <button className="studio-icon-btn" onClick={onFirstLine} aria-label={"Use hook " + n + " as first line"} title="Use only as the first line of the post"><CornerDownLeft size={13} /></button>
          <button className="studio-mini-btn studio-mini-ai" disabled={busy} onClick={onPick} title="Write 3 bodies for this hook">
            <Sparkles size={12} /> {writing ? "Writing…" : "Generate 3 bodies"}
          </button>
        </>
      )}
    </li>
  );
}

export function BodyCards({
  bodies,
  hook,
  hookNumber,
  busy,
  writing,
  used,
  onUse,
  onRegenerate,
}: {
  bodies: BodyDraft[];
  hook: string;
  hookNumber: number;
  busy: boolean;
  writing: boolean;
  /** The body that is in the composer now. */
  used: BodyDraft | null;
  onUse: (b: BodyDraft) => void;
  onRegenerate: () => void;
}) {
  const limit = activeChannel.limits.standard;
  return (
    <section className="lab-bodies" aria-label="3 bodies" aria-busy={writing}>
      <div className="studio-hooks-head">
        <div className="min-w-0">
          <span className="studio-hooks-title">3 Bodies → Pick 1</span>
          <span className="studio-hooks-sub">· written for hook #{hookNumber}</span>
        </div>
        <button className="studio-mini-btn studio-mini-ai" disabled={busy} onClick={onRegenerate} title="Write 3 new bodies for the same hook">
          <RefreshCw size={12} /> {writing ? "Writing…" : "Regenerate"}
        </button>
      </div>
      <div className="lab-body-grid">
        {BODY_ANGLES.map((a) => {
          const b = writing ? undefined : bodies.find((x) => x.angle === a.id);
          if (!writing && !b) return null;
          const chars = b ? charCount(joinHook(hook, b.body)) : 0;
          return (
            <article key={a.id} className={"lab-body lab-body-" + a.id + " plan-tone-" + a.tone + (b && b === used ? " lab-body-used" : "")}>
              <header className="lab-body-head">
                <span className="lab-badge">{a.label}</span>
                {b && <span className={"lab-chars tabular-nums " + (chars > limit ? "lab-chars-over" : "")} title={"Characters with the hook" + (chars > limit ? ". Over " + limit + " needs a Premium long post" : "")}>{chars} / {limit}</span>}
              </header>
              {b ? (
                <p className="lab-body-text">{b.body}</p>
              ) : (
                <div className="lab-skeleton" aria-hidden><span /><span /><span /><span /></div>
              )}
              <footer className="lab-body-foot">
                <span className="muted">{b && placeholders(b.body).length > 0 ? "Has [brackets] to fill in" : a.goal}</span>
                <button className="lab-use" disabled={!b || busy} onClick={() => b && onUse(b)}>
                  {b && b === used ? <><Check size={12} /> In composer</> : "Use in composer"}
                </button>
              </footer>
            </article>
          );
        })}
      </div>
    </section>
  );
}
