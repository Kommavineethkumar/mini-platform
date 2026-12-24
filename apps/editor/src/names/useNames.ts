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
import { loadLang } from "../lang";
import { useLabSwitch } from "../labSwitch";
import { IGNORE_DIRS, langOf } from "../paths";
import type { Exact } from "../code/engine";
import type { PlanFile } from "../replace/model";
import type { SheetGroup } from "../replace/Sheet";
import type { ReplaceHost } from "../replace/useReplaceFiles";
import type { PlacesAsk } from "./askPlaces";
import type { Answer, Spot } from "./find";
import type { Engine, Uses } from "./engine";
import { LateFind } from "./lists";
import { type Place, familyOf } from "./model";
import { type Stop, Trail } from "./trail";
import type { Report } from "./trial";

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
  /** Find in files for `text`. */
  find(text: string): void;
  /** Code help's program, when it can answer for the file in front; why it can't yet; or null when none has a say here. */
  exact(): Exact | { why: string } | null;
  /** Changes files for a new name, and takes it back (../replace). */
  host: ReplaceHost;
  /** Hand a list of places to the Agent, prefilled and not sent. */
  ask(what: PlacesAsk): void;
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
/** A new name across files, before it is given: what will change, and what else says the old one. */
export interface NewName {
  name: string; next: string; by: Uses["by"];
  groups: SheetGroup[];
  /** Files that would have to change too and can't be. */
  left: string[];
  /** The rest of the folder is still being looked through; and whether more says the old name than is listed. */
  looking: boolean; cut: boolean;
}
export type Panel = { kind: "find"; q: string } | { kind: "rename"; live: Live<NewName> } | { kind: "uses" | "places"; name: string; /** What is shown, followed as it is found. */ live: Live<Uses> };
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
  // Code help brings it along: going to a definition, the uses and a new name are the other half of what its programs know.
  const own = useLabSwitch("labsNames"), code = useLabSwitch("labsCode"), on = own || code;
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

    /** Code help's program for what is asked at `q`, or why it does not say. */
    const program = (q: { path: string; view: EditorView }): Exact | { why: string } | null => { const x = p().exact(); return x && "client" in x && (x.path !== q.path || x.view !== q.view) ? null : x; };
    const posIn = (view: EditorView, at: number) => { const l = view.state.doc.lineAt(at); return { line: l.number - 1, col: at - l.from }; };
    const silent = (x: Exact, late: boolean): { why: string } => ({ why: late ? `${x.program} is taking longer.` : `${x.program} had no answer here.` });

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
        const e = await engine(), { busyCard, noneWords, wordsCard, outsideCard, byWords, definitionBy, within } = await load();
        if (!fits()) return;
        const x = program(q), core = loadedEditorCore();
        let by: Uses["by"] = x && "why" in x ? x : undefined;
        if (x && "client" in x && x.client.can("definition")) {
          slow = setTimeout(() => { if (fits()) card(view, q, () => wordsCard(`Asking ${x.program}…`)); }, SAY_MS);
          const d = await within(definitionBy(x, posIn(view, spot.pos), e.folder.read));
          clearTimeout(slow);
          if (!fits()) return;
          if (d?.kind === "at") { card(view, q, null); await jump(d.place); return; }
          if (d?.kind === "here") { card(view, q, null); await uses(at); return; }
          if (d?.kind === "many") { card(view, q, null); p().clearWay(); setPanel({ kind: "places", name: q.name, live: live<Uses>({ name: q.name, defs: d.places, files: [], progress: null, scope: "folder", note: null, by: { program: x.program } }) }); return; }
          if (d?.kind === "outside" && core) { card(view, q, () => outsideCard(core, view.state, q.name, d.at, byWords({ program: x.program }))); return; }
          by = silent(x, !d);
        }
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
        else if (a.kind === "many") { p().clearWay(); setPanel({ kind: "places", name: a.name, live: live<Uses>({ name: a.name, defs: a.places, files: [], progress: null, scope: "folder", ...(by ? { by } : {}), note: [a.total > a.places.length ? `The first ${a.places.length} of ${a.total.toLocaleString()}.` : null, e.index.now().note].filter(Boolean).join(" ") || null }) }); }
        else if (a.kind === "none" && p().folderTaken()) none(view, q, "The folder can’t be read now, so only this file was looked in.");
        else if (a.kind === "none") none(view, q, noneWords(a, e.index.now().note), a.why === "file" ? undefined : a.name.replace(/^[.#]/, ""));
        else if (at === undefined) none(view, q, "There is no name to look up here.");
      } catch (e) { clearTimeout(slow); if (fits()) none(view, q, `The folder could not be read. ${explain(e)}`); }
    };

    const uses = async (at?: number): Promise<void> => {
      let mine = ++asked;
      const q = await spotAt(at);
      if (mine !== asked) return;
      if (!q) { const v = p().view.current; if (v && p().editing()) { const pos = v.state.selection.main.head; none(v, { from: pos, to: pos }, "Put the cursor on a name first."); } return; }
      const text = q.spot.text, css = /\.(css|scss|less)$/i.test(q.spot.path) && !q.name.startsWith("--") && /[.#]/.test(text[q.from - 1] ?? "") ? text[q.from - 1] ?? "" : "", name = css + q.name;
      const shown = live<Uses>({ name, defs: [], files: [], progress: { state: "listing", done: 0, total: 0, note: null }, scope: "folder", note: null });
      p().clearWay();
      card(q.view, q, null);
      setPanel({ kind: "uses", name, live: shown });
      try {
        const e = await engine(), x = program(q);
        let by: Uses["by"] = x && "why" in x ? x : undefined, late: Uses["late"];
        if (x && "client" in x && x.client.can("references")) {
          const { usesBy, within } = await load();
          if (mine !== asked) return;
          shown.set({ ...shown.now(), asking: x.program });
          let besides: Uses["beside"];
          type All = Awaited<ReturnType<typeof usesBy>>;
          const show = async (all: NonNullable<All>, page: () => Promise<Uses>): Promise<void> => { const u = await page(); if (mine === asked) shown.set({ ...u, ...(besides ? { beside: besides } : {}), ...(u.left ? { more: () => void show(all, all.more) } : {}) }); };
          const all = await within<All>(usesBy(x, posIn(q.view, q.spot.pos), q.name, e.folder.read), undefined, (got) => {
            // It came after all: what is on screen stays until the person asks for the exact list.
            if (!got || mine !== asked) return;
            late = { program: x.program, places: got.total, show: () => { mine = ++asked; void show(got, got.first); } };
            shown.set({ ...shown.now(), late });
          });
          if (mine !== asked) return;
          if (all) {
            await show(all, all.first);
            // A test or a script that no project includes is not read by the program: those that bring the name in are listed after it.
            const { def } = all, own = () => mine === asked, found = def ? await e.mentions(q.name, q.path, new Set(), own) : null, { linesOf } = await load();
            const beside = def && found ? await e.broughtIn(found.files.filter((f) => !all.paths.has(f.path)), q.name, def, treeIn, own) : [];
            if (own() && beside.length) { besides = beside.map((f) => ({ path: f.path, lines: linesOf(f.text, f.changes, q.name.length).lines })); shown.set({ ...shown.now(), beside: besides }); }
            return;
          }
          by = silent(x, true);
          shown.set({ ...shown.now(), asking: undefined });
        }
        await e.uses(q.spot, name, q.from, (u) => { if (mine === asked) shown.set({ ...u, ...(by ? { by } : {}), ...(late ? { late } : {}) }); }, () => mine === asked);
      }
      catch (e) { if (mine === asked) shown.set({ ...shown.now(), progress: null, note: `The folder could not be read. ${explain(e)}` }); }
    };

    /** The definition's first lines in a card, without leaving. */
    const peek = async (at?: number): Promise<void> => {
      if (at !== undefined && p().explained()) return;
      const hover = at !== undefined, mine = hover ? asked : ++asked, q = await spotAt(at);
      if (!q || mine !== asked) return;
      const { view, spot, path } = q, fits = () => mine === asked && p().view.current === view && p().active.current === path;
      try {
        const e = await engine(), { peekCard, noneWords, busyCard, outsideCard, byWords, definitionBy, within } = await load(), core = loadedEditorCore(), x = hover ? null : program(q);
        if (x && "client" in x && x.client.can("definition") && core) {
          const d = await within(definitionBy(x, posIn(view, spot.pos), e.folder.read)), place = d?.kind === "at" || d?.kind === "here" ? d.place : d?.kind === "many" ? d.places[0] : undefined, code = place && await e.lookAt(place);
          if (!fits()) return;
          if (d?.kind === "outside") { card(view, q, () => outsideCard(core, view.state, q.name, d.at, byWords({ program: x.program }))); return; }
          if (place && code) { card(view, q, () => peekCard(core, view.state, place, code.text, familyOf(place.path) === familyOf(spot.path), () => { card(view, q, null); void define(at); }, byWords({ program: x.program }))); return; }
        }
        const slow = hover ? undefined : setTimeout(() => { if (fits()) card(view, q, () => busyCard(q.name, () => e.index.now(), (fn) => e.index.subscribe(fn))); }, SAY_MS);
        const a = await (hover ? e.glance(spot) : e.define(spot)).finally(() => clearTimeout(slow));
        if (!fits() || !core) return;
        if (a.kind === "at" || a.kind === "many") {
          const place = a.kind === "at" ? a.place : a.places[0], code = place && await e.lookAt(place);
          if (!fits() || !place || !code) return;
          if (hover && (a.kind === "many" || a.here)) return;
          card(view, q, () => peekCard(core, view.state, place, code.text, familyOf(place.path) === familyOf(spot.path), hover ? null : () => { card(view, q, null); void define(at); }, hover ? undefined : byWords(x && "why" in x ? x : undefined)), hover);
        } else if (!hover) none(view, q, a.kind === "none" ? noneWords(a, e.index.now().note) : a.kind === "file" ? `This is the file ${a.path}.` : "There is no name to look up here.");
      } catch (e) { if (!hover && fits()) none(view, q, `The folder could not be read. ${explain(e)}`); }
    };

    /** The sheet with every place, and then what else in the folder has the old name. */
    const sheet = (q: { path: string }, e: Engine, first: Omit<NewName, "looking" | "cut">, def: Promise<Pick<Place, "path" | "line"> | null> | null): void => {
      const mine = ++asked, [sure] = first.groups, shown = live<NewName>({ ...first, looking: true, cut: false });
      p().clearWay();
      setPanel({ kind: "rename", live: shown });
      void (async () => {
        const { elsewhere, lineStarts, rowsOf } = await load(), exact = !!def, known = new Set([q.path, ...(sure?.files.map((f) => f.path) ?? [])]);
        const skip = new Set(sure?.files.flatMap((f) => { const starts = lineStarts(f.text); return f.matches.map((m) => `${f.path}:${(starts[m.line - 1] ?? 0) + m.from}`); }));
        const got = await e.mentions(first.name, q.path, skip, () => mine === asked).catch(() => ({ files: [], more: false }));
        const at = await def, beside = at ? await e.broughtIn(got.files.filter((f) => !known.has(f.path) && f.places.some((s) => !s.said)), first.name, at, treeIn, () => mine === asked, first.next).catch(() => []) : [];
        const more = beside.flatMap((f) => rowsOf(f.path, f.text, f.changes) ?? []), by = first.by && "program" in first.by ? first.by.program : "";
        if (mine === asked) shown.set({ ...shown.now(), looking: false, cut: got.more, groups: [...(sure ? [sure] : []), ...elsewhere(got.files, first.name, first.next, known, exact, more, by)] });
      })();
    };
    /** Change the open text at once, as one step to undo. */
    const here = (view: EditorView, core: NonNullable<ReturnType<typeof loadedEditorCore>>, changes: { from: number; to: number; insert: string }[], name: string, next: string): void => {
      view.dispatch({ changes, annotations: core.isolateHistory.of("full"), userEvent: "input.rename", scrollIntoView: true });
      mini.ui.toast(`Renamed ${name} to ${next} in ${changes.length === 1 ? "1 place" : `${changes.length.toLocaleString()} places`}`);
    };

    /** F2. `value`: what is typed in the field at first, when a name is thought over again. */
    const rename = async (value?: string): Promise<void> => {
      const mine = ++asked, q = await spotAt(), core = loadedEditorCore();
      if (mine !== asked || !core) return;
      const v = p().view.current;
      if (!q) { if (v) { const pos = v.state.selection.main.head; none(v, { from: pos, to: pos }, "Put the cursor on a name first."); } return; }
      const e = await engine(), names = await load(), { view } = q, fits = () => mine === asked && p().view.current === view && p().active.current === q.path;
      if (!fits()) return;
      const x = program(q), family = names.familyOf(q.spot.path), doc = view.state.doc, close = () => { card(view, q, null); view.focus(); }, plan = e.plan(q.spot, q.name, q.from);
      let by: Uses["by"] = x && "why" in x ? x : undefined;
      if (x && "client" in x && x.client.can("rename")) {
        const at = posIn(view, q.spot.pos), can = await names.within(x.client.prepareRename(q.path, at));
        if (!fits()) return;
        if (can && !names.notAName(can.name, null)) {
          const made = names.renameCard({ name: can.name, ...(value ? { value } : {}), wrong: (next) => names.notAName(next, family), words: "You see every place before anything changes.", label: "See the changes", by: names.byWords({ program: x.program }) }, {
            close, every: null,
            rename: async (next) => {
              const text = doc.toString();
              try {
                const got = await names.acrossBy(x, at, can.name, next, e.folder.read, async (path, t) => { const tree = await treeIn(path, t); return tree && names.scopesOf(t, tree); });
                if (!fits() || view.state.doc !== doc) return null;
                const [only] = got.files;
                if (!only) return got.left.length ? "Every place is outside this folder, so nothing can be changed here." : `${x.program} found nothing to change here.`;
                // Nothing to look over: this file alone, no other `next` in it, and nothing beside the code that says the old name.
                if (got.files.length === 1 && only.path === q.path && !got.left.length && !names.placesOf(q.path, text, next).length && !names.placesOf(q.path, text, can.name).some((s) => s.said)) {
                  here(view, core, only.matches.map((m) => { const l = doc.line(m.line).from; return { from: l + m.from, to: l + m.to, insert: m.next ?? next }; }), can.name, next);
                  close();
                } else { card(view, q, null); sheet(q, e, { name: can.name, next, by: { program: x.program }, groups: [{ id: "sure", files: got.files }], left: got.left }, names.definitionBy(x, at, e.folder.read).then((d) => (d.kind === "at" || d.kind === "here" ? d.place : null), () => null)); }
                return null;
              } catch (err) { return `${x.program} can’t do this here. ${explain(err)}`; }
            },
          });
          card(view, q, () => made.dom);
          void x.client.references(q.path, at).then((all) => {
            const files = new Set(all.filter((r) => r.path !== null).map((r) => r.path)), n = all.filter((r) => r.path !== null).length;
            if (n && fits()) made.tell(files.size === 1 && files.has(q.path) ? { words: `${n === 1 ? "The one place is" : `All ${n.toLocaleString()} places are`} in this file.`, label: "Rename" } : { words: `${n.toLocaleString()} places in ${files.size.toLocaleString()} files. You see each one before it changes.` });
          }, () => {});
          return;
        }
        // What a library made has its name there. A name for it in this file alone is still this file's to give.
        const where = plan?.certain ? null : await names.within(names.definitionBy(x, at, e.folder.read));
        if (!fits()) return;
        if (where?.kind === "outside") { none(view, q, `“${q.name}” comes from outside this folder, so it can’t be given a new name here.`); return; }
        by = silent(x, false);
      }
      if (!plan) { none(view, q, `“${q.name}” is not a name that can be changed here.`); return; }
      card(view, q, () => names.renameCard({ name: plan.name, ...(value ? { value } : {}), wrong: plan.wrong, words: names.hereWords(plan), label: names.hereLabel(plan.places.length), by: names.byWords(by) }, {
        close,
        rename: (next) => {
          if (p().view.current === view && view.state.doc === doc) here(view, core, plan.changes(next), plan.name, next);
          close();
          return null;
        },
        every: plan.certain && !plan.shared ? null : { label: "Look in other files", run: (next) => {
          const file: PlanFile | null = names.rowsOf(q.path, q.spot.text, plan.changes(next));
          card(view, q, null);
          if (file) sheet(q, e, { name: plan.name, next, by, groups: [{ id: "sure", title: "In this file", files: [file] }], left: [] }, null);
        } },
      }).dom);
    };
    /** The syntax tree of a JavaScript or TypeScript file that may not be open. */
    const treeIn = async (path: string, text: string) => {
      const core = loadedEditorCore(), lang = core ? await loadLang(langOf(near(path))) : null;
      return core && lang ? core.treeOf(core.EditorState.create({ doc: text, extensions: lang })) : null;
    };
    /** Try the ticked changes out in the program's own copies. Null when it can't say. */
    const tryNew = async (now: NewName, files: readonly PlanFile[], whole: boolean, signal: AbortSignal): Promise<Report | null> => {
      const x = p().exact(), { tryOut } = await load();
      if (!x || !("client" in x) || signal.aborted) return null;
      return tryOut(x, files, { old: now.name, next: now.next }, whole, (path) => p().docOf(path)?.toString(), signal);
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
    const close = (): void => { if (p().host.state().busy) return; asked++; setPanel(null); p().view.current?.focus(); };
    return {
      define, uses, peek, rename, tryNew, find, close, engine, step: (dir: -1 | 1) => void step(dir),
      goTo: (to: Pick<Place, "path"> & Partial<Place>) => { asked++; const tab = p().tabs.current?.find((t) => t.path === p().active.current); void jump(to, tab?.draft ? { named: tab.name, path: tab.path } : undefined); },
      /** Files of a watched folder changed on disk. */
      changed: (dir: string, changes: readonly { name?: string; kind: string }[]) => held?.engine.changed(dir, changes),
      putAway: () => { asked++; },
      host: () => p().host, ask: (what: PlacesAsk) => { close(); p().ask(what); },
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
  // The old name stands selected in the field for the new one, to be typed over, and what is selected in the text is behind the
  // lists: Mini's own card for selected text stays away from both.
  useEffect(() => (on ? mini.ui.selectionFrom?.(() => (document.activeElement?.closest(".ed-name-card, .qo") ? { private: true } : null)) : undefined), [on]);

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
