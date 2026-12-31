// Single-key shortcuts for the Schedule header. They only fire when the person is not typing, no dialog or menu is
// open, and no modifier is held, so they never steal a letter from a field or a shortcut from Mini itself. Undo is the one
// with a modifier (Mod+Z), and a field keeps that one for its own text.
export type Shortcut = "search" | "today" | "date" | "previous" | "next" | "undo" | "new" | "print" | "taller" | "shorter" | "week" | "day" | "month" | "year" | "agenda";

/** The letters: N for a new event, P to print, + and - for how tall an hour is, and one for each view. */
const LETTERS: Partial<Record<string, Shortcut>> = { t: "today", g: "date", n: "new", p: "print", "+": "taller", "=": "taller", "-": "shorter", w: "week", d: "day", m: "month", y: "year", a: "agenda" };

type KeyLike = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "defaultPrevented" | "isComposing"> & { target: EventTarget | null };

/** A tick box or a choice takes no words, so the keys work from there too. */
const typing = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return !!el.closest('input:not([type="checkbox"], [type="radio"]), textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]');
};

/** A tick box is no text field: it has no undo of its own to leave Mod+Z to. "Fit my tasks" puts the keyboard on one once its blocks are added. */
const ticking = (target: EventTarget | null): boolean => {
  const el = target as HTMLInputElement | null;
  return (el?.type === "checkbox" || el?.type === "radio") && !el.closest('[role="dialog"], [role="menu"], [role="listbox"]');
};

// Arrows belong to whatever has focus (a view switch, a button row, an event card), so they only move the schedule
// when focus rests on the page itself.
const resting = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return true;
  return !el.closest('button, a[href], input, [role="tablist"], [role="grid"], [role="toolbar"], [tabindex]');
};

export function shortcutFor(e: KeyLike): Shortcut | null {
  if (e.defaultPrevented || e.isComposing || e.altKey || (typing(e.target) && !((e.ctrlKey || e.metaKey) && ticking(e.target)))) return null;
  if (e.ctrlKey || e.metaKey) return e.ctrlKey !== e.metaKey && !e.shiftKey && e.key.toLowerCase() === "z" ? "undo" : null;
  if (e.key === "/") return "search";
  const letter = LETTERS[e.key.toLowerCase()];
  if (letter) return letter;
  if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && resting(e.target)) return e.key === "ArrowLeft" ? "previous" : "next";
  return null;
}
