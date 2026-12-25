/** Emitted by the Rust core when the system-wide shortcut is pressed. */
export const QUICK_CAPTURE_EVENT = "perch://open-quick-capture";

/** Option+Shift+P or Command+Shift+P. Uses the physical key, because Option+Shift+P types "∏" on a Mac. */
export function isQuickCaptureKey(e: Pick<KeyboardEvent, "code" | "altKey" | "shiftKey" | "metaKey" | "ctrlKey">): boolean {
  return e.code === "KeyP" && e.shiftKey && e.altKey !== (e.metaKey || e.ctrlKey);
}
