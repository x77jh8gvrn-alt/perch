import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_VERSION,
  checkForPerchUpdate,
  compareVersions,
  downloadPercent,
  formatUpdateStatus,
  getCurrentVersion,
  getUpdaterState,
  installPerchUpdate,
  isNewerVersion,
  normalizeVersion,
  resetUpdaterState,
  runUpdateCheck,
  runUpdateInstall,
  setUpdaterDeps,
  updateBadgeLabel,
  type DownloadEvent,
  type UpdaterState,
  type UpdateHandle,
} from "./updater";

afterEach(() => {
  setUpdaterDeps();
  resetUpdaterState();
});

const base: UpdaterState = { phase: "idle", currentVersion: "0.3.0", progress: null };

function fakeUpdate(overrides: Partial<UpdateHandle> = {}): UpdateHandle {
  return {
    version: "0.4.0",
    currentVersion: "0.3.0",
    body: "Notes",
    date: "2026-12-25T12:00:00Z",
    downloadAndInstall: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("version helpers", () => {
  it("normalizes leading v and whitespace", () => {
    expect(normalizeVersion(" v0.3.0 ")).toBe("0.3.0");
    expect(normalizeVersion("0.3.0")).toBe("0.3.0");
    expect(normalizeVersion(undefined)).toBe("");
  });

  it("compares semantic versions numerically", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("0.3.0", "0.3.0")).toBe(0);
    expect(compareVersions("v0.2.9", "0.3.0")).toBe(-1);
    expect(compareVersions("1.0.0", "1.0.0-beta")).toBe(1);
    expect(isNewerVersion("0.3.1", "0.3.0")).toBe(true);
    expect(isNewerVersion("0.3.0", "0.3.0")).toBe(false);
  });

  it("computes download percentages", () => {
    expect(downloadPercent(50, 200)).toBe(25);
    expect(downloadPercent(300, 200)).toBe(100);
    expect(downloadPercent(10, undefined)).toBeNull();
    expect(downloadPercent(10, 0)).toBeNull();
  });
});

describe("status formatting", () => {
  it("maps phases to labels", () => {
    expect(formatUpdateStatus({ ...base, phase: "checking" })).toBe("Checking...");
    expect(formatUpdateStatus({ ...base, phase: "up-to-date" })).toBe("Up to date");
    expect(formatUpdateStatus({ ...base, phase: "available", availableVersion: "v0.4.0" })).toBe("v0.4.0 available");
    expect(formatUpdateStatus({ ...base, phase: "downloading", progress: 42 })).toBe("Downloading 42%");
    expect(formatUpdateStatus({ ...base, phase: "downloading", progress: null })).toBe("Downloading...");
    expect(formatUpdateStatus({ ...base, phase: "unsupported" })).toBe("Updates are available in the desktop app");
    expect(formatUpdateStatus({ ...base, phase: "error", message: "offline" })).toContain("offline");
  });

  it("only shows a sidebar badge when an update is waiting", () => {
    expect(updateBadgeLabel(base)).toBeNull();
    expect(updateBadgeLabel({ ...base, phase: "up-to-date" })).toBeNull();
    expect(updateBadgeLabel({ ...base, phase: "available", availableVersion: "0.4.0" })).toBe("Update v0.4.0 available");
    expect(updateBadgeLabel({ ...base, phase: "downloading", availableVersion: "0.4.0", progress: 10 })).toBe("Downloading update 10%");
  });
});

describe("non-Tauri fallback", () => {
  it("detects the Vitest/browser environment as not Tauri", async () => {
    expect(await getCurrentVersion()).toBe(APP_VERSION);
    expect(await checkForPerchUpdate()).toEqual({ available: false, reason: "not-tauri" });
    await expect(installPerchUpdate()).rejects.toThrow(/desktop app/);
  });

  it("marks state unsupported without calling the plugin", async () => {
    const check = vi.fn(async () => null);
    setUpdaterDeps({ isTauri: () => false, check });
    const s = await runUpdateCheck();
    expect(s.phase).toBe("unsupported");
    expect(check).not.toHaveBeenCalled();
  });
});

describe("update checks in Tauri", () => {
  it("reports an available update", async () => {
    setUpdaterDeps({ isTauri: () => true, check: async () => fakeUpdate({ version: "v0.4.0" }), getVersion: async () => "0.3.0" });
    const result = await checkForPerchUpdate();
    expect(result).toMatchObject({ available: true, version: "0.4.0", body: "Notes", currentVersion: "0.3.0" });
    const s = await runUpdateCheck();
    expect(s.phase).toBe("available");
    expect(s.availableVersion).toBe("0.4.0");
    expect(s.currentVersion).toBe("0.3.0");
  });

  it("reports up to date when nothing is newer", async () => {
    setUpdaterDeps({ isTauri: () => true, check: async () => null });
    expect((await runUpdateCheck()).phase).toBe("up-to-date");
  });

  it("swallows errors on quiet launch checks but surfaces manual ones", async () => {
    setUpdaterDeps({
      isTauri: () => true,
      check: async () => {
        throw new Error("Could not fetch a valid release JSON");
      },
    });
    expect(await checkForPerchUpdate()).toMatchObject({ available: false, reason: "Could not fetch a valid release JSON" });
    expect((await runUpdateCheck({ quiet: true })).phase).toBe("idle");
    const manual = await runUpdateCheck();
    expect(manual.phase).toBe("error");
    expect(manual.message).toContain("release JSON");
  });
});

describe("install", () => {
  it("downloads with progress and relaunches", async () => {
    const events: DownloadEvent[] = [
      { event: "Started", data: { contentLength: 100 } },
      { event: "Progress", data: { chunkLength: 40 } },
      { event: "Progress", data: { chunkLength: 60 } },
      { event: "Finished" },
    ];
    const update = fakeUpdate({
      downloadAndInstall: vi.fn(async (cb) => {
        events.forEach((e) => cb?.(e));
      }),
    });
    const relaunch = vi.fn(async () => undefined);
    setUpdaterDeps({ isTauri: () => true, check: async () => update, relaunch });
    await runUpdateCheck();
    const progress: (number | null)[] = [];
    await installPerchUpdate((p) => progress.push(p));
    expect(progress).toEqual([0, 40, 100, 100]);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it("records install errors in shared state", async () => {
    const update = fakeUpdate({
      downloadAndInstall: vi.fn(async () => {
        throw new Error("signature mismatch");
      }),
    });
    setUpdaterDeps({ isTauri: () => true, check: async () => update, relaunch: async () => undefined });
    await runUpdateCheck();
    await runUpdateInstall();
    expect(getUpdaterState().phase).toBe("error");
    expect(getUpdaterState().message).toBe("signature mismatch");
  });
});
