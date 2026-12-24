// Where the sheet hangs in the window, and the drop that opens it: a file from the computer let go on an empty pane, where
// no app is open and nothing else takes it. An app's frame, a page of Mini's own and every drop box keep their own drops.
import { useEffect } from "preact/hooks";
import { signal } from "@preact/signals";
import { lazyComponent } from "../lazy";
import { bringInOpen, openBringIn, readDropped } from "./store";
import "./drop.css";

const Sheet = lazyComponent(() => import("./BringIn").then((m) => m.BringInSheet));

/** The empty pane a file is held over now. */
const held = signal<Element | null>(null);
const EMPTY = ".home-slot, .first-run";
/** Things on an empty pane that take text or a file themselves. */
const TAKES = "input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog]";

/** The empty pane this drag is over, when it carries files and nothing has taken it. */
export function emptyPaneOf(e: DragEvent): Element | null {
  if (e.defaultPrevented || !Array.from(e.dataTransfer?.types ?? []).includes("Files")) return null;
  const at = e.target instanceof Element ? e.target : null;
  if (!at || at.closest(TAKES) || document.querySelector("[aria-modal=true]")) return null;
  return at.closest(EMPTY);
}

export function BringInMount() {
  useEffect(() => {
    const over = (e: DragEvent) => {
      const pane = emptyPaneOf(e);
      if (pane !== held.peek()) held.value = pane;
      if (!pane) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) held.value = null; };
    const end = () => { held.value = null; };
    const drop = (e: DragEvent) => {
      const pane = emptyPaneOf(e);
      held.value = null;
      if (!pane) return;
      e.preventDefault();
      openBringIn(readDropped(e.dataTransfer));
    };
    // On the document, so a part of the page that takes the drag itself has said so by the time it gets here.
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("dragend", end);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("dragend", end);
      document.removeEventListener("drop", drop);
    };
  }, []);
  const box = held.value?.getBoundingClientRect();
  return <>
    {box && <div class="bi-over" aria-hidden="true" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}><span>Let go to bring it in</span></div>}
    {bringInOpen.value && <Sheet />}
  </>;
}
