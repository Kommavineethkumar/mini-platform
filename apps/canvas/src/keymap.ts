// The board view's keys: which key does what while the canvas or the layer list has focus, the align and
// distribute shortcuts, and the keys held during a drag that change how it snaps. Present, History, the mind
// map, the command menu and Comments to the Agent keep their own keys; this maps keys to board actions only.
import { useEffect, useRef } from "preact/hooks";
import type { CanvasRoom } from "./collab";
import type { Dir } from "./connectorOps";
import type { ToolEntry } from "./kinds";
import { isLocked, selectable, type LayerFlag } from "./layerFlags";
import { letterKey } from "./letterKey";
import { holdsWords, type ShapeId } from "./model";
import { cardOf } from "./cards";
import type { Layout } from "./spatial";
import type { OrderSide } from "./stacking";
import { SIZE_KEYS } from "./textSize";
import { wordKeyOf, type WordChange } from "./wordOps";
import { tidyActionFor, type SnapKeys, type TidyAction } from "./Tidy";
import type { Input, Mode, Tool } from "./tools";

/** Alt with an arrow adds a connected shape on that side of the one selected. */
export const QUICK_DIR: Record<string, Dir> = { ArrowUp: "up", ArrowRight: "right", ArrowDown: "down", ArrowLeft: "left" };

/** What the keys can do to the board. */
export interface KeyActs {
  dispatch(input: Input): void;
  travel(dir: "undo" | "redo"): void;
  removeSelection(): void;
  reorderSelection(side: OrderSide): void;
  nudge(dx: number, dy: number): void;
  setTool(tool: Tool): void;
  setSelection(ids: ShapeId[]): void;
  setComposeFor(id: ShapeId | null): void;
  quickAdd(dir: Dir): void;
  duplicateSelection(): void;
  /** Mod+Alt+K makes a part of the selection (parts.ts). */
  makePart?(): void;
  /** Mod+G puts a new frame round the selection. */
  frame?(): void;
  /** Shift+A makes the selection a stack; false when it can't be one. */
  stack?(): boolean;
  /** > and < draw the words of the selection one size larger or smaller; false when nothing selected has words. */
  textStep?(by: 1 | -1): boolean;
  /** Mod+B, I and U, Mod+Shift+X, 7 and 8 change how the words of the selection look; false when nothing selected has words of its own. */
  words?(change: WordChange): boolean;
  /** Copy the selection's look or paste the copied one. */
  borrowKey?(what: "copy" | "paste"): boolean;
  /** Cursor chat (Labs): open the bubble beside the pointer; false when the switch is off. */
  sayKey?(): boolean;
  /** Laser (Labs): K tapped takes the laser up or puts it down, held it draws (useLaser.ts; `"again"` is the keyboard repeating it), and Escape turns it off; true when the key was the laser's. */
  laserKey?(what?: "off" | "again"): boolean;
  /** Quick reactions (Labs): E opens the row of reactions at the pointer; false when the switch is off. */
  cheerKey?(): boolean;
  /** Peek (Labs): Z held draws the view back to the whole board. True when it took the key. */
  peekKey?(): boolean;
  /** Focus a frame (Labs): Shift+F focuses on the selected frame (or steps back out); Escape with nothing selected
   * steps back out. True when the key was focus's. */
  focusKey?(what: "toggle" | "escape"): boolean;
  /** The view keys: Mod+= and Mod+- step in and out, Shift+1 fits the board, Shift+0 (or Mod+0) shows it at 100%,
   * and Shift+2 fits the selection. They change only the view, so they work on a board I can only read too. */
  zoom?(what: ZoomKey): void;
  /** Frame hop (Labs): after a nudge left the selection over another frame, Enter puts it in (or takes it out) and
   * Escape sets the offer aside; true when the key was the hop's. Any other key sets the offer aside and goes on. */
  hopKey?(e: KeyboardEvent): boolean;
  /** Page Down and Page Up select the next shape and the one before, as the board is read (shapeWalk.ts). */
  walk?(dir: 1 | -1): void;
  /** Dot vote (Labs): . gives the selected shape a dot or takes it back; false when no vote takes them. `held` is the key kept down. */
  voteKey?(held: boolean): boolean;
  /** Arrow keys with nothing selected move the view (a step, or further with Shift): the keyboard's pan. */
  pan?(dir: Dir, far: boolean): void;
  /** Mod+Shift+arrow makes the one selected shape wider, narrower, taller or shorter by a step. */
  resize?(dir: Dir): void;
  /** Mod+Left and Mod+Right move what stands on a timeline a day, a week or a month earlier or later; false when nothing selected does. */
  dateStep?(by: -1 | 1): boolean;
  /** Enter with a drawing tool picked: puts its shape in the middle of the view, or joins the two selected shapes with
   * the Connector tool. False when the tool is Select. */
  place?(): boolean;
  /** Enter on one selected card of another app's thing (useThings.tsx) opens it there. False for any other shape. */
  openThing?(id: ShapeId): boolean;
  /** The mind map's own keys: true when it took this one. */
  mindKey(e: KeyboardEvent): boolean;
  /** Shift+L locks the selection in place or lets it go; Shift+H hides it, or shows what is hidden of it. */
  flag?(flag: LayerFlag): void;
  /** A key that would change a locked shape was pressed on it: says that it stays as it is. */
  stays?(): void;
  /** Escape: puts a drawing tool down and goes back to Select; false when Select is in hand already. */
  putToolDown?(): boolean;
}

/** What a zoom key asks for. */
export type ZoomKey = "in" | "out" | "fit" | "actual" | "selection";

/** The zoom key a key press is, if any: by the key's place for Shift+digit, since Shift+1 types "!" on most layouts. */
export function zoomKeyFor(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): ZoomKey | null {
  if (e.altKey) return null;
  const mod = e.metaKey || e.ctrlKey;
  if (mod) {
    if (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd") return "in";
    if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") return "out";
    if (!e.shiftKey && (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")) return "actual";
    return null;
  }
  if (!e.shiftKey) return null;
  // The key's place when the browser gives one; otherwise the digit itself.
  const digit = e.code ? /^Digit([012])$/.exec(e.code)?.[1] : /^[012]$/.test(e.key) ? e.key : undefined;
  return digit === "1" ? "fit" : digit === "0" ? "actual" : digit === "2" ? "selection" : null;
}

export interface KeyHost {
  /** The latest acts: the listeners are added once and call whatever is here at the time of a key press. */
  acts: { current: KeyActs };
  mode: { current: Mode };
  canvasRef: { current: HTMLCanvasElement | null };
  layersRef: { current: HTMLUListElement | null };
  spaceDown: { current: boolean };
  store: { current: Layout };
  selRef: { current: ShapeId[] };
  roomRef: { current: CanvasRoom | null };
  annotating: { current: { allowed: boolean; picking: boolean } };
  /** The toolbar's tools, each with the key that picks it. */
  tools: readonly ToolEntry[];
}

/**
 * For the mousedown of a bar beside the board: a press on one of its buttons leaves the keyboard on the board, so the arrows, Delete and
 * the tool letters go on right after Undo, a colour or a menu. Only when the board has the keyboard: words being written are finished as
 * the field loses it, and somebody who came to the bar with Tab stays there.
 */
export function keepBoardKeys(e: MouseEvent, canvas: HTMLElement | null): void {
  const button = (e.target as Element | null)?.closest?.("button"), doc = button?.ownerDocument;
  // In a table (useTables.tsx) the field over the cell in hand has it; one that is being typed in is finished as it loses it.
  const inCell = !!doc?.activeElement?.matches?.(".table-field:not([data-typing])");
  if (doc && (doc.activeElement === canvas || doc.activeElement === doc.body || inCell)) e.preventDefault();
}

/** Selection shortcuts act only while the canvas or the layer list has focus: arrows elsewhere move focus. */
export function useBoardKeys(host: KeyHost): void {
  const live = useRef(host);
  live.current = host;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { acts, mode, canvasRef, layersRef, spaceDown, store, selRef, roomRef, annotating, tools } = live.current;
      const t = e.target as HTMLElement | null, a = acts.current;
      // A modal's controls must not let global board Undo/Redo silently edit the board behind it.
      if (t?.closest?.('[aria-modal="true"]') || t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const onStage = !t || t === document.body || t === canvasRef.current;
      const onCanvas = onStage || !!layersRef.current?.contains(t);
      const mod = e.metaKey || e.ctrlKey, k = letterKey(e);
      // Layers buttons own their native Space activation; only the drawing stage claims it for pan.
      if (e.key === " ") {
        if (onStage) {
          spaceDown.current = true; e.preventDefault();
          // An open hand while Space is held says the board can be pulled along; the next move of the pointer keeps it.
          if (canvasRef.current && mode.current.kind === "idle") canvasRef.current.style.cursor = "grab";
        }
        return;
      }
      if (onCanvas && !mod && !e.altKey && mode.current.kind === "idle" && a.hopKey?.(e)) { if (e.key === "Enter") e.preventDefault(); return; }
      if (e.key === "Escape") {
        if (onCanvas && a.laserKey?.("off")) return;
        const m = mode.current;
        if (m.kind !== "idle") { a.dispatch({ type: "cancel" }); if (m.kind === "drawing" || (m.kind === "connecting" && m.id === null)) a.putToolDown?.(); return; }
        // From the toolbar too, where the focus stays after a press on a tool; a menu open there closes first.
        if ((onCanvas || (!e.defaultPrevented && t?.closest?.(".bar") && !t.closest('[role="menu"]'))) && a.putToolDown?.()) return;
        if (!onCanvas || (!selRef.current.length && a.focusKey?.("escape"))) return;
        a.setSelection([]);
        return;
      }
      if (mode.current.kind !== "idle") return;
      if (mod && k === "z") { e.preventDefault(); a.travel(e.shiftKey ? "redo" : "undo"); return; }
      if (mod && k === "y") { e.preventDefault(); a.travel("redo"); return; }
      if (!onCanvas) return;
      const zk = a.zoom ? zoomKeyFor(e) : null;
      if (zk) { e.preventDefault(); a.zoom!(zk); return; }
      if (e.key === "Enter" && !mod && !e.altKey && !e.shiftKey && onStage && !roomRef.current?.readOnly && a.place?.()) { e.preventDefault(); return; }
      // From shape to shape, on a board I can only read too. In Layers the keys go through its rows.
      if (onStage && !mod && !e.altKey && !e.shiftKey && (e.key === "PageDown" || e.key === "PageUp") && a.walk) { e.preventDefault(); a.walk(e.key === "PageDown" ? 1 : -1); return; }
      // Dot vote (Labs): before the mind map's keys, since a press on a node gives it a dot too.
      if (e.key === "." && !mod && !e.altKey && !e.isComposing && a.voteKey?.(e.repeat)) { e.preventDefault(); return; }
      // Larger or smaller words, before the mind map's keys, which would type the sign into the node.
      if ((e.key === SIZE_KEYS.larger || e.key === SIZE_KEYS.smaller) && !mod && !e.altKey && !e.isComposing && selRef.current.length && !roomRef.current?.readOnly && a.textStep?.(e.key === SIZE_KEYS.larger ? 1 : -1)) { e.preventDefault(); return; }
      const look = selRef.current.length && !roomRef.current?.readOnly ? wordKeyOf(e) : null;
      if (look && a.words?.(look)) { e.preventDefault(); return; }
      // A selected mind map node has keys of its own (mindmap.tsx); any other selection keeps the ones below.
      if (a.mindKey(e)) return;
      if (mod && k === "a") { e.preventDefault(); a.setSelection(selectable(store.current)); return; }
      const writes = !roomRef.current?.readOnly;
      // Cursor chat (Labs): ' (a speech mark; / is the command menu) on the board opens a bubble beside the pointer.
      if (e.key === "'" && !mod && !e.altKey && onStage && a.sayKey?.()) { e.preventDefault(); return; }
      // Laser (Labs): K, on a board I can only read too, since the laser changes nothing.
      if (k === "k" && !mod && !e.altKey && (e.repeat ? a.laserKey?.("again") : a.laserKey?.())) { e.preventDefault(); return; }
      // Quick reactions (Labs): E, on a board I can only read too, since a reaction changes nothing.
      if (k === "e" && !mod && !e.altKey && onStage && a.cheerKey?.()) { e.preventDefault(); return; }
      // Peek (Labs): Z held, on a board I can only read too, since looking changes nothing.
      if ((e.code ? e.code === "KeyZ" : k === "z") && !mod && !e.altKey && onStage && a.peekKey?.()) { e.preventDefault(); return; }
      // Focus a frame (Labs): Shift+F, on a board I can only read too, since focus is a way of looking. F alone is the Frame tool.
      if (k === "f" && e.shiftKey && !mod && !e.altKey && onStage && a.focusKey?.("toggle")) { e.preventDefault(); return; }
      // Mod+Alt+C and Mod+Alt+V: by the key's place, since Option on a Mac types another letter.
      if (mod && e.altKey && (e.code === "KeyC" || e.code === "KeyV") && a.borrowKey?.(e.code === "KeyC" ? "copy" : "paste")) { e.preventDefault(); return; }
      // Not with Shift: ⇧⌘D is no key of the board, and the shell may keep it here (Zoom out to the desk, a lab).
      if (mod && k === "d" && !e.shiftKey && !e.altKey) { e.preventDefault(); if (writes && selRef.current.length) a.duplicateSelection(); return; }
      if (mod && e.altKey && !e.shiftKey && (e.code ? e.code === "KeyK" : k === "k")) { e.preventDefault(); if (writes && selRef.current.length) a.makePart?.(); return; }
      if (mod && k === "g" && !e.shiftKey && !e.altKey) { e.preventDefault(); if (writes && selRef.current.length) a.frame?.(); return; }
      if (k === "a" && e.shiftKey && !mod && !e.altKey && onStage && writes && selRef.current.length && a.stack?.()) { e.preventDefault(); return; }
      const dir = QUICK_DIR[e.key];
      if (e.altKey && !mod && dir && selRef.current.length === 1) { e.preventDefault(); if (writes) a.quickAdd(dir); return; }
      if (mod && e.shiftKey && !e.altKey && dir && selRef.current.length) { e.preventDefault(); if (writes) a.resize?.(dir); return; }
      if (mod && !e.shiftKey && !e.altKey && (dir === "left" || dir === "right") && a.dateStep?.(dir === "left" ? -1 : 1)) { e.preventDefault(); return; }
      if (mod || e.altKey) return;
      if (dir && onStage && !selRef.current.length && a.pan) { e.preventDefault(); a.pan(dir, e.shiftKey); return; }
      const [one, more] = selRef.current;
      if (e.key === "Enter" && !e.shiftKey && onStage && one && !more && a.openThing?.(one)) { e.preventDefault(); return; }
      // Enter on one selected shape types into it, as a double-click does, with the caret after its words: a line's label, a
      // frame's name, a session board card's fields.
      if (e.key === "Enter" && !e.shiftKey && onStage && writes && selRef.current.length === 1) {
        const id = selRef.current[0], s = store.current.doc.get(id);
        if (s && (holdsWords(s) || cardOf(s))) { e.preventDefault(); if (isLocked(s)) a.stays?.(); else a.dispatch({ type: "edit", id }); return; }
      }
      const by = e.shiftKey ? 10 : 1;
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] };
      const arrow = arrows[e.key];
      if (arrow && selRef.current.length) { e.preventDefault(); a.nudge(...arrow); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && selRef.current.length) { e.preventDefault(); a.removeSelection(); return; }
      // With Shift (which types a brace on most layouts) one step, without it all the way.
      if (e.key === "]" || e.key === "}") { a.reorderSelection(e.shiftKey ? "forward" : "front"); return; }
      if (e.key === "[" || e.key === "{") { a.reorderSelection(e.shiftKey ? "backward" : "back"); return; }
      // C means one thing, a comment for the Agent (Labs) on the one selected shape, and nothing otherwise:
      // it is no tool's key, so what it does never depends on a setting or on the selection. The Connector is L.
      if (k === "c") { if (annotating.current.allowed && selRef.current.length === 1) { e.preventDefault(); a.setComposeFor(selRef.current[0] ?? null); } return; }
      // Shift+L and Shift+H act on the selection: the shell keeps ⇧⌘L and ⇧⌘H for itself. With nothing selected they are the tools L and H are.
      const flag = !e.shiftKey || !selRef.current.length ? null : k === "l" ? "locked" : k === "h" ? "hidden" : null;
      if (flag && a.flag) { e.preventDefault(); if (writes && !e.repeat) a.flag(flag); return; }
      const found = tools.find((x) => x.key === k);
      if (found && !roomRef.current?.readOnly) a.setTool(found.value);
    };
    const releasePan = () => {
      const { spaceDown, canvasRef, mode } = live.current, was = spaceDown.current;
      spaceDown.current = false;
      if (was && canvasRef.current && mode.current.kind === "idle") canvasRef.current.style.cursor = "";
    };
    const onUp = (e: KeyboardEvent) => { if (e.key === " ") releasePan(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", releasePan);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", releasePan);
    };
  }, []);
}

/** Runs `onAction` for the align and distribute shortcuts, when `accepts` says the key press is the canvas's. */
export function useTidyKeys(onAction: (a: TidyAction) => void, accepts: (target: HTMLElement | null) => boolean): void {
  const live = useRef({ onAction, accepts });
  live.current = { onAction, accepts };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = tidyActionFor(e);
      if (!action || !live.current.accepts(e.target as HTMLElement | null)) return;
      e.preventDefault();
      live.current.onAction(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** Line up (Labs): `Alt+G` lines the selection up in a grid, by physical key so macOS's Option glyphs do not matter. */
export function useLineUpKey(onKey: () => void, accepts: (target: HTMLElement | null) => boolean): void {
  const live = useRef({ onKey, accepts });
  live.current = { onKey, accepts };
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.shiftKey || e.metaKey || e.ctrlKey || e.code !== "KeyG" || e.repeat) return;
      if (!live.current.accepts(e.target as HTMLElement | null)) return;
      e.preventDefault();
      live.current.onKey();
    };
    window.addEventListener("keydown", onDown);
    return () => window.removeEventListener("keydown", onDown);
  }, []);
}

/** Find on the board: Mod+F, by its physical key, opens the find bar (or, while it is open, puts the focus back in its field). */
export function useFindKey(onKey: () => void, accepts: (target: HTMLElement | null) => boolean): void {
  const live = useRef({ onKey, accepts });
  live.current = { onKey, accepts };
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.code !== "KeyF" || e.repeat) return;
      if (!live.current.accepts(e.target as HTMLElement | null)) return;
      e.preventDefault();
      live.current.onKey();
    };
    window.addEventListener("keydown", onDown);
    return () => window.removeEventListener("keydown", onDown);
  }, []);
}

/** The keys held that change snapping: Cmd/Ctrl (grid only) and backtick (off). Read it at each pointer move. */
export function useSnapKeys(): { readonly current: SnapKeys } {
  const keys = useRef<SnapKeys>({ mod: false, off: false });
  useEffect(() => {
    const k = keys.current;
    const mods = (e: KeyboardEvent | PointerEvent) => { k.mod = e.metaKey || e.ctrlKey; };
    const tick = (e: KeyboardEvent) => e.key === "`" || e.code === "Backquote";
    const down = (e: KeyboardEvent) => { mods(e); if (tick(e)) k.off = true; };
    const up = (e: KeyboardEvent) => { mods(e); if (tick(e)) k.off = false; };
    const blur = () => { k.mod = false; k.off = false; };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("pointermove", mods, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("pointermove", mods, true);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return keys;
}
