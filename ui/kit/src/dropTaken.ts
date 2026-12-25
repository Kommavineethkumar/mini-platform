// A thing dragged on Linux lands where it is let go. When a held thing comes over something new, WebKitGTK asks the page once, with
// `dragenter`, and takes a "no" from a page that leaves it unanswered until the pointer moves again: let go before that, and the
// thing jumps back. Most of Mini answers `dragover` only, which is enough in every other engine. So here a `dragenter` that nobody
// answered is asked again as the `dragover` that would follow it, and the page's answer to that one counts.
//
// It starts by itself in every window that loads the kit: the shell and the app frames.
import { platformKind } from "./platform";

/** Asks what lies under the pointer whether it takes the held thing, in the words it listens for. */
function takes(e: DragEvent): boolean {
  const over = new DragEvent("dragover", {
    bubbles: true, cancelable: true, composed: true, view: e.view, dataTransfer: e.dataTransfer, buttons: e.buttons,
    clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY,
    altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
  });
  // The first element of the path is the one inside a component with a tree of its own.
  (e.composedPath()[0] ?? e.target)?.dispatchEvent(over);
  return over.defaultPrevented;
}

/** Linux only: `dragenter` is answered as `dragover` would be. It answers how to stop. */
export function watchDropTaken(on: Window = window): () => void {
  if (platformKind() !== "linux") return () => {};
  // Heard last, so an answer of the page's own comes first.
  const onEnter = (e: DragEvent) => { if (!e.defaultPrevented && takes(e)) e.preventDefault(); };
  on.addEventListener("dragenter", onEnter);
  return () => on.removeEventListener("dragenter", onEnter);
}

if (typeof window !== "undefined" && typeof DragEvent === "function") watchDropTaken();
