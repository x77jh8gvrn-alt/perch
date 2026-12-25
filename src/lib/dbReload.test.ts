import { afterEach, describe, expect, it, vi } from "vitest";
import { DB_CHANGED_EVENT, subscribeDbChanges, type Unlisten } from "./dbReload";

afterEach(() => {
  vi.useRealTimers();
});

function fakeDeps(native: boolean) {
  let handler: (() => void) | null = null;
  const unlisten = vi.fn();
  const listen = vi.fn(async (event: string, h: () => void): Promise<Unlisten> => {
    expect(event).toBe(DB_CHANGED_EVENT);
    handler = h;
    return unlisten;
  });
  return { deps: { isTauri: () => native, listen }, fire: () => handler?.(), listen, unlisten };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("subscribeDbChanges", () => {
  it("does nothing in browser preview mode", async () => {
    const f = fakeDeps(false);
    const cb = vi.fn();
    const stop = subscribeDbChanges(cb, 10, f.deps);
    await tick();
    expect(f.listen).not.toHaveBeenCalled();
    stop();
  });

  it("reloads once for a burst of db-changed events (debounced)", async () => {
    vi.useFakeTimers();
    const f = fakeDeps(true);
    const cb = vi.fn();
    subscribeDbChanges(cb, 250, f.deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.listen).toHaveBeenCalledTimes(1);
    f.fire();
    f.fire();
    f.fire();
    await vi.advanceTimersByTimeAsync(200);
    expect(cb).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(cb).toHaveBeenCalledTimes(1);
    f.fire();
    await vi.advanceTimersByTimeAsync(300);
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("stops listening and cancels pending reloads on unsubscribe", async () => {
    vi.useFakeTimers();
    const f = fakeDeps(true);
    const cb = vi.fn();
    const stop = subscribeDbChanges(cb, 250, f.deps);
    await vi.advanceTimersByTimeAsync(0);
    f.fire();
    stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(cb).not.toHaveBeenCalled();
    expect(f.unlisten).toHaveBeenCalledTimes(1);
    f.fire();
    await vi.advanceTimersByTimeAsync(500);
    expect(cb).not.toHaveBeenCalled();
  });

  it("unlistens if unsubscribed before the listener is registered", async () => {
    const f = fakeDeps(true);
    const stop = subscribeDbChanges(vi.fn(), 10, f.deps);
    stop();
    await tick();
    expect(f.unlisten).toHaveBeenCalledTimes(1);
  });
});
