// What kind of file is in front, in the status bar: how it is indented and which language it is in, each a press from changing.
import type { EditorView } from "@codemirror/view";
import { platformKind } from "@mini/kit/src/platform";
import type { Indent } from "../indent/detect";
import { IndentItem } from "../indent/IndentItem";
import type { IndentNow } from "../indent/keep";
import { type Ending, endingWords } from "../show/endings";
import { LangItem } from "./LangItem";
import { type Lang, langOf } from "./names";

export function KindItems({ tab, now, view, ending, onEnding, onIndent, onLang }: { tab: { name: string; lang: Lang }; now: IndentNow | null; view: () => EditorView | null; /** How the file ends its lines on the disk. */ ending: Ending | undefined; onEnding: (eol: "\n" | "\r\n") => void; onIndent: (to: Indent) => void; onLang: (lang: Lang) => void }) {
  const ends = endingWords(ending, platformKind() === "windows");
  // A last line that does not end: other tools expect a line break there, and git points it out.
  const cut = () => { const doc = view()?.state.doc; return !!doc && doc.line(doc.lines).length > 0; };
  const end = () => { const v = view(); if (v && cut()) v.dispatch({ changes: { from: v.state.doc.length, insert: "\n" }, userEvent: "input" }); };
  return <>
    <IndentItem now={now} lang={tab.lang} view={view} onChoose={onIndent} />
    <LangItem name={tab.name} lang={tab.lang} own={() => langOf(tab.name, view()?.state.doc.line(1).text)} title={`UTF-8${ends ? `, ${ends}` : ""}`} lines={{ ends, ending, cut, onEnding, onEnd: end }} onPick={onLang} />
  </>;
}
