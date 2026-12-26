/** Keyboard shortcuts for Capital: Alt+1–5 switch sections, "?" opens the shortcuts sheet. */
export function isTyping(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  return !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

/** A field of words with nothing written in it, so there is no typing of its own to take back. */
export const isEmptyField = (target: EventTarget | null): boolean =>
  (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.value === "";

/** The section index (0-based) for Alt+1..9, or -1. Uses the physical key so Option on a Mac still works. */
export function sectionIndexFor(e: KeyboardEvent, count: number): number {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return -1;
  const m = /^Digit([1-9])$/.exec(e.code);
  if (!m) return -1;
  const i = Number(m[1]) - 1;
  return i < count ? i : -1;
}

/** Alt+R opens the week review, by the physical key so Option on a Mac works too. */
export const isReviewKey = (e: KeyboardEvent): boolean => e.code === "KeyR" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

/** Alt+M opens the month, in the same way. */
export const isMonthsKey = (e: KeyboardEvent): boolean => e.code === "KeyM" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
/** Alt+P opens the projects, likewise. */
export const isProjectsKey = (e: KeyboardEvent): boolean => e.code === "KeyP" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

/** Alt+W opens the hour being worked on, likewise. */
export const isWorkKey = (e: KeyboardEvent): boolean => e.code === "KeyW" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

/** Alt+B opens the week beside the backlog, likewise. */
export const isPlanWeekKey = (e: KeyboardEvent): boolean => e.code === "KeyB" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

export function isSheetKey(e: KeyboardEvent): boolean {
  return e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey;
}

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");

export const SHORTCUTS: ReadonlyArray<{ keys: string[]; label: string }> = [
  { keys: [mac ? "⌥" : "Alt", "1–5"], label: "Switch section" },
  { keys: ["/"], label: "Search Backlog or History" },
  { keys: [mac ? "⌘" : "Ctrl", "Shift", "K"], label: "Plan an hour" },
  { keys: [mac ? "⌥" : "Alt", "B"], label: "Plan the week from the backlog" },
  { keys: ["U"], label: "Usual days, on Today" },
  { keys: [mac ? "⌥" : "Alt", "R"], label: "Review a week" },
  { keys: [mac ? "⌥" : "Alt", "M"], label: "Months and year" },
  { keys: [mac ? "⌥" : "Alt", "P"], label: "Projects" },
  { keys: [mac ? "⌥" : "Alt", "W"], label: "The hour you are working on" },
  { keys: ["P", "F", "+"], label: "Pause, finish or add 5 minutes, while you work" },
  { keys: ["S", "N", "T"], label: "A step, your notes or a thought for later, while you work" },
  { keys: ["←", "→"], label: "Earlier or later week, in the week view and a review" },
  { keys: [mac ? "⌘" : "Ctrl", "Z"], label: "Undo the last change" },
  { keys: ["?"], label: "Show these shortcuts" },
  { keys: ["Esc"], label: "Close this sheet" },
];
