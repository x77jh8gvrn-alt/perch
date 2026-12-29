import { Check, ExternalLink, FlaskConical, Repeat, ShieldAlert } from "lucide-react";
import { PillarTag } from "../components/PillarChips";
import { openExternal } from "../lib/storage";
import { GLOBAL_SCOPE, POLARITIES, TRIGGER_LABEL, evidencePost, evidenceUrl, isGlobal, type RuleDraft } from "../lib/learningMemory";
import { quoteLine } from "../lib/measureView";
import type { Pillar } from "../lib/plans";
import type { LearningRule, PublishedPost, RuleConfidence, RulePolarity, RuleTrigger } from "../lib/types";

const ICON = { avoid: ShieldAlert, repeat: Repeat, experiment: FlaskConical };

export function PolarityBadge({ polarity }: { polarity: RulePolarity }) {
  const p = POLARITIES.find((x) => x.id === polarity) ?? POLARITIES[0];
  const Icon = ICON[p.id];
  return <span className={"sc-badge plan-tone-" + p.tone}><Icon size={11} /> {p.label}</span>;
}

export function ConfidenceBadge({ confidence }: { confidence: RuleConfidence }) {
  if (confidence === "proven") return <span className="sc-badge plan-tone-violet" title="Backed by 2 or more posts, so it goes to the AI first"><Check size={11} /> Proven</span>;
  if (confidence === "emerging") return <span className="sc-badge plan-tone-slate" title="Backed by one post so far. A second one makes it proven">Emerging</span>;
  return <span className="sc-badge plan-tone-slate mem-retired" title="Kept, but no longer used in Studio">Retired</span>;
}

export function ScopePill({ scope, pillars }: { scope: string; pillars: Pillar[] }) {
  return isGlobal(scope) ? <span className="sc-tag plan-tone-indigo"><span className="sc-dot" /> Global</span> : <PillarTag name={scope} pillars={pillars} />;
}

/** One post behind a rule. Opens it on X when there is a link. */
export function EvidenceLink({ evidence, posts, label }: { evidence: string; posts: PublishedPost[]; label?: string }) {
  const url = evidenceUrl(evidence, posts);
  const post = evidencePost(evidence, posts);
  const text = label ?? (post?.body ? quoteLine(post.body, 42) : url ? "Post on X" : "Post #" + evidence);
  if (!url) return <span className="mem-evidence muted" title="This post has no X link in Notegami yet">{text}</span>;
  return (
    <button type="button" className="mem-evidence rh-link" onClick={() => void openExternal(url)} title={(post?.body ? post.body.slice(0, 200) + "\n\n" : "") + url}>
      <span className="truncate">{text}</span> <ExternalLink size={11} />
    </button>
  );
}

export const EMPTY_RULE: RuleDraft = { polarity: "avoid", scope: GLOBAL_SCOPE, rule: "", rationale: "", trigger_type: "none", trigger_value: "" };

export const ruleReady = (d: RuleDraft) => d.rule.trim() !== "" && (d.trigger_type !== "keywords" || d.trigger_value.split(",").some((w) => w.trim()));

/** Every field of a rule. Memory Guard only checks Avoid rules, so other kinds have no trigger. */
export function RuleFields({ draft, onChange, pillars, autoFocus = false }: { draft: RuleDraft; onChange: (d: RuleDraft) => void; pillars: Pillar[]; autoFocus?: boolean }) {
  const set = (patch: Partial<RuleDraft>) => onChange({ ...draft, ...patch });
  const setPolarity = (polarity: RulePolarity) => set(polarity === "avoid" ? { polarity } : { polarity, trigger_type: "none", trigger_value: "" });
  const scopes = [...new Set([...pillars.map((p) => p.name), ...(isGlobal(draft.scope) ? [] : [draft.scope])])];
  return (
    <div className="mem-fields">
      <div className="seg" role="group" aria-label="Kind of rule">
        {POLARITIES.map((p) => (
          <button key={p.id} type="button" aria-pressed={draft.polarity === p.id} className={"seg-btn " + (draft.polarity === p.id ? "seg-btn-active" : "")} onClick={() => setPolarity(p.id)}>{p.label}</button>
        ))}
      </div>
      <textarea className="input" rows={2} value={draft.rule} onChange={(e) => set({ rule: e.target.value })} aria-label="Rule" placeholder="One clear instruction, for example: Tell fatherhood posts as a story, not a product warning" autoFocus={autoFocus} />
      <input className="input" value={draft.rationale} onChange={(e) => set({ rationale: e.target.value })} aria-label="Why" placeholder="Why? (optional)" />
      <div className="mem-fields-row">
        <label>
          <span className="label">Applies to</span>
          <select className="input" value={isGlobal(draft.scope) ? GLOBAL_SCOPE : draft.scope} onChange={(e) => set({ scope: e.target.value })}>
            <option value={GLOBAL_SCOPE}>Every post (global)</option>
            {scopes.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        {draft.polarity === "avoid" && (
          <label>
            <span className="label">Memory Guard warns on</span>
            <select className="input" value={draft.trigger_type} onChange={(e) => set({ trigger_type: e.target.value as RuleTrigger })}>
              {(Object.keys(TRIGGER_LABEL) as RuleTrigger[]).map((t) => <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>)}
            </select>
          </label>
        )}
      </div>
      {draft.trigger_type === "keywords" && (
        <input className="input" value={draft.trigger_value} onChange={(e) => set({ trigger_value: e.target.value })} aria-label="Banned words or phrases" placeholder="Comma-separated, for example: game changer, must-have" />
      )}
    </div>
  );
}

export const toDraft = (r: LearningRule): RuleDraft => ({ polarity: r.polarity, scope: r.scope, rule: r.rule, rationale: r.rationale, trigger_type: r.trigger_type, trigger_value: r.trigger_value });
