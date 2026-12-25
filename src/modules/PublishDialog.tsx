import { useState } from "react";
import { ExternalLink, Send, TriangleAlert } from "lucide-react";
import { Notice, errorMessage } from "../components/ui";
import { VisualThumb } from "../components/VisualThumb";
import { activeChannel } from "../lib/channels/xAdapter";
import { isVisualFile } from "../lib/draftVisual";
import { copyAndOpenComposer, directPlan, publishDraftToX, type DirectResult } from "../lib/publish";
import { spacingConflict, gapLabel, type RhythmData } from "../lib/rhythmView";
import { openExternal } from "../lib/storage";
import { placeholders } from "../lib/templates";
import type { Draft } from "../lib/types";
import { Dialog } from "./RhythmDialogs";

/** Shows exactly what goes to X and posts only after the button here is pressed. The draft must be saved already. */
export function PublishDialog({ draft, data, onDone, onClose }: { draft: Draft; data: Pick<RhythmData, "drafts" | "posts">; onDone?: (r: DirectResult) => void; onClose: () => void }) {
  // The post list changes while this is open, so the preview keeps the draft it was opened with.
  const [shown] = useState(draft);
  const plan = directPlan(shown);
  const [reply, setReply] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DirectResult | null>(null);
  const [conflict] = useState(() => spacingConflict(Date.now(), { drafts: [], posts: data.posts }));
  const chars = activeChannel.countChars(shown.body);
  const blanks = placeholders(shown.body);
  const visual = isVisualFile(shown.visual_path);

  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await publishDraftToX(shown.id, { firstReply: reply });
      setResult(r);
      onDone?.(r);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <Dialog title="Published to X" onClose={onClose}>
        <p>Your post is live and your 2-hour audition window has started.</p>
        {result.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
        <div className="rh-dialog-foot">
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-primary" onClick={() => void openExternal(result.url)}><ExternalLink size={14} /> View on X</button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Publish this to X now?" onClose={() => !busy && onClose()}>
      <p className="muted">It goes out right away on the X account your credentials belong to.</p>
      <div className="px-preview">
        <p>{plan.post.text}</p>
        <span className="muted tabular-nums">{chars} / {activeChannel.limits.standard}</span>
      </div>
      {plan.post.quote_tweet_id && <p className="px-line">Quotes <span className="truncate">{shown.source_url}</span></p>}
      {plan.firstReply && (
        <label className="px-line">
          <input type="checkbox" checked={reply} onChange={(e) => setReply(e.target.checked)} disabled={busy} />
          <span>Also post this as the first reply: <strong>{plan.firstReply}</strong></span>
        </label>
      )}
      {blanks.length > 0 && <Notice tone="bad">Fill in the template first: {blanks.slice(0, 3).join(", ")}</Notice>}
      {plan.quoteMissing && <Notice tone="warn">This is a quote draft without a linked X post, so it goes out as a normal post.</Notice>}
      {conflict && <Notice tone="warn">Your last post was {gapLabel(conflict.gapMs)} ago. Posts less than {activeChannel.spacingHours} hours apart compete in the same feeds.</Notice>}
      {chars > activeChannel.limits.standard && <Notice tone="warn">Over {activeChannel.limits.standard} characters. X accepts this only from Premium accounts.</Notice>}
      {visual && (
        <div className="px-visual">
          <VisualThumb path={shown.visual_path} />
          <p><TriangleAlert size={13} /> The image is not sent. To post with it, use Copy &amp; Open X Composer and add the PNG there.</p>
        </div>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="rh-dialog-foot">
        <button className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="btn" disabled={busy} onClick={() => void copyAndOpenComposer(shown).then(onClose, (e: unknown) => setError(errorMessage(e)))}><ExternalLink size={14} /> Copy &amp; Open X Composer</button>
        <button className="btn btn-primary" disabled={busy || blanks.length > 0} onClick={() => void publish()}><Send size={14} /> {busy ? "Publishing…" : visual ? "Publish text only" : "Publish now"}</button>
      </div>
    </Dialog>
  );
}
