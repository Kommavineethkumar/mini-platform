type KeyLike = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;
/** ⇧⌘M (Ctrl+Shift+M elsewhere) mutes. The shell handles the same keys when it has the keyboard. */
export const isMuteKey = (e: KeyLike) => (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m";
/** ⌘. (Ctrl+.) ends the session. */
export const isEndKey = (e: KeyLike) => (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === ".";
/** The Voice keys as a person reads them (tooltips, hints) and as `aria-keyshortcuts` names them. */
export const keyLabels = (mac: boolean) => ({
  mute: mac ? "⇧⌘M" : "Ctrl+Shift+M",
  end: mac ? "⌘." : "Ctrl+.",
  muteAria: mac ? "Meta+Shift+M" : "Control+Shift+M",
});
