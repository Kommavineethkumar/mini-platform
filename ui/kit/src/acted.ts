// Did the person just do something here? Rows that slide are a help right after a press ("it went there") and a
// nuisance when a list changes by itself (a sync, an agent, another window) or while someone types in a search
// (docs/design/design-system/motion.md, section 1). This keeps the time of the last press in this document, so list
// motion can tell the two apart. Typing is not an act: a key in a text box clears the mark, except Enter, which sends.

/** How long after a press a change on screen still counts as its answer: a local save and its re-read fit well inside. */
export const ACTED_MS = 1500;

let at = Number.NEGATIVE_INFINITY;
const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

/** Note that the person acted now, for a press this document does not see itself (a button the shell draws). */
export function markActed(): void { at = now(); }

/** True when the person pressed something in this document within the last `ms`. */
export function personActed(ms: number = ACTED_MS): boolean { return now() - at <= ms; }

const editable = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  if (!el || typeof el.matches !== "function") return false;
  return el.isContentEditable || el.matches("textarea, select, input:not([type=button], [type=checkbox], [type=radio], [type=submit], [type=reset], [type=range], [type=color], [type=file])");
};

function init(): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  try {
    const opts = { capture: true, passive: true } as const;
    document.addEventListener("click", (e) => { if (!editable(e.target)) markActed(); }, opts);
    // The middle button closes a tab and opens a link beside this one. The right one only asks for a menu, whose rows are clicked.
    document.addEventListener("auxclick", (e) => { if (e.button === 1 && !editable(e.target)) markActed(); }, opts);
    document.addEventListener("drop", markActed, opts);
    // A choice made in a native list opens outside the page, so only its result is heard here.
    document.addEventListener("change", (e) => { if ((e.target as HTMLElement | null)?.tagName === "SELECT") markActed(); }, opts);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && editable(e.target)) at = Number.NEGATIVE_INFINITY;
      else markActed();
    }, opts);
    // A command from the shell is a press on something the shell draws for this app: its title band, a menu, a toast.
    window.addEventListener("message", (e: MessageEvent) => {
      if (window.parent !== window && e.source === window.parent && (e.data as { type?: unknown } | null)?.type === "command") markActed();
    });
  } catch { /* a stubbed document */ }
}
init();
