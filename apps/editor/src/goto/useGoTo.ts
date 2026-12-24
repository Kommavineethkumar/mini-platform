// Go to where a name is defined (Labs, `labsGoTo`), the Editor's half: asks ./find, goes there, lists several, or says in words
// that there is none. The newest ask wins; one whose file was left, or edited, before its answer came is dropped.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { isApplePlatform } from "@mini/kit";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import { lazyModule } from "../lazy";
import { basename, dirname } from "../paths";
import { excerpt } from "./excerpt";
import type { Answer, Look, Place } from "./find";
import type { GoToCallbacks } from "./gotoField";
import { endingsFor, familyOf, kindWords } from "./kinds";

export const LazyGoToList = lazyModule(() => import("./GoToList").then((m) => m.GoToList));
/** How long the status bar says what was done, and how soon it says that a search is on. */
const SAID_MS = 8_000, SLOW_MS = 300;
/** Lines of the definition in the card. */
const PEEK_LINES = 12;

/** Where a name is looked for by Find in files: the whole word, with its capitals, in files of this kind. */
export interface UseScope { query: string; ends: readonly string[]; words: string }
export interface GoToParts {
  view: RefObject<EditorView>;
  front: RefObject<string | null>;
  /** The text of a file, an open one with its edits; null when it can't be read. */
  read(path: string): Promise<string | null>;
  /** The names of the files in a folder. */
  names(dir: string): Promise<readonly string[]>;
  files(): Promise<{ files: readonly string[]; truncated: boolean }>;
  open(path: string, at: { line: number; column: number }): Promise<unknown>;
  uses(scope: UseScope): void;
  /** The folder can't be read now, in words. */
  held(): string | undefined;
}
export interface Several { name: string; places: Place[]; partial: boolean }

/** `file`: the file in front while its text shows, else null. `other`: another panel is open over the text. */
export function useGoTo(parts: GoToParts, file: string | null, other: boolean) {
  const on = useLabSwitch("labsGoTo");
  const now = useRef({ ...parts, on });
  now.current = { ...parts, on };
  const turn = useRef(0);
  const [list, setList] = useState<Several | null>(null), [said, setSaid] = useState<{ path: string | null; words: string } | null>(null);

  const api = useMemo(() => {
    const say = (words: string | null) => setSaid(words === null ? null : { path: now.current.front.current, words });
    /** The answer for the name at `pos`, or null when nobody waits for it any more. */
    const ask = async (pos: number, quiet = false): Promise<{ answer: Answer; name: string } | null> => {
      const v = now.current.view.current, path = now.current.front.current, mine = ++turn.current;
      if (!v || !path || !now.current.on) return null;
      const doc = v.state.doc, text = doc.toString(), folders = new Map<string, Promise<ReadonlySet<string>>>();
      const stale = () => mine !== turn.current || now.current.front.current !== path || now.current.view.current !== v || v.state.doc !== doc;
      const inFolder = (dir: string) => { let f = folders.get(dir); if (!f) { f = now.current.names(dir).then((n) => new Set(n), () => new Set<string>()); folders.set(dir, f); } return f; };
      const look: Look = {
        read: (p) => (stale() ? Promise.resolve(null) : now.current.read(p)),
        first: async (paths) => {
          const dirs = [...new Set(paths.map(dirname))], held = new Map(await Promise.all(dirs.map(async (d) => [d, await inFolder(d)] as const)));
          return paths.find((p) => held.get(dirname(p))?.has(basename(p))) ?? null;
        },
        files: () => now.current.files(), cancelled: stale,
      };
      const name = loadedEditorCore()?.nameHere(v.state.update({ selection: { anchor: pos } }).state, path)?.text ?? "";
      const slow = quiet ? undefined : setTimeout(() => say(`Looking for “${name}”…`), SLOW_MS);
      try {
        const { findDefinition } = await import("./find"), answer = await findDefinition({ path, text, pos }, look);
        return !answer || stale() ? null : { answer, name };
      } catch { return quiet || stale() ? null : { answer: { kind: "none", words: "The files could not be read. Try again." }, name }; }
      finally { clearTimeout(slow); if (slow && mine === turn.current) say(null); }
    };
    const none = (words: string) => mini.ui.toast(now.current.held() ?? words);
    const open = (place: Place, name: string) => {
      setList(null);
      void now.current.open(place.path, place).then(() => { if (!place.sure) setSaid({ path: place.path, words: `Best guess for “${name}”, found by its text` }); }, () => { /* the Editor said why */ });
    };
    const uses = (pos: number) => {
      const v = now.current.view.current, path = now.current.front.current, at = v && path ? loadedEditorCore()?.nameHere(v.state.update({ selection: { anchor: pos } }).state, path) : null;
      if (!path || !at || at.path) { none("Put the caret on a name first, then find where it is used."); return; }
      const style = familyOf(path) === "css" || at.text.includes("-");
      now.current.uses({ query: at.text, ends: style ? [] : endingsFor(path), words: style ? "files" : kindWords(path) });
    };
    const go = async (pos: number) => {
      const got = await ask(pos);
      if (!got) return;
      const { answer: a, name } = got;
      if (a.kind === "go") open(a.place, name); else if (a.kind === "several") setList({ name, places: a.places, partial: a.partial }); else if (a.kind === "here") uses(pos); else none(a.words);
    };
    const peek = async (pos: number, hover: boolean) => {
      const got = await ask(pos, hover), v = now.current.view.current, core = loadedEditorCore();
      if (!got || !v || !core) return;
      const { answer: a, name } = got;
      if (a.kind === "none" || a.kind === "here") { if (!hover) none(a.kind === "none" ? a.words : `“${name}” is defined right here.`); return; }
      if (a.kind === "several") { if (!hover) setList({ name, places: a.places, partial: a.partial }); return; }
      const path = now.current.front.current, doc = v.state.doc, text = a.place.path === path ? doc.toString() : await now.current.read(a.place.path);
      if (text === null || now.current.view.current !== v || v.state.doc !== doc || now.current.front.current !== path) return;
      const part = excerpt(text.split(/\r\n?|\n/), a.place.line - 1, PEEK_LINES);
      const line = doc.lineAt(pos), where = `${a.place.path === path ? "This file" : a.place.path}, line ${a.place.line}`;
      let from = pos;
      while (from > line.from && /[\p{L}\p{N}_$-]/u.test(doc.sliceString(from - 1, from))) from--;
      core.showCard(v, { from, to: Math.min(line.to, from + name.length), where, guess: !a.place.sure, first: a.place.line, lines: part.lines.map((l) => l.slice(0, 240)), more: part.more, keys: !hover, open: () => open(a.place, name) });
      if (!hover) say(`Defined in ${where}${a.place.sure ? "" : ". Best guess"}`);
    };
    const calls: GoToCallbacks = {
      path: () => now.current.front.current, held: (e) => (isApplePlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey),
      go: (pos) => { void go(pos); }, uses, peek: (pos, hover) => { void peek(pos, hover); }, onClosed: () => { turn.current++; },
    };
    return { calls, open, go, uses, peek };
  }, []);

  // The buffer in front holds it only while the switch is on.
  useEffect(() => { const v = now.current.view.current, core = loadedEditorCore(); if (v && core && file) core.setGoTo(v, on ? api.calls : null); }, [on, file]);
  useEffect(() => { turn.current++; setList(null); }, [on, file]);
  useEffect(() => { if (other) setList(null); }, [other]);
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(null), SAID_MS); return () => clearTimeout(t); }, [said]);

  const caret = () => now.current.view.current?.state.selection.main.head ?? 0;
  return {
    on, list, said: on && said?.path === file ? said.words : null,
    /** What the caret is on, for More; null when there is nothing to go to from here. */
    here: () => { const v = now.current.view.current, path = now.current.front.current; return on && v && path ? loadedEditorCore()?.nameHere(v.state, path) ?? null : null; },
    go: () => { void api.go(caret()); }, uses: () => api.uses(caret()),
    pick: (p: Place) => { if (list) api.open(p, list.name); },
    close: useCallback(() => setList(null), []),
  };
}
