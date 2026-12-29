import { useEffect, useRef, useState } from "react";
import { Plus, Save, Sparkles, X } from "lucide-react";
import { Notice, errorMessage, fmtDate } from "../components/ui";
import { useLocalSetting } from "../lib/hooks";
import { aiGenerate, grokPostStats, restoreLearningRule, secretExists, strengthenLearningRule, upsertLearningRule, upsertPostLearning } from "../lib/storage";
import { DIAGNOSIS_FIELDS, POST_MORTEM_SYSTEM, findSimilarRule, isActive, outcomeFor, parsePostMortem, postMortemPrompt, postRef, type DiagnosisKey, type RuleProposal } from "../lib/learningMemory";
import { aiNotSetUp } from "../lib/labFlow";
import type { Pillar } from "../lib/plans";
import type { GrowthPlan, LearningOutcome, LearningRule, PostLearning, Provider, PublishedPost } from "../lib/types";
import { Dialog } from "./RhythmDialogs";
import { PillarOptions } from "./MeasureLog";
import { EMPTY_RULE, PolarityBadge, RuleFields, ruleReady } from "./MemoryParts";

/** What a post-mortem is about: a logged post, a post read from its link, or a saved post-mortem. */
export interface PostMortemSubject {
  post: PublishedPost | null;
  learning: PostLearning | null;
  url: string;
  text: string;
  /** Set when someone else wrote the post. */
  author: string | null;
  views: number | null;
  likes?: number | null;
  replies?: number | null;
  published_at: string | null;
  /** Start the AI analysis right away. */
  analyze: boolean;
  note?: string;
}

const OUTCOMES: { id: LearningOutcome; label: string }[] = [
  { id: "flop", label: "Flop" },
  { id: "winner", label: "Winner" },
  { id: "note", label: "Lesson" },
];

interface Proposal extends RuleProposal {
  key: number;
  /** Save it as its own rule although a similar one exists. */
  separate: boolean;
}

export function PostMortemDialog({ subject, median, pillars, plan, rules, handle, onClose, onSaved }: {
  subject: PostMortemSubject;
  median: number;
  pillars: Pillar[];
  plan: GrowthPlan | null;
  rules: LearningRule[];
  handle: string;
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const { post, learning } = subject;
  const [provider] = useLocalSetting<Provider>("provider", "xai");
  const [model] = useLocalSetting<string>("model", "");
  const [ollamaUrl] = useLocalSetting<string>("ollamaUrl", "http://localhost:11434");
  // A saved post-mortem keeps the median it was judged by.
  const base = learning?.median_views || median;

  const [text, setText] = useState(subject.text);
  const [views, setViews] = useState(subject.views === null ? "" : String(subject.views));
  const [pillar, setPillar] = useState(learning?.pillar || post?.pillar || "");
  const [picked, setPicked] = useState<LearningOutcome | null>(learning?.outcome ?? null);
  const [diagnosis, setDiagnosis] = useState<Record<DiagnosisKey, string>>(() => Object.fromEntries(DIAGNOSIS_FIELDS.map((f) => [f.key, learning?.[f.key] ?? ""])) as Record<DiagnosisKey, string>);
  const [summary, setSummary] = useState(learning?.summary ?? "");
  const [nextTime, setNextTime] = useState(learning?.next_time ?? "");
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [busy, setBusy] = useState<"ai" | "views" | "save" | null>(null);
  const [note, setNote] = useState<{ tone: "warn" | "bad"; text: string } | null>(subject.note ? { tone: "warn", text: subject.note } : null);
  const [hasKey, setHasKey] = useState(false);
  const nextKey = useRef(1);
  /** Set by the first save, so a retry after an error updates that row. */
  const savedId = useRef(learning?.id);
  const started = useRef(false);

  const count = views.trim() === "" || !Number.isFinite(Number(views)) ? null : Math.max(0, Math.round(Number(views)));
  const outcome: LearningOutcome = picked ?? outcomeFor(count, base) ?? "note";
  const multiple = count !== null && base > 0 ? count / base : null;

  useEffect(() => {
    if (subject.url && subject.views === null) void secretExists("xai").then(setHasKey, () => undefined);
  }, [subject]);

  const analyze = async () => {
    if (!text.trim()) return setNote({ tone: "warn", text: "Add the post text first, so there is something to analyze." });
    setBusy("ai");
    setNote(null);
    try {
      const prompt = postMortemPrompt(
        {
          text, outcome, views: count, median: base, pillar, author: subject.author, published_at: subject.published_at,
          format: post?.format || undefined, likes: subject.likes ?? post?.likes, replies: subject.replies ?? post?.replies, reposts: post?.reposts, bookmarks: post?.bookmarks,
        },
        { plan, pillars, rules },
      );
      const res = await aiGenerate({ provider, model: model || null, system: POST_MORTEM_SYSTEM, prompt, base_url: provider === "ollama" ? ollamaUrl : null });
      const found = parsePostMortem(res.text, pillars);
      setDiagnosis(Object.fromEntries(DIAGNOSIS_FIELDS.map((f) => [f.key, found[f.key]])) as Record<DiagnosisKey, string>);
      setSummary(found.summary);
      setNextTime(found.next_time);
      setProposals(found.rules.map((r) => ({ ...r, key: nextKey.current++, separate: false })));
    } catch (e) {
      const message = errorMessage(e);
      setNote(aiNotSetUp(message) ? { tone: "warn", text: "No AI is set up yet. Fill in the post-mortem yourself, or add your key in Settings." } : { tone: "bad", text: message });
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (!subject.analyze || started.current) return;
    started.current = true;
    void analyze();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lookUpViews = async () => {
    setBusy("views");
    setNote(null);
    try {
      const stats = await grokPostStats(subject.url);
      if (stats.views === null) setNote({ tone: "warn", text: "Grok found the post, but not its views." });
      else setViews(String(stats.views));
    } catch (e) {
      setNote({ tone: "warn", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const patch = (key: number, change: Partial<Proposal>) => setProposals((all) => all.map((p) => (p.key === key ? { ...p, ...change } : p)));

  const save = async () => {
    if (!summary.trim()) return setNote({ tone: "warn", text: "Write the main lesson in one sentence." });
    const open = proposals.find((p) => !ruleReady(p));
    if (open) return setNote({ tone: "warn", text: open.rule.trim() ? "Add at least one banned phrase to the rule, or pick another check." : "Write the rule, or remove it." });
    setBusy("save");
    setNote(null);
    try {
      const saved = await upsertPostLearning({
        ...(savedId.current ? { id: savedId.current } : {}),
        post_id: post ? String(post.id) : learning?.post_id ?? null,
        post_url: subject.url,
        post_excerpt: text.trim().slice(0, 600),
        pillar, outcome,
        views: count ?? 0,
        median_views: Math.round(base),
        ...diagnosis,
        summary: summary.trim(),
        next_time: nextTime.trim(),
      });
      savedId.current = saved.id;
      const evidence = subject.url || (post ? postRef(post, handle) : saved.post_id);
      let added = 0;
      let stronger = 0;
      for (const p of proposals) {
        const same = p.separate ? null : findSimilarRule(p, rules);
        if (same) {
          if (!isActive(same)) await restoreLearningRule(same);
          await strengthenLearningRule(same.id, evidence);
          stronger++;
        } else {
          const { polarity, scope, rule, rationale, trigger_type, trigger_value } = p;
          await upsertLearningRule({ polarity, scope, rule, rationale, trigger_type, trigger_value, evidence_post_urls: evidence ? [evidence] : [], origin: "ai" });
          added++;
        }
      }
      const parts = [added ? added + (added === 1 ? " new rule" : " new rules") : "", stronger ? stronger + (stronger === 1 ? " rule" : " rules") + " strengthened" : ""].filter(Boolean);
      onSaved("Post-mortem saved" + (parts.length ? ", with " + parts.join(" and ") + ". Studio uses " + (added + stronger === 1 ? "it" : "them") + " from now on." : "."));
      onClose();
    } catch (e) {
      setNote({ tone: "bad", text: errorMessage(e) });
      setBusy(null);
    }
  };

  const title = learning ? "Edit post-mortem" : outcome === "winner" ? "Codify this winner" : outcome === "flop" ? "Diagnose this flop" : "Learn from this post";

  return (
    <Dialog title={title} onClose={onClose} wide>
      <form className="mem-dialog" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="mem-subject">
          {post ? <p className="mem-subject-text">{text || "Post without text"}</p> : <textarea className="input" rows={4} aria-label="Post text" placeholder="Post text" value={text} onChange={(e) => setText(e.target.value)} />}
          <div className="mem-subject-row">
            <div className="seg" role="group" aria-label="Outcome">
              {OUTCOMES.map((o) => <button key={o.id} type="button" aria-pressed={outcome === o.id} className={"seg-btn " + (outcome === o.id ? "seg-btn-active" : "")} onClick={() => setPicked(o.id)}>{o.label}</button>)}
            </div>
            <input className="input mem-views" type="number" min={0} aria-label="Views" placeholder="Views" value={views} onChange={(e) => setViews(e.target.value)} />
            {hasKey && count === null && <button type="button" className="studio-mini-btn" disabled={busy !== null} onClick={() => void lookUpViews()}><Sparkles size={12} /> {busy === "views" ? "Looking up…" : "Get views with Grok"}</button>}
            <select className="input mem-pillar" aria-label="Pillar" value={pillar} onChange={(e) => setPillar(e.target.value)}><PillarOptions pillars={pillars} value={pillar} /></select>
            <span className="muted">
              {[multiple !== null ? multiple.toFixed(multiple < 0.1 ? 2 : 1) + "× your median of " + Math.round(base).toLocaleString() : "", subject.published_at ? fmtDate(subject.published_at) : ""].filter(Boolean).join(" · ")}
            </span>
          </div>
        </div>

        {subject.author && <Notice>This post is by {subject.author}, so its rules start as experiments. Your own results decide if they hold for you.</Notice>}
        {note && <Notice tone={note.tone}>{note.text}</Notice>}

        <button type="button" className="btn mem-analyze" disabled={busy !== null} onClick={() => void analyze()}>
          <Sparkles size={14} /> {busy === "ai" ? "Comparing it with your plan and past rules…" : summary ? "Analyze again" : "Analyze with AI"}
        </button>

        {busy === "ai" ? (
          <div className="lab-skeleton" aria-hidden><span /><span /><span /><span /></div>
        ) : (
          <>
            <label><span className="label">Main lesson</span><textarea className="input" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder={outcome === "winner" ? "The one thing that made it work" : "The one thing that held it back"} /></label>
            <div className="mem-diagnosis">
              {DIAGNOSIS_FIELDS.map((f) => (
                <label key={f.key}><span className="label">{f.label}</span><textarea className="input" rows={2} value={diagnosis[f.key]} onChange={(e) => setDiagnosis((d) => ({ ...d, [f.key]: e.target.value }))} /></label>
              ))}
              <label><span className="label">Next time</span><textarea className="input" rows={2} value={nextTime} onChange={(e) => setNextTime(e.target.value)} placeholder="One concrete change" /></label>
            </div>

            <div className="mem-proposals">
              <h3>Playbook rules {proposals.length > 0 && <span className="muted">Edit, remove, or save as they are</span>}</h3>
              {proposals.map((p) => {
                const same = findSimilarRule(p, rules);
                return (
                  <div key={p.key} className="mem-proposal">
                    <button type="button" className="icon-btn mem-proposal-x" aria-label="Remove this rule" onClick={() => setProposals((all) => all.filter((x) => x.key !== p.key))}><X size={13} /></button>
                    {same && !p.separate ? (
                      <div className="mem-merge">
                        <span><PolarityBadge polarity={same.polarity} /> <strong>{same.rule}</strong></span>
                        <span className="muted">
                          Already in your playbook{isActive(same) ? "" : " as a retired rule"}, so this post will {isActive(same) ? "strengthen it" : "bring it back"} instead of adding a copy.{" "}
                          <button type="button" className="rh-link" onClick={() => patch(p.key, { separate: true })}>Save as a new rule instead</button>
                        </span>
                      </div>
                    ) : (
                      <>
                        <RuleFields draft={p} onChange={(d) => patch(p.key, d)} pillars={pillars} />
                        {same && <button type="button" className="rh-link" onClick={() => patch(p.key, { separate: false })}>Strengthen “{same.rule.slice(0, 60)}” instead</button>}
                      </>
                    )}
                  </div>
                );
              })}
              <button type="button" className="studio-mini-btn" onClick={() => setProposals((all) => [...all, { ...EMPTY_RULE, polarity: outcome === "winner" ? "repeat" : "avoid", merge_with: null, key: nextKey.current++, separate: false }])}><Plus size={12} /> Add a rule</button>
            </div>
          </>
        )}

        <div className="rh-dialog-foot mem-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy !== null}><Save size={14} /> {busy === "save" ? "Saving…" : "Save to memory"}</button>
        </div>
      </form>
    </Dialog>
  );
}
