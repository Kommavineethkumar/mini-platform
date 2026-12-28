// "How your notes connect" (labs): a small card beside a [[link]] with the note it leads to, drawn as Notes draws it, so that it
// can be read without leaving the note that is open.
//
// The links are found by listening to the window (markdown.tsx says on each what it leads to), so every place that draws a note's
// links has the card and none of them knows of it. Two ways in, which behave apart:
//   resting the pointer: comes after a moment, never takes the keyboard, and goes when the pointer leaves, or on a key or a scroll;
//   Space on a link, Alt+Enter in the text box, a long press: asked for, so it takes the keyboard and stays until Escape, its
//   Close, or a press beside it, and then gives the keyboard back.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton, Portal, agoInline, createHoverIntent, modPressed } from "@mini/kit";
import type { NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import { Markdown, type PictureDraw } from "../markdown";
import { isDrawing, picturePath, shownRow } from "../pictures/model";
import { PictureBlock, PictureInLine } from "../pictures/PictureViews";
import { rangeBoxes, textOrigin } from "../placeView";
import type { Ref } from "../ui/types";
import { bodyOf, linkAt, placeOf, tagsOf, targetOf, type Box, type Spot } from "./peek";
import "./peek.css";

export interface LinkPeekProps {
  notes: readonly NoteView[];
  /** Which note is open, and where: another one puts the card away. */
  here: string;
  /** The open note: its boxes are ticked in it, not in the card. */
  openId: string | null;
  taRef: Ref<HTMLTextAreaElement | null>; composing: () => boolean;
  /** Look past the listed notes for this title, where there may be more of them. */
  find: ((title: string) => Promise<NoteView | undefined>) | undefined;
  onOpen: (note: NoteView, line?: number) => void;
  /** Offer to make the missing note, as pressing its link does. Absent where the notes are view only. */
  onMake: ((title: string) => void) | undefined;
  onTick: ((note: NoteView, line: number, done: boolean) => void) | undefined;
  onUndo: () => void;
}

type From = { el: HTMLElement } | { ta: HTMLTextAreaElement; start: number; end: number };
/** `held`: asked for, with the keyboard in it. `nth`: each opening is a card of its own. */
interface Open { nth: number; from: From; held: boolean; title: string }

const LINK = "button.md-wiki[data-to]", HOLD_MS = 500, SLIP = 10;
const SAYS = "Press Space to look at it here";

function boxOf(from: From): Box | null {
  if ("el" in from) { const r = from.el.getBoundingClientRect(); return from.el.isConnected && r.height ? r : null; }
  const { ta, start, end } = from;
  if (!ta.isConnected || !ta.clientHeight) return null;
  const at = textOrigin(ta), view = ta.getBoundingClientRect(), all = rangeBoxes(ta, start, end);
  if (!all.length) return view;
  const y = (v: number) => Math.max(view.top, Math.min(view.bottom, at.top + v));
  return { left: at.left + Math.min(...all.map((b) => b.left)), right: at.left + Math.max(...all.map((b) => b.right)), top: y(Math.min(...all.map((b) => b.top))), bottom: y(Math.max(...all.map((b) => b.bottom))) };
}
/** Words are chosen: what belongs beside them has the place. */
const chosen = (): boolean => {
  const at = document.activeElement;
  return at instanceof HTMLTextAreaElement ? at.selectionStart !== at.selectionEnd : document.getSelection()?.isCollapsed === false;
};

export function LinkPeek(p: LinkPeekProps) {
  const [open, setOpen] = useState<Open | null>(null);
  const [places, again] = useState(0);
  const card = useRef<HTMLDivElement>(null), rest = useRef<ReturnType<typeof createHoverIntent> | null>(null);
  const live = useRef({ p, open }); live.current = { p, open };
  const close = (giveBack: boolean) => {
    const now = live.current.open;
    setOpen(null);
    if (!giveBack || !now?.held) return;
    // Drawn anew meanwhile, the link is another button with the same words.
    const link = "el" in now.from ? now.from.el.isConnected ? now.from.el : [...document.querySelectorAll<HTMLElement>(LINK)].find((e) => e.dataset.to === now.title) : now.from.ta;
    (link ?? live.current.p.taRef.current ?? document.querySelector<HTMLElement>(".notes .preview"))?.focus({ preventScroll: true });
  };
  const shut = useRef(close); shut.current = close;
  useEffect(() => { setOpen(null); }, [p.here]);

  useEffect(() => {
    const names = new WeakMap<Element, string>(), links = new Map<string, HTMLElement>(), told = new Map<Element, string>();
    let n = 0, x = -1, y = -1, over: HTMLElement | null = null, press: { timer: number; el: HTMLElement; x: number; y: number } | null = null, swallow = false;
    const inside = (t: EventTarget | null) => t instanceof Node && !!card.current?.contains(t);
    const linkOf = (t: EventTarget | null) => (t instanceof Element && !inside(t) ? t.closest<HTMLElement>(LINK) : null);
    const intent = createHoverIntent({ setTimeout: (run, ms) => window.setTimeout(run, ms), clearTimeout: (t) => window.clearTimeout(t as number), now: () => Date.now() }, (key) => {
      const el = key === null ? undefined : links.get(key);
      if (el?.isConnected && !chosen()) setOpen({ nth: ++n, from: { el }, held: false, title: el.dataset.to ?? "" });
      else setOpen((o) => (o?.held ? o : null));
    });
    rest.current = intent;
    const hold = (from: From, title: string) => { intent.dismiss(); setOpen({ nth: ++n, from, held: true, title }); };
    // The browser's own tip would lie over the card and say less.
    const tip = (el: HTMLElement | null) => {
      for (const [was, words] of told) if (was !== el) { if (!was.hasAttribute("title")) was.setAttribute("title", words); told.delete(was); }
      if (el?.title) { told.set(el, el.title); el.removeAttribute("title"); }
    };
    const leave = () => { if (over) intent.leave(names.get(over) ?? ""); over = null; tip(null); };
    // Only a pointer that moved is resting on something: a link that came under it, as the text was typed or scrolled, is not.
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLIP) letGo(); return; }
      if ((e.clientX === x && e.clientY === y) || e.buttons) return;
      x = e.clientX; y = e.clientY;
      const el = linkOf(e.target);
      if (el === over) return;
      leave();
      if (!el || live.current.open?.held || chosen()) return;
      over = el; tip(el);
      const key = names.get(el) ?? `link-${++n}`;
      names.set(el, key); links.clear(); links.set(key, el);
      intent.enter(key);
    };
    const letGo = () => { if (press) window.clearTimeout(press.timer); press = null; };
    const holdLink = () => { const el = press?.el; letGo(); if (el?.isConnected) { swallow = true; hold({ el }, el.dataset.to ?? ""); } };
    const onDown = (e: PointerEvent) => {
      swallow = false; letGo();
      if (inside(e.target)) return;
      intent.dismiss();
      if (live.current.open) shut.current(false);
      const el = e.pointerType === "touch" ? linkOf(e.target) : null;
      if (el) press = { timer: window.setTimeout(holdLink, HOLD_MS), el, x: e.clientX, y: e.clientY };
    };
    // Letting go after a long press is not a press of the link.
    const onClick = (e: MouseEvent) => { if (swallow && linkOf(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); } swallow = false; };
    // Nor does it take the keyboard from the card to the link.
    const onMouse = (e: MouseEvent) => { if (swallow && linkOf(e.target)) e.preventDefault(); };
    const onMenu = (e: MouseEvent) => { if (press || (swallow && linkOf(e.target))) { e.preventDefault(); if (press) holdLink(); } };
    const onKey = (e: KeyboardEvent) => {
      const { open: now, p: { taRef, composing } } = live.current;
      if (e.isComposing || ["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      if (now && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); intent.dismiss(); shut.current(true); return; }
      if (now?.held && inside(e.target)) return;
      intent.dismiss();
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey, el = e.key === " " && plain ? linkOf(e.target) : null;
      if (el) { e.preventDefault(); if (!e.repeat) hold({ el }, el.dataset.to ?? ""); return; }
      const ta = taRef.current;
      if (e.key !== "Enter" || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || !ta || e.target !== ta || composing() || ta.hasAttribute("aria-activedescendant")) return;
      const link = linkAt(ta.value, ta.selectionStart, ta.selectionEnd);
      if (link) { e.preventDefault(); e.stopImmediatePropagation(); hold({ ta, start: link.start, end: link.end }, link.title); }
    };
    // Some browsers press a button when Space is let go, whatever was said of the key going down.
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === " " && linkOf(e.target)) e.preventDefault(); };
    const onFocus = (e: FocusEvent) => {
      const el = linkOf(e.target);
      if (el) el.setAttribute("aria-description", SAYS);
      if (live.current.open?.held && !inside(e.target)) shut.current(false);
    };
    const onScroll = (e: Event) => { if (inside(e.target)) return; intent.dismiss(); letGo(); if (live.current.open?.held) again((v) => v + 1); };
    const onBlur = () => { leave(); intent.dismiss(); letGo(); };
    const on: [EventTarget, string, (e: never) => void][] = [
      [window, "pointermove", onMove], [window, "pointerdown", onDown], [window, "pointerup", letGo], [window, "pointercancel", letGo], [window, "mousedown", onMouse], [window, "click", onClick], [window, "contextmenu", onMenu],
      [window, "keydown", onKey], [window, "keyup", onKeyUp], [window, "focusin", onFocus], [window, "scroll", onScroll], [window, "resize", onScroll], [window, "blur", onBlur], [document.documentElement, "pointerleave", leave],
    ];
    // Not everything the window hears of its focus is a blur of the window.
    const heard = on.map(([at, name, run]) => { const f = (e: Event) => { if (name !== "blur" || e.target === window) (run as (e: Event) => void)(e); }; at.addEventListener(name, f, true); return () => at.removeEventListener(name, f, true); });
    return () => { for (const off of heard) off(); letGo(); tip(null); intent.dismiss(); for (const el of document.querySelectorAll(`${LINK}[aria-description]`)) el.removeAttribute("aria-description"); };
  }, []);
  const gone = (giveBack: boolean) => { rest.current?.dismiss(); close(giveBack); };
  if (!open) return null;
  return <Portal><Card key={open.nth} {...p} open={open} places={places} card={card} rest={rest} close={gone} /></Portal>;
}

/** Pictures in the card are looked at, not opened. */
const still = (all: boolean): PictureDraw => ({
  row: (line) => shownRow(line, all),
  block: (pictures, line) => <PictureBlock pictures={pictures} line={line} />,
  inline: (label, url) => { const path = picturePath(url); return path && (all || isDrawing(path)) ? <PictureInLine picture={{ label: label.trim(), path }} /> : null; },
});
const STILL = still(true), DRAWINGS = still(false);
/** A note that was looked for past the listed ones: there, not there, or not to be reached now. */
type Found = NoteView | "none" | "failed" | "changed";

function Card({ open, places, card, rest, close, notes, openId, find, onOpen, onMake, onTick, onUndo }: LinkPeekProps & {
  open: Open; /** Counts the scrolls and resizes the card is to follow. */ places: number;
  card: { current: HTMLDivElement | null }; rest: { current: ReturnType<typeof createHoverIntent> | null }; close: (giveBack: boolean) => void;
}) {
  const { held, from } = open;
  /** The notes read one after the other from here, and how far down each was. */
  const [steps, setSteps] = useState<{ title: string; top?: number }[]>([{ title: open.title }]);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [older, setOlder] = useState<ReadonlyMap<string, Found>>(new Map());
  const [said, setSaid] = useState("");
  const pictures = useLabSwitch("labsPictures");
  const text = useRef<HTMLDivElement>(null), low = useRef(0), side = useRef<"above" | "below">();
  const step = steps[steps.length - 1] ?? { title: open.title }, before = steps[steps.length - 2];
  const listed = targetOf(notes, step.title);
  const remembered = find ? older.get(step.title) : undefined;
  // Once a searched note is in the current list, the list owns it (also when it has been renamed). Do not fall back to its old words.
  const past = remembered && typeof remembered === "object" && notes.some((n) => n.id === remembered.id) ? "changed" : remembered;
  const target = listed ?? (past && typeof past === "object" ? targetOf([past], step.title) : null);
  const looking = !target && !!find && past === undefined;
  useLayoutEffect(() => {
    // Retire observed replacements for this card, so leaving the list again cannot bring old words back.
    if (!find) {
      if (older.size) setOlder(new Map());
      return;
    }
    const ids = new Set(notes.map((n) => n.id));
    const changed = [...older].filter(([, n]) => typeof n === "object" && ids.has(n.id));
    if (changed.length) setOlder((m) => {
      const next = new Map(m);
      for (const [title, n] of changed) if (next.get(title) === n) next.set(title, "changed");
      return next;
    });
  }, [find, notes, older]);
  useEffect(() => {
    if (!looking || !find) return;
    let live = true;
    const say = (f: Found) => { if (live) setOlder((m) => new Map(m).set(step.title, f)); };
    find(step.title).then((n) => say(n ?? "none"), () => say("failed"));
    return () => { live = false; };
  }, [looking, step.title]);
  const note = target?.note, line = target?.line, body = useMemo(() => (note ? bodyOf(note.text, line) : null), [note?.text, line]);
  const tags = useMemo(() => tagsOf(note?.text ?? ""), [note?.text]);

  // Beside the link, and again when what it holds has another size. Reading on in it, it never gets smaller under the pointer.
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const at = boxOf(from), was = [el.style.maxHeight, el.style.minHeight] as const, top = text.current?.scrollTop ?? 0;
    if (!at) { close(true); return; }
    el.style.maxHeight = el.style.minHeight = "";
    const size = { w: el.offsetWidth, h: Math.max(el.offsetHeight, low.current) }, view = { w: window.innerWidth, h: window.innerHeight };
    [el.style.maxHeight, el.style.minHeight] = was;
    if (text.current) text.current.scrollTop = top;
    const next = placeOf(at, size, view, side.current) ?? placeOf(at, size, view);
    if (!next && !held) { close(false); return; }
    if (next) side.current = next.above ? "above" : "below";
    // A window too low for both the link and the card: it was asked for, so the card goes first.
    setSpot(next ?? { left: 8, above: false, edge: 8, tall: Math.max(0, view.h - 16) });
  }, [step.title, note?.text, looking, past, places]);
  const ready = !!spot;
  // The heading that was asked for at the top, or, going back, where the person was.
  useLayoutEffect(() => {
    const el = text.current;
    if (!el || !ready) return;
    const head = line === undefined ? null : el.querySelector<HTMLElement>(`[data-line="${line}"]`);
    el.scrollTop = step.top ?? (head ? el.scrollTop + head.getBoundingClientRect().top - el.getBoundingClientRect().top - 10 : 0);
  }, [step, note?.id, ready]);
  useLayoutEffect(() => {
    if (held && ready && !card.current?.contains(document.activeElement)) (text.current ?? card.current?.querySelector<HTMLElement>(".peek-make button") ?? card.current)?.focus({ preventScroll: true });
  }, [held, ready, step, note?.id, looking]);

  const walk = (next: typeof steps) => { low.current = held ? 0 : card.current?.offsetHeight ?? 0; setSteps(next); setSaid(`Showing “${targetOf(notes, next[next.length - 1]?.title ?? "")?.note.title ?? next[next.length - 1]?.title}”.`); };
  const acts = useRef({ go: (_t: string) => {}, tick: (_l: number, _d: boolean) => {}, has: (_t: string) => false as boolean });
  acts.current = {
    go: (title) => walk([...steps.slice(0, -1), { ...step, top: text.current?.scrollTop ?? 0 }, { title }]),
    tick: (n, done) => { if (note) onTick?.(note, n, done); },
    has: (title) => !!targetOf(notes, title),
  };
  const stable = useRef({ go: (t: string) => acts.current.go(t), tick: (l: number, d: boolean) => acts.current.tick(l, d), has: (t: string) => acts.current.has(t) }).current;
  const show = () => { if (note) { close(true); onOpen(note, line); } };
  const ticks = !!onTick && !!note && note.id !== openId;

  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === "Tab" && held) {
      const stops = [...(card.current?.querySelectorAll<HTMLElement>("button, a[href], input, [tabindex='0']") ?? [])].filter((s) => !s.hasAttribute("disabled")), last = stops[stops.length - 1], end = e.shiftKey ? stops[0] : last;
      if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? last : stops[0])?.focus(); }
    } else if (e.key === "Enter" && e.target === text.current && !e.repeat) { e.preventDefault(); show(); }
    else if (modPressed(e) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); onUndo(); }
  };
  const words = looking ? "Looking for this note…" : past === "changed" ? "The earlier result is no longer current. Close and look again." : past === "failed" ? "This note could not be looked for just now." : "No note has this title yet.";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it has a role, a dialog's or a group's; the handlers only keep it open and leave the keyboard where it is
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: both of those roles take a name
    <div ref={card} class="notes link-peek" role={held ? "dialog" : "group"} aria-labelledby="link-peek-title" tabIndex={-1} data-ready={spot ? "" : undefined} data-mini-region="link-peek" data-mini-region-label="Linked note"
      style={spot ? { left: `${spot.left}px`, [spot.above ? "bottom" : "top"]: `${spot.edge}px`, maxHeight: `${spot.tall}px`, minHeight: `${Math.min(low.current, spot.tall)}px` } : undefined}
      onKeyDown={keys} onPointerEnter={(e) => { if (!held && e.pointerType !== "touch") rest.current?.enterCard(); }} onPointerLeave={() => { if (!held) rest.current?.leaveCard(); }}
      // A press in a card that only came along leaves the keyboard where the person is writing.
      onMouseDown={(e) => { if (!held) e.preventDefault(); }}>
      <div class="peek-head">
        {before && <IconButton icon="left" label={`Back to “${targetOf(notes, before.title)?.note.title ?? before.title}”`} onClick={() => walk(steps.slice(0, -1))} />}
        <div class="peek-name">
          <h3 id="link-peek-title">{note?.title ?? step.title}</h3>
          {note && <p>Edited {agoInline(note.updatedAt)}{tags.tags.map((t) => <span key={t} class="md-tag">#{t}</span>)}{tags.more > 0 && <span>and {tags.more} more</span>}</p>}
        </div>
        {note && <Button size="sm" kind="primary" label={`Open “${note.title}”`} onClick={show}>Open</Button>}
        {held && <IconButton icon="x" size={14} label="Close" onClick={() => close(true)} />}
      </div>
      {note && body ? (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and the arrows scroll it once it has the keyboard, as the preview
        <div ref={text} class="peek-text" role="document" aria-label={`Text of “${note.title}”`} tabIndex={0}>
          {body.empty ? <p class="peek-none">Nothing is written under the title yet.</p>
            : <Markdown text={body.text} onToggleTask={ticks ? stable.tick : undefined} readOnly={!ticks} onWikiLink={stable.go} hasNote={stable.has} pictures={pictures ? STILL : DRAWINGS} />}
          {body.cut && <p class="peek-none">The note goes on. Open it to read the rest.</p>}
        </div>
      ) : (
        <div class="peek-make">
          <p role="status">{words}</p>
          {!looking && past !== "failed" && past !== "changed" && onMake && <Button size="sm" kind="primary" label={`Create the note “${step.title}”`} onClick={() => { close(true); onMake(step.title); }}>Create it</Button>}
        </div>
      )}
      <span class="sr-only" role="status">{said}</span>
    </div>
  );
}
