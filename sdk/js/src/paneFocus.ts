// A press in an app's pane brings that pane in front.
//
// The shell sees the keyboard leave its own page for a frame, but not a press that takes it from one app's frame straight to
// another's: no event reaches the page around them. The first app then stayed "in front", so the buttons in the bar, search,
// Close view and the menu over selected text all went to an app the person had left. So a frame says when it is pressed.

/** Tell the shell of the person's own press in `doc` (never one a script made). Returns a function that stops. */
export function installPaneFocus(post: () => void, doc: Document): () => void {
  const down = (e: Event) => { if (e.isTrusted) post(); };
  doc.addEventListener("pointerdown", down, true);
  return () => doc.removeEventListener("pointerdown", down, true);
}
