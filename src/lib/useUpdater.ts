import { useSyncExternalStore } from "react";
import { getUpdaterState, subscribeUpdater, type UpdaterState } from "./updater";

/** Subscribes a component to the shared updater state. */
export function useUpdaterState(): UpdaterState {
  return useSyncExternalStore(subscribeUpdater, getUpdaterState, getUpdaterState);
}
