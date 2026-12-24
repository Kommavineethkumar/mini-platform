// "See a value when it runs" (Labs, `labsSeeValue`), the Editor's half: puts the line in, takes it out, and follows what Terminal says
// those lines printed (`coding.values`). Loaded with the switch. Values stay in memory, go nowhere, and are gone with the switch.
import type { RefObject } from "preact";
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import type { LinkConsumer } from "@mini/sdk/link";
import { NO_VALUES, parseValueList, parseValues, VALUES_LINK, VALUES_LIST, VALUES_RANGE, type ValueRun, type ValuesState } from "@mini/sdk/shown-values";
import type { FolderStat } from "@mini/kit/src/workspacePath";
import { secretName } from "@mini/kit/src/secretPath";
import type { EditorCore } from "../editorCoreLazy";
import { loadedEditorCore } from "../editorCoreLazy";
import { maySecret } from "../gitchanges/secrets";
import { type Lang, langOf } from "../langs/names";
import { matchAt } from "../replace/model";
import type { ReplaceHost } from "../replace/useReplaceFiles";
import { rootOf } from "../runerrors/model";
import type { SearchOptions, SearchResult } from "../search";
import { type FieldCallbacks, linesNow, lookAgain, setNotes, valuesExtension } from "./field";
import { LINES_BACK } from "./key";
import { type AddedLine, ANY_LINE, addedIn, cutOf, familyOf, newId, without } from "./lines";
import { lineAt, SAY, type Spot, whereTo } from "./place";
import { linesWord, type Note, noteFor } from "./words";

interface OpenTab { path: string; name: string; lang: Lang; kind: string; mtime: number; draft?: boolean; live?: boolean; unavailable?: boolean }
export interface SeeValueParts {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  tabs: RefObject<OpenTab[]>;
  docOf(path: string): Text | undefined;
  /** The text of an open file as it is on disk. */
  saved(path: string): Text | undefined;
  /** The text itself shows, not a preview or a comparison. */
  shows: RefObject<boolean>;
  open(path: string, at: { line: number }): Promise<unknown>;
  search(query: string, opts: SearchOptions, cancelled: () => boolean): Promise<SearchResult | null>;
  /** Changes files in the project, and takes it back (../replace). */
  host: ReplaceHost;
}
export interface Row extends AddedLine { note: Note }
export interface InProject { files: { path: string; text: string; lines: AddedLine[] }[]; lines: number; /** Not every file was looked at. */ part: boolean }
export interface SeeValueState {
  /** The lines of the file in front. */
  rows: readonly Row[];
  /** Lines in the other files that are open. */
  others: number;
  menu: { x: number; y: number; id: string | null; spot: boolean; picked: boolean } | null;
  card: { id: string; x: number; y: number; top: number; values: readonly string[] | null } | null;
}

const ms = (t: number): number => (t > 0 && t < 1e11 ? t * 1000 : t);
const slashed = (s: string): string => `${s.replace(/\/+$/, "")}/`;

export function seeValueDesk(d: () => SeeValueParts) {
  let state: SeeValueState = { rows: [], others: 0, menu: null, card: null }, told: ValuesState = NO_VALUES, link: LinkConsumer | null = null, root: string | null = null, dead = false, painted = "";
  const fns = new Set<() => void>(), rooted = new Map<string, boolean>();
  const tell = (next: Partial<SeeValueState>) => { state = { ...state, ...next }; for (const fn of fns) fn(); };
  const front = () => { const p = d().active.current; return d().tabs.current?.find((t) => t.path === p && t.kind === "text"); };
  const cb: FieldCallbacks = { lang: () => front()?.lang ?? null, onLines: () => queueMicrotask(paint), onPress: (id, at) => { void openCard(id, at); } };
  const extension = valuesExtension(cb);
  const core = (): { v: EditorView; c: EditorCore } | null => { const v = d().view.current, c = loadedEditorCore(); return v && c ? { v, c } : null; };

  // ---- what stands beside the lines
  const hides = (path: string): boolean => secretName(path) || maySecret(path);
  const notesOf = (lines: readonly AddedLine[]): Map<string, Note> => {
    const t = front(), family = t && !hides(t.path) ? familyOf(t.lang) : null;
    if (!t || !family) return new Map();
    const disk = t.draft ? undefined : d().saved(t.path)?.toString() ?? "";
    return new Map(lines.map((l) => [l.id, noteFor(told, { id: l.id, path: t.path, family, savedAt: disk?.includes(`mini:${l.id}`) ? ms(t.mtime) : null, here: (r) => rooted.get(r.folder) === true })]));
  };
  function paint(): void {
    if (dead) return;
    const at = core(), path = d().active.current;
    if (at && front() && !linesNow(at.v.state, cb)) at.v.dispatch({ effects: at.c.valuesSlot.reconfigure(extension) });
    const lines = (at && path && front() && linesNow(at.v.state, cb)) || [], notes = notesOf(lines);
    const rows = lines.flatMap((l): Row[] => { const note = notes.get(l.id); return note ? [{ ...l, note }] : []; });
    let others = 0;
    for (const t of d().tabs.current ?? []) if (t.path !== path && t.kind === "text" && familyOf(t.lang)) others += openLines(t).length;
    const now = JSON.stringify([path, others, rows.map((r) => [r.id, r.line, r.name, r.needed, r.note.value, r.note.words, r.note.title, r.note.run?.id])]);
    if (at && lines.length) { const say = JSON.stringify([...notes]); if (say !== painted || !at.v.dom.querySelector(".ed-value")) { painted = say; at.v.dispatch({ effects: setNotes.of(notes) }); } }
    if (now !== JSON.stringify([path, state.others, state.rows.map((r) => [r.id, r.line, r.name, r.needed, r.note.value, r.note.words, r.note.title, r.note.run?.id])])) tell({ rows, others });
  }
  const seenDocs = new WeakMap<Text, AddedLine[]>();
  function openLines(t: OpenTab): AddedLine[] {
    const doc = d().docOf(t.path);
    if (!doc || doc.length > 2_000_000) return [];
    let l = seenDocs.get(doc);
    if (!l) { const text = doc.toString(); l = ANY_LINE.test(text) ? addedIn(text, t.lang) : []; seenDocs.set(doc, l); }
    return l;
  }

  const hear = async (v: unknown) => {
    told = parseValues(v);
    // A command somewhere else says nothing about this folder.
    for (const r of told.runs) if (!rooted.has(r.folder)) {
      root = await rootOf({ folder: r.folder, files: [] }, ((p) => mini.fs.stat(p)) as FolderStat, root).catch(() => root);
      rooted.set(r.folder, !!r.folder && !!root && slashed(r.folder).startsWith(root));
    }
    paint();
    const c = state.card;
    if (c) void openCard(c.id, c);
  };
  async function openCard(id: string, at: { x: number; y: number; top: number }): Promise<void> {
    const note = state.rows.find((r) => r.id === id)?.note;
    if (!note) return;
    if (state.card?.id !== id) tell({ menu: null, card: { id, x: at.x, y: at.y, top: at.top, values: note.place ? [note.place.last] : [] } });
    if (!note.place || !link) return;
    const values = await link.call(VALUES_LIST, { id, run: note.place.run }).then(parseValueList, () => null);
    if (values && state.card?.id === id) tell({ card: { ...state.card, values } });
  }

  // ---- putting a line in and taking it out
  const spotAt = (from: number, to: number): Spot => {
    const at = core(), t = front();
    if (!at || !t) return { ok: false, why: SAY.pick };
    if (hides(t.path)) return { ok: false, why: "This file may hold passwords or keys, so its values are not shown" };
    if (at.v.state.readOnly) return { ok: false, why: "This file can only be read" };
    return whereTo(at.v.state.doc.toString(), t.lang, at.c.treeOf(at.v.state), from, to, t.path);
  };
  const lineOn = (state: EditorState): AddedLine | undefined => { const { head } = state.selection.main; return linesNow(state, cb)?.find((l) => head >= l.from && head <= l.to); };
  const change = (changes: { from: number; to?: number; insert?: string }[]): void => {
    const at = core();
    if (at) { at.v.dispatch({ changes, annotations: at.c.isolateHistory.of("full"), userEvent: "input.value" }); at.v.focus(); }
  };
  const show = (): void => {
    const at = core(), t = front();
    if (!at || !t || !d().shows.current) { mini.ui.toast(SAY.pick); return; }
    const { from, to } = at.v.state.selection.main, spot = spotAt(from, to), family = familyOf(t.lang);
    if (!spot.ok || !family) { mini.ui.toast(spot.ok ? SAY.lang : spot.why); return; }
    const text = at.v.state.doc.toString(), id = newId((x) => text.includes(`mini:${x}`));
    change([lineAt(text, family, id, spot)]);
  };
  const cuts = (text: string, list: readonly AddedLine[]) => list.map((l) => cutOf(text, l));
  /** Lines without which the code around them would break stay, and that is said. */
  const stay = (n: number): string => (n ? ` ${n === 1 ? "1 line stays, because it is" : `${n} lines stay, because they are`} the only one in a block of code.` : "");
  const takeOut = (id: string): void => {
    const at = core(), l = at && linesNow(at.v.state, cb)?.find((x) => x.id === id);
    if (!at || !l) return;
    if (l.needed) { mini.ui.toast("This is the only line in its block, so the code would break without it. Take the block out yourself"); return; }
    change(cuts(at.v.state.doc.toString(), [l]));
  };
  const takeOutHere = (): void => {
    const at = core(), all = (at && linesNow(at.v.state, cb)) || [], list = all.filter((l) => !l.needed);
    if (!at) return;
    if (list.length) change(cuts(at.v.state.doc.toString(), list));
    mini.ui.toast(`${list.length ? `Took out ${linesWord(list.length)}. Undo brings ${list.length === 1 ? "it" : "them"} back.` : "Nothing was taken out."}${stay(all.length - list.length)}`);
  };
  /** Every file of the project with such lines, as it is now: open ones as they are in the Editor. */
  const inProject = async (cancelled: () => boolean = () => false): Promise<InProject | null> => {
    const r = await d().search("mini:", { caseSensitive: true, keepTexts: true }, cancelled);
    if (!r || dead) return null;
    const files = [...(r.texts ?? [])].flatMap(([path, text]) => { const lines = ANY_LINE.test(text) ? addedIn(text.replace(/\r\n?/g, "\n"), d().tabs.current?.find((t) => t.path === path)?.lang ?? langOf(path, text)) : []; return lines.length ? [{ path, text, lines }] : []; });
    return { files, lines: files.reduce((n, f) => n + f.lines.length, 0), part: r.truncated };
  };
  const takeOutAll = async (): Promise<void> => {
    const all = await inProject().catch(() => null);
    if (!all) { mini.ui.toastError("The project could not be looked through. Try again."); return; }
    const kept = all.files.reduce((n, f) => n + f.lines.filter((l) => l.needed).length, 0);
    const jobs = all.files.flatMap((f) => { const lines = f.lines.filter((l) => !l.needed); return lines.length ? [{ path: f.path, text: f.text, lines, matches: lines.map((l) => matchAt(f.path, f.text.split(/\r\n?|\n/)[l.line - 1] ?? "", { line: l.line, from: 0, to: 0 })) }] : []; });
    if (!jobs.length) { mini.ui.toast(`There are no lines to take out.${stay(kept)}`); return; }
    const ids = new Map(jobs.map((j) => [j.path, new Set(j.lines.map((l) => l.id))])), langs = new Map(jobs.map((j) => [j.path, d().tabs.current?.find((t) => t.path === j.path)?.lang ?? langOf(j.path, j.text)]));
    await d().host.run(jobs, "", { turn: (path, text) => without(text, addedIn(text, langs.get(path) ?? null).filter((l) => !l.needed && ids.get(path)?.has(l.id))) });
    const { end } = d().host.state();
    if (end) mini.ui.toast(`${end.line.replace(/^Removed ([\d,]+) in/, (_, n: string) => `Took out ${n === "1" ? "1 line" : `${n} lines`} in`)}${stay(kept)}${all.part ? " Not every file could be looked at." : ""}`, end.canUndo ? LINES_BACK : undefined);
    paint();
  };

  // ---- the right-click
  const menuAt = (e: MouseEvent): void => {
    const at = core();
    if (!at || e.defaultPrevented || e.shiftKey || !d().shows.current || !(e.target instanceof Node) || !at.v.contentDOM.contains(e.target)) return;
    const byKey = e.button !== 2 && e.clientX === 0 && e.clientY === 0, { main } = at.v.state.selection, pos = byKey ? main.head : at.v.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos === null) return;
    const keep = byKey || (!main.empty && pos >= main.from && pos <= main.to), from = keep ? main.from : pos, to = keep ? main.to : pos;
    const line = linesNow(at.v.state, cb)?.find((l) => pos >= l.from && pos <= l.to), spot = !line && spotAt(from, to).ok;
    // Nowhere to show a value: the menu of the computer, with its own Copy and Paste.
    if (!line && !spot) return;
    e.preventDefault();
    if (!keep) at.v.dispatch({ selection: { anchor: pos } });
    const c = byKey ? at.v.coordsAtPos(pos) : null;
    tell({ card: null, menu: { x: c?.left ?? e.clientX, y: c?.bottom ?? e.clientY, id: line?.id ?? null, spot, picked: keep && !main.empty } });
  };
  const keys = (e: KeyboardEvent): void => {
    if (!e.shiftKey || !e.altKey || e.ctrlKey || e.metaKey || e.isComposing || !(e.code === "KeyV" || (!e.code && e.key.toLowerCase() === "v"))) return;
    if (document.querySelector('[aria-modal="true"]') || document.querySelector(".ed .qo") || !d().shows.current || !(e.target instanceof Node && core()?.v.contentDOM.contains(e.target))) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) toggle();
  };
  /** The key: the line in, or out again when the cursor is on it. */
  const toggle = (): void => { const at = core(), l = at && lineOn(at.v.state); if (l) takeOut(l.id); else show(); };

  const arrive = (): void => {
    const at = core();
    if (!at || !front() || dead) return;
    if (linesNow(at.v.state, cb)) at.v.dispatch({ effects: lookAgain.of(null) });
    painted = "";
    if (state.menu || state.card) tell({ menu: null, card: null });
    paint();
  };

  link = mini.link?.consume(VALUES_LINK, { range: VALUES_RANGE }) ?? null;
  const offs = [link?.on("state", (v) => { void hear(v); }), mini.on("context", () => { root = null; rooted.clear(); void hear(told); })];
  window.addEventListener("keydown", keys, true);
  document.addEventListener("contextmenu", menuAt);

  return {
    state: () => state,
    subscribe: (fn: () => void) => { fns.add(fn); return () => { fns.delete(fn); }; },
    arrive, paint, toggle, takeOut, takeOutHere, takeOutAll, inProject,
    undoAll: async (): Promise<void> => { await d().host.undo(); const { end } = d().host.state(); if (end) mini.ui.toast(end.line); paint(); },
    goTo: (l: AddedLine): void => { const p = d().active.current; if (p) void d().open(p, { line: l.line }); },
    openCard,
    close: () => tell({ menu: null, card: null }),
    leave(): void {
      dead = true;
      for (const off of offs) off?.();
      link?.close();
      window.removeEventListener("keydown", keys, true);
      document.removeEventListener("contextmenu", menuAt);
      const at = core();
      if (at && linesNow(at.v.state, cb)) at.v.dispatch({ effects: at.c.valuesSlot.reconfigure([]) });
      fns.clear();
    },
  };
}
export type SeeValueDesk = ReturnType<typeof seeValueDesk>;
export type { ValueRun };
