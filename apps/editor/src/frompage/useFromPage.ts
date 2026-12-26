// From the page to its code, live: a part of a page arrives from the Browser (`params.part`), its lines are looked for and opened,
// and lit for a moment. What was found stays in a small card (./FromPageCard) until the person closes it, opens another part or
// leaves the workspace. Nothing is written, kept or sent.
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { loadedEditorCore } from "../editorCoreLazy";
import { lightPlace } from "../placeLight";
import type { SearchResult } from "../search";
import type { Found, PagePart, Place } from "./model";

export interface FromPageDeps {
  view: { current: EditorView | null };
  front: { current: string | null };
  workspace(): string;
  /** Every file of the workspace, by path. */
  files(): Promise<readonly string[]>;
  search(query: string, cancelled: () => boolean): Promise<SearchResult | null>;
  open(path: string, at: { line: number; column: number }): Promise<string>;
  /** Find in files, with these words. */
  find(words: string): void;
}
export interface FromPageNow { part: PagePart; /** Null while it looks. */ found: Found | null; /** The place in front. */ at: Place | null }

const linesIn = (v: EditorView): string[] => { const out: string[] = []; for (let n = 1; n <= v.state.doc.lines; n++) out.push(v.state.doc.line(n).text); return out; };

export function useFromPage(d: FromPageDeps) {
  const [now, setNow] = useState<FromPageNow | null>(null);
  const deps = useRef(d); deps.current = d;
  const turn = useRef(0);
  const close = useCallback(() => { turn.current++; setNow(null); }, []);
  useEffect(() => mini.on("context", close), [close]);

  /** Open a place and light the lines of the element there. */
  const go = useCallback(async (place: Place, part: PagePart, what: "element" | "rule" | "line") => {
    const { front, view, open } = deps.current, mine = turn.current;
    setNow((n) => n && { ...n, at: place });
    const path = await open(place.path, { line: place.line, column: place.column }).catch(() => null);
    const v = view.current, core = loadedEditorCore();
    if (path === null || mine !== turn.current || !v || !core || front.current !== path) return;
    const { closingLine, openingLine, ruleEnd } = await import("./model");
    if (mine !== turn.current || view.current !== v || front.current !== path) return;
    const lines = linesIn(v), at = Math.min(place.line, lines.length), first = what === "element" ? openingLine(lines, at, part) : at, last = what === "element" ? closingLine(lines, first) : what === "rule" ? ruleEnd(lines, first) : first;
    // What was found stood inside it: the card names the line the element opens on.
    if (first !== place.line) {
      const opens = { ...place, line: first }, moved = (p: Place) => (p === place ? opens : p);
      setNow((n) => n && { ...n, at: n.at && moved(n.at), found: n.found && { ...n.found, drawn: n.found.drawn.map(moved) } });
    }
    const a = v.state.doc.line(first), b = v.state.doc.line(Math.max(first, last)), indent = a.text.length - a.text.trimStart().length;
    v.dispatch({ selection: core.EditorSelection.cursor(first === at && place.column > 1 ? Math.min(a.to, a.from + place.column - 1) : a.from + indent), effects: core.EditorView.scrollIntoView(a.from, { y: "center" }) });
    v.focus();
    lightPlace(a.from, b.to, (lit) => v.dispatch({ effects: core.placeLitEffect.of(lit) }), () => view.current === v && front.current === path);
  }, []);

  const show = useCallback(async (raw: unknown) => {
    const mine = ++turn.current, ws = deps.current.workspace(), still = () => mine === turn.current && ws === deps.current.workspace();
    const { findPart, parsePart } = await import("./model");
    const part = parsePart(raw);
    if (!part || !still()) return;
    setNow({ part, found: null, at: null });
    // The page itself knew: the person is there at once, and the rest of the card fills in.
    let there: Place | null = null;
    const known = (at: Place) => { if (still()) { there = at; void go(at, part, "element"); } };
    const found = await findPart(part, { files: () => deps.current.files(), search: (q) => deps.current.search(q, () => !still()) }, known).catch((): Found => ({ drawn: [], styled: [], words: [], sure: false }));
    if (!still()) return;
    if (!found) { setNow(null); return; }
    // By now the person may have gone to another of the places.
    setNow((n) => ({ part, found, at: n?.at ?? null }));
    const first = found.drawn[0];
    if (first && !there) await go(first, part, "element");
  }, [go]);

  return { now, show, go, close, find: (words: string) => { close(); deps.current.find(words); } };
}
export type FromPage = ReturnType<typeof useFromPage>;
