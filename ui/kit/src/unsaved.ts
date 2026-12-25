// What was typed in a form and is nowhere else yet. The app tells the shell while there is any (`unsaved`, CONTRACT § 5): quitting
// Mini or closing its window then asks first, and the app's page is not dropped to save memory while it is out of sight. Every kit
// dialog with `typed` says so by itself (components.tsx `useLeave`); a form that is a whole page calls `useUnsaved`.
import { useEffect } from "preact/hooks";

let held = 0;
const tell = (on: boolean): void => {
  // In the shell's own window there is nobody to tell.
  try { if (window.parent !== window) window.parent.postMessage({ mini: 1, type: "unsaved", on }, "*"); } catch { /* the shell is gone */ }
};
const hold = (): (() => void) => {
  if (!held++) tell(true);
  return () => { if (!--held) tell(false); };
};

/** While `on`, this page holds something typed that is not saved. Several forms at once count as one. */
export function useUnsaved(on: boolean): void {
  useEffect(() => (on ? hold() : undefined), [on]);
}
