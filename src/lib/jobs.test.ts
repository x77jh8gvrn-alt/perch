import { beforeEach, describe, expect, it } from "vitest";
import { clearJob, getJob, getJobs, resetJobs, resultsRunning, setTodayVisible, startJob, subscribeJobs, todayBadge } from "./jobs";

const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => resetJobs());

describe("background jobs", () => {
  it("keeps running after the screen that started it is gone, and is still there on return", async () => {
    const d = deferred();
    let unsubscribe = () => {};
    unsubscribe = subscribeJobs(() => {});
    startJob("today-find", async ({ progress }) => {
      progress({ label: "Writing draft 1 of 3…", done: 0, total: 3 });
      await d.promise;
      return { notice: "Added 3 fresh drafts to Today.", produced: 3 };
    });
    unsubscribe(); // leaving the tab
    expect(getJob("today-find")?.running).toBe(true);
    expect(getJob("today-find")?.progress?.label).toBe("Writing draft 1 of 3…");
    d.resolve();
    await tick();
    const back = getJob("today-find");
    expect(back?.running).toBe(false);
    expect(back?.notice).toBe("Added 3 fresh drafts to Today.");
    expect(back?.produced).toBe(3);
  });

  it("never starts a duplicate run, and respects blockedBy", async () => {
    const d = deferred();
    let runs = 0;
    const work = async () => { runs++; await d.promise; };
    expect(startJob("today-find", work)).toBe(true);
    expect(startJob("today-find", work)).toBe(false);
    expect(startJob("today-url", work, { blockedBy: ["today-find"] })).toBe(false);
    expect(runs).toBe(1);
    d.resolve();
    await tick();
    expect(startJob("today-find", work)).toBe(true);
    expect(getJob("today-find")?.runId).toBe(2);
  });

  it("counts drafts finished while away from Today and clears them when Today is shown", async () => {
    setTodayVisible(false);
    startJob("today-find", async ({ produced }) => {
      produced(2);
      produced(3);
      return { produced: 3 };
    });
    await tick();
    expect(todayBadge()).toEqual({ running: false, count: 3 });
    setTodayVisible(true);
    expect(todayBadge().count).toBe(0);
  });

  it("does not count drafts finished while Today is on screen, and shows a spinner while running", async () => {
    setTodayVisible(true);
    const d = deferred();
    startJob("today-regen", async () => { await d.promise; return { produced: 1 }; }, { target: "card-1" });
    expect(todayBadge().running).toBe(true);
    expect(getJobs().regenerating["card-1"]).toBe(true);
    d.resolve();
    await tick();
    expect(getJobs().regenerating["card-1"]).toBeUndefined();
    expect(todayBadge()).toEqual({ running: false, count: 0 });
  });

  it("keeps errors so they show when the user comes back, until dismissed", async () => {
    startJob("today-url", async () => { throw new Error("No xAI key"); });
    await tick();
    expect(getJob("today-url")?.error).toBe("No xAI key");
    clearJob("today-url", "error");
    expect(getJob("today-url")?.error).toBeNull();
  });

  it("reports Results work for the sidebar spinner", async () => {
    const d = deferred();
    startJob("measure-sync", async () => { await d.promise; return { notice: "synced" }; });
    expect(resultsRunning()).toBe(true);
    d.resolve();
    await tick();
    expect(resultsRunning()).toBe(false);
    expect(getJob<unknown>("measure-sync")?.notice).toBe("synced");
  });
});
