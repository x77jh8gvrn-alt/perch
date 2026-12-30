import { PrePublishCheck } from "./DefaultRules";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  PenLine,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { activeChannel } from "../lib/channels/xAdapter";
import { useLearningRules, useNow, useRows, useTodayFeed } from "../lib/hooks";
import { memoryGuard } from "../lib/learningMemory";
import { deleteTodayFeed, openExternal, upsertTodayFeed } from "../lib/storage";
import type { StudioSeed } from "../lib/studioSeed";
import {
  DEFAULT_CHAR_LIMIT,
  filterSavedFeed,
  findPlaceholders,
  formatPostAge,
  knownMetricsSummary,
} from "../lib/todayFeed";
import type { LearningRule, PublishedPost, TodayFeedItem } from "../lib/types";
import { EvidenceLink } from "./MemoryParts";

export interface SavedProps {
  onOpenToday: () => void;
  onOpenStudio: (seed: StudioSeed) => void;
}

export function Saved({ onOpenToday, onOpenStudio }: SavedProps) {
  const feed = useTodayFeed();
  const rulesHook = useLearningRules();
  const posts = useRows<PublishedPost>("published_posts");
  const now = useNow(60_000);
  const [filter, setFilter] = useState<"all" | "saved" | "copied">("all");

  const items = useMemo(() => filterSavedFeed(feed.rows, filter), [feed.rows, filter]);
  const counts = useMemo(() => {
    const saved = feed.rows.filter((i) => i.status === "saved").length;
    const copied = feed.rows.filter((i) => i.status === "copied").length;
    return { all: saved + copied, saved, copied };
  }, [feed.rows]);

  return (
    <div className="today-shell">
      <header className="today-header" data-tauri-drag-region>
        <div>
          <h1 className="today-title">Saved</h1>
          <p className="muted text-[13px]">Drafts you saved for later or already copied to X.</p>
        </div>
        <div className="flex items-center gap-1.5">
          {(["all", "saved", "copied"] as const).map((f) => (
            <button
              key={f}
              className={"chip " + (filter === f ? "chip-active" : "")}
              onClick={() => setFilter(f)}
            >
              {f === "all" ? "All (" + counts.all + ")" : f === "saved" ? "Saved (" + counts.saved + ")" : "Copied (" + counts.copied + ")"}
            </button>
          ))}
        </div>
      </header>

      <div className="today-content">
        {items.length === 0 ? (
          <div className="panel today-empty">
            <div className="today-empty-icon">
              <Bookmark size={20} />
            </div>
            <h2 className="text-[16px] font-semibold">Nothing here yet</h2>
            <p className="muted mt-1 max-w-md text-[13px]">
              Drafts you copy or save from Today will land here so you can reuse or refine them anytime.
            </p>
            <div className="mt-4">
              <button className="btn btn-primary" onClick={onOpenToday}>
                <ArrowLeft size={14} /> Back to Today
              </button>
            </div>
          </div>
        ) : (
          <div className="today-list">
            {items.map((item) => (
              <SavedCard
                key={item.id}
                item={item}
                rules={rulesHook.rows}
                posts={posts.rows}
                now={now}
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

function SavedCard({
  item,
  rules,
  posts,
  now,
  onOpenStudio,
}: {
  item: TodayFeedItem;
  rules: LearningRule[];
  posts: PublishedPost[];
  now: number;
  onOpenStudio: (body: string) => void;
}) {
  const [body, setBody] = useState(item.draft_body);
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
      pendingEdit.current = null;
      void upsertTodayFeed({ id: item.id, draft_body: next });
    }, 350);
  };

  const charCount = activeChannel.countChars(body);
  const overLimit = charCount > DEFAULT_CHAR_LIMIT;
  const alerts = useMemo(() => memoryGuard(body, rules, item.pillar), [body, rules, item.pillar]);
  const placeholders = useMemo(() => findPlaceholders(body), [body]);
  const metrics = useMemo(() => knownMetricsSummary(item), [item]);
  const copiedAge = useMemo(() => formatPostAge(item.copied_at, now), [item.copied_at, now]);

  const doCopy = async (force = false) => {
    if (placeholders.length > 0 && !force) {
      setConfirmPlaceholder(true);
      return;
    }
    setConfirmPlaceholder(false);
    try {
      await navigator.clipboard.writeText(body);
    } catch {
      /* ignore clipboard fallback */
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

  return (
    <article className="panel today-card">
      <div className="today-card-draft">
        <div className="today-card-meta">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={"today-pill " + (item.status === "copied" ? "today-pill-ok" : "today-pill-accent")}>
              {item.status === "copied" ? (copiedAge ? "Copied · " + copiedAge : "Copied") : "Saved"}
            </span>
            {item.pillar && <span className="today-pill">{item.pillar}</span>}
            {item.structure_note && <span className="today-pill">{item.structure_note}</span>}
          </div>
          <span className={"tabular-nums text-[11px] " + (overLimit ? "today-over" : "muted")}>
            {charCount}/{DEFAULT_CHAR_LIMIT}
          </span>
        </div>

        <textarea
          className="today-textarea"
          value={body}
          onChange={(e) => handleEdit(e.target.value)}
          rows={Math.max(3, Math.min(10, body.split("\n").length + 1))}
          aria-label="Saved draft"
        />

        {alerts.length > 0 && (
          <div className="today-guard" role="status">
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
          <button className="btn btn-primary" onClick={() => void doCopy(false)} disabled={!body.trim()}>
            {copiedFlash ? <Check size={14} /> : <Copy size={14} />}
            {copiedFlash ? "Copied" : "Copy"}
          </button>
          <button className="btn" onClick={() => onOpenStudio(body)}>
            <PenLine size={13} /> Open in Studio
          </button>
          <button
            className="btn btn-danger ml-auto"
            onClick={() => void deleteTodayFeed(item.id)}
            title="Remove from Saved"
          >
            <Trash2 size={13} /> Remove
          </button>
        </div>
      </div>

      <aside className="today-card-source" aria-label="Source post">
        <div className="today-source-head">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold">
              {item.source_author || (item.source_handle ? "@" + item.source_handle : "Source post")}
            </div>
            {item.source_handle && <div className="muted text-[11px]">@{item.source_handle}</div>}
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
