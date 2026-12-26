// Make a table from these files (Labs): one cell in the hand. What it says, why it asks, what else it could be; Enter for right, type to
// correct. The same card while going through the cells to check and when a cell is opened by itself.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field } from "@mini/kit";
import type { Column, Kind } from "./columns";
import type { RefObject } from "preact";
import { standsAt, type Paper } from "./paper";
import type { Picked } from "./SourcePanel";
import type { Fix } from "./keep";
import type { Value } from "./table";
import { editable, shown, typed, whyWords } from "./words";

export function CellCard({ value, column, kind, picked, monthFirst, checking, silent, focus, paper, onFix, onSkip }: {
  value: Value | undefined; column: Column; kind: Kind; picked?: Picked; monthFirst: boolean;
  /** Going through the cells to check. */ checking: boolean; /** The file is a picture. */ silent: boolean; /** Goes up when the field should have the keyboard. */ focus: number; /** The words of the file. */ paper?: RefObject<Paper>;
  onFix: (fix: Fix) => void; onSkip: () => void;
}) {
  const start = editable(value?.v ?? "", column, kind, monthFirst), [text, setText] = useState(start), [wrong, setWrong] = useState(""), box = useRef<HTMLDivElement>(null), from = useRef<Picked>();
  // Words pressed on the page take the place of what is in the field, and wait there for a yes.
  useEffect(() => { if (!picked) return; from.current = picked; const got = typed(picked.text, column, kind, monthFirst); setText("v" in got ? editable(got.v, column, kind, monthFirst) : picked.text); setWrong("wrong" in got ? got.wrong : ""); box.current?.querySelector("input")?.focus({ preventScroll: true }); }, [picked]);
  useLayoutEffect(() => { if (!focus) return; const el = box.current?.querySelector("input"); el?.focus({ preventScroll: true }); el?.select(); }, [focus]);

  const same = text.trim() === start.trim(), asks = !value?.sure, why = asks || checking ? whyWords(value, column, kind, silent) : value.by === "typed" ? "You typed this." : value.by === "checked" ? "You said this is right." : "";
  const save = (given = text) => {
    const got = typed(given, column, kind, monthFirst);
    if ("wrong" in got) { setWrong(got.wrong); return; }
    // Typed words keep their place in the file as pressed ones do, where they stand there once.
    const spot = (given === text && from.current) || (got.v && paper?.current ? standsAt(paper.current, given.trim().split(/\s+/).length, (words) => { const w = (kind === "text" || /\d/.test(words)) && typed(words, column, kind, monthFirst); return !!w && "v" in w && w.v === got.v; }) : undefined);
    const place = spot ? { at: spot.at, line: spot.line } : {};
    // The same as was read: it is right. The Agent's answer becomes the person's own once they say so.
    if (got.v === (value?.v ?? "")) onFix(value?.by === "agent" || value?.by === "typed" ? { v: got.v, by: "typed", ...(value.at ? { at: value.at } : {}), ...(value.line ? { line: value.line } : {}) } : { v: got.v, by: "checked" });
    else onFix({ v: got.v, by: "typed", ...place });
  };
  const alts = value?.alts?.filter((o) => o.v && o.v !== value.v).slice(0, 3) ?? [];
  const say = same ? (start ? "Right" : "Leave it empty") : "Save";
  return <div ref={box} class="ft-card">
    <Field label={column.name} value={text} error={wrong || undefined} hint={why || undefined} placeholder="Nothing found" onInput={(v) => { setText(v); setWrong(""); from.current = undefined; }} onEnter={() => save()} />
    {alts.length > 0 && <fieldset class="ft-alts" aria-label="It could also be"><span aria-hidden="true">Or</span>{alts.map((o) => <button key={o.v} type="button" class="chip" title={o.line} onClick={() => onFix({ v: o.v, by: "typed", at: o.at, line: o.line })}>{shown(o.v, kind)}</button>)}</fieldset>}
    <div class="ft-cardfoot">
      {checking && <Button onClick={onSkip}>Skip</Button>}
      {(checking || asks || !same) && <Button kind="primary" onClick={() => save()}>{say}</Button>}
    </div>
  </div>;
}
