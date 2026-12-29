/**
 * App-level background jobs. Screens unmount when the user switches tabs, so any long run they start
 * (Find new posts, Draft from URL, Regenerate, Scan my profile, Sync with Grok) lives here instead of in
 * component state. The run keeps going, and coming back shows its progress, results and errors.
 * Pure store logic; React reads it through useJobs in hooks.ts.
 */

export type JobKind = "today-find" | "today-url" | "today-regen" | "profile-scan" | "measure-sync";

export interface JobProgress {
  label: string;
  done: number;
  total: number;
}

export interface JobState<R = unknown> {
  kind: JobKind;
  /** Which item the job is for, e.g. the Today card being regenerated. */
  target: string | null;
  running: boolean;
  /** Increments every time a run of this kind starts. */
  runId: number;
  startedAt: number | null;
  finishedAt: number | null;
  progress: JobProgress | null;
  error: string | null;
  notice: string | null;
  result: R | null;
  /** Drafts this run added or rewrote, for the sidebar count. */
  produced: number;
}

export interface JobsState {
  jobs: Partial<Record<JobKind, JobState>>;
  /** Regenerations running right now, by Today card id. */
  regenerating: Record<string, true>;
  /** New drafts finished while the user was away from Today. */
  unseenDrafts: number;
  todayVisible: boolean;
}

export interface JobOutcome<R = unknown> {
  notice?: string | null;
  result?: R | null;
  produced?: number;
}

const TODAY_KINDS: JobKind[] = ["today-find", "today-url", "today-regen"];

let state: JobsState = { jobs: {}, regenerating: {}, unseenDrafts: 0, todayVisible: false };
const listeners = new Set<() => void>();

function set(next: JobsState) {
  state = next;
  for (const l of listeners) l();
}

export function getJobs(): JobsState {
  return state;
}

export function subscribeJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getJob<R = unknown>(kind: JobKind): JobState<R> | null {
  return (state.jobs[kind] as JobState<R> | undefined) ?? null;
}

export function isRunning(kind: JobKind): boolean {
  return Boolean(state.jobs[kind]?.running);
}

function blank(kind: JobKind): JobState {
  return { kind, target: null, running: false, runId: 0, startedAt: null, finishedAt: null, progress: null, error: null, notice: null, result: null, produced: 0 };
}

function put(job: JobState, extra: Partial<JobsState> = {}) {
  set({ ...state, ...extra, jobs: { ...state.jobs, [job.kind]: job } });
}

/**
 * Starts a job unless one of the same kind (or one of `blockedBy`) is already running.
 * Returns false when it did not start, so a double click never starts a second run.
 */
export function startJob<R = unknown>(
  kind: JobKind,
  work: (ctx: { progress: (p: JobProgress) => void; produced: (n: number) => void }) => Promise<JobOutcome<R> | void>,
  opts: { target?: string | null; blockedBy?: JobKind[]; label?: string } = {},
): boolean {
  const blockers = [kind, ...(opts.blockedBy ?? [])];
  if (blockers.some((k) => isRunning(k))) return false;
  const prev = state.jobs[kind] ?? blank(kind);
  const job: JobState = {
    ...blank(kind),
    target: opts.target ?? null,
    running: true,
    runId: prev.runId + 1,
    startedAt: Date.now(),
    progress: opts.label ? { label: opts.label, done: 0, total: 0 } : null,
  };
  const regen = kind === "today-regen" && opts.target ? { ...state.regenerating, [opts.target]: true as const } : state.regenerating;
  put(job, { regenerating: regen });
  const runId = job.runId;

  const current = () => {
    const j = state.jobs[kind];
    return j && j.runId === runId ? j : null;
  };
  const progress = (p: JobProgress) => {
    const j = current();
    if (j?.running) put({ ...j, progress: p });
  };
  const produced = (n: number) => {
    const j = current();
    if (!j?.running) return;
    const delta = n - j.produced;
    put({ ...j, produced: n }, TODAY_KINDS.includes(kind) && !state.todayVisible && delta > 0 ? { unseenDrafts: state.unseenDrafts + delta } : {});
  };

  void (async () => {
    let outcome: JobOutcome<R> | void = undefined;
    let error: string | null = null;
    try {
      outcome = await work({ progress, produced });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const j = current();
    if (!j) return;
    const count = outcome?.produced ?? j.produced;
    const delta = count - j.produced;
    const unseen = TODAY_KINDS.includes(kind) && !state.todayVisible && delta > 0 ? state.unseenDrafts + delta : state.unseenDrafts;
    const regenerating = { ...state.regenerating };
    if (kind === "today-regen" && j.target) delete regenerating[j.target];
    put(
      {
        ...j,
        running: false,
        finishedAt: Date.now(),
        progress: null,
        error,
        notice: error ? null : outcome?.notice ?? null,
        result: error ? null : outcome?.result ?? null,
        produced: count,
      },
      { unseenDrafts: unseen, regenerating },
    );
  })();
  return true;
}

/** Clears a finished job's error, notice or result, e.g. when the user dismisses it. */
export function clearJob(kind: JobKind, what: "error" | "notice" | "result" | "all" = "all") {
  const j = state.jobs[kind];
  if (!j) return;
  put({
    ...j,
    error: what === "all" || what === "error" ? null : j.error,
    notice: what === "all" || what === "notice" ? null : j.notice,
    result: what === "all" || what === "result" ? null : j.result,
  });
}

/** Sets a message on a job from outside a run (e.g. a validation error before starting). */
export function setJobMessage(kind: JobKind, msg: { error?: string | null; notice?: string | null }) {
  const j = state.jobs[kind] ?? blank(kind);
  put({ ...j, ...(msg.error !== undefined ? { error: msg.error } : {}), ...(msg.notice !== undefined ? { notice: msg.notice } : {}) });
}

export function setTodayVisible(visible: boolean) {
  if (state.todayVisible === visible && !(visible && state.unseenDrafts)) return;
  set({ ...state, todayVisible: visible, unseenDrafts: visible ? 0 : state.unseenDrafts });
}

/** What the Today sidebar item shows: a spinner while a Today job runs, otherwise the unseen draft count. */
export function todayBadge(s: JobsState = state): { running: boolean; count: number } {
  const running = TODAY_KINDS.some((k) => s.jobs[k]?.running);
  return { running, count: running ? 0 : s.unseenDrafts };
}

/** Whether Results has a profile scan or a Grok sync running, for the sidebar spinner. */
export function resultsRunning(s: JobsState = state): boolean {
  return Boolean(s.jobs["profile-scan"]?.running || s.jobs["measure-sync"]?.running);
}

/** Test helper. */
export function resetJobs() {
  set({ jobs: {}, regenerating: {}, unseenDrafts: 0, todayVisible: false });
}
