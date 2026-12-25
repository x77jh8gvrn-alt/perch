import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Plus, Save, Sparkles, Star, Trash2, UnfoldVertical } from "lucide-react";
import { Card, Empty, Notice, errorMessage } from "../components/ui";
import { useLocalSetting, useNow, useRows } from "../lib/hooks";
import { aiGenerate } from "../lib/storage";
import { scoreDraft, type CheckStatus } from "../lib/scorer";
import {
  ANGLE_LABEL,
  draftPrompt,
  expandPrompt,
  hooksPrompt,
  manualExpand,
  manualHooks,
  newIdeaId,
  parseExpansion,
  parseHooks,
  voiceSystemPrompt,
  type AngleDraft,
} from "../lib/writer";
import { activePlan, planHooks, planPillars, type PlanHook } from "../lib/plans";
import { flattenThread, looksLikeThread } from "../lib/thread";
import type { Draft, GrowthPlan, Profile, Provider, PublishedPost, VoiceSample } from "../lib/types";

interface Seed {
  body?: string;
  source_url?: string | null;
  context?: string;
  angle?: string;
  pillar?: string;
}

function takeSeed(): Seed | null {
  const raw = sessionStorage.getItem("perch:studio-seed");
  if (!raw) return null;
  sessionStorage.removeItem("perch:studio-seed");
  try {
    return JSON.parse(raw) as Seed;
  } catch {
    return null;
  }
}

const STATUS_COLOR: Record<CheckStatus, string> = { pass: "var(--ok)", warn: "var(--warn)", fail: "var(--bad)" };
const STATUS_MARK: Record<CheckStatus, string> = { pass: "✓", warn: "!", fail: "✕" };

export function Studio() {
  const drafts = useRows<Draft>("drafts");
  const posts = useRows<PublishedPost>("published_posts");
  const samples = useRows<VoiceSample>("voice_samples");
  const profiles = useRows<Profile>("profiles");
  const plans = useRows<GrowthPlan>("growth_plans");
  const now = useNow(60000);
  const plan = activePlan(plans.rows);
  const pillars = planPillars(plan);
  const planHookList = planHooks(plan);
  const [hookPickerOpen, setHookPickerOpen] = useState(false);
  const [firstReply, setFirstReply] = useState("");
  const [replyCopied, setReplyCopied] = useState(false);

  const [provider] = useLocalSetting<Provider>("provider", "xai");
  const [model] = useLocalSetting<string>("model", "");
  const [ollamaUrl] = useLocalSetting<string>("ollamaUrl", "http://localhost:11434");

  const [seed] = useState<Seed | null>(() => takeSeed());
  const [pillar, setPillar] = useState<string>(seed?.pillar ?? "");
  const [idea, setIdea] = useState(seed?.context ?? "");
  const [body, setBody] = useState(seed?.body ?? "");
  const [sourceUrl, setSourceUrl] = useState<string | null>(seed?.source_url ?? null);
  const [angle, setAngle] = useState<string | null>(seed?.angle ?? null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [hooks, setHooks] = useState<string[]>(["", "", "", "", ""]);
  const [split, setSplit] = useState<AngleDraft[]>([]);
  const [ideaId, setIdeaId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  const [plannedAt, setPlannedAt] = useState("");

  const profile = profiles.rows[0];
  const voice = useMemo(() => voiceSystemPrompt({ handle: profile?.handle, samples: samples.rows.filter((s) => s.is_top_post).map((s) => s.body).concat(samples.rows.filter((s) => !s.is_top_post).map((s) => s.body)) }), [profile, samples.rows]);

  const result = useMemo(
    () => scoreDraft(body, { publishedAt: posts.rows.map((p) => p.published_at), plannedAt: plannedAt ? new Date(plannedAt) : null, now }),
    [body, posts.rows, plannedAt, now],
  );

  useEffect(() => {
    const raw = sessionStorage.getItem("perch:studio-draft-id");
    if (!raw) return;
    sessionStorage.removeItem("perch:studio-draft-id");
    const d = drafts.rows.find((x) => x.id === Number(raw));
    if (d) loadDraft(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.rows]);

  function loadDraft(d: Draft) {
    setEditingId(d.id);
    setBody(d.body);
    if (d.angle?.startsWith("pillar:")) {
      setPillar(d.angle.slice(7));
      setAngle(null);
    } else setAngle(d.angle);
    setSourceUrl(d.source_url);
    setIdeaId(d.idea_id);
    setPlannedAt(d.planned_at ? toLocalInput(d.planned_at) : "");
    try {
      const h = d.hook_options ? (JSON.parse(d.hook_options) as string[]) : [];
      setHooks([0, 1, 2, 3, 4].map((i) => h[i] ?? ""));
    } catch {
      setHooks(["", "", "", "", ""]);
    }
  }

  const runAi = async (prompt: string) => {
    const res = await aiGenerate({ provider, model: model || null, system: voice, prompt, base_url: provider === "ollama" ? ollamaUrl : null });
    return res.text;
  };

  const makeHooks = async (useAi: boolean) => {
    const src = idea.trim() || body.trim();
    if (!src) return setMessage({ tone: "warn", text: "Write an idea first." });
    setBusy("hooks");
    setMessage(null);
    try {
      const list = useAi ? parseHooks(await runAi(hooksPrompt(src))) : manualHooks(src);
      setHooks([0, 1, 2, 3, 4].map((i) => list[i] ?? ""));
    } catch (e) {
      setMessage({ tone: "bad", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const makeSplit = async (useAi: boolean) => {
    const src = idea.trim() || body.trim();
    if (!src) return setMessage({ tone: "warn", text: "Write an idea first." });
    setBusy("split");
    setMessage(null);
    try {
      setSplit(useAi ? parseExpansion(await runAi(expandPrompt(src))) : manualExpand(src));
      setIdeaId(newIdeaId());
    } catch (e) {
      setMessage({ tone: "bad", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const draftFromHook = async (hook: string) => {
    setBusy("draft");
    setMessage(null);
    try {
      setBody((await runAi(draftPrompt(idea.trim() || body.trim(), hook))).trim());
    } catch (e) {
      setMessage({ tone: "bad", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const pickHook = (hook: string) => {
    if (!hook.trim()) return;
    const lines = body.split("\n");
    const idx = lines.findIndex((l) => l.trim().length > 0);
    if (idx === -1) setBody(hook.trim());
    else {
      lines[idx] = hook.trim();
      setBody(lines.join("\n"));
    }
  };

  const insertHook = (h: PlanHook) => {
    if (!body.trim()) setBody(h.text);
    else pickHook(h.text.split("\n")[0]);
    if (h.pillar) setPillar(h.pillar);
    if (!idea.trim()) setIdea(h.text);
  };

  const flatten = () => {
    const res = flattenThread(body);
    if (res.parts <= 1 && res.text === body.trim()) {
      setMessage({ tone: "warn", text: "This already reads as a standalone post." });
      return;
    }
    setBody(res.text);
    setMessage({ tone: "ok", text: `Flattened ${res.parts} thread parts into one standalone post.` });
  };

  const saveDraft = async (status: "draft" | "ready") => {
    if (!body.trim()) return setMessage({ tone: "warn", text: "The draft is empty." });
    const nowIso = new Date().toISOString();
    const saved = await drafts.save({
      ...(editingId ? { id: editingId } : { created_at: nowIso }),
      body,
      status,
      angle: angle ?? (pillar ? "pillar:" + pillar : null),
      idea_id: ideaId,
      source_url: sourceUrl,
      hook_options: JSON.stringify(hooks.filter((h) => h.trim())),
      preflight_score: result.score,
      preflight_flags: JSON.stringify(result.flags),
      planned_at: plannedAt ? new Date(plannedAt).toISOString() : null,
      updated_at: nowIso,
    });
    setEditingId(saved.id);
    setMessage({ tone: "ok", text: status === "ready" ? "Saved as ready in the queue." : "Draft saved." });
  };

  const saveSplit = async () => {
    const nowIso = new Date().toISOString();
    const id = ideaId ?? newIdeaId();
    for (const s of split) {
      if (!s.body.trim()) continue;
      const r = scoreDraft(s.body, { publishedAt: posts.rows.map((p) => p.published_at), now });
      await drafts.save({ body: s.body, angle: s.angle, idea_id: id, status: "draft", preflight_score: r.score, preflight_flags: JSON.stringify(r.flags), created_at: nowIso, updated_at: nowIso });
    }
    setMessage({ tone: "ok", text: "Saved the split posts to the queue." });
  };

  const newDraft = () => {
    setEditingId(null);
    setBody("");
    setAngle(null);
    setSourceUrl(null);
    setIdeaId(null);
    setPlannedAt("");
    setMessage(null);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        {seed?.context && (
          <Notice>
            Quote-tweet seed from Scout{sourceUrl ? " (" + sourceUrl + ")" : ""}: {seed.context}
          </Notice>
        )}
        <Card
          title={editingId ? "Editing draft #" + editingId : "New draft"}
          actions={
            <>
              <button className="btn" onClick={newDraft}>New</button>
              <button className="btn" onClick={() => void saveDraft("draft")}>
                <Save size={14} /> Save draft
              </button>
              <button className="btn btn-primary" onClick={() => void saveDraft("ready")}>
                <Check size={14} /> Mark ready
              </button>
            </>
          }
        >
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {angle && <span className="chip">{ANGLE_LABEL[angle as keyof typeof ANGLE_LABEL] ?? angle}</span>}
            {pillars.length > 0 && (
              <label className="flex items-center gap-2 text-[12px]">
                <span className="muted">Pillar</span>
                <select className="input w-auto" value={pillar} onChange={(e) => setPillar(e.target.value)}>
                  <option value="">No pillar</option>
                  {pillars.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                </select>
              </label>
            )}
            {planHookList.length > 0 && (
              <button className="btn" onClick={() => setHookPickerOpen((o) => !o)}>Insert Hook from Plan</button>
            )}
            <button className="btn" disabled={!body.trim()} onClick={flatten} title="Remove 1/, 2/ thread markers and merge thread posts into one standalone post">
              <UnfoldVertical size={14} /> Flatten Thread → Standalone Post
            </button>
            {looksLikeThread(body) && <span className="chip">Looks like a thread</span>}
          </div>
          {hookPickerOpen && (
            <div className="mb-3 max-h-64 overflow-y-auto rounded-lg border p-2" style={{ borderColor: "var(--border)" }}>
              {planHookList
                .filter((h) => !pillar || !h.pillar || h.pillar === pillar)
                .map((h: PlanHook, i) => (
                  <button
                    key={i}
                    className="block w-full rounded-md px-2 py-1 text-left text-[13px] hover:opacity-80"
                    onClick={() => {
                      insertHook(h);
                      setHookPickerOpen(false);
                    }}
                  >
                    {h.pillar && <span className="muted mr-2 text-[11px]">{h.pillar}</span>}
                    {h.text.length > 160 ? h.text.slice(0, 160) + "…" : h.text}
                  </button>
                ))}
            </div>
          )}
          <textarea className="input" rows={9} placeholder="Write your post…" value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <label>
              <span className="label">Planned time (for the spacing check)</span>
              <input className="input" type="datetime-local" value={plannedAt} onChange={(e) => setPlannedAt(e.target.value)} />
            </label>
            {sourceUrl && <span className="muted text-[12px]">Source: {sourceUrl}</span>}
          </div>
          <div className="mt-3">
            <span className="label">First-reply link companion (keep links out of the main post)</span>
            <div className="flex flex-wrap gap-2">
              <input className="input flex-1 min-w-[220px]" placeholder="e.g. Link to the app: https://…" value={firstReply} onChange={(e) => setFirstReply(e.target.value)} />
              <button
                className="btn"
                disabled={!firstReply.trim()}
                onClick={() => {
                  void navigator.clipboard.writeText(firstReply.trim());
                  setReplyCopied(true);
                  setTimeout(() => setReplyCopied(false), 1500);
                }}
              >
                {replyCopied ? <Check size={14} /> : <Copy size={14} />} {replyCopied ? "Copied" : "Copy first reply"}
              </button>
            </div>
            <p className="muted mt-1 text-[12px]">Post this as your own first reply right after publishing. Links in the main post cut reach.</p>
          </div>
          {message && <div className="mt-3"><Notice tone={message.tone}>{message.text}</Notice></div>}
        </Card>

        <Card title="Idea">
          <textarea className="input" rows={3} placeholder="One idea, in a sentence or two…" value={idea} onChange={(e) => setIdea(e.target.value)} />
        </Card>

        <Card
          title="5 Hooks → Pick 1"
          actions={
            <>
              <button className="btn" disabled={busy !== null} onClick={() => void makeHooks(false)}>Suggest manually</button>
              <button className="btn btn-primary" disabled={busy !== null} onClick={() => void makeHooks(true)}>
                <Sparkles size={14} /> {busy === "hooks" ? "Writing…" : "Brainstorm with AI"}
              </button>
            </>
          }
        >
          <div className="space-y-2">
            {hooks.map((h, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <span className="muted w-5 text-[12px]">{i + 1}</span>
                <input className="input flex-1 min-w-[200px]" value={h} placeholder={"Hook " + (i + 1)} onChange={(e) => setHooks(hooks.map((x, j) => (j === i ? e.target.value : x)))} />
                <button className="btn" disabled={!h.trim()} onClick={() => pickHook(h)}>Use as first line</button>
                <button className="btn" disabled={!h.trim() || busy !== null} onClick={() => void draftFromHook(h)} title="Uses your BYOK AI provider">
                  <Sparkles size={14} /> Draft with AI
                </button>
              </div>
            ))}
          </div>
        </Card>

        <Card
          title="1 Idea = 5 Posts"
          actions={
            <>
              <button className="btn" disabled={busy !== null} onClick={() => void makeSplit(false)}>Split manually</button>
              <button className="btn btn-primary" disabled={busy !== null} onClick={() => void makeSplit(true)}>
                <Sparkles size={14} /> {busy === "split" ? "Writing…" : "Split with AI"}
              </button>
              {split.length > 0 && <button className="btn" onClick={() => void saveSplit()}>Save all to queue</button>}
            </>
          }
        >
          {split.length === 0 ? (
            <Empty>Split one idea into a standalone take, a lived story, a contrast, a question, and a quote-tweet angle.</Empty>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {split.map((s, i) => (
                <div key={i} className="rounded-lg border p-3" style={{ borderColor: "var(--border)" }}>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="chip">{ANGLE_LABEL[s.angle]}</span>
                    <button className="btn" onClick={() => { setBody(s.body); setAngle(s.angle); }}>Open in editor</button>
                  </div>
                  <textarea className="input" rows={5} value={s.body} onChange={(e) => setSplit(split.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
                </div>
              ))}
            </div>
          )}
        </Card>

        <VoiceProfile samples={samples} profile={profile} saveProfile={profiles.save} />
      </div>

      <div className="space-y-4">
        <Card title="Maxim Pre-Flight Scorer">
          <div className="mb-3 flex items-baseline gap-2">
            <span className="text-4xl font-semibold tabular-nums" style={{ color: result.score >= 85 ? "var(--ok)" : result.score >= 60 ? "var(--warn)" : "var(--bad)" }}>{result.score}</span>
            <span className="muted text-[13px]">/ 100</span>
          </div>
          <ul className="space-y-2">
            {result.checks.map((c) => (
              <li key={c.id} className="flex gap-2 text-[13px]">
                <span className="w-4 font-bold" style={{ color: STATUS_COLOR[c.status] }}>{STATUS_MARK[c.status]}</span>
                <span>
                  <span className="font-medium">{c.label}</span>
                  <span className="muted block">{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Drafts">
          {drafts.rows.length === 0 ? (
            <Empty>No drafts yet.</Empty>
          ) : (
            <ul className="space-y-2">
              {drafts.rows.slice().reverse().slice(0, 12).map((d) => (
                <li key={d.id}>
                  <button className="w-full rounded-lg border p-2 text-left text-[13px] hover:opacity-80" style={{ borderColor: "var(--border)" }} onClick={() => loadDraft(d)}>
                    <span className="muted mr-2 text-[11px] uppercase">{d.status}</span>
                    {(d.body || "(empty)").slice(0, 80)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

function VoiceProfile({
  samples,
  profile,
  saveProfile,
}: {
  samples: ReturnType<typeof useRows<VoiceSample>>;
  profile: Profile | undefined;
  saveProfile: (row: Partial<Profile> & Record<string, unknown>) => Promise<Profile>;
}) {
  const [text, setText] = useState("");
  const [handle, setHandle] = useState<string | null>(null);

  const add = async () => {
    if (!text.trim()) return;
    await samples.save({ body: text.trim(), is_top_post: 1, profile_id: 1 });
    setText("");
  };

  return (
    <Card title="Voice Profile">
      <p className="muted mb-3 text-[13px]">Paste your own top posts. They are stored locally and sent only to the AI provider you choose, as voice examples.</p>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="w-56">
          <span className="label">Your X handle</span>
          <input className="input" placeholder="@yourhandle" value={handle ?? profile?.handle ?? ""} onChange={(e) => setHandle(e.target.value)} />
        </label>
        <button className="btn" disabled={handle === null} onClick={() => { if (profile && handle !== null) void saveProfile({ id: profile.id, handle }); setHandle(null); }}>Save handle</button>
      </div>
      <textarea className="input" rows={3} placeholder="Paste a top post…" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-2">
        <button className="btn btn-primary" onClick={() => void add()}>
          <Plus size={14} /> Add voice sample
        </button>
      </div>
      {samples.rows.length === 0 ? (
        <Empty>No voice samples yet.</Empty>
      ) : (
        <ul className="mt-3 space-y-2">
          {samples.rows.map((s) => (
            <li key={s.id} className="flex items-start justify-between gap-2 rounded-lg border p-2 text-[13px]" style={{ borderColor: "var(--border)" }}>
              <span className="whitespace-pre-wrap">{s.body}</span>
              <span className="flex gap-1">
                <button className="btn" title={s.is_top_post ? "Top post" : "Mark as top post"} onClick={() => void samples.save({ id: s.id, is_top_post: s.is_top_post ? 0 : 1 })}>
                  <Star size={14} fill={s.is_top_post ? "currentColor" : "none"} />
                </button>
                <button className="btn btn-danger" aria-label="Delete sample" onClick={() => void samples.remove(s.id)}>
                  <Trash2 size={14} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
