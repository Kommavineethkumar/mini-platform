// A note presented as slides: one on the stage, keys and presses to go on, all of them at a glance, and, when asked for, the speaker's
// own side with the notes, the next slide and the time. It reads the note and never changes it, so it opens on a shared or read-only one
// too; a change made elsewhere meanwhile is on the slides at once.
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented, formatShortcut, useFocusScope } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { titleOf } from "../core";
import { useFullScreen } from "../fullScreen";
import { Markdown } from "../markdown";
import { printPaper } from "../print/print";
import { Fitted, SlideView, THEMES, Thumb, type Drawing, type Theme } from "./SlideView";
import { clock, nameOf, slidesOf } from "./model";
import { slidesPaper } from "./print";
import "./present.css";

const KEY = "present/look";
interface Kept { theme: Theme; notes: boolean }
let known: Kept | null = null;
const keptOf = (raw: unknown): Kept => { const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>; return { theme: THEMES.some((t) => t.value === r.theme) ? (r.theme as Theme) : "light", notes: r.notes === true }; };

/** The controls go this long after the pointer rests. */
const REST_MS = 2600;
const KEYS: readonly (readonly [string, readonly string[]])[] = [
  ["Next slide", ["→", "Space"]], ["Slide before", ["←"]], ["First, last", ["Home", "End"]], ["Go to a slide", ["its number, Enter"]], ["All slides", ["O"]],
  ["Speaker notes and time", ["N"]], ["Full screen", ["F"]], ["Black screen", ["B"]], ["Print or save as PDF", [formatShortcut("Mod+P")]], ["Leave", ["Esc"]],
];

export function Present({ text, draw, onClose }: { text: string; draw: Drawing; onClose: () => void }) {
  const slides = useMemo(() => slidesOf(text, { pictures: !!draw.pictures }), [text, !draw.pictures]);
  const [kept, paint] = useState<Kept>(known ?? keptOf(null));
  const [wanted, setAt] = useState(0);
  const [view, setView] = useState<"stage" | "all" | "black">("stage");
  const [menu, setMenu] = useState<{ what: "look" | "more" | "keys"; x: number; y: number } | null>(null);
  const [quiet, setQuiet] = useState(false);
  const [typed, setTyped] = useState("");
  const [way, setWay] = useState<"on" | "back">("on");
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), grid = useRef<HTMLDivElement>(null);
  const screen = useFullScreen(true);
  const last = slides.length - 1, at = Math.min(wanted, last), slide = slides[at], name = useMemo(() => titleOf(text), [text]);
  useFocusScope(root, { trap: true, first: ".show-stage" });

  const chosen = useRef(false);
  useEffect(() => {
    if (known) return;
    let live = true;
    void Promise.resolve().then(() => mini.kv?.get(KEY)).then((v) => { if (live && v !== undefined && !chosen.current) { known = keptOf(v); paint(known); } }, () => { /* the usual ones */ });
    return () => { live = false; };
  }, []);
  const choose = (next: Partial<Kept>) => {
    chosen.current = true;
    const now = { ...kept, ...next };
    known = now; paint(now);
    void Promise.resolve().then(() => mini.kv?.set(KEY, now)).catch(() => { /* kept until Notes closes */ });
  };

  // ---- the time: from the first moment, until it is stopped or started over
  const time = useRef({ since: Date.now() as number | null, had: 0 });
  const [, tick] = useState(0);
  const spent = () => time.current.had + (time.current.since === null ? 0 : Date.now() - time.current.since);
  useEffect(() => { if (!kept.notes) return; const t = window.setInterval(() => tick((n) => n + 1), 500); return () => window.clearInterval(t); }, [kept.notes]);
  const stopGo = () => { const t = time.current; t.had = spent(); t.since = t.since === null ? Date.now() : null; tick((n) => n + 1); };
  const startOver = () => { time.current = { since: Date.now(), had: 0 }; tick((n) => n + 1); };

  const toStage = () => stage.current?.focus({ preventScroll: true });
  const go = (to: number) => {
    const next = Math.min(last, Math.max(0, to));
    setTyped("");
    setWay(next >= at ? "on" : "back");
    setAt(next);
    setView("stage");
  };
  const print = async () => {
    if (busy) return;
    setMenu(null); setBusy(true);
    try { if (await printPaper(await slidesPaper(text, slides, kept.theme, draw)) !== "printed") mini.ui.toastError("The print window can't open here. Export the note as slides from its More menu instead."); }
    catch { mini.ui.toastError("Could not print these slides. Try again."); }
    finally { setBusy(false); toStage(); }
  };
  const leave = () => { if (menu) setMenu(null); else if (view !== "stage") setView("stage"); else onClose(); };

  const live = useRef({ onKey: (_: KeyboardEvent) => false as boolean });
  live.current.onKey = (e) => {
    const k = e.key, mod = e.metaKey || e.ctrlKey;
    if (mod) {
      if (!e.shiftKey && !e.altKey && k.toLowerCase() === "p") { void print(); return true; }
      // Notes' own keys would act on what is under the slides.
      return !e.altKey && !e.shiftKey && ["e", "n", "f", "s"].includes(k.toLowerCase());
    }
    if (e.altKey) return false;
    const on = e.target instanceof Element ? e.target : null, control = on?.closest("button, a, input, [role=radio]");
    if (k === "Escape") { leave(); return true; }
    if (view === "all") {
      const cards = [...(grid.current?.querySelectorAll<HTMLElement>(".show-card") ?? [])], i = cards.indexOf(document.activeElement as HTMLElement);
      const across = cards.filter((c) => c.offsetTop === cards[0]?.offsetTop).length || 1;
      const to = ({ ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + across, ArrowUp: i - across, Home: 0, End: cards.length - 1 } as Record<string, number>)[k];
      if (to !== undefined) { cards[Math.min(cards.length - 1, Math.max(0, to))]?.focus(); return true; }
      if (k === "o" || k === "O" || k === "g") { setView("stage"); return true; }
      return false;
    }
    // Enter and Space on a button are that button's.
    if ((k === "Enter" || k === " ") && control) return false;
    if (/^\d$/.test(k)) { setTyped((t) => (t + k).slice(-3)); return true; }
    if (k === "Enter" && typed) { go(Number(typed) - 1); return true; }
    if (view === "black" && !["ArrowLeft", "PageUp", "b", "B", "."].includes(k) && ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(k)) { setView("stage"); return true; }
    switch (k) {
      case "ArrowRight": case "ArrowDown": case "PageDown": case " ": case "Enter": go(e.shiftKey && k === " " ? at - 1 : at + 1); return true;
      case "ArrowLeft": case "ArrowUp": case "PageUp": case "Backspace": go(at - 1); return true;
      case "Home": go(0); return true;
      case "End": go(last); return true;
      case "o": case "O": case "g": case "G": setView("all"); return true;
      case "n": case "N": case "s": case "S": choose({ notes: !kept.notes }); return true;
      case "f": case "F": if (screen.can) screen.toggle(); return true;
      case "b": case "B": case ".": setView(view === "black" ? "stage" : "black"); return true;
      case "?": setMenu({ what: "keys", x: window.innerWidth / 2 - 160, y: 80 }); return true;
      default: return false;
    }
  };
  useEffect(() => {
    // First of all listeners: Notes and its panels hear keys too, and none of theirs is meant here. A menu over the slides has its own.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || document.querySelector('.mini-menu, .mini-dialog')) return;
      if (live.current.onKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // The controls and the pointer go while nobody moves them.
  const timer = useRef(0);
  const wake = () => { setQuiet(false); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setQuiet(true), REST_MS); };
  useEffect(() => { wake(); return () => window.clearTimeout(timer.current); }, []);
  useEffect(() => { if (!typed) return; const t = window.setTimeout(() => setTyped(""), 2500); return () => window.clearTimeout(t); }, [typed]);
  useLayoutEffect(() => {
    if (view === "all") { const card = grid.current?.querySelectorAll<HTMLElement>(".show-card")[at]; card?.focus({ preventScroll: true }); card?.scrollIntoView({ block: "center" }); }
    else toStage();
  }, [view]);

  // A press goes on, one at the start of the slide goes back; a finger may also draw it sideways.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onUp = (e: PointerEvent) => {
    const from = down.current, box = stage.current?.getBoundingClientRect();
    down.current = null;
    if (!from || !box || e.button !== 0 || (e.target as Element).closest("a, button, input")) return;
    if (view === "black") { setView("stage"); return; }
    const by = e.clientX - from.x, rtl = getComputedStyle(root.current as Element).direction === "rtl" ? -1 : 1;
    if (Math.abs(by) > 48 && Math.abs(by) > Math.abs(e.clientY - from.y)) { go(at + (by * rtl < 0 ? 1 : -1)); return; }
    if (Math.abs(by) > 8 || Math.abs(e.clientY - from.y) > 8 || !document.getSelection()?.isCollapsed) return;
    const share = (e.clientX - box.left) / box.width;
    go(at + ((rtl === 1 ? share : 1 - share) < 0.28 ? -1 : 1));
  };
  const open = (what: "look" | "more") => (e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { what, x: b.left - 130, y: b.top - 8 }); };
  const press = (run: () => void) => (e: MouseEvent) => { run(); if (e.detail > 0) requestAnimationFrame(toStage); };
  const closeMenu = () => { setMenu(null); requestAnimationFrame(toStage); };
  if (!slide) return null;
  const next = slides[at + 1], words = (n: number) => { const s = slides[n]; return s ? `Slide ${n + 1} of ${slides.length}: ${nameOf(s)}${s.more ? ", continued" : ""}` : ""; };
  const common = { of: slides.length, name, theme: kept.theme, draw };
  return (
    <div ref={root} class={`show${kept.notes ? " with-notes" : ""}${quiet && !menu ? " quiet" : ""}`} role="dialog" aria-modal="true" aria-label={`Slides: ${name}`} tabIndex={-1} onPointerMove={wake} onPointerDown={wake}>
      <span class="sr-only" role="status">{view === "black" ? "Black screen" : view === "all" ? "" : words(at)}</span>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: its keys are heard at the window */}
      <div ref={stage} class="show-stage" tabIndex={-1} role="group" aria-roledescription="slide" aria-label={words(at)} hidden={view === "all"} data-black={view === "black" ? "" : undefined}
        onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY }; }} onPointerUp={onUp} onPointerCancel={() => { down.current = null; }}>
        <Fitted class="s-room"><div key={at} class={`show-slide ${way}`}><SlideView slide={slide} no={at + 1} {...common} /></div></Fitted>
      </div>
      {view === "all" && (
        <div ref={grid} class="show-all" role="list" aria-label="All slides">
          {slides.map((s, i) => (
            <div role="listitem" key={i} class="show-cell">
              <button type="button" class="show-card" aria-current={i === at ? "true" : undefined} aria-label={words(i)} onClick={() => go(i)}><Thumb slide={s} no={i + 1} {...common} /></button>
              <span class="show-no" aria-hidden="true">{i + 1}{s.notes && <Icon name="note" size={11} />}<span>{nameOf(s)}</span></span>
            </div>
          ))}
        </div>
      )}
      {kept.notes && view !== "all" && (
        <aside class="show-side" aria-label="Speaker notes and time">
          <div class="show-time">
            <span class="show-clock" role="timer" aria-label="Time spent">{clock(spent())}</span>
            <IconButton icon={time.current.since === null ? "play" : "pause"} label={time.current.since === null ? "Go on with the time" : "Stop the time"} onClick={press(stopGo)} />
            <IconButton icon="refresh" label="Start the time over" onClick={press(startOver)} />
            <span class="show-now" title="The time now">{new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>
          </div>
          <div class="show-next">
            <span class="show-label">{next ? "Next" : "This is the last slide"}</span>
            {next && <button type="button" class="show-card" aria-label={`Next. ${words(at + 1)}`} onClick={press(() => go(at + 1))}><Thumb slide={next} no={at + 2} {...common} /></button>}
          </div>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long notes are scrolled with the keyboard */}
          <div class="show-notes" role="document" aria-label="Speaker notes" tabIndex={0}>
            {slide.notes ? <Markdown text={slide.notes} readOnly /> : <p class="show-hint">No speaker notes for this slide. In the note, write <b>Speaker notes:</b> under the slide’s heading. What follows shows here and not on the slide.</p>}
          </div>
        </aside>
      )}
      <div class="show-line" aria-hidden="true"><i style={{ transform: `scaleX(${last ? at / last : 1})` }} /></div>
      {typed && <div class="show-typed" role="status">Go to {typed}. Press Enter.</div>}
      <div class="show-bar" role="toolbar" aria-label="Slides">
        <IconButton icon="left" label="Slide before" disabled={at === 0} onClick={press(() => go(at - 1))} />
        <span class="show-count">{at + 1} / {slides.length}</span>
        <IconButton icon="right" label="Next slide" disabled={at === last} onClick={press(() => go(at + 1))} />
        <span class="show-gap" />
        <IconButton icon="grid" label="All slides" shortcut="O" pressed={view === "all"} active={view === "all"} onClick={() => setView(view === "all" ? "stage" : "all")} />
        <IconButton icon="note" label="Speaker notes and time" shortcut="N" pressed={kept.notes} active={kept.notes} onClick={press(() => { choose({ notes: !kept.notes }); setView("stage"); })} />
        <IconButton icon="sun" label="Colours" haspopup="dialog" expanded={menu?.what === "look"} onClick={open("look")} />
        {screen.can && <IconButton icon="fit" label={screen.on ? "Leave full screen" : "Full screen"} shortcut="F" pressed={screen.on} active={screen.on} onClick={press(screen.toggle)} />}
        <IconButton icon="more" label="More" haspopup="menu" expanded={menu?.what === "more"} onClick={open("more")} />
        <span class="show-gap" />
        <Button size="sm" kind="ghost" onClick={onClose}>Done</Button>
      </div>
      {menu?.what === "look" && <Popover x={menu.x} y={menu.y} up width={340} role="dialog" label="Colours" onClose={closeMenu}>
        <div class="show-look">
          <Segmented kind="choice" label="Colours" items={THEMES.map((t) => ({ value: t.value, label: <span class="show-colour"><i data-colour={t.value} aria-hidden="true" />{t.label}</span> }))} value={kept.theme} onChange={(theme) => choose({ theme })} />
        </div>
      </Popover>}
      {menu?.what === "more" && <Popover x={menu.x} y={menu.y} up width={250} label="More" onClose={closeMenu}>
        <MenuItem icon="print" shortcut={formatShortcut("Mod+P")} disabled={busy} onClick={() => void print()}>Print or save as PDF</MenuItem>
        <MenuItem icon="moon" shortcut="B" onClick={() => { closeMenu(); setView("black"); }}>Black screen</MenuItem>
        <MenuItem icon="clock" onClick={() => { startOver(); closeMenu(); }}>Start the time over</MenuItem>
        <MenuSep />
        <MenuItem icon="keyboard" shortcut="?" onClick={() => setMenu({ ...menu, what: "keys" })}>Keys</MenuItem>
      </Popover>}
      {menu?.what === "keys" && <Popover x={menu.x} y={menu.y} up={menu.y > 200} width={320} role="dialog" label="Keys for slides" onClose={closeMenu}>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: nothing in it to press, and the keyboard has to be somewhere */}
        <dl class="show-keys" tabIndex={0}>{KEYS.map(([does, keys]) => <div key={does}><dt>{does}</dt><dd>{keys.map((k) => <kbd key={k} class="mini-kbd">{k}</kbd>)}</dd></div>)}</dl>
      </Popover>}
    </div>
  );
}
