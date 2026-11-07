type KeyLike = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;
/** ⇧⌘M (Ctrl+Shift+M elsewhere) mutes. The shell handles the same keys when it has the keyboard. */
export const isMuteKey = (e: KeyLike) => (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m";
/** ⌘. (Ctrl+.) ends the session. */
export const isEndKey = (e: KeyLike) => (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === ".";
