// "Format the words you choose" (labs, `labsFormat`): a small bar beside the chosen words, and the keys people know from
// everywhere else. Drawn only while the switch is on and the note's text box is there. What a button makes of the words is in
// model.ts and blocks.ts; every change goes in as typing does (insert/textEdit.ts), one Undo step each.
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, MenuItem, MenuSep, Popover, Portal, formatShortcut, isApplePlatform } from "@mini/kit";
import { titleOf, type Note } from "../core";
import type { Edit } from "../insert/rules";
import { applyEdit } from "../insert/textEdit";
import { caretBox, rangeBoxes, textOrigin } from "../placeView";
import type { Ref } from "../ui/types";
import { addressIn } from "./address";
import { BLOCKS, blockOf, turnInto, type Block } from "./blocks";
import { LinkField } from "./LinkField";
import { link, linkAt, stateOf, toggle, toggleAtCaret, wordAt, type Mark, type Target } from "./model";
import { useChosen } from "./useChosen";
import { WordButton, fitting, type MoreButton } from "./WordsBar";
import "../insert/insert.css";
import "./format.css";

const EDGE = 8, GAP = 6, MENU = 250, MENU_ROOM = 235, MORE_ROW = 32, FAR = 120, ASK_ROOM = 172;
/** Lines changed at once. The browser takes seconds to put more than this into a text box in a way that Undo knows. */
const MOST = 1000;
const linesIn = (text: string, from: number, to: number) => { let n = 1; for (let i = text.indexOf("\n", from); i >= 0 && i < to; i = text.indexOf("\n", i + 1)) n++; return n; };
const FEWER = `Choose up to ${MOST.toLocaleString()} lines to format them.`;
/** ⌘K is Mini's own search everywhere, so a link has the next free letter. */
const LINK_KEY = "Mod+U";
const MARKS: readonly { mark: Mark; label: string; key?: string }[] = [
  { mark: "bold", label: "Bold", key: "Mod+B" }, { mark: "italic", label: "Italic", key: "Mod+I" }, { mark: "strike", label: "Strikethrough", key: "Mod+Shift+X" }, { mark: "code", label: "Code" },
];
const LETTER: Partial<Record<Mark, string>> = { bold: "B", italic: "I", strike: "S" };
/** By where the key is, since Shift makes another sign of each digit on each keyboard. */
const LISTS: Record<string, Block> = { Digit7: "numbers", Digit8: "bullets", Digit9: "todo" };
const named = (label: string, key?: string) => (key ? `${label} (${formatShortcut(key)})` : label);

type Does = { mark: Mark } | { block: Block } | "link";
/** What a key press asks for, or null. A letter is read by its place where the keyboard writes another script. */
function askedBy(e: KeyboardEvent): Does | null {
  if ((isApplePlatform() ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) || e.altKey) return null;
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase();
  if (e.shiftKey) { const list = LISTS[e.code]; return list ? { block: list } : letter === "x" ? { mark: "strike" } : null; }
  return letter === "b" ? { mark: "bold" } : letter === "i" ? { mark: "italic" } : letter === "u" ? "link" : null;
}

export interface FormatBarProps {
  taRef: Ref<HTMLTextAreaElement | null>;
  /** The note's text: a change that came from somewhere else than typing moves the words too. */
  text: string;
  notes: readonly Note[] | null;
  noteId: string | null;
  /** The text is not the person's to change now (view only, being deleted, or two versions to choose from). */
  blocked: boolean;
  /** The buttons of other features (labs: reword/, move/), the one used most first: they stand in this bar, so there is one. */
  more?: readonly MoreButton[];
  /** What one of them opened is there: no bar at the words meanwhile, and the keys still work. */
  away?: boolean;
  /** Comment on the chosen words, where the note takes comments: one bar by the words, not two. */
  onComment?: () => void;
  /** Suggest other words for them, where the note takes comments. */
  onSuggest?: () => void;
}
interface Asking { from: number; to: number; /** The words the link will be on. */ on: { from: number; to: number }; value: string; start: string; linked: boolean }
interface Place { left: number; top: number; over: boolean }

export function FormatBar({ taRef, text, notes, noteId, blocked, more, away = false, onComment, onSuggest }: FormatBarProps) {
  const [asking, setAsking] = useState<Asking | null>(null);
  const [menu, setMenu] = useState<{ of: "turn" | "more"; x: number; y: number; up: boolean } | null>(null);
  /** With a button of another feature the bar is wider than the text: that one waits behind More too. */
  const [tight, setTight] = useState(false);
  const full = useRef({ of: "", w: 0 });
  const [place, setPlace] = useState<Place | null>(null);
  const [held, setHeld] = useState<{ left: number; top: number; width: number; height: number }[]>([]);
  const [said, setSaid] = useState("");
  const bar = useRef<HTMLDivElement>(null);
  const open = useRef(false);
  open.current = menu !== null || asking !== null;
  const { chosen, look, putAway } = useChosen(taRef, { blocked, keep: (to) => open.current || !!bar.current?.contains(to) });
  const ta = taRef.current;
  // The state is read from the box itself, whose text can be a letter ahead of the last render.
  const now = ta?.value ?? text;
  const many = useMemo(() => !!chosen && linesIn(now, chosen.from, chosen.to) > MOST, [chosen, now]);
  const state = useMemo(() => (chosen && !many ? stateOf(now, chosen.from, chosen.to) : null), [chosen, many, now]);
  const block = useMemo(() => (chosen && state ? blockOf(now, chosen.from, chosen.to) : "none"), [chosen, state, now]);
  const extra = useMemo(() => (chosen ? fitting(more, now, chosen.from, chosen.to) : []), [more, chosen, now]);
  /** Only what the words can take: in code there is nothing to make bold. */
  const only = state && !state.can.bold && !state.can.italic && !state.can.strike && !state.can.link ? "code" : null;
  // About six controls (SIMPLE_FIRST): beside a button of another feature, what is used least waits behind More.
  const folded = extra.length > 0 && !!state && !only;
  const inBar = folded ? extra.slice(0, tight ? 0 : 1) : extra, behind = folded ? extra.slice(inBar.length) : [];
  const holds = `${extra.map((m) => m.label)} ${only} ${block === "none"}`;
  const shown = !blocked && (asking !== null || (!away && (state !== null || many || extra.length > 0)));

  /** The place it had, kept while its own buttons are pressed: the next press is where the last one was. */
  const stay = useRef<Place | null>(null);
  const apply = (edit: Edit) => {
    const box = taRef.current;
    if (!box) return;
    const top = box.scrollTop;
    if (edit.from === edit.to && !edit.insert) { box.focus({ preventScroll: true }); box.setSelectionRange(edit.selFrom, edit.selTo); } else applyEdit(box, edit);
    // The browser goes to the end of what was put in; the words are where they were.
    box.scrollTop = top;
  };
  const free = (): HTMLTextAreaElement | null => { const box = taRef.current; return !box || blocked || box.readOnly || box.disabled ? null : box; };
  const close = (back = true) => { open.current = false; setMenu(null); setAsking(null); if (back) taRef.current?.focus({ preventScroll: true }); };

  const ask = (box: HTMLTextAreaElement) => {
    const { value, selectionStart: from, selectionEnd: to } = box, was = linkAt(value, from, to);
    const on = was ? { from: was.at, to: was.end } : from === to ? wordAt(value, from) ?? { from, to } : { from, to };
    // Shown as it could be made: a link that has nowhere to go in is not asked for.
    if (!was && !link(value, from, to, { url: "https://a.b" })) { setSaid("A link goes on words in one line."); return; }
    const words = value.slice(on.from, on.to).trim(), title = titles().find((t) => t.toLowerCase() === words.toLowerCase());
    setMenu(null);
    stay.current = null;
    open.current = true;
    setAsking({ from, to, on, value, linked: !!was, start: was ? ("url" in was.target ? was.target.url.replace(/^mailto:/i, "") : was.target.note) : addressIn(words) || title ? words : "" });
  };
  const does = (what: Does) => {
    const box = free();
    if (!box) return;
    if (what === "link") { ask(box); return; }
    const { value, selectionStart: from, selectionEnd: to } = box, bare = from === to;
    if (linesIn(value, from, to) > MOST) { setSaid(FEWER); return; }
    const shows = bar.current !== null;
    const edit = "block" in what ? turnInto(value, from, to, what.block) : !bare ? toggle(value, from, to, what.mark) : what.mark === "code" ? null : toggleAtCaret(value, from, what.mark);
    close();
    if (!edit) { if (!bare) setSaid("Nothing to change in these words."); return; }
    stay.current = shows ? place : null;
    apply(edit);
    // The words can hold the marks, or be next to them; what is on them now is what is said.
    const after = bare ? null : stateOf(box.value, box.selectionStart, box.selectionEnd);
    if ("block" in what) { const is = blockOf(box.value, box.selectionStart, box.selectionEnd); setSaid(`${BLOCKS.find((b) => b.id === is)?.label ?? "Changed"}.`); }
    else setSaid(after ? `${MARKS.find((m) => m.mark === what.mark)?.label} ${after.on[what.mark] ? "on" : "off"}.` : "");
    if (shows) look();
  };

  // Titles are read when a link is asked for, not while someone reads or writes.
  const titles = () => (notes ? [...notes].filter((n) => n.id !== noteId && n.text.trim()).sort((a, b) => b.updatedAt - a.updatedAt).map((n) => titleOf(n.text)) : []);
  const offered = useMemo(() => (asking ? titles() : []), [asking !== null, notes, noteId]);
  const putLink = (target: Target | null): string | null => {
    const box = free();
    if (!asking || !box) { close(); return null; }
    if (box.value !== asking.value) { close(); setSaid("The note changed meanwhile, so nothing was linked. Choose the words again."); return null; }
    const edit = link(box.value, asking.from, asking.to, target);
    if (!edit) return target && "note" in target ? "These words can't link to a note. A web address works." : "These words can't hold a link.";
    const bare = asking.from === asking.to;
    close();
    apply(edit);
    setSaid(!target ? "Link removed." : "note" in target ? `Linked to ${target.note}.` : "Link added.");
    // Asked for from the caret: writing goes on after the link.
    if (bare) { const made = linkAt(box.value, box.selectionStart, box.selectionStart); if (made) box.setSelectionRange(made.to, made.to); } else look();
    return null;
  };

  const live = useRef({ shown, asking, does, putAway });
  live.current = { shown, asking, does, putAway };
  const onKeys = (e: KeyboardEvent): boolean => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return false;
    const what = askedBy(e);
    if (!what || !free()) return false;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) live.current.does(what);
    return true;
  };
  const keys = useRef(onKeys);
  keys.current = onKeys;
  useEffect(() => {
    const box = taRef.current;
    if (!box) return;
    const onKey = (e: KeyboardEvent) => {
      if (keys.current(e) || !live.current.shown || live.current.asking || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (e.key === "Escape" && !e.altKey) { live.current.putAway(); setSaid("Format buttons put away."); }
      else if (e.key === "F10" && e.altKey) bar.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // First of all listeners: Escape and Alt+F10 are the bar's while it is up, and the table's or a quote's when it is not.
    box.addEventListener("keydown", onKey, true);
    return () => box.removeEventListener("keydown", onKey, true);
  }, [taRef]);
  const shows = useRef(noteId);
  useEffect(() => {
    const was = shows.current;
    shows.current = noteId;
    // A new note gets its id on its first save: it is the same note, and a link can be half typed.
    if (!was && noteId && !blocked && taRef.current?.value === asking?.value) return;
    close(false);
  }, [noteId, blocked]);
  useEffect(() => { if (chosen && ta && (ta.selectionStart !== chosen.from || ta.selectionEnd !== chosen.to)) look(); }, [text]);

  // How to get to it is said once in each note, not at every word.
  const told = useRef<string | null>("");
  useEffect(() => {
    if (!state || told.current === noteId) return;
    told.current = noteId;
    setSaid(`Words chosen. ${formatShortcut("Alt+F10")} goes to the format buttons.`);
  }, [state !== null, noteId]);

  // Over the words, or under them where there is no room; never on them while any place beside them is in sight.
  const { from = 0, to = 0 } = asking?.on ?? chosen ?? {};
  useLayoutEffect(() => {
    const box = taRef.current;
    if (!box || !shown) { setPlace(null); setHeld([]); stay.current = null; return; }
    const boxes = rangeBoxes(box, from, to), first = boxes[0], last = boxes[boxes.length - 1];
    const put = () => {
      const el = bar.current;
      if (!el || !first || !last) return;
      const frame = box.getBoundingClientRect(), o = textOrigin(box), h = el.offsetHeight, w = el.offsetWidth;
      if (!asking && !tight) full.current = { of: holds, w };
      // Other buttons than the ones measured: all of them once, to see what they need.
      const cramped = folded && frame.width > 0 && full.current.of === holds && full.current.w > frame.width - 2 * EDGE;
      if (cramped !== tight) { setTight(cramped); return; }
      const low = Math.max(frame.top, 0) + EDGE / 2, foot = Math.min(frame.bottom, window.innerHeight) - h - EDGE;
      const above = o.top + first.top - h - GAP, below = o.top + last.bottom + GAP;
      const middle = o.left + (first.left + (last.top === first.top ? last.right : first.right)) / 2;
      const left = Math.max(frame.left + EDGE, Math.min(stay.current?.left ?? middle - w / 2, frame.right - w - EDGE));
      const others = [...document.querySelectorAll<HTMLElement>(".table-bar, .source-bar")].map((x) => x.getBoundingClientRect());
      // The link field picks its side once, with room for the notes it may find: it does not jump over the words as someone types.
      const more = asking ? Math.max(0, ASK_ROOM - h) : 0;
      const clear = (top: number) => (top === above ? top - more >= low : top + more <= foot) && top >= low && top <= foot && !others.some((r) => r.left < left + w && r.right > left && r.top < top + h && r.bottom > top);
      const over = stay.current ? stay.current.over && above >= low : clear(above) || (above >= low && !clear(below));
      setPlace({ left: Math.max(EDGE / 2, left), top: over ? above : Math.max(low, Math.min(below, foot)), over });
      // The box does not show what is chosen while the keyboard is in the link's field.
      setHeld(!asking ? [] : boxes.map((b) => ({ left: o.left + b.left, top: Math.max(frame.top, o.top + b.top), width: b.right - b.left, height: Math.min(frame.bottom, o.top + b.bottom) - Math.max(frame.top, o.top + b.top) })).filter((b) => b.height > 0 && b.width > 0).slice(0, 60));
    };
    put();
    const grows = typeof ResizeObserver === "function" && bar.current ? new ResizeObserver(put) : null;
    if (bar.current) grows?.observe(bar.current);
    const moved = () => { stay.current = null; put(); };
    box.addEventListener("scroll", moved, { passive: true });
    window.addEventListener("resize", moved);
    return () => { grows?.disconnect(); box.removeEventListener("scroll", moved); window.removeEventListener("resize", moved); };
  }, [shown, from, to, now, asking !== null, state?.on.code, holds, tight, taRef]);

  /** In the bar the arrows move between the buttons; Escape and Tab go back to the words. */
  const onBarKey = (e: KeyboardEvent) => {
    if (menu || asking || onKeys(e)) return;
    const all = [...(bar.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])], at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape" || e.key === "Tab") close();
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") all[(at + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]?.focus();
    else if (e.key === "Home" || e.key === "End") all[e.key === "Home" ? 0 : all.length - 1]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const openMenu = (e: MouseEvent, of: "turn" | "more") => {
    if (menu) { close(); return; }
    const room = of === "turn" ? MENU_ROOM : MORE_ROW * (behind.length + 3);
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect(), up = !!place?.over && b.top > room;
    // With no room over the bar the menu goes under the words, so that what it is about can still be read.
    const box = taRef.current, last = box && place?.over && chosen ? caretBox(box, chosen.to).bottom : 0, under = last > b.bottom && last - b.bottom < FAR && last + room < window.innerHeight;
    open.current = true;
    setMenu({ of, x: of === "more" ? Math.max(EDGE / 2, b.right - MENU) : b.left, y: up ? b.top - EDGE / 2 : (under ? last : b.bottom) + EDGE / 2, up });
  };
  const less = (mark: Mark) => folded && (mark === "strike" || mark === "code");
  /** The words stay chosen under what it opens, which reads them from the text box. */
  const press = (m: MoreButton) => { close(); m.onPress(); };
  const others = inBar.map((m) => <WordButton key={m.label} button={m} onPress={() => press(m)} />);
  return (
    <>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {shown && (
        <Portal>
          {held.map((b, i) => <div key={i} class="format-held" aria-hidden="true" style={b} />)}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: it has a role, held in a variable the check cannot read */}
          {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is "toolbar" or "dialog" and each takes a label; the check cannot read a role held in a variable */}
          <div ref={bar} class={`format-bar${place?.over ? " over" : ""}${asking ? " asks" : ""}`} role={asking ? "dialog" : "toolbar"} aria-label={asking ? "Link" : "Format"} tabIndex={-1} style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? undefined : "hidden" }}
            onPointerDown={(e) => { if (!asking) e.preventDefault(); }} onMouseDown={(e) => { if (!(e.target as Element).closest("input")) e.preventDefault(); }} onKeyDown={onBarKey}
            onFocusOut={(e) => { const at = e.relatedTarget as Node | null; if (at && at !== taRef.current && (asking || !open.current) && !bar.current?.contains(at)) { close(false); putAway(); } }}>
            {asking ? <LinkField start={asking.start} linked={asking.linked} titles={offered} onPut={putLink} onClose={() => { close(); look(); }} /> : many ? <><span class="format-many">{FEWER}</span>{others}</> : !state ? others : (
              <>
                {MARKS.filter((m) => (!only || m.mark === only) && !less(m.mark)).map(({ mark, label, key }) => (
                  <Button key={mark} size="sm" kind="ghost" class={`format-mark ${mark}`} label={label} title={state.can[mark] ? named(label, key) : `${label}: these words can't take it`} pressed={state.on[mark]} disabled={!state.can[mark]} onClick={() => does({ mark })}>
                    {LETTER[mark] ? <span aria-hidden="true">{LETTER[mark]}</span> : <Icon name="code" size={14} />}
                  </Button>
                ))}
                {!only && <Button size="sm" kind="ghost" class="format-mark" label="Link" title={state.can.link ? named(state.link ? "Change the link" : "Link", LINK_KEY) : "Link: choose words in one line"} pressed={!!state.link} disabled={!state.can.link} onClick={() => does("link")}><Icon name="link" size={14} /></Button>}
                {!only && block !== "none" && (
                  <>
                    <span class="format-rule" aria-hidden="true" />
                    <Button size="sm" kind="ghost" class="format-turn" haspopup="menu" expanded={menu?.of === "turn"} onClick={(e) => openMenu(e, "turn")}>Turn into<Icon name="down" size={12} /></Button>
                  </>
                )}
                {extra.length > 0 && <span class="format-rule" aria-hidden="true" />}
                {others}
                {folded && <Button size="sm" kind="ghost" class="format-mark" label="More" haspopup="menu" expanded={menu?.of === "more"} onClick={(e) => openMenu(e, "more")}><Icon name="more" size={14} /></Button>}
                {onComment && (
                  <>
                    <span class="format-rule" aria-hidden="true" />
                    <Button size="sm" kind="ghost" class="format-turn" icon="chat" onClick={() => { putAway(); onComment(); }}>Comment</Button>
                    {onSuggest && <Button size="sm" kind="ghost" class="format-turn" onClick={() => { putAway(); onSuggest(); }}>Suggest a change</Button>}
                  </>
                )}
              </>
            )}
          </div>
        </Portal>
      )}
      {shown && menu?.of === "more" && state && (
        <Popover x={menu.x} y={menu.y} up={menu.up} width={MENU} label="More" onClose={() => close()}>
          {MARKS.filter((m) => less(m.mark)).map(({ mark, label, key }) => (
            <MenuItem key={mark} check={state.on[mark]} disabled={!state.can[mark]} shortcut={key && formatShortcut(key)} onClick={() => does({ mark })}>{label}</MenuItem>
          ))}
          {behind.length > 0 && <MenuSep />}
          {behind.map((m) => <MenuItem key={m.label} icon={m.icon} shortcut={m.key && formatShortcut(m.key)} onClick={() => press(m)}>{m.label}</MenuItem>)}
        </Popover>
      )}
      {shown && menu?.of === "turn" && (
        <Popover x={menu.x} y={menu.y} up={menu.up} width={MENU} label="Turn into" onClose={() => close()}>
          {BLOCKS.map(({ id, label, key }) => (
            <Fragment key={id}>
              {(id === "bullets" || id === "quote") && <MenuSep />}
              <MenuItem selected={block === id} check={block === id} shortcut={key && formatShortcut(key)} onClick={() => { if (block === id) close(); else does({ block: id }); }}>{label}</MenuItem>
            </Fragment>
          ))}
        </Popover>
      )}
    </>
  );
}
