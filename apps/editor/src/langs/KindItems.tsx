// What kind of file is in front, in the status bar: how it is indented and which language it is in, each a press from changing.
import type { EditorView } from "@codemirror/view";
import { platformKind } from "@mini/kit/src/platform";
import type { Indent } from "../indent/detect";
import { IndentItem } from "../indent/IndentItem";
import type { IndentNow } from "../indent/keep";
import { LangItem } from "./LangItem";
import { type Lang, langOf } from "./names";

export function KindItems({ tab, now, view, crlf, onIndent, onLang }: { tab: { name: string; lang: Lang }; now: IndentNow | null; view: () => EditorView | null; crlf: boolean; onIndent: (to: Indent) => void; onLang: (lang: Lang) => void }) {
  const ends = crlf ? ", Windows (CRLF) line endings" : platformKind() === "windows" ? ", Unix (LF) line endings" : "";
  return <>
    <IndentItem now={now} lang={tab.lang} view={view} onChoose={onIndent} />
    <LangItem name={tab.name} lang={tab.lang} own={() => langOf(tab.name, view()?.state.doc.line(1).text)} title={`UTF-8${ends}`} onPick={onLang} />
  </>;
}
