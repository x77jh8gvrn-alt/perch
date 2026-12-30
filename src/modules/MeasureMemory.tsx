import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Brain, Check, ChevronDown, Link2, Pencil, Plus, Sparkles, TrendingDown, Trophy } from "lucide-react";
import { Empty, Notice, errorMessage, fmtDate, fmtNum } from "../components/ui";
import { PillarTag } from "../components/PillarChips";
import { useLearningRules, usePostLearnings } from "../lib/hooks";
import { deleteLearningRule, deletePostLearning, fetchXPost, restoreLearningRule, setLearningRuleConfidence, strengthenLearningRule, upsertLearningRule } from "../lib/storage";
import { DIAGNOSIS_FIELDS, TRIGGER_LABEL, findSimilarRule, flagPosts, isActive, learningFor, multipleLabel, postRef, rulesInTab, samePost, type FlaggedPost, type MemoryTab, type RuleDraft } from "../lib/learningMemory";
import { parseXPostUrl, xPostTime } from "../lib/channels/xRules";
import { quoteLine } from "../lib/measureView";
import type { Pillar } from "../lib/plans";
import type { GrowthPlan, LearningRule, PostLearning, PublishedPost } from "../lib/types";
import { ConfirmDelete } from "./RhythmDialogs";
import { SectionHead } from "./MeasureParts";
import { ProfileScan } from "./ProfileScan";
import { DefaultRulesPanel } from "./DefaultRules";
import { ConfidenceBadge, EMPTY_RULE, EvidenceLink, PolarityBadge, RuleFields, ScopePill, ruleReady, toDraft } from "./MemoryParts";
import { PostMortemDialog, type PostMortemSubject } from "./PostMortemDialog";

const TABS: { id: MemoryTab; label: string; empty: string }[] = [
  { id: "active", label: "Active", empty: "No rules yet. Analyze a flop or a winner above, or add a rule yourself. Studio uses every active rule when it writes." },
  { id: "avoid", label: "Avoid", empty: "No Avoid rules yet. They come from posts that flopped." },
  { id: "repeat", label: "Repeat", empty: "No Repeat rules yet. They come from posts that broke out." },
  { id: "retired", label: "Retired", empty: "No retired rules. Retire a rule when your audience has moved on." },
  { id: "postmortems", label: "Post-Mortems", empty: "No post-mortems yet." },
];

const FLAGS_SHOWN = 4;
const OUTCOME_TONE = { flop: "rose", winner: "emerald", note: "slate" } as const;
const OUTCOME_LABEL = { flop: "Flop", winner: "Winner", note: "Lesson" } as const;

/** The account's long-term memory: posts to learn from, the rules they taught, and the post-mortems behind them. */
export function AccountMemory({ posts, median, pillars, plan, handle, now }: { posts: PublishedPost[]; median: number; pillars: Pillar[]; plan: GrowthPlan | null; handle: string; now: number }) {
  const rules = useLearningRules();
  const learnings = usePostLearnings();
  const [tab, setTab] = useState<MemoryTab>("active");
  const [adding, setAdding] = useState(false);
  const [allFlags, setAllFlags] = useState(false);
  const [subject, setSubject] = useState<PostMortemSubject | null>(null);
  const [url, setUrl] = useState("");
  const [reading, setReading] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const loading = rules.loading || learnings.loading;
  const flags = useMemo(() => (loading ? [] : flagPosts(posts, learnings.rows, median, now)), [loading, posts, learnings.rows, median, now]);
  const flops = flags.filter((f) => f.outcome === "flop").length;
  const winners = flags.length - flops;
  const count = (t: MemoryTab) => (t === "postmortems" ? learnings.rows.length : rulesInTab(rules.rows, t).length);
  const shown = rulesInTab(rules.rows, tab);
  const me = handle.replace(/^@/, "").toLowerCase();

  const run = async (work: () => Promise<unknown>) => {
    setMsg(null);
    try {
      await work();
    } catch (e) {
      setMsg({ tone: "bad", text: errorMessage(e) });
    }
  };

  const fromPost = (post: PublishedPost, analyze: boolean, learning: PostLearning | null = null): PostMortemSubject => ({
    post, learning, url: post.x_post_id ? postRef(post, handle) : learning?.post_url ?? "", text: post.body || learning?.post_excerpt || "", author: null, views: post.views, published_at: post.published_at, analyze,
  });

  /** A saved post-mortem keeps the views it was judged by. */
  const fromLearning = (l: PostLearning): PostMortemSubject => ({
    post: null, learning: l, url: l.post_url, text: l.post_excerpt, author: null, views: l.views || null, published_at: posts.find((p) => String(p.id) === l.post_id)?.published_at ?? null, analyze: false,
  });

  const diagnoseUrl = () =>
    run(async () => {
      const ref = parseXPostUrl(url);
      if (!ref) throw new Error("That is not a link to an X post. It looks like x.com/name/status/123.");
      const logged = posts.find((p) => p.x_post_id === ref.id);
      const known = logged ? learningFor(logged, learnings.rows) : learnings.rows.find((l) => samePost(l.post_url, url)) ?? null;
      const link = "https://x.com/" + (ref.handle ?? "i") + "/status/" + ref.id;
      if (known) setSubject(fromLearning(known));
      else if (logged?.body) setSubject({ ...fromPost(logged, false), url: link });
      else {
        const time = xPostTime(link);
        const blank: PostMortemSubject = { post: null, learning: null, url: link, text: "", author: null, views: logged?.views ?? null, published_at: time ? new Date(time).toISOString() : null, analyze: false };
        setReading(true);
        try {
          const found = await fetchXPost(link);
          const by = found.handle ?? ref.handle;
          setSubject({
            ...blank,
            url: found.url || link,
            text: found.text,
            author: by && me && by.toLowerCase() !== me ? "@" + by : null,
            views: found.views ?? blank.views,
            likes: found.likes,
            replies: found.replies,
            published_at: found.posted_at ?? blank.published_at,
            note: !found.text ? (found.note ? found.note + ". " : "This post has no text. ") + "Paste its text below." : found.truncated ? "X may have cut this post short. Add the rest before you analyze it." : undefined,
          });
        } catch (e) {
          const by = ref.handle;
          setSubject({ ...blank, author: by && me && by.toLowerCase() !== me ? "@" + by : null, note: errorMessage(e) + " Paste the post text below." });
        } finally {
          setReading(false);
        }
      }
      setUrl("");
    });

  return (
    <section className="panel ms-section mem" aria-label="Account Playbook Memory">
      <SectionHead icon={<Brain size={14} />} title="Account Playbook Memory" note={count("active") + " active " + (count("active") === 1 ? "rule" : "rules") + " guiding Studio"}>
        <button className="studio-mini-btn" aria-expanded={adding} onClick={() => { setAdding(!adding); if (tab === "postmortems" || tab === "retired") setTab("active"); }}><Plus size={12} /> Add rule</button>
      </SectionHead>
      <ProfileScan posts={posts} />
      <DefaultRulesPanel />
      {(rules.error ?? learnings.error) && <Notice tone="bad">{rules.error ?? learnings.error}</Notice>}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      {flags.length > 0 && (
        <div className="mem-flags-wrap">
          <h3>
            {[flops ? flops + (flops === 1 ? " flop" : " flops") + " to diagnose" : "", winners ? winners + (winners === 1 ? " winner" : " winners") + " to codify" : ""].filter(Boolean).join(" · ")}
            {flags.length > FLAGS_SHOWN && <button className="rh-link" onClick={() => setAllFlags(!allFlags)}>{allFlags ? "Show fewer" : "Show all " + flags.length}</button>}
          </h3>
          <ul className="mem-flags">
            {(allFlags ? flags : flags.slice(0, FLAGS_SHOWN)).map((f) => <Flag key={f.post.id} flag={f} pillars={pillars} onOpen={(analyze) => setSubject(fromPost(f.post, analyze))} />)}
          </ul>
        </div>
      )}

      <form className="mem-url" onSubmit={(e) => { e.preventDefault(); void diagnoseUrl(); }}>
        <span className="mem-url-field"><Link2 size={14} /><input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Diagnose any X post URL" aria-label="Diagnose any X post URL" /></span>
        <button className="btn" disabled={!url.trim() || reading}>{reading ? "Reading the post…" : "Diagnose"}</button>
      </form>

      <div className="seg mem-tabs" role="tablist" aria-label="Playbook">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={"seg-btn " + (tab === t.id ? "seg-btn-active" : "")} onClick={() => setTab(t.id)}>{t.label} <span className="sc-chip-count">{count(t.id)}</span></button>
        ))}
      </div>

      {adding && <AddRule rules={rules.rows} pillars={pillars} onDone={(text) => { setAdding(false); if (text) setMsg({ tone: "ok", text }); }} />}

      {tab === "postmortems" ? (
        learnings.rows.length === 0 ? <Empty>{TABS[4].empty}</Empty> : (
          <ul className="mem-log">
            {learnings.rows.map((l) => <PostMortemRow key={l.id} l={l} posts={posts} pillars={pillars} onEdit={() => setSubject(fromLearning(l))} onDelete={() => void run(() => deletePostLearning(l.id))} />)}
          </ul>
        )
      ) : shown.length === 0 ? (
        !loading && !adding && <Empty>{TABS.find((t) => t.id === tab)?.empty}</Empty>
      ) : (
        <ul className="mem-rules">
          {shown.map((r) => <RuleCard key={r.id} r={r} posts={posts} pillars={pillars} run={run} />)}
        </ul>
      )}

      {subject && <PostMortemDialog subject={subject} median={median} pillars={pillars} plan={plan} rules={rules.rows} handle={handle} onClose={() => setSubject(null)} onSaved={(text) => setMsg({ tone: "ok", text })} />}
    </section>
  );
}

function Flag({ flag, pillars, onOpen }: { flag: FlaggedPost; pillars: Pillar[]; onOpen: (analyze: boolean) => void }) {
  const { post, outcome, multiple } = flag;
  const flop = outcome === "flop";
  return (
    <li className={"mem-flag plan-tone-" + OUTCOME_TONE[outcome]}>
      <div className="ms-winner-meta">
        <span className={"sc-badge plan-tone-" + OUTCOME_TONE[outcome]}>{flop ? <TrendingDown size={11} /> : <Trophy size={11} />} {OUTCOME_LABEL[outcome]} · {multipleLabel(multiple)}</span>
        <span className="muted">{fmtNum(post.views)} views, {fmtDate(post.published_at)}</span>
        {post.pillar && <PillarTag name={post.pillar} pillars={pillars} />}
      </div>
      <p className="ms-winner-text">{post.body || "Post without text"}</p>
      <div className="ms-winner-actions">
        <button className="studio-mini-btn studio-mini-ai" onClick={() => onOpen(true)}><Sparkles size={12} /> Analyze with AI</button>
        <button className="studio-mini-btn" onClick={() => onOpen(false)}><Pencil size={12} /> Log manually</button>
      </div>
    </li>
  );
}

function AddRule({ rules, pillars, onDone }: { rules: LearningRule[]; pillars: Pillar[]; onDone: (message: string | null) => void }) {
  const [draft, setDraft] = useState<RuleDraft>(EMPTY_RULE);
  const [error, setError] = useState<string | null>(null);
  const same = draft.rule.trim().length > 8 ? findSimilarRule(draft, rules) : null;
  const act = async (work: () => Promise<unknown>, message: string) => {
    try {
      await work();
      onDone(message);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <form className="mem-form" onSubmit={(e) => { e.preventDefault(); if (ruleReady(draft)) void act(() => upsertLearningRule({ ...draft, origin: "user" }), "Rule saved. Studio uses it from now on."); }}>
      <RuleFields draft={draft} onChange={setDraft} pillars={pillars} autoFocus />
      {same && (
        <p className="mem-same">
          Close to “{same.rule}”.{" "}
          <button type="button" className="rh-link" onClick={() => void act(async () => { if (!isActive(same)) await restoreLearningRule(same); await strengthenLearningRule(same.id); }, "Confirmed the rule you already had.")}>Confirm that one instead</button>
        </p>
      )}
      {error && <p className="ms-error" role="alert">{error}</p>}
      <div className="mem-form-foot">
        <button type="button" className="studio-mini-btn" onClick={() => onDone(null)}>Cancel</button>
        <button className="btn btn-primary" disabled={!ruleReady(draft)}>Save rule</button>
      </div>
    </form>
  );
}

function RuleCard({ r, posts, pillars, run }: { r: LearningRule; posts: PublishedPost[]; pillars: Pillar[]; run: (work: () => Promise<unknown>) => Promise<void> }) {
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const active = isActive(r);
  const tone = r.polarity === "avoid" ? "amber" : r.polarity === "repeat" ? "emerald" : "cyan";
  if (draft) {
    return (
      <li className={"mem-rule plan-tone-" + tone}>
        <form className="mem-form-inline" onSubmit={(e) => { e.preventDefault(); if (ruleReady(draft)) void run(async () => { await upsertLearningRule({ id: r.id, ...draft, origin: "user" }); setDraft(null); }); }}>
          <RuleFields draft={draft} onChange={setDraft} pillars={pillars} autoFocus />
          <div className="mem-form-foot">
            <button type="button" className="studio-mini-btn" onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn btn-primary" disabled={!ruleReady(draft)}>Save</button>
          </div>
        </form>
      </li>
    );
  }
  return (
    <li className={"mem-rule plan-tone-" + tone + (active ? "" : " mem-rule-off")}>
      <div className="mem-rule-top">
        <PolarityBadge polarity={r.polarity} />
        <ScopePill scope={r.scope} pillars={pillars} />
        <ConfidenceBadge confidence={r.confidence} />
      </div>
      <p className="mem-rule-text">{r.rule}</p>
      {r.rationale && <p className="mem-rule-why">{r.rationale}</p>}
      {r.trigger_type !== "none" && <p className="mem-rule-guard">Memory Guard: {r.trigger_type === "keywords" ? r.trigger_value : TRIGGER_LABEL[r.trigger_type]}</p>}
      <div className="mem-rule-evidence">
        <span title="How many times your posts confirmed this rule">Confirmed {r.evidence_count}×</span>
        {r.evidence_post_urls.slice(-3).reverse().map((e) => <EvidenceLink key={e} evidence={e} posts={posts} />)}
        {r.evidence_post_urls.length > 3 && <span className="muted">and {r.evidence_post_urls.length - 3} more</span>}
      </div>
      <div className="mem-rule-actions">
        {active && <button className="studio-mini-btn" onClick={() => void run(() => strengthenLearningRule(r.id))} title="Another post proved this rule"><Check size={12} /> +1 Confirm</button>}
        <button className="studio-mini-btn" onClick={() => setDraft(toDraft(r))}><Pencil size={12} /> Edit</button>
        {active ? (
          <button className="studio-mini-btn" onClick={() => void run(() => setLearningRuleConfidence(r.id, "retired"))} title="Keep it here, but stop using it in Studio"><Archive size={12} /> Retire</button>
        ) : (
          <button className="studio-mini-btn" onClick={() => void run(() => restoreLearningRule(r))}><ArchiveRestore size={12} /> Restore</button>
        )}
        <ConfirmDelete label="Delete rule" onDelete={() => void run(() => deleteLearningRule(r.id))} />
      </div>
    </li>
  );
}

function PostMortemRow({ l, posts, pillars, onEdit, onDelete }: { l: PostLearning; posts: PublishedPost[]; pillars: Pillar[]; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const filled = DIAGNOSIS_FIELDS.filter((f) => l[f.key]);
  const ref = l.post_url || l.post_id;
  return (
    <li className="mem-post">
      <div className="ms-winner-meta">
        <span className={"sc-badge plan-tone-" + OUTCOME_TONE[l.outcome]}>{OUTCOME_LABEL[l.outcome]}{l.views > 0 && l.median_views > 0 ? " · " + multipleLabel(l.views / l.median_views) : ""}</span>
        {l.views > 0 && <span className="muted">{fmtNum(l.views)} views</span>}
        {l.pillar && <PillarTag name={l.pillar} pillars={pillars} />}
        <span className="muted">Logged {fmtDate(l.created_at)}</span>
        <span className="mem-post-tools">
          <button className="icon-btn" onClick={onEdit} aria-label="Edit post-mortem" title="Edit"><Pencil size={13} /></button>
          <ConfirmDelete label="Delete post-mortem" onDelete={onDelete} />
        </span>
      </div>
      <p className="mem-rule-text">{l.summary}</p>
      {l.next_time && <p className="mem-rule-why"><strong>Next time:</strong> {l.next_time}</p>}
      <div className="mem-rule-evidence">
        {ref && <EvidenceLink evidence={ref} posts={posts} label={l.post_excerpt ? quoteLine(l.post_excerpt, 60) : undefined} />}
        {filled.length > 0 && <button className="rh-link" aria-expanded={open} onClick={() => setOpen(!open)}>Full diagnosis <ChevronDown size={12} className={open ? "spot-flip" : ""} /></button>}
      </div>
      {open && <dl className="mem-diag">{filled.map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{l[f.key]}</dd></div>)}</dl>}
    </li>
  );
}
