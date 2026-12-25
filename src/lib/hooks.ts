import { useCallback, useEffect, useState } from "react";
import { deleteRow, listRows, upsertRow } from "./storage";
import type { TableName } from "./types";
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
