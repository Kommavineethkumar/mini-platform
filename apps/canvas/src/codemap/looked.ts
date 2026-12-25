// Whether the code on a card still reads so in its file: the Editor is asked (`editor.code.look.v1`, as Notes does for the code kept in a
// note; docs/design/sources.md, "Code") when the board opens and each time the person comes back, never on a timer. The answer is kept in
// memory only and drawn on the card in words. Nothing of it goes on the board, and without an answer the card says nothing.
import { useEffect, useMemo, useRef } from "preact/hooks";
import { isCodeSource, type SourceRef } from "@mini/sdk";
import { isBox, type Doc, type ShapeId } from "../model";
import { codeOf, partsOf } from "./look";

export const LOOK_ACTION = "editor.code.look.v1";
/** The most pieces asked about in one go; the rest stay plain cards. */
export const MAX_LOOKS = 20;
export interface CodePiece { key: string; path: string; line: number; to: number; text: string }

const said = new Map<string, string>();
/** What is known of the card with these words, in words: "Changed since", or nothing. */
export const saidOf = (text: string | undefined): string => (text === undefined ? "" : said.get(text) ?? "");
/** A word on the cards of a map while its changes are offered (MapSince.tsx), by the card's own `code`. */
let hinted = new Map<unknown, string>();
export const hint = (words: readonly [unknown, string][]): void => { hinted = new Map(words); };
export const unhint = (): void => hinted.clear();
export const hintOf = (code: unknown): string => hinted.get(code) ?? "";

/** The cards of code on a board that name lines of a file. */
export function piecesOf(doc: Doc, of: (id: ShapeId) => SourceRef | null): CodePiece[] {
  const out: CodePiece[] = [];
  for (const [id, s] of doc) {
    if (out.length >= MAX_LOOKS) break;
    if (!isBox(s) || codeOf(s)?.as !== "lines" || !s.text) continue;
    const from = of(id), text = partsOf(s.text).code.join("\n");
    if (isCodeSource(from) && text.trim()) out.push({ key: s.text, path: from.path, line: from.line, to: from.to ?? from.line, text });
  }
  return out;
}
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
/** The Editor's answer in the words of the card, one for each piece; "" says nothing. */
export function looksOf(answer: unknown, n: number): string[] {
  const { items } = rec(answer);
  return Array.from({ length: n }, (_, i) => {
    const state = Array.isArray(items) && items.length === n ? rec(items[i]).state : undefined;
    return state === "changed" ? "Changed since" : state === "gone" ? "No longer in the file" : state === "nofile" ? "The file is gone" : "";
  });
}

export interface CodeLooksHost {
  /** The board on screen, or null while it is being read. */
  board: string | null;
  doc: Doc;
  of(id: ShapeId): SourceRef | null;
  cap(op: string): Promise<unknown>;
  call(action: string, input: unknown): Promise<unknown>;
  redraw(): void;
  say(text: string): void;
}
export function useCodeLooks(host: CodeLooksHost): void {
  const live = useRef(host), count = useRef(0);
  live.current = host;
  const cards = useMemo(() => { let n = 0; for (const s of host.doc.values()) if (codeOf(s)?.as === "lines") n++; return n; }, [host.doc]), pieces = host.board === null ? 0 : cards;
  useEffect(() => {
    if (!pieces) return;
    let here = true, asking = false;
    const ask = async (): Promise<void> => {
      const h = live.current, list = piecesOf(h.doc, h.of);
      if (asking || !list.length || document.visibilityState === "hidden") return;
      asking = true;
      try {
        // An action nobody offers is a failed request in Mini's log, so the list is read first.
        const { actions } = rec(await h.cap("list").catch(() => null));
        if (Array.isArray(actions) && !actions.some((a) => rec(a).id === LOOK_ACTION)) return;
        const looks = looksOf(await h.call(LOOK_ACTION, { items: list.map(({ key: _, ...p }) => p) }), list.length);
        if (!here) return;
        let changed = 0;
        list.forEach((p, i) => { const words = looks[i] ?? ""; if (saidOf(p.key) !== words) changed++; if (words) said.set(p.key, words); else said.delete(p.key); });
        if (!changed) return;
        live.current.redraw();
        const n = looks.filter(Boolean).length;
        if (n && n !== count.current) live.current.say(n === 1 ? "The code on one card reads differently in its file now." : `The code on ${n} cards reads differently in its file now.`);
        count.current = n;
      } catch { /* the cards say nothing */ } finally { asking = false; }
    };
    const back = () => { void ask(); };
    back();
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => { here = false; window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, [host.board, pieces]);
}
