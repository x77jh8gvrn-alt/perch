import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  Check,
  Circle,
  Copy,
  Download,
  Gauge,
  ListChecks,
  Map,
  Pencil,
  PenLine,
  Plus,
  Save,
  Sparkles,
  Target,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { Card, Empty, Notice, errorMessage, fmtNum } from "../components/ui";
import { BrandLockup } from "../components/Brand";
import { StreakChip, StreakDots } from "../components/StreakChip";
import { useIdeas, useNow, usePostingSlots, useRows, useStreakPauses } from "../lib/hooks";
import { topIdea } from "../lib/ideas";
import { clock, postingStreak, type PostingStreak, type RhythmData } from "../lib/rhythmView";
import { nextOriginal, originalSteps, type OriginalStep } from "../lib/planLinks";
import { draftPreview } from "../lib/studioView";
import type { RhythmFocus } from "./Rhythm";
import { downloadText, grokAuditHandle, grokGeneratePlan, type GrokAuditResult } from "../lib/storage";
import { localDay, spacingStatus } from "../lib/spacing";
import {
  BIO_LIMIT,
  activePlan,
  bioLength,
  deletePlan,
  exportPlanBundle,
  importPlanBundle,
  latestFollowers,
  planBios,
  planDay,
  planHooks,
  planPace,
  planPillars,
  planPinned,
  setActivePlan,
} from "../lib/plans";
import { currentFocus } from "../lib/measureView";
import type { BatchReview, DailyMetric, Draft, GrowthPlan, Idea, PlanMilestone, PublishedPost } from "../lib/types";
import {
  activeMilestoneIndex,
  fallbackDaysLabel,
  milestoneFocusLabel,
  parseMilestoneTitle,
  planWeek,
  progressPercentLabel,
  progressSegments,
  splitMilestoneKpis,
} from "../lib/planView";

export function openStudioWithSeed(seed: { body?: string; context?: string; angle?: string; pillar?: string; source_url?: string | null }) {
  sessionStorage.setItem("perch:studio-seed", JSON.stringify(seed));
}

type Tone = "cyan" | "amber" | "emerald" | "violet" | "indigo" | "slate";

function Pill({ tone = "slate", children, className = "", title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span className={`plan-pill plan-pill-${tone} ${className}`} title={title}>
      {children}
    </span>
  );
}

const PILLAR_TONES: Tone[] = ["violet", "cyan", "indigo", "emerald"];

interface PlanLinks {
  onOpenStudio: () => void;
  onOpenDraft: (id: number) => void;
  onOpenRhythm: (focus: RhythmFocus) => void;
}

export function Plan({ onStartPost, onOpenStudio, onOpenDraft, onOpenRhythm }: PlanLinks & { onStartPost: () => Promise<void> }) {
  const plans = useRows<GrowthPlan>("growth_plans");
  const milestones = useRows<PlanMilestone>("plan_milestones");
  const daily = useRows<DailyMetric>("daily_metrics");
  const posts = useRows<PublishedPost>("published_posts");
  const reviews = useRows<BatchReview>("batch_reviews");
  const drafts = useRows<Draft>("drafts");
  const { ideas } = useIdeas();
  const slots = usePostingSlots();
  const pauses = useStreakPauses();
  const now = useNow(60_000);
  const weekFocus = currentFocus(reviews.rows, now);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editing, setEditing] = useState<GrowthPlan | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);

  const plan = activePlan(plans.rows);
  const planMilestones = useMemo(
    () => (plan ? milestones.rows.filter((m) => m.plan_id === plan.id).sort((a, b) => a.sort_order - b.sort_order || a.week_number - b.week_number) : []),
    [milestones.rows, plan],
  );

  const rhythm = useMemo<RhythmData>(() => ({ slots: slots.rows, drafts: drafts.rows, posts: posts.rows }), [slots.rows, drafts.rows, posts.rows]);

  return (
    <div className="plan-page space-y-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!plan ? (
        <Card title="Start with your growth goal">
          <div className="brand-welcome"><BrandLockup height={64} /></div>
          <p className="muted mb-3 text-[13px]">
            Notegami is built around one goal: your follower target. Create a plan (or let Grok audit your X account and draft one), or import a plan JSON.
          </p>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={() => { setEditing(null); setBuilderOpen(true); }}>
              <Target size={14} /> Create a plan
            </button>
          </div>
          {plans.rows.length > 0 && (
            <div className="mt-4">
              <p className="label">Saved plans</p>
              <PlanList plans={plans.rows} onChange={() => void plans.reload()} />
            </div>
          )}
        </Card>
      ) : (
        <>
          <GoalHero
            plan={plan}
            daily={daily.rows}
            streak={postingStreak({ posts: posts.rows, target: plan.daily_post_target, pauses: pauses.rows, planStart: plan.start_date, now })}
            now={now}
            actions={
              <>
                {plans.rows.length > 1 && <PlanSwitcher plans={plans.rows} active={plan} onChange={() => void plans.reload()} />}
                <button className="btn plan-btn-outline" onClick={() => { setEditing(plan); setBuilderOpen(true); }}>
                  <Pencil size={13} /> Edit plan
                </button>
                <button className="btn btn-primary" onClick={() => { setEditing(null); setBuilderOpen(true); }}>
                  <Plus size={14} /> New plan
                </button>
              </>
            }
          />
          <KpiRow plan={plan} daily={daily.rows} now={now} />
          {weekFocus && (
            <section className="panel ms-focus">
              <span className="plan-focus-icon" aria-hidden><Target size={12} /></span>
              <span className="plan-focus-text">
                <span className="plan-focus-kicker">This week's focus, from Sunday's review</span>
                <span className="plan-focus-title">{weekFocus}</span>
              </span>
            </section>
          )}
          <TodayExecution topIdea={topIdea(ideas)} onStartPost={() => onStartPost().catch((e: unknown) => setMsg({ tone: "bad", text: e instanceof Error ? e.message : String(e) }))} plan={plan} daily={daily.rows} rhythm={rhythm} now={now} milestones={planMilestones} onOpenStudio={onOpenStudio} onOpenDraft={onOpenDraft} onOpenRhythm={onOpenRhythm} />
          <Roadmap plan={plan} milestones={planMilestones} save={milestones.save} remove={milestones.remove} now={now} />
          <div className="grid gap-4 xl:grid-cols-2">
            <HookBank plan={plan} onOpenStudio={onOpenStudio} />
            <ProfileLab plan={plan} save={plans.save} />
          </div>
        </>
      )}

      <ImportExport plan={plan} onDone={(text, tone = "ok") => { setMsg({ tone, text }); void plans.reload(); void milestones.reload(); }} />

      {builderOpen && (
        <PlanBuilder
          existing={editing}
          onClose={() => setBuilderOpen(false)}
          onSaved={(text) => { setBuilderOpen(false); setMsg({ tone: "ok", text }); void plans.reload(); void milestones.reload(); }}
        />
      )}
    </div>
  );
}

function PlanList({ plans, onChange }: { plans: GrowthPlan[]; onChange: () => void }) {
  return (
    <ul className="space-y-2">
      {plans.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-[13px]" style={{ borderColor: "var(--border)" }}>
          <span>{p.name} <span className="muted">· @{p.handle} · {fmtNum(p.target_followers)} in {p.target_days} days</span></span>
          <span className="flex gap-2">
            <button className="btn" onClick={() => void setActivePlan(p.id).then(onChange)}>Make active</button>
            <button className="btn btn-danger" aria-label="Delete plan" onClick={() => void deletePlan(p.id).then(onChange)}><Trash2 size={14} /></button>
          </span>
        </li>
      ))}
    </ul>
  );
}

function PlanSwitcher({ plans, active, onChange }: { plans: GrowthPlan[]; active: GrowthPlan; onChange: () => void }) {
  return (
    <label className="flex items-center gap-2 text-[13px]">
      <span className="muted">Active plan</span>
      <select className="input w-auto" value={active.id} onChange={(e) => void setActivePlan(Number(e.target.value)).then(onChange)}>
        {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  );
}

function GoalHero({ plan, daily, streak, now, actions }: { plan: GrowthPlan; daily: DailyMetric[]; streak: PostingStreak; now: number; actions: ReactNode }) {
  const current = latestFollowers(daily, plan.start_followers);
  const pace = planPace(plan, current, now);
  const pillars = planPillars(plan);
  const dayLabel = pace.day === 0 ? "Starts " + plan.start_date : `Day ${pace.day} of ${plan.target_days}`;
  const seg = progressSegments(current, pace.expectedToday, plan.target_followers);
  const behindBy = Math.max(0, pace.expectedToday - current);
  const aheadBy = Math.max(0, current - pace.expectedToday);

  return (
    <section className="panel plan-hero">
      <div className="plan-hero-top">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <h2 className="plan-hero-title">{plan.name}</h2>
          <Pill tone="indigo" className="plan-pill-day">
            <CalendarDays size={12} /> {dayLabel}
          </Pill>
          {pace.day > 0 && (
            <div className="plan-streak">
              <StreakChip streak={streak} />
              <StreakDots streak={streak} />
              <span className="plan-streak-goal">
                <strong>{streak.weekOriginals} / {streak.weekOriginalsGoal}</strong> originals this week
              </span>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>

      {pillars.length > 0 && (
        <div className="plan-pillars">
          <span className="plan-pillars-label">Content pillars</span>
          {pillars.map((p, i) => (
            <span key={p.name} className={`plan-pillar plan-pillar-${PILLAR_TONES[i % PILLAR_TONES.length]}`} title={p.description || p.name}>
              <span className="plan-dot" />
              {p.name}
            </span>
          ))}
        </div>
      )}

      <div className="plan-progress-meta">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="plan-progress-current">
            <strong>{fmtNum(current)}</strong> <span className="muted">followers</span>
          </span>
          {pace.onTrack ? (
            <Pill tone="emerald">
              <Check size={11} /> {aheadBy > 0 ? `${fmtNum(aheadBy)} ahead of line` : "On the line"} · linear target {fmtNum(pace.expectedToday)}
            </Pill>
          ) : (
            <Pill tone="amber">Linear target today {fmtNum(pace.expectedToday)}</Pill>
          )}
        </div>
        <div className="plan-progress-target">
          <strong>{fmtNum(plan.target_followers)}</strong> <span className="muted">target ·</span>{" "}
          <span className="plan-progress-pct">{progressPercentLabel(current, plan.target_followers)}</span>
        </div>
      </div>

      <div
        className="plan-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={plan.target_followers}
        aria-valuenow={current}
        aria-label={`${fmtNum(current)} of ${fmtNum(plan.target_followers)} followers; linear target today ${fmtNum(pace.expectedToday)}${pace.onTrack ? "" : `, ${fmtNum(behindBy)} behind`}`}
      >
        <div className="plan-progress-fill" style={{ width: `${seg.fill}%` }} />
        {seg.behind && seg.gapEnd > seg.gapStart && (
          <div className="plan-progress-gap" style={{ left: `${seg.gapStart}%`, width: `${seg.gapEnd - seg.gapStart}%` }} />
        )}
        <div
          className={"plan-progress-tick " + (seg.behind ? "plan-progress-tick-behind" : "plan-progress-tick-ahead")}
          style={{ left: `${seg.tick}%` }}
          title={`Linear target today: ${fmtNum(pace.expectedToday)}`}
        />
      </div>
    </section>
  );
}

function KpiRow({ plan, daily, now }: { plan: GrowthPlan; daily: DailyMetric[]; now: number }) {
  const current = latestFollowers(daily, plan.start_followers);
  const pace = planPace(plan, current, now);
  const behindBy = Math.max(0, pace.expectedToday - current);
  const aheadBy = Math.max(0, current - pace.expectedToday);
  const actualTone: Tone = pace.actualDailyPace > 0 && pace.onTrack ? "emerald" : pace.actualDailyPace > 0 ? "cyan" : "slate";
  const delta = pace.gained;
  const deltaLabel = `${delta >= 0 ? "+" : "−"}${fmtNum(Math.abs(delta))} delta`;
  const gainedLabel = `${pace.gained >= 0 ? "+" : "−"}${fmtNum(Math.abs(pace.gained))} since start`;

  return (
    <div className="plan-kpis">
      <div className="plan-kpi plan-tone-cyan">
        <div className="plan-kpi-head">
          <span className="plan-kpi-label"><Gauge size={14} className="plan-kpi-icon" /> Required net pace</span>
          <Pill tone="cyan">goal pace</Pill>
        </div>
        <div className="plan-kpi-value">{fmtNum(Math.round(pace.requiredDailyPace))} <span className="plan-kpi-unit">/day</span></div>
        <div className="plan-kpi-sub">{fmtNum(Math.round(pace.requiredPaceFromNow))}/day from today</div>
      </div>
      <div className={"plan-kpi plan-tone-" + actualTone}>
        <div className="plan-kpi-head">
          <span className="plan-kpi-label"><Activity size={14} className="plan-kpi-icon" /> Actual pace</span>
          <Pill tone={delta > 0 ? "emerald" : "slate"}>{deltaLabel}</Pill>
        </div>
        <div className="plan-kpi-value">{fmtNum(Math.round(pace.actualDailyPace))} <span className="plan-kpi-unit">/day</span></div>
        <div className="plan-kpi-sub">{gainedLabel}</div>
      </div>
      <div className={"plan-kpi " + (pace.onTrack ? "plan-tone-emerald" : "plan-tone-amber")}>
        <div className="plan-kpi-head">
          <span className="plan-kpi-label"><Target size={14} className="plan-kpi-icon" /> Linear target today</span>
        </div>
        <div className="plan-kpi-value">{fmtNum(pace.expectedToday)}</div>
        <div className="plan-kpi-sub">
          {pace.onTrack ? (
            <Pill tone="emerald"><Check size={11} /> {aheadBy > 0 ? `${fmtNum(aheadBy)} ahead of line` : "On the line"}</Pill>
          ) : (
            <Pill tone="amber"><TriangleAlert size={11} /> {fmtNum(behindBy)} behind line</Pill>
          )}
        </div>
      </div>
      <div className="plan-kpi plan-tone-violet">
        <div className="plan-kpi-head">
          <span className="plan-kpi-label"><CalendarDays size={14} className="plan-kpi-icon" /> Days left</span>
          <Pill tone="violet">ends day {plan.target_days}</Pill>
        </div>
        <div className="plan-kpi-value">{pace.daysLeft}</div>
        <div className="plan-kpi-sub">{fmtNum(pace.remaining)} followers to go</div>
      </div>
    </div>
  );
}

function StatusIcon({ state }: { state: "done" | "attention" | "idle" }) {
  if (state === "done") {
    return (
      <span className="plan-status plan-status-done" aria-hidden>
        <Check size={12} strokeWidth={3} />
      </span>
    );
  }
  return (
    <span className={"plan-status " + (state === "attention" ? "plan-status-attention" : "plan-status-idle")} aria-hidden>
      <Circle size={7} fill="currentColor" strokeWidth={0} />
    </span>
  );
}

/** One original of today's target. The whole row opens the slot or draft that completes it. */
function OriginalRow({ n, step, onOpenStudio, onOpenDraft, onOpenRhythm }: { n: number; step: OriginalStep } & PlanLinks) {
  const view = (() => {
    switch (step.kind) {
      case "post":
        return { state: "done" as const, what: "Posted " + clock(step.at), text: draftPreview(step.post), go: "Open in Rhythm", run: () => onOpenRhythm({ tab: "day" }) };
      case "draft":
        return {
          state: "attention" as const,
          what: (step.past ? "Slot passed, " : "Planned ") + clock(step.at),
          text: draftPreview(step.draft),
          go: "Open slot",
          run: () => onOpenRhythm({ tab: "calendar", draftId: step.draft.id }),
        };
      case "slot":
        return { state: "idle" as const, what: "Open slot " + clock(step.at), text: step.label || "No draft yet", go: "Fill slot", run: () => onOpenRhythm({ tab: "calendar", at: step.at }) };
      case "studio":
        return { state: "idle" as const, what: step.draft.status === "ready" ? "Ready, no slot" : "Draft, no slot", text: draftPreview(step.draft), go: "Open in Studio", run: () => onOpenDraft(step.draft.id) };
      default:
        return { state: "idle" as const, what: "Nothing planned", text: "Write a new draft", go: "Draft in Studio", run: onOpenStudio };
    }
  })();
  return (
    <li>
      <button className={"plan-step plan-step-" + view.state} onClick={view.run}>
        <span className="plan-step-n tabular-nums">{n}</span>
        <span className="plan-step-what">{view.what}</span>
        <span className="plan-step-text">{view.text}</span>
        <span className="plan-step-go">{view.go} <ArrowRight size={12} /></span>
      </button>
    </li>
  );
}

function TodayExecution({
  topIdea: top,
  onStartPost,
  plan,
  daily,
  rhythm,
  now,
  milestones,
  onOpenStudio,
  onOpenDraft,
  onOpenRhythm,
}: {
  plan: GrowthPlan;
  daily: DailyMetric[];
  rhythm: RhythmData;
  now: number;
  milestones: PlanMilestone[];
  /** What Start Post opens, or null when the Idea Bank is empty. */
  topIdea: Idea | null;
  onStartPost: () => Promise<void>;
} & PlanLinks) {
  const [starting, setStarting] = useState(false);
  const posts = rhythm.posts;
  const steps = originalSteps(rhythm, plan.daily_post_target, now);
  const next = nextOriginal(steps, plan.daily_post_target);
  const start = () => {
    setStarting(true);
    // Leaving Plan unmounts this section, so the button only comes back when starting failed.
    void onStartPost().finally(() => setStarting(false));
  };
  const pace = planPace(plan, latestFollowers(daily, plan.start_followers), now);
  const today = localDay(new Date(now));
  const originalsToday = posts.filter((p) => localDay(new Date(p.published_at)) === today).length;
  const todayRow = daily.find((d) => d.day === today);
  const replies = todayRow?.replies_sent ?? 0;
  const spacing = spacingStatus(posts.map((p) => p.published_at), now);
  const week = planWeek(pace.day);
  const activeIdx = activeMilestoneIndex(milestones, week);
  const focus = activeIdx >= 0 ? milestones[activeIdx] : milestones.find((m) => m.week_number === week) ?? null;
  const focusLabel = focus ? parseMilestoneTitle(focus.title, focus.week_number) : null;
  const focusDays = focusLabel ? focusLabel.daysLabel ?? fallbackDaysLabel(focus!.week_number, plan.target_days) : null;

  const originalsDone = originalsToday >= plan.daily_post_target;
  const repliesOver = replies >= plan.daily_reply_cap;
  const repliesClose = !repliesOver && replies >= plan.daily_reply_cap * 0.8;
  const spacingWait = spacing.remainingMs > 0 ? Math.ceil(spacing.remainingMs / 3_600_000) : 0;

  const items: {
    key: string;
    label: string;
    done: boolean;
    attention: boolean;
    action?: ReactNode;
    pill: ReactNode;
    steps?: OriginalStep[];
  }[] = [
    {
      key: "originals",
      label: `Publish ${plan.daily_post_target} standalone original${plan.daily_post_target === 1 ? "" : "s"}`,
      done: originalsDone,
      attention: !originalsDone,
      steps,
      pill: originalsDone ? (
        <Pill tone="emerald"><Check size={11} /> {originalsToday} / {plan.daily_post_target} today</Pill>
      ) : (
        <Pill tone="amber">{originalsToday} / {plan.daily_post_target} today</Pill>
      ),
    },
    {
      key: "spacing",
      label: "Keep 4+ hours between posts",
      done: spacing.safe,
      attention: !spacing.safe,
      action: (
        <button className="plan-mini-btn" onClick={() => onOpenRhythm({ tab: "day" })} title="Open today in 04 Rhythm & Queue">
          Today's slots <ArrowRight size={12} />
        </button>
      ),
      pill: spacing.safe ? (
        <Pill tone="emerald"><Check size={11} /> Spacing clear</Pill>
      ) : (
        <Pill tone="amber"><TriangleAlert size={11} /> Wait ~{spacingWait}h for spacing</Pill>
      ),
    },
    {
      key: "replies",
      label: `Stay under ${plan.daily_reply_cap} replies`,
      done: !repliesOver && !repliesClose,
      attention: repliesOver || repliesClose,
      action: (
        <button className="plan-mini-btn" onClick={() => onOpenRhythm({ tab: "engage" })} title="Open Engage Radar in 04 Rhythm & Queue">
          Engage Radar <ArrowRight size={12} />
        </button>
      ),
      pill: repliesOver ? (
        <Pill tone="amber"><TriangleAlert size={11} /> {replies} / {plan.daily_reply_cap} today · over cap</Pill>
      ) : repliesClose ? (
        <Pill tone="amber"><TriangleAlert size={11} /> {replies} / {plan.daily_reply_cap} today · close to cap</Pill>
      ) : (
        <Pill tone="emerald"><Check size={11} /> {replies} / {plan.daily_reply_cap} today</Pill>
      ),
    },
  ];
  const onTrack = items.filter((i) => i.done).length;
  const attention = items.length - onTrack;

  return (
    <section className="panel plan-exec">
      <header className="plan-section-head">
        <div className="flex flex-wrap items-center gap-2">
          <span className="plan-section-icon plan-section-icon-emerald"><ListChecks size={14} /></span>
          <h2 className="plan-section-title">Today's execution</h2>
          <Pill tone="slate">{pace.day === 0 ? "Starts " + plan.start_date : `Day ${pace.day} · today`}</Pill>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={onTrack === items.length ? "emerald" : onTrack > 0 ? "emerald" : "slate"}>
            <Check size={11} /> {onTrack} of {items.length} on track
          </Pill>
          {attention > 0 && <Pill tone="amber">{attention} need{attention === 1 ? "s" : ""} attention</Pill>}
        </div>
      </header>
      <div className="plan-start">
        <span className="plan-start-text">
          <span className="plan-start-kicker">{top ? "Next up from your Idea Bank" : "Your Idea Bank is empty"}</span>
          <span className="plan-start-title">{top ? top.title : "Find a post or a headline worth writing about in 01 Scout"}</span>
        </span>
        <button className={"btn plan-start-btn " + (next.extra ? "" : "btn-primary")} disabled={starting} onClick={start} title={top ? "Opens this idea in 02 Studio, ready to brainstorm hooks" : "Opens 01 Scout"}>
          {next.extra ? "Start an extra post" : `Start Post ${next.n} of ${next.total}`} <ArrowRight size={14} />
        </button>
      </div>
      <ul className="plan-exec-list">
        {items.map((item) => (
          <li key={item.key} className="plan-exec-item">
            <div className="plan-exec-row">
              <StatusIcon state={item.done ? "done" : item.attention ? "attention" : "idle"} />
              <span className="plan-exec-label">{item.label}</span>
              <span className="plan-exec-right">
                {item.action}
                {item.pill}
              </span>
            </div>
            {item.steps && (
              <ol className="plan-steps">
                {item.steps.map((s, i) => <OriginalRow key={i} n={i + 1} step={s} onOpenStudio={onOpenStudio} onOpenDraft={onOpenDraft} onOpenRhythm={onOpenRhythm} />)}
              </ol>
            )}
          </li>
        ))}
      </ul>
      {focus && focusLabel && (
        <div className="plan-focus">
          <span className="plan-focus-icon" aria-hidden><Target size={12} /></span>
          <span className="plan-focus-text">
            <span className="plan-focus-kicker">Active milestone focus</span>
            <span className="plan-focus-title">{milestoneFocusLabel(focus.title, focus.week_number)}</span>
          </span>
          <span className="plan-exec-right">
            {focusDays && <Pill tone="indigo">{focusDays}</Pill>}
            {focus.target_followers ? <Pill tone="cyan">Target {fmtNum(focus.target_followers)}</Pill> : null}
          </span>
        </div>
      )}
    </section>
  );
}

function phaseIndex(phase: string, week: number): number {
  const p = phase.toLowerCase();
  if (/61|3/.test(p) && !/1-30|31-60/.test(p)) return 2;
  if (/31-60|2/.test(p) && !/1-30/.test(p)) return 1;
  if (/1-30|1/.test(p)) return 0;
  return week <= 4 ? 0 : week <= 8 ? 1 : 2;
}

type MilestoneSave = (r: Partial<PlanMilestone> & Record<string, unknown>) => Promise<PlanMilestone>;

function Roadmap({ plan, milestones, save, remove, now }: { plan: GrowthPlan; milestones: PlanMilestone[]; save: MilestoneSave; remove: (id: number) => Promise<void>; now: number }) {
  const day = planDay(plan.start_date, plan.target_days, now);
  const currentPhase = day <= 30 ? 0 : day <= 60 ? 1 : 2;
  const [phase, setPhase] = useState(currentPhase);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const third = Math.ceil(plan.target_days / 3);
  const labels = [`Days 1–${third}`, `Days ${third + 1}–${third * 2}`, `Days ${third * 2 + 1}–${plan.target_days}`];
  const visible = milestones.filter((m) => phaseIndex(m.phase, m.week_number) === phase);
  const doneCount = milestones.filter((m) => Number(m.done) === 1).length;
  const activeIdx = activeMilestoneIndex(milestones, planWeek(day));
  const activeId = activeIdx >= 0 ? milestones[activeIdx].id : null;

  const add = async () => {
    if (!title.trim()) return;
    const week = phase * 4 + 1;
    await save({ plan_id: plan.id, phase: ["Days 1-30", "Days 31-60", "Days 61-90"][phase], week_number: week, title: title.trim(), description: "", done: 0, sort_order: milestones.length + 1 });
    setTitle("");
    setAdding(false);
  };

  return (
    <section className="panel plan-roadmap">
      <header className="plan-section-head">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="plan-section-icon plan-section-icon-indigo"><Map size={14} /></span>
          <h2 className="plan-section-title">Roadmap</h2>
          <div className="plan-tabs" role="tablist" aria-label="Roadmap phase">
            {labels.map((l, i) => (
              <button
                key={l}
                role="tab"
                aria-selected={phase === i}
                className={"plan-tab " + (phase === i ? "plan-tab-active" : "")}
                onClick={() => setPhase(i)}
              >
                {phase === i && <span className="plan-tab-dot" aria-hidden />}
                {l}
                {i === currentPhase && day > 0 ? <span className="plan-tab-now"> · Now</span> : ""}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="plan-count">{doneCount}/{milestones.length} done</span>
          <button className="btn plan-btn-outline" onClick={() => setAdding((a) => !a)}><Plus size={13} /> Milestone</button>
        </div>
      </header>
      {adding && (
        <div className="mb-3 flex gap-2">
          <input className="input flex-1" placeholder="Milestone title" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} autoFocus />
          <button className="btn btn-primary" onClick={() => void add()}>Add</button>
          <button className="btn" onClick={() => { setAdding(false); setTitle(""); }}>Cancel</button>
        </div>
      )}
      {visible.length === 0 ? (
        <Empty>No milestones in this phase yet.</Empty>
      ) : (
        <ol className="plan-milestones">
          {visible.map((m) => (
            <MilestoneCard
              key={m.id}
              milestone={m}
              targetDays={plan.target_days}
              active={m.id === activeId}
              editing={editingId === m.id}
              onEdit={() => setEditingId(m.id)}
              onCancelEdit={() => setEditingId(null)}
              save={save}
              remove={remove}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function MilestoneCard({
  milestone: m,
  targetDays,
  active,
  editing,
  onEdit,
  onCancelEdit,
  save,
  remove,
}: {
  milestone: PlanMilestone;
  targetDays: number;
  active: boolean;
  editing: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  save: MilestoneSave;
  remove: (id: number) => Promise<void>;
}) {
  const done = Number(m.done) === 1;
  const label = parseMilestoneTitle(m.title, m.week_number);
  const days = label.daysLabel ?? fallbackDaysLabel(m.week_number, targetDays);
  const weekPill = days ? `${label.weekLabel} · ${days}` : label.weekLabel;
  const { body, kpis } = splitMilestoneKpis(m.description);
  const state = done ? "done" : active ? "active" : "upcoming";

  return (
    <li className={`plan-milestone plan-milestone-${state}`}>
      <button
        type="button"
        className="plan-milestone-check"
        role="checkbox"
        aria-checked={done}
        aria-label={(done ? "Mark incomplete: " : "Mark done: ") + label.title}
        title={done ? "Mark as not done" : "Mark as done"}
        onClick={() => void save({ id: m.id, done: done ? 0 : 1 })}
      >
        {done ? <Check size={11} strokeWidth={3} /> : active ? <span className="plan-milestone-check-dot" /> : null}
      </button>
      <div className="min-w-0 flex-1">
        {editing ? (
          <MilestoneEditor milestone={m} save={save} onClose={onCancelEdit} />
        ) : (
          <>
            <div className="plan-milestone-head">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {active && !done && <span className="plan-active-badge">Active</span>}
                {done && <Pill tone="emerald"><Check size={11} /> Done</Pill>}
                <Pill tone={active && !done ? "indigo" : "slate"}>{weekPill}</Pill>
                <span className={"plan-milestone-title " + (done ? "plan-milestone-title-done" : "")}>{label.title}</span>
                {m.target_followers ? <Pill tone={active && !done ? "cyan" : "slate"}>Target {fmtNum(m.target_followers)}</Pill> : null}
              </div>
              <div className="plan-milestone-actions">
                <button className="plan-icon-btn" aria-label={"Edit " + label.title} title="Edit milestone" onClick={onEdit}>
                  <Pencil size={13} />
                </button>
                <button className="plan-icon-btn plan-icon-btn-danger" aria-label={"Delete " + label.title} title="Delete milestone" onClick={() => void remove(m.id)}>
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
            {body && <p className="plan-milestone-body">{body}</p>}
            {kpis.length > 0 && (
              <div className="plan-kpis-chips">
                <span className="plan-kpis-label">KPIs</span>
                {kpis.map((k, i) => (
                  <span key={i} className={"plan-kpi-chip " + (active && !done ? "plan-kpi-chip-active" : done ? "plan-kpi-chip-done" : "")}>
                    <Check size={10} strokeWidth={2.5} /> {k}
                  </span>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function MilestoneEditor({ milestone: m, save, onClose }: { milestone: PlanMilestone; save: MilestoneSave; onClose: () => void }) {
  const [title, setTitle] = useState(m.title);
  const [description, setDescription] = useState(m.description ?? "");
  const [target, setTarget] = useState(m.target_followers ? String(m.target_followers) : "");
  const [week, setWeek] = useState(String(m.week_number));
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const t = target.trim() ? Number(target.replace(/,/g, "")) : null;
      await save({
        id: m.id,
        title: title.trim(),
        description,
        target_followers: t !== null && Number.isFinite(t) ? Math.round(t) : null,
        week_number: Math.max(1, Number(week) || m.week_number),
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="plan-editor" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="grid gap-2 md:grid-cols-[1fr_110px_90px]">
        <label><span className="label">Title</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
        <label><span className="label">Target followers</span><input className="input" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="—" /></label>
        <label><span className="label">Week</span><input className="input" type="number" min={1} value={week} onChange={(e) => setWeek(e.target.value)} /></label>
      </div>
      <label className="mt-2 block">
        <span className="label">Description (end with a "KPI: a; b; c" line to show KPI chips)</span>
        <textarea className="input" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="mt-2 flex justify-end gap-2">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !title.trim()} onClick={() => void submit()}><Save size={13} /> Save milestone</button>
      </div>
    </div>
  );
}

function HookBank({ plan, onOpenStudio }: { plan: GrowthPlan; onOpenStudio: () => void }) {
  const pillars = planPillars(plan);
  const hooks = planHooks(plan);
  const [filter, setFilter] = useState("all");
  const [copied, setCopied] = useState<number | null>(null);
  const visible = hooks.map((h, i) => ({ ...h, i })).filter((h) => filter === "all" || h.pillar === filter);
  return (
    <Card title={`Pillars & hook bank (${hooks.length})`}>
      {pillars.length > 0 && (
        <ul className="mb-3 space-y-1 text-[13px]">
          {pillars.map((p) => (
            <li key={p.name}><strong>{p.name}</strong>{p.description && <span className="muted"> — {p.description}</span>}</li>
          ))}
        </ul>
      )}
      <div className="mb-3 flex flex-wrap gap-2">
        <button className={"chip " + (filter === "all" ? "chip-active" : "")} onClick={() => setFilter("all")}>All</button>
        {pillars.map((p) => (
          <button key={p.name} className={"chip " + (filter === p.name ? "chip-active" : "")} onClick={() => setFilter(p.name)}>{p.name}</button>
        ))}
      </div>
      {visible.length === 0 ? (
        <Empty>No hooks yet.</Empty>
      ) : (
        <ul className="max-h-[520px] space-y-2 overflow-y-auto pr-1">
          {visible.map((h) => (
            <li key={h.i} className="rounded-lg border p-2 text-[13px]" style={{ borderColor: "var(--border)" }}>
              {h.pillar && <div className="muted mb-1 text-[11px]">{h.pillar}</div>}
              {h.title && <div className="font-medium">{h.title}</div>}
              <p className="whitespace-pre-wrap">{h.text}</p>
              <div className="mt-2 flex gap-2">
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    openStudioWithSeed({ body: h.text, angle: "standalone", pillar: h.pillar });
                    onOpenStudio();
                  }}
                >
                  <PenLine size={14} /> Open in Studio
                </button>
                <button className="btn" onClick={() => { void navigator.clipboard.writeText(h.text); setCopied(h.i); setTimeout(() => setCopied(null), 1200); }}>
                  {copied === h.i ? <Check size={14} /> : <Copy size={14} />} {copied === h.i ? "Copied" : "Copy"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ProfileLab({ plan, save }: { plan: GrowthPlan; save: (r: Partial<GrowthPlan> & Record<string, unknown>) => Promise<GrowthPlan> }) {
  const bios = planBios(plan);
  const pins = planPinned(plan);
  const [bioDrafts, setBioDrafts] = useState<string[] | null>(null);
  const [pinDrafts, setPinDrafts] = useState<string[] | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const b = bioDrafts ?? bios;
  const pn = pinDrafts ?? pins;

  const persist = async () => {
    await save({ id: plan.id, bios_json: JSON.stringify(b), pinned_posts_json: JSON.stringify(pn), updated_at: new Date().toISOString() });
    setSavedMsg("Profile drafts saved.");
    setTimeout(() => setSavedMsg(null), 1500);
  };

  return (
    <Card title="Profile Lab: bio & pinned 4-liner" actions={<button className="btn" onClick={() => void persist()}><Save size={14} /> Save</button>}>
      <p className="label">Bio options (X limit {BIO_LIMIT} characters)</p>
      <div className="space-y-2">
        {(b.length ? b : [""]).map((bio, i) => {
          const len = bioLength(bio);
          return (
            <div key={i}>
              <textarea className="input" rows={3} value={bio} onChange={(e) => setBioDrafts((b.length ? b : [""]).map((x, j) => (j === i ? e.target.value : x)))} />
              <div className="flex justify-between text-[12px]">
                <button className="muted" onClick={() => void navigator.clipboard.writeText(bio)}>Copy</button>
                <span style={{ color: len > BIO_LIMIT ? "var(--bad)" : "var(--muted)" }}>{len}/{BIO_LIMIT}</span>
              </div>
            </div>
          );
        })}
        <button className="btn" onClick={() => setBioDrafts([...b, ""])}><Plus size={14} /> Bio option</button>
      </div>
      <p className="label mt-4">Pinned 4-liner options</p>
      <div className="space-y-2">
        {(pn.length ? pn : [""]).map((pin, i) => (
          <div key={i}>
            <textarea className="input" rows={7} value={pin} onChange={(e) => setPinDrafts((pn.length ? pn : [""]).map((x, j) => (j === i ? e.target.value : x)))} />
            <button className="muted text-[12px]" onClick={() => void navigator.clipboard.writeText(pin)}>Copy</button>
          </div>
        ))}
        <button className="btn" onClick={() => setPinDrafts([...pn, ""])}><Plus size={14} /> Pinned option</button>
      </div>
      {savedMsg && <div className="mt-2"><Notice tone="ok">{savedMsg}</Notice></div>}
    </Card>
  );
}

function ImportEventBridge({ fileRef }: { fileRef: React.RefObject<HTMLInputElement | null> }) {
  useEffect(() => {
    const open = () => fileRef.current?.click();
    window.addEventListener("perch:open-plan-import", open);
    return () => window.removeEventListener("perch:open-plan-import", open);
  }, [fileRef]);
  return null;
}

function ImportExport({ plan, onDone }: { plan: GrowthPlan | null; onDone: (text: string, tone?: "ok" | "warn" | "bad") => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [paste, setPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);

  const run = async (text: string) => {
    try {
      const res = await importPlanBundle(text);
      setPaste("");
      onDone(`Imported "${res.plan.name}": ${res.milestones} milestones, ${res.scout_queries_added} scout queries and ${res.voice_samples_added} voice samples added. It is now the active plan.`);
    } catch (e) {
      onDone(errorMessage(e), "bad");
    }
  };

  const exportJson = async () => {
    try {
      const bundle = await exportPlanBundle(plan?.id);
      downloadText(`notegami-plan-${(plan?.handle || "plan").toLowerCase()}.json`, JSON.stringify(bundle, null, 2), "application/json");
    } catch (e) {
      onDone(errorMessage(e), "bad");
    }
  };

  return (
    <Card title="Import / export plan JSON">
      <ImportEventBridge fileRef={fileRef} />
      <p className="muted mb-3 text-[13px]">Plan files use the <code>perch.plan.v1</code> schema and never contain API keys.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" onClick={() => fileRef.current?.click()}><Upload size={14} /> Import plan file</button>
        <button className="btn" onClick={() => setShowPaste((s) => !s)}>Paste JSON</button>
        <button className="btn" disabled={!plan} onClick={() => void exportJson()}><Download size={14} /> Export active plan</button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void f.text().then(run);
            e.target.value = "";
          }}
        />
      </div>
      {showPaste && (
        <div className="mt-3">
          <textarea className="input font-mono text-[12px]" rows={8} placeholder='{"schema": "perch.plan.v1", "plan": { ... }}' value={paste} onChange={(e) => setPaste(e.target.value)} />
          <button className="btn btn-primary mt-2" disabled={!paste.trim()} onClick={() => void run(paste)}>Import pasted JSON</button>
        </div>
      )}
    </Card>
  );
}

interface BuilderForm {
  name: string;
  handle: string;
  start_date: string;
  target_days: string;
  start_followers: string;
  target_followers: string;
  daily_post_target: string;
  daily_reply_cap: string;
  backstory: string;
  pillars: string;
}

function PlanBuilder({ existing, onClose, onSaved }: { existing: GrowthPlan | null; onClose: () => void; onSaved: (text: string) => void }) {
  const plans = useRows<GrowthPlan>("growth_plans");
  const [form, setForm] = useState<BuilderForm>(() => ({
    name: existing?.name ?? "",
    handle: existing?.handle ?? "",
    start_date: existing?.start_date ?? localDay(),
    target_days: String(existing?.target_days ?? 90),
    start_followers: String(existing?.start_followers ?? ""),
    target_followers: String(existing?.target_followers ?? 100000),
    daily_post_target: String(existing?.daily_post_target ?? 2),
    daily_reply_cap: String(existing?.daily_reply_cap ?? 80),
    backstory: existing?.backstory ?? "",
    pillars: existing ? planPillars(existing).map((p) => p.name).join("\n") : "",
  }));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [audit, setAudit] = useState<GrokAuditResult | null>(null);
  const set = (k: keyof BuilderForm, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const pillarList = form.pillars.split("\n").map((s) => s.trim()).filter(Boolean);

  const saveManual = async () => {
    setError(null);
    try {
      const target = Number(form.target_followers);
      if (!Number.isFinite(target) || target <= 0) throw new Error("Target followers must be greater than 0.");
      const nowIso = new Date().toISOString();
      const existingPillars = existing ? planPillars(existing) : [];
      const pillars = pillarList.map((name) => existingPillars.find((p) => p.name === name) ?? { name, description: "" });
      const row: Record<string, unknown> = {
        ...(existing ? { id: existing.id } : { created_at: nowIso, bios_json: "[]", pinned_posts_json: "[]", hooks_json: "[]" }),
        name: form.name.trim() || (form.handle ? `@${form.handle.replace(/^@/, "")} → ${target} followers` : "Growth plan"),
        handle: form.handle.trim().replace(/^@/, ""),
        start_date: form.start_date,
        target_days: Math.max(1, Number(form.target_days) || 90),
        start_followers: Math.max(0, Number(form.start_followers) || 0),
        target_followers: target,
        daily_post_target: Math.max(1, Number(form.daily_post_target) || 2),
        daily_reply_cap: Math.max(1, Number(form.daily_reply_cap) || 80),
        backstory: form.backstory,
        pillars_json: JSON.stringify(pillars),
        updated_at: nowIso,
      };
      const saved = await plans.save(row);
      if (!existing) {
        await setActivePlan(saved.id);
        const weeks = Math.ceil((Number(form.target_days) || 90) / 7);
        const start = Number(form.start_followers) || 0;
        for (let w = 1; w <= weeks; w++) {
          await upsertMilestone(saved.id, w, weeks, Math.round(start + ((target - start) * w) / weeks));
        }
      }
      onSaved(existing ? "Plan updated." : "Plan created and set active.");
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const runAudit = async () => {
    setBusy("audit");
    setError(null);
    try {
      setAudit(await grokAuditHandle(form.handle));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const generate = async () => {
    setBusy("generate");
    setError(null);
    try {
      const bundle = await grokGeneratePlan({
        handle: form.handle,
        start_followers: form.start_followers ? Number(form.start_followers) : null,
        target_followers: Number(form.target_followers) || 100000,
        target_days: Number(form.target_days) || 90,
        backstory: form.backstory || null,
        pillars: pillarList,
      });
      if (form.start_date) (bundle.plan as Record<string, unknown>).start_date = form.start_date;
      if (form.name.trim()) (bundle.plan as Record<string, unknown>).name = form.name.trim();
      const res = await importPlanBundle(bundle);
      onSaved(`Grok built "${res.plan.name}" from a live X audit: ${res.milestones} milestones. Review and edit anything below.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-6" onClick={onClose}>
      <div className="panel w-full max-w-2xl p-5" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-3 text-[16px] font-semibold">{existing ? "Edit plan" : "Plan builder"}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label><span className="label">Plan name</span><input className="input" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="My 90-day plan" /></label>
          <label><span className="label">X handle</span><input className="input" value={form.handle} onChange={(e) => set("handle", e.target.value)} placeholder="@yourhandle" /></label>
          <label><span className="label">Start date</span><input className="input" type="date" value={form.start_date} onChange={(e) => set("start_date", e.target.value)} /></label>
          <label><span className="label">Target days</span><input className="input" type="number" min={1} value={form.target_days} onChange={(e) => set("target_days", e.target.value)} /></label>
          <label><span className="label">Starting followers</span><input className="input" type="number" min={0} value={form.start_followers} onChange={(e) => set("start_followers", e.target.value)} /></label>
          <label><span className="label">Target followers</span><input className="input" type="number" min={1} value={form.target_followers} onChange={(e) => set("target_followers", e.target.value)} /></label>
          <label><span className="label">Daily original posts target</span><input className="input" type="number" min={1} value={form.daily_post_target} onChange={(e) => set("daily_post_target", e.target.value)} /></label>
          <label><span className="label">Daily reply cap</span><input className="input" type="number" min={1} value={form.daily_reply_cap} onChange={(e) => set("daily_reply_cap", e.target.value)} /></label>
        </div>
        <label className="mt-3 block"><span className="label">Backstory (what only you can say)</span><textarea className="input" rows={4} value={form.backstory} onChange={(e) => set("backstory", e.target.value)} /></label>
        <label className="mt-3 block"><span className="label">Niche pillars (one per line)</span><textarea className="input" rows={3} value={form.pillars} onChange={(e) => set("pillars", e.target.value)} /></label>
        {error && <div className="mt-3"><Notice tone="bad">{error}</Notice></div>}
        {audit && (
          <div className="mt-3 rounded-lg border p-3 text-[13px]" style={{ borderColor: "var(--border)" }}>
            <strong>Live X audit of @{audit.handle}</strong>{audit.followers !== null && <span className="muted"> · {fmtNum(audit.followers)} followers</span>}
            <p className="mt-1 whitespace-pre-wrap">{audit.summary}</p>
            {audit.recent_themes.length > 0 && <p className="muted mt-1">Themes: {audit.recent_themes.join(", ")}</p>}
            {audit.top_post && <p className="mt-1"><span className="muted">Top post:</span> {audit.top_post}</p>}
            {audit.bottlenecks.length > 0 && <p className="mt-1"><span className="muted">Bottlenecks:</span> {audit.bottlenecks.join("; ")}</p>}
          </div>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className="btn" onClick={onClose}>Cancel</button>
          {!existing && (
            <>
              <button className="btn" disabled={busy !== null || !form.handle.trim()} onClick={() => void runAudit()}>
                <Sparkles size={14} /> {busy === "audit" ? "Auditing…" : "Audit handle with Grok"}
              </button>
              <button className="btn btn-primary" disabled={busy !== null || !form.handle.trim()} onClick={() => void generate()}>
                <Sparkles size={14} /> {busy === "generate" ? "Generating…" : "Generate 90-Day Plan with Grok (Live X Audit)"}
              </button>
            </>
          )}
          <button className="btn" disabled={busy !== null} onClick={() => void saveManual()}><Save size={14} /> {existing ? "Save changes" : "Create manually"}</button>
        </div>
      </div>
    </div>
  );
}

async function upsertMilestone(planId: number, week: number, weeks: number, target: number) {
  const { upsertRow } = await import("../lib/storage");
  const phase = weeks === 13 || weeks === 12 ? (week <= 4 ? "Days 1-30" : week <= 8 ? "Days 31-60" : "Days 61-90") : `Week ${week}`;
  await upsertRow("plan_milestones", {
    plan_id: planId,
    phase,
    week_number: week,
    title: `Week ${week}: reach ${target.toLocaleString()} followers`,
    description: "",
    target_followers: target,
    done: 0,
    sort_order: week,
  });
}
