// Highlights in the open chat: the small bar beside words selected in an answer, the marks, and what a press on a mark offers. One
// piece for the whole thread, beside Find: messages are drawn as they always were, and this looks at what is on the page. For the
// keyboard and a screen reader each mark has a button of its own, laid over it and invisible until it has the focus. The buttons let
// the pointer through, so words under them can still be selected, copied and followed.
import { Icon, IconButton, Popover, reducedMotion } from "@mini/kit";
import { anchorOf, type Letters, lettersOf, locate, wholeWords } from "@mini/sdk/passage";
import { createPortal } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Mark, MARK_COLORS, MARK_NAMES, type MarkColor, MARKS } from "../../core/marks";
import type { Conversation } from "../../core/types";
import { toast } from "../common";
import type { Controller, UiState } from "../controller";
import { keyLabel } from "../CommandPalette";
import { askAbout, tried } from "./acts";
import { MarkItems, NoteDialog } from "./MarkItems";
import { type Box, bringIntoSight, type Drawn, drawnAt, inside, light, paint, paints, type PageText, readWords, rectsOf, unpaint, wordsIn } from "./read";
import { tagsInUse } from "./tags";
import "./marks.css";

const NONE: Mark[] = [];
const BAR = { w: 232, h: 36 };
/** About the height of Mini's own card for selected words, which goes under them where it fits and over them where it does not. */
const CARD = 340;
const covered = () => !!document.querySelector('[role="dialog"], .mini-menu, .rowmenu');
const rowOf = (n: Node | null): HTMLElement | null => { const el = n?.nodeType === 1 ? (n as Element) : n?.parentElement; return el?.closest(".msg-agent") && !el.closest(".ag-live, textarea, input") ? el.closest<HTMLElement>("[data-item]") : null; };

/** The bar goes on the side of the words that Mini's card leaves free, and always in sight. */
export function barPlace(first: DOMRect, last: DOMRect, view: DOMRect, windowHeight: number): { x: number; y: number } {
  const over = windowHeight - last.bottom >= CARD && first.top - view.top >= BAR.h + 12;
  const x = over ? first.left : last.right - BAR.w, y = over ? first.top - BAR.h - 8 : last.bottom + 8;
  return { x: Math.max(view.left + 8, Math.min(x, view.right - BAR.w - 8)), y: Math.max(view.top + 6, Math.min(y, view.bottom - BAR.h - 8)) };
}

interface Row { read: PageText; letters: Letters }
interface Picked { item: string; row: Row; from: number; to: number; /** As selected, to quote. */ text: string }

export function AnswerMarks({ c, s, conv, target, onAll }: { c: Controller; s: UiState; conv: Conversation; target: () => HTMLElement | null; onAll: () => void }) {
  const chat = conv.id, title = conv.title, marks = s.marks?.all[chat]?.marks ?? NONE;
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  const [boxes, setBoxes] = useState<Record<string, { around: Box; lines: Box[]; /** Where the answer's own words begin: a note's sign stands before them. */ edge: number }>>({});
  const [bar, setBar] = useState<{ x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; from?: HTMLElement } | null>(null);
  const [noting, setNoting] = useState<string | null>(null);
  const [stop, setStop] = useState<string | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const [say, setSay] = useState("");
  const last = useRef<MarkColor>("yellow");

  // The layer lies in the scrolled thread, so what is in it moves with the words.
  useLayoutEffect(() => {
    const scroller = target();
    if (!scroller) return;
    const el = document.createElement("div");
    el.className = "mk-layer";
    scroller.append(el);
    setHost(el);
    return () => { el.remove(); setHost(null); };
  }, [chat]);

  // ---------------------------------------------------------------- finding the words again
  const look = useCallback(() => {
    const scroller = target(), found: Drawn[] = [];
    if (scroller) for (const item of new Set(marks.map((m) => m.item))) {
      const row = scroller.querySelector(`[data-item="${CSS.escape(item)}"]`), roots = row ? wordsIn(row) : [];
      if (!roots.length) continue;
      const read = readWords(roots), letters = lettersOf(read.text);
      for (const m of marks) {
        if (m.item !== item) continue;
        const at = locate(letters, m), range = at && read.rangeOf(at);
        if (at && range) found.push({ id: m.id, item, color: m.color, range, words: m.text, from: at.from, to: at.to });
      }
    }
    const order = new Map(conv.items.map((it, i) => [it.id, i]));
    setDrawn(found.sort((a, b) => (order.get(a.item) ?? 0) - (order.get(b.item) ?? 0) || a.from - b.from));
  }, [marks, conv.items]);
  const looking = useRef(look);
  looking.current = look;
  useLayoutEffect(() => look(), [look, host]);
  // An answer is drawn anew when it goes on, when earlier ones come in and when its length changes. Only answers with marks matter.
  useEffect(() => {
    const scroller = target();
    if (!scroller || !marks.length || typeof MutationObserver !== "function") return;
    const mine = new Set(marks.map((m) => m.item));
    let wait: ReturnType<typeof setTimeout> | undefined;
    const seen = new MutationObserver((list) => {
      if (wait || !list.some(({ target: at, addedNodes }) => {
        const el = at.nodeType === 1 ? (at as Element) : at.parentElement;
        if (el?.closest(".mk-layer")) return false;
        const id = el?.closest("[data-item]")?.getAttribute("data-item");
        return id ? mine.has(id) : addedNodes.length > 0;
      })) return;
      wait = setTimeout(() => { wait = undefined; looking.current(); }, 90);
    });
    seen.observe(scroller, { subtree: true, childList: true, characterData: true });
    return () => { clearTimeout(wait); seen.disconnect(); };
  }, [host, marks]);

  const measure = useCallback(() => {
    const at = host?.getBoundingClientRect();
    if (at) setBoxes(Object.fromEntries(drawn.map((d) => [d.id, { around: inside(d.range.getBoundingClientRect?.() ?? new DOMRect(), at), edge: (d.range.startContainer.parentElement?.closest(".msg-agent")?.getBoundingClientRect().left ?? at.left) - at.left, lines: paints() ? [] : rectsOf(d.range).map((r) => inside(r, at)) }])));
  }, [drawn, host]);
  useLayoutEffect(() => {
    paint(drawn);
    if (!drawn.length) { setBoxes((b) => (Object.keys(b).length ? {} : b)); return; }
    measure();
    const thread = host?.parentElement?.querySelector(".ag-thread");
    if (typeof ResizeObserver !== "function" || !thread) return;
    const seen = new ResizeObserver(() => measure());
    seen.observe(thread);
    return () => seen.disconnect();
  }, [drawn, measure]);
  useEffect(() => unpaint, []);

  // ---------------------------------------------------------------- selecting words
  const picked = (): Picked | null => {
    const sel = document.getSelection(), scroller = target();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !scroller) return null;
    const r = sel.getRangeAt(0), row = rowOf(r.startContainer);
    // A triple press ends at the start of what comes next: it still belongs to the answer it began in.
    if (!row || !scroller.contains(row) || !r.toString().trim()) return null;
    const end = rowOf(r.endContainer);
    if (end !== row && !(r.endOffset === 0 || row.contains(r.endContainer))) return null;
    const read = readWords(wordsIn(row)), letters = lettersOf(read.text), from = read.placeOf(r.startContainer, r.startOffset), to = end === row ? read.placeOf(r.endContainer, r.endOffset) : read.text.length;
    const item = row.getAttribute("data-item");
    return item && to > from && conv.items.some((it) => it.id === item && it.kind === "run") ? { item, row: { read, letters }, from, to, text: sel.toString().trim() } : null;
  };
  /** What was selected as the bar was pressed: Mini's own card closes with that press, and may take the selection with it. */
  const pressed = useRef<Picked | null>(null);
  const mark = async (color: MarkColor, withNote = false) => {
    const at = picked() ?? pressed.current;
    if (!at) { toast(c, "Select some words in an answer first"); return; }
    const whole = wholeWords(at.row.read.text, at), a = anchorOf(at.row.letters, whole.from, whole.to, MARKS.text);
    if (!a) return;
    const { cut, ...anchor } = a, first = !Object.values(s.marks?.all ?? {}).some((x) => x.marks.length);
    const under = drawn.filter((d) => d.item === at.item && d.from < whole.to && whole.from < d.to).map((d) => d.id);
    last.current = color;
    setBar(null);
    let id = "";
    if (!await tried(c, c.marks.add(chat, { ...anchor, item: at.item, color }, under).then((x) => { id = x; }))) return;
    document.getSelection()?.removeAllRanges();
    setSay(`Highlighted in ${MARK_NAMES[color].toLowerCase()}`);
    if (cut) toast(c, `The first part is highlighted. One highlight holds ${MARKS.text.toLocaleString("en-US")} characters`);
    else if (first && !withNote) toast(c, "Kept. Find it again under Highlights in the ⋯ menu");
    if (withNote) setNoting(id);
  };
  const ask = () => { const text = (picked() ?? pressed.current)?.text; if (!text) return; setBar(null); document.getSelection()?.removeAllRanges(); askAbout(c, text); };
  const now = useRef({ mark, picked, drawn });
  now.current = { mark, picked, drawn };
  useEffect(() => {
    const el = target();
    if (!el || !host) return;
    let held = false, frame = 0, away = false;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (pressed.current) return;
        const at = held || away ? null : now.current.picked(), sel = at && document.getSelection()?.getRangeAt(0), lines = sel ? rectsOf(sel) : [], first = lines[0], end = lines.at(-1);
        if (!at || !first || !end) { setBar(null); return; }
        const to = barPlace(first, end, el.getBoundingClientRect(), window.innerHeight), corner = host.getBoundingClientRect();
        setBar({ x: to.x - corner.left, y: to.y - corner.top });
      });
    };
    const changed = () => { away = false; place(); };
    const down = (e: Event) => { if ((e.target as Element | null)?.closest?.(".mk-bar")) { pressed.current = now.current.picked(); return; } held = true; };
    const up = () => { if (pressed.current) setTimeout(() => { pressed.current = null; place(); }, 0); if (held) { held = false; place(); } };
    const press = (e: MouseEvent) => {
      if (e.defaultPrevented || (e.target as Element).closest("a, button, summary, input, textarea") || !(document.getSelection()?.isCollapsed ?? true)) return;
      const hit = drawnAt(now.current.drawn, e.clientX, e.clientY);
      if (hit) setMenu({ id: hit.id, x: e.clientX, y: e.clientY + 8 });
    };
    let over = 0;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || over || !now.current.drawn.length) return;
      over = requestAnimationFrame(() => { over = 0; el.toggleAttribute("data-on-mark", !!drawnAt(now.current.drawn, e.clientX, e.clientY)); });
    };
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || covered()) return;
      // With ⌘ or Ctrl: a letter alone starts a message (typeToBox.ts).
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "u") {
        if (!now.current.picked()) return;
        e.preventDefault();
        if (!e.repeat) void now.current.mark(last.current);
      } else if (e.key === "Escape" && !away && now.current.picked()) { away = true; setBar(null); }
    };
    document.addEventListener("selectionchange", changed);
    window.addEventListener("pointerdown", down); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    document.addEventListener("keydown", key); el.addEventListener("click", press); el.addEventListener("pointermove", move); el.addEventListener("scroll", place, { passive: true });
    return () => {
      cancelAnimationFrame(frame); cancelAnimationFrame(over);
      document.removeEventListener("selectionchange", changed);
      window.removeEventListener("pointerdown", down); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      document.removeEventListener("keydown", key); el.removeEventListener("click", press); el.removeEventListener("pointermove", move); el.removeEventListener("scroll", place);
      el.removeAttribute("data-on-mark");
    };
  }, [host]);

  // ---------------------------------------------------------------- opened at a highlight
  const jump = s.marks?.jump, seen = useRef(jump?.n ?? 0), arrived = useRef(false);
  if (!arrived.current) { arrived.current = true; if (jump && jump.chat === chat) seen.current = jump.n - 1; }
  const latest = useRef(drawn);
  latest.current = drawn;
  useEffect(() => {
    if (!jump || jump.chat !== chat || !host || seen.current === jump.n) return;
    seen.current = jump.n;
    // The thread goes to the answer first, and may have to bring it in: then to the very words.
    let tries = 0, timer: ReturnType<typeof setTimeout>;
    const go = () => {
      const to = latest.current.find((d) => d.id === jump.id), el = target();
      if (!to || !el) {
        if (++tries < 14) timer = setTimeout(go, 150);
        else toast(c, "These words are not in the answer any more. They stay under Highlights");
        return;
      }
      setStop(to.id);
      bringIntoSight(el, to.range, false);
      setLit(to.id);
      host.querySelector<HTMLElement>(`[data-mark="${to.id}"]`)?.focus({ preventScroll: true });
    };
    timer = setTimeout(go, 320);
    return () => clearTimeout(timer);
  }, [jump, host]);
  useEffect(() => {
    if (!lit) return;
    light(latest.current.find((d) => d.id === lit)?.range ?? null);
    const t = setTimeout(() => setLit(null), 1600);
    return () => { clearTimeout(t); light(null); };
  }, [lit]);

  // ---------------------------------------------------------------- the menu of one highlight
  const byId = useMemo(() => new Map(marks.map((m) => [m.id, m])), [marks]);
  const open = menu && byId.get(menu.id), note = noting && byId.get(noting);
  const closeMenu = () => { const from = menu?.from; setMenu(null); if (from?.isConnected) from.focus({ preventScroll: true }); };
  const tab = drawn.some((d) => d.id === stop) ? stop : drawn[0]?.id;
  const step = (e: KeyboardEvent, i: number) => {
    const by = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0, to = drawn[i + by], el = target();
    if (!by || !to || !el || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    setStop(to.id);
    bringIntoSight(el, to.range, !reducedMotion());
    host?.querySelector<HTMLElement>(`[data-mark="${to.id}"]`)?.focus({ preventScroll: true });
  };
  const chord = keyLabel("mod+shift+u");

  return (
    <>
      <span class="visually-hidden" role="status">{say}</span>
      {host && createPortal(
        <>
          {drawn.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: a group of buttons over the text, not a set of fields
            <div role="group" aria-label="Your highlights in this chat">
              {drawn.map((d, i) => {
                const at = boxes[d.id], m = byId.get(d.id);
                return <button key={d.id} type="button" class="mk-stop" data-mark={d.id} data-color={d.color} tabIndex={d.id === tab ? 0 : -1} aria-haspopup="menu" aria-expanded={menu?.id === d.id}
                  aria-label={`${d.words.slice(0, 200)}${m?.note ? ", with a note" : ""}`} style={at && box(at.around)} onFocus={() => setStop(d.id)} onKeyDown={(e) => step(e, i)}
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(), v = target()?.getBoundingClientRect(); setMenu({ id: d.id, x: r.left, y: Math.min(r.bottom + 4, (v?.bottom ?? r.bottom) - 40), from: e.currentTarget }); }} />;
              })}
            </div>
          )}
          {drawn.flatMap((d) => (boxes[d.id]?.lines ?? []).map((b, i) => <i key={`${d.id}:${i}`} class="mk-box" data-lit={lit === d.id ? "" : undefined} data-color={d.color} aria-hidden="true" style={box(b)} />))}
          {drawn.map((d) => {
            const place = boxes[d.id], at = place?.around, m = byId.get(d.id);
            return place && at && m?.note ? <button key={`n${d.id}`} type="button" class="mk-has-note" data-color={d.color} tabIndex={-1} aria-hidden="true" title={m.note} style={{ left: `${Math.max(1, place.edge - 21)}px`, top: `${at.top + 2}px` }} onClick={(e) => setMenu({ id: d.id, x: e.clientX, y: e.clientY + 8 })}><Icon name="edit" size={11} /></button> : null;
          })}
          {bar && (
            <div class="mk-bar" role="toolbar" aria-label="Selected words" style={{ left: `${bar.x}px`, top: `${bar.y}px` }} onMouseDown={(e) => e.preventDefault()}>
              {MARK_COLORS.map((col) => <button key={col} type="button" class="mk-color" data-color={col} aria-label={`Highlight in ${MARK_NAMES[col].toLowerCase()}`} title={`Highlight in ${MARK_NAMES[col].toLowerCase()}${col === last.current ? ` (${chord})` : ""}`} onClick={() => void mark(col)}><i class="mk-ink" /></button>)}
              <span class="mk-rule" aria-hidden="true" />
              <IconButton icon="edit" size={14} label="Highlight and add a note" onClick={() => void mark(last.current, true)} />
              <IconButton icon="chat" size={14} label="Ask about this part" onClick={ask} />
            </div>
          )}
        </>, host)}
      {menu && open && (
        <Popover x={menu.x} y={menu.y} width={240} label="Highlight" onClose={closeMenu}>
          {(open.note || open.tags?.length) && <div class="mk-note">{open.note && <p dir="auto">{open.note}</p>}{open.tags?.length ? <p class="mk-tags">{open.tags.map((t) => <span key={t} class="mk-tag">{t}</span>)}</p> : null}</div>}
          <MarkItems c={c} of={{ chat, title }} m={open} close={closeMenu} onNote={() => setNoting(open.id)} more={onAll} />
        </Popover>
      )}
      {note && <NoteDialog key={note.id} c={c} chat={chat} m={note} tagsInUse={tagsInUse(s)} onClose={() => setNoting(null)} />}
    </>
  );
}
const box = (b: Box) => ({ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
