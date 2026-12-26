// The Markdown preview as a page to use: a task's box ticks it in the text, and a link opens the file or goes to the heading it names.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { tickLine } from "./beside/model";
import { loadedEditorCore } from "./editorCoreLazy";
import { headingAt, resolveLink } from "./previewLinks";

/** The texts as ticks on a page left them, the last one at the end: what Undo there may take back without touching anything that was typed. */
let ticked: Text[] = [];

/** Tick or clear the task on `line`, as one step to undo. `was`: that line as the page shows it; when the text has moved on since, nothing is done. */
export function tickIn(v: EditorView | null, line: number, was: string | undefined, checked: boolean): boolean {
  const core = loadedEditorCore(), now = v && line <= v.state.doc.lines ? v.state.doc.line(line) : undefined;
  const next = now && now.text === was ? tickLine(now.text, checked) : null;
  if (!v || !core || !now || next === null) return false;
  if (!ticked.at(-1)?.eq(v.state.doc)) ticked = [];
  core.replaceDocOnce(v, v.state.sliceDoc(0, now.from) + next + v.state.sliceDoc(now.to));
  ticked.push(v.state.doc);
  return true;
}
/** Take back the last tick made on a page. False when the last thing done to the text was something else. */
export function untick(v: EditorView | null): boolean {
  const last = ticked.at(-1);
  if (!v || !last?.eq(v.state.doc) || !loadedEditorCore()?.undo(v)) return false;
  ticked.pop();
  return true;
}

/** `open`: the file in front, with its page drawn (`text`); `openFile` says itself why a file did not open. */
export function usePreviewLinks({ path, text, root, openFile, view, redraw }: { path: string; text: string; root: { current: HTMLElement | null }; openFile: (path: string) => Promise<string>; view: { current: EditorView | null }; /** The text changed under the page. */ redraw: () => void }) {
  const wanted = useRef<{ path: string; heading: string } | null>(null);
  const go = () => {
    const at = wanted.current, md = root.current?.querySelector<HTMLElement>(".ed-pane .md"), pane = md?.closest<HTMLElement>(".pane-body");
    if (!at || at.path !== path || !md || !pane) return;
    wanted.current = null;
    if (!at.heading) { pane.scrollTop = 0; return; } // the pane is the one the last file was read in
    const all = [...md.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")], to = all[headingAt(all.map((h) => h.textContent ?? ""), at.heading)];
    if (!to) { mini.ui.toast("That heading is not in this file."); return; }
    // The pane alone: scrollIntoView would move the whole app inside its frame too.
    pane.scrollTop += to.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12;
    to.tabIndex = -1;
    to.focus({ preventScroll: true });
  };
  // Another file's heading, or its top, waits until its page is drawn.
  useEffect(() => { if (wanted.current && text) { const id = requestAnimationFrame(go); return () => cancelAnimationFrame(id); } }, [path, text]);

  // Undo on a page takes back a tick made there, as it would in the text.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      const at = e.target instanceof HTMLElement ? e.target : null;
      if (!root.current?.querySelector(".ed-pane .md[data-preview]") && !at?.closest(".beside-page") || at?.matches("textarea, input:not([type=checkbox]), [contenteditable=true]")) return;
      if (untick(view.current)) { e.preventDefault(); redraw(); }
    };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); };
  }, []);

  return (href: string) => {
    const to = resolveLink(path, href);
    if (!to) { mini.ui.toast("That link goes outside the workspace folder."); return; }
    wanted.current = { path: to.path || path, heading: to.heading };
    if (to.path) void openFile(to.path).catch(() => { wanted.current = null; });
    else go();
  };
}
