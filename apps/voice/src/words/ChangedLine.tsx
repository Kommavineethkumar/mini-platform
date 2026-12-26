// "2 words and the style changed · See · Undo", under words that were dictated: what was changed in them, and the way back to exactly
// what was heard.
import { useEffect, useId, useState } from "preact/hooks";
import { changedLine, type Change, type Dictated } from "@mini/sdk/dictation";
import { Button, Icon } from "@mini/kit";
import "./words.css";

/** Each word or saved text that was put in, as it was heard and as it is written now. A style has no pair: the whole text shows it. */
export function Changes({ list }: { list: readonly Change[] }) {
  const pairs = list.filter((c) => c.kind !== "style");
  if (!pairs.length) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
    <ul role="list" class="wx-pairs" aria-label="What was changed">{pairs.map((c) => (
      <li key={`${c.from} ${c.to}`} class={c.kind}><span class="ell" title={c.from}>{c.from}</span><Icon name="right" size={12} /><span class="sr-only"> becomes </span><b class="ell" title={c.to}>{c.to}</b></li>
    ))}</ul>
  );
}

export function ChangedLine({ made, undone, onUndo, undo = "Undo", onTeach }: { made: Dictated; /** The box shows the exact words now. */ undone?: boolean; /** Back to the exact words, or on to the changed ones again. */ onUndo?: () => void; /** What the way back is called here. */ undo?: string; onTeach?: () => void }) {
  const [open, setOpen] = useState(false), id = useId();
  useEffect(() => setOpen(false), [made.heard]);
  const what = changedLine(made.changes);
  if (!what && !onTeach) return null;
  return (
    <div class="wx-line">
      <div class="wx-line-top">
        {what && <span class="sub" role="status">{undone ? "These are your exact words." : `Voice changed ${what}.`}</span>}
        {what && !undone && <Button size="sm" kind="ghost" icon={open ? "up" : "down"} label={open ? "Hide what was changed" : "See what was changed"} onClick={() => setOpen(!open)}>{open ? "Hide" : "See"}</Button>}
        {what && onUndo && <Button size="sm" kind="ghost" icon={undone ? "refresh" : "undo"} onClick={onUndo}>{undone ? "Change them again" : undo}</Button>}
        {onTeach && <Button size="sm" kind="ghost" icon="edit" onClick={onTeach}>Fix a word</Button>}
      </div>
      {what && open && !undone && (
        <div class="wx-detail" id={id}>
          <Changes list={made.changes} />
          <p class="sub">You said: <q>{made.heard}</q></p>
        </div>
      )}
    </div>
  );
}
