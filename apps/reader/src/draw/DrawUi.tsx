// Draw on the pages: the bar at the foot of the pages, what it opens, and the keyboard. Fetched when a person first draws, or opens a PDF
// they drew on.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, IconButton, MenuItem, MenuSep, Popover, formatShortcut, useExit } from "@mini/kit";
import type { ReaderSession } from "../session";
import { DrawPage, TOOL_NAMES, useDesk } from "./DrawPage";
import type { DrawDesk } from "./desk";
import { Glyph, type GlyphName } from "./glyphs";
import { COLOURS, PEN_COLOURS, WASH_COLOURS, WIDTHS, WIDTH_NAMES, isShape, markedPages, type Tool } from "./marks";
import { copyTo } from "./open";
import { SaveCopy } from "./SaveCopy";
import { toSheetStep } from "./turn";
import "./draw.css";

export { DrawPage };
const FIRST: readonly Tool[] = ["pen", "marker", "eraser"], REST: readonly Tool[] = ["select", "note", "line", "arrow", "box", "circle"];
/** One letter for each tool, while drawing. */
export const TOOL_KEYS: Record<Tool, string> = { pen: "p", marker: "h", eraser: "e", select: "v", note: "n", line: "l", arrow: "a", box: "b", circle: "c" };
const HINTS: Partial<Record<Tool, string>> = { note: "Press where the note goes", line: "Drag to draw a line", arrow: "Drag towards what it points at", box: "Drag around it", circle: "Drag around it" };
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const isTyping = (t: Element | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** The middle of what is seen of a page, as parts of its box. */
export function seenOf(page: number): { u: number; v: number } {
  const el = document.querySelector<HTMLElement>(`.draw-page[data-draw-page="${page}"]`), r = el?.getBoundingClientRect(), pane = el?.closest(".stage")?.getBoundingClientRect();
  if (!r?.width || !r.height || !pane) return { u: 0.5, v: 0.4 };
  const mid = (a: number, b: number) => Math.min(0.95, Math.max(0.05, (a + b) / 2));
  return { u: mid(Math.max(0, (pane.left - r.left) / r.width), Math.min(1, (pane.right - r.left) / r.width)), v: mid(Math.max(0, (pane.top - r.top) / r.height), Math.min(1, (pane.bottom - r.top) / r.height)) };
}

export function DrawUi({ desk, session, labels, refocus, onClose }: { desk: DrawDesk; session: ReaderSession; labels: readonly string[] | null; refocus(): void; onClose(): void }) {
  useDesk(desk);
  const bar = useRef<HTMLDivElement>(null), [open, setOpen] = useState<{ what: "more" | "style"; x: number; y: number } | null>(null), to = useMemo(() => copyTo(session, desk), [session, desk]);
  useExit(bar);
  const { tool, extra } = desk, close = () => setOpen(null);
  const take = (t: Tool, byKey = false) => {
    desk.setTool(t);
    // With the keyboard a press on the tool cannot be followed by one on the page, so what it makes is put there.
    if (byKey && (t === "note" || isShape(t))) desk.place(session.state.page, seenOf(session.state.page)); else if (byKey) desk.deps.say(`${TOOL_NAMES[t]}.`);
  };
  const heard = (e: KeyboardEvent) => {
    const el = e.target instanceof Element ? e.target : null;
    if (e.isComposing || desk.shown || el?.closest(".findbar, .side, [role=dialog], [role=menu], .pageno, .mini-pop, .mini-menu")) return;
    const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey, writing = !!desk.typing && !!el?.closest(".draw-writing"), mine = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === "Escape" && !mod) {
      if (isTyping(el) && !writing) return;
      mine();
      if (desk.typing) { const n = desk.commit(); if (n) { desk.setTool("select"); desk.focus = n.id; desk.choose([n.id]); } else refocus(); } else if (desk.chosen.size) { desk.choose([]); refocus(); } else onClose();
      return;
    }
    if (isTyping(el)) return; // a note has the letters, and its own undo
    if (mod && !e.altKey) {
      if (key === "z" || key === "y") { mine(); if (key === "y" || e.shiftKey) desk.redo(); else desk.undo(); }
      else if (key === "a" && !e.shiftKey && tool === "select") { mine(); desk.choose(desk.on(session.state.page).map((m) => m.id)); }
      return;
    }
    if (mod || e.altKey) return;
    const arrow = ARROWS[e.key], [one] = desk.picked;
    if (arrow && one) { mine(); const by = toSheetStep(arrow[0] * 4, arrow[1] * 4, desk.rotation); desk.nudge(by.x, by.y, e.shiftKey); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && one) { mine(); desk.remove(); refocus(); return; }
    if (e.key === "Enter" && !el?.closest("button, a, summary")) {
      if (one?.kind === "note" && desk.picked.length === 1) { mine(); desk.edit(one.id); }
      else if (!one && desk.place(session.state.page, seenOf(session.state.page))) mine();
      return;
    }
    const next = !e.shiftKey && !e.repeat && (Object.keys(TOOL_KEYS) as Tool[]).find((t) => TOOL_KEYS[t] === e.key);
    if (next) { mine(); take(next); desk.deps.say(`${TOOL_NAMES[next]}.${next === "note" || next === "marker" || isShape(next) ? " Enter puts one on the page." : next === "select" ? " Tab goes from one mark to the next." : ""}`); }
  };
  const latest = useRef(heard);
  latest.current = heard;
  useEffect(() => {
    const key = (e: KeyboardEvent) => latest.current(e), gone = (e: PointerEvent) => desk.lift(e.pointerId);
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerup", gone); window.addEventListener("pointercancel", gone);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("pointerup", gone); window.removeEventListener("pointercancel", gone); desk.fingers.clear(); };
  }, [desk]);

  const at = (what: "more" | "style", width: number) => (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), foot = bar.current?.getBoundingClientRect() ?? r;
    setOpen((o) => (o ? null : { what, x: Math.max(8, Math.min(r.left + r.width / 2 - width / 2, innerWidth - width - 8)), y: foot.top - 8 }));
  };
  const { pen, family } = desk, step = Math.max(0, WIDTHS[family].indexOf(pen.width)) as 0 | 1 | 2, shows = family === "pen" ? "ink" : "wash";
  const word = desk.typing || desk.chosen.size ? "of what is picked up" : `of the ${family === "marker" ? "highlighter" : family}`;
  const status = desk.keeping === "open" || desk.keeping === "no" || desk.keeping === "unread" ? "Kept while this PDF is open" : HINTS[tool] ?? "";
  const button = (t: Tool) => (
    <button key={t} type="button" class="draw-tool" aria-pressed={tool === t} aria-keyshortcuts={TOOL_KEYS[t].toUpperCase()} title={`${TOOL_NAMES[t]} (${TOOL_KEYS[t].toUpperCase()})`} onClick={(e) => take(t, e.detail === 0)}><Glyph name={t as GlyphName} /><span>{t === "select" ? "Select" : TOOL_NAMES[t]}</span></button>
  );
  const row = (t: Tool) => (
    <button key={t} type="button" role="menuitem" class="mi" aria-current={tool === t ? "true" : undefined} aria-keyshortcuts={TOOL_KEYS[t].toUpperCase()} onClick={(e) => { close(); take(t, e.detail === 0); }}>
      <span class="mi-ic"><Glyph name={t as GlyphName} size={14} /></span><span class="t">{TOOL_NAMES[t]}</span>{tool === t ? <span class="mi-ic"><Icon name="check" size={14} /></span> : <span class="mi-k" aria-hidden="true">{TOOL_KEYS[t].toUpperCase()}</span>}
    </button>
  );
  const pick = (go: () => void) => () => { close(); go(); };
  return (
    <>
      <div ref={bar} class="draw-bar" role="toolbar" aria-label="Draw on the pages" data-mini-region="draw-bar" data-mini-region-label="Draw on the pages"
        onMouseDown={(e) => { if (desk.typing) e.preventDefault(); /* the note keeps the keyboard, so its colour and size can be changed */ }}>
        {status && <span class="draw-status" role="status">{status}</span>}
        <div class="draw-tools">
          {[...FIRST, ...(extra ? [extra] : [])].map(button)}
          <button type="button" class="draw-tool draw-style" aria-haspopup="dialog" aria-expanded={open?.what === "style"} aria-label={`Colour and ${family === "note" ? "size" : "width"} ${word}: ${COLOURS[pen.colour].name}, ${WIDTH_NAMES[family][step].toLowerCase()}`} title="Colour and width" onClick={at("style", 236)}>
            <span class="draw-dot" style={{ background: `var(--draw-${shows}-${pen.colour})` }} /><Icon name="down" size={11} /></button>
        </div>
        <div class="draw-end">
          <IconButton icon="undo" label="Undo" shortcut={formatShortcut("mod+z")} disabled={!desk.past.back.length && !desk.typing} onClick={() => desk.undo()} />
          <IconButton icon="more" label="More for drawing" haspopup="menu" expanded={open?.what === "more"} onClick={() => { const r = bar.current?.querySelector(".draw-end")?.getBoundingClientRect(); setOpen((o) => (o || !r ? null : { what: "more", x: Math.max(8, Math.min(r.right - 250, innerWidth - 258)), y: r.top - 10 })); }} />
          <Button kind="primary" size="sm" onClick={onClose}>Done</Button>
        </div>
      </div>
      {open?.what === "style" && <Popover x={open.x} y={open.y} up width={236} role="dialog" label={`Colour and ${family === "note" ? "size" : "width"} ${word}`} onClose={close}>
        <div class="draw-styles">
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would be a form's */}
          <div class="draw-swatches" role="group" aria-label="Colour">
            {(family === "pen" ? PEN_COLOURS : WASH_COLOURS).map((c) => <button key={c} type="button" class="draw-swatch" aria-pressed={pen.colour === c} aria-label={COLOURS[c].name} title={COLOURS[c].name} onClick={() => { close(); desk.restyle({ colour: c }); }}><span style={{ background: `var(--draw-${shows}-${c})`, ...(shows === "wash" ? { color: "var(--draw-ink-black)" } : {}) }}>{pen.colour === c && <Icon name="check" size={13} />}</span></button>)}
          </div>
          {/* biome-ignore lint/a11y/useSemanticElements: as above */}
          <div class="draw-widths" role="group" aria-label={family === "note" ? "Size" : "Width"}>
            {([0, 1, 2] as const).map((i) => <button key={i} type="button" class="draw-width" aria-pressed={step === i} onClick={() => { close(); desk.restyle({ step: i }); }}>
              {family === "note" ? <b aria-hidden="true" style={{ fontSize: `${[12, 15, 20][i]}px` }}>A</b> : <i aria-hidden="true" style={{ height: `${family === "marker" ? [6, 10, 15][i] : [1.5, 3, 5.5][i]}px`, background: `var(--draw-${shows}-${pen.colour})` }} />}<span>{WIDTH_NAMES[family][i]}</span></button>)}
          </div>
        </div>
      </Popover>}
      {open?.what === "more" && <Popover x={open.x} y={open.y} up width={250} label="More for drawing" onClose={close}>
        {REST.map(row)}
        <MenuSep />
        <MenuItem icon="redo" shortcut={formatShortcut("shift+mod+z")} disabled={!desk.past.next.length} onClick={pick(() => desk.redo())}>Redo</MenuItem>
        <MenuItem icon="list" onClick={pick(() => desk.show("pages"))}>Marked pages…</MenuItem>
        <MenuItem icon="download" disabled={!desk.marks.length} onClick={pick(() => desk.show("save"))}>Save a marked copy…</MenuItem>
        <MenuItem icon="trash" disabled={!desk.marks.length} onClick={pick(() => desk.clear())}>Erase all marks</MenuItem>
      </Popover>}
      {desk.shown === "save" && <SaveCopy desk={desk} to={to} onClose={() => desk.show(null)} />}
      {desk.shown === "pages" && <MarkedPages desk={desk} page={session.state.page} of={session.state.pages} labels={labels} onClose={() => desk.show(null)} />}
    </>
  );
}

/** Every page with something on it. A press goes there. */
function MarkedPages({ desk, page, of, labels, onClose }: { desk: DrawDesk; page: number; of: number; labels: readonly string[] | null; onClose(): void }) {
  const pages = markedPages(desk.marks);
  return (
    <Dialog title="Marked pages" width={440} onClose={onClose} class="draw-dialog" footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      {pages.length ? <ul class="draw-pages">{pages.map((p) => (
        <li key={p.page}><button type="button" disabled={p.page > of} aria-current={p.page === page ? "page" : undefined} onClick={() => { onClose(); desk.goTo(p.page); }}>
          <b>Page {labels?.[p.page - 1] || p.page}</b><span><span class="muted">{p.what}{p.page > of && " · this PDF no longer has this page"}</span>{p.note && <span class="draw-quote">{p.note}</span>}</span><Icon name="right" size={13} /></button></li>
      ))}</ul> : <p class="draw-none">Nothing is marked yet. Pages you draw or write on are listed here.</p>}
    </Dialog>
  );
}
