import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  Download,
  Expand,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Maximize2,
  MessageCircle,
  Minus,
  MousePointer2,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  Repeat2,
  Sparkles,
  Square,
  Trash2,
  BarChart3,
} from "lucide-react";
import { useRows } from "../lib/hooks";
import { upsertRow } from "../lib/storage";
import { attachVisual, isVisualFile, takeVisualTarget } from "../lib/draftVisual";
import type { Draft, Profile } from "../lib/types";
import {
  ASPECTS,
  FONT_PAIRS,
  PRESETS,
  STORAGE_KEY,
  TEMPLATES,
  TITLE_MAX,
  VISUAL_SEED_KEY,
  aspectSize,
  autoFitLocal,
  defaultDoc,
  docFromPost,
  draftBodyFor,
  examplesFor,
  getPreset,
  initialsFor,
  normalizeHandle,
  reviveDoc,
  suggestTemplate,
  type Aspect,
  type FontPairId,
  type PresetId,
  type TemplateId,
  type Texture,
  type VisualDoc,
  type VisualSeed,
} from "../lib/visualsModel";
import { canvasToBlob, renderVisual } from "../lib/visualsRender";

type Tab = "content" | "template" | "style";

function loadDoc(): VisualDoc {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return reviveDoc(raw ? JSON.parse(raw) : null);
  } catch {
    return defaultDoc();
  }
}

function move<T>(arr: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (j < 0 || j >= arr.length) return arr;
  const next = [...arr];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />;
}

function Field({ label, right, children }: { label: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between">
        <span className="label mb-0">{label}</span>
        {right}
      </span>
      {children}
    </label>
  );
}

function RowTools({ onUp, onDown, onDelete, disableUp, disableDown }: { onUp: () => void; onDown: () => void; onDelete: () => void; disableUp: boolean; disableDown: boolean }) {
  return (
    <span className="flex shrink-0 items-center">
      <button type="button" className="icon-btn !h-6 !w-5" onClick={onUp} disabled={disableUp} title="Move up"><ArrowUp size={12} /></button>
      <button type="button" className="icon-btn !h-6 !w-5" onClick={onDown} disabled={disableDown} title="Move down"><ArrowDown size={12} /></button>
      <button type="button" className="icon-btn !h-6 !w-5" onClick={onDelete} title="Delete"><Trash2 size={12} /></button>
    </span>
  );
}

function TextRows({ rows, onChange, placeholder, addLabel = "Add point", max = 6 }: { rows: string[]; onChange: (r: string[]) => void; placeholder?: string; addLabel?: string; max?: number }) {
  return (
    <div className="space-y-1.5">
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-1 rounded-lg border pr-1" style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--bg) 70%, var(--panel))" }}>
          <input
            className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-[12.5px] outline-none"
            value={r}
            placeholder={placeholder}
            onChange={(e) => onChange(rows.map((x, j) => (j === i ? e.target.value : x)))}
          />
          <RowTools onUp={() => onChange(move(rows, i, -1))} onDown={() => onChange(move(rows, i, 1))} onDelete={() => onChange(rows.filter((_, j) => j !== i))} disableUp={i === 0} disableDown={i === rows.length - 1} />
        </div>
      ))}
      {rows.length < max && (
        <button type="button" className="flex items-center gap-1 px-1 py-0.5 text-[12px] font-medium" style={{ color: "var(--accent)" }} onClick={() => onChange([...rows, ""])}>
          <Plus size={12} /> {addLabel}
        </button>
      )}
    </div>
  );
}

function SectionCard({ title, meta, accent, children }: { title: string; meta?: string; accent?: boolean; children: ReactNode }) {
  return (
    <div className="rounded-xl border p-3" style={{ borderColor: accent ? "var(--accent-border)" : "var(--border)", background: "color-mix(in srgb, var(--panel-2) 55%, transparent)" }}>
      <div className="mb-2.5 flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: accent ? "var(--accent)" : "var(--faint)" }} />
        <span className="text-[12.5px] font-semibold">{title}</span>
        {meta && <span className="muted text-[11px]">· {meta}</span>}
      </div>
      <div className="space-y-2.5">{children}</div>
    </div>
  );
}

/** Miniature layout sketch used in the template grid. */
function TemplateThumb({ id }: { id: TemplateId }) {
  const line = (w: string, o = 0.5) => <span className="block h-[3px] rounded-full" style={{ width: w, background: "var(--text)", opacity: o }} />;
  const accentLine = (w: string) => <span className="block h-[3px] rounded-full" style={{ width: w, background: "var(--accent)" }} />;
  return (
    <div className="relative h-[74px] w-full overflow-hidden rounded-lg border p-2.5" style={{ borderColor: "var(--border)", background: "linear-gradient(135deg, color-mix(in srgb, var(--accent) 10%, var(--bg)), var(--bg))" }}>
      {id === "contrast" && (
        <div className="flex h-full flex-col gap-1.5">
          {line("55%", 0.7)}
          {accentLine("38%")}
          <div className="mt-auto grid grid-cols-2 gap-1.5">
            <div className="h-7 rounded border" style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--panel-2) 80%, transparent)" }} />
            <div className="h-7 rounded border" style={{ borderColor: "var(--accent-border)", background: "var(--accent-soft)" }} />
          </div>
        </div>
      )}
      {id === "timeline" && (
        <div className="flex h-full flex-col gap-1.5">
          {line("50%", 0.7)}
          <div className="mt-1 flex flex-1 gap-2">
            <div className="flex flex-col items-center gap-1">
              {[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ background: "var(--accent)", opacity: 1 - i * 0.25 }} />)}
            </div>
            <div className="flex flex-1 flex-col justify-between py-0.5">
              {line("80%", 0.5)}
              {line("65%", 0.4)}
              {line("72%", 0.3)}
            </div>
          </div>
        </div>
      )}
      {id === "bars" && (
        <div className="flex h-full flex-col gap-1.5">
          <div className="flex items-start justify-between">
            {line("48%", 0.7)}
            <span className="text-[13px] font-bold leading-none" style={{ color: "var(--accent)" }}>14.8×</span>
          </div>
          <div className="mt-auto space-y-1">
            {["90%", "62%", "40%"].map((w, i) => (
              <div key={w} className="flex items-center gap-1.5">
                <span className="h-[3px] w-4 rounded-full" style={{ background: "var(--text)", opacity: 0.35 }} />
                <span className="h-[4px] rounded-full" style={{ width: w, background: "var(--accent)", opacity: 1 - i * 0.28 }} />
              </div>
            ))}
          </div>
        </div>
      )}
      {id === "stat" && (
        <div className="flex h-full flex-col items-center justify-center gap-1.5">
          <span className="text-[22px] font-extrabold leading-none tracking-tight" style={{ color: "var(--text)" }}>14.8<span style={{ color: "var(--accent)" }}>×</span></span>
          {line("46%", 0.4)}
        </div>
      )}
      {id === "quote" && (
        <div className="flex h-full flex-col gap-1.5">
          <span className="-mb-1 text-[18px] font-bold leading-none" style={{ color: "var(--accent)" }}>“</span>
          {line("85%", 0.7)}
          {line("70%", 0.55)}
          <div className="mt-auto">{accentLine("26%")}</div>
        </div>
      )}
      {id === "ranked" && (
        <div className="flex h-full flex-col gap-1.5">
          {line("45%", 0.7)}
          <div className="mt-auto space-y-1.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-1.5">
                <span className="text-[8px] font-semibold leading-none" style={{ color: "var(--accent)" }}>{i + 1}</span>
                {line(i === 0 ? "70%" : i === 1 ? "58%" : "64%", 0.45)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function PresetGrid({ value, onChange, cols = 3 }: { value: PresetId; onChange: (p: PresetId) => void; cols?: number }) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {PRESETS.map((p) => {
        const active = p.id === value;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => onChange(p.id)}
            className="rounded-lg border p-1.5 text-left transition"
            style={{ borderColor: active ? "var(--accent)" : "var(--border)", boxShadow: active ? "0 0 0 2px var(--accent-soft)" : undefined, background: "color-mix(in srgb, var(--panel-2) 50%, transparent)" }}
            title={p.name}
          >
            <span className="flex h-9 items-center justify-between rounded-md px-2" style={{ background: p.swatchBg, border: "1px solid " + (p.dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)") }}>
              <span className="text-[13px] font-semibold" style={{ color: p.fg }}>Aa</span>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.accent }} />
            </span>
            <span className="mt-1 block truncate text-[11px]" style={{ color: active ? "var(--text)" : "var(--muted)" }}>{p.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The card that was open before a post filled this one. Kept until you restore or dismiss it. */
const BEFORE_KEY = STORAGE_KEY + ":before-post";

function takeVisualSeed(): VisualSeed | null {
  const raw = sessionStorage.getItem(VISUAL_SEED_KEY);
  if (!raw) return null;
  sessionStorage.removeItem(VISUAL_SEED_KEY);
  try {
    return JSON.parse(raw) as VisualSeed;
  } catch {
    return null;
  }
}

export function Visuals({ onOpenDraft }: { onOpenDraft: (id: number) => void }) {
  const profiles = useRows<Profile>("profiles");
  const drafts = useRows<Draft>("drafts");
  // A post sent from Measure fills the card.
  const [seed, setSeed] = useState<VisualSeed | null>(takeVisualSeed);
  const [doc, setDoc] = useState<VisualDoc>(() => (seed ? docFromPost(seed, loadDoc()) : loadDoc()));
  const [canRestore, setCanRestore] = useState(() => {
    if (seed && !localStorage.getItem(BEFORE_KEY)) localStorage.setItem(BEFORE_KEY, JSON.stringify(loadDoc()));
    return localStorage.getItem(BEFORE_KEY) !== null;
  });
  const closeRestore = (restore: boolean) => {
    if (restore) {
      setDoc(reviveDoc(JSON.parse(localStorage.getItem(BEFORE_KEY) ?? "null")));
      setSeed(null);
    }
    localStorage.removeItem(BEFORE_KEY);
    setCanRestore(false);
  };
  const [tab, setTab] = useState<Tab>("content");
  // Studio opens this tab with the draft that needs a visual.
  const [draftId, setDraftId] = useState<string>(takeVisualTarget);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const attachRef = useRef<HTMLDivElement>(null);
  const [promptText, setPromptText] = useState("");
  const [promptOpen, setPromptOpen] = useState(false);
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [fitScale, setFitScale] = useState(0.7);
  const [toast, setToast] = useState<{ tone: "ok" | "bad"; text: string; draftId?: number } | null>(null);
  const toastTimer = useRef(0);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const eyebrowRef = useRef<HTMLInputElement>(null);
  const handleTouched = useRef(false);

  const profileHandle = normalizeHandle(profiles.rows[0]?.handle);
  const displayName = profiles.rows[0]?.display_name?.trim() || "";

  const update = useCallback((patch: Partial<VisualDoc> | ((d: VisualDoc) => VisualDoc)) => {
    setDoc((d) => (typeof patch === "function" ? patch(d) : { ...d, ...patch }));
  }, []);

  // Default the footer handle to the profile handle until the user edits it.
  useEffect(() => {
    if (!profileHandle || handleTouched.current) return;
    setDoc((d) => (d.handle === "@JSDevlife" || !d.handle ? { ...d, handle: profileHandle, quote: { ...d.quote, author: d.quote.author === "@JSDevlife" ? profileHandle : d.quote.author } } : d));
  }, [profileHandle]);

  // Autosave
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
        setSavedAt(Date.now());
      } catch {
        /* storage full or unavailable */
      }
    }, 350);
    return () => clearTimeout(t);
  }, [doc]);

  // Render preview
  useEffect(() => {
    if (canvasRef.current) renderVisual(canvasRef.current, doc);
  }, [doc]);

  const size = aspectSize(doc.aspect);

  // Fit scale
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const compute = () => {
      const padX = doc.feedPreview ? 120 : 72;
      const padY = doc.feedPreview ? 250 : 120;
      const availW = Math.max(200, el.clientWidth - padX);
      const availH = Math.max(200, el.clientHeight - padY);
      setFitScale(Math.min(availW / (size.w / 2), availH / (size.h / 2), 1));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size.w, size.h, doc.feedPreview]);

  const scale = zoom === "fit" ? fitScale : zoom;

  const showToast = useCallback((text: string, tone: "ok" | "bad" = "ok", draftId?: number) => {
    setToast({ tone, text, draftId });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), draftId ? 7000 : 2600);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    if (!attachOpen) return;
    const onDown = (e: MouseEvent) => !attachRef.current?.contains(e.target as Node) && setAttachOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setAttachOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [attachOpen]);

  const exportCanvas = useCallback(() => {
    const c = document.createElement("canvas");
    renderVisual(c, doc);
    return c;
  }, [doc]);

  const exportPng = useCallback(async () => {
    try {
      const blob = await canvasToBlob(exportCanvas());
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `notegami-${doc.template}-${doc.aspect.replace(":", "x")}-${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(`Exported ${size.w}×${size.h} PNG`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "bad");
    }
  }, [doc.template, doc.aspect, exportCanvas, showToast, size.w, size.h]);

  const copyImage = useCallback(async () => {
    try {
      const blob = await canvasToBlob(exportCanvas());
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("Clipboard images aren't supported here. Use Export 2× PNG instead.");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      showToast("Image copied to clipboard");
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "bad");
    }
  }, [exportCanvas, showToast]);

  /** Exports the card and attaches it to a draft. Without one, a new draft is made from the card's text. */
  const attachTo = async (target: Draft | null) => {
    setAttaching(true);
    try {
      const nowIso = new Date().toISOString();
      const draft =
        target ??
        (await upsertRow<Draft>("drafts", {
          profile_id: 1,
          body: draftBodyFor(doc),
          status: "draft",
          angle: "visual:" + doc.template,
          visual_path: null,
          ...(seed ? { pillar: seed.pillar, parent_post_id: String(seed.post_id) } : {}),
          created_at: nowIso,
          updated_at: nowIso,
        }));
      await attachVisual(draft, exportCanvas());
      setDraftId(String(draft.id));
      setAttachOpen(false);
      showToast(target ? "Attached to your draft" : "New draft created with this visual", "ok", draft.id);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "bad");
    } finally {
      setAttaching(false);
    }
  };

  // ⌘E export
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "e") {
        e.preventDefault();
        void exportPng();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exportPng]);

  const autoFit = () => {
    const selected = drafts.rows.find((d) => String(d.id) === draftId);
    const text = (promptText.trim() || selected?.body || "").trim();
    if (!text) {
      setPromptOpen(true);
      showToast("Pick a draft or paste a rough idea first", "bad");
      return;
    }
    update((d) => autoFitLocal(text, d, d.template));
    showToast("Filled " + (TEMPLATES.find((t) => t.id === doc.template)?.name ?? "template") + " from text");
  };

  const focusField = (which: "title" | "eyebrow") => {
    setTab("content");
    setTimeout(() => {
      const el = which === "title" ? titleRef.current : eyebrowRef.current;
      el?.focus();
      el?.select?.();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 30);
  };

  const templateInfo = TEMPLATES.find((t) => t.id === doc.template) ?? TEMPLATES[0];
  const preset = getPreset(doc.preset);
  const examples = examplesFor(doc.template);
  const suggested = promptText.trim() ? suggestTemplate(promptText) : null;

  const sortedDrafts = useMemo(() => [...drafts.rows].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || "")).slice(0, 40), [drafts.rows]);

  const attachable = useMemo(() => {
    const open = sortedDrafts.filter((d) => d.status !== "published");
    return [...open.filter((d) => String(d.id) === draftId), ...open.filter((d) => String(d.id) !== draftId)];
  }, [sortedDrafts, draftId]);

  const setContrast = (side: "left" | "right", patch: Partial<VisualDoc["contrast"]["left"]>) =>
    update((d) => ({ ...d, contrast: { ...d.contrast, [side]: { ...d.contrast[side], ...patch } } }));

  const previewW = (size.w / 2) * scale;
  const previewH = (size.h / 2) * scale;

  const feedHandle = (doc.handle || "@yourhandle").replace(/^@/, "");
  const feedName = displayName || feedHandle;

  return (
    <div className="flex h-full min-h-0 flex-col" style={{ background: "var(--bg)" }}>
      {/* Top toolbar */}
      <div className="flex h-12 shrink-0 items-center gap-3 border-b px-4" style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--sidebar) 70%, var(--bg))" }} data-tauri-drag-region>
        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="muted tabular-nums">03</span>
          <span className="font-semibold">Visuals</span>
          <span className="muted">/</span>
          <span className="muted truncate">Card &amp; Chart Studio</span>
        </div>
        <div className="mx-auto flex items-center gap-2">
          <div className="seg">
            {ASPECTS.map((a) => {
              const Icon = a.id === "16:9" ? RectangleHorizontal : a.id === "4:5" ? RectangleVertical : Square;
              return (
                <button key={a.id} type="button" className={"seg-btn " + (doc.aspect === a.id ? "seg-btn-active" : "")} onClick={() => update({ aspect: a.id as Aspect })} title={`${a.w}×${a.h}`}>
                  <Icon size={13} /> {a.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="seg flex items-center gap-2 whitespace-nowrap !px-2.5 !py-[6px] text-[12.5px] font-medium"
            style={{ color: doc.feedPreview ? "var(--text)" : "var(--muted)" }}
            onClick={() => update({ feedPreview: !doc.feedPreview })}
            aria-pressed={doc.feedPreview}
          >
            <MessageCircle size={13} /> Feed preview
            <span className="switch pointer-events-none" aria-checked={doc.feedPreview} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn" onClick={() => void copyImage()}>
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy Image"}
          </button>
          <div className="vis-attach" ref={attachRef}>
            <button type="button" className="btn" onClick={() => setAttachOpen((o) => !o)} aria-expanded={attachOpen} aria-haspopup="menu" title="Add this image to a draft in Studio and Rhythm">
              <ImagePlus size={14} /> Attach to draft <ChevronDown size={12} />
            </button>
            {attachOpen && (
              <div className="vis-attach-menu" role="menu">
                <button type="button" role="menuitem" className="vis-attach-new" disabled={attaching} onClick={() => void attachTo(null)}>
                  <Plus size={13} /> {seed ? "New draft from this winner" : "New draft with this visual"}
                </button>
                {attachable.length > 0 && <span className="label mb-0 px-2 pt-1">Drafts</span>}
                <div className="vis-attach-list">
                  {attachable.map((d) => (
                    <button key={d.id} type="button" role="menuitem" disabled={attaching} className={String(d.id) === draftId ? "vis-attach-on" : ""} onClick={() => void attachTo(d)}>
                      <span className="truncate">{d.body.replace(/\s+/g, " ").slice(0, 90)}</span>
                      <small>{String(d.id) === draftId ? "Selected" : d.status === "ready" ? "Ready" : "Draft"}{isVisualFile(d.visual_path) ? " · replaces its visual" : ""}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <button type="button" className="btn btn-primary" onClick={() => void exportPng()}>
            <Download size={14} /> Export 2× PNG <span className="ml-0.5 rounded bg-white/15 px-1 text-[10.5px] font-medium">⌘E</span>
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Inspector */}
        <aside className="flex w-[330px] shrink-0 flex-col border-r" style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--sidebar) 55%, var(--bg))" }}>
          <div className="px-3 pt-3">
            <div className="grid grid-cols-3 gap-1 rounded-lg border p-1" style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--bg) 60%, transparent)" }}>
              {(["content", "template", "style"] as Tab[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className="rounded-md py-1.5 text-[12.5px] font-medium capitalize transition"
                  style={tab === t ? { background: "var(--panel-2)", color: "var(--text)", boxShadow: "0 0 0 1px var(--border-strong) inset" } : { color: "var(--muted)" }}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
            {tab === "content" && (
              <>
                <div className="rounded-xl border p-3" style={{ borderColor: "var(--accent-border)", background: "linear-gradient(180deg, var(--accent-soft), transparent)" }}>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[12.5px] font-semibold"><Sparkles size={13} style={{ color: "var(--accent)" }} /> Fill from Draft / Prompt</span>
                    <button type="button" className="btn !py-1 !text-[12px]" onClick={autoFit}><Sparkles size={12} /> Auto-fit</button>
                  </div>
                  <div className="relative">
                    <select
                      className="input !py-1.5 text-[12.5px]"
                      value={draftId}
                      onChange={(e) => {
                        setDraftId(e.target.value);
                        const d = drafts.rows.find((x) => String(x.id) === e.target.value);
                        if (d) setPromptText("");
                      }}
                    >
                      <option value="">{sortedDrafts.length ? "Choose a draft…" : "No drafts yet — paste text below"}</option>
                      {sortedDrafts.map((d) => (
                        <option key={d.id} value={String(d.id)}>Draft · {d.body.replace(/\s+/g, " ").slice(0, 48)}{d.body.length > 48 ? "…" : ""}</option>
                      ))}
                    </select>
                  </div>
                  <button type="button" className="muted mt-2 flex items-center gap-1 text-[11.5px]" onClick={() => setPromptOpen((o) => !o)}>
                    <ChevronDown size={12} className={promptOpen ? "rotate-180 transition" : "transition"} /> {promptOpen ? "Hide" : "Or paste"} a rough idea
                  </button>
                  {promptOpen && (
                    <textarea className="input mt-1.5 text-[12.5px]" rows={3} placeholder="Paste a draft or rough idea. One point per line works best." value={promptText} onChange={(e) => { setPromptText(e.target.value); if (e.target.value) setDraftId(""); }} />
                  )}
                  {suggested && suggested !== doc.template && (
                    <button type="button" className="mt-1.5 text-[11.5px] font-medium" style={{ color: "var(--accent)" }} onClick={() => update((d) => autoFitLocal(promptText, d, suggested))}>
                      Looks like a {TEMPLATES.find((t) => t.id === suggested)?.name} — fit that instead
                    </button>
                  )}
                  {examples.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span className="muted text-[11.5px]">Examples</span>
                      {examples.map((ex) => (
                        <button key={ex.id} type="button" className="chip !py-0.5 !text-[11.5px]" onClick={() => update((d) => ex.apply(d))}>{ex.label}</button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <Field label="Template">
                    <button type="button" className="input flex items-center justify-between text-left text-[12.5px]" onClick={() => setTab("template")}>
                      <span className="truncate">{templateInfo.name}</span>
                      <ChevronDown size={12} className="muted" />
                    </button>
                  </Field>
                  <div />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <Field label="Eyebrow / kicker">
                    <input ref={eyebrowRef} className="input text-[12.5px]" value={doc.eyebrow} onChange={(e) => update({ eyebrow: e.target.value })} placeholder="Building in public" />
                  </Field>
                  <Field label="Footer handle" right={<Switch checked={doc.showHandle} onChange={(v) => update({ showHandle: v })} label="Show footer handle" />}>
                    <input
                      className="input text-[12.5px]"
                      value={doc.handle}
                      onChange={(e) => {
                        handleTouched.current = true;
                        update({ handle: e.target.value });
                      }}
                      placeholder="@yourhandle"
                    />
                  </Field>
                </div>

                {doc.template !== "quote" && (
                  <Field
                    label="Title"
                    right={
                      <span className="flex items-center gap-2">
                        <button type="button" className={"chip !py-0 !text-[10.5px] " + (doc.highlightSecond ? "chip-active" : "")} onClick={() => update({ highlightSecond: !doc.highlightSecond })} title="Highlight the second sentence or line in the accent color">
                          Accent 2nd line
                        </button>
                        <span className="muted text-[11px] tabular-nums">{doc.title.length} / {TITLE_MAX}</span>
                      </span>
                    }
                  >
                    <textarea ref={titleRef} className="input text-[12.5px]" rows={2} value={doc.title} onChange={(e) => update({ title: e.target.value })} />
                  </Field>
                )}

                {doc.template === "contrast" &&
                  (["left", "right"] as const).map((side) => {
                    const col = doc.contrast[side];
                    return (
                      <SectionCard key={side} title={side === "left" ? "Left column" : "Right column"} meta={`${col.points.length} points`} accent={side === "right"}>
                        <div className="grid grid-cols-2 gap-2">
                          <Field label="Tag"><input className="input text-[12.5px]" value={col.tag} onChange={(e) => setContrast(side, { tag: e.target.value })} /></Field>
                          <Field label="Badge"><input className="input text-[12.5px]" value={col.badge} onChange={(e) => setContrast(side, { badge: e.target.value })} placeholder="Days 1-14" /></Field>
                        </div>
                        <Field label="Heading"><input className="input text-[12.5px]" value={col.heading} onChange={(e) => setContrast(side, { heading: e.target.value })} /></Field>
                        <TextRows rows={col.points} onChange={(points) => setContrast(side, { points })} />
                        <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                          <Field label="Metric"><input className="input text-[12.5px]" value={col.metric} onChange={(e) => setContrast(side, { metric: e.target.value })} /></Field>
                          <Field label="Metric label"><input className="input text-[12.5px]" value={col.metricLabel} onChange={(e) => setContrast(side, { metricLabel: e.target.value })} /></Field>
                        </div>
                      </SectionCard>
                    );
                  })}

                {doc.template === "bars" && (
                  <SectionCard title="Bars" meta={`${doc.bars.rows.length} rows`} accent>
                    <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                      <Field label="Hero stat"><input className="input text-[12.5px]" value={doc.bars.hero} onChange={(e) => update((d) => ({ ...d, bars: { ...d.bars, hero: e.target.value } }))} /></Field>
                      <Field label="Hero caption"><input className="input text-[12.5px]" value={doc.bars.heroCaption} onChange={(e) => update((d) => ({ ...d, bars: { ...d.bars, heroCaption: e.target.value } }))} /></Field>
                    </div>
                    <div className="space-y-1.5">
                      {doc.bars.rows.map((r, i) => (
                        <div key={i} className="rounded-lg border p-2" style={{ borderColor: "var(--border)" }}>
                          <div className="flex items-center gap-1.5">
                            <input className="input min-w-0 flex-1 !py-1 text-[12.5px]" value={r.label} placeholder="Label" onChange={(e) => update((d) => ({ ...d, bars: { ...d.bars, rows: d.bars.rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) } }))} />
                            <input className="input !w-[64px] !py-1 text-right text-[12.5px] tabular-nums" type="number" step="0.1" value={r.value} onChange={(e) => update((d) => ({ ...d, bars: { ...d.bars, rows: d.bars.rows.map((x, j) => (j === i ? { ...x, value: Number(e.target.value) || 0 } : x)) } }))} />
                            <input className="input !w-[40px] !py-1 text-center text-[12.5px]" value={r.suffix} placeholder="×" onChange={(e) => update((d) => ({ ...d, bars: { ...d.bars, rows: d.bars.rows.map((x, j) => (j === i ? { ...x, suffix: e.target.value } : x)) } }))} />
                          </div>
                          <div className="mt-1.5 flex items-center gap-1">
                            <input className="min-w-0 flex-1 bg-transparent px-1 text-[11.5px] outline-none" style={{ color: "var(--muted)" }} value={r.caption} placeholder="Sub-caption (optional)" onChange={(e) => update((d) => ({ ...d, bars: { ...d.bars, rows: d.bars.rows.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)) } }))} />
                            <RowTools
                              onUp={() => update((d) => ({ ...d, bars: { ...d.bars, rows: move(d.bars.rows, i, -1) } }))}
                              onDown={() => update((d) => ({ ...d, bars: { ...d.bars, rows: move(d.bars.rows, i, 1) } }))}
                              onDelete={() => update((d) => ({ ...d, bars: { ...d.bars, rows: d.bars.rows.filter((_, j) => j !== i) } }))}
                              disableUp={i === 0 || doc.bars.autoSort}
                              disableDown={i === doc.bars.rows.length - 1 || doc.bars.autoSort}
                            />
                          </div>
                        </div>
                      ))}
                      {doc.bars.rows.length < 7 && (
                        <button type="button" className="flex items-center gap-1 px-1 text-[12px] font-medium" style={{ color: "var(--accent)" }} onClick={() => update((d) => ({ ...d, bars: { ...d.bars, rows: [...d.bars.rows, { label: "New row", caption: "", value: 1, suffix: d.bars.rows[0]?.suffix ?? "×" }] } }))}>
                          <Plus size={12} /> Add bar
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="muted">Auto-sort by value</span>
                      <Switch checked={doc.bars.autoSort} onChange={(v) => update((d) => ({ ...d, bars: { ...d.bars, autoSort: v } }))} label="Auto-sort bars" />
                    </div>
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="muted">Highlight leader</span>
                      <Switch checked={doc.bars.highlightLeader} onChange={(v) => update((d) => ({ ...d, bars: { ...d.bars, highlightLeader: v } }))} label="Highlight leader" />
                    </div>
                  </SectionCard>
                )}

                {doc.template === "timeline" && (
                  <SectionCard title="Milestones" meta={`${doc.timeline.rows.length} steps`} accent>
                    <div className="space-y-1.5">
                      {doc.timeline.rows.map((r, i) => (
                        <div key={i} className="rounded-lg border p-2" style={{ borderColor: "var(--border)" }}>
                          <div className="flex items-center gap-1.5">
                            <input className="input !w-[84px] !py-1 text-[12px]" value={r.when} placeholder="Week 1" onChange={(e) => update((d) => ({ ...d, timeline: { rows: d.timeline.rows.map((x, j) => (j === i ? { ...x, when: e.target.value } : x)) } }))} />
                            <input className="input min-w-0 flex-1 !py-1 text-[12.5px]" value={r.title} placeholder="Milestone" onChange={(e) => update((d) => ({ ...d, timeline: { rows: d.timeline.rows.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) } }))} />
                            <RowTools
                              onUp={() => update((d) => ({ ...d, timeline: { rows: move(d.timeline.rows, i, -1) } }))}
                              onDown={() => update((d) => ({ ...d, timeline: { rows: move(d.timeline.rows, i, 1) } }))}
                              onDelete={() => update((d) => ({ ...d, timeline: { rows: d.timeline.rows.filter((_, j) => j !== i) } }))}
                              disableUp={i === 0}
                              disableDown={i === doc.timeline.rows.length - 1}
                            />
                          </div>
                          <input className="mt-1.5 w-full bg-transparent px-1 text-[11.5px] outline-none" style={{ color: "var(--muted)" }} value={r.detail} placeholder="Detail (optional)" onChange={(e) => update((d) => ({ ...d, timeline: { rows: d.timeline.rows.map((x, j) => (j === i ? { ...x, detail: e.target.value } : x)) } }))} />
                        </div>
                      ))}
                      {doc.timeline.rows.length < 6 && (
                        <button type="button" className="flex items-center gap-1 px-1 text-[12px] font-medium" style={{ color: "var(--accent)" }} onClick={() => update((d) => ({ ...d, timeline: { rows: [...d.timeline.rows, { when: "Step " + (d.timeline.rows.length + 1), title: "", detail: "" }] } }))}>
                          <Plus size={12} /> Add milestone
                        </button>
                      )}
                    </div>
                  </SectionCard>
                )}

                {doc.template === "stat" && (
                  <SectionCard title="Big number" accent>
                    <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-2">
                      <Field label="Number"><input className="input text-[12.5px]" value={doc.stat.hero} onChange={(e) => update((d) => ({ ...d, stat: { ...d.stat, hero: e.target.value } }))} /></Field>
                      <Field label="Caption"><input className="input text-[12.5px]" value={doc.stat.heroCaption} onChange={(e) => update((d) => ({ ...d, stat: { ...d.stat, heroCaption: e.target.value } }))} /></Field>
                    </div>
                    <Field label="Supporting points">
                      <TextRows rows={doc.stat.points} max={4} onChange={(points) => update((d) => ({ ...d, stat: { ...d.stat, points } }))} />
                    </Field>
                  </SectionCard>
                )}

                {doc.template === "quote" && (
                  <SectionCard title="Quote" accent>
                    <Field label="Quote" right={<span className="muted text-[11px] tabular-nums">{doc.quote.quote.length} / 220</span>}>
                      <textarea className="input text-[12.5px]" rows={4} value={doc.quote.quote} onChange={(e) => update((d) => ({ ...d, quote: { ...d.quote, quote: e.target.value } }))} />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Author / handle"><input className="input text-[12.5px]" value={doc.quote.author} onChange={(e) => update((d) => ({ ...d, quote: { ...d.quote, author: e.target.value } }))} /></Field>
                      <Field label="Context tag"><input className="input text-[12.5px]" value={doc.quote.tag} onChange={(e) => update((d) => ({ ...d, quote: { ...d.quote, tag: e.target.value } }))} /></Field>
                    </div>
                  </SectionCard>
                )}

                {doc.template === "ranked" && (
                  <SectionCard title="Ranked rows" meta={`${doc.ranked.rows.length} items`} accent>
                    <div className="space-y-1.5">
                      {doc.ranked.rows.map((r, i) => (
                        <div key={i} className="rounded-lg border p-2" style={{ borderColor: "var(--border)" }}>
                          <div className="flex items-center gap-1.5">
                            <span className="w-5 text-center text-[11px] font-semibold tabular-nums" style={{ color: "var(--accent)" }}>{i + 1}</span>
                            <input className="input min-w-0 flex-1 !py-1 text-[12.5px]" value={r.title} placeholder="Title" onChange={(e) => update((d) => ({ ...d, ranked: { rows: d.ranked.rows.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) } }))} />
                            <RowTools
                              onUp={() => update((d) => ({ ...d, ranked: { rows: move(d.ranked.rows, i, -1) } }))}
                              onDown={() => update((d) => ({ ...d, ranked: { rows: move(d.ranked.rows, i, 1) } }))}
                              onDelete={() => update((d) => ({ ...d, ranked: { rows: d.ranked.rows.filter((_, j) => j !== i) } }))}
                              disableUp={i === 0}
                              disableDown={i === doc.ranked.rows.length - 1}
                            />
                          </div>
                          <input className="mt-1.5 w-full bg-transparent pl-6 text-[11.5px] outline-none" style={{ color: "var(--muted)" }} value={r.subtitle} placeholder="Subtitle (optional)" onChange={(e) => update((d) => ({ ...d, ranked: { rows: d.ranked.rows.map((x, j) => (j === i ? { ...x, subtitle: e.target.value } : x)) } }))} />
                        </div>
                      ))}
                      {doc.ranked.rows.length < 6 && (
                        <button type="button" className="flex items-center gap-1 px-1 text-[12px] font-medium" style={{ color: "var(--accent)" }} onClick={() => update((d) => ({ ...d, ranked: { rows: [...d.ranked.rows, { title: "", subtitle: "" }] } }))}>
                          <Plus size={12} /> Add row
                        </button>
                      )}
                    </div>
                  </SectionCard>
                )}

                {doc.feedPreview && (
                  <Field label="Post text in X preview">
                    <textarea className="input text-[12.5px]" rows={3} value={doc.feedText} onChange={(e) => update({ feedText: e.target.value })} />
                  </Field>
                )}
              </>
            )}

            {tab === "template" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold">Choose a format</span>
                  <span className="muted text-[11px]">6 formats · tuned for X</span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {TEMPLATES.map((t) => {
                    const active = t.id === doc.template;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => update({ template: t.id as TemplateId })}
                        className="rounded-xl border p-1.5 text-left transition"
                        style={{ borderColor: active ? "var(--accent)" : "var(--border)", boxShadow: active ? "0 0 0 2px var(--accent-soft), 0 8px 20px -12px var(--accent-glow)" : undefined, background: "color-mix(in srgb, var(--panel-2) 45%, transparent)" }}
                      >
                        <TemplateThumb id={t.id} />
                        <span className="mt-1.5 block truncate px-0.5 pb-0.5 text-center text-[11.5px] font-medium" style={{ color: active ? "var(--text)" : "var(--muted)" }}>{t.name}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="rounded-xl border p-3" style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--panel-2) 50%, transparent)" }}>
                  <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: "var(--accent)" }}><Sparkles size={12} /> Best for</div>
                  <div className="text-[12.5px] font-medium">{templateInfo.name}</div>
                  <p className="muted mt-0.5 text-[12px] leading-relaxed">{templateInfo.bestFor}</p>
                </div>
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[12.5px] font-semibold">Style presets</span>
                    <button type="button" className="text-[11.5px]" style={{ color: "var(--accent)" }} onClick={() => setTab("style")}>All style options ›</button>
                  </div>
                  <PresetGrid value={doc.preset} onChange={(p) => update({ preset: p, accentOverride: null })} />
                </div>
              </>
            )}

            {tab === "style" && (
              <>
                <div>
                  <div className="mb-2 text-[12.5px] font-semibold">Theme presets</div>
                  <PresetGrid value={doc.preset} onChange={(p) => update({ preset: p, accentOverride: null })} />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2" style={{ borderColor: "var(--border)" }}>
                  <span className="text-[12.5px]">Accent</span>
                  <span className="flex items-center gap-2">
                    <input
                      type="color"
                      className="h-6 w-7 cursor-pointer rounded border bg-transparent"
                      style={{ borderColor: "var(--border)" }}
                      value={doc.accentOverride ?? preset.accent}
                      onChange={(e) => update({ accentOverride: e.target.value })}
                      aria-label="Custom accent color"
                    />
                    <span className="muted font-mono text-[11.5px] uppercase">{doc.accentOverride ?? preset.accent}</span>
                    <button type="button" className="chip !py-0 !text-[11px]" onClick={() => update({ accentOverride: null })} disabled={!doc.accentOverride}>From preset</button>
                  </span>
                </div>
                <Field label="Font pair">
                  <select className="input text-[12.5px]" value={doc.fontPair} onChange={(e) => update({ fontPair: e.target.value as FontPairId })}>
                    {FONT_PAIRS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                  </select>
                </Field>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px]">Background texture</span>
                  <div className="seg">
                    {(["none", "dots", "grid", "glow"] as Texture[]).map((tx) => (
                      <button key={tx} type="button" className={"seg-btn !px-2 !py-0.5 capitalize " + (doc.texture === tx ? "seg-btn-active" : "")} onClick={() => update({ texture: tx })}>{tx}</button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2.5 rounded-lg border p-3" style={{ borderColor: "var(--border)" }}>
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px]">Watermark / handle</span>
                    <span className="flex items-center gap-2">
                      <span className="muted text-[11.5px]">{doc.handle || "@handle"}</span>
                      <Switch checked={doc.showHandle} onChange={(v) => update({ showHandle: v })} label="Show watermark" />
                    </span>
                  </div>
                  <Field label="Footer tagline"><input className="input text-[12.5px]" value={doc.tagline} onChange={(e) => update({ tagline: e.target.value })} /></Field>
                  <Field label="Footer note"><input className="input text-[12.5px]" value={doc.footerNote} onChange={(e) => update({ footerNote: e.target.value })} /></Field>
                </div>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between border-t px-3 py-2 text-[11px]" style={{ borderColor: "var(--border)" }}>
            <span className="muted flex items-center gap-1.5"><span className="status-dot" /> {savedAt ? "Autosaved · just now" : "Autosaves as you edit"}</span>
            <span className="muted flex items-center gap-1"><MousePointer2 size={11} /> Click canvas text to edit</span>
          </div>
        </aside>

        {/* Stage */}
        <section ref={stageRef} className="studio-stage relative min-w-0 flex-1 overflow-auto">
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between p-3">
            <span className="floating-pill pointer-events-auto">
              {doc.feedPreview ? <MessageCircle size={12} /> : doc.template === "bars" ? <BarChart3 size={12} /> : <Layers size={12} />}
              {doc.feedPreview ? (
                <>
                  <span style={{ color: "var(--text)" }}>X Feed preview</span>
                  <span>· Desktop timeline · dark</span>
                </>
              ) : (
                <>
                  <span style={{ color: "var(--text)" }}>{templateInfo.name}</span>
                  <span>·</span>
                  <span>{preset.name}</span>
                </>
              )}
            </span>
            <span className="floating-pill pointer-events-auto">
              {doc.feedPreview ? (
                <>
                  {doc.template === "bars" ? <BarChart3 size={12} /> : <ImageIcon size={12} />}
                  <span style={{ color: "var(--text)" }}>{templateInfo.name}</span>
                  <span>·</span>
                  <span>{preset.name}</span>
                </>
              ) : (
                <>
                  <MousePointer2 size={12} /> Click to edit
                </>
              )}
            </span>
          </div>

          <div className="flex min-h-full items-center justify-center px-8 pb-16 pt-14">
            {doc.feedPreview ? (
              <div className="w-full max-w-[640px] rounded-2xl border p-4" style={{ background: "#000", borderColor: "#2f3336", color: "#e7e9ea", boxShadow: "0 30px 80px -30px rgba(0,0,0,0.8)" }}>
                <div className="flex gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white" style={{ background: "linear-gradient(145deg, #a5a8ff, #5b5ee6)" }}>
                    {initialsFor(doc.handle, displayName)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-[14px]">
                      <span className="truncate font-bold">{feedName}</span>
                      <svg width="16" height="16" viewBox="0 0 24 24" aria-label="Verified" className="shrink-0"><path fill="#1d9bf0" d="M22.25 12l-2.44-2.79.34-3.69-3.61-.82-1.89-3.2L12 2.96 8.65 1.5 6.76 4.7l-3.61.82.34 3.69L1.05 12l2.44 2.79-.34 3.7 3.61.82 1.89 3.2L12 21.04l3.35 1.46 1.89-3.2 3.61-.82-.34-3.69L22.25 12zm-11.71 4.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36-6.2 6.77z" /></svg>
                      <span className="truncate" style={{ color: "#71767b" }}>@{feedHandle} · 2h</span>
                      <span className="ml-auto" style={{ color: "#71767b" }}>···</span>
                    </div>
                    <textarea
                      className="mt-1 w-full resize-none bg-transparent text-[14px] leading-snug outline-none"
                      style={{ color: "#e7e9ea" }}
                      rows={Math.min(6, Math.max(2, doc.feedText.split("\n").length + Math.floor(doc.feedText.length / 80)))}
                      value={doc.feedText}
                      onChange={(e) => update({ feedText: e.target.value })}
                      aria-label="Post text"
                    />
                    <div className="mt-2 overflow-hidden rounded-2xl border" style={{ borderColor: "#2f3336" }}>
                      <canvas
                        ref={canvasRef}
                        className="block w-full cursor-text"
                        style={{ aspectRatio: `${size.w} / ${size.h}` }}
                        onClick={() => focusField(doc.template === "quote" ? "eyebrow" : "title")}
                        title="Click to edit the title"
                      />
                    </div>
                    <div className="mt-3 flex items-center justify-between text-[12.5px]" style={{ color: "#71767b" }}>
                      <span className="flex items-center gap-1.5"><MessageCircle size={15} /> 86</span>
                      <span className="flex items-center gap-1.5"><Repeat2 size={15} /> 214</span>
                      <span className="flex items-center gap-1.5"><Heart size={15} /> 1.9K</span>
                      <span className="flex items-center gap-1.5" style={{ color: "#1d9bf0" }}><Bookmark size={15} /> 1,284</span>
                      <span className="flex items-center gap-1.5"><BarChart3 size={15} /> 92K</span>
                      <span className="flex items-center"><ArrowUp size={15} /></span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="relative" style={{ width: previewW, height: previewH }}>
                <canvas
                  ref={canvasRef}
                  className="block h-full w-full rounded-xl"
                  style={{ boxShadow: "0 30px 80px -30px rgba(0,0,0,0.75), 0 0 0 1px rgba(150,152,230,0.12)" }}
                />
                {/* Click-to-edit hotspots over the eyebrow and title */}
                <button
                  type="button"
                  aria-label="Edit eyebrow"
                  className="absolute cursor-text rounded"
                  style={{ left: "4%", top: doc.aspect === "16:9" ? "7%" : "5%", width: "70%", height: "6%" }}
                  onClick={() => focusField("eyebrow")}
                />
                {doc.template !== "quote" && (
                  <button
                    type="button"
                    aria-label="Edit title"
                    className="absolute cursor-text rounded"
                    style={{ left: "4%", top: doc.aspect === "16:9" ? "13%" : "9%", width: doc.template === "bars" ? "62%" : "88%", height: doc.aspect === "16:9" ? "22%" : "14%" }}
                    onClick={() => focusField("title")}
                  />
                )}
              </div>
            )}
          </div>

          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
            <div className="floating-pill pointer-events-auto !gap-1 !px-1.5">
              <button type="button" className="icon-btn" onClick={() => setZoom(Math.max(0.2, Math.round((scale - 0.1) * 100) / 100))} title="Zoom out"><Minus size={13} /></button>
              <span className="w-10 text-center tabular-nums" style={{ color: "var(--text)" }}>{Math.round(scale * 100)}%</span>
              <button type="button" className="icon-btn" onClick={() => setZoom(Math.min(2, Math.round((scale + 0.1) * 100) / 100))} title="Zoom in"><Plus size={13} /></button>
              <span className="mx-1 h-4 w-px" style={{ background: "var(--border)" }} />
              <button type="button" className="icon-btn" onClick={() => setZoom("fit")} title="Fit"><Expand size={13} /></button>
              <span className="muted px-1">Fit</span>
              <button type="button" className={"rounded-md px-1.5 py-0.5 tabular-nums " + (zoom === 1 ? "" : "")} style={{ color: "var(--text)" }} onClick={() => setZoom(1)}>100%</button>
              <span className="mx-1 h-4 w-px" style={{ background: "var(--border)" }} />
              <span className="flex items-center gap-1 px-1.5 tabular-nums"><Maximize2 size={11} /> {size.w} × {size.h} · 2× PNG</span>
            </div>
          </div>

          {canRestore && (
            <div className="ms-restore" role="status">
              <span>Card filled from your post. Your earlier card is saved.</span>
              <button className="studio-mini-btn" onClick={() => closeRestore(true)}>Restore it</button>
              <button className="studio-mini-btn" onClick={() => closeRestore(false)}>Keep this one</button>
            </div>
          )}
          {toast && (
            <div className="absolute bottom-14 left-1/2 z-20 -translate-x-1/2 rounded-lg border px-3 py-1.5 text-[12.5px] shadow-lg" style={{ borderColor: toast.tone === "ok" ? "var(--accent-border)" : "var(--bad)", background: "var(--elevated)", color: toast.tone === "ok" ? "var(--text)" : "var(--bad)" }}>
              {toast.text}
              {toast.draftId !== undefined && <button type="button" className="ml-2 font-semibold" style={{ color: "var(--accent)" }} onClick={() => onOpenDraft(toast.draftId as number)}>Open in Studio</button>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
