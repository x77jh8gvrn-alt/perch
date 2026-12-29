import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  PenLine,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldAlert,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { activeChannel } from "../lib/channels/xAdapter";
import { parseXPostUrl } from "../lib/channels/xRules";
import { useLearningRules, useLocalSetting, useNow, useRows, useTodayFeed } from "../lib/hooks";
import { memoryGuard } from "../lib/learningMemory";
import { activePlan, planPillars } from "../lib/plans";
import { watchedHandles } from "../lib/scoutView";
import {
  aiGenerate,
  fetchXPost,
  grokViralDiscover,
  openExternal,
  setTodayFeedStatus,
  upsertTodayFeed,
} from "../lib/storage";
import type { StudioSeed } from "../lib/studioSeed";
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_CHAR_LIMIT,
  dedupeViralSources,
  filterActiveFeed,
  findPlaceholders,
  formatPostAge,
  generateDraftForSource,
  isMissingKeyError,
  knownMetricsSummary,
  normalizeGrokViralPost,
  pickBestPillar,
  rankViralSources,
  viralSourceFromFetched,
  type ViralSource,
} from "../lib/todayFeed";
import type { GrowthPlan, LearningRule, Provider, PublishedPost, ScoutItem, TodayFeedItem, VoiceSample } from "../lib/types";
import { voiceContext } from "../lib/voice";
import { EvidenceLink } from "./MemoryParts";

export interface TodayProps {
  onOpenSettings: () => void;
  onOpenPlan: () => void;
  onOpenStudio: (seed: StudioSeed) => void;
  onOpenSaved: () => void;
}

export function Today({ onOpenSettings, onOpenPlan, onOpenStudio, onOpenSaved }: TodayProps) {
  const feed = useTodayFeed();
  const plans = useRows<GrowthPlan>("growth_plans");
  const samples = useRows<VoiceSample>("voice_samples");
  const scoutRows = useRows<ScoutItem>("scout_items");
  const posts = useRows<PublishedPost>("published_posts");
  const rulesHook = useLearningRules();
  const now = useNow(60_000);

  const [provider] = useLocalSetting<Provider>("provider", "xai");
  const [model] = useLocalSetting<string>("model", "");
  const [ollamaUrl] = useLocalSetting<string>("ollamaUrl", "http://localhost:11434");

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pasteUrl, setPasteUrl] = useState("");
  const [urlBusy, setUrlBusy] = useState(false);
  const [regenId, setRegenId] = useState<string | null>(null);

  const plan = useMemo(() => activePlan(plans.rows), [plans.rows]);
  const pillars = useMemo(() => planPillars(plan), [plan]);
  const voice = useMemo(() => voiceContext(samples.rows, plan?.handle), [samples.rows, plan?.handle]);
  const activeItems = useMemo(() => filterActiveFeed(feed.rows), [feed.rows]);
  const savedCount = useMemo(() => feed.rows.filter((i) => i.status === "saved" || i.status === "copied").length, [feed.rows]);

  const generateText = useCallback(
    async ({ system, prompt }: { system: string; prompt: string }) => {
      const res = await aiGenerate({
        provider,
        model: model || null,
        system,
        prompt,
        base_url: provider === "ollama" ? ollamaUrl : null,
      });
      return res.text;
    },
    [provider, model, ollamaUrl],
  );

  const findNewPosts = async () => {
    if (busy || urlBusy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setProgress({ label: "Searching X for posts taking off right now…", done: 0, total: DEFAULT_BATCH_SIZE });
    try {
      const watched = watchedHandles(scoutRows.rows);
      const queries = scoutRows.rows.filter((r) => r.source === "query").map((r) => r.body);
      const res = await grokViralDiscover({
        pillars: pillars.map((p) => p.name),
        watched_handles: watched,
        queries,
        hours_back: 24,
        handle: plan?.handle || null,
      });

      const normalized = res.posts.map(normalizeGrokViralPost).filter((p): p is ViralSource => p !== null);
      const fresh = dedupeViralSources(normalized, feed.rows, plan?.handle);
      if (fresh.length === 0) {
        setNotice(
          normalized.length > 0
            ? "Every viral post returned is already in your feed or skipped. Try again later or paste a specific X link."
            : "No qualifying viral posts came back from X Search this time. Try again in a few minutes or paste any X link below.",
        );
        return;
      }

      const ranked = rankViralSources(fresh, {
        pillars,
        watched: new Set(watched),
        now: Date.now(),
      }).slice(0, DEFAULT_BATCH_SIZE);

      let created = 0;
      let firstErr: string | null = null;

      for (let i = 0; i < ranked.length; i++) {
        const { source, score, pillar } = ranked[i];
        setProgress({
          label: "Writing draft " + (i + 1) + " of " + ranked.length + "…",
          done: i,
          total: ranked.length,
        });
        try {
          const gen = await generateDraftForSource(source, {
            voice,
            plan,
            pillar,
            pillars,
            rules: rulesHook.rows,
            limit: DEFAULT_CHAR_LIMIT,
            generate: generateText,
          });
          await upsertTodayFeed({
            source_url: source.url,
            source_post_id: source.postId,
            source_author: source.author,
            source_handle: source.handle,
            source_author_followers: source.authorFollowers,
            source_excerpt: source.text,
            source_posted_at: source.postedAt,
            source_views: source.views,
            source_likes: source.likes,
            source_replies: source.replies,
            source_reposts: source.reposts,
            source_score: score,
            pillar,
            structure_note: gen.structureNote,
            draft_body: gen.draftBody,
            status: "active",
          });
          created++;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (!firstErr) firstErr = msg;
          // Stop early if the AI key is missing or rejected so we don't repeat the same failure 5 times
          if (isMissingKeyError(msg)) break;
        }
      }

      setProgress({ label: "Done", done: ranked.length, total: ranked.length });
      if (created > 0) {
        setNotice("Added " + created + " fresh " + (created === 1 ? "draft" : "drafts") + " to Today.");
      }
      if (firstErr && created === 0) {
        setError(firstErr);
      } else if (firstErr) {
        setNotice("Added " + created + " of " + ranked.length + " drafts. One item skipped: " + firstErr);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const draftFromUrl = async () => {
    const raw = pasteUrl.trim();
    if (!raw || busy || urlBusy) return;
    const ref = parseXPostUrl(raw);
    if (!ref) {
      setError("Paste a full X post link like https://x.com/handle/status/123456789.");
      return;
    }
    setUrlBusy(true);
    setError(null);
    setNotice(null);
    try {
      const fetched = await fetchXPost(raw);
      const source = viralSourceFromFetched(fetched, pillars[0]?.name ?? "");
      if (!source) {
        throw new Error(fetched.note || "Could not read text from that X post link.");
      }
      const pillar = pickBestPillar(source, pillars);
      const gen = await generateDraftForSource(source, {
        voice,
        plan,
        pillar,
        pillars,
        rules: rulesHook.rows,
        limit: DEFAULT_CHAR_LIMIT,
        generate: generateText,
      });
      await upsertTodayFeed({
        source_url: source.url,
        source_post_id: source.postId,
        source_author: source.author,
        source_handle: source.handle,
        source_author_followers: null,
        source_excerpt: source.text,
        source_posted_at: source.postedAt,
        source_views: source.views,
        source_likes: source.likes,
        source_replies: source.replies,
        source_reposts: source.reposts,
        source_score: null,
        pillar,
        structure_note: gen.structureNote,
        draft_body: gen.draftBody,
        status: "active",
      });
      setPasteUrl("");
      setNotice("Draft created from @" + (source.handle || "post") + ".");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setUrlBusy(false);
    }
  };

  const regenerateItem = async (item: TodayFeedItem, currentBody: string) => {
    if (regenId) return;
    setRegenId(item.id);
    setError(null);
    try {
      const source: Pick<ViralSource, "author" | "handle" | "text" | "pillar"> = {
        author: item.source_author,
        handle: item.source_handle,
        text: item.source_excerpt,
        pillar: item.pillar,
      };
      const gen = await generateDraftForSource(source, {
        voice,
        plan,
        pillar: item.pillar || pillars[0]?.name || "",
        pillars,
        rules: rulesHook.rows,
        limit: DEFAULT_CHAR_LIMIT,
        previousDraft: currentBody,
        generate: generateText,
      });
      await upsertTodayFeed({
        id: item.id,
        draft_body: gen.draftBody,
        structure_note: gen.structureNote || item.structure_note,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRegenId(null);
    }
  };

  return (
    <div className="today-shell">
      <header className="today-header" data-tauri-drag-region>
        <div>
          <h1 className="today-title">Today</h1>
          <p className="muted text-[13px]">Finished drafts shaped from posts taking off in your topics. Edit, copy, and post.</p>
        </div>
        <div className="flex items-center gap-2">
          {savedCount > 0 && (
            <button className="btn" onClick={onOpenSaved}>
              <Bookmark size={14} /> Saved ({savedCount})
            </button>
          )}
          <button className="btn btn-primary" onClick={() => void findNewPosts()} disabled={busy || urlBusy}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {busy ? "Finding posts…" : "Find new posts"}
          </button>
        </div>
      </header>

      <div className="today-content">
        {!plan && !plans.loading && (
          <div className="panel today-setup-banner">
            <div className="flex items-start gap-3">
              <div className="today-setup-icon">
                <Target size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold">Set up your voice &amp; topics first</div>
                <p className="muted mt-0.5 text-[13px]">
                  Add your content pillars and background in Plan so Notegami searches the right topics and writes in your voice instead of generic takes.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button className="btn btn-primary" onClick={onOpenPlan}>Set up Plan</button>
                <button className="btn" onClick={onOpenSettings}><SettingsIcon size={14} /> Settings</button>
              </div>
            </div>
          </div>
        )}

        <form
          className="today-url-bar panel"
          onSubmit={(e) => {
            e.preventDefault();
            void draftFromUrl();
          }}
        >
          <Link2 size={15} className="muted shrink-0" />
          <input
            className="today-url-input"
            type="url"
            placeholder="Paste any X post URL to generate a draft in its structure…"
            value={pasteUrl}
            onChange={(e) => setPasteUrl(e.target.value)}
            disabled={busy || urlBusy}
          />
          <button className="btn" type="submit" disabled={!pasteUrl.trim() || busy || urlBusy}>
            {urlBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {urlBusy ? "Drafting…" : "Draft from URL"}
          </button>
        </form>

        {progress && (
          <div className="panel today-progress" role="status" aria-live="polite">
            <div className="flex items-center justify-between text-[13px]">
              <span className="flex items-center gap-2 font-medium">
                <Loader2 size={14} className="animate-spin" /> {progress.label}
              </span>
              <span className="muted tabular-nums text-[12px]">
                {progress.done}/{progress.total}
              </span>
            </div>
            <div className="today-progress-track">
              <div
                className="today-progress-fill"
                style={{ width: Math.max(8, Math.round((progress.done / Math.max(1, progress.total)) * 100)) + "%" }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="today-alert today-alert-error" role="alert">
            <AlertTriangle size={15} className="shrink-0" />
            <div className="min-w-0 flex-1 text-[13px]">{error}</div>
            {isMissingKeyError(error) && (
              <button className="btn" onClick={onOpenSettings}>
                <SettingsIcon size={13} /> Open Settings
              </button>
            )}
            <button className="today-icon-btn" onClick={() => setError(null)} aria-label="Dismiss error">
              <X size={14} />
            </button>
          </div>
        )}

        {notice && !error && (
          <div className="today-alert today-alert-info" role="status">
            <Sparkles size={14} className="shrink-0" />
            <div className="min-w-0 flex-1 text-[13px]">{notice}</div>
            <button className="today-icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss notice">
              <X size={14} />
            </button>
          </div>
        )}

        {activeItems.length === 0 && !busy ? (
          <div className="panel today-empty">
            <div className="today-empty-icon">
              <Sparkles size={20} />
            </div>
            <h2 className="text-[16px] font-semibold">Your feed is clear</h2>
            <p className="muted mt-1 max-w-md text-[13px]">
              Click <strong>Find new posts</strong> to spot viral posts taking off in your topics and generate ~5 ready-to-post drafts, or paste any X link above.
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button className="btn btn-primary" onClick={() => void findNewPosts()} disabled={busy || urlBusy}>
                <Sparkles size={14} /> Find new posts
              </button>
              {!plan && (
                <button className="btn" onClick={onOpenPlan}>
                  <Target size={14} /> Set up Plan
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="today-list">
            {activeItems.map((item) => (
              <TodayCard
                key={item.id}
                item={item}
                rules={rulesHook.rows}
                posts={posts.rows}
                now={now}
                regenerating={regenId === item.id}
                onRegenerate={(body) => void regenerateItem(item, body)}
                onOpenStudio={(body) =>
                  onOpenStudio({
                    body,
                    pillar: item.pillar || undefined,
                    source_url: item.source_url || undefined,
                  })
                }
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TodayCard({
  item,
  rules,
  posts,
  now,
  regenerating,
  onRegenerate,
  onOpenStudio,
}: {
  item: TodayFeedItem;
  rules: LearningRule[];
  posts: PublishedPost[];
  now: number;
  regenerating: boolean;
  onRegenerate: (currentBody: string) => void;
  onOpenStudio: (currentBody: string) => void;
}) {
  const [body, setBody] = useState(item.draft_body);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [confirmPlaceholder, setConfirmPlaceholder] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Text typed but not yet written to storage (autosave waits 350 ms).
  const pendingEdit = useRef<string | null>(null);
  const itemId = useRef(item.id);
  itemId.current = item.id;

  // Sync external updates (e.g., after Regenerate), but never overwrite an edit that is still pending.
  useEffect(() => {
    if (pendingEdit.current !== null) return;
    setBody(item.draft_body);
    setConfirmPlaceholder(false);
  }, [item.draft_body]);

  // Leaving the screen (or the card changing status) must not lose a pending edit.
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (pendingEdit.current !== null) {
        const text = pendingEdit.current;
        pendingEdit.current = null;
        void upsertTodayFeed({ id: itemId.current, draft_body: text });
      }
    };
  }, []);

  const handleEdit = (next: string) => {
    setBody(next);
    pendingEdit.current = next;
    setConfirmPlaceholder(false);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      setSaving(true);
      pendingEdit.current = null;
      void upsertTodayFeed({ id: item.id, draft_body: next })
        .then(() => {
          setJustSaved(true);
          setTimeout(() => setJustSaved(false), 1200);
        })
        .finally(() => setSaving(false));
    }, 350);
  };

  const charCount = activeChannel.countChars(body);
  const overLimit = charCount > DEFAULT_CHAR_LIMIT;
  const alerts = useMemo(() => memoryGuard(body, rules, item.pillar), [body, rules, item.pillar]);
  const placeholders = useMemo(() => findPlaceholders(body), [body]);
  const metrics = useMemo(() => knownMetricsSummary(item), [item]);
  const age = useMemo(() => formatPostAge(item.source_posted_at, now), [item.source_posted_at, now]);

  const doCopy = async (force = false) => {
    if (placeholders.length > 0 && !force) {
      setConfirmPlaceholder(true);
      return;
    }
    setConfirmPlaceholder(false);
    try {
      await navigator.clipboard.writeText(body);
    } catch {
      /* clipboard permission fallback: still mark copied */
    }
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    pendingEdit.current = null;
    await upsertTodayFeed({ id: item.id, draft_body: body, status: "copied" });
    setCopiedFlash(true);
    setTimeout(() => setCopiedFlash(false), 1600);
  };

  const doSave = async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    pendingEdit.current = null;
    await upsertTodayFeed({ id: item.id, draft_body: body, status: "saved" });
  };

  const doSkip = async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    pendingEdit.current = null;
    await setTodayFeedStatus(item.id, "skipped");
  };

  return (
    <article className="panel today-card">
      <div className="today-card-draft">
        <div className="today-card-meta">
          <div className="flex flex-wrap items-center gap-1.5">
            {item.pillar && <span className="today-pill today-pill-accent">{item.pillar}</span>}
            {item.structure_note && <span className="today-pill" title="Borrowed structure">{item.structure_note}</span>}
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            {saving && <span className="muted">Saving…</span>}
            {!saving && justSaved && <span className="muted">Saved</span>}
            <span className={"tabular-nums " + (overLimit ? "today-over" : "muted")}>
              {charCount}/{DEFAULT_CHAR_LIMIT}
            </span>
          </div>
        </div>

        <textarea
          className="today-textarea"
          value={body}
          onChange={(e) => handleEdit(e.target.value)}
          rows={Math.max(4, Math.min(10, body.split("\n").length + 1))}
          aria-label="Editable draft"
          disabled={regenerating}
        />

        {alerts.length > 0 && (
          <div className="today-guard" role="status" aria-label="Memory Guard warning">
            <div className="today-guard-head">
              <ShieldAlert size={13} /> Memory Guard · {alerts.length} {alerts.length === 1 ? "rule" : "rules"} triggered
            </div>
            {alerts.map((a) => (
              <div key={a.rule.id} className="today-guard-item">
                <strong>{a.rule.rule}</strong>
                <span>{a.detail}</span>
                {a.evidence && (
                  <span className="muted text-[11px]">
                    Learned from <EvidenceLink evidence={a.evidence} posts={posts} />
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {placeholders.length > 0 && (
          <div className="today-placeholder-warn" role="status">
            <AlertTriangle size={13} className="shrink-0" />
            <div className="min-w-0 flex-1">
              <span>Fill in before posting: </span>
              <strong>{placeholders.join(", ")}</strong>
              {confirmPlaceholder && (
                <span className="ml-2">
                  <button className="today-inline-link" onClick={() => void doCopy(true)}>Copy anyway</button>
                </span>
              )}
            </div>
          </div>
        )}

        <div className="today-card-actions">
          <button className="btn btn-primary" onClick={() => void doCopy(false)} disabled={regenerating || !body.trim()}>
            {copiedFlash ? <Check size={14} /> : <Copy size={14} />}
            {copiedFlash ? "Copied" : "Copy"}
          </button>
          <button className="btn" onClick={() => onRegenerate(body)} disabled={regenerating}>
            {regenerating ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            {regenerating ? "Rewriting…" : "Regenerate"}
          </button>
          <button className="btn" onClick={() => void doSave()} disabled={regenerating}>
            <Bookmark size={14} /> Save
          </button>
          <button className="btn" onClick={() => void doSkip()} disabled={regenerating}>
            <X size={14} /> Skip
          </button>
          <button
            className="btn ml-auto"
            onClick={() => onOpenStudio(body)}
            title="Open in Studio for deeper editing"
          >
            <PenLine size={13} /> Studio
          </button>
        </div>
      </div>

      <aside className="today-card-source" aria-label="Source post">
        <div className="today-source-head">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold">
              {item.source_author || (item.source_handle ? "@" + item.source_handle : "Source post")}
            </div>
            <div className="muted flex items-center gap-1.5 text-[11px]">
              {item.source_handle && <span>@{item.source_handle}</span>}
              {age && <span>· {age}</span>}
            </div>
          </div>
          {item.source_url && (
            <button
              className="today-icon-btn"
              onClick={() => void openExternal(item.source_url)}
              title="Open source post on X"
              aria-label="Open source post on X"
            >
              <ExternalLink size={14} />
            </button>
          )}
        </div>

        <p className="today-source-excerpt">{item.source_excerpt}</p>

        {metrics.length > 0 && (
          <div className="today-source-metrics">
            {metrics.map((m) => (
              <span key={m.label} className="today-metric">
                <strong>{m.value}</strong> {m.label}
              </span>
            ))}
          </div>
        )}
      </aside>
    </article>
  );
}
