// Two texts beside each other, and under them one text with what was added and taken away. From there a person can go through the
// changes and choose which words to keep, which makes a new text.
import { Button } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { useMemo, useRef, useState } from "preact/hooks";
import { ChooseBar, ChooseText } from "./Chooser";
import { type Change, changesOf, type Choices, chosenText, nextOpen, piecesOf, type Side } from "./choose";
import { compare, comparedLine } from "./compare";
import { counted, wordsOf } from "./count";
import { TextBox } from "./TextBox";

/** More marked pieces than anyone reads would only slow the screen. */
const SHOWN = 2000;
/** Whether the changes are being gone through, and what was chosen so far. */
export interface Choosing { on: boolean; choices: Choices }
export const NOT_CHOOSING: Choosing = { on: false, choices: new Map() };

export function CompareView({ before, after, choosing, onChoosing, onBefore, onAfter, onSwap, onUse, onSend, onCopy }: {
  before: string; after: string; choosing: Choosing; onChoosing: (c: Choosing) => void; onBefore: (t: string) => void; onAfter: (t: string) => void; /** The two texts change places. */ onSwap: () => void;
  onUse: (t: string) => void; onSend: (from: HTMLElement, t: string) => void; onCopy: (t: string) => void;
}) {
  const c = useMemo(() => (before && after ? compare(before, after) : null), [before, after]);
  const pieces = useMemo(() => (c ? piecesOf(c.parts) : []), [c]), changes = useMemo(() => changesOf(pieces), [pieces]);
  const { choices } = choosing, on = choosing.on && changes.length > 0;
  const [spot, setSpot] = useState(0), at = Math.min(spot, Math.max(0, changes.length - 1)), root = useRef<HTMLElement>(null);
  const made = useMemo(() => (on ? chosenText(pieces, choices) : ""), [on, pieces, choices]);
  const focusOn = (which: string) => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(which)?.focus());
  const start = () => { setSpot(choices.has(changes[0]?.key ?? "") ? nextOpen(changes, choices, 0) : 0); onChoosing({ on: true, choices }); focusOn(".side"); };
  const stop = () => { onChoosing({ on: false, choices }); focusOn(".start"); };
  const choose = (x: Change, side: Side) => {
    const next = new Map(choices).set(x.key, side);
    onChoosing({ on: true, choices: next });
    // A choice that is changed again keeps its place; a new one leads on to what is still open.
    if (!choices.has(x.key)) setSpot(nextOpen(changes, next, at));
  };
  return (
    <>
      <div class="pair short">
        <TextBox label="Before" value={before} onText={onBefore} placeholder="Paste the earlier text" />
        <TextBox label="After" value={after} onText={onAfter} placeholder="Paste the later text" />
      </div>
      <section class="diff" aria-label="What changed" ref={root}>
        <div class="box-head">
          <h2>What changed</h2><p class="muted" role="status">{c ? comparedLine(c) : ""}</p>
          {(before || after) && <Button size="sm" kind="ghost" onClick={onSwap}>Swap the texts</Button>}
          {changes.length > 0 && !on && <Button size="sm" class="start" onClick={start}>Choose what to keep</Button>}
        </div>
        {!c && <p class="muted">Put a text in both boxes to see which words were added and which were taken away.</p>}
        {c?.rough && <p class="muted">These texts have little in common, so the part that differs is shown as one change.</p>}
        {on && <ChooseBar changes={changes} choices={choices} at={at} onAt={setSpot} onChoose={choose} onAll={(side) => onChoosing({ on: true, choices: new Map(changes.map((x) => [x.key, side])) })} onDone={stop} />}
        {on ? (
          <div class="chosen-pair">
            <ChooseText pieces={pieces} choices={choices} at={at} onAt={setSpot} shown={SHOWN} />
            <TextBox label="New text" value={made} placeholder="Nothing is left of the text" head={<>
              <Button size="sm" kind="ghost" onClick={() => onUse(made)}>Use as text</Button>
              <Button size="sm" icon="send" disabled={!made.trim()} onClick={(e) => onSend(e.currentTarget as HTMLElement, made)}>{SEND_TO}</Button>
              <Button size="sm" kind="primary" icon="copy" disabled={!made} onClick={() => onCopy(made)}>Copy</Button>
            </>}>
              <p class="muted">{counted(wordsOf(made).length, "word")}{choices.size < changes.length ? ". Until you choose, a change stands as in After." : ""}</p>
            </TextBox>
          </div>
        ) : c && (
          <div class="marked" dir="auto">
            {c.parts.slice(0, SHOWN).map((p, i) => p.kind === "same" ? <span key={i}>{p.text}</span>
              : p.kind === "added" ? <ins key={i}><span class="sign" aria-hidden="true">+</span><span class="sr-only">added: </span>{p.text}</ins>
              : <del key={i}><span class="sign" aria-hidden="true">−</span><span class="sr-only">taken away: </span>{p.text}</del>)}
          </div>
        )}
        {c && (on ? pieces : c.parts).length > SHOWN && <p class="muted">{on ? "There are more changes after this. Next change leads to them." : "There are more changes after this. Compare a shorter part to see them."}</p>}
      </section>
    </>
  );
}
