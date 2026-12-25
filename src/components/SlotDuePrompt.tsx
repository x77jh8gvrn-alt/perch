import { useState } from "react";
import { BellRing, CheckCircle2, Copy, ExternalLink, X } from "lucide-react";
import { copyAndOpenComposer, publishDraft } from "../lib/publish";
import { dismissDue, useDueDrafts } from "../lib/reminders";
import { clock } from "../lib/rhythmView";
import { errorMessage } from "./ui";
import type { Draft } from "../lib/types";

/** Shown on every tab when a planned slot arrives. Native notifications cannot carry these buttons. */
export function SlotDuePrompt() {
  const due = useDueDrafts();
  const [copied, setCopied] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = due[0];
  if (!d) return null;

  const run = (work: () => Promise<unknown>) => {
    setError(null);
    work().catch((e: unknown) => setError(errorMessage(e)));
  };
  const copy = async (draft: Draft) => {
    await navigator.clipboard.writeText(draft.body);
    setCopied(draft.id);
  };

  return (
    <aside className="rh-due" role="alert">
      <header>
        <BellRing size={15} />
        <strong>Time to post</strong>
        <span className="muted tabular-nums">{clock(new Date(d.planned_at as string).getTime())} slot{due.length > 1 ? " · " + (due.length - 1) + " more due" : ""}</span>
        <button className="icon-btn" onClick={() => dismissDue(d)} aria-label="Dismiss reminder" title="Dismiss"><X size={14} /></button>
      </header>
      <p>{d.body}</p>
      {error && <p className="rh-due-error">{error}</p>}
      <footer>
        <button className="studio-mini-btn" onClick={() => run(() => copy(d))}><Copy size={12} /> {copied === d.id ? "Copied" : "Copy"}</button>
        <button className="studio-mini-btn rh-primary" onClick={() => run(() => copyAndOpenComposer(d))}><ExternalLink size={12} /> Open X Composer</button>
        <button className="studio-mini-btn" onClick={() => run(() => publishDraft(d.id))}><CheckCircle2 size={12} /> Mark published</button>
      </footer>
    </aside>
  );
}
