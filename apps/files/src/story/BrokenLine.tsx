// About this file (Labs): one quiet line after a file was renamed, moved or put in Trash while something still links to it.
import { useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { brokenWords, mendLabel, nameOfBroken, type Broken } from "./words";
import "./story.css";

export type LineState =
  | { kind: "broken"; moved: { from: string; to: string | null }[]; broken: Broken[]; working?: boolean }
  | { kind: "mended"; words: string; undo: boolean; rest: Broken[]; working?: boolean };

const plain = (b: Broken) => (b.kind === "task" ? "Task" : b.kind === "note" ? "Note" : "File");
export function BrokenLine({ state, onMend, onBack, onUndo, onOpen, onClose }: {
  state: LineState; onMend: () => void; /** Out of Trash again. */ onBack?: () => void; onUndo: () => void; onOpen: (b: Broken) => void; onClose: () => void;
}) {
  const [all, setAll] = useState(false), list = state.kind === "broken" ? state.broken : state.rest, [only] = list;
  const links = state.kind === "broken" ? list.filter((b) => b.can).reduce((n, b) => n + b.count, 0) : 0;
  return <section class="story-line" aria-label="Links to this file" data-mini-region="links" data-mini-region-label="Links to this file">
    <div class="story-line-row">
      <Icon name={state.kind === "mended" ? "check" : "link"} size={14} />
      <p role="status">{state.kind === "broken" ? brokenWords(list, state.moved) : state.words}</p>
      <span class="story-line-acts">
        {list.length > 1 ? <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Hide them" : "Show them"}</Button> : only && <Button size="sm" kind="ghost" onClick={() => onOpen(only)}>{only.kind === "note" ? "Open the note" : only.kind === "task" ? "Open the task" : "Show the file"}</Button>}
        {state.kind === "broken" && links > 0 && <Button size="sm" disabled={state.working} onClick={onMend}>{state.working ? "Updating…" : mendLabel(links)}</Button>}
        {state.kind === "broken" && !links && onBack && <Button size="sm" onClick={onBack}>Put it back</Button>}
        {state.kind === "mended" && state.undo && <Button size="sm" disabled={state.working} onClick={onUndo}>Undo</Button>}
        <IconButton icon="x" label="Dismiss" onClick={onClose} />
      </span>
    </div>
    {all && list.length > 1 && <ul>{list.map((b) => <li key={`${b.kind}:${b.kind === "file" ? b.path : b.id}`}><button type="button" onClick={() => onOpen(b)}><span>{nameOfBroken(b)}</span><small>{plain(b)}</small></button></li>)}</ul>}
  </section>;
}
