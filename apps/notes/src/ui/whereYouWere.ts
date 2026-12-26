// Where the person was in each note, for as long as Notes is open: the line at the top and the caret. Going back to a note lands
// there and not at its first line, so a long note can be left for another (a link, a number to look up) and gone on with. Kept
// outside the view, which is taken down whenever a narrow pane shows the list; never stored.
import { useLayoutEffect, useRef } from "preact/hooks";
import { scrollToTopLine, topLine, type TopLine } from "../placeView";
import type { Ref } from "./types";

/** How far down a pane was, with the size it had: in a pane of the same size that is the place to the pixel, else its line is found. */
interface Pane { top: number; high: number; wide: number }
interface Where { top: TopLine; caret: number; text?: Pane | undefined; page?: Pane | undefined }
const paneOf = (el: HTMLElement | null): Pane | undefined => (el?.isConnected ? { top: el.scrollTop, high: el.scrollHeight, wide: el.clientWidth } : undefined);
function goTo(where: Where, ta: HTMLTextAreaElement | null, preview: HTMLElement | null): void {
  scrollToTopLine(where.top, ta, preview);
  for (const [el, was] of [[ta, where.text], [preview, where.page]] as const) if (el && was && el.scrollHeight === was.high && el.clientWidth === was.wide) el.scrollTop = was.top;
}
/** The notes left last are the ones gone back to. */
const MOST = 60;
const left = new Map<string, Where>();
export const forgetPlaces = () => left.clear();

const isNote = (key: string) => key.startsWith("note:");

/**
 * `key` says what the editor shows ("note:<id>", "new", "trash:<id>", "none"). `same`: a new note got its id, so nothing was gone from
 * or to. `elsewhere`: the note is opened for a place in it (a search's words, a teammate's link), which is found by itself. `drawn`:
 * the preview shows this note's text already; in Split it follows a moment later.
 */
export function useWhereYouWere({ key, elsewhere, drawn, taRef, previewRef }: {
  key: string; elsewhere: boolean; drawn: boolean; taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
}): void {
  const at = useRef({ key, times: 0 });
  const keep = (was: string) => {
    if (!isNote(was)) return;
    const ta = taRef.current, top = topLine(ta, previewRef.current);
    left.delete(was);
    left.set(was, { top, caret: ta?.selectionEnd ?? 0, text: paneOf(ta), page: paneOf(previewRef.current) });
    if (left.size > MOST) left.delete(left.keys().next().value as string);
  };
  // Read here, while the note being left is still the one drawn.
  if (at.current.key !== key) {
    const was = at.current.key;
    keep(was);
    at.current = { key, times: at.current.times + (was === "new" && isNote(key) ? 0 : 1) };
  }
  const waits = useRef<Where | null>(null);
  const { times } = at.current;
  useLayoutEffect(() => {
    const ta = taRef.current, preview = previewRef.current, to = elsewhere ? undefined : left.get(key);
    waits.current = null;
    if (!to) {
      if (ta) ta.scrollTop = 0;
      if (preview) preview.scrollTop = 0;
      return;
    }
    // The caret alone: words chosen back then, chosen again out of sight, would go with the first letter typed.
    ta?.setSelectionRange(to.caret, to.caret);
    goTo(to, ta, drawn ? preview : null);
    if (!drawn) { if (preview) preview.scrollTop = 0; waits.current = to; }
  }, [times]);
  useLayoutEffect(() => {
    if (!drawn || waits.current === null) return;
    goTo(waits.current, null, previewRef.current);
    waits.current = null;
  }, [drawn]);
  const last = useRef(keep);
  last.current = keep;
  useLayoutEffect(() => () => last.current(at.current.key), []);
}
