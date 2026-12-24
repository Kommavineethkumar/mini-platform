// "Go to where a name is defined" (Labs, `labsNames`), the Editor's half: the keys, the presses and what follows from an
// answer. Everything that reads the folder loads with the first question, belongs to the folder it was asked in, and is let go
// when that is left, when access is taken back, or after a while without a question. With the switch off none of it is there.
import type { RefObject } from "preact";
import { flushSync } from "preact/compat";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { isApplePlatform } from "@mini/kit";
import { loadedEditorCore } from "../editorCoreLazy";
import { explain, fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import { IGNORE_DIRS } from "../paths";
import type { Answer, Spot } from "./find";
import type { Engine, Uses } from "./engine";
import { LateFind } from "./lists";
import { type Place, familyOf } from "./model";
import { type Stop, Trail } from "./trail";

interface OpenTab { path: string; name: string; kind: string; draft?: boolean }
export interface NamesParts {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  /** The file in front, as drawn. */
  front: string | null;
  tabs: RefObject<OpenTab[]>;
  docOf(path: string): Text | undefined;
  openFile(path: string, at?: { line?: number; column?: number }): Promise<string>;
  openLink(url: string): void;
  /** Find in files for `text`; with `next`, its Replace part with those words. */
  find(text: string, next?: string): void;
  replaceOn: boolean;
  /** Counts up when the workspace changes, and when access to the folder does. */
  seq: RefObject<number>;
  turns: RefObject<number>;
  folderTaken(): boolean;
  /** The text itself is showing, not its preview or a table. */
  editing(): boolean;
  /** Code help says what a name is wherever the pointer rests, so no second card comes for it. */
  explained(): boolean;
  /** Another list is about to give way to one of these. */
  clearWay(): void;
}
export type Panel = { kind: "find"; q: string } | { kind: "uses" | "places"; name: string; /** What is shown, followed as it is found. */ live: Live<Uses> };
export interface Live<T> { now(): T; subscribe(fn: (v: T) => void): () => void }
function live<T>(first: T): Live<T> & { set(v: T): void } { let v = first; const fns = new Set<(v: T) => void>(); return { now: () => v, set: (n) => { v = n; for (const fn of [...fns]) fn(n); }, subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; } }; }

/** An answer that takes longer than this says it is looking. */
const SAY_MS = 220;
/** Without a question for this long what was read is let go. */
const IDLE_MS = 10 * 60_000;
/** Reading steps back this long after a key. */
const TYPING_MS = 600;
let typedAt = -TYPING_MS;
const near = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export type Names = ReturnType<typeof useNames>;
export function useNames(parts: NamesParts) {
  const on = useLabSwitch("labsNames");
  const now = useRef(parts); now.current = parts;
  const [panel, setPanel] = useState<Panel | null>(null);
  const panelRef = useRef(panel); panelRef.current = panel;
  const [before, setBefore] = useState<Stop | null>(null);
  const me = useMemo(() => {
    const trail = new Trail(), p = () => now.current;
    let held: { key: string; engine: Engine } | null = null, asked = 0, idle: ReturnType<typeof setTimeout> | undefined;
    const key = () => `${p().seq.current}:${p().turns.current}`;
    const load = () => import("./load");
    const drop = () => { asked++; clearTimeout(idle); held?.engine.close(); held = null; };

    const engine = async (): Promise<Engine> => {
      const { makeEngine } = await load(), k = key();
      clearTimeout(idle);
      idle = setTimeout(drop, IDLE_MS);
      if (held?.key === k) return held.engine;
      held?.engine.close();
      const own = (): boolean => key() === k && !p().folderTaken(), guard = <T,>(job: () => Promise<T>): Promise<T> => (own() ? job() : Promise.reject(new Error("The folder can't be read now.")));
      const made = makeEngine({
        list: (dir) => guard(() => fsx.list(dir)), read: (path) => guard(() => fsx.read(path)),
        exists: (path) => guard(async () => { const st = await fsx.stat(path); return st.exists !== false && st.kind === "file"; }),
        skipDir: (n) => IGNORE_DIRS.has(n), now: () => performance.now(),
        // A turn of the page's own between two stretches, so a key or a draw never waits long; while someone types, its idle time only.
        rest: () => new Promise((ok) => { if (performance.now() - typedAt < TYPING_MS) requestIdle(ok); else { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); } }),
        *open() { for (const t of p().tabs.current ?? []) { const doc = t.kind === "text" && !t.draft ? p().docOf(t.path) : undefined; if (doc) yield { path: t.path, mark: doc, text: () => doc.toString() }; } },
      });
      held = { key: k, engine: made };
      return made;
    };

    /** The name at a position of the text in front, with what is needed to ask about it. */
    const spotAt = async (at?: number): Promise<{ spot: Spot; name: string; from: number; to: number; path: string; view: EditorView } | null> => {
      const view = p().view.current, core = loadedEditorCore(), path = p().active.current;
      if (!view || !core || !path || !p().editing()) return null;
      const pos = at ?? view.state.selection.main.from, span = core.nameSpan(view.state, pos);
      if (!span) return null;
      const tab = p().tabs.current?.find((t) => t.path === path), named = tab?.draft ? tab.name : path;
      let tree = familyOf(named) === "js" ? core.treeOf(view.state) : null;
      // A file opened a moment ago may still be fetching its language.
      for (let i = 0; !tree && familyOf(named) === "js" && i < 30; i++) { await new Promise((ok) => setTimeout(ok, 50)); if (p().view.current !== view || p().active.current !== path) return null; tree = core.treeOf(view.state); }
      return { spot: { path: named, text: view.state.doc.toString(), pos: Math.min(Math.max(pos, span.from), span.to), tree }, name: view.state.sliceDoc(span.from, span.to), from: span.from, to: span.to, path, view };
    };
    const stop = (): Stop | null => {
      const v = p().view.current, path = p().active.current;
      if (!v || !path) return null;
      const l = v.state.doc.lineAt(v.state.selection.main.head);
      return { path, name: p().tabs.current?.find((t) => t.path === path)?.name ?? near(path), line: l.number, col: v.state.selection.main.head - l.from + 1, text: l.text.trim() };
    };
    const card = (view: EditorView, at: { from: number; to: number }, dom: (() => HTMLElement) | null, hover = false) => { let made: HTMLElement | undefined; loadedEditorCore()?.showNamesCard(view, dom && { pos: at.from, end: at.to, hover, dom: () => (made ??= dom()) }); };

    /** Go there, and remember where that was from. `draftPath`: the draft in front, whose answers name it by its title. */
    const jump = async (to: Pick<Place, "path"> & Partial<Place>, asPath?: { named: string; path: string }): Promise<void> => {
      const from = stop(), path = asPath && to.path === asPath.named ? asPath.path : to.path;
      setPanel(null);
      try { await p().openFile(path, to.line ? { line: to.line, column: to.col } : undefined); } catch { return; } // the Editor has said why
      if (from) trail.leave(from);
      setBefore(trail.peek());
    };
    const step = async (dir: -1 | 1): Promise<void> => {
      const next = trail.step(dir, stop());
      if (!next) return;
      setBefore(trail.peek());
      const { lineNow } = await load(), known = p().docOf(next.path);
      const go = (line: number) => p().openFile(next.path, { line, column: next.col });
      try {
        await go(known ? lineNow(known.toString(), next) : next.line);
        const doc = known ? undefined : p().docOf(next.path), line = doc ? lineNow(doc.toString(), next) : next.line;
        if (line !== next.line) await go(line);
      } catch { trail.drop(next.path); setBefore(trail.peek()); }
    };

    const none = (view: EditorView, at: { from: number; to: number }, words: string, look?: string) => {
      void load().then(({ wordsCard }) => card(view, at, () => wordsCard(words, look ? [{ label: "Find in files", run: () => { card(view, at, null); p().find(look); } }] : [])));
    };

    const define = async (at?: number): Promise<void> => {
      const mine = ++asked, q = await spotAt(at);
      if (mine !== asked) return;
      if (!q) { const v = p().view.current; if (v && at === undefined && p().editing()) { const pos = v.state.selection.main.head; none(v, { from: pos, to: pos }, "Put the cursor on a name first."); } return; }
      const { view, spot, path } = q, fits = () => mine === asked && p().view.current === view && p().active.current === path;
      let slow: ReturnType<typeof setTimeout> | undefined;
      try {
        const e = await engine(), { busyCard, noneWords } = await load();
        if (!fits()) return;
        slow = setTimeout(() => { if (fits()) card(view, q, () => busyCard(q.name, () => e.index.now(), (fn) => e.index.subscribe(fn))); }, SAY_MS);
        const a: Answer = await e.define(spot);
        if (!fits()) return;
        clearTimeout(slow);
        card(view, q, null);
        const same = { named: spot.path, path };
        if (a.kind === "at" && !a.here) await jump(a.place, same);
        else if (a.kind === "at") await uses(at);
        else if (a.kind === "file") await jump({ path: a.path }, same);
        else if (a.kind === "link") p().openLink(a.url);
        else if (a.kind === "many") { p().clearWay(); setPanel({ kind: "places", name: a.name, live: live<Uses>({ name: a.name, defs: a.places, files: [], progress: null, scope: "folder", note: [a.total > a.places.length ? `The first ${a.places.length} of ${a.total.toLocaleString()}.` : null, e.index.now().note].filter(Boolean).join(" ") || null }) }); }
        else if (a.kind === "none" && p().folderTaken()) none(view, q, "The folder can’t be read now, so only this file was looked in.");
        else if (a.kind === "none") none(view, q, noneWords(a, e.index.now().note), a.why === "file" ? undefined : a.name.replace(/^[.#]/, ""));
        else if (at === undefined) none(view, q, "There is no name to look up here.");
      } catch (e) { clearTimeout(slow); if (fits()) none(view, q, `The folder could not be read. ${explain(e)}`); }
    };

    const uses = async (at?: number): Promise<void> => {
      const mine = ++asked, q = await spotAt(at);
      if (mine !== asked) return;
      if (!q) { const v = p().view.current; if (v && p().editing()) { const pos = v.state.selection.main.head; none(v, { from: pos, to: pos }, "Put the cursor on a name first."); } return; }
      const text = q.spot.text, css = /\.(css|scss|less)$/i.test(q.spot.path) && !q.name.startsWith("--") && /[.#]/.test(text[q.from - 1] ?? "") ? text[q.from - 1] ?? "" : "", name = css + q.name;
      const shown = live<Uses>({ name, defs: [], files: [], progress: { state: "listing", done: 0, total: 0, note: null }, scope: "folder", note: null });
      p().clearWay();
      card(q.view, q, null);
      setPanel({ kind: "uses", name, live: shown });
      try { const e = await engine(); await e.uses(q.spot, name, q.from, (u) => { if (mine === asked) shown.set(u); }, () => mine === asked); }
      catch (e) { if (mine === asked) shown.set({ ...shown.now(), progress: null, note: `The folder could not be read. ${explain(e)}` }); }
    };

    /** The definition's first lines in a card, without leaving. */
    const peek = async (at?: number): Promise<void> => {
      if (at !== undefined && p().explained()) return;
      const hover = at !== undefined, mine = hover ? asked : ++asked, q = await spotAt(at);
      if (!q || mine !== asked) return;
      const { view, spot, path } = q, fits = () => mine === asked && p().view.current === view && p().active.current === path;
      try {
        const e = await engine(), { peekCard, noneWords, busyCard } = await load(), core = loadedEditorCore();
        const slow = hover ? undefined : setTimeout(() => { if (fits()) card(view, q, () => busyCard(q.name, () => e.index.now(), (fn) => e.index.subscribe(fn))); }, SAY_MS);
        const a = await (hover ? e.glance(spot) : e.define(spot)).finally(() => clearTimeout(slow));
        if (!fits() || !core) return;
        if (a.kind === "at" || a.kind === "many") {
          const place = a.kind === "at" ? a.place : a.places[0], code = place && await e.lookAt(place);
          if (!fits() || !place || !code) return;
          if (hover && (a.kind === "many" || a.here)) return;
          card(view, q, () => peekCard(core, view.state, place, code.text, familyOf(place.path) === familyOf(spot.path), hover ? null : () => { card(view, q, null); void define(at); }), hover);
        } else if (!hover) none(view, q, a.kind === "none" ? noneWords(a, e.index.now().note) : a.kind === "file" ? `This is the file ${a.path}.` : "There is no name to look up here.");
      } catch (e) { if (!hover && fits()) none(view, q, `The folder could not be read. ${explain(e)}`); }
    };

    const rename = async (): Promise<void> => {
      const mine = ++asked, q = await spotAt(), core = loadedEditorCore();
      if (mine !== asked || !core) return;
      const v = p().view.current;
      if (!q) { if (v) { const pos = v.state.selection.main.head; none(v, { from: pos, to: pos }, "Put the cursor on a name first."); } return; }
      const e = await engine(), { renameCard } = await load();
      if (mine !== asked || p().view.current !== q.view || p().active.current !== q.path) return;
      const plan = e.plan(q.spot, q.name, q.from), { view } = q;
      if (!plan) { none(view, q, `“${q.name}” is not a name that can be changed here.`); return; }
      const doc = view.state.doc, close = () => { card(view, q, null); view.focus(); };
      card(view, q, () => renameCard(plan, {
        close,
        rename: (next) => {
          if (p().view.current !== view || view.state.doc !== doc) { close(); return; }
          const changes = plan.changes(next);
          view.dispatch({ changes, annotations: core.isolateHistory.of("full"), userEvent: "input.rename", scrollIntoView: true });
          close();
          mini.ui.toast(`Renamed ${plan.name} to ${next} in ${changes.length === 1 ? "1 place" : `${changes.length.toLocaleString()} places`}`);
        },
        every: plan.certain && !plan.shared ? null : { label: p().replaceOn ? "Change in every file" : "Find in files", run: (next) => { close(); if (p().replaceOn) p().find(plan.name, next === plan.name ? "" : next); else p().find(plan.name); } },
      }));
    };

    /** Typed on in Quick open while the list loads: the newest words are what it opens with. */
    let wanted: string | null = null;
    const find = (q = ""): void => {
      const first = wanted === null;
      wanted = q; asked++;
      const seq = p().seq.current;
      if (first) void LateFind.ready().catch(() => {}).then(() => { const now = wanted ?? ""; wanted = null; if (p().seq.current !== seq) return;
        // Drawn at once: a key pressed before the change was seen would go to the field that is leaving.
        flushSync(() => { p().clearWay(); setPanel({ kind: "find", q: now }); }); });
    };
    const close = (): void => { asked++; setPanel(null); p().view.current?.focus(); };
    return {
      define, uses, peek, rename, find, close, engine, step: (dir: -1 | 1) => void step(dir),
      goTo: (to: Pick<Place, "path"> & Partial<Place>) => { asked++; const tab = p().tabs.current?.find((t) => t.path === p().active.current); void jump(to, tab?.draft ? { named: tab.name, path: tab.path } : undefined); },
      /** Files of a watched folder changed on disk. */
      changed: (dir: string, changes: readonly { name?: string; kind: string }[]) => held?.engine.changed(dir, changes),
      putAway: () => { asked++; },
      /** The workspace was left, or the switch turned off. */
      clear: () => { drop(); trail.clear(); setBefore(null); setPanel(null); },
      renamed: (from: string, to: string) => trail.renamed(from, to),
    };
  }, []);

  // Into the buffer in front while the switch is on, and out of it when it is not.
  const { front } = parts;
  useEffect(() => {
    const v = now.current.view.current, core = loadedEditorCore();
    if (!v || !core) return;
    core.namesIn(v, on ? {
      held: (e) => (isApplePlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey),
      onGo: (pos) => void me.define(pos), onPeek: (pos) => void me.peek(pos), onPutAway: me.putAway,
    } : null);
  }, [on, front, me]);
  useEffect(() => (on ? () => me.clear() : undefined), [on, me]);

  // The keys, heard before the text's own (Alt with an arrow moves by syntax there) and wherever the keyboard is in the Editor.
  useEffect(() => {
    if (!on) return;
    const apple = isApplePlatform();
    const key = (e: KeyboardEvent) => {
      typedAt = performance.now();
      if (e.isComposing || e.keyCode === 229) return;
      const { metaKey: meta, ctrlKey: ctrl, altKey: alt, shiftKey: shift } = e, mod = apple ? meta && !ctrl : ctrl && !meta;
      // Not under a question the Editor is asking, nor under another list.
      if (document.querySelector('[aria-modal="true"]')) return;
      const free = !panelRef.current, text = free && now.current.editing() && !document.querySelector(".ed .qo");
      let run: (() => void) | null = null;
      if (e.key === "F12" && !meta && !ctrl && !(alt && shift)) run = text ? () => void (shift ? me.uses() : alt ? me.peek() : me.define()) : () => {};
      else if (e.key === "F2" && !meta && !ctrl && !alt && !shift && text && now.current.view.current?.hasFocus) run = () => void me.rename();
      else if (mod && !alt && !shift && (e.code === "KeyT" || (!e.code && e.key.toLowerCase() === "t"))) run = () => { if (free) me.find(); };
      else if (apple ? ctrl && !meta && !alt && e.code === "Minus" : alt && !ctrl && !meta && !shift && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { const dir = apple ? (shift ? 1 : -1) : e.key === "ArrowLeft" ? -1 : 1; run = () => { if (free) me.step(dir); }; }
      if (!run) return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) run();
    };
    // The side buttons of a mouse; a browser would leave the page for them.
    const side = (e: MouseEvent) => { if (e.button !== 3 && e.button !== 4) return; e.preventDefault(); if (e.type === "mouseup" && !panelRef.current) me.step(e.button === 3 ? -1 : 1); };
    window.addEventListener("keydown", key, true);
    window.addEventListener("mousedown", side, true); window.addEventListener("mouseup", side, true);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("mousedown", side, true); window.removeEventListener("mouseup", side, true); };
  }, [on, me]);

  /** The one name that is selected, or null: what the bar over a selection offers to look up. */
  const picked = useCallback((): string | null => {
    const s = now.current.view.current?.state, m = s?.selection.main, core = loadedEditorCore();
    if (!on || !s || !m || m.empty || m.to - m.from > 200 || !core) return null;
    const span = core.nameSpan(s, m.from), word = s.sliceDoc(m.from, m.to);
    return span?.from === m.from && span.to === m.to && /^[\p{L}\p{N}_$-]+$/u.test(word) ? word : null;
  }, [on]);
  return { ...me, on, panel: on ? panel : null, before: on ? before : null, picked };
}

const requestIdle = (fn: () => void): void => { if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: 60 }); else setTimeout(fn, 0); };
