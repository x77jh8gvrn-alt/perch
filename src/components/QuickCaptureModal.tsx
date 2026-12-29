import { useEffect, useRef, useState } from "react";
import { Link2, X, Zap } from "lucide-react";
import { Notice, errorMessage } from "./ui";
import { PillarChips } from "./PillarChips";
import { ideaFromCapture } from "../lib/ideas";
import { quickCaptureShortcutActive, upsertIdea } from "../lib/storage";
import type { Pillar } from "../lib/plans";
import type { Idea } from "../lib/types";

export function QuickCaptureModal({ pillars, onClose, onSaved }: { pillars: Pillar[]; onClose: () => void; onSaved: (idea: Idea) => void }) {
  const [text, setText] = useState("");
  const [notes, setNotes] = useState("");
  const [pillar, setPillar] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [globalShortcut, setGlobalShortcut] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const idea = ideaFromCapture({ text, notes, pillar });

  useEffect(() => {
    textRef.current?.focus();
    void quickCaptureShortcutActive().then(setGlobalShortcut);
  }, []);

  const save = async () => {
    if (!idea || saving) return;
    setSaving(true);
    setError(null);
    try {
      onSaved(await upsertIdea(idea));
    } catch (e) {
      setError(errorMessage(e));
      setSaving(false);
    }
  };

  return (
    <div className="qc-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="qc-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Quick capture"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void save();
          }
        }}
      >
        <header className="qc-head">
          <span className="qc-badge"><Zap size={14} /></span>
          <h2>Quick capture</h2>
          <button className="icon-btn ml-auto" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </header>
        <textarea ref={textRef} className="input qc-text" rows={3} placeholder="Paste a post link or type a thought…" aria-label="Link or thought" value={text} onChange={(e) => setText(e.target.value)} />
        {idea?.source_url && (
          <p className="qc-link"><Link2 size={12} /> <span className="truncate">{idea.source_url}</span></p>
        )}
        {pillars.length > 0 && <PillarChips pillars={pillars} value={pillar} onChange={setPillar} />}
        <input className="input" placeholder="Notes (optional)" aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        {error && <Notice tone="bad">{error}</Notice>}
        <footer className="qc-foot">
          <span className="muted">{globalShortcut ? <><span className="kbd">⌥⇧P</span> opens this from any app</> : <><span className="kbd">⌥⇧P</span> opens this in Notegami</>}</span>
          <button className="btn btn-primary" disabled={!idea || saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save idea"} <span className="qc-key">⌘↵</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
