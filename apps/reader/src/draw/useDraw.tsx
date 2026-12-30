// Draw on the pages, as the Reader's own screen holds it: its row in More, and what was drawn over the pages. All that is loaded with
// every PDF: the rest comes when the PDF has marks, or when a person starts to draw.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Rotation } from "../core";
import { lazyPanel } from "../lazyPanel";
import type { DocState, ReaderSession } from "../session";
import type { PageBox } from "../view/layout";
import type { PageScrollerHandle } from "../view/PageScroller";
import type { DrawDesk } from "./desk";
import { Glyph } from "./glyphs";
import { drawKey, keptBy } from "./key";

const DrawUi = lazyPanel(() => import("./DrawUi").then((m) => m.DrawUi));
const DrawPage = lazyPanel(() => import("./DrawUi").then((m) => m.DrawPage));

export interface DrawDeps {
  session: ReaderSession;
  pages: { current: PageScrollerHandle | null };
  say(text: string): void;
  problem(text: string): void;
  /** Put the keyboard on the page. */
  focusPage(): void;
  /** Something else has the pages: a presentation, a form being filled in, details being covered. */
  off(): boolean;
}
/** The numbers printed on the pages, where they are known. */
type Labels = readonly string[] | null;
type Over = ((b: PageBox) => ComponentChildren) | undefined;
export interface DrawApi {
  /** Drawing: the pages show as pages, whatever view is kept. */
  on: boolean;
  isOn(): boolean;
  toggle(): void;
  row(close: () => void): ComponentChildren;
  /** What other tools lay over a page, with what was drawn on top. */
  over(rest: Over, labels: Labels): Over;
  /** The bar and what it opens, while drawing. */
  layer(labels: Labels): ComponentChildren;
  /** `moves` counts the times what is kept went along to a PDF's new path (home/). */
  arrived(moves: number): void;
  /** Keeps the last of it and lets go of the marks, so that they can be moved: `arrived` reads what is there then. */
  letGo(): Promise<void>;
}
const hasMarks = (raw: unknown): boolean => { const m = (raw as { marks?: unknown } | null | undefined)?.marks; return Array.isArray(m) && m.length > 0; };
const FAILED = "Drawing could not be opened. Your PDF is still open.";

export function useDraw(d: DrawDeps, s: DocState, presenting: boolean): DrawApi {
  const deps = useRef(d), ready = s.status === "ready";
  deps.current = d;
  const [held, setHeld] = useState<{ generation: number; desk: DrawDesk } | null>(null), live = useRef(held);
  const [on, setOn] = useState(false), [opening, setOpening] = useState(false);
  const hold = useCallback((h: typeof held) => { live.current = h; setHeld(h); }, []);
  const desk = ready && held?.generation === s.generation ? held.desk : null, active = on && !!desk && !presenting, activeNow = useRef(active);
  activeNow.current = active;

  const open = useCallback(async (): Promise<DrawDesk | null> => {
    const { session } = deps.current, { generation } = session.state, m = await import("./open");
    const next = await m.openDesk(session, {
      say: (t) => deps.current.say(t),
      // The last of it may be refused after the PDF is closed, when nothing of it is here any more.
      problem: (t) => deps.current.problem(session.state.generation === generation ? t : "The last marks you drew could not be kept on this device."),
      show: (page, at) => { deps.current.pages.current?.scrollToPage(page, at); deps.current.session.observe(page); },
    });
    if (session.state.generation !== generation) return null;
    // Asked for twice, once by the marks that are kept and once by the person: the first one stays.
    if (live.current?.generation === generation) return live.current.desk;
    hold({ generation, desk: next });
    return next;
  }, []);
  /** Shows what was drawn on this PDF before, if anything was. */
  const look = useCallback(async () => {
    const { session } = deps.current, { generation } = session.state;
    if (session.state.status !== "ready") return;
    try {
      const path = await keptBy(session);
      if (!path || session.state.generation !== generation) return;
      const ws = mini.context?.workspace ?? "", raw = await mini.kv.get<unknown>(drawKey(ws, path), ws || undefined);
      if (session.state.generation === generation && hasMarks(raw)) await open();
    } catch { /* it is read again when the person starts to draw, and says so then */ }
  }, []);
  useEffect(() => {
    if (ready) void look();
    return () => { live.current?.desk.close(); hold(null); setOn(false); setOpening(false); };
  }, [ready, s.generation]);
  // A PDF that was found at another path brings its marks along a moment after it opens, beside any that are here.
  const seen = useRef(0);
  const arrived = (moves: number) => {
    if (moves === seen.current) return;
    seen.current = moves;
    if (!live.current) void look();
    else if (!activeNow.current && live.current.desk.untouched) { hold(null); void look(); }
  };
  useEffect(() => { if (on && presenting) { live.current?.desk.close(); setOn(false); } }, [on, presenting]);
  // Mini may put the window away without a word: what is drawn is in storage by then.
  useEffect(() => {
    if (!desk) return;
    const keep = () => { void desk.keep(); }, hidden = () => { if (document.hidden) keep(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", keep);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", keep); };
  }, [desk]);

  const start = useCallback(async () => {
    const { session } = deps.current, { generation } = session.state;
    if (session.state.status !== "ready" || activeNow.current || deps.current.off()) return;
    setOpening(true);
    try {
      const next = live.current?.generation === generation ? live.current.desk : await open();
      if (!next || session.state.generation !== generation || deps.current.off()) return;
      if (next.tool === "select") next.setTool("pen");
      setOn(true);
      deps.current.focusPage();
      if (next.keeping === "unread") deps.current.problem((await import("./desk")).UNREADABLE);
      deps.current.say(`Drawing on the pages with the ${next.tool === "marker" ? "highlighter" : next.tool}. More has notes, shapes and a way to select marks. Escape leaves.`);
    } catch (e) { console.warn("reader: drawing could not be opened", e); if (session.state.generation === generation) deps.current.problem(FAILED); }
    finally { if (session.state.generation === generation) setOpening(false); }
  }, []);
  const stop = useCallback(() => {
    const now = live.current?.desk;
    now?.close();
    setOn(false);
    deps.current.focusPage();
    if (now) deps.current.say(now.marks.length ? "Finished drawing. Your marks stay on the pages." : "Finished drawing.");
  }, []);
  return {
    on: active,
    isOn: useCallback(() => activeNow.current, []),
    toggle: useCallback(() => { if (activeNow.current) stop(); else void start(); }, []),
    row: (close) => (active ? null : <button type="button" role="menuitem" aria-keyshortcuts="D" disabled={opening} onClick={() => { close(); void start(); }}><Glyph name="marker" size={14} />Draw on the pages</button>),
    over: (rest, labels) => (desk ? (b) => [rest?.(b), <DrawPage key={`draw-${b.page}`} desk={desk} box={b} rotation={s.rotation as Rotation} on={active} label={labels?.[b.page - 1] || String(b.page)} />] : rest),
    layer: (labels) => (active && desk ? <DrawUi desk={desk} session={d.session} labels={labels} refocus={() => deps.current.focusPage()} onClose={stop} onLoadFailed={() => { stop(); d.problem(FAILED); }} /> : null),
    arrived,
    letGo: useCallback(async () => { const now = live.current?.desk; if (!now) return; now.close(); await now.keep(); if (now.keeping === "no") throw new Error("not kept"); hold(null); setOn(false); }, []),
  };
}
