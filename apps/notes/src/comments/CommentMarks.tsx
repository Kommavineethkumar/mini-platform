// Comments on the text (labs): the words they are about, softly marked, and the small button by the words that are chosen. A
// text box cannot mark its own words, so the marks lie on a copy of the text behind it (find/marks.ts). The box itself is never
// touched, so its caret and its Undo are what they always were; the copy follows a frame after each letter, and where the
// comments are is worked out at a pause in typing. Words with a suggested change are marked apart from those of comments, with a
// dashed line under them as well as another wash.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Portal, formatShortcut } from "@mini/kit";
import { BoxMarks, clearMarks, readPage, type Ink } from "../find/marks";
import { caretBox } from "../placeView";
import type { Mode, Ref } from "../ui/types";
import { onPage, type Place } from "./anchor";
import { COMMENT_KEY, type TextComments } from "./useTextComments";

const BOX: Ink = { all: "note-comment", here: "note-comment-here", layer: "comment-layer" }, PAGE: Ink = { all: "note-comment-page", here: "note-comment-page-here" };
const ASKED_BOX: Ink = { all: "note-suggest", here: "note-suggest-here", layer: "suggest-layer" }, ASKED_PAGE: Ink = { all: "note-suggest-page", here: "note-suggest-page-here" };
const EDGE = 4, SETTLE_MS = 200;
/** In a note longer than this the marks follow at a pause, not after each letter. */
const LONG = 100_000;

interface MarksProps { comments: TextComments; /** The note as it is typed, and as it was at the last pause. */ draft: string; text: string; mode: Mode; taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null> }

export const CommentMarks = (props: MarksProps) => <><Marks {...props} box={BOX} page={PAGE} asked={false} /><Marks {...props} box={ASKED_BOX} page={ASKED_PAGE} asked /></>;

function Marks({ comments: c, draft, text, mode, taRef, previewRef, box: BOX, page: PAGE, asked }: MarksProps & { box: Ink; page: Ink; /** The words with a suggested change, or those with a comment. */ asked: boolean }) {
  // Open threads, the one being read whatever it is, and the words being commented on.
  const spots: { place: Place; on: boolean }[] = c.here.flatMap(({ thread: t, at }) => (at && (t.suggest !== undefined) === asked && (!t.resolved || (c.shown && t.id === c.active)) ? [{ place: at, on: c.shown && !c.composeAt && t.id === c.active }] : []));
  if (c.shown && c.compose && c.compose.suggest === asked && c.composeAt) spots.push({ place: c.composeAt, on: true });
  const at = spots.findIndex((s) => s.on), any = spots.length > 0, key = spots.map((s) => `${s.place.from}-${s.place.to}${s.on ? "!" : ""}`).join();
  const box = useRef<BoxMarks | null>(null);
  useLayoutEffect(() => {
    const ta = mode === "preview" ? null : taRef.current;
    if (!ta || !any) return;
    const own = new BoxMarks(ta, BOX);
    box.current = own;
    return () => { own.leave(); box.current = null; };
  }, [mode, any]);
  useLayoutEffect(() => {
    const own = box.current;
    if (!own) return;
    own.set(text);
    own.draw(spots.map((s) => s.place), at);
    // More was typed since: the marks go along with their words.
    if (draft.length <= LONG && draft !== text) own.set(draft);
  }, [text, key, mode, any]);
  useEffect(() => {
    if (!any || draft.length > LONG || box.current?.text === draft) return;
    const t = requestAnimationFrame(() => { box.current?.set(draft); });
    return () => cancelAnimationFrame(t);
  }, [draft, any]);
  const page = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    page.current = null;
    const el = mode === "write" ? null : previewRef.current;
    if (!el || !any) return;
    const read = readPage(el), parts = spots.map((s) => onPage(read.text, text, s.place)), here = spots[at] ? parts[at] ?? [] : [];
    const first = here[0], all = parts.flatMap((p, i) => (i === at ? [] : p));
    // The one being read is drawn as one stretch, from its first line to its last.
    const last = here[here.length - 1], one = first && last && last.to > first.from ? { from: first.from, to: last.to } : null;
    read.draw(one ? [one, ...all] : all, one ? 0 : -1, PAGE);
    if (one) page.current = () => read.show(one);
    return () => clearMarks(PAGE);
  }, [text, key, mode, any]);
  // Asked for by a press in the panel or a key: the passage comes into view, and the caret stays where it was.
  useEffect(() => {
    if (!c.shown || !c.asked.times) return;
    const t = requestAnimationFrame(() => { const s = spots[at]; if (s) { box.current?.show(s.place); page.current?.(); } });
    return () => cancelAnimationFrame(t);
  }, [c.asked.times]);
  return null;
}

type Offer = { kind: "comment"; from: number; to: number } | { kind: "show"; id: string; from: number; to: number; many: number; asks: boolean };

/** "Comment" by the words that were chosen, and "Show comment" where marked words were pressed. Never while typing. */
export function CommentBubble({ comments: c, taRef, noteId, mode, inBar }: { comments: TextComments; /** The format bar by the chosen words has "Comment" in it. */ inBar?: boolean; taRef: Ref<HTMLTextAreaElement | null>; noteId: string; mode: Mode }) {
  const [offer, setOffer] = useState<Offer | null>(null), [place, setPlace] = useState<{ left: number; top: number } | null>(null), bar = useRef<HTMLDivElement>(null);
  const live = useRef(c); live.current = c;
  useEffect(() => {
    const ta = taRef.current;
    if (!ta || mode === "preview") return;
    let timer: ReturnType<typeof setTimeout> | undefined, down = false;
    const off = () => { clearTimeout(timer); setOffer(null); };
    const look = (pressed: boolean) => {
      const { selectionStart: from, selectionEnd: to } = ta, now = live.current;
      if (document.activeElement !== ta || down) return;
      if (from !== to) { setOffer(now.canWrite && ta.value.slice(from, to).trim() ? { kind: "comment", from, to } : null); return; }
      const on = pressed ? now.here.filter((h) => !h.thread.resolved && h.at && h.at.from <= from && h.at.to >= from) : [], first = on[0];
      if (!first?.at) { setOffer(null); return; }
      // With the panel open the comment is simply shown there; without it, it waits to be asked for.
      if (now.shown) { setOffer(null); if (!on.some((h) => h.thread.id === now.active)) now.show(first.thread.id); }
      else setOffer({ kind: "show", id: first.thread.id, from: first.at.from, to: first.at.to, many: on.length, asks: first.thread.suggest !== undefined });
    };
    const soon = () => { clearTimeout(timer); if (ta.selectionStart === ta.selectionEnd) setOffer((o) => (o?.kind === "comment" ? null : o)); else timer = setTimeout(() => look(false), SETTLE_MS); };
    const onDown = () => { down = true; off(); }, onUp = () => { if (!down) return; down = false; soon(); };
    const onClick = () => { if (ta.selectionStart === ta.selectionEnd) look(true); };
    const onSelection = () => { if (document.activeElement === ta) soon(); };
    const onBlur = (e: FocusEvent) => { if (!bar.current?.contains(e.relatedTarget as Node | null)) off(); };
    ta.addEventListener("input", off);
    ta.addEventListener("pointerdown", onDown);
    ta.addEventListener("click", onClick);
    ta.addEventListener("blur", onBlur);
    ta.addEventListener("select", onSelection);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    document.addEventListener("selectionchange", onSelection);
    return () => {
      off();
      ta.removeEventListener("input", off);
      ta.removeEventListener("pointerdown", onDown);
      ta.removeEventListener("click", onClick);
      ta.removeEventListener("blur", onBlur);
      ta.removeEventListener("select", onSelection);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, [noteId, mode]);
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta || !offer) { setPlace(null); return; }
    const put = () => {
      const el = bar.current;
      if (!el) return;
      const box = ta.getBoundingClientRect(), end = caretBox(ta, offer.to), h = el.offsetHeight, w = el.offsetWidth;
      // Under the end of the words; over their start where that is out of sight, and else at the foot of the text.
      let top = end.bottom + EDGE;
      if (top + h > box.bottom) { const over = caretBox(ta, offer.from).top - h - EDGE; top = over >= box.top ? over : box.bottom - h - EDGE; }
      setPlace({ left: Math.max(box.left + EDGE, Math.min(end.left, box.right - w - EDGE)), top: Math.max(box.top + EDGE, top) });
    };
    put();
    ta.addEventListener("scroll", put, { passive: true });
    window.addEventListener("resize", put);
    return () => { ta.removeEventListener("scroll", put); window.removeEventListener("resize", put); };
  }, [offer]);
  if (!offer || (inBar && offer.kind === "comment")) return null;
  return (
    <Portal>
      <div ref={bar} class="nc-bubble" role="toolbar" aria-label="Comments on the text" tabIndex={-1} style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? undefined : "hidden" }} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
        {offer.kind === "comment"
          ? <>
            <Button size="sm" kind="ghost" icon="chat" title={formatShortcut(COMMENT_KEY)} onClick={() => { setOffer(null); c.start(); }}>Comment</Button>
            <Button size="sm" kind="ghost" icon="edit" onClick={() => { setOffer(null); c.suggest(); }}>Suggest a change</Button>
          </>
          : <Button size="sm" kind="ghost" icon="chat" onClick={() => { setOffer(null); c.show(offer.id, "thread"); }}>{offer.many > 1 ? `Show ${offer.many} comments` : offer.asks ? "Show suggestion" : "Show comment"}</Button>}
      </div>
    </Portal>
  );
}
