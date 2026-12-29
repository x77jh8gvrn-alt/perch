// In-app auto-updater helpers (Tauri 2 updater + process plugins, GitHub Releases).
// Everything here is safe to import in the browser preview and in Vitest: the Tauri
// plugins are only loaded dynamically when the app is actually running inside Tauri.

import { isTauri } from "./storage";

/** Fallback version shown in the browser preview, kept in sync with package.json. */
export const APP_VERSION = "1.3.0";

export const RELEASES_URL = "https://github.com/x77jh8gvrn-alt/perch/releases";

export type UpdatePhase = "idle" | "checking" | "up-to-date" | "available" | "downloading" | "installing" | "error" | "unsupported";

export interface UpdateCheckResult {
  available: boolean;
  version?: string;
  body?: string;
  date?: string;
  currentVersion?: string;
  /** Set when the check could not run (browser preview, offline, no release yet). */
  reason?: string;
}

export interface UpdaterState {
  phase: UpdatePhase;
  currentVersion: string;
  availableVersion?: string;
  notes?: string;
  date?: string;
  /** Download progress 0–100, or null when the total size is unknown. */
  progress: number | null;
  message?: string;
  lastCheckedAt?: string;
  /** Whether the small update modal is currently shown. */
  modalOpen: boolean;
}

/** Minimal shape of the plugin's Update object that we rely on. */
export interface UpdateHandle {
  version: string;
  currentVersion?: string;
  body?: string;
  date?: string;
  downloadAndInstall: (onEvent?: (event: DownloadEvent) => void) => Promise<void>;
}

export type DownloadEvent =
  | { event: "Started"; data: { contentLength?: number } }
  | { event: "Progress"; data: { chunkLength: number } }
  | { event: "Finished" };

export interface UpdaterDeps {
  isTauri: () => boolean;
  check: () => Promise<UpdateHandle | null>;
  relaunch: () => Promise<void>;
  getVersion?: () => Promise<string>;
  /** Flushes SQLite's WAL to disk before the update replaces the app (Rust `prepare_for_update`). */
  prepareForUpdate?: () => Promise<void>;
  /** Native notification. Resolves true when it was shown. */
  notify?: (title: string, body: string) => Promise<boolean>;
  now?: () => number;
}

const defaultDeps: UpdaterDeps = {
  isTauri,
  check: async () => {
    const mod = await import("@tauri-apps/plugin-updater");
    return (await mod.check({ timeout: 20000 })) as UpdateHandle | null;
  },
  relaunch: async () => {
    const mod = await import("@tauri-apps/plugin-process");
    await mod.relaunch();
  },
  getVersion: async () => {
    const mod = await import("@tauri-apps/api/app");
    return mod.getVersion();
  },
  prepareForUpdate: async () => {
    const api = await import("@tauri-apps/api/core");
    await api.invoke("prepare_for_update");
  },
  notify: async (title, body) => {
    const n = await import("@tauri-apps/plugin-notification");
    let granted = await n.isPermissionGranted();
    if (!granted) granted = (await n.requestPermission()) === "granted";
    if (!granted) return false;
    n.sendNotification({ title, body });
    return true;
  },
  now: () => Date.now(),
};

let deps: UpdaterDeps = defaultDeps;
let pendingUpdate: UpdateHandle | null = null;

/** Test hook: swap the Tauri calls for fakes. Pass nothing to restore defaults. */
export function setUpdaterDeps(next?: Partial<UpdaterDeps>): void {
  deps = next ? { ...defaultDeps, ...next } : defaultDeps;
  pendingUpdate = null;
}

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return typeof e === "string" ? e : String(e);
}

/** Strips a leading "v" and whitespace from a version string. */
export function normalizeVersion(v: string | undefined | null): string {
  return (v ?? "").trim().replace(/^v/i, "");
}

/** Compares two semver-ish versions. Returns >0 if a is newer, <0 if older, 0 if equal. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = normalizeVersion(v).split("-", 2);
    const nums = core.split(".").map((n) => Number.parseInt(n, 10) || 0);
    while (nums.length < 3) nums.push(0);
    return { nums, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] > pb.nums[i] ? 1 : -1;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1; // 1.0.0 > 1.0.0-beta
  if (!pb.pre) return -1;
  return pa.pre > pb.pre ? 1 : -1;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

/** Download percentage, or null if the server did not send a content length. */
export function downloadPercent(downloaded: number, total?: number): number | null {
  if (!total || total <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((downloaded / total) * 100)));
}

/** Human-readable status line for the Settings card. */
export function formatUpdateStatus(state: UpdaterState): string {
  switch (state.phase) {
    case "checking":
      return "Checking...";
    case "up-to-date":
      return "Up to date";
    case "available":
      return `v${normalizeVersion(state.availableVersion)} available`;
    case "downloading":
      return state.progress === null ? "Downloading..." : `Downloading ${state.progress}%`;
    case "installing":
      return "Installing, restarting...";
    case "unsupported":
      return "Updates are available in the desktop app";
    case "error":
      return state.message ? `Couldn't check for updates: ${state.message}` : "Couldn't check for updates";
    default:
      return "Not checked yet";
  }
}

/** Label for the sidebar badge, or null when no update is waiting. */
export function updateBadgeLabel(state: UpdaterState): string | null {
  if (!state.availableVersion) return null;
  if (state.phase === "available") return `Update v${normalizeVersion(state.availableVersion)} available`;
  if (state.phase === "downloading") return state.progress === null ? "Downloading update..." : `Downloading update ${state.progress}%`;
  if (state.phase === "installing") return "Installing update...";
  return null;
}

/** Current app version (from Tauri when available, otherwise the bundled constant). */
export async function getCurrentVersion(): Promise<string> {
  if (!deps.isTauri() || !deps.getVersion) return APP_VERSION;
  try {
    return normalizeVersion(await deps.getVersion()) || APP_VERSION;
  } catch {
    return APP_VERSION;
  }
}

/**
 * Checks GitHub Releases for a newer version. Never throws: outside Tauri, offline,
 * or before any release exists it resolves to { available: false, reason }.
 */
export async function checkForPerchUpdate(): Promise<UpdateCheckResult> {
  if (!deps.isTauri()) return { available: false, reason: "not-tauri" };
  try {
    const update = await deps.check();
    if (!update) {
      pendingUpdate = null;
      return { available: false };
    }
    pendingUpdate = update;
    return {
      available: true,
      version: normalizeVersion(update.version),
      body: update.body,
      date: update.date,
      currentVersion: update.currentVersion ? normalizeVersion(update.currentVersion) : undefined,
    };
  } catch (e) {
    pendingUpdate = null;
    return { available: false, reason: errorText(e) };
  }
}

/**
 * Downloads and installs the pending update (re-checking if needed), reports progress,
 * then relaunches the app. Throws only when called outside Tauri or when nothing is available.
 */
export async function installPerchUpdate(onProgress?: (percent: number | null) => void): Promise<void> {
  if (!deps.isTauri()) throw new Error("Updates are only available in the desktop app.");
  let update = pendingUpdate;
  if (!update) update = await deps.check();
  if (!update) throw new Error("No update is available.");
  pendingUpdate = update;
  // Flush pending SQLite writes into perch.db before the bundle is replaced and the app restarts.
  // A failed checkpoint does not block the update: committed writes are already durable in the WAL,
  // which lives next to perch.db outside the app bundle and is replayed on the next open.
  if (deps.prepareForUpdate) {
    try {
      await deps.prepareForUpdate();
    } catch {
      /* WAL replay on next launch keeps the data intact */
    }
  }
  let downloaded = 0;
  let total: number | undefined;
  await update.downloadAndInstall((event) => {
    if (event.event === "Started") {
      total = event.data.contentLength;
      downloaded = 0;
      onProgress?.(total ? 0 : null);
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      onProgress?.(downloadPercent(downloaded, total));
    } else if (event.event === "Finished") {
      onProgress?.(100);
    }
  });
  pendingUpdate = null;
  setState({ phase: "installing", progress: 100 });
  await deps.relaunch();
}

// ---- Shared state store (sidebar badge, Settings card, command palette) ----

let state: UpdaterState = { phase: "idle", currentVersion: APP_VERSION, progress: null, modalOpen: false };
const listeners = new Set<() => void>();

function setState(patch: Partial<UpdaterState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function getUpdaterState(): UpdaterState {
  return state;
}

export function subscribeUpdater(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test hook. */
export function resetUpdaterState(): void {
  state = { phase: "idle", currentVersion: APP_VERSION, progress: null, modalOpen: false };
  dismissedVersion = null;
  notifiedVersions.clear();
  lastAutoCheckAt = 0;
  pendingUpdate = null;
  listeners.forEach((l) => l());
}

let inFlight: Promise<UpdaterState> | null = null;

/**
 * Runs an update check and updates shared state.
 * quiet = true (launch check): failures are swallowed and the state returns to idle.
 */
export function runUpdateCheck(options: UpdateCheckOptions = {}): Promise<UpdaterState> {
  if (inFlight) return inFlight;
  if (state.phase === "downloading" || state.phase === "installing") return Promise.resolve(state);
  inFlight = (async () => {
    const currentVersion = await getCurrentVersion();
    if (!deps.isTauri()) {
      setState({ phase: "unsupported", currentVersion });
      return state;
    }
    setState({ phase: "checking", currentVersion, message: undefined });
    const result = await checkForPerchUpdate();
    const lastCheckedAt = new Date().toISOString();
    if (result.available) {
      setState({ phase: "available", availableVersion: result.version, notes: result.body, date: result.date, lastCheckedAt });
      announceUpdate(result.version ?? "", options);
    } else if (result.reason) {
      if (options.quiet) setState({ phase: "idle", message: undefined, lastCheckedAt });
      else setState({ phase: "error", message: result.reason, lastCheckedAt });
    } else {
      setState({ phase: "up-to-date", availableVersion: undefined, notes: undefined, lastCheckedAt });
    }
    return state;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Downloads, installs and relaunches, tracking progress in shared state. */
export async function runUpdateInstall(): Promise<void> {
  if (state.phase === "downloading" || state.phase === "installing") return;
  setState({ phase: "downloading", progress: null, message: undefined });
  try {
    await installPerchUpdate((percent) => setState({ phase: "downloading", progress: percent }));
  } catch (e) {
    setState({ phase: "error", progress: null, message: errorText(e) });
  }
}

// ---- Update modal, notifications and automatic checks ----

export const DATA_SAFETY_TEXT =
  "All your data — plans, drafts, metrics, and API keys — is stored outside the app and stays completely safe.";

export const LAUNCH_CHECK_DELAY_MS = 3_000;
export const FOCUS_CHECK_THROTTLE_MS = 30 * 60_000;
export const PERIODIC_CHECK_INTERVAL_MS = 3 * 60 * 60_000;

export interface UpdateCheckOptions {
  /** Automatic checks (launch, focus, timer) never surface network errors. */
  quiet?: boolean;
  /** Manual checks reopen the modal even if this version was dismissed with "Not now". */
  manual?: boolean;
}

/** Version the user dismissed with "Not now" during this session (in memory only). */
let dismissedVersion: string | null = null;
const notifiedVersions = new Set<string>();
let lastAutoCheckAt = 0;

function clock(): number {
  return deps.now ? deps.now() : Date.now();
}

export function updateNotificationText(version: string): { title: string; body: string } {
  return {
    title: `Notegami v${normalizeVersion(version)} is ready`,
    body: "Open Notegami to install the update. All your data is safe.",
  };
}

function announceUpdate(version: string, options: UpdateCheckOptions): void {
  const v = normalizeVersion(version);
  const dismissed = dismissedVersion === v && !options.manual;
  if (options.manual) dismissedVersion = null;
  if (!dismissed) setState({ modalOpen: true });
  if (!notifiedVersions.has(v) && deps.notify) {
    notifiedVersions.add(v);
    const { title, body } = updateNotificationText(v);
    void deps.notify(title, body).catch(() => false);
  }
}

/** "Not now": hides the modal and keeps it hidden for this version until the next launch or a manual check. */
export function dismissUpdateModal(): void {
  if (state.phase === "downloading" || state.phase === "installing") return;
  dismissedVersion = state.availableVersion ? normalizeVersion(state.availableVersion) : dismissedVersion;
  setState({ modalOpen: false });
}

/** Reopens the modal for an update that is already known (sidebar badge, notification click). */
export function openUpdateModal(): void {
  if (!state.availableVersion) return;
  dismissedVersion = null;
  setState({ modalOpen: true });
}

/** Test hook. */
export function getDismissedVersion(): string | null {
  return dismissedVersion;
}

async function autoCheck(): Promise<void> {
  if (state.phase === "downloading" || state.phase === "installing") return;
  lastAutoCheckAt = clock();
  await runUpdateCheck({ quiet: true });
}

/**
 * Starts automatic update checks: shortly after launch, when the window regains focus
 * (at most once every 30 minutes), and every 3 hours. Returns a cleanup function.
 */
export function startUpdateWatcher(
  target: Pick<Window, "addEventListener" | "removeEventListener"> | null = typeof window !== "undefined" ? window : null,
  doc: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState"> | null = typeof document !== "undefined" ? document : null,
): () => void {
  if (!deps.isTauri()) return () => undefined;
  const launchTimer = setTimeout(() => void autoCheck(), LAUNCH_CHECK_DELAY_MS);
  const interval = setInterval(() => void autoCheck(), PERIODIC_CHECK_INTERVAL_MS);
  const onFocus = () => {
    if (doc && doc.visibilityState === "hidden") return;
    if (clock() - lastAutoCheckAt < FOCUS_CHECK_THROTTLE_MS) return;
    void autoCheck();
  };
  target?.addEventListener("focus", onFocus);
  doc?.addEventListener("visibilitychange", onFocus);

  let unlisten: (() => void) | undefined;
  let stopped = false;
  void import("@tauri-apps/plugin-notification")
    .then(async (n) => {
      const listener = await n.onAction(() => openUpdateModal());
      if (stopped) listener.unregister();
      else unlisten = () => listener.unregister();
    })
    .catch(() => undefined);

  return () => {
    stopped = true;
    clearTimeout(launchTimer);
    clearInterval(interval);
    target?.removeEventListener("focus", onFocus);
    doc?.removeEventListener("visibilitychange", onFocus);
    unlisten?.();
  };
}
