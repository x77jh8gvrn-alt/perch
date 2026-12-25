import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  ExternalLink,
  Eye,
  ImagePlus,
  LayoutTemplate,
  Lightbulb,
  Link2,
  PenLine,
  Pin,
  Plus,
  Redo2,
  Repeat2,
  Save,
  Send,
  Sparkles,
  Star,
  Trash2,
  Undo2,
  UnfoldVertical,
  Wand2,
  Clock,
} from "lucide-react";
import { Card, Empty, Notice, errorMessage } from "../components/ui";
import { VisualThumb } from "../components/VisualThumb";
import { useIdeas, useLocalSetting, useNow, useRows, useXPublish } from "../lib/hooks";
import { aiGenerate, listRows } from "../lib/storage";
import { detachVisual, isVisualFile, setVisualTarget } from "../lib/draftVisual";
import { copyAndOpenComposer, publishDraft } from "../lib/publish";
import { EMPTY_HISTORY, REWRITES, applyRewrite, recordChange, redoChange, rewritePrompt, undoChange, type RewriteId, type TextHistory } from "../lib/rewrite";
import { placeholders, scaffolds, type Scaffold } from "../lib/templates";
import { PublishDialog } from "./PublishDialog";
import { scoreDraft } from "../lib/scorer";
import { collidesWithSpacing } from "../lib/spacing";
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
import { flattenThread, numberedThread } from "../lib/thread";
import { takeStudioSeed, type StudioSeed } from "../lib/studioSeed";
import { splitFor } from "../lib/repurpose";
import { POST_FORMATS, draftFormat, findParent, formatLabel } from "../lib/postMeta";
import { activeChannel } from "../lib/channels/xAdapter";
import { linkedDraft, openIdeas, sourceLabel, syncIdeaForDraft, turnIdeaIntoDraft } from "../lib/ideas";
import {
  charCount,
  checkViews,
  counterTone,
  draftCounts,
  draftPillar,
  draftPreview,
  filterDrafts,
  formatSlot,
  lineCount,
  normalizeHandle,
  pillarTone,
  preflightVerdict,
  selectedHookIndex,
  shortSlot,
  statusLabel,
  toLocalInput,
  type DraftFilter,
} from "../lib/studioView";
import type { Draft, DraftStatus, GrowthPlan, Idea, PostFormat, Profile, Provider, PublishedPost, VoiceSample } from "../lib/types";

const charLimit = activeChannel.limits.standard;
const EMPTY_HOOKS = ["", "", "", "", ""];

export function Studio({ onOpenVisuals }: { onOpenVisuals: () => void }) {
  const drafts = useRows<Draft>("drafts");
  const posts = useRows<PublishedPost>("published_posts");
  const samples = useRows<VoiceSample>("voice_samples");
  const profiles = useRows<Profile>("profiles");
  const plans = useRows<GrowthPlan>("growth_plans");
  const now = useNow(60000);
  const plan = activePlan(plans.rows);
  const pillars = planPillars(plan);
  const planHookList = planHooks(plan);
  const [picker, setPicker] = useState<"hooks" | "templates" | null>(null);
  const [ideasOpen, setIdeasOpen] = useState(false);
  const { ideas } = useIdeas();
  const bank = useMemo(() => openIdeas(ideas), [ideas]);
  const direct = useXPublish();
  const [publishing, setPublishing] = useState<Draft | null>(null);
  const [history, setHistory] = useState<TextHistory>(EMPTY_HISTORY);
  const [rewriting, setRewriting] = useState<RewriteId | null>(null);
  /** Changes whenever another draft is opened, so a late AI answer never lands in the wrong one. */
  const docKey = useRef(0);
  const [replyCopied, setReplyCopied] = useState(false);
  const [labOpen, setLabOpen] = useState(true);
  const [mode, setMode] = useState<"editor" | "preview">("editor");
  const [filter, setFilter] = useState<DraftFilter>("all");
  const slotRef = useRef<HTMLInputElement>(null);
  const splitRef = useRef<HTMLElement>(null);

  const [provider] = useLocalSetting<Provider>("provider", "xai");
  const [model] = useLocalSetting<string>("model", "");
  const [ollamaUrl] = useLocalSetting<string>("ollamaUrl", "http://localhost:11434");

  const [seed] = useState<StudioSeed | null>(() => takeStudioSeed());
  const [toolsOpen, setToolsOpen] = useState(Boolean(seed?.split));
  const [parentId, setParentId] = useState<string | null>(seed?.parent_post_id ?? null);
  const [format, setFormat] = useState<PostFormat | "">("");
  const [pillar, setPillar] = useState<string>(seed?.pillar ?? "");
  const templates = useMemo(() => scaffolds(planHooks(plan), pillar), [plan, pillar]);
  const [idea, setIdea] = useState(seed?.idea ?? seed?.context ?? "");
  const [body, setBody] = useState(seed?.body ?? "");
  // source_url is the post being quoted on quote drafts, and the first-reply link on every other draft.
  const [sourceUrl, setSourceUrl] = useState<string | null>(seed?.source_url ?? null);
  const [firstReply, setFirstReply] = useState(seed?.angle !== "quote" ? seed?.source_url ?? "" : "");
  const [angle, setAngle] = useState<string | null>(seed?.angle ?? null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [status, setStatus] = useState<DraftStatus>("draft");
  const [hooks, setHooks] = useState<string[]>(() => EMPTY_HOOKS.map((h, i) => seed?.hooks?.[i] ?? h));
  const [pickedHook, setPickedHook] = useState<number | null>(null);
  const [split, setSplit] = useState<AngleDraft[]>(() => splitFor(seed));
  const [ideaId, setIdeaId] = useState<string | null>(() => (seed?.split ? newIdeaId() : null));
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  const [plannedAt, setPlannedAt] = useState(seed?.planned_at ? toLocalInput(seed.planned_at) : "");

  const profile = profiles.rows[0];
  const voice = useMemo(() => voiceSystemPrompt({ handle: profile?.handle, samples: samples.rows.filter((s) => s.is_top_post).map((s) => s.body).concat(samples.rows.filter((s) => !s.is_top_post).map((s) => s.body)) }), [profile, samples.rows]);

  // Spacing looks at published posts and at other drafts' planned slots.
  const spacingTimes = useMemo(() => {
    const others = drafts.rows.filter((d) => d.id !== editingId && d.status !== "published").map((d) => d.planned_at);
    return [...posts.rows.map((p) => p.published_at), ...others];
  }, [posts.rows, drafts.rows, editingId]);

  const result = useMemo(
    () => scoreDraft(body, { publishedAt: spacingTimes, plannedAt: plannedAt ? new Date(plannedAt) : null, now }),
    [body, spacingTimes, plannedAt, now],
  );
  const views = useMemo(() => checkViews(result, body, { firstReply }), [result, body, firstReply]);
  const verdict = useMemo(() => preflightVerdict(result, body), [result, body]);
  const chars = charCount(body);
  const lines = lineCount(body);
  const cTone = counterTone(chars);
  const spacingClear = !collidesWithSpacing(plannedAt ? new Date(plannedAt) : new Date(now), spacingTimes);
  const matchedHook = selectedHookIndex(hooks, body);
  const selectedHook = matchedHook >= 0 ? matchedHook : pickedHook !== null && hooks[pickedHook]?.trim() ? pickedHook : -1;
  const handle = normalizeHandle(plan?.handle || profile?.handle);
  const counts = draftCounts(drafts.rows);
  const visibleDrafts = useMemo(() => filterDrafts(drafts.rows, filter), [drafts.rows, filter]);

  useEffect(() => {
    const raw = sessionStorage.getItem("perch:studio-draft-id");
    if (!raw) return;
    // Rows load after the first render, so keep the request until then.
    if (drafts.loading) return;
    sessionStorage.removeItem("perch:studio-draft-id");
    const d = drafts.rows.find((x) => x.id === Number(raw));
    if (d) loadDraft(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.rows, drafts.loading]);

  // Arriving to split a post: the five drafts are below the composer.
  useEffect(() => {
    if (seed?.split) splitRef.current?.scrollIntoView({ block: "start" });
  }, [seed]);

  function loadDraft(d: Draft) {
    docKey.current++;
    setHistory(EMPTY_HISTORY);
    setPicker(null);
    setEditingId(d.id);
    setStatus(d.status);
    setBody(d.body);
    setPillar(draftPillar(d) ?? "");
    setAngle(d.angle?.startsWith("pillar:") ? null : d.angle);
    setSourceUrl(d.source_url);
    setIdeaId(d.idea_id);
    setParentId(d.parent_post_id ?? null);
    setFormat(d.format ?? "");
    setPlannedAt(d.planned_at ? toLocalInput(d.planned_at) : "");
    setPickedHook(null);
    setFirstReply(d.angle === "quote" ? "" : d.source_url ?? "");
    setMessage(null);
    try {
      const h = d.hook_options ? (JSON.parse(d.hook_options) as string[]) : [];
      setHooks([0, 1, 2, 3, 4].map((i) => h[i] ?? ""));
    } catch {
      setHooks(EMPTY_HOOKS);
    }
  }

  const runAi = async (prompt: string) => {
    const res = await aiGenerate({ provider, model: model || null, system: voice, prompt, base_url: provider === "ollama" ? ollamaUrl : null });
    return res.text;
  };

  const rewrite = async (id: RewriteId) => {
    if (!body.trim()) return setMessage({ tone: "warn", text: "Write something first." });
    if (id === "voice" && samples.rows.length === 0) {
      setToolsOpen(true);
      return setMessage({ tone: "warn", text: "Add a few of your own posts to the Voice Profile below first." });
    }
    const key = docKey.current;
    const before = body;
    setBusy("rewrite");
    setRewriting(id);
    setMessage(null);
    try {
      const next = applyRewrite(id, before, await runAi(rewritePrompt(id, before, { backstory: plan?.backstory })));
      if (docKey.current !== key) return;
      if (next === before) return setMessage({ tone: "warn", text: "The AI returned the same text." });
      setHistory((h) => recordChange(h, before, REWRITES.find((r) => r.id === id)?.label ?? "Rewrite"));
      setBody(next);
    } catch (e) {
      if (docKey.current === key) setMessage({ tone: "bad", text: errorMessage(e) });
    } finally {
      setBusy(null);
      setRewriting(null);
    }
  };

  const stepHistory = (step: typeof undoChange) => {
    const r = step(history, body);
    if (!r) return;
    setHistory(r.history);
    setBody(r.text);
  };

  const applyTemplate = (s: Scaffold) => {
    if (body.trim()) setHistory((h) => recordChange(h, body, s.template.label + " template"));
    setBody(s.body);
    if (!pillar && s.hook?.pillar) setPillar(s.hook.pillar);
    setMode("editor");
    setPicker(null);
  };

  /** Opens an idea as its linked draft and creates that draft the first time. Unsaved work is saved first. */
  const openIdea = async (i: Idea) => {
    setMessage(null);
    try {
      const open = editingId ? drafts.rows.find((d) => d.id === editingId) : null;
      if (body.trim() && status !== "published" && body !== open?.body) await saveDraft(status);
      const linked = linkedDraft(i, drafts.rows);
      const id = linked && linked.status !== "published" ? linked.id : await turnIdeaIntoDraft(i);
      const d = (await listRows<Draft>("drafts")).find((x) => x.id === id);
      if (!d) throw new Error("The draft for this idea could not be opened.");
      await drafts.reload();
      loadDraft(d);
      setIdea([i.title, i.notes].map((t) => t.trim()).filter(Boolean).join("\n\n"));
      setIdeasOpen(false);
      setMessage({ tone: "ok", text: linked ? "Opened the draft linked to this idea." : "Draft created and linked to this idea." });
    } catch (e) {
      setMessage({ tone: "bad", text: errorMessage(e) });
    }
  };

  /** Saves first, so what is published or attached is what you see here. */
  const withSaved = async (work: (d: Draft) => unknown) => {
    try {
      const d = await saveDraft(status);
      if (d) await work(d);
    } catch (e) {
      setMessage({ tone: "bad", text: errorMessage(e) });
    }
  };

  const markPublished = () =>
    withSaved(async (d) => {
      await publishDraft(d.id);
      setStatus("published");
      setMessage({ tone: "ok", text: "Marked as published. The 2-hour audition window has started." });
    });

  const makeHooks = async (useAi: boolean) => {
    const src = idea.trim() || body.trim();
    if (!src) return setMessage({ tone: "warn", text: "Write an idea first." });
    setBusy("hooks");
    setMessage(null);
    setLabOpen(true);
    try {
      const list = useAi ? parseHooks(await runAi(hooksPrompt(src))) : manualHooks(src);
      setHooks([0, 1, 2, 3, 4].map((i) => list[i] ?? ""));
      setPickedHook(null);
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

  const draftFromHook = async (hook: string, index: number) => {
    setBusy("draft");
    setMessage(null);
    setPickedHook(index);
    try {
      setBody((await runAi(draftPrompt(idea.trim() || body.trim(), hook))).trim());
    } catch (e) {
      setMessage({ tone: "bad", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const pickHook = (hook: string, index?: number) => {
    if (!hook.trim()) return;
    if (index !== undefined) setPickedHook(index);
    const linesArr = body.split("\n");
    const idx = linesArr.findIndex((l) => l.trim().length > 0);
    if (idx === -1) setBody(hook.trim());
    else {
      linesArr[idx] = hook.trim();
      setBody(linesArr.join("\n"));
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

  const saveDraft = async (wanted: DraftStatus): Promise<Draft | null> => {
    if (!body.trim()) {
      setMessage({ tone: "warn", text: "The draft is empty." });
      return null;
    }
    // A published draft stays published, so editing it can never queue the same post again.
    const next = status === "published" ? "published" : wanted;
    const nowIso = new Date().toISOString();
    const saved = await drafts.save({
      ...(editingId ? { id: editingId } : { created_at: nowIso }),
      body,
      status: next,
      angle: angle ?? (pillar ? "pillar:" + pillar : null),
      idea_id: ideaId,
      pillar,
      format,
      parent_post_id: parentId,
      source_url: angle === "quote" ? sourceUrl : firstReply.trim() || null,
      hook_options: JSON.stringify(hooks.filter((h) => h.trim())),
      preflight_score: result.score,
      preflight_flags: JSON.stringify(result.flags),
      planned_at: plannedAt ? new Date(plannedAt).toISOString() : null,
      updated_at: nowIso,
    });
    setEditingId(saved.id);
    setStatus(next);
    await syncIdeaForDraft(saved.id, next);
    setMessage({ tone: "ok", text: next === "ready" ? "Saved as ready in the queue." : next === "published" ? "Saved. This draft is already published." : "Draft saved." });
    return saved;
  };

  const saveSplit = async () => {
    const nowIso = new Date().toISOString();
    const id = ideaId ?? newIdeaId();
    for (const s of split) {
      if (!s.body.trim()) continue;
      const r = scoreDraft(s.body, { publishedAt: posts.rows.map((p) => p.published_at), now });
      await drafts.save({ body: s.body, angle: s.angle, pillar, parent_post_id: parentId, idea_id: id, status: "draft", preflight_score: r.score, preflight_flags: JSON.stringify(r.flags), created_at: nowIso, updated_at: nowIso });
    }
    setMessage({ tone: "ok", text: "Saved the split posts to the queue." });
  };

  const newDraft = () => {
    docKey.current++;
    setHistory(EMPTY_HISTORY);
    setEditingId(null);
    setStatus("draft");
    setBody("");
    setAngle(null);
    setSourceUrl(null);
    setIdeaId(null);
    setParentId(null);
    setFormat("");
    setPlannedAt("");
    setPickedHook(null);
    setFirstReply("");
    setMessage(null);
  };

  // ⌘S saves the draft; ↑ / ↓ switch drafts when not typing in a field.
  const keyState = useRef({ saveDraft, visibleDrafts, editingId, loadDraft, status });
  keyState.current = { saveDraft, visibleDrafts, editingId, loadDraft, status };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyState.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void s.saveDraft(s.status === "ready" ? "ready" : "draft");
        return;
      }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (s.visibleDrafts.length === 0) return;
      e.preventDefault();
      const idx = s.visibleDrafts.findIndex((d) => d.id === s.editingId);
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = idx === -1 ? (step === 1 ? 0 : s.visibleDrafts.length - 1) : (idx + step + s.visibleDrafts.length) % s.visibleDrafts.length;
      s.loadDraft(s.visibleDrafts[next]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const statusTone = status === "ready" ? "emerald" : status === "published" ? "cyan" : "amber";
  const pillarIdx = pillars.findIndex((p) => p.name === pillar);
  const activePillarTone = pillar ? pillarTone(pillar, pillars) : "slate";
  const ringScore = body.trim() ? result.score : 0;
  const parent = findParent(parentId, posts.rows);
  const editing = drafts.rows.find((d) => d.id === editingId) ?? null;
  const visualPath = editing?.visual_path ?? null;
  const hasVisual = isVisualFile(visualPath);
  const pickVisual = () =>
    withSaved((d) => {
      setVisualTarget(d.id);
      onOpenVisuals();
    });
  const autoFormat = draftFormat({ body, angle, visual_path: visualPath, format: "" });

  return (
    <div className="studio-page">
      <header className="studio-topbar" data-tauri-drag-region>
        <div className="studio-topbar-left">
          <h1 className="studio-topbar-title">
            <span className="muted tabular-nums">02</span> Studio
          </h1>
          <span className={"studio-status studio-status-" + statusTone}>
            <span className="studio-status-dot" /> {statusLabel(status)}
          </span>
          <label className={"studio-pillar studio-tone-" + activePillarTone} title="Content pillar">
            <span className="studio-pillar-label">Pillar</span>
            <span className="studio-pillar-dot" style={{ background: pillarIdx >= 0 || pillar ? undefined : "var(--faint)" }} />
            <select value={pillar} onChange={(e) => setPillar(e.target.value)} aria-label="Content pillar">
              <option value="">No pillar</option>
              {pillars.map((p) => (
                <option key={p.name} value={p.name}>{p.name}</option>
              ))}
              {pillar && pillarIdx < 0 && <option value={pillar}>{pillar}</option>}
            </select>
            <ChevronDown size={13} className="studio-pillar-chev" aria-hidden />
          </label>
          <label className="studio-pillar studio-tone-indigo" title="Post format, used by the breakdown in Measure">
            <span className="studio-pillar-label">Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as PostFormat | "")} aria-label="Post format">
              <option value="">Auto: {formatLabel(autoFormat)}</option>
              {POST_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
            <ChevronDown size={13} className="studio-pillar-chev" aria-hidden />
          </label>
          {angle && <span className="chip studio-angle">{ANGLE_LABEL[angle as keyof typeof ANGLE_LABEL] ?? (angle === "v2" ? "V2" : angle)}</span>}
          <div className="seg studio-mode" role="tablist" aria-label="Studio view">
            <button role="tab" aria-label="Editor" aria-selected={mode === "editor"} className={"seg-btn " + (mode === "editor" ? "seg-btn-active" : "")} onClick={() => setMode("editor")}>
              <PenLine size={13} /> <span className="studio-tab-text">Editor</span>
            </button>
            <button role="tab" aria-label="X Feed Preview" aria-selected={mode === "preview"} className={"seg-btn " + (mode === "preview" ? "seg-btn-active" : "")} onClick={() => setMode("preview")}>
              <Eye size={13} /> <span className="studio-wide">X Feed Preview</span><span className="studio-narrow studio-tab-text">Preview</span>
            </button>
          </div>
        </div>
        <div className="studio-topbar-right">
          <button className="btn" onClick={newDraft} aria-label="New draft">
            <Plus size={14} /> <span className="studio-wide">New</span>
          </button>
          <button className="btn" onClick={() => void saveDraft("draft")} title="Save draft (⌘S)" aria-label="Save draft">
            <Save size={14} /> <span className="studio-wide">Save draft</span>
          </button>
          <button
            className={"btn btn-primary studio-ready-btn " + (status === "ready" ? "studio-ready-on" : "")}
            disabled={status === "published"}
            onClick={() => void saveDraft(status === "ready" ? "draft" : "ready")}
            title={status === "ready" ? "Ready. Click to move back to draft." : "Mark this draft ready"}
          >
            <Check size={14} /> {status === "ready" ? "Ready" : "Mark ready"}
          </button>
        </div>
      </header>

      <div className="studio-scroll">
        <div className="studio-grid">
          <div className="studio-main">
            {seed?.context && (
              <Notice>
                <strong>{seed.label ?? "From your plan"}</strong>: {seed.context}
              </Notice>
            )}

            <section className={"studio-card studio-lab " + (labOpen ? "" : "studio-lab-closed")}>
              <header className="studio-card-head">
                <div className="studio-card-title">
                  <span className="studio-icon-badge studio-icon-violet"><Lightbulb size={14} /></span>
                  <h2>Idea &amp; Hook Lab</h2>
                </div>
                <div className="studio-card-actions">
                  <button
                    className={"studio-ghost-btn " + (ideasOpen ? "studio-ghost-on" : "")}
                    aria-expanded={ideasOpen}
                    onClick={() => { setIdeasOpen((o) => !o || !labOpen); setLabOpen(true); }}
                  >
                    <Lightbulb size={13} /> Open from Idea Bank <span className="sc-chip-count">{bank.length}</span>
                  </button>
                  <button className="studio-ghost-btn" disabled={busy !== null} onClick={() => void makeHooks(false)}>
                    <Wand2 size={13} /> Suggest manually
                  </button>
                  <button className="btn studio-ai-btn" disabled={busy !== null} onClick={() => void makeHooks(true)}>
                    <Sparkles size={13} /> {busy === "hooks" ? "Writing…" : "Brainstorm 5 hooks with AI"}
                  </button>
                  <button className="studio-icon-btn" onClick={() => setLabOpen((o) => !o)} aria-expanded={labOpen} aria-label={labOpen ? "Collapse Idea & Hook Lab" : "Expand Idea & Hook Lab"}>
                    {labOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>
                </div>
              </header>
              {labOpen && (
                <div className="studio-lab-body">
                  {ideasOpen && (
                    <div className="studio-hook-picker studio-idea-picker" aria-label="Open ideas">
                      {bank.length === 0 && <Empty>No open ideas. Press ⌥⇧P anywhere to save one.</Empty>}
                      {bank.map((i) => (
                        <button key={i.id} className="studio-hook-pick" disabled={busy !== null} onClick={() => void openIdea(i)}>
                          <span className="studio-idea-main">
                            <strong className="truncate">{i.title}</strong>
                            {i.notes && <span className="muted truncate">{i.notes.replace(/\s+/g, " ")}</span>}
                          </span>
                          {i.pillar && <span className={"studio-pick-pillar truncate studio-tone-" + pillarTone(i.pillar, pillars)}>{i.pillar}</span>}
                          <span className="studio-idea-src">{i.status === "drafting" ? "Drafting" : sourceLabel(i.source)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="studio-idea-row">
                    <span className="studio-micro studio-idea-label">Idea</span>
                    <textarea className="studio-idea-input" rows={2} placeholder="One idea, in a sentence or two…" value={idea} onChange={(e) => setIdea(e.target.value)} />
                  </div>
                  <div className="studio-hooks-head">
                    <div>
                      <span className="studio-hooks-title">5 Hooks → Pick 1</span>
                      <span className="studio-hooks-sub">· generated from idea seed</span>
                    </div>
                    {matchedHook >= 0 ? (
                      <span className="studio-hooks-selected-note"><Check size={12} /> Hook #{matchedHook + 1} selected · used as first line</span>
                    ) : selectedHook >= 0 ? (
                      <span className="studio-hooks-selected-note"><Check size={12} /> Hook #{selectedHook + 1} selected</span>
                    ) : null}
                  </div>
                  <ol className="studio-hooks">
                    {hooks.map((h, i) => {
                      const selected = i === selectedHook;
                      return (
                        <li key={i} className={"studio-hook " + (selected ? "studio-hook-selected" : "")} onClick={() => h.trim() && setPickedHook(i)}>
                          <span className="studio-hook-num">{i + 1}</span>
                          <input
                            className="studio-hook-input"
                            value={h}
                            placeholder={"Hook " + (i + 1)}
                            aria-label={"Hook " + (i + 1)}
                            onFocus={() => h.trim() && setPickedHook(i)}
                            onChange={(e) => setHooks(hooks.map((x, j) => (j === i ? e.target.value : x)))}
                          />
                          {selected && <span className="studio-selected-pill"><Check size={11} /> Selected</span>}
                          <button className="studio-mini-btn" disabled={!h.trim()} onClick={(e) => { e.stopPropagation(); pickHook(h, i); }} title="Use as first line">
                            <CornerDownLeft size={12} /> Use as first line
                          </button>
                          <button className="studio-mini-btn studio-mini-ai" disabled={!h.trim() || busy !== null} onClick={(e) => { e.stopPropagation(); void draftFromHook(h, i); }} title="Uses your BYOK AI provider">
                            <Sparkles size={12} /> {busy === "draft" && pickedHook === i ? "Drafting…" : "Draft with AI"}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
            </section>

            <section className="studio-card studio-composer">
              <div className="studio-composer-bar">
                <div className="studio-composer-tools">
                  <button className="studio-tool-btn" aria-expanded={picker === "templates"} onClick={() => setPicker(picker === "templates" ? null : "templates")} title="Start from a post structure that works on X">
                    <LayoutTemplate size={13} /> Templates
                  </button>
                  <button className="studio-tool-btn" disabled={planHookList.length === 0} aria-expanded={picker === "hooks"} onClick={() => setPicker(picker === "hooks" ? null : "hooks")} title={planHookList.length === 0 ? "Import a plan with hooks to use this" : "Insert a hook from your plan"}>
                    <Pin size={13} /> Insert Hook from Plan
                  </button>
                  <button className="studio-tool-btn" disabled={!body.trim()} onClick={flatten} title="Remove 1/, 2/ thread markers and merge thread posts into one standalone post">
                    <UnfoldVertical size={13} /> Flatten Thread
                  </button>
                  {!hasVisual && (
                    <button className="studio-tool-btn" disabled={!body.trim() || status === "published"} onClick={() => void pickVisual()} title="Save this draft and make a card for it in 03 Visuals">
                      <ImagePlus size={13} /> Add visual
                    </button>
                  )}
                  {numberedThread(body) && <span className="studio-thread-chip">Looks like a thread</span>}
                </div>
                <div className={"studio-counter studio-counter-" + cTone} title={chars > charLimit ? "Over " + charLimit + " characters needs a Premium long post" : "Characters and lines"}>
                  <span className="studio-counter-track" aria-hidden>
                    <span className="studio-counter-fill" style={{ width: Math.min(100, (chars / charLimit) * 100) + "%" }} />
                  </span>
                  <span className="tabular-nums"><strong>{chars}</strong> <span className="muted">/ {charLimit} chars</span></span>
                  <span className="studio-counter-sep">·</span>
                  <span className="tabular-nums">{lines} {lines === 1 ? "line" : "lines"}</span>
                </div>
              </div>

              <div className="studio-rewrite" role="toolbar" aria-label="Rewrite with AI">
                <span className="studio-rewrite-label"><Sparkles size={12} /> Rewrite</span>
                {REWRITES.map((r) => (
                  <button key={r.id} className={"studio-mini-btn studio-mini-ai " + (rewriting === r.id ? "studio-rewriting" : "")} disabled={busy !== null || !body.trim()} onClick={() => void rewrite(r.id)} title={r.hint}>
                    {rewriting === r.id ? r.busy : r.label}
                  </button>
                ))}
                {(history.undo.length > 0 || history.redo.length > 0) && (
                  <span className="studio-history">
                    <button className="studio-mini-btn" disabled={history.undo.length === 0 || busy !== null} onClick={() => stepHistory(undoChange)} title={history.undo.length ? "Go back to the text before: " + history.undo[history.undo.length - 1].label : undefined}>
                      <Undo2 size={12} /> Undo{history.undo.length ? " " + history.undo[history.undo.length - 1].label.toLowerCase() : ""}
                    </button>
                    <button className="studio-mini-btn" disabled={history.redo.length === 0 || busy !== null} onClick={() => stepHistory(redoChange)} aria-label="Redo" title="Redo"><Redo2 size={12} /></button>
                  </span>
                )}
              </div>

              {parent && (
                <div className="ms-parent">
                  <Repeat2 size={13} />
                  <span className="truncate">Follows up on “{draftPreview(parent)}”{parent.views !== null && <span className="muted"> · {parent.views.toLocaleString()} views to beat</span>}</span>
                  <button className="studio-mini-btn" onClick={() => setParentId(null)} title="Stop comparing this post with the original">Unlink</button>
                </div>
              )}

              {picker === "templates" && (
                <div className="studio-hook-picker studio-template-grid">
                  {templates.map((s) => (
                    <button key={s.template.id} className="studio-template" onClick={() => applyTemplate(s)}>
                      <strong>{s.template.label}</strong>
                      <span className="muted">{s.template.when}</span>
                      <span className="studio-template-open">{s.opener}</span>
                      <small>{s.hook ? "Opens with a hook from your plan" : "Generic opening line"}</small>
                    </button>
                  ))}
                </div>
              )}

              {picker === "hooks" && (
                <div className="studio-hook-picker">
                  {planHookList
                    .filter((h) => !pillar || !h.pillar || h.pillar === pillar)
                    .map((h: PlanHook, i) => (
                      <button
                        key={i}
                        className="studio-hook-pick"
                        onClick={() => {
                          insertHook(h);
                          setPicker(null);
                        }}
                      >
                        {h.pillar && <span className={"studio-pick-pillar studio-tone-" + pillarTone(h.pillar, pillars)}>{h.pillar}</span>}
                        <span>{h.text.length > 160 ? h.text.slice(0, 160) + "…" : h.text}</span>
                      </button>
                    ))}
                </div>
              )}

              {mode === "editor" ? (
                <textarea className="studio-editor" placeholder="Write your post…" value={body} onChange={(e) => setBody(e.target.value)} readOnly={busy === "rewrite"} aria-busy={busy === "rewrite"} spellCheck />
              ) : (
                <div className="studio-preview">
                  <article className="studio-xpost">
                    <div className="studio-xavatar" aria-hidden>{handle.replace("@", "").slice(0, 1).toUpperCase()}</div>
                    <div className="studio-xbody">
                      <div className="studio-xhead">
                        <strong>{handle.replace("@", "")}</strong>
                        <span className="muted">{handle}</span>
                        <span className="muted">· {plannedAt ? shortSlot(new Date(plannedAt).toISOString(), now) : "now"}</span>
                      </div>
                      <div className="studio-xtext">{body.trim() ? body : <span className="muted">Your post preview appears here.</span>}</div>
                      <VisualThumb path={visualPath} className="vis-thumb-feed" />
                      {firstReply.trim() && (
                        <div className="studio-xreply">
                          <div className="studio-xthread-line" aria-hidden />
                          <div className="studio-xavatar studio-xavatar-sm" aria-hidden>{handle.replace("@", "").slice(0, 1).toUpperCase()}</div>
                          <div className="studio-xbody">
                            <div className="studio-xhead">
                              <strong>{handle.replace("@", "")}</strong>
                              <span className="muted">{handle}</span>
                            </div>
                            <div className="studio-xtext studio-xlink">{firstReply}</div>
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                </div>
              )}

              {hasVisual && editing && (
                <div className="studio-visual">
                  <VisualThumb path={visualPath} />
                  <span className="muted">Attached visual</span>
                  {status !== "published" && (
                    <>
                      <button className="studio-mini-btn" onClick={() => void pickVisual()}><ImagePlus size={12} /> Replace</button>
                      <button className="studio-mini-btn" onClick={() => void detachVisual(editing).catch((e: unknown) => setMessage({ tone: "bad", text: errorMessage(e) }))}><Trash2 size={12} /> Remove</button>
                    </>
                  )}
                </div>
              )}

              {message && <div className="studio-message"><Notice tone={message.tone}>{message.text}</Notice></div>}

              <div className="studio-composer-foot">
                <div className="studio-foot-col">
                  <div className="studio-foot-label">
                    <span className="studio-micro"><Clock size={11} /> Planned slot</span>
                  </div>
                  <div className="studio-foot-fields">
                    <label className="studio-slot" title="Planned time (for the spacing check)">
                      <Clock size={13} className="muted" />
                      <span className={"tabular-nums " + (plannedAt ? "" : "muted")}>{formatSlot(plannedAt)}</span>
                      <input
                        ref={slotRef}
                        type="datetime-local"
                        value={plannedAt}
                        onChange={(e) => setPlannedAt(e.target.value)}
                        aria-label="Planned slot"
                        onClick={(e) => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* picker unsupported */ } }}
                      />
                    </label>
                    <span className={"studio-spacing " + (spacingClear ? "studio-spacing-ok" : "studio-spacing-warn")}>
                      {spacingClear ? <><Check size={12} /> 4h+ clear</> : <><Clock size={12} /> Under 4h gap</>}
                    </span>
                  </div>
                </div>
                <div className="studio-foot-col">
                  <div className="studio-foot-label">
                    <span className="studio-micro"><Link2 size={11} /> First-reply link companion</span>
                    <span className="studio-foot-hint"><Link2 size={11} /> Links stay out of the main post</span>
                  </div>
                  <div className="studio-foot-fields">
                    <input className="studio-reply-input" placeholder="https://…" value={firstReply} onChange={(e) => setFirstReply(e.target.value)} aria-label="First-reply link companion" />
                    <button
                      className="studio-mini-btn"
                      disabled={!firstReply.trim()}
                      onClick={() => {
                        void navigator.clipboard.writeText(firstReply.trim());
                        setReplyCopied(true);
                        setTimeout(() => setReplyCopied(false), 1500);
                      }}
                    >
                      {replyCopied ? <Check size={12} /> : <Copy size={12} />} {replyCopied ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>
              </div>

              {status !== "published" && (
                <div className="studio-ship">
                  <span className="muted">
                    {placeholders(body).length > 0 ? "Fill in the [brackets] before you post." : direct.ready ? "Nothing is posted until you confirm." : "Perch never posts for you."}
                  </span>
                  <button className="studio-mini-btn" disabled={!body.trim()} onClick={() => void markPublished()} title="Use this after you posted it on X"><Check size={12} /> Mark published</button>
                  {direct.ready && (
                    <button className="studio-mini-btn px-btn" disabled={!body.trim() || busy !== null} onClick={() => void withSaved((d) => setPublishing(d))}><Send size={12} /> Publish directly to X</button>
                  )}
                  <button className="studio-mini-btn studio-ship-main" disabled={!body.trim()} onClick={() => void copyAndOpenComposer({ body }).catch((e: unknown) => setMessage({ tone: "bad", text: errorMessage(e) }))}><ExternalLink size={12} /> Copy &amp; Open X Composer</button>
                </div>
              )}
            </section>

            <section ref={splitRef} className="studio-card studio-tools">
              <button className="studio-tools-toggle" onClick={() => setToolsOpen((o) => !o)} aria-expanded={toolsOpen}>
                <span className="studio-card-title">
                  <span className="studio-icon-badge studio-icon-indigo"><Sparkles size={13} /></span>
                  <span className="studio-tools-title">More studio tools</span>
                  <span className="muted text-[12px]">1 Idea = 5 Posts · Voice Profile</span>
                </span>
                {toolsOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              {toolsOpen && (
                <div className="studio-tools-body">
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
              )}
            </section>
          </div>

          <aside className="studio-rail">
            <section className="studio-card studio-preflight">
              <header className="studio-card-head">
                <div className="studio-card-title">
                  <span className="studio-icon-badge studio-icon-emerald"><Check size={13} /></span>
                  <h2>Maxim Pre-Flight</h2>
                </div>
                <span className="studio-count-pill">6 checks</span>
              </header>
              <div className="studio-score">
                <ScoreRing score={ringScore} ring={verdict.ring} />
                <div className="studio-score-text">
                  <span className={"studio-verdict studio-verdict-" + verdict.tone}>
                    {verdict.tone === "emerald" && <Check size={12} />}
                    {verdict.label}
                  </span>
                  <span className="studio-score-summary">{verdict.summary}</span>
                </div>
              </div>
              <ul className="studio-checks">
                {views.map((c) => (
                  <li key={c.id} className={"studio-check studio-check-" + c.status} title={c.detail}>
                    <span className="studio-check-icon" aria-hidden>
                      {c.status === "pass" ? <Check size={11} /> : c.status === "fail" ? "✕" : c.status === "warn" ? <span className="studio-check-dot" /> : <span className="studio-check-dot studio-check-dot-idle" />}
                    </span>
                    <span className="studio-check-label">{c.label}</span>
                    <span className="studio-check-value tabular-nums">{c.value}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="studio-card studio-drafts">
              <header className="studio-card-head">
                <div className="studio-card-title">
                  <span className="studio-icon-badge studio-icon-indigo"><PenLine size={13} /></span>
                  <h2>Drafts <span className="muted font-normal">({counts.all})</span></h2>
                </div>
                <span className="studio-count-pill studio-count-ready">{counts.ready} ready</span>
              </header>
              <div className="studio-filters" role="tablist" aria-label="Filter drafts">
                {(["all", "draft", "ready"] as DraftFilter[]).map((f) => (
                  <button key={f} role="tab" aria-selected={filter === f} className={"studio-filter " + (filter === f ? "studio-filter-active" : "")} onClick={() => setFilter(f)}>
                    {f === "all" ? "All" : f === "draft" ? "Draft" : "Ready"} <span className="tabular-nums">{counts[f]}</span>
                  </button>
                ))}
              </div>
              {visibleDrafts.length === 0 ? (
                <Empty>{counts.all === 0 ? "No drafts yet." : "No drafts in this filter."}</Empty>
              ) : (
                <ul className="studio-draft-list">
                  {visibleDrafts.map((d) => {
                    const p = draftPillar(d);
                    const tone = d.status === "ready" ? "emerald" : d.status === "published" ? "cyan" : "amber";
                    return (
                      <li key={d.id}>
                        <button className={"studio-draft " + (d.id === editingId ? "studio-draft-active" : "")} onClick={() => loadDraft(d)} aria-current={d.id === editingId ? "true" : undefined}>
                          <span className="studio-draft-top">
                            <span className="studio-draft-preview">{draftPreview(d)}</span>
                            <VisualThumb path={d.visual_path} className="vis-thumb-sm" />
                          </span>
                          <span className="studio-draft-meta">
                            <span className={"studio-status studio-status-sm studio-status-" + tone}><span className="studio-status-dot" /> {statusLabel(d.status)}</span>
                            {p && (
                              <span className={"studio-draft-pillar studio-tone-" + pillarTone(p, pillars)}>
                                <span className="studio-pillar-dot" /> <span className="truncate">{p}</span>
                              </span>
                            )}
                            <span className="studio-draft-time tabular-nums"><Clock size={11} /> {shortSlot(d.planned_at, now)}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <footer className="studio-drafts-foot">
                <span><span className="kbd">↑</span> <span className="kbd">↓</span> to switch drafts</span>
                <span><span className="kbd">⌘S</span></span>
              </footer>
            </section>
          </aside>
        </div>
      </div>
      {publishing && (
        <PublishDialog
          draft={publishing}
          data={{ drafts: drafts.rows, posts: posts.rows }}
          onDone={() => { if (editingId === publishing.id) setStatus("published"); }}
          onClose={() => setPublishing(null)}
        />
      )}
    </div>
  );
}

function ScoreRing({ score, ring }: { score: number; ring: "good" | "mid" | "low" | "empty" }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  return (
    <div className={"studio-ring studio-ring-" + ring} role="img" aria-label={`Pre-flight score ${score} of 100`}>
      <svg viewBox="0 0 72 72" width="72" height="72" aria-hidden>
        <defs>
          <linearGradient id="studio-ring-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--plan-emerald)" />
            <stop offset="100%" stopColor="var(--plan-cyan)" />
          </linearGradient>
        </defs>
        <circle className="studio-ring-track" cx="36" cy="36" r={r} />
        <circle
          className="studio-ring-arc"
          cx="36"
          cy="36"
          r={r}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          transform="rotate(-90 36 36)"
        />
      </svg>
      <div className="studio-ring-label">
        <strong className="tabular-nums">{score}</strong>
        <span>/ 100</span>
      </div>
    </div>
  );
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
