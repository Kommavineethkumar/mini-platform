import { signal } from "@preact/signals";
import type { BrowserTabDrag } from "@mini/types";
import { occlude } from "./occlusion";

export const tabDrag = signal<BrowserTabDrag | null>(null);
let onEnd: (() => void) | undefined;
let release: (() => void) | undefined;
let unlisten: (() => void) | undefined;
/** One native-page hold, released on every exit path, including an interrupted iframe drag. */
export function setTabDrag(tab: BrowserTabDrag | null, ended?: () => void) {
  tabDrag.value = tab;
  if (!tab) {
    release?.(); release = undefined;
    unlisten?.(); unlisten = undefined;
    const done = onEnd; onEnd = undefined; done?.();
    return;
  }
  onEnd = ended;
  release ??= occlude("browser-tab-drag");
  if (unlisten || typeof window === "undefined") return;
  const clear = () => setTabDrag(null);
  const drop = () => queueMicrotask(clear);
  const key = (e: KeyboardEvent) => { if (e.key === "Escape") clear(); };
  window.addEventListener("blur", clear);
  window.addEventListener("dragend", drop);
  window.addEventListener("drop", drop);
  window.addEventListener("keydown", key, true);
  unlisten = () => {
    window.removeEventListener("blur", clear);
    window.removeEventListener("dragend", drop);
    window.removeEventListener("drop", drop);
    window.removeEventListener("keydown", key, true);
  };
}
