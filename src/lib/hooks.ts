import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getJobs, subscribeJobs, type JobsState } from "./jobs";
import { getDefaultRulesState } from "./storage";
import { DEFAULT_RULES_ON, type DefaultRulesState } from "./defaultRules";
import { IDEAS_CHANGED_EVENT, MEMORY_CHANGED_EVENT, RHYTHM_CHANGED_EVENT, TODAY_CHANGED_EVENT, listTodayFeed, ROWS_CHANGED_EVENT, X_PUBLISH_CHANGED_EVENT, deleteRow, getStreakPauses, listIdeas, listLearningRules, listPostLearnings, listPostingSlots, listReplyRadar, listRows, upsertRow, xPublishStatus, type XPublishStatus } from "./storage";
import type { Idea, TableName } from "./types";
import { subscribeDbChanges } from "./dbReload";

export function useRows<T extends { id: number }>(table: TableName) {
  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setRows(await listRows<T>(table));
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [table]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Live reload when perch.db is changed by another process (perch-cli agent bridge).
  // Only the row lists are refreshed, so unsaved composer text and focus are kept.
  useEffect(() => subscribeDbChanges(() => void reload()), [reload]);

  useEffect(() => {
    const onChange = () => void reload();
    window.addEventListener(ROWS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(ROWS_CHANGED_EVENT, onChange);
  }, [reload]);

  const save = useCallback(
    async (row: Partial<T> & Record<string, unknown>) => {
      const saved = await upsertRow<T>(table, row);
      await reload();
      return saved;
    },
    [table, reload],
  );

  const remove = useCallback(
    async (id: number) => {
      await deleteRow(table, id);
      await reload();
    },
    [table, reload],
  );

  return { rows, loading, error, reload, save, remove };
}

/** Live Idea Bank rows. Writes go through the functions in storage.ts, which trigger a refresh here. */
export function useIdeas() {
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setIdeas(await listIdeas());
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    const onChange = () => void reload();
    window.addEventListener(IDEAS_CHANGED_EVENT, onChange);
    const off = subscribeDbChanges(onChange);
    return () => {
      window.removeEventListener(IDEAS_CHANGED_EVENT, onChange);
      off();
    };
  }, [reload]);

  return { ideas, loading, error, reload };
}

/** Live list that reloads after changes in this window and after perch-cli writes. */
function useLiveList<T>(load: () => Promise<T[]>, event: string) {
  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const reload = async () => {
      try {
        const next = await load();
        if (!live) return;
        setRows(next);
        setError(null);
      } catch (e) {
        if (live) setError(String(e));
      } finally {
        if (live) setLoading(false);
      }
    };
    const onChange = () => void reload();
    onChange();
    window.addEventListener(event, onChange);
    const off = subscribeDbChanges(onChange);
    return () => {
      live = false;
      window.removeEventListener(event, onChange);
      off();
    };
  }, [load, event]);
  return { rows, loading, error };
}

export const usePostingSlots = () => useLiveList(listPostingSlots, RHYTHM_CHANGED_EVENT);
export const useReplyRadar = () => useLiveList(listReplyRadar, RHYTHM_CHANGED_EVENT);
export const useStreakPauses = () => useLiveList(getStreakPauses, RHYTHM_CHANGED_EVENT);
export const useLearningRules = () => useLiveList(listLearningRules, MEMORY_CHANGED_EVENT);

/** The built-in default rule set's switches. Starts as "on", which is also the stored default. */
export function useDefaultRules(): DefaultRulesState {
  const [state, setState] = useState<DefaultRulesState>(DEFAULT_RULES_ON);
  useEffect(() => {
    let live = true;
    const reload = () => void getDefaultRulesState().then((s) => { if (live) setState(s); }, () => undefined);
    reload();
    window.addEventListener(MEMORY_CHANGED_EVENT, reload);
    const off = subscribeDbChanges(reload);
    return () => {
      live = false;
      window.removeEventListener(MEMORY_CHANGED_EVENT, reload);
      off();
    };
  }, []);
  return state;
}
export const usePostLearnings = () => useLiveList(listPostLearnings, MEMORY_CHANGED_EVENT);
export const useTodayFeed = () => useLiveList(listTodayFeed, TODAY_CHANGED_EVENT);

const X_PUBLISH_OFF: XPublishStatus = { enabled: false, auth: null, saved: [] };

/** Direct publishing to X. `ready` only when it is switched on and credentials are saved. */
export function useXPublish() {
  const [status, setStatus] = useState<XPublishStatus>(X_PUBLISH_OFF);
  useEffect(() => {
    let live = true;
    const reload = () => {
      xPublishStatus()
        .catch(() => X_PUBLISH_OFF)
        .then((s) => live && setStatus(s));
    };
    reload();
    window.addEventListener(X_PUBLISH_CHANGED_EVENT, reload);
    return () => {
      live = false;
      window.removeEventListener(X_PUBLISH_CHANGED_EVENT, reload);
    };
  }, []);
  return { ...status, ready: status.enabled && status.auth !== null };
}

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function useLocalSetting<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem("perch:setting:" + key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (v: T) => {
      setValue(v);
      localStorage.setItem("perch:setting:" + key, JSON.stringify(v));
    },
    [key],
  );
  return [value, set];
}

/** App-level background jobs (Find new posts, Draft from URL, Regenerate, profile scan, Measure sync). */
export function useJobs(): JobsState {
  return useSyncExternalStore(subscribeJobs, getJobs, getJobs);
}
