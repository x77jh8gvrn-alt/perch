import { PrePublishCheck } from "./DefaultRules";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { useJobs, useLearningRules, useNow, useRows, useTodayFeed } from "../lib/hooks";
import { clearJob, setJobMessage, setTodayVisible } from "../lib/jobs";
import { startDraftFromUrl, startFindNewPosts, startRegenerate } from "../lib/todayJobs";
import { memoryGuard } from "../lib/learningMemory";
import { activePlan } from "../lib/plans";
import {
  openExternal,
  setTodayFeedStatus,
  upsertTodayFeed,
} from "../lib/storage";
import type { StudioSeed } from "../lib/studioSeed";
import { DEFAULT_CHAR_LIMIT, filterActiveFeed, findPlaceholders, formatPostAge, isMissingKeyError, knownMetricsSummary } from "../lib/todayFeed";
import type { GrowthPlan, LearningRule, PublishedPost, TodayFeedItem } from "../lib/types";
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
  const posts = useRows<PublishedPost>("published_posts");
  const rulesHook = useLearningRules();
  const now = useNow(60_000);

  const jobs = useJobs();
  const findJob = jobs.jobs["today-find"];
  const urlJob = jobs.jobs["today-url"];

  const [pasteUrl, setPasteUrl] = useState("");

  const busy = Boolean(findJob?.running);
  const urlBusy = Boolean(urlJob?.running);
  const progress = busy ? findJob?.progress ?? null : urlBusy ? urlJob?.progress ?? null : null;
  // Errors and notices live in the job store, so they are still here after switching tabs and back.
  const error = [findJob, urlJob, jobs.jobs["today-regen"]]
    .filter((j) => j && !j.running && j.error)
    .sort((a, b) => (b!.finishedAt ?? 0) - (a!.finishedAt ?? 0))[0]?.error ?? null;
  const notice = [findJob, urlJob]
    .filter((j) => j && !j.running && j.notice)
    .sort((a, b) => (b!.finishedAt ?? 0) - (a!.finishedAt ?? 0))[0]?.notice ?? null;
  const dismiss = (what: "error" | "notice") => {
    for (const k of ["today-find", "today-url", "today-regen"] as const) clearJob(k, what);
  };

  // Drafts finished while Today is on screen count as seen.
  useEffect(() => {
    setTodayVisible(true);
    return () => setTodayVisible(false);
  }, []);

  // Clear the pasted link once its draft was created, even if that happened on another tab.
  const urlDoneAt = useRef<number | null>(urlJob?.finishedAt ?? null);
  useEffect(() => {
    if (!urlJob || urlJob.running || urlJob.finishedAt === urlDoneAt.current) return;
    urlDoneAt.current = urlJob.finishedAt;
    if (!urlJob.error && (urlJob.result as { url?: string } | null)?.url === pasteUrl.trim()) setPasteUrl("");
  }, [urlJob, pasteUrl]);

  const plan = useMemo(() => activePlan(plans.rows), [plans.rows]);
  const activeItems = useMemo(() => filterActiveFeed(feed.rows), [feed.rows]);
  const savedCount = useMemo(() => feed.rows.filter((i) => i.status === "saved" || i.status === "copied").length, [feed.rows]);

  const findNewPosts = () => {
    startFindNewPosts();
  };

  const draftFromUrl = () => {
    if (!pasteUrl.trim() || busy || urlBusy) return;
    if (startDraftFromUrl(pasteUrl) === "invalid") {
      setJobMessage("today-url", { error: "Paste a full X post link like https://x.com/handle/status/123456789." });
    }
  };

  const regenerateItem = (item: TodayFeedItem, currentBody: string) => {
    startRegenerate(item, currentBody);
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
            <button className="today-icon-btn" onClick={() => dismiss("error")} aria-label="Dismiss error">
              <X size={14} />
            </button>
          </div>
        )}

        {notice && !error && (
          <div className="today-alert today-alert-info" role="status">
            <Sparkles size={14} className="shrink-0" />
            <div className="min-w-0 flex-1 text-[13px]">{notice}</div>
            <button className="today-icon-btn" onClick={() => dismiss("notice")} aria-label="Dismiss notice">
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
                regenerating={Boolean(jobs.regenerating[item.id])}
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

        <PrePublishCheck text={body} />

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
