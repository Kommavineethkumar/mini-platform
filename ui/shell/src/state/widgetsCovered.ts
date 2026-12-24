// "Hide what widgets say": every widget the shell draws shows its name and icon only, until the person says "Show what widgets say". For
// sharing a screen, or someone at the desk. Unlike Presenting (state/audience.ts), which follows what each app calls private, this covers
// all of them and nothing else in the window. Pressing one shows just that one, until another is pressed or they are covered again.
//
// What is covered never reaches the page: state/widgetAudience.ts answers "hidden" for it, so there is no text, label, tooltip or button.
// Kept on this device. The one shown for now is not kept: after a reload all are covered.
import { effect, signal } from "@preact/signals";

export const COVERED_KEY = "mini.widgetsCovered.v1";
const stored = (): boolean => { try { return localStorage.getItem(COVERED_KEY) === "1"; } catch { return false; } };

export const widgetsCovered = signal(stored());
/** The instance key (`instanceKey`) of the one the person pressed. */
const shownForNow = signal<string | null>(null);

/** Whether this widget is covered now. With no key, it is whenever the others are: a reader that does not say which one gets nothing. */
export const isCovered = (key?: string): boolean => widgetsCovered.value && (key === undefined || shownForNow.value !== key);
export const anyShownForNow = (): boolean => widgetsCovered.value && shownForNow.value !== null;

export function coverWidgets(on: boolean): void {
  shownForNow.value = null;
  widgetsCovered.value = on;
  try { if (on) localStorage.setItem(COVERED_KEY, "1"); else localStorage.removeItem(COVERED_KEY); } catch { /* it holds for this window */ }
}
export function showForNow(key: string): void { if (widgetsCovered.peek()) shownForNow.value = key; }
/** Its card was closed or folded: covered again, unless another one has been pressed since. */
export function coverAgain(key: string): void { if (shownForNow.peek() === key) shownForNow.value = null; }

// Another window of Mini on this device covers or shows them here too.
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === COVERED_KEY || e.key === null) widgetsCovered.value = stored(); });
effect(() => { if (!widgetsCovered.value) shownForNow.value = null; });
