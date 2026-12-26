// A map of your code (Labs, `labsCodeMap`), the Editor's half: the switch, and which sheet is open. Nothing is read before the press.
import type { EditorView } from "@codemirror/view";
import { useState } from "preact/hooks";
import type { RefObject } from "preact";
import { selectionOf } from "../ask";
import { type KeptLines, keptLines, notKept } from "../codenotes/send";
import type { FrontFile } from "../codenotes/useCodeNotes";
import { useLabSwitch } from "../labSwitch";
import type { Ask } from "./model";
import { tooMuch } from "./send";

export type Sheet = { what: "map"; ask: Ask } | { what: "lines"; path: string; text: string; kept: KeptLines };
export interface CodeMapParts {
  view: RefObject<EditorView>;
  /** The text of an open file as it is now, saved or not. */
  docOf(path: string): { toString(): string } | undefined;
}
export type CodeMap = ReturnType<typeof useCodeMap>;
export function useCodeMap(parts: CodeMapParts) {
  const on = useLabSwitch("labsCodeMap"), [sheet, setSheet] = useState<Sheet | null>(null);
  const picked = (path: string): KeptLines | null => { const state = parts.view.current?.state, s = state && selectionOf(state, path); return state && s ? keptLines(state.doc, s.startLine, s.endLine) : null; };
  return {
    on, sheet: on ? sheet : null,
    draw: (ask: Ask) => setSheet({ what: "map", ask }),
    /** Why the selected lines can't go on a canvas, or null. */
    why: (file: FrontFile): string | null => { const kept = picked(file.path), no = notKept(file, kept); return no ? no.replace("the note can", "the canvas can").replace("out of notes", "off canvases") : kept && tooMuch(kept); },
    lines: (file: FrontFile) => { const kept = picked(file.path), text = parts.view.current?.state.doc.toString(); if (kept && text !== undefined) setSheet({ what: "lines", path: file.path, text, kept }); },
    close: () => { setSheet(null); requestAnimationFrame(() => { if (document.activeElement === document.body) parts.view.current?.focus(); }); },
    docOf: parts.docOf,
  };
}
