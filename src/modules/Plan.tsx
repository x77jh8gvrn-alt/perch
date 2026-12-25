import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, PenLine, Plus, Save, Sparkles, Target, Trash2, Upload } from "lucide-react";
import { Card, Empty, Notice, errorMessage, fmtNum } from "../components/ui";
import { useNow, useRows } from "../lib/hooks";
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
import type { DailyMetric, GrowthPlan, PlanMilestone, PublishedPost } from "../lib/types";

export function openStudioWithSeed(seed: { body?: string; context?: string; angle?: string; pillar?: string; source_url?: string | null }) {
  sessionStorage.setItem("perch:studio-seed", JSON.stringify(seed));
}

function Bar({ ratio, color = "var(--accent)" }: { ratio: number; color?: string }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: "var(--border)" }}>
      <div className="h-full rounded-full" style={{ width: `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`, background: color }} />
    </div>
  );
}

export function Plan({ onOpenStudio }: { onOpenStudio: () => void }) {
  const plans = useRows<GrowthPlan>("growth_plans");
  const milestones = useRows<PlanMilestone>("plan_milestones");
  const daily = useRows<DailyMetric>("daily_metrics");
  const posts = useRows<PublishedPost>("published_posts");
  const now = useNow(60_000);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editing, setEditing] = useState<GrowthPlan | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);

  const plan = activePlan(plans.rows);
  const planMilestones = useMemo(
    () => (plan ? milestones.rows.filter((m) => m.plan_id === plan.id).sort((a, b) => a.sort_order - b.sort_order || a.week_number - b.week_number) : []),
    [milestones.rows, plan],
  );

  return (
    <div className="space-y-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!plan ? (
        <Card title="Start with your growth goal">
          <p className="muted mb-3 text-[13px]">
            Perch is built around one goal: your follower target. Create a plan (or let Grok audit your X account and draft one), or import a plan JSON.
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
          <GoalHero plan={plan} daily={daily.rows} posts={posts.rows} now={now} milestones={planMilestones} />
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn" onClick={() => { setEditing(plan); setBuilderOpen(true); }}>Edit plan</button>
            <button className="btn" onClick={() => { setEditing(null); setBuilderOpen(true); }}>
              <Plus size={14} /> New plan
            </button>
            {plans.rows.length > 1 && <PlanSwitcher plans={plans.rows} active={plan} onChange={() => void plans.reload()} />}
          </div>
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

function GoalHero({ plan, daily, posts, now, milestones }: { plan: GrowthPlan; daily: DailyMetric[]; posts: PublishedPost[]; now: number; milestones: PlanMilestone[] }) {
  const current = latestFollowers(daily, plan.start_followers);
  const pace = planPace(plan, current, now);
  const today = localDay(new Date(now));
  const originalsToday = posts.filter((p) => localDay(new Date(p.published_at)) === today).length;
  const todayRow = daily.find((d) => d.day === today);
  const replies = todayRow?.replies_sent ?? 0;
  const spacing = spacingStatus(posts.map((p) => p.published_at), now);
  const pillars = planPillars(plan);
  const week = Math.max(1, Math.ceil(Math.max(1, pace.day) / 7));
  const weekMilestone = milestones.find((m) => m.week_number === week);
  const dayLabel = pace.day === 0 ? "Starts " + plan.start_date : `Day ${pace.day} of ${plan.target_days}`;

  const checks: { label: string; done: boolean; detail: string }[] = [
    {
      label: `Publish ${plan.daily_post_target} standalone original${plan.daily_post_target === 1 ? "" : "s"}`,
      done: originalsToday >= plan.daily_post_target,
      detail: `${originalsToday} / ${plan.daily_post_target} posted today`,
    },
    {
      label: "Keep 4+ hours between posts",
      done: spacing.safe,
      detail: spacing.safe ? "Spacing is clear" : "Wait for the 4-hour spacing window",
    },
    {
      label: `Stay under ${plan.daily_reply_cap} replies`,
      done: replies < plan.daily_reply_cap,
      detail: `${replies} / ${plan.daily_reply_cap} replies today`,
    },
  ];
  if (weekMilestone) checks.push({ label: `Week ${week}: ${weekMilestone.title}`, done: Number(weekMilestone.done) === 1, detail: weekMilestone.description.slice(0, 140) });

  return (
    <Card
      title={<span className="flex items-center gap-2"><Target size={16} /> {plan.name}</span>}
      actions={<span className="chip chip-active">{dayLabel}</span>}
    >
      <p className="muted mb-3 text-[13px]">@{plan.handle} · goal {fmtNum(plan.target_followers)} followers by day {plan.target_days}{pillars.length ? " · " + pillars.map((p) => p.name).join(" · ") : ""}</p>
      <div className="mb-1 flex items-baseline justify-between text-[13px]">
        <span><strong className="text-lg">{fmtNum(current)}</strong> followers</span>
        <span className="muted">target {fmtNum(plan.target_followers)} · {Math.round(pace.progressRatio * 1000) / 10}%</span>
      </div>
      <Bar ratio={pace.progressRatio} color={pace.onTrack ? "var(--ok)" : "var(--accent)"} />
      <div className="mt-4 grid gap-3 md:grid-cols-4">
        <Stat label="Required net pace" value={`${pace.requiredDailyPace.toFixed(0)}/day`} hint={`${pace.requiredPaceFromNow.toFixed(0)}/day from today`} />
        <Stat label="Actual pace" value={`${pace.actualDailyPace.toFixed(0)}/day`} hint={`${pace.gained >= 0 ? "+" : ""}${fmtNum(pace.gained)} since start`} />
        <Stat label="Linear target today" value={fmtNum(pace.expectedToday)} hint={pace.onTrack ? "On or ahead of pace" : `${fmtNum(pace.expectedToday - current)} behind the line`} />
        <Stat label="Days left" value={String(pace.daysLeft)} hint={`${fmtNum(pace.remaining)} followers to go`} />
      </div>
      <div className="mt-4">
        <p className="label">Today's plan</p>
        <ul className="space-y-1">
          {checks.map((c) => (
            <li key={c.label} className="flex items-start gap-2 text-[13px]">
              <span style={{ color: c.done ? "var(--ok)" : "var(--muted)" }}>{c.done ? "✓" : "○"}</span>
              <span><span className={c.done ? "" : "font-medium"}>{c.label}</span> <span className="muted">· {c.detail}</span></span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border p-3" style={{ borderColor: "var(--border)" }}>
      <div className="muted text-[12px]">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {hint && <div className="muted text-[12px]">{hint}</div>}
    </div>
  );
}

function phaseIndex(phase: string, week: number): number {
  const p = phase.toLowerCase();
  if (/61|3/.test(p) && !/1-30|31-60/.test(p)) return 2;
  if (/31-60|2/.test(p) && !/1-30/.test(p)) return 1;
  if (/1-30|1/.test(p)) return 0;
  return week <= 4 ? 0 : week <= 8 ? 1 : 2;
}

function Roadmap({ plan, milestones, save, remove, now }: { plan: GrowthPlan; milestones: PlanMilestone[]; save: (r: Partial<PlanMilestone> & Record<string, unknown>) => Promise<PlanMilestone>; remove: (id: number) => Promise<void>; now: number }) {
  const day = planDay(plan.start_date, plan.target_days, now);
  const currentPhase = day <= 30 ? 0 : day <= 60 ? 1 : 2;
  const [phase, setPhase] = useState(currentPhase);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const third = Math.ceil(plan.target_days / 3);
  const labels = [`Days 1–${third}`, `Days ${third + 1}–${third * 2}`, `Days ${third * 2 + 1}–${plan.target_days}`];
  const visible = milestones.filter((m) => phaseIndex(m.phase, m.week_number) === phase);
  const doneCount = milestones.filter((m) => Number(m.done) === 1).length;

  const add = async () => {
    if (!title.trim()) return;
    const week = phase * 4 + 1;
    await save({ plan_id: plan.id, phase: ["Days 1-30", "Days 31-60", "Days 61-90"][phase], week_number: week, title: title.trim(), description: "", done: 0, sort_order: milestones.length + 1 });
    setTitle("");
    setAdding(false);
  };

  return (
    <Card
      title="Roadmap"
      actions={
        <>
          <span className="muted text-[12px]">{doneCount}/{milestones.length} milestones done</span>
          <button className="btn" onClick={() => setAdding((a) => !a)}><Plus size={14} /> Milestone</button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap gap-2">
        {labels.map((l, i) => (
          <button key={l} className={"chip " + (phase === i ? "chip-active" : "")} onClick={() => setPhase(i)}>
            {l}{i === currentPhase && day > 0 ? " · now" : ""}
          </button>
        ))}
      </div>
      {adding && (
        <div className="mb-3 flex gap-2">
          <input className="input flex-1" placeholder="Milestone title" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
          <button className="btn btn-primary" onClick={() => void add()}>Add</button>
        </div>
      )}
      {visible.length === 0 ? (
        <Empty>No milestones in this phase yet.</Empty>
      ) : (
        <ul className="space-y-2">
          {visible.map((m) => {
            const done = Number(m.done) === 1;
            return (
              <li key={m.id} className="flex items-start gap-3 rounded-lg border p-3" style={{ borderColor: "var(--border)" }}>
                <input type="checkbox" className="mt-1" checked={done} onChange={() => void save({ id: m.id, done: done ? 0 : 1 })} aria-label={"Mark " + m.title} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="chip">Week {m.week_number}</span>
                    <span className={"font-medium " + (done ? "muted line-through" : "")}>{m.title}</span>
                    {m.target_followers ? <span className="muted text-[12px]">target {fmtNum(m.target_followers)}</span> : null}
                  </div>
                  {m.description && <p className="muted mt-1 whitespace-pre-wrap text-[13px]">{m.description}</p>}
                </div>
                <button className="btn btn-danger" aria-label="Delete milestone" onClick={() => void remove(m.id)}><Trash2 size={14} /></button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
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
      downloadText(`perch-plan-${(plan?.handle || "plan").toLowerCase()}.json`, JSON.stringify(bundle, null, 2), "application/json");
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
