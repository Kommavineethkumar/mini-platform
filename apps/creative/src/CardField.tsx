// The field a card is written in: the lane's add field and a card's edit field.
//
// It grows with what is typed, up to about six lines, then scrolls. Enter sends the card; Shift+Enter starts a new line,
// which a card keeps (its text is drawn with white-space: pre-wrap). Under the field, one quiet line says so while the
// field is in use, until a first card has been sent from this device with it in sight, and says how many characters are left once the card is near its limit. That line keeps its place
// for a moment after the focus leaves, so nothing beside the field moves under a press; in a lane it then goes, so a field that
// holds unsent words stands level with its neighbours.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { fieldSpellcheck, motionLevel, pointerKind } from "@mini/kit";
import { onDevice } from "./kept";
import { LIMITS } from "./model";

/** How many lines the field grows to before it scrolls. */
export const FIELD_LINES = 6;
/** How long the on-screen keyboard takes to open before the field is brought back into sight, in ms. */
export const KEYBOARD_SETTLE = 300;
/** How long a lane's field keeps the line under it once it is out of use and nothing is being pressed, in ms: past the click that took the focus. */
export const FOOT_REST = 150;
/** Where this device remembers that a card was sent with the line about a new line in sight, so it is not said again. */
export const NEW_LINE_SAID = "creative.newline.said";
/** The counter shows from this many characters left. */
export const NEAR_LIMIT = 20;
/** A paste of `min` lines or more is offered as separate cards, one per line; one press adds up to `group` of them. */
export const PASTE_CARDS = { min: 2, group: 25 } as const;

/** How many of the pasted cards still waiting one press adds: a group, or all of them when that would leave a single one. */
export const pasteGroup = (waiting: number): number => (waiting <= PASTE_CARDS.group + 1 ? waiting : PASTE_CARDS.group);

/** What that press says. `more`: an earlier press already added a group of the same list. */
export function pasteOffer(waiting: number, more: boolean): string {
  const n = pasteGroup(waiting);
  return n < waiting ? `Add the ${more ? "next" : "first"} ${n} of ${waiting} cards` : more ? `Add the last ${n} cards` : `Add ${n} cards`;
}

/** The marks a list puts before its words: a bullet or a number, then a tick box. A dash, star or number is a mark only with a
 *  space after it, so "3 rooms", "-5 degrees" and "*now*" are words. */
const BULLET = /^(?:[-*\u2013](?=\s|$)|[\u2022\u25e6\u25aa\u2023])\s*/u;
const NUMBER = /^(\d{1,3})[.)](?=\s|$)\s*/;
const TICK_BOX = /^(?:\[[ xX]?\](?=\s|$)|[\u2610\u2611\u2612])\s*/u;

/** The lines of a pasted list as words alone; a line that held only a mark comes back empty. One number alone in the text is
 *  a mark only when it is 1, so "3. October" among plain lines keeps its number. */
function withoutMarks(lines: string[]): string[] {
  const bare = lines.map((l) => l.replace(BULLET, ""));
  const numbers = bare.flatMap((l) => NUMBER.exec(l)?.[1] ?? []);
  const counted = numbers.length > 1 || numbers[0] === "1";
  return bare.map((l) => (counted ? l.replace(NUMBER, "") : l).replace(TICK_BOX, ""));
}

/** The cards a pasted text would make: one per line that holds words, without its list mark, each kept within a card's limit. */
export function pastedCards(text: string): string[] {
  return withoutMarks(text.split(/\r\n|\r|\n/).map((l) => l.trim())).filter((l) => l !== "").map((l) => {
    // Keep the existing UTF-16 limit without cutting an emoji in the middle.
    const high = l.charCodeAt(LIMITS.text - 1), low = l.charCodeAt(LIMITS.text);
    const splitsPair = high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
    return l.slice(0, splitsPair ? LIMITS.text - 1 : LIMITS.text);
  });
}

/** What the counter says, or null while the card is not near its limit. */
export function charsLeft(text: string): string | null {
  const left = Math.max(0, LIMITS.text - text.length);
  return left <= NEAR_LIMIT ? `${left} left` : null;
}

let seq = 0;

export function CardField(props: {
  ariaLabel: string; value: string; onInput: (v: string) => void; onEnter: () => void;
  placeholder?: string; trailing?: ComponentChildren; onPaste?: (e: ClipboardEvent) => void;
  /** Shown in the line under the field in place of the new-line hint (the lane's "Add N cards", "Kept as a draft"). */
  offer?: ComponentChildren;
  /** Out of use, the empty line under the field goes (a lane's add field, level with the ones beside it). */
  rests?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [id] = useState(() => `card-field-${++seq}`);
  const [focused, setFocused] = useState(false);
  // Whether the line under a field out of use is still kept: until the press that took the focus is over, its click included.
  const [kept, setKept] = useState(false);
  const press = useRef({ down: false, inUse: false, timer: undefined as ReturnType<typeof setTimeout> | undefined, off: undefined as (() => void) | undefined });
  const watchPress = () => {
    const p = press.current;
    clearTimeout(p.timer);
    p.inUse = true;
    setKept(true);
    if (p.off) return;
    const down = () => { p.down = true; }, up = () => { p.down = false; if (!p.inUse) restSoon(); };
    document.addEventListener("pointerdown", down, true);
    for (const end of ["pointerup", "pointercancel"]) document.addEventListener(end, up, true);
    p.off = () => {
      clearTimeout(p.timer);
      p.off = undefined; p.down = false;
      document.removeEventListener("pointerdown", down, true);
      for (const end of ["pointerup", "pointercancel"]) document.removeEventListener(end, up, true);
    };
  };
  const restSoon = () => {
    const p = press.current;
    clearTimeout(p.timer);
    p.inUse = false;
    if (!p.down) p.timer = setTimeout(() => { p.off?.(); setKept(false); }, FOOT_REST);
  };
  useEffect(() => () => press.current.off?.(), []);
  const shown = useRef<number | null>(null);
  // The height of the empty field, and the type it was measured in.
  const empty = useRef<{ type: string; height: number } | null>(null);

  // Fit the height to the text. The new height is measured at "auto", then the field steps back to the height it had
  // so the change can ease (CSS turns the easing off under reduced motion).
  const fitHeight = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4 || 20;
    const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const max = line * FIELD_LINES + pad;
    // A card sent from one line leaves the field empty at the height it already has: nothing to measure or change, so
    // the new card is laid out once, not again for the field (a slow phone feels each extra layout).
    const type = `${cs.lineHeight}|${cs.fontSize}|${cs.paddingTop}|${cs.paddingBottom}|${cs.borderTopWidth}|${cs.borderBottomWidth}|${cs.boxSizing}`;
    if (el.value === "" && empty.current?.type === type && shown.current === empty.current.height) return;
    const before = el.style.height;
    el.style.height = "auto";
    const want = el.scrollHeight;
    // Nothing to measure (not laid out yet, or a test DOM): leave the field at its one-line size.
    if (!want) { el.style.height = before; return; }
    const next = Math.min(want, max);
    el.style.overflowY = want > max ? "auto" : "hidden";
    if (shown.current !== null && shown.current !== next) {
      el.style.height = `${shown.current}px`;
      void el.offsetHeight;
    }
    el.style.height = `${next}px`;
    shown.current = next;
    if (el.value === "") empty.current = { type, height: next };
  }, []);
  useLayoutEffect(fitHeight, [fitHeight, props.value]);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver !== "function") return;
    let width: number | undefined, frame: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.contentRect.width;
      // Growing the field changes the box's height, not the wrapping width.
      if (next === width) return;
      width = next;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = next > 0 ? requestAnimationFrame(() => { frame = undefined; fitHeight(); }) : undefined;
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [fitHeight]);

  // On a phone or tablet the on-screen keyboard opens over the lower part of the page, where the add field sits: once
  // it has opened, the field scrolls just far enough to be in sight again.
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); }, []);
  const onFocus = () => {
    setFocused(true);
    if (props.rests) watchPress();
    if (pointerKind() !== "coarse") return;
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      settle.current = null;
      const el = ref.current;
      // The whole form comes into sight where there is one (a card's edit form keeps its Save and Cancel in view); its
      // scroll-margin-bottom keeps it above the keyboard (styles.css).
      if (el && document.activeElement === el) (el.closest("form") ?? el).scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    }, KEYBOARD_SETTLE);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey ||
        e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
    e.preventDefault();
    if (e.repeat) return;
    if (hinted) onDevice.setItem(NEW_LINE_SAID, "1");
    props.onEnter();
  };

  const left = charsLeft(props.value);
  // The line under the field stays in place as the field loses focus: the hint is only hidden then (styles.css), and in a lane
  // taken out once the press is over (`kept`). A press on the lane's "+" first takes the focus away, so a line that
  // came and went with the focus moved the button out from under the pointer before the click landed.
  const hinted = !props.offer && props.value !== "" && (focused || kept || !props.rests) && onDevice.getItem(NEW_LINE_SAID) === null;
  const hint = props.offer ?? (hinted ? <span class="field-hint" aria-hidden={focused ? undefined : "true"}>Shift+Enter for a new line</span> : null);
  const foot = hint !== null || left !== null;
  return (
    <div class="card-field">
      <div ref={box} class="card-field-box">
        <textarea
          ref={ref} class="inp card-input" dir="auto" rows={1} value={props.value} placeholder={props.placeholder} aria-label={props.ariaLabel}
          spellcheck={fieldSpellcheck("textarea")} aria-describedby={foot ? `${id}-foot` : undefined}
          onInput={(e) => props.onInput((e.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={onKeyDown} onPaste={props.onPaste} onFocus={onFocus} onBlur={() => { setFocused(false); if (props.rests) restSoon(); }}
        />
        {props.trailing && <span class="card-field-trailing">{props.trailing}</span>}
      </div>
      {foot && (
        <div id={`${id}-foot`} class="card-field-foot">
          {hint}
          <span class="grow" />
          {left !== null && <span class="chars-left">{left}</span>}
        </div>
      )}
    </div>
  );
}
