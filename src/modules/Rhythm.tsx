import { useEffect, useMemo, useState } from "react";
import { VisualThumb } from "../components/VisualThumb";
import { cleanVisual, isVisualFile } from "../lib/draftVisual";
import { milestoneBands } from "../lib/planLinks";
import { PublishDialog } from "./PublishDialog";
import { CalendarDays, CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, Clock, Copy, ExternalLink, ListOrdered, PenLine, Plus, Radio, Send, Settings2, SunMedium } from "lucide-react";
import { Empty, Notice, errorMessage } from "../components/ui";
import { PillarTag } from "../components/PillarChips";
import { StreakChip, StreakDots } from "../components/StreakChip";
import { useNow, usePostingSlots, useReplyRadar, useRows, useStreakPauses, useXPublish } from "../lib/hooks";
import { setStreakPauses, upsertPostingSlot } from "../lib/storage";
import { REPLY_CAP, auditionStatus, formatDuration, localDay, replyCapStatus, spacingStatus } from "../lib/spacing";
import { activePlan, planPillars, type Pillar } from "../lib/plans";
import { copyAndOpenComposer, publishDraft } from "../lib/publish";
import { syncIdeaForDraft } from "../lib/ideas";
import { draftPillar, pillarTone, shortSlot } from "../lib/studioView";
import {
  WEEKDAYS,
  clock,
  dayEntries,
  endPause,
  gapLabel,
  nextClearSlot,
  nowIndex,
  openAuditions,
  postingStreak,
  presetSlots,
  queueDrafts,
  spacingConflict,
  startPause,
  streakHint,
  unscheduledDrafts,
  weekDays,
  weekStart,
  type QueueFilter,
  type RhythmData,
  type RhythmEntry,
} from "../lib/rhythmView";
import type { DailyMetric, Draft, GrowthPlan, PlanMilestone, PublishedPost, RadarKind } from "../lib/types";
import { ConfirmDelete, DraftDialog, DraftStatusPill, PauseDialog, SlotManager, SlotPicker, SpacingWarning, whenLabel, type DraftActions, type PendingPlace, type SlotSeed } from "./RhythmDialogs";
import { EngageRadar } from "./RhythmEngage";

export type RhythmTab = "calendar" | "day" | "queue" | "engage";

const TABS: { id: RhythmTab; label: string; icon: typeof CalendarDays }[] = [
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "day", label: "Day", icon: SunMedium },
  { id: "queue", label: "Queue", icon: ListOrdered },
  { id: "engage", label: "Engage Radar", icon: Radio },
];

/** What another tab asks Rhythm to show: a view, plus the draft to open or the empty slot to fill. */
export interface RhythmFocus {
  tab: RhythmTab;
  draftId?: number;
  at?: number;
}

interface Props {
  focus: RhythmFocus | null;
  onFocusUsed: () => void;
  tab: RhythmTab;
  onTab: (tab: RhythmTab) => void;
  onEditDraft: (id: number) => void;
  /** Opens an empty Studio draft planned for this time. */
  onWriteFor: (iso: string) => void;
  /** Opens the slot manager right away, with this day and time filled in. */
  slotSeed: SlotSeed | null;
  onSlotSeedUsed: () => void;
}

/** What the calendar, day view and tray share. */
interface Board {
  data: RhythmData;
  now: number;
  pillars: Pillar[];
  plan: GrowthPlan | null;
  milestones: PlanMilestone[];
  dragging: Draft | null;
  setDragging: (d: Draft | null) => void;
  open: (d: Draft) => void;
  pick: (at: number) => void;
  actions: DraftActions;
  /** Runs an action and shows its error at the top of the tab. */
  guard: (work: () => Promise<unknown>) => Promise<void>;
}

export function Rhythm({ focus, onFocusUsed, tab, onTab, onEditDraft, onWriteFor, slotSeed, onSlotSeedUsed }: Props) {
  const drafts = useRows<Draft>("drafts");
  const posts = useRows<PublishedPost>("published_posts");
  const daily = useRows<DailyMetric>("daily_metrics");
  const plans = useRows<GrowthPlan>("growth_plans");
  const milestones = useRows<PlanMilestone>("plan_milestones");
  const direct = useXPublish();
  const [publishing, setPublishing] = useState<Draft | null>(null);
  const slots = usePostingSlots();
  const pauses = useStreakPauses();
  const radar = useReplyRadar();
  const now = useNow(30_000);
  const plan = activePlan(plans.rows);
  const pillars = useMemo(() => planPillars(plan), [plan]);
  const data = useMemo<RhythmData>(() => ({ slots: slots.rows, drafts: drafts.rows, posts: posts.rows }), [slots.rows, drafts.rows, posts.rows]);

  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState<Draft | null>(null);
  const [openId, setOpenId] = useState<number | null>(focus?.draftId ?? null);
  const [pickAt, setPickAt] = useState<number | null>(focus?.at ?? null);
  const [warning, setWarning] = useState<PendingPlace | null>(null);
  const [slotsOpen, setSlotsOpen] = useState<"add" | "manage" | null>(slotSeed ? "add" : null);
  // The open dialog has copied the seed by now, so the next visit starts without it.
  useEffect(() => {
    if (slotSeed) onSlotSeedUsed();
    if (focus) onFocusUsed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [kind, setKind] = useState<RadarKind>("audition_reply");

  const guard = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const today = localDay(new Date(now));
  const todayRow = daily.rows.find((d) => d.day === today);
  const replies = todayRow?.replies_sent ?? 0;
  const setReplies = async (n: number) => {
    const value = Math.max(0, n);
    if (todayRow) await daily.save({ id: todayRow.id, replies_sent: value });
    else await daily.save({ profile_id: 1, day: today, replies_sent: value, originals_posted: 0, followers: null });
  };

  const schedule = (d: Draft, at: number) => guard(() => drafts.save({ id: d.id, planned_at: new Date(at).toISOString(), updated_at: new Date().toISOString() }));

  /** Schedules when the time is clear. Otherwise shows the spacing warning first. */
  const place = (d: Draft, at: number) => {
    if (at <= Date.now()) return setError("That slot has passed. Pick a later one.");
    if (d.planned_at && new Date(d.planned_at).getTime() === at) return;
    const conflict = spacingConflict(at, data, d.id);
    if (conflict) setWarning({ draft: d, at, conflict, next: nextClearSlot(data, Date.now(), { from: at, ignoreDraftId: d.id }) });
    else void schedule(d, at);
  };

  const nextClear = (d: Draft) => {
    // A draft that already has a slot moves later, never back onto its own slot.
    const from = d.planned_at ? new Date(d.planned_at).getTime() + 60_000 : undefined;
    const next = nextClearSlot(data, Date.now(), { from, ignoreDraftId: d.id });
    if (next) void schedule(d, next.at);
    else if (data.slots.some((s) => s.enabled)) setError("No clear slot in the next four weeks. Add another slot, or free one up.");
    else {
      setError("Add a posting slot first.");
      setSlotsOpen("add");
    }
  };

  const actions: DraftActions = {
    save: async (d, patch) => {
      const saved = await drafts.save({ id: d.id, ...patch, updated_at: new Date().toISOString() });
      if (patch.status) await syncIdeaForDraft(d.id, patch.status);
      return saved;
    },
    place,
    nextClear,
    unschedule: (d) => drafts.save({ id: d.id, planned_at: null, updated_at: new Date().toISOString() }),
    compose: copyAndOpenComposer,
    publish: (d) => publishDraft(d.id),
    direct: direct.ready ? setPublishing : undefined,
    remove: async (d) => {
      await drafts.remove(d.id);
      await cleanVisual(d.visual_path);
    },
    edit: (d) => onEditDraft(d.id),
  };

  const board: Board = { data, now, pillars, plan, milestones: milestones.rows, dragging, setDragging, open: (d) => setOpenId(d.id), pick: setPickAt, actions, guard };
  const openDraft = drafts.rows.find((d) => d.id === openId && d.status !== "published");
  const openReplies = radar.rows.filter((r) => r.status === "open").length;
  const streak = postingStreak({ posts: posts.rows, target: plan?.daily_post_target ?? 2, pauses: pauses.rows, planStart: plan?.start_date, now });
  const loadError = error ?? drafts.error ?? posts.error ?? slots.error;

  return (
    <div className="sc-page rh-page">
      <header className="studio-topbar" data-tauri-drag-region>
        <div className="studio-topbar-left">
          <h1 className="studio-topbar-title">
            <span className="muted tabular-nums">04</span> Rhythm &amp; Queue
            <span className="sc-crumb"><span className="sc-slash">/</span> Publishing Cadence &amp; Engage</span>
          </h1>
          <div className="seg" role="tablist" aria-label="Rhythm view">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button key={id} role="tab" aria-selected={tab === id} className={"seg-btn " + (tab === id ? "seg-btn-active" : "")} onClick={() => onTab(id)}>
                <Icon size={13} className="sc-wide" /> {label}
                {id === "engage" && openReplies > 0 && <span className="sc-chip-count">{openReplies}</span>}
              </button>
            ))}
          </div>
        </div>
        <div className="studio-topbar-right">
          <button className="btn" onClick={() => setSlotsOpen("manage")}><Settings2 size={14} /> <span>Manage<span className="sc-wide"> slots</span></span></button>
          <button className="btn btn-primary" onClick={() => setSlotsOpen("add")}><Plus size={14} /> <span>Add<span className="sc-wide"> slot</span></span></button>
        </div>
      </header>

      <div className="sc-scroll">
        <section className="panel rh-strip" aria-label="Publishing guards">
          <SpacingCell posts={posts.rows} />
          <AuditionCell posts={posts.rows} />
          <ReplyCell replies={replies} cap={plan?.daily_reply_cap ?? REPLY_CAP} onChange={(n) => void guard(() => setReplies(n))} />
          <div className="rh-cell rh-cell-streak">
            <div className="rh-cell-top">
              <StreakChip streak={streak} />
              {streak.state === "paused" ? (
                <button className="rh-link" onClick={() => void guard(() => setStreakPauses(endPause(pauses.rows, today)))}>Resume</button>
              ) : (
                <button className="rh-link" onClick={() => setPauseOpen(true)}>Pause</button>
              )}
            </div>
            <div className="rh-cell-top">
              <StreakDots streak={streak} />
              <span className="rh-goal" title={plan ? "Weekly goal from " + plan.name : "Weekly goal at 2 originals a day"}>
                <span><strong>{streak.weekOriginals} / {streak.weekOriginalsGoal}</strong> originals</span>
                <span className="muted">{streak.weekHits} of {streak.weekGoal} days on target</span>
              </span>
            </div>
            <p className="rh-cell-sub">{streakHint(streak)}</p>
          </div>
        </section>

        {loadError && <Notice tone="bad">{loadError}</Notice>}
        {!slots.loading && slots.rows.length === 0 && (tab === "calendar" || tab === "day") && (
          <section className="panel rh-preset">
            <span><strong>Set your weekly rhythm.</strong> Posting slots repeat every week. A common start is 09:00 and 18:30.</span>
            <button className="btn" onClick={() => setSlotsOpen("add")}>Choose my own</button>
            <button className="btn btn-primary" onClick={() => void guard(async () => { for (const p of presetSlots([])) await upsertPostingSlot(p); })}>Use 09:00 and 18:30</button>
          </section>
        )}

        {tab === "calendar" && <Calendar board={board} />}
        {tab === "day" && <DayView board={board} />}
        {tab === "queue" && <Queue board={board} />}
        {tab === "engage" && <EngageRadar kind={kind} onKind={setKind} onReplied={() => setReplies(replies + 1)} />}
      </div>

      {openDraft && (
        <DraftDialog
          key={openDraft.id}
          draft={openDraft}
          times={[...posts.rows.map((p) => p.published_at), ...drafts.rows.filter((d) => d.id !== openDraft.id && d.status !== "published").map((d) => d.planned_at)]}
          actions={actions}
          onClose={() => setOpenId(null)}
        />
      )}
      {pickAt !== null && (
        <SlotPicker
          at={pickAt}
          drafts={unscheduledDrafts(drafts.rows)}
          pillars={pillars}
          onPick={(d) => { setPickAt(null); place(d, pickAt); }}
          onWrite={() => onWriteFor(new Date(pickAt).toISOString())}
          onClose={() => setPickAt(null)}
        />
      )}
      {publishing && <PublishDialog draft={publishing} data={data} onClose={() => setPublishing(null)} />}
      {warning && <SpacingWarning pending={warning} onPlace={(at) => { void schedule(warning.draft, at); setWarning(null); }} onClose={() => setWarning(null)} />}
      {slotsOpen && <SlotManager slots={slots.rows} pillars={pillars} adding={slotsOpen === "add"} initial={slotSeed} onClose={() => setSlotsOpen(null)} />}
      {pauseOpen && (
        <PauseDialog
          days={streak.days}
          onPause={(weeks) => { setPauseOpen(false); void guard(() => setStreakPauses(startPause(pauses.rows, today, weeks))); }}
          onClose={() => setPauseOpen(false)}
        />
      )}
    </div>
  );
}

// ---------- Status strip. Each ticking cell has its own clock, so the calendar does not re-render every second. ----------

function SpacingCell({ posts }: { posts: PublishedPost[] }) {
  const now = useNow(1000);
  const s = spacingStatus(posts.map((p) => p.published_at), now);
  return (
    <div className={"rh-cell plan-tone-" + (s.safe ? "emerald" : "amber")}>
      <span className="rh-cell-label"><span className="sc-dot" /> 4-hour spacing</span>
      <strong className="rh-cell-value">{s.safe ? "Clear to post" : formatDuration(s.remainingMs)}</strong>
      <p className="rh-cell-sub">{s.safe ? (s.lastPublishedAt ? "Last post " + shortSlot(new Date(s.lastPublishedAt).toISOString(), now) : "Nothing published yet") : "Wait until " + clock(s.nextSafeAt as number)}</p>
    </div>
  );
}

function AuditionCell({ posts }: { posts: PublishedPost[] }) {
  const now = useNow(1000);
  const open = openAuditions(posts, now);
  const a = open[0] ? auditionStatus(open[0].published_at, now) : null;
  return (
    <div className={"rh-cell plan-tone-" + (a ? "cyan" : "slate")}>
      <span className="rh-cell-label"><span className="sc-dot" /> 2-hour audition{open.length > 1 ? " · " + open.length + " open" : ""}</span>
      <strong className="rh-cell-value">{a ? formatDuration(a.remainingMs) : "No open window"}</strong>
      {a ? <Bar ratio={a.progress} label="Audition window used" /> : null}
      <p className="rh-cell-sub">{a ? "Reply early: " + (open[0].body || "(no text)") : "Starts when you mark a draft published"}</p>
    </div>
  );
}

function ReplyCell({ replies, cap, onChange }: { replies: number; cap: number; onChange: (n: number) => void }) {
  const s = replyCapStatus(replies, cap);
  return (
    <div className={"rh-cell plan-tone-" + (s.overCap || s.nearCap ? "amber" : "violet")}>
      <span className="rh-cell-label"><span className="sc-dot" /> Daily reply cap</span>
      <div className="rh-cell-top">
        <strong className="rh-cell-value">{replies} / {cap}</strong>
        <span className="rh-step">
          <button onClick={() => onChange(replies - 1)} disabled={replies === 0} aria-label="Remove one reply">−</button>
          <button onClick={() => onChange(replies + 1)} aria-label="Add one reply">+</button>
        </span>
      </div>
      <Bar ratio={s.ratio} label="Reply cap used" />
      <p className="rh-cell-sub">{s.overCap ? "Cap reached. Stop replying for today." : s.remaining + " left today"}</p>
    </div>
  );
}

function Bar({ ratio, label }: { ratio: number; label: string }) {
  return (
    <div className="rh-bar" role="progressbar" aria-label={label} aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: Math.min(100, ratio * 100) + "%" }} />
    </div>
  );
}

// ---------- Calendar ----------

const BAND_TONES = ["violet", "cyan", "indigo", "emerald"];

function Calendar({ board }: { board: Board }) {
  const { data, now } = board;
  const [offset, setOffset] = useState(0);
  const start = weekStart(now, offset);
  const days = weekDays(start);
  const month = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const bands = milestoneBands(days, board.plan, board.milestones, now);
  return (
    <div className="rh-board">
      <section className="panel rh-cal">
        <header className="rh-cal-head">
          <button className="icon-btn" onClick={() => setOffset(offset - 1)} aria-label="Previous week"><ChevronLeft size={15} /></button>
          <button className="icon-btn" onClick={() => setOffset(offset + 1)} aria-label="Next week"><ChevronRight size={15} /></button>
          <h2>{month(days[0])} to {month(days[6])}</h2>
          {offset !== 0 && <button className="studio-mini-btn" onClick={() => setOffset(0)}>This week</button>}
          <span className="rh-legend">
            <span className="plan-tone-emerald"><span className="sc-dot" /> Ready</span>
            <span className="plan-tone-amber"><span className="sc-dot" /> Draft</span>
            <span className="plan-tone-cyan"><span className="sc-dot" /> Published</span>
          </span>
        </header>
        {bands.length > 0 && (
          <div className="rh-bands" aria-label="Plan milestones this week">
            {bands.map((b) => (
              <div
                key={b.milestone.id + "-" + b.start}
                className={"rh-band plan-tone-" + BAND_TONES[b.index % BAND_TONES.length] + (b.current ? " rh-band-current" : "")}
                style={{ gridColumn: b.start + 1 + " / span " + b.span }}
                title={[b.weekLabel, b.title].filter(Boolean).join(": ") + (b.milestone.target_followers ? ". Target " + b.milestone.target_followers.toLocaleString() + " followers" : "")}
              >
                <strong>{b.weekLabel}</strong>
                {b.span > 1 && <span className="truncate">{b.title}</span>}
                {Number(b.milestone.done) === 1 && <CheckCircle2 size={11} aria-label="Done" />}
              </div>
            ))}
          </div>
        )}
        <div className="rh-week">
          {days.map((day, i) => {
            const entries = dayEntries(data, day, now);
            const today = localDay(day) === localDay(new Date(now));
            return (
              <div key={localDay(day)} className={"rh-day " + (today ? "rh-day-today" : "")}>
                <h3>{WEEKDAYS[i]} <span className="tabular-nums">{day.getDate()}</span></h3>
                {entries.map((e) => <EntryCard key={e.key} entry={e} board={board} />)}
                {entries.length === 0 && <span className="rh-none">No slots</span>}
              </div>
            );
          })}
        </div>
      </section>
      <Tray board={board} />
    </div>
  );
}

/** Drop target behaviour shared by slots in the calendar and the day view. */
function useSlotDrop(at: number, past: boolean, board: Board) {
  const [over, setOver] = useState(false);
  const d = board.dragging;
  const enabled = !past && d !== null;
  const conflict = over && d ? spacingConflict(at, board.data, d.id) : null;
  return {
    conflict,
    className: over && enabled ? (conflict ? "rh-over-warn" : "rh-over") : enabled ? "rh-droppable" : "",
    handlers: enabled
      ? {
          onDragOver: (e: React.DragEvent) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (!over) setOver(true);
          },
          onDragLeave: (e: React.DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
          },
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            setOver(false);
            board.setDragging(null);
            board.actions.place(d, at);
          },
        }
      : {},
  };
}

function dragProps(d: Draft, board: Board) {
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", d.body);
      // Changing the page inside dragstart cancels the drag in WebKit.
      setTimeout(() => board.setDragging(d), 0);
    },
    onDragEnd: () => board.setDragging(null),
  };
}

function entryTone(e: RhythmEntry): string {
  return e.kind === "post" ? "cyan" : e.kind === "draft" && e.draft.status === "ready" ? "emerald" : "amber";
}

function EntryCard({ entry, board }: { entry: RhythmEntry; board: Board }) {
  const drop = useSlotDrop(entry.at, entry.past, board);
  const time = clock(entry.at);
  if (entry.kind === "slot") {
    if (entry.past) return <div className="rh-slot rh-slot-past" title="No post in this slot"><time>{time}</time> No post</div>;
    return (
      <button className={"rh-slot " + drop.className} {...drop.handlers} onClick={() => board.pick(entry.at)} aria-label={"Schedule a draft for " + whenLabel(entry.at)}>
        <time>{time}</time>
        <span>{drop.conflict ? gapLabel(drop.conflict.gapMs) + " from a post" : "Schedule here"}</span>
        {(entry.slot?.label || entry.slot?.pillar) && <small>{[entry.slot.label, entry.slot.pillar].filter(Boolean).join(" · ")}</small>}
      </button>
    );
  }
  const text = entry.kind === "draft" ? entry.draft.body : entry.post.body;
  const pillar = entry.kind === "draft" ? draftPillar(entry.draft) : entry.post.pillar;
  const inner = (
    <>
      <span className="rh-entry-top">
        <span className="sc-dot" />
        <time>{time}</time>
        {entry.kind === "draft" && entry.past && <span className="rh-overdue">Not posted</span>}
        {entry.kind === "post" && <CheckCircle2 size={11} aria-label="Published" />}
      </span>
      <VisualThumb path={entry.kind === "draft" ? entry.draft.visual_path : entry.post.visual_path} />
      <span className="rh-clamp">{text || "(no text)"}</span>
      {pillar && <span className={"rh-pillar plan-tone-" + pillarTone(pillar, board.pillars)}><span className="truncate">{pillar}</span></span>}
      {drop.conflict && <span className="rh-overdue">Slot taken</span>}
    </>
  );
  const cls = "rh-entry plan-tone-" + entryTone(entry);
  if (entry.kind === "post") return <article className={cls + " rh-entry-post"} title={text}>{inner}</article>;
  return (
    <div
      role="button"
      tabIndex={0}
      className={cls + " " + drop.className + (board.dragging?.id === entry.draft.id ? " rh-dragging" : "")}
      {...drop.handlers}
      {...dragProps(entry.draft, board)}
      onClick={() => board.open(entry.draft)}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); board.open(entry.draft); } }}
      title="Open, or drag to another slot"
    >
      {inner}
    </div>
  );
}

function Tray({ board }: { board: Board }) {
  const list = unscheduledDrafts(board.data.drafts);
  const [over, setOver] = useState(false);
  const d = board.dragging;
  const canDrop = Boolean(d?.planned_at);
  return (
    <aside
      className={"panel rh-tray " + (over && canDrop ? "rh-over" : "")}
      onDragOver={(e) => { if (canDrop) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); board.setDragging(null); if (d && canDrop) void board.guard(() => board.actions.unschedule(d)); }}
      aria-label="Unscheduled drafts"
    >
      <h2>Unscheduled <span className="sc-chip-count">{list.length}</span></h2>
      <p className="muted">{canDrop ? "Drop here to take it off the calendar." : "Drag a draft onto a slot."}</p>
      <div className="rh-tray-list">
        {list.map((x) => (
          <article key={x.id} className={"rh-tray-card " + (board.dragging?.id === x.id ? "rh-dragging" : "")} {...dragProps(x, board)}>
            <VisualThumb path={x.visual_path} />
            <button className="rh-clamp" onClick={() => board.open(x)} title="Open draft">{x.body}</button>
            <div className="rh-meta">
              <DraftStatusPill draft={x} />
              <button className="rh-link rh-push" onClick={() => board.actions.nextClear(x)}><CalendarPlus size={12} /> Next clear slot</button>
            </div>
          </article>
        ))}
        {list.length === 0 && <p className="rh-none">{board.data.drafts.some((x) => x.status !== "published") ? "Every draft has a slot." : "No drafts yet. Click an empty slot to write one."}</p>}
      </div>
    </aside>
  );
}

// ---------- Day view ----------

function DayView({ board }: { board: Board }) {
  const { data, now } = board;
  const entries = dayEntries(data, new Date(now), now);
  const line = nowIndex(entries, now);
  const rows = entries.map((e) => <DayRow key={e.key} entry={e} board={board} />);
  rows.splice(line, 0, <li key="now" className="rh-now"><time>{clock(now)}</time><span>Now</span></li>);
  return (
    <div className="rh-board">
      <section className="panel rh-timeline">
        <header className="rh-cal-head"><h2>Today, {new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</h2></header>
        <ol>{rows}</ol>
        {entries.length === 0 && <Empty>Nothing planned today, and no posting slots.</Empty>}
      </section>
      <Tray board={board} />
    </div>
  );
}

function DayRow({ entry, board }: { entry: RhythmEntry; board: Board }) {
  const drop = useSlotDrop(entry.at, entry.past, board);
  const label = entry.slot?.label;
  return (
    <li className={"plan-tone-" + (entry.kind === "slot" ? "slate" : entryTone(entry))}>
      <time>{clock(entry.at)}</time>
      <span className="rh-node" />
      {entry.kind === "slot" ? (
        entry.past ? (
          <div className="rh-line rh-line-past">No post in this slot{label ? " · " + label : ""}</div>
        ) : (
          <button className={"rh-line rh-line-empty " + drop.className} {...drop.handlers} onClick={() => board.pick(entry.at)}>
            {drop.conflict ? gapLabel(drop.conflict.gapMs) + " from another post" : "Schedule here"}{label ? " · " + label : ""}
          </button>
        )
      ) : entry.kind === "draft" ? (
        <div className={"rh-line " + drop.className} {...drop.handlers} {...dragProps(entry.draft, board)}>
          <div className="rh-meta">
            <DraftStatusPill draft={entry.draft} />
            {entry.past && <span className="rh-overdue">Slot passed, not posted</span>}
            {draftPillar(entry.draft) && <PillarTag name={draftPillar(entry.draft) as string} pillars={board.pillars} />}
          </div>
          <VisualThumb path={entry.draft.visual_path} />
          <p className="rh-text">{entry.draft.body}</p>
          <div className="rh-actions">
            <button className="studio-mini-btn rh-primary" onClick={() => void board.guard(() => board.actions.compose(entry.draft))}><ExternalLink size={12} /> Copy &amp; Open X Composer</button>
            {board.actions.direct && <button className="studio-mini-btn px-btn" onClick={() => board.actions.direct?.(entry.draft)}><Send size={12} /> Publish directly to X</button>}
            <button className="studio-mini-btn" onClick={() => void board.guard(() => board.actions.publish(entry.draft))}><CheckCircle2 size={12} /> Mark published</button>
            <button className="studio-mini-btn" onClick={() => board.open(entry.draft)}><PenLine size={12} /> Edit</button>
          </div>
        </div>
      ) : (
        <div className="rh-line">
          <div className="rh-meta">
            <DraftStatusPill draft={{ status: "published" }} />
            <AuditionLeft post={entry.post} />
          </div>
          <p className="rh-text">{entry.post.body || "(no text)"}</p>
        </div>
      )}
    </li>
  );
}

function AuditionLeft({ post }: { post: PublishedPost }) {
  const now = useNow(1000);
  const a = auditionStatus(post.published_at, now);
  if (!a.active) return <span className="muted text-[12px]">Audition window closed</span>;
  return (
    <span className="rh-audition plan-tone-cyan">
      <Clock size={12} /> <strong className="tabular-nums">{formatDuration(a.remainingMs)}</strong> left to reply
      <Bar ratio={a.progress} label="Audition window used" />
    </span>
  );
}

// ---------- Queue ----------

const QUEUE_FILTERS: QueueFilter[] = ["all", "scheduled", "ready", "draft", "published"];

function Queue({ board }: { board: Board }) {
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [copied, setCopied] = useState<number | null>(null);
  const { actions, data, now, pillars, guard } = board;
  const list = queueDrafts(data.drafts, filter);
  const copy = async (d: Draft) => {
    await navigator.clipboard.writeText(d.body);
    setCopied(d.id);
    setTimeout(() => setCopied(null), 1500);
  };
  return (
    <section className="panel rh-queue">
      <header className="rh-cal-head">
        <div className="seg" role="group" aria-label="Filter drafts">
          {QUEUE_FILTERS.map((f) => (
            <button key={f} aria-pressed={filter === f} className={"seg-btn " + (filter === f ? "seg-btn-active" : "")} onClick={() => setFilter(f)}>
              {f[0].toUpperCase() + f.slice(1)} <span className="sc-chip-count">{queueDrafts(data.drafts, f).length}</span>
            </button>
          ))}
        </div>
        <span className="muted text-[12px] rh-push">{actions.direct ? "Notegami posts only when you press Publish directly to X and confirm." : "Notegami never posts for you. Post on X, then mark it published."}</span>
      </header>
      {list.length === 0 ? (
        <Empty>No drafts in this view.</Empty>
      ) : (
        <ul>
          {list.map((d) => {
            const pillar = draftPillar(d);
            return (
              <li key={d.id}>
                <div className="rh-meta">
                  <DraftStatusPill draft={d} />
                  {d.status !== "published" && (
                    <span className={"rh-time " + (d.planned_at && new Date(d.planned_at).getTime() < now ? "rh-overdue" : "")}><Clock size={12} /> {shortSlot(d.planned_at, now)}</span>
                  )}
                  {pillar && <PillarTag name={pillar} pillars={pillars} />}
                  {d.preflight_score !== null && d.preflight_score !== undefined && <span className="muted">Pre-flight {d.preflight_score}</span>}
                  {d.source_url && <span className="muted truncate" title={d.source_url}>{d.angle === "quote" ? "Quote of" : "First reply:"} {d.source_url}</span>}
                </div>
                <div className={isVisualFile(d.visual_path) ? "rh-with-visual" : ""}>
                  <VisualThumb path={d.visual_path} />
                  <p className="rh-text">{d.body}</p>
                </div>
                <div className="rh-actions">
                  {d.status === "published" ? (
                    <button className="studio-mini-btn" onClick={() => void guard(() => copy(d))}><Copy size={12} /> {copied === d.id ? "Copied" : "Copy"}</button>
                  ) : (
                    <>
                      <button className="studio-mini-btn rh-primary" onClick={() => void guard(() => actions.compose(d))}><ExternalLink size={12} /> Copy &amp; Open X Composer</button>
                      {actions.direct && <button className="studio-mini-btn px-btn" onClick={() => actions.direct?.(d)}><Send size={12} /> Publish directly to X</button>}
                      <button className="studio-mini-btn" onClick={() => actions.nextClear(d)}><CalendarPlus size={12} /> {d.planned_at ? "Move to next clear slot" : "Add to next clear slot"}</button>
                      {d.status === "draft" && <button className="studio-mini-btn" onClick={() => void guard(() => actions.save(d, { status: "ready" }))}>Mark ready</button>}
                      <button className="studio-mini-btn" onClick={() => void guard(() => actions.publish(d))}><CheckCircle2 size={12} /> Mark published</button>
                      <button className="studio-mini-btn" onClick={() => board.open(d)}><PenLine size={12} /> Edit</button>
                      {d.planned_at && <button className="studio-mini-btn" onClick={() => void guard(() => actions.unschedule(d))}>Unschedule</button>}
                    </>
                  )}
                  <span className="rh-push" />
                  <ConfirmDelete label="Delete draft" onDelete={() => void guard(() => actions.remove(d))} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
