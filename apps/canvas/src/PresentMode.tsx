// Present mode: the board's top-level frames as slides (slides.ts), one at a time, over the stage with the editing
// chrome hidden. It only asks its owner to move the viewport and, for someone who can edit, to skip a frame (the one
// thing here that changes the board); its layer takes the pointer so nothing under it can be drawn or dragged. Teammates keep editing; the canvas under the layer keeps painting.
// Right, Down, Space, Page Down and Enter go on; Left, Up and Page Up go back; Home and End jump; Escape leaves.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, RollingTally, SETTLE_SM, useExit, useKeepAllClear, useSettle } from "@mini/kit";
import { mini, type MiniPhone } from "@mini/sdk";
import { keepChoice, readChoice } from "./deviceChoices";
import { letterKey } from "./letterKey";
import type { ShapeId } from "./model";
import { PresenterNotes } from "./PresenterNotes";
import { NOTES_SHOWN_KEY } from "./speakerNotes";
import { followSlide, slideAt, slideCount, slidesShown, stepSlide, type PresentState } from "./slides";

export interface PresentModeProps {
  /** Every top-level frame in layers order (`slideOrder`), as the board stands now. */
  order: readonly ShapeId[];
  /** The frames of `order` the board says to pass over (`slidesSkipped`). */
  skipped: ReadonlySet<ShapeId>;
  /** Set whether to skip this frame: a change to the board. Absent when this person cannot edit it. */
  onSkip?: ((id: ShapeId, skip: boolean) => void) | undefined;
  skipPending?: { has(id: ShapeId): boolean };
  name: (id: ShapeId) => string;
  /** The board’s numbered frame label, used only for ambiguous titles in the Slides chooser. */
  deckFrameName?: (id: ShapeId) => string;
  /** Where to begin, when that frame is in the deck. */
  from?: ShapeId | null;
  /**
   * Set when this person is following a presenter rather than presenting: `state` is where that presenter stands, as
   * their presence carries it. The view is theirs to move; this person can only leave it (`onExit`).
   */
  follow?: { name: string; state: PresentState; offline?: boolean } | undefined;
  /** The slide to show changed (or the deck has none): the owner fits the viewport to it. */
  onSlide: (state: PresentState) => void;
  onExit: () => void;
  /**
   * A frame's speaker notes (Labs, speakerNotes.ts): given only to the person presenting, never when following. With it
   * the bar has a Notes button and N opens the notes strip. Absent: no notes, as before.
   */
  notes?: ((id: ShapeId) => string) | undefined;
  /**
   * The person's paired phone (`mini.phone`): while they present it has Back, Next, the slide's name and its notes, and nothing of
   * that is drawn here. Never when following.
   */
  phone?: Pick<MiniPhone, "show" | "onPress"> | undefined;
  /** Where this device keeps whether the notes strip is open: the app's own storage (deviceChoices.ts) unless a test gives one. */
  store?: Pick<Storage, "getItem" | "setItem"> | undefined;
}

type NotesStore = Pick<Storage, "getItem" | "setItem">;
const DEVICE: NotesStore = { getItem: readChoice, setItem: keepChoice };
/** Whether the notes strip is open on this device: open unless this person closed it. */
const notesShown = (store: NotesStore): boolean => store.getItem(NOTES_SHOWN_KEY) !== "0";

/** How long the slide counter in the corner stays after the last mouse move or key press. */
export const COUNTER_IDLE_MS = 2500;

const NEXT = new Set(["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"]);
const BACK = new Set(["ArrowLeft", "ArrowUp", "PageUp"]);
const PREVIOUS_SLIDE = "Previous slide";
const NEXT_SLIDE = "Next slide";

/** Fullscreen is the frame's to give: the shell's sandbox may not allow it, and then the stage is the whole show. */
const canFullscreen = (el: HTMLElement | null): el is HTMLElement => {
  const doc = el?.ownerDocument;
  return !!el && !!doc && doc.fullscreenEnabled === true && typeof el.requestFullscreen === "function";
};

export function PresentMode({ order, skipped, onSkip, skipPending, name, deckFrameName, from = null, follow, onSlide, onExit, notes, phone, store = DEVICE }: PresentModeProps) {
  // The presenter's own, and written nowhere: where the show stands.
  const [state, setState] = useState<PresentState>(() => ({ slide: from, index: 0 }));
  const [deckOpen, setDeckOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [notesOpen, setNotesOpen] = useState(() => notesShown(store));
  const toggleNotes = () => setNotesOpen((open) => {
    store.setItem(NOTES_SHOWN_KEY, open ? "0" : "1");
    return !open;
  });
  const root = useRef<HTMLElement>(null);
  // The quiet "Slide 3 of 8" in the corner: shown on a mouse move or a key press, gone after a short rest.
  const [awake, setAwake] = useState(true);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wake = () => {
    if (idle.current !== null) clearTimeout(idle.current);
    idle.current = setTimeout(() => { idle.current = null; setAwake(false); }, COUNTER_IDLE_MS);
    setAwake(true);
  };
  const wakeRef = useRef(wake);
  wakeRef.current = wake;
  useEffect(() => {
    wakeRef.current();
    return () => { if (idle.current !== null) clearTimeout(idle.current); idle.current = null; };
  }, []);
  const deck = useRef<HTMLUListElement>(null);
  const beforeDeck = deck.current;
  const active = beforeDeck?.ownerDocument.activeElement;
  const focusedBox = active instanceof HTMLInputElement && beforeDeck?.contains(active) ? active : undefined;
  const focusedSlide = focusedBox?.dataset.slide;
  const currentSlide = order.find(id => id === focusedSlide);
  const removingFocus = focusedSlide !== undefined && currentSlide === undefined;
  const disablingFocus = currentSlide !== undefined && !focusedBox?.disabled && skipPending?.has(currentSlide);
  useLayoutEffect(() => {
    if (!deckOpen || follow || !beforeDeck || beforeDeck !== deck.current) return;
    // A shared skip keeps its row but temporarily removes it from keyboard navigation.
    const retired = (removingFocus && !focusedBox?.isConnected) ||
      (disablingFocus && focusedBox?.disabled && beforeDeck.contains(focusedBox));
    if (!retired) return;
    const doc = beforeDeck.ownerDocument;
    if (doc.activeElement === doc.body || doc.activeElement === active) {
      root.current?.querySelector<HTMLButtonElement>('button[aria-label="Slides"]')?.focus({ preventScroll: true });
    }
  });

  useExit(root);

  const slides = slidesShown(order, skipped);
  // Following: the presenter's slide when this board has it, else where this person already stood (if that is still here).
  const stood: PresentState = state.slide !== null && order.includes(state.slide) ? state : { slide: null, index: 0 };
  const here = follow ? followSlide(order, slides, follow.state, stood) : slideAt(slides, state);
  const led = !!follow;
  const atFirst = here.slide === null || here.index === 0;
  const atLast = here.slide === null || here.index >= slides.length - 1;
  const previousPresentation = root.current;
  const presentationDoc = previousPresentation?.ownerDocument;
  const activeNav = presentationDoc?.activeElement;
  const navName = activeNav?.getAttribute("aria-label");
  const retiringNav = !led && activeNav instanceof HTMLButtonElement && !activeNav.disabled &&
    previousPresentation?.contains(activeNav) && presentationDoc?.hasFocus() &&
    (navName === PREVIOUS_SLIDE && atFirst || navName === NEXT_SLIDE && atLast);
  useLayoutEffect(() => {
    // Disabling the focused action at either end must not drop the keyboard out of the show.
    if (!retiringNav || !activeNav.disabled || !previousPresentation?.contains(activeNav) ||
      previousPresentation !== root.current || !presentationDoc?.hasFocus()) return;
    if (presentationDoc.activeElement === presentationDoc.body || presentationDoc.activeElement === activeNav) {
      previousPresentation.focus({ preventScroll: true });
    }
  });
  const deckTitleCounts = new Map<string, number>();
  if (!led && deckOpen && deckFrameName) {
    for (const id of order) {
      const title = name(id);
      deckTitleCounts.set(title, (deckTitleCounts.get(title) ?? 0) + 1);
    }
  }
  // Notes are the presenter's alone: a follower never has them, whatever the owner passed.
  const hasNotes = !led && !!notes;
  const live = useRef({ slides, onExit, led, hasNotes, toggleNotes });
  live.current = { slides, onExit, led, hasNotes, toggleNotes };

  // The deck changed under the show (a teammate deleted or moved a frame, or one was skipped): stand where it says.
  useEffect(() => { if (here.slide !== state.slide || here.index !== state.index) setState(here); }, [here.slide, here.index, state.slide, state.index]);
  const report = useRef(onSlide);
  report.current = onSlide;
  // Told in the same task as the key that moved the show (a layout effect, not one after paint), so the view sets off
  // for the next slide at once instead of a frame or two later.
  useLayoutEffect(() => { report.current({ slide: here.slide, index: here.index }); }, [here.slide, here.index]);

  // A follower is led: Next, Back and the rest do nothing until they stop following.
  const go = (by: number) => {
    const { led, slides } = live.current;
    if (!led) setState(state => stepSlide(slides, state, by));
  };
  const pad = led || !phone ? null : here.slide === null || !slides.length ? { title: "Presentation" } : {
    title: "Presentation", line: name(here.slide), step: { at: here.index + 1, of: slides.length },
    back: !atFirst, next: !atLast, ...(hasNotes && notes?.(here.slide) ? { notes: notes(here.slide) } : {}),
  };
  const padWire = JSON.stringify(pad);
  useEffect(() => { phone?.show(JSON.parse(padWire)); }, [phone, padWire]);
  useEffect(() => {
    if (led || !phone) return;
    const stop = phone.onPress((id) => { if (id === "next") go(1); else if (id === "back") go(-1); });
    return () => { stop(); phone.show(null); };
  }, [phone, led]);
  const jump = (index: number) => { if (!live.current.led) setState(slideAt(live.current.slides, { slide: null, index })); };

  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    // On the window, before the board's own keys: while presenting, a key never reaches the tools.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      wakeRef.current();
      const t = e.target as HTMLElement | null;
      // A dialog over the show (the command menu) has the keys while it is open.
      if (t?.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      const inControl = !!t?.closest?.("button, a, input, [role=switch], [role=checkbox]");
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); live.current.onExit(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) { if (letterKey(e) !== "j") e.stopPropagation(); return; }
      if (e.key === "Tab") return;
      // Space and Enter on a control press it; everywhere else they go on.
      if (inControl && (e.key === " " || e.key === "Enter")) { e.stopPropagation(); return; }
      e.stopPropagation();
      // Notes longer than their box scroll with the up and down arrows once the keyboard is in them; every other key still turns the slide.
      const say = t?.closest?.(".canvas-notes-say");
      if (say && (e.key === "ArrowUp" || e.key === "ArrowDown") && say.scrollHeight > say.clientHeight + 1) return;
      if (NEXT.has(e.key)) {
        e.preventDefault();
        if (!e.repeat || (e.key !== " " && e.key !== "Enter")) go(e.shiftKey && e.key === " " ? -1 : 1);
      }
      else if (BACK.has(e.key)) { e.preventDefault(); go(-1); }
      else if (e.key === "Home") { e.preventDefault(); jump(0); }
      else if (e.key === "End") { e.preventDefault(); jump(live.current.slides.length - 1); }
      else if (letterKey(e) === "n" && live.current.hasNotes && !e.repeat) { e.preventDefault(); live.current.toggleNotes(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Fullscreen where the frame may have it; leaving fullscreen by the system's own key does not end the show.
  useEffect(() => {
    const el = root.current?.closest<HTMLElement>(".canvas-app") ?? null;
    const doc = el?.ownerDocument;
    if (!doc) return;
    const onChange = () => setFull(doc.fullscreenElement === el);
    onChange();
    doc.addEventListener("fullscreenchange", onChange);
    return () => {
      doc.removeEventListener("fullscreenchange", onChange);
      if (doc.fullscreenElement === el && typeof doc.exitFullscreen === "function") void Promise.resolve(doc.exitFullscreen()).catch(() => { /* already out */ });
    };
  }, []);
  const app = (): HTMLElement | null => root.current?.closest<HTMLElement>(".canvas-app") ?? null;
  // A slide show asks for the whole view: a widget the person keeps on screen goes away until it ends (docs/CONTRACT.md § 5).
  useKeepAllClear(() => mini.ui);
  const fullscreenOffered = typeof document !== "undefined" && document.fullscreenEnabled === true;
  const toggleFull = () => {
    const el = app();
    if (!canFullscreen(el)) return;
    const doc = el.ownerDocument;
    try {
      if (doc.fullscreenElement && doc.fullscreenElement !== el) return;
      const done = doc.fullscreenElement === el ? doc.exitFullscreen() : el.requestFullscreen();
      void Promise.resolve(done).catch(() => { /* refused by the sandbox: the stage stays as it is */ });
    } catch { /* refused */ }
  };

  // The follower holds the viewport even when the presenter has no slide. That frame is not the current slide.
  const noSlide = follow?.state.slide === null;
  const waiting = follow?.state.slide != null && here.slide !== follow.state.slide;
  const count = follow && (follow.offline || noSlide || waiting || here.slide === null || !slides.includes(here.slide)) ? "" : slideCount(slides, here);
  const title = !noSlide && here.slide ? name(here.slide) : "";
  // The view glides to the next frame; its name and number in the bar change with it.
  const titleNow = useRef<HTMLSpanElement>(null);
  useSettle(titleNow, here.slide, SETTLE_SM);
  const empty = follow
    ? (follow.state.slide === null ? `${follow.name} has no slide to show.` : `Waiting for the frame ${follow.name} is showing to arrive on this board.`)
    : order.length ? "Every frame is skipped. Turn one back on to show it." : "This board has no top-level frames to present.";
  const waitingNote = waiting ? (title ? `${empty} Still showing ${title}.` : empty) : null;
  const offlineNote = follow?.offline ? title ? `Offline. Still showing ${title}.` : `Offline. Waiting to reconnect to ${follow.name}’s presentation.` : null;
  const said = offlineNote ?? waitingNote ?? (noSlide ? empty
    : here.slide ? [count && `Slide ${count}`, title].filter(Boolean).join(": ") : follow ? empty : count);
  return (
    <section ref={root} class="canvas-present" aria-label="Presentation" tabIndex={-1} onPointerMove={wake} onPointerDown={wake} data-mini-region="presentation" data-mini-region-label="Presentation" data-following={follow ? "" : undefined}>
      {/* The layer over the stage: a press goes on, and nothing reaches the tools. Out of the tab order and hidden from
          assistive technology, which have the Next button below; the press leaves focus where it was. */}
      <button type="button" class="canvas-present-stage" tabIndex={-1} aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onClick={() => go(1)} />
      {(offlineNote || noSlide || here.slide === null || waiting) && <p class="canvas-present-empty">{offlineNote ?? waitingNote ?? empty}</p>}
      {follow ? (
        <div class="canvas-present-bar" role="toolbar" aria-label="Presentation controls">
          <span class="canvas-present-title">Following {follow.name}</span>
          {count && <span class="canvas-present-count num" aria-hidden="true">{count}</span>}
          {title && <span ref={titleNow} class="canvas-present-title">{title}</span>}
          {fullscreenOffered && <IconButton icon="window" label={full ? "Leave full screen" : "Full screen"} pressed={full} onClick={toggleFull} />}
          <Button size="sm" kind="ghost" onClick={onExit}>Stop following</Button>
        </div>
      ) : (<>
      {deckOpen && (
        <ul ref={deck} class="canvas-present-deck" aria-label="Slides">
          {order.map((id) => {
            const on = !skipped.has(id), title = name(id);
            const number = (deckTitleCounts.get(title) ?? 0) > 1 ? deckFrameName?.(id) : undefined;
            const distinguish = number && number !== title;
            return (
              <li key={id} data-current={id === here.slide ? "" : undefined}>
                <label>
                  <input type="checkbox" data-slide={id} checked={on} disabled={!onSkip || skipPending?.has(id)} aria-label={`Show ${distinguish ? `${number}: ` : ""}${title}`} aria-describedby={onSkip ? undefined : "canvas-present-fixed"} onChange={(e) => onSkip?.(id, !e.currentTarget.checked)} />
                  <span>{distinguish ? `${number} · ` : ""}{title}</span>
                </label>
                {skipPending?.has(id) ? <span class="canvas-present-skipped" role="status">Waiting for Canvas to confirm</span>
                  : !on && <span class="canvas-present-skipped">Skipped</span>}
              </li>
            );
          })}
          {!onSkip && <li id="canvas-present-fixed" class="canvas-present-skipped">Which frames are shown is set on the board. You can view it but not change it.</li>}
        </ul>
      )}
      {hasNotes && notesOpen && here.slide !== null && notes && (
        <PresenterNotes slide={here.slide} after={slides.slice(here.index + 1)} notes={notes} name={name} />
      )}
      <div class="canvas-present-bar" role="toolbar" aria-label="Presentation controls">
        <IconButton icon="left" label={PREVIOUS_SLIDE} shortcut="Left" disabled={atFirst} onClick={() => go(-1)} />
        <span class="canvas-present-count num" aria-hidden="true"><RollingTally value={count} /></span>
        <IconButton icon="right" label={NEXT_SLIDE} shortcut="Right" disabled={atLast} onClick={() => go(1)} />
        <span ref={titleNow} class="canvas-present-title">{title}</span>
        {hasNotes && <IconButton icon="note" label="Speaker notes" shortcut="N" title="Show what to say over each slide" pressed={notesOpen} onClick={toggleNotes} />}
        <IconButton icon="list" label="Slides" title="Choose which frames to show" pressed={deckOpen} expanded={deckOpen} onClick={() => setDeckOpen(!deckOpen)} />
        {fullscreenOffered && <IconButton icon="window" label={full ? "Leave full screen" : "Full screen"} pressed={full} onClick={toggleFull} />}
        <Button size="sm" kind="ghost" onClick={onExit}>Exit</Button>
      </div>
      </>)}
      {/* Seen only: the status below says the slide once each time it changes. */}
      {count && here.slide !== null && <div class="canvas-present-counter num" aria-hidden="true" data-awake={awake ? "" : undefined}>Slide {count}</div>}
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
    </section>
  );
}
