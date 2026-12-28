// Pictures, links and files on the board (Labs; media.ts): the paste and the drop that bring them. A paste anywhere in the
// session, or a drop of files on a lane, makes one card for each thing (at most eight at once), in the lane it landed on,
// else in the lane being written in, else in the first lane. Plain text is left alone, and so is a link pasted into a
// field the person is typing in: only pictures and files are taken from a paste there. A card dragged between lanes
// carries no files, so it never reaches this code; moving cards stays the board's.
import { useEffect, useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { carriesSignIn } from "@mini/types/pageAddress";
import { carriesFiles, MAX_AT_ONCE, mediaOf, readTransfer, SHARED_NOTE, type CardMedia, type Incoming } from "./media";
import { onDevice } from "./kept";

export interface MediaDropOptions {
  /** The Labs switch is on and the person may write on the board. */
  on: boolean;
  /** The element that holds the lanes; each lane is a `section.lane` with `data-lane`. */
  lanes: RefObject<HTMLElement>;
  /** The board's lanes in order: the first takes what lands nowhere else. */
  laneIds: readonly string[];
  /** Add one card. */
  add: (lane: string, text: string, media: CardMedia) => void;
  /** Say one calm line (the first time each kind is shared on this device, and when some things were left out). */
  say: (text: string) => void;
}

const NOTE_KEY = "creative.media.noted.";

/** Whether the one-time line for this kind was already said on this device; marks it said. */
export function noteOnce(kind: CardMedia["k"], store: Pick<Storage, "getItem" | "setItem"> | null = onDevice): boolean {
  try {
    if (!store || store.getItem(NOTE_KEY + kind) === "1") return false;
    store.setItem(NOTE_KEY + kind, "1");
    return true;
  } catch { return false; }
}

/** Whether `el` is somewhere a person types: a field, a text area or an editable element. */
export function typingIn(el: EventTarget | null): boolean {
  if (!(el instanceof Element)) return false;
  return !!el.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])");
}

/** The lane an element is in, when it is one of the board's lanes. */
export function laneAt(el: EventTarget | null, laneIds: readonly string[]): string | null {
  if (!(el instanceof Element)) return null;
  const id = el.closest<HTMLElement>("section.lane[data-lane]")?.dataset.lane;
  return id && laneIds.includes(id) ? id : null;
}

/** Said in place of a card for a link that may let whoever has it in: a card is for everyone in the session. */
export const CODE_LINK = "This link may hold a sign-in code, and everyone in the session would see it, so it was not added.";

/** Make the cards, one after another, in the order they came. */
export async function makeCards(things: readonly Incoming[], lane: string, add: MediaDropOptions["add"], say: MediaDropOptions["say"], tooMany = false): Promise<void> {
  const kinds = new Set<CardMedia["k"]>();
  let coded = false;
  for (const m of things) {
    if (m.kind === "link" && carriesSignIn(m.url)) { coded = true; continue; }
    const made = await mediaOf(m);
    if (!made) continue;
    add(lane, made.text, made.media);
    kinds.add(made.media.k);
  }
  const notes = [...kinds].filter((k) => noteOnce(k)).map((k) => SHARED_NOTE[k]);
  if (coded) notes.push(CODE_LINK);
  if (tooMany) notes.push(`Only the first ${MAX_AT_ONCE} were added.`);
  if (notes.length) say(notes.join(" "));
}

export function useMediaDrop(opts: MediaDropOptions): void {
  const now = useRef(opts);
  now.current = opts;
  const { on } = opts;

  useEffect(() => {
    if (!on) return;
    const onPaste = (e: ClipboardEvent) => {
      const o = now.current;
      if (!o.on || e.defaultPrevented || !e.clipboardData || o.laneIds.length === 0) return;
      // Only while this session is on screen: its board is in the page.
      if (!o.lanes.current?.isConnected) return;
      const things = readTransfer(e.clipboardData);
      if (things.length === 0) return;
      // In a field, a pasted link is text the person is writing; only pictures and files are taken from there.
      if (typingIn(e.target) && things.every((t) => t.kind === "link")) return;
      e.preventDefault();
      const lane = laneAt(e.target, o.laneIds) ?? laneAt(document.activeElement, o.laneIds) ?? o.laneIds[0] as string;
      const files = e.clipboardData.files?.length ?? 0;
      void makeCards(things, lane, o.add, o.say, files > MAX_AT_ONCE);
    };
    // Files let go anywhere else in the session are taken by nothing: never opened in place of the board.
    const onStray = (e: DragEvent) => {
      if (e.defaultPrevented || !carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
    };
    document.addEventListener("paste", onPaste);
    document.addEventListener("dragover", onStray);
    document.addEventListener("drop", onStray);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("dragover", onStray);
      document.removeEventListener("drop", onStray);
    };
  }, [on]);

  useEffect(() => {
    const host = opts.lanes.current;
    if (!on || !host) return;
    let over: HTMLElement | null = null;
    const mark = (lane: HTMLElement | null) => {
      if (over === lane) return;
      over?.removeAttribute("data-media-over");
      over = lane;
      lane?.setAttribute("data-media-over", "");
      if (lane) host.setAttribute("data-media-drag", ""); else host.removeAttribute("data-media-drag");
    };
    const laneEl = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("section.lane[data-lane]") : null);
    const onOver = (e: DragEvent) => {
      if (!now.current.on || !carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      mark(laneEl(e.target) ?? host.querySelector<HTMLElement>("section.lane[data-lane]:not([hidden])"));
    };
    const onLeave = (e: DragEvent) => {
      const to = e.relatedTarget;
      if (to instanceof Node && host.contains(to)) return;
      mark(null);
    };
    const onDrop = (e: DragEvent) => {
      const o = now.current;
      if (!o.on || !carriesFiles(e.dataTransfer) || !e.dataTransfer) return;
      e.preventDefault();
      const target = over;
      mark(null);
      const things = readTransfer(e.dataTransfer);
      if (things.length === 0) return;
      const lane = laneAt(target ?? e.target, o.laneIds) ?? o.laneIds[0];
      if (!lane) return;
      void makeCards(things, lane, o.add, o.say, (e.dataTransfer.files?.length ?? 0) > MAX_AT_ONCE);
    };
    host.addEventListener("dragenter", onOver);
    host.addEventListener("dragover", onOver);
    host.addEventListener("dragleave", onLeave);
    host.addEventListener("drop", onDrop);
    return () => {
      mark(null);
      host.removeEventListener("dragenter", onOver);
      host.removeEventListener("dragover", onOver);
      host.removeEventListener("dragleave", onLeave);
      host.removeEventListener("drop", onDrop);
    };
  }, [on, opts.lanes.current]);
}
