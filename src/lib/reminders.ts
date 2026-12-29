import { useSyncExternalStore } from "react";
import { clock, dueDrafts, endedAuditions, reminderKey } from "./rhythmView";
import { ROWS_CHANGED_EVENT, listRows, notify } from "./storage";
import type { Draft, PublishedPost } from "./types";

/**
 * Slot and audition reminders for the whole app, so they arrive on every tab while Notegami is open.
 * What was sent or dismissed is remembered across restarts, so each slot notifies once.
 */

const TICK_MS = 15_000;
const KEY_SENT = "perch:slot-notified";
const KEY_DISMISSED = "perch:slot-dismissed";
const KEY_AUDITION = "perch:audition-notified";
const KEEP = 300;

function load<T>(key: string): T[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function remember<T>(key: string, items: T[]) {
  if (items.length) localStorage.setItem(key, JSON.stringify([...load<T>(key), ...items].slice(-KEEP)));
}

let due: Draft[] = [];
const listeners = new Set<() => void>();

function setDue(next: Draft[]) {
  if (JSON.stringify(next) === JSON.stringify(due)) return;
  due = next;
  listeners.forEach((l) => l());
}

/** Drafts whose slot has come and that were not published, moved or dismissed. */
export function useDueDrafts(): Draft[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => due,
  );
}

export function dismissDue(d: Draft) {
  remember(KEY_DISMISSED, [reminderKey(d)]);
  setDue(due.filter((x) => reminderKey(x) !== reminderKey(d)));
}

export async function checkReminders(now: number = Date.now()): Promise<void> {
  const [drafts, posts] = await Promise.all([listRows<Draft>("drafts"), listRows<PublishedPost>("published_posts")]);
  const ready = dueDrafts(drafts, now);
  const dismissed = new Set(load<string>(KEY_DISMISSED));
  setDue(ready.filter((d) => !dismissed.has(reminderKey(d))));

  // Remember before sending: a failing notification must not repeat every 15 seconds.
  const sent = new Set(load<string>(KEY_SENT));
  const fresh = ready.filter((d) => !sent.has(reminderKey(d)));
  remember(KEY_SENT, fresh.map(reminderKey));
  const told = new Set(load<number>(KEY_AUDITION));
  const ended = endedAuditions(posts, now).filter((p) => !told.has(p.id));
  remember(KEY_AUDITION, ended.map((p) => p.id));

  for (const d of fresh) {
    const text = d.body.replace(/\s+/g, " ").trim();
    await notify("Time to post: your " + clock(new Date(d.planned_at as string).getTime()) + " slot", (text.length > 110 ? text.slice(0, 109) + "…" : text) + "\nOpen Notegami to copy it into X.").catch(() => undefined);
  }
  for (let i = 0; i < ended.length; i++) {
    await notify("Audition window closed", "The 2-hour audition window for your post has ended. Check replies and keep engaging.").catch(() => undefined);
  }
}

export function startReminders(): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void checkReminders()
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  };
  tick();
  const timer = setInterval(tick, TICK_MS);
  window.addEventListener(ROWS_CHANGED_EVENT, tick);
  return () => {
    clearInterval(timer);
    window.removeEventListener(ROWS_CHANGED_EVENT, tick);
  };
}
